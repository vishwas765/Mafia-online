/**
 * Particle character: our own "particle self" effect for the role reveal.
 *
 * Each role has a figure (mafia, doctor, detective, villager) drawn once with canvas paths.
 * The figure is sampled into a few thousand target points. While the card is held, particles burst
 * from the fingertip and fly home into the figure, then breathe gently; a moving thumb pushes them
 * aside and they settle back. The canvas is handed to the blob engine as a live overlay, so the
 * figure only ever shows inside the blob, together with the rest of the secret.
 */
import type { Role } from "@/game/types";

type Pass = "body" | "detail";

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/* ---------------- figures ----------------
 * Drawn in a box of height h, centred on cx, starting at y0. Two passes:
 * "body" is the solid silhouette, "detail" the accents that get their own colour.
 */
/** "neutral" is a plain figure with no role props, for when a role must stay secret. */
export type FigureKind = Role | "neutral";

export function drawFigure(ctx: CanvasRenderingContext2D, role: FigureKind, cx: number, y0: number, h: number, pass: Pass) {
  const u = h / 100; // 1 unit = 1% of figure height
  const P = (x: number, y: number): [number, number] => [cx + x * u, y0 + y * u];
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const head = (r = 9.5, y = 21) => {
    ctx.beginPath();
    ctx.arc(...P(0, y), r * u, 0, Math.PI * 2);
    ctx.fill();
  };
  // shoulders and torso: a calm trapezoid with rounded shoulders
  const torso = (top = 36, flare = 27, shoulder = 19) => {
    ctx.beginPath();
    ctx.moveTo(...P(-5, top - 6));
    ctx.lineTo(...P(5, top - 6));
    ctx.lineTo(...P(6, top - 1));
    ctx.quadraticCurveTo(...P(shoulder, top - 1), ...P(shoulder + 2, top + 9));
    ctx.lineTo(...P(flare, 100));
    ctx.lineTo(...P(-flare, 100));
    ctx.lineTo(...P(-shoulder - 2, top + 9));
    ctx.quadraticCurveTo(...P(-shoulder, top - 1), ...P(-6, top - 1));
    ctx.closePath();
    ctx.fill();
  };
  const line = (pts: [number, number][], w: number) => {
    ctx.lineWidth = w * u;
    ctx.beginPath();
    ctx.moveTo(...P(...pts[0]));
    for (const p of pts.slice(1)) ctx.lineTo(...P(...p));
    ctx.stroke();
  };

  if (role === "neutral") {
    if (pass === "body") {
      head(9.5, 21);
      torso(36, 25, 18);
    }
  } else if (role === "mafia") {
    if (pass === "body") {
      head(9, 23);
      torso(37, 30, 20);
      // fedora: brim and pinched crown
      ctx.beginPath();
      ctx.ellipse(...P(0, 15), 17 * u, 3.2 * u, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(...P(-10, 15));
      ctx.lineTo(...P(-9, 5));
      ctx.quadraticCurveTo(...P(0, 1), ...P(0, 4));
      ctx.quadraticCurveTo(...P(0, 1), ...P(9, 5));
      ctx.lineTo(...P(10, 15));
      ctx.closePath();
      ctx.fill();
    } else {
      line([[-9.5, 12], [9.5, 12]], 2.2); // hat band
      line([[-19, 44], [-3, 66], [0, 58]], 1.6); // left lapel
      line([[19, 44], [3, 66], [0, 58]], 1.6); // right lapel
      ctx.beginPath(); // tie
      ctx.moveTo(...P(0, 38));
      ctx.lineTo(...P(-2.6, 43));
      ctx.lineTo(...P(0, 62));
      ctx.lineTo(...P(2.6, 43));
      ctx.closePath();
      ctx.fill();
      line([[10, 52], [15, 51]], 2); // pocket square
    }
  } else if (role === "doctor") {
    if (pass === "body") {
      head(9.5, 21);
      torso(36, 26, 19);
    } else {
      ctx.lineWidth = 1.6 * u; // head mirror
      ctx.beginPath();
      ctx.arc(...P(0, 15.5), 3.6 * u, 0, Math.PI * 2);
      ctx.stroke();
      line([[-9, 15], [9, 15]], 1.2);
      // stethoscope round the neck and down to a chest piece
      ctx.lineWidth = 1.6 * u;
      ctx.beginPath();
      ctx.moveTo(...P(-7, 34));
      ctx.quadraticCurveTo(...P(-10, 58), ...P(0, 62));
      ctx.quadraticCurveTo(...P(10, 58), ...P(7, 34));
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(...P(0, 66), 3.4 * u, 0, Math.PI * 2);
      ctx.fill();
      // cross badge on the chest
      ctx.fillRect(...P(-15.5, 46), 7 * u, 2.4 * u);
      ctx.fillRect(...P(-13.2, 43.7), 2.4 * u, 7 * u);
      line([[0, 70], [0, 100]], 1.2); // coat seam
    }
  } else if (role === "detective") {
    if (pass === "body") {
      head(9, 23);
      torso(37, 28, 19);
      // deerstalker: dome with a brim front and back
      ctx.beginPath();
      ctx.arc(...P(0, 17), 10.5 * u, Math.PI, 0);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(...P(-10, 17), 6 * u, 2 * u, -0.2, 0, Math.PI * 2);
      ctx.ellipse(...P(10, 17), 6 * u, 2 * u, 0.2, 0, Math.PI * 2);
      ctx.fill();
      // raised arm holding the glass
      line([[16, 46], [27, 40], [24, 29]], 7);
    } else {
      ctx.lineWidth = 2.2 * u; // the lens
      ctx.beginPath();
      ctx.arc(...P(22, 20), 7 * u, 0, Math.PI * 2);
      ctx.stroke();
      line([[24, 27], [25.5, 33]], 2.8); // handle
      line([[-20, 50], [20, 50]], 1.4); // cape line
      line([[-9, 8], [9, 8]], 1.6); // cap seam
    }
  } else {
    // villager
    if (pass === "body") {
      head(9.5, 22);
      torso(37, 25, 18);
      // flat cap
      ctx.beginPath();
      ctx.arc(...P(0, 18), 10 * u, Math.PI, 0);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(...P(6, 17.6), 9 * u, 2 * u, 0, 0, Math.PI * 2);
      ctx.fill();
      // arm out to the side holding a lantern
      line([[16, 45], [27, 55], [30, 60]], 7);
      // lantern: cap, glass frame and base
      ctx.beginPath();
      ctx.moveTo(...P(23, 64));
      ctx.lineTo(...P(37, 64));
      ctx.lineTo(...P(30, 59));
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(...P(22, 64));
      ctx.lineTo(...P(38, 64));
      ctx.lineTo(...P(37, 84));
      ctx.lineTo(...P(23, 84));
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(...P(21, 84), 18 * u, 3 * u);
    } else {
      // the flame glow and a scarf
      ctx.beginPath();
      ctx.ellipse(...P(30, 74), 4.6 * u, 7.5 * u, 0, 0, Math.PI * 2);
      ctx.fill();
      line([[-9, 33], [0, 36], [9, 33]], 3);
      line([[6, 35], [8, 46]], 2.6);
    }
  }
  ctx.restore();
}

/* ---------------- sampling ---------------- */

function sample(w: number, h: number, role: Role, box: { cx: number; y0: number; fh: number }) {
  const c = document.createElement("canvas");
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const pick = (pass: Pass, step: number) => {
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = "#fff";
    g.strokeStyle = "#fff";
    drawFigure(g, role, box.cx, box.y0, box.fh, pass);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const pts: number[] = [];
    for (let y = 0; y < c.height; y += step) {
      for (let x = 0; x < c.width; x += step) {
        const jx = x + (Math.random() - 0.5) * step * 0.7;
        const jy = y + (Math.random() - 0.5) * step * 0.7;
        const ix = Math.min(c.width - 1, Math.max(0, Math.round(jx)));
        const iy = Math.min(c.height - 1, Math.max(0, Math.round(jy)));
        if (d[(iy * c.width + ix) * 4 + 3] > 140) pts.push(jx, jy);
      }
    }
    return pts;
  };
  // density scales with the figure so phones and tablets end up with a similar count
  const bodyStep = Math.max(2, box.fh / 95);
  const detail = pick("detail", bodyStep * 0.7);
  const body = pick("body", bodyStep);
  return { body, detail };
}

/* ---------------- the particle system ---------------- */

export interface ParticleOverlay {
  canvas: HTMLCanvasElement;
  hold(x: number, y: number): void;
  move(x: number, y: number): void;
  release(): void;
  /** Draw the finished figure in place (used when WebGL is not available). */
  drawFinal(ctx: CanvasRenderingContext2D): void;
  destroy(): void;
}

const COLORS: Record<Role, { body: string; detail: string }> = {
  mafia: { body: "--ivory", detail: "--gold-hi" },
  doctor: { body: "--noir", detail: "--ivory" },
  detective: { body: "--noir", detail: "--ivory" },
  villager: { body: "--noir", detail: "--gold" },
};

/** Where the figure sits on the card: centred, in the band between the title and the ability text. */
export function figureBox(w: number, h: number) {
  const fh = Math.min(h * 0.41, w * 0.9);
  return { cx: w * 0.47, y0: h * 0.305, fh };
}

export function createParticleCharacter(w: number, h: number, role: Role): ParticleOverlay {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);

  const box = figureBox(w, h);
  const { body, detail } = sample(w, h, role, box);
  const colBody = css(COLORS[role].body);
  const colDetail = css(COLORS[role].detail);
  const n = body.length / 2 + detail.length / 2;

  // struct-of-arrays for speed
  const tx = new Float32Array(n), ty = new Float32Array(n);
  const x = new Float32Array(n), y = new Float32Array(n);
  const vx = new Float32Array(n), vy = new Float32Array(n);
  const delay = new Float32Array(n), phase = new Float32Array(n), size = new Float32Array(n);
  const isDetail = new Uint8Array(n);
  let k = 0;
  for (const [arr, det] of [[body, 0], [detail, 1]] as const) {
    for (let i = 0; i < arr.length; i += 2, k++) {
      tx[k] = arr[i];
      ty[k] = arr[i + 1];
      isDetail[k] = det;
      phase[k] = Math.random() * Math.PI * 2;
      size[k] = det ? 1.9 + Math.random() * 0.9 : 1.5 + Math.random() * 1.1;
    }
  }

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let raf = 0;
  let last = 0;
  let t = 0;
  let active = false;
  const finger = { x: -999, y: -999, on: false };

  const burstFrom = (fx: number, fy: number) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 18;
      x[i] = fx + Math.cos(a) * r;
      y[i] = fy + Math.sin(a) * r;
      const sp = 80 + Math.random() * 260;
      vx[i] = Math.cos(a) * sp;
      vy[i] = Math.sin(a) * sp;
      // the far side of the figure arrives a little later, so it "draws itself"
      const dist = Math.hypot(tx[i] - fx, ty[i] - fy);
      delay[i] = 0.12 + (dist / Math.max(w, h)) * 0.55 + Math.random() * 0.18;
    }
    t = 0;
  };

  const draw = () => {
    ctx.clearRect(0, 0, w, h);
    for (const det of [0, 1]) {
      ctx.fillStyle = det ? colDetail : colBody;
      ctx.globalAlpha = det ? 1 : 0.9;
      for (let i = 0; i < n; i++) {
        if (isDetail[i] !== det) continue;
        const s = size[i];
        ctx.fillRect(x[i] - s / 2, y[i] - s / 2, s, s);
      }
    }
    ctx.globalAlpha = 1;
  };

  const step = (dt: number) => {
    t += dt;
    const R = Math.min(w, h) * 0.13;
    for (let i = 0; i < n; i++) {
      // gentle breathing around the home point
      const hx = tx[i] + Math.sin(t * 1.6 + phase[i]) * 0.7;
      const hy = ty[i] + Math.cos(t * 1.3 + phase[i]) * 0.7;
      const pull = t > delay[i] ? 1 : 0.08;
      // spring home (stiff, well damped: no wobble once settled)
      let ax = (hx - x[i]) * 38 * pull - vx[i] * 7.5;
      let ay = (hy - y[i]) * 38 * pull - vy[i] * 7.5;
      // the thumb pushes particles aside
      if (finger.on) {
        const dx = x[i] - finger.x, dy = y[i] - finger.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < R * R && d2 > 0.01) {
          const d = Math.sqrt(d2);
          const f = (1 - d / R) * 5200;
          ax += (dx / d) * f;
          ay += (dy / d) * f;
        }
      }
      vx[i] += ax * dt;
      vy[i] += ay * dt;
      x[i] += vx[i] * dt;
      y[i] += vy[i] * dt;
    }
  };

  const settle = () => {
    for (let i = 0; i < n; i++) {
      x[i] = tx[i];
      y[i] = ty[i];
      vx[i] = vy[i] = 0;
    }
  };

  const frame = (now: number) => {
    raf = 0;
    if (!active) return;
    const dt = Math.min((now - (last || now)) / 1000, 1 / 30) || 1 / 60;
    last = now;
    step(dt);
    draw();
    raf = requestAnimationFrame(frame);
  };

  // start hidden-ready: the figure is in place, so the first upload is never empty
  settle();
  draw();

  return {
    canvas,
    hold(fx, fy) {
      active = true;
      finger.on = false;
      if (reduced) {
        settle();
        draw();
        return;
      }
      burstFrom(fx, fy);
      last = 0;
      if (!raf) raf = requestAnimationFrame(frame);
    },
    move(fx, fy) {
      if (reduced) return;
      // only repel once the figure has mostly formed, so the first pour isn't scattered
      finger.on = t > 0.9;
      finger.x = fx;
      finger.y = fy;
    },
    release() {
      active = false;
      finger.on = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
    drawFinal(target) {
      settle();
      draw();
      target.drawImage(canvas, 0, 0, w, h);
    },
    destroy() {
      active = false;
      if (raf) cancelAnimationFrame(raf);
    },
  };
}
