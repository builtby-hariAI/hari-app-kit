<!-- Built by Hari - MIT License -->
# Device roles: hub and satellite (spec 1)

Fixture: `fixtures/device-roles.json`. Message: `caps` / `caps-r` in [messages.schema.json](messages.schema.json) (**spec addition**).

## Roles

| Role | Meaning |
|---|---|
| **solo** | The only device. It is its own hub. Everything works on it alone. |
| **hub** | Holds the sensitive data (`memory.md`, notes, personality profile, history) and serves the home brain. |
| **satellite** | A paired device that joins a hub. Caches only what it needs. |

- **Hari's hub is his Mac.** For a friend, **their PC is the hub**, whatever it is.
- The user picks the hub when a second device pairs ("Make this the hub" on one device). The default suggestion is the device that was set up first. The choice is stored in each device's settings and travels in `caps-r`.
- A device that appears later joins as a satellite. Nothing the first device does has to be redone.

## Sensitive data placement

- The **personality profile** ([persona.md](persona.md)), history and `actions.log` live on the hub. History and `actions.log` never sync. The profile syncs **only if the owner opted in** (`"sync": true` in `personality.meta.json`, default false). When a satellite needs the persona in a prompt and has no synced copy, it asks the hub's home brain with `use_persona: true`; the text stays on the hub.
- `memory.md`, notes and allowlisted settings sync as in [sync-protocol.md](sync-protocol.md). A satellite may keep a read cache of them.
- **Unpair or wipe:** unpairing a satellite deletes its pair key on the hub; its synced copy is removed from the satellite the next time it opens (it cannot authenticate any more), and the user can also "Remove data from this device" locally. A lost phone is cut off by unpairing from the hub.

## Plug and play with partial setups

Every device works with whatever it has. A missing part gives an **"add this" card** (friendly, with the one button that fixes it), never an error. Cards:

| Card | Shown when |
|---|---|
| `add_model` | No local model **and** no reachable hub brain. (A satellite with a reachable hub that has a model does not need one.) |
| `add_tailscale` | Neither Tailscale nor LAN mode is on, so this device cannot find others. Single-device use keeps working. |
| `add_voice` | No voice (speech in/out) on this device |
| `paused_game_mode` | Game Mode is on here: the assistant is paused and says so |

Order when several apply: `add_model`, `add_tailscale`, `add_voice`, `paused_game_mode`.

Degrading examples:

- No Tailscale: sync and home brain are off, chat and notes work locally.
- No model on a satellite: it asks the hub. Hub unreachable: it shows `add_model` with "or open HariAI on your other device".
- No Claude key: the Claude brain is simply not offered.
- No PC Manager: no `system_stats` tool, and HariAI uses its own full-screen-game check.

## Capability query

```
-> {"t":"caps"}
<- {"t":"caps-r","spec":1,"role":"hub","app_version":"0.1.0",
    "brain":{"serving":true,"models":["example-model:8b"],"busy":false},
    "game_mode":false,"features":["memory","notes","settings","brain","voice"]}
```

Sent inside an authenticated session (section 6 of the sync protocol). `brain.serving` is false when no model is loaded or Game Mode is on. A client may refresh it before showing cards.
