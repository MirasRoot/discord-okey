// Blackjack istemci testleri (sunucusuz; saf akış, 3D masa başsız kurulum, kart atlası UV sınırları, UI sabitleri)
// Çalıştırma: node tests-blackjack-istemci.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {
  asamaEtiketi,
  bahisEkle,
  bahisGecerli,
  BJ_AYAR,
  BJ_KURAL_MADDELERI,
  BJ_NASIL_OYNANIR,
  createBlackjackResumeGuard,
  createClockAnchor,
  durumEtiketi,
  elDegeri,
  elDegerMetni,
  elSonucu,
  ETIKET,
  FIS_CIZIM_DEGERLERI,
  FIS_DEGERLERI,
  fisAyristir,
  gorunumuNormalizeEt,
  gorunurDugmeler,
  HAMLE,
  handleBlackjackServerMsg,
  kartDegeri,
  kartMetni,
  kisayolHamlesi,
  KOLTUK_SAYISI,
  koltukBul,
  koltukOturulabilirMi,
  netMetni,
  normalizeKart,
  normalizeRenk,
  normalizeRutbe,
  RENKLER,
  sayacBilgisi,
  sigortaMiktari,
  siradakiEl,
  sonucEtiketi,
} from './client/src/blackjack-flow.js';
import { createAdminPanel } from './client/src/admin.js';
import {
  arkaUV,
  ATLAS_H,
  ATLAS_W,
  fisUV,
  getKartAtlasi,
  KART_PX_H,
  KART_PX_W,
  kartUV,
} from './client/src/blackjack-kart.js';
import {
  AYAKKABI_POS,
  createBlackjackTable3D,
  FIS_R,
  getBlackjackCameraPose,
  HALKA_R,
  KART_H,
  KART_W,
  KECE_Y,
  koltukAcisi,
  koltukNoktasi,
  krupiyeKartKonumu,
  oyuncuKartKonumu,
} from './client/src/blackjack-masa3d.js';
import { BLACKJACK_SEAT_SPOTS, GAME_ZONES } from './client/src/constants.js';
import { BJ_MSG, createBlackjackUI } from './client/src/blackjack-ui.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
}

function makeKoltuk(override = {}) {
  return {
    id: 'p1',
    ad: 'Miraç',
    fis: 1000,
    bahis: 0,
    sigorta: null,
    eller: [],
    son_net: null,
    ...override,
  };
}

function makeGorunum(override = {}) {
  const koltuklar = [null, null, null, null, null];
  if (override.koltuklar) {
    for (let i = 0; i < KOLTUK_SAYISI; i++) koltuklar[i] = override.koltuklar[i] ?? null;
  }
  return gorunumuNormalizeEt({
    asama: 'Bahis',
    sira: null,
    krupiye: { kartlar: [], toplam: null },
    kalan_kart: 312,
    ayarlar: { min_bahis: 10, max_bahis: 500 },
    ...override,
    koltuklar,
  });
}

// --- 1) Kart normalizasyonu ve el değeri (soft / hard / blackjack / split) ---
test('kart normalizasyonu sayı, harf, Türkçe/İngilizce ad ve simge kabul eder', () => {
  assert.equal(normalizeRutbe(1), 1);
  assert.equal(normalizeRutbe('A'), 1);
  assert.equal(normalizeRutbe('As'), 1);
  assert.equal(normalizeRutbe('Iki'), 2);
  assert.equal(normalizeRutbe('10'), 10);
  assert.equal(normalizeRutbe('J'), 11);
  assert.equal(normalizeRutbe('KIZ'), 12);
  assert.equal(normalizeRutbe('Papaz'), 13);
  assert.equal(normalizeRutbe(0), null);
  assert.equal(normalizeRutbe(14), null);
  assert.equal(normalizeRutbe('Joker'), null);

  assert.equal(normalizeRenk('Maca'), 'Maca');
  assert.equal(normalizeRenk('Maça'), 'Maca');
  assert.equal(normalizeRenk('SINEK'), 'Sinek');
  assert.equal(normalizeRenk('DIAMONDS'), 'Karo');
  assert.equal(normalizeRenk('♥'), 'Kupa');
  assert.equal(normalizeRenk('bilinmeyen'), null);

  assert.deepEqual(normalizeKart({ rutbe: 'Q', renk: 'h' }), { rutbe: 12, renk: 'Kupa' });
  assert.equal(normalizeKart(null), null);
  assert.equal(kartDegeri('K'), 10);
  assert.equal(kartDegeri('A'), 1);
  assert.equal(kartMetni({ rutbe: 1, renk: 'Maca' }), 'A♠');
  assert.equal(kartMetni(null), '?');
});

test('el değeri: yumuşak (soft), sert (hard), çoklu as, blackjack ve bölünmüş 21', () => {
  const soft17 = elDegeri([
    { rutbe: 1, renk: 'Maca' },
    { rutbe: 6, renk: 'Kupa' },
  ]);
  assert.deepEqual(soft17, { toplam: 17, yumusak: true, blackjack: false, patladi: false, gizli: 0 });
  assert.equal(elDegerMetni(soft17), '7/17');

  const hard16 = elDegeri([
    { rutbe: 'A', renk: 'Maca' },
    { rutbe: 7, renk: 'Kupa' },
    { rutbe: 8, renk: 'Karo' },
  ]);
  assert.deepEqual(hard16, { toplam: 16, yumusak: false, blackjack: false, patladi: false, gizli: 0 });
  assert.equal(elDegerMetni(hard16), '16');

  const ciftAs = elDegeri([
    { rutbe: 1, renk: 'Maca' },
    { rutbe: 1, renk: 'Kupa' },
  ]);
  assert.deepEqual(ciftAs, { toplam: 12, yumusak: true, blackjack: false, patladi: false, gizli: 0 });
  assert.equal(elDegerMetni(ciftAs), '2/12');

  const bj = elDegeri([
    { rutbe: 'A', renk: 'Karo' },
    { rutbe: 'K', renk: 'Sinek' },
  ]);
  assert.deepEqual(bj, { toplam: 21, yumusak: true, blackjack: true, patladi: false, gizli: 0 });
  assert.equal(elDegerMetni(bj), 'Blackjack!');

  const bolunmus21 = elDegeri(
    [
      { rutbe: 'A', renk: 'Karo' },
      { rutbe: 10, renk: 'Sinek' },
    ],
    { bolunmus: true }
  );
  assert.deepEqual(bolunmus21, { toplam: 21, yumusak: true, blackjack: false, patladi: false, gizli: 0 });
  assert.equal(elDegerMetni(bolunmus21), '21');

  const patlak = elDegeri([
    { rutbe: 10, renk: 'Maca' },
    { rutbe: 8, renk: 'Kupa' },
    { rutbe: 7, renk: 'Sinek' },
  ]);
  assert.equal(patlak.toplam, 25);
  assert.equal(patlak.patladi, true);
  assert.equal(patlak.yumusak, false);

  const gizli = elDegeri([{ rutbe: 'A', renk: 'Kupa' }, null]);
  assert.deepEqual(gizli, { toplam: 11, yumusak: true, blackjack: false, patladi: false, gizli: 1 });
});

// --- 2) Düğme görünürlüğü: her aşama + ikiye katla + böl + sigorta + doldur ---
test('düğme görünürlüğü: Bahis aşaması ve fiş bitti durumu', () => {
  const gBahis = makeGorunum({
    asama: 'Bahis',
    koltuklar: [makeKoltuk({ fis: 500, bahis: 0 }), makeKoltuk({ id: 'p2', fis: 400, bahis: 100 }), makeKoltuk({ id: 'p3', fis: 5, bahis: 0 })],
  });
  assert.deepEqual(gorunurDugmeler(gBahis, 0), {
    bahis: true,
    kartCek: false,
    dur: false,
    ikiyeKatla: false,
    bol: false,
    sigorta: false,
    sigortaEvet: false,
    doldur: false,
  });
  // Bahsini koymuş oyuncuda bahis ve doldur gizli
  assert.equal(gorunurDugmeler(gBahis, 1).bahis, false);
  assert.equal(gorunurDugmeler(gBahis, 1).doldur, false);
  // Fişi min bahisten az oyuncuda doldur açık, bahis kapalı
  assert.equal(gorunurDugmeler(gBahis, 2).bahis, false);
  assert.equal(gorunurDugmeler(gBahis, 2).doldur, true);
  // İzleyici (koltuk null)
  assert.equal(gorunurDugmeler(gBahis, null).bahis, false);
  assert.equal(gorunurDugmeler(gBahis, 4).bahis, false);
});

test('düğme görünürlüğü: Dagitim, Krupiye ve Odeme aşamaları', () => {
  const el = {
    kartlar: [
      { rutbe: 9, renk: 'Kupa' },
      { rutbe: 9, renk: 'Maca' },
    ],
    toplam: 18,
    yumusak: false,
    durum: 'Oynuyor',
    bahis: 100,
  };
  for (const asama of ['Dagitim', 'Krupiye']) {
    const g = makeGorunum({ asama, koltuklar: [makeKoltuk({ fis: 0, bahis: 100, eller: [el] })] });
    const d = gorunurDugmeler(g, 0);
    assert.deepEqual(d, {
      bahis: false,
      kartCek: false,
      dur: false,
      ikiyeKatla: false,
      bol: false,
      sigorta: false,
      sigortaEvet: false,
      doldur: false,
    });
  }
  const gOdemeBitti = makeGorunum({
    asama: 'Odeme',
    koltuklar: [makeKoltuk({ fis: 0, bahis: 100, eller: [{ ...el, durum: 'Patladi' }], son_net: -100 })],
  });
  assert.equal(gorunurDugmeler(gOdemeBitti, 0).doldur, true);
  assert.equal(gorunurDugmeler(gOdemeBitti, 0).kartCek, false);
});

test('düğme görünürlüğü: Sigorta aşaması', () => {
  const el = {
    kartlar: [
      { rutbe: 10, renk: 'Kupa' },
      { rutbe: 8, renk: 'Maca' },
    ],
    toplam: 18,
    yumusak: false,
    durum: 'Oynuyor',
    bahis: 100,
  };
  const g = makeGorunum({
    asama: 'Sigorta',
    krupiye: { kartlar: [{ rutbe: 'A', renk: 'Maca' }, null], toplam: 11 },
    koltuklar: [
      makeKoltuk({ id: 'p0', fis: 100, bahis: 100, sigorta: null, eller: [el] }),
      makeKoltuk({ id: 'p1', fis: 20, bahis: 100, sigorta: null, eller: [el] }),
      makeKoltuk({ id: 'p2', fis: 500, bahis: 100, sigorta: 0, eller: [el] }),
      makeKoltuk({ id: 'p3', fis: 500, bahis: 0, sigorta: null, eller: [] }),
    ],
  });
  assert.equal(sigortaMiktari(100), 50);
  const d0 = gorunurDugmeler(g, 0);
  assert.equal(d0.sigorta, true);
  assert.equal(d0.sigortaEvet, true);
  assert.equal(d0.kartCek, false);
  // Fiş sigortaya yetmiyor -> Hayır hâlâ görünür, Evet devre dışı
  const d1 = gorunurDugmeler(g, 1);
  assert.equal(d1.sigorta, true);
  assert.equal(d1.sigortaEvet, false);
  // Kararını vermiş oyuncuda sigorta gizli
  assert.equal(gorunurDugmeler(g, 2).sigorta, false);
  // Elde bahsi olmayan oyuncuda sigorta gizli
  assert.equal(gorunurDugmeler(g, 3).sigorta, false);
});

test('düğme görünürlüğü: OyuncuSirasi (sıra, ikiye katla, aynı rütbe böl, bölünmüş el)', () => {
  const cift8 = [
    { rutbe: 8, renk: 'Maca' },
    { rutbe: 8, renk: 'Kupa' },
  ];
  const onVale = [
    { rutbe: 10, renk: 'Maca' },
    { rutbe: 'J', renk: 'Kupa' },
  ];
  const ucKart = [
    { rutbe: 5, renk: 'Maca' },
    { rutbe: 4, renk: 'Kupa' },
    { rutbe: 3, renk: 'Karo' },
  ];

  // Sıra koltuk 0'da: aynı rütbe çift, fiş yetiyor -> tüm karar düğmeleri açık
  const g0 = makeGorunum({
    asama: 'OyuncuSirasi',
    sira: { koltuk: 0, el: 0 },
    koltuklar: [
      makeKoltuk({ id: 'p0', fis: 200, bahis: 100, eller: [{ kartlar: cift8, toplam: 16, yumusak: false, durum: 'Oynuyor', bahis: 100 }] }),
      makeKoltuk({ id: 'p1', fis: 200, bahis: 100, eller: [{ kartlar: cift8, toplam: 16, yumusak: false, durum: 'Oynuyor', bahis: 100 }] }),
    ],
  });
  const d0 = gorunurDugmeler(g0, 0);
  assert.equal(d0.kartCek, true);
  assert.equal(d0.dur, true);
  assert.equal(d0.ikiyeKatla, true);
  assert.equal(d0.bol, true);
  // Sırası gelmeyen oyuncuda bütün karar düğmeleri kapalı
  const d1 = gorunurDugmeler(g0, 1);
  assert.equal(d1.kartCek, false);
  assert.equal(d1.dur, false);
  assert.equal(d1.ikiyeKatla, false);
  assert.equal(d1.bol, false);
  assert.equal(siradakiEl(g0)?.bahis, 100);
  assert.equal(koltukBul(g0, 'p1'), 1);

  // 10 + J: toplam değerleri aynı ama rütbeleri farklı -> Böl kapalı, İkiye katla açık
  const gOnVale = makeGorunum({
    asama: 'OyuncuSirasi',
    sira: { koltuk: 0, el: 0 },
    koltuklar: [
      makeKoltuk({ fis: 200, bahis: 100, eller: [{ kartlar: onVale, toplam: 20, yumusak: false, durum: 'Oynuyor', bahis: 100 }] }),
    ],
  });
  assert.equal(gorunurDugmeler(gOnVale, 0).bol, false);
  assert.equal(gorunurDugmeler(gOnVale, 0).ikiyeKatla, true);

  // 3 kartlı elde İkiye katla ve Böl kapalı
  const gUcKart = makeGorunum({
    asama: 'OyuncuSirasi',
    sira: { koltuk: 0, el: 0 },
    koltuklar: [
      makeKoltuk({ fis: 200, bahis: 100, eller: [{ kartlar: ucKart, toplam: 12, yumusak: false, durum: 'Oynuyor', bahis: 100 }] }),
    ],
  });
  assert.equal(gorunurDugmeler(gUcKart, 0).kartCek, true);
  assert.equal(gorunurDugmeler(gUcKart, 0).ikiyeKatla, false);
  assert.equal(gorunurDugmeler(gUcKart, 0).bol, false);

  // Fiş yetmiyorsa İkiye katla ve Böl kapalı
  const gFissiz = makeGorunum({
    asama: 'OyuncuSirasi',
    sira: { koltuk: 0, el: 0 },
    koltuklar: [
      makeKoltuk({ fis: 50, bahis: 100, eller: [{ kartlar: cift8, toplam: 16, yumusak: false, durum: 'Oynuyor', bahis: 100 }] }),
    ],
  });
  assert.equal(gorunurDugmeler(gFissiz, 0).ikiyeKatla, false);
  assert.equal(gorunurDugmeler(gFissiz, 0).bol, false);

  // Bölünmüş elde (2 el): ikinci kez Böl kapalı, İkiye katla açık (KURALLAR.md)
  const gBolunmus = makeGorunum({
    asama: 'OyuncuSirasi',
    sira: { koltuk: 0, el: 1 },
    koltuklar: [
      makeKoltuk({
        fis: 300,
        bahis: 100,
        eller: [
          { kartlar: [{ rutbe: 8, renk: 'Maca' }, { rutbe: 10, renk: 'Sinek' }], toplam: 18, yumusak: false, durum: 'Durdu', bahis: 100 },
          { kartlar: cift8, toplam: 16, yumusak: false, durum: 'Oynuyor', bahis: 100 },
        ],
      }),
    ],
  });
  assert.equal(gorunurDugmeler(gBolunmus, 0).bol, false);
  assert.equal(gorunurDugmeler(gBolunmus, 0).ikiyeKatla, true);
});

test('klavye kısayolları yalnız görünür düğmelere izin verir', () => {
  const dugmeler = { kartCek: true, dur: true, ikiyeKatla: false, bol: true };
  assert.equal(kisayolHamlesi('h', dugmeler), HAMLE.kartCek);
  assert.equal(kisayolHamlesi('S', dugmeler), HAMLE.dur);
  assert.equal(kisayolHamlesi('d', dugmeler), null);
  assert.equal(kisayolHamlesi('P', dugmeler), HAMLE.bol);
  assert.equal(kisayolHamlesi('x', dugmeler), null);
});

// --- 3) Bahis sınırları ve fiş ayrıştırma ---
test('bahis fişi toplama, min/max sınırları ve fiş ayrıştırma', () => {
  const sinir = { fis: 1000, min_bahis: 10, max_bahis: 500 };
  let b = 0;
  b = bahisEkle(b, 10, sinir);
  b = bahisEkle(b, 25, sinir);
  b = bahisEkle(b, 100, sinir);
  assert.equal(b, 135);
  assert.equal(bahisEkle(b, 50, sinir), 135); // geçersiz fiş değeri yok sayılır
  assert.equal(bahisEkle(b, 500, sinir), 500); // max_bahis tavanı
  assert.equal(bahisEkle(0, 100, { fis: 60, min_bahis: 10, max_bahis: 500 }), 60); // bakiye tavanı
  assert.equal(bahisEkle(0, 10, { fis: 5, min_bahis: 10, max_bahis: 500 }), 0); // min altında

  assert.equal(bahisGecerli(10, sinir), true);
  assert.equal(bahisGecerli(500, sinir), true);
  assert.equal(bahisGecerli(9, sinir), false);
  assert.equal(bahisGecerli(501, sinir), false);
  assert.equal(bahisGecerli(25.5, sinir), false);
  assert.equal(bahisGecerli(100, { fis: 80, min_bahis: 10, max_bahis: 500 }), false);

  assert.deepEqual(fisAyristir(635), [500, 100, 25, 10]);
  assert.deepEqual(fisAyristir(0), []);
  // Sigorta (10 -> 5) ve 3:2 ödeme (25 -> 37) küsuratı da çizilir; bahis fişleri değişmez
  assert.deepEqual(fisAyristir(5), [5]);
  assert.deepEqual(fisAyristir(37), [25, 10, 1, 1]);
  assert.deepEqual(FIS_DEGERLERI, [10, 25, 100, 500]);
});

// --- 4) Etiketler, sonuçlar, sayaç ve kurallar ---
test('Türkçe durum/sonuç etiketleri, elSonucu ve sayaç', () => {
  assert.equal(ETIKET.kartCek, 'Kart çek');
  assert.equal(ETIKET.dur, 'Dur');
  assert.equal(ETIKET.ikiyeKatla, 'İkiye katla');
  assert.equal(ETIKET.bol, 'Böl');
  assert.equal(ETIKET.sigorta, 'Sigorta');
  assert.equal(ETIKET.patladin, 'Patladın');
  assert.equal(ETIKET.berabere, 'Berabere');
  assert.equal(ETIKET.blackjack, 'Blackjack!');

  assert.equal(asamaEtiketi('Bahis'), 'Bahisler');
  assert.equal(asamaEtiketi('Odeme'), 'Ödeme');
  assert.equal(durumEtiketi('Patladi', true), 'Patladın');
  assert.equal(durumEtiketi('Blackjack', true), 'Blackjack!');
  assert.equal(netMetni(150), '+150 fiş');
  assert.equal(netMetni(-50), '\u221250 fiş');
  assert.equal(netMetni(0), '±0 fiş');

  const krupiye18 = { kartlar: [{ rutbe: 10, renk: 'Maca' }, { rutbe: 8, renk: 'Kupa' }], toplam: 18 };
  const krupiyeBJ = { kartlar: [{ rutbe: 'A', renk: 'Maca' }, { rutbe: 'K', renk: 'Kupa' }], toplam: 21 };
  const krupiyePatlak = { kartlar: [{ rutbe: 10, renk: 'Maca' }, { rutbe: 6, renk: 'Kupa' }, { rutbe: 8, renk: 'Karo' }], toplam: 24 };
  const krupiyeKapali = { kartlar: [{ rutbe: 10, renk: 'Maca' }, null], toplam: 10 };

  const elBJ = { kartlar: [{ rutbe: 'A', renk: 'Karo' }, { rutbe: 'Q', renk: 'Sinek' }], toplam: 21, durum: 'Blackjack', bahis: 100 };
  const el20 = { kartlar: [{ rutbe: 10, renk: 'Karo' }, { rutbe: 10, renk: 'Sinek' }], toplam: 20, durum: 'Durdu', bahis: 100 };
  const elPatlak = { kartlar: [{ rutbe: 10, renk: 'Karo' }, { rutbe: 9, renk: 'Sinek' }, { rutbe: 5, renk: 'Kupa' }], toplam: 24, durum: 'Patladi', bahis: 100 };

  assert.equal(elSonucu(elBJ, krupiye18), 'Blackjack');
  assert.equal(elSonucu(elBJ, krupiyeBJ), 'Berabere');
  assert.equal(elSonucu(el20, krupiyeBJ), 'Kaybetti');
  assert.equal(elSonucu(el20, krupiye18), 'Kazandi');
  assert.equal(elSonucu(el20, krupiyePatlak), 'Kazandi');
  assert.equal(elSonucu(elPatlak, krupiyeKapali), 'Kaybetti');
  assert.equal(elSonucu(el20, krupiyeKapali), null);
  assert.equal(sonucEtiketi('Kaybetti', elPatlak), 'Patladın');
  assert.equal(sonucEtiketi('Blackjack', elBJ), 'Blackjack!');

  // Sayaç (okey-flow saat çıpası ile)
  const anchor = createClockAnchor(100_000, 1_000);
  const gBahis = makeGorunum({ asama: 'Bahis', bitis_ms: 112_000, sunucu_ms: 100_000 });
  assert.deepEqual(sayacBilgisi(gBahis, anchor, 3_500), { saniye: 10, toplamSn: BJ_AYAR.bahisSureSn, tur: 'bahis' });
  const gKarar = makeGorunum({ asama: 'OyuncuSirasi', bitis_ms: 120_000, sunucu_ms: 100_000 });
  assert.deepEqual(sayacBilgisi(gKarar, anchor, 1_000), { saniye: 20, toplamSn: BJ_AYAR.kararSureSn, tur: 'karar' });
  const gKrupiye = makeGorunum({ asama: 'Krupiye', bitis_ms: 120_000, sunucu_ms: 100_000 });
  assert.equal(sayacBilgisi(gKrupiye, anchor, 1_000), null);

  // Kurallar listeleri onaylı seti içerir
  assert.ok(BJ_NASIL_OYNANIR.length >= 5 && BJ_NASIL_OYNANIR.length <= 6);
  const tumKurallar = BJ_KURAL_MADDELERI.join(' ');
  for (const parca of ['6 deste', 'S17', '3:2', '2:1', 'Teslim', '1000', '10', '500', '15 sn', '20 sn']) {
    assert.ok(tumKurallar.includes(parca), `Kural metni eksik: ${parca}`);
  }
});

// --- 5) Kart atlası UV sınırları ve örtüşmeme ---
test('kart atlası: 52 kart, kart arkası ve 6 fiş UV sınırları geçerli ve örtüşmez', () => {
  const kutular = [];
  for (const renk of RENKLER) {
    for (let r = 1; r <= 13; r++) {
      const uv = kartUV(r, renk);
      assert.ok(uv, `kartUV(${r}, ${renk}) null olmamalı`);
      assert.ok(uv.u0 >= 0 && uv.u0 < uv.u1 && uv.u1 <= 1);
      assert.ok(uv.v0 >= 0 && uv.v0 < uv.v1 && uv.v1 <= 1);
      assert.ok(Math.abs((uv.u1 - uv.u0) * ATLAS_W - KART_PX_W) < 1e-6);
      assert.ok(Math.abs((uv.v1 - uv.v0) * ATLAS_H - KART_PX_H) < 1e-6);
      kutular.push({ ad: `${r}:${renk}`, ...uv });
    }
  }
  const arka = arkaUV();
  assert.ok(arka.u0 >= 0 && arka.u0 < arka.u1 && arka.u1 <= 1);
  assert.ok(arka.v0 >= 0 && arka.v0 < arka.v1 && arka.v1 <= 1);
  kutular.push({ ad: 'arka', ...arka });

  for (const d of FIS_CIZIM_DEGERLERI) {
    const f = fisUV(d);
    assert.ok(f, `fisUV(${d}) null olmamalı`);
    assert.ok(f.u0 >= 0 && f.u0 < f.u1 && f.u1 <= 1);
    assert.ok(f.v0 >= 0 && f.v0 < f.v1 && f.v1 <= 1);
    kutular.push({ ad: `fis:${d}`, ...f });
  }

  assert.equal(kutular.length, 52 + 1 + 6);
  for (let i = 0; i < kutular.length; i++) {
    for (let j = i + 1; j < kutular.length; j++) {
      const a = kutular[i];
      const b = kutular[j];
      const ortusur = a.u0 < b.u1 && a.u1 > b.u0 && a.v0 < b.v1 && a.v1 > b.v0;
      assert.equal(ortusur, false, `UV örtüşmesi: ${a.ad} ve ${b.ad}`);
    }
  }

  assert.equal(kartUV(99, 'Maca'), null);
  assert.equal(kartUV(1, 'Gecersiz'), null);
  assert.equal(fisUV(50), null);
  assert.equal(getKartAtlasi(THREE), null); // Node'da document yok -> güvenli null
});

// --- 6) 3D Masa başsız kurulum, güncelleme, animasyon ve temizlik ---
test('masa3d: başsız kurulum, ayakkabı/bounding sphere, tam el döngüsü ve dispose', () => {
  assert.ok(koltukAcisi(0) > 0 && koltukAcisi(4) < 0);
  assert.ok(koltukNoktasi(2, 0.86).x < 0);

  const scene = new THREE.Scene();
  const masa = createBlackjackTable3D({
    THREE,
    scene,
    position: { x: 14.3, y: KECE_Y, z: 1.0 },
    rotationY: 0,
    koltukSayisi: 5,
  });

  assert.ok(scene.children.includes(masa.root));
  assert.equal(masa.durum().halkaSayisi, 5);
  assert.equal(masa.durum().fisSayisi, 40); // 4 raf x 10 dekor fiş
  assert.equal(masa.durum().kartSayisi, 0);
  assert.equal(masa.durum().disposed, false);

  // Ayakkabı ağzı + InstancedMesh boundingSphere kontrolü
  assert.ok(masa.root.getObjectByName('bj-ayakkabi-agzi'));
  for (const d of FIS_DEGERLERI) {
    const mesh = masa.root.getObjectByName(`bj-fis-${d}`);
    assert.ok(mesh && mesh.isInstancedMesh);
    assert.equal(mesh.frustumCulled, true);
    assert.ok(mesh.boundingSphere && mesh.boundingSphere.radius >= 1.5);
  }

  // 1) Bahis aşaması: update() sonrası fiş sayısı tick() beklenmeden güncellenir
  masa.update(
    makeGorunum({
      asama: 'Bahis',
      koltuklar: [
        makeKoltuk({ id: 'p0', fis: 900, bahis: 100 }),
        makeKoltuk({ id: 'p1', fis: 875, bahis: 125 }),
      ],
    }),
    0
  );
  assert.equal(masa.durum().fisSayisi, 43); // 40 raf + [100] + [100, 25]

  // 2) Dağıtım / OyuncuSirasi: 4 oyuncu kartı + 1 açık + 1 kapalı krupiye kartı
  masa.update(
    makeGorunum({
      asama: 'OyuncuSirasi',
      sira: { koltuk: 0, el: 0 },
      krupiye: { kartlar: [{ rutbe: 10, renk: 'Maca' }, null], toplam: 10 },
      koltuklar: [
        makeKoltuk({
          id: 'p0',
          fis: 900,
          bahis: 100,
          eller: [
            {
              kartlar: [
                { rutbe: 10, renk: 'Kupa' },
                { rutbe: 'K', renk: 'Karo' },
              ],
              toplam: 20,
              yumusak: false,
              durum: 'Oynuyor',
              bahis: 100,
            },
          ],
        }),
        makeKoltuk({
          id: 'p1',
          fis: 875,
          bahis: 125,
          eller: [
            {
              kartlar: [
                { rutbe: 8, renk: 'Sinek' },
                { rutbe: 7, renk: 'Karo' },
              ],
              toplam: 15,
              yumusak: false,
              durum: 'Durdu',
              bahis: 125,
            },
          ],
        }),
      ],
    }),
    0
  );
  assert.equal(masa.durum().kartSayisi, 6);
  assert.equal(masa.durum().acikKartSayisi, 5);
  assert.equal(masa.durum().animda, true);

  masa.tick(2000);
  assert.equal(masa.durum().animda, false);

  // 3) Krupiye kapalı kartını açar
  masa.update(
    makeGorunum({
      asama: 'Krupiye',
      krupiye: {
        kartlar: [
          { rutbe: 10, renk: 'Maca' },
          { rutbe: 7, renk: 'Sinek' },
        ],
        toplam: 17,
      },
      koltuklar: [
        makeKoltuk({
          id: 'p0',
          fis: 900,
          bahis: 100,
          eller: [
            {
              kartlar: [
                { rutbe: 10, renk: 'Kupa' },
                { rutbe: 'K', renk: 'Karo' },
              ],
              toplam: 20,
              yumusak: false,
              durum: 'Durdu',
              bahis: 100,
            },
          ],
        }),
        makeKoltuk({
          id: 'p1',
          fis: 875,
          bahis: 125,
          eller: [
            {
              kartlar: [
                { rutbe: 8, renk: 'Sinek' },
                { rutbe: 7, renk: 'Karo' },
              ],
              toplam: 15,
              yumusak: false,
              durum: 'Durdu',
              bahis: 125,
            },
          ],
        }),
      ],
    }),
    0
  );
  assert.equal(masa.durum().acikKartSayisi, 6);
  assert.equal(masa.durum().animda, true);
  // Kapalı kart açılınca yüz UV'si birikmeden doğrudan 7 Sinek dikdörtgenine eşlenmeli
  const acilanKart = masa.root.getObjectByName('bj-kart-k:1');
  const acilanYuz = acilanKart && acilanKart.getObjectByName('yuz');
  assert.ok(acilanYuz);
  const beklenenUv = kartUV(7, 'Sinek');
  const uvAttr = acilanYuz.geometry.attributes.uv;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < uvAttr.count; i++) {
    minU = Math.min(minU, uvAttr.getX(i));
    maxU = Math.max(maxU, uvAttr.getX(i));
    minV = Math.min(minV, uvAttr.getY(i));
    maxV = Math.max(maxV, uvAttr.getY(i));
  }
  assert.ok(Math.abs(minU - beklenenUv.u0) < 1e-6 && Math.abs(maxU - beklenenUv.u1) < 1e-6);
  assert.ok(Math.abs(minV - beklenenUv.v0) < 1e-6 && Math.abs(maxV - beklenenUv.v1) < 1e-6);
  masa.tick(2600);
  assert.equal(masa.durum().animda, false);

  // 4) Ödeme: p0 kazanır (ödeme yığını p0:h0 oluşur), p1 kaybeder (bahsi krupiyeye toplanır)
  masa.update(
    makeGorunum({
      asama: 'Odeme',
      krupiye: {
        kartlar: [
          { rutbe: 10, renk: 'Maca' },
          { rutbe: 7, renk: 'Sinek' },
        ],
        toplam: 17,
      },
      koltuklar: [
        makeKoltuk({
          id: 'p0',
          fis: 1100,
          bahis: 100,
          son_net: 100,
          eller: [
            {
              kartlar: [
                { rutbe: 10, renk: 'Kupa' },
                { rutbe: 'K', renk: 'Karo' },
              ],
              toplam: 20,
              yumusak: false,
              durum: 'Durdu',
              bahis: 100,
            },
          ],
        }),
        makeKoltuk({
          id: 'p1',
          fis: 875,
          bahis: 125,
          son_net: -125,
          eller: [
            {
              kartlar: [
                { rutbe: 8, renk: 'Sinek' },
                { rutbe: 7, renk: 'Karo' },
              ],
              toplam: 15,
              yumusak: false,
              durum: 'Durdu',
              bahis: 125,
            },
          ],
        }),
      ],
    }),
    0
  );
  const odemeDurum = masa.durum();
  assert.ok(odemeDurum.yiginAnahtarlari.includes('p0:h0'));
  assert.ok(!odemeDurum.yiginAnahtarlari.includes('b1:h0'));
  assert.equal(odemeDurum.animda, true);

  masa.tick(4000);
  assert.equal(masa.durum().animda, false);
  assert.equal(masa.durum().fisSayisi, 42); // 40 raf + b0:h0 [100] + p0:h0 [100]

  // 5) Yeni Bahis aşaması: kartlar ıskartaya, kalan fişler oyuncuya toplanır
  masa.update(makeGorunum({ asama: 'Bahis', koltuklar: [makeKoltuk({ id: 'p0', fis: 1100, bahis: 0 })] }), 0);
  assert.equal(masa.durum().kartSayisi, 0);
  assert.equal(masa.durum().toplananKartSayisi, 6);
  masa.tick(5500);
  assert.equal(masa.durum().toplananKartSayisi, 0);
  assert.equal(masa.durum().fisSayisi, 40);
  assert.equal(masa.durum().animda, false);

  // 6) dispose() sonrası sahneden çıkar ve güvenli no-op olur
  masa.dispose();
  assert.equal(scene.children.includes(masa.root), false);
  assert.equal(masa.durum().disposed, true);
  assert.equal(masa.durum().fisSayisi, 0);
  masa.update(makeGorunum(), 0);
  masa.tick(6000);
  assert.equal(masa.durum().fisSayisi, 0);
});

// --- 7) UI mesaj sabitleri, başsız çalışma ve innerHTML yasağı ---
test('blackjack-ui: BJ_MSG sabitleri, başsız update/kısayol ve innerHTML yasağı', () => {
  assert.deepEqual(BJ_MSG, {
    otur: 'bj_otur',
    kalk: 'bj_kalk',
    bahis: 'bj_bahis',
    hamle: 'bj_hamle',
    sigorta: 'bj_sigorta',
    doldur: 'bj_doldur',
  });

  const gonderilen = [];
  const ui = createBlackjackUI({ send: (m) => gonderilen.push(m), bindKeyboard: false });
  const g = makeGorunum({
    asama: 'OyuncuSirasi',
    sira: { koltuk: 0, el: 0 },
    koltuklar: [
      makeKoltuk({
        fis: 500,
        bahis: 100,
        eller: [
          {
            kartlar: [
              { rutbe: 9, renk: 'Kupa' },
              { rutbe: 9, renk: 'Maca' },
            ],
            toplam: 18,
            yumusak: false,
            durum: 'Oynuyor',
            bahis: 100,
          },
        ],
      }),
    ],
  });
  ui.update(g, 0);
  assert.equal(ui.getState().dugmeler.bol, true);
  ui.handleKeyDown({ key: 'h' });
  ui.handleKeyDown({ key: 'p' });
  assert.deepEqual(gonderilen, [
    { type: 'bj_hamle', hamle: 'KartCek', el: 0, kart: 2 },
    { type: 'bj_hamle', hamle: 'Bol', el: 0, kart: 2 },
  ]);
  ui.dispose();

  const uiKaynak = fs.readFileSync(new URL('./client/src/blackjack-ui.js', import.meta.url), 'utf8');
  assert.equal(/\binnerHTML\b/.test(uiKaynak), false, 'blackjack-ui.js innerHTML kullanmamalı');
});

function withFakeDom(fn) {
  function createEl(tag, isFragment = false) {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: isFragment ? '#DOCUMENT-FRAGMENT' : String(tag).toUpperCase(),
      isFragment,
      id: '',
      type: '',
      title: '',
      textContent: '',
      value: '',
      disabled: false,
      tabIndex: 0,
      scrollTop: 0,
      dataset: {},
      style: { setProperty() {} },
      parentElement: null,
      children,
      get childNodes() {
        return children;
      },
      get parentNode() {
        return el.parentElement;
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(val) {
        classes.clear();
        for (const c of String(val || '').split(/\s+/)) {
          if (c) classes.add(c);
        }
      },
      classList: {
        add(...names) {
          for (const n of names) if (n) classes.add(n);
        },
        remove(...names) {
          for (const n of names) classes.delete(n);
        },
        toggle(name, force) {
          const next = force === undefined ? !classes.has(name) : Boolean(force);
          if (next) classes.add(name);
          else classes.delete(name);
          return next;
        },
        contains(name) {
          return classes.has(name);
        },
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      appendChild(node) {
        if (!node) return node;
        if (node.isFragment) {
          for (const ch of [...node.children]) el.appendChild(ch);
          return node;
        }
        if (node.parentElement) node.parentElement.removeChild(node);
        node.parentElement = el;
        children.push(node);
        return node;
      },
      insertBefore(node, ref) {
        if (node.parentElement) node.parentElement.removeChild(node);
        node.parentElement = el;
        children.splice(children.indexOf(ref), 0, node);
        return node;
      },
      removeChild(node) {
        const idx = children.indexOf(node);
        if (idx >= 0) {
          children.splice(idx, 1);
          node.parentElement = null;
        }
        return node;
      },
      replaceChildren(...nodes) {
        for (const ch of children) ch.parentElement = null;
        children.length = 0;
        for (const n of nodes) el.appendChild(n);
      },
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelectorAll(selector) {
        const out = [];
        const match = (node) => {
          if (selector === 'select[data-seat-key]') {
            return node.tagName === 'SELECT' && 'seatKey' in node.dataset;
          }
          if (selector === 'select[data-bot-masa]') {
            return node.tagName === 'SELECT' && 'botMasa' in node.dataset;
          }
          if (selector.startsWith('.')) {
            return selector
              .slice(1)
              .split('.')
              .every((c) => node.classList.contains(c));
          }
          return node.tagName === selector.toUpperCase();
        };
        const walk = (node) => {
          for (const ch of node.children) {
            if (match(ch)) out.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return out;
      },
      querySelector(selector) {
        return el.querySelectorAll(selector)[0] || null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      click() {
        if (el.disabled) return;
        for (const fn of [...(listeners.get('click') || [])]) {
          fn({ target: el, preventDefault() {}, stopPropagation() {} });
        }
      },
    };
    return el;
  }

  const head = createEl('head');
  const body = createEl('body');
  const fakeDoc = {
    head,
    body,
    activeElement: null,
    createElement: (tag) => createEl(tag),
    createElementNS: (_ns, tag) => createEl(tag),
    createDocumentFragment: () => createEl('#fragment', true),
    getElementById: (id) =>
      head.children.find((e) => e.id === id) || body.children.find((e) => e.id === id) || null,
  };
  const fakeWin = { addEventListener() {}, removeEventListener() {} };

  const hadDoc = 'document' in globalThis;
  const origDoc = globalThis.document;
  const hadWin = 'window' in globalThis;
  const origWin = globalThis.window;
  globalThis.document = fakeDoc;
  globalThis.window = fakeWin;
  try {
    return fn({ document: fakeDoc, body });
  } finally {
    if (hadDoc) globalThis.document = origDoc;
    else delete globalThis.document;
    if (hadWin) globalThis.window = origWin;
    else delete globalThis.window;
  }
}

test('blackjack-ui: çift basış tek hamle gönderir; başkasının bahsi basılı düğmeleri DOM\'dan silmez', () => {
  withFakeDom(({ body }) => {
    const gonderilen = [];
    const ui = createBlackjackUI({ send: (m) => gonderilen.push(m), bindKeyboard: false });
    const dugme = (metin) => body.querySelectorAll('button').find((b) => b.textContent.startsWith(metin) || b.children.some((c) => c.textContent === metin));
    const ben = makeKoltuk({ fis: 1000 });
    ui.update(makeGorunum({ koltuklar: [ben] }), 0);
    dugme('100').click();
    const koy = dugme('Bahsi Koy');
    const kurallar = dugme('Kurallar');
    assert.ok(koy && kurallar);
    ui.update(makeGorunum({ koltuklar: [ben, makeKoltuk({ id: 'p2', ad: 'Ayşe', fis: 900, bahis: 100 })] }), 0);
    assert.ok(dugme('Bahsi Koy') === koy, 'düğme aynı DOM öğesi kalmalı');
    assert.ok(dugme('Kurallar') === kurallar);
    koy.click();
    assert.equal(gonderilen.length, 1);
    assert.equal(gonderilen[0].type, 'bj_bahis');
    // Kendi bahsim konunca tepsi yenilenir
    ui.update(makeGorunum({ koltuklar: [makeKoltuk({ fis: 900, bahis: 100 })] }), 0);
    assert.ok(!dugme('Bahsi Koy'));

    gonderilen.length = 0;
    const el = (n) => ({ kartlar: Array.from({ length: n }, () => ({ rutbe: 3, renk: 'Kupa' })), toplam: 3 * n, yumusak: false, durum: 'Oynuyor', bahis: 100 });
    const sira = (e, eller) => makeGorunum({ asama: 'OyuncuSirasi', sira: { koltuk: 0, el: e }, koltuklar: [makeKoltuk({ fis: 800, bahis: 100, eller })] });
    ui.update(sira(0, [el(3), el(2)]), 0);
    dugme('Dur').click();
    ui.update(sira(1, [{ ...el(3), durum: 'Durdu' }, el(2)]), 0);
    dugme('Dur').click();
    assert.deepEqual(gonderilen, [{ type: 'bj_hamle', hamle: 'Dur', el: 0, kart: 3 }]);
    ui.dispose();
  });
});

// --- 8) Kurallar paneli açıkken klavye kilidi (UI + main.js KeyQ) ---
test('blackjack-ui: rulesOpen iken yalnız Escape işler, H/S/D/P/Q engellenir ve main.js KeyQ bj_kalk göndermez', () => {
  const gonderilen = [];
  const ui = createBlackjackUI({ send: (m) => gonderilen.push(m), bindKeyboard: false });
  const cift8 = [
    { rutbe: 8, renk: 'Maca' },
    { rutbe: 8, renk: 'Kupa' },
  ];
  ui.update(
    makeGorunum({
      asama: 'OyuncuSirasi',
      sira: { koltuk: 0, el: 0 },
      koltuklar: [
        makeKoltuk({
          fis: 500,
          bahis: 100,
          eller: [{ kartlar: cift8, toplam: 16, yumusak: false, durum: 'Oynuyor', bahis: 100 }],
        }),
      ],
    }),
    0
  );

  ui.toggleRules();
  assert.equal(ui.isRulesOpen(), true);

  for (const key of ['h', 'H', 's', 'd', 'p', 'q', 'Q', 'Enter']) {
    let prevented = false;
    ui.handleKeyDown({ key, preventDefault: () => { prevented = true; } });
    assert.equal(prevented, false, `rulesOpen iken ${key} preventDefault yapmamalı`);
  }
  assert.deepEqual(gonderilen, [], 'rulesOpen iken hiçbir oyun hamlesi gönderilmemeli');
  assert.equal(ui.isRulesOpen(), true);

  let escPrevented = false;
  ui.handleKeyDown({ key: 'Escape', preventDefault: () => { escPrevented = true; } });
  assert.equal(escPrevented, true);
  assert.equal(ui.isRulesOpen(), false);

  // Panel kapandıktan sonra kısayollar yeniden çalışır
  ui.handleKeyDown({ key: 'h' });
  assert.deepEqual(gonderilen, [{ type: 'bj_hamle', hamle: 'KartCek', el: 0, kart: 2 }]);
  ui.dispose();

  // main.js içinde KeyQ kurallar paneli açıkken bj_kalk göndermeden çıkmalı
  const mainSrc = fs.readFileSync(new URL('./client/src/main.js', import.meta.url), 'utf8');
  const keyQBlock = mainSrc.match(/if\s*\(e\.code === 'KeyQ'\)\s*\{[\s\S]*?net\.send\(\{\s*t:\s*'bj_kalk'\s*\}\);[\s\S]*?\}/);
  assert.ok(keyQBlock, 'main.js KeyQ bloğu bulunamadı');
  assert.ok(
    keyQBlock[0].includes('blackjackUI.isRulesOpen()') &&
      keyQBlock[0].indexOf('blackjackUI.isRulesOpen()') <
        keyQBlock[0].indexOf("net.send({ t: 'bj_kalk' })"),
    'KeyQ bloğunda blackjackUI.isRulesOpen() kontrolü bj_kalk öncesinde olmalı'
  );
});

// --- 9) Oturum devamında (isResume) bayat blackjack durumu koruyucusu ---
test('blackjack-flow: createBlackjackResumeGuard bj_durum gelmezse temizler, gelirse iptal olur', () => {
  const scheduled = new Map();
  let nextId = 1;
  let clearCount = 0;
  const guard = createBlackjackResumeGuard({
    delayMs: 1500,
    onClear: () => {
      clearCount += 1;
    },
    setTimer: (fn, ms) => {
      const id = nextId++;
      scheduled.set(id, { fn, ms });
      return id;
    },
    clearTimer: (id) => {
      scheduled.delete(id);
    },
  });

  // 1) bj_durum gelmezse zamanlayıcı dolunca bayat durum temizlenir
  guard.arm();
  assert.equal(guard.isPending(), true);
  assert.equal(scheduled.size, 1);
  const firstEntry = [...scheduled.values()][0];
  assert.equal(firstEntry.ms, 1500);
  scheduled.clear();
  firstEntry.fn();
  assert.equal(clearCount, 1);
  assert.equal(guard.isPending(), false);

  // 2) bj_durum gelirse cancel() çağrılır ve temizleme yapılmaz
  guard.arm();
  assert.equal(guard.isPending(), true);
  guard.cancel();
  assert.equal(guard.isPending(), false);
  assert.equal(scheduled.size, 0);
  assert.equal(clearCount, 1);

  // 3) main.js içinde isResume dalı guard'ı kurar, onGorunum iptal eder, resumed:false sıfırlar
  const mainSrc = fs.readFileSync(new URL('./client/src/main.js', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes('blackjackResumeGuard.arm()'));
  assert.ok(mainSrc.includes('blackjackResumeGuard.cancel()'));
  assert.ok(mainSrc.includes('resetBlackjackClientState()'));
});

// --- 10) El ortasında ayrılan koltuk (ayrildi / leavingSeats) ve admin_bj_kaldir istemci testleri ---
test('ayrildi / leavingSeats: akış, 3D masa halkası ve UI leavingSeats rozeti doğru çalışır', () => {
  const gAyrildi = makeGorunum({
    asama: 'OyuncuSirasi',
    sira: { koltuk: 1, el: 0 },
    krupiye: { kartlar: [{ rutbe: 7, renk: 'Karo' }, null], toplam: 7 },
    koltuklar: [
      makeKoltuk({
        id: 'p1',
        ad: 'Ali',
        fis: 900,
        bahis: 100,
        ayrildi: true,
        eller: [
          {
            kartlar: [
              { rutbe: 10, renk: 'Maca' },
              { rutbe: 9, renk: 'Kupa' },
            ],
            toplam: 19,
            yumusak: false,
            durum: 'Durdu',
            bahis: 100,
          },
        ],
      }),
      makeKoltuk({
        id: 'p2',
        ad: 'Veli',
        fis: 900,
        bahis: 100,
        eller: [
          {
            kartlar: [
              { rutbe: 8, renk: 'Sinek' },
              { rutbe: 8, renk: 'Karo' },
            ],
            toplam: 16,
            yumusak: false,
            durum: 'Oynuyor',
            bahis: 100,
          },
        ],
      }),
    ],
  });

  // 1) Akış: ayrildi koltuk oturulabilir değil, koltukBul ayrılanı döndürmez, düğmeler kapalı
  assert.equal(koltukBul(gAyrildi, 'p1'), null);
  assert.equal(koltukBul(gAyrildi, 'p2'), 1);
  assert.equal(koltukOturulabilirMi(gAyrildi, 0), false);
  assert.equal(koltukOturulabilirMi(gAyrildi, 2), true);
  assert.equal(Object.values(gorunurDugmeler(gAyrildi, 0)).some(Boolean), false);

  const leavingFlags = [false, false, false, false, false];
  handleBlackjackServerMsg(
    { t: 'bj_durum', gorunum: gAyrildi, benim_koltugum: 1 },
    {
      onGorunum: (gorunum) => {
        for (let i = 0; i < leavingFlags.length; i++) {
          leavingFlags[i] = Boolean(gorunum?.koltuklar?.[i]?.ayrildi);
        }
      },
    }
  );
  assert.deepEqual(leavingFlags, [true, false, false, false, false]);

  // 2) 3D Masa: ayrildi:true koltuğun halkası soluk (#9c8f7a, opacity 0.25) ve kartları masada kalır
  const scene = new THREE.Scene();
  const masa = createBlackjackTable3D({ THREE, scene, koltukSayisi: 5 });
  masa.update(gAyrildi, 1);
  const halka0 = masa.root.getObjectByName('bj-halka-0');
  assert.ok(halka0);
  assert.equal(halka0.material.color.getHex(), 0x9c8f7a);
  assert.equal(halka0.material.opacity, 0.25);
  assert.equal(masa.durum().kartSayisi, 6);
  masa.dispose();

  // 3) UI DOM render: leavingSeats rozeti (ETIKET.ayrildi) render edilir, sonraki elde temizlenir
  withFakeDom(({ body }) => {
    const ui = createBlackjackUI({ bindKeyboard: false });
    ui.update(
      {
        ...gAyrildi,
        asama: 'Odeme',
        koltuklar: [
          { ...gAyrildi.koltuklar[0], son_net: 100 },
          gAyrildi.koltuklar[1],
          { ...makeKoltuk({ id: 'p3', ad: 'Can', ayrildi: true, eller: [] }) },
          null,
          null,
        ],
      },
      1
    );
    const pills = body.querySelectorAll('.bj-hand-pill.leaving');
    assert.equal(pills.length, 2);
    assert.equal(pills[0].children[0].textContent, 'Ali: 19 · +100 fiş');
    assert.equal(pills[0].children[1].textContent, ETIKET.ayrildi);
    assert.equal(pills[1].children[0].textContent, 'Can');
    assert.equal(pills[1].children[1].textContent, ETIKET.ayrildi);

    ui.update(makeGorunum({ asama: 'Bahis', koltuklar: [null, gAyrildi.koltuklar[1]] }), 1);
    assert.equal(body.querySelectorAll('.bj-hand-pill.leaving').length, 0);
    ui.dispose();
  });
});

test("admin.js: blackjack koltuğundaki oyuncu için 'Blackjack\\'ten kaldır' butonu admin_bj_kaldir gönderir", () => {
  withFakeDom(() => {
    const sent = [];
    const players = [
      { id: 'p1', name: 'Admin', seat: null, yanci: null, blackjack: null, salon: null, away: false, bot: false },
      { id: 'p2', name: 'Hedef', seat: null, yanci: null, blackjack: 2, salon: null, away: false, bot: false },
    ];
    const panel = createAdminPanel({
      send: (msg) => sent.push(msg),
      getPlayers: () => players,
      getMyId: () => 'p1',
      getBlockedIds: () => [],
      getTableInfo: (id) => ({ id, hasSession: false, ongoing: false, dusmus: [false, false, false, false] }),
      tableCount: 1,
    });
    panel.setAdmin(true);
    panel.sync();

    const buttons = panel.element.querySelectorAll('button');
    const bjBtns = buttons.filter((b) => b.textContent === "Blackjack'ten kaldır");
    assert.equal(bjBtns.length, 1, 'yalnız blackjack koltuğunda oturan oyuncu için buton görünmeli');
    bjBtns[0].click();
    assert.deepEqual(sent, [{ t: 'admin_bj_kaldir', oyuncu: 'p2' }]);
  });
});

// --- 11) Masa düzeni: büyük kart/fiş, sağ-yukarı yelpaze, dik krupiye, kamera kadrajı ve çuha yazısı ---
test('masa3d: ödeme fişleri krupiye kartları açılmadan hareket etmez', () => {
  const masa = createBlackjackTable3D({ THREE });
  const K = (rutbe, renk = 'Maca') => ({ rutbe, renk });
  const benimEl = { kartlar: [K(10), K(9)], toplam: 19, yumusak: false, durum: 'Durdu', bahis: 100 };
  const koltuk = makeKoltuk({ fis: 900, bahis: 100, eller: [benimEl] });
  masa.tick(0);
  masa.update(makeGorunum({ asama: 'OyuncuSirasi', sira: { koltuk: 0, el: 0 }, krupiye: { kartlar: [K(6), null], toplam: 6 }, koltuklar: [koltuk] }), 0);
  for (let t = 0; t <= 4000; t += 50) masa.tick(t);
  const once = masa.durum().fisSayisi;
  masa.update(makeGorunum({ asama: 'Odeme', krupiye: { kartlar: [K(6), K(5), K(3), K(10)], toplam: 24 }, koltuklar: [{ ...koltuk, fis: 1100, son_net: 100 }] }), 0);
  masa.tick(4100);
  assert.equal(masa.durum().fisSayisi, once, 'kartlar açılırken ödeme fişi görünmemeli');
  for (let t = 4150; t <= 7900; t += 50) masa.tick(t);
  assert.equal(masa.durum().fisSayisi, once + 1, '4 sn gösterim bitmeden 100 fişlik ödeme masada');
  assert.equal(masa.durum().animda, false);
  masa.dispose();
});

test('masa3d: kart/fiş boyutları, sağ-yukarı yelpaze, bölünmüş el ayrımı ve sağ/sol aksesuarlar', () => {
  assert.ok(KART_W >= 0.11 && KART_H >= 0.16, 'kartlar masa üstünden okunaklı büyüklükte olmalı');
  assert.ok(FIS_R >= 0.03, 'fişler belirgin yarıçapta olmalı');
  assert.ok(AYAKKABI_POS.z > 0, 'ayakkabı yerel +z (oyuncu ekranında sağ üst) tarafında olmalı');

  // Koltuk 2 (merkez, ux=-1, uz=0): her yeni kart sağa (+z) ve yukarı/krupiyeye (+x) kayar
  const c0 = oyuncuKartKonumu(2, 0, 1, 0);
  const c1 = oyuncuKartKonumu(2, 0, 1, 1);
  const c2 = oyuncuKartKonumu(2, 0, 1, 2);
  assert.ok(c1.z > c0.z && c2.z > c1.z, 'oyuncu kartları sağa kaymalı');
  assert.ok(c1.x > c0.x && c2.x > c1.x, 'oyuncu kartları krupiyeye doğru yukarı kaymalı');
  assert.ok(c1.y > c0.y && c2.y > c1.y, 'üstteki kart Z-fighting olmaması için hafifçe daha yüksek olmalı');

  // Bölünmüş iki el (h=0 ve h=1) çakışmamalı
  const s0 = oyuncuKartKonumu(2, 0, 2, 0);
  const s1 = oyuncuKartKonumu(2, 1, 2, 0);
  assert.ok(Math.abs(s1.z - s0.z) > KART_W, 'bölünmüş eller arasında çakışma olmamalı');

  // Krupiye kartları oyunculara dik (yaw = -PI/2) ve yan yana dizilmeli
  const k0 = krupiyeKartKonumu(0);
  const k1 = krupiyeKartKonumu(1);
  assert.ok(Math.abs(k0.yaw + Math.PI / 2) < 1e-9);
  assert.ok(k1.z - k0.z >= KART_W);

  const scene = new THREE.Scene();
  const masa = createBlackjackTable3D({ THREE, scene, koltukSayisi: 5 });
  const ayakkabi = masa.root.getObjectByName('bj-ayakkabi');
  const iskarta = masa.root.getObjectByName('bj-iskarta');
  assert.ok(ayakkabi && iskarta);
  assert.ok(ayakkabi.position.z > 0 && iskarta.position.z < 0);
  masa.dispose();
});

test('masa3d kamera pozu: tüm masa, 5 bahis çemberi ve krupiye kadrajda; HUD altı ve abajur dışı temiz', () => {
  const flatX = GAME_ZONES.blackjack.x - GAME_ZONES.blackjack.halfW + 0.3;
  const tableZ = GAME_ZONES.blackjack.z;
  const topY = KECE_Y;

  for (const aspect of [16 / 9, 4 / 3]) {
    for (let seatIdx = 0; seatIdx < BLACKJACK_SEAT_SPOTS.length; seatIdx++) {
      const seat = BLACKJACK_SEAT_SPOTS[seatIdx];
      const pos = new THREE.Vector3();
      const look = new THREE.Vector3();
      const pose = getBlackjackCameraPose({
        flatX,
        tableZ,
        topY,
        seatZ: seat.z,
        aspect,
        outPos: pos,
        outLook: look,
      });
      const cam = new THREE.PerspectiveCamera(pose.fov, aspect, 0.05, 100);
      cam.position.copy(pos);
      cam.lookAt(look);
      cam.updateMatrixWorld();

      const projectScreen = (wx, wy, wz) => {
        const v = new THREE.Vector3(wx, wy, wz).project(cam);
        return { sx: (v.x + 1) / 2, sy: (1 - v.y) / 2 };
      };

      // 5 bahis çemberinin tamamı yatayda [0.05, 0.95] içinde ve alt HUD bandının üstünde (sy <= 0.72) kalmalı
      for (let i = 0; i < 5; i++) {
        const p = koltukNoktasi(i, HALKA_R, 0, 5);
        // main.js'de masa rotationY = Math.PI ile yerleşir: world = (flatX - lx, topY, tableZ - lz)
        const sp = projectScreen(flatX - p.x, topY, tableZ - p.z);
        assert.ok(sp.sx >= 0.05 && sp.sx <= 0.95, `aspect=${aspect} koltuk=${i} x taştı: ${sp.sx}`);
        assert.ok(sp.sy >= 0.15 && sp.sy <= 0.72, `aspect=${aspect} koltuk=${i} HUD bölgesine girdi: ${sp.sy}`);
      }

      // Krupiye kart merkezi üst yarıda görünmeli
      const kp = krupiyeKartKonumu(0);
      const ks = projectScreen(flatX - kp.x, topY, tableZ - kp.z);
      assert.ok(ks.sy >= 0.2 && ks.sy <= 0.55);

      // Salon sarkıt abajurunun alt kenarı (x = -18.245, y = 2.165) kadrajın üstünde kalmalı
      const pend = projectScreen(flatX + 1.255, 2.165, tableZ);
      assert.ok(pend.sy < 0, `abajur üst kenardan kadraja girmemeli: sy=${pend.sy}`);
    }
  }
});

test('masa3d çuha overlay CanvasTexture Türkçe yazıları çizer ve dispose() dokuyu temizler', () => {
  const drawnChars = [];
  const origDoc = globalThis.document;
  const hadDoc = 'document' in globalThis;
  const makeMockCtx = () => ({
    clearRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    arc() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    clip() {},
    measureText: (t) => ({ width: String(t).length * 14 }),
    fillText(t) {
      drawnChars.push(String(t));
    },
    strokeText() {},
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    setLineDash() {},
  });

  globalThis.document = {
    createElement: (tag) => {
      if (tag === 'canvas') {
        return { width: 0, height: 0, getContext: () => makeMockCtx() };
      }
      return {};
    },
  };

  try {
    const scene = new THREE.Scene();
    const masa = createBlackjackTable3D({ THREE, scene, koltukSayisi: 5 });
    const overlay = masa.root.getObjectByName('bj-cuha-overlay');
    assert.ok(overlay, 'bj-cuha-overlay nesnesi oluşturulmalı');
    const tex = overlay.material?.map;
    assert.ok(tex, 'overlay CanvasTexture bağlı olmalı');

    let texDisposed = false;
    const origDispose = tex.dispose.bind(tex);
    tex.dispose = () => {
      texDisposed = true;
      origDispose();
    };

    const joined = drawnChars.join('');
    assert.ok(joined.includes('BLACKJACK 3:2 ÖDER'));
    assert.ok(joined.includes("KRUPİYE 17'DE DURUR"));
    assert.ok(joined.includes('SİGORTA 2:1 ÖDER'));

    masa.dispose();
    assert.equal(texDisposed, true, 'dispose() overlay CanvasTexture kaynağını serbest bırakmalı');
  } finally {
    if (hadDoc) globalThis.document = origDoc;
    else delete globalThis.document;
  }
});

test('main.js ve world-salon.js: blackjack avatar gizleme, shoulderScale ve statik dekor koruması', () => {
  const mainSrc = fs.readFileSync(new URL('./client/src/main.js', import.meta.url), 'utf8');
  const visMatch = mainSrc.match(/function updateLocalAvatarVisibility\(me\)\s*\{[\s\S]*?\n\}/);
  assert.ok(visMatch && visMatch[0].includes('me.blackjack !== null'));
  assert.ok(/if\s*\([^\n]*me\.blackjack !== null[^\n]*\)\s*\{\s*standingCamState\.shoulderScale\s*=\s*1;/.test(mainSrc));
  assert.ok(mainSrc.includes('getBlackjackCameraPose('));

  const salonSrc = fs.readFileSync(new URL('./client/src/world-salon.js', import.meta.url), 'utf8');
  assert.ok(salonSrc.includes('if (!active)'), 'aktif blackjack masasında çakışan statik raf/halkalar gizlenmeli');
});

console.log(`OK (${passed} blackjack istemci testi geçti)`);
