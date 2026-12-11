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
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const httpServer = createServer((req, res) => handle(req, res));
  const io = new Server(httpServer, { cors: { origin: "*" }, pingInterval: 10000, pingTimeout: 8000 });
  attachGame(io, joinBase);
  httpServer.listen(port, "0.0.0.0", () => {
    console.log(`\n  Mafia Online is running.`);
    console.log(`  Host screen (this laptop): http://localhost:${port}/host`);
    console.log(`  Phones join at:            ${joinBase()}\n`);
  });
});
