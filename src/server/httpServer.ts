import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { composeFile } from "../core/compose.ts";
import { Deployer, type Kind } from "../core/deploy.ts";
import { AppError, checkProfile, checkTag, type Profile } from "../core/profile.ts";
import { Ssh } from "../core/ssh.ts";
import { Store } from "../core/store.ts";

const MAX_BODY = 1024 * 1024;
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8" };
const SAFE = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store",
};
const SETTINGS: Record<string, string[]> = { language: ["en", "tr", "auto"], theme: ["auto", "light", "dark"] };

export interface Options { webDir: string; dataDir: string; version: string; pauseMs?: number }

export function createServer(options: Options) {
  const store = new Store(path.join(options.dataDir, "deploypilot.sqlite"));
  const ssh = new Ssh(options.dataDir);
  const deployer = new Deployer(store, ssh, options.pauseMs);
  /** Whoever opens the page needs this key: other accounts on this computer reach the port, but must not reach the servers. */
  const key = randomBytes(24).toString("hex");
  const web = path.resolve(options.webDir) + path.sep;
  const scans = new Map<string, string[]>();
  let hosts: string[] = [];

  const known = (value: string | undefined): boolean => { const a = Buffer.from(value ?? ""), b = Buffer.from(key); return a.length === b.length && timingSafeEqual(a, b); };
  const json = (res: http.ServerResponse, status: number, body: unknown): void => { res.writeHead(status, { ...SAFE, "Content-Type": TYPES[".json"] }); res.end(JSON.stringify(body)); };
  const profileOf = (d: Record<string, unknown>): Profile => { const p = store.profile(String(d.profileId ?? "")); if (!p) throw new AppError("error.profileMissing", {}, 404); return p; };

  const actions: Record<string, (d: Record<string, unknown>) => unknown> = {
    "profiles.save": (d) => {
      const p = checkProfile(d.profile);
      if (deployer.active(p.id).length) throw new AppError("error.busy", {}, 409);
      store.saveProfile(p);
      return p;
    },
    "profiles.delete": (d) => { const p = profileOf(d); if (deployer.active(p.id).length) throw new AppError("error.busy", {}, 409); store.deleteProfile(p.id); return null; },
    "profiles.import": (d) => {
      const file = d.file as { format?: unknown; profiles?: unknown } | undefined;
      if (file?.format !== "deploypilot" || !Array.isArray(file.profiles) || file.profiles.length > 500) throw new AppError("error.import");
      const list = file.profiles.map((p) => checkProfile({ ...(p as object), id: randomUUID() }));
      store.addProfiles(list);
      return list.length;
    },
    "runs.start": (d) => {
      const p = profileOf(d), kind = String(d.kind) as Kind;
      if (kind === "check") return deployer.start(p, kind, { tag: d.tag ? checkTag(d.tag) : "" }).info;
      if (kind === "deploy") return deployer.start(p, kind, { tag: checkTag(d.tag) }).info;
      if (kind === "rollback") return deployer.start(p, kind).info;
      const service = String(d.service ?? "");
      if (service && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(service)) throw new AppError("error.request");
      if (kind === "logs") return deployer.start(p, kind, { service }).info;
      if (kind === "control" && service && ["restart", "stop", "start"].includes(String(d.action))) return deployer.start(p, kind, { service, action: String(d.action) }).info;
      throw new AppError("error.request");
    },
    "runs.cancel": (d) => { deployer.runs.get(String(d.id))?.cancel(); return null; },
    services: async (d) => { const p = profileOf(d); return { services: await deployer.services(p), probes: await deployer.probe(p) }; },
    "file.read": (d) => deployer.readFile(profileOf(d)),
    "file.generate": (d) => composeFile(d),
    "file.write": (d) => deployer.writeFile(profileOf(d), composeFile(d)),
    "host.scan": async (d) => { const p = profileOf(d), r = await ssh.scan(p); scans.set(p.id, r.lines); return r.fingerprints; },
    // Only keys that were shown to the user before can be trusted.
    "host.trust": (d) => { const p = profileOf(d), lines = scans.get(p.id); if (!lines) throw new AppError("error.request"); ssh.trust(p, lines); scans.delete(p.id); return null; },
    "settings.set": (d) => { const k = String(d.key); if (!SETTINGS[k]?.includes(String(d.value))) throw new AppError("error.request"); store.setSetting(k, String(d.value)); return null; },
  };

  async function body(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) { size += (c as Buffer).length; if (size > MAX_BODY) throw new AppError("error.tooLarge", {}, 413); chunks.push(c as Buffer); }
    try {
      const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch { /* below */ }
    throw new AppError("error.request");
  }

  async function answer(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // A web site that points its own name at 127.0.0.1 shows up here with that name.
    if (!hosts.includes((req.headers.host ?? "").toLowerCase())) return json(res, 403, { error: { key: "error.forbidden", args: {} } });
    if (req.headers.origin && !hosts.includes(req.headers.origin.toLowerCase().replace(/^http:\/\//, ""))) return json(res, 403, { error: { key: "error.forbidden", args: {} } });
    let url: URL;
    try { url = new URL(req.url ?? "/", "http://127.0.0.1"); } catch { return json(res, 404, { error: { key: "error.notFound", args: {} } }); }
    if (req.method === "GET" && url.pathname === "/" && known(url.searchParams.get("key") ?? undefined)) {
      res.writeHead(302, { ...SAFE, Location: "/", "Set-Cookie": `deploypilot${port}=${key}; HttpOnly; SameSite=Strict; Path=/` });
      return void res.end();
    }
    const cookie = (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(`deploypilot${port}=`))?.split("=")[1];
    if (!known(cookie)) {
      if (url.pathname.startsWith("/api/")) return json(res, 401, { error: { key: "error.key", args: {} } });
      res.writeHead(401, { ...SAFE, "Content-Type": "text/plain; charset=utf-8" });
      return void res.end("Open DeployPilot with the address that its start window shows.\nDeployPilot'u, başlatma penceresinde yazan adresle açın.\n");
    }

    if (url.pathname.startsWith("/api/")) {
      const name = url.pathname.slice(5);
      if (req.method === "GET") {
        if (name === "state") return json(res, 200, { version: options.version, profiles: store.profiles(), runs: store.runs(), active: deployer.active().map((r) => r.info), settings: { language: store.setting("language") ?? "en", theme: store.setting("theme") ?? "auto" } });
        if (name === "export") { res.setHeader("Content-Disposition", 'attachment; filename="deploypilot-profiles.json"'); return json(res, 200, { format: "deploypilot", version: 1, profiles: store.profiles() }); }
        const m = /^runs\/([0-9a-f-]{36})(\/stream)?$/.exec(name);
        const live = m && deployer.runs.get(m[1]);
        if (m && !m[2]) { const r = live ? { ...live.info, log: live.log } : store.run(m[1]); if (r) return json(res, 200, r); }
        if (m && m[2] && live) {
          res.writeHead(200, { ...SAFE, "Content-Type": "text/event-stream; charset=utf-8", Connection: "keep-alive" });
          const leave = live.follow((e) => { res.write(`data: ${JSON.stringify(e)}\n\n`); if ("status" in e) res.end(); });
          // Following logs has no purpose without a reader; a deployment goes on.
          res.on("close", () => { leave(); if (live.info.kind === "logs") live.cancel(); });
          return;
        }
        return json(res, 404, { error: { key: "error.notFound", args: {} } });
      }
      if (req.method !== "POST" || !Object.hasOwn(actions, name)) return json(res, 404, { error: { key: "error.notFound", args: {} } });
      if (!(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) return json(res, 415, { error: { key: "error.request", args: {} } });
      return json(res, 200, { result: (await actions[name](await body(req))) ?? null });
    }

    if (req.method === "GET") {
      let file: string;
      try { file = path.resolve(web, `.${decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)}`); } catch { file = ""; }
      const type = TYPES[path.extname(file)];
      if (file.startsWith(web) && type && fs.existsSync(file)) { res.writeHead(200, { ...SAFE, "Content-Type": type }); return void res.end(fs.readFileSync(file)); }
    }
    json(res, 404, { error: { key: "error.notFound", args: {} } });
  }

  let port = 0;
  const server = http.createServer((req, res) => {
    answer(req, res).catch((e: unknown) => {
      const known = e instanceof AppError ? e : new AppError("error.internal", { detail: (e as Error).message }, 500);
      if (res.headersSent) res.end(); else json(res, known.status, { error: { key: known.key, args: known.args } });
    });
  });

  return {
    store, deployer, ssh,
    /** Loopback only, on purpose without an option. */
    start(wanted: number): Promise<string> {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(wanted, "127.0.0.1", () => {
          port = (server.address() as { port: number }).port;
          hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
          resolve(`http://127.0.0.1:${port}/?key=${key}`);
        });
      });
    },
    /** Waits for running work: a deployment is brought to a safe end first. */
    async stop(): Promise<void> {
      const active = deployer.active();
      active.forEach((r) => r.cancel());
      await Promise.all(active.map((r) => r.finished));
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      store.close();
    },
  };
}
