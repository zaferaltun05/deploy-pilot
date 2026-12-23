import net from "node:net";

export interface Probe { ok: boolean; kind: "http" | "tcp"; target: string; detail: string; ms: number }

/** Healthy is any answer from 200 to 399. Redirects are not followed: the service itself has answered. */
export async function probeHttp(url: string, timeoutMs = 5000): Promise<Probe> {
  const start = performance.now();
  const done = (ok: boolean, detail: string): Probe => ({ ok, kind: "http", target: url, detail, ms: Math.round(performance.now() - start) });
  try {
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    await res.body?.cancel();
    return done(res.status >= 200 && res.status < 400, `HTTP ${res.status}`);
  } catch (e) {
    const cause = (e as { cause?: { code?: string } }).cause?.code;
    return done(false, cause ?? (e as Error).name);
  }
}

export function probeTcp(host: string, port: number, timeoutMs = 5000): Promise<Probe> {
  const start = performance.now();
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port, timeout: timeoutMs });
    const done = (ok: boolean, detail: string) => { socket.destroy(); resolve({ ok, kind: "tcp", target: `${host}:${port}`, detail, ms: Math.round(performance.now() - start) }); };
    socket.once("connect", () => done(true, "open"));
    socket.once("timeout", () => done(false, "timeout"));
    socket.once("error", (e: NodeJS.ErrnoException) => done(false, e.code ?? e.message));
  });
}

export interface Service { name: string; container: string; image: string; state: string; health: string; exitCode: number; status: string; ports: string }

/** Compose prints one JSON array in older versions and one object per line in newer ones. */
export function parseServices(out: string): Service[] {
  const text = out.trim();
  if (!text) return [];
  const rows = (text.startsWith("[") ? JSON.parse(text) : text.split(/\r?\n/).filter((l) => l.startsWith("{")).map((l) => JSON.parse(l))) as Record<string, unknown>[];
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  return rows.map((r) => ({ name: s(r.Service), container: s(r.Name), image: s(r.Image), state: s(r.State), health: s(r.Health), exitCode: Number(r.ExitCode ?? 0), status: s(r.Status), ports: s(r.Ports) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A container that ended with code 0 is a finished one-time job, not a fault. */
export function judge(services: Service[]): "ok" | "wait" | "bad" {
  if (services.length === 0) return "bad";
  if (services.some((s) => s.health === "unhealthy" || s.state === "restarting" || s.state === "dead" || (s.state === "exited" && s.exitCode !== 0))) return "bad";
  return services.some((s) => s.health === "starting" || s.state === "created" || s.state === "paused") ? "wait" : "ok";
}
