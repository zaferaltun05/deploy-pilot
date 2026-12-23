import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Profile } from "../src/core/profile.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const win = process.platform === "win32";

/** A real SSH server on this computer, a stand-in for docker behind it and a small web service that obeys the running release. */
export async function startServer() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "deploypilot-test-"));
  const venv = path.join(here, "..", ".venv-test", win ? "Scripts/python.exe" : "bin/python");
  const python = fs.existsSync(venv) ? venv : win ? "python" : "python3";
  // Never plain "bash" on Windows: that may be the one of WSL.
  const bash = win ? path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe") : "bash";
  for (const name of ["host_key", "client_key", "other_key"]) execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", path.join(work, name)]);
  // ssh ignores keys that other accounts can read; the temporary folder of Windows may pass such rights on.
  if (win) for (const name of ["client_key", "other_key"]) execFileSync("icacls", [path.join(work, name), "/inheritance:r", "/grant:r", `${os.userInfo().username}:F`], { stdio: "ignore" });
  fs.mkdirSync(path.join(work, "bin"));
  fs.copyFileSync(path.join(here, "fake-docker.sh"), path.join(work, "bin", "docker"));
  fs.chmodSync(path.join(work, "bin", "docker"), 0o755);

  const child = spawn(python, [path.join(here, "ssh-server.py"), work, bash], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let err = "";
  child.stderr.on("data", (c) => (err += c));
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout.once("data", (c) => resolve(Number(String(c))));
    child.once("error", reject);
    child.once("close", () => reject(new Error(`The SSH test server did not start. Install asyncssh (see CONTRIBUTING.md).\n${err}`)));
  });

  const file = (name: string) => path.join(work, name);
  const read = (name: string) => (fs.existsSync(file(name)) ? fs.readFileSync(file(name), "utf8") : "");
  const app = http.createServer((_q, r) => { const tag = read("running").trim(); r.writeHead(tag && !tag.startsWith("bad") ? 200 : 503); r.end(); });
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", () => r()));
  const appPort = (app.address() as { port: number }).port;

  const profile = (more: Partial<Profile> = {}): Profile => ({
    id: "shop", name: "Shop", environment: "production", host: "127.0.0.1", port, user: "deploy", keyPath: file("client_key"), dir: "~/apps/my shop", composeFile: "compose.yaml",
    healthUrl: `http://127.0.0.1:${appPort}/health`, healthPort: 0, healthFrom: "here", healthTries: 2, ...more,
  });
  return {
    work, port, appPort, profile, read, file, serverLog: () => err.slice(-3000), dir: path.join(work, "apps", "my shop"),
    async stop() { app.close(); app.closeAllConnections(); const end = new Promise((r) => child.once("close", r)); child.kill(); await end; fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }); },
  };
}
