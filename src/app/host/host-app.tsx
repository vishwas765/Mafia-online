"use client";
import { CastRow, Picker } from "@/components/identity";
import { useCharacter } from "@/components/player-account";
/**
 * The big screen (projector or laptop). It only ever receives HostView, which never contains
 * a living player's role, a night choice or who is acting. Safe to show to the whole room.
 * Two kinds: the host's own screen (with controls) and a view-only screen at /screen/CODE.
 */
import { useEffect, useRef, useState } from "react";
import { EjectScene, WinReveal } from "@/components/game-moments";
import MicroSlats from "@/components/MicroSlats/MicroSlats";
import { BotBadge, DealButtons, HostBadge, MafiaPicker, SettingsPanel, TableList, useJoinUrl, useQr } from "@/components/host-controls";
import { VoiceModeration } from "@/components/voice-bar";
import { ROLE_INFO } from "@/game/roles";
import { MAX_PLAYERS, type HostView, type Role } from "@/game/types";
import { fmt, getSocket, store, useCountdown } from "@/lib/client";
import { supabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/client";

const HOST_KEY = "mafia-online:host";
export const seatKey = (code: string) => `mafia-online:${code}`;

async function accessToken() {
  if (!supabaseConfigured) return undefined;
  const { data } = await createClient().auth.getSession();
  return data.session?.access_token;
}

export default function HostApp({ watchCode }: { watchCode?: string }) {
  const readOnly = !!watchCode;
  const [view, setView] = useState<HostView | null>(null);
  const [speak, setSpeak] = useState(false);
  const [me, setMe] = useState<{ name: string; avatar: string | null } | null>(null);
  // "choose": no room yet, ask how to host. "open": connecting to a room.
  const [stage, setStage] = useState<"loading" | "choose" | "open" | "missing">("loading");

  // the signed-in host's profile (RLS: a person can only read their own row)
  useEffect(() => {
    if (!supabaseConfigured || readOnly) return;
    const sb = createClient();
    sb.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: p } = await sb.from("profiles").select("display_name, avatar_url").eq("id", data.user.id).maybeSingle();
      setMe({
        name: p?.display_name ?? data.user.user_metadata?.full_name ?? "Host",
        avatar: p?.avatar_url ?? data.user.user_metadata?.avatar_url ?? null,
      });
    });
  }, [readOnly]);

  useEffect(() => {
    const s = getSocket();
    const connect = () => {
      if (watchCode) {
        s.emit("watch:join", { code: watchCode }, (r) => setStage(r.ok ? "open" : "missing"));
        return;
      }
      const saved = store.get(HOST_KEY);
      if (!saved) return setStage("choose");
      try {
        const { code, hostToken } = JSON.parse(saved);
        s.emit("host:resume", { code, hostToken }, (r) => {
          if (r.ok) setStage("open");
          else {
            store.del(HOST_KEY);
            setStage("choose");
          }
        });
      } catch {
        store.del(HOST_KEY);
        setStage("choose");
      }
    };
    const onState = (v: unknown) => {
      if ((v as HostView).kind === "host") setView(v as HostView);
    };
    s.on("state", onState);
    s.on("connect", connect);
    if (s.connected) connect();
    return () => {
      s.off("state", onState);
      s.off("connect", connect);
    };
  }, [watchCode]);

  /** "Just host": this device becomes the big screen. */
  const hostOnly = async () => {
    setStage("open");
    getSocket().emit("host:create", { accessToken: await accessToken() }, (r) => {
      if (r.ok) store.set(HOST_KEY, JSON.stringify({ code: r.code, hostToken: r.hostToken }));
      else if (r.error === "signin") window.location.href = "/login?next=/host";
      else setStage("choose");
    });
  };
  /** "Host and play": take the first seat and go to the player screen, with the host controls. */
  const hostAndPlay = async (name: string, portrait: number) => {
    return new Promise<string | null>((resolve) => {
      void accessToken().then((t) =>
        getSocket().emit("host:create", { accessToken: t, name, portrait }, (r) => {
          if (!r.ok) {
            if (r.error === "signin") window.location.href = "/login?next=/host";
            return resolve(r.error);
          }
          if (r.token) store.set(seatKey(r.code), r.token);
          store.del(HOST_KEY);
          window.location.href = `/play/${r.code}`;
          resolve(null);
        })
      );
    });
  };

  // Voice narration: read each new narrator line and each new bot line aloud from the big screen
  const lastSpoken = useRef<string | null>(null);
  const spokenChat = useRef(new Set<string>());
  useEffect(() => {
    if (!speak || !("speechSynthesis" in window)) return;
    for (const c of view?.chat ?? []) {
      if (spokenChat.current.has(c.id)) continue;
      spokenChat.current.add(c.id);
      const u = new SpeechSynthesisUtterance(`${c.name} says: ${c.text}`);
      u.rate = 1.02;
      u.pitch = 1.25; // a lighter, more robotic voice than the narrator
      window.speechSynthesis.speak(u);
    }
  }, [view?.chat, speak]);
  useEffect(() => {
    const line = view?.narration;
    if (!speak || !line || line === lastSpoken.current || !("speechSynthesis" in window)) return;
    lastSpoken.current = line;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(line);
    u.rate = 0.95;
    u.pitch = 0.9;
    window.speechSynthesis.speak(u);
  }, [view?.narration, speak]);

  const newRoom = () => {
    store.del(HOST_KEY);
    window.location.reload();
  };

  const night = view?.phase === "night";
  const background = (
    // MicroSlats from React Bits: a dark sea of slats behind the big screen. It dims at night.
    <div className="fixed inset-0 -z-10" aria-hidden="true">
      <MicroSlats
        preset={night ? "tide" : "swell"}
        color={night ? "#2a241e" : "#3a3128"}
        glintColor={night ? "#8a7448" : "#c9a45c"}
        backgroundColor="#0e0d0c"
        slatWidth={8}
        slatHeight={22}
        gap={4}
        roundness={1}
        speed={night ? 0.35 : 0.5}
        cursorStrength={0.6}
        cursorSize={60}
        trail={1.6}
        intro
      />
    </div>
  );

  if (stage === "choose") {
    return (
      <main className="relative flex min-h-svh flex-col px-[var(--gutter)] pb-8 pt-6">
        {background}
        <HostChoice defaultName={me?.name ?? ""} onHostOnly={hostOnly} onHostAndPlay={hostAndPlay} />
      </main>
    );
  }
  if (stage === "missing") {
    return (
      <main className="grid min-h-svh place-items-center px-[var(--gutter)] text-center">
        {background}
        <div>
          <p className="display text-[2.5rem]">No game with that code</p>
          <p className="mt-3 text-ivory-dim">The room may have closed. Ask the host for the new code.</p>
        </div>
      </main>
    );
  }
  if (!view) {
    return (
      <main className="grid min-h-svh place-items-center">
        {background}
        <p className="display text-[2.5rem]">Opening the room</p>
      </main>
    );
  }

  return (
    <main className="relative flex min-h-svh flex-col px-[var(--gutter)] pb-8 pt-6">
      {background}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <span className="display text-[1.6rem]">Mafia Online</span>
        <div className="flex flex-wrap items-center gap-3 text-[1rem]">
          {me && (
            <a href="/account" className="flex min-h-[44px] items-center gap-2 rounded-full bg-noir-2 py-1 pl-1 pr-4 hover:bg-noir-3" title="Your profile">
              {me.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={me.avatar} alt="" width={36} height={36} className="size-9 rounded-full" referrerPolicy="no-referrer" />
              ) : (
                <span aria-hidden="true" className="grid size-9 place-items-center rounded-full bg-noir-3 font-semibold text-gold">
                  {me.name.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span>
                Hosted by <strong>{me.name}</strong>
              </span>
            </a>
          )}
          {view.phase !== "lobby" && (
            <span className="tabular rounded-full bg-noir-2 px-4 py-2">
              Room <strong className="text-gold">{view.code}</strong>
            </span>
          )}
          <button className="btn btn-ghost min-h-[44px] px-4 text-[1rem]" aria-pressed={speak} onClick={() => setSpeak((v) => !v)}>
            {speak ? "Narration: on" : "Read aloud"}
          </button>
          {!readOnly && (view.phase === "lobby" || view.phase === "over") && (
            <button className="btn btn-ghost min-h-[44px] px-4 text-[1rem]" onClick={newRoom}>
              New room
            </button>
          )}
        </div>
      </header>
      <div className="flex flex-1 flex-col">
        {view.phase === "lobby" ? <Lobby view={view} readOnly={readOnly} defaultName={me?.name ?? ""} /> : <Stage view={view} readOnly={readOnly} />}
      </div>
    </main>
  );
}

/* ------------------------------------------------------------------ */

/** Before a room exists: keep this device as the big screen, or sit at the table and play too. */
function HostChoice({
  defaultName,
  onHostOnly,
  onHostAndPlay,
}: {
  defaultName: string;
  onHostOnly: () => void;
  onHostAndPlay: (name: string, portrait: number) => Promise<string | null>;
}) {
  const [name, setName] = useState(defaultName);
  const character = useCharacter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (defaultName) setName((n) => n || defaultName.slice(0, 16));
  }, [defaultName]);
  const play = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const err = await onHostAndPlay(name, character.portrait);
    if (err) {
      setError(err);
      setBusy(false);
    }
  };
  const card = "flex flex-col rounded-[28px] bg-noir-2/90 p-7";
  return (
    <div className="mx-auto flex w-full max-w-[64rem] flex-1 flex-col justify-center py-10">
      <h1 className="display text-[clamp(2.6rem,6vw,4.6rem)]">How do you want to host?</h1>
      <p className="mt-4 max-w-[40ch] text-[1.15rem] text-ivory-dim">
        Either way, only you get the host controls. You can switch to playing later from the lobby.
      </p>
      <div className="mt-10 grid gap-5 md:grid-cols-2">
        <form className={card} onSubmit={play}>
          <h2 className="display text-[2rem]">Host and play</h2>
          <p className="mt-2 text-ivory-dim">
            Take a seat at the table on this device and get a secret character like everyone else. The host controls sit on your screen.
            No big screen needed.
          </p>
          <Picker value={character.portrait} onChange={character.choose}/>
          <label htmlFor="host-name" className="mt-6 block font-semibold">
            Your name
          </label>
          <input
            id="host-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={16}
            autoComplete="nickname"
            autoCapitalize="words"
            aria-invalid={!!error}
            aria-describedby={error ? "host-name-error" : undefined}
            className="mt-2 h-14 w-full rounded-2xl bg-noir px-5 text-[1.15rem] text-ivory outline-none placeholder:text-ivory-dim focus-visible:ring-2 focus-visible:ring-gold"
            placeholder="e.g. Ananya"
          />
          {error && (
            <p id="host-name-error" role="alert" className="mt-2 text-danger">
              {error}
            </p>
          )}
          <button className="btn btn-gold mt-6 w-full" disabled={!name.trim() || busy || character.loading}>
            {busy ? "Opening the room" : "Open the room and sit down"}
          </button>
        </form>
        <div className={card}>
          <h2 className="display text-[2rem]">Just host</h2>
          <p className="mt-2 text-ivory-dim">
            Keep this laptop as the big screen: it shows the join code, the timer and the story, and holds the controls. Everyone else plays on
            their phones.
          </p>
          <div className="my-8 flex flex-1 items-center justify-center">
            <CastRow from={3} count={6} />
          </div>
          <button className="btn btn-ivory mt-auto w-full" onClick={onHostOnly}>
            Use this as the big screen
          </button>
        </div>
      </div>
    </div>
  );
}

function Lobby({ view, readOnly, defaultName }: { view: HostView; readOnly: boolean; defaultName: string }) {
  const joinUrl = useJoinUrl(view.joinUrl, view.code);
  const qr = useQr(joinUrl);
  const n = view.players.length;
  const counts = view.plannedRoles;
  const hostSeated = view.players.some((p) => p.host);

  return (
    <div className="mt-8 grid flex-1 gap-10 lg:grid-cols-12 lg:gap-14">
      <section className="lg:col-span-5">
        <h1 className="display text-[clamp(2.6rem,4.6vw,4.4rem)]">Scan to join</h1>
        <div className="mt-6 inline-block rounded-[28px] bg-ivory p-4">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qr} alt={`QR code to join room ${view.code}`} className="block size-[min(34vw,340px)] min-w-[220px] min-h-[220px]" />
          ) : (
            <div className="size-[min(34vw,340px)] min-h-[220px] min-w-[220px]" />
          )}
        </div>
        <p className="mt-6 text-[1.1rem] text-ivory-dim">Or open this on a phone and type the code:</p>
        <p className="mt-1 break-all text-[1.15rem] font-semibold">{joinUrl.replace(/\/play\/\w+$/, "")}</p>
        <p className="display tabular mt-4 text-[clamp(3.2rem,6vw,5.5rem)] tracking-[0.08em] text-gold">{view.code}</p>
      </section>

      <section className="flex flex-col lg:col-span-7">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="display text-[clamp(2.2rem,3.6vw,3.4rem)]">At the table</h2>
          <span className="tabular text-[1.4rem] font-semibold">
            {n}
            <span className="text-ivory-dim"> / {MAX_PLAYERS}</span>
          </span>
        </div>
        {n === 0 ? (
          <p className="mt-6 text-[1.2rem] text-ivory-dim">Nobody yet. Names appear here as phones join.</p>
        ) : (
          <TableList players={view.players} controls={!readOnly} />
        )}

        {readOnly ? (
          <p className="mt-8 text-[1.15rem] text-ivory-dim">
            {view.startBlocker ?? "Ready. The host deals the cards from their phone."}
          </p>
        ) : (
          <>
            {!hostSeated && <TakeASeat defaultName={defaultName} />}
            <MafiaPicker value={view.settings.mafiaCount} players={n} />
            <p className="mt-5 text-[1.05rem] text-ivory-dim" role="status">
              {view.startBlocker ??
                `With ${n} players: ${counts.mafia} mafia, 1 doctor${counts.detective ? ", 1 detective" : ""}, ${counts.villager} villager${counts.villager === 1 ? "" : "s"}.`}
            </p>
            <DealButtons players={n} canStart={view.canStart} />
            <SettingsPanel settings={view.settings} />
            <VoiceModeration players={view.players} muteAll={view.voiceMuteAll} />
          </>
        )}
      </section>
    </div>
  );
}

/** The big-screen host decides to play after all: this device becomes their seat. */
function TakeASeat({ defaultName }: { defaultName: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const character = useCharacter();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (defaultName) setName((n) => n || defaultName.slice(0, 16));
  }, [defaultName]);
  if (!open) {
    return (
      <div className="mt-6 flex flex-wrap items-center gap-4 rounded-[22px] bg-noir-2/80 px-5 py-4">
        <p className="flex-1 text-[1.05rem]">Want to play too? Take a seat on this device and keep the host controls.</p>
        <button className="btn btn-ivory min-h-[48px] px-6 text-[1rem]" onClick={() => setOpen(true)}>
          Take a seat
        </button>
      </div>
    );
  }
  return (
    <form
      className="mt-6 flex flex-wrap items-end gap-3 rounded-[22px] bg-noir-2/80 px-5 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        getSocket().emit("host:sit", { name, portrait: character.portrait }, (r) => {
          if (!r.ok) {
            setBusy(false);
            return setError(r.error);
          }
          const saved = store.get(HOST_KEY);
          const code = saved ? JSON.parse(saved).code : null;
          store.del(HOST_KEY);
          if (code) {
            store.set(seatKey(code), r.token);
            window.location.href = `/play/${code}`;
          }
        });
      }}
    >
      <div className="min-w-[12rem] flex-1">
        <Picker value={character.portrait} onChange={character.choose}/>
        <label htmlFor="sit-name" className="block font-semibold">
          Your name at the table
        </label>
        <input
          id="sit-name"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={16}
          aria-invalid={!!error}
          aria-describedby={error ? "sit-error" : undefined}
          className="mt-2 h-12 w-full rounded-2xl bg-noir px-4 text-[1.05rem] text-ivory outline-none focus-visible:ring-2 focus-visible:ring-gold"
        />
        {error && (
          <p id="sit-error" role="alert" className="mt-2 text-danger">
            {error}
          </p>
        )}
      </div>
      <button className="btn btn-gold min-h-[48px] px-6 text-[1rem]" disabled={!name.trim() || busy || character.loading}>
        Sit down
      </button>
      <button type="button" className="btn btn-ghost min-h-[48px] px-5 text-[1rem]" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </form>
  );
}

/* ------------------------------------------------------------------ */

const ROLE_TEXT: Record<Role, string> = {
  mafia: "text-[#e0898a]",
  doctor: "text-doctor",
  detective: "text-detective",
  villager: "text-villager",
};

function BigTimer({ view }: { view: HostView }) {
  const left = useCountdown(view.endsAt, view.serverNow);
  if (left === null) return null;
  return (
    <p className="display tabular text-[clamp(4rem,11vw,10rem)] leading-none text-gold" aria-label={`${left} seconds left`}>
      {fmt(left)}
    </p>
  );
}

function Stage({ view, readOnly }: { view: HostView; readOnly: boolean }) {
  const s = getSocket();
  // the two big moments play once each, then give way to the normal screen
  const [ejectSeen, setEjectSeen] = useState<number | null>(null);
  const [winSeen, setWinSeen] = useState(false);
  useEffect(() => {
    if (view.phase !== "over") setWinSeen(false);
  }, [view.phase]);
  const advance = () => s.emit("host:advance");
  const alive = view.players.filter((p) => p.alive);
  const killed = view.players.find((p) => p.id === view.dawn?.killed);
  const out = view.players.find((p) => p.id === view.voteResult?.eliminated);
  const name = (id: string) => view.players.find((p) => p.id === id)?.name ?? "";

  let title = "";
  let lead: React.ReactNode = null;
  let action: { label: string; onClick: () => void } | null = null;

  switch (view.phase) {
    case "reveal":
      title = "Check your phone";
      lead = "Press and hold your card to see your character. Let go and it hides. Tell no one.";
      action = { label: "Start the night", onClick: advance };
      break;
    case "night":
      title = `Night ${view.round}`;
      lead = "Everyone, act on your phone. Every phone has something to do, so nobody gives themselves away.";
      break;
    case "dawn":
      title = "Dawn";
      lead = killed ? `${killed.name} did not survive the night.` : "Nobody died last night.";
      action = { label: view.winner ? "See who won" : "Start the discussion", onClick: advance };
      break;
    case "day":
      title = "Discuss";
      lead = "Talk it out, out loud. Who is lying?";
      action = { label: "Go to the vote", onClick: advance };
      break;
    case "vote":
      title = view.revoteBetween ? "Revote" : "Vote";
      lead = view.revoteBetween
        ? `A tie. Vote again, only between ${view.revoteBetween.join(" and ")}.`
        : "Everyone votes on their phone.";
      action = { label: "Close the vote", onClick: advance };
      break;
    case "result":
      title = "The vote";
      lead = out ? `${out.name} is out.` : view.voteResult?.tie ? "A tie. Nobody leaves today." : "Nobody was voted out.";
      action = { label: "Night falls", onClick: advance };
      break;
    case "over":
      title = view.winner === "village" ? "The village wins" : "The mafia win";
      action = { label: "Play again", onClick: () => s.emit("host:again") };
      break;
  }

  const winners =
    view.phase === "over" && view.winner
      ? view.players.filter((p) => (view.winner === "mafia" ? p.role === "mafia" : p.role && p.role !== "mafia")).map((p) => p.name)
      : [];

  return (
    <div className="mt-8 grid flex-1 gap-10 lg:grid-cols-12 lg:gap-14">
      {view.phase === "result" && view.voteResult && ejectSeen !== view.round && (
        <EjectScene
          key={`eject-${view.round}`}
          name={out?.name ?? null}
          role={view.voteResult.revealedRole}
          tie={view.voteResult.tie}
          onDone={() => setEjectSeen(view.round)}
        />
      )}
      {view.phase === "over" && view.winner && !winSeen && (
        <WinReveal winner={view.winner} winners={winners} onDone={() => setWinSeen(true)} />
      )}
      <section className="flex flex-col lg:col-span-7">
        <h1 className="display text-[clamp(3.6rem,8vw,8rem)]">{title}</h1>
        {lead && <p className="mt-6 max-w-[34ch] text-[clamp(1.4rem,2.4vw,2.2rem)] font-semibold leading-[1.25]">{lead}</p>}
        {view.phase === "result" && out && view.voteResult?.revealedRole && (
          <p className={`mt-3 text-[clamp(1.2rem,2vw,1.8rem)] font-semibold ${ROLE_TEXT[view.voteResult.revealedRole]}`}>
            They were {view.voteResult.revealedRole === "mafia" ? "mafia" : `the ${ROLE_INFO[view.voteResult.revealedRole].name}`}.
          </p>
        )}
        {view.chat.length > 0 && <BotChat chat={view.chat} />}
        {view.narration && view.phase !== "over" && view.chat.length === 0 && (
          <p className="display mt-8 max-w-[40ch] text-[clamp(1.3rem,2vw,1.9rem)] leading-[1.3] text-ivory-dim">{view.narration}</p>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-6 pt-10">
          <BigTimer view={view} />
          {view.progress && (
            <p role="status" className="text-[1.3rem] text-ivory-dim">
              {view.progress.done} of {view.progress.total} {view.phase === "vote" ? "votes in" : view.phase === "reveal" ? "have seen their card" : "phones done"}
            </p>
          )}
        </div>
        {action && !readOnly && (
          <div className="mt-8">
            <button className="btn btn-gold" onClick={action.onClick}>
              {action.label}
            </button>
          </div>
        )}
        {!readOnly && view.players.some((p) => p.voice) && <VoiceModeration players={view.players} muteAll={view.voiceMuteAll} />}
      </section>

      <aside className="lg:col-span-5">
        {view.phase === "result" && view.voteResult && view.voteResult.tally.length > 0 ? (
          <>
            <h2 className="display text-[2rem]">Votes</h2>
            <ul className="mt-5 flex flex-col gap-3">
              {view.voteResult.tally.map((t) => (
                <li key={t.id} className="flex items-center justify-between rounded-2xl bg-noir-2 px-5 py-4 text-[1.3rem]">
                  <span className="font-semibold">{name(t.id)}</span>
                  <span className="tabular text-gold">{t.votes}</span>
                </li>
              ))}
            </ul>
          </>
        ) : view.phase === "over" ? (
          <Review view={view} />
        ) : (
          <>
            <h2 className="display text-[2rem]">Still in ({alive.length})</h2>
            <ul className="mt-5 grid grid-cols-2 gap-3">
              {view.players.map((p) => (
                <li
                  key={p.id}
                  className={`rounded-2xl px-5 py-4 text-[1.25rem] font-semibold ${p.alive ? "bg-noir-2" : "bg-transparent text-ivory-dim line-through"}`}
                >
                  {p.name}
                  {p.host && <HostBadge />}
                  {p.bot && <BotBadge />}
                  {!p.alive && p.role && (
                    <span className={`block text-[0.95rem] font-normal no-underline ${ROLE_TEXT[p.role]}`}>{ROLE_INFO[p.role].name}</span>
                  )}
                  {p.alive && !p.connected && <span className="block text-[0.85rem] font-normal text-ivory-dim">reconnecting</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </aside>
    </div>
  );
}

/** What the bots said out loud today. Public, so it is safe on the big screen. */
function BotChat({ chat }: { chat: { id: string; name: string; text: string }[] }) {
  return (
    <ul className="mt-8 flex max-w-[44rem] flex-col gap-3" aria-live="polite" aria-label="What the bots said">
      {chat.slice(-5).map((c) => (
        <li key={c.id} className="rounded-[20px] bg-noir-2/90 px-5 py-4">
          <span className="block text-[0.95rem] font-semibold text-gold">{c.name}</span>
          <span className="text-[clamp(1.1rem,1.6vw,1.4rem)] leading-[1.35]">{c.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Post-game review: roles revealed and the round-by-round record (the base for the AI review later). */
function Review({ view }: { view: HostView }) {
  return (
    <>
      <h2 className="display text-[2rem]">Everyone&rsquo;s character</h2>
      <ul className="mt-5 grid grid-cols-2 gap-3">
        {view.players.map((p) => (
          <li key={p.id} className="rounded-2xl bg-noir-2 px-5 py-3">
            <span className="block text-[1.2rem] font-semibold">{p.name}</span>
            {p.role && <span className={`text-[1rem] font-semibold ${ROLE_TEXT[p.role]}`}>{ROLE_INFO[p.role].name}</span>}
          </li>
        ))}
      </ul>
      {view.review && view.review.length > 0 && (
        <>
          <h2 className="display mt-10 text-[2rem]">How it went</h2>
          <ol className="mt-4 flex flex-col gap-4 text-[1.05rem]">
            {view.review.map((r) => (
              <li key={r.round} className="rounded-2xl bg-noir-2 px-5 py-4">
                <strong className="block text-gold">Round {r.round}</strong>
                Mafia aimed at {r.mafiaTarget ?? "nobody"}
                {r.doctorSave ? `, the doctor protected ${r.doctorSave}` : ""}
                {r.detectiveCheck ? `, the detective checked ${r.detectiveCheck.target}` : ""}.{" "}
                {r.killed ? `${r.killed} died.` : "Nobody died."}{" "}
                {r.eliminated ? `The village voted out ${r.eliminated}.` : Object.keys(r.votes).length ? "The vote removed nobody." : ""}
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}
