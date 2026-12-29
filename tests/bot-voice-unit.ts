// Talking-bot rules without a browser. Needs tests/fake-voice-api.mjs running on :3999.
process.env.SARVAM_API_KEY = "test-sarvam";
process.env.SARVAM_BASE_URL = "http://127.0.0.1:3999";
delete process.env.ELEVENLABS_API_KEY;
let fails = 0;
const ok = (c: unknown, m: string) => { console.log(c ? "ok  " : "FAIL", m); if (!c) fails++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function main() {
const { Room } = await import("../src/game/room"); // after the env is set
const said: string[] = [];
const fresh = () => {
  const r = new Room("TEST", () => {}, () => {});
  r.onBotSay = (_id, text) => said.push(text);
  const a = r.join("Ana", false);
  const pid = a.ok ? a.player.id : "";
  r.join("Ben", false); r.join("Cal", false);
  const byte = r.addBot()!;
  r.voiceJoin(pid);
  return { r, pid, byte, priv: r as unknown as { botSays(b: unknown, t: string, l: string): void; heard: unknown[]; phase: string; endGameNow?: () => void } };
};
{
  const { r, pid } = fresh();
  ok(r.botsInVoice(), "bots are in voice once a person is");
  ok(r.voiceRules(pid).botsListen === true, "phones are told the bots listen (privacy notice)");
  r.destroy();
}
{
  // a line queued in the lobby, then the game starts before it can play: it must not play
  const { r, byte, priv } = fresh();
  priv.botSays(byte, "lobby line", "en-IN");
  r.start();
  await sleep(1500);
  ok(!said.includes("lobby line"), "a line made in the lobby never plays after the game starts");
  r.destroy();
}
{
  const { r, byte, priv } = fresh();
  priv.botSays(byte, "hello table", "en-IN");
  await sleep(1500);
  ok(said.includes("hello table"), "a line plays when the moment is unchanged");
  r.destroy();
}
{
  // history is cleared between matches
  const { r, priv } = fresh();
  priv.heard.push({ name: "Ana", text: "old match talk", round: 1, at: Date.now() });
  r.start();
  ok(priv.heard.length === 0, "what the bots heard is cleared when a new match starts");
  // force the end of the match, then play again
  (r as unknown as { phase: string }).phase = "over";
  priv.heard.push({ name: "Ana", text: "old", round: 1, at: Date.now() });
  r.playAgain();
  ok(priv.heard.length === 0 && r.phase === "lobby", "and again on play again");
  r.destroy();
}
{
  const { r, byte, priv } = fresh();
  priv.botSays(byte, "muted line", "en-IN");
  r.hostMute(byte.id, true);
  await sleep(1500);
  ok(!said.includes("muted line"), "a bot the host muted does not speak");
  r.destroy();
}

console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);
}
void main();
