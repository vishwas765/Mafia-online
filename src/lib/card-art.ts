/**
 * Canvas artwork for the press-and-hold role card.
 * The back and the face are drawn at the same size so the blob swaps one for the other in place.
 */
import { ROLE_INFO } from "@/game/roles";
import type { Role } from "@/game/types";

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const fonts = () => {
  const s = getComputedStyle(document.body);
  return {
    serif: s.getPropertyValue("--font-display").trim() || "Georgia",
    sans: s.fontFamily,
  };
};

export function makeCanvas(w: number, h: number) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const c = document.createElement("canvas");
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  const ctx = c.getContext("2d")!;
  ctx.scale(dpr, dpr);
  return { c, ctx };
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width > maxW && line) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

/* ---- emblems: simple, elegant line drawings in one stroke weight ---- */

function emblem(ctx: CanvasRenderingContext2D, role: Role | "back", cx: number, cy: number, s: number, color: string) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, s * 0.045);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (role === "mafia") {
    // fedora: brim and crown with a pinch
    ctx.moveTo(-s * 0.62, s * 0.18);
    ctx.quadraticCurveTo(0, s * 0.42, s * 0.62, s * 0.18);
    ctx.moveTo(-s * 0.36, s * 0.22);
    ctx.lineTo(-s * 0.3, -s * 0.22);
    ctx.quadraticCurveTo(-s * 0.15, -s * 0.38, 0, -s * 0.24);
    ctx.quadraticCurveTo(s * 0.15, -s * 0.38, s * 0.3, -s * 0.22);
    ctx.lineTo(s * 0.36, s * 0.22);
    ctx.moveTo(-s * 0.33, s * 0.06);
    ctx.quadraticCurveTo(0, s * 0.14, s * 0.33, s * 0.06);
    ctx.stroke();
  } else if (role === "doctor") {
    const a = s * 0.13, b = s * 0.42;
    ctx.arc(0, 0, s * 0.62, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-a, -b); ctx.lineTo(a, -b); ctx.lineTo(a, -a); ctx.lineTo(b, -a); ctx.lineTo(b, a);
    ctx.lineTo(a, a); ctx.lineTo(a, b); ctx.lineTo(-a, b); ctx.lineTo(-a, a); ctx.lineTo(-b, a);
    ctx.lineTo(-b, -a); ctx.lineTo(-a, -a); ctx.closePath();
    ctx.stroke();
  } else if (role === "detective") {
    ctx.arc(-s * 0.1, -s * 0.1, s * 0.36, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.lineWidth *= 1.8;
    ctx.moveTo(s * 0.17, s * 0.17);
    ctx.lineTo(s * 0.52, s * 0.52);
    ctx.stroke();
  } else if (role === "villager") {
    // lantern
    ctx.moveTo(-s * 0.1, -s * 0.56); ctx.lineTo(s * 0.1, -s * 0.56);
    ctx.moveTo(0, -s * 0.56); ctx.lineTo(0, -s * 0.44);
    ctx.moveTo(-s * 0.3, -s * 0.44); ctx.lineTo(s * 0.3, -s * 0.44);
    ctx.lineTo(s * 0.24, s * 0.4); ctx.lineTo(-s * 0.24, s * 0.4); ctx.closePath();
    ctx.moveTo(-s * 0.34, s * 0.52); ctx.lineTo(s * 0.34, s * 0.52);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, s * 0.02, s * 0.07, s * 0.15, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // card back: a keyhole
    ctx.arc(0, -s * 0.16, s * 0.2, 0, Math.PI * 2);
    ctx.moveTo(-s * 0.12, -s * 0.02);
    ctx.lineTo(-s * 0.2, s * 0.44); ctx.lineTo(s * 0.2, s * 0.44); ctx.lineTo(s * 0.12, -s * 0.02);
    ctx.fill();
  }
  ctx.restore();
}

/** What a neighbour sees: the card back with the player's name. */
export function drawBack(w: number, h: number, name: string, label = "Hold to reveal") {
  const { c, ctx } = makeCanvas(w, h);
  const f = fonts();
  const noir2 = css("--noir-2"), gold = css("--gold"), ivory = css("--ivory"), dim = css("--ivory-dim");
  ctx.fillStyle = noir2;
  ctx.fillRect(0, 0, w, h);
  // inner frame drawn as a tone step, not a hairline
  const m = Math.min(w, h) * 0.05;
  ctx.fillStyle = css("--noir");
  ctx.fillRect(m, m, w - m * 2, h - m * 2);
  ctx.fillStyle = noir2;
  ctx.fillRect(m * 1.5, m * 1.5, w - m * 3, h - m * 3);

  const s = Math.min(w, h) * 0.3;
  emblem(ctx, "back", w / 2, h * 0.42, s, gold);

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = ivory;
  ctx.font = `600 ${Math.round(Math.min(w * 0.09, 34))}px ${f.serif}`;
  ctx.fillText(name, w / 2, h * 0.72);
  ctx.fillStyle = dim;
  ctx.font = `500 ${Math.round(Math.min(w * 0.045, 17))}px ${f.sans}`;
  ctx.fillText(label, w / 2, h * 0.72 + Math.min(w * 0.075, 30));
  return c;
}

const ROLE_COLOR: Record<Role, string> = {
  mafia: "--mafia",
  doctor: "--doctor",
  detective: "--detective",
  villager: "--villager",
};

/** The secret: a full field in the role's colour with name, emblem, ability and (for mafia) the team. */
export function drawFace(w: number, h: number, role: Role, teammates: string[], opts: { figure?: boolean } = {}) {
  const { c, ctx } = makeCanvas(w, h);
  const f = fonts();
  const info = ROLE_INFO[role];
  const field = css(ROLE_COLOR[role]);
  const ink = role === "mafia" ? css("--ivory") : css("--noir");
  ctx.fillStyle = field;
  ctx.fillRect(0, 0, w, h);

  const pad = Math.min(w, h) * 0.09;
  const maxW = w - pad * 2;
  ctx.fillStyle = ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  ctx.font = `500 ${Math.round(Math.min(w * 0.05, 18))}px ${f.sans}`;
  ctx.fillText("You are", pad, pad);

  let size = Math.min(w * 0.22, 92);
  ctx.font = `600 ${size}px ${f.serif}`;
  while (ctx.measureText(info.name).width > maxW && size > 24) {
    size -= 2;
    ctx.font = `600 ${size}px ${f.serif}`;
  }
  const nameY = pad + Math.min(w * 0.075, 28);
  ctx.fillText(info.name, pad, nameY);

  // with the particle figure, the middle of the card belongs to the figure; without it, the emblem
  if (!opts.figure) emblem(ctx, role, w - pad - Math.min(w, h) * 0.17, h * 0.47, Math.min(w, h) * 0.26, ink);

  ctx.font = `600 ${Math.round(Math.min(w * 0.05, 18))}px ${f.sans}`;
  ctx.fillText(`Team ${info.team}`, pad, nameY + size * 1.05);

  const bodySize = Math.round(Math.min(w * 0.058, 20));
  ctx.font = `500 ${bodySize}px ${f.sans}`;
  let y = opts.figure ? h * 0.745 : h * 0.66;
  const lines = [...wrap(ctx, info.ability, maxW)];
  if (role === "mafia") {
    lines.push("");
    lines.push(...wrap(ctx, teammates.length ? `Your team: ${teammates.join(", ")}` : "You work alone.", maxW));
  }
  // keep the text inside the card on short screens
  const lh = bodySize * 1.4;
  y = Math.min(y, h - pad - lines.length * lh);
  for (const ln of lines) {
    ctx.fillText(ln, pad, y);
    y += lh;
  }
  return c;
}

/** A plain note card (for private night notes), back and face. */
export function drawNoteFace(w: number, h: number, lines: string[]) {
  const { c, ctx } = makeCanvas(w, h);
  const f = fonts();
  ctx.fillStyle = css("--ivory");
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = css("--noir");
  ctx.textBaseline = "top";
  const pad = 20;
  const size = Math.round(Math.min(w * 0.05, 19));
  ctx.font = `600 ${size}px ${f.sans}`;
  let y = pad;
  const all = lines.length ? lines : ["Nothing to report yet."];
  // keep the "You are" line, then the most recent notes
  const shown = all.length > 4 ? [all[0], ...all.slice(-3)] : all;
  for (const l of shown) {
    for (const ln of wrap(ctx, l, w - pad * 2)) {
      ctx.fillText(ln, pad, y);
      y += size * 1.35;
    }
    y += size * 0.5;
  }
  return c;
}
