# Contributing

The program has no packages to install. Node.js runs the TypeScript files directly, so only syntax that can be removed is allowed (no `enum`, no parameter properties).

The tests need a real SSH server. It comes from the Python package asyncssh; `ssh`, `ssh-keygen` and, on Windows, Git for Windows must be installed too.

```bash
python -m venv .venv-test
.venv-test/Scripts/python -m pip install asyncssh==2.25.0   # Linux, macOS: .venv-test/bin/python
npm test
npm run test:docker     # Linux only: real Docker engine and OpenSSH server; loads two small images from Docker Hub
npm run test:browser    # Edge, Chrome or Chromium; BROWSER=<path> selects one, -- --shots renews the screenshots
npm run package && npm run smoke
```

Rules:
- A value from outside is checked in `src/core/profile.ts` and reaches a server only as a quoted variable (`Ssh.run`).
- A state is only shown when it was read. Nothing is called a success because a command was sent.
- New texts go into both files in `src/web/locales`; a test compares them.
