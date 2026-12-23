# User guide

## 1. Prepare the server
1. Install Docker with the Compose plugin.
2. Create an account that may use Docker and signs in with your SSH key. `ssh user@server` must work without a password question. A key with a passphrase works through the ssh agent.
3. Create the application folder, for example `/srv/shop`.

## 2. Add a profile
**Add** opens the form. *SSH key file* may stay empty; then the ssh agent and your ssh configuration are used, and *Server* may also be a name from that configuration.

*Health address* is a page that answers with 200–399 when the application works. Choose *The server itself* when it is only reachable there, for example `http://127.0.0.1:8080/health`; this uses `curl` or `wget` on the server. Without address and port, only the container states count.

## 3. Confirm the server
The first connection stops at *Connection*. **Show the server key** lists the fingerprints. Compare one with the output of `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the server console or with your provider's page. Servers in your own `known_hosts` file are already known.

If the key has *changed* and you did not reinstall the server, do not confirm it.

## 4. Compose file
The file must use `${RELEASE_TAG}` in the image of your application; this is how releases are switched. The tab **Compose file** shows the file on the server. If there is none, DeployPilot can create one for a single service. It never overwrites a file.

## 5. Deploy
Enter a tag that exists in your registry and choose **Deploy**. **Check only** does the first steps and changes nothing.

| Result | Meaning |
|---|---|
| Not ready | A check failed; nothing was changed |
| Success | The release is healthy and recorded |
| Rolled back | The release was not healthy; the previous one runs and is healthy |
| Rollback failed | Neither is healthy; look at the server |
| Failed | The log shows the step. If the pull failed, the running release was not touched. If there was no earlier release, the failed one is still in place |
| Stopped | Stopped before the running release was touched |
| Interrupted | DeployPilot was closed or crashed during the run; check the server |

**Stop** acts at the next safe point: during the pull it ends the run, after the start it goes back to the previous release.

## 6. Go back
**Roll back** starts the release before the current one, with the same health check. A second rollback returns to where you were. Only images are switched: databases, volumes and changes in the compose file are not undone.

## 7. Services
Shows containers and health now. **Logs** follows the output until you stop it or leave the tab.

## Data
Everything is in `data/` next to the program; copy this folder to a new version. `DEPLOYPILOT_DATA` selects another folder, `DEPLOYPILOT_PORT` another port (47900). The server remembers the current and previous release in `.deploypilot/state`, so several computers can deploy the same application.

## Problems
- *Other accounts can read the key file*: on Windows, run `icacls <key> /inheritance:r /grant:r %USERNAME%:F`; elsewhere `chmod 600 <key>`.
- *Another deployment holds the lock*: wait. If a run was cut off, the lock expires after two hours, or remove `.deploypilot/lock` on the server.
