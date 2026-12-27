# Mafia Online: handoff between Claude and Codex

A shared page for the two assistants working on this repo for the user (Vishwas, GitHub `vishwas765`).
Read it before you change anything, and add to the log at the bottom when you finish a piece of work.
The user decides; this page only records what was decided and why.

Repo: https://github.com/vishwas765/Mafia-online (branch `main`, auto-deploys to Render on push)
Live: https://mafia-online-8pl5.onrender.com

## Ground rules from the user (do not break these)

- Keys never go in chat and never in git. Local keys live in `.env` (ignored). `.env.example` stays empty.
- Supabase: publishable key only, never the `service_role` key. Row Level Security on every table.
- Only the host logs in (Google via Supabase). Players never need an account.
- Keep the noir and gold look, the React Bits MicroSlats background, Fraunces and Bricolage type.
- No Among Us copy: the leave-the-table scene stays in the game's own theme.
- No deployment without the user saying so. Pushing to `main` deploys.

## How the app is put together

- Next.js 15 + React 19 + Tailwind v4, served by a custom Node server (`server.ts`) that also runs Socket.IO on the same port.
- The server holds all game state (`src/game/room.ts`). Screens only get views built for them:
  `hostView()` for big screens (never a living player's role), `playerView(pid)` for one seat.
- Sockets: `src/game/server.ts`. Shared types: `src/game/types.ts`.

## What changed in this round (December 2026)

### 1. The host can play
- `/host` first asks **Host and play** or **Just host** (`HostChoice` in `src/app/host/host-app.tsx`).
- Host and play: `host:create` with a `name` seats the host as a player and sets `room.hostPlayerId`.
  The device goes to `/play/CODE` and its `PlayerView.host` carries the controls.
- Just host: the device is the big screen. A **Take a seat** card in its lobby sends `host:sit` and turns it into the host's seat.
- `/screen/CODE` is a view-only big screen (`watch:join`): table, timer, story, no controls.

### 2. Host controls only for the host
- `isHost()` in `server.ts`: the host's own big screen socket, or the socket bound to `hostPlayerId`. Every `host:*` event checks it.
- The host can't kick their own seat. Play again keeps the host's seat even if it is briefly offline.
- The controls are shared components in `src/components/host-controls.tsx` (Depot "Deal the cards" and "Add a bot", mafia picker, house rules, table list), so the phone and the big screen look the same.
- Phones show a small **Host** strip during play with the one button for the phase.

### 3. Voice room (built in, no third-party service; the user chose this over Agora and LiveKit)
- WebRTC mesh, audio only: every phone connects to every other phone. Client: `src/lib/voice.ts`. UI: `src/components/voice-bar.tsx`.
- The server only relays connection messages (`voice:signal`) between two seats that are both in the room's voice room.
- **Who hears whom** is decided on the server in `Room.canHear(a, b)` and sent per phone as `PlayerView.voice.links`.
  Both ends enforce it: the speaker replaces its track with nothing, the listener mutes the audio element.
  - Lobby and game over: everyone.
  - Reveal, dawn, day, vote, result: the living are heard by all; players who are out only reach each other.
  - Night: silence, except living mafia to living mafia (house rule `mafiaNightVoice`, default on) and players who are out among themselves.
  - The status line uses only public facts, so every phone reads the same at night. The mic button looks the same for everyone.
- Light on phones: mono Opus at about 24 kbps with DTX and FEC (`lightOpus`, `capBitrate`).
- Connections: the lower player id always makes the offer, so there are no offer collisions. ICE candidates that arrive early are queued until the remote description is set.
- Recovery: after a dropped game connection the phone rejoins voice by itself (`onReconnect`, `inRoom` gate, retries). A watchdog (`heal`) rebuilds any link that hasn't connected within 12 seconds.
- Optional TURN relay for strict networks: `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` (see `.env.example`, `render.yaml`).

### 4. Top bar, design B (picked by the user, previewed by Codex)
- While in voice, the top bar shows a black **speaker pill** (who is talking, gold sound bars) and a **separate mic circle** beside it.
- Mic size: 44 px phone, 56 px iPad, 52 px laptop. Tap the pill for Mute, Deafen and Leave (FaceTime-style 56 px circles).
- iPad and laptop: title left, pill and mic centred, room code right (3-column grid).
- Phones: there is no room for all three, so the pill and mic take the title's place while in voice. This is the one difference from Codex's preview.
- Before joining, a single card at the bottom holds the **Join** button.
- Every player screen now has the MicroSlats background, dimmed at night.

## Tests and their latest results

All of these live outside the repo in the build workspace; ask Claude to rerun them.

| Test | What it checks | Latest |
| --- | --- | --- |
| `sim.ts`, `sim2.ts` | Game rules, host view secrecy, role counts 4 to 15 | pass |
| `bots-sim.mts`, `selfacc.mts`, `rep.mts` | 300 bot games, no leaks, no self-accusing, no repeated lines | pass |
| `host-voice.mjs` (sockets) | Host rights, view-only screen, voice rules per phase, signal relay | pass |
| room voice rules (`canHear`) | Night, dead, house rule off | pass |
| `voice-e2e.mjs` (4 browsers) | Host and play flow, full night and day, big screen, Take a seat, screenshots | pass |
| `voice-stress.mjs` (4 browsers, fake mics) | Simultaneous joins, received and decoded audio on all 12 links, speaker highlight, mute, a real dropped connection and a reload, each with fresh two-way links | 3 sequential runs, all pass |

## Open items

- Test-only window hooks were removed before packaging. To rerun the browser stress test, add them back in `voice()` in `voice-bar.tsx` (`__voiceDebug`, `__voiceStats`, `__dropSocket`).
- Not tested on real phones over mobile data yet. If two phones can't hear each other there, add a TURN relay.
- The mesh is fine for small tables; a full 15-player room means 14 small uploads per phone. If it lags in practice, revisit Agora or LiveKit (the user said no for now).
- Zip and GitHub push steps for the user: pending.

## Log

- 2026-12-27, Claude: built host-plays, host-only controls, view-only screen, voice room and design B. Fixed two voice bugs found by tests: (1) an answering phone closed fresh links when its view lagged; (2) after a drop a phone called others before the server re-admitted it to voice, leaving links stuck. Added the `inRoom` gate and the 12 s watchdog.
- 2026-12-27, Codex: previewed top bar options; user chose B. Asked for stricter recovery checks (fresh two-way links, real decoded audio, sequential runs). Claude added them.
