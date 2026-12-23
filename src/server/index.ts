import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./httpServer.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { version: string };
const dataDir = path.resolve(process.env.DEPLOYPILOT_DATA || path.join(root, "data"));
const port = Number(process.env.DEPLOYPILOT_PORT || 47900);

const app = createServer({ webDir: path.join(root, "src/web"), dataDir, version });
try {
  const url = await app.start(port);
  console.log(`DeployPilot ${version}\n\n  ${url}\n\nCtrl+C ends the program.`);
  if (process.argv.includes("--open") && !process.argv.includes("--no-open")) {
    const [file, ...args] = process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : [process.platform === "darwin" ? "open" : "xdg-open", url];
    spawn(file, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  }
} catch (e) {
  console.error((e as NodeJS.ErrnoException).code === "EADDRINUSE" ? `Port ${port} is in use. DeployPilot may already be running; otherwise set DEPLOYPILOT_PORT.` : e);
  process.exit(1);
}

let ending = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => {
  if (ending) process.exit(1);
  ending = true;
  if (app.deployer.active().some((r) => r.info.kind !== "logs")) console.log("Bringing the running work to a safe end. Press Ctrl+C again to end at once.");
  void app.stop().then(() => process.exit(0));
});
