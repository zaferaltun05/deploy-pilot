<p align="center"><img src="src/web/logo.svg" alt="" width="96" height="96" /></p>

# DeployPilot

Deploys Docker Compose applications to your own servers over SSH, checks that the new release is healthy and goes back to the previous one when it is not. It runs on your computer, in your browser, without an account.

[Türkçe](README.tr.md) · [User guide](docs/USER_GUIDE.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](SECURITY.md)

![A finished deployment with its checklist](docs/screenshots/release-dark-en.png)

## What it does

- **Checklist before every deployment.** Connection, server key, Docker, folder, disk space, compose file and the way back are read from the server. If something is missing, nothing is changed.
- **Deployment with a way back.** Pull, start, health check. An unhealthy release is replaced by the previous one, and that one is checked too. You can also go back by hand.
- **Health checks** by web address, by port and by container state, from your computer or from the server itself.
- **Live logs** of the deployment and of the running services; restart, stop and start of single services.
- **Compose file.** Shows the file on the server, or creates a small one when there is none.
- **Profiles and history** in a local SQLite file, with export and import. English and Turkish, light and dark.

| Automatic rollback (Turkish, light) | Services and live log |
|---|---|
| ![Rollback](docs/screenshots/rollback-light-tr.png) | ![Services](docs/screenshots/services-light-en.png) |

## Start

You need [Node.js](https://nodejs.org) 22.18 or newer and the `ssh` program (part of Windows 10/11, macOS and Linux). There is nothing to install.

Download the ZIP from the [releases page](https://github.com/zaferaltun05/deploy-pilot/releases), compare it with `SHA256SUMS.txt` and unpack it, or clone the repository. Then:

```bash
npm start
```

Open the address that is printed; it contains the access key of this start. The packaged version has `start-deploypilot.cmd` and `start-deploypilot.sh`, which also open the browser.

The server needs a POSIX shell, Docker with the Compose plugin, and an account that signs in with an SSH key and may use Docker. The compose file must use the variable `RELEASE_TAG`:

```yaml
image: "ghcr.io/me/shop:${RELEASE_TAG:?}"
```

## What was tested, and what was not

Most tests use the real `ssh` program, a real SSH server on the same computer and a stand-in script for Docker. On Linux, the CI also deploys to a **real Docker engine behind a real OpenSSH server** (Docker 29.4, Compose 5.1): two releases, the way back, an unhealthy and a missing release, logs and control. That server is the CI machine itself; **no remote production server was used**. Compose files made by DeployPilot are checked by the real `docker compose config` when it is installed. Tests ran on Windows 11 with Node.js 26, and in the CI on Windows and Linux with Node.js 22.18 and 24. See [known limitations](docs/KNOWN_LIMITATIONS.md).

```bash
npm test               # needs Python with asyncssh, see CONTRIBUTING.md
npm run test:docker    # Linux with Docker and sshd
npm run test:browser
npm run package && npm run smoke
```

## How it was made

DeployPilot was developed with AI coding agents (Claude Code and Antigravity) under human direction. The review notes are in [docs/REVIEW.md](docs/REVIEW.md).

## License

[MIT](LICENSE)
