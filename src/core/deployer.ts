import crypto from "node:crypto";
import { probeHttp, probeTcp, type HealthProbeResult } from "./health.ts";
import { buildSshComposeArgv, validateProfileSecurity, validateReleaseTag } from "./sshDocker.ts";
import type { DeployProfile, DeployStore, DeploymentRecord } from "./store.ts";

export interface DeployExecutor {
  applyRelease(profile: DeployProfile, releaseTag: string, argv: { file: string; args: string[] }): Promise<{ ok: boolean; output: string }>;
}

export const dryRunExecutor: DeployExecutor = {
  async applyRelease(_profile, releaseTag, argv) {
    return {
      ok: true,
      output: `[DRY-RUN] Would execute: ${argv.file} ${argv.args.join(" ")} (release ${releaseTag})`,
    };
  },
};

export async function runHealthChecks(profile: DeployProfile): Promise<HealthProbeResult[]> {
  const results: HealthProbeResult[] = [];
  if (profile.healthUrl) {
    results.push(await probeHttp(profile.healthUrl, 2500));
  }
  if (profile.healthTcpPort > 0 && !profile.healthUrl) {
    const host = profile.sshHost === "127.0.0.1" || profile.sshHost === "localhost" ? "127.0.0.1" : profile.sshHost;
    results.push(await probeTcp(host, profile.healthTcpPort, 2000));
  }
  return results;
}

export async function executeDeployment(
  store: DeployStore,
  profileId: string,
  releaseTag: string,
  options?: { dryRun?: boolean; executor?: DeployExecutor; runHealthCheck?: boolean }
): Promise<{ record: DeploymentRecord; profile: DeployProfile; health: HealthProbeResult[] }> {
  const profile = store.getProfile(profileId);
  if (!profile) throw new Error(`Profile '${profileId}' not found.`);

  validateProfileSecurity(profile);
  const tag = validateReleaseTag(releaseTag);
  const startedUtc = new Date().toISOString();
  const logs: string[] = [];
  const log = (msg: string) => logs.push(`[${new Date().toISOString()}] ${msg}`);

  const argv = buildSshComposeArgv(profile, tag);
  log(`Pre-flight validated profile '${profile.name}' (${profile.environment}) for release ${tag}.`);
  log(`Prepared command: ${argv.file} ${argv.args.join(" ")}`);

  if (options?.dryRun) {
    const sim = await dryRunExecutor.applyRelease(profile, tag, argv);
    log(sim.output);
    const rec: DeploymentRecord = {
      id: crypto.randomUUID(),
      profileId: profile.id,
      releaseTag: tag,
      action: "dry_run",
      status: "dry_run",
      startedUtc,
      finishedUtc: new Date().toISOString(),
      logText: logs.join("\n"),
    };
    store.addDeployment(rec);
    return { record: rec, profile, health: [] };
  }

  const prevRelease = profile.activeRelease;
  const exec = options?.executor ?? dryRunExecutor;
  const applyRes = await exec.applyRelease(profile, tag, argv);
  log(applyRes.output);

  if (!applyRes.ok) {
    log(`ERROR: Deployment failed. Active release remains ${prevRelease}.`);
    const rec: DeploymentRecord = {
      id: crypto.randomUUID(),
      profileId: profile.id,
      releaseTag: tag,
      action: "deploy",
      status: "failed",
      startedUtc,
      finishedUtc: new Date().toISOString(),
      logText: logs.join("\n"),
    };
    store.addDeployment(rec);
    return { record: rec, profile, health: [] };
  }

  // Tentatively update active/previous release
  let updated = store.upsertProfile({
    ...profile,
    previousRelease: prevRelease,
    activeRelease: tag,
  });

  const health = options?.runHealthCheck !== false ? await runHealthChecks(updated) : [];
  for (const h of health) {
    log(`Health [${h.kind.toUpperCase()}] ${h.target}: ${h.detail}`);
  }

  const anyFailed = health.some((h) => !h.ok);
  if (anyFailed && prevRelease) {
    log(`HEALTH CHECK FAILED — initiating automatic safe rollback to ${prevRelease}...`);
    const rbArgv = buildSshComposeArgv(updated, prevRelease);
    const rbRes = await exec.applyRelease(updated, prevRelease, rbArgv);
    log(rbRes.output);
    updated = store.upsertProfile({
      ...updated,
      activeRelease: prevRelease,
      previousRelease: profile.previousRelease,
    });
    log(`Rollback complete. Restored active release: ${prevRelease}.`);
    const rec: DeploymentRecord = {
      id: crypto.randomUUID(),
      profileId: profile.id,
      releaseTag: tag,
      action: "deploy",
      status: "rolled_back",
      startedUtc,
      finishedUtc: new Date().toISOString(),
      logText: logs.join("\n"),
    };
    store.addDeployment(rec);
    return { record: rec, profile: updated, health };
  }

  log(`Deployment succeeded. Active release is now ${tag}.`);
  const rec: DeploymentRecord = {
    id: crypto.randomUUID(),
    profileId: profile.id,
    releaseTag: tag,
    action: "deploy",
    status: "success",
    startedUtc,
    finishedUtc: new Date().toISOString(),
    logText: logs.join("\n"),
  };
  store.addDeployment(rec);
  return { record: rec, profile: updated, health };
}

export async function executeManualRollback(
  store: DeployStore,
  profileId: string,
  executor: DeployExecutor = dryRunExecutor
): Promise<{ record: DeploymentRecord; profile: DeployProfile }> {
  const profile = store.getProfile(profileId);
  if (!profile) throw new Error(`Profile '${profileId}' not found.`);
  if (!profile.previousRelease) throw new Error("No previous release recorded for rollback.");

  const target = profile.previousRelease;
  const current = profile.activeRelease;
  const startedUtc = new Date().toISOString();
  const argv = buildSshComposeArgv(profile, target);
  const res = await executor.applyRelease(profile, target, argv);
  const logText = [
    `[${startedUtc}] Manual rollback requested: ${current} -> ${target}`,
    `[${new Date().toISOString()}] ${res.output}`,
  ].join("\n");

  const updated = store.upsertProfile({
    ...profile,
    activeRelease: target,
    previousRelease: current,
  });
  const rec: DeploymentRecord = {
    id: crypto.randomUUID(),
    profileId: profile.id,
    releaseTag: target,
    action: "rollback",
    status: res.ok ? "rolled_back" : "failed",
    startedUtc,
    finishedUtc: new Date().toISOString(),
    logText,
  };
  store.addDeployment(rec);
  return { record: rec, profile: updated };
}
