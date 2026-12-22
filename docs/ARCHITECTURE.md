# DeployPilot — System Architecture

- `src/core/store.ts`: Built-in `node:sqlite` WAL storage for deployment profiles and deployment/rollback history.
- `src/core/sshDocker.ts`: Input-validated SSH `BatchMode=yes` argv builder, Docker Compose YAML generator, and local `ssh`/`docker` PATH detector.
- `src/core/health.ts`: Real HTTP (`fetch`) and TCP (`net.createConnection`) health probes with latency timing.
- `src/core/deployer.ts`: Pre-flight dry-run, deployment execution, post-deploy health verification, automatic safe rollback on failure, and 1-click manual rollback.
- `src/server/httpServer.ts`: Hardened `127.0.0.1` server.
- `src/web/`: Pre-Flight Checklist Ops UI (EN/TR, Dark/Light).
