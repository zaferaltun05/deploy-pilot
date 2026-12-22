# Contributing to DeployPilot

1. Never store plaintext SSH passwords or pass user-controlled strings through a shell.
2. Keep zero third-party runtime dependencies.
3. Maintain 100% key parity between `src/web/locales/en.json` and `tr.json`.
4. Run `npm test && npm run package && npm run smoke` before opening a pull request.
