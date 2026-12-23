import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Profile } from "./profile.ts";

export type Status = "running" | "success" | "ready" | "blocked" | "failed" | "rolled_back" | "rollback_failed" | "cancelled" | "interrupted";
export interface LogEvent { t: string; step: string; level: "info" | "ok" | "warn" | "error" | "out"; key?: string; args?: Record<string, string>; text?: string }
export interface RunInfo { id: string; profileId: string; profileName: string; kind: string; tag: string; from: string; status: Status; started: string; finished: string }

/** Profiles and history in one SQLite file. */
export class Store {
  private db: DatabaseSync;

  constructor(file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    const { user_version: version } = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (version > 1) { this.db.close(); throw new Error("The data file was written by a newer DeployPilot version."); }
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, profile TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, tag TEXT NOT NULL, origin TEXT NOT NULL,
        status TEXT NOT NULL, started TEXT NOT NULL, finished TEXT NOT NULL, log TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runs_started ON runs(started);
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      PRAGMA user_version=1;`);
    // A run that was active when the program ended has no known result.
    this.db.exec("UPDATE runs SET status='interrupted' WHERE status='running'");
    this.db.exec("DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY started DESC LIMIT 500)");
  }

  close(): void { this.db.close(); }

  profiles(): Profile[] {
    return (this.db.prepare("SELECT json FROM profiles").all() as { json: string }[]).map((r) => JSON.parse(r.json) as Profile).sort((a, b) => a.name.localeCompare(b.name));
  }
  profile(id: string): Profile | undefined { return this.profiles().find((p) => p.id === id); }
  saveProfile(p: Profile): void { this.db.prepare("INSERT INTO profiles VALUES(?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json").run(p.id, JSON.stringify(p)); }
  deleteProfile(id: string): void { this.db.prepare("DELETE FROM profiles WHERE id=?").run(id); }
  /** All or none. */
  addProfiles(list: Profile[]): void {
    this.db.exec("BEGIN");
    try { list.forEach((p) => this.saveProfile(p)); this.db.exec("COMMIT"); } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  saveRun(r: RunInfo, log: LogEvent[]): void {
    this.db.prepare("INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, tag=excluded.tag, origin=excluded.origin, finished=excluded.finished, log=excluded.log")
      .run(r.id, r.profileId, r.profileName, r.kind, r.tag, r.from, r.status, r.started, r.finished, JSON.stringify(log));
  }
  runs(limit = 100): RunInfo[] {
    return (this.db.prepare("SELECT * FROM runs ORDER BY started DESC LIMIT ?").all(limit) as Record<string, string>[]).map(info);
  }
  run(id: string): (RunInfo & { log: LogEvent[] }) | undefined {
    const row = this.db.prepare("SELECT * FROM runs WHERE id=?").get(id) as Record<string, string> | undefined;
    return row && { ...info(row), log: JSON.parse(row.log) as LogEvent[] };
  }

  setting(key: string): string | undefined { return (this.db.prepare("SELECT value FROM settings WHERE key=?").get(key) as { value: string } | undefined)?.value; }
  setSetting(key: string, value: string): void { this.db.prepare("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value); }
}

const info = (r: Record<string, string>): RunInfo => ({ id: r.id, profileId: r.profile, profileName: r.name, kind: r.kind, tag: r.tag, from: r.origin, status: r.status as Status, started: r.started, finished: r.finished });
