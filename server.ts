/**
 * Mafia Online server: Next.js pages + Socket.IO game state on one port.
 *   npm run dev      development (hot reload)
 *   npm run build && npm start   production
 * Phones join over Wi-Fi at http://<this laptop's address>:3000. Set PUBLIC_URL when hosting online.
 */
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import next from "next";
import { Server } from "socket.io";
import { attachGame } from "./src/game/server";

const dev = !process.argv.includes("--prod");
const port = Number(process.env.PORT) || 3000;

function lanAddress() {
  const candidates: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === "IPv4" && !a.internal) candidates.push(a.address);
    }
  }
  // prefer ordinary home/school/hotspot ranges over VPN or virtual adapters
  const score = (ip: string) =>
    ip.startsWith("192.168.") ? 0 : ip.startsWith("10.") ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3;
  candidates.sort((a, b) => score(a) - score(b));
  return candidates[0] ?? "localhost";
}

const joinBase = () => (process.env.PUBLIC_URL || `http://${lanAddress()}:${port}`).replace(/\/$/, "");

const app = next({ dev, hostname: "0.0.0.0", port });
let handle: ReturnType<typeof app.getRequestHandler> | null = null;

/** Shown for the few seconds the server needs after waking up, instead of a 502 from the host. */
const WAKING = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="2"><title>Mafia Online</title>
<style>html,body{height:100%;margin:0;background:#0e0d0c;color:#efe7d8;font:18px/1.5 system-ui,sans-serif}
main{height:100%;display:grid;place-items:center;text-align:center}h1{font:600 2.2rem Georgia,serif;margin:0 0 .5rem}
p{color:#b5ab9b;margin:0}i{display:inline-block;width:.5em;height:.5em;border-radius:50%;background:#c9a45c;margin:0 .15em;animation:b 1s infinite}
i:nth-child(2){animation-delay:.15s}i:nth-child(3){animation-delay:.3s}@keyframes b{50%{opacity:.25}}
@media (prefers-reduced-motion:reduce){i{animation:none}}</style></head>
<body><main><div><h1>Mafia Online</h1><p>The table is waking up <i></i><i></i><i></i></p></div></main></body></html>`;

// Open the port first, so the host can reach us at once; the pages follow as soon as Next is ready.
const httpServer = createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" });
    return res.end(handle ? "ok" : "starting");
  }
  if (handle) return handle(req, res);
  res.writeHead(503, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "2" });
  res.end(WAKING);
});
const io = new Server(httpServer, { cors: { origin: "*" }, pingInterval: 10000, pingTimeout: 25000 });
attachGame(io, joinBase);
httpServer.listen(port, "0.0.0.0", () => console.log(`\n  Port ${port} open. Starting the pages...`));

app.prepare().then(() => {
  handle = app.getRequestHandler();
  console.log(`  Mafia Online is running.`);
  console.log(`  Host screen (this laptop): http://localhost:${port}/host`);
  console.log(`  Phones join at:            ${joinBase()}\n`);
});
