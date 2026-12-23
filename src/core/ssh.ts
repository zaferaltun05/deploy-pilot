import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { AppError, type Profile } from "./profile.ts";

export interface RemoteResult { code: number; out: string; err: string }
export interface RemoteOptions { onLine?: (line: string, stream: "out" | "err") => void; signal?: AbortSignal; timeoutMs?: number }

const MAX_OUTPUT = 2_000_000;

/** Quotes a value for a POSIX shell. Inside single quotes nothing has a special meaning. */
export const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

function findTool(name: string): string {
  const system = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "OpenSSH", `${name}.exe`) : "";
  return system && fs.existsSync(system) ? system : name;
}

/** Runs scripts on a server with the ssh program of this computer. */
export class Ssh {
  readonly program = findTool("ssh");
  /** Server keys the user has confirmed in DeployPilot; the file of ssh itself is only read. */
  readonly knownHosts: string;

  constructor(dataDir: string) {
    this.knownHosts = path.join(dataDir, "known_hosts");
  }

  args(p: Profile): string[] {
    const own = this.knownHosts.replaceAll("\\", "/").replaceAll("%", "%%");
    return [
      "-T",
      "-o", "BatchMode=yes",
      "-o", "ConnectTimeout=10",
      "-o", "ServerAliveInterval=15",
      "-o", "ServerAliveCountMax=4",
      "-o", "StrictHostKeyChecking=yes",
      "-o", `UserKnownHostsFile="${own}" ~/.ssh/known_hosts`,
      ...(p.keyPath ? ["-o", "IdentitiesOnly=yes", "-i", p.keyPath] : []),
      "-p", String(p.port),
      "-l", p.user,
      "--", p.host, "sh -s",
    ];
  }

  /**
   * The script travels through standard input, so nothing of it is read by the login shell of the server.
   * Values are assigned with quotes in front of the script.
   */
  run(p: Profile, script: string, values: Record<string, string> = {}, options: RemoteOptions = {}): Promise<RemoteResult> {
    const head = Object.entries({ DIR: p.dir, FILE: p.composeFile, ...values }).map(([k, v]) => `${k}=${quote(v)}\n`).join("");
    return new Promise((resolve, reject) => {
      if (options.signal?.aborted) return reject(new AppError("error.cancelled"));
      const child = spawn(this.program, this.args(p), { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      let out = "", err = "", timedOut = false;
      const stop = () => child.kill();
      const timer = options.timeoutMs ? setTimeout(() => { timedOut = true; stop(); }, options.timeoutMs) : undefined;
      options.signal?.addEventListener("abort", stop, { once: true });
      const collect = (stream: "out" | "err") => {
        let rest = "";
        const decoder = new TextDecoder();
        return {
          data(chunk: Buffer) {
            const text = decoder.decode(chunk, { stream: true });
            if (stream === "out" && out.length < MAX_OUTPUT) out += text;
            if (stream === "err" && err.length < MAX_OUTPUT) err += text;
            // Docker redraws progress with \r; each state counts as a line.
            const lines = (rest + text).split(/\r\n|\n|\r/);
            rest = lines.pop()!.slice(-20_000);
            for (const line of lines) options.onLine?.(clean(line), stream);
          },
          end() { if (rest) options.onLine?.(clean(rest), stream); },
        };
      };
      const a = collect("out"), b = collect("err");
      child.stdout.on("data", (c) => a.data(c));
      child.stderr.on("data", (c) => b.data(c));
      child.stdin.on("error", () => { /* the connection failed; the exit code tells */ });
      const finish = () => { clearTimeout(timer); options.signal?.removeEventListener("abort", stop); };
      child.once("error", (e) => { finish(); reject((e as NodeJS.ErrnoException).code === "ENOENT" ? new AppError("error.noSsh") : e); });
      child.once("close", (code) => {
        finish(); a.end(); b.end();
        if (options.signal?.aborted) return reject(new AppError("error.cancelled"));
        if (timedOut) return reject(new AppError("error.timeout", { seconds: String(Math.round(options.timeoutMs! / 1000)) }));
        // 255 is ssh itself: the script never ran or the connection broke.
        if (code === 255) return reject(explain(err, p));
        resolve({ code: code ?? 1, out, err });
      });
      // In braces the shell reads everything before it starts, and docker cannot swallow the rest of the script.
      child.stdin.end(`${head}${ENTER}{\n${script}\n} </dev/null\n`);
    });
  }

  /** Asks the server for its keys. The answer proves nothing by itself; the user has to compare the fingerprint. */
  async scan(p: Profile): Promise<{ lines: string[]; fingerprints: string[] }> {
    const { out } = await tool(findTool("ssh-keyscan"), ["-T", "8", "-p", String(p.port), "--", p.host]);
    const lines = out.split(/\r?\n/).filter((l) => /^\S+ (ssh|ecdsa|sk)-\S+ [A-Za-z0-9+/=]+$/.test(l));
    if (lines.length === 0) throw new AppError("error.unreachable", { host: p.host });
    const { out: list } = await tool(findTool("ssh-keygen"), ["-l", "-f", "-"], lines.join("\n") + "\n");
    return { lines, fingerprints: list.split(/\r?\n/).filter(Boolean).map((l) => l.replace(/^(\d+) (\S+) .*\((\S+)\)$/, "$3 $2")) };
  }

  trust(p: Profile, lines: string[]): void {
    const name = p.port === 22 ? p.host : `[${p.host}]:${p.port}`;
    const old = fs.existsSync(this.knownHosts) ? fs.readFileSync(this.knownHosts, "utf8").split("\n").filter((l) => l && l.split(" ")[0] !== name) : [];
    const added = lines.map((l) => [name, ...l.split(" ").slice(1)].join(" "));
    fs.writeFileSync(this.knownHosts, [...old, ...added].join("\n") + "\n", { mode: 0o600 });
  }
}

/** Removes terminal colours and control characters. */
const clean = (line: string): string => line.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, 4000);

/** Every script starts here: stop at the first error, go to the folder, define the compose command. */
const ENTER = `set -eu
case "$DIR" in "~/"*) DIR="$HOME/\${DIR#??}";; esac
dc() { docker compose -f "$FILE" "$@"; }
`;

function explain(err: string, p: Profile): AppError {
  const args = { host: p.host, port: String(p.port), user: p.user };
  if (/IDENTIFICATION HAS CHANGED/i.test(err)) return new AppError("error.hostChanged", args);
  if (/Host key verification failed|No .* host key is known/i.test(err)) return new AppError("error.hostUnknown", args);
  if (/bad permissions|UNPROTECTED PRIVATE KEY/i.test(err)) return new AppError("error.keyOpen", { ...args, key: p.keyPath });
  if (/Permission denied|Too many authentication failures/i.test(err)) return new AppError("error.auth", args);
  if (/Could not resolve|Name or service not known|No such host/i.test(err)) return new AppError("error.resolve", args);
  if (/refused|timed out|unreachable|No route/i.test(err)) return new AppError("error.unreachable", args);
  return new AppError("error.ssh", { ...args, detail: clean(err.trim().split(/\r?\n/).pop() ?? "").slice(0, 300) || "255" });
}

function tool(file: string, args: string[], stdin?: string): Promise<{ out: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { timeout: 20_000, windowsHide: true, maxBuffer: 1_000_000 }, (e, out) => {
      if (e && (e as NodeJS.ErrnoException).code === "ENOENT") reject(new AppError("error.noSsh")); else resolve({ out: String(out) });
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(stdin ?? "");
  });
}
