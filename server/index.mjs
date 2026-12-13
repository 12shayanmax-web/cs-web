import http from "node:http";
import { randomUUID, randomInt } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";

const PORT = Number(process.env.PORT || 10000);
const MAX_ROOM_MEMBERS = boundedEnv("MAX_ROOM_MEMBERS", 6, 2, 8);
const MAX_ROOMS = boundedEnv("MAX_ROOMS", 40, 1, 200);
const MAX_CONNECTIONS = boundedEnv("MAX_CONNECTIONS", 120, 10, 500);
const MAX_PAYLOAD = 24 * 1024;
const RATE_WINDOW = 10_000;
const RATE_LIMIT = 45;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const rooms = new Map();
const clients = new Set();

function boundedEnv(key, fallback, min, max) {
  const value = Number(process.env[key]);
  return Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;
}
function cleanText(value, max, fallback) {
  if (typeof value !== "string") return fallback;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return [...text].slice(0, max).join("") || fallback;
}
function send(ws, value) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value));
}
function error(ws, code, message) {
  send(ws, { type: "error", code, message });
}
function snapshot(room) {
  return {
    code: room.code,
    name: room.name,
    hostId: room.hostId,
    maxPlayers: MAX_ROOM_MEMBERS,
    players: [...room.players.values()].map(({ id, nickname, muted }) => ({ id, nickname, muted }))
  };
}
function listRooms() {
  return [...rooms.values()].filter((room) => room.players.size < MAX_ROOM_MEMBERS)
    .map((room) => ({ code: room.code, name: room.name, players: room.players.size, maxPlayers: MAX_ROOM_MEMBERS }));
}
function broadcastRoom(room, value, exceptId) {
  for (const player of room.players.values()) if (player.id !== exceptId) send(player.ws, value);
}
function broadcastRoomList() {
  const value = { type: "rooms_list", rooms: listRooms() };
  for (const ws of clients) send(ws, value);
}
function updateRoom(room) {
  broadcastRoom(room, { type: "room_updated", room: snapshot(room) });
}
function newCode() {
  for (let attempt = 0; attempt < 30; attempt++) {
    let code = "";
    for (let i = 0; i < 6; i++) code += ALPHABET[randomInt(ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error("No room code available");
}
function iceServers() {
  const result = [{ urls: "stun:stun.l.google.com:19302" }];
  if (process.env.TURN_URL && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    result.push({
      urls: process.env.TURN_URL.split(",").map((item) => item.trim()).filter(Boolean),
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL
    });
  }
  return result;
}
function leaveRoom(ws, notify = true) {
  const code = ws.roomCode;
  if (!code) return;
  ws.roomCode = null;
  const room = rooms.get(code);
  if (!room) {
    if (notify) send(ws, { type: "room_left" });
    return;
  }
  const player = room.players.get(ws.clientId);
  room.players.delete(ws.clientId);
  if (room.players.size === 0) {
    rooms.delete(code);
  } else {
    if (room.hostId === ws.clientId) room.hostId = room.players.keys().next().value;
    broadcastRoom(room, { type: "player_left", playerId: ws.clientId, nickname: player?.nickname || "" });
    updateRoom(room);
  }
  if (notify) send(ws, { type: "room_left" });
  broadcastRoomList();
}
function joinRoom(ws, room, nickname) {
  if (room.players.size >= MAX_ROOM_MEMBERS) {
    error(ws, "ROOM_FULL", "ظرفیت این اتاق تکمیل شده است");
    return;
  }
  if (ws.roomCode) leaveRoom(ws);
  const player = { id: ws.clientId, ws, nickname, muted: true };
  room.players.set(player.id, player);
  ws.roomCode = room.code;
  send(ws, { type: "room_joined", selfId: player.id, room: snapshot(room), iceServers: iceServers() });
  broadcastRoom(room, { type: "player_joined", player: { id: player.id, nickname: player.nickname, muted: player.muted } }, player.id);
  updateRoom(room);
  broadcastRoomList();
}
function rateAllowed(ws) {
  const now = Date.now();
  if (now - ws.rateStarted >= RATE_WINDOW) {
    ws.rateStarted = now;
    ws.rateCount = 0;
  }
  ws.rateCount += 1;
  return ws.rateCount <= RATE_LIMIT;
}
function parse(raw) {
  const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
  if (Buffer.byteLength(text, "utf8") > MAX_PAYLOAD) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
function handle(ws, message) {
  if (!rateAllowed(ws)) {
    error(ws, "RATE_LIMIT", "پیام‌ها بیش از حد سریع ارسال شدند؛ کمی صبر کن");
    ws.close(1008, "Rate limit");
    return;
  }
  switch (message.type) {
    case "ping":
      send(ws, { type: "pong", at: Date.now() });
      return;
    case "list_rooms":
      send(ws, { type: "rooms_list", rooms: listRooms() });
      return;
    case "create_room": {
      if (ws.roomCode) leaveRoom(ws);
      if (rooms.size >= MAX_ROOMS) {
        error(ws, "ROOM_LIMIT", "فعلاً ظرفیت ساخت اتاق جدید پر شده است");
        return;
      }
      let code;
      try { code = newCode(); } catch {
        error(ws, "ROOM_CODE", "ساخت کد اتاق انجام نشد؛ دوباره تلاش کن");
        return;
      }
      const room = {
        code,
        name: cleanText(message.name, 32, "اتاق جدید"),
        hostId: ws.clientId,
        players: new Map()
      };
      rooms.set(code, room);
      joinRoom(ws, room, cleanText(message.nickname, 20, "بازیکن"));
      return;
    }
    case "join_room": {
      const code = typeof message.code === "string" ? message.code.trim().toUpperCase() : "";
      const room = rooms.get(code);
      if (!room) {
        error(ws, "ROOM_NOT_FOUND", "اتاق پیدا نشد یا دیگر فعال نیست");
        return;
      }
      joinRoom(ws, room, cleanText(message.nickname, 20, "بازیکن"));
      return;
    }
    case "leave_room":
      leaveRoom(ws);
      return;
    case "set_mic": {
      const room = rooms.get(ws.roomCode);
      const player = room?.players.get(ws.clientId);
      if (!player) return;
      player.muted = message.muted !== false;
      broadcastRoom(room, { type: "player_updated", player: { id: player.id, nickname: player.nickname, muted: player.muted } });
      updateRoom(room);
      return;
    }
    case "signal": {
      const room = rooms.get(ws.roomCode);
      const targetId = typeof message.target === "string" ? message.target : "";
      const target = room?.players.get(targetId);
      const payload = message.payload;
      if (!room || !target || targetId === ws.clientId) {
        error(ws, "SIGNAL_TARGET", "گیرنده پیام صوتی در این اتاق نیست");
        return;
      }
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
      if (Buffer.byteLength(JSON.stringify(payload), "utf8") > 12 * 1024) return;
      send(target.ws, { type: "signal", from: ws.clientId, payload });
      return;
    }
    default:
      error(ws, "UNKNOWN_MESSAGE", "نوع پیام شناخته نشد");
  }
}

const server = http.createServer((req, res) => {
  const path = new URL(req.url || "/", "http://localhost").pathname;
  if (req.method === "GET" && (path === "/" || path === "/health")) {
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*"
    });
    res.end(JSON.stringify({ ok: true, service: "csweb-realtime", rooms: rooms.size, connectedClients: clients.size, maxRoomMembers: MAX_ROOM_MEMBERS }));
    return;
  }
  res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ ok: false, error: "Not found" }));
});

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD, perMessageDeflate: false });
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "").split(",").map((item) => item.trim()).filter(Boolean);

server.on("upgrade", (req, socket, head) => {
  const path = new URL(req.url || "/", "http://localhost").pathname;
  if (path !== "/ws") {
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  const origin = req.headers.origin;
  if (allowedOrigins.length && origin && !allowedOrigins.includes("*") && !allowedOrigins.includes(origin)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  if (clients.size >= MAX_CONNECTIONS) {
    socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

wss.on("connection", (ws) => {
  ws.clientId = randomUUID();
  ws.roomCode = null;
  ws.rateStarted = Date.now();
  ws.rateCount = 0;
  ws.alive = true;
  clients.add(ws);
  send(ws, { type: "connected", selfId: ws.clientId, rooms: listRooms() });
  ws.on("pong", () => { ws.alive = true; });
  ws.on("message", (raw) => {
    const message = parse(raw);
    if (!message) {
      error(ws, "INVALID_JSON", "پیام ارسالی معتبر نیست");
      return;
    }
    handle(ws, message);
  });
  const clean = () => {
    leaveRoom(ws, false);
    clients.delete(ws);
  };
  ws.on("close", clean);
  ws.on("error", clean);
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.alive === false) {
      ws.terminate();
      continue;
    }
    ws.alive = false;
    ws.ping();
  }
}, 25_000);
heartbeat.unref();

server.listen(PORT, "0.0.0.0", () => {
  console.log("CSWEB realtime listening on port " + PORT);
});

function shutdown() {
  clearInterval(heartbeat);
  for (const ws of wss.clients) {
    send(ws, { type: "server_restarting", message: "سرور در حال راه‌اندازی دوباره است" });
    ws.close(1012, "Service restart");
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 25_000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
