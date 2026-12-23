# Known limitations

**Not tested**
- A real Docker engine and a real remote server. The SSH part is tested with the real `ssh` program against a real SSH server on the same computer; `docker` there is a script (`tests/fake-docker.sh`). Try a staging server first.
- Linux and macOS as the computer DeployPilot runs on, and Node.js versions other than 26. The CI file covers Linux and Node.js 22.18 and 24 but has not run.
- Screen readers. Names, contrast, focus and keyboard use of the tabs are checked automatically.

**By design**
- One server per profile; no swarm, no Kubernetes, no rolling update. `docker compose up` replaces containers, which usually means a short interruption.
- A rollback switches images only. It does not undo database migrations, volumes or edits of the compose file.
- The previous image must still be on the server or in the registry.
- Servers need a POSIX shell; Windows servers are not supported. Sign-in with a password is not supported.
- If DeployPilot or the computer dies in the middle of a run, nobody finishes it: the history shows *Interrupted*, and the lock expires after two hours.
- The health of the previous release is judged with the current profile, not the one it was deployed with.
