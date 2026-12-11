/**
 * AI narrator.
 *
 * Safety by design: the narrator only ever receives a PublicEvent (see types.ts). Roles and
 * night choices are not in that type, so the AI cannot leak a secret it was never given.
 *
 * With AI_GATEWAY_API_KEY set (Vercel AI Gateway), lines are written by the Vercel AI SDK.
 * Without it, or if the model is slow or fails, a hand-written line is used, so the game never waits.
 */
import type { PublicEvent, Theme } from "./types";

const THEMES: Record<Theme, { place: string; night: string[]; calm: string[]; loss: string[] }> = {
  village: {
    place: "a quiet village",
    night: [
      "The lanterns go out one by one. The village sleeps, but not everyone is dreaming.",
      "Fog rolls in over the rooftops. Somewhere, a door creaks open.",
      "The church bell strikes midnight. Close your eyes, villagers.",
    ],
    calm: [
      "The sun rises over the square. Everyone is accounted for. Someone was saved in the dark.",
      "Morning comes, and every door opens. The village breathes again, for now.",
    ],
    loss: [
      "Dawn breaks cold. {name} did not wake up this morning.",
      "The baker's bell rings out. {name} has been found, and the village is one voice fewer.",
    ],
  },
  school: {
    place: "a school after hours",
    night: [
      "The corridor lights flicker off. The school is empty, or so it seems.",
      "The last bus has left. In the staff room, someone is making plans.",
    ],
    calm: [
      "The morning bell rings and every seat is filled. Somebody was protected last night.",
      "Assembly begins and the register is complete. A close call.",
    ],
    loss: [
      "The register is called and {name} does not answer.",
      "First period starts with an empty desk. {name} is gone.",
    ],
  },
  space: {
    place: "a space station",
    night: [
      "The station dims to night cycle. Life support hums. Not every crew member is asleep.",
      "Earth slips behind the horizon. In the dark, an airlock code is entered.",
    ],
    calm: [
      "Day cycle begins. Every crew member checks in. The medic was busy last night.",
      "All life signs green. Whatever happened in the dark, everyone made it.",
    ],
    loss: [
      "Day cycle begins. {name}'s life signs went silent during the night.",
      "The crew gathers in the galley. {name}'s seat is empty.",
    ],
  },
};

const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

export function templateLine(e: PublicEvent, theme: Theme): string {
  const t = THEMES[theme];
  switch (e.type) {
    case "game_started":
      return `Welcome to ${t.place}. ${e.playerCount} of you, and somewhere among you, the mafia. Check your phone and hold to see who you are.`;
    case "night_fell":
      return pick(t.night);
    case "dawn":
      return e.killed ? pick(t.loss).replace("{name}", e.killed) : pick(t.calm);
    case "revote":
      return `A tie between ${e.between.join(" and ")}. One more vote, only between them.`;
    case "vote_result":
      if (!e.eliminated) return e.tie ? "The vote is split. Nobody leaves today." : "Nobody was voted out today.";
      if (!e.revealedRole) return `${e.eliminated} leaves the table. Their secret goes with them.`;
      return e.revealedRole === "mafia"
        ? `The village got one. ${e.eliminated} walks out, and the others had better watch their backs.`
        : `${e.eliminated} leaves the table. The village may have just helped the mafia.`;
    case "game_over":
      return e.winner === "village" ? "The last of the mafia is gone. The village wins." : "The mafia now outnumber the rest. The mafia win.";
  }
}

export async function narrate(e: PublicEvent, theme: Theme): Promise<string> {
  const fallback = templateLine(e, theme);
  if (!process.env.AI_GATEWAY_API_KEY) return fallback;
  try {
    const { generateText } = await import("ai");
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 5000);
    const { text } = await generateText({
      model: process.env.NARRATOR_MODEL || "openai/gpt-4o-mini",
      system:
        `You are the game master of a party game of Mafia set in ${THEMES[theme].place}. ` +
        "Write ONE atmospheric line for the event you are given, at most 30 words, suitable for school students. " +
        "No gore. Never guess or hint at who the mafia might be. Use only the names in the event.",
      prompt: `Event: ${JSON.stringify(e)}\nA plain version for reference: ${fallback}`,
      abortSignal: ctrl.signal,
    });
    clearTimeout(timeout);
    return text.trim() || fallback;
  } catch {
    return fallback;
  }
}
