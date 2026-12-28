"use client";
/**
 * The voice cast: who's in the voice room, as portraits peeking over a ledge under the Design B
 * top bar (after the "friend is here" peek in messaging apps).
 * - join: slides up into a low peek; leave: ducks down and goes
 * - idle: a slow, small bob in the peek
 * - speaking: rises to the full bust with a soft overshoot and an ivory bubble with a green
 *   waveform; stays up a moment after the speech stops, then settles back
 * - night: nobody rises and no bubbles, on every phone (night voice keeps running)
 * Voice members appear, and so does everyone who is out (bots included), greyed, so the table
 * keeps their faces. Keyed by stable player ids.
 * The cast repeats what the call controls already say, so it is hidden from screen readers.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { portraitUrl } from "@/game/portraits";
import type { PlayerView, PublicPlayer } from "@/game/types";
import { useVoice, voice } from "@/components/voice-bar";

const HOLD_MS = 900; // stays up this long after the voice stops
const LEAVE_MS = 260;

type Slot = { id: string; state: "enter" | "in" | "leave" };

export default function VoiceCast({ view }: { view: PlayerView }) {
  const snap = useVoice(view);
  const night = view.phase === "night";
  // everyone in voice, plus everyone who is out: the dead keep their face on the ledge (greyed)
  const members = view.players.filter((p) => p.voice || !p.alive);
  const [slots, setSlots] = useState<Slot[]>([]);
  const lastSpoke = useRef(new Map<string, number>());
  const [, setTick] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);

  // the latest public data for everyone we show (a leaving player keeps their last look)
  const known = useRef(new Map<string, PublicPlayer>());
  for (const m of members) known.current.set(m.id, m);

  // presence: enter, settle, leave (kept briefly so it can duck out)
  const memberKey = members.map((m) => m.id).join(",");
  useEffect(() => {
    const ids = new Set(memberKey ? memberKey.split(",") : []);
    setSlots((cur) => {
      const next: Slot[] = cur.map((s) => (ids.has(s.id) ? { ...s, state: s.state === "leave" ? "in" : s.state } : { ...s, state: "leave" }));
      for (const id of ids) if (!cur.some((s) => s.id === id)) next.push({ id, state: "enter" });
      return next;
    });
    const t1 = requestAnimationFrame(() =>
      requestAnimationFrame(() => setSlots((cur) => cur.map((s) => (s.state === "enter" ? { ...s, state: "in" } : s))))
    );
    const t2 = setTimeout(() => setSlots((cur) => cur.filter((s) => s.state !== "leave")), LEAVE_MS + 40);
    return () => {
      cancelAnimationFrame(t1);
      clearTimeout(t2);
    };
  }, [memberKey]);

  // speaking hold: remember when each person last spoke, tick while anyone is "up"
  const now = Date.now();
  if (!night) for (const id of snap.speaking) lastSpoke.current.set(id, now);
  const anyUp = !night && [...lastSpoke.current.values()].some((t) => now - t < HOLD_MS);
  useEffect(() => {
    if (!anyUp) return;
    const t = setInterval(() => setTick((x) => x + 1), 200);
    return () => clearInterval(t);
  }, [anyUp]);
  useEffect(() => {
    if (night) lastSpoke.current.clear();
  }, [night]);

  const shown = snap.status === "on" && slots.length > 0;
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [shown]); // the stage only exists once the strip is shown: measure it then

  // the bars follow the real voice, frame by frame: no canned loop
  useEffect(() => {
    if (!anyUp) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const buf = new Float32Array(4);
    const smooth = new Map<string, Float32Array>();
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const els = stageRef.current?.querySelectorAll<HTMLElement>(".voice-cast-bubble[data-voice-id]") ?? [];
      for (const el of els) {
        const id = el.dataset.voiceId!;
        const cur = smooth.get(id) ?? new Float32Array(4);
        smooth.set(id, cur);
        if (!voice().bands(id, buf)) buf.fill(0);
        for (let b = 0; b < 4; b++) {
          const k = buf[b] > cur[b] ? 0.55 : 0.14; // rise with the syllable, fall like a meter needle
          cur[b] += (buf[b] - cur[b]) * k;
          el.style.setProperty(`--b${b}`, still ? "0.5" : cur[b].toFixed(3));
        }
      }
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [anyUp]);

  if (!shown) return null;

  const n = slots.length;
  // matches the CSS: 56px faces from 768px screens up (iPad, laptop), 48px on phones
  const wide = typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches;
  const slotW = wide ? 62 : 50;
  // crowded tables overlap; names hide when there is no room for them
  const overlap = n > 1 ? Math.max(0, (n * slotW - (width - 8)) / (n - 1)) : 0;
  const showNames = overlap < 8;
  const isUp = (id: string, state: Slot["state"]) => !night && state === "in" && now - (lastSpoke.current.get(id) ?? 0) < HOLD_MS;
  const speakerShown = slots.some((s) => isUp(s.id, s.state));

  return (
    <div className="voice-cast" aria-hidden="true">
      <div ref={stageRef} className={`voice-cast-stage ${speakerShown ? "has-speaker" : ""}`}>
        {slots.map((s, i) => {
          const up = isUp(s.id, s.state);
          const player = known.current.get(s.id);
          if (!player) return null;
          const muted = !!(player.voice?.muted || player.voice?.hostMuted);
          return (
            <div
              key={s.id}
              className={`voice-cast-slot is-${s.state} ${up ? "is-up" : ""} ${player.alive ? "" : "is-dead"}`}
              style={{ width: slotW, marginLeft: i === 0 ? 0 : -overlap, zIndex: up ? 50 + i : i, ["--bob-delay" as string]: `${(i % 5) * -0.45}s` }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="voice-cast-face" src={portraitUrl(player)} alt="" draggable={false} />
              <span className="voice-cast-bubble" data-voice-id={up ? s.id : undefined}>
                <i />
                <i />
                <i />
                <i />
              </span>
              {muted && <span className="voice-cast-muted" />}
            </div>
          );
        })}
      </div>
      <div className={`voice-cast-ledge ${showNames ? "" : "is-bare"}`}>
        {slots.map((s, i) => (
          <span
            key={s.id}
            className="voice-cast-name"
            style={{ width: slotW, marginLeft: i === 0 ? 0 : -overlap, opacity: showNames && s.state !== "leave" ? 1 : 0 }}
          >
            {s.id === view.me.id ? "You" : (known.current.get(s.id)?.name ?? "")}
          </span>
        ))}
      </div>
    </div>
  );
}
