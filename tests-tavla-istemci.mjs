// Tavla istemci saf fonksiyon ve başsız three testleri (sunucusuz)
// Çalıştırma: node tests-tavla-istemci.mjs

import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BEYAZ,
  SIYAH,
  TAVLA_OLCU,
  barKonumu,
  gorunumuCevir,
  hamleNiyeti,
  hamleOlustur,
  haneMerkezi,
  mutlakToPerspektif,
  niyetZarAdaylari,
  noktadakiYer,
  perspektifToMutlak,
  pulKonumu,
  rozetGerekli,
  toplamaKonumu,
  yerdenHedef,
  yerSayilari,
  zarAdi,
} from './client/src/tavla-flow.js';
import { createTavlaBoard3D } from './client/src/tavla-board3d.js';
import {
  TAVLA_MSG,
  acilisZarAtilabilir,
  bitisTuruEtiketi,
  createTavlaUI,
  zarAtilabilir,
  zarCipleri,
} from './client/src/tavla-ui.js';
import {
  TAVLA_RULES_SHORTCUT_CODE,
  TAVLA_RULES_SHORTCUT_LABEL,
  TAVLA_RULES_TABS,
  buildTavlaRules,
  createTavlaRulesPanel,
} from './client/src/tavla-kurallar.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
  } catch (err) {
    console.error(`BAŞARISIZ: ${name}`);
    throw err;
  }
  passed += 1;
}

// tahta.rs Tahta::baslangic ile aynı mutlak diziliş
function baslangicTahtasi() {
  const t = new Array(24).fill(0);
  t[23] = 2;
  t[12] = 5;
  t[7] = 3;
  t[5] = 5;
  t[0] = -2;
  t[11] = -5;
  t[16] = -3;
  t[18] = -5;
  return t;
}

function gorunum(ek = {}) {
  return {
    tahta: baslangicTahtasi(),
    bar: [0, 0],
    toplanan: [0, 0],
    sira: 'Beyaz',
    zarlar: null,
    kalan_zarlar: [],
    mac_puani: [0, 0],
    hedef_puan: 5,
    mac_kazanani: null,
    bitis: null,
    ...ek,
  };
}

// --- Perspektif ---
test('mutlak <-> perspektif dönüşümü tahta.rs ile aynı', () => {
  assert.equal(mutlakToPerspektif(BEYAZ, 0), 1);
  assert.equal(mutlakToPerspektif(BEYAZ, 23), 24);
  assert.equal(mutlakToPerspektif(SIYAH, 0), 24);
  assert.equal(mutlakToPerspektif(SIYAH, 23), 1);
  for (let i = 0; i < 24; i++) {
    for (const r of [BEYAZ, SIYAH]) assert.equal(perspektifToMutlak(r, mutlakToPerspektif(r, i)), i);
  }
  assert.equal(mutlakToPerspektif(BEYAZ, 24), null);
  assert.equal(perspektifToMutlak(SIYAH, 0), null);
});

test('başlangıç: her iki oyuncu kendi perspektifinde 24:2, 13:5, 8:3, 6:5 görür', () => {
  for (const r of [BEYAZ, SIYAH]) {
    const m = gorunumuCevir(gorunum(), r);
    assert.equal(m.perspektif, r);
    for (const [p, n] of [[24, 2], [13, 5], [8, 3], [6, 5]]) {
      assert.deepEqual(m.haneler[p], { renk: r, sayi: n }, `${r} hane ${p}`);
    }
    // Rakibin 6'sı bakanın 19'u
    assert.deepEqual(m.haneler[19], { renk: r === BEYAZ ? SIYAH : BEYAZ, sayi: 5 });
  }
});

test('izleyici Beyaz perspektifinden bakar, sırası olmaz', () => {
  const m = gorunumuCevir(gorunum(), null);
  assert.equal(m.perspektif, BEYAZ);
  assert.equal(m.benimRengim, null);
  assert.equal(m.benimSiram, false);
});

test('görünüm alanları eşlenir; geçersiz görünüm null', () => {
  const m = gorunumuCevir(
    gorunum({
      bar: [1, 2],
      toplanan: [3, 0],
      sira: 'Siyah',
      zarlar: [6, 5],
      kalan_zarlar: [5],
      mac_puani: [2, 1],
      bitis: { kazanan: 'Beyaz', puan: 2, tur: 'Mars' },
    }),
    SIYAH,
  );
  assert.deepEqual(m.bar, { Beyaz: 1, Siyah: 2 });
  assert.deepEqual(m.toplanan, { Beyaz: 3, Siyah: 0 });
  assert.deepEqual(m.zarlar, [6, 5]);
  assert.deepEqual(m.kalanZarlar, [5]);
  assert.deepEqual(m.macPuani, { Beyaz: 2, Siyah: 1 });
  assert.equal(m.hedefPuan, 5);
  assert.deepEqual(m.bitis, { kazanan: 'Beyaz', puan: 2, tur: 'Mars' });
  assert.equal(m.benimSiram, false, 'bitişte sıra yok');
  assert.equal(gorunumuCevir(null, BEYAZ), null);
  assert.equal(gorunumuCevir({ tahta: [1, 2] }, BEYAZ), null);
});

// --- Hane eşleme ---
test('ev (1..6) sağ altta, 13..24 üst sırada soldan sağa', () => {
  const h1 = haneMerkezi(1);
  const h6 = haneMerkezi(6);
  const h7 = haneMerkezi(7);
  const h12 = haneMerkezi(12);
  const h13 = haneMerkezi(13);
  const h24 = haneMerkezi(24);
  assert.ok(h1.x > h6.x && h6.x > 0, 'ev sağ yarıda, 1 en sağda');
  assert.ok(h7.x < 0 && h12.x < h7.x, '7..12 sol yarıda');
  assert.ok(h1.kenarZ > 0 && h12.kenarZ > 0, 'alt sıra bakana yakın (z>0)');
  assert.ok(h13.kenarZ < 0 && h24.kenarZ < 0, 'üst sıra');
  assert.ok(Math.abs(h13.x - h12.x) < 1e-9 && Math.abs(h24.x - h1.x) < 1e-9, '13 12nin, 24 1in karşısında');
  assert.equal(haneMerkezi(0), null);
});

test('pul yığını: 5 sırada, 6. pul üst kata yarım adım kaymış çıkar; rozet 5ten fazlada', () => {
  const a = pulKonumu(6, 0);
  const b = pulKonumu(6, 4);
  const c = pulKonumu(6, 5);
  assert.ok(b.z < a.z, 'alt sırada yığın merkeze doğru büyür');
  assert.ok(c.y > a.y, '6. pul üst katta');
  assert.ok(c.z < a.z && c.z > b.z, 'üst kat yarım adım kaymış');
  const ust = pulKonumu(20, 2);
  assert.ok(ust.z > pulKonumu(20, 0).z, 'üst sırada yığın +z yönüne büyür');
  assert.ok(Math.abs(pulKonumu(1, 4).z) > 0.005, '5 pul merkeze taşmaz');
  assert.equal(rozetGerekli(5), false);
  assert.equal(rozetGerekli(6), true);
});

test('bar ve toplama konumları bakan/rakip için ayrı yarılarda', () => {
  assert.ok(barKonumu(true, 0).z > 0 && barKonumu(false, 0).z < 0);
  assert.equal(barKonumu(true, 0).x, 0);
  const t0 = toplamaKonumu(true, 0);
  const t14 = toplamaKonumu(true, 14);
  assert.ok(t0.x > 0.35 && t0.z > 0 && t14.z > 0 && t14.z < t0.z);
  assert.ok(toplamaKonumu(false, 0).z < 0);
});

test('noktadakiYer hane merkezlerini, barı ve tepsiyi doğru bulur', () => {
  for (let p = 1; p <= 24; p++) {
    const k = pulKonumu(p, 1);
    assert.deepEqual(noktadakiYer(k.x, k.z), { tip: 'hane', hane: p });
  }
  assert.deepEqual(noktadakiYer(0, 0.1), { tip: 'bar' });
  const t = toplamaKonumu(true, 3);
  assert.deepEqual(noktadakiYer(t.x, t.z), { tip: 'toplama' });
  assert.equal(noktadakiYer(0, 2), null);
});

test('yerSayilari tüm 15+15 pulu sayar', () => {
  const m = gorunumuCevir(gorunum(), BEYAZ);
  const s = yerSayilari(m);
  const top = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  assert.equal(top(s.Beyaz), 15);
  assert.equal(top(s.Siyah), 15);
  assert.equal(s.Beyaz.h6, 5);
  assert.equal(s.Siyah.h19, 5);
});

// --- Zar adları ---
test('zar adları (21 kombinasyon, sıra önemsiz)', () => {
  assert.equal(zarAdi(1, 1), 'Hep Yek');
  assert.equal(zarAdi(2, 2), 'Dubara');
  assert.equal(zarAdi(3, 3), 'Dü Se');
  assert.equal(zarAdi(4, 4), 'Dört Cihar');
  assert.equal(zarAdi(5, 5), 'Dü Beş');
  assert.equal(zarAdi(6, 6), 'Düşeş');
  assert.equal(zarAdi(1, 2), 'Yek-i Dü');
  assert.equal(zarAdi(3, 1), 'Se Yek');
  assert.equal(zarAdi(2, 3), 'Seba-i Dü');
  assert.equal(zarAdi(4, 1), 'Cihar-ı Yek');
  assert.equal(zarAdi(4, 2), 'Cihar-i Dü');
  assert.equal(zarAdi(3, 4), 'Cihar-ü Se');
  assert.equal(zarAdi(5, 1), 'Penc-i Yek');
  assert.equal(zarAdi(5, 2), 'Penc-i Dü');
  assert.equal(zarAdi(5, 3), 'Penc-ü Se');
  assert.equal(zarAdi(4, 5), 'Cihar-ü Penc');
  assert.equal(zarAdi(6, 1), 'Şeş-i Yek');
  assert.equal(zarAdi(2, 6), 'Şeş-i Dü');
  assert.equal(zarAdi(6, 3), 'Şeş-ü Se');
  assert.equal(zarAdi(6, 4), 'Şeş Cihar');
  assert.equal(zarAdi(5, 6), 'Şeş Beş');
  const hepsi = new Set();
  for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) hepsi.add(zarAdi(a, b));
  assert.equal(hepsi.size, 21);
  assert.equal(zarAdi(0, 3), null);
  assert.equal(zarAdi(7, 1), null);
});

// --- Hamle niyeti ---
test('normal hamle: mesafe = kaynak - hedef, serde biçimi', () => {
  assert.deepEqual(hamleNiyeti({ kaynak: 13, hedef: 8, kalanZarlar: [5, 3] }), {
    kaynak: { Hane: 13 },
    hedef: { Hane: 8 },
    zar: 5,
  });
  assert.equal(hamleNiyeti({ kaynak: 13, hedef: 9, kalanZarlar: [5, 3] }), null, 'eşleşen zar yok');
  assert.equal(hamleNiyeti({ kaynak: 8, hedef: 13, kalanZarlar: [5] }), null, 'geri hamle yok');
  assert.equal(hamleNiyeti({ kaynak: 13, hedef: 2, kalanZarlar: [5, 6] }), null, 'iki zarlık birleşik hamle niyeti üretilmez');
  assert.deepEqual(hamleNiyeti({ kaynak: 10, hedef: 6, kalanZarlar: [4, 4, 4] }).zar, 4, 'çift');
});

test('bardan giriş: zar = 25 - hedef', () => {
  assert.deepEqual(hamleNiyeti({ kaynak: 'bar', hedef: 22, kalanZarlar: [3, 6] }), {
    kaynak: 'Bar',
    hedef: { Hane: 22 },
    zar: 3,
  });
  assert.equal(hamleNiyeti({ kaynak: 'bar', hedef: 17, kalanZarlar: [3, 6] }), null);
});

test('toplama: tam zar tercih edilir; yoksa büyük zar; belirsizde null + adaylar', () => {
  assert.deepEqual(hamleNiyeti({ kaynak: 4, hedef: 'topla', kalanZarlar: [6, 4] }), {
    kaynak: { Hane: 4 },
    hedef: 'Topla',
    zar: 4,
  });
  assert.equal(hamleNiyeti({ kaynak: 3, hedef: 'topla', kalanZarlar: [5] }).zar, 5);
  assert.deepEqual(niyetZarAdaylari({ kaynak: 3, hedef: 'topla', kalanZarlar: [6, 5] }), [5, 6]);
  assert.equal(hamleNiyeti({ kaynak: 3, hedef: 'topla', kalanZarlar: [6, 5] }), null, 'belirsiz');
  assert.deepEqual(niyetZarAdaylari({ kaynak: 3, hedef: 'topla', kalanZarlar: [2, 1] }), [], 'küçük zarla toplanmaz');
  assert.equal(hamleNiyeti({ kaynak: 9, hedef: 'topla', kalanZarlar: [6] }), null, 'evin dışından toplama yok');
  assert.equal(hamleNiyeti({ kaynak: 'bar', hedef: 'topla', kalanZarlar: [6] }), null);
});

test('toplama: daha gerideki hanede pul varsa büyük zar aday değil (model ile)', () => {
  const t = new Array(24).fill(0);
  t[2] = 3; // Beyaz hane 3
  t[4] = 2; // Beyaz hane 5
  const m = gorunumuCevir(gorunum({ tahta: t, toplanan: [10, 0] }), BEYAZ);
  assert.deepEqual(niyetZarAdaylari({ kaynak: 3, hedef: 'topla', kalanZarlar: [6], model: m }), []);
  assert.deepEqual(niyetZarAdaylari({ kaynak: 5, hedef: 'topla', kalanZarlar: [6], model: m }), [6]);
});

test('hamleOlustur ve yerdenHedef', () => {
  assert.deepEqual(hamleOlustur(3, 'topla', 6), { kaynak: { Hane: 3 }, hedef: 'Topla', zar: 6 });
  assert.equal(hamleOlustur(3, 'topla', 7), null);
  assert.equal(yerdenHedef({ tip: 'toplama' }), 'topla');
  assert.equal(yerdenHedef({ tip: 'hane', hane: 7 }), 7);
  assert.equal(yerdenHedef({ tip: 'bar' }), null);
  assert.equal(yerdenHedef(null), null);
});

// --- UI saf yardımcıları ---
test('UI: mesaj sabitleri, zar çipleri, zar at koşulu, bitiş etiketi', () => {
  assert.equal(TAVLA_MSG.OTUR, 'tavla_otur');
  assert.equal(TAVLA_MSG.KALK, 'tavla_kalk');
  assert.equal(TAVLA_MSG.ZAR, 'tavla_zar');
  assert.equal(TAVLA_MSG.HAMLE, 'tavla_hamle');
  assert.equal(TAVLA_MSG.HAZIR, 'tavla_hazir');
  assert.equal(TAVLA_MSG.START, 'tavla_start');
  assert.deepEqual(zarCipleri([6, 5], [5]), [
    { deger: 6, kullanildi: true },
    { deger: 5, kullanildi: false },
  ]);
  assert.deepEqual(
    zarCipleri([3, 3], [3, 3]).map((c) => c.kullanildi),
    [true, true, false, false],
  );
  assert.equal(zarAtilabilir(gorunumuCevir(gorunum(), BEYAZ)), true);
  assert.equal(zarAtilabilir(gorunumuCevir(gorunum(), SIYAH)), false);
  assert.equal(zarAtilabilir(gorunumuCevir(gorunum({ zarlar: [1, 2], kalan_zarlar: [1, 2] }), BEYAZ)), false);
  assert.equal(acilisZarAtilabilir(gorunumuCevir(gorunum(), BEYAZ), { beyaz: null, siyah: null }), true);
  assert.equal(acilisZarAtilabilir(gorunumuCevir(gorunum(), BEYAZ), { beyaz: 4, siyah: null }), false);
  assert.equal(acilisZarAtilabilir(gorunumuCevir(gorunum(), SIYAH), { beyaz: 4, siyah: null }), true);
  assert.equal(acilisZarAtilabilir(gorunumuCevir(gorunum(), null), { beyaz: null, siyah: null }), false);
  assert.equal(bitisTuruEtiketi('KatmerliMars'), 'Katmerli Mars');
  assert.equal(bitisTuruEtiketi('Mars'), 'Mars');
  assert.equal(bitisTuruEtiketi('Normal'), 'Normal');
});

// --- Başsız three: board3d ---
function kur(rotationY = 0) {
  const scene = new THREE.Scene();
  const board = createTavlaBoard3D({ THREE, scene, position: { x: 2, y: 0.88, z: -1 }, rotationY });
  return { scene, board };
}

function isinYukaridan(board, yerel) {
  board.group.updateMatrixWorld(true);
  const dunya = new THREE.Vector3(yerel.x, yerel.y, yerel.z).applyMatrix4(board.group.matrixWorld);
  const rc = new THREE.Raycaster();
  rc.set(dunya.clone().add(new THREE.Vector3(0, 1, 0)), new THREE.Vector3(0, -1, 0));
  return rc;
}

test('board3d başsız kurulur, update tüm pulları yerleştirir', () => {
  const { scene, board } = kur();
  assert.ok(scene.children.includes(board.group));
  assert.equal(board.update(gorunum(), BEYAZ), true);
  const d = board.durum();
  assert.equal(d.pullar.length, 30);
  assert.equal(d.pullar.filter((p) => !p.gizli).length, 30);
  assert.equal(d.pullar.filter((p) => p.renk === BEYAZ && p.anahtar === 'h6').length, 5);
  assert.equal(d.pullar.filter((p) => p.renk === SIYAH && p.anahtar === 'h19').length, 5);
  assert.equal(d.zarlar, null);
  assert.equal(board.update({ bozuk: true }, BEYAZ), false);
  board.dispose();
  assert.ok(!scene.children.includes(board.group));
});

test('board3d pickAt: pul, boş hane, bar, toplama (döndürülmüş tahta)', () => {
  const { board } = kur(Math.PI / 3);
  board.update(gorunum(), BEYAZ);
  const p = pulKonumu(13, 4);
  const pk = board.pickAt(isinYukaridan(board, p));
  assert.equal(pk.tip, 'pul');
  assert.equal(pk.renk, BEYAZ);
  assert.deepEqual(pk.yer, { tip: 'hane', hane: 13 });
  assert.equal(pk.ust, true);
  const bos = pulKonumu(3, 0);
  assert.deepEqual(board.pickAt(isinYukaridan(board, bos)), { tip: 'hane', hane: 3 });
  assert.deepEqual(board.pickAt(isinYukaridan(board, p), { pullar: false }), { tip: 'hane', hane: 13 });
  assert.deepEqual(board.pickAt(isinYukaridan(board, { x: 0, y: 0.05, z: 0.12 })), { tip: 'bar' });
  const t = toplamaKonumu(true, 2);
  assert.deepEqual(board.pickAt(isinYukaridan(board, t)), { tip: 'toplama' });
  board.dispose();
});

test('board3d Siyah perspektifi: Siyahın evi sağ altta', () => {
  const { board } = kur();
  board.update(gorunum(), SIYAH);
  const pk = board.pickAt(isinYukaridan(board, pulKonumu(6, 0)));
  assert.equal(pk.renk, SIYAH);
  assert.deepEqual(pk.yer, { tip: 'hane', hane: 6 });
  board.dispose();
});

test('board3d hamle animasyonu ve kırılan pul bara gider', () => {
  const { board } = kur();
  const t = new Array(24).fill(0);
  t[7] = 2; // Beyaz 8
  t[4] = -1; // Siyah tek pul, Beyaz 5 hanesinde
  t[0] = -14;
  t[23] = 13;
  const g1 = gorunum({ tahta: t });
  board.tick(0);
  board.update(g1, BEYAZ);
  const t2 = [...t];
  t2[7] = 1;
  t2[4] = 1; // Beyaz 8→5 kırdı
  board.update(gorunum({ tahta: t2, bar: [0, 1], sira: 'Beyaz', zarlar: [3, 1], kalan_zarlar: [1] }), BEYAZ);
  let d = board.durum();
  const kirik = d.pullar.find((p) => p.renk === SIYAH && p.anahtar === 'bar');
  assert.ok(kirik, 'Siyah pul bara atandı');
  assert.ok(kirik.animasyonda);
  assert.deepEqual(d.zarlar, [3, 1]);
  board.tick(5000);
  d = board.durum();
  const kirik2 = d.pullar.find((p) => p.renk === SIYAH && p.anahtar === 'bar');
  const hedef = barKonumu(false, 0);
  assert.ok(!kirik2.animasyonda);
  assert.ok(Math.abs(kirik2.poz.z - hedef.z) < 1e-9 && Math.abs(kirik2.poz.x - hedef.x) < 1e-9);
  const yeni5 = d.pullar.find((p) => p.renk === BEYAZ && p.anahtar === 'h5');
  assert.ok(Math.abs(yeni5.poz.z - pulKonumu(5, 0).z) < 1e-9);
  board.dispose();
});

test('board3d sürükleme: yalnız kendi pulu, bırakılan yer döner', () => {
  const { board } = kur();
  board.tick(0);
  board.update(gorunum({ zarlar: [5, 3], kalan_zarlar: [5, 3] }), BEYAZ);
  // Rakip pulu sürüklenemez
  assert.equal(board.beginDrag({ tip: 'hane', hane: 19 }), null);
  const bd = board.beginDrag(board.pickAt(isinYukaridan(board, pulKonumu(13, 0))));
  assert.deepEqual(bd, { kaynak: 13 });
  assert.equal(board.durum().surukleniyor, true);
  const hedef = pulKonumu(8, 3);
  const yerD = board.updateDrag(isinYukaridan(board, hedef));
  assert.deepEqual(yerD, { tip: 'hane', hane: 8 });
  const son = board.endDrag(true);
  assert.deepEqual(son, { kaynak: 13, yer: { tip: 'hane', hane: 8 } });
  assert.deepEqual(hamleNiyeti({ kaynak: son.kaynak, hedef: yerdenHedef(son.yer), kalanZarlar: [5, 3] }), {
    kaynak: { Hane: 13 },
    hedef: { Hane: 8 },
    zar: 5,
  });
  // Sunucu yanıt vermezse pul yerine döner
  board.tick(2000);
  board.tick(3000);
  const d = board.durum();
  assert.equal(d.pullar.filter((p) => p.renk === BEYAZ && p.anahtar === 'h13').length, 5);
  assert.ok(d.pullar.every((p) => !p.animasyonda));
  // İzleyici sürükleyemez
  board.update(gorunum(), null);
  assert.equal(board.beginDrag({ tip: 'hane', hane: 13 }), null);
  board.dispose();
});

test('board3d: sürüklerken gelen onay eldeki pulu düşürmez, sıra geçerse bırakır', () => {
  const { board } = kur();
  board.tick(0);
  const t0 = new Array(24).fill(0);
  t0[12] = 5;
  t0[23] = 10;
  t0[0] = -15;
  const g = (t, ek = {}) => gorunum({ tahta: t, sira: BEYAZ, zarlar: [3, 2], kalan_zarlar: [3, 2], ...ek });
  board.update(g(t0), BEYAZ);
  // 1. pul 13 -> 10 bırakılır (onay bekliyor), 2. pul aynı haneden alınır
  assert.deepEqual(board.beginDrag({ tip: 'hane', hane: 13 }), { kaynak: 13 });
  const on = haneMerkezi(10);
  board.updateDrag(isinYukaridan(board, { x: on.x, y: 0, z: on.z }));
  assert.ok(board.endDrag(true));
  assert.deepEqual(board.beginDrag({ tip: 'hane', hane: 13 }), { kaynak: 13 });
  // 1. hamlenin onayı sürükleme ortasında gelir
  const t1 = [...t0];
  t1[12] = 4;
  t1[9] = 1;
  board.update(g(t1, { kalan_zarlar: [2] }), BEYAZ);
  assert.equal(board.durum().surukleniyor, true);
  const onbir = haneMerkezi(11);
  board.updateDrag(isinYukaridan(board, { x: onbir.x, y: 0, z: onbir.z }));
  const son = board.endDrag(true);
  assert.equal(son.kaynak, 13);
  assert.deepEqual(yerdenHedef(son.yer), yerdenHedef({ tip: 'hane', hane: 11 }));
  // Sıra rakibe geçince eldeki pul bırakılır
  board.beginDrag({ tip: 'hane', hane: 24 });
  assert.equal(board.durum().surukleniyor, true);
  board.update(g(t1, { sira: SIYAH, zarlar: null, kalan_zarlar: [] }), BEYAZ);
  assert.equal(board.durum().surukleniyor, false);
  board.dispose();
});

test('board3d zar atışı verilen sonuçla biter; rozet 5ten fazla pulda', () => {
  const { board } = kur();
  board.tick(0);
  const t = new Array(24).fill(0);
  t[5] = 9;
  t[23] = 6;
  t[0] = -15;
  board.update(gorunum({ tahta: t }), BEYAZ);
  const roz = board.durum().rozetler;
  assert.deepEqual(roz.map((r) => r.hane).sort((a, b) => a - b), [1, 6, 24]);
  assert.equal(board.rollDice([6, 6]), true);
  assert.equal(board.rollDice([0, 6]), false);
  board.tick(3000);
  assert.deepEqual(board.durum().zarlar, [6, 6]);
  // Üstte 6 olmalı: zarın +y yönü (yerel) 6 yüzünün normaliyle eşleşir
  const zarMesh = board.group.children.filter((c) => c.isMesh && Array.isArray(c.material) && c.material.length === 6);
  assert.equal(zarMesh.length, 2);
  for (const z of zarMesh) {
    const yukari = new THREE.Vector3(0, -1, 0).applyQuaternion(z.quaternion); // 6 = -y yüzü (yerel)
    assert.ok(yukari.y > 0.999, 'zarın 6 yüzü yukarıda');
  }
  board.dispose();
});

// --- Tavla kurallar ve "Nasıl oynanır" paneli (başsız içerik testi) ---
test('tavla-kurallar: buildTavlaRules iki sekme, temel maddeler, kontroller ve kuralları üretir', () => {
  assert.equal(TAVLA_RULES_SHORTCUT_CODE, 'KeyK');
  assert.equal(TAVLA_RULES_SHORTCUT_LABEL, 'K');
  assert.deepEqual(TAVLA_RULES_TABS, ['nasil', 'kurallar']);

  const def = buildTavlaRules();
  assert.ok(def.modLine.includes('5 puanlık maç'));
  assert.ok(def.modLine.includes('Katmerli mars kapalı'));
  assert.ok(buildTavlaRules({ hedefPuan: 3 }).modLine.includes('3 puanlık maç'));
  assert.ok(buildTavlaRules({ hedefPuan: 7 }).modLine.includes('7 puanlık maç'));
  assert.ok(buildTavlaRules({ hedefPuan: 4 }).modLine.includes('5 puanlık maç'));

  assert.equal(def.tabs.length, 2);
  assert.equal(def.tabs[0].id, 'nasil');
  assert.equal(def.tabs[0].etiket, 'Nasıl oynanır');
  assert.equal(def.tabs[1].id, 'kurallar');
  assert.equal(def.tabs[1].etiket, 'Kurallar');

  for (const tab of def.tabs) {
    assert.ok(Array.isArray(tab.sections) && tab.sections.length > 0);
    for (const sec of tab.sections) {
      assert.equal(typeof sec.baslik, 'string');
      assert.ok(sec.baslik.trim().length > 0);
      assert.ok(Array.isArray(sec.maddeler) && sec.maddeler.length > 0);
      for (const m of sec.maddeler) {
        assert.equal(typeof m, 'string');
        assert.ok(m.trim().length > 0);
      }
    }
  }

  // (a) Nasıl oynanır: 5-7 adımlık özet + kontroller
  const adimSec = def.tabs[0].sections[0];
  assert.ok(adimSec.maddeler.length >= 5 && adimSec.maddeler.length <= 7);
  const nasilText = def.tabs[0].sections.flatMap((s) => s.maddeler).join('\n');
  assert.ok(nasilText.includes('zar at'));
  assert.ok(nasilText.includes('sürükle'));
  assert.ok(nasilText.includes('4 hamle'));
  assert.ok(nasilText.includes('bara'));
  assert.ok(nasilText.includes('15 pulu ilk toplayan'));
  assert.ok(nasilText.includes('Space'));
  assert.ok(nasilText.includes('Q tuşu'));
  assert.ok(nasilText.includes(`${TAVLA_RULES_SHORTCUT_LABEL} tuşu`));
  assert.ok(nasilText.includes('ESC'));

  // (b) Kurallar: KURALLAR.md kesin + varsayılan kararlar
  const kuralText = def.tabs[1].sections.flatMap((s) => s.maddeler).join('\n');
  assert.ok(kuralText.includes('Açılış'));
  assert.ok(kuralText.includes('Zorunlu oynama'));
  assert.ok(kuralText.includes('kapı'));
  assert.ok(kuralText.includes('25−N'));
  assert.ok(kuralText.includes('toplama'));
  assert.ok(kuralText.includes('mars 2 puan'));
  assert.ok(kuralText.includes('katmerli mars'));
  assert.ok(kuralText.includes('5 puana'));
  assert.ok(kuralText.includes('45 sn'));
  assert.ok(kuralText.includes('ikinci süre dolumu maçı kaybettirir'));
  assert.ok(kuralText.includes('Zar atmak sayacı sıfırlamaz'));
  assert.ok(kuralText.includes('(gele) sıranın otomatik geçmesi süre dolumu sayılmaz'));
  assert.ok(kuralText.includes('geri alma yoktur'));

  // Dönen kopyalar kaynak veriyi bozmaz
  const prevLen = def.tabs[0].sections[0].maddeler.length;
  def.tabs[0].sections[0].maddeler.push('ekstra');
  assert.equal(buildTavlaRules().tabs[0].sections[0].maddeler.length, prevLen);
});

test('tavla-kurallar: createTavlaRulesPanel başsız (DOMsuz) ortamda güvenli çalışır', () => {
  const panel = createTavlaRulesPanel();
  assert.equal(panel.isOpen(), false);
  assert.equal(panel.getTab(), 'nasil');
  assert.equal(panel.setTab('kurallar'), true);
  assert.equal(panel.getTab(), 'kurallar');
  assert.equal(panel.setTab('bilinmeyen'), false);
  assert.equal(panel.getTab(), 'kurallar');
  assert.equal(panel.close(), false);
  panel.setMatch({ hedefPuan: 7 });
  panel.toggle();
  assert.equal(panel.isOpen(), false, 'DOM olmadan açık durumuna geçmez');
  panel.dispose();
});

// --- createTavlaUI: 25 Hz tekrar eden aynı durum (sahte DOM) ---
test('tavla-ui: aynı durum düğmeleri yeniden kurmaz, sayaç işler, kayıp istek kilitlemez', () => {
  class Oge {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.cocuklar = [];
      this.style = {};
      this.dinleyici = {};
      this.sinif = new Set();
      this.classList = {
        add: (...c) => c.forEach((x) => this.sinif.add(x)),
        remove: (...c) => c.forEach((x) => this.sinif.delete(x)),
        toggle: (c, v) => (v ? this.sinif.add(c) : this.sinif.delete(c)),
        contains: (c) => this.sinif.has(c),
      };
    }
    set className(v) {
      this.sinif = new Set(String(v).split(/\s+/).filter(Boolean));
    }
    set textContent(v) {
      this.cocuklar = [];
      this.metin = String(v);
    }
    get textContent() {
      return (this.metin || '') + this.cocuklar.map((c) => c.textContent).join('');
    }
    appendChild(c) {
      this.cocuklar.push(c);
      return c;
    }
    append(...c) {
      this.cocuklar.push(...c);
    }
    replaceChildren(...c) {
      this.cocuklar = c;
    }
    setAttribute() {}
    removeAttribute() {}
    addEventListener(t, f) {
      this.dinleyici[t] = f;
    }
    removeEventListener() {}
    remove() {}
    focus() {}
    contains() {
      return false;
    }
    querySelector() {
      return null;
    }
    querySelectorAll() {
      return [];
    }
  }
  const bul = (o, f) => (f(o) ? o : o.cocuklar.reduce((r, c) => r || bul(c, f), null));
  const eski = { window: globalThis.window, document: globalThis.document };
  globalThis.document = {
    createElement: (t) => new Oge(t),
    head: new Oge('head'),
    body: new Oge('body'),
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    activeElement: null,
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  let ui = null;
  try {
    let simdi = 1000;
    const giden = [];
    ui = createTavlaUI({ send: (m) => giden.push(m), now: () => simdi });
    const dugme = (m) => bul(ui.root, (o) => o.tagName === 'BUTTON' && o.textContent.includes(m));
    const sayac = () => bul(ui.root, (o) => o.sinif.has('tavla-timer')).textContent;

    ui.update(null, BEYAZ, { oturuyor: true, masa: 0, ikiKoltukDolu: true });
    const bas = dugme('Maçı başlat');
    ui.update(null, BEYAZ, { oturuyor: true, masa: 0, ikiKoltukDolu: true });
    assert.equal(dugme('Maçı başlat'), bas, 'aynı durumda düğme korunur');

    const g = gorunum({ sira: BEYAZ, zarlar: null, kalan_zarlar: [] });
    const ek = (sunucuMs, ad = 'Ali') => ({
      oturuyor: true,
      sunucuMs,
      siraBitisMs: 45000 + 5000,
      adlar: { Beyaz: ad },
    });
    ui.update(g, BEYAZ, ek(5000));
    assert.equal(sayac(), '45');
    simdi += 20000;
    ui.update(g, BEYAZ, ek(5000, 'Ali2')); // ad değişse de saat başa sarmaz
    assert.equal(sayac(), '25');

    // Sırası gelen oyuncu kopuk: süre durur, sayaç yerel saatle geri saymaz
    const durduEk = { oturuyor: true, sunucuMs: 30000, siraBitisMs: 30000 + 18000, sureDurdu: true, adlar: { Beyaz: 'Ali' } };
    ui.update(g, BEYAZ, durduEk);
    assert.equal(sayac(), '18');
    const sayacOge = () => bul(ui.root, (o) => o.sinif.has('tavla-timer'));
    assert.ok(sayacOge().sinif.has('paused'), 'duran sayaç ayrı görünür');
    simdi += 10000;
    ui.update(g, BEYAZ, { ...durduEk, adlar: { Beyaz: 'Ali3' } });
    assert.equal(sayac(), '18', 'durmuşken yerel saat ilerlese de sayaç sabit');
    // Dönüş: süre kalan yerden işler
    ui.update(g, BEYAZ, { oturuyor: true, sunucuMs: 40000, siraBitisMs: 40000 + 18000, adlar: { Beyaz: 'Ali' } });
    assert.equal(sayac(), '18');
    assert.ok(!sayacOge().sinif.has('paused'));
    simdi += 3000;
    ui.update(g, BEYAZ, { oturuyor: true, sunucuMs: 40000, siraBitisMs: 40000 + 18000, adlar: { Beyaz: 'Ali4' } });
    assert.equal(sayac(), '15');

    dugme('Zar At').dinleyici.click();
    assert.deepEqual(giden, [{ t: TAVLA_MSG.ZAR }]);
    assert.equal(dugme('Zar At').disabled, true);
    ui.istekReddedildi();
    assert.equal(dugme('Zar At').disabled, false);
    dugme('Zar At').dinleyici.click();
    ui.update(g, BEYAZ, ek(30000)); // yeniden bağlanma: aynı sıra, yeni sunucu zamanı
    assert.equal(dugme('Zar At').disabled, false);

    ui.oyunBitti({ kazanan: BEYAZ, puan: 2, tur: 'Mars' });
    assert.ok(ui.root.textContent.includes('Oyunu kazandın · '));
    assert.ok(ui.root.textContent.includes('2 puan'));
  } finally {
    if (ui) ui.dispose();
    globalThis.window = eski.window;
    globalThis.document = eski.document;
  }
});

test('sürüklemede pul, imlecin gösterdiği haneye düşer (oturan kamera açısı)', () => {
  for (const k of [1, 1.55]) {
    for (let hane = 1; hane <= 24; hane++) {
      for (const derinlik of [0.05, 0.13, 0.2]) {
        const { board } = kur();
        board.update(gorunum(), BEYAZ);
        board.group.updateMatrixWorld(true);
        const m = haneMerkezi(hane);
        const hedef = board.group.localToWorld(
          new THREE.Vector3(m.x, TAVLA_OLCU.tabanY, m.satir === 'alt' ? derinlik : -derinlik),
        );
        // main.js getTavlaSeatedCameraPose ile aynı yerel konum
        const goz = board.group.localToWorld(new THREE.Vector3(0.03, 0.58 * k, 0.74 * k));
        const rc = new THREE.Raycaster(goz, hedef.sub(goz).normalize());
        assert.ok(board.beginDrag({ tip: 'hane', hane: 6 }));
        board.updateDrag(rc);
        const son = board.endDrag(true);
        assert.deepEqual(son.yer, { tip: 'hane', hane }, `hane ${hane}, derinlik ${derinlik}, kamera ${k}`);
      }
    }
  }
});

console.log(`tests-tavla-istemci: ${passed} test geçti`);
