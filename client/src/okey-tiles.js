import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { OKEY_TABLE, OKEY_TABLES, SEATS } from './constants.js';

// Masa ve taş boyut sabitleri (docs/ajan-gecmisi/spec/SPEC-M3-masa.md bölüm b)
export const TABLE_Y = 0.88;
export const TILE_W = 0.074;
export const TILE_H = 0.100;
export const TILE_D = 0.026;

export const RACK_ROWS = 2;
// 2x15 = 30 yuva: 22 taşta pereler arasına ~8 boşluk kalır (Miraç 11-24: 13 sütun dardı)
export const RACK_COLS = 15;
export const RACK_SIZE = RACK_ROWS * RACK_COLS;
export const RACK_PITCH = 0.080;
// Istaka gövde boyu: yuvalar + iki uçta 4 cm pay (13 sütunda 1.12 m idi)
export const RACK_LEN = RACK_COLS * RACK_PITCH + 0.08;
export const RACK_HALF_W = RACK_LEN / 2;
export const RACK_TOP_Y = 0.030;
export const RACK_TILT_X = -12 * (Math.PI / 180);

// Yerleşim masa boyutundan (constants.js OKEY_TABLE) türetilir; 2.2 m sabiti yok.
export const TABLE_HALF = Math.min(OKEY_TABLE.width, OKEY_TABLE.depth) * 0.5;
// Istaka ön (alt) sıra yerel z'si: masa kenarına yakın, çuha içinde.
export const RACK_FRONT_Z = TABLE_HALF - 0.24;
export const RACK_ROW_STEP = 0.12;
export const RACK_CENTER_Z = RACK_FRONT_Z - RACK_ROW_STEP * 0.5;
// createRackMesh içindeki parçalar 0.84 ön sıraya göre modellendi; bu kadar kaydırılır.
const RACK_MODEL_SHIFT_Z = RACK_FRONT_Z - 0.84;

// Atık yığını yerel konumu (oyuncunun SAĞI, ıstakanın sağ ucunun hemen önü).
// Sıra 0->1->2->3 saat yönünün tersine: sıradaki oyuncu oturanın sağında. Herkes sağına atar,
// sol komşusunun ((s+3)%4) sağındaki yığından alır. Yerel (+D, +D) seçimi simetrik olduğu için
// sol komşunun yığını benim çerçevemde (-D, +D)'ye, yani ıstakamın sol ucunun önüne düşer.
export const PILE_OFFSET = RACK_FRONT_Z - 0.34;
export const DISCARD_X = PILE_OFFSET;
export const DISCARD_Z = PILE_OFFSET;
// Atık yığınları daha belirgin olsun diye büyütülür (UI-2 / Plan #8: 1.3 -> 1.5; üst taş ayrıca izleyene eğik)
export const PILE_SCALE = 1.5;
// Atık yığınındaki üst taş, gösterge gibi izleyene doğru eğik durur (yüz okunur; düz yatık taş karşıda ~8 px kalıyordu)
export const PILE_TOP_TILT = 32 * (Math.PI / 180);

export const DECK_POS = { x: 0.20, y: 0, z: 0.02 };
export const GOSTERGE_POS = { x: -0.17, y: 0, z: 0.03 };

export const DRAFT_COLORS = [
  0x2ecc71,
  0x3498db,
  0xe67e22,
  0x9b59b6,
  0x1abc9c,
  0xf1c40f,
];

const DRAFT_HEX = [
  '#1f8a4c',
  '#1f6fb2',
  '#c96a16',
  '#7c4396',
  '#148c74',
  '#b58f0b',
];

// --- Koltuk Yerel Çerçeve ve Istaka Yuva Yardımcıları ---

// seatGroup: masa merkezinde (0, TABLE_Y, -2), yerel +z merkezden koltuğa doğru,
// yerel +x oturan oyuncunun ekran sağına doğru bakar.
export function seatGroupRotationY(seatIndex) {
  const seat = SEATS[seatIndex];
  return (seat ? seat.ry : 0) + Math.PI;
}

export function slotPos(index, outVec = new THREE.Vector3()) {
  const col = index % RACK_COLS;
  const row = Math.floor(index / RACK_COLS);
  const x = (col - (RACK_COLS - 1) / 2) * RACK_PITCH;
  const z = RACK_FRONT_Z - row * RACK_ROW_STEP;
  const y = RACK_TOP_Y + TILE_H * 0.5 + row * 0.035;
  return outVec.set(x, y, z);
}

export function seatLocalToWorld(
  seatIndex,
  lx,
  ly,
  lz,
  outVec = new THREE.Vector3(),
  tableId = 0
) {
  const table = OKEY_TABLES[tableId] || OKEY_TABLE;
  const theta = seatGroupRotationY(seatIndex);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const wx = table.x + lx * cos + lz * sin;
  const wy = TABLE_Y + ly;
  const wz = table.z - lx * sin + lz * cos;
  return outVec.set(wx, wy, wz);
}

// Oturunca kamera pozu: pencere en-boy oranından ve yüksekliğinden türetilir. Geniş ekranda yakın,
// dar pencerede ıstaka sığana kadar geri/yukarı çekilir; ıstaka altta (eylem çubuğunun üstünde),
// deste+gösterge ortada, sağdaki atık alanım ve soldaki "soldan al" yığını kadrajda kalır.
// UI-2: kamera oturan göz hizasına iner (masa üstü +0.80 m ≈ dünya 1.68 m), FOV 62 -> 55.
// 1264x625'te ıstaka genişliğin ~%60'ı, taş yüzü ~55 px (eski: ~%46, ~36 px); yan rakip gövdeleri
// yatay kadrajın büyük ölçüde dışında kalır.
export const SEATED_CAM_FOV = 55;
// Kamera, ıstaka ortasındaki çapadan (y 0.08, z RACK_CENTER_Z) bu ofsetle durur; dar pencerede
// ofset k katına uzar ki ıstaka genişliği SEAT_CAM_MAX_RACK_FRAC'ı geçmesin.
const SEAT_CAM_ANCHOR_Y = 0.08;
const SEAT_CAM_OFF_Y = 0.72;
const SEAT_CAM_OFF_Z = 0.75;
// k=1 iken ıstaka genişliği / ekran genişliği ≈ SEAT_CAM_RACK_SPAN / aspect (1264x625'te 0.597 x 2.022)
const SEAT_CAM_RACK_SPAN = 1.207;
const SEAT_CAM_MAX_RACK_FRAC = 0.86;
const SEAT_CAM_MAX_K = 1.8;
// Istaka ön dudağının alt kenarı (createRackMesh profili 0.898 + pah => RACK_FRONT_Z + 0.058)
const RACK_LIP_Z = RACK_FRONT_Z + 0.058;
// Alt eylem çubuğu için ekranın altında boş bırakılan pay (px): ıstakanın hiçbir sırası çubuğun altında kalmaz
export const SEAT_HUD_RESERVE_PX = 64;

export function getSeatedCameraPose(
  seatIndex,
  outPos = new THREE.Vector3(),
  outLook = new THREE.Vector3(),
  aspect = 16 / 9,
  tableId = 0,
  viewportH = 0
) {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  const k = Math.min(SEAT_CAM_MAX_K, Math.max(1, SEAT_CAM_RACK_SPAN / (a * SEAT_CAM_MAX_RACK_FRAC)));
  const camY = SEAT_CAM_ANCHOR_Y + SEAT_CAM_OFF_Y * k;
  const camZ = RACK_CENTER_Z + SEAT_CAM_OFF_Z * k;
  // Bakış eğimi: ıstakanın ön alt kenarı ekranın (1 - pay) yüksekliğine otursun
  const h = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 0;
  const bottomFrac = h > 0 ? 1 - Math.min(0.16, SEAT_HUD_RESERVE_PX / h) : 0.89;
  const ndcDown = (bottomFrac - 0.5) * 2;
  const halfFov = (SEATED_CAM_FOV * 0.5 * Math.PI) / 180;
  const lipDepression = Math.atan2(camY, Math.max(0.05, camZ - RACK_LIP_Z));
  const pitch = Math.max(0.12, lipDepression - Math.atan(ndcDown * Math.tan(halfFov)));
  // Bakış noktası: bakış ışınının masa düzlemini kestiği yer (tekerlek yakınlaştırması buradan kayar)
  const lookZ = camZ - camY / Math.tan(pitch);
  seatLocalToWorld(seatIndex, 0, camY, camZ, outPos, tableId);
  seatLocalToWorld(seatIndex, 0, 0, lookZ, outLook, tableId);
  return { pos: outPos, look: outLook };
}

// Yancı kamera pozu: izlenen oyuncunun omzu hizasından ıstakayı ve masayı net görür.
export function getYanciCameraPose(
  watchedSeat,
  outPos = new THREE.Vector3(),
  outLook = new THREE.Vector3(),
  aspect = 16 / 9,
  tableId = 0
) {
  const table = OKEY_TABLES[tableId] || OKEY_TABLE;
  const seat = table.seats[watchedSeat];
  const seatDist = seat ? Math.hypot(seat.x - table.x, seat.z - table.z) : TABLE_HALF + 0.6;
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  const t = Math.max(0, Math.min(2.2, (16 / 9 - a) / (16 / 9 - 4 / 3)));
  const camZ = Math.min(seatDist - 0.02, seatDist - 0.18 + t * 0.10) + Math.max(0, t - 1) * 0.12;
  const camY = 1.18 + t * 0.07 + Math.max(0, t - 1) * 0.10;
  const lookZ = 0.08 - Math.min(1, t) * 0.04;
  seatLocalToWorld(watchedSeat, 0.22, camY, camZ, outPos, tableId);
  seatLocalToWorld(watchedSeat, 0, 0, lookZ, outLook, tableId);
  return { pos: outPos, look: outLook };
}

// --- Paylaşılan Geometri, Materyal ve Doku Atlası (Paket B) ---
// Taş gövdesi: yuvarlatılmış fildişi kutu (RoundedBoxGeometry, segments 2 => ~300 üçgen).
// Ön yüz: tek atlas dokusu (ışıksız); tüm taş yüzleri TEK InstancedMesh ile çizilir.

const TILE_RADIUS = 0.0055;
// UI-2 (Plan #7): zemin beyaza yakın fildişi; yüz katmanı ışıksız çizildiği için gövde de biraz açıldı
const IVORY = 0xf7f2e6;
const IVORY_CSS = '#F7F2E6';

// Yüz çıkartması (decal) gövdenin düz ön alanını kaplar
const FACE_W = TILE_W - TILE_RADIUS * 2 - 0.0016;
const FACE_H = TILE_H - TILE_RADIUS * 2 - 0.0016;
const FACE_Z = TILE_D * 0.5 + 0.0003;

// Atlas: 1024 x 1280 tuval, 8 sütun x 7 satır, hücre 120 x 170 px
const ATLAS_W = 1024;
const ATLAS_H = 1280;
const CELL_W = 120;
const CELL_H = 170;
const ATLAS_COLS = 8;
const COLOR_ORDER = ['Sari', 'Mavi', 'Siyah', 'Kirmizi'];
export const CELL_SAHTE = 52;
export const CELL_STAR = 53;

// Doygun ve birbirinden net ayrışan rakam renkleri (yüz katmanı ton eşlemesiz çizilir, sRGB aynen görünür):
// sarı altın sarısı (turuncu değil), mavi net mavi, siyah gerçek koyu, kırmızı canlı.
const COLOR_HEX = {
  Sari: '#E2A900',
  Mavi: '#1452D9',
  Siyah: '#111114',
  Kirmizi: '#D41E26',
};
const COLOR_EDGE = {
  Sari: '#8F6400',
  Mavi: '#0B2F86',
  Siyah: '#000000',
  Kirmizi: '#7E0F13',
};

// Örnek başı renk tonları (InstancedMesh instanceColor; ışık/ölçek değişse de yeni nesne yok)
export const TINT_NORMAL = new THREE.Color(1, 1, 1);
export const TINT_OKEY = new THREE.Color(0.9, 1.0, 0.86);
export const TINT_SELECTED = new THREE.Color(1.0, 0.93, 0.74);
export const TINT_LEFT = new THREE.Color(0.86, 0.96, 1.0);
export const TINT_FACEDOWN = new THREE.Color(0.90, 0.87, 0.80);

let sharedTileGeo = null;
let sharedFrameGeo = null;
let sharedBadgeGeo = null;
let sharedHitGeo = null;
let atlasTex = null;
let faceAtlasMat = null;

const sharedMaterials = new Map();
const badgeMaterialCache = new Map();

// WebGL bağlamı geri yüklendiğinde taş/ıstaka/rozet önbelleklerindeki doku ve materyalleri işaretle
export function markCachedTexturesForRestore() {
  if (atlasTex) atlasTex.needsUpdate = true;
  if (faceAtlasMat) faceAtlasMat.needsUpdate = true;
  for (const mat of sharedMaterials.values()) {
    if (!mat) continue;
    if (mat.map) mat.map.needsUpdate = true;
    if (mat.bumpMap) mat.bumpMap.needsUpdate = true;
    mat.needsUpdate = true;
  }
  for (const mat of badgeMaterialCache.values()) {
    if (!mat) continue;
    if (mat.map) mat.map.needsUpdate = true;
    mat.needsUpdate = true;
  }
}

export function getTileGeometry() {
  if (!sharedTileGeo) {
    sharedTileGeo = new RoundedBoxGeometry(TILE_W, TILE_H, TILE_D, 2, TILE_RADIUS);
  }
  return sharedTileGeo;
}

export function getTileFrameGeometry() {
  if (!sharedFrameGeo) {
    const box = new THREE.BoxGeometry(TILE_W + 0.006, TILE_H + 0.006, TILE_D + 0.004);
    sharedFrameGeo = new THREE.EdgesGeometry(box);
    box.dispose();
  }
  return sharedFrameGeo;
}

export function getTileBadgeGeometry() {
  if (!sharedBadgeGeo) {
    sharedBadgeGeo = new THREE.PlaneGeometry(0.036, 0.019);
  }
  return sharedBadgeGeo;
}

export function getTileHitGeometry() {
  if (!sharedHitGeo) {
    // Dokunmatik için yüksekliği 1.3x genişletilmiş görünmez isabet kutusu (komşu sütunla çakışmaz)
    sharedHitGeo = new THREE.BoxGeometry(0.079, TILE_H * 1.3, TILE_D * 1.6);
  }
  return sharedHitGeo;
}

export function getTileMaterial(kind = 'body') {
  let mat = sharedMaterials.get(kind);
  if (mat) return mat;

  if (kind === 'body' || kind === 'back' || kind === 'okeyBody') {
    // Cilalı melamin/fildişi: hafif vernik parlaması için clearcoat
    mat = sharedMaterials.get('body');
    if (!mat) {
      mat = new THREE.MeshPhysicalMaterial({
        color: IVORY,
        roughness: 0.36,
        metalness: 0.0,
        clearcoat: 0.45,
        clearcoatRoughness: 0.28,
      });
      sharedMaterials.set('body', mat);
    }
  } else if (kind === 'stack') {
    mat = getTileMaterial('body');
  } else if (kind === 'rackWood') {
    const { map, bumpMap } = createWoodTextures();
    mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map,
      bumpMap,
      bumpScale: 0.35,
      roughness: 0.56,
      metalness: 0.0,
    });
  } else if (kind === 'invisible') {
    mat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
  } else {
    mat = getTileMaterial('body');
  }

  sharedMaterials.set(kind, mat);
  return mat;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawStar(ctx, cx, cy, spikes, outerR, innerR) {
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / spikes - Math.PI / 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function cellOrigin(cell) {
  return { x: (cell % ATLAS_COLS) * CELL_W, y: Math.floor(cell / ATLAS_COLS) * CELL_H };
}

// Hücre içeriği: renkli atlas (bump=false). bump=true dalı eski gri kabartma atlası içindir (UI-2'den beri kullanılmıyor).
// Kabartma atlasında zemin beyaz (yüksek), oyma çizimler koyu (alçak) => sayılar oyulmuş görünür.
function drawCell(ctx, cell, bump) {
  const { x, y } = cellOrigin(cell);
  const cx = x + CELL_W / 2;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, CELL_W, CELL_H);
  ctx.clip();

  if (!bump) {
    // Fildişi zemin: kenarda gövdeyle aynı ton, ortada hafif ılık parlaklık
    const g = ctx.createRadialGradient(cx, y + CELL_H * 0.42, 6, cx, y + CELL_H * 0.5, CELL_H * 0.62);
    g.addColorStop(0, '#FFFDF7');
    g.addColorStop(0.7, '#FBF8EF');
    g.addColorStop(1, IVORY_CSS);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, CELL_W, CELL_H);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  if (cell < 52) {
    const renk = COLOR_ORDER[Math.floor(cell / 13)];
    const sayi = (cell % 13) + 1;
    const col = bump ? '#3A3A3A' : COLOR_HEX[renk];
    const label = String(sayi);
    ctx.font = `bold ${sayi >= 10 ? 98 : 116}px Georgia, "Times New Roman", serif`;
    const baseY = y + 112;
    if (!bump) {
      // Oyma hissi: üst-sol iç kenarda koyu gölge, sonra asıl renk
      ctx.fillStyle = COLOR_EDGE[renk];
      ctx.fillText(label, cx - 1.4, baseY - 1.4, CELL_W - 6);
    }
    ctx.fillStyle = col;
    ctx.fillText(label, cx, baseY, CELL_W - 6);
    if (!bump) {
      // Kalın rakam: küçük boyutta (taş ~50 px) inceliklerin kaybolmaması için aynı renkte kontur
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = col;
      ctx.strokeText(label, cx, baseY, CELL_W - 6);
    }

    // Sayının altındaki küçük nokta
    ctx.beginPath();
    ctx.arc(cx, y + 143, 10, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
  } else if (cell === CELL_SAHTE) {
    // Sahte okey: yeşil halka içinde yıldız (yonca benzeri işaret)
    const green = bump ? '#3A3A3A' : '#2E7D32';
    ctx.beginPath();
    ctx.arc(cx, y + 80, 36, 0, Math.PI * 2);
    ctx.lineWidth = 8;
    ctx.strokeStyle = green;
    ctx.stroke();
    drawStar(ctx, cx, y + 81, 5, 24, 10);
    ctx.fillStyle = green;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, y + 140, 7, 0, Math.PI * 2);
    ctx.fill();
  } else if (cell === CELL_STAR) {
    // Okey işareti: noktanın yerine geçen altın yıldız (ayrı küçük örnek olarak çizilir)
    drawStar(ctx, cx, y + CELL_H * 0.53, 5, 54, 23);
    if (bump) {
      ctx.fillStyle = '#3A3A3A';
      ctx.fill();
    } else {
      ctx.fillStyle = '#E0A100';
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#8A5A00';
      ctx.stroke();
    }
  }
  ctx.restore();
}

function buildAtlases() {
  if (atlasTex) return;
  // UI-2: yüz katmanı ışıksız çizildiği için kabartma (bump) atlası artık üretilmez (1024x1280 tuval tasarrufu)
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = IVORY_CSS;
  ctx.fillRect(0, 0, ATLAS_W, ATLAS_H);
  for (let c = 0; c <= CELL_STAR; c++) drawCell(ctx, c, false);
  atlasTex = new THREE.CanvasTexture(canvas);
  atlasTex.colorSpace = THREE.SRGBColorSpace;
  atlasTex.anisotropy = 4;
}

// Atlas hücresinin UV başlangıcı (CanvasTexture flipY=true: tuvalin üstü v=1)
export function cellUv(cell, out) {
  const { x, y } = cellOrigin(cell);
  out[0] = x / ATLAS_W;
  out[1] = 1 - (y + CELL_H) / ATLAS_H;
  return out;
}

function getFaceAtlasMaterial() {
  if (faceAtlasMat) return faceAtlasMat;
  buildAtlases();
  const sx = (CELL_W / ATLAS_W).toFixed(6);
  const sy = (CELL_H / ATLAS_H).toFixed(6);
  // UI-2 (Plan #7): yüz ışıktan bağımsız (unlit) ve ton eşlemesiz: rakam renkleri masa lambası/ACES
  // altında kaymaz (sarı turuncuya, mavi siyaha dönmez). Örnek tonu (seçili/okey/sol) instanceColor ile çarpar.
  // MeshBasicMaterial, eski MeshPhysicalMaterial (clearcoat + bump) yüzünden daha ucuzdur; çizim çağrısı aynı.
  faceAtlasMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    map: atlasTex,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  // Örnek başı atlas hücresi: plane UV'si (0..1) hücre boyutuyla ölçeklenip aCell kadar kaydırılır
  faceAtlasMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCell;')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
#ifdef USE_MAP
  vMapUv = vMapUv * vec2(${sx}, ${sy}) + aCell;
#endif`
      );
  };
  faceAtlasMat.customProgramCacheKey = () => 'okey-face-atlas-v2-unlit';
  return faceAtlasMat;
}

// Taşın yüz bilgisi: atlas hücresi, okey yıldızı, ton
export function tileFaceInfo(ft, okey, rep = null) {
  const tas = ft ? ft.tas : null;
  const isSahte = tas === 'SahteOkey';
  const normal = tas && tas.Normal ? tas.Normal : null;
  const isOkey = Boolean(
    !isSahte && normal && okey && normal.renk === okey.renk && normal.sayi === okey.sayi
  );
  let cell = CELL_SAHTE;
  if (!isSahte) {
    const shown = isOkey && rep ? rep : normal;
    const ci = shown ? COLOR_ORDER.indexOf(shown.renk) : -1;
    const n = shown ? shown.sayi : 0;
    cell = ci >= 0 && n >= 1 && n <= 13 ? ci * 13 + (n - 1) : CELL_SAHTE;
  }
  return { cell, isOkey, isSahte, key: `${cell}:${isOkey ? 1 : 0}` };
}

function getBadgeMaterial(label, bgHex) {
  const key = `${label}|${bgHex}`;
  let mat = badgeMaterialCache.get(key);
  if (mat) return mat;

  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 48;
  const ctx = canvas.getContext('2d');

  drawRoundedRect(ctx, 2, 2, 92, 44, 10);
  ctx.fillStyle = bgHex;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 28px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, 48, 25);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  badgeMaterialCache.set(key, mat);
  return mat;
}

// Taş "vekili": yalnız dönüşüm + etkileşim çocukları taşıyan Object3D. Görünür gövde ve yüz
// createTileRenderer tarafından iki InstancedMesh ile çizilir (taş başına çizim çağrısı yok).
// opts.faceDown: yüzü gösterilmez (desteden çekilen bilinmeyen taş, rakibe uçan taş).
export function createTileMesh(ft, okey, opts = {}) {
  const { rep = null, interactive = false, faceDown = false } = opts;
  const proxy = new THREE.Object3D();
  const info = tileFaceInfo(ft, okey, rep);
  proxy.userData._tile = {
    cell: info.cell,
    star: info.isOkey,
    face: !faceDown,
    tint: info.isOkey ? TINT_OKEY : TINT_NORMAL,
    baseTint: info.isOkey ? TINT_OKEY : TINT_NORMAL,
  };
  proxy.userData._faceKey = info.key;

  if (interactive) {
    // Seçim / taslak / soldan alınan vurgusu için ince çerçeve
    const frameMat = new THREE.LineBasicMaterial({ color: 0xffd43b });
    const frame = new THREE.LineSegments(getTileFrameGeometry(), frameMat);
    frame.visible = false;
    proxy.add(frame);

    // G1..G6 veya SOL küçük köşe etiketi
    const badge = new THREE.Mesh(getTileBadgeGeometry(), getBadgeMaterial('G1', '#1f8a4c'));
    badge.position.set(-TILE_W * 0.26, TILE_H * 0.42, TILE_D * 0.5 + 0.002);
    badge.visible = false;
    proxy.add(badge);

    // Dokunmatik dostu 1.3x isabet kutusu: yalnız raycast içindir, çizilmez (visible=false)
    const hitBox = new THREE.Mesh(getTileHitGeometry(), getTileMaterial('invisible'));
    hitBox.position.set(0, 0, 0.005);
    hitBox.visible = false;
    proxy.add(hitBox);

    proxy.userData._frame = frame;
    proxy.userData._badge = badge;
    proxy.userData._hitBox = hitBox;
  }

  return proxy;
}

export function updateTileVisual(mesh, ft, okey, opts = {}) {
  const {
    rep = null,
    isSelected = false,
    isCiftPending = false,
    isLeftPending = false,
    isFaceDown = false,
  } = opts;
  const t = mesh.userData._tile;
  if (t) {
    const info = tileFaceInfo(ft, okey, rep);
    if (mesh.userData._faceKey !== info.key) {
      mesh.userData._faceKey = info.key;
      t.cell = info.cell;
      t.star = info.isOkey;
      t.baseTint = info.isOkey ? TINT_OKEY : TINT_NORMAL;
    }
    t.face = !isFaceDown;
    const base = isFaceDown ? TINT_FACEDOWN : t.baseTint;
    t.tint = isSelected || isCiftPending ? TINT_SELECTED : isLeftPending ? TINT_LEFT : base;
  }

  const frame = mesh.userData._frame;
  const badge = mesh.userData._badge;
  if (!frame || !badge) return;

  badge.position.z = isFaceDown ? -(TILE_D * 0.5 + 0.002) : TILE_D * 0.5 + 0.002;
  badge.rotation.y = isFaceDown ? Math.PI : 0;

  if (isCiftPending) {
    frame.visible = true;
    frame.material.color.setHex(0x1abc9c);
  } else if (isSelected) {
    frame.visible = true;
    frame.material.color.setHex(0xffd43b);
  } else if (isLeftPending) {
    frame.visible = true;
    frame.material.color.setHex(0x40d9ff);
  } else {
    frame.visible = false;
  }

  if (isCiftPending) {
    badge.material = getBadgeMaterial('ÇİFT', '#148c74');
    badge.visible = true;
  } else if (isLeftPending) {
    badge.material = getBadgeMaterial('SOL', '#1785a8');
    badge.visible = true;
  } else {
    badge.visible = false;
  }
}

// --- Taş Çizici: bütün taş vekilleri için 2 InstancedMesh (gövde + yüz) ---
const _tmpM = new THREE.Matrix4();
const _cellTmp = [0, 0];
const FACE_OFFSET = new THREE.Matrix4().makeTranslation(0, 0, FACE_Z);
// Okey yıldızı noktanın yerine: yüzün alt ortası, biraz önde, %30 ölçek
const STAR_OFFSET = new THREE.Matrix4()
  .makeTranslation(0, -FACE_H * (143 / CELL_H - 0.5) - 0.0002, FACE_Z + 0.0003)
  .multiply(new THREE.Matrix4().makeScale(0.3, 0.3, 1));

function isShownUnder(obj, root) {
  let o = obj;
  while (o) {
    if (!o.visible) return false;
    if (o === root) return true;
    o = o.parent;
  }
  return false;
}

export function createTileRenderer(scene, root, capacity = 180) {
  const bodies = new THREE.InstancedMesh(getTileGeometry(), getTileMaterial('body'), capacity);
  bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bodies.setColorAt(0, TINT_NORMAL);
  bodies.instanceColor.setUsage(THREE.DynamicDrawUsage);
  bodies.count = 0;
  bodies.frustumCulled = false;
  bodies.castShadow = true;
  bodies.receiveShadow = false;

  const faceCap = capacity + 8;
  const faceGeo = new THREE.PlaneGeometry(FACE_W, FACE_H);
  const cellArr = new Float32Array(faceCap * 2);
  const cellAttr = new THREE.InstancedBufferAttribute(cellArr, 2);
  cellAttr.setUsage(THREE.DynamicDrawUsage);
  faceGeo.setAttribute('aCell', cellAttr);
  const faces = new THREE.InstancedMesh(faceGeo, getFaceAtlasMaterial(), faceCap);
  faces.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  faces.setColorAt(0, TINT_NORMAL);
  faces.instanceColor.setUsage(THREE.DynamicDrawUsage);
  faces.count = 0;
  faces.frustumCulled = false;
  faces.castShadow = false;
  faces.receiveShadow = false;

  scene.add(bodies);
  scene.add(faces);

  const tracked = new Set();

  function track(proxy) {
    if (proxy && proxy.userData._tile) tracked.add(proxy);
    return proxy;
  }

  function untrack(proxy) {
    tracked.delete(proxy);
  }

  // Her karede (matrixWorld güncellendikten sonra) çağrılır; yeni nesne üretmez
  function sync() {
    if (!root.visible) {
      bodies.visible = false;
      faces.visible = false;
      return;
    }
    bodies.visible = true;
    faces.visible = true;
    let bi = 0;
    let fi = 0;
    for (const p of tracked) {
      if (bi >= capacity) break;
      if (!isShownUnder(p, root)) continue;
      const t = p.userData._tile;
      bodies.setMatrixAt(bi, p.matrixWorld);
      bodies.setColorAt(bi, t.tint);
      bi++;
      if (!t.face || fi >= faceCap) continue;
      _tmpM.multiplyMatrices(p.matrixWorld, FACE_OFFSET);
      faces.setMatrixAt(fi, _tmpM);
      faces.setColorAt(fi, t.tint);
      cellUv(t.cell, _cellTmp);
      cellArr[fi * 2] = _cellTmp[0];
      cellArr[fi * 2 + 1] = _cellTmp[1];
      fi++;
      if (t.star && fi < faceCap) {
        _tmpM.multiplyMatrices(p.matrixWorld, STAR_OFFSET);
        faces.setMatrixAt(fi, _tmpM);
        faces.setColorAt(fi, t.tint);
        cellUv(CELL_STAR, _cellTmp);
        cellArr[fi * 2] = _cellTmp[0];
        cellArr[fi * 2 + 1] = _cellTmp[1];
        fi++;
      }
    }
    bodies.count = bi;
    faces.count = fi;
    bodies.instanceMatrix.needsUpdate = true;
    bodies.instanceColor.needsUpdate = true;
    faces.instanceMatrix.needsUpdate = true;
    faces.instanceColor.needsUpdate = true;
    cellAttr.needsUpdate = true;
  }

  function setCastShadow(on) {
    bodies.castShadow = Boolean(on);
  }

  function dispose() {
    tracked.clear();
    scene.remove(bodies);
    scene.remove(faces);
    bodies.dispose();
    faces.dispose();
    faceGeo.dispose();
  }

  return { track, untrack, sync, setCastShadow, dispose, bodies, faces, stats: () => ({ tiles: bodies.count, faces: faces.count }) };
}

// --- Mini Tween / Hareket Sistemi (kütüphane yok) ---
export function easeOutCubic(k) {
  const u = 1 - k;
  return 1 - u * u * u;
}

export function easeInOutCubic(k) {
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
}

export function easeOutBack(k) {
  const c1 = 1.25;
  const c3 = c1 + 1;
  const u = k - 1;
  return 1 + c3 * u * u * u + c1 * u * u;
}

const EPS_POS = 1e-5;

// moveTo: hedef değişirse mevcut pozdan (tween ortasında bile) yeni tween başlar; ışınlanma yok.
// arc: yolun ortasında yerel +y yükselme (yay). rotEase: dönme eğrisi (easeOutBack => hafif oturma).
export function createMotionSystem() {
  const active = new Set();

  function rec(obj) {
    let mo = obj.userData._mo;
    if (!mo) {
      mo = {
        p0: new THREE.Vector3(),
        p1: new THREE.Vector3(),
        q0: new THREE.Quaternion(),
        q1: new THREE.Quaternion(),
        s0: new THREE.Vector3(1, 1, 1),
        s1: new THREE.Vector3(1, 1, 1),
        t: 0,
        dur: 0.14,
        delay: 0,
        arc: 0,
        ease: easeOutCubic,
        rotEase: easeOutCubic,
        onDone: null,
        active: false,
      };
      obj.userData._mo = mo;
    }
    return mo;
  }

  function sameTarget(mo, pos, quat, scale) {
    return (
      mo.p1.distanceToSquared(pos) < EPS_POS * EPS_POS &&
      Math.abs(mo.q1.dot(quat)) > 0.999999 &&
      Math.abs(mo.s1.x - scale) < 1e-5
    );
  }

  function atPose(obj, pos, quat, scale) {
    return (
      obj.position.distanceToSquared(pos) < EPS_POS * EPS_POS &&
      Math.abs(obj.quaternion.dot(quat)) > 0.999999 &&
      Math.abs(obj.scale.x - scale) < 1e-5
    );
  }

  function moveTo(obj, pos, quat, scale = 1, opts = {}) {
    const mo = rec(obj);
    const onDone = opts.onDone || null;
    if (mo.active && sameTarget(mo, pos, quat, scale)) {
      if (onDone && !mo.onDone) mo.onDone = onDone;
      return false;
    }
    if (!mo.active && atPose(obj, pos, quat, scale)) {
      if (onDone) onDone(obj);
      return false;
    }
    mo.p0.copy(obj.position);
    mo.q0.copy(obj.quaternion);
    mo.s0.copy(obj.scale);
    mo.p1.copy(pos);
    mo.q1.copy(quat);
    mo.s1.set(scale, scale, scale);
    mo.t = 0;
    mo.dur = Math.max(0.001, opts.dur ?? 0.14);
    mo.delay = Math.max(0, opts.delay ?? 0);
    mo.arc = opts.arc ?? 0;
    mo.ease = opts.ease || easeOutCubic;
    mo.rotEase = opts.rotEase || mo.ease;
    mo.onDone = onDone;
    mo.active = true;
    active.add(obj);
    return true;
  }

  function snap(obj, pos, quat, scale = 1) {
    stop(obj);
    obj.position.copy(pos);
    obj.quaternion.copy(quat);
    obj.scale.setScalar(scale);
  }

  function stop(obj) {
    const mo = obj.userData._mo;
    if (mo) {
      mo.active = false;
      mo.onDone = null;
    }
    active.delete(obj);
  }

  function isMoving(obj) {
    const mo = obj.userData._mo;
    return Boolean(mo && mo.active);
  }

  function update(dt) {
    if (active.size === 0) return false;
    const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    for (const obj of active) {
      const mo = obj.userData._mo;
      if (mo.delay > 0) {
        mo.delay -= step;
        if (mo.delay > 0) continue;
      }
      mo.t += step;
      const k = Math.min(1, mo.t / mo.dur);
      const e = mo.ease(k);
      obj.position.lerpVectors(mo.p0, mo.p1, e);
      if (mo.arc !== 0) obj.position.y += Math.sin(Math.PI * k) * mo.arc;
      obj.quaternion.slerpQuaternions(mo.q0, mo.q1, mo.rotEase(k));
      obj.scale.lerpVectors(mo.s0, mo.s1, e);
      if (k >= 1) {
        obj.position.copy(mo.p1);
        obj.quaternion.copy(mo.q1);
        obj.scale.copy(mo.s1);
        mo.active = false;
        active.delete(obj);
        const cb = mo.onDone;
        mo.onDone = null;
        if (cb) cb(obj);
      }
    }
    return true;
  }

  function clear() {
    for (const obj of active) {
      const mo = obj.userData._mo;
      if (mo) {
        mo.active = false;
        mo.onDone = null;
      }
    }
    active.clear();
  }

  return { moveTo, snap, stop, isMoving, update, clear, count: () => active.size };
}

// Nesneyi yeni ebeveynine, verilen dünya matrisindeki pozu koruyarak yerleştirir
const _invParent = new THREE.Matrix4();
const _localM = new THREE.Matrix4();
export function setPoseFromWorld(obj, worldMatrix) {
  const parent = obj.parent;
  if (!parent) {
    worldMatrix.decompose(obj.position, obj.quaternion, obj.scale);
    return obj;
  }
  parent.updateWorldMatrix(true, false);
  _invParent.copy(parent.matrixWorld).invert();
  _localM.multiplyMatrices(_invParent, worldMatrix);
  _localM.decompose(obj.position, obj.quaternion, obj.scale);
  return obj;
}

// --- Ahşap Istaka ---

// Prosedürel ceviz damarı (256x512, damar tuvalin dikey ekseni boyunca => ıstaka boyunca)
function createWoodTextures() {
  const w = 256;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const dark = [70, 38, 17];
  const mid = [118, 72, 36];
  const light = [158, 104, 58];
  let seed = 1337;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const colNoise = new Float32Array(w);
  for (let x = 0; x < w; x++) colNoise[x] = rnd();

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const warp = Math.sin(y * 0.019 + x * 0.011) * 5 + Math.sin(y * 0.0061 + 1.3) * 11;
      const xx = x + warp;
      const band = 0.5 + 0.5 * Math.sin(xx * 0.085 + Math.sin(xx * 0.021) * 1.7);
      const line = Math.pow(Math.abs(Math.sin(xx * 0.36)), 22);
      const fiber = (colNoise[x] - 0.5) * 0.10 + (rnd() - 0.5) * 0.05;
      let r;
      let g;
      let b;
      if (band < 0.5) {
        const k = band * 2;
        r = dark[0] + (mid[0] - dark[0]) * k;
        g = dark[1] + (mid[1] - dark[1]) * k;
        b = dark[2] + (mid[2] - dark[2]) * k;
      } else {
        const k = (band - 0.5) * 2;
        r = mid[0] + (light[0] - mid[0]) * k;
        g = mid[1] + (light[1] - mid[1]) * k;
        b = mid[2] + (light[2] - mid[2]) * k;
      }
      const f = (1 - line * 0.38) * (1 + fiber);
      const i = (y * w + x) * 4;
      d[i] = Math.max(0, Math.min(255, r * f));
      d[i + 1] = Math.max(0, Math.min(255, g * f));
      d[i + 2] = Math.max(0, Math.min(255, b * f));
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  // Yan duvar UV'leri metre cinsinden (ExtrudeGeometry): profil ~0.23 m, boy RACK_LEN
  map.repeat.set(2.2 * (RACK_LEN / 1.12), 0.85);
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(canvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2.2 * (RACK_LEN / 1.12), 0.85);
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}

let sharedRackGeo = null;

// İki basamaklı ıstaka profili (yerel z, y; ön = büyük z). Taş yuvaları slotPos ile birebir uyumlu:
// alt sıra tabanı y=0.030 (z≈0.84), üst sıra tabanı y=0.064 (z≈0.72), arka duvar 12° geriye yatık.
function getRackGeometry() {
  if (sharedRackGeo) return sharedRackGeo;
  const P = [
    [0.665, 0.0],
    [0.898, 0.0],
    [0.898, 0.040],
    [0.884, 0.045],
    [0.876, 0.030],
    [0.800, 0.030],
    [0.792, 0.066],
    [0.770, 0.066],
    [0.767, 0.078],
    [0.757, 0.078],
    [0.753, 0.064],
    [0.712, 0.064],
    [0.698, 0.130],
    [0.684, 0.134],
    [0.669, 0.128],
  ];
  const shape = new THREE.Shape();
  shape.moveTo(P[0][0], P[0][1]);
  for (let i = 1; i < P.length; i++) shape.lineTo(P[i][0], P[i][1]);
  shape.closePath();
  const len = RACK_LEN;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: len,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.0028,
    bevelOffset: -0.0028,
    bevelSegments: 2,
    curveSegments: 1,
  });
  // Ekstrüzyon ekseni (z) -> x; profil x -> z
  geo.translate(0, 0, -len / 2);
  geo.rotateY(-Math.PI / 2);
  geo.computeBoundingSphere();
  sharedRackGeo = geo;
  return geo;
}

// İki basamaklı ahşap ıstaka (model alt sıra z=0.84 / üst 0.72 ile çizilir, grup RACK_FRONT_Z'ye kaydırılır)
export function createRackMesh() {
  const group = new THREE.Group();
  group.position.z = RACK_MODEL_SHIFT_Z;
  const body = new THREE.Mesh(getRackGeometry(), getTileMaterial('rackWood'));
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);
  return group;
}
