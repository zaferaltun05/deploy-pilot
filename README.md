# DeployPilot

<p align="center">
  <img src="assets/logo.svg" alt="DeployPilot Logo" width="120" height="120" />
</p>

**DeployPilot** is a zero-dependency, offline-first TypeScript application & server deployment console built on Node.js 24's built-in **SQLite (`node:sqlite` WAL)** and a **Pre-Flight Checklist** web UI. Manage SSH + Docker Compose profiles, preview exact commands with dry-run, run real HTTP/TCP health probes, inspect live deployment logs, and trigger automatic or 1-click safe rollbacks.

- **Turkish documentation:** [README.tr.md](README.tr.md)
- **User Guide:** [docs/USER_GUIDE.md](docs/USER_GUIDE.md)
- **Architecture:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Security Policy:** [SECURITY.md](SECURITY.md)

## Features

- **SQLite Deployment Profiles (`node:sqlite` WAL):** Persist SSH connection profiles, Docker Compose filenames, image names, active/previous release tags, and full deployment history locally.
- **Safe SSH & Docker Compose Builders:** Generates strict `BatchMode=yes` SSH key-based argv lists (never stores plaintext SSH passwords, rejects shell metacharacters) and validated `docker-compose.yml` manifests.
- **Real HTTP & TCP Health Probes:** Executes live HTTP status and TCP socket handshake probes with millisecond latency measurement.
- **Automatic & Manual Safe Rollback:** Automatically rolls back to the previous release if post-deploy health checks fail (verified against a local mock HTTP server returning `503`), plus 1-click manual rollback.
- **Hardened `127.0.0.1` Server:** Zero third-party runtime dependencies; enforces `Host`, `Origin`, and `Content-Type: application/json`.
- **Bilingual & Dual Theme:** Complete **English** and **Turkish** UI (100% key parity test) and **Dark** / **Light** Pre-Flight Checklist themes.

## Verification Notice
> SSH/Docker command construction, SQLite persistence, real HTTP/TCP health probes, and automatic rollback on `503` are verified with automated tests against local mock servers (`tests/deploypilot.test.ts`). Live remote SSH/Docker production clusters have not been tested in this build.

## Screenshots

| Pre-Flight Ops Deck (Dark · EN) | Pre-Flight Ops Deck (Light · TR) |
|---|---|
| ![DeployPilot Dark EN](docs/screenshots/ops-dark-en.png) | ![DeployPilot Light TR](docs/screenshots/ops-light-tr.png) |

## Quick Start

Requires Node.js 22.6+ (tested on Node.js 26 — zero `npm install` needed!).

```bash
npm start
```
Open `http://127.0.0.1:47900` in your browser.

### Run Tests, Package & Smoke Check
```bash
npm test
npm run package
npm run smoke
```

## License

MIT — see [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
