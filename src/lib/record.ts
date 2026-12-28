export type RecordCard = { wins: number; losses: number; recent: string[] };
export function recordCard(value: unknown): RecordCard {
  const r = value as Partial<RecordCard> | null;
  const count = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) && x > 0 ? x : 0;
  return { wins: count(r?.wins), losses: count(r?.losses),
    recent: Array.isArray(r?.recent) ? r.recent.filter(x => typeof x === "string" && /^[WL][a-f0-9-]{36}$/.test(x)).slice(0,12) : [] };
}
// Small personal history in Supabase user metadata. Never use as an authority for rewards or rankings.
export function resultCard(value: unknown, id: string, won: boolean) {
  const r = recordCard(value);
  if (r.recent.some(x => x.slice(1) === id)) return null;
  return { wins: r.wins + Number(won), losses: r.losses + Number(!won),
    recent: [(won ? "W" : "L") + id, ...r.recent].slice(0,12) };
}
