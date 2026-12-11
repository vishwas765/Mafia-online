/**
 * Bot players.
 *
 * Fairness rule: a bot decides only from what that seat could know. Its own role and notes,
 * its mafia teammates (if mafia), public events, revealed roles and what was said in public.
 * It never reads anyone else's role, night choice or secret vote.
 *
 * Decisions (night picks, votes) are always rule-based, so bots work with no API key.
 * Day talk is written by the Vercel AI SDK when AI_GATEWAY_API_KEY is set, otherwise by templates.
 */
import type { Player, Room } from "./room";
import type { Role } from "./types";

export type Personality = "bold" | "quiet" | "friendly";

export const BOT_NAMES = ["Byte", "Nova", "Echo", "Pixel", "Bolt", "Juno", "Atlas", "Cosmo", "Rusty", "Widget", "Orbit", "Sprocket", "Glitch", "Dynamo"];

const rnd = <T,>(a: T[]): T | undefined => a[Math.floor(Math.random() * a.length)];

export interface ChatLine {
  id: string;
  botId: string;
  name: string;
  text: string;
  round: number;
  /** who the line points at, so other bots can weigh it */
  accuses?: string;
  /** a detective claim made in public */
  claim?: { target: string; isMafia: boolean };
}

/* ---------------- what a bot knows ---------------- */

function knowledge(room: Room, bot: Player) {
  const mates = bot.role === "mafia" ? room.players.filter((p) => p.role === "mafia" && p.id !== bot.id).map((p) => p.id) : [];
  const ownChecks = room.checksBy(bot.id); // only the detective has any
  const knownMafia = new Set<string>(ownChecks.filter((c) => c.isMafia).map((c) => c.target));
  const knownGood = new Set<string>(ownChecks.filter((c) => !c.isMafia).map((c) => c.target));
  // public claims made by other bots, believed when the claimer isn't known to be mafia
  for (const line of room.chat) {
    if (!line.claim || line.botId === bot.id) continue;
    const claimer = room.byId(line.botId);
    if (!claimer || room.publicRoleOf(claimer.id) === "mafia" || knownMafia.has(claimer.id)) continue;
    if (bot.role !== "mafia" && room.settings.botSkill === "sharp") {
      (line.claim.isMafia ? knownMafia : knownGood).add(line.claim.target);
    }
  }
  // revealed roles are public
  for (const p of room.players) {
    const r = room.publicRoleOf(p.id);
    if (r === "mafia") knownMafia.add(p.id);
    else if (r) knownGood.add(p.id);
  }
  return { mates, knownMafia, knownGood };
}

/** The player most accused in public this round (by bots), if any. */
function mostAccused(room: Room, exclude: Set<string>) {
  const tally = new Map<string, number>();
  for (const l of room.chat) {
    if (l.round !== room.round || !l.accuses || exclude.has(l.accuses)) continue;
    if (!room.byId(l.accuses)?.alive) continue;
    tally.set(l.accuses, (tally.get(l.accuses) ?? 0) + 1);
  }
  const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
  return top?.[0];
}

/* ---------------- night ---------------- */

export function chooseNight(room: Room, bot: Player): string | null {
  const opts = room.nightOptions(bot);
  if (!opts.length) return null;
  const ids = opts.map((o) => o.id);
  const kind = room.nightKind(bot);
  const k = knowledge(room, bot);
  const sharp = room.settings.botSkill === "sharp";

  if (kind === "mafia") {
    // agree with a teammate who already chose: several mafia need the same target
    const teamPick = room.teamPicksFor(bot.id).find((t) => t && ids.includes(t));
    if (teamPick) return teamPick;
    // otherwise go after whoever claimed detective in public
    const claimer = room.chat.filter((l) => l.claim && ids.includes(l.botId)).map((l) => l.botId)[0];
    if (sharp && claimer) return claimer;
    return rnd(ids)!;
  }
  if (kind === "doctor") {
    const claimer = room.chat.filter((l) => l.claim && ids.includes(l.botId) && !k.knownMafia.has(l.botId)).map((l) => l.botId).pop();
    if (sharp && claimer && Math.random() < 0.7) return claimer;
    if (ids.includes(bot.id) && Math.random() < 0.3) return bot.id;
    return rnd(ids.filter((i) => !k.knownMafia.has(i))) ?? rnd(ids)!;
  }
  if (kind === "detective") {
    const checked = new Set(room.checksBy(bot.id).map((c) => c.target));
    const fresh = ids.filter((i) => !checked.has(i) && !k.knownGood.has(i) && !k.knownMafia.has(i));
    return rnd(fresh) ?? rnd(ids)!;
  }
  // villager decoy: "who seems suspicious"
  return rnd(ids.filter((i) => !k.knownGood.has(i))) ?? rnd(ids)!;
}

/* ---------------- vote ---------------- */

export function chooseVote(room: Room, bot: Player): string | null {
  const opts = room.voteOptions(bot).map((o) => o.id);
  if (!opts.length) return null;
  const k = knowledge(room, bot);
  const sharp = room.settings.botSkill === "sharp";

  if (bot.role === "mafia") {
    const safe = opts.filter((i) => !k.mates.includes(i));
    if (!safe.length) return rnd(opts)!;
    // ride the loudest accusation against a villager, or push the detective claimer
    const claimer = room.chat.find((l) => l.claim && safe.includes(l.botId))?.botId;
    if (sharp && claimer) return claimer;
    const loud = mostAccused(room, new Set(k.mates));
    if (loud && safe.includes(loud)) return loud;
    return rnd(safe)!;
  }
  const mafia = opts.find((i) => k.knownMafia.has(i));
  if (mafia) return mafia;
  const candidates = opts.filter((i) => !k.knownGood.has(i));
  const pool = candidates.length ? candidates : opts;
  if (sharp) {
    const loud = mostAccused(room, k.knownGood);
    if (loud && pool.includes(loud) && Math.random() < 0.6) return loud;
  }
  return rnd(pool)!;
}

/* ---------------- day talk ---------------- */

const LINES: Record<Personality, string[]> = {
  bold: ["It's {X}. I'm sure of it.", "{X} has been far too calm. I'm voting {X}.", "Nobody else sees it? {X} is lying."],
  quiet: ["Something about {X} feels off.", "I'll be watching {X}.", "{X}. Just a feeling."],
  friendly: ["I trust most of you, but {X}... I'm not sure.", "Let's not rush. Maybe {X}?", "I want to believe {X}, I really do. I don't."],
};

function templateLine(room: Room, bot: Player): Omit<ChatLine, "id" | "botId" | "name" | "round"> {
  const k = knowledge(room, bot);
  const alive = room.alive.filter((p) => p.id !== bot.id);
  const name = (id: string) => room.byId(id)?.name ?? "someone";
  const personality = bot.bot?.personality ?? "quiet";

  // a detective bot that found mafia goes public with it
  if (bot.role === "detective") {
    const hit = room.checksBy(bot.id).filter((c) => c.isMafia && room.byId(c.target)?.alive).pop();
    const alreadyClaimed = room.chat.some((l) => l.botId === bot.id && l.round === room.round && l.claim?.target === hit?.target);
    if (hit && !alreadyClaimed)
      return { text: `I'm the detective. I checked ${name(hit.target)}. Mafia.`, accuses: hit.target, claim: { target: hit.target, isMafia: true } };
    if (hit) return { text: `I said it already. ${name(hit.target)} is mafia. Vote with me.`, accuses: hit.target };
  }
  // never accuse yourself (or, as mafia, a teammate)
  const exclude = new Set([bot.id, ...k.knownGood, ...(bot.role === "mafia" ? k.mates : [])]);
  const loud = mostAccused(room, exclude);
  const pool = alive.filter((p) => !exclude.has(p.id)).map((p) => p.id);
  const target = (room.settings.botSkill === "sharp" && loud && Math.random() < 0.5 ? loud : rnd(pool)) ?? rnd(alive.map((p) => p.id));
  if (!target) return { text: "I have nothing to add." };
  // never repeat a line this bot already said today
  const said = new Set(room.chat.filter((l) => l.botId === bot.id && l.round === room.round).map((l) => l.text));
  const fresh = LINES[personality].map((t) => t.replaceAll("{X}", name(target))).filter((t) => !said.has(t));
  const text = rnd(fresh) ?? rnd(LINES[personality].map((t) => t.replaceAll("{X}", name(target))))!;
  return { text, accuses: target };
}

const ADMITS = /\b(i am|i'm|im|we are|we're)\b[^.]{0,15}\bmafia\b|\bmy (team|partner)\b|\bfellow mafia\b/i;

export async function botLine(room: Room, bot: Player): Promise<Omit<ChatLine, "id" | "botId" | "name" | "round">> {
  const fallback = templateLine(room, bot);
  if (!process.env.AI_GATEWAY_API_KEY) return fallback;
  try {
    const { generateText } = await import("ai");
    const k = knowledge(room, bot);
    const name = (id: string) => room.byId(id)?.name ?? "someone";
    const role = bot.role as Role;
    const alive = room.alive.filter((p) => p.id !== bot.id).map((p) => p.name);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const { text } = await generateText({
      model: process.env.BOT_MODEL || process.env.NARRATOR_MODEL || "openai/gpt-4o-mini",
      system:
        `You are ${bot.name}, a ${bot.bot?.personality ?? "quiet"} player in a party game of Mafia with school students. ` +
        `Your secret role is ${role}. ` +
        (role === "mafia"
          ? `You are mafia. Never admit it, never defend or name your teammates as allies (${k.mates.map(name).join(", ") || "none"}). Steer suspicion onto someone else.`
          : "Help the village find the mafia.") +
        " Say ONE short line out loud for the day discussion, at most 25 words. Name at most one or two players. No gore. Output only the line.",
      prompt: JSON.stringify({
        round: room.round,
        stillPlaying: alive,
        publicEvents: room.publicLog.slice(-8),
        whatOthersSaidToday: room.chat.filter((l) => l.round === room.round).map((l) => `${l.name}: ${l.text}`),
        yourPrivateNotes: room.notesFor(bot.id).map((n) => n.text),
        suggestion: fallback.text,
      }),
      abortSignal: ctrl.signal,
    });
    clearTimeout(timer);
    const line = text.trim().replace(/^["']|["']$/g, "");
    if (!line || (role === "mafia" && ADMITS.test(line))) return fallback;
    // work out who the line points at, for the other bots
    const accused = room.alive.find((p) => p.id !== bot.id && line.toLowerCase().includes(p.name.toLowerCase()));
    return { text: line.slice(0, 220), accuses: accused?.id ?? fallback.accuses, claim: fallback.claim };
  } catch {
    return fallback;
  }
}
