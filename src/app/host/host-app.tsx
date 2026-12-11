"use client";
/**
 * The big screen (projector or laptop). It only ever receives HostView, which never contains
 * a living player's role, a night choice or who is acting. Safe to show to the whole room.
 */
import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import DepotOrderButton from "@/components/ui/depot-order-button";
import { EjectScene, WinReveal } from "@/components/game-moments";
import MicroSlats from "@/components/MicroSlats/MicroSlats";
import { ROLE_INFO } from "@/game/roles";
import { MAX_PLAYERS, MIN_PLAYERS, type HostView, type Role, type Settings } from "@/game/types";
import { fmt, getSocket, store, useCountdown } from "@/lib/client";
import { supabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/client";

const HOST_KEY = "mafia-online:host";

export default function HostApp() {
  const [view, setView] = useState<HostView | null>(null);
  const [speak, setSpeak] = useState(false);
  const [me, setMe] = useState<{ name: string; avatar: string | null } | null>(null);

  // the signed-in host's profile (RLS: a person can only read their own row)
  useEffect(() => {
    if (!supabaseConfigured) return;
    const sb = createClient();
    sb.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: p } = await sb.from("profiles").select("display_name, avatar_url").eq("id", data.user.id).maybeSingle();
      setMe({
        name: p?.display_name ?? data.user.user_metadata?.full_name ?? "Host",
        avatar: p?.avatar_url ?? data.user.user_metadata?.avatar_url ?? null,
      });
    });
  }, []);

  useEffect(() => {
    const s = getSocket();
    const create = async () => {
      let accessToken: string | undefined;
      if (supabaseConfigured) {
        const { data } = await createClient().auth.getSession();
        accessToken = data.session?.access_token;
      }
      s.emit("host:create", { accessToken }, (r) => {
        if (r.ok) store.set(HOST_KEY, JSON.stringify({ code: r.code, hostToken: r.hostToken }));
        else window.location.href = "/login?next=/host";
      });
    };
    const connect = () => {
      const saved = store.get(HOST_KEY);
      if (!saved) return create();
      try {
        const { code, hostToken } = JSON.parse(saved);
        s.emit("host:resume", { code, hostToken }, (r) => {
          if (!r.ok) create();
        });
      } catch {
        create();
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
  }, []);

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

  if (!view) {
    return (
      <main className="grid min-h-svh place-items-center">
        <p className="display text-[2.5rem]">Opening the room</p>
      </main>
    );
  }

  const night = view.phase === "night";
  return (
    <main className="relative flex min-h-svh flex-col px-[var(--gutter)] pb-8 pt-6">
      {/* MicroSlats from React Bits: a dark sea of slats behind the big screen. It dims at night. */}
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
          {(view.phase === "lobby" || view.phase === "over") && (
            <button className="btn btn-ghost min-h-[44px] px-4 text-[1rem]" onClick={newRoom}>
              New room
            </button>
          )}
        </div>
      </header>
      <div className="flex flex-1 flex-col">
        {view.phase === "lobby" ? <Lobby view={view} /> : <Stage view={view} />}
      </div>
    </main>
  );
}

/* ------------------------------------------------------------------ */

function Lobby({ view }: { view: HostView }) {
  const [qr, setQr] = useState<string>("");
  // Online: when the host screen is opened at a real web address, players join at that address.
  // On a laptop (localhost) the server's Wi-Fi address is used instead, so phones on the same network can join.
  const [joinUrl, setJoinUrl] = useState(view.joinUrl);
  useEffect(() => {
    const local = /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(window.location.hostname);
    setJoinUrl(local ? view.joinUrl : `${window.location.origin}/play/${view.code}`);
  }, [view.joinUrl, view.code]);
  const [dealing, setDealing] = useState(false);
  const [dealKey, setDealKey] = useState(0);
  const [botKey, setBotKey] = useState(0);
  const [addingBot, setAddingBot] = useState(false);
  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    QRCode.toDataURL(joinUrl, {
      margin: 1,
      width: 560,
      errorCorrectionLevel: "M",
      color: { dark: css.getPropertyValue("--noir").trim(), light: css.getPropertyValue("--ivory").trim() },
    }).then(setQr);
  }, [joinUrl]);

  const n = view.players.length;
  const counts = view.plannedRoles;
  const s = getSocket();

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
          <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {view.players.map((p) => (
              <li key={p.id} className="group flex min-h-[64px] items-center justify-between gap-2 rounded-2xl bg-noir-2 px-5">
                <span className="truncate text-[1.25rem] font-semibold">
                  {p.name}
                  {p.bot && <BotBadge />}
                  {!p.connected && <span className="block text-[0.85rem] font-normal text-ivory-dim">reconnecting</span>}
                </span>
                <button
                  className="grid size-10 shrink-0 place-items-center rounded-full text-ivory-dim hover:bg-noir-3 hover:text-ivory"
                  aria-label={`Remove ${p.name}`}
                  onClick={() => s.emit("host:kick", { playerId: p.id })}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <MafiaPicker value={view.settings.mafiaCount} players={n} />

        <p className="mt-5 text-[1.05rem] text-ivory-dim" role="status">
          {view.startBlocker ??
            `With ${n} players: ${counts.mafia} mafia, 1 doctor${counts.detective ? ", 1 detective" : ""}, ${counts.villager} villager${counts.villager === 1 ? "" : "s"}.`}
        </p>

        <div className="mt-8">
          <DepotOrderButton
            key={dealKey}
            label={n < MIN_PLAYERS ? `Need ${MIN_PLAYERS - n} more to deal` : view.canStart ? "Deal the cards" : "Can't deal yet"}
            doneLabel="Cards dealt"
            disabled={!view.canStart || dealing}
            onOrder={() => setDealing(true)}
            onDone={() => {
              s.emit("host:start");
              // if the game could not start (someone left mid-deal), put the button back
              setTimeout(() => {
                setDealing(false);
                setDealKey((k) => k + 1);
              }, 1500);
            }}
          />
        </div>

        <div className="mt-4">
          <DepotOrderButton
            key={`bot-${botKey}`}
            label={n >= MAX_PLAYERS ? "The table is full" : "Add a bot"}
            doneLabel="A bot took a seat"
            doneMessage="A bot player joined the table."
            disabled={n >= MAX_PLAYERS || addingBot || dealing}
            onOrder={() => setAddingBot(true)}
            onDone={() => {
              s.emit("host:addBot");
              setTimeout(() => {
                setAddingBot(false);
                setBotKey((k) => k + 1);
              }, 900);
            }}
          />
          <p className="mt-3 text-[0.95rem] text-ivory-dim">
            Bots fill empty seats or let you practise alone. They get a secret character, act at night, talk in the day and vote.
          </p>
        </div>

        <SettingsPanel settings={view.settings} />
      </section>
    </div>
  );
}

/** How many mafia: automatic, 1, 2 or 3. A segmented control of real radio buttons. */
function MafiaPicker({ value, players }: { value: Settings["mafiaCount"]; players: number }) {
  const options: { v: Settings["mafiaCount"]; label: string }[] = [
    { v: "auto", label: "Auto" },
    { v: 1, label: "1" },
    { v: 2, label: "2" },
    { v: 3, label: "3" },
  ];
  const autoCount = players >= 9 ? 3 : players >= 6 ? 2 : 1;
  return (
    <fieldset className="mt-7">
      <legend className="text-[1.15rem] font-semibold">How many mafia?</legend>
      <div className="mt-3 flex flex-wrap gap-2">
        {options.map((o) => {
          const checked = value === o.v;
          return (
            <label
              key={String(o.v)}
              className={`flex min-h-[52px] min-w-[64px] cursor-pointer items-center justify-center rounded-full px-5 text-[1.1rem] font-semibold transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-gold ${
                checked ? "bg-ivory text-noir" : "bg-noir-2 text-ivory hover:bg-noir-3"
              }`}
            >
              <input
                type="radio"
                name="mafia-count"
                className="sr-only"
                checked={checked}
                onChange={() => getSocket().emit("host:settings", { mafiaCount: o.v })}
              />
              {o.v === "auto" ? `Auto (${autoCount})` : o.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function Row({ label, children, id }: { label: string; children: React.ReactNode; id: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2">
      <label htmlFor={id} className="text-[1rem]">
        {label}
      </label>
      {children}
    </div>
  );
}

function SettingsPanel({ settings }: { settings: Settings }) {
  const s = getSocket();
  const set = (p: Partial<Settings>) => s.emit("host:settings", p);
  const select = "h-11 rounded-xl bg-noir-2 px-3 text-[1rem] text-ivory";
  return (
    <details className="mt-8 rounded-[22px] bg-noir-2/60 px-5 py-3">
      <summary className="cursor-pointer py-2 text-[1.05rem] font-semibold">House rules</summary>
      <div className="mt-2 grid gap-x-10 md:grid-cols-2">
        <Row label="Theme" id="theme">
          <select id="theme" className={select} value={settings.theme} onChange={(e) => set({ theme: e.target.value as Settings["theme"] })}>
            <option value="village">A village</option>
            <option value="school">A school</option>
            <option value="space">A space station</option>
          </select>
        </Row>
        <Row label="Night length" id="night">
          <select id="night" className={select} value={settings.nightSeconds} onChange={(e) => set({ nightSeconds: +e.target.value })}>
            {[30, 45, 60, 90].map((v) => (
              <option key={v} value={v}>{v} seconds</option>
            ))}
          </select>
        </Row>
        <Row label="Discussion" id="day">
          <select id="day" className={select} value={settings.daySeconds} onChange={(e) => set({ daySeconds: +e.target.value })}>
            {[60, 120, 180, 300, 420].map((v) => (
              <option key={v} value={v}>{v / 60} min</option>
            ))}
          </select>
        </Row>
        <Row label="Voting time" id="vote">
          <select id="vote" className={select} value={settings.voteSeconds} onChange={(e) => set({ voteSeconds: +e.target.value })}>
            {[30, 45, 60].map((v) => (
              <option key={v} value={v}>{v} seconds</option>
            ))}
          </select>
        </Row>
        <Row label="Doctor saves self" id="self">
          <select id="self" className={select} value={settings.doctorSelfSave} onChange={(e) => set({ doctorSelfSave: e.target.value as Settings["doctorSelfSave"] })}>
            <option value="once">Once per game</option>
            <option value="never">Never</option>
          </select>
        </Row>
        <Row label="Vote tie" id="tie">
          <select id="tie" className={select} value={settings.voteTie} onChange={(e) => set({ voteTie: e.target.value as Settings["voteTie"] })}>
            <option value="revote">One revote</option>
            <option value="none">Nobody leaves</option>
          </select>
        </Row>
        <Row label="Dead players see roles" id="dead">
          <select id="dead" className={select} value={settings.deadSeeRoles ? "yes" : "no"} onChange={(e) => set({ deadSeeRoles: e.target.value === "yes" })}>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </Row>
        <Row label="Bot players" id="botskill">
          <select id="botskill" className={select} value={settings.botSkill} onChange={(e) => set({ botSkill: e.target.value as Settings["botSkill"] })}>
            <option value="sharp">Sharp</option>
            <option value="easy">Easy</option>
          </select>
        </Row>
        <Row label="Show role when out" id="reveal">
          <select id="reveal" className={select} value={settings.revealOnElimination ? "yes" : "no"} onChange={(e) => set({ revealOnElimination: e.target.value === "yes" })}>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </Row>
      </div>
      <p className="mt-3 pb-2 text-[0.95rem] text-ivory-dim">
        Several mafia: the most-picked target is eliminated, and a tie means no kill tonight.
      </p>
    </details>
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

function Stage({ view }: { view: HostView }) {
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
        {action && (
          <div className="mt-8">
            <button className="btn btn-gold" onClick={action.onClick}>
              {action.label}
            </button>
          </div>
        )}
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

export function BotBadge() {
  return (
    <span className="ml-2 inline-block rounded-full bg-gold/15 px-2 py-0.5 align-middle text-[0.75rem] font-semibold text-gold">
      bot
    </span>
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
