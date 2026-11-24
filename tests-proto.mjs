import { createRequire } from 'module';
const require = createRequire(process.argv[2] + '/package.json');
const WebSocket = require('ws');
const URL = process.argv[3] || 'ws://127.0.0.1:3001/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, cond, extra = '') => results.push(`${cond ? 'GEÇTİ' : 'KALDI'}  ${name} ${extra}`);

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

const tp0 = { ...a.me() }; a.send({ t: 'move', x: 13, z: 13, ry: 0, anim: 'walk' }); await sleep(250);
ok('ışınlanma kırpıldı', Math.hypot(a.me().x - tp0.x, a.me().z - tp0.z) <= 2.9, `${tp0.x},${tp0.z} -> ${a.me().x},${a.me().z}`);
await Promise.all([a.walk(5, 5), b.walk(6, 5)]);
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

await Promise.all([a.walk(0, 0.7), b.walk(1.5, 1.0)]);
await sleep(200);
a.send({ t: 'sit', seat: 2 }); await sleep(300);
ok('oturma', a.me()?.anim === 'sit' && a.me()?.seat === 2, JSON.stringify(a.me()));
a.send({ t: 'move', x: 10, z: 10, ry: 0, anim: 'walk' }); await sleep(300);
ok('oturan hareket edemez', Math.abs(a.me().x) < 0.1);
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
for (let i = 0; i < 100; i++) b.send({ t: 'move', x: -14, z: -14, ry: 0, anim: 'walk' });
b.send({ t: 'move', x: 99, z: 0, ry: 0, anim: 'walk' }); await sleep(300);
ok('sınır clamp', (b.me()?.x ?? 0) <= 14, `bx=${b.me()?.x}`);

b.ws.close(); await sleep(400);
// fix2: kapanan bağlantı 120 sn 'away' bekler, 'left' süre dolunca gelir
ok('ayrılınca away', a.last?.players.find((p) => p.id === b.id)?.away === true);
console.log(results.join('\n'));
a.ws.close();
process.exit(0);

