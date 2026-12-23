import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { composeFile } from "../src/core/compose.ts";
import { judge, parseServices, probeTcp } from "../src/core/health.ts";
import { AppError, checkProfile, checkTag } from "../src/core/profile.ts";
import { quote } from "../src/core/ssh.ts";
import { Store, type RunInfo } from "../src/core/store.ts";

const good = { id: "a", name: "Shop", environment: "test", host: "example.com", port: 22, user: "deploy", keyPath: "", dir: "/srv/shop/", composeFile: "compose.yaml", healthUrl: "", healthPort: 0, healthFrom: "here", healthTries: 5 };

test("a profile is cleaned and unknown fields are dropped", () => {
  const p = checkProfile({ ...good, extra: 1 });
  assert.equal(p.dir, "/srv/shop");
  assert.equal("extra" in p, false);
});

test("dangerous or broken profile values are refused", () => {
  const bad: Record<string, unknown[]> = {
    host: ["-oProxyCommand=calc", "a b", "", "x;y", "a\nb"], user: ["-l", "a@b", "$(id)", ""], port: [0, 70000, "22", 1.5], dir: ["srv", "/", "/a/../etc", "~/", "/a\nb"],
    composeFile: ["../x.yaml", "-f", "a b.yaml"], healthUrl: ["ftp://x", "http://u:p@x/", "javascript:1"], healthTries: [0, 1000], environment: ["prod"], name: ["", "x\u0000", "y".repeat(81)], id: ["../x"],
  };
  for (const [field, values] of Object.entries(bad)) for (const value of values) assert.throws(() => checkProfile({ ...good, [field]: value }), AppError, `${field}=${JSON.stringify(value)}`);
  assert.throws(() => checkProfile(null), AppError);
});

test("release tags follow the rules of Docker", () => {
  for (const t of ["1.2.3", "sha-abc_1", "latest"]) assert.equal(checkTag(t), t);
  for (const t of ["", "-x", ".x", "a b", "a;b", "$(id)", "a/b", "x".repeat(129), 5]) assert.throws(() => checkTag(t), AppError);
});

test("quoted values reach a shell unchanged", () => {
  const value = `a'b "c" $(id) \`id\` \\ $HOME ; & | * ~`;
  const bash = process.platform === "win32" ? path.join(process.env.ProgramFiles!, "Git/bin/bash.exe") : "sh";
  assert.equal(spawnSync(bash, ["-s"], { input: `V=${quote(value)}\nprintf %s "$V"`, encoding: "utf8" }).stdout, value);
});

test("the generated compose file keeps the tag variable and refuses injection", (t) => {
  const file = composeFile({ service: "web", image: "ghcr.io/me/shop", outside: 8080, inside: 80 });
  assert.match(file, /image: "ghcr\.io\/me\/shop:\$\{RELEASE_TAG:\?/);
  assert.match(file, /"127\.0\.0\.1:8080:80"/);
  assert.throws(() => composeFile({ service: "web", image: "x\n    privileged: true", outside: 1, inside: 1 }), AppError);
  assert.throws(() => composeFile({ service: "web: {}", image: "x", outside: 1, inside: 1 }), AppError);
  assert.throws(() => composeFile({ service: "web", image: "x", outside: 0, inside: 1 }), AppError);
  // The client of docker checks the syntax without a running engine.
  if (spawnSync("docker", ["compose", "version"]).status !== 0) return t.diagnostic("docker compose is not installed; syntax not checked by it");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploypilot-compose-"));
  try {
    fs.writeFileSync(path.join(dir, "compose.yaml"), file);
    const run = (env: Record<string, string>) => spawnSync("docker", ["compose", "-f", "compose.yaml", "config", "--images"], { cwd: dir, encoding: "utf8", env: { ...process.env, ...env } });
    assert.equal(run({ RELEASE_TAG: "1.2.3" }).stdout.trim(), "ghcr.io/me/shop:1.2.3");
    assert.notEqual(run({ RELEASE_TAG: "" }).status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("container states are read in both formats and judged", () => {
  const row = (o: object) => JSON.stringify({ Service: "web", Name: "web-1", State: "running", ExitCode: 0, ...o });
  assert.equal(parseServices(`${row({})}\n${row({ Service: "api" })}\n`)[0].name, "api");
  assert.equal(parseServices(`[${row({})}]`).length, 1);
  const j = (...o: object[]) => judge(parseServices(o.map(row).join("\n")));
  assert.equal(j({}), "ok");
  assert.equal(j({}, { State: "exited" }), "ok");
  assert.equal(j({}, { State: "exited", ExitCode: 1 }), "bad");
  assert.equal(j({ State: "restarting" }), "bad");
  assert.equal(j({ Health: "unhealthy" }), "bad");
  assert.equal(j({ Health: "starting" }), "wait");
  assert.equal(judge([]), "bad");
});

test("a closed port is not healthy", async () => { assert.equal((await probeTcp("127.0.0.1", 1)).ok, false); });

test("history survives a restart and an active run becomes interrupted", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploypilot-store-")), file = path.join(dir, "x.sqlite");
  try {
    let s = new Store(file);
    s.saveProfile(checkProfile(good));
    const r: RunInfo = { id: "1", profileId: "a", profileName: "Shop", kind: "deploy", tag: "1", from: "", status: "running", started: "2026-01-01", finished: "" };
    s.saveRun(r, []);
    s.close();
    s = new Store(file);
    assert.equal(s.runs()[0].status, "interrupted");
    assert.equal(s.profiles()[0].name, "Shop");
    s.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
