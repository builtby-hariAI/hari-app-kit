<!-- Built by Hari - MIT License -->
# Setup profile (spec 1, addition)

Package: `packages/setup` (`@builtbyhari/setup`, Node built-ins only, local only, no network, no secrets, no personal data).
Lets anyone who installs an app Built by Hari choose their own setup. The profile is the single source of truth; the decision engine turns it into "what to start".

## Roles (names differ from [device-roles.md](device-roles.md))

| Profile role | device-roles term |
|---|---|
| `hub` | hub |
| `connected` | satellite |
| `standalone` | solo |

Hari: Mac mini is the hub, the gaming PC is `connected` and still a full citizen (Game Mode, PC Manager, local AI once enabled). A friend usually makes their PC the hub.

## Profile (version 2)

`device {id,name,kind}`, `role`, `hub {id,tailscaleName,lanAddress}|null`, `transports {tailscale (default on), lan (opt-in)}`, `sync {memory,notes,settings,chatHistory,personality}` (per item), `brain {primary,fallback,localModelEnabled,localModel,keyRef}` with brains `claude-cli | own-key | local | home | none`, `gameMode {behavior: pause|light|ignore}`, `pcManager {enabled}`, `privacy {logDays 0..365, encryption}`, `updates {channel: stable|beta, daily}`.

Rules (all enforced by `validate`): connected needs a hub; standalone has no hub and no sync; a hub cannot point at another hub; a non-standalone device needs one transport; `own-key` needs a `keyRef` that is a name, never a key; local brain needs local models on; `home` needs a hub; personality or chat history sync requires encryption on.

**Personality sync is an explicit opt-in extension.** [persona.md](persona.md) keeps the personality profile on the hub only. With `sync.personality` off (default, and in Friend simple) a connected device asks the hub (`personality: "ask-hub"`). With it on (Hari's setup) the decision engine reports `"synced"`; the transport rules of [sync-protocol.md](sync-protocol.md) apply and encryption must be on.

## Presets

- **Hari's setup** (`hari`, device kind mac|pc): Mac hub, PC connected, sync all incl. personality, Claude CLI (the logged-in `claude -p`, never an API key) enabled and the default brain on both devices; brain order is claude-cli first (PC: then the hub's home brain as fallback), then local only if the user enables it, local models off until enabled, beta channel.
- Voice never listens always-on: no preset, default or profile key turns on continuous or wake-word listening; the mic is used only when the user starts it (push-to-talk, hotkey, tap). Tests assert presets carry no such option.
- **Friend simple** (`friend`): this PC is the hub, no sync, Claude off, local model enabled with the model picker (model chosen later).

Presets carry no identity; hub identity is filled at pairing.

## Decision engine

`decide(profile, caps, peers)` is pure. Output: `mode` (`hub | connected | standalone | local-fallback | read-only`), `services`, `listeners`, `hidden` UI ids, `cards` (spec order first: `add_model, add_tailscale, add_voice, paused_game_mode`, then `hub_offline, claude_login, add_key, low_hardware, pick_model, fix_setup_conflict`), `brain`, `sync`, `personality`, `conflicts`.

- Listeners: `local-api` on loopback always. Only a hub binds remote listeners (`pairing`, `sync`, `home-brain`), only on an allowed transport that is up (Tailscale by default, LAN opt-in). Nothing binds all interfaces.
- Local model needs 16 GB RAM, or 8 GB plus a GPU with 4 GB VRAM.
- Game Mode: `pause` and `light` both hold only this device's LOCAL AI (the local model and on-device voice processing); hub chat and Claude-routed requests (claude-cli, own key) continue. On a hub, home-brain requests that would use its local model are refused while Claude-routed ones are served. `decide()` reports `localAiHeld` (no separate paused state) and the `paused_game_mode` card shows when the local model is enabled and held. `ignore` does nothing.
- Hub offline: a connected device uses a non-hub brain (`local-fallback`, edits queued) or, with none, `read-only`.

## Conflicts

`two_hubs`, `hub_unknown`, `hub_offline`, `hub_not_hub`, `hub_disagreement`, `transport_mismatch`, `no_route`, each with severity and suggested fix ids.

## Migration, export/import, wizard

- `migrate` runs pure steps N to N+1 (v1 legacy to v2); newer versions are refused. `loadProfile`/`saveProfile` write atomically with a `.bak`.
- `exportSetup` produces `{format:"hari-setup", sha256, hmac?}` without device identity or secrets; a hub's export carries the hub's reachable identity. `importSetup` verifies the hash, migrates, and lands a hub's setup as `connected`. Anything that changes `role`, `hub`, `transports` or `sync` relative to the device's `current` profile needs a valid pairing-key HMAC (`signature_required` otherwise) AND a `confirm(changes)` that returns true (`confirm_required`); an unsigned bundle may only change cosmetic settings. Legacy `sync: true` migrates to every item except `personality`, which needs its own explicit opt-in. Send it only over the authenticated pairing channel.
- `wizard`: pure state machine (`start, current, answer, back, finish`); steps preset, device-kind, role, hub, transports, sync, brain, game-mode, privacy, updates, review.
