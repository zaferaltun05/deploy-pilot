// Builds releases/<version>/DeployPilot-<version>.zip and its checksum.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const out = path.join(root, "releases", version), name = `DeployPilot-${version}`, stage = path.join(out, name), zip = `${name}.zip`;
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
for (const f of ["src", "docs", "package.json", "LICENSE", "README.md", "README.tr.md", "CHANGELOG.md", "SECURITY.md", "THIRD_PARTY_NOTICES.md"]) fs.cpSync(path.join(root, f), path.join(stage, f), { recursive: true });
fs.writeFileSync(path.join(stage, "start-deploypilot.cmd"), [
  "@echo off", 'cd /d "%~dp0"',
  `node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a===22&&b>=18||a===23&&b>=6||a>23?0:1)" 2>nul`,
  "if errorlevel 1 (", "  echo DeployPilot needs Node.js 22.18 or newer: https://nodejs.org", "  pause", "  exit /b 1", ")",
  "node src\\server\\index.ts --open %*", "if errorlevel 1 pause", ""].join("\r\n"));
fs.writeFileSync(path.join(stage, "start-deploypilot.sh"), '#!/bin/sh\ncd -- "$(dirname -- "$0")" && exec node src/server/index.ts --open "$@"\n', { mode: 0o755 });
fs.rmSync(path.join(out, zip), { force: true });
if (process.platform === "win32") execFileSync(path.join(process.env.SystemRoot, "System32", "tar.exe"), ["-a", "-c", "-f", zip, name], { cwd: out });
else execFileSync("zip", ["-qr", zip, name], { cwd: out });
fs.rmSync(stage, { recursive: true, force: true });
const data = fs.readFileSync(path.join(out, zip));
fs.writeFileSync(path.join(out, "SHA256SUMS.txt"), `${createHash("sha256").update(data).digest("hex")}  ${zip}\n`);
console.log(`${path.relative(root, path.join(out, zip))}  ${Math.round(data.length / 1024)} KB`);
