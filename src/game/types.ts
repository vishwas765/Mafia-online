/**
 * Shared game types. Used by the server (game state) and the phones/host screen (views).
 * Rule: anything in HostView must be safe to show on a projector.
 */

export type Role = "mafia" | "doctor" | "detective" | "villager";

export type Phase =
  | "lobby"
  | "reveal" // each phone privately shows its role (press and hold)
  | "night" // mafia pick, doctor saves, detective checks, everyone else gets a decoy
  | "dawn" // announce who died, or that nobody did
  | "day" // discussion out loud, timed
  | "vote" // everyone votes on their phone
  | "result" // who was voted out
  | "over";

export type Theme = "village" | "school" | "space";

export interface Settings {
  /** "auto" follows the table (1 for 4-5, 2 for 6-8, 3 for 9+); or the host picks 1, 2 or 3. */
  mafiaCount: "auto" | 1 | 2 | 3;
  nightSeconds: number;
  daySeconds: number;
  voteSeconds: number;
  /** "once": the doctor may save themselves one time per game. "never": not at all. */
  doctorSelfSave: "once" | "never";
  /** "revote": one short revote between tied players (a second tie means nobody goes). "none": nobody goes. */
  voteTie: "revote" | "none";
  /** Can dead players see everyone's roles on their spectator screen? */
  deadSeeRoles: boolean;
  /** Is a voted-out player's role shown to everyone? */
  revealOnElimination: boolean;
  theme: Theme;
  /** "sharp" bots act on what they learn (detective claims, revealed roles); "easy" bots mostly guess. */
  botSkill: "easy" | "sharp";
}

export const DEFAULT_SETTINGS: Settings = {
  mafiaCount: "auto",
  nightSeconds: 45,
  daySeconds: 180,
  voteSeconds: 45,
  doctorSelfSave: "once",
  voteTie: "revote",
  deadSeeRoles: true,
  revealOnElimination: true,
  theme: "village",
  botSkill: "sharp",
};

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 15;

/**
 * Public events: the ONLY things the AI narrator, the host screen and the post-game review
 * timeline are allowed to see during play. No roles, no night choices.
 */
export type PublicEvent =
  | { type: "game_started"; round: number; playerCount: number }
  | { type: "night_fell"; round: number }
  | { type: "dawn"; round: number; killed: string | null }
  | { type: "vote_result"; round: number; eliminated: string | null; tie: boolean; revealedRole: Role | null }
  | { type: "revote"; round: number; between: string[] }
  | { type: "game_over"; winner: "mafia" | "village" };

/** Full record kept for the post-game review (only shown once the game is over). */
export interface RoundRecord {
  round: number;
  mafiaPicks: Record<string, string | null>; // mafia name -> target name
  mafiaTarget: string | null;
  doctorSave: string | null;
  detectiveCheck: { target: string; isMafia: boolean } | null;
  suspicions: Record<string, string | null>; // villager decoy picks: who seemed suspicious
  killed: string | null;
  votes: Record<string, string>; // voter -> target (final round of voting)
  revoteVotes?: Record<string, string>;
  eliminated: string | null;
}

/* ---------- views sent to screens ---------- */

export interface PublicPlayer {
  id: string;
  name: string;
  alive: boolean;
  connected: boolean;
  /** An AI bot player (public: everyone knows who the bots are). */
  bot?: boolean;
  /** Only set when it is allowed to be public (voted out with reveal on, or game over). */
  role?: Role;
}

export interface HostView {
  kind: "host";
  code: string;
  joinUrl: string;
  phase: Phase;
  round: number;
  serverNow: number;
  endsAt: number | null;
  players: PublicPlayer[];
  settings: Settings;
  canStart: boolean;
  /** Why the game can't start yet, in plain words (null when it can). */
  startBlocker: string | null;
  /** The roles this table would get right now. */
  plannedRoles: { mafia: number; doctor: number; detective: number; villager: number };
  /** Night/reveal/vote progress as a bare count: never who. */
  progress: { done: number; total: number } | null;
  narration: string | null;
  dawn: { killed: string | null } | null;
  voteResult: VoteResult | null;
  revoteBetween: string[] | null;
  winner: "mafia" | "village" | null;
  review: RoundRecord[] | null; // only when phase === "over"
  /** What the bots said out loud today (public). */
  chat: PublicChat[];
}

export interface PublicChat {
  id: string;
  name: string;
  text: string;
}

export interface VoteResult {
  eliminated: string | null; // player id
  tally: { id: string; votes: number }[];
  tie: boolean;
  revealedRole: Role | null;
}

export type NightKind = "mafia" | "doctor" | "detective" | "decoy";

export interface Note {
  round: number;
  text: string;
}

export interface PlayerView {
  kind: "player";
  code: string;
  phase: Phase;
  round: number;
  serverNow: number;
  endsAt: number | null;
  me: { id: string; name: string; role: Role | null; alive: boolean; ready: boolean };
  players: PublicPlayer[];
  teammates: string[]; // other mafia names, mafia only
  night: {
    kind: NightKind;
    prompt: string;
    options: { id: string; name: string }[];
    pick: string | null;
    submitted: boolean;
    teamPicks: { name: string; target: string | null }[]; // mafia only, empty otherwise
  } | null;
  /** Private notes, read with press-and-hold. Every role gets one so phones look alike. */
  notes: Note[];
  dawn: { killed: string | null } | null;
  vote: {
    options: { id: string; name: string }[];
    pick: string | null;
    submitted: boolean;
    done: number;
    total: number;
  } | null;
  voteResult: VoteResult | null;
  revoteBetween: string[] | null;
  narration: string | null;
  winner: "mafia" | "village" | null;
  /** Everyone's roles: dead players (if allowed) and everyone at game over. */
  allRoles: { name: string; role: Role }[] | null;
  chat: PublicChat[];
}

/* ---------- socket messages ---------- */

export interface ClientToServer {
  "host:create": (
    p: { accessToken?: string },
    ack: (r: { ok: true; code: string; hostToken: string } | { ok: false; error: "signin" }) => void
  ) => void;
  "host:resume": (p: { code: string; hostToken: string }, ack: (r: { ok: boolean }) => void) => void;
  "host:settings": (p: Partial<Settings>) => void;
  "host:start": () => void;
  "host:advance": () => void;
  "host:kick": (p: { playerId: string }) => void;
  "host:again": () => void;
  "host:addBot": () => void;
  "player:join": (
    p: { code: string; name: string; token?: string },
    ack: (r: { ok: true; token: string } | { ok: false; error: string }) => void
  ) => void;
  "player:resume": (p: { code: string; token: string }, ack: (r: { ok: boolean; error?: string }) => void) => void;
  "player:ready": () => void;
  "player:night": (p: { targetId: string }) => void;
  "player:vote": (p: { targetId: string }) => void;
}

export interface ServerToClient {
  state: (v: HostView | PlayerView) => void;
  kicked: () => void;
}
