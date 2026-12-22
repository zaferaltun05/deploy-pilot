import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const version = "1.0.0";
const releaseDir = path.join(root, "releases", `v${version}`);
const stageDir = path.join(releaseDir, `DeployPilot-v${version}`);
const zipPath = path.join(releaseDir, `DeployPilot-v${version}-portable.zip`);

fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });

fs.cpSync(path.join(root, "src"), path.join(stageDir, "src"), { recursive: true });
fs.cpSync(path.join(root, "assets"), path.join(stageDir, "assets"), { recursive: true });
for (const f of ["package.json", "LICENSE", "README.md", "README.tr.md", "THIRD_PARTY_NOTICES.md"]) {
  if (fs.existsSync(path.join(root, f))) fs.copyFileSync(path.join(root, f), path.join(stageDir, f));
}
fs.writeFileSync(path.join(stageDir, "start-deploypilot.cmd"), "@echo off\r\nnode src\\server\\index.ts\r\n", "utf8");

if (fs.existsSync(zipPath)) fs.rmSync(zipPath);
if (process.platform === "win32") {
  execFileSync("powershell.exe", [
    "-NoProfile",
    "-Command",
    `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${stageDir}', '${zipPath}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`,
  ]);
} else {
  execFileSync("zip", ["-r", zipPath, "."], { cwd: stageDir });
}
fs.rmSync(stageDir, { recursive: true, force: true });

const buf = fs.readFileSync(zipPath);
const hash = crypto.createHash("sha256").update(buf).digest("hex");
fs.writeFileSync(path.join(releaseDir, "SHA256SUMS.txt"), `${hash}  ${path.basename(zipPath)}\n`, "utf8");
console.log(`Created ${zipPath} (${(buf.length / 1024).toFixed(1)} KB)`);
console.log(`SHA-256: ${hash}`);
