// 101 Okey uçtan uca protokol testi: 4 oyuncu + 1 izleyici, gerçek sunucuya karşı.
// Kullanım: node tests-okey.mjs <depo-kökü-mutlak-yol> [ws-url]
import { createRequire } from 'module';
import path from 'path';
const require = createRequire(path.resolve(process.argv[2] || '.') + '/package.json');
const WebSocket = require('ws');
const URL = process.argv[3] || 'ws://127.0.0.1:3001/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, cond, extra = '') => results.push(`${cond ? 'GEÇTİ' : 'KALDI'}  ${name} ${extra}`);
process.on('uncaughtException', (e) => { console.log(results.join('\n')); console.log('\nÇÖKTÜ:', e.message); process.exit(1); });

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
// Sunucudaki SEATS stand_x/stand_z (server-rs/src/world.rs); izleyici masanın yanında durur.
// Masa kutusu düz yolu kestiği için yol noktalarıyla etrafından dolaşılır.
const YOL = [[[-3.5, 1.5], [-3.5, -4.55], [0, -4.55]], [[2.55, 1.5], [2.55, -2.0]], [[0, 0.55]], [[-2.55, 1.5], [-2.55, -2.0]], [[1.5, 0.6]]];
await Promise.all([...P, izci].map(async (c, i) => { for (const [x, z] of YOL[i]) await c.walk(x, z); }));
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
  if (g.masa.tur_asamasi === 'Cekme') P[s].hamle('DestedenCek');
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
// GDD 6.7: deste biterse el sayılmaz, aynı dağıtıcı yeniden dağıtır.
const bitisDagitici = masa().dagitici;
ok('deste bitişi el sayılmaz', P[0].okey.defter.tamamlanan_el === 0 && P[0].okey.defter.el_gecmisi.length === 1, `tamamlanan=${P[0].okey.defter.tamamlanan_el} gecmis=${P[0].okey.defter.el_gecmisi.length}`);
ok('ceza deftere işlendi', JSON.stringify(P[0].okey.defter.el_gecmisi).includes('SoldanAlamadi'), JSON.stringify(P[0].okey.defter.toplamlar));
for (let i = 0; i < 80 && masa().durum !== 'DevamEdiyor'; i++) await sleep(100);
ok('yeni el otomatik başladı', masa().durum === 'DevamEdiyor' && P[0].okey.defter.aktif_el_no === 1, `aktif=${P[0].okey.defter.aktif_el_no}`);
ok('aynı dağıtıcı yeniden dağıttı', masa().dagitici === bitisDagitici, `${bitisDagitici} -> ${masa().dagitici}`);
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
ok('kalkınca herkese okey_iptal', [...P, izci, geç].every((c) => c.events.some((e) => e.t === 'okey_iptal')));

for (const c of [...P, izci, geç]) c.ws.close();
await sleep(200);
console.log(results.join('\n'));
const fails = results.filter((r) => r.startsWith('KALDI')).length;
console.log(`\n${results.length - fails}/${results.length} geçti`);
process.exit(fails ? 1 : 0);
