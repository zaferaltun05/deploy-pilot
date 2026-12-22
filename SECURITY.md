# Security Policy

- **No Plaintext Credentials:** SSH profiles reference key file paths with `BatchMode=yes` and reject shell metacharacters in host, user, deploy path, compose filename, and release tags.
- **Loopback Only:** Binds strictly to `127.0.0.1` and enforces `Host`, `Origin`, and `Content-Type: application/json` (`403`/`415`/`400`/`413`).
- **Parameterized SQLite Queries:** All SQL queries use bound parameters.
- **Static Path Containment:** Static file serving validates trailing path separator against `src/web/`.
