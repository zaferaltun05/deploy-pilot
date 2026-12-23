# Security

DeployPilot can change your servers, so it is careful about who may use it and what it sends.

**Signing in to servers**
- Only the `ssh` program of your computer connects. Passwords and key contents are never asked for or stored; a profile holds at most the path of a key.
- Unknown server keys are refused until you have compared and confirmed the fingerprint. A changed key stops the connection.
- Values are checked against strict patterns, sent through standard input and quoted. They never become part of a command line on the server.

**The local page**
- It listens on 127.0.0.1 only; there is no option to change that.
- Every start creates a new access key. Without it, other accounts and programs on the computer get no answer. Treat the printed address like a password while the program runs. Programs that run under your own account can read what you can read; the key does not protect against them.
- Requests with a foreign `Host` or `Origin` are refused. A content security policy forbids foreign scripts, and text from servers is shown as text only.

**On the server**
- An account that may use Docker has the power of root on that server. Use a separate key for it.
- Logs are shown and, for deployments, stored in the local history. If your containers or Compose print secrets, they end up there.
- DeployPilot writes only `.deploypilot/` in the application folder and, when you ask for it, a compose file that did not exist.

`data/` holds profiles, history and confirmed server keys, unencrypted. Exported profiles contain host names, user names and key paths.

Please report a vulnerability privately through the security advisory form of the repository, not in a public issue.
