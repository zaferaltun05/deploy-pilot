import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { executeDeployment, executeManualRollback } from "../src/core/deployer.ts";
import { probeHttp, probeTcp } from "../src/core/health.ts";
import { buildSshComposeArgv, generateComposeYaml, validateReleaseTag } from "../src/core/sshDocker.ts";
import { DeployStore } from "../src/core/store.ts";
import { createDeployServer } from "../src/server/httpServer.ts";

describe("DeployPilot SSH/Docker builders & security validation", () => {
  it("builds safe SSH BatchMode argv and rejects shell injection in host or tag", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-unit-"));
    const store = new DeployStore(path.join(tmp, "dp.db"));
    try {
      const prof = store.getProfile("prof-staging")!;
      const argv = buildSshComposeArgv(prof, "v1.5.0");
      assert.equal(argv.file, "ssh");
      assert.ok(argv.args.includes("BatchMode=yes"));
      assert.ok(generateComposeYaml(prof, "v1.5.0").includes("ghcr.io/example/web-api:v1.5.0"));

      assert.throws(() => validateReleaseTag("v1.0; rm -rf /"), /Invalid release tag/);
      assert.throws(
        () => buildSshComposeArgv({ ...prof, sshHost: "host;whoami" }, "v1.0.0"),
        /Unsafe SSH host/
      );
    } finally {
      store.close();
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});

describe("DeployPilot real HTTP/TCP probes & automatic safe rollback", () => {
  it("passes healthy HTTP/TCP probes and automatically rolls back on HTTP 503 failure", async () => {
    let healthy = true;
    const mockApp = http.createServer((_req, res) => {
      res.writeHead(healthy ? 200 : 503);
      res.end(healthy ? "ok" : "failing");
    });
    await new Promise<void>((resolve) => mockApp.listen(0, "127.0.0.1", resolve));
    const appPort = (mockApp.address() as net.AddressInfo).port;

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-rb-"));
    const store = new DeployStore(path.join(tmp, "dp.db"));
    try {
      // Real HTTP & TCP probes
      const hOk = await probeHttp(`http://127.0.0.1:${appPort}/health`);
      assert.equal(hOk.ok, true);
      assert.equal(hOk.statusCode, 200);

      const tcpOk = await probeTcp("127.0.0.1", appPort);
      assert.equal(tcpOk.ok, true);

      // Configure profile pointing to local mock server
      const prof = store.upsertProfile({
        ...store.getProfile("prof-staging")!,
        sshHost: "127.0.0.1",
        healthUrl: `http://127.0.0.1:${appPort}/health`,
        activeRelease: "v1.0.0",
        previousRelease: "",
      });

      // 1. Healthy deploy v1.1.0 succeeds
      const okDeploy = await executeDeployment(store, prof.id, "v1.1.0", { dryRun: false });
      assert.equal(okDeploy.record.status, "success");
      assert.equal(okDeploy.profile.activeRelease, "v1.1.0");
      assert.equal(okDeploy.profile.previousRelease, "v1.0.0");

      // 2. Unhealthy deploy v1.2.0 triggers automatic rollback to v1.1.0!
      healthy = false;
      const failDeploy = await executeDeployment(store, prof.id, "v1.2.0", { dryRun: false });
      assert.equal(failDeploy.record.status, "rolled_back");
      assert.equal(failDeploy.profile.activeRelease, "v1.1.0");
      assert.match(failDeploy.record.logText, /automatic safe rollback to v1\.1\.0/i);

      // 3. Manual rollback restores v1.0.0
      const manual = await executeManualRollback(store, prof.id);
      assert.equal(manual.profile.activeRelease, "v1.0.0");
    } finally {
      store.close();
      await new Promise<void>((resolve) => mockApp.close(() => resolve()));
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});

describe("DeployPilot localization & HTTP server security", () => {
  it("has 100% EN/TR key parity and enforces Host/Origin/Content-Type", async () => {
    const en = JSON.parse(fs.readFileSync(path.resolve("src/web/locales/en.json"), "utf8"));
    const tr = JSON.parse(fs.readFileSync(path.resolve("src/web/locales/tr.json"), "utf8"));
    assert.deepEqual(Object.keys(en).sort(), Object.keys(tr).sort());

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-srv-"));
    const srv = createDeployServer(path.resolve("src/web"), path.resolve("assets"), path.join(tmp, "dp.db"));
    const { host, port } = await srv.start("127.0.0.1", 0);
    const base = `http://${host}:${port}`;
    try {
      const evil = await fetch(`${base}/api/deploy`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
        body: JSON.stringify({ profileId: "prof-staging", releaseTag: "v2.0.0", dryRun: true }),
      });
      assert.equal(evil.status, 403);

      const badCt = await fetch(`${base}/api/deploy`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: "{}",
      });
      assert.equal(badCt.status, 415);

      const ok = await fetch(`${base}/api/deploy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: "prof-staging", releaseTag: "v2.0.0", dryRun: true }),
      });
      assert.equal(ok.status, 200);
      const data = (await ok.json()) as { record: { status: string } };
      assert.equal(data.record.status, "dry_run");
    } finally {
      await srv.stop();
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
