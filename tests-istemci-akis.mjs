// V1 Faz 2 istemci akışı saf fonksiyon testleri
// Çalıştırma: node tests-istemci-akis.mjs

import assert from 'node:assert/strict';
import {
  DEFAULT_RACK_COLS,
  bitisSummaryText,
  bitisTypeLabel,
  brokenGameMessage,
  computeClockOffsetMs,
  computeRemainingMs,
  computeRemainingSeconds,
  createClockAnchor,
  extractRackBlocks,
  formatPlayerName,
  penaltyLabel,
  penaltyTypeLabel,
} from './client/src/okey-flow.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
}

// --- 1) Istaka yuvaları -> blok çıkarma (extractRackBlocks) ---
test('boş veya geçersiz ıstaka boş dizi döner', () => {
  assert.deepEqual(extractRackBlocks([]), []);
  assert.deepEqual(extractRackBlocks(new Array(30).fill(null)), []);
  assert.deepEqual(extractRackBlocks(null), []);
  assert.deepEqual(extractRackBlocks(undefined), []);
});

test('tek satırda boş yuvalarla ayrılan ardışık taş bloklarını çıkarır', () => {
  const slots = new Array(30).fill(null);
  slots[0] = 0; // TasId 0 falsy olmamalı
  slots[1] = 1;
  slots[2] = 2;
  // slots[3] = null
  slots[4] = 10;
  slots[5] = 11;
  // slots[6], slots[7] = null
  slots[8] = 25;
  slots[9] = 26;
  slots[10] = 27;
  slots[11] = 28;
  assert.deepEqual(extractRackBlocks(slots), [
    [0, 1, 2],
    [10, 11],
    [25, 26, 27, 28],
  ]);
});

test('satır sonu blok ayırıcıdır (üst satır sonu ile alt satır başı birleşmez)', () => {
  const slots = new Array(30).fill(null);
  // 1. satır sonu (13, 14)
  slots[13] = 40;
  slots[14] = 41;
  // 2. satır başı (15, 16, 17)
  slots[15] = 42;
  slots[16] = 43;
  slots[17] = 44;
  assert.deepEqual(extractRackBlocks(slots, DEFAULT_RACK_COLS), [
    [40, 41],
    [42, 43, 44],
  ]);
});

test('tam dolu 2x15 ıstaka iki adet 15lik blok üretir', () => {
  const slots = Array.from({ length: 30 }, (_, i) => i + 100);
  const blocks = extractRackBlocks(slots, 15);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].length, 15);
  assert.equal(blocks[1].length, 15);
  assert.equal(blocks[0][14], 114);
  assert.equal(blocks[1][0], 115);
});

test('5 çift düzeni 5 ayrı 2li blok olarak çıkar', () => {
  const slots = new Array(30).fill(null);
  // Satır 0: 3 çift
  slots[0] = 1; slots[1] = 2;
  slots[3] = 3; slots[4] = 4;
  slots[6] = 5; slots[7] = 6;
  // Satır 1: 2 çift + 1 tek taş
  slots[15] = 7; slots[16] = 8;
  slots[18] = 9; slots[19] = 10;
  slots[22] = 99;
  assert.deepEqual(extractRackBlocks(slots), [
    [1, 2],
    [3, 4],
    [5, 6],
    [7, 8],
    [9, 10],
    [99],
  ]);
});

test('özel sütun sayısı ile de doğru bölünür', () => {
  assert.deepEqual(extractRackBlocks([1, 2, 3, 4, null, 5], 3), [
    [1, 2, 3],
    [4],
    [5],
  ]);
});

// --- 2) Saat farkı ve geri sayım hesabı ---
test('istemci saati sunucudan ilerideyken kalan süre doğru hesaplanır', () => {
  // Sunucu: 1_000_000, yerel saat: 1_008_000 (+8 sn ileride), bitiş: 1_030_000 (30 sn var)
  const offset = computeClockOffsetMs(1_000_000, 1_008_000);
  assert.equal(offset, -8000);

  const anchor = createClockAnchor(1_000_000, 5000); // monotonic performance.now() = 5000
  assert.equal(computeRemainingMs(1_030_000, anchor, 5000), 30_000);
  assert.equal(computeRemainingSeconds(1_030_000, anchor, 5000), 30);

  // 12.4 sn sonra
  assert.equal(computeRemainingMs(1_030_000, anchor, 17_400), 17_600);
  assert.equal(computeRemainingSeconds(1_030_000, anchor, 17_400), 18);
});

test('istemci saati sunucudan gerideyken kalan süre ve son 10 sn sınırı doğru', () => {
  // Sunucu: 2_000_000, yerel saat: 1_940_000 (-60 sn geride), bitiş: 2_015_000 (15 sn var)
  const anchor = createClockAnchor(2_000_000, 10_000);
  assert.equal(computeRemainingMs(2_015_000, anchor, 10_000), 15_000);
  assert.equal(computeRemainingSeconds(2_015_000, anchor, 15_000), 10); // tam 10.0 sn
  assert.equal(computeRemainingSeconds(2_015_000, anchor, 15_001), 10); // 9.999 sn -> 10
  assert.equal(computeRemainingSeconds(2_015_000, anchor, 16_000), 9); // 9.0 sn -> 9
  assert.equal(computeRemainingSeconds(2_015_000, anchor, 24_999), 1); // 1 ms -> 1
  assert.equal(computeRemainingSeconds(2_015_000, anchor, 25_000), 0); // 0 ms -> 0
  assert.equal(computeRemainingMs(2_015_000, anchor, 30_000), 0); // negatife düşmez
});

test('yerel saat çıpadan küçükse geçen süre 0 kırpılır', () => {
  const anchor = createClockAnchor(500_000, 10_000);
  assert.equal(computeRemainingMs(520_000, anchor, 8_000), 20_000);
});

test('sira_bitis_ms null veya tanımsızsa null döner', () => {
  const anchor = createClockAnchor(500_000, 1_000);
  assert.equal(computeRemainingMs(null, anchor, 1_500), null);
  assert.equal(computeRemainingSeconds(undefined, anchor, 1_500), null);
});

// --- 3) Türkçe ceza, bitiş ve bozuldu etiketleri ---
test('tüm ceza türleri Türkçe etiketlenir', () => {
  assert.equal(penaltyTypeLabel('SoldanKullanilan'), 'soldan kullanılan');
  assert.equal(penaltyTypeLabel('Islenen'), 'işlenen');
  assert.equal(penaltyTypeLabel('HataliAcma'), 'hatalı açma');
  assert.equal(penaltyTypeLabel('SureAsimi'), 'süre aşımı');
  assert.equal(penaltyTypeLabel('IslekTasAtma'), 'işlek');
  assert.equal(penaltyTypeLabel('OkeyAtma'), 'okey attı');
  assert.equal(penaltyTypeLabel('SoldanAlamadi'), 'soldan alamadı');
  assert.equal(penaltyTypeLabel('YetersizAcilis'), 'yetersiz');

  assert.equal(
    penaltyLabel({ oyuncu: 0, tur: 'HataliAcma', puan: 101 }),
    '+101 hatalı açma'
  );
  assert.equal(
    penaltyLabel({ oyuncu: 1, tur: 'SureAsimi', puan: 202 }),
    '+202 süre aşımı'
  );
  assert.equal(
    penaltyLabel({ oyuncu: 2, tur: 'SoldanKullanilan', puan: 120 }),
    '+120 soldan kullanılan'
  );
  assert.equal(
    penaltyLabel({ oyuncu: 3, tur: 'Islenen', puan: 70 }),
    '+70 işlenen'
  );
});

test('oyun bozuldu mesajları ve el bitiş etiketleri doğru üretilir', () => {
  assert.equal(
    brokenGameMessage({ neden: 'sure_asimi', oyuncu_adi: 'Ali' }),
    'Ali süreyi iki kez doldurdu, oyun bozuldu'
  );
  assert.equal(
    brokenGameMessage({ neden: 'baglanti', oyuncu_adi: 'Ece' }),
    'Ece bağlantısı koptu, oyun bozuldu'
  );
  assert.equal(bitisTypeLabel('DesteBitti'), 'Deste bitti');
  assert.equal(
    bitisTypeLabel({ OyuncuBitti: { kazanan: 2, tur: 'CiftleOkeyle' } }),
    'Çift + okeyle bitiş'
  );
  assert.equal(
    bitisSummaryText({ OyuncuBitti: { kazanan: 2, tur: 'Okeyle' } }, ['A', 'B', 'Can', 'D'], true),
    'Can (A) eli bitirdi (okeyle)'
  );
  assert.equal(formatPlayerName('Ece', 1, true), 'Ece (B)');
  assert.equal(formatPlayerName('Ece', 1, false), 'Ece');
});

console.log(`OK (${passed} test geçti)`);
