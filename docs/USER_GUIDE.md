# DeployPilot — User Guide

1. Start with `npm start` (Node.js 22.6+) and open `http://127.0.0.1:47900`.
2. Select a deployment profile, enter a target release tag (e.g. `v1.5.0`), and click **Pre-Flight Dry Run** to inspect the exact SSH/Compose command.
3. Click **Deploy + Health Check** to deploy and verify HTTP/TCP health (auto-rolls back to the previous release if health fails).
4. Click **Safe Rollback** at any time to restore the previous release, or switch to **Docker Compose** and **Deployment Logs** tabs.
