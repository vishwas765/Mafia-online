# Mafia Online

A party game of Mafia for 4 to 15 players. One big screen hosts, everyone plays on their phone, nothing to install.

## Run it on a laptop (same Wi-Fi)

```bash
npm install
npm run dev
```

Open **http://localhost:3000/host** on the laptop or projector. Phones scan the QR code. Phones and laptop must be on the same Wi-Fi. School Wi-Fi often blocks devices from talking to each other: if phones can't connect, turn on a hotspot on the laptop or a phone and join everything to that. Or put it online (below).

For a faster version: `npm run build` then `npm start`.

## Put it online (anyone, anywhere)

The game needs a server that stays running and keeps WebSocket connections open. Use a host that runs a long-lived Node app:

- **Render** (free tier): push this folder to GitHub, then on render.com choose New > Blueprint and pick the repo. `render.yaml` does the rest.
- **Railway, Fly.io, Koyeb or a VPS**: deploy with the `Dockerfile`.

Once it's live, open `https://your-app-address/host`. The QR code and join link use that address automatically, so players anywhere in the world can join.

Vercel is great for the AI SDK but not for this server: Vercel functions can't hold WebSocket connections or keep game rooms in memory. Host the game on Render or Railway. The Vercel AI SDK works from there too.

All rooms live in one server process. That's plenty for a class or a school. If you ever need several servers behind a load balancer, add the Socket.IO Redis adapter and move room state into Redis.

## Hosting: on a big screen, or from your own phone

Open **Host a game** and pick one:

- **Host and play.** You sit at the table on this device and get a character like everyone else. The host controls (Deal the cards, Add a bot, house rules, the button for each phase) appear on your screen only. No laptop needed.
- **Just host.** This device is the big screen with the controls, like a game show. Changed your mind? Press **Take a seat** in the lobby.

The server obeys host commands only from the host's big screen or the host's own seat. If you play from your phone and still want a TV, open `/screen/CODE` on it: the table, timer and story, no controls.

## Voice room

Every phone has a voice room bar at the bottom: **Join**, then **Mute**, **Deafen** and **Leave**, like a FaceTime call. Phones connect straight to each other (WebRTC, audio only, up to 15 people), and the game decides who hears whom:

- Lobby and game over: everyone.
- Day, dawn, voting: the whole table hears the living. Players who are out only hear each other.
- Night: silence, except the mafia can whisper to each other (a house rule you can turn off).

The microphone needs HTTPS (your Render address is fine) or `localhost`. On some mobile and school networks a direct connection fails; set `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL` from any TURN provider to relay it.

## Login with Supabase (hosts only)

Hosts sign in with Google. Players never need an account. Until the two values below are filled in, the game runs without login, so you can keep testing.

1. **Keys.** In the Supabase dashboard open **Project Settings > API Keys**. Copy the **Project URL** and the **publishable key** (starts with `sb_publishable_`, or the older "anon public" key). Paste them into `.env.local` after `NEXT_PUBLIC_SUPABASE_URL=` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=`. Never use the secret / `service_role` key in this app.
2. **Table.** Open **SQL Editor > New query**, paste everything from `supabase/migrations/0001_profiles.sql` and press **Run**. It creates `profiles` with Row Level Security on: each person can read and edit only their own row, signed-out visitors get nothing.
3. **Google.** Open **Authentication > Sign In / Providers > Google**, turn it on and paste a Google OAuth Client ID and Secret (made in Google Cloud Console > APIs & Services > Credentials > OAuth client ID > Web application). In Google, add this as an authorised redirect URI: `https://<your-project-ref>.supabase.co/auth/v1/callback`.
4. **Redirects.** Open **Authentication > URL Configuration**. Set Site URL to where the app lives (`http://localhost:3000` while testing) and add `http://localhost:3000/auth/callback` to Redirect URLs. When you deploy, add `https://your-app-address/auth/callback` too.
5. Restart `npm run dev` and open `/host`. You'll be sent to `/login`, then back to the host screen after Google.

`.env.local` is in `.gitignore`, so your keys never go to GitHub. On Render or Railway, add the same two variables in the dashboard.

## How it's built

| Part | Where |
| --- | --- |
| Rules, phases, timers (the source of truth) | `src/game/room.ts` |
| Roles and role counts | `src/game/roles.ts` |
| Live connections (Socket.IO) | `src/game/server.ts`, `server.ts` |
| AI narrator (public events only) | `src/game/narrator.ts` |
| Host screen | `src/app/host/` |
| Phone screens | `src/app/play/[code]/` |
| Press-and-hold blob reveal | `src/components/hold-reveal.tsx`, `src/components/blob-reveal/blob-reveal.js` |
| Front page | `src/app/home.tsx` |
| Supabase clients (browser, server, session refresh) | `src/lib/supabase/` , `src/middleware.ts` |
| Login, Google callback, sign out, profile | `src/app/login/`, `src/app/auth/`, `src/app/account/` |
| Database tables and RLS policies | `supabase/migrations/` |

Secrets never reach the big screen: the host only ever receives a public view of the game, built in `Room.hostView()`. Each phone receives only its own view, from `Room.playerView()`.

## House rules (chosen on the host screen)

- How many mafia: Auto (1 for 4 to 5 players, 2 for 6 to 8, 3 for 9 or more), or 1, 2 or 3. The mafia must start as fewer than half the table.
- Several mafia: the most-picked target is eliminated, and a tie means no kill.
- Doctor saving themselves: once per game, or never.
- Vote ties: one revote between the tied players (a second tie means nobody leaves), or nobody leaves.
- Dead players: a spectator screen, with everyone's roles if the host allows it.
- Reconnecting: each phone stores a token, so a locked phone or a refresh rejoins the same seat.
- Night decoys: every living phone has a task at night (villagers pick who seems suspicious), so nobody can tell who is acting by watching phones.

## Adding AI

1. **Narrator** (ready): set `AI_GATEWAY_API_KEY`. It writes one line per public event, in the theme the host picks, and falls back to written lines if the model is slow.
2. **Post-game review**: every round's picks, saves, checks, suspicions and votes are recorded in `RoundRecord` (`src/game/types.ts`) and shown at game over. Send that record to the AI SDK to explain who was suspected when and which vote turned the game.
3. **Voice narration** (ready): the host's "Read aloud" button reads each line with the browser's speech.
4. **Bot players** (ready): the host's "Add a bot" button seats a bot. Bots get a secret character, act at night, talk during the day and vote. Their decisions are rule-based (`src/game/bots.ts`) and use only what that seat could know. With `AI_GATEWAY_API_KEY` set, their day talk is written by the AI SDK; a mafia bot is told never to admit it, and any line that slips is replaced. "Sharp" bots act on detective claims and revealed roles, "Easy" bots mostly guess.
