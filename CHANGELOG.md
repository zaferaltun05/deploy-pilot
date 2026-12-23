# Changelog

## Unreleased

- Test against a real Docker engine and OpenSSH server in the CI; the program itself is unchanged

## 1.0.0 - 2026-12-23

- Checklist read from the server before each deployment
- Deployment with health check, automatic and manual rollback, and a lock on the server
- Server key confirmation, live logs, service control, compose file view and creation
- Profiles with export and import, history, English and Turkish, light and dark

The first internal draft only simulated deployments; see `docs/REVIEW.md`.
