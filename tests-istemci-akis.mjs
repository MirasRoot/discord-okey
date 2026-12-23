// V1 Faz 2 istemci akışı saf fonksiyon testleri
// Çalıştırma: node tests-istemci-akis.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { playIntro, shouldShowIntro, shouldShowIntroNow, todayISO } from './client/src/intro.js';
import {
  diffPenalties,
  formatPenaltyNotice,
  penaltyNoticeTypeLabel,
} from './client/src/okey-bildirim.js';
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
import {
  MELD_SCALES,
  MELD_ZONES,
  buildMeldZones,
  computeZoneMeldLayout,
} from './client/src/okey-table3d.js';
import { TABLE_HALF, TILE_D, TILE_H } from './client/src/okey-tiles.js';
import {
  evaluateRackBlocks,
  mergeYanciRackSlots,
  sortRackAsCift,
  sortRackAsSeri,
} from './client/src/okey-ui.js';
import { isSoftwareRendererName } from './client/src/perf.js';
import { effectiveGain, volumeToGain } from './client/src/audio-engine.js';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  createSettingsPanel,
  createSettingsStore,
  loadSettings,
  sanitizeSettings,
} from './client/src/settings.js';
import {
  ARCH_APEX_Y,
  ARCH_CENTER_Z,
  ARCH_RADIUS,
  ARCH_SPRING_Y,
  ATARI_SPOT,
  BLACKJACK_SEAT_SPOTS,
  BOX_COLLIDERS,
  DIVIDER_HALF_T,
  DIVIDER_X,
  DOOR_H,
  DOOR_Z_MAX,
  DOOR_Z_MIN,
  GAME_ZONES,
  INTERIOR_WALLS,
  LOUNGE_SEATS,
  MAP_LIMIT,
  MAP_LIMIT_X,
  MAP_LIMIT_Z,
  MAP_SIZE,
  OKEY_TABLES,
  PLANTER_SPOTS,
  PLAYER_RADIUS,
  SIDE_TABLES,
  SPAWN_ZONE,
  STATION_ACTIVE,
  TAVLA_TABLES,
  TV_SOFAS,
  TV_SPOT,
  TV_TABLE,
  WALL_HEIGHT,
  WALL_INNER,
  WALL_X,
  WALL_Z,
} from './client/src/constants.js';
import { crossesDivider, INTERIOR_WALLS as WALLS_INTERIOR_WALLS } from './client/src/walls.js';
import {
  CAM_CEILING_Y,
  CAM_LINTEL_MAX_Y,
  CAM_WALL_PAD,
  CAM_WALL_X,
  CAM_WALL_Z,
  clampCameraXZToRoom,
  constrainCameraToRoom,
  isCameraNearHanging,
  stepStandingCamera,
} from './client/src/kamera-kisit.js';
import { createRemoteInterp } from './client/src/interp.js';
import { intersectRayOrientedBox, pickCrosshairTarget, pickProximitySeat } from './client/src/hedef.js';
import { createIkram } from './client/src/ikram.js';
import {
  createVoiceLimiter,
  distanceGain,
  isSeatedPlayer,
} from './client/src/efektler.js';
import * as worldTextures from './client/src/world-textures.js';
const { makeTileable } = worldTextures;
import { C as WORLD_COLORS, createWorldMaterials } from './client/src/world-materials.js';
import { KAHVEHANE_RUGS, RUG_Y, buildKahvehane } from './client/src/world-kahvehane.js';
import { buildTableRules } from './client/src/okey-kurallar.js';
import {
  handleBlackjackServerMsg,
  toBlackjackWireMsg,
  wrapBlackjackSend,
} from './client/src/blackjack-flow.js';
import { createBlackjackUI } from './client/src/blackjack-ui.js';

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

// --- 4) Açılmış dizi bölgeleri ve isabet kutuları (çakışma + 43° ışın testi) ---
function meldObbOverlap(a, b) {
  const dx = Math.abs(b.cx - a.cx);
  if (dx >= (a.sx + b.sx) * 0.5) return false;
  const dy = b.cy - a.cy;
  const dz = b.cz - a.cz;
  const c = Math.cos(a.rotX);
  const s = Math.sin(a.rotX);
  const py = Math.abs(dy * c + dz * s);
  if (py >= (a.sy + b.sy) * 0.5) return false;
  const pz = Math.abs(-dy * s + dz * c);
  if (pz >= (a.sz + b.sz) * 0.5) return false;
  return true;
}

function meldXzFootprintOverlap(a, b) {
  const dx = Math.abs(b.cx - a.cx);
  if (dx >= (a.sx + b.sx) * 0.5) return false;
  const absS = Math.abs(Math.sin(a.rotX));
  const absC = Math.abs(Math.cos(a.rotX));
  const hzA = (a.sy * absS + a.sz * absC) * 0.5;
  const hzB = (b.sy * absS + b.sz * absC) * 0.5;
  return Math.abs(b.cz - a.cz) < hzA + hzB;
}

test('MELD_ZONES boyutları TABLE_HALF\'tan türetilir ve bölgeler çakışmaz', () => {
  for (const half of [1.1, TABLE_HALF, 1.8]) {
    const zones = buildMeldZones(half);
    assert.equal(zones.length, 4);
    const bounds = zones.map((z) => ({
      minX: z.x - z.w * 0.5,
      maxX: z.x + z.w * 0.5,
      minZ: z.dir === 0 ? z.z - z.d * 0.5 : z.dir > 0 ? z.z : z.z - z.d,
      maxZ: z.dir === 0 ? z.z + z.d * 0.5 : z.dir > 0 ? z.z + z.d : z.z,
    }));
    for (let i = 0; i < bounds.length; i++) {
      const b = bounds[i];
      assert.ok(b.maxX > b.minX && b.maxZ > b.minZ);
      assert.ok(Math.max(Math.abs(b.minX), Math.abs(b.maxX)) <= half - 0.43 + 1e-9);
      assert.ok(Math.max(Math.abs(b.minZ), Math.abs(b.maxZ)) <= half - 0.43 + 1e-9);
      for (let j = i + 1; j < bounds.length; j++) {
        const o = bounds[j];
        const sepX = b.maxX <= o.minX || o.maxX <= b.minX;
        const sepZ = b.maxZ <= o.minZ || o.maxZ <= b.minZ;
        assert.ok(sepX || sepZ, `bölge ${i} ve ${j} (half=${half}) çakıştı`);
      }
    }
  }
  const small = buildMeldZones(1.1);
  const large = buildMeldZones(1.8);
  assert.ok(large[0].w > small[0].w && large[0].d > small[0].d);
  assert.ok(large[1].w > small[1].w);
});

test('isabet kutuları tüm ölçeklerde ve bölgelerde çakışmaz', () => {
  const cases = [
    [3, 4, 3, 4],
    new Array(16).fill(3),
    new Array(24).fill(3),
    new Array(32).fill(3),
    new Array(44).fill(3),
    [14, 3, 3, 3],
  ];
  const seenScales = new Set();
  for (let rel = 0; rel < MELD_ZONES.length; rel++) {
    for (const counts of cases) {
      const layout = computeZoneMeldLayout(rel, counts);
      assert.ok(layout);
      seenScales.add(Number(layout.tileScale.toFixed(2)));
      for (let i = 0; i < layout.items.length; i++) {
        const hbA = layout.items[i].hitBox;
        assert.ok(hbA.sy >= TILE_H * layout.tileScale);
        assert.ok(hbA.sz > TILE_D * layout.tileScale);
        for (let j = i + 1; j < layout.items.length; j++) {
          const hbB = layout.items[j].hitBox;
          assert.equal(
            meldObbOverlap(hbA, hbB),
            false,
            `OBB çakışması rel=${rel} s=${layout.tileScale} (${i},${j})`
          );
          assert.equal(
            meldXzFootprintOverlap(hbA, hbB),
            false,
            `XZ izdüşüm çakışması rel=${rel} s=${layout.tileScale} (${i},${j})`
          );
        }
      }
    }
  }
  // Hem büyük ölçek, hem <=0.68 / 0.52, hem de sıkıştırılmış ölçek kapsanmalı
  assert.ok([...seenScales].some((s) => s >= 1.0));
  assert.ok([...seenScales].some((s) => s <= 0.68 && s >= 0.52));
  assert.ok([...seenScales].some((s) => s < MELD_SCALES[MELD_SCALES.length - 1]));

  // 4 bölge aynı anda doluyken bölgeler arası da çakışma olmamalı
  const allBoxes = [];
  for (let rel = 0; rel < 4; rel++) {
    const layout = computeZoneMeldLayout(rel, new Array(20).fill(3));
    for (const it of layout.items) allBoxes.push(it.hitBox);
  }
  for (let i = 0; i < allBoxes.length; i++) {
    for (let j = i + 1; j < allBoxes.length; j++) {
      assert.equal(meldObbOverlap(allBoxes[i], allBoxes[j]), false);
    }
  }
});

test('en küçük ölçekte sığmayan diziler bölge içine sıkıştırılır', () => {
  const minScale = MELD_SCALES[MELD_SCALES.length - 1];
  for (const counts of [[14, 3, 3], new Array(44).fill(3)]) {
    const layout = computeZoneMeldLayout(1, counts);
    assert.ok(layout.tileScale < minScale);
    const z = layout.zone;
    const minX = z.x - z.w * 0.5 - 1e-9;
    const maxX = z.x + z.w * 0.5 + 1e-9;
    const minZ = z.z - z.d * 0.5 - 1e-9;
    const maxZ = z.z + z.d * 0.5 + 1e-9;
    for (const it of layout.items) {
      assert.ok(it.centerX - it.w * 0.5 >= minX && it.centerX + it.w * 0.5 <= maxX);
      assert.ok(it.z - layout.footD * 0.5 >= minZ && it.z + layout.footD * 0.5 <= maxZ);
    }
  }
});

test('~43° oturmuş kameradan arka satırın görünen yüzüne atılan ışın doğru diziye çarpar', () => {
  const camOrigin = new THREE.Vector3(0, 1.12, 1.78);
  const raycaster = new THREE.Raycaster();
  const mat = new THREE.MeshBasicMaterial();
  const tilt = 30 * (Math.PI / 180);
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);

  for (const counts of [[5, 5, 5, 5], new Array(28).fill(3)]) {
    const layout = computeZoneMeldLayout(0, counts);
    assert.ok(layout.rowsCount >= 2);
    const meshes = layout.items.map((it) => {
      const hb = it.hitBox;
      const m = new THREE.Mesh(new THREE.BoxGeometry(hb.sx, hb.sy, hb.sz), mat);
      m.position.set(hb.cx, hb.cy, hb.cz);
      m.quaternion.setFromEuler(new THREE.Euler(hb.rotX, 0, 0));
      m.userData = { meldIndex: it.meldIndex, row: it.row };
      m.updateMatrixWorld(true);
      return m;
    });

    for (const it of layout.items) {
      const target = new THREE.Vector3(
        it.centerX,
        layout.tileY + TILE_D * layout.tileScale * 0.5 * cosT,
        it.z + TILE_D * layout.tileScale * 0.5 * sinT
      );
      const dir = target.sub(camOrigin).normalize();
      raycaster.set(camOrigin, dir);
      const hits = raycaster.intersectObjects(meshes, false);
      assert.ok(hits.length > 0, `ışın dizi ${it.meldIndex} (satır ${it.row}) hedefini ıskaladı`);
      assert.equal(
        hits[0].object.userData.meldIndex,
        it.meldIndex,
        `ışın satır ${it.row} yerine satır ${hits[0].object.userData.row} kutusuna çarptı`
      );
    }
  }
});

// --- 5) Ceza bildirimi fark hesabı (diffPenalties) ve Türkçe bildirim metinleri ---
test('diffPenalties yeni eklenen ve tekrar eden cezaları doğru ayıklar', () => {
  const c1 = { oyuncu: 0, tur: 'HataliAcma', puan: 101 };
  const c2 = { oyuncu: 1, tur: 'OkeyAtma', puan: 101 };
  const c3 = { oyuncu: 0, tur: 'HataliAcma', puan: 101 }; // sonraki turda özdeş ceza
  const c4 = { oyuncu: 2, tur: 'SureAsimi', puan: 202 };

  // Boş / geçersiz yeni liste
  assert.deepEqual(diffPenalties([], []), []);
  assert.deepEqual(diffPenalties([c1], []), []);
  assert.deepEqual(diffPenalties([c1], null), []);

  // İlk ceza ve art arda eklenen cezalar
  assert.deepEqual(diffPenalties([], [c1]), [c1]);
  assert.deepEqual(diffPenalties([c1], [c1]), []);
  assert.deepEqual(diffPenalties([c1], [c1, c2]), [c2]);
  assert.deepEqual(diffPenalties([c1, c2], [c1, c2, c3, c4]), [c3, c4]);

  // Aynı önekte kısalma (bayat paket) yeni bildirim üretmez
  assert.deepEqual(diffPenalties([c1, c2], [c1]), []);

  // El değişiminde sıfırlanan (veya farklılaşan) liste yeni cezaları döner
  assert.deepEqual(diffPenalties([], [c4]), [c4]);
  assert.deepEqual(diffPenalties([c1, c2], [c4]), [c4]);
});

test('ceza bildirim metinleri yerel oyuncu ve diğer oyuncular için doğru biçimlenir', () => {
  assert.equal(
    formatPenaltyNotice({ oyuncu: 0, tur: 'HataliAcma', puan: 101 }, { isMine: true }),
    'Hatalı açma +101'
  );
  assert.equal(
    formatPenaltyNotice({ oyuncu: 0, tur: 'OkeyAtma', puan: 101 }, { isMine: true }),
    'Okey attın +101'
  );
  assert.equal(
    formatPenaltyNotice({ oyuncu: 0, tur: 'IslekTasAtma', puan: 101 }, { isMine: true }),
    'İşlek taş attın +101'
  );
  assert.equal(
    formatPenaltyNotice({ oyuncu: 0, tur: 'SoldanAlamadi', puan: 101 }, { isMine: true }),
    'Soldan alamadın +101'
  );
  assert.equal(
    formatPenaltyNotice({ oyuncu: 0, tur: 'SureAsimi', puan: 202 }, { isMine: true }),
    'Süre aşımı +202'
  );
  assert.equal(
    formatPenaltyNotice({ oyuncu: 0, tur: 'SoldanKullanilan', puan: 90 }, { isMine: true }),
    'Soldan kullanılan +90'
  );
  assert.equal(
    formatPenaltyNotice({ oyuncu: 0, tur: 'Islenen', puan: 80 }, { isMine: true }),
    'İşlenen +80'
  );

  // Diğer oyuncular için "<ad>: <tür> +<puan>" biçimi
  assert.equal(
    formatPenaltyNotice(
      { oyuncu: 2, tur: 'HataliAcma', puan: 101 },
      { isMine: false, playerName: 'Ece' }
    ),
    'Ece: Hatalı açma +101'
  );
  assert.equal(
    formatPenaltyNotice(
      { oyuncu: 1, tur: 'OkeyAtma', puan: 101 },
      { isMine: false, playerName: 'Ali' }
    ),
    'Ali: Okey attı +101'
  );
  assert.equal(penaltyNoticeTypeLabel('IslekTasAtma', false), 'İşlek taş attı');
  assert.equal(penaltyNoticeTypeLabel('SoldanAlamadi', false), 'Soldan alamadı');
});

// --- 6) Ayarlar deposu (varsayılan, localStorage hatası, doğrulama, onChange) ---
test('ayarlar okunamazsa veya bozuksa varsayılan değerler döner', () => {
  assert.deepEqual(loadSettings(null), {
    puanGostergesi: false,
    sesSeviyesi: 0.8,
    muzikSeviyesi: 0.25,
    muzikAcik: true,
    efektSeviyesi: 0.8,
    fareHassasiyeti: 1.0,
    kalite: 'otomatik',
    perfKatmani: false,
  });

  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  assert.deepEqual(loadSettings(throwingStorage), DEFAULT_SETTINGS);

  const corruptStorage = {
    getItem() {
      return '{bozuk-json';
    },
  };
  assert.deepEqual(loadSettings(corruptStorage), DEFAULT_SETTINGS);

  assert.deepEqual(
    sanitizeSettings({
      puanGostergesi: true,
      sesSeviyesi: 2.5,
      fareHassasiyeti: -1,
      kalite: 'ultra',
      perfKatmani: 'evet',
    }),
    {
      puanGostergesi: true,
      sesSeviyesi: 1,
      muzikSeviyesi: 0.25,
      muzikAcik: true,
      efektSeviyesi: 0.8,
      fareHassasiyeti: 0.2,
      kalite: 'otomatik',
      perfKatmani: false,
    }
  );
});

test('ayar deposu localStorage yazar ve onChange olayını doğru tetikler', () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  };

  const store = createSettingsStore(mockStorage);
  const events = [];
  const off = store.onChange((next, changed) => events.push({ next, changed }));

  assert.equal(store.set('puanGostergesi', false), false); // değişiklik yok
  assert.equal(events.length, 0);

  assert.equal(store.set('puanGostergesi', true), true);
  assert.equal(store.set({ sesSeviyesi: 0.45, kalite: 'dusuk', perfKatmani: true }), true);
  assert.equal(events.length, 2);
  assert.deepEqual(events[0].changed, ['puanGostergesi']);
  assert.deepEqual(events[1].changed, ['sesSeviyesi', 'kalite', 'perfKatmani']);
  assert.equal(events[1].next.kalite, 'dusuk');

  // Depodan tekrar okunduğunda kalıcı olmalı
  assert.ok(mem.has(SETTINGS_STORAGE_KEY));
  const reloaded = loadSettings(mockStorage);
  assert.deepEqual(reloaded, {
    puanGostergesi: true,
    sesSeviyesi: 0.45,
    muzikSeviyesi: 0.25,
    muzikAcik: true,
    efektSeviyesi: 0.8,
    fareHassasiyeti: 1.0,
    kalite: 'dusuk',
    perfKatmani: true,
  });

  off();
  store.set('fareHassasiyeti', 1.5);
  assert.equal(events.length, 2); // abonelik iptali sonrası bildirim yok
});

// --- 7) Yazılım çizimi renderer adı algısı ---
test('yazılım WebGL renderer adları doğru algılanır', () => {
  assert.equal(isSoftwareRendererName('Google SwiftShader'), true);
  assert.equal(
    isSoftwareRendererName('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))'),
    true
  );
  assert.equal(isSoftwareRendererName('llvmpipe (LLVM 15.0.7, 256 bits)'), true);
  assert.equal(isSoftwareRendererName('Microsoft Basic Render Driver'), true);
  assert.equal(isSoftwareRendererName('Mesa Software Rasterizer'), true);

  assert.equal(
    isSoftwareRendererName('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)'),
    false
  );
  assert.equal(isSoftwareRendererName('Apple M2'), false);
  assert.equal(isSoftwareRendererName('AMD Radeon RX 6700 XT'), false);
  assert.equal(isSoftwareRendererName(''), false);
  assert.equal(isSoftwareRendererName(null), false);
  assert.equal(isSoftwareRendererName(undefined), false);
});

// --- 8) Istaka blok değer toplamı (evaluateRackBlocks) ---
test('ıstakadaki geçerli seri ve per bloklarının değerlerini ve toplamını hesaplar', () => {
  const normal = (id, renk, sayi) => ({ id, tas: { Normal: { renk, sayi } } });
  const sahte = (id) => ({ id, tas: 'SahteOkey' });
  const okey = { renk: 'Mavi', sayi: 5 };

  const tiles = new Map([
    // Satır 0, sütun 0-2: Kırmızı 10-11-12 (Seri = 33)
    [1, normal(1, 'Kirmizi', 10)],
    [2, normal(2, 'Kirmizi', 11)],
    [3, normal(3, 'Kirmizi', 12)],
    // Satır 0, sütun 4-6: 13 per (Sarı, Siyah, Kırmızı = 39)
    [4, normal(4, 'Sari', 13)],
    [5, normal(5, 'Siyah', 13)],
    [6, normal(6, 'Kirmizi', 13)],
    // Satır 0, sütun 8-9: geçersiz 2'li blok (sayılmamalı)
    [7, normal(7, 'Sari', 7)],
    [8, normal(8, 'Sari', 8)],
    // Satır 1, sütun 0-2: Sarı 11, Sarı 12, gerçek Okey (Mavi 5 -> 13 olur; Seri = 36)
    [9, normal(9, 'Sari', 11)],
    [10, normal(10, 'Sari', 12)],
    [11, normal(11, 'Mavi', 5)],
    // Satır 1, sütun 4-6: Sarı 5, Kırmızı 5, SahteOkey (= Mavi 5; Per = 15)
    [12, normal(12, 'Sari', 5)],
    [13, normal(13, 'Kirmizi', 5)],
    [14, sahte(14)],
    // Satır 1, sütun 9-11: geçersiz 3'lü (farklı renk + farklı sayı)
    [15, normal(15, 'Sari', 2)],
    [16, normal(16, 'Mavi', 4)],
    [17, normal(17, 'Siyah', 9)],
  ]);

  const slots = new Array(30).fill(null);
  slots[0] = 1; slots[1] = 2; slots[2] = 3;
  slots[4] = 4; slots[5] = 5; slots[6] = 6;
  slots[8] = 7; slots[9] = 8;
  slots[15] = 9; slots[16] = 10; slots[17] = 11;
  slots[19] = 12; slots[20] = 13; slots[21] = 14;
  slots[24] = 15; slots[25] = 16; slots[26] = 17;

  const res = evaluateRackBlocks(slots, tiles, okey);
  assert.equal(res.blocks.length, 4);
  assert.equal(res.total, 33 + 39 + 36 + 15);
  assert.deepEqual(
    res.blocks.map((b) => ({ row: b.row, startCol: b.startCol, endCol: b.endCol, tur: b.tur, deger: b.deger })),
    [
      { row: 0, startCol: 0, endCol: 2, tur: 'Seri', deger: 33 },
      { row: 0, startCol: 4, endCol: 6, tur: 'Per', deger: 39 },
      { row: 1, startCol: 0, endCol: 2, tur: 'Seri', deger: 36 },
      { row: 1, startCol: 4, endCol: 6, tur: 'Per', deger: 15 },
    ]
  );

  // Boş veya geçersiz ıstaka
  assert.deepEqual(evaluateRackBlocks([], tiles, okey), { blocks: [], total: 0 });
  assert.deepEqual(evaluateRackBlocks(new Array(30).fill(null), tiles, okey), { blocks: [], total: 0 });
});

test('satır sonu blok değer hesabında da blokları böler', () => {
  const normal = (id, renk, sayi) => ({ id, tas: { Normal: { renk, sayi } } });
  const tiles = new Map([
    [1, normal(1, 'Sari', 7)],
    [2, normal(2, 'Sari', 8)],
    [3, normal(3, 'Sari', 9)],
  ]);
  const slots = new Array(30).fill(null);
  // Satır 0 sonu (13, 14) + Satır 1 başı (15): bölünmeli, geçerli blok olmamalı
  slots[13] = 1;
  slots[14] = 2;
  slots[15] = 3;
  assert.deepEqual(evaluateRackBlocks(slots, tiles, { renk: 'Kirmizi', sayi: 1 }), {
    blocks: [],
    total: 0,
  });
});

// --- 9) Crosshair hedef seçimi (ray -> hedef) ---
test('crosshair ışını menzildeki oyuncuyu yumruk ve ikram bayraklarıyla seçer', () => {
  const me = { id: 'p1', x: 0, z: 0 };
  const closeStanding = { id: 'p2', x: 0, z: -1.5, seat: null, salon: null, yanci: null, away: false };
  const midStanding = { id: 'p3', x: 0, z: -2.6, seat: null, salon: null, yanci: null, away: false };
  const seated = { id: 'p4', x: 0, z: -1.6, seat: 0, salon: null, yanci: null, away: false };
  const awayPlayer = { id: 'p5', x: 0, z: -1.2, seat: null, salon: null, yanci: null, away: true };

  // 1.5 m ayakta -> hem çay hem yumruk
  const hitClose = pickCrosshairTarget({
    rayOrigin: { x: 0, y: 1.2, z: 0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me,
    players: [me, closeStanding],
    tables: [],
    loungeSeats: [],
  });
  assert.equal(hitClose?.kind, 'player');
  assert.equal(hitClose.player.id, 'p2');
  assert.equal(hitClose.canTea, true);
  assert.equal(hitClose.canPunch, true);

  // 2.6 m ayakta -> TEA_RANGE (3.0) içi, PUNCH_RANGE (2.0) dışı
  const hitMid = pickCrosshairTarget({
    rayOrigin: { x: 0, y: 1.2, z: 0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me,
    players: [me, midStanding],
    tables: [],
    loungeSeats: [],
  });
  assert.equal(hitMid?.kind, 'player');
  assert.equal(hitMid.player.id, 'p3');
  assert.equal(hitMid.canTea, true);
  assert.equal(hitMid.canPunch, false);

  // Oturan oyuncuya çay verilebilir ama yumruk atılamaz
  const hitSeated = pickCrosshairTarget({
    rayOrigin: { x: 0, y: 1.0, z: 0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me,
    players: [me, seated],
    tables: [],
    loungeSeats: [],
  });
  assert.equal(hitSeated?.kind, 'player');
  assert.equal(hitSeated.canTea, true);
  assert.equal(hitSeated.canPunch, false);

  // Uzakta (away) oyuncu hedef alınmaz
  const hitAway = pickCrosshairTarget({
    rayOrigin: { x: 0, y: 1.2, z: 0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me,
    players: [me, awayPlayer],
    tables: [],
    loungeSeats: [],
  });
  assert.equal(hitAway, null);
});

test('menzil dışındaki hedefe veya boşluğa bakınca en yakına düşmez', () => {
  const me = { id: 'p1', x: 0, z: 0 };
  const nearbyLeft = { id: 'p2', x: -1.1, z: 0, seat: null, salon: null, yanci: null, away: false };
  const farAhead = { id: 'p3', x: 0, z: -4.5, seat: null, salon: null, yanci: null, away: false };

  // Uzak oyuncuya bakarken yandaki yakın oyuncuya düşmemeli
  const resFarPlayer = pickCrosshairTarget({
    rayOrigin: { x: 0, y: 1.2, z: 0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me,
    players: [me, nearbyLeft, farAhead],
    tables: [],
    loungeSeats: [],
  });
  assert.equal(resFarPlayer, null);

  // Boşluğa bakarken yakındaki oyuncu veya koltuk seçilmemeli
  const nearSeat = { id: 0, x: 2.0, z: 0, seats: [{ tableId: 0, index: 0, x: 1.0, z: 0, ry: 0 }] };
  const resEmpty = pickCrosshairTarget({
    rayOrigin: { x: 0, y: 1.2, z: 0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me,
    players: [me, nearbyLeft],
    tables: [nearSeat],
    tableSeatsOccupied: [[null]],
    loungeSeats: [],
  });
  assert.equal(resEmpty, null);

  // Uzaktaki sandalyeye bakarken yakındaki diğer sandalyeye düşmemeli
  const tables = [
    {
      id: 0,
      x: 0,
      z: -6,
      seats: [
        { tableId: 0, index: 0, x: -1.0, z: 0, ry: 0 },
        { tableId: 0, index: 1, x: 0, z: -4.0, ry: 0 },
      ],
    },
  ];
  const resFarSeat = pickCrosshairTarget({
    rayOrigin: { x: 0, y: 0.6, z: 0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me,
    players: [me],
    tables,
    tableSeatsOccupied: [[null, null]],
    loungeSeats: [],
  });
  assert.equal(resFarSeat, null);
});

test('ışın hattında ilk isabet eden hedef kazanır (oyuncu vs sandalye)', () => {
  const me = { id: 'p1', x: 0, z: 0 };
  const tables = [
    {
      id: 0,
      x: 0,
      z: -4,
      seats: [{ tableId: 0, index: 0, x: 0, z: -2.0, ry: 0 }],
    },
  ];

  // Oyuncu sandalyenin önündeyse oyuncu seçilir
  const playerFront = { id: 'p2', x: 0, z: -1.1, seat: null, salon: null, yanci: null, away: false };
  const hit1 = pickCrosshairTarget({
    rayOrigin: { x: 0, y: 0.7, z: 0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me,
    players: [me, playerFront],
    tables,
    tableSeatsOccupied: [[null]],
    loungeSeats: [],
  });
  assert.equal(hit1?.kind, 'player');
  assert.equal(hit1.player.id, 'p2');

  // Sandalye oyuncunun önündeyse sandalye seçilir
  const playerBehind = { id: 'p3', x: 0, z: -2.8, seat: null, salon: null, yanci: null, away: false };
  const hit2 = pickCrosshairTarget({
    rayOrigin: { x: 0, y: 0.7, z: 0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me,
    players: [me, playerBehind],
    tables,
    tableSeatsOccupied: [[null]],
    loungeSeats: [],
  });
  assert.equal(hit2?.kind, 'seat');
  assert.equal(hit2.tableId, 0);
  assert.equal(hit2.index, 0);
  assert.equal(hit2.canSit, true);
});

test('okey koltuğu, yancı taburesi, açılı salon koltuğu ve aktif masa doğru seçilir', () => {
  const tbl0 = OKEY_TABLES[0];
  const s0 = tbl0.seats[0];
  const occ = [[null, null, null, null], [null, null, null, null]];

  // Boş okey koltuğu
  const meNearSeat = { id: 'p1', x: s0.x, z: s0.z - 1.5 };
  const hitSeat = pickCrosshairTarget({
    rayOrigin: { x: meNearSeat.x, y: 0.7, z: meNearSeat.z },
    rayDir: { x: 0, y: 0, z: 1 },
    me: meNearSeat,
    players: [meNearSeat],
    tables: OKEY_TABLES,
    tableSeatsOccupied: occ,
    tableYanciOccupied: [null, null],
    loungeSeats: LOUNGE_SEATS,
    loungeOccupied: new Array(LOUNGE_SEATS.length).fill(null),
  });
  assert.equal(hitSeat?.kind, 'seat');
  assert.equal(hitSeat.tableId, 0);
  assert.equal(hitSeat.index, 0);

  // Dolu okey koltuğu seçilmez; yanındaki yancı taburesi seçilir
  const ys0 = tbl0.yanciSeats[0];
  const meNearYanci = { id: 'p1', x: ys0.x, z: ys0.z - 1.2 };
  const hitYanci = pickCrosshairTarget({
    rayOrigin: { x: meNearYanci.x, y: 0.35, z: meNearYanci.z },
    rayDir: { x: 0, y: 0, z: 1 },
    me: meNearYanci,
    players: [meNearYanci],
    tables: OKEY_TABLES,
    tableSeatsOccupied: [['p2', null, null, null], [null, null, null, null]],
    tableYanciOccupied: [null, null],
    loungeSeats: [],
  });
  assert.equal(hitYanci?.kind, 'yanci');
  assert.equal(hitYanci.tableId, 0);
  assert.equal(hitYanci.index, 0);
  assert.equal(hitYanci.canSit, true);

  // Açılı TV kanepesi salon koltuğu (LOUNGE_SEATS[4], ry = 2.79)
  const tvSeat = LOUNGE_SEATS[4];
  const meNearTv = { id: 'p1', x: tvSeat.standX, z: tvSeat.standZ };
  const toSeat = { x: tvSeat.x - meNearTv.x, y: 0.5 - 1.2, z: tvSeat.z - meNearTv.z };
  const hitSalon = pickCrosshairTarget({
    rayOrigin: { x: meNearTv.x, y: 1.2, z: meNearTv.z },
    rayDir: toSeat,
    me: meNearTv,
    players: [meNearTv],
    tables: [],
    loungeSeats: LOUNGE_SEATS,
    loungeOccupied: new Array(LOUNGE_SEATS.length).fill(null),
  });
  assert.equal(hitSalon?.kind, 'salon');
  assert.equal(hitSalon.index, 4);
  assert.equal(hitSalon.canSit, true);

  // Dolu salon koltuğu seçilmez
  const loungeOcc = new Array(LOUNGE_SEATS.length).fill(null);
  loungeOcc[4] = 'p9';
  const hitSalonOcc = pickCrosshairTarget({
    rayOrigin: { x: meNearTv.x, y: 1.2, z: meNearTv.z },
    rayDir: toSeat,
    me: meNearTv,
    players: [meNearTv],
    tables: [],
    loungeSeats: LOUNGE_SEATS,
    loungeOccupied: loungeOcc,
  });
  assert.equal(hitSalonOcc, null);

  // Aktif okey masası izleme hedefi (WATCH_RANGE = 4.2)
  const meNearTbl = { id: 'p1', x: tbl0.x, z: tbl0.z - 3.2 };
  const hitWatch = pickCrosshairTarget({
    rayOrigin: { x: meNearTbl.x, y: 1.4, z: meNearTbl.z },
    rayDir: { x: 0, y: -0.25, z: 1 },
    me: meNearTbl,
    players: [meNearTbl],
    tables: OKEY_TABLES,
    tableSeatsOccupied: [['p2', 'p3', 'p4', 'p5'], [null, null, null, null]],
    tableYanciOccupied: [{ id: 'p6', seat: 0 }, null],
    loungeSeats: [],
    hasActiveGame: (ti) => ti === 0,
  });
  assert.equal(hitWatch?.kind, 'watch');
  assert.equal(hitWatch.tableId, 0);
  assert.equal(hitWatch.canWatch, true);
});

test('omuz kamerası gerideyken oyuncunun arkasındaki hedefleri yok sayar', () => {
  const me = { id: 'p1', x: 0, z: 0 };
  const behindMe = { id: 'p2', x: 0.45, z: 3.0, seat: null, salon: null, yanci: null, away: false };
  const aheadOfMe = { id: 'p3', x: 0.45, z: -1.8, seat: null, salon: null, yanci: null, away: false };

  // Kamera oyuncunun 6 m arkasında ve +0.45 m sağ omzunda, -Z yönüne bakıyor
  const hit = pickCrosshairTarget({
    rayOrigin: { x: 0.45, y: 1.5, z: 6.0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me,
    players: [me, behindMe, aheadOfMe],
    tables: [],
    loungeSeats: [],
  });
  assert.equal(hit?.kind, 'player');
  assert.equal(hit.player.id, 'p3');

  // Dönmüş OBB doğrudan testi (45° dönmüş dar kutu)
  const rotBox = { x: 0, z: -2, ry: Math.PI / 4, halfW: 0.5, halfD: 0.1, minY: 0, maxY: 1 };
  const tHit = intersectRayOrientedBox({ x: 0, y: 0.5, z: 0 }, { x: 0, y: 0, z: -1 }, rotBox, 0);
  assert.ok(tHit !== null && tHit > 1.8 && tHit < 2.0);
});

// --- 9b) Yakınlık tabanlı oturma seçimi (pickProximitySeat) ---
test('pickProximitySeat yakın boş okey sandalyesini ve salon koltuğunu doğru biçimde seçer', () => {
  const s0 = OKEY_TABLES[0].seats[0];
  const hitSeat = pickProximitySeat({
    me: { id: 'p1', x: s0.x, z: s0.z - 1.1 },
    tables: OKEY_TABLES,
    tableSeatsOccupied: [[null, null, null, null], [null, null, null, null]],
    loungeSeats: LOUNGE_SEATS,
    loungeOccupied: new Array(LOUNGE_SEATS.length).fill(null),
  });
  assert.equal(hitSeat?.kind, 'seat');
  assert.equal(hitSeat.tableId, 0);
  assert.equal(hitSeat.index, 0);
  assert.equal(hitSeat.seat, s0);
  assert.equal(hitSeat.canSit, true);
  assert.equal(hitSeat.canTea, false);
  assert.equal(hitSeat.canPunch, false);
  assert.equal(hitSeat.canWatch, false);
  assert.ok(Math.abs(hitSeat.playerDist - 1.1) < 1e-9);

  const ls4 = LOUNGE_SEATS[4];
  const hitSalon = pickProximitySeat({
    me: { id: 'p1', x: ls4.standX, z: ls4.standZ },
    tables: OKEY_TABLES,
    tableSeatsOccupied: [[null, null, null, null], [null, null, null, null]],
    loungeSeats: LOUNGE_SEATS,
    loungeOccupied: new Array(LOUNGE_SEATS.length).fill(null),
  });
  assert.equal(hitSalon?.kind, 'salon');
  assert.equal(hitSalon.index, 4);
  assert.equal(hitSalon.seat, ls4);
  assert.equal(hitSalon.canSit, true);
});

test('pickProximitySeat dolu sandalyeyi atlar', () => {
  const s0 = OKEY_TABLES[0].seats[0];
  const hit = pickProximitySeat({
    me: { id: 'p1', x: s0.x, z: s0.z - 0.8 },
    tables: OKEY_TABLES,
    tableSeatsOccupied: [['p2', null, null, null], [null, null, null, null]],
    loungeSeats: LOUNGE_SEATS,
    loungeOccupied: new Array(LOUNGE_SEATS.length).fill(null),
  });
  assert.equal(hit, null);

  const ls0 = LOUNGE_SEATS[0];
  const loungeOcc = new Array(LOUNGE_SEATS.length).fill(null);
  loungeOcc[0] = 'p9';
  const hitSalon = pickProximitySeat({
    me: { id: 'p1', x: ls0.x + 0.5, z: ls0.z },
    tables: [],
    loungeSeats: [ls0],
    loungeOccupied: loungeOcc,
  });
  assert.equal(hitSalon, null);
});

test('pickProximitySeat radius dışındaysa null döner ve yancı taburesini seçmez', () => {
  const s0 = OKEY_TABLES[0].seats[0];
  const far = pickProximitySeat({
    me: { id: 'p1', x: s0.x, z: s0.z - 1.65 },
    tables: OKEY_TABLES,
    tableSeatsOccupied: [[null, null, null, null], [null, null, null, null]],
    loungeSeats: LOUNGE_SEATS,
    loungeOccupied: new Array(LOUNGE_SEATS.length).fill(null),
    radius: 1.6,
  });
  assert.equal(far, null);

  // Yancı taburesi üstünde durup tüm normal sandalyeler doluyken null dönmeli
  const ys0 = OKEY_TABLES[0].yanciSeats[0];
  const onYanci = pickProximitySeat({
    me: { id: 'p1', x: ys0.x, z: ys0.z },
    tables: OKEY_TABLES,
    tableSeatsOccupied: [['p2', 'p3', 'p4', 'p5'], [null, null, null, null]],
    loungeSeats: [],
  });
  assert.equal(onYanci, null);
});

test('pickProximitySeat iki boş sandalyeden en yakını seçer', () => {
  const customTables = [
    {
      id: 0,
      x: 0,
      z: 0,
      seats: [
        { tableId: 0, index: 0, x: 1.4, z: 0, ry: 0 },
        { tableId: 0, index: 1, x: -0.9, z: 0, ry: Math.PI / 2 },
      ],
    },
  ];
  const closest = pickProximitySeat({
    me: { id: 'p1', x: 0, z: 0 },
    tables: customTables,
    tableSeatsOccupied: [[null, null]],
    loungeSeats: [{ index: 0, x: 0, z: 1.2, ry: 0 }],
    loungeOccupied: [null],
    radius: 1.6,
  });
  assert.equal(closest?.kind, 'seat');
  assert.equal(closest.tableId, 0);
  assert.equal(closest.index, 1);
  assert.ok(Math.abs(closest.playerDist - 0.9) < 1e-9);
});

// --- 10) İkram menüsü canlı bekleme sayacı ve zamanlayıcı temizliği ---
test('ikram menüsü açıkken bekleme sayacı canlı güncellenir ve kapanınca zamanlayıcı temizlenir', () => {
  function createFakeElement(tag) {
    const classes = new Set();
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      type: '',
      disabled: false,
      title: '',
      textContent: '',
      style: {},
      offsetWidth: 190,
      offsetHeight: 76,
      children: [],
      parentElement: null,
      get className() {
        return [...classes].join(' ');
      },
      set className(v) {
        classes.clear();
        for (const c of String(v).split(/\s+/)) {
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
      appendChild(child) {
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      replaceChildren(...nodes) {
        for (const ch of el.children) ch.parentElement = null;
        el.children = [];
        for (const n of nodes) el.appendChild(n);
      },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentElement;
        }
        return false;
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
        const set = listeners.get('click');
        if (!set) return;
        const ev = { target: el, stopPropagation() {}, preventDefault() {} };
        for (const fn of [...set]) fn(ev);
      },
    };
    return el;
  }

  const head = createFakeElement('head');
  const body = createFakeElement('body');
  const fakeDoc = {
    head,
    body,
    pointerLockElement: null,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    getElementById: (id) =>
      head.children.find((el) => el.id === id) || body.children.find((el) => el.id === id) || null,
    addEventListener() {},
    removeEventListener() {},
  };
  const fakeWin = {
    innerWidth: 1024,
    innerHeight: 768,
    addEventListener() {},
    removeEventListener() {},
  };

  let nextTimerId = 1;
  const timers = new Map();
  const tickIntervals = () => {
    for (const entry of [...timers.values()]) entry.fn();
  };

  const hadDocument = 'document' in globalThis;
  const origDocument = globalThis.document;
  const hadWindow = 'window' in globalThis;
  const origWindow = globalThis.window;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;

  globalThis.document = fakeDoc;
  globalThis.window = fakeWin;
  globalThis.setInterval = (fn, ms) => {
    const id = nextTimerId++;
    timers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearInterval = (id) => {
    timers.delete(id);
  };

  try {
    let now = 1000;
    const me = { id: 'p1', name: 'Ben', x: 0, z: 0 };
    const target = { id: 'p2', name: 'Ali', x: 1, z: 0, away: false };
    const sent = [];
    const domElement = createFakeElement('canvas');

    const ikram = createIkram({
      camera: new THREE.PerspectiveCamera(),
      domElement,
      getMe: () => me,
      getPlayers: () => [me, target],
      getPlayerById: (id) => (id === 'p2' ? target : id === 'p1' ? me : null),
      isJoined: () => true,
      isSameTable: () => false,
      isStanding: () => true,
      isBlockedByGame: () => false,
      send: (msg) => sent.push(msg),
      cooldownMs: 3000,
      getNow: () => now,
    });

    const menuEl = body.children.find((el) => el.id === 'ikram-menu');
    assert.ok(menuEl);
    const getBtn = () => menuEl.children.find((el) => el.tagName === 'BUTTON');
    const getBadge = () =>
      getBtn()?.children.find((el) => el.classList.contains('ikram-menu-badge')) || null;

    // İlk ikram gönderimi -> 3 sn bekleme başlar
    assert.equal(ikram.sendIkram('p2'), true);
    assert.equal(sent.length, 1);

    // Menü açıldığında ~250 ms zamanlayıcı başlar ve "3 sn" görünür
    now = 1100;
    assert.equal(ikram.openForPlayer(target, 100, 120), true);
    assert.equal(timers.size, 1);
    assert.equal([...timers.values()][0].ms, 250);
    assert.equal(getBtn().disabled, true);
    assert.equal(getBadge()?.textContent, '3 sn');

    // Menü kapanmadan saniye canlı geri sayar (3 -> 2 -> 1 -> etkin)
    now = 2100;
    tickIntervals();
    assert.equal(getBtn().disabled, true);
    assert.equal(getBadge()?.textContent, '2 sn');

    now = 3100;
    tickIntervals();
    assert.equal(getBtn().disabled, true);
    assert.equal(getBadge()?.textContent, '1 sn');

    now = 4000;
    tickIntervals();
    const enabledBtn = getBtn();
    assert.equal(enabledBtn.disabled, false);
    assert.equal(getBadge(), null);

    // Etkinleştikten sonraki tıkta düğme gereksiz yere yeniden kurulmaz
    now = 4250;
    tickIntervals();
    assert.equal(getBtn(), enabledBtn);

    // Etkin düğmeye tıklanınca ikram gider, menü kapanır ve zamanlayıcı temizlenir
    enabledBtn.click();
    assert.equal(sent.length, 2);
    assert.equal(ikram.isOpen(), false);
    assert.equal(timers.size, 0);

    // Menü açıkken tekrar açma ikinci zamanlayıcı sızdırmaz; close() temizler
    now = 4300;
    assert.equal(ikram.openForPlayer(target, 100, 120), true);
    assert.equal(timers.size, 1);
    assert.equal(ikram.openForPlayer(target, 150, 160), true);
    assert.equal(timers.size, 1);
    assert.equal(ikram.close(), true);
    assert.equal(timers.size, 0);

    // Hedef away olunca canlı tık menüyü kapatır ve zamanlayıcıyı temizler
    assert.equal(ikram.openForPlayer(target, 100, 120), true);
    assert.equal(timers.size, 1);
    target.away = true;
    tickIntervals();
    assert.equal(ikram.isOpen(), false);
    assert.equal(timers.size, 0);
    target.away = false;

    // dispose() açık menüyü kapatıp zamanlayıcıyı temizler
    assert.equal(ikram.openForPlayer(target, 100, 120), true);
    assert.equal(timers.size, 1);
    ikram.dispose();
    assert.equal(ikram.isOpen(), false);
    assert.equal(timers.size, 0);
  } finally {
    if (hadDocument) globalThis.document = origDocument;
    else delete globalThis.document;
    if (hadWindow) globalThis.window = origWindow;
    else delete globalThis.window;
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
});

// --- 11) Ayarlar paneli yönetici kısayolları (yönetici olmayan kullanıcıda erken çıkış) ---
test('yönetici olmayan kullanıcıda settingsPanel.openAdmin() ve toggleAdmin() erken çıkar', () => {
  function createMockEl(tag) {
    const classes = new Set();
    const attrs = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      type: '',
      htmlFor: '',
      min: '',
      max: '',
      step: '',
      value: '',
      textContent: '',
      style: {},
      children: [],
      parentElement: null,
      get className() {
        return [...classes].join(' ');
      },
      set className(v) {
        classes.clear();
        for (const c of String(v).split(/\s+/)) {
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
      appendChild(child) {
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector() {
        return null;
      },
      focus() {},
      scrollIntoView() {},
    };
    return el;
  }

  const head = createMockEl('head');
  const body = createMockEl('body');
  const fakeDoc = {
    head,
    body,
    activeElement: null,
    createElement: (tag) => createMockEl(tag),
    getElementById: (id) =>
      head.children.find((el) => el.id === id) || body.children.find((el) => el.id === id) || null,
  };

  const hadDocument = 'document' in globalThis;
  const origDocument = globalThis.document;
  globalThis.document = fakeDoc;

  try {
    const extraEl = createMockEl('div');
    extraEl.className = 'admin-section hidden';
    const openEvents = [];
    let focusCalls = 0;
    let syncCalls = 0;

    const panel = createSettingsPanel({
      store: createSettingsStore(null),
      extraSectionEl: extraEl,
      onSync: () => {
        syncCalls += 1;
      },
      onOpenChange: (isOpen) => openEvents.push(isOpen),
      onFocusExtra: () => {
        extraEl.classList.add('admin-focused');
        focusCalls += 1;
        return true;
      },
      onClearExtraFocus: () => {
        extraEl.classList.remove('admin-focused');
      },
    });

    // Yönetici değilken openAdmin / toggleAdmin paneli açmamalı
    const syncBefore = syncCalls;
    panel.openAdmin();
    assert.equal(panel.isOpen(), false);
    assert.equal(openEvents.length, 0);
    assert.equal(focusCalls, 0);
    assert.ok(syncCalls > syncBefore);

    panel.toggleAdmin();
    assert.equal(panel.isOpen(), false);
    assert.equal(openEvents.length, 0);
    assert.equal(focusCalls, 0);

    // Normal ayarlar paneli açıkken yönetici olmayan kullanıcıda toggleAdmin erken çıkar
    panel.open();
    assert.equal(panel.isOpen(), true);
    panel.toggleAdmin();
    assert.equal(panel.isOpen(), true);
    assert.equal(focusCalls, 0);
    panel.close();
    assert.equal(panel.isOpen(), false);

    // Yönetici olunca openAdmin / toggleAdmin normal çalışır
    extraEl.classList.remove('hidden');
    panel.openAdmin();
    assert.equal(panel.isOpen(), true);
    assert.equal(focusCalls, 1);
    assert.equal(extraEl.classList.contains('admin-focused'), true);

    panel.toggleAdmin();
    assert.equal(panel.isOpen(), false);
    assert.equal(extraEl.classList.contains('admin-focused'), false);

    panel.toggleAdmin();
    assert.equal(panel.isOpen(), true);
    assert.equal(focusCalls, 2);
  } finally {
    if (hadDocument) globalThis.document = origDocument;
    else delete globalThis.document;
  }
});

// --- 12) Seri diz (sortRackAsSeri) okey yerleştirme ---
test('sortRackAsSeri: 11-12 + okey en yüksek seri (11-12-13 = 36) olacak şekilde dizilir', () => {
  const normal = (id, renk, sayi) => ({ id, tas: { Normal: { renk, sayi } } });
  const okey = { renk: 'Sari', sayi: 5 };
  const hand = [
    normal(1, 'Mavi', 11),
    normal(2, 'Mavi', 12),
    normal(3, 'Sari', 5), // gerçek okey
    normal(4, 'Kirmizi', 2),
    normal(5, 'Siyah', 8),
  ];
  const tilesById = new Map(hand.map((ft) => [ft.id, ft]));
  const slots = sortRackAsSeri(hand, okey);
  const blocks = extractRackBlocks(slots);

  // Okey 11-12'nin sonuna (13 yerine) gelmeli: [1, 2, 3] = 36 puan
  assert.deepEqual(blocks[0], [1, 2, 3]);
  const evaluated = evaluateRackBlocks(slots, tilesById, okey);
  assert.equal(evaluated.blocks.length, 1);
  assert.equal(evaluated.blocks[0].tur, 'Seri');
  assert.equal(evaluated.total, 36);
});

test('sortRackAsSeri: 5-7 + okey boşluğu doldurarak 5-6-7 (= 18) serisini tamamlar ve katkısız okey dışarıda kalır', () => {
  const normal = (id, renk, sayi) => ({ id, tas: { Normal: { renk, sayi } } });
  const okey = { renk: 'Sari', sayi: 5 };
  const hand = [
    normal(1, 'Kirmizi', 5),
    normal(2, 'Kirmizi', 7),
    normal(3, 'Sari', 5), // gerçek okey
    normal(4, 'Mavi', 1),
  ];
  const tilesById = new Map(hand.map((ft) => [ft.id, ft]));
  const slots = sortRackAsSeri(hand, okey);
  const blocks = extractRackBlocks(slots);

  // Okey 5 ile 7 arasına (6 yerine) yerleşmeli: [1, 3, 2] = 18 puan
  assert.deepEqual(blocks[0], [1, 3, 2]);
  const evaluated = evaluateRackBlocks(slots, tilesById, okey);
  assert.equal(evaluated.blocks.length, 1);
  assert.equal(evaluated.blocks[0].tur, 'Seri');
  assert.equal(evaluated.total, 18);

  // Hiçbir seriye katkısı olmayan okey dışarıda (ayrı grupta) kalır
  const noMatchHand = [
    normal(10, 'Sari', 1),
    normal(11, 'Mavi', 4),
    normal(12, 'Siyah', 8),
    normal(13, 'Kirmizi', 12),
    normal(14, 'Sari', 5), // gerçek okey
  ];
  const noMatchSlots = sortRackAsSeri(noMatchHand, okey);
  const noMatchBlocks = extractRackBlocks(noMatchSlots);
  assert.deepEqual(noMatchBlocks[noMatchBlocks.length - 1], [14]);
});

// --- 13) Çift diz: iki okey tek başına çift olarak dizilmez (K1 #13) ---
test('sortRackAsCift: iki okey yan yana 2li blok olmaz, tek taşlarla çift olur', () => {
  const normal = (id, renk, sayi) => ({ id, tas: { Normal: { renk, sayi } } });
  const okey = { renk: 'Sari', sayi: 5 };
  const hand = [
    normal(1, 'Kirmizi', 9), normal(2, 'Kirmizi', 9),
    normal(3, 'Mavi', 3), normal(4, 'Mavi', 3),
    normal(5, 'Siyah', 11), normal(6, 'Mavi', 7),
    normal(7, 'Sari', 5), normal(8, 'Sari', 5), // iki gerçek okey
  ];
  const blocks = extractRackBlocks(sortRackAsCift(hand, okey));
  const jokerIds = new Set([7, 8]);
  for (const b of blocks) {
    if (b.length === 2) assert.ok(!(jokerIds.has(b[0]) && jokerIds.has(b[1])), `iki okey çift olmamalı: ${b}`);
  }
  const all = blocks.flat().sort((a, b) => a - b);
  assert.deepEqual(all, [1, 2, 3, 4, 5, 6, 7, 8]);
  // Her okey bir tek taşla 2'li blokta
  for (const j of jokerIds) {
    const b = blocks.find((x) => x.includes(j));
    assert.equal(b.length, 2);
  }

  // Tek taş yokken (yalnız çiftler + 2 okey) okeyler ayrı tekli bloklarda kalır
  const pairsOnly = [
    normal(1, 'Kirmizi', 9), normal(2, 'Kirmizi', 9),
    normal(3, 'Mavi', 3), normal(4, 'Mavi', 3),
    normal(7, 'Sari', 5), normal(8, 'Sari', 5),
  ];
  const b2 = extractRackBlocks(sortRackAsCift(pairsOnly, okey));
  for (const b of b2) {
    if (b.length === 2) assert.ok(!(jokerIds.has(b[0]) && jokerIds.has(b[1])), `iki okey çift olmamalı: ${b}`);
  }
  assert.deepEqual(b2.flat().sort((a, b) => a - b), [1, 2, 3, 4, 7, 8]);
});

// --- 13c) Seri diz: seri/per çakışmasında en yüksek toplam (Miraç 2026-12-19) ---
test('sortRackAsSeri: K11-12-13 + iki 13 varken 13 seriye değil 13lü pere gider (39 > 36)', () => {
  const normal = (id, renk, sayi) => ({ id, tas: { Normal: { renk, sayi } } });
  const okey = { renk: 'Sari', sayi: 1 };
  const hand = [
    normal(1, 'Kirmizi', 11), normal(2, 'Kirmizi', 12), normal(3, 'Kirmizi', 13),
    normal(4, 'Mavi', 13), normal(5, 'Siyah', 13), normal(6, 'Sari', 4),
  ];
  const tilesById = new Map(hand.map((ft) => [ft.id, ft]));
  const ev = evaluateRackBlocks(sortRackAsSeri(hand, okey), tilesById, okey);
  assert.equal(ev.total, 39);
  assert.equal(ev.blocks.length, 1);
  assert.equal(ev.blocks[0].tur, 'Per');

  // K9-13 + iki 13: K9-12 serisi (42) + 13'lü per (39) = 81 > K9-13 (55)
  const hand2 = [
    normal(1, 'Kirmizi', 9), normal(2, 'Kirmizi', 10), normal(3, 'Kirmizi', 11),
    normal(4, 'Kirmizi', 12), normal(5, 'Kirmizi', 13), normal(6, 'Mavi', 13), normal(7, 'Siyah', 13),
  ];
  const t2 = new Map(hand2.map((ft) => [ft.id, ft]));
  assert.equal(evaluateRackBlocks(sortRackAsSeri(hand2, okey), t2, okey).total, 81);

  // K1-13 + iki 13: K1-12 tek seri (78) + 13'lü per (39) = 117, 15 taşın hepsi, 2 blok
  const hand4 = [];
  for (let s = 1; s <= 13; s++) hand4.push(normal(100 + s, 'Kirmizi', s));
  hand4.push(normal(200, 'Mavi', 13), normal(201, 'Siyah', 13));
  const t4 = new Map(hand4.map((ft) => [ft.id, ft]));
  const ev4 = evaluateRackBlocks(sortRackAsSeri(hand4, okey), t4, okey);
  assert.equal(ev4.total, 117);
  assert.equal(ev4.blocks.length, 2);

  // Okey per'i tamamlar: iki 13 + okey = 39
  const hand3 = [normal(1, 'Mavi', 13), normal(2, 'Siyah', 13), normal(3, 'Sari', 1), normal(4, 'Kirmizi', 2)];
  const t3 = new Map(hand3.map((ft) => [ft.id, ft]));
  assert.equal(evaluateRackBlocks(sortRackAsSeri(hand3, okey), t3, okey).total, 39);
});

// --- 13b) Diz: sıkışık ıstakada gruplar yapışmaz, sıra sonundan bölünmez (2026-12-19) ---
test('sortRackAsSeri: 22 taşlık yapılı elde seri/perler ayrı blok kalır, iki sıraya bölünmez', () => {
  const normal = (id, renk, sayi) => ({ id, tas: { Normal: { renk, sayi } } });
  const okey = { renk: 'Kirmizi', sayi: 12 };
  let id = 1;
  const run = (renk, a, b) => {
    const out = [];
    for (let s = a; s <= b; s++) out.push(normal(id++, renk, s));
    return out;
  };
  // Eski yerleşim bu elde (boşluklu sığmayınca) tüm grupları boşluksuz yapıştırıyordu
  const hand = [
    ...run('Sari', 4, 6), ...run('Sari', 2, 7), ...run('Kirmizi', 6, 10),
    normal(id++, 'Sari', 10), normal(id++, 'Mavi', 10), normal(id++, 'Siyah', 10),
    normal(id++, 'Sari', 9), normal(id++, 'Mavi', 9), normal(id++, 'Siyah', 9),
    normal(id++, 'Siyah', 1), normal(id++, 'Mavi', 13),
  ];
  const tilesById = new Map(hand.map((ft) => [ft.id, ft]));
  const slots = sortRackAsSeri(hand, okey);
  assert.equal(slots.filter((x) => x !== null).length, hand.length);
  const ev = evaluateRackBlocks(slots, tilesById, okey);
  // Sarı 2-7 + 4-6 (42) + Kırmızı 6-10 (40) + 10'lu per (30) + 9'lu per (27) = 139; 20 taş dizide
  assert.equal(ev.total, 139);
  assert.equal(ev.blocks.reduce((acc, b) => acc + b.count, 0), 20);
  assert.equal(hand.length, 22);
  assert.equal(ev.blocks.filter((b) => b.tur === 'Per').length, 2);
});

test('sortRackAsCift: 8 çift + 6 tek taşta her çift ayrı 2li blok, tekler çiftlere yapışmaz', () => {
  const normal = (id, renk, sayi) => ({ id, tas: { Normal: { renk, sayi } } });
  const okey = { renk: 'Kirmizi', sayi: 1 };
  const hand = [];
  let id = 1;
  const pairs = [['Sari', 2], ['Sari', 9], ['Mavi', 4], ['Mavi', 8], ['Siyah', 5], ['Siyah', 11], ['Kirmizi', 7], ['Kirmizi', 10]];
  for (const [r, s] of pairs) hand.push(normal(id++, r, s), normal(id++, r, s));
  for (const [r, s] of [['Sari', 13], ['Mavi', 1], ['Siyah', 3], ['Kirmizi', 4], ['Sari', 6], ['Mavi', 12]]) hand.push(normal(id++, r, s));
  const slots = sortRackAsCift(hand, okey);
  const blocks = extractRackBlocks(slots);
  const pairBlocks = blocks.filter((b) => b.length === 2);
  assert.equal(pairBlocks.length, 8);
  for (const b of pairBlocks) assert.equal(b[1] - b[0], 1, `çift bozulmuş: ${b}`);
  assert.equal(blocks.flat().length, hand.length);
});

// --- 14) Doku dikişi giderme (makeTileable) ---
function meanHalfLumaDiff(img) {
  const { width: w, height: h, data } = img;
  const half = Math.floor(w / 2);
  let leftSum = 0;
  let rightSum = 0;
  let leftCount = 0;
  let rightCount = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const luma = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      if (x < half) {
        leftSum += luma;
        leftCount += 1;
      } else {
        rightSum += luma;
        rightCount += 1;
      }
    }
  }
  return Math.abs(leftSum / leftCount - rightSum / rightCount);
}

test('makeTileable: solu parlak sağı koyu 32x32 görüntüde yarı parlaklık farkı belirgin azalır', () => {
  const w = 32;
  const h = 32;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = x / (w - 1);
      const i = (y * w + x) * 4;
      data[i] = Math.round(215 - 125 * t);
      data[i + 1] = Math.round(180 - 105 * t);
      data[i + 2] = Math.round(145 - 85 * t);
      data[i + 3] = 255;
    }
  }
  const input = { width: w, height: h, data };
  const beforeDiff = meanHalfLumaDiff(input);
  const out = makeTileable(input);
  const afterDiff = meanHalfLumaDiff(out);

  assert.equal(out.width, w);
  assert.equal(out.height, h);
  assert.notEqual(out.data, data);
  assert.equal(data[0], 215); // girdi değişmemeli
  assert.ok(beforeDiff > 40, `önceki parlaklık farkı büyük olmalı: ${beforeDiff}`);
  assert.ok(
    afterDiff < beforeDiff * 0.25,
    `işlem sonrası yarı parlaklık farkı belirgin azalmalı: önce=${beforeDiff.toFixed(2)}, sonra=${afterDiff.toFixed(2)}`
  );
});

test('makeTileable: işlem sonrası sol-sağ (x=0/w-1) ve üst-alt (y=0/h-1) kenar pikselleri yakınlaşır', () => {
  const w = 32;
  const h = 32;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = 40 + Math.round((x / (w - 1)) * 180);
      data[i + 1] = 50 + Math.round((y / (h - 1)) * 170);
      data[i + 2] = 60 + ((x * 11 + y * 17) % 120);
      data[i + 3] = 255;
    }
  }
  const out = makeTileable({ width: w, height: h, data });

  for (let y = 0; y < h; y++) {
    const iL = (y * w) * 4;
    const iR = (y * w + (w - 1)) * 4;
    for (let c = 0; c < 4; c++) {
      const diff = Math.abs(out.data[iL + c] - out.data[iR + c]);
      assert.ok(diff <= 6, `satır ${y} kanal ${c} sol-sağ farkı fazla: ${diff}`);
    }
  }
  for (let x = 0; x < w; x++) {
    const iT = x * 4;
    const iB = ((h - 1) * w + x) * 4;
    for (let c = 0; c < 4; c++) {
      const diff = Math.abs(out.data[iT + c] - out.data[iB + c]);
      assert.ok(diff <= 6, `sütun ${x} kanal ${c} üst-alt farkı fazla: ${diff}`);
    }
  }
});

test('makeTileable: düz renkli görüntü işlem sonrası değişmeden kalır', () => {
  const w = 32;
  const h = 32;
  for (const [r, g, b, a] of [
    [142, 97, 63, 255],
    [0, 0, 0, 255],
  ]) {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
    const out = makeTileable({ width: w, height: h, data });
    assert.equal(out.width, w);
    assert.equal(out.height, h);
    for (let i = 0; i < data.length; i++) {
      const diff = Math.abs(out.data[i] - data[i]);
      assert.ok(diff <= 2, `düz renkte piksel sapması fazla (indeks ${i}): ${diff}`);
    }
  }
});

// --- 15) Kurallar paneli içerik üreticisi (buildTableRules) ---
test('buildTableRules: takımsız ve takımlı mod satırını ve bölümleri doğru üretir', () => {
  const solo = buildTableRules({ takimli: false, elSayisi: 5 });
  assert.equal(solo.modLine, 'Takımsız · 5 el');
  assert.ok(Array.isArray(solo.sections) && solo.sections.length > 0);
  assert.equal(
    solo.sections.some((s) => s.baslik === 'Takım'),
    false
  );
  for (const sec of solo.sections) {
    assert.equal(typeof sec.baslik, 'string');
    assert.ok(sec.baslik.length > 0);
    assert.ok(Array.isArray(sec.maddeler) && sec.maddeler.length > 0);
    for (const m of sec.maddeler) {
      assert.equal(typeof m, 'string');
      assert.ok(m.trim().length > 0);
    }
  }

  const team = buildTableRules({ takimli: true, elSayisi: 7 });
  assert.equal(team.modLine, 'Takımlı · 7 el');
  const teamSec = team.sections.find((s) => s.baslik === 'Takım');
  assert.ok(teamSec && teamSec.maddeler.length > 0);
  const teamText = teamSec.maddeler.join(' ');
  assert.ok(teamText.includes('eşin dizisine ve çiftine işleyebilirsin'));
  assert.ok(teamText.includes('eşe ceza yazılmaz'));
  assert.ok(teamText.includes('el cezası silinir'));

  // Geçersiz/eksik el sayısında yalnız mod etiketi üretilir
  assert.equal(buildTableRules().modLine, 'Takımsız');
  assert.equal(buildTableRules({ takimli: true, elSayisi: null }).modLine, 'Takımlı');
  assert.equal(buildTableRules({ takimli: false, elSayisi: 0 }).modLine, 'Takımsız');
  assert.equal(buildTableRules({ takimli: false, elSayisi: -3 }).modLine, 'Takımsız');

  // Dönen kopyalar değiştirilse de kaynak liste etkilenmez
  const prevLen = solo.sections[0].maddeler.length;
  solo.sections[0].maddeler.push('deneme');
  assert.equal(buildTableRules({ takimli: false, elSayisi: 5 }).sections[0].maddeler.length, prevLen);

  // Kural doğrulaması: okey alma, süre, puanlama değerleri mevcut ve el tutma yok
  const allText = solo.sections.flatMap((s) => s.maddeler).join('\n');
  assert.ok(allText.includes("4'lü perden eksik renkle"));
  assert.ok(allText.includes('elde tek taş varken alınamaz'));
  assert.ok(allText.includes('45 sn'));
  assert.ok(allText.includes('+5 sn'));
  assert.ok(allText.includes('+10 sn'));
  assert.ok(allText.includes('+202'));
  assert.ok(allText.includes('ikinci ardışık süre aşımında'));
  assert.ok(allText.includes('−101'));
  assert.ok(allText.includes('−202'));
  assert.ok(allText.includes('−404'));
  assert.ok(allText.includes('808'));
  assert.equal(allText.includes('Okey:'), false);
});

// --- 16) Yancı ıstaka yuva birleştirme (mergeYanciRackSlots) ---
test('mergeYanciRackSlots: gelen yuvalar boşluklar ve TasId 0 dahil birebir korunur', () => {
  const hand = [
    { id: 0, tas: { Normal: { renk: 'Sari', sayi: 1 } } },
    { id: 7, tas: { Normal: { renk: 'Mavi', sayi: 4 } } },
    { id: 19, tas: { Normal: { renk: 'Siyah', sayi: 9 } } },
    { id: 42, tas: 'SahteOkey' },
  ];
  const serverSlots = new Array(30).fill(null);
  serverSlots[0] = 0;
  serverSlots[3] = 7;
  serverSlots[15] = 19;
  serverSlots[29] = 42;

  const out = mergeYanciRackSlots(serverSlots, hand);
  assert.equal(out.length, 30);
  assert.deepEqual(out, serverSlots);
  assert.notEqual(out, serverSlots); // yeni dizi döner
});

test('mergeYanciRackSlots: eksik id (yarış durumu) 2. sıranın ilk boş yuvalarına eklenir, mevcutlar kaymaz', () => {
  const hand = [
    { id: 10 },
    { id: 20 },
    { id: 30 }, // yeni çekildi, yuvalar'da henüz yok
    { id: 40 }, // yeni çekildi, yuvalar'da henüz yok
  ];
  const serverSlots = new Array(30).fill(null);
  serverSlots[0] = 10; // 0 dolu
  serverSlots[2] = 20; // 1 boş, 2 dolu, 3 boş

  const out = mergeYanciRackSlots(serverSlots, hand);
  assert.equal(out.length, 30);
  assert.equal(out[0], 10);
  assert.equal(out[2], 20);
  assert.equal(out[15], 30); // 2. sıranın ilk boş yuvası (oyuncu istemcisiyle aynı)
  assert.equal(out[16], 40);
  for (let i = 0; i < 30; i++) {
    if (![0, 2, 15, 16].includes(i)) assert.equal(out[i], null);
  }
});

test('mergeYanciRackSlots: elde olmayan fazla id, tekrarlı id ve bozuk öğeler düşürülür', () => {
  const hand = [{ id: 5 }, { id: 8 }, { id: 12 }];
  const serverSlots = new Array(30).fill(null);
  serverSlots[1] = 99; // elde yok -> null
  serverSlots[4] = 5; // geçerli
  serverSlots[6] = 5; // tekrarlı -> null
  serverSlots[8] = '8'; // geçersiz tip -> null
  serverSlots[10] = 8; // geçerli
  serverSlots[12] = 77; // elde yok -> null
  // 12 elde var ama serverSlots'ta yok -> 2. sıranın ilk boş yuvası (15)

  const snapBefore = serverSlots.slice();
  const out = mergeYanciRackSlots(serverSlots, hand);
  assert.deepEqual(serverSlots, snapBefore); // kaynak değişmez
  assert.equal(out.length, 30);
  assert.equal(out[15], 12); // eksik taş 2. sıranın ilk boş yuvasına
  assert.equal(out[0], null);
  assert.equal(out[1], null);
  assert.equal(out[4], 5);
  assert.equal(out[6], null);
  assert.equal(out[8], null);
  assert.equal(out[10], 8);
  assert.equal(out[12], null);
  assert.deepEqual(
    out.filter((x) => x !== null).sort((a, b) => a - b),
    [5, 8, 12]
  );
});

test('mergeYanciRackSlots: kısa, uzun ve boş/null yuvalar 30 yuvaya normalize edilir', () => {
  // Kısa yuvalar (5 eleman) -> 30'a tamamlanır
  const shortOut = mergeYanciRackSlots([null, 3, null, 4], [{ id: 3 }, { id: 4 }, { id: 9 }]);
  assert.equal(shortOut.length, 30);
  assert.equal(shortOut[15], 9);
  assert.equal(shortOut[1], 3);
  assert.equal(shortOut[3], 4);
  for (let i = 0; i < 30; i++) if (![1, 3, 15].includes(i)) assert.equal(shortOut[i], null);

  // 30'dan uzun yuvalar: 30. indeks dışındaki taş elde varsa 2. sıranın ilk boş yuvasına düşer
  const overSlots = new Array(35).fill(null);
  overSlots[2] = 1;
  overSlots[32] = 2; // 30 sınırı dışında
  const overOut = mergeYanciRackSlots(overSlots, [{ id: 1 }, { id: 2 }]);
  assert.equal(overOut.length, 30);
  assert.equal(overOut[15], 2);
  assert.equal(overOut[0], null);
  assert.equal(overOut[2], 1);

  // null/boş yuvalar: eldeki tüm taşlar 2. sıradan başlayarak sırayla yerleşir
  const emptyOut = mergeYanciRackSlots(null, [{ id: 11 }, { id: 22 }]);
  assert.equal(emptyOut.length, 30);
  assert.equal(emptyOut[15], 11);
  assert.equal(emptyOut[16], 22);
  assert.equal(emptyOut[0], null);
});

// --- 17) Ses motoru saf yardımcıları ve ses ayarları normalizasyonu (S1) ---
test('volumeToGain: kuadratik eğri, kıstırma ve geçersiz değerler', () => {
  assert.equal(volumeToGain(0), 0);
  assert.equal(volumeToGain(1), 1);
  assert.equal(volumeToGain(0.5), 0.25);
  assert.equal(volumeToGain(NaN), 0);
  assert.equal(volumeToGain(-0.5), 0);
  assert.equal(volumeToGain(-10), 0);
  assert.equal(volumeToGain(1.5), 1);
  assert.equal(volumeToGain(99), 1);
  assert.equal(volumeToGain(Infinity), 0);
  assert.equal(volumeToGain(-Infinity), 0);
  assert.equal(volumeToGain(undefined), 0);
  assert.equal(volumeToGain('0.5'), 0);
});

test('effectiveGain: gizli sekme, kapalı kanal ve etkin kazanç hesabı', () => {
  // Sekme gizliyse her zaman 0
  assert.equal(effectiveGain({ master: 0.8, kanal: 0.5, enabled: true, hidden: true }), 0);
  assert.equal(effectiveGain({ master: 1, kanal: 1, enabled: true, hidden: true }), 0);

  // Kanal kapalıysa (ör. müzik kapalı) 0
  assert.equal(effectiveGain({ master: 1, kanal: 0.35, enabled: false, hidden: false }), 0);
  assert.equal(effectiveGain({ master: 0.8, kanal: 0.8, enabled: false, hidden: false }), 0);

  // Normal çalışma: volumeToGain(master) (kuadratik) * kanal (doğrusal)
  assert.equal(effectiveGain({ master: 1, kanal: 0.5, enabled: true, hidden: false }), 0.5);
  assert.equal(effectiveGain({ master: 0.5, kanal: 0.5, enabled: true, hidden: false }), 0.125);
  // Varsayılan ayarlar (0.8/0.8): 0.64 * 0.8 = 0.512 (S1 öncesi ~0.8'e yakın, kuadratik çift 0.41 idi)
  assert.ok(Math.abs(effectiveGain({ master: 0.8, kanal: 0.8, enabled: true, hidden: false }) - 0.512) < 1e-9);
  assert.equal(effectiveGain({ master: 1, kanal: 1, enabled: true, hidden: false }), 1);
  assert.equal(effectiveGain({ master: NaN, kanal: 0.8, enabled: true, hidden: false }), 0);
  assert.equal(effectiveGain({ master: 0.8, kanal: -0.2, enabled: true, hidden: false }), 0);
});

test('ses ayarları normalizasyonu: eski kayıtta yeni alanlar varsayılanla gelir, geçersiz değer kıstırılır', () => {
  // Eski kayıtta yalnız sesSeviyesi bulunur; yeni alanlar varsayılanla doldurulur, sesSeviyesi korunur
  const legacyStorage = {
    getItem(key) {
      if (key !== SETTINGS_STORAGE_KEY) return null;
      return JSON.stringify({
        puanGostergesi: true,
        sesSeviyesi: 0.6,
        fareHassasiyeti: 1.25,
        kalite: 'orta',
        perfKatmani: false,
      });
    },
  };
  assert.deepEqual(loadSettings(legacyStorage), {
    puanGostergesi: true,
    sesSeviyesi: 0.6,
    muzikSeviyesi: 0.25,
    muzikAcik: true,
    efektSeviyesi: 0.8,
    fareHassasiyeti: 1.25,
    kalite: 'orta',
    perfKatmani: false,
  });

  // Sınır dışı değerler 0..1 kıstırılır ve 2 ondalığa yuvarlanır; sayı/boolean dışılar varsayılana döner
  assert.deepEqual(
    sanitizeSettings({
      sesSeviyesi: -0.4,
      muzikSeviyesi: 1.8,
      muzikAcik: 'hayir',
      efektSeviyesi: 0.336,
    }),
    {
      puanGostergesi: false,
      sesSeviyesi: 0,
      muzikSeviyesi: 1,
      muzikAcik: true,
      efektSeviyesi: 0.34,
      fareHassasiyeti: 1.0,
      kalite: 'otomatik',
      perfKatmani: false,
    }
  );

  assert.deepEqual(
    sanitizeSettings({
      sesSeviyesi: '0.5',
      muzikSeviyesi: NaN,
      muzikAcik: false,
      efektSeviyesi: -3,
    }),
    {
      puanGostergesi: false,
      sesSeviyesi: 0.8,
      muzikSeviyesi: 0.25,
      muzikAcik: false,
      efektSeviyesi: 0,
      fareHassasiyeti: 1.0,
      kalite: 'otomatik',
      perfKatmani: false,
    }
  );
});

test('intro: ilk girişte (kayıt yok) gösterilir', () => {
  assert.equal(shouldShowIntro(null, '2026-12-01'), true);
  assert.equal(shouldShowIntro(undefined, '2026-12-01'), true);
});

test('intro: aynı gün tekrar gösterilmez', () => {
  assert.equal(shouldShowIntro('2026-12-01', '2026-12-01'), false);
});

test('intro: ertesi gün tekrar gösterilir', () => {
  assert.equal(shouldShowIntro('2026-12-01', '2026-12-02'), true);
});

test('intro: geçersiz kayıtlı değer gösterimi tetikler', () => {
  assert.equal(shouldShowIntro('bozuk', '2026-12-01'), true);
  assert.equal(shouldShowIntro('', '2026-12-01'), true);
  assert.equal(shouldShowIntro(12345, '2026-12-01'), true);
});

test('intro: depolama hata fırlatırsa gösterilir, çökmez', () => {
  const patlayan = {
    getItem() {
      throw new Error('SecurityError');
    },
  };
  assert.equal(shouldShowIntroNow({ storage: patlayan, now: new Date(2026, 11, 1) }), true);
  const bugunKayitli = { getItem: () => '2026-12-01' };
  assert.equal(shouldShowIntroNow({ storage: bugunKayitli, now: new Date(2026, 11, 1) }), false);
  assert.equal(todayISO(new Date(2026, 0, 5)), '2026-01-05');
});

test('intro: onKapandi gösterilmeyen intro için hemen ve tek kez çağrılır', () => {
  let sayi = 0;
  // Node ortamında document yok: intro gösterilmez, geri çağrı bir kez çalışır
  playIntro({ onKapandi: () => (sayi += 1) });
  assert.equal(sayi, 1);
  assert.doesNotThrow(() =>
    playIntro({
      onKapandi: () => {
        throw new Error('x');
      },
    })
  );
});

// --- Ses efektleri: mesafe, oturma, ses sınırı ---
test('efektler: mesafe kazancı tam, azalan, 10 m ötesi sessiz', () => {
  assert.equal(distanceGain(0), 1);
  assert.equal(distanceGain(1.5), 1);
  assert.ok(distanceGain(5) > 0 && distanceGain(5) < 1);
  assert.ok(distanceGain(8) < distanceGain(5));
  assert.equal(distanceGain(10), 0);
  assert.equal(distanceGain(25), 0);
  assert.equal(distanceGain(NaN), 0);
  assert.equal(distanceGain(-1), 0);
});

test('efektler: oturma durumu seat/salon/yanci/tavla ile', () => {
  assert.equal(isSeatedPlayer({ seat: null, salon: null, yanci: null }), false);
  assert.equal(isSeatedPlayer({ seat: 0, salon: null, yanci: null }), true);
  assert.equal(isSeatedPlayer({ seat: null, salon: 2, yanci: null }), true);
  assert.equal(isSeatedPlayer({ seat: null, salon: null, yanci: 1 }), true);
  assert.equal(isSeatedPlayer({ seat: null, salon: null, yanci: null, blackjack: 2 }), true);
  assert.equal(isSeatedPlayer({ seat: null, salon: null, yanci: null, tavla: { masa: 0, koltuk: 1 } }), true);
  assert.equal(isSeatedPlayer({ seat: null, salon: null, yanci: null, tavlaSeat: 0 }), true);
  assert.equal(isSeatedPlayer(null), false);
});

test('efektler: ses sınırlayıcı anahtar beklemesi ve tür penceresi', () => {
  const lim = createVoiceLimiter({ cooldownMs: 200, maxPerWindow: 2, windowMs: 100 });
  assert.equal(lim.tryAcquire('chair', 'a', 0), true);
  assert.equal(lim.tryAcquire('chair', 'a', 50), false); // aynı oyuncu bekleme
  assert.equal(lim.tryAcquire('chair', 'b', 50), true);
  assert.equal(lim.tryAcquire('chair', 'c', 60), false); // pencere dolu (2)
  assert.equal(lim.tryAcquire('punch', 'c', 60), true); // başka tür etkilenmez
  assert.equal(lim.tryAcquire('chair', 'c', 300), true); // pencere ve bekleme geçti
});

// --- 18) Mekân 4 istemci-sunucu sabit paritesi, iç duvar, BFS yol bulma ve X/Z ekstrapolasyon sınırı ---
test('Mekân 4: constants.js ve server-rs/src/world.rs harita/duvar/koltuk/kutu sabitleri birebir eşleşir', () => {
  // Kaynak: server-rs/src/world.rs (MAP_LIMIT_X/Z, SPAWN_*, DIVIDER_*, DOOR_*, LOUNGE_SEATS, TABLE_DEFS, OTHER_STATIC_BOXES)
  const worldRs = fs.readFileSync(new URL('./server-rs/src/world.rs', import.meta.url), 'utf8');

  const numConst = (name) => {
    const m = worldRs.match(new RegExp(`(?:pub\\s+)?const\\s+${name}:\\s*f64\\s*=\\s*([-\\d.]+);`));
    assert.ok(m, `world.rs içinde ${name} sabiti bulunamadı`);
    return Number(m[1]);
  };
  const parseRustAngle = (raw) => {
    const t = raw.trim();
    if (t === 'FRAC_PI_2') return Math.PI / 2;
    if (t === '-FRAC_PI_2') return -Math.PI / 2;
    if (t === 'PI') return Math.PI;
    if (t === '-PI') return -Math.PI;
    return Number(t);
  };
  const approx = (a, b, label) =>
    assert.ok(Math.abs(a - b) < 1e-9, `${label}: istemci=${a}, sunucu=${b}`);

  // 1) Harita sınırları ve geriye uyum takma adları
  assert.equal(WALL_X, 21.0);
  assert.equal(WALL_Z, 12.0);
  assert.equal(MAP_SIZE, 44);
  assert.equal(WALL_INNER, WALL_Z);
  assert.equal(MAP_LIMIT, MAP_LIMIT_X);
  approx(MAP_LIMIT_X, numConst('MAP_LIMIT_X'), 'MAP_LIMIT_X');
  approx(MAP_LIMIT_Z, numConst('MAP_LIMIT_Z'), 'MAP_LIMIT_Z');

  // 2) Doğma alanı (SPAWN_X_MIN / SPAWN_X_MAX)
  approx(SPAWN_ZONE.minX, numConst('SPAWN_X_MIN'), 'SPAWN_ZONE.minX');
  approx(SPAWN_ZONE.maxX, numConst('SPAWN_X_MAX'), 'SPAWN_ZONE.maxX');
  approx(SPAWN_ZONE.minZ, numConst('SPAWN_Z_MIN'), 'SPAWN_ZONE.minZ');
  approx(SPAWN_ZONE.maxZ, numConst('SPAWN_Z_MAX'), 'SPAWN_ZONE.maxZ');
  approx(SPAWN_ZONE.ry, Math.PI, 'SPAWN_ZONE.ry');

  // 3) İç duvar ve kemerli geçiş sabitleri + INTERIOR_WALLS (3 parça)
  approx(DIVIDER_X, numConst('DIVIDER_X'), 'DIVIDER_X');
  approx(DIVIDER_HALF_T, numConst('DIVIDER_HALF_T'), 'DIVIDER_HALF_T');
  approx(DOOR_Z_MIN, numConst('DOOR_Z_MIN'), 'DOOR_Z_MIN');
  approx(DOOR_Z_MAX, numConst('DOOR_Z_MAX'), 'DOOR_Z_MAX');
  approx(DOOR_H, numConst('DOOR_H'), 'DOOR_H');
  approx(ARCH_SPRING_Y, numConst('ARCH_SPRING_Y'), 'ARCH_SPRING_Y');
  approx(ARCH_APEX_Y, numConst('ARCH_APEX_Y'), 'ARCH_APEX_Y');
  approx(ARCH_CENTER_Z, (DOOR_Z_MIN + DOOR_Z_MAX) / 2, 'ARCH_CENTER_Z');
  approx(ARCH_RADIUS, (DOOR_Z_MAX - DOOR_Z_MIN) / 2, 'ARCH_RADIUS');
  assert.equal(INTERIOR_WALLS.length, 3);
  assert.strictEqual(WALLS_INTERIOR_WALLS, INTERIOR_WALLS);
  approx(INTERIOR_WALLS[0].maxZ, DOOR_Z_MIN, 'INTERIOR_WALLS[0].maxZ');
  approx(INTERIOR_WALLS[1].minZ, DOOR_Z_MAX, 'INTERIOR_WALLS[1].minZ');
  approx(INTERIOR_WALLS[2].minY, ARCH_SPRING_Y, 'INTERIOR_WALLS[2].minY');
  assert.equal(INTERIOR_WALLS[2].isArchSpandrel, true);

  // 4) Okey masaları (TABLE_DEFS)
  const tableBlock = worldRs.match(/const\s+TABLE_DEFS:\s*\[TableDef;\s*\d+\]\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(tableBlock, 'world.rs TABLE_DEFS bulunamadı');
  const serverTables = [...tableBlock[1].matchAll(/TableDef\s*\{\s*x:\s*([-\d.]+),\s*z:\s*([-\d.]+),?\s*\}/g)].map(
    (m) => ({ x: Number(m[1]), z: Number(m[2]) })
  );
  assert.equal(OKEY_TABLES.length, serverTables.length);
  for (let i = 0; i < serverTables.length; i++) {
    approx(OKEY_TABLES[i].x, serverTables[i].x, `TABLE_DEFS[${i}].x`);
    approx(OKEY_TABLES[i].z, serverTables[i].z, `TABLE_DEFS[${i}].z`);
  }

  // 5) Salon oturma yerleri (LOUNGE_SEATS, dizi boyu 7)
  const loungeBlock = worldRs.match(/const\s+LOUNGE_SEATS:\s*\[SeatDef;\s*\d+\]\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(loungeBlock, 'world.rs LOUNGE_SEATS bulunamadı');
  const serverLounge = [...loungeBlock[1].matchAll(/lseat\(([^)]+)\)/g)].map((m) => {
    const parts = m[1].split(',').map((p) => p.trim());
    return {
      x: Number(parts[0]),
      z: Number(parts[1]),
      ry: parseRustAngle(parts[2]),
      standX: Number(parts[3]),
      standZ: Number(parts[4]),
    };
  });
  assert.equal(LOUNGE_SEATS.length, 7);
  assert.equal(serverLounge.length, LOUNGE_SEATS.length);
  for (let i = 0; i < serverLounge.length; i++) {
    approx(LOUNGE_SEATS[i].x, serverLounge[i].x, `LOUNGE_SEATS[${i}].x`);
    approx(LOUNGE_SEATS[i].z, serverLounge[i].z, `LOUNGE_SEATS[${i}].z`);
    approx(LOUNGE_SEATS[i].ry, serverLounge[i].ry, `LOUNGE_SEATS[${i}].ry`);
    approx(LOUNGE_SEATS[i].standX, serverLounge[i].standX, `LOUNGE_SEATS[${i}].standX`);
    approx(LOUNGE_SEATS[i].standZ, serverLounge[i].standZ, `LOUNGE_SEATS[${i}].standZ`);
  }

  // 6) Statik çarpışma kutuları (BOX_COLLIDERS === TABLE_DEFS + OTHER_STATIC_BOXES; 2 + 12 = 14)
  const boxBlock = worldRs.match(/const\s+OTHER_STATIC_BOXES:\s*\[StaticBox;\s*\d+\]\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(boxBlock, 'world.rs OTHER_STATIC_BOXES bulunamadı');
  const serverOtherBoxes = [
    ...boxBlock[1].matchAll(/sbox\(\s*([-\d.]+),\s*([-\d.]+),\s*([-\d.]+),\s*([-\d.]+),?\s*\)/g),
  ].map((m) => ({
    x: Number(m[1]),
    z: Number(m[2]),
    halfW: Number(m[3]),
    halfD: Number(m[4]),
  }));
  assert.equal(serverOtherBoxes.length, 12);
  const expectedServerBoxes = [
    ...serverTables.map((t) => ({ x: t.x, z: t.z, halfW: 1.5, halfD: 1.5 })),
    ...serverOtherBoxes,
  ];
  assert.equal(BOX_COLLIDERS.length, expectedServerBoxes.length);
  for (let i = 0; i < expectedServerBoxes.length; i++) {
    approx(BOX_COLLIDERS[i].x, expectedServerBoxes[i].x, `BOX_COLLIDERS[${i}].x`);
    approx(BOX_COLLIDERS[i].z, expectedServerBoxes[i].z, `BOX_COLLIDERS[${i}].z`);
    approx(BOX_COLLIDERS[i].halfW, expectedServerBoxes[i].halfW, `BOX_COLLIDERS[${i}].halfW`);
    approx(BOX_COLLIDERS[i].halfD, expectedServerBoxes[i].halfD, `BOX_COLLIDERS[${i}].halfD`);
  }

  // 7) TV_SPOT arayüzü korunur; dekor sabitleri ve BLACKJACK tabureleri oda içinde ve kutu dışında
  assert.deepEqual(TV_SPOT, { x: 10.1, y: 2.65, width: 5.0, height: 2.8125 });
  assert.ok(Math.abs(ATARI_SPOT.x) <= WALL_X && Math.abs(ATARI_SPOT.z) <= WALL_Z);
  for (const p of PLANTER_SPOTS) {
    assert.ok(Math.abs(p.x) <= WALL_X && Math.abs(p.z) <= WALL_Z);
  }
  assert.equal(BLACKJACK_SEAT_SPOTS.length, 5);
  for (let i = 0; i < BLACKJACK_SEAT_SPOTS.length; i++) {
    const s = BLACKJACK_SEAT_SPOTS[i];
    assert.ok(
      Math.abs(s.x) + s.r <= WALL_X && Math.abs(s.z) + s.r <= WALL_Z,
      `BLACKJACK_SEAT_SPOTS[${i}] duvar dışında`
    );
    for (const b of BOX_COLLIDERS) {
      const cx = Math.max(b.x - b.halfW, Math.min(b.x + b.halfW, s.x));
      const cz = Math.max(b.z - b.halfD, Math.min(b.z + b.halfD, s.z));
      const dist = Math.hypot(s.x - cx, s.z - cz);
      assert.ok(
        dist >= s.r - 1e-9,
        `BLACKJACK_SEAT_SPOTS[${i}] kutu (${b.x},${b.z}) ile çakıştı: dist=${dist}`
      );
    }
    for (let j = i + 1; j < BLACKJACK_SEAT_SPOTS.length; j++) {
      const o = BLACKJACK_SEAT_SPOTS[j];
      assert.ok(
        Math.hypot(s.x - o.x, s.z - o.z) >= s.r + o.r,
        `BLACKJACK_SEAT_SPOTS[${i}] ve [${j}] çakıştı`
      );
    }
  }

  // 8) Tavla masaları (Mekân 4 TAVLA_TABLE_DEFS + server-rs/src/tavla.rs koltuk/kalkış ofsetleri)
  const tavlaRs = fs.readFileSync(new URL('./server-rs/src/tavla.rs', import.meta.url), 'utf8');
  const tavlaBlock = worldRs.match(
    /pub\s+const\s+TAVLA_TABLE_DEFS:\s*\[\(f64,\s*f64\);\s*\d+\]\s*=\s*\[([\s\S]*?)\];/
  );
  assert.ok(tavlaBlock, 'world.rs TAVLA_TABLE_DEFS bulunamadı');
  const serverTavlaTables = [...tavlaBlock[1].matchAll(/\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/g)].map(
    (m) => ({ x: Number(m[1]), z: Number(m[2]) })
  );
  const tavlaNum = (name) => {
    const m = tavlaRs.match(new RegExp(`pub\\s+const\\s+${name}:\\s*f64\\s*=\\s*([-\\d.]+);`));
    assert.ok(m, `tavla.rs içinde ${name} sabiti bulunamadı`);
    return Number(m[1]);
  };
  const seatOffX = tavlaNum('TAVLA_SEAT_OFFSET_X');
  const standOffX = tavlaNum('TAVLA_STAND_OFFSET_X');

  assert.equal(TAVLA_TABLES.length, serverTavlaTables.length);
  assert.equal(SIDE_TABLES.length, serverTavlaTables.length);
  assert.deepEqual(serverTavlaTables, [
    { x: 14.0, z: 8.0 },
    { x: 18.0, z: 8.0 },
  ]);
  for (let i = 0; i < serverTavlaTables.length; i++) {
    approx(SIDE_TABLES[i].x, serverTavlaTables[i].x, `SIDE_TABLES[${i}].x`);
    approx(SIDE_TABLES[i].z, serverTavlaTables[i].z, `SIDE_TABLES[${i}].z`);
    approx(TAVLA_TABLES[i].x, serverTavlaTables[i].x, `TAVLA_TABLES[${i}].x`);
    approx(TAVLA_TABLES[i].z, serverTavlaTables[i].z, `TAVLA_TABLES[${i}].z`);
    assert.equal(TAVLA_TABLES[i].seats.length, 2);
    approx(TAVLA_TABLES[i].seats[0].x, serverTavlaTables[i].x - seatOffX, `TAVLA_TABLES[${i}].seats[0].x`);
    approx(TAVLA_TABLES[i].seats[0].z, serverTavlaTables[i].z, `TAVLA_TABLES[${i}].seats[0].z`);
    approx(TAVLA_TABLES[i].seats[0].ry, Math.PI / 2, `TAVLA_TABLES[${i}].seats[0].ry`);
    approx(TAVLA_TABLES[i].seats[0].standX, serverTavlaTables[i].x - standOffX, `TAVLA_TABLES[${i}].seats[0].standX`);
    approx(TAVLA_TABLES[i].seats[0].standZ, serverTavlaTables[i].z, `TAVLA_TABLES[${i}].seats[0].standZ`);
    approx(TAVLA_TABLES[i].seats[1].x, serverTavlaTables[i].x + seatOffX, `TAVLA_TABLES[${i}].seats[1].x`);
    approx(TAVLA_TABLES[i].seats[1].z, serverTavlaTables[i].z, `TAVLA_TABLES[${i}].seats[1].z`);
    approx(TAVLA_TABLES[i].seats[1].ry, -Math.PI / 2, `TAVLA_TABLES[${i}].seats[1].ry`);
    approx(TAVLA_TABLES[i].seats[1].standX, serverTavlaTables[i].x + standOffX, `TAVLA_TABLES[${i}].seats[1].standX`);
    approx(TAVLA_TABLES[i].seats[1].standZ, serverTavlaTables[i].z, `TAVLA_TABLES[${i}].seats[1].standZ`);
  }
});

test('Mekân 4: crossesDivider istemci-sunucu örnek segment tablosuyla eşleşir', () => {
  // server-rs/src/world.rs ic_duvar_crosses_divider_tablo_testi ile birebir aynı örnek listesi
  const cases = [
    [-4.0, -3.0, -6.0, -3.0, true],
    [-6.0, -3.0, -4.0, -3.0, true],
    [-4.0, 5.0, -6.0, 5.0, true],
    [-6.0, 5.0, -4.0, 5.0, true],
    [-4.0, 1.5, -6.0, 1.5, false],
    [-6.0, 1.5, -4.0, 1.5, false],
    [-4.0, -0.3, -6.0, -0.3, false],
    [-4.0, 3.3, -6.0, 3.3, false],
    [-4.0, -0.31, -6.0, -0.31, true],
    [-4.0, 3.31, -6.0, 3.31, true],
    [-4.0, 0.0, -6.0, 3.0, false],
    [-4.0, -2.0, -6.0, 1.0, true],
    [-4.0, 2.0, -6.0, 5.0, true],
    [-3.0, -3.0, -4.0, 5.0, false],
    [-7.0, -3.0, -6.0, 5.0, false],
    [-4.38, -3.0, -5.0, -3.0, true],
    [-5.62, 5.0, -5.0, 5.0, true],
    [-5.0, 1.5, -4.5, 0.5, false],
    [-5.0, -3.0, -5.0, 5.0, false],
  ];
  for (let i = 0; i < cases.length; i++) {
    const [x0, z0, x1, z1, expected] = cases[i];
    assert.equal(
      crossesDivider(x0, z0, x1, z1),
      expected,
      `crossesDivider vaka ${i} (${x0},${z0})->(${x1},${z1})`
    );
    assert.equal(
      crossesDivider(x1, z1, x0, z0),
      expected,
      `crossesDivider simetri vaka ${i} (${x1},${z1})->(${x0},${z0})`
    );
  }
  assert.equal(crossesDivider(NaN, 0, -6, 0), false);
  assert.equal(crossesDivider(-4, 0, Infinity, 0), false);
});

test('Mekân 4: doğmadan her GAME_ZONE yakınına ve LOUNGE/TAVLA kalkışına kapıdan geçen BFS yolu vardır', () => {
  const STEP = 0.2; // <= 0.25 m
  const minX = -MAP_LIMIT_X;
  const minZ = -MAP_LIMIT_Z;
  const cols = Math.round((MAP_LIMIT_X - minX) / STEP) + 1;
  const rows = Math.round((MAP_LIMIT_Z - minZ) / STEP) + 1;
  const total = cols * rows;

  const xOf = (ix) => minX + ix * STEP;
  const zOf = (iz) => minZ + iz * STEP;
  const idxOf = (ix, iz) => iz * cols + ix;
  const snap = (x, z) => [
    Math.max(0, Math.min(cols - 1, Math.round((x - minX) / STEP))),
    Math.max(0, Math.min(rows - 1, Math.round((z - minZ) / STEP))),
  ];

  // Her hücre BOX_COLLIDERS'ın PLAYER_RADIUS (0.42) şişirilmiş hâline göre engelli/açık işaretlenir
  const blocked = new Uint8Array(total);
  for (let iz = 0; iz < rows; iz++) {
    const z = zOf(iz);
    for (let ix = 0; ix < cols; ix++) {
      const x = xOf(ix);
      for (let bi = 0; bi < BOX_COLLIDERS.length; bi++) {
        const b = BOX_COLLIDERS[bi];
        if (Math.abs(x - b.x) < b.halfW + PLAYER_RADIUS && Math.abs(z - b.z) < b.halfD + PLAYER_RADIUS) {
          blocked[idxOf(ix, iz)] = 1;
          break;
        }
      }
    }
  }

  const [sx, sz] = snap((SPAWN_ZONE.minX + SPAWN_ZONE.maxX) / 2, (SPAWN_ZONE.minZ + SPAWN_ZONE.maxZ) / 2);
  const startId = idxOf(sx, sz);
  assert.equal(blocked[startId], 0, 'doğma merkezi ızgarada engelli olmamalı');

  const parent = new Int32Array(total).fill(-1);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  visited[startId] = 1;
  queue[tail++] = startId;

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  while (head < tail) {
    const u = queue[head++];
    const ux = u % cols;
    const uz = (u - ux) / cols;
    const wx0 = xOf(ux);
    const wz0 = zOf(uz);
    for (let d = 0; d < 4; d++) {
      const vx = ux + dirs[d][0];
      const vz = uz + dirs[d][1];
      if (vx < 0 || vx >= cols || vz < 0 || vz >= rows) continue;
      const v = idxOf(vx, vz);
      if (visited[v] || blocked[v]) continue;
      if (crossesDivider(wx0, wz0, xOf(vx), zOf(vz))) continue;
      visited[v] = 1;
      parent[v] = u;
      queue[tail++] = v;
    }
  }

  // 1) Her LOUNGE_SEATS kalkış noktasına yol var
  for (let i = 0; i < LOUNGE_SEATS.length; i++) {
    const s = LOUNGE_SEATS[i];
    const [gx, gz] = snap(s.standX, s.standZ);
    const gid = idxOf(gx, gz);
    assert.equal(blocked[gid], 0, `LOUNGE_SEATS[${i}] kalkış hücresi engelli`);
    assert.equal(visited[gid], 1, `doğmadan LOUNGE_SEATS[${i}] kalkışına yol bulunamadı`);
  }

  // 1b) Her TAVLA_TABLES koltuğu kalkış noktasına yol var
  for (let ti = 0; ti < TAVLA_TABLES.length; ti++) {
    for (let si = 0; si < TAVLA_TABLES[ti].seats.length; si++) {
      const s = TAVLA_TABLES[ti].seats[si];
      const [gx, gz] = snap(s.standX, s.standZ);
      const gid = idxOf(gx, gz);
      assert.equal(blocked[gid], 0, `TAVLA_TABLES[${ti}].seats[${si}] kalkış hücresi engelli`);
      assert.equal(visited[gid], 1, `doğmadan TAVLA_TABLES[${ti}].seats[${si}] kalkışına yol bulunamadı`);
    }
  }

  // 2) Her GAME_ZONE yakınına kapı açıklığından geçen yol var
  for (const [name, z] of Object.entries(GAME_ZONES)) {
    const nearX = z.x + z.halfW + PLAYER_RADIUS + 0.3;
    const nearZ = z.z;
    const [gx, gz] = snap(nearX, nearZ);
    const gid = idxOf(gx, gz);
    assert.equal(blocked[gid], 0, `GAME_ZONES.${name} yakın hücresi engelli`);
    assert.equal(visited[gid], 1, `doğmadan GAME_ZONES.${name} yakınına yol bulunamadı`);

    // Yolun iç duvarı yalnız kapı aralığından [DOOR_Z_MIN, DOOR_Z_MAX] geçtiğini doğrula
    let passedDoor = false;
    for (let cur = gid; parent[cur] !== -1; cur = parent[cur]) {
      const p = parent[cur];
      const cx0 = xOf(p % cols);
      const cz0 = zOf(Math.floor(p / cols));
      const cx1 = xOf(cur % cols);
      const cz1 = zOf(Math.floor(cur / cols));
      assert.equal(crossesDivider(cx0, cz0, cx1, cz1), false);
      if ((cx0 - DIVIDER_X) * (cx1 - DIVIDER_X) <= 0 && cx0 !== cx1) {
        const midZ = (cz0 + cz1) * 0.5;
        assert.ok(
          midZ >= DOOR_Z_MIN && midZ <= DOOR_Z_MAX,
          `GAME_ZONES.${name} yolu kapı dışından geçti: z=${midZ}`
        );
        passedDoor = true;
      }
    }
    assert.equal(passedDoor, true, `GAME_ZONES.${name} yolu kapıdan geçmeliydi`);
  }
});

test('hedef: tavla taburesi menzil içi/dışı, dolu, duvar arkası ve oturan oyuncuya yumruk engeli', () => {
  const tbl = TAVLA_TABLES[0];
  const s0 = tbl.seats[0];
  const emptyOcc = [
    [null, null],
    [null, null],
  ];

  // 1) Yakınlık seçimi: boş tabure seçilir, doluysa atlanır
  const me = { id: 'p1', x: s0.standX, z: s0.standZ };
  const near = pickProximitySeat({
    me,
    tables: [],
    loungeSeats: [],
    blackjackSeats: [],
    tavlaTables: TAVLA_TABLES,
    tavlaSeatsOccupied: emptyOcc,
  });
  assert.equal(near?.kind, 'tavla_seat');
  assert.equal(near?.tableId, 0);
  assert.equal(near?.index, 0);
  assert.equal(near?.canSit, true);

  const occupied = pickProximitySeat({
    me,
    tables: [],
    loungeSeats: [],
    blackjackSeats: [],
    tavlaTables: TAVLA_TABLES,
    tavlaSeatsOccupied: [
      ['p2', null],
      [null, null],
    ],
  });
  assert.equal(occupied, null);

  // 2) Crosshair: menzil içi seçilir, menzil dışı ve dolu reddedilir
  const hitNear = pickCrosshairTarget({
    rayOrigin: { x: s0.x - 1.4, y: 0.35, z: s0.z },
    rayDir: { x: 1, y: 0, z: 0 },
    me: { id: 'p1', x: s0.x - 1.4, z: s0.z },
    players: [],
    tables: [],
    loungeSeats: [],
    blackjackSeats: [],
    tavlaTables: TAVLA_TABLES,
    tavlaSeatsOccupied: emptyOcc,
  });
  assert.equal(hitNear?.kind, 'tavla_seat');
  assert.equal(hitNear.tableId, 0);
  assert.equal(hitNear.index, 0);
  assert.equal(hitNear.canSit, true);

  const hitFar = pickCrosshairTarget({
    rayOrigin: { x: s0.x - 3.0, y: 0.35, z: s0.z },
    rayDir: { x: 1, y: 0, z: 0 },
    me: { id: 'p1', x: s0.x - 3.0, z: s0.z },
    players: [],
    tables: [],
    loungeSeats: [],
    blackjackSeats: [],
    tavlaTables: TAVLA_TABLES,
    tavlaSeatsOccupied: emptyOcc,
  });
  assert.equal(hitFar, null);

  const hitOcc = pickCrosshairTarget({
    rayOrigin: { x: s0.x - 1.4, y: 0.35, z: s0.z },
    rayDir: { x: 1, y: 0, z: 0 },
    me: { id: 'p1', x: s0.x - 1.4, z: s0.z },
    players: [],
    tables: [],
    loungeSeats: [],
    blackjackSeats: [],
    tavlaTables: TAVLA_TABLES,
    tavlaSeatsOccupied: [
      ['p2', null],
      [null, null],
    ],
  });
  assert.equal(hitOcc, null);

  // 3) İç duvar arkasındaki tavla taburesi seçilmez (crosshair ve proximity)
  const meWall = { id: 'p1', x: -4.2, z: 5.0 };
  const wallTavlaTables = [
    {
      id: 0,
      x: -6.5,
      z: 5.0,
      seats: [{ tableId: 0, index: 0, x: -5.5, z: 5.0, ry: Math.PI / 2 }],
    },
  ];
  const hitBehindWall = pickCrosshairTarget({
    rayOrigin: { x: meWall.x, y: 0.35, z: meWall.z },
    rayDir: { x: -1, y: 0, z: 0 },
    me: meWall,
    players: [meWall],
    tables: [],
    loungeSeats: [],
    blackjackSeats: [],
    tavlaTables: wallTavlaTables,
    tavlaSeatsOccupied: [[null]],
  });
  assert.equal(hitBehindWall, null);

  const proxBehindWall = pickProximitySeat({
    me: meWall,
    tables: [],
    loungeSeats: [],
    blackjackSeats: [],
    tavlaTables: wallTavlaTables,
    tavlaSeatsOccupied: [[null]],
    radius: 1.6,
  });
  assert.equal(proxBehindWall, null);

  // 4) Tavlada oturan oyuncuya çay verilebilir ama yumruk atılamaz
  const meOrigin = { id: 'p1', x: 0, z: 0 };
  const tavlaSeated = {
    id: 'p2',
    x: 0,
    z: -1.5,
    seat: null,
    salon: null,
    yanci: null,
    blackjack: null,
    tavlaSeat: 0,
    away: false,
  };
  const hitSeatedPlayer = pickCrosshairTarget({
    rayOrigin: { x: 0, y: 1.0, z: 0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me: meOrigin,
    players: [meOrigin, tavlaSeated],
    tables: [],
    loungeSeats: [],
    blackjackSeats: [],
  });
  assert.equal(hitSeatedPlayer?.kind, 'player');
  assert.equal(hitSeatedPlayer.canTea, true);
  assert.equal(hitSeatedPlayer.canPunch, false);
});

test('createRemoteInterp: X ve Z harita sınırlarını ayrı ayrı uygular', () => {
  const interp = createRemoteInterp({
    x: 15.0,
    z: -11.2,
    ry: 0,
    anim: 'walk',
    t: 0,
    delayMs: 100,
    maxExtrapMs: 150,
    mapLimit: { x: MAP_LIMIT_X, z: MAP_LIMIT_Z },
  });
  interp.push(100, 15.3, -11.4, 0, 'walk');
  // renderTime = 200 -> 100 ms ekstrapolasyon: x = 15.6 (MAP_LIMIT_X=20.5 içinde), z = -11.6 -> -11.5'e kırpılır
  const pose = interp.sample(300);
  assert.ok(Math.abs(pose.x - 15.6) < 1e-9, `X sınırı yanlış kırpıldı: ${pose.x}`);
  assert.ok(Math.abs(pose.z - -MAP_LIMIT_Z) < 1e-9, `Z sınırı -MAP_LIMIT_Z'ye kırpılmalıydı: ${pose.z}`);

  const interpX = createRemoteInterp({
    x: MAP_LIMIT_X - 0.5,
    z: 0,
    ry: 0,
    anim: 'walk',
    t: 0,
    delayMs: 100,
    maxExtrapMs: 150,
    mapLimit: { x: MAP_LIMIT_X, z: MAP_LIMIT_Z },
  });
  interpX.push(100, MAP_LIMIT_X - 0.1, 0, 0, 'walk');
  const poseX = interpX.sample(300);
  assert.ok(Math.abs(poseX.x - MAP_LIMIT_X) < 1e-9, `X sınırı MAP_LIMIT_X'e kırpılmalıydı: ${poseX.x}`);
});

// --- 19) Mekân 4 M3: silinen doku referansları yok, yeni dokular + STATION_ACTIVE + world dış API'si ---
test('Mekân 4 M3: silinen dokulara ve carpetTexture fonksiyonuna referans kalmadı, yeni 4 doku tanımlı', () => {
  assert.equal(typeof worldTextures.carpetTexture, 'undefined');

  const removedTokens = [
    'cini_duvar',
    'cini_kusak',
    'afis_cay',
    'tabela_zemin',
    'carpetTexture',
    'makeTextSign',
  ];
  const worldFiles = [
    './client/src/world.js',
    './client/src/world-textures.js',
    './client/src/world-materials.js',
    './client/src/world-kahvehane.js',
    './client/src/world-emmi.js',
    './client/src/world-salon.js',
  ];
  const sources = new Map();
  for (const rel of worldFiles) {
    const src = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    sources.set(rel, src);
    for (const tok of removedTokens) {
      assert.equal(src.includes(tok), false, `${rel} içinde silinen referans bulundu: ${tok}`);
    }
  }

  const texturesSrc = sources.get('./client/src/world-textures.js');
  const materialsSrc = sources.get('./client/src/world-materials.js');
  for (const key of ['siva_tutun', 'salon_hali', 'salon_duvar', 'tablo_harita']) {
    assert.ok(texturesSrc.includes(`${key}:`), `world-textures.js içinde ${key} eksik`);
    assert.ok(materialsSrc.includes(`'${key}'`), `world-materials.js içinde ${key} eksik`);
  }
  const tileableMatch = texturesSrc.match(/const\s+TILEABLE_SCENE_ASSETS\s*=\s*new\s+Set\(\[([\s\S]*?)\]\);/);
  assert.ok(tileableMatch, 'TILEABLE_SCENE_ASSETS bulunamadı');
  for (const key of ['siva_tutun', 'salon_hali', 'salon_duvar']) {
    assert.ok(tileableMatch[1].includes(`'${key}'`), `${key} TILEABLE_SCENE_ASSETS içinde olmalı`);
  }
  assert.equal(tileableMatch[1].includes("'tablo_harita'"), false, 'tablo_harita döşenebilir olmamalı');

  assert.deepEqual(STATION_ACTIVE, {
    okey: true,
    blackjack: true,
    bilardo: false,
    rulet: false,
    poker: false,
    atari: false,
    dart: false,
    tavla: true,
  });

  const worldSrc = sources.get('./client/src/world.js');
  for (const symbol of [
    'export function resolvePlayerCollisions',
    'export function isLowEnd',
    'export function buildWorld',
    'tvScreen',
    'update(dt)',
    'setCeilingVisible(visible)',
    'setPointLightCount(n)',
    'setTextureQuality(opts)',
    'setOkeyDecorVisible(',
  ]) {
    assert.ok(worldSrc.includes(symbol), `world.js dışa dönük API öğesi eksik: ${symbol}`);
  }
});

// --- 20) Mekân 4 kamera kısıtı (kamera-kisit.js) ve hedef.js duvar arkası filtresi ---
test('Mekân 4 kamera: iç duvarın arkasındaki kamera hedefi ve omuz hedefi içe çekilir', () => {
  // Kuzey iç duvar (z = -3.0 < DOOR_Z_MIN): kahvehaneden oyun salonuna uzanan kamera
  const posNorth = { x: -8.0, y: 2.2, z: -3.0 };
  const hitNorth = constrainCameraToRoom({ x: -3.0, y: 1.6, z: -3.0 }, posNorth);
  assert.equal(hitNorth, true);
  assert.ok(
    posNorth.x > DIVIDER_X + DIVIDER_HALF_T + CAM_WALL_PAD,
    `kuzey duvar arkası içe çekilmeli: x=${posNorth.x}`
  );
  assert.ok(Math.abs(posNorth.x - -4.45) < 1e-9, `beklenen x=-4.45, gelen=${posNorth.x}`);
  assert.ok(Math.abs(posNorth.y - 1.774) < 1e-9, `beklenen y=1.774, gelen=${posNorth.y}`);
  assert.ok(Math.abs(posNorth.z - -3.0) < 1e-9);

  // Güney iç duvar (z = 5.0 > DOOR_Z_MAX): oyun salonundan kahvehaneye uzanan kamera
  const posSouth = { x: -2.0, y: 2.6, z: 5.0 };
  const hitSouth = constrainCameraToRoom({ x: -7.0, y: 1.6, z: 5.0 }, posSouth);
  assert.equal(hitSouth, true);
  assert.ok(
    posSouth.x < DIVIDER_X - DIVIDER_HALF_T - CAM_WALL_PAD,
    `güney duvar arkası içe çekilmeli: x=${posSouth.x}`
  );
  assert.ok(Math.abs(posSouth.x - -5.55) < 1e-9, `beklenen x=-5.55, gelen=${posSouth.x}`);
  assert.ok(Math.abs(posSouth.y - 1.89) < 1e-9, `beklenen y=1.89, gelen=${posSouth.y}`);

  // Omuz hedefi (0.45 m sağ kayma): duvara yaslı oyuncunun omzu duvar içine girmez
  const playerCenter = { x: -4.38, y: 1.6, z: -2.0 };
  const shoulderTarget = { x: playerCenter.x - 0.45, y: 1.6, z: -2.0 };
  const hitShoulder = constrainCameraToRoom(playerCenter, shoulderTarget);
  assert.equal(hitShoulder, true);
  assert.ok(
    shoulderTarget.x > DIVIDER_X + DIVIDER_HALF_T + CAM_WALL_PAD,
    `omuz hedefi şişirilmiş duvar dışında kalmalı: x=${shoulderTarget.x}`
  );
  assert.ok(shoulderTarget.x < playerCenter.x);
});

test('Mekân 4 kamera: kapı açıklığından bakan ışın kesilmez, kapı kasasına çarpan kesilir', () => {
  // Kahvehaneden kapı ortasından (z=1.5) oyun salonuna bakan ışın
  const posDoor = { x: -8.0, y: 1.9, z: 1.5 };
  const hitDoor = constrainCameraToRoom({ x: -3.0, y: 1.6, z: 1.5 }, posDoor);
  assert.equal(hitDoor, false);
  assert.deepEqual(posDoor, { x: -8.0, y: 1.9, z: 1.5 });

  // Ters yönde: oyun salonundan kapı ortasından kahvehaneye bakan ışın
  const posDoorBack = { x: -2.5, y: 2.0, z: 1.5 };
  const hitDoorBack = constrainCameraToRoom({ x: -7.5, y: 1.6, z: 1.5 }, posDoorBack);
  assert.equal(hitDoorBack, false);
  assert.deepEqual(posDoorBack, { x: -2.5, y: 2.0, z: 1.5 });

  // Kemer dikmesinin şişirilmiş bölgesine (z = -0.15 < DOOR_Z_MIN + 0.25 = -0.05 ve z = 3.15 > DOOR_Z_MAX - 0.25 = 3.05) çarpan ışınlar
  const posJambNorth = { x: -8.0, y: 1.6, z: -0.15 };
  const hitJambNorth = constrainCameraToRoom({ x: -3.0, y: 1.6, z: -0.15 }, posJambNorth);
  assert.equal(hitJambNorth, true);
  assert.ok(posJambNorth.x > DIVIDER_X + DIVIDER_HALF_T + CAM_WALL_PAD);

  const posJambSouth = { x: -8.0, y: 1.6, z: 3.15 };
  const hitJambSouth = constrainCameraToRoom({ x: -3.0, y: 1.6, z: 3.15 }, posJambSouth);
  assert.equal(hitJambSouth, true);
  assert.ok(posJambSouth.x > DIVIDER_X + DIVIDER_HALF_T + CAM_WALL_PAD);
});

test('Mekân 4 kamera: kemer tepesinden (y≈3.75) çarpışmasız geçer, spandrel kenar/üstünde kesilir', () => {
  // Üzengi altı (y = 2.1): kesilmez
  const posUnder = { x: -6.5, y: 2.1, z: 1.5 };
  assert.equal(constrainCameraToRoom({ x: -3.5, y: 1.6, z: 1.5 }, posUnder), false);

  // Kemer tepesi yakını (z = 1.5, y = 3.70 < ARCH_APEX_Y - 0.25 = 3.75): çarpışmasız geçer
  const posArchApex = { x: -8.0, y: 3.7, z: 1.5 };
  assert.equal(constrainCameraToRoom({ x: -3.0, y: 3.7, z: 1.5 }, posArchApex), false);
  assert.deepEqual(posArchApex, { x: -8.0, y: 3.7, z: 1.5 });

  // Kemer tepesinden çapraz yükselen ışın (spandrel altından 3.70 ile geçer): kesilmez
  const posArchDiagClear = { x: -6.5, y: 3.7, z: 1.5 };
  assert.equal(constrainCameraToRoom({ x: -3.5, y: 1.6, z: 1.5 }, posArchDiagClear), false);

  // Kemer tepesi üstü (z = 1.5, y = 3.85 > 3.75): spandrele çarpar ve içe çekilir
  const posOverApex = { x: -8.0, y: 3.85, z: 1.5 };
  assert.equal(constrainCameraToRoom({ x: -3.0, y: 3.85, z: 1.5 }, posOverApex), true);
  assert.ok(Math.abs(posOverApex.x - -4.45) < 1e-9, `beklenen x=-4.45, gelen=${posOverApex.x}`);

  // Spandrel kenarı: z = 0.2'de şişirilmiş kemer sınırı y = 2.2 + sqrt(1.55^2 - 1.3^2) ≈ 3.044
  const posShoulderClear = { x: -8.0, y: 2.9, z: 0.2 };
  assert.equal(constrainCameraToRoom({ x: -3.0, y: 2.9, z: 0.2 }, posShoulderClear), false);

  const posShoulderHitN = { x: -8.0, y: 3.2, z: 0.2 };
  assert.equal(constrainCameraToRoom({ x: -3.0, y: 3.2, z: 0.2 }, posShoulderHitN), true);
  assert.ok(posShoulderHitN.x > DIVIDER_X + DIVIDER_HALF_T + CAM_WALL_PAD);

  const posShoulderHitS = { x: -8.0, y: 3.2, z: 2.8 };
  assert.equal(constrainCameraToRoom({ x: -3.0, y: 3.2, z: 2.8 }, posShoulderHitS), true);
  assert.ok(posShoulderHitS.x > DIVIDER_X + DIVIDER_HALF_T + CAM_WALL_PAD);

  // Kemer merkezinden çapraz yükselip kemer kavsine (y=3.75) çarpan ışın
  const posDiagHit = { x: -5.6, y: 4.2, z: 1.5 };
  const hitDiag = constrainCameraToRoom({ x: -4.0, y: 1.6, z: 1.5 }, posDiagHit);
  assert.equal(hitDiag, true);
  assert.ok(posDiagHit.y < ARCH_APEX_Y - CAM_WALL_PAD, `kemer kavsi altı korunmalı: y=${posDiagHit.y}`);

  // Yakın mesafe baş üstü yükselme sınırı üzengi alt yüzünün altında ve kafa tepesinin üstünde
  assert.ok(CAM_LINTEL_MAX_Y < DOOR_H - CAM_WALL_PAD);
  assert.ok(CAM_LINTEL_MAX_Y > 1.79);
});

test('Mekân 4 kamera: origin pad içindeyken t=0 kilidi oluşmaz, gerçek duvar çekirdeği korunur', () => {
  // 1) Duvar pad'i içinde başlayıp açık alana çıkan ışın kilitlenmez
  const posEscape = { x: -2.0, y: 1.6, z: -2.0 };
  assert.equal(constrainCameraToRoom({ x: -4.56, y: 1.6, z: -2.0 }, posEscape), false);
  assert.equal(posEscape.x, -2.0);

  // 2) Kapı dikmesi pad köşesinden kemer açıklığına çapraz geçen ışın kilitlenmez
  const posCornerDoor = { x: -6.0, y: 1.6, z: 1.5 };
  assert.equal(constrainCameraToRoom({ x: -4.56, y: 1.6, z: -0.06 }, posCornerDoor), false);
  assert.deepEqual(posCornerDoor, { x: -6.0, y: 1.6, z: 1.5 });

  // 3) Pad içinden gerçek duvar çekirdeğine yönelen ışın duvarı aşmaz
  const posIntoWall = { x: -8.0, y: 1.6, z: -2.0 };
  assert.equal(constrainCameraToRoom({ x: -4.56, y: 1.6, z: -2.0 }, posIntoWall), true);
  assert.ok(posIntoWall.x > DIVIDER_X + DIVIDER_HALF_T, `gerçek duvar korunmalı: x=${posIntoWall.x}`);

  // 4) Spandrel pad içinde başlayıp dışarı veya açıklığa yönelen ışın kilitlenmez
  const posSpandrelOut = { x: -2.0, y: 3.9, z: 1.5 };
  assert.equal(constrainCameraToRoom({ x: -4.56, y: 3.9, z: 1.5 }, posSpandrelOut), false);
  assert.equal(posSpandrelOut.x, -2.0);
});

test('Mekân 4 kamera: kemerli geçişten yürüyen oyuncuda ardışık karelerde kamera sıçraması yok', () => {
  const dt = 1 / 60;
  function runWalkthrough(fn, frames, maxAllowedCamDelta, maxAllowedTgtDelta, label) {
    const p0 = fn(0);
    const state = {
      cameraPos: {
        x: p0.me.x + Math.sin(p0.yaw) * Math.cos(p0.pitch) * p0.dist,
        y: 1.6 + Math.sin(p0.pitch) * p0.dist,
        z: p0.me.z + Math.cos(p0.yaw) * Math.cos(p0.pitch) * p0.dist,
      },
      camTarget: { x: p0.me.x, y: 1.6, z: p0.me.z },
      activeCamDist: p0.dist,
      shoulderScale: 1,
    };
    for (let k = 0; k < 30; k++) {
      const s = fn(0);
      stepStandingCamera(state, s.me, s.yaw, s.pitch, s.dist, dt);
    }
    let maxCamDelta = 0;
    let maxTgtDelta = 0;
    for (let i = 1; i <= frames; i++) {
      const prevCam = { ...state.cameraPos };
      const prevTgt = { ...state.camTarget };
      const s = fn(i * dt);
      stepStandingCamera(state, s.me, s.yaw, s.pitch, s.dist, dt);
      const camDelta = Math.hypot(
        state.cameraPos.x - prevCam.x,
        state.cameraPos.y - prevCam.y,
        state.cameraPos.z - prevCam.z
      );
      const tgtDelta = Math.hypot(
        state.camTarget.x - prevTgt.x,
        state.camTarget.y - prevTgt.y,
        state.camTarget.z - prevTgt.z
      );
      if (camDelta > maxCamDelta) maxCamDelta = camDelta;
      if (tgtDelta > maxTgtDelta) maxTgtDelta = tgtDelta;

      // Oda ve katı iç duvar çekirdeği sınırları hiç ihlal edilmemeli
      assert.ok(
        Math.abs(state.cameraPos.x) <= CAM_WALL_X + 1e-9 &&
          Math.abs(state.cameraPos.z) <= CAM_WALL_Z + 1e-9 &&
          state.cameraPos.y <= CAM_CEILING_Y + 1e-9,
        `${label} kare ${i} oda sınırı aşıldı: ${JSON.stringify(state.cameraPos)}`
      );
      const inSolidDivider =
        state.cameraPos.x >= DIVIDER_X - DIVIDER_HALF_T &&
        state.cameraPos.x <= DIVIDER_X + DIVIDER_HALF_T &&
        (state.cameraPos.z <= DOOR_Z_MIN ||
          state.cameraPos.z >= DOOR_Z_MAX ||
          (state.cameraPos.y >= ARCH_SPRING_Y &&
            Math.hypot(state.cameraPos.z - ARCH_CENTER_Z, state.cameraPos.y - ARCH_SPRING_Y) >= ARCH_RADIUS));
      assert.equal(inSolidDivider, false, `${label} kare ${i} katı iç duvara girdi`);
    }
    assert.ok(
      maxCamDelta <= maxAllowedCamDelta,
      `${label} max kamera kare deltası aşıldı: ${maxCamDelta.toFixed(4)} > ${maxAllowedCamDelta}`
    );
    assert.ok(
      maxTgtDelta <= maxAllowedTgtDelta,
      `${label} max hedef kare deltası aşıldı: ${maxTgtDelta.toFixed(4)} > ${maxAllowedTgtDelta}`
    );
  }

  runWalkthrough(
    (t) => ({ me: { x: 2 - t * 6.8, z: 1.5 }, yaw: Math.PI / 2, pitch: 0.48, dist: 8.4 }),
    180,
    0.45,
    0.25,
    'merkez K->S'
  );
  runWalkthrough(
    (t) => ({ me: { x: -12 + t * 6.8, z: 1.5 }, yaw: -Math.PI / 2, pitch: 0.48, dist: 8.4 }),
    180,
    0.45,
    0.25,
    'merkez S->K'
  );
  runWalkthrough(
    (t) => ({ me: { x: 2 - t * 6.8, z: 0.25 }, yaw: Math.PI / 2, pitch: 0.48, dist: 8.4 }),
    180,
    0.75,
    0.25,
    'kuzey kenar z=0.25'
  );
  runWalkthrough(
    (t) => ({ me: { x: 2 - t * 6.8, z: 2.75 }, yaw: Math.PI / 2, pitch: 0.48, dist: 8.4 }),
    180,
    0.45,
    0.25,
    'güney kenar z=2.75'
  );
  runWalkthrough(
    (t) => ({ me: { x: -1 - t * 5.0, z: 0.2 + t * 1.2 }, yaw: Math.PI / 2 - 0.23, pitch: 0.48, dist: 8.4 }),
    140,
    0.45,
    0.25,
    'çapraz geçiş'
  );
});

test('Mekân 4 kamera: tavan düzlemi, dış duvarlar ve en küçük t seçimi doğru çalışır', () => {
  assert.ok(Math.abs(CAM_CEILING_Y - (WALL_HEIGHT - 0.15)) < 1e-9);

  // Tavan düzlemi (y > WALL_HEIGHT - 0.15) kısıtı
  const posCeil = { x: 2.4, y: 6.2, z: -2.0 };
  const hitCeil = constrainCameraToRoom({ x: 2.4, y: 1.2, z: -2.0 }, posCeil);
  assert.equal(hitCeil, true);
  assert.ok(posCeil.y <= CAM_CEILING_Y);
  assert.ok(Math.abs(posCeil.y - 4.15) < 1e-9, `beklenen y=4.15, gelen=${posCeil.y}`);

  // Dış duvar (WALL_X - 0.3) kısıtı
  const posOuter = { x: 23.0, y: 2.6, z: 0 };
  const hitOuter = constrainCameraToRoom({ x: 18.0, y: 1.6, z: 0 }, posOuter);
  assert.equal(hitOuter, true);
  assert.ok(posOuter.x <= CAM_WALL_X);
  assert.ok(Math.abs(posOuter.x - 20.6) < 1e-9, `beklenen x=20.6, gelen=${posOuter.x}`);

  // Hem iç duvar hem tavan hem dış duvar aşılınca en küçük t (en yakın engel: iç duvar) kazanır
  const posMin = { x: -23.0, y: 6.6, z: -3.0 };
  const hitMin = constrainCameraToRoom({ x: -3.0, y: 1.6, z: -3.0 }, posMin);
  assert.equal(hitMin, true);
  assert.ok(Math.abs(posMin.x - -4.15) < 1e-9, `beklenen x=-4.15, gelen=${posMin.x}`);
  assert.ok(posMin.y <= CAM_CEILING_Y);

  // clampCameraXZToRoom dış sınırları kırpar
  const pClamp = { x: 25, y: 2, z: -15 };
  clampCameraXZToRoom(pClamp);
  assert.equal(pClamp.x, CAM_WALL_X);
  assert.equal(pClamp.z, -CAM_WALL_Z);
});

test('Mekân 4 hedef.js: iç duvar arkasındaki kişi, sandalye ve koltuk hedef alınmaz; kapıdan geçerse alınır', () => {
  // 1) İç duvar arkasındaki kişi (z = -2.0 < DOOR_Z_MIN) nişangâhta seçilmez
  const meWall = { id: 'p1', x: -4.2, z: -2.0 };
  const peerBehindWall = {
    id: 'p2',
    x: -5.8,
    z: -2.0,
    seat: null,
    salon: null,
    yanci: null,
    away: false,
  };
  const hitBehindWall = pickCrosshairTarget({
    rayOrigin: { x: -4.2, y: 1.2, z: -2.0 },
    rayDir: { x: -1, y: 0, z: 0 },
    me: meWall,
    players: [meWall, peerBehindWall],
    tables: [],
    loungeSeats: [],
  });
  assert.equal(hitBehindWall, null);

  // 2) Kapı açıklığının öbür tarafındaki kişi (z = 1.5 ∈ [DOOR_Z_MIN, DOOR_Z_MAX]) seçilir
  const meDoor = { id: 'p1', x: -4.2, z: 1.5 };
  const peerAcrossDoor = {
    id: 'p2',
    x: -5.8,
    z: 1.5,
    seat: null,
    salon: null,
    yanci: null,
    away: false,
  };
  const hitAcrossDoor = pickCrosshairTarget({
    rayOrigin: { x: -4.2, y: 1.2, z: 1.5 },
    rayDir: { x: -1, y: 0, z: 0 },
    me: meDoor,
    players: [meDoor, peerAcrossDoor],
    tables: [],
    loungeSeats: [],
  });
  assert.equal(hitAcrossDoor?.kind, 'player');
  assert.equal(hitAcrossDoor.player.id, 'p2');
  assert.equal(hitAcrossDoor.canTea, true);
  assert.equal(hitAcrossDoor.canPunch, true);

  // 3) Duvar arkasındaki okey sandalyesi, yancı taburesi, aktif masa ve salon koltuğu seçilmez
  const meSouth = { id: 'p1', x: -4.2, z: 5.0 };
  const wallTables = [
    {
      id: 0,
      x: -6.5,
      z: 5.0,
      width: 2.8,
      depth: 2.8,
      height: 0.85,
      seats: [{ tableId: 0, index: 0, x: -5.6, z: 5.0, ry: 0 }],
      yanciSeats: [{ tableId: 0, index: 0, x: -5.5, z: 5.0, ry: 0 }],
    },
  ];
  const wallLounge = [{ index: 0, x: -5.6, z: 5.0, ry: 0 }];

  const hitSeatBehind = pickCrosshairTarget({
    rayOrigin: { x: -4.2, y: 0.6, z: 5.0 },
    rayDir: { x: -1, y: 0, z: 0 },
    me: meSouth,
    players: [meSouth],
    tables: wallTables,
    tableSeatsOccupied: [[null]],
    tableYanciOccupied: [null],
    loungeSeats: wallLounge,
    loungeOccupied: [null],
    hasActiveGame: () => true,
  });
  assert.equal(hitSeatBehind, null);

  const hitYanciWatchBehind = pickCrosshairTarget({
    rayOrigin: { x: -4.2, y: 0.4, z: 5.0 },
    rayDir: { x: -1, y: 0, z: 0 },
    me: meSouth,
    players: [meSouth],
    tables: wallTables,
    tableSeatsOccupied: [['p9']],
    tableYanciOccupied: [null],
    loungeSeats: [],
    hasActiveGame: () => true,
  });
  assert.equal(hitYanciWatchBehind, null);

  // 4) pickProximitySeat duvar arkasındaki yakın sandalye/koltuğu atlar, aynı taraftakini veya kapıdakini seçer
  const meProx = { id: 'p1', x: -4.4, z: 5.0 };
  const proxBlocked = pickProximitySeat({
    me: meProx,
    tables: [
      {
        id: 0,
        x: -6.0,
        z: 5.0,
        seats: [{ tableId: 0, index: 0, x: -5.5, z: 5.0, ry: 0 }],
      },
    ],
    tableSeatsOccupied: [[null]],
    loungeSeats: [{ index: 0, x: -5.4, z: 5.0, ry: 0 }],
    loungeOccupied: [null],
    radius: 1.6,
  });
  assert.equal(proxBlocked, null);

  const proxSameSide = pickProximitySeat({
    me: meProx,
    tables: [
      {
        id: 0,
        x: -5.0,
        z: 5.0,
        seats: [
          { tableId: 0, index: 0, x: -5.2, z: 5.0, ry: 0 }, // duvar arkası (0.8 m, atlanmalı)
          { tableId: 0, index: 1, x: -3.4, z: 5.0, ry: 0 }, // aynı taraf (1.0 m, seçilmeli)
        ],
      },
    ],
    tableSeatsOccupied: [[null, null]],
    loungeSeats: [],
    radius: 1.6,
  });
  assert.equal(proxSameSide?.kind, 'seat');
  assert.equal(proxSameSide.index, 1);

  const proxDoor = pickProximitySeat({
    me: { id: 'p1', x: -4.4, z: 1.5 },
    tables: [],
    loungeSeats: [{ index: 0, x: -5.5, z: 1.5, ry: 0 }],
    loungeOccupied: [null],
    radius: 1.6,
  });
  assert.equal(proxDoor?.kind, 'salon');
  assert.equal(proxDoor.index, 0);
});

// --- 21) Blackjack istemci bağlama: tabure hedef seçimi, send zarfı (`t`) ve bj_durum dağıtımı ---
test('blackjack taburesi hedef seçimi: menzil içi/dışı, dolu, duvar arkası ve oturan oyuncuya yumruk engeli', () => {
  const bs2 = BLACKJACK_SEAT_SPOTS[2];
  const emptyOcc = new Array(BLACKJACK_SEAT_SPOTS.length).fill(null);

  // 1) Menzil içi boş blackjack taburesi (SIT_RANGE = 2.5 m)
  const meNear = { id: 'p1', x: bs2.x + 1.4, z: bs2.z };
  const hitNear = pickCrosshairTarget({
    rayOrigin: { x: meNear.x, y: 0.4, z: meNear.z },
    rayDir: { x: -1, y: 0, z: 0 },
    me: meNear,
    players: [meNear],
    tables: [],
    loungeSeats: [],
    blackjackSeats: BLACKJACK_SEAT_SPOTS,
    blackjackOccupied: emptyOcc,
  });
  assert.equal(hitNear?.kind, 'blackjack');
  assert.equal(hitNear.index, 2);
  assert.equal(hitNear.seat, bs2);
  assert.equal(hitNear.canSit, true);
  assert.equal(hitNear.canTea, false);
  assert.equal(hitNear.canPunch, false);

  // 2) Menzil dışı blackjack taburesi (3.0 m > SIT_RANGE)
  const meFar = { id: 'p1', x: bs2.x + 3.0, z: bs2.z };
  const hitFar = pickCrosshairTarget({
    rayOrigin: { x: meFar.x, y: 0.4, z: meFar.z },
    rayDir: { x: -1, y: 0, z: 0 },
    me: meFar,
    players: [meFar],
    tables: [],
    loungeSeats: [],
    blackjackSeats: BLACKJACK_SEAT_SPOTS,
    blackjackOccupied: emptyOcc,
  });
  assert.equal(hitFar, null);

  // 3) Dolu blackjack taburesi seçilmez
  const occ2 = [null, null, 'p2', null, null];
  const hitOcc = pickCrosshairTarget({
    rayOrigin: { x: meNear.x, y: 0.4, z: meNear.z },
    rayDir: { x: -1, y: 0, z: 0 },
    me: meNear,
    players: [meNear],
    tables: [],
    loungeSeats: [],
    blackjackSeats: BLACKJACK_SEAT_SPOTS,
    blackjackOccupied: occ2,
  });
  assert.equal(hitOcc, null);

  // 4) İç duvar arkasındaki blackjack taburesi seçilmez (crosshair ve proximity)
  const meWall = { id: 'p1', x: -4.2, z: 5.0 };
  const wallBjSeats = [{ index: 0, x: -5.6, z: 5.0, r: 0.24 }];
  const hitBehindWall = pickCrosshairTarget({
    rayOrigin: { x: meWall.x, y: 0.4, z: meWall.z },
    rayDir: { x: -1, y: 0, z: 0 },
    me: meWall,
    players: [meWall],
    tables: [],
    loungeSeats: [],
    blackjackSeats: wallBjSeats,
    blackjackOccupied: [null],
  });
  assert.equal(hitBehindWall, null);

  const proxBehindWall = pickProximitySeat({
    me: meWall,
    tables: [],
    loungeSeats: [],
    blackjackSeats: wallBjSeats,
    blackjackOccupied: [null],
    radius: 1.6,
  });
  assert.equal(proxBehindWall, null);

  // 5) Yakınlıkla oturma (pickProximitySeat): boş tabureyi seçer, doluyu ve radius dışını atlar
  const meProx = { id: 'p1', x: bs2.x + 1.1, z: bs2.z };
  const proxHit = pickProximitySeat({
    me: meProx,
    tables: [],
    loungeSeats: [],
    blackjackSeats: BLACKJACK_SEAT_SPOTS,
    blackjackOccupied: emptyOcc,
    radius: 1.6,
  });
  assert.equal(proxHit?.kind, 'blackjack');
  assert.equal(proxHit.index, 2);
  assert.equal(proxHit.canSit, true);

  const proxOcc = pickProximitySeat({
    me: meProx,
    tables: [],
    loungeSeats: [],
    blackjackSeats: BLACKJACK_SEAT_SPOTS,
    blackjackOccupied: occ2,
    radius: 1.6,
  });
  assert.equal(proxOcc, null);

  const proxFar = pickProximitySeat({
    me: { id: 'p1', x: bs2.x + 1.8, z: bs2.z },
    tables: [],
    loungeSeats: [],
    blackjackSeats: BLACKJACK_SEAT_SPOTS,
    blackjackOccupied: emptyOcc,
    radius: 1.6,
  });
  assert.equal(proxFar, null);

  // 6) Blackjack'te oturan oyuncuya çay verilebilir ama yumruk atılamaz
  const meOrigin = { id: 'p1', x: 0, z: 0 };
  const bjSeated = {
    id: 'p2',
    x: 0,
    z: -1.5,
    seat: null,
    salon: null,
    yanci: null,
    blackjack: 2,
    away: false,
  };
  const hitSeatedPlayer = pickCrosshairTarget({
    rayOrigin: { x: 0, y: 1.0, z: 0 },
    rayDir: { x: 0, y: 0, z: -1 },
    me: meOrigin,
    players: [meOrigin, bjSeated],
    tables: [],
    loungeSeats: [],
    blackjackSeats: [],
  });
  assert.equal(hitSeatedPlayer?.kind, 'player');
  assert.equal(hitSeatedPlayer.canTea, true);
  assert.equal(hitSeatedPlayer.canPunch, false);
});

test('blackjack send sarmalayıcısı type yerine t zarfı üretir ve fazla anahtar bırakmaz', () => {
  const wireOtur = toBlackjackWireMsg({ type: 'bj_otur', koltuk: 2 });
  assert.deepEqual(wireOtur, { t: 'bj_otur', koltuk: 2 });
  assert.equal('type' in wireOtur, false);
  assert.deepEqual(toBlackjackWireMsg({ type: 'bj_bahis', miktar: 100 }), {
    t: 'bj_bahis',
    miktar: 100,
  });
  assert.deepEqual(toBlackjackWireMsg({ type: 'bj_sigorta', al: true }), {
    t: 'bj_sigorta',
    al: true,
  });
  assert.deepEqual(toBlackjackWireMsg({ type: 'bj_kalk' }), { t: 'bj_kalk' });
  assert.deepEqual(toBlackjackWireMsg({ type: 'bj_doldur' }), { t: 'bj_doldur' });
  assert.deepEqual(toBlackjackWireMsg({ t: 'bj_kalk' }), { t: 'bj_kalk' });
  assert.equal(toBlackjackWireMsg(null), null);
  assert.equal(toBlackjackWireMsg({}), null);

  // createBlackjackUI ile uçtan uca sarmalama kontrolü
  const sent = [];
  const bjUi = createBlackjackUI({
    send: wrapBlackjackSend((m) => sent.push(m)),
    bindKeyboard: false,
  });
  bjUi.update(
    {
      asama: 'OyuncuSirasi',
      sira: { koltuk: 0, el: 0 },
      krupiye: { kartlar: [{ renk: 'Karo', rutbe: 'Yedi' }, null], toplam: 7 },
      koltuklar: [
        {
          id: 'p1',
          ad: 'Ali',
          fis: 500,
          bahis: 100,
          sigorta: null,
          eller: [
            {
              kartlar: [
                { renk: 'Maca', rutbe: 'Dokuz' },
                { renk: 'Sinek', rutbe: 'Dokuz' },
              ],
              toplam: 18,
              yumusak: false,
              durum: 'Oynuyor',
              bahis: 100,
            },
          ],
          son_net: null,
        },
        null,
        null,
        null,
        null,
      ],
      kalan_kart: 308,
      ayarlar: { min_bahis: 10, max_bahis: 500 },
    },
    0
  );
  bjUi.handleKeyDown({ key: 'h' });
  bjUi.handleKeyDown({ key: 'p' });
  bjUi.dispose();

  assert.deepEqual(sent, [
    { t: 'bj_hamle', hamle: 'KartCek', el: 0, kart: 2 },
    { t: 'bj_hamle', hamle: 'Bol', el: 0, kart: 2 },
  ]);
  for (const m of sent) {
    assert.equal('type' in m, false);
  }
});

test('bj_durum ve bj_hata sahte UI / 3D masa / toast katmanlarına doğru dağıtılır', () => {
  const tableCalls = [];
  const uiCalls = [];
  const toastCalls = [];
  const deps = {
    table3d: { update: (g, k) => tableCalls.push({ g, k }) },
    ui: { update: (g, k) => uiCalls.push({ g, k }) },
    showToast: (text, variant) => toastCalls.push({ text, variant }),
  };

  const gorunum = {
    asama: 'OyuncuSirasi',
    sira: { koltuk: 2, el: 0 },
    krupiye: { kartlar: [{ renk: 'Karo', rutbe: 'Yedi' }, null], toplam: 7 },
    koltuklar: [null, null, null, null, null],
    kalan_kart: 308,
    ayarlar: { min_bahis: 10, max_bahis: 500 },
    bitis_ms: 1733132020000,
    sunucu_ms: 1733132000000,
  };

  assert.equal(
    handleBlackjackServerMsg(
      { t: 'bj_durum', gorunum, benim_koltugum: 2, bitis_ms: 1733132020000, sunucu_ms: 1733132000000 },
      deps
    ),
    true
  );
  assert.equal(tableCalls.length, 1);
  assert.equal(uiCalls.length, 1);
  assert.strictEqual(tableCalls[0].g, gorunum);
  assert.equal(tableCalls[0].k, 2);
  assert.strictEqual(uiCalls[0].g, gorunum);
  assert.equal(uiCalls[0].k, 2);

  // Ayaktaki / izleyici görünümü (benim_koltugum: null) + üst seviye sayaç yedeği
  const gorunumZamansiz = { ...gorunum };
  delete gorunumZamansiz.bitis_ms;
  delete gorunumZamansiz.sunucu_ms;
  assert.equal(
    handleBlackjackServerMsg(
      {
        t: 'bj_durum',
        gorunum: gorunumZamansiz,
        benim_koltugum: null,
        bitis_ms: 1733132050000,
        sunucu_ms: 1733132030000,
      },
      deps
    ),
    true
  );
  assert.equal(tableCalls.length, 2);
  assert.equal(uiCalls.length, 2);
  assert.equal(tableCalls[1].k, null);
  assert.equal(uiCalls[1].k, null);
  assert.equal(uiCalls[1].g.bitis_ms, 1733132050000);
  assert.equal(uiCalls[1].g.sunucu_ms, 1733132030000);

  // bj_hata -> toast (error)
  assert.equal(
    handleBlackjackServerMsg(
      { t: 'bj_hata', kod: 'sira_sende_degil', mesaj: 'Sıra sende değil.' },
      deps
    ),
    true
  );
  assert.deepEqual(toastCalls, [{ text: 'Sıra sende değil.', variant: 'error' }]);

  // İlgisiz mesaj işlenmez
  assert.equal(handleBlackjackServerMsg({ t: 'state', players: [] }, deps), false);
  assert.equal(tableCalls.length, 2);
  assert.equal(uiCalls.length, 2);
  assert.equal(toastCalls.length, 1);
});

test('Mekân 4 tavan: sarkan öğe yakınlığı (vantilatör üstü gizler, uzak/alçak kamera gizlemez)', () => {
  const hanging = [{ x: 6, z: 1.5, r: 0.72, yMin: 3.9 }, { x: 2, z: 0, r: 0.14, yMin: 2.7 }];
  assert.equal(isCameraNearHanging(hanging, { x: 6.3, y: 4.17, z: 1.5 }), true);
  assert.equal(isCameraNearHanging(hanging, { x: 9.0, y: 4.17, z: 1.5 }), false);
  assert.equal(isCameraNearHanging(hanging, { x: 6.0, y: 2.0, z: 1.5 }), false);
  assert.equal(isCameraNearHanging(hanging, { x: 2.2, y: 2.8, z: 0.1 }), true);
  assert.equal(isCameraNearHanging(hanging, { x: NaN, y: 4, z: 0 }), false);
  assert.equal(isCameraNearHanging([], { x: 6, y: 4.2, z: 1.5 }), false);
});

// --- 21) Mekân 4 kahvehane yer halıları (varlık, malzeme, yerleşim, yataylık) ---
test('Mekân 4 halılar: kilim varlıkları, malzemeleri ve oda içi yerleşimi doğru', () => {
  // 1) WebP varlık dosyaları diskte mevcut ve TILEABLE_SCENE_ASSETS dışında
  for (const rel of ['./client/src/assets/sahne/kilim_kirmizi.webp', './client/src/assets/sahne/kilim_lacivert.webp']) {
    const stat = fs.statSync(new URL(rel, import.meta.url));
    assert.ok(stat.size > 0, `${rel} boş olmamalı`);
  }
  const texturesSrc = fs.readFileSync(new URL('./client/src/world-textures.js', import.meta.url), 'utf8');
  const tileableMatch = texturesSrc.match(/const\s+TILEABLE_SCENE_ASSETS\s*=\s*new\s+Set\(\[([\s\S]*?)\]\);/);
  assert.ok(tileableMatch, 'TILEABLE_SCENE_ASSETS bulunamadı');
  for (const key of ['kilim_kirmizi', 'kilim_lacivert']) {
    assert.ok(texturesSrc.includes(`${key}:`), `world-textures.js içinde ${key} eksik`);
    assert.equal(tileableMatch[1].includes(`'${key}'`), false, `${key} TILEABLE_SCENE_ASSETS içine eklenmemeli`);
  }

  // 2) Yerleşim sınırları: tüm halılar kahvehane içinde, iç duvardan uzak (x >= -4), Emmi/salon dışı ve çakışmasız
  assert.equal(KAHVEHANE_RUGS.length, 5, '2 aktif okey + TV + tavla + sokak kapısı = 5 halı olmalı');
  for (let i = 0; i < OKEY_TABLES.length; i++) {
    assert.equal(KAHVEHANE_RUGS[i].x, OKEY_TABLES[i].x);
    assert.equal(KAHVEHANE_RUGS[i].z, OKEY_TABLES[i].z);
  }
  const boxes = KAHVEHANE_RUGS.map((r) => ({
    minX: r.x - r.w / 2,
    maxX: r.x + r.w / 2,
    minZ: r.z - r.d / 2,
    maxZ: r.z + r.d / 2,
    ...r,
  }));
  for (const b of boxes) {
    assert.ok(b.minX >= -4.0, `halı x<-4 iç duvar kemer bölgesine girmemeli: minX=${b.minX}`);
    assert.ok(b.maxX <= WALL_X, `halı doğu duvarı dışında: maxX=${b.maxX}`);
    assert.ok(b.minZ >= -WALL_Z && b.maxZ <= WALL_Z, `halı kuzey/güney duvarı dışında: ${b.minZ}..${b.maxZ}`);
    const entersEmmi = b.maxX > 13.3 && b.minZ < -5.0;
    assert.equal(entersEmmi, false, `halı Emmi köşesine girmemeli: (${b.x}, ${b.z})`);
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlap = a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
      assert.equal(overlap, false, `halılar çakışmamalı: ${i} ve ${j}`);
    }
  }
  const tvRug = boxes.find((b) => b.x === TV_SPOT.x && b.z === -9.1);
  assert.ok(tvRug && tvRug.key === 'kilimLacivert', 'TV köşesi halısı lacivert olmalı');
  assert.ok(TV_TABLE.x >= tvRug.minX && TV_TABLE.x <= tvRug.maxX);
  assert.ok(TV_TABLE.z >= tvRug.minZ && TV_TABLE.z <= tvRug.maxZ);
  for (const sf of TV_SOFAS) {
    assert.ok(sf.x >= tvRug.minX && sf.x <= tvRug.maxX, `TV kanepesi X halı üstünde olmalı: ${sf.x}`);
  }
  const tavlaRug = boxes.find((b) => b.x === 16.0 && b.z === 8.1);
  assert.ok(tavlaRug && tavlaRug.key === 'kilimKirmizi');
  for (const st of SIDE_TABLES) {
    assert.ok(st.x >= tavlaRug.minX && st.x <= tavlaRug.maxX);
    assert.ok(st.z >= tavlaRug.minZ && st.z <= tavlaRug.maxZ);
  }

  // 3) Malzeme özellikleri + StaticBatch çıktısı (eğilmemiş düzlem, y=0.012, cast yok, receive var)
  const hadDocument = 'document' in globalThis;
  const origDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => null }) };
  try {
    const mats = createWorldMaterials();
    for (const [matKey, mat] of [
      ['kilimKirmizi', mats.kilimKirmizi],
      ['kilimLacivert', mats.kilimLacivert],
    ]) {
      assert.ok(mat, `${matKey} malzemesi tanımlı olmalı`);
      assert.equal(mat.roughness, 0.95);
      assert.equal(mat.map.wrapS, THREE.ClampToEdgeWrapping);
      assert.equal(mat.map.wrapT, THREE.ClampToEdgeWrapping);
      assert.ok(Math.abs(mat.map.repeat.x - 0.95) < 1e-9);
      assert.ok(Math.abs(mat.map.repeat.y - 0.99) < 1e-9);
      assert.ok(Math.abs(mat.map.offset.x - 0.025) < 1e-9);
      assert.ok(Math.abs(mat.map.offset.y - 0.005) < 1e-9);
      assert.equal(mats.batch[matKey]?.material, mat);
      assert.equal(mats.batch[matKey]?.receive, true);
      assert.equal(Boolean(mats.batch[matKey]?.cast), false);
    }

    const scene = new THREE.Scene();
    buildKahvehane({
      scene,
      wallGroup: new THREE.Group(),
      ceilingGroup: new THREE.Group(),
      mats,
      C: WORLD_COLORS,
      fans: [],
      hanging: [],
    });
    const rugMeshes = scene.children.filter(
      (obj) => obj.isMesh && (obj.material === mats.kilimKirmizi || obj.material === mats.kilimLacivert)
    );
    assert.equal(rugMeshes.length, 2, '2 halı malzemesi için toplam 2 birleşik mesh üretilmeli');
    let totalVerts = 0;
    for (const mesh of rugMeshes) {
      assert.equal(mesh.castShadow, false);
      assert.equal(mesh.receiveShadow, true);
      const pos = mesh.geometry.attributes.position;
      const norm = mesh.geometry.attributes.normal;
      totalVerts += pos.count;
      for (let i = 0; i < pos.count; i++) {
        assert.ok(Math.abs(pos.getY(i) - RUG_Y) < 1e-6, `halı tepe y=${pos.getY(i)} != ${RUG_Y}`);
        assert.ok(Math.abs(norm.getX(i)) < 1e-6 && Math.abs(norm.getY(i) - 1) < 1e-6 && Math.abs(norm.getZ(i)) < 1e-6);
      }
    }
    assert.equal(totalVerts, KAHVEHANE_RUGS.length * 4, 'her halı 4 köşeli tek düzlem olmalı');
  } finally {
    if (hadDocument) globalThis.document = origDocument;
    else delete globalThis.document;
  }
});

const discordTests = await import('./tests-discord-baglanti.mjs');
if (discordTests.failed > 0) {
  process.exitCode = 1;
} else {
  console.log(`OK (${passed} istemci akış + ${discordTests.passed} Discord bağlantı testi geçti)`);
}
