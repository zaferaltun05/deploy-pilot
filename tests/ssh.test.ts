import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { composeFile } from "../src/core/compose.ts";
import { Deployer, type Kind, type Run } from "../src/core/deploy.ts";
import type { Profile } from "../src/core/profile.ts";
import { Ssh } from "../src/core/ssh.ts";
import { Store } from "../src/core/store.ts";
import { startServer } from "./server.ts";

// Everything here goes through the real ssh program to a real SSH server; only docker is a stand-in.
let s: Awaited<ReturnType<typeof startServer>>, store: Store, ssh: Ssh, d: Deployer;
const keys = (r: Run) => r.log.map((e) => e.key ?? "");
const go = async (kind: Kind, tag = "", p: Profile = s.profile(), more: object = {}) => { const r = d.start(p, kind, { tag, ...more }); await r.finished; return r; };
const state = () => fs.readFileSync(path.join(s.dir, ".deploypilot/state"), "utf8");
const until = async (f: () => boolean, seen: () => unknown = () => "") => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(f(), `waited too long ${JSON.stringify(seen())}`); };

before(async () => {
  s = await startServer();
  const data = path.join(s.work, "data dir");
  fs.mkdirSync(data);
  store = new Store(path.join(data, "x.sqlite"));
  ssh = new Ssh(data);
  d = new Deployer(store, ssh, 50);
});
after(async () => { store?.close(); await s?.stop(); });

test("an unknown server is refused until its key is confirmed", async () => {
  const r = await go("check");
  assert.equal(r.info.status, "failed");
  assert.ok(keys(r).includes("error.hostUnknown"));
  const scan = await ssh.scan(s.profile());
  assert.match(scan.fingerprints.join(), /ED25519 SHA256:/);
  ssh.trust(s.profile(), scan.lines);
  assert.equal(keys(await go("check")).includes("error.hostUnknown"), false);
});

test("connection problems are told apart", async () => {
  assert.ok(keys(await go("check", "", s.profile({ keyPath: s.file("other_key") }))).includes("error.auth"));
  assert.ok(keys(await go("check", "", s.profile({ port: 1 }))).includes("error.unreachable"));
  assert.ok(keys(await go("check", "", s.profile({ host: "no-such-host.invalid" }))).includes("error.resolve"));
});

test("the check blocks a missing folder and a missing file, and changes nothing", async () => {
  let r = await go("deploy", "1.0");
  assert.equal(r.info.status, "blocked");
  assert.ok(keys(r).includes("check.dir.missing"));
  assert.equal(fs.existsSync(s.dir), false);
  fs.mkdirSync(s.dir, { recursive: true });
  r = await go("check");
  assert.ok(keys(r).includes("check.file.missing"));
  assert.deepEqual(fs.readdirSync(s.dir), []);
});

test("a compose file is written once and never replaced", async () => {
  const text = composeFile({ service: "web", image: "example/web", outside: 8080, inside: 80 });
  assert.equal(await d.readFile(s.profile()), null);
  await d.writeFile(s.profile(), text);
  assert.equal(await d.readFile(s.profile()), text);
  await assert.rejects(d.writeFile(s.profile(), "other"), { key: "error.fileExists" });
  assert.deepEqual(fs.readdirSync(s.dir), ["compose.yaml"]);
});

test("a compose file without the tag variable is refused", async () => {
  fs.writeFileSync(path.join(s.dir, "fixed.yaml"), "services:\n  web:\n    image: x:1\n");
  const r = await go("deploy", "1.0", s.profile({ composeFile: "fixed.yaml" }));
  assert.equal(r.info.status, "blocked");
  assert.ok(keys(r).includes("check.file.untagged"));
});

test("deploy, deploy, go back", async () => {
  let r = await go("deploy", "1.0");
  assert.equal(r.info.status, "success", JSON.stringify(r.log));
  assert.ok(r.log.some((e) => e.text === "web Pulled"), "colours are removed");
  assert.equal(state(), "current=1.0\nprevious=\n");
  r = await go("rollback");
  assert.equal(r.info.status, "blocked");
  assert.ok(keys(r).includes("log.noPrevious"));
  assert.equal((await go("deploy", "1.1")).info.status, "success");
  assert.equal(state(), "current=1.1\nprevious=1.0\n");
  r = await go("rollback");
  assert.equal(r.info.status, "success");
  assert.equal(r.info.tag, "1.0");
  assert.equal(state(), "current=1.0\nprevious=1.1\n");
  assert.equal(s.read("running").trim(), "1.0");
  assert.equal(fs.existsSync(path.join(s.dir, ".deploypilot/lock")), false);
  assert.equal(store.run(r.info.id)?.status, "success");
});

test("an unhealthy release goes back by itself", async () => {
  const r = await go("deploy", "bad-2");
  assert.equal(r.info.status, "rolled_back");
  assert.equal(s.read("running").trim(), "1.0");
  assert.equal(state(), "current=1.0\nprevious=1.1\n");
});

test("a release that cannot start goes back, one that cannot be pulled changes nothing", async () => {
  assert.equal((await go("deploy", "broken")).info.status, "rolled_back");
  const calls = s.read("calls").length;
  assert.equal((await go("deploy", "missing")).info.status, "failed");
  assert.doesNotMatch(s.read("calls").slice(calls), / up /);
  assert.equal(s.read("running").trim(), "1.0");
});

test("without a healthy way back the result is not called a success", async () => {
  // Nothing answers on this port, so the old release fails its check too.
  assert.equal((await go("deploy", "1.2", s.profile({ healthUrl: "http://127.0.0.1:1/" }))).info.status, "rollback_failed");
  const dir = path.join(s.work, "apps", "fresh");
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(s.dir, "compose.yaml"), path.join(dir, "compose.yaml"));
  const r = await go("deploy", "bad", s.profile({ dir: "~/apps/fresh" }));
  assert.equal(r.info.status, "failed");
  assert.ok(keys(r).includes("log.nothingToGoBack"));
  await go("deploy", "1.0");
});

test("a second deployment is refused here and on the server", async () => {
  const first = d.start(s.profile(), "deploy", { tag: "slow" });
  assert.throws(() => d.start(s.profile(), "deploy", { tag: "2" }), { key: "error.busy" });
  await until(() => first.log.some((e) => e.text === "pulling slowly"));
  const other = await go("deploy", "2.0", s.profile({ id: "same-folder" }));
  assert.equal(other.info.status, "blocked");
  assert.ok(keys(other).includes("check.lock"));
  first.cancel();
  await first.finished;
  assert.equal(first.info.status, "cancelled");
  assert.equal(fs.existsSync(path.join(s.dir, ".deploypilot/lock")), false);
  assert.equal(s.read("running").trim(), "1.0");
});

test("stopping during the health check goes back", async () => {
  const r = d.start(s.profile({ healthTries: 100 }), "deploy", { tag: "bad-3" });
  await until(() => keys(r).includes("log.health"));
  r.cancel();
  await r.finished;
  assert.equal(r.info.status, "rolled_back");
  assert.ok(keys(r).includes("log.stopped"));
  assert.equal(s.read("running").trim(), "1.0");
});

test("services, probes from the server, logs and control", async () => {
  const p = s.profile({ healthFrom: "server", healthPort: s.appPort });
  assert.equal((await d.services(p))[0].image, "example/web:1.0");
  const probes = await d.probe(p);
  assert.deepEqual(probes.map((x) => [x.kind, x.ok]), [["http", true], ["tcp", true]]);
  assert.equal((await d.probe(s.profile({ healthFrom: "server", healthUrl: "", healthPort: 1 })))[0].ok, false);
  const logs = d.start(p, "logs", { service: "web" });
  await until(() => logs.log.some((e) => e.text?.includes("<b>world</b>")), () => [logs.info, logs.log, s.read("calls").split("\n").slice(-4)]);
  logs.cancel();
  await logs.finished;
  assert.equal(logs.info.status, "cancelled");
  const c = await go("control", "", p, { service: "web", action: "restart" });
  assert.equal(c.info.status, "success");
  assert.match(s.read("calls"), /restart web/);
});

test("an account without access to docker is blocked", async () => {
  fs.writeFileSync(s.file("denied"), "");
  const r = await go("check");
  fs.rmSync(s.file("denied"));
  assert.equal(r.info.status, "blocked");
  assert.ok(keys(r).includes("check.docker.denied"));
});

test("a changed server key is refused", async () => {
  const known = fs.readFileSync(ssh.knownHosts, "utf8");
  ssh.trust(s.profile(), [`x ${fs.readFileSync(s.file("other_key.pub"), "utf8").split(" ").slice(0, 2).join(" ")}`]);
  const r = await go("check");
  fs.writeFileSync(ssh.knownHosts, known);
  assert.ok(keys(r).includes("error.hostChanged"), JSON.stringify(r.log));
});
