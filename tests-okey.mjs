// 101 Okey uçtan uca protokol testi: 4 oyuncu + 1 izleyici, gerçek sunucuya karşı.
// Kullanım: node tests-okey.mjs <depo-kökü-mutlak-yol> [ws-url]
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
process.on('uncaughtException', (e) => { console.log(results.join('\n')); console.log('\nÇÖKTÜ:', e.message); process.exit(1); });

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

function client(name, resume) {
  const ws = new WebSocket(URL);
  const c = { ws, id: null, events: [], last: null, okey: null, raw: [] };
  ws.on('message', (d) => {
    const s = d.toString();
    const m = JSON.parse(s);
    if (m.t === 'welcome') { c.id = m.id; c.resume = m.resume; c.resumed = m.resumed; }
    if (m.t === 'state') { c.last = m; return; }
    if (m.t === 'okey_durum') { c.okey = m; c.raw.push(s); }
    c.events.push(m);
  });
  c.closed = false;
  ws.on('close', () => { c.closed = true; });
  c.ready = new Promise((r) => ws.on('open', () => { ws.send(JSON.stringify(resume ? { t: 'join', name, resume } : { t: 'join', name })); r(); }));
  c.send = (o) => ws.send(JSON.stringify(o));
  c.me = () => c.last?.players.find((p) => p.id === c.id);
  c.walk = async (x, z) => { for (let i = 0; i < 200; i++) { const m = c.me(); if (!m) { await sleep(70); continue; } const dx = x - m.x, dz = z - m.z, d = Math.hypot(dx, dz); if (d < 0.05) return; const s = Math.min(0.35, d); c.send({ t: 'move', x: m.x + dx / d * s, z: m.z + dz / d * s, ry: 0, anim: 'walk' }); await sleep(80); } };
  c.errs = () => c.events.filter((e) => e.t === 'okey_hata');
  c.hamle = (h) => c.send({ t: 'okey', hamle: h });
  return c;
}

const P = [client('Ali'), client('Veli'), client('Ayse'), client('Can')];
const izci = client('Izci');
await Promise.all([...P, izci].map((c) => c.ready));
await sleep(400);
// Sunucudaki SeatDef stand_x/stand_z (client/src/constants.js OKEY_TABLES / server-rs/src/world.rs);
// engel kutularından kaçınan yol noktaları güncel konumdan hesaplanır.
const masa0 = OKEY_TABLES[0];
const izciHedef = [masa0.x + 1.5, masa0.z + 2.6];
await Promise.all([
  ...P.map((c, i) => walkTo(c, [masa0.seats[i].standX, masa0.seats[i].standZ])),
  walkTo(izci, izciHedef),
]);
await sleep(200);

// Oturmadan önce başlatma reddi
P[0].send({ t: 'okey_start' }); await sleep(250);
ok('oturmadan başlatma reddi', P[0].errs().length === 1 && !P[0].okey, JSON.stringify(P[0].errs()[0]));

for (let i = 0; i < 4; i++) { P[i].send({ t: 'sit', seat: i }); await sleep(150); }
await sleep(250);
ok('4 sandalye dolu', P.every((c, i) => c.me()?.seat === i), JSON.stringify(P.map((c) => c.me()?.seat)));

// Sandalye 0 dışından başlatma reddi
P[2].send({ t: 'okey_start' }); await sleep(250);
ok('sandalye 2 başlatamaz', P[2].errs().length >= 1 && !P[2].okey);

P[0].send({ t: 'okey_start' }); await sleep(400);
ok('4 oyuncuya oyuncu görünümü', P.every((c) => c.okey?.rol === 'oyuncu'), P.map((c) => c.okey?.rol).join(','));
ok('izleyiciye izleyici görünümü', izci.okey?.rol === 'izleyici', izci.okey?.rol);
const elLen = P.map((c) => c.okey?.gorunum?.el?.length);
ok('dağıtım 22+21×3', elLen.slice().sort().join(',') === '21,21,21,22', elLen.join(','));
ok('her oyuncu kendi sandalye numarasını görür', P.every((c, i) => c.okey?.gorunum?.oyuncu === i));
const ids = P.map((c) => new Set(c.okey.gorunum.el.map((t) => t.id)));
let cakisma = 0; for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) for (const x of ids[i]) if (ids[j].has(x)) cakisma++;
ok('eller birbirinden farklı', cakisma === 0, `çakışan=${cakisma}`);
ok('izleyiciye el sızmıyor', !('el' in (izci.okey?.gorunum || {})) && !izci.raw.some((s) => s.includes('"el":[')));
// Bir oyuncunun mesajında başka oyuncunun taş kimliği geçmemeli (son atıklar hariç, başta atık yok)
const sizma = P.some((c, i) => P.some((d, j) => j !== i && [...ids[j]].some((x) => c.okey.gorunum.el.some((t) => t.id === x))));
ok('oyuncuya başkasının eli sızmıyor', !sizma);
ok('defter geldi', !!P[0].okey?.defter && P[0].okey.defter.el_sayisi === 5, JSON.stringify(P[0].okey?.defter?.el_sayisi));
ok('masa 0 varsayılan alanları', P[0].okey?.masa === 0 && P[0].okey?.takimli === false, JSON.stringify({ masa: P[0].okey?.masa, takimli: P[0].okey?.takimli }));
ok(
  'okey_durum zamanlayıcı ve durum alanları',
  typeof P[0].okey?.sunucu_ms === 'number' &&
    typeof P[0].okey?.sira_bitis_ms === 'number' &&
    P[0].okey.sira_bitis_ms > P[0].okey.sunucu_ms &&
    Array.isArray(P[0].okey?.dusmus) &&
    P[0].okey.dusmus.length === 4 &&
    P[0].okey.dusmus.every((x) => x === false) &&
    P[0].okey?.hazir === null,
  JSON.stringify({
    sunucu_ms: P[0].okey?.sunucu_ms,
    sira_bitis_ms: P[0].okey?.sira_bitis_ms,
    dusmus: P[0].okey?.dusmus,
    hazir: P[0].okey?.hazir,
  })
);

const masa = () => P[0].okey.gorunum.masa;
let sira = masa().sira;
ok('sıradaki 22 taşlı', elLen[sira] === 22, `sira=${sira}`);

// Sıra dışı hamle reddi yalnız gönderene
const yanlis = (sira + 1) % 4;
const errsBefore = P.map((c) => c.errs().length);
P[yanlis].hamle({ At: { tas: P[yanlis].okey.gorunum.el[0].id } }); await sleep(250);
ok('sıra dışı hamle reddi', P[yanlis].errs().length === errsBefore[yanlis] + 1);
ok('hata yalnız gönderene', P.every((c, i) => i === yanlis || c.errs().length === errsBefore[i]));

// Bozuk hamle: bağlantı açık kalmalı
P[sira].send({ t: 'okey', hamle: { Uydurma: 1 } }); await sleep(200);
P[sira].send({ t: 'okey', hamle: 'x'.repeat(10) }); await sleep(200);
ok('bozuk hamle sonrası bağlantı açık', !P[sira].closed);

// İlk oyuncu taş atar
const atilan = P[sira].okey.gorunum.el.find((t) => t.tas !== 'SahteOkey') || P[sira].okey.gorunum.el[0];
P[sira].hamle({ At: { tas: atilan.id } }); await sleep(300);
const yeniSira = masa().sira;
ok('atış sonrası sıra geçti', yeniSira === (sira + 1) % 4, `sira ${sira} -> ${yeniSira}`);
ok('atık görünür', masa().son_atiklar[sira]?.id === atilan.id);
ok('izleyici de güncellendi', izci.okey.gorunum.masa.sira === yeniSira);

// Sıradaki: soldan al → geri bırak (+101) → desteden çek → at
sira = yeniSira;
P[sira].hamle('SoldanAl'); await sleep(250);
ok('soldan al', P[sira].okey.gorunum.el.some((t) => t.id === atilan.id) && P[sira].okey.gorunum.soldan_alinan_bekleyen === atilan.id, JSON.stringify(P[sira].okey.gorunum.soldan_alinan_bekleyen));
ok('geri bırakılabilir', P[sira].okey.gorunum.soldan_geri_birakabilir === true);
P[sira].hamle('SoldanGeriBirak'); await sleep(250);
const cz = masa().cezalar.find((c) => c.oyuncu === sira && c.tur === 'SoldanAlamadi');
ok('+101 soldan alamadı cezası', cz?.puan === 101, JSON.stringify(masa().cezalar));
ok('defterde aktif ceza', P[0].okey.defter.aktif_cezalar.some((c) => c.tur === 'SoldanAlamadi'));
P[sira].hamle('SoldanAl'); await sleep(200);
ok('geri bıraktıktan sonra tekrar soldan alamaz', P[sira].okey.gorunum.soldan_geri_birakti === true && !P[sira].okey.gorunum.el.some((t) => t.id === atilan.id));

// Eli deste bitene kadar oynat: çek + ilk taşı at
let guard = 0;
while (masa().durum === 'DevamEdiyor' && guard++ < 200) {
  const s = masa().sira; const g = P[s].okey.gorunum;
  if (g.masa.tur_asamasi === 'Cekme') P[s].hamle(g.masa.deste_sayisi === 0 ? 'SoldanAlma' : 'DestedenCek');
  else {
    // Okey olmayan bir taş at (okey = gösterge+1; Normal{renk,sayi} ile masa.okey aynı şekilde serileşir).
    const okeyMu = (x) => x.tas?.Normal && x.tas.Normal.renk === g.masa.okey.renk && x.tas.Normal.sayi === g.masa.okey.sayi;
    const t = g.el.find((x) => !okeyMu(x) && x.tas !== 'SahteOkey') || g.el[0];
    P[s].hamle({ At: { tas: t.id } });
  }
  // Sunucu cevabını bekle: masa durumu değişene kadar (en çok 1 sn).
  const once = JSON.stringify([masa().sira, masa().tur_asamasi, masa().deste_sayisi]);
  for (let i = 0; i < 50 && JSON.stringify([masa().sira, masa().tur_asamasi, masa().deste_sayisi]) === once && masa().durum === 'DevamEdiyor'; i++) await sleep(20);
}
await sleep(300);
ok('el bitti', masa().durum !== 'DevamEdiyor', JSON.stringify(masa().durum));
// V1 (11-24): deste biterse puan yazılır (açmayan 202, açan kalan taş), dağıtıcı döner; el sayısına sayılmaz (teyitsiz).
const bitisDagitici = masa().dagitici;
ok('deste bitişi el sayılmaz', P[0].okey.defter.tamamlanan_el === 0 && P[0].okey.defter.el_gecmisi.length === 1, `tamamlanan=${P[0].okey.defter.tamamlanan_el} gecmis=${P[0].okey.defter.el_gecmisi.length}`);
ok('ceza deftere işlendi', JSON.stringify(P[0].okey.defter.el_gecmisi).includes('SoldanAlamadi'), JSON.stringify(P[0].okey.defter.toplamlar));
ok('deste bitişi puanı yazıldı', P[0].okey.defter.toplamlar.every((t) => t >= 202), JSON.stringify(P[0].okey.defter.toplamlar));

// V1 Faz 2: el bitince okey_el_sonu yayılır, süre durur, 4 okey_hazir ile yeni el başlar
const sonElSonu = (c) => {
  const evs = c.events.filter((e) => e.t === 'okey_el_sonu');
  return evs[evs.length - 1];
};
ok(
  'el bitince herkese okey_el_sonu',
  [...P, izci].every((c) => {
    const m = sonElSonu(c);
    return (
      m &&
      m.masa === 0 &&
      m.bitis === 'DesteBitti' &&
      m.oyun_bitti === false &&
      Array.isArray(m.el_puanlari) &&
      m.el_puanlari.length === 4 &&
      Array.isArray(m.toplamlar) &&
      m.toplamlar.length === 4 &&
      Array.isArray(m.oyuncu_adlari) &&
      m.oyuncu_adlari.length === 4 &&
      Array.isArray(m.cezalar) &&
      JSON.stringify(m.hazir) === '[false,false,false,false]'
    );
  }),
  JSON.stringify(sonElSonu(P[0]))
);
ok(
  'el arasında süre durur ve hazir dizi gelir',
  P[0].okey.sira_bitis_ms === null && JSON.stringify(P[0].okey.hazir) === '[false,false,false,false]',
  JSON.stringify({ sira_bitis_ms: P[0].okey.sira_bitis_ms, hazir: P[0].okey.hazir })
);

// İzleyici okey_hazir gönderemez
const izciErrBefore = izci.errs().length;
izci.send({ t: 'okey_hazir', masa: 0 }); await sleep(200);
ok('izleyici okey_hazir reddi', izci.errs().length === izciErrBefore + 1 && masa().durum !== 'DevamEdiyor');

// İlk 3 oyuncu hazır deyince hazir yayılır, yeni el henüz başlamaz
for (let i = 0; i < 3; i++) {
  P[i].send({ t: 'okey_hazir', masa: 0 });
  await sleep(200);
}
ok(
  '3 hazir ile yeni el başlamaz, hazir yayılır',
  masa().durum !== 'DevamEdiyor' &&
    JSON.stringify(P[0].okey.hazir) === '[true,true,true,false]' &&
    JSON.stringify(sonElSonu(izci)?.hazir) === '[true,true,true,false]',
  JSON.stringify({ durum: masa().durum, hazir: P[0].okey.hazir, elSonu: sonElSonu(izci)?.hazir })
);

// 4. oyuncu hazır deyince yeni el başlar
P[3].send({ t: 'okey_hazir', masa: 0 });
for (let i = 0; i < 40 && masa().durum !== 'DevamEdiyor'; i++) await sleep(50);
ok('4 hazir ile yeni el başladı', masa().durum === 'DevamEdiyor' && P[0].okey.defter.aktif_el_no === 1, `aktif=${P[0].okey.defter.aktif_el_no}`);
ok(
  'yeni elde hazir null ve süre yeniden başlar',
  P[0].okey.hazir === null && typeof P[0].okey.sira_bitis_ms === 'number' && P[0].okey.sira_bitis_ms > P[0].okey.sunucu_ms,
  JSON.stringify({ hazir: P[0].okey.hazir, sira_bitis_ms: P[0].okey.sira_bitis_ms, sunucu_ms: P[0].okey.sunucu_ms })
);
ok('dağıtıcı döndü', masa().dagitici !== bitisDagitici, `${bitisDagitici} -> ${masa().dagitici}`);
ok('yeni elde dağıtım yeni', P.map((c) => c.okey.gorunum.el.length).sort().join(',') === '21,21,21,22');

// Yeni bağlanan izleyici anında durum alır
const geç = client('Gec'); await geç.ready; await sleep(400);
ok('geç gelen izleyici durum alır', geç.okey?.rol === 'izleyici');

// okey_sync: yalnız isteyene kendi görünümü
const n1 = P[1].raw.length, n0 = P[0].raw.length, nG = geç.raw.length;
P[1].send({ t: 'okey_sync' }); geç.send({ t: 'okey_sync' }); await sleep(300);
ok('okey_sync oyuncuya kendi görünümü', P[1].raw.length === n1 + 1 && P[1].okey.rol === 'oyuncu' && P[1].okey.gorunum.oyuncu === 1);
ok('okey_sync yalnız isteyene', P[0].raw.length === n0);
ok('okey_sync izleyiciye izleyici görünümü', geç.raw.length === nG + 1 && geç.okey.rol === 'izleyici');

// Oturum sürdürme: kopan oyuncu 120 sn içinde aynı jetonla dönerse oyun sürer
ok('welcome devam jetonu', typeof P[2].resume === 'string' && /^[0-9a-f]{32}$/.test(P[2].resume), String(P[2].resume));
const eskiId = P[2].id, jeton = P[2].resume;
P[2].ws.terminate(); await sleep(1200);
const awayP = P[0].last.players.find((p) => p.id === eskiId);
ok('kopan oyuncu dünyada away', awayP?.away === true && awayP?.seat === 2, JSON.stringify(awayP));
ok('kopmada okey iptal edilmedi', ![P[0], P[1], P[3], izci].some((c) => c.events.some((e) => e.t === 'okey_iptal')));
const kotu = client('Sahte', 'f'.repeat(32)); await kotu.ready; await sleep(400);
ok('yanlış jetonla devralınamaz', kotu.id !== eskiId && kotu.okey?.rol !== 'oyuncu' && kotu.resumed === false);
kotu.ws.close();
const donen = client('Ayse', jeton); await donen.ready; await sleep(500);
ok('aynı jetonla aynı kimlik', donen.id === eskiId && donen.resumed === true, `${eskiId} -> ${donen.id} resumed=${donen.resumed}`);
ok('dönünce aynı koltuk ve el', donen.okey?.rol === 'oyuncu' && donen.okey.gorunum.oyuncu === 2 && donen.me()?.seat === 2);
ok('dönünce away kalktı', P[0].last.players.find((p) => p.id === eskiId)?.away !== true);
P[2] = donen;
// Aynı jetonla ikinci sekme: eskisine 'replaced' gider, yenisi devralır
const ikinci = client('Ayse', jeton); await ikinci.ready; await sleep(500);
ok('ikinci sekme devralır, eskisine replaced', ikinci.id === eskiId && donen.events.some((e) => e.t === 'replaced'));
P[2] = ikinci;

// Oyun sürerken kalkma → iptal
P[3].send({ t: 'stand' }); await sleep(300);
ok('kalkınca herkese okey_iptal', [...P, izci, geç].every((c) => c.events.some((e) => e.t === 'okey_iptal' && e.masa === 0)));

// Masa 0 koltuklarını boşalt ve ilk faz istemcilerini kapat
for (const c of [P[0], P[1], P[2]]) c.send({ t: 'stand' });
await sleep(250);
for (const c of [...P, izci, geç]) c.ws.close();
await sleep(250);

// --- Faz 2: İki masa eşzamanlı oyun (8 istemci) + takımlı başlatma ---
const M0 = [client('M0_A'), client('M0_B'), client('M0_C'), client('M0_D')];
const M1 = [client('M1_A'), client('M1_B'), client('M1_C'), client('M1_D')];
const izci2 = client('Izci2');
await Promise.all([...M0, ...M1, izci2].map((c) => c.ready));
await sleep(400);

// Masa 0 ve Masa 1 sandalyelerine engel kutularından kaçınarak hesaplanan yol noktalarıyla yürü
const masa1 = OKEY_TABLES[1];
const izci2Hedef = [(masa0.x + masa1.x) / 2, Math.max(masa0.z, masa1.z) + 2.0];
await Promise.all([
  ...M0.map((c, i) => walkTo(c, [masa0.seats[i].standX, masa0.seats[i].standZ])),
  ...M1.map((c, i) => walkTo(c, [masa1.seats[i].standX, masa1.seats[i].standZ])),
  walkTo(izci2, izci2Hedef),
]);
await sleep(200);

for (let i = 0; i < 4; i++) {
  M0[i].send({ t: 'sit', masa: 0, seat: i });
  M1[i].send({ t: 'sit', masa: 1, seat: i });
  await sleep(150);
}
await sleep(250);
ok(
  'iki masa 8 koltuk dolu',
  M0.every((c, i) => c.me()?.koltuk?.masa === 0 && c.me()?.koltuk?.koltuk === i && c.me()?.seat === i) &&
    M1.every((c, i) => c.me()?.koltuk?.masa === 1 && c.me()?.koltuk?.koltuk === i && c.me()?.seat === i),
  JSON.stringify({ m0: M0.map((c) => c.me()?.koltuk), m1: M1.map((c) => c.me()?.koltuk) })
);

// Başka masanın 1. sandalyesi diğer masayı başlatamaz
M0[0].send({ t: 'okey_start', masa: 1, takimli: true }); await sleep(250);
ok('farklı masayı başlatma reddi', M0[0].errs().some((e) => e.masa === 1) && !M1[0].okey);

// Masa 0 takımsız, Masa 1 takımlı eşzamanlı başlatılır
M0[0].send({ t: 'okey_start', masa: 0, takimli: false });
M1[0].send({ t: 'okey_start', masa: 1, takimli: true });
await sleep(450);

ok(
  'masa 0 takımsız başladı',
  M0.every((c) => c.okey?.rol === 'oyuncu' && c.okey?.masa === 0 && c.okey?.takimli === false && c.okey?.defter?.takimli === false)
);
ok(
  'masa 1 takımlı başladı',
  M1.every((c) => c.okey?.rol === 'oyuncu' && c.okey?.masa === 1 && c.okey?.takimli === true && c.okey?.defter?.takimli === true)
);
ok(
  'izleyici iki masayı da görür',
  izci2.events.some((e) => e.t === 'okey_durum' && e.rol === 'izleyici' && e.masa === 0 && e.takimli === false) &&
    izci2.events.some((e) => e.t === 'okey_durum' && e.rol === 'izleyici' && e.masa === 1 && e.takimli === true)
);
ok(
  'masalar arası okey_durum sızmıyor',
  M0.every((c) => c.events.filter((e) => e.t === 'okey_durum').every((e) => e.masa === 0)) &&
    M1.every((c) => c.events.filter((e) => e.t === 'okey_durum').every((e) => e.masa === 1))
);

// Masa 0 hamlesi Masa 1'i etkilemez
const m1RawBefore = M1.map((c) => c.raw.length);
const m1SiraBefore = M1[0].okey.gorunum.masa.sira;
const m0Sira = M0[0].okey.gorunum.masa.sira;
const m0At = M0[m0Sira].okey.gorunum.el.find((t) => t.tas !== 'SahteOkey') || M0[m0Sira].okey.gorunum.el[0];
M0[m0Sira].hamle({ At: { tas: m0At.id } });
await sleep(300);
ok(
  'masa 0 hamlesi yalnız masa 0ı ilerletir',
  M0[0].okey.gorunum.masa.sira === (m0Sira + 1) % 4 &&
    M1[0].okey.gorunum.masa.sira === m1SiraBefore &&
    M1.every((c, i) => c.raw.length === m1RawBefore[i])
);

// Masa 1 hamlesi Masa 0'ı etkilemez
const m0RawBefore = M0.map((c) => c.raw.length);
const m0SiraAfter = M0[0].okey.gorunum.masa.sira;
const m1Sira = M1[0].okey.gorunum.masa.sira;
const m1At = M1[m1Sira].okey.gorunum.el.find((t) => t.tas !== 'SahteOkey') || M1[m1Sira].okey.gorunum.el[0];
M1[m1Sira].hamle({ At: { tas: m1At.id } });
await sleep(300);
ok(
  'masa 1 hamlesi yalnız masa 1i ilerletir',
  M1[0].okey.gorunum.masa.sira === (m1Sira + 1) % 4 &&
    M0[0].okey.gorunum.masa.sira === m0SiraAfter &&
    M0.every((c, i) => c.raw.length === m0RawBefore[i])
);

// Masa 0 iptal edilirse Masa 1 oynamaya devam eder
M0[0].send({ t: 'stand' });
await sleep(300);
const m1Next = M1[0].okey.gorunum.masa.sira;
M1[m1Next].hamle('DestedenCek');
await sleep(300);
ok(
  'masa 0 iptali masa 1i bozmaz',
  M0.every((c) => c.events.some((e) => e.t === 'okey_iptal' && e.masa === 0)) &&
    M1.every((c) => !c.events.some((e) => e.t === 'okey_iptal')) &&
    M1[m1Next].okey.gorunum.masa.tur_asamasi === 'Oynama'
);

for (const c of [...M0, ...M1]) c.send({ t: 'stand' });
await sleep(200);
for (const c of [...M0, ...M1, izci2]) c.ws.close();
await sleep(200);
console.log(results.join('\n'));
const fails = results.filter((r) => r.startsWith('KALDI')).length;
console.log(`\n${results.length - fails}/${results.length} geçti`);
process.exit(fails ? 1 : 0);
