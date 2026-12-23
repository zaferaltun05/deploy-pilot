import { randomUUID } from "node:crypto";
import { judge, parseServices, probeHttp, probeTcp, type Probe, type Service } from "./health.ts";
import { AppError, isTag, type Profile } from "./profile.ts";
import * as remote from "./scripts.ts";
import { answers, CHECK, COMMIT, LOCK, PROBE, PULL, SERVICES, UNLOCK, UP } from "./scripts.ts";
import type { RemoteOptions, RemoteResult, Ssh } from "./ssh.ts";
import type { LogEvent, RunInfo, Status, Store } from "./store.ts";

export type Kind = "check" | "deploy" | "rollback" | "logs" | "control";
type Listener = (event: LogEvent | { status: Status }) => void;
const MAX_LOG = 5000;

/** One piece of work on one server, with a log that can be followed while it grows. */
export class Run {
  readonly info: RunInfo;
  readonly log: LogEvent[] = [];
  readonly stop = new AbortController();
  /** True while an interruption would leave the server in between; the wish to stop is then kept for the next step. */
  busy = false;
  stopWanted = false;
  finished: Promise<void> = Promise.resolve();
  private listeners = new Set<Listener>();

  constructor(profile: Profile, kind: Kind, tag: string) {
    this.info = { id: randomUUID(), profileId: profile.id, profileName: profile.name, kind, tag, from: "", status: "running", started: new Date().toISOString(), finished: "" };
  }
  add(step: string, level: LogEvent["level"], body: { key?: string; args?: Record<string, string>; text?: string }): void {
    const event: LogEvent = { t: new Date().toISOString(), step, level, ...body };
    if (this.log.length >= MAX_LOG) this.log.shift();
    this.log.push(event);
    for (const f of this.listeners) f(event);
  }
  end(status: Status): void {
    this.info.status = status;
    this.info.finished = new Date().toISOString();
    for (const f of this.listeners) f({ status });
    this.listeners.clear();
  }
  follow(f: Listener): () => void {
    for (const e of this.log) f(e);
    if (this.info.status !== "running") f({ status: this.info.status }); else this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  cancel(): void { this.stopWanted = true; if (!this.busy) this.stop.abort(); }
}

export class Deployer {
  private store: Store;
  private ssh: Ssh;
  private pauseMs: number;
  readonly runs = new Map<string, Run>();

  constructor(store: Store, ssh: Ssh, pauseMs = 3000) {
    this.store = store;
    this.ssh = ssh;
    this.pauseMs = pauseMs;
  }

  active(profileId?: string): Run[] { return [...this.runs.values()].filter((r) => r.info.status === "running" && (!profileId || r.info.profileId === profileId)); }

  start(profile: Profile, kind: Kind, options: { tag?: string; service?: string; action?: string } = {}): Run {
    if (kind !== "logs" && this.active(profile.id).some((r) => r.info.kind !== "logs")) throw new AppError("error.busy", {}, 409);
    const run = new Run(profile, kind, options.tag ?? "");
    this.runs.set(run.info.id, run);
    const keep = kind !== "logs";
    if (keep) this.store.saveRun(run.info, run.log);
    const work = kind === "check" ? this.check(run, profile).then((c) => (c.blocked ? "blocked" : "ready") as Status)
      : kind === "logs" ? this.logs(run, profile, options.service ?? "")
        : kind === "control" ? this.control(run, profile, options.service ?? "", options.action ?? "")
          : this.deploy(run, profile);
    run.finished = work.catch((e: unknown): Status => {
      const known = e instanceof AppError ? e : new AppError("error.internal", { detail: (e as Error).message });
      if (known.key === "error.cancelled") return "cancelled";
      run.add(kind, "error", { key: known.key, args: known.args });
      return "failed";
    }).then((status) => {
      run.end(status);
      if (keep) this.store.saveRun(run.info, run.log);
      // Finished runs stay reachable for a page that is still reading; the history has them for good.
      setTimeout(() => this.runs.delete(run.info.id), 60_000).unref();
    });
    return run;
  }

  // ---- steps -----------------------------------------------------------------------------------

  private script(run: Run, p: Profile, step: string, code: string, values: Record<string, string>, options: RemoteOptions = {}): Promise<RemoteResult> {
    return this.ssh.run(p, code, values, { signal: run.stop.signal, timeoutMs: 60_000, onLine: (text) => { if (text && !text.startsWith("@")) run.add(step, "out", { text }); }, ...options });
  }

  /** Looks at the server and changes nothing. */
  private async check(run: Run, p: Profile): Promise<{ blocked: boolean }> {
    run.add("connect", "info", { key: "log.connecting", args: { user: p.user, host: p.host, port: String(p.port) } });
    const { code, out } = await this.script(run, p, "check", CHECK, { TAG: run.info.tag });
    const { values: v, images } = answers(out);
    let blocked = false;
    const say = (step: string, level: "ok" | "warn" | "error", key: string, args: Record<string, string> = {}) => { if (level === "error") blocked = true; run.add(step, level, { key, args }); };
    say("connect", "ok", "check.connected");
    const current = isTag(v.current ?? "") ? v.current : "";
    if (v.docker === "missing" || v.docker === "denied") say("docker", "error", `check.docker.${v.docker}`, { user: p.user });
    else if (v.docker) say("docker", "ok", "check.docker.ok", { version: v.docker });
    if (v.compose === "missing") say("docker", "error", "check.compose.missing");
    if (v.dir) { if (v.dir === "ok") say("folder", "ok", "check.dir.ok", { dir: p.dir }); else say("folder", "error", `check.dir.${v.dir}`, { dir: p.dir }); }
    if (v.free) { const mb = Math.floor(Number(v.free) / 1024); say("folder", mb < 1024 ? "warn" : "ok", mb < 1024 ? "check.disk.low" : "check.disk.ok", { mb: String(mb) }); }
    if (v.file === "ok") say("file", "ok", "check.file.ok", { file: p.composeFile }); else if (v.file) say("file", "error", `check.file.${v.file}`, { file: p.composeFile });
    if (v.tagged === "no") say("file", "error", "check.file.untagged", { file: p.composeFile });
    for (const image of images) run.add("file", "info", { key: "check.image", args: { image } });
    if (v.lock) say("lock", run.info.kind === "check" ? "warn" : "error", "check.lock");
    if (v.file) { if (current) say("back", "ok", "check.back.ok", { tag: current }); else say("back", "warn", "check.back.none"); }
    if (!p.healthUrl && !p.healthPort) say("health", "warn", "check.health.containers"); else say("health", "ok", "check.health.ok", { target: p.healthUrl || `${p.healthPort}` });
    if (code !== 0 || !v.docker) { blocked = true; run.add("check", "error", { key: "check.broken", args: { code: String(code) } }); }
    return { blocked };
  }

  private async deploy(run: Run, p: Profile): Promise<Status> {
    const back = run.info.kind === "rollback";
    const seen = await this.check(run, p);
    if (seen.blocked) return "blocked";
    const id = run.info.id;
    const lock = await this.script(run, p, "lock", LOCK, { RUN: id }, { onLine: undefined });
    if (lock.code !== 0) { run.add("lock", "error", { key: lock.code === 9 ? "check.lock" : "log.lockFailed" }); return "blocked"; }
    run.add("lock", "ok", { key: "log.locked" });
    try {
      // Read again under the lock: somebody else may have finished a deployment since the check.
      const { values } = answers(lock.out);
      const current = isTag(values.current ?? "") ? values.current : "", previous = isTag(values.previous ?? "") ? values.previous : "";
      if (back) {
        if (!previous) { run.add("back", "error", { key: "log.noPrevious" }); return "blocked"; }
        run.info.tag = previous;
      }
      run.info.from = current;
      const tag = run.info.tag;
      if (!back) {
        run.add("pull", "info", { key: "log.pull", args: { tag } });
        const pull = await this.script(run, p, "pull", PULL, { TAG: tag }, { timeoutMs: 30 * 60_000 });
        if (pull.code !== 0) { run.add("pull", "error", { key: "log.pullFailed" }); return "failed"; }
        run.add("pull", "ok", { key: "log.pulled" });
      }
      const failure = await this.bring(run, p, tag);
      if (!failure) {
        await this.commit(run, p, tag, current === tag ? previous : current);
        run.add("done", "ok", { key: back ? "log.backDone" : "log.done", args: { tag } });
        return "success";
      }
      run.add("health", "error", { key: failure, args: { tag } });
      if (!current || current === tag) { run.add("back", "error", { key: "log.nothingToGoBack" }); return "failed"; }
      run.add("back", "warn", { key: "log.goingBack", args: { tag: current } });
      // The way back is not interrupted by the wish to stop that may have caused it.
      const second = await this.bring(run, p, current, true);
      if (second) { run.add("back", "error", { key: "log.backFailed", args: { tag: current } }); return "rollback_failed"; }
      run.add("back", "ok", { key: "log.wentBack", args: { tag: current } });
      return "rolled_back";
    } finally {
      // With its own signal: the lock also goes away after a stop.
      await this.ssh.run(p, UNLOCK, { RUN: id }, { timeoutMs: 30_000 }).catch(() => run.add("lock", "warn", { key: "log.lockLeft" }));
    }
  }

  private async commit(run: Run, p: Profile, tag: string, previous: string): Promise<void> {
    const r = await this.script(run, p, "done", COMMIT, { TAG: tag, PREVIOUS: previous }, { signal: undefined });
    if (r.code !== 0) throw new AppError("error.state");
  }

  /** Starts a release and waits until it is healthy. Returns the reason when it is not. */
  private async bring(run: Run, p: Profile, tag: string, always = false): Promise<string | undefined> {
    const signal = always ? undefined : run.stop.signal;
    run.add("up", "info", { key: "log.up", args: { tag } });
    run.busy = true;
    try {
      const up = await this.script(run, p, "up", UP, { TAG: tag }, { timeoutMs: 10 * 60_000, signal: undefined });
      if (up.code !== 0) return "log.upFailed";
    } catch (e) {
      // The connection broke: nobody knows how far the server got, so it counts as a failure.
      if (!(e instanceof AppError)) throw e;
      run.add("up", "error", { key: e.key, args: e.args });
      return "log.upFailed";
    } finally { run.busy = false; }
    if (run.stopWanted && !always) { run.stop.abort(); return "log.stopped"; }
    run.add("up", "ok", { key: "log.started" });

    let last = "";
    for (let i = 1; i <= p.healthTries; i++) {
      let result: { ok: boolean; text: string };
      try { result = await this.look(run, p, signal); } catch (e) {
        if (e instanceof AppError && e.key === "error.cancelled") return "log.stopped";
        result = { ok: false, text: e instanceof AppError ? e.key : (e as Error).message };
      }
      if (result.text !== last || result.ok) run.add("health", result.ok ? "ok" : "info", { key: "log.health", args: { n: String(i), of: String(p.healthTries), text: result.text } });
      last = result.text;
      if (result.ok) return undefined;
      if (i < p.healthTries) try { await wait(this.pauseMs, signal); } catch { return "log.stopped"; }
    }
    return "log.unhealthy";
  }

  private async look(run: Run, p: Profile, signal: AbortSignal | undefined): Promise<{ ok: boolean; text: string }> {
    const services = await this.services(p, signal);
    const state = judge(services);
    const parts = [services.map((s) => `${s.name}: ${s.health || s.state}`).join(", ") || "-"];
    const probes = state === "ok" ? await this.probe(p, signal) : [];
    for (const x of probes) parts.push(`${x.target}: ${x.detail}`);
    return { ok: state === "ok" && probes.every((x) => x.ok), text: parts.join("; ") };
  }

  async services(p: Profile, signal?: AbortSignal): Promise<Service[]> {
    const r = await this.ssh.run(p, SERVICES, {}, { timeoutMs: 60_000, signal });
    if (r.code !== 0) throw new AppError("error.remote", { detail: r.err.trim().split(/\r?\n/).pop()?.slice(0, 300) ?? "" });
    return parseServices(r.out);
  }

  async probe(p: Profile, signal?: AbortSignal): Promise<Probe[]> {
    if (!p.healthUrl && !p.healthPort) return [];
    if (p.healthFrom === "here") return Promise.all([...(p.healthUrl ? [probeHttp(p.healthUrl)] : []), ...(p.healthPort ? [probeTcp(p.host, p.healthPort)] : [])]);
    const start = performance.now();
    const { values: v } = answers((await this.ssh.run(p, PROBE, { URL: p.healthUrl, PORT: String(p.healthPort) }, { timeoutMs: 30_000, signal })).out);
    const ms = Math.round(performance.now() - start), list: Probe[] = [];
    if (p.healthUrl) list.push({ ok: Number(v.http) >= 200 && Number(v.http) < 400, kind: "http", target: p.healthUrl, detail: v.http === "notool" ? "curl/wget?" : `HTTP ${v.http ?? 0}`, ms });
    if (p.healthPort) list.push({ ok: v.tcp === "ok", kind: "tcp", target: `127.0.0.1:${p.healthPort}`, detail: v.tcp === "ok" ? "open" : v.tcp === "notool" ? "nc/bash?" : "closed", ms });
    return list;
  }

  private async logs(run: Run, p: Profile, service: string): Promise<Status> {
    const r = await this.script(run, p, "logs", remote.LOGS, { SERVICE: service }, { timeoutMs: undefined });
    return r.code === 0 ? "success" : "failed";
  }

  private async control(run: Run, p: Profile, service: string, action: string): Promise<Status> {
    run.add("control", "info", { key: `log.${action}`, args: { service } });
    const r = await this.script(run, p, "control", remote.CONTROL, { SERVICE: service, DO: action }, { timeoutMs: 5 * 60_000 });
    run.add("control", r.code === 0 ? "ok" : "error", { key: r.code === 0 ? "log.controlDone" : "log.controlFailed" });
    return r.code === 0 ? "success" : "failed";
  }

  async readFile(p: Profile): Promise<string | null> {
    const r = await this.ssh.run(p, remote.READ_FILE, {}, { timeoutMs: 60_000 });
    if (r.code === 8) return null;
    if (r.code !== 0) throw new AppError("error.remote", { detail: r.err.trim().slice(0, 300) });
    return r.out;
  }
  async writeFile(p: Profile, content: string): Promise<void> {
    const r = await this.ssh.run(p, remote.WRITE_FILE, { CONTENT: content, RUN: randomUUID() }, { timeoutMs: 60_000 });
    if (r.code === 7) throw new AppError("error.fileExists", { file: p.composeFile });
    if (r.code !== 0) throw new AppError("error.remote", { detail: r.err.trim().slice(0, 300) });
  }
}

const wait = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new AppError("error.cancelled"));
  const stop = () => { clearTimeout(timer); reject(new AppError("error.cancelled")); };
  const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
  signal?.addEventListener("abort", stop, { once: true });
});
