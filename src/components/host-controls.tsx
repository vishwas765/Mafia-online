"use client";
/**
 * The host controls, shared by the big screen and the host's own phone, so they look and work
 * the same wherever the host is. Every command is checked again on the server: only the host's
 * screen or the host's own seat is obeyed.
 */
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import DepotOrderButton from "@/components/ui/depot-order-button";
import { MAX_PLAYERS, MIN_PLAYERS, type PublicPlayer, type Settings } from "@/game/types";
import { getSocket } from "@/lib/client";

/** How many mafia: automatic, 1, 2 or 3. A segmented control of real radio buttons. */
export function MafiaPicker({ value, players }: { value: Settings["mafiaCount"]; players: number }) {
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

export function SettingsPanel({ settings }: { settings: Settings }) {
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
        <Row label="Mafia whisper at night" id="nightvoice">
          <select id="nightvoice" className={select} value={settings.mafiaNightVoice ? "yes" : "no"} onChange={(e) => set({ mafiaNightVoice: e.target.value === "yes" })}>
            <option value="yes">Yes, in the voice room</option>
            <option value="no">No, silence for all</option>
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


/** The join link for this room: the address the page was opened at, or the LAN address on localhost. */
export function useJoinUrl(serverJoinUrl: string, code: string) {
  const [url, setUrl] = useState(serverJoinUrl);
  useEffect(() => {
    const local = /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(window.location.hostname);
    setUrl(local ? serverJoinUrl : `${window.location.origin}/play/${code}`);
  }, [serverJoinUrl, code]);
  return url;
}

export function useQr(text: string, width = 560) {
  const [qr, setQr] = useState("");
  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    QRCode.toDataURL(text, {
      margin: 1,
      width,
      errorCorrectionLevel: "M",
      color: { dark: css.getPropertyValue("--noir").trim(), light: css.getPropertyValue("--ivory").trim() },
    }).then(setQr);
  }, [text, width]);
  return qr;
}

/** "Deal the cards" and "Add a bot": the two Depot buttons from 21st, customised for the game. */
export function DealButtons({ players, canStart }: { players: number; canStart: boolean }) {
  const [dealing, setDealing] = useState(false);
  const [dealKey, setDealKey] = useState(0);
  const [botKey, setBotKey] = useState(0);
  const [addingBot, setAddingBot] = useState(false);
  const s = getSocket();
  const n = players;
  return (
    <>
      <div className="mt-8">
        <DepotOrderButton
          key={dealKey}
          label={n < MIN_PLAYERS ? `Need ${MIN_PLAYERS - n} more to deal` : canStart ? "Deal the cards" : "Can't deal yet"}
          doneLabel="Cards dealt"
          disabled={!canStart || dealing}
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
    </>
  );
}

/** The lobby table with remove buttons. The host's own seat has a crown and can't be removed. */
export function TableList({ players, meId, controls, compact }: { players: PublicPlayer[]; meId?: string; controls: boolean; compact?: boolean }) {
  const s = getSocket();
  return (
    <ul className={`mt-6 grid gap-3 ${compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4"}`}>
      {players.map((p) => (
        <li
          key={p.id}
          className={`group flex min-h-[64px] items-center justify-between gap-2 rounded-2xl px-5 ${p.id === meId ? "bg-gold/20" : "bg-noir-2"}`}
        >
          <span className={`min-w-0 truncate font-semibold ${compact ? "text-[1.05rem]" : "text-[1.25rem]"}`}>
            {p.name}
            {p.id === meId && <span className="font-normal text-ivory-dim"> (you)</span>}
            {p.host && <HostBadge />}
            {p.bot && <BotBadge />}
            {!p.connected && <span className="block text-[0.85rem] font-normal text-ivory-dim">reconnecting</span>}
          </span>
          {controls && !p.host && (
            <button
              className="grid size-10 shrink-0 place-items-center rounded-full text-ivory-dim hover:bg-noir-3 hover:text-ivory"
              aria-label={`Remove ${p.name}`}
              onClick={() => s.emit("host:kick", { playerId: p.id })}
            >
              <span aria-hidden="true">×</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function HostBadge() {
  return (
    <span className="ml-2 inline-block rounded-full bg-ivory/15 px-2 py-0.5 align-middle text-[0.75rem] font-semibold text-ivory">
      host
    </span>
  );
}

export function BotBadge() {
  return (
    <span className="ml-2 inline-block rounded-full bg-gold/15 px-2 py-0.5 align-middle text-[0.75rem] font-semibold text-gold">
      bot
    </span>
  );
}

