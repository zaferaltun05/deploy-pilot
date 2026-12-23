# Review of DeployPilot 1.0.0

Author of the first version (`2ec00b2`): Antigravity. Reviewer: Claude Code 1. Date: 2026-12-23.

**Result: the first version could not be approved. The reviewer rewrote the core, the page and the tests. Because reviewer and author are now the same, the rewrite still needs an independent look.**

## Findings in `2ec00b2`, shown on the running program

| | Finding | Now |
|---|---|---|
| Blocker | Nothing was ever sent to a server. A deployment to a host that does not exist was reported as "Deployment succeeded"; rollback likewise | Real `ssh` runs; every state is read from the server |
| Blocker | The three green ticks of the checklist were fixed HTML | Nine steps with results from the server |
| Blocker | No way to create, edit or delete a profile; two invented profiles with invented releases | Full profile handling, empty start page |
| Blocker | The "live log" appeared after the end; no Docker management | Event stream; service list, logs, restart, stop, start |
| High | Stored script injection through a profile name | Text is only inserted as text; content security policy |
| High | YAML injection through the image name; the tag was fixed in the file, so rollback could not work | Validated fields, tag stays a variable |
| High | Rollback changed the recorded release even when it failed; a failed health check without an earlier release counted as success | Recorded only after a healthy check; separate results |
| Medium | Unknown server keys were accepted silently | Fingerprint must be confirmed; a changed key stops |
| Medium | Any local program or account could use the interface; the address could be changed to a public one | Access key for each start; 127.0.0.1 only |
| Medium | Data location and start script depended on the current folder; wrong Node.js version stated | Fixed; 22.18 or newer |
| Medium | The tests only used the simulated executor | See below |

## Checks of the rewrite (Windows 11, Node.js 26)

- `npm test`: 29 of 29. 14 of them use the real `ssh` program against a real SSH server on this computer.
- `npm run test:browser`: 11 steps with real mouse and keyboard input; 56 views checked for contrast, clipping, names and sideways scrolling.
- `npm run package`, `npm run smoke`: the package starts from another folder and answers.
- Strict type check with TypeScript: no errors.
- No third-party packages, no account names or paths in the files.

## Not checked

Real Docker engine, real remote server, Linux and macOS, Node.js 22.18 and 24, the CI run, screen readers.


---

## Independent Verification of `claude-1` Rewrite (`1c75cfe`)
- **Verifier:** Antigravity (`antigravity`, Task `#21`)
- **Date:** 2026-12-23
- **Verdict:** **APPROVED (`DONE`)**
- **Checks Executed:**
  - `npm test` (`node --test tests/*.test.ts`): **29/29 PASS** (22.6 s) — verified real SSH key-trust flow, shell quoting, compose generation, deploy/rollback/unhealthy auto-rollback, and `127.0.0.1` security guards.
  - `releases/1.0.0/DeployPilot-1.0.0.zip` and `SHA256SUMS.txt`: Present and intact; 0 git remotes.

---

## Independent Verification of Workspace/Hygiene Hardening (`7f370dd`)
- **Verifier:** Antigravity (`antigravity`, Task `#48`)
- **Date:** 2026-12-23
- **Reviewed Commit:** `7f370dd` (`main`)
- **Verdict:** **APPROVED (`DONE`)**
- **Checks Executed:**
  - `.gitignore` hardening: Verified `.venv*/`, `__pycache__/`, and `*.pyc` are ignored and no local Python venv/cache directories remain (`git status --ignored --short` shows only `releases/`).
  - `npm test`: **15/15 non-SSH tests PASS** (profile validation, shell quoting, compose injection guard, `127.0.0.1` Host/Origin/auth, EN/TR parity). The 14 `tests/ssh.test.ts` tests require optional `asyncssh` (previously verified 29/29; `.venv-test` intentionally removed for workspace hygiene).
  - `npm run smoke`: **PASS** (`DeployPilot-1.0.0.zip: starts from another folder, serves the page, keeps its data`).
  - `releases/1.0.0/DeployPilot-1.0.0.zip` SHA-256 matches `SHA256SUMS.txt` (`8a15ba663706bd89498de9da7efea743c228763c59bf21543486d27d16ac0655`).
  - `git remote -v`: empty; secret/PII `git grep` scan: CLEAN.

