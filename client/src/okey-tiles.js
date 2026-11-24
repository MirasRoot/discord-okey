import * as THREE from 'three';
import { OKEY_TABLE, SEATS } from './constants.js';

// Masa ve taş boyut sabitleri (SPEC-M3-masa.md bölüm b)
export const TABLE_Y = 0.88;
export const TILE_W = 0.074;
export const TILE_H = 0.100;
export const TILE_D = 0.026;

export const RACK_ROWS = 2;
export const RACK_COLS = 13;
export const RACK_SIZE = RACK_ROWS * RACK_COLS;
export const RACK_PITCH = 0.080;
export const RACK_TOP_Y = 0.030;
export const RACK_CENTER_Z = 0.78;
export const RACK_TILT_X = -12 * (Math.PI / 180);

// Atık yığını yerel konumu:
// Not: world.rs / constants.js'teki SEATS [0..3] haritada saat yönünde (K->D->G->B),
// okey-kural sırası ise 0->1->2->3 (sagdaki = +1, soldaki = +3). Bu nedenle her oyuncunun
// kendi atığını (-0.62, 0, 0.55)'e koymak, atığı doğrudan atan (s) ile alan ((s+1)%4)
// arasına yerleştirir; iki etkileşimli yığın da ıstakanın iki ucunda olur.
export const DISCARD_X = -0.62;
export const DISCARD_Z = 0.55;

export const DECK_POS = { x: 0.18, y: 0, z: 0 };
export const GOSTERGE_POS = { x: -0.16, y: 0, z: 0 };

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

const COLOR_HEX = {
  Sari: '#D69800',
  Mavi: '#1F5FBF',
  Siyah: '#1E1E22',
  Kirmizi: '#C62828',
};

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
  const x = (col - 6) * RACK_PITCH;
  const z = 0.84 - row * 0.12;
  const y = RACK_TOP_Y + TILE_H * 0.5 + row * 0.035;
  return outVec.set(x, y, z);
}

export function seatLocalToWorld(seatIndex, lx, ly, lz, outVec = new THREE.Vector3()) {
  const theta = seatGroupRotationY(seatIndex);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const wx = OKEY_TABLE.x + lx * cos + lz * sin;
  const wy = TABLE_Y + ly;
  const wz = OKEY_TABLE.z - lx * sin + lz * cos;
  return outVec.set(wx, wy, wz);
}

// Oturunca kamera pozu (SPEC-M3-masa.md bölüm b):
// seatGroup yerelinde pos=(0, 1.48 - TABLE_Y, 1.62), lookAt=(0, 0, 0.15)
export function getSeatedCameraPose(seatIndex, outPos = new THREE.Vector3(), outLook = new THREE.Vector3()) {
  seatLocalToWorld(seatIndex, 0, 1.48 - TABLE_Y, 1.62, outPos);
  seatLocalToWorld(seatIndex, 0, 0, 0.15, outLook);
  return { pos: outPos, look: outLook };
}

// --- Paylaşılan Geometri, Materyal ve Yüz Dokusu Önbellekleri ---

let sharedTileGeo = null;
let sharedFrameGeo = null;
let sharedBadgeGeo = null;
let sharedHitGeo = null;

const sharedMaterials = new Map();
const faceTextureCache = new Map();
const faceMaterialCache = new Map();
const badgeMaterialCache = new Map();

export function getTileGeometry() {
  if (!sharedTileGeo) {
    sharedTileGeo = new THREE.BoxGeometry(TILE_W, TILE_H, TILE_D);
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

  if (kind === 'back') {
    mat = new THREE.MeshStandardMaterial({ color: 0xe6dbbe, roughness: 0.48, metalness: 0.0 });
  } else if (kind === 'okeyBody') {
    mat = new THREE.MeshStandardMaterial({
      color: 0xf7efcf,
      emissive: 0x2e7d32,
      emissiveIntensity: 0.12,
      roughness: 0.38,
      metalness: 0.0,
    });
  } else if (kind === 'stack') {
    mat = new THREE.MeshStandardMaterial({ color: 0xdfd3b4, roughness: 0.55, metalness: 0.0 });
  } else if (kind === 'rackWood') {
    mat = new THREE.MeshStandardMaterial({ color: 0x7a4b25, roughness: 0.68, metalness: 0.0 });
  } else if (kind === 'rackWoodDark') {
    mat = new THREE.MeshStandardMaterial({ color: 0x5c3618, roughness: 0.75, metalness: 0.0 });
  } else if (kind === 'invisible') {
    mat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
  } else {
    mat = new THREE.MeshStandardMaterial({ color: 0xf3ead3, roughness: 0.40, metalness: 0.0 });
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

export function getFaceTexture(renk, sayi, opts = {}) {
  const { isOkey = false, isSahte = false, rep = null } = opts;
  const key = isSahte
    ? `SAHTE:${renk || 'none'}:${sayi || 0}`
    : isOkey
      ? `OKEY:${renk || 'none'}:${sayi || 0}:${rep ? `${rep.renk}:${rep.sayi}` : ''}`
      : `N:${renk || 'Siyah'}:${sayi || 0}`;

  const cached = faceTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');

  // Fildişi zemin + ince çerçeve
  ctx.fillStyle = isOkey ? '#FFF6D4' : isSahte ? '#EFE6D2' : '#F3EAD3';
  ctx.fillRect(0, 0, 128, 160);

  drawRoundedRect(ctx, 5, 5, 118, 150, 12);
  ctx.lineWidth = isOkey ? 5 : 3;
  ctx.strokeStyle = isOkey ? '#2E7D32' : '#C9B58C';
  ctx.stroke();

  const mainColor = COLOR_HEX[renk] || '#1E1E22';

  if (isSahte) {
    // Sahte okey: yeşil halka + yıldız + altta temsil ettiği okey sayısı
    ctx.beginPath();
    ctx.arc(64, 68, 34, 0, Math.PI * 2);
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#2E7D32';
    ctx.stroke();

    drawStar(ctx, 64, 68, 5, 22, 10);
    ctx.fillStyle = '#2E7D32';
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 30px Georgia, serif';
    ctx.fillStyle = mainColor;
    ctx.fillText(sayi ? String(sayi) : 'S', 64, 128);
  } else if (isOkey) {
    // Gerçek okey: sayı (veya masa dizisinde temsil ettiği sayı) + yıldız + OKEY etiketi
    const dispColor = rep ? (COLOR_HEX[rep.renk] || mainColor) : mainColor;
    const dispNum = rep ? String(rep.sayi) : String(sayi || '★');

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 74px Georgia, serif';
    ctx.fillStyle = dispColor;
    ctx.fillText(dispNum, 64, 72);

    // Sağ üst köşede yıldız
    drawStar(ctx, 102, 26, 5, 13, 6);
    ctx.fillStyle = '#D48800';
    ctx.fill();

    // Altta yeşil OKEY etiketi
    ctx.font = '800 18px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#2E7D32';
    ctx.fillText('★ OKEY', 64, 132);
  } else {
    // Normal taş: büyük okunur sayı + aynı renkte alt nokta
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 78px Georgia, serif';
    ctx.fillStyle = mainColor;
    ctx.fillText(String(sayi || ''), 64, 70);

    ctx.beginPath();
    ctx.arc(64, 126, 10, 0, Math.PI * 2);
    ctx.fillStyle = mainColor;
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  faceTextureCache.set(key, tex);
  return tex;
}

export function getFaceMaterial(ft, okey, rep = null) {
  const tas = ft ? ft.tas : null;
  const isSahte = tas === 'SahteOkey';
  const normal = tas && tas.Normal ? tas.Normal : null;
  const isOkey = Boolean(
    !isSahte && normal && okey && normal.renk === okey.renk && normal.sayi === okey.sayi
  );

  const renk = isSahte ? (okey ? okey.renk : 'Siyah') : (normal ? normal.renk : 'Siyah');
  const sayi = isSahte ? (okey ? okey.sayi : 0) : (normal ? normal.sayi : 0);

  const key = isSahte
    ? `SAHTE:${renk}:${sayi}`
    : isOkey
      ? `OKEY:${renk}:${sayi}:${rep ? `${rep.renk}:${rep.sayi}` : ''}`
      : `N:${renk}:${sayi}`;

  let mat = faceMaterialCache.get(key);
  if (!mat) {
    const tex = getFaceTexture(renk, sayi, { isOkey, isSahte, rep });
    mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.38,
      metalness: 0.0,
      emissive: isOkey ? new THREE.Color(0x2e7d32) : new THREE.Color(0x000000),
      emissiveIntensity: isOkey ? 0.08 : 0,
    });
    faceMaterialCache.set(key, mat);
  }
  return { mat, isOkey, key };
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

export function createTileMesh(ft, okey, opts = {}) {
  const { rep = null, interactive = false } = opts;
  const { mat: faceMat, isOkey, key } = getFaceMaterial(ft, okey, rep);
  const bodyMat = getTileMaterial(isOkey ? 'okeyBody' : 'body');
  const backMat = getTileMaterial('back');

  // BoxGeometry yüz sırası: [+X, -X, +Y, -Y, +Z (ön yüz), -Z (arka yüz)]
  const mesh = new THREE.Mesh(getTileGeometry(), [
    bodyMat,
    bodyMat,
    bodyMat,
    bodyMat,
    faceMat,
    backMat,
  ]);
  mesh.userData._faceKey = key;

  if (interactive) {
    // Seçim / taslak / soldan alınan vurgusu için ince çerçeve
    const frameMat = new THREE.LineBasicMaterial({ color: 0xffd43b });
    const frame = new THREE.LineSegments(getTileFrameGeometry(), frameMat);
    frame.visible = false;
    mesh.add(frame);

    // G1..G6 veya SOL küçük köşe etiketi
    const badge = new THREE.Mesh(getTileBadgeGeometry(), getBadgeMaterial('G1', '#1f8a4c'));
    badge.position.set(-TILE_W * 0.26, TILE_H * 0.42, TILE_D * 0.5 + 0.002);
    badge.visible = false;
    mesh.add(badge);

    // Dokunmatik dostu 1.3x görünmez isabet kutusu
    const hitBox = new THREE.Mesh(getTileHitGeometry(), getTileMaterial('invisible'));
    hitBox.position.set(0, 0, 0.005);
    mesh.add(hitBox);

    mesh.userData._frame = frame;
    mesh.userData._badge = badge;
    mesh.userData._hitBox = hitBox;
  }

  return mesh;
}

export function updateTileVisual(mesh, ft, okey, opts = {}) {
  const { rep = null, isSelected = false, draftIndex = -1, isLeftPending = false } = opts;
  const { mat: faceMat, isOkey, key } = getFaceMaterial(ft, okey, rep);

  if (mesh.userData._faceKey !== key) {
    const bodyMat = getTileMaterial(isOkey ? 'okeyBody' : 'body');
    const backMat = getTileMaterial('back');
    mesh.material = [bodyMat, bodyMat, bodyMat, bodyMat, faceMat, backMat];
    mesh.userData._faceKey = key;
  }

  const frame = mesh.userData._frame;
  const badge = mesh.userData._badge;
  if (!frame || !badge) return;

  if (isSelected) {
    frame.visible = true;
    frame.material.color.setHex(0xffd43b);
  } else if (draftIndex >= 0) {
    frame.visible = true;
    frame.material.color.setHex(DRAFT_COLORS[draftIndex % DRAFT_COLORS.length]);
  } else if (isLeftPending) {
    frame.visible = true;
    frame.material.color.setHex(0x40d9ff);
  } else {
    frame.visible = false;
  }

  if (draftIndex >= 0) {
    const label = `G${draftIndex + 1}`;
    const hex = DRAFT_HEX[draftIndex % DRAFT_HEX.length];
    badge.material = getBadgeMaterial(label, hex);
    badge.visible = true;
  } else if (isLeftPending) {
    badge.material = getBadgeMaterial('SOL', '#1785a8');
    badge.visible = true;
  } else {
    badge.visible = false;
  }
}

// İki basamaklı ahşap ıstaka (alt sıra z=0.84, üst sıra z=0.72 +0.035 y)
export function createRackMesh() {
  const group = new THREE.Group();
  const woodMat = getTileMaterial('rackWood');
  const darkMat = getTileMaterial('rackWoodDark');

  // Alt basamak (z=0.84)
  const lowerShelf = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.030, 0.11), woodMat);
  lowerShelf.position.set(0, 0.015, 0.84);
  group.add(lowerShelf);

  // Üst basamak (z=0.72)
  const upperShelf = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.065, 0.11), woodMat);
  upperShelf.position.set(0, 0.0325, 0.72);
  group.add(upperShelf);

  // Ön dudak ve orta ayırıcı çıta (taşların kaymasını engeller görünüm)
  const frontLip = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.020, 0.014), darkMat);
  frontLip.position.set(0, 0.036, 0.892);
  group.add(frontLip);

  const midLip = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.016, 0.012), darkMat);
  midLip.position.set(0, 0.068, 0.775);
  group.add(midLip);

  // Arka sırtlık
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.105, 0.016), darkMat);
  backWall.position.set(0, 0.0525, 0.662);
  group.add(backWall);

  return group;
}
