<!-- Built by Hari - MIT License -->
# Security policy

## Report a vulnerability privately

**Do not open a public issue, pull request or discussion for a security problem.**

Use GitHub's private reporting: **Security** tab, then **Report a vulnerability**, or go to
<https://github.com/builtby-hariAI/hari-app-kit/security/advisories/new>.

Include:

- The part affected (package, script, spec section) and the kit commit (`git rev-parse --short HEAD`).
- Steps to reproduce, or a minimal proof of concept.
- What an attacker gains, and from where (same machine, same network, same tailnet, internet).

Do not include real tokens, keys, personal data or a persona file. Use made-up values.

Response times are not promised (this is a small project). Fixes go to `main`; apps pick them up by re-vendoring the kit.

## Supported versions

Only the latest `main` is supported. No kit release tags are published yet.

## Security-relevant parts

| Area | What protects it | Where |
|---|---|---|
| Local API (same machine) | Binds `127.0.0.1` only; bearer token (32 random bytes) in an owner-only file, compared in constant time; refuses a bad `Host` (DNS rebinding) and any `Origin` (no CORS); body, header and time limits; write endpoints off by default | [spec/local-api.md](spec/local-api.md), [packages/local-api-base](packages/local-api-base) |
| Signed updates | Release manifests signed with an Ed25519 key kept outside the repo; the app embeds the public key and refuses an unsigned, older or mismatching update **before** downloading; no silent unsigned mode | [docs/UPDATE-SIGNING.md](docs/UPDATE-SIGNING.md), [packages/updater](packages/updater) |
| Nearby share | Never binds `0.0.0.0` or `::`; private and Tailscale addresses only (Public Windows networks skipped); mutual TLS with fingerprint binding; PIN by default with lockout; accept prompt before anything is written; safe file names; Mark-of-the-Web on received files | [spec/nearby.md](spec/nearby.md), [packages/nearby](packages/nearby) |
| Device sync | Off by default; Tailscale address only; pairing with a 6-digit code and commitment; X25519, HKDF-SHA256, ChaCha20-Poly1305; tampered or replayed frames close the connection | [spec/sync-protocol.md](spec/sync-protocol.md) |
| Home brain | Paired devices only; refused in Game Mode; host stores only a hash of each device token; prompts and answers are not logged | [spec/home-brain.md](spec/home-brain.md) |
| Repo hygiene | `scripts/scan.ps1` / `scan.sh` (gitleaks, private name list, secret patterns) in the pre-push hook; a spec test scans `spec/` for personal data | [CONTRIBUTING.md](CONTRIBUTING.md) |

## Known limits (by design, documented)

- Windows builds are unsigned for v1 and macOS builds are ad-hoc signed ([docs/DESIGN.md](docs/DESIGN.md) section 4). The update manifest signature still applies.
- Losing the update private key ends updates for installed apps; a leaked key needs a new build with a new public key ([docs/UPDATE-SIGNING.md](docs/UPDATE-SIGNING.md)).
- Sync has no tombstones: a deleted note or fact can come back from another device.
- Being on the same tailnet is not trust: pairing is always required.
