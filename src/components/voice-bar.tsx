"use client";
/**
 * The voice room bar, in the spirit of FaceTime's call controls: round 56px buttons on a floating
 * glass bar, a short label under each, state carried by the button's fill AND its glyph (a slash),
 * never by colour alone. Leave is the one red button.
 */
import { useEffect, useMemo, useState } from "react";
import type { PlayerView, PublicPlayer } from "@/game/types";
import { getSocket } from "@/lib/client";
import { VoiceClient, type VoiceSnapshot } from "@/lib/voice";

let client: VoiceClient | null = null;
export const voice = () => {
  if (!client) {
    client = new VoiceClient(getSocket());
    // test builds only (NEXT_PUBLIC_VOICE_TEST=1): link states and audio counters, no audio or secrets
    if (process.env.NEXT_PUBLIC_VOICE_TEST === "1") {
      const w = window as unknown as Record<string, unknown>;
      w.__voiceDebug = () => client?.debug();
      w.__voiceStats = () => client?.debugStats();
      w.__dropSocket = () => getSocket().io.engine.close();
      w.__voiceEvents = () => client?.debugEvents();
      w.__voiceMembers = () => client?.debugMembers();
    }
  }
  return client;
};

/** Statuses where the call controls live in the top bar. */
export const inCall = (s: VoiceSnapshot["status"]) => s === "on" || s === "connecting" || s === "reconnecting";

export function useVoice(view: PlayerView | null) {
  const [snap, setSnap] = useState<VoiceSnapshot>(() => (client ? client.snap : { status: "off", muted: false, deafened: false, speaking: new Set(), error: null, playBlocked: false, recovering: 0, micProblem: null }));
  useEffect(() => voice().subscribe(setSnap), []);
  useEffect(() => {
    if (view) voice().update(view);
  }, [view]);
  return snap;
}

/** Call once per page: leaving the page leaves the voice room. */
export function useLeaveVoiceOnExit() {
  useEffect(() => () => client?.stop(), []);
}

const tap = () => {
  try {
    navigator.vibrate?.(8);
  } catch {}
};

/* ---- glyphs: drawn for this app in the style of system symbols (2px strokes, round caps) ---- */
const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
const Mic = ({ off }: { off?: boolean }) => (
  <Svg>
    <rect x="9" y="3" width="6" height="11" rx="3" fill={off ? "none" : "currentColor"} />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
    {off && <path d="M4 4l16 16" strokeWidth="2.4" />}
  </Svg>
);
const Speaker = ({ off }: { off?: boolean }) => (
  <Svg>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" />
    {off ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />}
  </Svg>
);
const PhoneDown = () => (
  <Svg>
    <path
      d="M3.2 13.6c-.6-.6-.6-1.6.1-2.1C5.8 9.6 8.8 8.6 12 8.6s6.2 1 8.7 2.9c.7.5.7 1.5.1 2.1l-1.6 1.6c-.5.5-1.3.6-1.9.2l-1.9-1.3c-.4-.3-.6-.7-.6-1.2v-1.6a12 12 0 0 0-5.6 0v1.6c0 .5-.2.9-.6 1.2l-1.9 1.3c-.6.4-1.4.3-1.9-.2z"
      fill="currentColor"
      stroke="none"
    />
  </Svg>
);
const Phone = () => (
  <Svg>
    <path
      d="M6.6 3.5l2.2-.4c.6-.1 1.2.2 1.4.8l1 2.5c.2.5.1 1.1-.3 1.5L9.6 9.2a11 11 0 0 0 5.2 5.2l1.3-1.3c.4-.4 1-.5 1.5-.3l2.5 1c.6.2.9.8.8 1.4l-.4 2.2c-.1.7-.7 1.2-1.4 1.1C10.9 18 6 13.1 5.5 4.9c0-.7.4-1.3 1.1-1.4z"
      fill="currentColor"
      stroke="none"
    />
  </Svg>
);

function RoundButton({
  label,
  onClick,
  pressed,
  tone = "glass",
  children,
  disabled,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  tone?: "glass" | "end" | "join";
  children: React.ReactNode;
  disabled?: boolean;
}) {
  const fill =
    tone === "end"
      ? "bg-[#d9614c] text-white"
      : tone === "join"
        ? "bg-gold text-noir"
        : pressed
          ? "bg-ivory text-noir" // FaceTime: an "off" control turns solid white with a dark glyph
          : "bg-white/[0.16] text-ivory";
  return (
    <div className="flex w-[72px] flex-col items-center gap-1.5">
      <button
        type="button"
        aria-pressed={pressed}
        aria-label={label}
        disabled={disabled}
        onClick={() => {
          tap();
          onClick();
        }}
        className={`voice-btn grid size-14 place-items-center rounded-full transition-[transform,background-color,color] duration-150 active:scale-[0.92] disabled:opacity-40 ${fill}`}
      >
        {children}
      </button>
      <span aria-hidden="true" className="text-[0.75rem] font-medium leading-none text-ivory-dim">
        {label}
      </span>
    </div>
  );
}

/** Three moving bars, like a call's live waveform. Still when reduced motion is on. */
function Bars({ live }: { live: boolean }) {
  return (
    <span aria-hidden="true" className={`voice-bars flex h-4 items-center gap-[3px] ${live ? "is-live" : ""}`}>
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

/**
 * The Live Activity: a black pill at the top of the screen while you're in the voice room.
 * It shows who is talking right now and has the mute button. Tap it to open the full controls.
 */
/** Host moderation: mute one player or everyone (never the host). The server checks the host. */
export function VoiceModeration({ players, muteAll, compact }: { players: PublicPlayer[]; muteAll: boolean; compact?: boolean }) {
  const s = getSocket();
  const inVoice = players.filter((p) => p.voice && !p.host);
  return (
    <div className={compact ? "mt-4" : "mt-6 rounded-[22px] bg-noir-2/80 px-5 py-4"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[0.95rem]">
          <span className="font-semibold">Host voice controls</span>
          <span className="block text-ivory-dim">Muted players can still listen.</span>
        </p>
        <button
          type="button"
          aria-pressed={muteAll}
          onClick={() => s.emit("host:voiceMuteAll", { muted: !muteAll })}
          className={`min-h-[44px] rounded-full px-5 text-[0.9rem] font-semibold transition-colors ${muteAll ? "bg-ivory text-noir" : "bg-white/[0.12] text-ivory"}`}
        >
          {muteAll ? "Unmute everyone" : "Mute everyone"}
        </button>
      </div>
      {inVoice.length === 0 ? (
        <p className="mt-3 text-[0.9rem] text-ivory-dim">Nobody else is in the voice room yet.</p>
      ) : (
        <ul className="mt-3 grid gap-2">
          {inVoice.map((p) => {
            const byHost = !!p.voice?.hostMuted;
            const solo = byHost && !muteAll;
            return (
              <li key={p.id} className="flex min-h-[48px] items-center justify-between gap-3 rounded-2xl bg-white/[0.06] py-1 pl-4 pr-1">
                <span className="min-w-0 truncate text-[0.95rem]">
                  {p.name}
                  <span className="text-ivory-dim">
                    {byHost ? " · muted by host" : p.voice?.muted ? " · muted themselves" : ""}
                  </span>
                </span>
                <button
                  type="button"
                  aria-pressed={solo}
                  aria-label={`${solo ? "Unmute" : "Mute"} ${p.name}`}
                  disabled={muteAll}
                  onClick={() => s.emit("host:voiceMute", { playerId: p.id, muted: !solo })}
                  className={`min-h-[40px] shrink-0 rounded-full px-4 text-[0.85rem] font-semibold disabled:opacity-40 ${solo ? "bg-ivory text-noir" : "bg-white/[0.12] text-ivory"}`}
                >
                  {solo ? "Unmute" : "Mute"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * The Live Activity: a black pill at the top of the screen while you're in the voice room, and a
 * separate mic circle beside it (design B). Tap the pill to open the full controls.
 * At night it never shows who is talking, on any phone, so it can't give a role away.
 */
export function VoiceIsland({ view }: { view: PlayerView }) {
  const snap = useVoice(view);
  const v = voice();
  const [open, setOpen] = useState(false);
  const inRoom = view.players.filter((p) => p.voice);
  const night = view.phase === "night";
  const hostMuted = view.voice.hostMuted;
  const others = night ? [] : [...snap.speaking].filter((id) => id !== view.me.id);
  const speakerId = night ? null : (others[0] ?? (snap.speaking.has(view.me.id) ? view.me.id : null));
  const speaker = view.players.find((p) => p.id === speakerId);

  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  if (!inCall(snap.status)) return null;
  const live = snap.status === "on";

  const label =
    snap.status === "connecting"
      ? "Connecting"
      : snap.status === "reconnecting"
        ? "Reconnecting"
        : speaker
          ? speaker.id === view.me.id
            ? "You"
            : speaker.name + (others.length > 1 ? ` +${others.length - 1}` : "")
          : `${inRoom.length} in voice`;
  const note = !live
    ? snap.status === "connecting"
      ? "Joining the voice room."
      : "Lost the connection. Getting you back in."
    : snap.muted && !hostMuted
      ? "You're muted."
      : view.voice.note;

  return (
    <div className="relative flex min-w-0 flex-1 items-center justify-start gap-2 md:col-start-2 md:flex-none md:justify-center">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="voice-panel"
        onClick={() => setOpen((o) => !o)}
        className="flex h-11 min-w-0 max-w-[15rem] flex-1 items-center gap-2 rounded-full bg-black pl-1.5 pr-3 text-left shadow-[0_6px_24px_rgba(0,0,0,0.45)] md:h-12 md:w-[15rem] md:flex-none"
      >
        <span
          aria-hidden="true"
          className={`grid size-8 shrink-0 place-items-center rounded-full text-[0.85rem] font-bold transition-colors ${
            speaker ? "bg-gold text-noir" : "bg-noir-3 text-ivory"
          }`}
        >
          {speaker ? speaker.name.slice(0, 1).toUpperCase() : live ? inRoom.length : "…"}
        </span>
        <span className="min-w-0 flex-1 truncate text-[0.9rem] font-semibold text-ivory">
          {label}
          <span className="sr-only">{speaker ? " talking. " : ". "}Voice room. Open the call controls.</span>
        </span>
        <span className="shrink-0 text-gold">
          <Bars live={!!speaker} />
        </span>
      </button>
      {/* the mic gets its own full-size circle beside the pill, so muting is never a mis-tap */}
      <button
        type="button"
        aria-label={hostMuted ? "Muted by host" : "Mute"}
        aria-pressed={hostMuted || snap.muted}
        aria-disabled={hostMuted}
        onClick={() => {
          if (hostMuted) return setOpen(true);
          tap();
          v.setMuted(!snap.muted);
        }}
        className={`voice-btn grid size-11 shrink-0 place-items-center rounded-full shadow-[0_6px_24px_rgba(0,0,0,0.45)] transition-[transform,background-color,color] duration-150 active:scale-[0.92] md:size-14 lg:size-[52px] [&_svg]:size-[22px] ${
          hostMuted ? "bg-ivory/60 text-noir" : snap.muted ? "bg-ivory text-noir" : "bg-black text-ivory"
        }`}
      >
        <Mic off={hostMuted || snap.muted} />
      </button>

      {open && (
        <>
          <button type="button" aria-label="Close the call controls" className="fixed inset-0 z-30 cursor-default" onClick={() => setOpen(false)} />
          <section
            id="voice-panel"
            aria-label="Voice room"
            className="voice-dock voice-pop absolute left-0 top-[calc(100%+8px)] z-40 max-h-[75svh] w-[min(92vw,24rem)] overflow-y-auto rounded-[28px] bg-[rgba(20,18,16,0.92)] p-4 shadow-[0_18px_50px_rgba(0,0,0,0.55)] backdrop-blur-xl backdrop-saturate-150 md:left-1/2 md:-translate-x-1/2"
          >
            <p role="status" className="text-[0.95rem] leading-snug">
              <span className="font-semibold">Voice room</span>
              <span className="text-ivory-dim"> · {note}</span>
              {view.voice.botsListen && <BotsListenNote className="mt-2" />}
              {live && snap.recovering > 0 && (
                <span className="block text-ivory-dim">
                  Reconnecting {snap.recovering} {snap.recovering === 1 ? "player" : "players"}.
                </span>
              )}
            </p>
            {live && snap.micProblem && (
              <div className="mt-3 flex items-center gap-3 rounded-2xl bg-white/[0.08] p-3">
                <p className="min-w-0 flex-1 text-[0.9rem]">{snap.micProblem}</p>
                <button type="button" className="btn btn-ivory min-h-[44px] shrink-0 px-4 text-[0.9rem]" onClick={() => v.retryMic()}>
                  Retry mic
                </button>
              </div>
            )}
            {snap.playBlocked && (
              <button type="button" className="btn btn-gold mt-3 min-h-[44px] w-full text-[0.95rem]" onClick={() => v.resumePlayback()}>
                Tap to hear the room
              </button>
            )}
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="In the voice room">
              {inRoom.map((p) => {
                const talking = !night && snap.speaking.has(p.id);
                return (
                  <li
                    key={p.id}
                    className={`flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-[0.9rem] transition-colors ${talking ? "bg-gold/25" : "bg-white/[0.08]"} ${
                      p.alive || view.phase === "lobby" || view.phase === "over" ? "" : "opacity-60"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`grid size-7 place-items-center rounded-full text-[0.8rem] font-bold ${
                        talking ? "bg-gold text-noir shadow-[0_0_0_3px_rgba(201,164,92,0.45)]" : "bg-noir-3 text-ivory"
                      }`}
                    >
                      {p.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="max-w-[7rem] truncate">
                      {p.id === view.me.id ? "You" : p.name}
                      <span className="sr-only">
                        {talking ? ", talking" : ""}
                        {p.voice?.hostMuted ? ", muted by host" : p.voice?.muted ? ", muted" : ""}
                      </span>
                    </span>
                    {(p.voice?.muted || p.voice?.hostMuted) && (
                      <span className="text-ivory-dim [&_svg]:size-4" aria-hidden="true">
                        <Mic off />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="mt-4 flex items-start justify-center gap-5">
              <RoundButton label={hostMuted ? "Host muted" : "Mute"} pressed={hostMuted || snap.muted} disabled={hostMuted} onClick={() => v.setMuted(!snap.muted)}>
                <Mic off={hostMuted || snap.muted} />
              </RoundButton>
              <RoundButton label="Deafen" pressed={snap.deafened} onClick={() => v.setDeafened(!snap.deafened)}>
                <Speaker off={snap.deafened} />
              </RoundButton>
              <RoundButton
                label="Leave"
                tone="end"
                onClick={() => {
                  setOpen(false);
                  v.stop();
                }}
              >
                <PhoneDown />
              </RoundButton>
            </div>
            {view.host && <VoiceModeration players={view.players} muteAll={view.host.voiceMuteAll} compact />}
          </section>
        </>
      )}
    </div>
  );
}

/** Before joining: one quiet card at the bottom with the Join button. Gone once you're in. */
/** Said wherever you join or use voice while bots are at the table: your clips leave this phone. */
function BotsListenNote({ className = "" }: { className?: string }) {
  return (
    <span className={`block text-[0.85rem] leading-snug text-ivory-dim ${className}`}>
      Bots are at this table. While you talk, short clips of your voice go to ElevenLabs or Sarvam so the bots can understand you. Mute to stop.
    </span>
  );
}

export default function VoiceJoin({ view }: { view: PlayerView }) {
  const snap = useVoice(view);
  const v = voice();
  const inRoom = view.players.filter((p) => p.voice).length;
  if (inCall(snap.status)) return null;
  const status = snap.error
    ? snap.error
    : snap.status === "starting"
      ? "Asking for your microphone"
      : inRoom
        ? `${inRoom} ${inRoom === 1 ? "person is" : "people are"} talking here`
        : "Talk with the table from anywhere";
  return (
    <div className="-mx-1 mt-5 pb-1">
      <section aria-label="Voice room" className="voice-dock flex items-center gap-4 rounded-[26px] bg-[rgba(30,27,24,0.78)] py-3 pl-5 pr-3 backdrop-blur-xl">
        <p role="status" className={`min-w-0 flex-1 text-[0.95rem] leading-snug ${snap.error ? "text-danger" : ""}`}>
          <span className="block font-semibold text-ivory">Voice room</span>
          <span className={snap.error ? "" : "text-ivory-dim"}>{status}</span>
          {view.voice.botsListen && !snap.error && <BotsListenNote className="mt-1" />}
        </p>
        <RoundButton label={snap.status === "starting" ? "Joining" : "Join"} tone="join" disabled={snap.status === "starting"} onClick={() => void v.start()}>
          <Phone />
        </RoundButton>
      </section>
    </div>
  );
}
