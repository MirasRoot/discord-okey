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
  createClockAnchor,
  durumEtiketi,
  elDegeri,
  elDegerMetni,
  elSonucu,
  ETIKET,
  FIS_DEGERLERI,
  fisAyristir,
  gorunumuNormalizeEt,
  gorunurDugmeler,
  HAMLE,
  kartDegeri,
  kartMetni,
  kisayolHamlesi,
  KOLTUK_SAYISI,
  koltukBul,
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
  createBlackjackTable3D,
  KECE_Y,
  koltukAcisi,
  koltukNoktasi,
} from './client/src/blackjack-masa3d.js';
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
test('kart atlası: 52 kart, kart arkası ve 4 fiş UV sınırları geçerli ve örtüşmez', () => {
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

  for (const d of FIS_DEGERLERI) {
    const f = fisUV(d);
    assert.ok(f, `fisUV(${d}) null olmamalı`);
    assert.ok(f.u0 >= 0 && f.u0 < f.u1 && f.u1 <= 1);
    assert.ok(f.v0 >= 0 && f.v0 < f.v1 && f.v1 <= 1);
    kutular.push({ ad: `fis:${d}`, ...f });
  }

  assert.equal(kutular.length, 52 + 1 + 4);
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
    { type: 'bj_hamle', hamle: 'KartCek' },
    { type: 'bj_hamle', hamle: 'Bol' },
  ]);
  ui.dispose();

  const uiKaynak = fs.readFileSync(new URL('./client/src/blackjack-ui.js', import.meta.url), 'utf8');
  assert.equal(/\binnerHTML\b/.test(uiKaynak), false, 'blackjack-ui.js innerHTML kullanmamalı');
});

console.log(`OK (${passed} blackjack istemci testi geçti)`);
