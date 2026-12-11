"use client";
import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type { ClientToServer, ServerToClient } from "@/game/types";

export type GameSocket = Socket<ServerToClient, ClientToServer>;

let socket: GameSocket | null = null;
/** One socket per tab, same origin as the page (the custom server serves both). */
export function getSocket(): GameSocket {
  // Start on HTTP long-polling and upgrade to WebSocket when the network allows it. Some school
  // networks and proxies block WebSockets; this way the game still works there, just a little slower.
  if (!socket) socket = io({ transports: ["polling", "websocket"], tryAllTransports: true, reconnectionDelayMax: 3000 });
  return socket;
}

/** Seconds left until endsAt, using the server's clock (phones' clocks are often wrong). */
export function useCountdown(endsAt: number | null, serverNow: number | undefined) {
  const offset = useRef(0);
  useEffect(() => {
    if (serverNow) offset.current = serverNow - Date.now();
  }, [serverNow]);
  const calc = () => (endsAt ? Math.max(0, Math.ceil((endsAt - (Date.now() + offset.current)) / 1000)) : null);
  const [left, setLeft] = useState<number | null>(calc);
  useEffect(() => {
    setLeft(calc());
    if (!endsAt) return;
    const t = setInterval(() => setLeft(calc()), 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endsAt, serverNow]);
  return left;
}

export const fmt = (s: number | null) =>
  s === null ? "" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** localStorage that never throws (private mode, blocked storage). */
export const store = {
  get(k: string) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
  del(k: string) {
    try {
      localStorage.removeItem(k);
    } catch {}
  },
};
