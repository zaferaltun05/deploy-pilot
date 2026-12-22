import net from "node:net";

export interface HealthProbeResult {
  ok: boolean;
  kind: "http" | "tcp";
  target: string;
  statusCode?: number;
  latencyMs: number;
  detail: string;
}

export async function probeHttp(url: string, timeoutMs = 3000): Promise<HealthProbeResult> {
  const start = Date.now();
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Health URL must use http:// or https://");
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: "GET", signal: ctrl.signal });
    const latencyMs = Date.now() - start;
    const ok = res.status >= 200 && res.status < 400;
    return {
      ok,
      kind: "http",
      target: url,
      statusCode: res.status,
      latencyMs,
      detail: ok ? `HTTP ${res.status} OK (${latencyMs} ms)` : `HTTP ${res.status} Unhealthy (${latencyMs} ms)`,
    };
  } catch (err) {
    return {
      ok: false,
      kind: "http",
      target: url,
      latencyMs: Date.now() - start,
      detail: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function probeTcp(host: string, port: number, timeoutMs = 2500): Promise<HealthProbeResult> {
  const start = Date.now();
  const target = `${host}:${port}`;
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = (ok: boolean, detail: string) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ ok, kind: "tcp", target, latencyMs: Date.now() - start, detail });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true, `TCP connected (${Date.now() - start} ms)`));
    socket.once("timeout", () => finish(false, `TCP timeout after ${timeoutMs} ms`));
    socket.once("error", (err) => finish(false, `TCP error: ${err.message}`));
  });
}
