import { WebSocketServer, WebSocket } from 'ws';

const HOST = '127.0.0.1';
const PORT = 3001;
const MAP_LIMIT = 14;
const TICK_MS = Math.round(1000 / 15); // ~15 Hz
const MAX_MSG_BYTES = 1024;
const MAX_MSG_PER_SEC = 30;

const ALLOWED_ANIMS = new Set(['idle', 'walk', 'sit']);

// Oyunculara sırayla atanan sabit renk paleti
const COLOR_PALETTE = [
  '#d9534f',
  '#2e86ab',
  '#e09f3e',
  '#5c9e64',
  '#8e5ea2',
  '#d97a41',
  '#3a9d8f',
  '#c75b7a',
  '#4b6cb7',
  '#b5835a',
];

// Okey masası (0, -2) etrafındaki 4 sandalye — istemci constants.js ile birebir eşleşir
const SEATS = [
  { x: 0, z: -3.65, ry: 0, standX: 0, standZ: -4.55 },
  { x: 1.65, z: -2.0, ry: -Math.PI / 2, standX: 2.55, standZ: -2.0 },
  { x: 0, z: -0.35, ry: Math.PI, standX: 0, standZ: 0.55 },
  { x: -1.65, z: -2.0, ry: Math.PI / 2, standX: -2.55, standZ: -2.0 },
];

// İtme sonrası oyuncunun masa/tezgâh içine girmemesi için basit çarpışma kutuları
const STATIC_BOXES = [
  { x: 0, z: -2.0, halfW: 1.2, halfD: 1.2 }, // Okey masası
  { x: -8.5, z: -9.5, halfW: 1.9, halfD: 0.75 }, // Semaver tezgâhı
];

const PLAYER_RADIUS = 0.42;

const players = new Map(); // id -> player
const seats = [null, null, null, null]; // seatIndex -> playerId | null

let nextPlayerNum = 1;
let nextColorIdx = 0;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function sanitizeName(raw, fallbackNum) {
  if (typeof raw !== 'string') return `Misafir-${fallbackNum}`;
  // Kontrol karakterlerini temizle ve baş/son boşlukları kırp
  const cleaned = raw.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim();
  if (!cleaned) return `Misafir-${fallbackNum}`;
  const sliced = Array.from(cleaned).slice(0, 20).join('').trim();
  return sliced || `Misafir-${fallbackNum}`;
}

function resolveBoxesAndClamp(x, z) {
  let rx = clamp(x, -MAP_LIMIT, MAP_LIMIT);
  let rz = clamp(z, -MAP_LIMIT, MAP_LIMIT);

  for (const box of STATIC_BOXES) {
    const closestX = clamp(rx, box.x - box.halfW, box.x + box.halfW);
    const closestZ = clamp(rz, box.z - box.halfD, box.z + box.halfD);
    const dx = rx - closestX;
    const dz = rz - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq < PLAYER_RADIUS * PLAYER_RADIUS) {
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = PLAYER_RADIUS - dist;
        rx += (dx / dist) * push;
        rz += (dz / dist) * push;
      } else {
        // Tam kutu merkezindeyse en yakın kenardan dışarı it
        const penX = box.halfW + PLAYER_RADIUS - Math.abs(rx - box.x);
        const penZ = box.halfD + PLAYER_RADIUS - Math.abs(rz - box.z);
        if (penX < penZ) {
          rx += rx >= box.x ? penX : -penX;
        } else {
          rz += rz >= box.z ? penZ : -penZ;
        }
      }
    }
  }

  return {
    x: clamp(rx, -MAP_LIMIT, MAP_LIMIT),
    z: clamp(rz, -MAP_LIMIT, MAP_LIMIT),
  };
}

function pickSpawnPosition() {
  // Çay bahçesi girişinde masaya dönük açık alan
  const x = (Math.random() - 0.5) * 5.0;
  const z = 3.2 + Math.random() * 2.5;
  return { x: round3(x), z: round3(z), ry: Math.PI };
}

function sendJson(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(payload) {
  if (players.size === 0) return;
  const raw = JSON.stringify(payload);
  for (const p of players.values()) {
    if (p.ws.readyState === WebSocket.OPEN) {
      p.ws.send(raw);
    }
  }
}

function broadcastState() {
  if (players.size === 0) return;
  const list = [];
  for (const p of players.values()) {
    list.push({
      id: p.id,
      name: p.name,
      color: p.color,
      x: round3(p.x),
      z: round3(p.z),
      ry: round3(p.ry),
      anim: p.anim,
      teaGiven: p.teaGiven,
      seat: p.seat,
    });
  }
  broadcast({ t: 'state', players: list });
}

function releaseSeat(player) {
  if (player.seat !== null && seats[player.seat] === player.id) {
    seats[player.seat] = null;
  }
  player.seat = null;
}

const wss = new WebSocketServer({
  host: HOST,
  port: PORT,
  maxPayload: 16 * 1024, // Aşırı büyük paketlere karşı koruma; >1KB mesajları aşağıda sessizce yok sayıyoruz
});

wss.on('listening', () => {
  console.log(`Kahvehane sunucusu ws://${HOST}:${PORT} üzerinde hazır.`);
});

wss.on('connection', (ws) => {
  const clientNum = nextPlayerNum++;
  const clientId = `p${clientNum}`;
  let player = null;
  const msgTimes = [];

  ws.on('error', () => {
    // Bağlantı hatası sunucuyu düşürmesin
  });

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;

    const byteLen = Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data);
    if (byteLen > MAX_MSG_BYTES) return;

    // Saniyede 30 mesaj sınırı (kayan pencere)
    const now = Date.now();
    while (msgTimes.length > 0 && now - msgTimes[0] >= 1000) {
      msgTimes.shift();
    }
    if (msgTimes.length >= MAX_MSG_PER_SEC) return;
    msgTimes.push(now);

    let msg;
    try {
      msg = JSON.parse(data.toString('utf8'));
    } catch {
      // JSON parse hatası bağlantıyı düşürmez
      return;
    }

    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;

    // İlk mesaj: join
    if (msg.t === 'join') {
      if (player) return;
      const name = sanitizeName(msg.name, clientNum);
      const color = COLOR_PALETTE[nextColorIdx++ % COLOR_PALETTE.length];
      const spawn = pickSpawnPosition();

      player = {
        id: clientId,
        ws,
        name,
        color,
        x: spawn.x,
        z: spawn.z,
        ry: spawn.ry,
        anim: 'idle',
        teaGiven: 0,
        seat: null,
        lastPunchAt: 0,
        lastTeaAt: 0,
        knockbackLockUntil: 0,
      };
      players.set(player.id, player);

      sendJson(ws, {
        t: 'welcome',
        id: player.id,
        name: player.name,
        color: player.color,
        x: player.x,
        z: player.z,
        ry: player.ry,
      });
      broadcastState();
      return;
    }

    // Katılmamış istemcinin diğer mesajlarını yok say
    if (!player) return;

    if (msg.t === 'move') {
      // Oturan oyuncu move mesajıyla yer değiştiremez
      if (player.seat !== null) return;
      // Yumruk itmesi hemen ardından gelen eski paketleri kısa süre yok say
      if (now < player.knockbackLockUntil) return;

      if (
        !Number.isFinite(msg.x) ||
        !Number.isFinite(msg.z) ||
        !Number.isFinite(msg.ry) ||
        !ALLOWED_ANIMS.has(msg.anim)
      ) {
        return;
      }

      player.x = clamp(msg.x, -MAP_LIMIT, MAP_LIMIT);
      player.z = clamp(msg.z, -MAP_LIMIT, MAP_LIMIT);
      player.ry = msg.ry;
      player.anim = msg.anim === 'sit' ? 'idle' : msg.anim;
      return;
    }

    if (msg.t === 'punch') {
      if (player.seat !== null) return;
      if (typeof msg.target !== 'string' || msg.target === player.id) return;
      if (now - player.lastPunchAt < 1000) return;

      const target = players.get(msg.target);
      if (!target || target.seat !== null) return;

      const dx = target.x - player.x;
      const dz = target.z - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 2.0) return;

      player.lastPunchAt = now;

      let nx;
      let nz;
      if (dist > 0.001) {
        nx = dx / dist;
        nz = dz / dist;
      } else {
        nx = Math.sin(player.ry);
        nz = Math.cos(player.ry);
      }

      const pushed = resolveBoxesAndClamp(target.x + nx * 1.5, target.z + nz * 1.5);
      target.x = pushed.x;
      target.z = pushed.z;
      target.knockbackLockUntil = now + 220;

      broadcast({
        t: 'punched',
        from: player.id,
        to: target.id,
        x: round3(target.x),
        z: round3(target.z),
      });
      return;
    }

    if (msg.t === 'tea') {
      if (typeof msg.target !== 'string' || msg.target === player.id) return;
      if (now - player.lastTeaAt < 3000) return;

      const target = players.get(msg.target);
      if (!target) return;

      const dist = Math.hypot(target.x - player.x, target.z - player.z);
      if (dist > 3.0) return;

      player.lastTeaAt = now;
      player.teaGiven += 1;

      broadcast({
        t: 'tea',
        from: player.id,
        to: target.id,
      });
      return;
    }

    if (msg.t === 'sit') {
      if (player.seat !== null) return;
      if (!Number.isInteger(msg.seat) || msg.seat < 0 || msg.seat >= SEATS.length) return;
      if (seats[msg.seat] !== null) return;

      const seatDef = SEATS[msg.seat];
      const dist = Math.hypot(seatDef.x - player.x, seatDef.z - player.z);
      if (dist > 2.5) return;

      seats[msg.seat] = player.id;
      player.seat = msg.seat;
      player.x = seatDef.x;
      player.z = seatDef.z;
      player.ry = seatDef.ry;
      player.anim = 'sit';

      broadcastState();
      return;
    }

    if (msg.t === 'stand') {
      if (player.seat === null) return;
      const seatDef = SEATS[player.seat];
      releaseSeat(player);
      player.x = clamp(seatDef.standX, -MAP_LIMIT, MAP_LIMIT);
      player.z = clamp(seatDef.standZ, -MAP_LIMIT, MAP_LIMIT);
      player.anim = 'idle';

      broadcastState();
    }
  });

  ws.on('close', () => {
    if (!player) return;
    releaseSeat(player);
    players.delete(player.id);
    broadcast({ t: 'left', id: player.id });
  });
});

setInterval(broadcastState, TICK_MS);
