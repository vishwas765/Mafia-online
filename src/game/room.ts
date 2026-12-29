/**
 * One game room: all rules and state live here, on the server.
 * Phones and the host screen only ever receive views built by hostView() / playerView().
 */
import { bots, faceIndex } from "./portraits";
import { botVoiceEnabled, pickResponder, replyTo, speak, speakable, transcribe, type Clip } from "./bot-voice";
import { BOT_NAMES, botLine, chooseNight, chooseVote, type ChatLine, type Personality } from "./bots";
import { dealRoles, minPlayersFor, roleCounts } from "./roles";
import {
  DEFAULT_SETTINGS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  type HostControls,
  type HostView,
  type Note,
  type Phase,
  type PlayerView,
  type PublicEvent,
  type PublicPlayer,
  type Role,
  type RoundRecord,
  type Settings,
  type VoiceRules,
  type VoteResult,
} from "./types";

export interface Player {
  portrait?: number;
  id: string;
  token: string;
  name: string;
  role: Role | null;
  alive: boolean;
  connected: boolean;
  ready: boolean; // has seen their role
  bot?: { personality: Personality };
}

type Winner = "mafia" | "village" | null;

const id = () => crypto.randomUUID().slice(0, 8);
const token = () => crypto.randomUUID() + crypto.randomUUID();

export class Room {
  code: string;
  hostToken = token();
  players: Player[] = [];
  phase: Phase = "lobby";
  round = 0;
  settings: Settings = { ...DEFAULT_SETTINGS };
  endsAt: number | null = null;
  narration: string | null = null;
  lastActivity = Date.now();
  /** The seat of the person who made the room, when they play too. Host controls follow this seat. */
  hostPlayerId: string | null = null;
  /** Who is in the voice room. epoch changes each time they (re)join, so peers reconnect. */
  voice = new Map<string, { epoch: number; muted: boolean }>();
  /** Host moderation: players the host muted one by one, and "Mute everyone" (never the host). */
  hostMuted = new Set<string>();
  voiceMuteAll = false;
  private voiceEpoch = 0;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private nightPicks = new Map<string, string>(); // playerId -> targetId
  private votes = new Map<string, string>();
  private doctorSelfSaveUsed = false;
  private revoteBetween: string[] | null = null;
  private dawn: { killed: string | null } | null = null;
  private voteResult: VoteResult | null = null;
  private revealed = new Set<string>(); // ids whose role is public
  private notes = new Map<string, Note[]>();
  private records: RoundRecord[] = [];
  private matchId?: string;
  private winner: Winner = null;
  private pendingWinner: Winner = null;
  readonly publicLog: PublicEvent[] = [];
  /** What bots have said out loud (public). */
  chat: ChatLine[] = [];
  private checks = new Map<string, { round: number; target: string; isMafia: boolean }[]>();
  private botTimers: ReturnType<typeof setTimeout>[] = [];
  /** What players said in the voice room, as the bots heard it (public: everyone in voice heard it too). */
  heard: { name: string; text: string; round: number; at: number }[] = [];
  /** The language the table was last heard speaking, for bots' own day lines. */
  private tableLang = "en-IN";
  /** Turn-taking: one bot talks at a time, and not over a fresh human sentence. */
  private botTalkUntil = 0;
  private botQueue: Promise<void> = Promise.resolve();
  private botLastSpoke = new Map<string, number>();
  private matchNo = 0;
  private get botMoment() {
    return `${this.matchNo}:${this.phase}:${this.round}`;
  }
  private lastHeardAt = new Map<string, number>();
  /** Set by the server: play this bot's clip to everyone allowed to hear it. */
  onBotSay: ((botId: string, text: string, clip: Clip) => void) | null = null;

  constructor(
    code: string,
    private onChange: () => void,
    private onPublicEvent: (e: PublicEvent) => void
  ) {
    this.code = code;
  }

  /* ---------------- helpers ---------------- */

  private touch() {
    this.lastActivity = Date.now();
    this.onChange();
  }
  private emit(e: PublicEvent) {
    this.publicLog.push(e);
    this.onPublicEvent(e);
  }
  private schedule(seconds: number, fn: () => void) {
    this.clearTimer();
    this.endsAt = Date.now() + seconds * 1000;
    this.timer = setTimeout(fn, seconds * 1000);
  }
  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.endsAt = null;
  }
  get alive() {
    return this.players.filter((p) => p.alive);
  }
  byId(pid: string) {
    return this.players.find((p) => p.id === pid);
  }
  byToken(t: string) {
    return this.players.find((p) => p.token === t);
  }
  private name(pid: string | null | undefined) {
    return pid ? this.byId(pid)?.name ?? "someone" : null;
  }
  private addNote(pid: string, text: string) {
    const list = this.notes.get(pid) ?? [];
    list.push({ round: this.round, text });
    this.notes.set(pid, list);
  }
  private get record(): RoundRecord {
    let r = this.records.find((x) => x.round === this.round);
    if (!r) {
      r = {
        round: this.round,
        mafiaPicks: {},
        mafiaTarget: null,
        doctorSave: null,
        detectiveCheck: null,
        suspicions: {},
        killed: null,
        votes: {},
        eliminated: null,
      };
      this.records.push(r);
    }
    return r;
  }

  /* ---------------- what bots may read (each limited to that seat's own knowledge) ---------------- */

  checksBy(pid: string) {
    return this.checks.get(pid) ?? [];
  }
  notesFor(pid: string) {
    return this.notes.get(pid) ?? [];
  }
  /** A role everyone is allowed to know: revealed on elimination, or the game is over. */
  publicRoleOf(pid: string): Role | null {
    const p = this.byId(pid);
    if (!p?.role) return null;
    return this.phase === "over" || this.revealed.has(pid) ? p.role : null;
  }
  /** The night picks of a mafia player's teammates (mafia phones see these too). */
  teamPicksFor(pid: string) {
    const me = this.byId(pid);
    if (me?.role !== "mafia") return [];
    return this.alive.filter((x) => x.role === "mafia" && x.id !== pid).map((x) => this.nightPicks.get(x.id) ?? null);
  }

  /* ---------------- bot timing ---------------- */

  private clearBots() {
    this.botTimers.forEach(clearTimeout);
    this.botTimers = [];
  }
  /** Run fn after a delay, only if the game is still in the same phase and round. */
  private botAfter(ms: number, fn: () => void) {
    const phase = this.phase, round = this.round;
    this.botTimers.push(
      setTimeout(() => {
        if (this.phase === phase && this.round === round) fn();
      }, ms)
    );
  }
  private get bots() {
    return this.players.filter((p) => p.bot);
  }
  private between(lo: number, hi: number) {
    return Math.round((lo + Math.random() * (hi - lo)) * 1000);
  }

  /* ---------------- lobby ---------------- */

  join(rawName: string, asHost = false, portrait?: number): { ok: true; player: Player } | { ok: false; error: string } {
    const name = rawName.replace(/\s+/g, " ").trim().slice(0, 16);
    if (!name) return { ok: false, error: "Please enter a name." };
    if (this.phase !== "lobby") return { ok: false, error: "This game has already started." };
    if (this.players.length >= MAX_PLAYERS) return { ok: false, error: `This room is full (${MAX_PLAYERS} players).` };
    if (this.players.some((p) => p.name.toLowerCase() === name.toLowerCase()))
      return { ok: false, error: "Someone already has that name. Try another." };
    const player: Player = { id: id(), token: token(), name, portrait: faceIndex(portrait), role: null, alive: true, connected: true, ready: false };
    this.players.push(player);
    if (asHost) this.hostPlayerId = player.id;
    this.touch();
    return { ok: true, player };
  }

  addBot(): Player | null {
    if (this.phase !== "lobby" || this.players.length >= MAX_PLAYERS) return null;
    const used = new Set(this.players.map((p) => p.name.toLowerCase()));
    const name = BOT_NAMES.find((n) => !used.has(n.toLowerCase())) ?? `Bot ${this.players.length + 1}`;
    const personalities: Personality[] = ["bold", "quiet", "friendly"];
    const bot: Player = {
      portrait: bots.findIndex((_,i) => !this.bots.some(b => b.portrait === i)),
      id: id(),
      token: token(),
      name,
      role: null,
      alive: true,
      connected: true,
      ready: false,
      bot: { personality: personalities[this.bots.length % 3] },
    };
    this.players.push(bot);
    this.touch();
    return bot;
  }

  kick(pid: string) {
    if (this.phase !== "lobby") return null;
    const p = this.byId(pid);
    if (!p || p.id === this.hostPlayerId) return null; // the host can't remove themselves
    this.players = this.players.filter((x) => x.id !== pid);
    this.voice.delete(pid);
    this.hostMuted.delete(pid);
    this.touch();
    return p;
  }

  setConnected(pid: string, connected: boolean) {
    const p = this.byId(pid);
    if (p && p.connected !== connected) {
      p.connected = connected;
      this.touch();
    }
  }

  updateSettings(s: Partial<Settings>) {
    if (this.phase !== "lobby" && this.phase !== "over") return;
    const n = (v: unknown, lo: number, hi: number, d: number) =>
      typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d;
    const cur = this.settings;
    const m = s.mafiaCount;
    this.settings = {
      mafiaCount: m === "auto" || m === 1 || m === 2 || m === 3 ? m : cur.mafiaCount,
      nightSeconds: n(s.nightSeconds, 15, 180, cur.nightSeconds),
      daySeconds: n(s.daySeconds, 30, 900, cur.daySeconds),
      voteSeconds: n(s.voteSeconds, 15, 180, cur.voteSeconds),
      doctorSelfSave: s.doctorSelfSave === "never" || s.doctorSelfSave === "once" ? s.doctorSelfSave : cur.doctorSelfSave,
      voteTie: s.voteTie === "none" || s.voteTie === "revote" ? s.voteTie : cur.voteTie,
      deadSeeRoles: typeof s.deadSeeRoles === "boolean" ? s.deadSeeRoles : cur.deadSeeRoles,
      revealOnElimination:
        typeof s.revealOnElimination === "boolean" ? s.revealOnElimination : cur.revealOnElimination,
      theme: s.theme === "school" || s.theme === "space" || s.theme === "village" ? s.theme : cur.theme,
      botSkill: s.botSkill === "easy" || s.botSkill === "sharp" ? s.botSkill : cur.botSkill,
    };
    this.touch();
  }

  get startBlocker(): string | null {
    const n = this.players.length;
    if (n < MIN_PLAYERS) return `Waiting for ${MIN_PLAYERS - n} more player${MIN_PLAYERS - n === 1 ? "" : "s"}. The game needs ${MIN_PLAYERS} to ${MAX_PLAYERS}.`;
    if (n > MAX_PLAYERS) return `Too many players. The limit is ${MAX_PLAYERS}.`;
    const mafia = roleCounts(n, this.settings.mafiaCount).mafia;
    if (n < minPlayersFor(mafia))
      return `${mafia} mafia need at least ${minPlayersFor(mafia)} players, so they start as fewer than half. Add players or choose fewer mafia.`;
    return null;
  }

  get canStart() {
    return this.phase === "lobby" && this.startBlocker === null;
  }

  start() {
    if (!this.canStart) return;
    this.matchId = crypto.randomUUID();
    this.forgetBotTalk();
    const roles = dealRoles(this.players.length, this.settings.mafiaCount);
    this.players.forEach((p, i) => {
      p.role = roles[i];
      p.alive = true;
      p.ready = false;
    });
    this.round = 1;
    this.records = [];
    this.notes = new Map();
    this.revealed = new Set();
    this.doctorSelfSaveUsed = false;
    this.winner = this.pendingWinner = null;
    this.dawn = this.voteResult = null;
    this.narration = null;
    this.publicLog.length = 0;
    this.chat = [];
    this.checks = new Map();
    this.phase = "reveal";
    this.clearTimer();
    this.clearBots();
    for (const b of this.bots) this.botAfter(this.between(1.5, 4), () => this.ready(b.id));
    this.emit({ type: "game_started", round: 1, playerCount: this.players.length });
    this.touch();
  }

  ready(pid: string) {
    const p = this.byId(pid);
    if (this.phase !== "reveal" || !p) return;
    p.ready = true;
    if (this.players.every((x) => x.ready)) this.startNight();
    else this.touch();
  }

  /* ---------------- night ---------------- */

  private startNight() {
    this.phase = "night";
    this.nightPicks.clear();
    this.dawn = null;
    this.voteResult = null;
    this.revoteBetween = null;
    this.schedule(this.settings.nightSeconds, () => this.resolveNight());
    this.clearBots();
    const cap = Math.max(4, this.settings.nightSeconds - 3);
    let mafiaAt = this.between(2.5, 5);
    for (const b of this.alive.filter((p) => p.bot)) {
      // bot mafia go one after another, so a later one can agree with an earlier pick
      const at = b.role === "mafia" ? (mafiaAt += this.between(1.5, 3)) : this.between(3, 9);
      this.botAfter(Math.min(at, cap * 1000), () => {
        const t = chooseNight(this, b);
        if (t) this.nightPick(b.id, t);
      });
    }
    this.emit({ type: "night_fell", round: this.round });
    this.touch();
  }

  nightKind(p: Player) {
    if (!p.alive) return null;
    if (p.role === "mafia") return "mafia" as const;
    if (p.role === "doctor") return "doctor" as const;
    if (p.role === "detective") return "detective" as const;
    return "decoy" as const;
  }

  nightOptions(p: Player) {
    const kind = this.nightKind(p);
    if (!kind) return [];
    const others = this.alive.filter((x) => x.id !== p.id);
    if (kind === "mafia") return others.filter((x) => x.role !== "mafia");
    if (kind === "doctor") {
      const self = this.settings.doctorSelfSave === "once" && !this.doctorSelfSaveUsed ? [p] : [];
      return [...self, ...others];
    }
    return others;
  }

  nightPick(pid: string, targetId: string) {
    const p = this.byId(pid);
    if (this.phase !== "night" || !p || !p.alive) return;
    if (!this.nightOptions(p).some((o) => o.id === targetId)) return;
    this.nightPicks.set(pid, targetId);

    const everyone = this.alive.every((x) => this.nightPicks.has(x.id));
    const mafiaPicks = this.alive.filter((x) => x.role === "mafia").map((x) => this.nightPicks.get(x.id));
    const mafiaAgree = mafiaPicks.every((t) => t && t === mafiaPicks[0]);
    // End early only when every phone has acted and the mafia agree; otherwise the timer decides.
    if (everyone && mafiaAgree) this.resolveNight();
    else this.touch();
  }

  private resolveNight() {
    if (this.phase !== "night") return;
    this.clearTimer();
    const rec = this.record;
    const aliveMafia = this.alive.filter((x) => x.role === "mafia");

    // Several mafia: the most-picked target wins; a tie (or no picks) means no kill.
    const tally = new Map<string, number>();
    for (const m of aliveMafia) {
      const t = this.nightPicks.get(m.id);
      rec.mafiaPicks[m.name] = this.name(t) ?? null;
      if (t) tally.set(t, (tally.get(t) ?? 0) + 1);
    }
    let target: string | null = null;
    const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
    if (sorted.length && (sorted.length === 1 || sorted[0][1] > sorted[1][1])) target = sorted[0][0];

    const doctor = this.alive.find((x) => x.role === "doctor");
    const save = doctor ? this.nightPicks.get(doctor.id) ?? null : null;
    if (doctor && save === doctor.id) this.doctorSelfSaveUsed = true;

    const detective = this.alive.find((x) => x.role === "detective");
    const check = detective ? this.nightPicks.get(detective.id) ?? null : null;

    const killed = target && target !== save ? target : null;

    // private notes: every living player gets one, so all phones look the same at dawn
    for (const p of this.alive) {
      const pick = this.nightPicks.get(p.id);
      if (p.role === "mafia") {
        this.addNote(p.id, target ? `Night ${this.round}: your team chose ${this.name(target)}.` : `Night ${this.round}: your team did not agree, so nobody was targeted.`);
      } else if (p.role === "doctor") {
        this.addNote(p.id, pick ? `Night ${this.round}: you protected ${pick === p.id ? "yourself" : this.name(pick)}.` : `Night ${this.round}: you did not protect anyone.`);
      } else if (p.role === "detective") {
        const t = pick ? this.byId(pick) : null;
        this.addNote(p.id, t ? `Night ${this.round}: ${t.name} is ${t.role === "mafia" ? "MAFIA" : "not mafia"}.` : `Night ${this.round}: you did not check anyone.`);
      } else {
        this.addNote(p.id, pick ? `Night ${this.round}: nothing to report. You noted ${this.name(pick)} as suspicious.` : `Night ${this.round}: nothing to report.`);
      }
    }

    rec.mafiaTarget = this.name(target);
    rec.doctorSave = save ? this.name(save) : null;
    if (check) {
      const t = this.byId(check)!;
      rec.detectiveCheck = { target: t.name, isMafia: t.role === "mafia" };
      const list = this.checks.get(detective!.id) ?? [];
      list.push({ round: this.round, target: t.id, isMafia: t.role === "mafia" });
      this.checks.set(detective!.id, list);
    }
    for (const p of this.alive.filter((x) => x.role === "villager")) rec.suspicions[p.name] = this.name(this.nightPicks.get(p.id));

    if (killed) {
      const k = this.byId(killed)!;
      k.alive = false;
      if (this.settings.revealOnElimination) this.revealed.add(k.id);
      rec.killed = k.name;
    }
    this.dawn = { killed };
    this.phase = "dawn";
    this.pendingWinner = this.checkWin();
    this.emit({ type: "dawn", round: this.round, killed: this.name(killed) });
    this.touch();
  }

  /* ---------------- day and vote ---------------- */

  private startDay() {
    this.phase = "day";
    this.schedule(this.settings.daySeconds, () => this.startVote());
    this.clearBots();
    const talkWindow = Math.max(6, Math.min(40, this.settings.daySeconds * 0.5));
    for (const b of this.alive.filter((p) => p.bot)) {
      const times = b.bot?.personality === "bold" ? 2 : 1;
      for (let i = 0; i < times; i++) {
        this.botAfter(this.between(2 + i * talkWindow * 0.5, talkWindow * (i + 1) * (times === 2 ? 0.5 : 1)), async () => {
          const round = this.round;
          const line = await botLine(this, b);
          if (this.round !== round || !b.alive || (this.phase !== "day" && this.phase !== "vote")) return;
          this.chat.push({ id: id(), botId: b.id, name: b.name, round, ...line });
          this.touch();
          this.botSays(b, line.text, this.tableLang);
        });
      }
    }
    this.touch();
  }

  private startVote() {
    this.phase = "vote";
    this.votes.clear();
    this.schedule(this.settings.voteSeconds, () => this.resolveVote());
    this.clearBots();
    const cap = Math.max(3, this.settings.voteSeconds - 2);
    for (const b of this.alive.filter((p) => p.bot)) {
      const [lo, hi] = b.bot?.personality === "bold" ? [1.5, 4] : b.bot?.personality === "quiet" ? [5, 10] : [3, 7];
      this.botAfter(Math.min(this.between(lo, hi), cap * 1000), () => {
        const t = chooseVote(this, b);
        if (t) this.vote(b.id, t);
      });
    }
    this.touch();
  }

  voteOptions(p: Player) {
    if (!p.alive) return [];
    const pool = this.revoteBetween ? this.alive.filter((x) => this.revoteBetween!.includes(x.id)) : this.alive;
    return pool.filter((x) => x.id !== p.id);
  }

  vote(pid: string, targetId: string) {
    const p = this.byId(pid);
    if (this.phase !== "vote" || !p || !p.alive) return;
    if (!this.voteOptions(p).some((o) => o.id === targetId)) return;
    this.votes.set(pid, targetId);
    if (this.alive.every((x) => this.votes.has(x.id) || this.voteOptions(x).length === 0)) this.resolveVote();
    else this.touch();
  }

  private resolveVote() {
    if (this.phase !== "vote") return;
    this.clearTimer();
    const rec = this.record;
    const record: Record<string, string> = {};
    const tally = new Map<string, number>();
    for (const [voter, target] of this.votes) {
      record[this.name(voter)!] = this.name(target)!;
      tally.set(target, (tally.get(target) ?? 0) + 1);
    }
    if (this.revoteBetween) rec.revoteVotes = record;
    else rec.votes = record;

    const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
    const top = sorted[0]?.[1] ?? 0;
    const leaders = sorted.filter(([, v]) => v === top).map(([k]) => k);
    const tie = leaders.length > 1;

    if (tie && this.settings.voteTie === "revote" && !this.revoteBetween) {
      this.revoteBetween = leaders;
      this.emit({ type: "revote", round: this.round, between: leaders.map((l) => this.name(l)!) });
      this.startVote();
      return;
    }

    const eliminated = !tie && leaders.length === 1 ? leaders[0] : null;
    let revealedRole: Role | null = null;
    if (eliminated) {
      const e = this.byId(eliminated)!;
      e.alive = false;
      rec.eliminated = e.name;
      if (this.settings.revealOnElimination) {
        this.revealed.add(e.id);
        revealedRole = e.role;
      }
    }
    this.voteResult = {
      eliminated,
      tie,
      revealedRole,
      tally: this.players
        .filter((p) => tally.has(p.id))
        .map((p) => ({ id: p.id, votes: tally.get(p.id)! }))
        .sort((a, b) => b.votes - a.votes),
    };
    this.revoteBetween = null;
    this.phase = "result";
    this.pendingWinner = this.checkWin();
    this.emit({ type: "vote_result", round: this.round, eliminated: this.name(eliminated), tie, revealedRole });
    this.touch();
  }

  private checkWin(): Winner {
    const mafia = this.alive.filter((p) => p.role === "mafia").length;
    const others = this.alive.length - mafia;
    if (mafia === 0) return "village";
    if (mafia >= others) return "mafia";
    return null;
  }

  private finish(w: "mafia" | "village") {
    this.clearTimer();
    this.clearBots();
    this.winner = w;
    this.phase = "over";
    this.emit({ type: "game_over", winner: w });
    this.touch();
  }

  /** The host's one big button. What it does depends on the phase. */
  advance() {
    switch (this.phase) {
      case "reveal":
        return this.startNight(); // host can start the night if someone is slow
      case "dawn":
        return this.pendingWinner ? this.finish(this.pendingWinner) : this.startDay();
      case "day":
        return this.startVote();
      case "vote":
        return this.resolveVote();
      case "result":
        if (this.pendingWinner) return this.finish(this.pendingWinner);
        this.round += 1;
        return this.startNight();
    }
  }

  playAgain() {
    if (this.phase !== "over") return;
    this.clearTimer();
    this.clearBots();
    this.chat = [];
    this.forgetBotTalk();
    this.phase = "lobby";
    this.round = 0;
    // people who left drop off; the host's own seat always stays
    this.players = this.players.filter((p) => p.connected || p.id === this.hostPlayerId);
    for (const pid of [...this.voice.keys()]) if (!this.byId(pid)) this.voice.delete(pid);
    this.players.forEach((p) => {
      p.role = null;
      p.alive = true;
      p.ready = false;
    });
    this.winner = this.pendingWinner = null;
    this.dawn = this.voteResult = null;
    this.narration = null;
    this.touch();
  }

  destroy() {
    this.clearTimer();
    this.clearBots();
  }

  /* ---------------- talking bots (bot-voice.ts) ---------------- */

  /** A new match: bots forget what was said, and nothing queued from before may still play. */
  private forgetBotTalk() {
    this.matchNo++;
    this.heard = [];
    this.botLastSpoke.clear();
    this.lastHeardAt.clear();
    this.botTalkUntil = 0;
  }

  /** Bots sit in the voice room whenever a person is in it and speech is set up. */
  botsInVoice() {
    return botVoiceEnabled() && this.bots.length > 0 && [...this.voice.keys()].some((id) => !this.byId(id)?.bot);
  }
  /** Phases where bots talk out loud. At night and during the card reveal they stay quiet. */
  private botsMayTalk() {
    return ["lobby", "dawn", "day", "vote", "result", "over"].includes(this.phase);
  }
  /** May this bot's voice reach this listener? (A bot's voice is public while it is alive.) */
  botHeardBy(botId: string, listenerId: string) {
    const b = this.byId(botId), l = this.byId(listenerId);
    if (!b?.bot || !l || l.bot || !this.voice.has(l.id)) return false;
    if (this.isHostMuted(b.id)) return false;
    if (this.phase === "lobby" || this.phase === "over") return true;
    return b.alive;
  }

  /** A player finished a sentence in the voice room: bots hear it, and one may answer. */
  async hearUtterance(pid: string, audio: Buffer, mime: string) {
    const p = this.byId(pid);
    const v = this.voice.get(pid);
    if (!p || p.bot || !v || v.muted || this.isHostMuted(pid) || !this.botsInVoice() || !this.botsMayTalk()) return;
    if (this.phase !== "lobby" && this.phase !== "over" && !p.alive) return; // bots don't hear players who are out
    const now = Date.now();
    if (now - (this.lastHeardAt.get(pid) ?? 0) < 1500) return; // at most one sentence every 1.5 s per person
    this.lastHeardAt.set(pid, now);
    const heardAt = this.botMoment;
    const heard = await transcribe(audio, mime);
    if (!heard || heard.text.length < 2) return;
    const lang = speakable(heard.lang);
    this.tableLang = lang;
    const moment = this.botMoment;
    if (moment !== heardAt) return; // the phase moved on while we were transcribing
    const round = this.round;
    this.heard.push({ name: p.name, text: heard.text.slice(0, 300), round, at: Date.now() });
    if (this.heard.length > 40) this.heard.shift();
    const eligible = this.bots.filter((b) => (b.alive || this.phase === "lobby" || this.phase === "over") && !this.isHostMuted(b.id));
    const bot = pickResponder(this, heard.text, eligible, this.botLastSpoke);
    if (!bot) return;
    this.botLastSpoke.set(bot.id, Date.now()); // claim the turn now, so two sentences don't pick the same bot twice
    const line = await replyTo(this, bot, p.name, heard.text, lang);
    if (!line || this.botMoment !== moment || !this.botsMayTalk()) return;
    this.botSays(bot, line, lang, moment);
  }

  /** Queue a bot's line: synthesised now, played when nobody else (bot) is talking. */
  private botSays(bot: Player, text: string, lang: string, moment = this.botMoment) {
    if (!this.botsInVoice() || !this.botsMayTalk() || moment !== this.botMoment) return;
    const clip = speak(bot, text, lang);
    // checked again right before it plays: a line made for the discussion never plays in the vote or at night
    const stillNow = () => moment === this.botMoment && this.botsMayTalk() && !!this.onBotSay && !this.isHostMuted(bot.id) && (bot.alive || this.phase === "lobby" || this.phase === "over");
    this.botQueue = this.botQueue.then(async () => {
      const wav = await clip;
      if (!wav || !stillNow()) return;
      const wait = this.botTalkUntil - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (!stillNow()) return;
      if (wait > 4000 && Date.now() - (this.botLastSpoke.get(bot.id) ?? 0) > 20000) return; // stale by now
      this.botTalkUntil = Date.now() + wav.seconds * 1000 + 450;
      this.botLastSpoke.set(bot.id, Date.now());
      this.onBotSay!(bot.id, text, wav);
    }).catch(() => {});
  }

  /* ---------------- voice room ---------------- */

  voiceJoin(pid: string) {
    const p = this.byId(pid);
    if (!p || p.bot) return null;
    const v = { epoch: ++this.voiceEpoch, muted: this.voice.get(pid)?.muted ?? false };
    this.voice.set(pid, v);
    this.touch();
    return v.epoch;
  }
  voiceLeave(pid: string) {
    if (this.voice.delete(pid)) this.touch();
  }
  voiceMute(pid: string, muted: boolean) {
    const v = this.voice.get(pid);
    if (v && v.muted !== muted) {
      v.muted = muted;
      this.touch();
    }
  }

  /** Is this player silenced by the host? The host is never silenced. */
  isHostMuted(pid: string) {
    if (pid === this.hostPlayerId) return false;
    return this.voiceMuteAll || this.hostMuted.has(pid);
  }
  hostMute(pid: string, muted: boolean) {
    const p = this.byId(pid);
    if (!p || pid === this.hostPlayerId) return; // bots can be muted too: a muted bot stops talking
    if (muted) this.hostMuted.add(pid);
    else this.hostMuted.delete(pid);
    this.touch();
  }
  /** Lifting "Mute everyone" keeps the players the host muted one by one. */
  hostMuteAll(muted: boolean) {
    this.voiceMuteAll = muted;
    this.touch();
  }

  /**
   * Can a's voice reach b right now? The game decides, not the phones. Voice is public and
   * continuous (request 04): the same rules day and night, so nothing reconnects at a phase change.
   * Lobby and game over: everyone. Otherwise the living are heard by all, players who are out only
   * reach each other, and anyone the host muted is heard by nobody.
   */
  canHear(aId: string, bId: string) {
    if (aId === bId) return false;
    const a = this.byId(aId), b = this.byId(bId);
    if (!a || !b || a.bot || b.bot) return false;
    if (this.isHostMuted(aId)) return false;
    if (this.phase === "lobby" || this.phase === "over") return true;
    if (!a.alive) return !b.alive;
    return true;
  }

  voiceRules(pid: string): VoiceRules {
    const me = this.byId(pid);
    const links: VoiceRules["links"] = {};
    for (const [other] of this.voice) {
      if (other === pid) continue;
      links[other] = { send: this.canHear(pid, other), recv: this.canHear(other, pid) };
    }
    const canTalk = this.players.some((x) => this.canHear(pid, x.id));
    // the wording only depends on public facts (phase, alive), so every phone reads the same at night
    // the wording only depends on public facts (phase, alive), never on a role
    let note = "Voice is public: everyone at the table hears you, day and night.";
    if (me && !me.alive && this.phase !== "lobby" && this.phase !== "over")
      note = "You're out. Only other players who are out can hear you.";
    else if (this.phase === "night") note = "Night. Voice stays on and is public: the whole table hears you.";
    const hostMuted = this.isHostMuted(pid);
    if (hostMuted) note = "Muted by the host. You can still listen.";
    const botsListen = botVoiceEnabled() && this.bots.length > 0;
    return { links, note, canTalk, hostMuted, ...(botsListen ? { botsListen } : {}) };
  }

  /* ---------------- views ---------------- */

  hostControls(joinUrl: string): HostControls {
    return {
      joinUrl,
      settings: this.settings,
      canStart: this.canStart,
      startBlocker: this.phase === "lobby" ? this.startBlocker : null,
      plannedRoles: roleCounts(Math.max(this.players.length, MIN_PLAYERS), this.settings.mafiaCount),
      progress: this.progress(),
      voiceMuteAll: this.voiceMuteAll,
    };
  }

  private publicPlayers(showAll: boolean): PublicPlayer[] {
    return this.players.map((p) => ({
      id: p.id,
      name: p.name,
      alive: p.alive,
      connected: p.connected,
      portrait: p.portrait,
      ...(p.bot ? { bot: true } : {}),
      ...((showAll || this.revealed.has(p.id)) && p.role ? { role: p.role } : {}),
      ...(p.id === this.hostPlayerId ? { host: true } : {}),
      ...(this.voice.has(p.id)
        ? { voice: { ...this.voice.get(p.id)!, hostMuted: this.isHostMuted(p.id) } }
        : p.bot && p.alive && this.botsInVoice()
          ? { voice: { epoch: 0, muted: false, hostMuted: this.isHostMuted(p.id) } }
          : {}),
    }));
  }

  private publicChat() {
    if (!["day", "vote", "result"].includes(this.phase)) return [];
    return this.chat.filter((l) => l.round === this.round).map((l) => ({ id: l.id, name: l.name, text: l.text }));
  }

  private progress() {
    if (this.phase === "reveal") return { done: this.players.filter((p) => p.ready).length, total: this.players.length };
    if (this.phase === "night") return { done: this.alive.filter((p) => this.nightPicks.has(p.id)).length, total: this.alive.length };
    if (this.phase === "vote") return { done: this.votes.size, total: this.alive.length };
    return null;
  }

  hostView(joinUrl: string): HostView {
    const over = this.phase === "over";
    return {
      kind: "host",
      code: this.code,
      joinUrl,
      phase: this.phase,
      round: this.round,
      serverNow: Date.now(),
      endsAt: this.endsAt,
      players: this.publicPlayers(over),
      settings: this.settings,
      voiceMuteAll: this.voiceMuteAll,
      canStart: this.canStart,
      startBlocker: this.phase === "lobby" ? this.startBlocker : null,
      plannedRoles: roleCounts(Math.max(this.players.length, MIN_PLAYERS), this.settings.mafiaCount),
      progress: this.progress(),
      narration: this.narration,
      dawn: this.phase === "dawn" ? this.dawn : null,
      voteResult: this.phase === "result" ? this.voteResult : null,
      revoteBetween: this.revoteBetween ? this.revoteBetween.map((x) => this.name(x)!) : null,
      winner: this.winner,
      review: over ? this.records : null,
      chat: this.publicChat(),
    };
  }

  playerView(pid: string, joinUrl = ""): PlayerView | null {
    const p = this.byId(pid);
    if (!p) return null;
    const over = this.phase === "over";
    const seeAll = over || (!p.alive && this.settings.deadSeeRoles && this.phase !== "lobby");
    const kind = this.nightKind(p);
    const prompts = {
      mafia: "Choose who your team eliminates",
      doctor: "Choose someone to save",
      detective: "Choose someone to check",
      decoy: "Who seems most suspicious?",
    } as const;
    const progress = this.progress();

    return {
      kind: "player",
      ...(over ? { matchId: this.matchId } : {}),
      code: this.code,
      phase: this.phase,
      round: this.round,
      serverNow: Date.now(),
      endsAt: this.endsAt,
      me: { id: p.id, name: p.name, role: p.role, alive: p.alive, ready: p.ready },
      players: this.publicPlayers(seeAll),
      teammates:
        p.role === "mafia" ? this.players.filter((x) => x.role === "mafia" && x.id !== p.id).map((x) => x.name) : [],
      night:
        this.phase === "night" && kind
          ? {
              kind,
              prompt: prompts[kind],
              options: this.nightOptions(p).map((o) => ({ id: o.id, name: o.id === p.id ? `${o.name} (you)` : o.name })),
              pick: this.nightPicks.get(p.id) ?? null,
              submitted: this.nightPicks.has(p.id),
              teamPicks:
                kind === "mafia"
                  ? this.alive
                      .filter((x) => x.role === "mafia" && x.id !== p.id)
                      .map((x) => ({ name: x.name, target: this.name(this.nightPicks.get(x.id)) }))
                  : [],
            }
          : null,
      notes: this.notes.get(p.id) ?? [],
      dawn: this.phase === "dawn" ? this.dawn : null,
      vote:
        this.phase === "vote"
          ? {
              options: this.voteOptions(p).map((o) => ({ id: o.id, name: o.name })),
              pick: this.votes.get(p.id) ?? null,
              submitted: this.votes.has(p.id),
              done: progress?.done ?? 0,
              total: progress?.total ?? 0,
            }
          : null,
      voteResult: this.phase === "result" ? this.voteResult : null,
      revoteBetween: this.revoteBetween ? this.revoteBetween.map((x) => this.name(x)!) : null,
      narration: this.narration,
      winner: this.winner,
      allRoles: seeAll ? this.players.filter((x) => x.role).map((x) => ({ name: x.name, role: x.role! })) : null,
      chat: this.publicChat(),
      host: pid === this.hostPlayerId ? this.hostControls(joinUrl) : null,
      voice: this.voiceRules(pid),
    };
  }
}
