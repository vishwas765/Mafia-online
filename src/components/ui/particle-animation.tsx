"use client";
/**
 * Particle reveal: adapted from "particle-animation" by @kedhareswer on 21st.dev.
 *
 * Two layers: `hero` on top, `scene` underneath. The pointer leaves a trail of gsap-driven
 * particles inside an SVG mask with a gooey filter, so the trail melts into blobs that uncover
 * the scene. Changes for Mafia Online:
 * - pointer events (mouse, touch and pen) instead of mousemove, using client coordinates;
 * - when nobody moves for a moment (a projector), the trail wanders by itself;
 * - after `autoRevealMs` the whole scene floods in, so the result is never left half-hidden;
 * - tweens and nodes are cleaned up on unmount; reduced motion shows the scene straight away.
 */
import { gsap } from "gsap";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

interface Mouse {
  x: number;
  y: number;
  smoothX: number;
  smoothY: number;
  diff: number;
}

class Particle {
  size: number;
  x: number;
  y: number;
  el: SVGCircleElement;
  tl: gsap.core.Timeline;

  constructor(x: number, y: number, size: number, particles: Particle[]) {
    this.size = size;
    this.x = x;
    this.y = y;
    this.el = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    this.el.setAttribute("cx", String(x));
    this.el.setAttribute("cy", String(y));
    this.el.setAttribute("r", String(size));
    this.el.setAttribute("fill", "#fff");
    // swell, hold, then shrink away: the gooey filter turns overlapping ones into liquid
    this.tl = gsap.timeline();
    this.tl.to(this, { size: this.size * 2, ease: "power1.inOut", duration: 2 });
    this.tl.to(this, { size: 0, ease: "power4.in", duration: 4 }, 3);
    this.tl.call(() => this.kill(particles));
  }

  kill(particles: Particle[]) {
    const i = particles.indexOf(this);
    if (i > -1) particles.splice(i, 1);
    this.tl.kill();
    this.el.remove();
  }

  render() {
    this.el.setAttribute("cx", String(this.x));
    this.el.setAttribute("cy", String(this.y));
    this.el.setAttribute("r", String(Math.max(0, this.size)));
  }
}

interface Props {
  hero: ReactNode;
  scene: ReactNode;
  /** Flood the whole scene in after this long (ms). */
  autoRevealMs?: number;
  /** Start wandering on its own after this long without pointer movement (ms). */
  idleMs?: number;
  onRevealed?: () => void;
  className?: string;
}

export default function ParticleAnimation({ hero, scene, autoRevealMs = 6500, idleMs = 1200, onRevealed, className = "" }: Props) {
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const maskId = `pm-mask-${rawId}`;
  const filterId = `pm-goo-${rawId}`;
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<SVGGElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState(false);
  const revealedCb = useRef(onRevealed);
  revealedCb.current = onRevealed;

  useEffect(() => {
    const root = rootRef.current!;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const reveal = () => {
      setRevealed(true);
      revealedCb.current?.();
    };
    if (reduced) {
      reveal();
      return;
    }

    const mouse: Mouse = { x: -200, y: -200, smoothX: -200, smoothY: -200, diff: 0 };
    const particles: Particle[] = [];
    let lastMove = -Infinity;
    let raf = 0;
    const start = performance.now();

    const onMove = (e: PointerEvent) => {
      const r = root.getBoundingClientRect();
      mouse.x = e.clientX - r.left;
      mouse.y = e.clientY - r.top;
      if (lastMove === -Infinity) {
        mouse.smoothX = mouse.x;
        mouse.smoothY = mouse.y;
      }
      lastMove = performance.now();
    };

    const emit = () => {
      // the original emits a particle every frame; only emit when the trail is actually moving
      if (mouse.diff <= 0.01) return;
      const p = new Particle(mouse.smoothX, mouse.smoothY, mouse.diff * 0.2, particles);
      particles.push(p);
      wrapperRef.current?.prepend(p.el);
    };

    const render = (now: number) => {
      // nobody touching it (a projector): wander across the screen in a slow figure of eight
      if (now - lastMove > idleMs) {
        const t = (now - start) / 1000;
        const w = root.clientWidth, h = root.clientHeight;
        mouse.x = w * (0.5 + 0.36 * Math.sin(t * 0.9));
        mouse.y = h * (0.5 + 0.3 * Math.sin(t * 1.7 + 0.6));
        if (mouse.smoothX < -100) {
          mouse.smoothX = mouse.x;
          mouse.smoothY = mouse.y;
        }
      }
      mouse.smoothX += (mouse.x - mouse.smoothX) * 0.1;
      mouse.smoothY += (mouse.y - mouse.smoothY) * 0.1;
      mouse.diff = Math.hypot(mouse.x - mouse.smoothX, mouse.y - mouse.smoothY);
      emit();
      cursorRef.current?.style.setProperty("--x", `${mouse.smoothX}px`);
      cursorRef.current?.style.setProperty("--y", `${mouse.smoothY}px`);
      for (const p of particles) p.render();
      raf = requestAnimationFrame(render);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onMove, { passive: true });
    raf = requestAnimationFrame(render);
    const timer = setTimeout(reveal, autoRevealMs);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onMove);
      for (const p of [...particles]) p.kill(particles);
    };
  }, [autoRevealMs, idleMs]);

  return (
    <div ref={rootRef} className={`fixed inset-0 z-50 overflow-hidden bg-noir ${className}`} style={{ touchAction: "none" }}>
      <div className="absolute inset-0">{hero}</div>

      {/* the scene, seen only through the gooey trail */}
      {/* a visual-only copy: inert, so its buttons can't be focused or clicked */}
      <div className="absolute inset-0" style={{ mask: `url(#${maskId})`, WebkitMask: `url(#${maskId})` }} aria-hidden="true" inert>
        {scene}
      </div>

      {/* the full reveal: the same scene fading in unmasked */}
      <div
        className="absolute inset-0 transition-opacity duration-1000"
        style={{ opacity: revealed ? 1 : 0, pointerEvents: revealed ? "auto" : "none" }}
        aria-hidden={!revealed}
        inert={!revealed}
      >
        {scene}
      </div>

      <div
        ref={cursorRef}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 size-10 rounded-full border-2 border-gold transition-opacity duration-500"
        style={{ transform: "translate(calc(var(--x, -200px) - 50%), calc(var(--y, -200px) - 50%))", opacity: revealed ? 0 : 1 }}
      />

      <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
        <defs>
          <filter id={filterId}>
            <feGaussianBlur in="SourceGraphic" stdDeviation="25" />
            <feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 30 -7" result="goo" />
          </filter>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
            <g ref={wrapperRef} filter={`url(#${filterId})`} />
          </mask>
        </defs>
      </svg>
    </div>
  );
}
