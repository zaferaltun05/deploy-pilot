import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = process.cwd();
const zipPath = path.join(root, "releases", "v1.0.0", "DeployPilot-v1.0.0-portable.zip");
assert.ok(fs.existsSync(zipPath), `Missing zip: ${zipPath}`);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "deploypilot-smoke-"));
try {
  if (process.platform === "win32") {
    execFileSync("powershell.exe", [
      "-NoProfile",
      "-Command",
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${zipPath}', '${tmpDir}')`,
    ]);
  } else {
    execFileSync("unzip", ["-q", zipPath, "-d", tmpDir]);
  }

  const proc = spawn(process.execPath, [path.join(tmpDir, "src", "server", "index.ts")], {
    cwd: tmpDir,
    env: { ...process.env, DEPLOYPILOT_HOST: "127.0.0.1", DEPLOYPILOT_PORT: "47909", DEPLOYPILOT_DB: path.join(tmpDir, "data", "dp.db") },
    stdio: "ignore",
  });

  try {
    let ok = false;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 150));
      try {
        const res = await fetch("http://127.0.0.1:47909/api/state");
        if (res.status === 200) {
          const data = await res.json();
          assert.ok(data.profiles.length >= 2);
          ok = true;
          break;
        }
      } catch {
        // retry
      }
    }
    assert.ok(ok, "Unpacked DeployPilot package failed to start");
    console.log("SMOKE PASS: DeployPilot portable zip starts from empty folder and serves SQLite profiles.");
  } finally {
    proc.kill();
    await new Promise((r) => setTimeout(r, 200));
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}
