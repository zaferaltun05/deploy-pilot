# Architecture

```
browser page ── HTTP + event stream, 127.0.0.1 ──> server ── ssh (child process) ──> sh + docker compose on the server
                                                     └── SQLite: profiles, history, settings
```

| File | Task |
|---|---|
| `src/core/profile.ts` | Validation of everything that comes from outside; errors as translatable keys |
| `src/core/ssh.ts` | Starts `ssh`, passes script and quoted values through stdin, explains failures, server keys |
| `src/core/scripts.ts` | The scripts that run on the server. Lines beginning with `@` are answers |
| `src/core/health.ts` | HTTP and TCP probes, reading and judging container states |
| `src/core/deploy.ts` | `Run` (log, status, stop) and `Deployer` (the order of steps) |
| `src/core/compose.ts` | Starter compose file |
| `src/core/store.ts` | SQLite |
| `src/server/httpServer.ts` | Access rules, actions, event stream, static files |
| `src/web/` | Page without a framework; builds elements, never HTML from text |

## A deployment
1. `CHECK` reads the server and changes nothing. Any error ends the run as `blocked`.
2. `LOCK` creates `.deploypilot/lock`; creating a folder succeeds only once. The recorded releases are read again under the lock.
3. `PULL`, then `UP` (`docker compose up -d`; no `--remove-orphans`, because that could remove containers DeployPilot does not know).
4. Health: container states, then probes, up to the configured attempts.
5. Healthy: `COMMIT` replaces `.deploypilot/state` in one step. Otherwise `UP` with the recorded release and the same health check.
6. The lock is removed in every case.

`UP` is not interrupted by a stop, because a half-finished start is the worst state; the wish is honoured directly after it. If the connection breaks during `UP`, the result is unknown and counts as a failure.

## Decisions
- **The installed `ssh` program, not a library**: keys, agent, configuration and jump hosts work as usual, and no private key is read by this program.
- **State on the server**: the truth about what runs belongs to the server, not to one of the computers that deploy.
- **Scope**: the older planning notes of this portfolio used the name for a Windows PC preparation tool. The later project brief (SSH, Docker and Compose, profiles, live logs, health checks, safe rollback) is what was built.
