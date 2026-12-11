"use client";
/**
 * The two big moments:
 * - WinReveal: game over. A gooey particle trail uncovers who won (ParticleAnimation from 21st).
 * - EjectScene: someone is voted out. Their figure, in ivory and gold particles on warm black,
 *   crumbles into gold dust while the line types out. The game's own noir style.
 */
import { useEffect, useRef, useState } from "react";
import ParticleAnimation from "@/components/ui/particle-animation";
import { ROLE_INFO } from "@/game/roles";
import type { Role } from "@/game/types";
import { drawFigure, type FigureKind } from "@/lib/particle-character";

/* ================================================================== */
/* Win reveal                                                          */
/* ================================================================== */

export function WinReveal({
  winner,
  winners,
  onDone,
}: {
  winner: "mafia" | "village";
  /** names on the winning side */
  winners: string[];
  onDone: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const word = winner === "mafia" ? "MAFIA" : "VILLAGE";
  const field = winner === "mafia" ? "bg-mafia text-ivory" : "bg-gold text-noir";

  const hero = (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <p className="display text-[clamp(3.6rem,12vw,10rem)] leading-[0.9]">Game over</p>
      <p className="mt-6 max-w-[30ch] text-[clamp(1.05rem,1.8vw,1.4rem)] text-ivory-dim">
        Move across the screen to uncover who won.
      </p>
    </div>
  );

  const scene = (
    <div className={`flex h-full flex-col items-center justify-center px-6 text-center ${field}`}>
      <p className="text-[clamp(1.1rem,2vw,1.6rem)] font-semibold">The winners are</p>
      <div className="display mt-2 flex text-[clamp(4.2rem,15vw,13rem)] leading-[0.85]" aria-label={word}>
        {[...word].map((ch, i) => (
          <span
            key={i}
            aria-hidden="true"
            className="char-scale inline-block origin-center"
            style={{ animation: `char-scale 2.6s ${i * 0.14}s ease-in-out infinite`, ["--max-scale" as string]: "1.45" }}
          >
            {ch}
          </span>
        ))}
      </div>
      {winners.length > 0 && (
        <p className="mt-8 max-w-[40ch] text-[clamp(1.2rem,2.2vw,1.9rem)] font-semibold leading-[1.35]">
          {winners.join("  ·  ")}
        </p>
      )}
      <button className={`btn mt-10 ${winner === "mafia" ? "btn-ivory" : "bg-noir text-ivory hover:bg-noir-3"}`} onClick={onDone}>
        See how it went
      </button>
    </div>
  );

  return (
    <>
      <ParticleAnimation hero={hero} scene={scene} autoRevealMs={7000} onRevealed={() => setRevealed(true)} />
      {!revealed && (
        <button
          className="btn btn-ghost fixed bottom-6 right-6 z-[60] min-h-[44px] px-5 text-[1rem]"
          onClick={onDone}
        >
          Skip
        </button>
      )}
      <p className="sr-only" aria-live="polite">
        {revealed ? `The ${winner === "mafia" ? "mafia" : "village"} won: ${winners.join(", ")}.` : ""}
      </p>
    </>
  );
}

/* ================================================================== */
/* Leaves-the-table scene                                              */
/* ================================================================== */

const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

function leaveLines(name: string | null, role: Role | null, tie: boolean) {
  if (!name) return { line: "Nobody leaves the table.", sub: tie ? "The vote was tied." : "" };
  if (!role) return { line: `${name} leaves the table.`, sub: "Their secret goes with them." };
  return { line: `${name} leaves the table.`, sub: role === "mafia" ? "They were mafia." : `They were the ${ROLE_INFO[role].name}.` };
}

/**
 * Someone is voted out. In the game's own noir style: their figure appears in ivory and gold
 * particles on warm black, then crumbles into drifting gold dust while the line types out.
 */
export function EjectScene({
  name,
  role,
  tie,
  onDone,
}: {
  name: string | null; // null: nobody was voted out
  role: Role | null; // null: role stays secret (or nobody)
  tie: boolean;
  onDone: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { line, sub } = leaveLines(name, role, tie);
  const [typed, setTyped] = useState("");
  const [showSub, setShowSub] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const noir = css("--noir"), ivory = css("--ivory"), gold = css("--gold");

    // slow ambient gold dust, the same mood as the host screen
    const motes = Array.from({ length: 70 }, () => ({
      x: Math.random() * w, y: Math.random() * h, r: 0.6 + Math.random() * 1.4, v: 6 + Math.random() * 14, a: 0.15 + Math.random() * 0.35,
    }));

    // the figure as particles: sample the drawn figure, body in ivory, details in gold
    const fh = Math.min(h * 0.42, 300);
    const cx = w / 2, y0 = h * 0.12;
    type P = { x: number; y: number; vx: number; vy: number; s: number; c: string; delay: number; life: number };
    const parts: P[] = [];
    if (name) {
      const off = document.createElement("canvas");
      off.width = Math.ceil(w);
      off.height = Math.ceil(h);
      const g = off.getContext("2d", { willReadFrequently: true })!;
      const kind: FigureKind = role ?? "neutral";
      const step = Math.max(2.2, fh / 95);
      for (const [pass, color] of [["body", ivory], ["detail", gold]] as const) {
        g.clearRect(0, 0, off.width, off.height);
        g.fillStyle = "#fff";
        g.strokeStyle = "#fff";
        drawFigure(g, kind, cx, y0, fh, pass);
        const d = g.getImageData(0, 0, off.width, off.height).data;
        for (let y = 0; y < off.height; y += pass === "detail" ? step * 0.7 : step) {
          for (let x = 0; x < off.width; x += pass === "detail" ? step * 0.7 : step) {
            if (d[(Math.round(y) * off.width + Math.round(x)) * 4 + 3] > 140) {
              parts.push({
                x, y, vx: 0, vy: 0, s: pass === "detail" ? 2.4 : 2.5, c: color,
                // crumble from the top down, a little ragged
                delay: 1300 + ((y - y0) / fh) * 1300 + Math.random() * 500,
                life: 1,
              });
            }
          }
        }
      }
    }

    const start = performance.now();
    let last = start;
    let raf = 0;
    const frame = (now: number) => {
      const t = now - start;
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      ctx.fillStyle = noir;
      ctx.fillRect(0, 0, w, h);
      // ambient dust drifts upward
      ctx.fillStyle = gold;
      for (const m of motes) {
        if (!reduced) {
          m.y -= m.v * dt;
          if (m.y < -4) { m.y = h + 4; m.x = Math.random() * w; }
        }
        ctx.globalAlpha = m.a;
        ctx.fillRect(m.x, m.y, m.r, m.r);
      }
      // the figure: fades in, holds, then each particle lifts away and fades
      const appear = reduced ? 1 : Math.min(t / 600, 1);
      for (const p of parts) {
        if (!reduced && t > p.delay) {
          if (p.vx === 0 && p.vy === 0) {
            p.vx = (Math.random() - 0.5) * 60;
            p.vy = -(20 + Math.random() * 70);
          }
          p.vx += Math.sin((p.y + t * 0.05) * 0.05) * 30 * dt; // a gentle sideways curl
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.life -= dt * 0.55;
        }
        if (p.life <= 0) continue;
        ctx.globalAlpha = Math.max(0, p.life) * appear;
        ctx.fillStyle = p.c;
        ctx.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    const timers: ReturnType<typeof setTimeout>[] = [];
    const typeStart = reduced ? 0 : name ? 900 : 400;
    if (reduced) {
      setTyped(line);
      setShowSub(true);
    } else {
      [...line].forEach((_, i) => timers.push(setTimeout(() => setTyped(line.slice(0, i + 1)), typeStart + i * 50)));
      timers.push(setTimeout(() => setShowSub(true), typeStart + line.length * 50 + 400));
    }
    const total = Math.max(name ? 5200 : 3000, typeStart + line.length * 50 + 2000);
    timers.push(setTimeout(() => setLeaving(true), total));
    timers.push(setTimeout(() => done.current(), total + 600));

    return () => {
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-50 bg-noir transition-opacity duration-500" style={{ opacity: leaving ? 0 : 1 }} role="dialog" aria-label="Vote result">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
      <div className="absolute inset-x-0 bottom-[14%] px-6 text-center">
        <p className="display min-h-[1.2em] text-[clamp(2rem,5.4vw,4.4rem)] leading-[1.05] text-ivory" aria-hidden="true">
          {typed}
          {typed.length < line.length && (
            <span className="ml-1 inline-block w-[0.06em] animate-pulse bg-gold align-baseline" style={{ height: "0.8em" }} />
          )}
        </p>
        <p
          className="mt-4 text-[clamp(1.1rem,2.2vw,1.7rem)] font-semibold text-gold transition-opacity duration-500"
          style={{ opacity: showSub && sub ? 1 : 0 }}
          aria-hidden="true"
        >
          {sub || "\u00a0"}
        </p>
        <p className="sr-only" aria-live="assertive">
          {line} {sub}
        </p>
      </div>
      <button className="btn btn-ghost absolute bottom-6 right-6 min-h-[44px] px-5 text-[1rem]" onClick={() => done.current()}>
        Skip
      </button>
    </div>
  );
}
