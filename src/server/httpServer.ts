import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { URL } from "node:url";
import { executeDeployment, executeManualRollback, runHealthChecks } from "../core/deployer.ts";
import { detectOpsTools, generateComposeYaml } from "../core/sshDocker.ts";
import { DeployStore, type DeployProfile } from "../core/store.ts";

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
};

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

async function readJson(req: http.IncomingMessage): Promise<{ data?: Record<string, unknown>; status?: number; error?: string }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return { status: 413, error: "Request body exceeds 2 MB limit." };
    chunks.push(Buffer.from(chunk));
  }
  if (size === 0) return { data: {} };
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { status: 400, error: "Expected JSON object." };
    return { data: parsed as Record<string, unknown> };
  } catch {
    return { status: 400, error: "Malformed JSON payload." };
  }
}

export function createDeployServer(webDir: string, assetsDir: string, dbPath: string): {
  store: DeployStore;
  start(host?: string, port?: number): Promise<{ host: string; port: number }>;
  stop(): Promise<void>;
} {
  const store = new DeployStore(dbPath);
  let allowedHosts = new Set<string>();
  let allowedOrigins = new Set<string>();
  const webRootWithSep = path.resolve(webDir) + path.sep;

  const server = http.createServer(async (req, res) => {
    const hostHdr = (req.headers.host || "").trim().toLowerCase();
    if (hostHdr && !allowedHosts.has(hostHdr)) {
      sendJson(res, 403, { error: "Forbidden Host header." });
      return;
    }
    const originHdr = (req.headers.origin || "").trim().toLowerCase();
    if (originHdr && !allowedOrigins.has(originHdr)) {
      sendJson(res, 403, { error: "Forbidden Origin header." });
      return;
    }

    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    const method = req.method ?? "GET";

    if (pathname === "/api/state" && method === "GET") {
      sendJson(res, 200, {
        version: "1.0.0",
        profiles: store.listProfiles(),
        deployments: store.listDeployments(),
        tools: detectOpsTools(),
      });
      return;
    }

    if (pathname.startsWith("/api/") && method === "POST") {
      const ctype = (req.headers["content-type"] || "").toLowerCase();
      if (!ctype.startsWith("application/json")) {
        sendJson(res, 415, { error: "Content-Type must be application/json." });
        return;
      }
      const body = await readJson(req);
      if (body.status) {
        sendJson(res, body.status, { error: body.error });
        return;
      }
      const d = body.data!;

      try {
        if (pathname === "/api/profiles") {
          const saved = store.upsertProfile(d as unknown as DeployProfile);
          sendJson(res, 200, { ok: true, profile: saved });
          return;
        }
        if (pathname === "/api/compose") {
          const prof = store.getProfile(String(d.profileId ?? ""));
          if (!prof) {
            sendJson(res, 404, { error: "Profile not found." });
            return;
          }
          sendJson(res, 200, { yaml: generateComposeYaml(prof, d.releaseTag ? String(d.releaseTag) : undefined) });
          return;
        }
        if (pathname === "/api/health") {
          const prof = store.getProfile(String(d.profileId ?? ""));
          if (!prof) {
            sendJson(res, 404, { error: "Profile not found." });
            return;
          }
          const checks = await runHealthChecks(prof);
          sendJson(res, 200, { ok: checks.every((c) => c.ok), checks });
          return;
        }
        if (pathname === "/api/deploy") {
          const result = await executeDeployment(store, String(d.profileId ?? ""), String(d.releaseTag ?? ""), {
            dryRun: Boolean(d.dryRun),
            runHealthCheck: d.runHealthCheck !== false,
          });
          sendJson(res, 200, { ok: true, ...result });
          return;
        }
        if (pathname === "/api/rollback") {
          const result = await executeManualRollback(store, String(d.profileId ?? ""));
          sendJson(res, 200, { ok: true, ...result });
          return;
        }
        sendJson(res, 404, { error: "Endpoint not found." });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if ((pathname === "/logo.svg" || pathname === "/icon.svg") && method === "GET") {
      const asset = path.join(assetsDir, pathname.slice(1));
      if (fs.existsSync(asset)) {
        res.writeHead(200, { "Content-Type": "image/svg+xml" });
        fs.createReadStream(asset).pipe(res);
        return;
      }
    }

    if (method === "GET") {
      const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const candidate = path.resolve(webDir, rel);
      if (candidate.startsWith(webRootWithSep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME[ext] ?? "application/octet-stream" });
        fs.createReadStream(candidate).pipe(res);
        return;
      }
    }

    sendJson(res, 404, { error: "Not found" });
  });

  return {
    store,
    start(host = "127.0.0.1", port = 47900) {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.off("error", reject);
          const addr = server.address();
          const actualPort = typeof addr === "object" && addr ? addr.port : port;
          allowedHosts = new Set([`127.0.0.1:${actualPort}`, `localhost:${actualPort}`]);
          allowedOrigins = new Set([`http://127.0.0.1:${actualPort}`, `http://localhost:${actualPort}`]);
          resolve({ host, port: actualPort });
        });
      });
    },
    stop() {
      return new Promise((resolve) =>
        server.close(() => {
          store.close();
          resolve();
        })
      );
    },
  };
}
