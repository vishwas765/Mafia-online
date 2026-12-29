/**
 * Talking bots in the voice room.
 *
 *   a player speaks -> their phone sends that one utterance -> Sarvam speech-to-text (language auto-detected)
 *   -> one bot answers, written by the Vercel AI Gateway in the same language -> Sarvam text-to-speech
 *   in that bot's own voice -> every phone that may hear the bot plays the clip.
 *
 * Listening: ElevenLabs speech-to-text (scribe) when ELEVENLABS_API_KEY is set, else Sarvam; both detect the language.
 * Voices: with both keys the bots alternate, one on Sarvam, the next on ElevenLabs; with one key, that service speaks for all. Replies need AI_GATEWAY_API_KEY;
 * without it bots only speak their day-chat lines. All keys stay on the server: nothing here runs in the browser.
 */
import type { Player, Room } from "./room";
import type { Role } from "./types";
import { bots as BOT_FACES, faceIndex } from "./portraits";

// overridable only so tests can point at a local fake (never set in production)
const SARVAM = process.env.SARVAM_BASE_URL || "https://api.sarvam.ai";
const key = () => process.env.SARVAM_API_KEY || "";
const elevenKey = () => process.env.ELEVENLABS_API_KEY || "";
/** Either service is enough: ElevenLabs can listen and speak alone, and so can Sarvam. */
export const botVoiceEnabled = () => !!key() || !!elevenKey();

/** Languages Sarvam can speak (bulbul). Anything else is answered in Indian English. */
const SPEAKABLE = new Set(["hi-IN", "bn-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN", "en-IN", "gu-IN"]);
const LANG_NAME: Record<string, string> = {
  "hi-IN": "Hindi (Devanagari script)", "bn-IN": "Bengali", "kn-IN": "Kannada", "ml-IN": "Malayalam", "mr-IN": "Marathi",
  "od-IN": "Odia", "pa-IN": "Punjabi", "ta-IN": "Tamil", "te-IN": "Telugu", "en-IN": "English", "gu-IN": "Gujarati",
};
export const speakable = (lang: string | null | undefined) => (lang && SPEAKABLE.has(lang) ? lang : "en-IN");

/**
 * One voice per bot face, all different (bulbul:v3 speakers), with a small pitch and pace of its own.
 * Indexed like portraits.ts `bots`: fox, owl, crown, visor, radio, mantis, lynx, scope, raven, bull, diver, pixel, fin, panda, brass, jackal.
 */
const VOICES: { speaker: string; pitch: number; pace: number }[] = [
  { speaker: "rohan", pitch: 0, pace: 1.08 }, // fox
  { speaker: "kavya", pitch: 0, pace: 0.98 }, // owl
  { speaker: "ratan", pitch: -0.1, pace: 0.95 }, // crown
  { speaker: "ishita", pitch: 0.05, pace: 1.05 }, // visor
  { speaker: "aditya", pitch: 0, pace: 1.1 }, // radio
  { speaker: "priya", pitch: 0, pace: 1 }, // mantis
  { speaker: "neha", pitch: 0.05, pace: 1.04 }, // lynx
  { speaker: "varun", pitch: -0.05, pace: 1 }, // scope
  { speaker: "shreya", pitch: 0, pace: 0.97 }, // raven
  { speaker: "kabir", pitch: -0.15, pace: 0.94 }, // bull
  { speaker: "simran", pitch: 0, pace: 1.02 }, // diver
  { speaker: "pooja", pitch: 0.1, pace: 1.1 }, // pixel
  { speaker: "amit", pitch: 0, pace: 1.03 }, // fin
  { speaker: "ritu", pitch: 0.05, pace: 1 }, // panda
  { speaker: "anand", pitch: -0.1, pace: 0.96 }, // brass
  { speaker: "rehan", pitch: 0, pace: 1.06 }, // jackal
];
export const voiceOf = (bot: Player) => VOICES[faceIndex(bot.portrait) % VOICES.length] ?? VOICES[0];
void BOT_FACES;

async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await run(ctrl.signal);
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** ISO 639-1 / 639-3 (what ElevenLabs reports) to the codes the voices use. */
const ISO: Record<string, string> = {
  en: "en-IN", eng: "en-IN", hi: "hi-IN", hin: "hi-IN", bn: "bn-IN", ben: "bn-IN", ta: "ta-IN", tam: "ta-IN", te: "te-IN", tel: "te-IN",
  mr: "mr-IN", mar: "mr-IN", gu: "gu-IN", guj: "gu-IN", kn: "kn-IN", kan: "kn-IN", ml: "ml-IN", mal: "ml-IN", pa: "pa-IN", pan: "pa-IN",
  or: "od-IN", ori: "od-IN", ory: "od-IN", ur: "hi-IN", urd: "hi-IN",
};

/** Speech to text, language detected automatically: ElevenLabs first when its key is set, else (or if it fails) Sarvam. */
export async function transcribe(audio: Buffer, mime: string): Promise<{ text: string; lang: string | null } | null> {
  if (elevenKey()) {
    const r = await transcribeEleven(audio, mime);
    if (r) return r;
  }
  return transcribeSarvam(audio, mime);
}

async function transcribeEleven(audio: Buffer, mime: string): Promise<{ text: string; lang: string | null } | null> {
  return withTimeout(12000, async (signal) => {
    const form = new FormData();
    const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "webm";
    form.append("file", new Blob([new Uint8Array(audio)], { type: mime.split(";")[0] || "audio/webm" }), `speech.${ext}`);
    form.append("model_id", process.env.ELEVENLABS_STT_MODEL || "scribe_v2"); // no language_code: ElevenLabs detects it
    form.append("tag_audio_events", "false");
    const r = await fetch(`${ELEVEN}/speech-to-text`, { method: "POST", headers: { "xi-api-key": elevenKey() }, body: form, signal });
    if (!r.ok) {
      console.warn("[bot-voice] elevenlabs speech-to-text", r.status, (await r.text()).slice(0, 200));
      return null;
    }
    const j = (await r.json()) as { text?: string; language_code?: string | null };
    const text = (j.text ?? "").trim();
    const code = (j.language_code ?? "").toLowerCase().split(/[-_]/)[0];
    return text ? { text, lang: ISO[code] ?? null } : null;
  });
}

async function transcribeSarvam(audio: Buffer, mime: string): Promise<{ text: string; lang: string | null } | null> {
  if (!key()) return null;
  return withTimeout(12000, async (signal) => {
    const form = new FormData();
    const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "webm";
    form.append("file", new Blob([new Uint8Array(audio)], { type: mime.split(";")[0] || "audio/webm" }), `speech.${ext}`);
    form.append("model", process.env.SARVAM_STT_MODEL || "saaras:v4");
    form.append("language_code", "unknown");
    const r = await fetch(`${SARVAM}/speech-to-text`, { method: "POST", headers: { "api-subscription-key": key() }, body: form, signal });
    if (!r.ok) {
      console.warn("[bot-voice] speech-to-text", r.status, (await r.text()).slice(0, 200));
      return null;
    }
    const j = (await r.json()) as { transcript?: string; language_code?: string | null };
    const text = (j.transcript ?? "").trim();
    return text ? { text, lang: j.language_code ?? null } : null;
  });
}

export type Clip = { audio: Buffer; mime: string; seconds: number };

/** Which service speaks for this bot: alternate faces go to ElevenLabs when its key is set. */
export const providerOf = (bot: Player): "sarvam" | "elevenlabs" =>
  !key() ? "elevenlabs" : elevenKey() && faceIndex(bot.portrait) % 2 === 1 ? "elevenlabs" : "sarvam";

/** Text to speech in this bot's voice (falls back to Sarvam if ElevenLabs fails). Null on failure. */
export async function speak(bot: Player, text: string, lang: string): Promise<Clip | null> {
  if (!botVoiceEnabled() || !text.trim()) return null;
  if (providerOf(bot) === "elevenlabs") {
    const clip = await speakEleven(bot, text);
    if (clip) return clip;
  }
  return speakSarvam(bot, text, lang);
}

async function speakSarvam(bot: Player, text: string, lang: string): Promise<Clip | null> {
  if (!key()) return null;
  const v = voiceOf(bot);
  return withTimeout(12000, async (signal) => {
    const r = await fetch(`${SARVAM}/text-to-speech`, {
      method: "POST",
      headers: { "api-subscription-key": key(), "content-type": "application/json" },
      body: JSON.stringify({
        text: text.slice(0, 400),
        language_code: speakable(lang),
        model: process.env.SARVAM_TTS_MODEL || "bulbul:v3",
        speaker: v.speaker,
        pitch: v.pitch,
        pace: v.pace,
        speech_sample_rate: 16000,
      }),
      signal,
    });
    if (!r.ok) {
      console.warn("[bot-voice] sarvam text-to-speech", r.status, (await r.text()).slice(0, 200));
      return null;
    }
    const j = (await r.json()) as { audios?: string[] };
    const b64 = j.audios?.[0];
    if (!b64) return null;
    const audio = Buffer.from(b64, "base64");
    return { audio, mime: "audio/wav", seconds: Math.max(0.5, (audio.length - 44) / 32000) };
  });
}

/* ---------------- ElevenLabs ---------------- */

const ELEVEN = process.env.ELEVENLABS_BASE_URL || "https://api.elevenlabs.io/v1";
let elevenVoices: Promise<string[]> | null = null;
/** The voices on the ElevenLabs account (or ELEVENLABS_VOICE_IDS, comma separated), fetched once. */
function elevenVoiceIds() {
  const fixed = (process.env.ELEVENLABS_VOICE_IDS || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (fixed.length) return Promise.resolve(fixed);
  elevenVoices ??= withTimeout(8000, async (signal) => {
    const r = await fetch(`${ELEVEN}/voices`, { headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY! }, signal });
    if (!r.ok) throw new Error(String(r.status));
    const j = (await r.json()) as { voices?: { voice_id: string }[] };
    return (j.voices ?? []).map((v) => v.voice_id);
  }).then((ids) => {
    if (!ids?.length) elevenVoices = null; // try again next time
    return ids ?? [];
  });
  return elevenVoices;
}

async function speakEleven(bot: Player, text: string): Promise<Clip | null> {
  const ids = await elevenVoiceIds();
  if (!ids.length) return null;
  // every ElevenLabs bot gets its own voice (the odd faces: 1, 3, 5 ... map to 0, 1, 2 ...)
  const i = faceIndex(bot.portrait);
  const voice = ids[(key() ? Math.floor(i / 2) : i) % ids.length];
  return withTimeout(12000, async (signal) => {
    const r = await fetch(`${ELEVEN}/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_22050_32`, {
      method: "POST",
      headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY!, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text: text.slice(0, 400), model_id: process.env.ELEVENLABS_MODEL || "eleven_multilingual_v2" }),
      signal,
    });
    if (!r.ok) {
      console.warn("[bot-voice] elevenlabs text-to-speech", r.status, (await r.text()).slice(0, 200));
      return null;
    }
    const audio = Buffer.from(await r.arrayBuffer());
    return audio.length ? { audio, mime: "audio/mpeg", seconds: Math.max(0.5, (audio.length * 8) / 32000) } : null;
  });
}


const ADMITS = /\b(i am|i'm|im|we are|we're)\b[^.]{0,15}\bmafia\b|\bmy (team|partner)\b|\bfellow mafia\b|मैं (ही )?माफिया/i;

/**
 * What a bot says back to a player, in the player's language. Each bot knows only its own seat
 * (the same fairness rule as bots.ts). Null when there is no AI key or nothing sensible came back.
 */
export async function replyTo(room: Room, bot: Player, speaker: string, said: string, lang: string): Promise<string | null> {
  if (process.env.VOICE_TEST_BOT_REPLY) return `${process.env.VOICE_TEST_BOT_REPLY} (${speakable(lang)})`; // tests only
  if (!process.env.AI_GATEWAY_API_KEY) return null;
  return withTimeout(8000, async (signal) => {
    const { generateText } = await import("ai");
    const inGame = room.phase !== "lobby";
    const role = bot.role as Role | undefined;
    const mates = role === "mafia" ? room.players.filter((p) => p.role === "mafia" && p.id !== bot.id).map((p) => p.name) : [];
    const { text } = await generateText({
      model: process.env.BOT_MODEL || process.env.NARRATOR_MODEL || "openai/gpt-4o-mini",
      system:
        `You are ${bot.name}, a ${bot.bot?.personality ?? "friendly"} player in a voice call for a party game of Mafia with school students. ` +
        (inGame && role
          ? `Your secret role is ${role}. ` +
            (role === "mafia"
              ? `You are mafia: never admit it and never vouch for your teammates (${mates.join(", ") || "none"}). Calmly push suspicion elsewhere.`
              : "Help the village find the mafia.")
          : "The game hasn't started yet: chat, joke a little, get people ready.") +
        ` Reply out loud to what ${speaker} just said, like a real friend on a call: one or two short sentences, at most 30 words. ` +
        `Reply ONLY in ${LANG_NAME[speakable(lang)] ?? "English"}` +
        (speakable(lang) === "hi-IN" ? " (use Devanagari; English game words like 'mafia', 'vote' are fine)." : ".") +
        " No emojis, no stage directions, no quotes, no gore. Output only the words you say.",
      prompt: JSON.stringify({
        phase: room.phase,
        round: room.round,
        stillPlaying: room.alive.map((p) => p.name),
        publicEvents: room.publicLog.slice(-6),
        recentVoice: room.heard.slice(-8).map((h) => `${h.name}: ${h.text}`),
        yourPrivateNotes: room.notesFor(bot.id).map((n) => n.text),
        [`${speaker} said`]: said,
      }),
      abortSignal: signal,
    });
    const line = text.trim().replace(/^["'“]|["'”]$/g, "").slice(0, 300);
    if (!line || (role === "mafia" && ADMITS.test(line))) return null;
    return line;
  });
}

/** Which bot answers: the one named, else (sometimes) a random awake bot. Null = let it pass. */
export function pickResponder(room: Room, said: string, eligible: Player[], lastSpoke: Map<string, number>): Player | null {
  if (!eligible.length) return null;
  const low = said.toLowerCase();
  const named = eligible.find((b) => low.includes(b.name.toLowerCase()));
  if (named) return named;
  const addressedAll = /\b(bots?|everyone|guys|sab|sabhi)\b|सब/i.test(said);
  if (!addressedAll && Math.random() > 0.55) return null; // bots don't answer every single sentence
  const now = Date.now();
  const rested = eligible.filter((b) => now - (lastSpoke.get(b.id) ?? 0) > 8000);
  const pool = rested.length ? rested : eligible;
  return pool[Math.floor(Math.random() * pool.length)];
}
