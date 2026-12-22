# DeployPilot — Known Limitations

1. **Remote SSH/Docker Verification:** Automated tests verify SSH/Docker command construction, real local HTTP/TCP probes, and automatic rollback against local mock servers. Live remote Linux production servers have not been tested in this build.
2. **Node.js Version:** Requires Node.js 22.6+ with built-in `node:sqlite` (tested on Node.js 26).
