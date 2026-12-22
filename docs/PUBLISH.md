# DeployPilot — Publish & Portfolio Metadata

- **Repository Name:** `deploypilot`
- **Short Description (EN):** Zero-dependency TypeScript & SQLite deployment console with SSH/Docker Compose builders, real HTTP/TCP health probes, live logs, and automatic safe rollback.
- **Short Description (TR):** SSH/Docker Compose profilleri, gerçek HTTP/TCP sağlık kontrolleri, canlı loglar ve otomatik güvenli geri alma sunan bağımlılıksız TypeScript dağıtım yönetim aracı.
- **GitHub Topics:** `devops`, `deployment`, `docker-compose`, `ssh`, `rollback`, `health-check`, `sqlite`, `typescript`, `local-first`, `open-source`
- **Technologies:** TypeScript (Node.js 24 native), SQLite (`node:sqlite`), HTTP/TCP Probes, Vanilla ES Modules, Node Test Runner, GitHub Actions

## Highlights
- Automatic safe rollback verified end-to-end against a local mock HTTP `503` service, restoring both active and previous release pointers.
- Strict SSH `BatchMode=yes` argv builder rejecting shell injection in host, user, deploy path, compose filename, and release tags.
- Zero runtime dependencies — portable zip passes unpacked empty-folder smoke test.
