import type { Role } from "./types";

export const ROLE_INFO: Record<Role, { name: string; team: "Mafia" | "Village"; ability: string; goal: string }> = {
  mafia: {
    name: "Mafia",
    team: "Mafia",
    ability: "Each night, choose someone to eliminate with your team.",
    goal: "Win when the mafia equal or outnumber everyone else.",
  },
  doctor: {
    name: "Doctor",
    team: "Village",
    ability: "Each night, choose one person to save.",
    goal: "Help the village vote out every mafia member.",
  },
  detective: {
    name: "Detective",
    team: "Village",
    ability: "Each night, check one person to learn if they are mafia.",
    goal: "Help the village vote out every mafia member.",
  },
  villager: {
    name: "Villager",
    team: "Village",
    ability: "No night power. Your voice and your vote are your power.",
    goal: "Find the mafia and vote them out.",
  },
};

/** Suggested mafia by player count: 4-5 → 1; 6-8 → 2; 9 and up → 3. */
export function autoMafia(n: number) {
  return n >= 9 ? 3 : n >= 6 ? 2 : 1;
}

/** The smallest table a mafia count is fair for: the mafia must start as fewer than half. */
export function minPlayersFor(mafia: number) {
  return Math.max(4, mafia * 2 + 1);
}

/** Roles for n players: the chosen (or automatic) mafia, 1 doctor, a detective from 6 players, the rest villagers. */
export function roleCounts(n: number, mafiaChoice: "auto" | 1 | 2 | 3 = "auto"): Record<Role, number> {
  const mafia = mafiaChoice === "auto" ? autoMafia(n) : mafiaChoice;
  const detective = n >= 6 ? 1 : 0;
  const doctor = 1;
  return { mafia, doctor, detective, villager: n - mafia - doctor - detective };
}

/** Fisher-Yates with crypto randomness, so roles can't be predicted from join order. */
export function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const j = buf[0] % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function dealRoles(n: number, mafiaChoice: "auto" | 1 | 2 | 3 = "auto"): Role[] {
  const c = roleCounts(n, mafiaChoice);
  const roles: Role[] = [];
  (Object.keys(c) as Role[]).forEach((r) => {
    for (let i = 0; i < c[r]; i++) roles.push(r);
  });
  return shuffle(roles);
}
