<!-- Built by Hari - MIT License -->
# Local API v1 (spec 1)

How apps on **one machine** talk to each other. PC Manager and HariAI each run one. Fixture: `fixtures/local-api.json`. Prototype: `services/local-api` (HariAI side).

## Security rules (all apps)

- Binds to `127.0.0.1` only, on a random port. Never `0.0.0.0`, never the Tailscale address. (Devices talk through [sync-protocol.md](sync-protocol.md), not this API.)
- Every request needs `Authorization: Bearer <token>`. The token is 32 random bytes as 64 lower-case hex characters, made at first start, stored next to the discovery file with owner-only permission (`chmod 600`, or `icacls` for the current user on Windows). Compare in constant time.
- Refuse (`403`) when: the peer address is not loopback (`loopback_only`), the `Host` header is not `127.0.0.1`, `localhost` or `[::1]` (`bad_host`, stops DNS rebinding), or any `Origin` header is present (`cors_not_allowed`, CORS is off).
- Missing or wrong token: `401 unauthorized` with `WWW-Authenticate: Bearer`.
- Body at most 16 KiB, headers at most 8 KiB, 10 s timeouts. Only `GET`, plus `POST /v1/memory` when write is enabled. A write (`POST`) to a registered route while writes are **not** enabled is `403 read_only`. Any other method, or a method a route does not have, is `405 method_not_allowed`. An unknown path is `404 not_found`.
- All responses are JSON with `Cache-Control: no-store`. Errors are `{ "error": "snake_case_code", "detail"?: "..." }`.
- Write endpoints are **off** unless the owner enabled them in Settings.

## Discovery

Reconciled with the shared implementation, `packages/local-api-base` (`createLocalApi`). Each app writes **one discovery file** in a folder shared by all apps, and keeps its **token** in its own data folder:

| What | Where |
|---|---|
| Discovery folder, Windows | `%LOCALAPPDATA%\HariApps\discovery\` |
| Discovery folder, macOS | `~/Library/Application Support/HariApps/discovery/` |
| Discovery folder, Linux | `$XDG_STATE_HOME/HariApps/discovery/` (default `~/.local/state`) |
| Override | environment variable `HARI_APPS_DIR` (discovery is then `$HARI_APPS_DIR/discovery`); used by tests |
| Discovery file | `<app>.json`, `<app>` **lower case**, letters, digits, `-` `_`, at most 64 characters, for example `pc-manager.json`, `hariai.json`. The `app` field inside the file is the same lower-case name (a writer given `PC-Manager` writes `pc-manager`) |
| Token file | `local-api.token` in the app's own data folder (64 hex characters + newline, owner-only permissions). The discovery file's `tokenPath` points to it |

```json
{ "app": "pc-manager", "appVersion": "0.2.0", "apiVersion": 1, "host": "127.0.0.1", "port": 53124, "tokenPath": "<app data folder>/local-api.token", "pid": 4242 }
```

Written on start, deleted on clean shutdown **only if it is still this instance's file** (same `pid` and `port`: a newer instance of the same app may have replaced it). A reader checks that `pid` is alive before trusting a file (`findApp(name)` in the package does this). **Old names:** the earlier prototype wrote `local-api.json` and `local-api.token` without an `app` field, and an earlier draft of this spec said `api.json`. Readers may fall back to those names until the apps are updated; writers use only `<app>.json`.

Each app works alone when the other is not installed: a missing discovery file means "not installed or not running", never an error shown to the user.

## Endpoints

Versioned: `/v1` never changes shape; additions only. Breaking changes go to `/v2`.

### Both apps

| Method + path | Returns |
|---|---|
| `GET /v1` | `{api, apiVersion, appVersion, readOnly, endpoints[]}`: `api` is `<app>-local` (for example `pc-manager-local`), `readOnly` is `true` while writes are not enabled, `endpoints` lists the registered paths. **Exactly these five fields**, no others, and no `/v1/health` (the root itself is the liveness check). A client can use `api` to confirm which app answered |

### PC Manager (`pc-manager`)

| Method + path | Returns |
|---|---|
| `GET /v1/system_stats` | The live stats object (`schema: 1`). `503 unavailable` if sensors are stopped (window hidden) |
| `GET /v1/game_mode` | `{active: boolean, since?: ISO time}` |

PC Manager owns Game Mode. HariAI checks `game_mode` before it loads a model, answers a remote request, or downloads or installs an update. If PC Manager is not installed, HariAI uses its own simple full-screen-game check.

### HariAI (`hariai`)

| Method + path | Returns |
|---|---|
| `GET /v1/memory` | `{count, entries:[{fact, source, date}]}` |
| `POST /v1/memory` | Only if write is enabled. Body `{fact, source, date?}`. Same checks as `remember` (one line, 500 chars, no secrets). `201 {ok, entry}`, or `400 invalid_entry` |
| `GET /v1/notes` | `{notes:[{path, size, modified}]}` |
| `GET /v1/notes?path=a/b.md` | `{path, content}`, `404 not_found` for anything outside the notes folder |
| `GET /v1/game_mode` | Passes through PC Manager's answer when it is installed (**spec addition**) |

## Using it from the other side

1. Read `api.json` (exists and `pid` alive?), read the token.
2. Call with the bearer token. Treat `503`, a refused connection or a missing file as "not available right now".
3. Do not cache the port across app restarts.
