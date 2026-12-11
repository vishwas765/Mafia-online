"use client";
import { useCallback, useEffect, useState } from "react";
import HoldReveal from "@/components/hold-reveal";
import { EjectScene, WinReveal } from "@/components/game-moments";
import { ROLE_INFO } from "@/game/roles";
import type { PlayerView, Role } from "@/game/types";
import { drawBack, drawFace, drawNoteFace } from "@/lib/card-art";
import { createParticleCharacter } from "@/lib/particle-character";
import { fmt, getSocket, store, useCountdown } from "@/lib/client";

const ROLE_TEXT: Record<Role, string> = {
  mafia: "text-[#e0898a]",
  doctor: "text-doctor",
  detective: "text-detective",
  villager: "text-villager",
};

export default function PlayerApp({ code }: { code: string }) {
  const key = `mafia-online:${code}`;
  const [view, setView] = useState<PlayerView | null>(null);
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
    getSocket().emit("player:join", { code, name, token: store.get(key) ?? undefined }, (r) => {
      setJoining(false);
      if (r.ok) store.set(key, r.token);
      else setError(r.error);
    });
  };

  return (
    <main className="mx-auto flex min-h-svh max-w-[520px] flex-col px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between gap-4 py-2 text-[0.95rem] text-ivory-dim">
        <span className="display text-[1.2rem] text-ivory">Mafia Online</span>
        <span className="tabular">Room {code}</span>
      </header>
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
        <form onSubmit={join} className="flex flex-1 flex-col justify-center gap-6">
          <h1 className="display text-[clamp(2.6rem,12vw,3.6rem)]">Take a seat</h1>
          <div>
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
                The name everyone sees on the big screen. Up to 16 letters.
              </p>
            )}
          </div>
          <button className="btn btn-gold w-full" disabled={!name.trim() || joining}>
            {joining ? "Joining" : "Join the game"}
          </button>
        </form>
      ) : !view ? (
        <Center title="Finding your seat" />
      ) : (
        <Game view={view} />
      )}
    </main>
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

  if (phase === "lobby") return <Lobby view={view} />;
  if (phase === "reveal") return <Reveal view={view} />;
  if (phase === "over") return <Over view={view} />;
  if (!me.alive) return <Spectator view={view} />;
  if (phase === "night") return <Night view={view} />;
  if (phase === "dawn") return <Dawn view={view} />;
  if (phase === "day") return <Day view={view} />;
  if (phase === "vote") return <Vote view={view} />;
  return <Result view={view} />;
}

/* ------------------------------------------------------------------ */

function Lobby({ view }: { view: PlayerView }) {
  return (
    <section className="flex flex-1 flex-col justify-center">
      <h1 className="display text-[clamp(2.4rem,11vw,3.4rem)]">You&rsquo;re in, {view.me.name}</h1>
      <p className="mt-4 text-[1.1rem] text-ivory-dim">
        Look for your name on the big screen. The host starts the game once 4 to 15 players have joined.
      </p>
      <p className="mt-10 font-semibold">{view.players.length} at the table</p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {view.players.map((p) => (
          <li key={p.id} className={`rounded-full px-4 py-2 ${p.id === view.me.id ? "bg-gold text-noir" : "bg-noir-2"}`}>
            {p.name}
            {p.bot && <span className="ml-1.5 text-[0.8rem] font-semibold text-gold">bot</span>}
          </li>
        ))}
      </ul>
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
        <p className="text-[0.95rem] text-ivory-dim">Look up at the big screen. The host starts the discussion.</p>
      </div>
    </section>
  );
}

function Day({ view }: { view: PlayerView }) {
  const alive = view.players.filter((p) => p.alive);
  return (
    <section className="flex flex-1 flex-col gap-5 pt-3">
      <Timer view={view} label="Discuss" />
      <p className="text-[1.1rem] text-ivory-dim">Talk it out, out loud. Who is lying?</p>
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
      <p className="mt-auto text-[0.95rem] text-ivory-dim">Night is coming. Watch the big screen.</p>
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
        Stay silent until the game ends. No hints, no faces. Now: <strong>{phaseText[view.phase] ?? ""}</strong>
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
