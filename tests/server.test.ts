import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { createServer } from "../src/server/httpServer.ts";

const root = path.join(import.meta.dirname, "..");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "deploypilot-http-"));
let app: ReturnType<typeof createServer>, base: string, cookie: string, first: string;
const profile = { id: "a", name: "<img src=x onerror=alert(1)>", environment: "test", host: "127.0.0.1", port: 1, user: "me", keyPath: "", dir: "/srv/a", composeFile: "c.yaml", healthUrl: "", healthPort: 0, healthFrom: "here", healthTries: 1 };

/** fetch() does not allow a foreign Host header, http.request does. */
function ask(target: string, { method = "GET", headers = {}, body = "" }: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(base + target, { method, headers: { cookie, ...headers } }, (res) => { let text = ""; res.on("data", (c) => (text += c)); res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, text })); });
    req.on("error", reject); req.end(body);
  });
}
const post = async (name: string, body: unknown) => { const r = await ask(`/api/${name}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, ...JSON.parse(r.text) }; };

before(async () => {
  app = createServer({ webDir: path.join(root, "src/web"), dataDir, version: "test" });
  first = await app.start(0);
  base = new URL(first).origin;
  cookie = "";
  const r = await ask(first.slice(base.length));
  assert.equal(r.status, 302);
  assert.match(String(r.headers["set-cookie"]), /HttpOnly; SameSite=Strict/);
  cookie = String(r.headers["set-cookie"]).split(";")[0];
});
after(async () => { await app.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("the page and the interface need the key", async () => {
  assert.equal((await ask("/")).status, 200);
  assert.match(String((await ask("/")).headers["content-security-policy"]), /script-src 'self'/);
  for (const c of ["", "deploypilot=wrong", cookie.slice(0, -1)]) {
    assert.equal((await ask("/", { headers: { cookie: c } })).status, 401);
    assert.equal((await ask("/api/state", { headers: { cookie: c } })).status, 401);
  }
  assert.equal((await ask("/?key=wrong", { headers: { cookie: "" } })).status, 401);
});

test("foreign hosts, origins and content types are refused", async () => {
  assert.equal((await ask("/api/state", { headers: { host: "evil.example" } })).status, 403);
  assert.equal((await ask("/api/state", { headers: { origin: "http://evil.example" } })).status, 403);
  assert.equal((await ask("/api/profiles.delete", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" })).status, 415);
  assert.equal((await ask("/api/constructor", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 404);
  assert.equal((await ask("/api/runs.start", { method: "POST", headers: { "Content-Type": "application/json" }, body: "[" })).status, 400);
  assert.equal((await post("profiles.save", { x: "y".repeat(1100000) })).status, 413);
});

test("files outside the page folder are not served", async () => {
  for (const p of ["/..%2f..%2fpackage.json", "/..%5c..%5cpackage.json", "/%2e%2e/%2e%2e/package.json", "/%zz", "/nothing.js", "//"]) assert.equal((await ask(p)).status, 404, p);
});

test("profiles are checked, exported and imported", async () => {
  assert.equal((await post("profiles.save", { profile: { ...profile, host: "-oProxyCommand=x" } })).error.args.field, "host");
  assert.equal((await post("profiles.save", { profile })).status, 200);
  const file = JSON.parse((await ask("/api/export")).text);
  assert.equal(file.profiles.length, 1);
  assert.equal((await post("profiles.import", { file })).result, 1);
  file.profiles.push({ ...profile, port: 0 });
  assert.equal((await post("profiles.import", { file })).status, 400);
  assert.equal(JSON.parse((await ask("/api/state")).text).profiles.length, 2, "a bad entry imports nothing");
});

test("a failed run reports its end over the stream and is kept", async () => {
  const { result: run } = await post("runs.start", { profileId: "a", kind: "deploy", tag: "1.0" });
  const stream = await ask(`/api/runs/${run.id}/stream`);
  assert.match(stream.text, /error\.(unreachable|hostUnknown)/);
  assert.match(stream.text, /"status":"failed"/);
  assert.equal(JSON.parse((await ask(`/api/runs/${run.id}`)).text).status, "failed");
  assert.equal((await post("runs.start", { profileId: "a", kind: "deploy", tag: "a;b" })).error.key, "error.tag");
  assert.equal((await post("runs.start", { profileId: "a", kind: "control", service: "web", action: "rm" })).status, 400);
});

test("a server key can only be trusted after it was shown", async () => { assert.equal((await post("host.trust", { profileId: "a" })).status, 400); });

test("both languages have every text that the program uses", () => {
  const read = (l: string) => JSON.parse(fs.readFileSync(path.join(root, `src/web/locales/${l}.json`), "utf8")) as Record<string, string>;
  const en = read("en"), tr = read("tr");
  assert.deepEqual(Object.keys(en), Object.keys(tr));
  const holes = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
  for (const k of Object.keys(en)) assert.deepEqual(holes(en[k]), holes(tr[k]), k);
  const code = ["src/core", "src/server", "src/web"].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => /\.(ts|js)$/.test(f)).map((f) => fs.readFileSync(path.join(root, d, f), "utf8"))).join("\n");
  const used = [...code.matchAll(/["'`]((?:action|check|col|control|deploy|empty|error|file|hint|history|key|log|mark|profile|release|rollback|run|services|theme)\.[A-Za-z.]+)["'`]/g)].map((m) => m[1]).filter((k) => !["file.read", "file.generate", "file.write", "profile.host"].includes(k));
  for (const k of new Set(used)) assert.ok(k in en || /^(profiles|runs)\./.test(k), k);
});
