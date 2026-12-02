import { createRequire } from 'module';
import path from 'path';
import { pathToFileURL } from 'url';
const ROOT = path.resolve(process.argv[2] || '.');
const require = createRequire(path.join(ROOT, 'package.json'));
const WebSocket = require('ws');
const { OKEY_TABLES, BOX_COLLIDERS, MAP_LIMIT_X, MAP_LIMIT_Z, PLAYER_RADIUS } = await import(
  pathToFileURL(path.join(ROOT, 'client/src/constants.js')).href
);
const URL = process.argv[3] || 'ws://127.0.0.1:3001/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, cond, extra = '') => results.push(`${cond ? 'GEÇTİ' : 'KALDI'}  ${name} ${extra}`);

const BLOCK_PAD = PLAYER_RADIUS + 0.12;
const CORNER_PAD = PLAYER_RADIUS + 0.25;

function segHitsBox(x1, z1, x2, z2, b, pad) {
  const minX = b.x - b.halfW - pad;
  const maxX = b.x + b.halfW + pad;
  const minZ = b.z - b.halfD - pad;
  const maxZ = b.z + b.halfD + pad;
  const dx = x2 - x1;
  const dz = z2 - z1;
  let t0 = 0;
  let t1 = 1;
  if (Math.abs(dx) < 1e-9) {
    if (x1 <= minX || x1 >= maxX) return false;
  } else {
    let tx0 = (minX - x1) / dx;
    let tx1 = (maxX - x1) / dx;
    if (tx0 > tx1) [tx0, tx1] = [tx1, tx0];
    t0 = Math.max(t0, tx0);
    t1 = Math.min(t1, tx1);
    if (t0 >= t1) return false;
  }
  if (Math.abs(dz) < 1e-9) {
    if (z1 <= minZ || z1 >= maxZ) return false;
  } else {
    let tz0 = (minZ - z1) / dz;
    let tz1 = (maxZ - z1) / dz;
    if (tz0 > tz1) [tz0, tz1] = [tz1, tz0];
    t0 = Math.max(t0, tz0);
    t1 = Math.min(t1, tz1);
    if (t0 >= t1) return false;
  }
  return true;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function pointBlocked(x, z, pad = BLOCK_PAD) {
  if (Math.abs(x) > MAP_LIMIT_X - 0.1 || Math.abs(z) > MAP_LIMIT_Z - 0.1) return true;
  return BOX_COLLIDERS.some((b) => Math.abs(x - b.x) < b.halfW + pad && Math.abs(z - b.z) < b.halfD + pad);
}

function lineClear(a, b, pad = BLOCK_PAD) {
  return !BOX_COLLIDERS.some((box) => segHitsBox(a[0], a[1], b[0], b[1], box, pad));
}

function planPath(start, goal) {
  if (lineClear(start, goal)) return [goal];
  const nodes = [start, goal];
  const limX = MAP_LIMIT_X - 0.1;
  const limZ = MAP_LIMIT_Z - 0.1;
  for (const b of BOX_COLLIDERS) {
    const dx = b.halfW + CORNER_PAD;
    const dz = b.halfD + CORNER_PAD;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = clamp(b.x + sx * dx, -limX, limX);
        const pz = clamp(b.z + sz * dz, -limZ, limZ);
        if (!pointBlocked(px, pz)) nodes.push([px, pz]);
      }
    }
  }
  const n = nodes.length;
  const dist = Array(n).fill(Infinity);
  const prev = Array(n).fill(-1);
  const seen = Array(n).fill(false);
  dist[0] = 0;
  for (let step = 0; step < n; step++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!seen[i] && (u === -1 || dist[i] < dist[u])) u = i;
    if (u === -1 || dist[u] === Infinity || u === 1) break;
    seen[u] = true;
    for (let v = 0; v < n; v++) {
      if (seen[v]) continue;
      const w = Math.hypot(nodes[v][0] - nodes[u][0], nodes[v][1] - nodes[u][1]);
      if (dist[u] + w < dist[v] && lineClear(nodes[u], nodes[v])) {
        dist[v] = dist[u] + w;
        prev[v] = u;
      }
    }
  }
  if (prev[1] === -1) return [goal];
  const out = [];
  for (let cur = 1; cur !== 0 && cur !== -1; cur = prev[cur]) out.push(nodes[cur]);
  return out.reverse();
}

async function walkTo(c, goal) {
  while (!c.me()) await sleep(70);
  const m = c.me();
  for (const [x, z] of planPath([m.x, m.z], goal)) await c.walk(x, z);
}

function client(name) {
  const ws = new WebSocket(URL);
  const c = { ws, id: null, events: [], last: null };
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.t === 'welcome') c.id = m.id;
    if (m.t === 'state') c.last = m;
    else c.events.push(m);
  });
  c.ready = new Promise((r) => ws.on('open', () => { ws.send(JSON.stringify({ t: 'join', name })); r(); }));
  c.send = (o) => ws.send(JSON.stringify(o));
  c.me = () => c.last?.players.find((p) => p.id === c.id);
  c.walk = async (x, z) => { for (let i = 0; i < 200; i++) { const m = c.me(); if (!m) { await sleep(70); continue; } const dx = x - m.x, dz = z - m.z, d = Math.hypot(dx, dz); if (d < 0.05) return; const s = Math.min(0.35, d); c.send({ t: 'move', x: m.x + dx / d * s, z: m.z + dz / d * s, ry: 0, anim: 'walk' }); await sleep(80); } };
  return c;
}

const a = client('Ali'), b = client('Veli\u0007<b>');
await a.ready; await b.ready; await sleep(400);
ok('welcome id', a.id != null && b.id != null, `a=${a.id} b=${b.id}`);
ok('oyuncular state', a.last?.players.length >= 2);
ok('isim temizleme', b.me()?.name === 'Veli<b>', JSON.stringify(b.me()?.name));

const tp0 = { ...a.me() }; a.send({ t: 'move', x: MAP_LIMIT_X - 1, z: MAP_LIMIT_Z - 1, ry: 0, anim: 'walk' }); await sleep(250);
ok('ışınlanma kırpıldı', Math.hypot(a.me().x - tp0.x, a.me().z - tp0.z) <= 2.9, `${tp0.x},${tp0.z} -> ${a.me().x},${a.me().z}`);
await Promise.all([walkTo(a, [5, 5]), walkTo(b, [6, 5])]);
await sleep(200);
a.send({ t: 'punch', target: b.id }); await sleep(300);
const pe = a.events.find((e) => e.t === 'punched');
ok('yumruk olayı', !!pe, JSON.stringify(pe));
ok('itme konumu', b.me() && b.me().x > 6.5, `bx=${b.me()?.x}`);
a.send({ t: 'punch', target: b.id }); await sleep(200);
ok('yumruk cooldown', a.events.filter((e) => e.t === 'punched').length === 1);

a.send({ t: 'tea', target: b.id }); await sleep(300);
ok('çay olayı', !!a.events.find((e) => e.t === 'tea'));
ok('teaGiven', a.me()?.teaGiven === 1, `teaGiven=${a.me()?.teaGiven}`);

const seat2 = OKEY_TABLES[0].seats[2];
const bNearSeat2 = [seat2.standX + 1.4, seat2.standZ + 0.1];
await Promise.all([walkTo(a, [seat2.standX, seat2.standZ]), walkTo(b, bNearSeat2)]);
await sleep(200);
a.send({ t: 'sit', seat: 2 }); await sleep(300);
ok('oturma', a.me()?.anim === 'sit' && a.me()?.seat === 2, JSON.stringify(a.me()));
a.send({ t: 'move', x: 10, z: 10, ry: 0, anim: 'walk' }); await sleep(300);
ok('oturan hareket edemez', Math.hypot(a.me().x - seat2.x, a.me().z - seat2.z) < 0.1, `${a.me()?.x},${a.me()?.z}`);
b.send({ t: 'punch', target: a.id }); await sleep(300);
ok('oturana yumruk işlemez', !b.events.some((e) => e.t === 'punched' && e.to === a.id));
await sleep(3000);
a.send({ t: 'tea', target: b.id }); await sleep(300);
ok('otururken çay', a.events.filter((e) => e.t === 'tea').length === 2, `teaGiven=${a.me()?.teaGiven}`);
b.send({ t: 'sit', seat: 2 }); await sleep(300);
ok('dolu sandalye reddi', b.me()?.seat == null);
a.send({ t: 'stand' }); await sleep(300);
ok('kalkma', a.me()?.seat == null && a.me()?.anim !== 'sit');

b.send({ t: 'move', x: NaN, z: 'x', ry: 1e309, anim: 'uç' });
b.ws.send('{bozuk json');
b.ws.send('x'.repeat(5000));
await sleep(300);
ok('bozuk girdi sonrası bağlantı açık', b.ws.readyState === 1);
for (let i = 0; i < 100; i++) b.send({ t: 'move', x: -MAP_LIMIT_X, z: -MAP_LIMIT_Z, ry: 0, anim: 'walk' });
b.send({ t: 'move', x: 99, z: 0, ry: 0, anim: 'walk' }); await sleep(300);
ok(
  'sınır clamp',
  Math.abs(b.me()?.x ?? 0) <= MAP_LIMIT_X && Math.abs(b.me()?.z ?? 0) <= MAP_LIMIT_Z,
  `bx=${b.me()?.x},bz=${b.me()?.z}`
);

b.ws.close(); await sleep(400);
// fix2: kapanan bağlantı 120 sn 'away' bekler, 'left' süre dolunca gelir
ok('ayrılınca away', a.last?.players.find((p) => p.id === b.id)?.away === true);
console.log(results.join('\n'));
a.ws.close();
process.exit(0);

