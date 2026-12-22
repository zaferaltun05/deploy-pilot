import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface DeployProfile {
  id: string;
  name: string;
  environment: string;
  sshHost: string;
  sshPort: number;
  sshUser: string;
  sshKeyPath: string;
  deployDir: string;
  composeFile: string;
  imageName: string;
  healthUrl: string;
  healthTcpPort: number;
  activeRelease: string;
  previousRelease: string;
  updatedUtc: string;
}

export interface DeploymentRecord {
  id: string;
  profileId: string;
  releaseTag: string;
  action: "deploy" | "rollback" | "dry_run";
  status: "success" | "rolled_back" | "failed" | "dry_run";
  startedUtc: string;
  finishedUtc: string;
  logText: string;
}

export class DeployStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        environment TEXT NOT NULL,
        ssh_host TEXT NOT NULL,
        ssh_port INTEGER NOT NULL DEFAULT 22,
        ssh_user TEXT NOT NULL,
        ssh_key_path TEXT NOT NULL DEFAULT '',
        deploy_dir TEXT NOT NULL,
        compose_file TEXT NOT NULL DEFAULT 'docker-compose.yml',
        image_name TEXT NOT NULL DEFAULT 'app/service',
        health_url TEXT NOT NULL DEFAULT '',
        health_tcp_port INTEGER NOT NULL DEFAULT 0,
        active_release TEXT NOT NULL DEFAULT 'v1.0.0',
        previous_release TEXT NOT NULL DEFAULT '',
        updated_utc TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS deployments (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        release_tag TEXT NOT NULL,
        action TEXT NOT NULL,
        status TEXT NOT NULL,
        started_utc TEXT NOT NULL,
        finished_utc TEXT NOT NULL,
        log_text TEXT NOT NULL
      );
    `);

    const countRow = this.db.prepare("SELECT COUNT(*) as c FROM profiles").get() as { c: number };
    if (countRow.c === 0) {
      this.seedDefaults();
    }
  }

  close(): void {
    this.db.close();
  }

  private seedDefaults(): void {
    const now = new Date().toISOString();
    this.upsertProfile({
      id: "prof-staging",
      name: "Staging Web API (Example)",
      environment: "staging",
      sshHost: "192.168.50.10",
      sshPort: 22,
      sshUser: "deploy",
      sshKeyPath: "~/.ssh/id_ed25519",
      deployDir: "/srv/staging-api",
      composeFile: "docker-compose.yml",
      imageName: "ghcr.io/example/web-api",
      healthUrl: "http://127.0.0.1:47900/health",
      healthTcpPort: 47900,
      activeRelease: "v1.4.2",
      previousRelease: "v1.4.1",
      updatedUtc: now,
    });
    this.upsertProfile({
      id: "prof-worker",
      name: "Queue Worker Fleet (Example)",
      environment: "production",
      sshHost: "10.20.0.15",
      sshPort: 2222,
      sshUser: "ops",
      sshKeyPath: "~/.ssh/prod_ed25519",
      deployDir: "/srv/queue-worker",
      composeFile: "compose.prod.yml",
      imageName: "ghcr.io/example/worker",
      healthUrl: "",
      healthTcpPort: 6379,
      activeRelease: "v2.1.0",
      previousRelease: "v2.0.9",
      updatedUtc: now,
    });
  }

  listProfiles(): DeployProfile[] {
    const rows = this.db.prepare("SELECT * FROM profiles ORDER BY name").all() as Array<Record<string, unknown>>;
    return rows.map(this.mapProfile);
  }

  getProfile(id: string): DeployProfile | null {
    const row = this.db.prepare("SELECT * FROM profiles WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? this.mapProfile(row) : null;
  }

  upsertProfile(p: Omit<DeployProfile, "updatedUtc"> & { updatedUtc?: string }): DeployProfile {
    const now = p.updatedUtc || new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO profiles (
          id, name, environment, ssh_host, ssh_port, ssh_user, ssh_key_path,
          deploy_dir, compose_file, image_name, health_url, health_tcp_port,
          active_release, previous_release, updated_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name=excluded.name, environment=excluded.environment, ssh_host=excluded.ssh_host,
          ssh_port=excluded.ssh_port, ssh_user=excluded.ssh_user, ssh_key_path=excluded.ssh_key_path,
          deploy_dir=excluded.deploy_dir, compose_file=excluded.compose_file, image_name=excluded.image_name,
          health_url=excluded.health_url, health_tcp_port=excluded.health_tcp_port,
          active_release=excluded.active_release, previous_release=excluded.previous_release,
          updated_utc=excluded.updated_utc`
      )
      .run(
        p.id,
        p.name,
        p.environment,
        p.sshHost,
        p.sshPort,
        p.sshUser,
        p.sshKeyPath,
        p.deployDir,
        p.composeFile,
        p.imageName,
        p.healthUrl,
        p.healthTcpPort,
        p.activeRelease,
        p.previousRelease,
        now
      );
    return this.getProfile(p.id)!;
  }

  addDeployment(rec: DeploymentRecord): void {
    this.db
      .prepare(
        `INSERT INTO deployments (id, profile_id, release_tag, action, status, started_utc, finished_utc, log_text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(rec.id, rec.profileId, rec.releaseTag, rec.action, rec.status, rec.startedUtc, rec.finishedUtc, rec.logText);
  }

  listDeployments(profileId?: string): DeploymentRecord[] {
    const rows = (
      profileId
        ? this.db.prepare("SELECT * FROM deployments WHERE profile_id = ? ORDER BY started_utc DESC LIMIT 50").all(profileId)
        : this.db.prepare("SELECT * FROM deployments ORDER BY started_utc DESC LIMIT 50").all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      profileId: String(r.profile_id),
      releaseTag: String(r.release_tag),
      action: r.action as DeploymentRecord["action"],
      status: r.status as DeploymentRecord["status"],
      startedUtc: String(r.started_utc),
      finishedUtc: String(r.finished_utc),
      logText: String(r.log_text),
    }));
  }

  private mapProfile(r: Record<string, unknown>): DeployProfile {
    return {
      id: String(r.id),
      name: String(r.name),
      environment: String(r.environment),
      sshHost: String(r.ssh_host),
      sshPort: Number(r.ssh_port),
      sshUser: String(r.ssh_user),
      sshKeyPath: String(r.ssh_key_path),
      deployDir: String(r.deploy_dir),
      composeFile: String(r.compose_file),
      imageName: String(r.image_name),
      healthUrl: String(r.health_url),
      healthTcpPort: Number(r.health_tcp_port),
      activeRelease: String(r.active_release),
      previousRelease: String(r.previous_release),
      updatedUtc: String(r.updated_utc),
    };
  }
}
