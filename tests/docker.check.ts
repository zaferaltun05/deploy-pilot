// Deploys to a real Docker engine through a real OpenSSH server. Linux only: npm run test:docker
// Starts a registry and one application on 127.0.0.1 and removes both at the end. The images come from Docker Hub (registry, busybox).
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { composeFile } from "../src/core/compose.ts";
import { Deployer, type Kind, type Run } from "../src/core/deploy.ts";
import type { Profile } from "../src/core/profile.ts";
import { Ssh } from "../src/core/ssh.ts";
import { Store } from "../src/core/store.ts";

const work = fs.mkdtempSync(path.join(os.tmpdir(), "deploypilot-docker-"));
const file = (name: string) => path.join(work, name);
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const freePort = () => new Promise<number>((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); }); });
const registry = `deploypilot-registry-${process.pid}`, dir = file("shop");
let profile: Profile, store: Store, d: Deployer, image: string, sshd: ReturnType<typeof spawn>, sshdLog = "";
const go = async (kind: Kind, tag = "", more: object = {}, p = profile): Promise<Run> => { const r = d.start(p, kind, { tag, ...more }); await r.finished; return r; };
const expect = (r: Run, status: string) => assert.equal(r.info.status, status, JSON.stringify(r.log, null, 1));
const answer = async () => (await fetch(profile.healthUrl.replace("/health", "/"))).text();
const state = () => fs.readFileSync(path.join(dir, ".deploypilot/state"), "utf8");

before(async () => {
  const [sshPort, registryPort, appPort] = [await freePort(), await freePort(), await freePort()];
  docker("run", "-d", "--name", registry, "-p", `127.0.0.1:${registryPort}:5000`, "registry:2");
  image = `localhost:${registryPort}/shop/web`;
  // Three releases: two that work and one that starts but has no health page.
  for (const tag of ["1.0", "1.1", "sick"]) {
    const context = file(`image-${tag}`);
    fs.mkdirSync(context);
    fs.writeFileSync(path.join(context, "index.html"), `release ${tag}`);
    fs.writeFileSync(path.join(context, "Dockerfile"), `FROM busybox:1.37\nCOPY index.html /www/index.html\n${tag === "sick" ? "" : "RUN echo ok > /www/health\n"}CMD ["sh", "-c", "echo serving ${tag}; exec httpd -f -p 80 -h /www"]\n`);
    docker("build", "-q", "-t", `${image}:${tag}`, context);
    for (let i = 0; ; i++) try { docker("push", "-q", `${image}:${tag}`); break; } catch (e) { if (i > 20) throw e; await new Promise((r) => setTimeout(r, 500)); }
    docker("rmi", `${image}:${tag}`); // so that every deployment really has to pull
  }
  for (const name of ["host_key", "client_key"]) execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", file(name)]);
  sshd = spawn("/usr/sbin/sshd", ["-D", "-e", "-f", "/dev/null", "-p", String(sshPort), "-h", file("host_key"), "-o", "ListenAddress=127.0.0.1", "-o", `AuthorizedKeysFile=${file("client_key.pub")}`,
    "-o", "StrictModes=no", "-o", "PasswordAuthentication=no", "-o", "PidFile=none"], { stdio: ["ignore", "ignore", "pipe"] });
  sshd.stderr!.on("data", (c) => (sshdLog += c));
  const data = file("data");
  fs.mkdirSync(data);
  store = new Store(path.join(data, "x.sqlite"));
  const ssh = new Ssh(data);
  d = new Deployer(store, ssh, 500);
  profile = { id: "shop", name: "Shop", environment: "test", host: "127.0.0.1", port: sshPort, user: os.userInfo().username, keyPath: file("client_key"), dir, composeFile: "compose.yaml",
    healthUrl: `http://127.0.0.1:${appPort}/health`, healthPort: appPort, healthFrom: "server", healthTries: 10 };
  for (let i = 0; !sshdLog.includes("listening"); i++) { assert.ok(i < 100, `sshd did not start\n${sshdLog}`); await new Promise((r) => setTimeout(r, 100)); }
  ssh.trust(profile, (await ssh.scan(profile)).lines);
  await d.writeFile(profile, composeFile({ service: "web", image, outside: appPort, inside: 80 }));
});
after(() => {
  try { execFileSync("docker", ["compose", "-f", path.join(dir, "compose.yaml"), "down", "-t", "1"], { env: { ...process.env, RELEASE_TAG: "1.0" }, stdio: "ignore" }); } catch { /* never started */ }
  try { docker("rm", "-f", "-v", registry); } catch { /* never started */ }
  for (const tag of ["1.0", "1.1", "sick"]) try { docker("rmi", `${image}:${tag}`); } catch { /* not pulled */ }
  sshd?.kill();
  store?.close();
  fs.rmSync(work, { recursive: true, force: true });
});

test("the check names the real engine and the image", async () => {
  const r = await go("check", "1.0");
  expect(r, "ready");
  const engine = r.log.find((e) => e.key === "check.docker.ok")?.args?.version;
  assert.equal(engine, docker("version", "--format", "{{.Server.Version}}"));
  assert.ok(r.log.some((e) => e.key === "check.image" && e.args?.image === `${image}:1.0`));
  console.log(`Docker ${engine}, Compose ${docker("compose", "version", "--short")}`);
});

test("two deployments and the way back", async () => {
  expect(await go("deploy", "1.0"), "success");
  assert.equal(await answer(), "release 1.0");
  expect(await go("deploy", "1.1", {}, { ...profile, healthFrom: "here" }), "success");
  assert.equal(await answer(), "release 1.1");
  assert.equal(state(), "current=1.1\nprevious=1.0\n");
  expect(await go("rollback"), "success");
  assert.equal(await answer(), "release 1.0");
});

test("a release without health goes back by itself, a missing one changes nothing", async () => {
  expect(await go("deploy", "sick", {}, { ...profile, healthTries: 3 }), "rolled_back");
  assert.equal(await answer(), "release 1.0");
  const before = docker("ps", "-q", "--filter", `ancestor=${image}:1.0`);
  assert.ok(before);
  expect(await go("deploy", "no-such-tag"), "failed");
  assert.equal(docker("ps", "-q", "--filter", `ancestor=${image}:1.0`), before);
  assert.equal(state(), "current=1.0\nprevious=1.1\n");
});

test("services, logs and control", async () => {
  const [web] = await d.services(profile);
  assert.deepEqual([web.name, web.image, web.state], ["web", `${image}:1.0`, "running"]);
  const logs = d.start(profile, "logs", { service: "web" });
  for (let i = 0; i < 100 && !logs.log.some((e) => e.text?.includes("serving 1.0")); i++) await new Promise((r) => setTimeout(r, 100));
  logs.cancel();
  await logs.finished;
  assert.ok(logs.log.some((e) => e.text?.includes("serving 1.0")), JSON.stringify(logs.log));
  expect(await go("control", "", { service: "web", action: "stop" }), "success");
  assert.equal((await d.services(profile))[0].state, "exited");
  expect(await go("control", "", { service: "web", action: "start" }), "success");
  assert.equal(await answer(), "release 1.0");
});
