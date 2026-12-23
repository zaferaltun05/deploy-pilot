// Unpacks the package into an empty folder, starts it like a user would and talks to it.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const out = path.join(root, "releases", version), win = process.platform === "win32";
const [sum, zip] = fs.readFileSync(path.join(out, "SHA256SUMS.txt"), "utf8").trim().split("  ");
assert.equal(createHash("sha256").update(fs.readFileSync(path.join(out, zip))).digest("hex"), sum);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploypilot smoke-"));
if (win) execFileSync(path.join(process.env.SystemRoot, "System32", "tar.exe"), ["-xf", path.join(out, zip), "-C", dir]); else execFileSync("unzip", ["-q", path.join(out, zip), "-d", dir]);
const app = path.join(dir, `DeployPilot-${version}`), env = { ...process.env, DEPLOYPILOT_PORT: "47931" };
delete env.DEPLOYPILOT_DATA;
const child = win ? spawn(`"${path.join(app, "start-deploypilot.cmd")}" --no-open`, { cwd: os.tmpdir(), env, shell: true, windowsHide: true }) : spawn(path.join(app, "start-deploypilot.sh"), ["--no-open"], { cwd: os.tmpdir(), env });
try {
  let text = "";
  const url = await new Promise((ok, bad) => { const read = (c) => { text += c; const m = /http:\/\/\S+/.exec(text); if (m) ok(m[0]); }; child.stdout.on("data", read); child.stderr.on("data", read); setTimeout(() => bad(new Error(`No start: ${text}`)), 20000).unref(); });
  const base = new URL(url).origin, first = await fetch(url, { redirect: "manual" }), headers = { cookie: first.headers.get("set-cookie").split(";")[0] };
  assert.equal((await fetch(base)).status, 401);
  for (const f of ["/", "/app.js", "/styles.css", "/logo.svg", "/icon.svg", "/locales/en.json", "/locales/tr.json"]) assert.equal((await fetch(base + f, { headers })).status, 200, f);
  const state = await (await fetch(`${base}/api/state`, { headers })).json();
  assert.deepEqual([state.version, state.profiles, state.runs], [version, [], []]);
  assert.ok(fs.existsSync(path.join(app, "data", "deploypilot.sqlite")), "data lies next to the program");
  console.log(`${zip}: starts from another folder, serves the page, keeps its data`);
} finally {
  const end = new Promise((r) => child.once("exit", r));
  if (win) execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); else child.kill();
  await end;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
