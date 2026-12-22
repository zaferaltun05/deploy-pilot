import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDeployServer } from "./httpServer.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, "../web");
const assetsDir = path.resolve(__dirname, "../../assets");
const dbPath = process.env.DEPLOYPILOT_DB || path.resolve(process.cwd(), "data", "deploypilot.db");

const host = process.env.DEPLOYPILOT_HOST || "127.0.0.1";
const port = Number(process.env.DEPLOYPILOT_PORT || 47900);

const srv = createDeployServer(webDir, assetsDir, dbPath);
srv
  .start(host, port)
  .then((b) => console.log(`DeployPilot Ops Deck running at http://${b.host}:${b.port}`))
  .catch((err) => {
    console.error("DeployPilot failed to start:", err);
    process.exit(1);
  });
