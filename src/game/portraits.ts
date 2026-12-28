export const cast = ["Dev","Mira","Atlas","Ruby","Veer","Nova","Ash","Iris","Frost","Knox","Kira","Echo","Jade","Rook","Violet","Ace"];
export const bots = ["fox","owl","crown","visor","radio","mantis","lynx","scope","raven","bull","diver","pixel","fin","panda","brass","jackal"];
export function faceIndex(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < cast.length ? value : 0;
}
export type Face = { portrait?: number; bot?: boolean };
export function portraitUrl(p: Face) {
  const i = faceIndex(p.portrait);
  return p.bot ? "/bots/bot-" + bots[i] + ".webp" : "/portraits/" + i + ".webp";
}
