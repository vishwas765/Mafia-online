"use client";
/**
 * Press and hold to reveal a secret with the liquid blob.
 * Hold: a gooey blob grows from your fingertip until the secret fills the card.
 * Let go: it closes again, so a neighbour can't glance at it.
 * Works with touch, mouse, and keyboard (hold Space or Enter). Falls back to a plain swap without WebGL.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ParticleOverlay } from "@/lib/particle-character";
import { BlobReveal } from "@/components/blob-reveal/blob-reveal.js";

interface Props {
  /** Draw the hidden side and the secret side at the given CSS pixel size. */
  drawBase: (w: number, h: number) => HTMLCanvasElement;
  drawReveal: (w: number, h: number) => HTMLCanvasElement;
  /** Bump this to redraw (e.g. role or notes changed). */
  version: string;
  /** Called once the secret has been fully shown for a moment. */
  onSeen?: () => void;
  label: string;
  /** The secret as text, announced to screen readers only while held. */
  secret: string;
  className?: string;
  holdMs?: number;
  /** Optional live layer shown inside the blob on top of the secret (the particle character). */
  makeOverlay?: (w: number, h: number) => ParticleOverlay;
}

type Engine = {
  gl: unknown;
  hold(x: number, y: number): void;
  move(x: number, y: number): void;
  release(): void;
  setImages(l: { base?: unknown; reveal?: unknown; overlay?: unknown }): Promise<unknown>;
  set(o: Record<string, unknown>): void;
  destroy(): void;
};

export default function HoldReveal({ drawBase, drawReveal, version, onSeen, label, secret, className = "", holdMs = 1200, makeOverlay }: Props) {
  const overlay = useRef<ParticleOverlay | null>(null);
  const liveOff = useRef<ReturnType<typeof setTimeout> | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const fx = useRef<Engine | null>(null);
  const seenTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heldSince = useRef<number | null>(null);
  const [holding, setHolding] = useState(false);
  const [noGl, setNoGl] = useState(false);
  const [fallback, setFallback] = useState<{ base: string; reveal: string } | null>(null);
  const draw = useRef({ drawBase, drawReveal, makeOverlay });
  draw.current = { drawBase, drawReveal, makeOverlay };

  const paint = useCallback(async () => {
    const el = box.current;
    if (!el) return;
    await document.fonts.ready;
    const { width, height } = el.getBoundingClientRect();
    if (width < 10 || height < 10) return;
    const base = draw.current.drawBase(width, height);
    const reveal = draw.current.drawReveal(width, height);
    overlay.current?.destroy();
    overlay.current = draw.current.makeOverlay ? draw.current.makeOverlay(width, height) : null;
    if (fx.current?.gl) {
      fx.current.setImages({ base, reveal, overlay: overlay.current?.canvas ?? null });
    } else {
      // no WebGL: bake the finished figure into the secret side
      if (overlay.current) overlay.current.drawFinal(reveal.getContext("2d")!);
      setFallback({ base: base.toDataURL(), reveal: reveal.toDataURL() });
    }
  }, []);

  useEffect(() => {
    const el = box.current!;
    const engine: Engine = new BlobReveal(el, {
      mode: "hold",
      base: "#181614",
      reveal: "#181614",
      radius: 0.06,
      holdMs,
      holdMaxRadius: 1.3,
      wobble: 0.28,
      noiseScale: 3.6,
      flow: 1.4,
      swirl: 0.9,
      edgeColor: getComputedStyle(document.documentElement).getPropertyValue("--gold").trim(),
      edgeWidth: 0.045,
      idle: false,
    });
    fx.current = engine;
    if (!engine.gl) setNoGl(true);
    let t: ReturnType<typeof setTimeout>;
    const ro = new ResizeObserver(() => {
      clearTimeout(t);
      t = setTimeout(paint, 120);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      clearTimeout(t);
      engine.destroy();
      overlay.current?.destroy();
      fx.current = null;
    };
  }, [holdMs, paint]);

  useEffect(() => {
    paint();
  }, [version, paint]);

  const start = (x: number, y: number) => {
    setHolding(true);
    heldSince.current = performance.now();
    fx.current?.hold(x, y);
    if (overlay.current && box.current) {
      const r = box.current.getBoundingClientRect();
      if (liveOff.current) clearTimeout(liveOff.current);
      fx.current?.set({ liveOverlay: true }); // re-upload the particle canvas every frame while it moves
      overlay.current.hold(x - r.left, y - r.top);
    }
    if (seenTimer.current) clearTimeout(seenTimer.current);
    seenTimer.current = setTimeout(() => onSeen?.(), holdMs + 400);
  };
  const end = () => {
    // a busy phone can fire the timer late: also count the hold by how long it really lasted
    if (heldSince.current !== null && performance.now() - heldSince.current >= holdMs + 200) onSeen?.();
    heldSince.current = null;
    setHolding(false);
    fx.current?.release();
    if (overlay.current) {
      overlay.current.release();
      // keep uploading while the blob closes, then stop to save the phone's battery
      liveOff.current = setTimeout(() => fx.current?.set({ liveOverlay: false }), 500);
    }
    if (seenTimer.current) clearTimeout(seenTimer.current);
  };

  return (
    <div className={`relative ${className}`}>
      <div
        ref={box}
        role="button"
        tabIndex={0}
        aria-label={label}
        aria-pressed={holding}
        className="no-callout relative h-full w-full overflow-hidden rounded-[28px] bg-noir-2"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          start(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!holding) return;
          fx.current?.move(e.clientX, e.clientY);
          const r = e.currentTarget.getBoundingClientRect();
          overlay.current?.move(e.clientX - r.left, e.clientY - r.top);
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if ((e.key === " " || e.key === "Enter") && !e.repeat) {
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            start(r.left + r.width / 2, r.top + r.height / 2);
          }
        }}
        onKeyUp={(e) => {
          if (e.key === " " || e.key === "Enter") end();
        }}
        onBlur={end}
      >
        {noGl && fallback && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={holding ? fallback.reveal : fallback.base} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
        )}
      </div>
      <span className="sr-only" aria-live="polite">
        {holding ? secret : ""}
      </span>
    </div>
  );
}
