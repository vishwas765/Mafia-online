"use client";
import { CharacterPreview, Picker, PlayerTile } from "@/components/identity";
import { AccountLink, useCharacter, useSaveSeat } from "@/components/player-account";
import { useCallback, useEffect, useState } from "react";
import HoldReveal from "@/components/hold-reveal";
import { EjectScene, WinReveal } from "@/components/game-moments";
import MicroSlats from "@/components/MicroSlats/MicroSlats";
import VoiceCast from "@/components/voice-cast";
import VoiceJoin, { VoiceIsland, VoiceModeration, inCall, useLeaveVoiceOnExit, useVoice } from "@/components/voice-bar";
import { DealButtons, HostBadge, MafiaPicker, SettingsPanel, TableList, useJoinUrl, useQr } from "@/components/host-controls";
import { ROLE_INFO } from "@/game/roles";
import type { PlayerView, Role } from "@/game/types";
import { drawBack, drawFace, drawNoteFace } from "@/lib/card-art";
import { createParticleCharacter } from "@/lib/particle-character";
import { fmt, getSocket, store, useCountdown } from "@/lib/client";
import { MAX_PLAYERS } from "@/game/types";

const ROLE_TEXT: Record<Role, string> = {
  mafia: "text-[#e0898a]",
  doctor: "text-doctor",
  detective: "text-detective",
  villager: "text-villager",
};

export default function PlayerApp({ code }: { code: string }) {
  const key = `mafia-online:${code}`;
  const [view, setView] = useState<PlayerView | null>(null);
  const character = useCharacter();
  const syncNotice = useSaveSeat(view);
  const [needName, setNeedName] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [kicked, setKicked] = useState(false);
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const s = getSocket();
    const resume = () => {
      const token = store.get(key);
      if (!token) return setNeedName(true);
      s.emit("player:resume", { code, token }, (r) => {
        if (!r.ok) {
          store.del(key);
          setNeedName(true);
        }
      });
    };
    const onState = (v: unknown) => {
      const pv = v as PlayerView;
      if (pv.kind === "player" && pv.code === code) {
        setView(pv);
        setNeedName(false);
      }
    };
    const onKicked = () => {
      store.del(key);
      setView(null);
      setKicked(true);
    };
    const onConnect = () => {
      setOnline(true);
      resume(); // phones lock and browsers refresh: rejoin as the same person
    };
    const onDisconnect = () => setOnline(false);
    s.on("state", onState);
    s.on("kicked", onKicked);
    s.on("connect", onConnect);
    s.on("disconnect", onDisconnect);
    if (s.connected) resume();
    return () => {
      s.off("state", onState);
      s.off("kicked", onKicked);
      s.off("connect", onConnect);
      s.off("disconnect", onDisconnect);
    };
  }, [code, key]);

  const join = (e: React.FormEvent) => {
    e.preventDefault();
    setJoining(true);
    setError(null);
    getSocket().emit("player:join", { code, name, portrait: character.portrait, token: store.get(key) ?? undefined }, (r) => {
      setJoining(false);
      if (r.ok) store.set(key, r.token);
      else setError(r.error);
    });
  };

  useLeaveVoiceOnExit();
  const night = view?.phase === "night";
  return (
    <main className="mx-auto flex min-h-svh max-w-[560px] flex-col px-5 lg:max-w-[1180px] lg:px-10 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      {/* MicroSlats from React Bits, the same sea of slats as the host screen. It dims at night. */}
      <div className="fixed inset-0 -z-10" aria-hidden="true">
        <MicroSlats
          preset={night ? "tide" : "swell"}
          color={night ? "#221d18" : "#2e2720"}
          glintColor={night ? "#6f5d3a" : "#a8894e"}
          backgroundColor="#0e0d0c"
          slatWidth={7}
          slatHeight={20}
          gap={4}
          roundness={1}
          speed={night ? 0.3 : 0.45}
          cursorStrength={0.5}
          cursorSize={50}
          trail={1.4}
          intro
        />
      </div>
      {/* the top bar: the Live Activity takes the title's place while you're in the voice room */}
      <div className="sticky top-0 z-30 -mx-5 bg-noir/90 px-5 pb-1 backdrop-blur-md lg:-mx-10 lg:px-10">
        <header className="flex min-h-[56px] items-center justify-between gap-3 py-1.5 text-[0.95rem] text-ivory-dim md:grid md:min-h-[68px] md:grid-cols-[1fr_auto_1fr]">
          <TopTitle view={view} />
          <span className="tabular shrink-0 md:col-start-3 md:justify-self-end">Room {code}</span>
        </header>
        {/* the voice cast: everyone in voice, peeking over a ledge; they rise when they talk */}
        {view && <VoiceCast view={view} />}
      </div>
      {syncNotice}
      {!online && (
        <p role="status" className="mt-2 rounded-2xl bg-noir-2 px-4 py-3 text-[0.95rem]">
          Reconnecting. Your seat is saved.
        </p>
      )}

      {kicked ? (
        <Center title="You were removed from this room">
          <p className="text-ivory-dim">Ask the host to let you join again.</p>
        </Center>
      ) : needName && !view ? (
        <form onSubmit={join} className="join-form flex flex-1 flex-col justify-center gap-6">
          <h1 className="jf-title display text-[clamp(2.6rem,12vw,3.6rem)]">Take a seat</h1>
          <div className="jf-account empty:hidden"><AccountLink room={code}/></div>
          <Picker value={character.portrait} onChange={character.choose}/>
          <div className="jf-name">
            <label htmlFor="name" className="mb-2 block font-semibold">
              Your name
            </label>
            <input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={16}
              autoComplete="nickname"
              autoCapitalize="words"
              enterKeyHint="go"
              aria-describedby={error ? "join-error" : "name-hint"}
              aria-invalid={!!error}
              className="h-14 w-full rounded-2xl bg-noir-2 px-5 text-[1.15rem] text-ivory outline-none placeholder:text-ivory-dim focus-visible:ring-2 focus-visible:ring-gold"
              placeholder="e.g. Ananya"
            />
            {error ? (
              <p id="join-error" role="alert" className="mt-2 text-danger">
                {error}
              </p>
            ) : (
              <p id="name-hint" className="mt-2 text-[0.95rem] text-ivory-dim">
                The name everyone sees at the table. Up to 16 letters.
              </p>
            )}
          </div>
          <button className="jf-go btn btn-gold w-full" disabled={!name.trim() || joining || character.loading}>
            {joining ? "Joining" : "Join the game"}
          </button>
        </form>
      ) : !view ? (
        <Center title="Finding your seat" />
      ) : (
        <>
          <Game view={view} />
          <div className="lg:w-[min(100%,580px)]"><VoiceJoin view={view} /></div>
        </>
      )}
    </main>
  );
}

/**
 * The top bar. Phones: the Live Activity takes the title's place while you're in voice (there is no
 * room for all three). iPad and laptop: title left, speaker pill and mic centred, room code right.
 */
function TopTitle({ view }: { view: PlayerView | null }) {
  const snap = useVoice(view);
  const live = !!view && inCall(snap.status);
  return (
    <>
      <span className={`display shrink-0 text-[1.2rem] text-ivory md:col-start-1 ${live ? "hidden md:inline" : ""}`}>Mafia Online</span>
      {live && <VoiceIsland view={view} />}
    </>
  );
}

function Center({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <section className="flex flex-1 flex-col justify-center gap-4">
      <h1 className="display text-[clamp(2.2rem,10vw,3.2rem)]">{title}</h1>
      {children}
    </section>
  );
}

function Game({ view }: { view: PlayerView }) {
  const { me, phase } = view;
  const [ejectSeen, setEjectSeen] = useState<number | null>(null);
  const [winSeen, setWinSeen] = useState(false);
  useEffect(() => {
    if (phase !== "over") setWinSeen(false);
  }, [phase]);

  // big moments first, for everyone (including players who are out)
  if (phase === "result" && view.voteResult && ejectSeen !== view.round) {
    const out = view.players.find((p) => p.id === view.voteResult?.eliminated);
    return (
      <EjectScene
        key={`eject-${view.round}`}
        name={out?.name ?? null}
        role={view.voteResult.revealedRole}
        tie={view.voteResult.tie}
        onDone={() => setEjectSeen(view.round)}
      />
    );
  }
  if (phase === "over" && view.winner && !winSeen) {
    const winners = (view.allRoles ?? [])
      .filter((r) => (view.winner === "mafia" ? r.role === "mafia" : r.role !== "mafia"))
      .map((r) => r.name);
    return <WinReveal winner={view.winner} winners={winners} onDone={() => setWinSeen(true)} />;
  }

  if (phase === "lobby") return view.host ? <HostLobby view={view} /> : <Lobby view={view} />;
  let screen: React.ReactNode;
  if (phase === "reveal") screen = <Reveal view={view} />;
  else if (phase === "over") screen = <Over view={view} />;
  else if (!me.alive) screen = <Spectator view={view} />;
  else if (phase === "night") screen = <Night view={view} />;
  else if (phase === "dawn") screen = <Dawn view={view} />;
  else if (phase === "day") screen = <Day view={view} />;
  else if (phase === "vote") screen = <Vote view={view} />;
  else screen = <Result view={view} />;
  return (
    <div className="game-stage">
      <div className="game-main">
        {view.host && <HostStrip view={view} />}
        {screen}
      </div>
      <TablePanel view={view} />
    </div>
  );
}

/** Laptop and iPad landscape only: everyone's face beside the phase, the eliminated greyed. */
function TablePanel({ view }: { view: PlayerView }) {
  const alive = view.players.filter((p) => p.alive).length;
  return (
    <aside className="table-panel" aria-label="The table">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="display text-[1.8rem]">The table</h2>
        <span className="tabular text-[1.05rem] font-semibold">
          {alive}
          <span className="text-ivory-dim"> of {view.players.length} still in</span>
        </span>
      </div>
      <ul className="seat-grid is-big mt-5">
        {view.players.map((p) => (
          <li key={p.id}>
            <PlayerTile player={p} me={p.id === view.me.id} dead={!p.alive}>
              <span className="seat-tag">{!p.alive ? "out" : p.id === view.me.id ? "you" : p.host ? "host" : p.bot ? "bot" : ""}</span>
            </PlayerTile>
          </li>
        ))}
      </ul>
    </aside>
  );
}

/* ------------------------------------------------------------------ */

/**
 * The host's lobby on their own phone: the same controls as the big screen (QR, table,
 * mafia picker, Deal the cards, Add a bot, house rules), stacked for a narrow screen.
 */
function HostLobby({ view }: { view: PlayerView }) {
  const h = view.host!;
  const joinUrl = useJoinUrl(h.joinUrl, view.code);
  const qr = useQr(joinUrl, 420);
  const [copied, setCopied] = useState(false);
  const n = view.players.length;
  const counts = h.plannedRoles;
  const share = async () => {
    const data = { title: "Mafia Online", text: `Join my Mafia game. Room ${view.code}`, url: joinUrl };
    try {
      if (navigator.share) return await navigator.share(data);
    } catch {
      return;
    }
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };
  return (
    <section className="lobby-split flex flex-1 flex-col pt-3">
      <div className="lobby-left">
      <p className="text-[1rem] font-semibold text-gold">
        You&rsquo;re the host, {view.me.name}
        <HostBadge />
      </p>
      <h1 className="display mt-2 text-[clamp(2.4rem,11vw,3.4rem)]">Invite the table</h1>
      {(() => {
        const mine = view.players.find((p) => p.id === view.me.id);
        return mine ? <div className="mt-5"><CharacterPreview player={mine} /></div> : null;
      })()}
      <div className="mt-5 flex items-center gap-5">
        <div className="shrink-0 rounded-[22px] bg-ivory p-2.5">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qr} alt={`QR code to join room ${view.code}`} className="block size-[132px]" />
          ) : (
            <div className="size-[132px]" />
          )}
        </div>
        <div className="min-w-0">
          <p className="text-[0.95rem] text-ivory-dim">Room code</p>
          <p className="display tabular text-[3rem] leading-none tracking-[0.08em] text-gold">{view.code}</p>
          <button className="btn btn-ivory mt-3 min-h-[44px] px-5 text-[0.95rem]" onClick={share}>
            {copied ? "Link copied" : "Share the link"}
          </button>
        </div>
      </div>
      </div>

      <div className="lobby-right">
      <div className="mt-8 flex items-baseline justify-between gap-4 lg:mt-0">
        <h2 className="display text-[2rem]">At the table</h2>
        <span className="tabular text-[1.2rem] font-semibold">
          {n}
          <span className="text-ivory-dim"> / {MAX_PLAYERS}</span>
        </span>
      </div>
      <TableList players={view.players} meId={view.me.id} controls compact />

      <MafiaPicker value={h.settings.mafiaCount} players={n} />
      <p className="mt-5 text-[1rem] text-ivory-dim" role="status">
        {h.startBlocker ??
          `With ${n} players: ${counts.mafia} mafia, 1 doctor${counts.detective ? ", 1 detective" : ""}, ${counts.villager} villager${counts.villager === 1 ? "" : "s"}.`}
      </p>
      <DealButtons players={n} canStart={h.canStart} />
      <SettingsPanel settings={h.settings} />
      {/* host mute works even if the host hasn't joined the voice room */}
      {view.players.some((p) => p.voice && !p.host) && <VoiceModeration players={view.players} muteAll={h.voiceMuteAll} />}
      <p className="mt-6 text-[0.95rem] text-ivory-dim">
        Playing in one room with a TV?{" "}
        <a className="font-semibold text-ivory underline underline-offset-4" href={`/screen/${view.code}`} target="_blank" rel="noopener">
          Open a big screen
        </a>{" "}
        on it. It shows the code, the timer and the story, without any controls.
      </p>
      </div>
    </section>
  );
}

/** During the game: the host's one button for the phase, on top of their own screen. */
function HostStrip({ view }: { view: PlayerView }) {
  const s = getSocket();
  const h = view.host!;
  const advance = () => s.emit("host:advance");
  const winner = view.winner;
  const actions: Partial<Record<PlayerView["phase"], { label: string; onClick: () => void }>> = {
    reveal: { label: "Start the night", onClick: advance },
    dawn: { label: winner ? "See who won" : "Start the discussion", onClick: advance },
    day: { label: "Go to the vote", onClick: advance },
    vote: { label: "Close the vote", onClick: advance },
    result: { label: winner ? "See who won" : "Night falls", onClick: advance },
    over: { label: "Play again", onClick: () => s.emit("host:again") },
  };
  const action = actions[view.phase];
  const progress = h.progress
    ? `${h.progress.done} of ${h.progress.total} ${view.phase === "vote" ? "votes in" : view.phase === "reveal" ? "have seen their card" : "phones done"}`
    : null;
  const anyVoice = view.players.some((p) => p.voice && !p.host);
  if (!action && !progress && !anyVoice) return null;
  return (
    <div className="mt-2 rounded-[22px] bg-noir-2/90 px-4 py-3">
    <div className="flex items-center gap-3">
      <p className="min-w-0 flex-1 text-[0.9rem] leading-snug">
        <span className="font-semibold text-gold">Host</span>
        {progress && <span className="block text-ivory-dim">{progress}</span>}
      </p>
      {action && (
        <button className="btn btn-gold min-h-[44px] shrink-0 px-5 text-[0.95rem]" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
      {anyVoice && (
        <details className="mt-2">
          <summary className="min-h-[44px] cursor-pointer py-2 text-[0.9rem] font-semibold text-ivory-dim">Voice controls</summary>
          <VoiceModeration players={view.players} muteAll={h.voiceMuteAll} compact />
        </details>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function Lobby({ view }: { view: PlayerView }) {
  const mine = view.players.find((p) => p.id === view.me.id);
  return (
    <section className="lobby-split flex flex-1 flex-col justify-center">
      <div className="lobby-left">
      <h1 className="display text-[clamp(2.4rem,11vw,3.4rem)]">You&rsquo;re in, {view.me.name}</h1>
      <p className="mt-4 text-[1.1rem] text-ivory-dim">
        The host starts the game once 4 to 15 players have joined. Join the voice room below to talk while you wait.
      </p>
      {mine && <div className="mt-8"><CharacterPreview player={mine} /></div>}
      </div>
      <div className="lobby-right">
      <p className="mt-10 font-semibold lg:mt-0">{view.players.length} at the table</p>
      <ul className="seat-grid mt-3">
        {view.players.map((p) => (
          <li key={p.id}>
            <PlayerTile player={p} me={p.id === view.me.id}>
              {(p.host || p.bot) && <span className="seat-tag">{p.host ? "host" : "bot"}</span>}
            </PlayerTile>
          </li>
        ))}
      </ul>
      </div>
    </section>
  );
}

function RoleCard({ view, onSeen, className }: { view: PlayerView; onSeen?: () => void; className: string }) {
  const role = view.me.role!;
  const drawBase = useCallback((w: number, h: number) => drawBack(w, h, view.me.name), [view.me.name]);
  const drawReveal = useCallback(
    (w: number, h: number) => drawFace(w, h, role, view.teammates, { figure: true }),
    [role, view.teammates]
  );
  const makeOverlay = useCallback((w: number, h: number) => createParticleCharacter(w, h, role), [role]);
  const info = ROLE_INFO[role];
  return (
    <HoldReveal
      className={className}
      drawBase={drawBase}
      drawReveal={drawReveal}
      version={`${view.me.name}|${role}|${view.teammates.join(",")}`}
      onSeen={onSeen}
      makeOverlay={makeOverlay}
      label="Your character card. Press and hold to reveal it."
      secret={`You are the ${info.name}, team ${info.team}. ${info.ability}${
        role === "mafia" ? (view.teammates.length ? ` Your team: ${view.teammates.join(", ")}.` : " You work alone.") : ""
      }`}
    />
  );
}

function Reveal({ view }: { view: PlayerView }) {
  const [seen, setSeen] = useState(view.me.ready);
  const waiting = view.me.ready;
  return (
    <section className="flex flex-1 flex-col gap-5 pt-3">
      <h1 className="display text-[clamp(2.2rem,10vw,3rem)]">Your character</h1>
      <RoleCard view={view} onSeen={() => setSeen(true)} className="h-[min(62svh,560px)] w-full" />
      <p className="text-[1.05rem] text-ivory-dim">
        Hold the card to see who you are. Let go and it hides again. Keep your screen to yourself.
      </p>
      {waiting ? (
        <p role="status" className="rounded-2xl bg-noir-2 px-5 py-4 font-semibold">
          Waiting for the others to see their cards
        </p>
      ) : (
        <button className="btn btn-gold w-full" disabled={!seen} onClick={() => getSocket().emit("player:ready")}>
          {seen ? "I know my character" : "Hold the card first"}
        </button>
      )}
    </section>
  );
}

function Timer({ view, label }: { view: PlayerView; label: string }) {
  const left = useCountdown(view.endsAt, view.serverNow);
  return (
    <div className="flex items-baseline justify-between gap-4">
      <h1 className="display text-[clamp(2.4rem,11vw,3.4rem)]">{label}</h1>
      {left !== null && (
        <span className="tabular text-[1.6rem] font-semibold text-gold" aria-label={`${left} seconds left`}>
          {fmt(left)}
        </span>
      )}
    </div>
  );
}

/**
 * Every living phone sees this same layout at night: a title, a list, a confirm button and the
 * same timer. Mafia, doctor, detective and villagers (decoy) only differ in one small line of text.
 */
function Night({ view }: { view: PlayerView }) {
  const n = view.night!;
  const [sel, setSel] = useState<string | null>(n.pick);
  useEffect(() => setSel(n.pick), [n.pick]);
  const changed = sel !== n.pick;
  return (
    <section className="flex flex-1 flex-col gap-4 pt-3">
      <Timer view={view} label={`Night ${view.round}`} />
      <p className="text-[1.1rem]">{n.prompt}</p>
      <ul className="flex flex-col gap-2" role="list">
        {n.options.map((o) => (
          <li key={o.id}>
            <button className="choice" aria-pressed={sel === o.id} onClick={() => setSel(o.id)}>
              {o.name}
              {n.pick === o.id && <span className="text-[0.9rem] font-semibold">Locked in</span>}
            </button>
          </li>
        ))}
      </ul>
      <p className="min-h-[1.5rem] text-[0.95rem] text-ivory-dim">
        {n.kind === "mafia" && n.teamPicks.length
          ? n.teamPicks.map((t) => `${t.name}: ${t.target ?? "not chosen"}`).join(" · ")
          : "Your choice stays on this phone."}
      </p>
      <div className="mt-auto">
        <button
          className="btn btn-gold w-full"
          disabled={!sel || (!changed && n.submitted)}
          onClick={() => sel && getSocket().emit("player:night", { targetId: sel })}
        >
          {n.submitted && !changed ? "Locked in. Waiting for dawn" : n.submitted ? "Change my choice" : "Confirm"}
        </button>
      </div>
    </section>
  );
}

function Notes({ view }: { view: PlayerView }) {
  const role = view.me.role ? ROLE_INFO[view.me.role] : null;
  const who = role
    ? `You are the ${role.name}.` + (view.me.role === "mafia" && view.teammates.length ? ` Team: ${view.teammates.join(", ")}.` : "")
    : "";
  const texts = [who, ...view.notes.map((n) => n.text)].filter(Boolean);
  const drawBase = useCallback((w: number, h: number) => drawBack(w, h, "Your notes", "Hold to read"), []);
  const drawReveal = useCallback((w: number, h: number) => drawNoteFace(w, h, texts), [texts]);
  return (
    <HoldReveal
      className="h-[200px] w-full"
      holdMs={600}
      drawBase={drawBase}
      drawReveal={drawReveal}
      version={texts.join("|")}
      label="Your character and private notes. Press and hold to read."
      secret={texts.join(" ")}
    />
  );
}

function Narration({ text }: { text: string | null }) {
  if (!text) return null;
  return <p className="display text-[1.35rem] leading-[1.25] text-ivory">{text}</p>;
}

function Dawn({ view }: { view: PlayerView }) {
  const killed = view.players.find((p) => p.id === view.dawn?.killed);
  return (
    <section className="flex flex-1 flex-col gap-6 pt-3">
      <h1 className="display text-[clamp(2.4rem,11vw,3.4rem)]">Dawn</h1>
      <p className="text-[1.6rem] font-semibold">
        {killed ? `${killed.name} did not survive the night.` : "Nobody died last night."}
      </p>
      <Narration text={view.narration} />
      <div className="mt-auto flex flex-col gap-3">
        <Notes view={view} />
        <p className="text-[0.95rem] text-ivory-dim">The host starts the discussion.</p>
      </div>
    </section>
  );
}

function Day({ view }: { view: PlayerView }) {
  const alive = view.players.filter((p) => p.alive);
  return (
    <section className="flex flex-1 flex-col gap-5 pt-3">
      <Timer view={view} label="Discuss" />
      <p className="text-[1.1rem] text-ivory-dim">Talk it out, out loud or in the voice room. Who is lying?</p>
      <BotTalk view={view} />
      <ul className="flex flex-wrap gap-2">
        {alive.map((p) => (
          <li key={p.id} className="rounded-full bg-noir-2 px-4 py-2">
            {p.name}
            {p.bot && <span className="ml-1.5 text-[0.8rem] font-semibold text-gold">bot</span>}
          </li>
        ))}
      </ul>
      <div className="mt-auto">
        <Notes view={view} />
      </div>
    </section>
  );
}

/** The bots can't hear the room, but the room can read them. */
function BotTalk({ view }: { view: PlayerView }) {
  if (!view.chat.length) return null;
  return (
    <ul className="flex flex-col gap-2" aria-live="polite" aria-label="What the bots said">
      {view.chat.slice(-4).map((c) => (
        <li key={c.id} className="rounded-2xl bg-noir-2 px-4 py-3">
          <span className="block text-[0.85rem] font-semibold text-gold">{c.name}</span>
          {c.text}
        </li>
      ))}
    </ul>
  );
}

function Vote({ view }: { view: PlayerView }) {
  const v = view.vote!;
  const [sel, setSel] = useState<string | null>(v.pick);
  useEffect(() => setSel(v.pick), [v.pick]);
  return (
    <section className="flex flex-1 flex-col gap-4 pt-3">
      <Timer view={view} label={view.revoteBetween ? "Revote" : "Vote"} />
      <p className="text-[1.1rem]">
        {view.revoteBetween
          ? `A tie. Vote again between ${view.revoteBetween.join(" and ")}.`
          : "Who should leave the game?"}
      </p>
      <ul className="flex flex-col gap-2">
        {v.options.map((o) => (
          <li key={o.id}>
            <button className="choice" aria-pressed={sel === o.id} disabled={v.submitted} onClick={() => setSel(o.id)}>
              {o.name}
            </button>
          </li>
        ))}
      </ul>
      {v.options.length === 0 && <p className="text-ivory-dim">You are one of the tied players, so you sit this one out.</p>}
      <p role="status" className="text-[0.95rem] text-ivory-dim">
        {v.done} of {v.total} votes in
      </p>
      <div className="mt-auto">
        <button
          className="btn btn-gold w-full"
          disabled={!sel || v.submitted}
          onClick={() => sel && getSocket().emit("player:vote", { targetId: sel })}
        >
          {v.submitted ? "Vote locked" : "Cast my vote"}
        </button>
      </div>
    </section>
  );
}

function Result({ view }: { view: PlayerView }) {
  const r = view.voteResult;
  const out = view.players.find((p) => p.id === r?.eliminated);
  return (
    <section className="flex flex-1 flex-col gap-5 pt-3">
      <h1 className="display text-[clamp(2.4rem,11vw,3.4rem)]">The vote</h1>
      <p className="text-[1.6rem] font-semibold">
        {out ? `${out.name} is out.` : r?.tie ? "A tie. Nobody leaves." : "Nobody was voted out."}
      </p>
      {out && r?.revealedRole && (
        <p className={`text-[1.2rem] font-semibold ${ROLE_TEXT[r.revealedRole]}`}>
          They were {r.revealedRole === "mafia" ? "mafia" : `the ${ROLE_INFO[r.revealedRole].name}`}.
        </p>
      )}
      <Narration text={view.narration} />
      <p className="mt-auto text-[0.95rem] text-ivory-dim">Night is coming. The host brings it on.</p>
    </section>
  );
}

function RoleList({ roles }: { roles: { name: string; role: Role }[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {roles.map((r) => (
        <li key={r.name} className="flex items-center justify-between rounded-2xl bg-noir-2 px-5 py-3">
          <span className="font-semibold">{r.name}</span>
          <span className={`font-semibold ${ROLE_TEXT[r.role]}`}>{ROLE_INFO[r.role].name}</span>
        </li>
      ))}
    </ul>
  );
}

function Spectator({ view }: { view: PlayerView }) {
  const phaseText: Record<string, string> = {
    night: `Night ${view.round}`,
    dawn: "Dawn",
    day: "Day: discussion",
    vote: "Voting",
    result: "Vote result",
  };
  return (
    <section className="flex flex-1 flex-col gap-5 pt-3">
      <h1 className="display text-[clamp(2.4rem,11vw,3.4rem)]">You&rsquo;re out</h1>
      <p className="text-[1.1rem]">
        No hints and no faces until the game ends. In the voice room, only other players who are out can hear you. Now: <strong>{phaseText[view.phase] ?? ""}</strong>
      </p>
      {view.allRoles ? (
        <>
          <p className="text-ivory-dim">Everyone&rsquo;s characters, for your eyes only:</p>
          <RoleList roles={view.allRoles} />
        </>
      ) : (
        <p className="text-ivory-dim">Roles stay hidden until the game ends.</p>
      )}
    </section>
  );
}

function Over({ view }: { view: PlayerView }) {
  const myTeam = view.me.role === "mafia" ? "mafia" : "village";
  const won = view.winner === myTeam;
  return (
    <section className="flex flex-1 flex-col gap-5 pt-3">
      <h1 className="display text-[clamp(2.4rem,11vw,3.4rem)]">
        {view.winner === "village" ? "The village wins" : "The mafia win"}
      </h1>
      <p className="text-[1.3rem] font-semibold text-gold">{won ? "Your team won." : "Your team lost this time."}</p>
      {view.allRoles && <RoleList roles={view.allRoles} />}
      <p className="mt-auto text-[0.95rem] text-ivory-dim">The host can start another game. Keep this page open.</p>
    </section>
  );
}
