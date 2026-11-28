import * as THREE from 'three';
import { OKEY_TABLE } from './constants.js';
import {
  DECK_POS,
  DISCARD_X,
  DISCARD_Z,
  GOSTERGE_POS,
  PILE_SCALE,
  PILE_TOP_TILT,
  RACK_COLS,
  RACK_FRONT_Z,
  RACK_HALF_W,
  RACK_SIZE,
  RACK_TILT_X,
  TABLE_HALF,
  TABLE_Y,
  TILE_D,
  TILE_H,
  TILE_W,
  createMotionSystem,
  createRackMesh,
  createTileMesh,
  createTileRenderer,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  getTileGeometry,
  getTileMaterial,
  seatGroupRotationY,
  setPoseFromWorld,
  slotPos,
  updateTileVisual,
} from './okey-tiles.js';
import { installSoundUnlock, playOkeySound } from './okey-sound.js';

const MAX_DISCARD_UNDERSTACK = 12;
// Atık yığınında gerçek kalınlıkta en çok bu kadar alt taş görünür (üstteki açık taş hariç)
const MAX_UNDER_VISIBLE = 2;
// Hareket süreleri (sn) — SPEC (e)
const T_SLOT = 0.14;
const T_SELECT = 0.09;
const T_DRAW = 0.32;
const T_DISCARD = 0.28;
const T_MELD = 0.2;
const T_MELD_STAGGER = 0.04;
const LIFT_SELECTED = 0.04;
const LIFT_HOVER = 0.011;
// Bırakılan taş sunucu yanıtını bu kadar bekler (sonra yuvasına döner)
const DROP_HOLD_MS = 700;
// Ortalama kare süresi bu eşiği PERF_WINDOW sn aşarsa masa gölgeleri kapanır
const PERF_BAD_DT = 1 / 32;
const PERF_WINDOW = 4;
const DECK_LAYERS_PER_COLUMN = 6;
const MAX_DECK_STACK = DECK_LAYERS_PER_COLUMN * 2;
const GOSTERGE_SCALE = 2.0;
// Gösterge izleyene doğru eğik durur (düz yatan taş uzaktan basık görünür)
const GOSTERGE_TILT = 34 * (Math.PI / 180);
const DRAG_THRESHOLD_PX = 6;
const LAMP_INTENSITY = 2.4;

// Her karede yeni nesne üretmemek için paylaşılan çalışma değişkenleri
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(TABLE_Y + 0.065));
const _hitPoint = new THREE.Vector3();
const _localPoint = new THREE.Vector3();
const _slotVec = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3(1, 1, 1);
const _tPos = new THREE.Vector3();
const _tQuat = new THREE.Quaternion();
const _tEuler = new THREE.Euler();
const _poseM = new THREE.Matrix4();
const _oPos = new THREE.Vector3();
const _poseQ = new THREE.Quaternion();
const Q_RACK = new THREE.Quaternion().setFromEuler(new THREE.Euler(RACK_TILT_X, 0, 0));
const Q_Y_PI = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0));
const Q_FACE_DOWN = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
const V_ONE = new THREE.Vector3(1, 1, 1);
const V_UP = new THREE.Vector3(0, 1, 0);
const _pileViewQ = new THREE.Quaternion();
const _plateV = new THREE.Vector3();
// Atık üst taşının merkez yüksekliği (ölçek 1): PILE_TOP_TILT kadar kalkık taşın alt kenarı yığına değer
const PILE_TOP_LIFT = TILE_H * 0.5 * Math.sin(PILE_TOP_TILT) + TILE_D * 0.5 * Math.cos(PILE_TOP_TILT);
// Masada otururken rakip isim plakaları: rakibin ıstakasının arkasında masa kenarında küçük plaka,
// ekran kenarına ve üst durum levhasının altına kıstırılır (eski konum baş üstü, yan koltukta ekran dışı)
const PLATE_STAND_Y = 0.86;
const PLATE_STAND_Z = TABLE_HALF + 0.6;
const PLATE_SEATED_Y = 0.24;
const PLATE_SEATED_Z = TABLE_HALF + 0.04;
const PLATE_ASPECT = 112 / 512;

// --- Açılmış diziler (izleyen çerçevesi) ---
// Taşlar yüzü yukarı, üstü masa merkezine, izleyene doğru MELD_TILT kadar kalkık (okunurluk).
// UI-2 (Plan #1): 30 -> 36 derece; alçalan masa kamerasında karşı/yan diziler daha okunur
const MELD_TILT = 36 * (Math.PI / 180);
const MELD_ROT_X = -Math.PI / 2 + MELD_TILT;
const Q_MELD = new THREE.Quaternion().setFromEuler(new THREE.Euler(MELD_ROT_X, 0, 0));
const Q_GOSTERGE = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2 + GOSTERGE_TILT, 0, 0));
// Eğik taşın masadaki izdüşüm derinliği ve merkez yüksekliği (ölçek 1)
const MELD_FOOT_D = TILE_H * Math.cos(MELD_TILT) + TILE_D * Math.sin(MELD_TILT);
const MELD_LIFT = TILE_H * 0.5 * Math.sin(MELD_TILT) + TILE_D * 0.5 * Math.cos(MELD_TILT);
const GOSTERGE_LIFT = TILE_H * 0.5 * Math.sin(GOSTERGE_TILT) + TILE_D * 0.5 * Math.cos(GOSTERGE_TILT);
// Bölge sığmazsa sırayla denenen taş ölçekleri
export const MELD_SCALES = [1.15, 1.0, 0.88, 0.78, 0.68, 0.6, 0.52];

// İzleyen çerçevesinde (x sağ, +z izleyene doğru) bölgeler; rel = (sahip - perspectiveSeat + 4) % 4.
// Tüm kenarlar TABLE_HALF'tan türetilir: deste/gösterge (|x| < 0.30, |z| < 0.24 + etiket),
// ıstakalar (|x|,|z| > TABLE_HALF - 0.43) ve köşe atık yığınları (±(TABLE_HALF - 0.58)) dışarıda kalır.
export function buildMeldZones(tableHalf = TABLE_HALF) {
  const outerMain = Math.max(0.5, tableHalf - 0.5);
  const innerFront = Math.min(0.3, outerMain - 0.22);
  const innerBack = Math.min(0.36, outerMain - 0.22);
  const mainW = Math.max(0.56, (tableHalf - 0.82) * 2);

  const sideOuterX = Math.max(0.55, tableHalf - 0.43);
  const sideInnerX = Math.min(0.43, sideOuterX - 0.2);
  const sideW = sideOuterX - sideInnerX;
  const sideX = (sideInnerX + sideOuterX) * 0.5;
  const sidePileLim = Math.max(0.2, tableHalf - 0.8);
  const sideMinZ = Math.max(-(innerBack - 0.02), -sidePileLim);
  const sideMaxZ = Math.min(innerFront - 0.02, sidePileLim);
  const sideZ = (sideMinZ + sideMaxZ) * 0.5;
  const sideD = Math.max(0.2, sideMaxZ - sideMinZ);

  return [
    { x: 0, z: innerFront, w: mainW, d: outerMain - innerFront, dir: 1 },
    { x: sideX, z: sideZ, w: sideW, d: sideD, dir: 0 },
    { x: 0, z: -innerBack, w: mainW, d: outerMain - innerBack, dir: -1 },
    { x: -sideX, z: sideZ, w: sideW, d: sideD, dir: 0 },
  ];
}
export const MELD_ZONES = buildMeldZones(TABLE_HALF);

function packMeldRows(counts, pitch, gap, maxW) {
  const rows = [];
  let curRow = [];
  let curW = 0;
  for (let i = 0; i < counts.length; i++) {
    const count = Math.max(1, counts[i] || 0);
    const w = count * pitch;
    const extra = curRow.length > 0 ? gap : 0;
    if (curRow.length > 0 && curW + extra + w > maxW) {
      rows.push({ items: curRow, width: curW });
      curRow = [{ index: i, count, w }];
      curW = w;
    } else {
      curRow.push({ index: i, count, w });
      curW += extra + w;
    }
  }
  if (curRow.length > 0) rows.push({ items: curRow, width: curW });
  return rows;
}

// Saf bölge yerleşim hesabı: taş ölçeği, satır dizilimi ve Q_MELD ile döndürülmüş çakışmasız isabet kutuları.
// En küçük ölçekte de sığmazsa bölge (zone.w, zone.d) içine orantılı sıkıştırır.
export function computeZoneMeldLayout(zoneOrRel, tileCounts) {
  if (!Array.isArray(tileCounts) || tileCounts.length === 0) return null;
  const zone = typeof zoneOrRel === 'number' ? MELD_ZONES[zoneOrRel] : zoneOrRel;
  if (!zone) return null;

  let tileScale = 1;
  let pitch = 0;
  let gap = 0;
  let rowStep = 0;
  let rows = null;
  let widest = 0;
  let totalD = 0;
  for (let si = 0; si < MELD_SCALES.length; si++) {
    const s = MELD_SCALES[si];
    tileScale = s;
    pitch = (TILE_W + 0.005) * s;
    gap = 0.03 * s;
    rowStep = (MELD_FOOT_D + 0.03) * s;
    rows = packMeldRows(tileCounts, pitch, gap, zone.w);
    widest = 0;
    for (let i = 0; i < rows.length; i++) widest = Math.max(widest, rows[i].width);
    totalD = (rows.length - 1) * rowStep + MELD_FOOT_D * s;
    if (widest <= zone.w && totalD <= zone.d) break;
  }

  // En küçük ölçekte de sığmazsa bölge içine sıkıştır
  if (widest > zone.w || totalD > zone.d) {
    const fitW = widest > zone.w ? zone.w / widest : 1;
    const fitD = totalD > zone.d ? zone.d / totalD : 1;
    const fit = Math.min(fitW, fitD);
    tileScale *= fit;
    pitch = (TILE_W + 0.005) * tileScale;
    gap = 0.03 * tileScale;
    rowStep = (MELD_FOOT_D + 0.03) * tileScale;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      let rw = 0;
      for (let mi = 0; mi < row.items.length; mi++) {
        const it = row.items[mi];
        it.w = it.count * pitch;
        rw += (mi > 0 ? gap : 0) + it.w;
      }
      row.width = rw;
    }
    totalD = (rows.length - 1) * rowStep + MELD_FOOT_D * tileScale;
  }

  const footD = MELD_FOOT_D * tileScale;
  const rowGap = Math.max(0, rowStep - footD);
  const trayPadW = Math.min(0.016, gap * 0.8);
  const trayPadD = Math.min(0.014, rowGap * 0.8);
  const trayDepth = footD + trayPadD;
  const tileY = MELD_LIFT * tileScale + 0.003;

  // İsabet kutusu: taş profiline göre Q_MELD ile döner (X: genişlik, Y: TILE_H·s + derinlik payı,
  // Z: TILE_D·s + birkaç mm). Paylar komşu/satır aralığının kesin altında tutulur; kutular çakışmaz.
  const hitPadW = Math.min(0.024, gap * 0.9);
  const hitPadD = Math.min(0.016, rowGap * 0.9);
  const hitPadT = Math.min(0.004, 0.01 * tileScale);
  const hitL = TILE_H * tileScale + hitPadD;
  const hitT = TILE_D * tileScale + hitPadT;

  let firstZ;
  let stepZ;
  if (zone.dir === 0) {
    firstZ = zone.z - (totalD - footD) * 0.5;
    stepZ = rowStep;
  } else {
    firstZ = zone.z + zone.dir * footD * 0.5;
    stepZ = zone.dir * rowStep;
  }

  const items = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const z = firstZ + r * stepZ;
    let cursorX = zone.x - row.width * 0.5;
    for (let mi = 0; mi < row.items.length; mi++) {
      const { index, count, w } = row.items[mi];
      const centerX = cursorX + w * 0.5;
      items.push({
        meldIndex: index,
        row: r,
        col: mi,
        count,
        w,
        cursorX,
        centerX,
        z,
        hitBox: {
          cx: centerX,
          cy: tileY,
          cz: z,
          sx: w + hitPadW,
          sy: hitL,
          sz: hitT,
          rotX: MELD_ROT_X,
        },
      });
      cursorX += w + gap;
    }
  }

  return {
    zone,
    tileScale,
    pitch,
    gap,
    rowStep,
    footD,
    totalD,
    tileY,
    trayPadW,
    trayDepth,
    hitPadW,
    hitPadD,
    hitPadT,
    rowsCount: rows.length,
    items,
  };
}

// Taş kimliğinden sabit küçük sapma (yığına düşen taş hep aynı açıyla durur, titreme yok)
function idJitter(id, salt) {
  const x = Math.sin((Number(id) + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

// Sabit deterministik atık yığını sapmaları (titreme yok)
const UNDERSTACK_OFFSETS = Array.from({ length: MAX_DISCARD_UNDERSTACK }, (_, i) => ({
  dx: Math.sin(i * 2.3) * 0.004,
  dz: Math.cos(i * 1.9) * 0.004,
  ry: Math.sin(i * 3.1) * 0.09,
}));

// Küçük isim plakası (oyuncunun başı üstünde): "Ad · N" tek satır, ahşap zemin, pirinç kenar.
// Sıradaki oyuncu ince pirinç çerçeve + çini mavisi nokta; taş sayısı soluk ve küçük.
function drawSeatNameplate(canvas, ctx, seat) {
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (!seat || !seat.occupied) return;

  const isAdminRemoved = Boolean(seat.adminKaldirdi);
  const isDisconnected = Boolean(seat.dusmus);
  const teamTag = seat.team ? ` (${seat.team})` : '';
  const dealerTag = seat.isDealer ? ' ·D' : '';
  const name = `${seat.isMine ? `${seat.name} (Sen)` : seat.name}${teamTag}${dealerTag}`;
  const openTag = seat.openType === 'Cift' ? ' · çift' : seat.openType === 'SeriVeyaPer' ? ' · açtı' : '';
  const stateTag = isAdminRemoved ? ' · bekleniyor' : isDisconnected ? ' · koptu' : seat.away ? ' · uzakta' : '';
  const meta = `${seat.handCount}${openTag}${stateTag}`;

  const nameFont = '600 40px "Palatino Linotype", "Book Antiqua", Georgia, serif';
  const metaFont = '600 30px "Segoe UI", system-ui, sans-serif';
  ctx.font = nameFont;
  const dotW = seat.isTurn ? 26 : 0;
  const maxNameW = w - 150 - dotW;
  const nameW = Math.min(ctx.measureText(name).width, maxNameW);
  ctx.font = metaFont;
  const metaW = ctx.measureText(meta).width;
  const gap = 16;
  const padX = 22;
  const pillW = Math.min(w - 8, padX * 2 + dotW + nameW + gap + metaW);
  const pillH = h - 16;
  const x = (w - pillW) / 2;
  const y = 8;
  const r = pillH / 2;

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + pillW - r, y);
  ctx.arc(x + pillW - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(x + r, y + pillH);
  ctx.arc(x + r, y + r, r, Math.PI / 2, (3 * Math.PI) / 2);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, y, 0, y + pillH);
  if (isDisconnected) {
    grad.addColorStop(0, 'rgba(120, 34, 26, 0.88)');
    grad.addColorStop(1, 'rgba(74, 18, 14, 0.88)');
  } else {
    grad.addColorStop(0, 'rgba(66, 42, 24, 0.86)');
    grad.addColorStop(1, 'rgba(34, 20, 11, 0.86)');
  }
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = seat.isTurn ? 4 : 2;
  ctx.strokeStyle = isDisconnected
    ? '#e79a84'
    : seat.isTurn
      ? '#f0d78c'
      : 'rgba(201, 162, 74, 0.55)';
  ctx.stroke();

  let cx = x + padX;
  const cy = y + pillH / 2 + 1;
  if (seat.isTurn) {
    ctx.beginPath();
    ctx.arc(cx + 8, cy, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#5fb3e6';
    ctx.fill();
    cx += dotW;
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = nameFont;
  ctx.fillStyle = seat.away && !isDisconnected ? '#d8c4a0' : '#fbf1dc';
  ctx.fillText(name, cx, cy, nameW);
  cx += nameW + gap;

  ctx.font = metaFont;
  ctx.fillStyle = isDisconnected ? '#ffc8b8' : 'rgba(216, 196, 160, 0.85)';
  ctx.fillText(meta, cx, cy);
}

function drawDeckCountSprite(canvas, ctx, count, canDraw) {
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const x = 6;
  const y = 6;
  const rw = w - 12;
  const rh = h - 12;
  const r = 16;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + rw - r, y);
  ctx.quadraticCurveTo(x + rw, y, x + rw, y + r);
  ctx.lineTo(x + rw, y + rh - r);
  ctx.quadraticCurveTo(x + rw, y + rh, x + rw - r, y + rh);
  ctx.lineTo(x + r, y + rh);
  ctx.quadraticCurveTo(x, y + rh, x, y + rh - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();

  ctx.fillStyle = canDraw ? 'rgba(176, 118, 14, 0.92)' : 'rgba(20, 42, 28, 0.82)';
  ctx.fill();
  ctx.lineWidth = canDraw ? 4 : 2;
  ctx.strokeStyle = canDraw ? '#ffe066' : 'rgba(200, 235, 205, 0.45)';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 30px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#fff9eb';
  ctx.fillText(String(count), w * 0.5, h * 0.52);
}

function createDiscardZoneTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);

  ctx.fillStyle = 'rgba(240, 215, 140, 0.08)';
  ctx.fillRect(10, 10, 108, 108);

  ctx.strokeStyle = 'rgba(240, 215, 140, 0.85)';
  ctx.lineWidth = 3;
  ctx.setLineDash([9, 7]);
  ctx.strokeRect(10, 10, 108, 108);

  ctx.setLineDash([]);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 20px "Palatino Linotype", Georgia, serif';
  ctx.fillStyle = 'rgba(251, 241, 220, 0.7)';
  ctx.fillText('AT', 64, 65);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Dizi öğesi {ft, rep} olmalı; çıplak FizikselTas ({id, tas}) gelirse de çizilebilsin.
function normalizeMeldItem(item) {
  if (!item) return { ft: null, rep: null };
  if (item.ft) return { ft: item.ft, rep: item.rep || null };
  if (item.tas !== undefined && item.id !== undefined) return { ft: item, rep: null };
  return { ft: null, rep: null };
}

function isRealOkeyTile(ft, okey) {
  if (!ft || !ft.tas || ft.tas === 'SahteOkey' || !okey) return false;
  const n = ft.tas.Normal;
  return Boolean(n && n.renk === okey.renk && n.sayi === okey.sayi);
}

// Küçük 3D etiket ("Soldan al", "At", "Gösterge"); yalnız canvas'a yazı, DOM yok.
function createLabelSprite(text, { bg = 'rgba(20, 42, 28, 0.85)', fg = '#fff6d2', border = '#ffe066' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  const r = 26;
  ctx.beginPath();
  ctx.moveTo(4 + r, 4);
  ctx.lineTo(252 - r, 4);
  ctx.quadraticCurveTo(252, 4, 252, 4 + r);
  ctx.lineTo(252, 68 - r);
  ctx.quadraticCurveTo(252, 68, 252 - r, 68);
  ctx.lineTo(4 + r, 68);
  ctx.quadraticCurveTo(4, 68, 4, 68 - r);
  ctx.lineTo(4, 4 + r);
  ctx.quadraticCurveTo(4, 4, 4 + r, 4);
  ctx.closePath();
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = border;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 34px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = fg;
  ctx.fillText(text, 128, 38, 230);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.20, 0.056, 1);
  sprite.renderOrder = 5;
  return { sprite, tex, mat };
}

const activeTableResources = new Set();

// WebGL bağlamı geri yüklendiğinde masa 3D önbelleklerindeki tüm doku ve materyalleri işaretle
export function markCachedTexturesForRestore() {
  for (const res of activeTableResources) {
    for (let i = 0; i < res.textures.length; i++) {
      if (res.textures[i]) res.textures[i].needsUpdate = true;
    }
    for (let i = 0; i < res.materials.length; i++) {
      if (res.materials[i]) res.materials[i].needsUpdate = true;
    }
  }
}

export function createOkeyTable3D({ scene, camera, domElement, onIntent, table = OKEY_TABLE }) {
  const tablePos = table || OKEY_TABLE;
  const group = new THREE.Group();
  group.position.set(tablePos.x, TABLE_Y, tablePos.z);
  group.visible = false;
  scene.add(group);

  let seatedView = false;
  let lastVm = null;
  let lastVersion = -1;
  let lastHandKey = '';
  let currentMySeatParent = -1;

  installSoundUnlock();

  // Hareket (tween) sistemi ve tüm taşları 2 çizim çağrısıyla çizen örnekli çizici
  const motion = createMotionSystem();
  const tileRender = createTileRenderer(scene, group);

  // Masanın üstünde ılık kahvehane lambası: yumuşak gölgeler yalnız masa çevresinde (1024 harita)
  // Menzil 2.5 m: ışık masa ve ıstakalarda kalır, zemine/sandalyelere ulaşmaz (dünyanın geri kalanı aynı)
  // Kalıcı olarak scene'de kalır; oyun yokken intensity = 0, castShadow sabit (shader derleme takılması yok)
  const lamp = new THREE.SpotLight(0xffd6a0, 0, 2.5, 0.7, 0.75, 2);
  lamp.position.set(tablePos.x, TABLE_Y + 1.75, tablePos.z + 0.05);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  lamp.shadow.camera.near = 0.6;
  lamp.shadow.camera.far = 2.5;
  lamp.shadow.bias = -0.0004;
  lamp.shadow.normalBias = 0.006;
  const lampTarget = new THREE.Object3D();
  lampTarget.position.set(tablePos.x, TABLE_Y, tablePos.z);
  scene.add(lamp);
  scene.add(lampTarget);
  lamp.target = lampTarget;
  let shadowsReduced = false;
  let perfEma = 1 / 60;
  let perfBadTime = 0;

  // Önceki durum (animasyon kaynağı tespiti için; her güncellemede yeni nesne yok)
  const prev = {
    valid: false,
    deck: 0,
    hand: [0, 0, 0, 0],
    discardCount: [0, 0, 0, 0],
    topId: [null, null, null, null],
  };
  // Bu güncellemede sahneden ayrılan taşların son dünya pozu (tasId -> Matrix4)
  const departed = new Map();
  // Bu güncellemede alınan atık üstü: seat -> tasId
  const takenTop = [null, null, null, null];
  const takenTopFt = [null, null, null, null];
  // Desteden/soldan sürüklenip ıstakaya bırakılan hayaletin pozu (sunucu yanıtı gelince oradan devam)
  const pendingDrop = { active: false, source: null, time: 0, matrix: new THREE.Matrix4() };
  // Rakibe uçan geçici taşlar
  const flyers = new Set();
  let hoverTasId = null;

  // Paylaşılan küçük geometriler/materyaller
  const discardHitGeo = new THREE.BoxGeometry(0.14, 0.16, 0.15);
  const dropZoneGeo = new THREE.PlaneGeometry(0.36, 0.36);
  const deckHitGeo = new THREE.BoxGeometry(0.22, 0.22, 0.20);
  const glowRingGeo = new THREE.RingGeometry(0.068, 0.092, 24);
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0xffd65c,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const discardZoneTex = createDiscardZoneTexture();
  const discardZoneMat = new THREE.MeshBasicMaterial({
    map: discardZoneTex,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const discardZoneIdleMat = new THREE.MeshBasicMaterial({
    map: discardZoneTex,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const discardZoneActiveMat = new THREE.MeshBasicMaterial({
    map: discardZoneTex,
    color: 0xffe066,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });
  const slotHighlightMat = new THREE.MeshBasicMaterial({
    color: 0xffe066,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const meldTrayNormalMat = new THREE.MeshBasicMaterial({
    color: 0x0b2b18,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const meldTrayHoverMat = new THREE.MeshBasicMaterial({
    color: 0xd9a21b,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  const selectedGlowMat = new THREE.MeshStandardMaterial({
    color: 0x000000,
    emissive: 0x553300,
    emissiveIntensity: 1.0,
    roughness: 1.0,
    metalness: 0.0,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const invisMat = getTileMaterial('invisible');
  const tileGeo = getTileGeometry();
  const backMat = getTileMaterial('back');
  const stackMat = getTileMaterial('stack');

  // --- 4 Koltuk Grubu ---
  const seatNodes = [];
  const discardHitBoxes = [];

  for (let s = 0; s < 4; s++) {
    const seatGroup = new THREE.Group();
    seatGroup.rotation.y = seatGroupRotationY(s);
    group.add(seatGroup);

    // Ahşap ıstaka
    const rackMesh = createRackMesh();
    seatGroup.add(rackMesh);

    // Rakip taş sırtları (InstancedMesh)
    const oppTiles = new THREE.InstancedMesh(tileGeo, backMat, RACK_SIZE);
    oppTiles.count = 0;
    oppTiles.frustumCulled = false;
    oppTiles.castShadow = false;
    seatGroup.add(oppTiles);

    // Atık yığını (alttaki en çok 12 taş + üstteki açık taş)
    const discardGroup = new THREE.Group();
    discardGroup.position.set(DISCARD_X, 0, DISCARD_Z);
    discardGroup.scale.setScalar(PILE_SCALE);
    seatGroup.add(discardGroup);

    const discardUnderStack = new THREE.InstancedMesh(tileGeo, stackMat, MAX_UNDER_VISIBLE);
    discardUnderStack.count = 0;
    discardUnderStack.frustumCulled = false;
    discardUnderStack.castShadow = true;
    discardGroup.add(discardUnderStack);

    const discardGlow = new THREE.Mesh(glowRingGeo, glowMat);
    discardGlow.rotation.x = -Math.PI / 2;
    discardGlow.position.y = 0.003;
    discardGlow.visible = false;
    discardGroup.add(discardGlow);

    const discardHit = new THREE.Mesh(discardHitGeo, invisMat);
    discardHit.position.y = 0.08;
    discardHit.visible = false; // yalnız raycast; çizim çağrısı yok
    discardHit.userData = { hitKind: 'discardPile', seat: s };
    discardGroup.add(discardHit);
    discardHitBoxes.push(discardHit);

    // Kendi atık bırakma bölgesi (oyuncunun sağı; 0.36 x 0.36 şeffaf plane)
    const dropZone = new THREE.Mesh(dropZoneGeo, discardZoneMat);
    dropZone.rotation.x = -Math.PI / 2;
    dropZone.position.set(DISCARD_X, 0.004, DISCARD_Z);
    dropZone.visible = false;
    dropZone.userData = { hitKind: 'discardZone', seat: s };
    seatGroup.add(dropZone);

    // İsim etiketi Sprite'ı
    const nameCanvas = document.createElement('canvas');
    nameCanvas.width = 512;
    nameCanvas.height = 112;
    const nameCtx = nameCanvas.getContext('2d');
    const nameTex = new THREE.CanvasTexture(nameCanvas);
    nameTex.colorSpace = THREE.SRGBColorSpace;
    const nameMat = new THREE.SpriteMaterial({
      map: nameTex,
      transparent: true,
      depthWrite: false,
    });
    const nameSprite = new THREE.Sprite(nameMat);
    // Oturan oyuncunun başının hemen üstü (oturma baş tepesi ~1.62 m, masa yüzeyi TABLE_Y)
    nameSprite.position.set(0, PLATE_STAND_Y, PLATE_STAND_Z);
    nameSprite.scale.set(0.56, 0.1225, 1);
    seatGroup.add(nameSprite);

    seatNodes.push({
      seatIndex: s,
      seatGroup,
      oppTiles,
      discardGroup,
      discardUnderStack,
      discardGlow,
      discardHit,
      discardTopMesh: null,
      discardTopKey: '',
      discardTopId: null,
      discardTopFt: null,
      dropZone,
      nameCanvas,
      nameCtx,
      nameTex,
      nameMat,
      nameSprite,
      lastNameSig: '',
    });
  }

  // --- Kendi Istaka Havuzu ve RACK_SIZE Görünmez Yuva ---
  const myRackGroup = new THREE.Group();
  const rackTilePool = new Map(); // tasId -> { mesh, hitBox, slot }
  const slotPlanes = [];
  const slotPlaneGeo = new THREE.PlaneGeometry(0.078, 0.115);

  for (let i = 0; i < RACK_SIZE; i++) {
    const plane = new THREE.Mesh(slotPlaneGeo, invisMat);
    slotPos(i, plane.position);
    plane.rotation.x = RACK_TILT_X;
    plane.userData = { hitKind: 'rackSlot', slot: i };
    plane.visible = false; // yalnız raycast
    myRackGroup.add(plane);
    slotPlanes.push(plane);
  }

  const slotHighlight = new THREE.Mesh(slotPlaneGeo, slotHighlightMat);
  slotHighlight.rotation.x = RACK_TILT_X;
  slotHighlight.visible = false;
  myRackGroup.add(slotHighlight);

  // "Soldan al" etiketi (sol komşunun yığını üstünde) ve "At" etiketi (kendi atık alanım üstünde)
  const leftLabel = createLabelSprite('Soldan al', { bg: 'rgba(16, 80, 104, 0.92)', border: '#7fe3ff' });
  leftLabel.sprite.visible = false;
  group.add(leftLabel.sprite);
  const leftLabelIdle = createLabelSprite('Soldan al', {
    bg: 'rgba(20, 42, 28, 0.72)',
    fg: 'rgba(230, 245, 232, 0.85)',
    border: 'rgba(200, 235, 205, 0.45)',
  });
  leftLabelIdle.sprite.visible = false;
  group.add(leftLabelIdle.sprite);
  const discardLabel = createLabelSprite('At', { bg: 'rgba(148, 98, 12, 0.92)' });
  discardLabel.sprite.visible = false;
  group.add(discardLabel.sprite);
  const gostergeLabel = createLabelSprite('Gösterge', {
    bg: 'rgba(20, 42, 28, 0.78)',
    border: 'rgba(200, 235, 205, 0.5)',
  });
  gostergeLabel.sprite.scale.set(0.2, 0.056, 1);
  gostergeLabel.sprite.visible = false;
  group.add(gostergeLabel.sprite);

  // Desteden / soldan sürüklenen taşın hayaleti (oyuncunun seatGroup'unda)
  const deckGhost = tileRender.track(createTileMesh(null, null, { faceDown: true }));
  deckGhost.visible = false;
  let leftGhost = null;
  let leftGhostId = null;

  // --- Merkez Kümesi (Deste + Gösterge) ---
  const centerGroup = new THREE.Group();
  group.add(centerGroup);
  centerGroup.add(gostergeLabel.sprite);

  const deckStack = new THREE.InstancedMesh(tileGeo, backMat, MAX_DECK_STACK);
  deckStack.castShadow = true;
  // Katmanlar ayırt edilsin diye her taşa çok hafif farklı ton (istif görünümü)
  const _deckColA = new THREE.Color(1, 1, 1);
  const _deckColB = new THREE.Color(0.93, 0.91, 0.86);
  for (let i = 0; i < MAX_DECK_STACK; i++) {
    deckStack.setColorAt(i, i % 2 === 0 ? _deckColA : _deckColB);
  }
  if (deckStack.instanceColor) deckStack.instanceColor.needsUpdate = true;
  deckStack.count = 0;
  deckStack.frustumCulled = false;
  centerGroup.add(deckStack);

  const deckGlow = new THREE.Mesh(glowRingGeo, glowMat);
  deckGlow.rotation.x = -Math.PI / 2;
  deckGlow.position.set(DECK_POS.x, 0.003, DECK_POS.z);
  deckGlow.visible = false;
  centerGroup.add(deckGlow);

  const deckHitBox = new THREE.Mesh(deckHitGeo, invisMat);
  deckHitBox.position.set(DECK_POS.x, 0.08, DECK_POS.z);
  deckHitBox.userData = { hitKind: 'deck' };
  deckHitBox.visible = false;
  centerGroup.add(deckHitBox);

  const deckCountCanvas = document.createElement('canvas');
  deckCountCanvas.width = 128;
  deckCountCanvas.height = 64;
  const deckCountCtx = deckCountCanvas.getContext('2d');
  const deckCountTex = new THREE.CanvasTexture(deckCountCanvas);
  deckCountTex.colorSpace = THREE.SRGBColorSpace;
  const deckCountMat = new THREE.SpriteMaterial({
    map: deckCountTex,
    transparent: true,
    depthWrite: false,
  });
  const deckCountSprite = new THREE.Sprite(deckCountMat);
  deckCountSprite.scale.set(0.13, 0.065, 1);
  centerGroup.add(deckCountSprite);
  let lastDeckSig = '';

  const tableRestoreResources = {
    textures: [
      discardZoneTex,
      leftLabel.tex,
      leftLabelIdle.tex,
      discardLabel.tex,
      gostergeLabel.tex,
      deckCountTex,
      ...seatNodes.map((n) => n.nameTex),
    ],
    materials: [
      glowMat,
      discardZoneMat,
      discardZoneIdleMat,
      discardZoneActiveMat,
      slotHighlightMat,
      meldTrayNormalMat,
      meldTrayHoverMat,
      selectedGlowMat,
      leftLabel.mat,
      leftLabelIdle.mat,
      discardLabel.mat,
      gostergeLabel.mat,
      deckCountMat,
      ...seatNodes.map((n) => n.nameMat),
    ],
  };
  activeTableResources.add(tableRestoreResources);

  const gostergeHolder = new THREE.Group();
  gostergeHolder.position.set(GOSTERGE_POS.x, GOSTERGE_LIFT * GOSTERGE_SCALE + 0.001, GOSTERGE_POS.z);
  gostergeHolder.scale.setScalar(GOSTERGE_SCALE);
  centerGroup.add(gostergeHolder);
  let gostergeMesh = null;
  let lastGostergeKey = '';

  // Masa dizileri: tek grup, izleyenin koltuğuna göre döner (updateMelds)
  const meldViewGroup = new THREE.Group();
  group.add(meldViewGroup);
  // Masa dizileri havuzu + vurgu kutuları
  const meldTilePool = new Map(); // tasId -> Mesh
  let meldHitBoxes = []; // { hitBox, trayMesh, masaDizi, ownerSeat, canDrop, isCift }
  let okeyHitBoxes = []; // { hitBox, masaDizi, ownerSeat, canDrop, isCift }
  let ciftAreaHitBoxes = []; // { hitBox, targetSeat, canDrop }
  let meldTrayGeos = [];
  let lastMeldSig = '';

  // Raycast hedefleri (vm güncellendiğinde yenilenir)
  let pickTargets = [];
  let acceptMeldTargets = [];
  let okeyAcceptTargets = [];

  // --- Etkileşim (IDLE -> PRESSED -> DRAGGING) ---
  // source: 'rack' (ıstakadaki taşım) | 'deck' (desteden çek) | 'left' (soldan al)
  const drag = {
    mode: 'IDLE', // 'IDLE' | 'PRESSED' | 'DRAGGING'
    source: null,
    pointerId: -1,
    captured: false,
    startX: 0,
    startY: 0,
    hit: null,
    tasId: null,
    hoverSlot: -1,
    hoverOkeyMeldIdx: -1,
    hoverMeldIdx: -1,
    hoverCiftSeat: -1,
    hoverDiscard: false,
  };

  function releasePointerCaptureIfHeld() {
    if (!drag.captured || drag.pointerId < 0) return;
    const pid = drag.pointerId;
    drag.captured = false;
    try {
      if (domElement.releasePointerCapture) {
        domElement.releasePointerCapture(pid);
      }
    } catch {
      // ignore if capture was already released
    }
  }

  function clearDragHighlights() {
    slotHighlight.visible = false;
    drag.hoverSlot = -1;
    drag.hoverOkeyMeldIdx = -1;
    drag.hoverMeldIdx = -1;
    drag.hoverCiftSeat = -1;
    drag.hoverDiscard = false;

    for (let i = 0; i < meldHitBoxes.length; i++) {
      meldHitBoxes[i].trayMesh.material = meldTrayNormalMat;
    }
    if (lastVm && lastVm.mySeat !== null && seatNodes[lastVm.mySeat]) {
      seatNodes[lastVm.mySeat].dropZone.material = lastVm.canPlay ? discardZoneMat : discardZoneIdleMat;
    }
  }

  function hideGhosts() {
    deckGhost.visible = false;
    if (deckGhost.parent) deckGhost.parent.remove(deckGhost);
    if (leftGhost) {
      leftGhost.visible = false;
      if (leftGhost.parent) leftGhost.parent.remove(leftGhost);
    }
  }

  // Istaka yuvası hedef pozu: seçili veya çift işleme bekleyen taş kalkar, üstüne gelinen hafifçe yükselir
  function rackTargetPose(entry, tasId, outPos, outQuat) {
    slotPos(entry.slot, outPos);
    const interactive = Boolean(lastVm && lastVm.phase === 'game');
    const isCiftPending = Boolean(
      interactive && lastVm.pendingCiftMeld && lastVm.pendingCiftMeld.tileId === tasId
    );
    const selected = Boolean(interactive && (lastVm.selectedIds.has(tasId) || isCiftPending));
    const hovered = interactive && hoverTasId === tasId && drag.mode === 'IDLE';
    let tilt = RACK_TILT_X;
    if (selected) {
      outPos.y += LIFT_SELECTED;
      outPos.z += 0.004;
      tilt = RACK_TILT_X * 0.55;
    }
    if (hovered) {
      outPos.y += LIFT_HOVER;
      tilt = RACK_TILT_X * (selected ? 0.4 : 0.7);
    }
    _tEuler.set(tilt, 0, 0);
    outQuat.setFromEuler(_tEuler);
    if (lastVm && lastVm.kapaliTaslar && lastVm.kapaliTaslar.has(tasId)) {
      outQuat.multiply(Q_Y_PI);
    }
    return outPos;
  }

  // Taşı yuvasına yumuşakça geri götürür (sürükleme bitti / iptal / bekleme süresi doldu)
  function snapTileToSlot(tasId, dur = T_SLOT) {
    const entry = rackTilePool.get(tasId);
    if (!entry || !lastVm) return;
    entry.holdUntil = 0;
    rackTargetPose(entry, tasId, _tPos, _tQuat);
    const far = entry.mesh.position.distanceTo(_tPos) > 0.12;
    motion.moveTo(entry.mesh, _tPos, _tQuat, 1, {
      dur: far ? 0.22 : dur,
      arc: far ? 0.03 : 0,
      ease: easeOutCubic,
      rotEase: far ? easeOutBack : easeOutCubic,
    });
  }

  function setHoverTile(tasId) {
    if (hoverTasId === tasId) return;
    const prevId = hoverTasId;
    hoverTasId = tasId;
    const now = performance.now();
    const a = prevId !== null ? rackTilePool.get(prevId) : null;
    const b = tasId !== null ? rackTilePool.get(tasId) : null;
    // Bırakılıp sunucu yanıtı bekleyen taşa dokunma
    if (a && !(a.holdUntil > now)) snapTileToSlot(prevId, T_SELECT);
    if (b && !(b.holdUntil > now)) snapTileToSlot(tasId, T_SELECT);
  }

  function resetDragState() {
    releasePointerCaptureIfHeld();
    drag.mode = 'IDLE';
    drag.source = null;
    drag.pointerId = -1;
    drag.hit = null;
    drag.tasId = null;
  }

  function cancelDrag() {
    const wasDragging = drag.mode === 'DRAGGING';
    const prevTasId = drag.source === 'rack' ? drag.tasId : null;
    resetDragState();
    clearDragHighlights();
    hideGhosts();
    if (prevTasId !== null) {
      snapTileToSlot(prevTasId);
    }
    domElement.style.cursor = '';
    return wasDragging;
  }

  function setPointerNdc(clientX, clientY) {
    const rect = domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    return true;
  }

  function pick(clientX, clientY) {
    if (!lastVm || lastVm.phase !== 'game' || !group.visible) return null;
    if (!setPointerNdc(clientX, clientY)) return null;
    _raycaster.setFromCamera(_ndc, camera);
    const hits = _raycaster.intersectObjects(pickTargets, false);
    if (hits.length === 0) return null;
    return hits[0].object.userData || null;
  }

  function isLeftPileHit(hit) {
    return Boolean(hit && hit.hitKind === 'discardPile' && lastVm && hit.seat === lastVm.leftSeat);
  }

  // Basılan nesne sürüklenebilir mi? (ıstaka taşı her zaman; deste/sol yığın yalnız çekme sırasında)
  function dragSourceOf(hit) {
    if (!hit || !lastVm) return null;
    if (hit.hitKind === 'rackTile') return 'rack';
    if (hit.hitKind === 'deck' && lastVm.canDraw && lastVm.desteSayisi > 0) return 'deck';
    if (isLeftPileHit(hit) && lastVm.canTakeLeft) return 'left';
    return null;
  }

  function beginDragging() {
    if (drag.mode !== 'PRESSED' || !drag.hit) return;
    const source = dragSourceOf(drag.hit);
    if (!source || !lastVm || lastVm.mySeat === null) return;

    if (source === 'rack') {
      drag.tasId = drag.hit.tasId;
      setHoverTile(null);
      playOkeySound('select', { volume: 0.7 });
    } else {
      drag.tasId = null;
      const seatGroup = seatNodes[lastVm.mySeat].seatGroup;
      if (source === 'deck') {
        seatGroup.add(deckGhost);
        deckGhost.visible = true;
      } else {
        const leftSeatVm = lastVm.seats[lastVm.leftSeat];
        const topFt = leftSeatVm ? leftSeatVm.lastDiscard : null;
        if (!topFt) {
          cancelDrag();
          return;
        }
        if (!leftGhost || leftGhostId !== topFt.id) {
          if (leftGhost) {
            if (leftGhost.parent) leftGhost.parent.remove(leftGhost);
            tileRender.untrack(leftGhost);
          }
          leftGhost = tileRender.track(createTileMesh(topFt, lastVm.okey, { interactive: false }));
          leftGhostId = topFt.id;
        }
        seatGroup.add(leftGhost);
        leftGhost.visible = true;
      }
    }
    drag.mode = 'DRAGGING';
    drag.source = source;
    domElement.style.cursor = 'grabbing';
    updateDraggedTilePosition(drag.startX, drag.startY);
  }

  function findNearestRackSlot(localPt) {
    // Istaka bölgesinin dışındaysa slot eşleştirme yapma
    if (
      Math.abs(localPt.x) > RACK_HALF_W + 0.08 ||
      localPt.z < RACK_FRONT_Z - 0.30 ||
      localPt.z > RACK_FRONT_Z + 0.22
    ) {
      return -1;
    }
    let bestIdx = -1;
    let bestDistSq = Infinity;
    for (let i = 0; i < RACK_SIZE; i++) {
      slotPos(i, _slotVec);
      const dx = localPt.x - _slotVec.x;
      const dz = localPt.z - _slotVec.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function currentDragMesh() {
    if (drag.source === 'rack') {
      const entry = rackTilePool.get(drag.tasId);
      return entry ? entry.mesh : null;
    }
    if (drag.source === 'deck') return deckGhost;
    if (drag.source === 'left') return leftGhost;
    return null;
  }

  function updateDraggedTilePosition(clientX, clientY) {
    if (drag.mode !== 'DRAGGING' || !lastVm || lastVm.mySeat === null) return;
    const mesh = currentDragMesh();
    if (!mesh) {
      cancelDrag();
      return;
    }
    if (!setPointerNdc(clientX, clientY)) return;
    _raycaster.setFromCamera(_ndc, camera);

    const myNode = seatNodes[lastVm.mySeat];
    if (_raycaster.ray.intersectPlane(_dragPlane, _hitPoint)) {
      _localPoint.copy(_hitPoint);
      myNode.seatGroup.worldToLocal(_localPoint);
      motion.stop(mesh);
      mesh.position.set(_localPoint.x, 0.065, _localPoint.z);
      // Sürüklerken yüzü yukarı hafif eğik dursun
      mesh.rotation.set(-Math.PI * 0.34, 0, 0);
      mesh.scale.setScalar(1);
    }

    clearDragHighlights();

    // Desteden / soldan çekilen taş yalnız ıstakaya bırakılabilir
    if (drag.source === 'rack') {
      // Bırakma hedefini değerlendir: 1) Dizideki okey taşı (OkeyAl), 2) Açılmış dizi / çift alanı, 3) Atık bölgesi, 4) Istaka yuvası
      if (lastVm.canMeld && okeyAcceptTargets.length > 0) {
        const oHits = _raycaster.intersectObjects(okeyAcceptTargets, false);
        if (oHits.length > 0) {
          const ud = oHits[0].object.userData;
          drag.hoverOkeyMeldIdx = ud.masaDizi;
          for (let i = 0; i < meldHitBoxes.length; i++) {
            if (meldHitBoxes[i].masaDizi === ud.masaDizi) {
              meldHitBoxes[i].trayMesh.material = meldTrayHoverMat;
            }
          }
          return;
        }
      }

      if (lastVm.canMeld && acceptMeldTargets.length > 0) {
        const mHits = _raycaster.intersectObjects(acceptMeldTargets, false);
        if (mHits.length > 0) {
          const ud = mHits[0].object.userData;
          if (ud.hitKind === 'ciftArea' || (ud.hitKind === 'tableMeld' && ud.isCift)) {
            const targetSeat = ud.hitKind === 'ciftArea' ? ud.targetSeat : ud.ownerSeat;
            drag.hoverCiftSeat = targetSeat;
            for (let i = 0; i < meldHitBoxes.length; i++) {
              if (meldHitBoxes[i].isCift && meldHitBoxes[i].ownerSeat === targetSeat) {
                meldHitBoxes[i].trayMesh.material = meldTrayHoverMat;
              }
            }
            return;
          }
          const idx = ud.masaDizi;
          drag.hoverMeldIdx = idx;
          for (let i = 0; i < meldHitBoxes.length; i++) {
            if (meldHitBoxes[i].masaDizi === idx) {
              meldHitBoxes[i].trayMesh.material = meldTrayHoverMat;
            }
          }
          return;
        }
      }

      if (lastVm.canPlay && myNode.dropZone.visible) {
        const dHits = _raycaster.intersectObject(myNode.dropZone, false);
        if (dHits.length > 0) {
          drag.hoverDiscard = true;
          myNode.dropZone.material = discardZoneActiveMat;
          return;
        }
      }
    }

    const nearestSlot = findNearestRackSlot(_localPoint);
    if (nearestSlot >= 0) {
      drag.hoverSlot = nearestSlot;
      slotPos(nearestSlot, slotHighlight.position);
      slotHighlight.position.z += 0.012;
      slotHighlight.visible = true;
    }
  }

  function onPointerDown(e) {
    if (drag.mode !== 'IDLE' || !e.isPrimary) return;
    if (!lastVm || lastVm.phase !== 'game') return;

    if (e.button === 2) {
      cancelDrag();
      const hit = pick(e.clientX, e.clientY);
      if (hit && hit.hitKind === 'rackTile') {
        onIntent?.({ type: 'flipTile', tasId: hit.tasId });
      } else {
        onIntent?.({ type: 'clearSelection' });
      }
      return;
    }
    if (e.button !== 0) return;

    const hit = pick(e.clientX, e.clientY);
    if (!hit) return;

    hideGhosts();
    drag.mode = 'PRESSED';
    drag.source = null;
    drag.pointerId = e.pointerId;
    drag.captured = false;
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    drag.hit = hit;
    drag.tasId = hit.hitKind === 'rackTile' ? hit.tasId : null;

    if (dragSourceOf(hit) && domElement.setPointerCapture) {
      try {
        domElement.setPointerCapture(e.pointerId);
        drag.captured = true;
      } catch {
        drag.captured = false;
      }
    }
  }

  function onPointerMove(e) {
    if (drag.mode === 'IDLE') {
      if (!e.isPrimary) return;
      if (lastVm && lastVm.phase === 'game' && seatedView) {
        const hit = pick(e.clientX, e.clientY);
        setHoverTile(hit && hit.hitKind === 'rackTile' ? hit.tasId : null);
        if (!hit) {
          domElement.style.cursor = '';
        } else if (dragSourceOf(hit)) {
          domElement.style.cursor = 'grab';
        } else if (
          (hit.hitKind === 'tableMeld' || hit.hitKind === 'ciftArea') &&
          lastVm.canMeld
        ) {
          domElement.style.cursor = 'pointer';
        } else {
          domElement.style.cursor = '';
        }
      }
      return;
    }

    if (e.pointerId !== drag.pointerId) return;

    if (drag.mode === 'PRESSED' && dragSourceOf(drag.hit)) {
      const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (dist >= DRAG_THRESHOLD_PX) {
        beginDragging();
      }
    }

    if (drag.mode === 'DRAGGING') {
      updateDraggedTilePosition(e.clientX, e.clientY);
    }
  }

  function onPointerUp(e) {
    if (drag.mode === 'IDLE' || e.pointerId !== drag.pointerId) return;

    const mode = drag.mode;
    const source = drag.source;
    const hit = drag.hit;
    const tasId = drag.tasId;
    const hoverOkeyMeldIdx = drag.hoverOkeyMeldIdx;
    const hoverMeldIdx = drag.hoverMeldIdx;
    const hoverCiftSeat = drag.hoverCiftSeat;
    const hoverDiscard = drag.hoverDiscard;
    const hoverSlot = drag.hoverSlot;

    // Desteden/soldan sürüklenen hayalet yuvaya bırakıldıysa pozunu sakla: gelen taş oradan oturur
    if (mode === 'DRAGGING' && (source === 'deck' || source === 'left') && hoverSlot >= 0) {
      const ghost = source === 'deck' ? deckGhost : leftGhost;
      if (ghost && ghost.parent) {
        ghost.updateWorldMatrix(true, false);
        pendingDrop.matrix.copy(ghost.matrixWorld);
        pendingDrop.active = true;
        pendingDrop.source = source;
        pendingDrop.time = performance.now();
      }
    }

    resetDragState();
    clearDragHighlights();
    hideGhosts();
    domElement.style.cursor = '';

    if (mode === 'PRESSED' && hit) {
      // Tıklama: yedek yol (deste / sol yığın tıkla-al, taş seç, diziye veya çift alanına işle)
      if (hit.hitKind === 'rackTile') {
        onIntent?.({ type: 'clickTile', tasId: hit.tasId });
      } else if (hit.hitKind === 'deck') {
        onIntent?.({ type: 'drawDeck' });
      } else if (isLeftPileHit(hit)) {
        onIntent?.({ type: 'takeLeft' });
      } else if (hit.hitKind === 'ciftArea') {
        onIntent?.({ type: 'ciftMeldClick', targetSeat: hit.targetSeat });
      } else if (hit.hitKind === 'tableMeld') {
        if (hit.isCift) {
          onIntent?.({ type: 'ciftMeldClick', targetSeat: hit.ownerSeat });
        } else {
          onIntent?.({ type: 'meldToTable', masaDizi: hit.masaDizi });
        }
      }
      return;
    }

    if (mode !== 'DRAGGING') return;

    if (source === 'deck' || source === 'left') {
      // Istakada bir yuvaya bırakıldıysa çek/al; taş o yuvaya yerleşir. Dışarı bırakılırsa iptal.
      if (hoverSlot >= 0) {
        onIntent?.({ type: source === 'deck' ? 'drawDeck' : 'takeLeft', toSlot: hoverSlot });
      }
      return;
    }

    if (source === 'rack' && tasId !== null) {
      if (hoverOkeyMeldIdx >= 0) {
        const entry = rackTilePool.get(tasId);
        if (entry) {
          motion.stop(entry.mesh);
          entry.holdUntil = performance.now() + DROP_HOLD_MS;
        }
        onIntent?.({ type: 'takeTableOkey', masaDizi: hoverOkeyMeldIdx, tasId });
        return;
      }

      if (hoverCiftSeat >= 0) {
        const willSendCift = Boolean(
          lastVm &&
            ((lastVm.selectedIds.size === 2 && lastVm.selectedIds.has(tasId)) ||
              (lastVm.pendingCiftMeld &&
                lastVm.pendingCiftMeld.targetSeat === hoverCiftSeat &&
                lastVm.pendingCiftMeld.tileId !== tasId))
        );
        if (willSendCift) {
          const entry = rackTilePool.get(tasId);
          if (entry) {
            motion.stop(entry.mesh);
            entry.holdUntil = performance.now() + DROP_HOLD_MS;
          }
        } else {
          snapTileToSlot(tasId);
        }
        onIntent?.({ type: 'ciftMeldDrop', targetSeat: hoverCiftSeat, tasId });
        return;
      }

      if (hoverMeldIdx >= 0 || hoverDiscard) {
        // Taş bırakıldığı yerde (atık alanı / dizi üstünde) sunucu yanıtını bekler; onay gelirse
        // oradan yığına/diziye oturur, gelmezse DROP_HOLD_MS sonra yuvasına döner.
        const entry = rackTilePool.get(tasId);
        if (entry) {
          motion.stop(entry.mesh);
          entry.holdUntil = performance.now() + DROP_HOLD_MS;
        }
      } else {
        snapTileToSlot(tasId);
      }
      if (hoverMeldIdx >= 0) {
        onIntent?.({ type: 'meldToTable', masaDizi: hoverMeldIdx, tasId });
      } else if (hoverDiscard) {
        onIntent?.({ type: 'discardTile', tasId });
      } else if (hoverSlot >= 0) {
        const entry = rackTilePool.get(tasId);
        if (!entry || hoverSlot !== entry.slot) {
          onIntent?.({ type: 'moveRackTile', tasId, toSlot: hoverSlot });
        }
      }
    }
  }

  function onPointerCancel(e) {
    if (drag.mode === 'IDLE' || e.pointerId !== drag.pointerId) return;
    cancelDrag();
  }

  function onContextMenu(e) {
    if (lastVm && lastVm.phase === 'game') {
      e.preventDefault();
      if (drag.mode !== 'IDLE') {
        cancelDrag();
      }
    }
  }

  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);

  // --- Sahne Güncelleme Yardımcıları ---

  function clearMelds() {
    for (let i = 0; i < meldHitBoxes.length; i++) {
      const m = meldHitBoxes[i];
      if (m.hitBox.parent) m.hitBox.parent.remove(m.hitBox);
      if (m.trayMesh.parent) m.trayMesh.parent.remove(m.trayMesh);
    }
    meldHitBoxes = [];
    for (let i = 0; i < okeyHitBoxes.length; i++) {
      const o = okeyHitBoxes[i];
      if (o.hitBox.parent) o.hitBox.parent.remove(o.hitBox);
    }
    okeyHitBoxes = [];
    for (let i = 0; i < ciftAreaHitBoxes.length; i++) {
      const c = ciftAreaHitBoxes[i];
      if (c.hitBox.parent) c.hitBox.parent.remove(c.hitBox);
    }
    ciftAreaHitBoxes = [];
    for (let i = 0; i < meldTrayGeos.length; i++) {
      meldTrayGeos[i].dispose();
    }
    meldTrayGeos = [];
    lastMeldSig = '';
  }

  function updateOpponentRack(node, count, showBacks) {
    const inst = node.oppTiles;
    if (!showBacks || count <= 0) {
      inst.count = 0;
      inst.instanceMatrix.needsUpdate = true;
      return;
    }

    const total = Math.min(count, RACK_SIZE);
    const row0Count = Math.min(11, Math.ceil(total / 2));
    const row1Count = total - row0Count;
    const row0Start = Math.floor((RACK_COLS - row0Count) / 2);
    const row1Start = Math.floor((RACK_COLS - row1Count) / 2);

    _euler.set(RACK_TILT_X, 0, 0);
    _quat.setFromEuler(_euler);
    _scale.set(1, 1, 1);

    let idx = 0;
    for (let i = 0; i < row0Count; i++) {
      slotPos(row0Start + i, _slotVec);
      _mat4.compose(_slotVec, _quat, _scale);
      inst.setMatrixAt(idx++, _mat4);
    }
    for (let i = 0; i < row1Count; i++) {
      slotPos(RACK_COLS + row1Start + i, _slotVec);
      _mat4.compose(_slotVec, _quat, _scale);
      inst.setMatrixAt(idx++, _mat4);
    }
    inst.count = idx;
    inst.instanceMatrix.needsUpdate = true;
  }

  // --- Poz yardımcıları (animasyon başlangıçları) ---

  // Taşın bu güncellemedeki son dünya pozunu bulur (ıstaka, dizi, atık üstü, hayalet ya da ayrılan)
  function findWorldPoseOf(tasId) {
    if (tasId === null || tasId === undefined) return null;
    const dep = departed.get(tasId);
    if (dep) return dep;
    const rackEntry = rackTilePool.get(tasId);
    if (rackEntry && rackEntry.mesh.parent) return rackEntry.mesh.matrixWorld;
    const meldMesh = meldTilePool.get(tasId);
    if (meldMesh && meldMesh.parent) return meldMesh.matrixWorld;
    for (let s = 0; s < 4; s++) {
      const n = seatNodes[s];
      if (n.discardTopMesh && n.discardTopId === tasId && n.discardTopMesh.parent) {
        return n.discardTopMesh.matrixWorld;
      }
    }
    return null;
  }

  // Rakibin ıstakasının ortasındaki (ayakta, yüzü sahibine dönük) taşın dünya pozu
  function opponentRackPose(seatIndex, out) {
    const sg = seatNodes[seatIndex].seatGroup;
    sg.updateWorldMatrix(true, false);
    slotPos(6, _oPos);
    _poseM.compose(_oPos, Q_RACK, V_ONE);
    return out.multiplyMatrices(sg.matrixWorld, _poseM);
  }

  // Destenin tepesindeki (yüzü kapalı) taşın dünya pozu
  function deckTopPose(out) {
    centerGroup.updateWorldMatrix(true, false);
    const layers = Math.max(1, Math.ceil(Math.max(1, deckStack.count) / 2));
    _oPos.set(DECK_POS.x - 0.042, TILE_D * 0.5 + layers * (TILE_D + 0.0015), DECK_POS.z);
    _poseM.compose(_oPos, Q_FACE_DOWN, V_ONE);
    return out.multiplyMatrices(centerGroup.matrixWorld, _poseM);
  }

  function disposeTileProxy(mesh) {
    if (!mesh) return;
    motion.stop(mesh);
    if (mesh.parent) mesh.parent.remove(mesh);
    tileRender.untrack(mesh);
    if (mesh.userData._frame) mesh.userData._frame.material.dispose();
  }

  function rememberDeparture(tasId, mesh) {
    if (tasId === null || tasId === undefined || !mesh || !mesh.parent) return;
    departed.set(tasId, mesh.matrixWorld.clone());
  }

  const _startM = new THREE.Matrix4();

  function updateDiscardPile(node, seat, okey, isTakeable, seatIndex, isGame, viewSeat) {
    const discardCount = seat.discardCount || 0;
    const underCount = Math.min(MAX_UNDER_VISIBLE, Math.max(0, discardCount - 1));
    const inst = node.discardUnderStack;

    if (underCount > 0) {
      _scale.set(1, 1, 1);
      for (let i = 0; i < underCount; i++) {
        const off = UNDERSTACK_OFFSETS[i];
        _slotVec.set(off.dx * 2.2, TILE_D * 0.5 + i * TILE_D, off.dz * 2.2);
        _euler.set(Math.PI / 2, 0, off.ry * 1.6);
        _quat.setFromEuler(_euler);
        _mat4.compose(_slotVec, _quat, _scale);
        inst.setMatrixAt(i, _mat4);
      }
      inst.count = underCount;
      inst.instanceMatrix.needsUpdate = true;
    } else {
      inst.count = 0;
      inst.instanceMatrix.needsUpdate = true;
    }

    const topFt = seat.lastDiscard;
    const topKey = topFt
      ? `${topFt.id}:${okey ? `${okey.renk}:${okey.sayi}` : ''}`
      : '';
    const prevTopId = node.discardTopId;

    if (!topFt) {
      if (node.discardTopMesh) {
        // Üst taş alındı (soldan al) => pozunu hatırla, alan ıstaka oradan oturur
        rememberDeparture(prevTopId, node.discardTopMesh);
        if (prevTopId !== null) {
          takenTop[seatIndex] = prevTopId;
          takenTopFt[seatIndex] = node.discardTopFt || null;
        }
        disposeTileProxy(node.discardTopMesh);
        node.discardTopMesh = null;
        node.discardTopKey = '';
        node.discardTopId = null;
        node.discardTopFt = null;
      }
    } else {
      // Yüzü yukarı ve izleyene doğru PILE_TOP_TILT kadar kalkık; sayının üstü izleyenden uzağa bakar
      // (hangi koltuğun yığını olursa olsun oturan/izleyen oyuncu düz okur). Kimliğe bağlı sabit küçük
      // dönüş gerçek yığın gibi hafif dağınıklık verir.
      _tEuler.set(-Math.PI / 2 + PILE_TOP_TILT, 0, idJitter(topFt.id, 1) * 0.08);
      _tQuat.setFromEuler(_tEuler);
      const vs = Number.isInteger(viewSeat) && viewSeat >= 0 && viewSeat < 4 ? viewSeat : seatIndex;
      _pileViewQ.setFromAxisAngle(V_UP, seatGroupRotationY(vs) - seatGroupRotationY(seatIndex));
      _tQuat.premultiply(_pileViewQ);
      _tPos.set(idJitter(topFt.id, 2) * 0.004, underCount * TILE_D + PILE_TOP_LIFT + 0.0008, idJitter(topFt.id, 3) * 0.004);

      if (!node.discardTopMesh || node.discardTopKey !== topKey) {
        const sameTile = node.discardTopMesh && prevTopId === topFt.id;
        if (node.discardTopMesh && !sameTile) {
          if (prevTopId !== null && prev.valid && discardCount <= prev.discardCount[seatIndex]) {
            // Üst taş alındı ve altındaki açığa çıktı
            rememberDeparture(prevTopId, node.discardTopMesh);
            takenTop[seatIndex] = prevTopId;
            takenTopFt[seatIndex] = node.discardTopFt || null;
          }
          disposeTileProxy(node.discardTopMesh);
          node.discardTopMesh = null;
        }
        if (!node.discardTopMesh) {
          const mesh = tileRender.track(createTileMesh(topFt, okey, { interactive: false }));
          mesh.castShadow = true;
          node.discardGroup.add(mesh);
          node.discardTopMesh = mesh;

          const newDiscard = prev.valid && isGame && discardCount > prev.discardCount[seatIndex];
          let origin = findWorldPoseOf(topFt.id);
          if (!origin && newDiscard) origin = opponentRackPose(seatIndex, _startM);
          if (origin && newDiscard) {
            setPoseFromWorld(mesh, origin);
            const mine = lastVm && seatIndex === lastVm.mySeat;
            motion.moveTo(mesh, _tPos, _tQuat, 1, {
              dur: T_DISCARD,
              arc: 0.07,
              ease: easeInOutCubic,
              rotEase: easeOutBack,
              onDone: () => playOkeySound('discard', { volume: mine ? 1 : 0.65 }),
            });
          } else {
            motion.snap(mesh, _tPos, _tQuat, 1);
          }
        } else {
          updateTileVisual(node.discardTopMesh, topFt, okey);
        }
        node.discardTopKey = topKey;
        node.discardTopId = topFt.id;
        node.discardTopFt = topFt;
      } else if (!motion.isMoving(node.discardTopMesh)) {
        // Alt yığın sayısı değiştiyse üst taş yeni yüksekliğe otursun
        motion.moveTo(node.discardTopMesh, _tPos, _tQuat, 1, { dur: T_SLOT });
      }
    }

    node.discardGlow.visible = Boolean(isTakeable);
  }

  function removeRackEntry(id, entry) {
    rememberDeparture(id, entry.mesh);
    if (hoverTasId === id) hoverTasId = null;
    disposeTileProxy(entry.mesh);
    rackTilePool.delete(id);
  }

  function updateMyRack(vm) {
    const isInteractiveRack = vm.phase === 'game' && vm.mySeat !== null;
    const targetSeat = isInteractiveRack
      ? vm.mySeat
      : vm.isYanci && Number.isInteger(vm.rackSeat)
        ? vm.rackSeat
        : null;
    if (targetSeat === null) {
      if (myRackGroup.parent) myRackGroup.parent.remove(myRackGroup);
      currentMySeatParent = -1;
      for (const [id, entry] of Array.from(rackTilePool.entries())) {
        removeRackEntry(id, entry);
      }
      return;
    }

    if (currentMySeatParent !== targetSeat) {
      if (myRackGroup.parent) myRackGroup.parent.remove(myRackGroup);
      seatNodes[targetSeat].seatGroup.add(myRackGroup);
      currentMySeatParent = targetSeat;
    }

    const now = performance.now();
    const deckDropped = prev.valid && vm.desteSayisi < prev.deck;
    const leftTopPrev = Number.isInteger(vm.leftSeat) && vm.leftSeat >= 0 ? prev.topId[vm.leftSeat] : null;
    let dealIndex = 0;
    let movedCount = 0;
    let selectChanged = false;
    let firstMoved = null;

    // Önce artık elde olmayan taşları kaldır (pozları departed'a yazılır: dizi/atık oradan başlar)
    const activeIds = new Set();
    for (let slot = 0; slot < RACK_SIZE; slot++) {
      const tasId = vm.myRack[slot];
      if (tasId === null || tasId === undefined) continue;
      if (vm.tilesById.get(tasId)) activeIds.add(tasId);
    }
    for (const [id, entry] of Array.from(rackTilePool.entries())) {
      if (!activeIds.has(id)) {
        removeRackEntry(id, entry);
        if (drag.tasId === id) {
          cancelDrag();
        }
      }
    }
    if (pendingDrop.active && now - pendingDrop.time > 2500) pendingDrop.active = false;
    // Çok sayıda taş birden geldiyse (oyun başı / yeni el / masaya oturma) desteden dağıtılır
    let incomingCount = 0;
    for (const id of activeIds) {
      if (!rackTilePool.has(id)) incomingCount += 1;
    }
    const dealing = incomingCount >= 8;

    for (let slot = 0; slot < RACK_SIZE; slot++) {
      const tasId = vm.myRack[slot];
      if (tasId === null || tasId === undefined) continue;
      const ft = vm.tilesById.get(tasId);
      if (!ft) continue;

      const isSelected = isInteractiveRack && vm.selectedIds.has(tasId);
      const isCiftPending = Boolean(
        isInteractiveRack && vm.pendingCiftMeld && vm.pendingCiftMeld.tileId === tasId
      );
      const isLeftPending = isInteractiveRack && vm.leftPendingId !== null && vm.leftPendingId === tasId;
      const isFaceDown = Boolean(vm.kapaliTaslar && vm.kapaliTaslar.has(tasId));

      let entry = rackTilePool.get(tasId);
      let isNew = false;
      if (!entry) {
        const mesh = tileRender.track(createTileMesh(ft, vm.okey, { interactive: true }));
        mesh.castShadow = true;
        const selGlow = new THREE.Mesh(tileGeo, selectedGlowMat);
        selGlow.scale.set(1.03, 1.025, 1.06);
        selGlow.visible = false;
        selGlow.raycast = () => {};
        mesh.add(selGlow);
        myRackGroup.add(mesh);
        entry = {
          mesh,
          selGlow,
          hitBox: mesh.userData._hitBox,
          slot,
          holdUntil: 0,
          wasSelected: isSelected,
          wasFaceDown: isFaceDown,
        };
        rackTilePool.set(tasId, entry);
        isNew = true;
      }

      const slotChanged = entry.slot !== slot;
      entry.slot = slot;
      entry.hitBox.userData = { hitKind: 'rackTile', tasId, slot };
      updateTileVisual(entry.mesh, ft, vm.okey, {
        isSelected,
        isCiftPending,
        isLeftPending,
        isFaceDown,
      });
      if (entry.selGlow) {
        entry.selGlow.visible = Boolean(isSelected);
      }
      if (!isNew && (entry.wasSelected !== isSelected || (isInteractiveRack && entry.wasFaceDown !== isFaceDown))) {
        selectChanged = true;
      }
      entry.wasSelected = isSelected;
      entry.wasFaceDown = isFaceDown;

      // Sürüklenen ya da sunucu yanıtı bekleyen taşı yerinden zıplatma
      if (drag.mode === 'DRAGGING' && drag.tasId === tasId) continue;
      if (entry.holdUntil > now) continue;

      rackTargetPose(entry, tasId, _tPos, _tQuat);

      if (isNew) {
        // Yeni gelen taş: nereden geldi? (soldan alınan yığın / bırakılan hayalet / deste / dağıtım)
        let origin = departed.get(tasId) || null;
        let fromDeal = false;
        if (pendingDrop.active && (pendingDrop.source === 'left' ? tasId === leftTopPrev : deckDropped)) {
          origin = pendingDrop.matrix;
          pendingDrop.active = false;
        } else if (!origin && dealing) {
          origin = deckTopPose(_startM);
          fromDeal = true;
        } else if (!origin && deckDropped) {
          origin = deckTopPose(_startM);
        }
        if (origin) {
          setPoseFromWorld(entry.mesh, origin);
          const delay = fromDeal ? dealIndex * 0.035 : 0;
          const playTap = fromDeal ? dealIndex % 3 === 0 : true;
          dealIndex += 1;
          motion.moveTo(entry.mesh, _tPos, _tQuat, 1, {
            dur: T_DRAW,
            delay,
            arc: 0.12,
            ease: easeInOutCubic,
            rotEase: easeOutCubic,
            onDone: playTap
              ? () => playOkeySound(fromDeal ? 'place' : 'draw', { volume: fromDeal ? 0.45 : 1 })
              : null,
          });
        } else {
          motion.snap(entry.mesh, _tPos, _tQuat, 1);
        }
        continue;
      }

      const far = entry.mesh.position.distanceTo(_tPos) > 0.12;
      const started = motion.moveTo(entry.mesh, _tPos, _tQuat, 1, {
        dur: far ? 0.24 : slotChanged ? T_SLOT : T_SELECT,
        arc: far ? 0.035 : 0,
        ease: easeOutCubic,
        rotEase: far ? easeOutBack : easeOutCubic,
      });
      if (started && slotChanged) {
        movedCount += 1;
        if (!firstMoved) firstMoved = entry.mesh;
      }
    }

    if (firstMoved) {
      // Yerleştirme "tak"ı ilk taş oturunca; çok taş kaydıysa (dizme) ikinci hafif tık
      const mo = firstMoved.userData._mo;
      if (mo && mo.active && !mo.onDone) {
        const many = movedCount > 4;
        mo.onDone = () => {
          playOkeySound('place');
          if (many) playOkeySound('place', { volume: 0.6, delay: 0.07 });
        };
      }
    }
    if (selectChanged) playOkeySound('select');
  }

  // Bekleme süresi dolan (bırakılıp sunucu onayı gelmeyen) taşları yuvasına döndür
  function tickHolds(now) {
    for (const [id, entry] of rackTilePool) {
      if (entry.holdUntil > 0 && entry.holdUntil <= now) {
        entry.holdUntil = 0;
        snapTileToSlot(id);
      }
    }
  }

  // Açılmış diziler izleyenin çerçevesinde (meldViewGroup, perspectiveSeat'e göre döner) dizilir:
  // her sahibin dizileri masanın ortasına yakın kendi bölgesinde, taşlar izleyene dik okunur ve ona doğru eğik.
  // rel: 0 = ben (alt), 1 = sağ, 2 = karşı (üst), 3 = sol. Bölgeler deste/gösterge, ıstakalar ve köşe
  // yığınlarıyla çakışmaz. Sığmazsa ölçek kademeli küçülür (MELD_SCALES).
  function layoutZoneMelds(rel, ownerSeat, melds, vm) {
    if (melds.length === 0) return;
    const counts = new Array(melds.length);
    for (let i = 0; i < melds.length; i++) {
      counts[i] = Array.isArray(melds[i].ordered) ? melds[i].ordered.length : 0;
    }
    const layout = computeZoneMeldLayout(rel, counts);
    if (!layout) return;

    const { tileScale, pitch, trayDepth, trayPadW, tileY, items } = layout;

    let hasCift = false;
    let ciftMinX = Infinity;
    let ciftMaxX = -Infinity;
    let ciftMinZ = Infinity;
    let ciftMaxZ = -Infinity;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const md = melds[item.meldIndex];
      const { centerX, z, w, cursorX, hitBox: hb } = item;
      const isCift = Boolean(md.dizi && md.dizi.tur === 'Cift');
      const canDrop = Boolean(vm.canMeld);

      if (isCift) {
        hasCift = true;
        ciftMinX = Math.min(ciftMinX, centerX - w * 0.5);
        ciftMaxX = Math.max(ciftMaxX, centerX + w * 0.5);
        ciftMinZ = Math.min(ciftMinZ, z - trayDepth * 0.5);
        ciftMaxZ = Math.max(ciftMaxZ, z + trayDepth * 0.5);
      }

      // Dizi altlığı (beklemede nötr; el tutma / işlenebilir vurgu yok)
      const trayGeo = new THREE.PlaneGeometry(w + trayPadW, trayDepth);
      meldTrayGeos.push(trayGeo);
      const trayMesh = new THREE.Mesh(trayGeo, meldTrayNormalMat);
      trayMesh.rotation.x = -Math.PI / 2;
      trayMesh.position.set(centerX, 0.0025, z);
      meldViewGroup.add(trayMesh);

      // Dizi raycast isabet kutusu (taş profiline göre Q_MELD ile döner, satır/komşu çakışmaz)
      const hitGeo = new THREE.BoxGeometry(hb.sx, hb.sy, hb.sz);
      meldTrayGeos.push(hitGeo);
      const hitBox = new THREE.Mesh(hitGeo, invisMat);
      hitBox.visible = false; // yalnız raycast
      hitBox.position.set(hb.cx, hb.cy, hb.cz);
      hitBox.quaternion.copy(Q_MELD);
      hitBox.userData = {
        hitKind: 'tableMeld',
        masaDizi: md.indeks,
        ownerSeat: md.sahip,
        isCift,
        canDrop,
      };
      meldViewGroup.add(hitBox);
      meldHitBoxes.push({
        hitBox,
        trayMesh,
        masaDizi: md.indeks,
        ownerSeat: md.sahip,
        canDrop,
        isCift,
      });

      // Dizi içindeki taşlar (orderTableMeldTiles sırası)
      const tiles = md.ordered;
      for (let ti = 0; ti < tiles.length; ti++) {
        const { ft, rep } = normalizeMeldItem(tiles[ti]);
        if (!ft) continue;
        let mesh = meldTilePool.get(ft.id);
        let isNew = false;
        if (!mesh) {
          mesh = tileRender.track(createTileMesh(ft, vm.okey, { rep, interactive: false }));
          mesh.castShadow = true;
          meldTilePool.set(ft.id, mesh);
          isNew = true;
        } else {
          updateTileVisual(mesh, ft, vm.okey, { rep });
        }

        if (mesh.parent !== meldViewGroup) {
          if (mesh.parent) {
            meldViewGroup.attach(mesh);
          } else {
            meldViewGroup.add(mesh);
          }
        }

        const tx = cursorX + (ti + 0.5) * pitch;
        if (isRealOkeyTile(ft, vm.okey)) {
          const okeyHitGeo = new THREE.BoxGeometry(pitch, hb.sy, hb.sz);
          meldTrayGeos.push(okeyHitGeo);
          const okeyHit = new THREE.Mesh(okeyHitGeo, invisMat);
          okeyHit.visible = false; // yalnız raycast; görsel vurgu yok
          okeyHit.position.set(tx, tileY, z);
          okeyHit.quaternion.copy(Q_MELD);
          okeyHit.userData = {
            hitKind: 'tableOkey',
            masaDizi: md.indeks,
            ownerSeat: md.sahip,
            isCift,
            canDrop,
          };
          meldViewGroup.add(okeyHit);
          okeyHitBoxes.push({
            hitBox: okeyHit,
            masaDizi: md.indeks,
            ownerSeat: md.sahip,
            isCift,
            canDrop,
          });
        }
        _tPos.set(tx, tileY, z);
        if (isNew) {
          // Yeni açılan/işlenen taş: ıstakamdan ya da sahibinin ıstakasından kademeli iner
          let origin = findWorldPoseOf(ft.id);
          if (!origin && prev.valid && ownerSeat !== vm.mySeat) {
            origin = opponentRackPose(ownerSeat, _startM);
          }
          if (origin && prev.valid) {
            setPoseFromWorld(mesh, origin);
            const order = meldNewCount++;
            motion.moveTo(mesh, _tPos, Q_MELD, tileScale, {
              dur: T_MELD + 0.06,
              delay: order * T_MELD_STAGGER,
              arc: 0.06,
              ease: easeInOutCubic,
              rotEase: easeOutBack,
              onDone: order === 0 ? onFirstMeldLanded : null,
            });
          } else {
            motion.snap(mesh, _tPos, Q_MELD, tileScale);
          }
        } else {
          motion.moveTo(mesh, _tPos, Q_MELD, tileScale, { dur: T_MELD, ease: easeOutCubic });
        }
      }
    }

    // Çiftle açmış oyuncunun tüm çift alanını kapsayan görünmez bırakma kutusu (aralara bırakınca da yakalar)
    if (hasCift) {
      const areaW = Math.max(0.18, ciftMaxX - ciftMinX + 0.06);
      const areaD = Math.max(0.14, ciftMaxZ - ciftMinZ + 0.06);
      const areaGeo = new THREE.BoxGeometry(areaW, 0.045, areaD);
      meldTrayGeos.push(areaGeo);
      const areaHit = new THREE.Mesh(areaGeo, invisMat);
      areaHit.visible = false;
      areaHit.position.set((ciftMinX + ciftMaxX) * 0.5, 0.022, (ciftMinZ + ciftMaxZ) * 0.5);
      areaHit.userData = {
        hitKind: 'ciftArea',
        targetSeat: ownerSeat,
        canDrop: Boolean(vm.canMeld),
      };
      meldViewGroup.add(areaHit);
      ciftAreaHitBoxes.push({
        hitBox: areaHit,
        targetSeat: ownerSeat,
        canDrop: Boolean(vm.canMeld),
      });
    }
  }

  // Bu güncellemede yeni dizi taşı sayısı (kademeli iniş ve ses için)
  let meldNewCount = 0;
  let meldSoundKind = 'place';
  function onFirstMeldLanded() {
    playOkeySound(meldSoundKind);
  }

  function updateMelds(vm) {
    const meldler = Array.isArray(vm.meldler) ? vm.meldler : [];
    const okeySig = vm.okey ? `${vm.okey.renk}:${vm.okey.sayi}` : '';
    const pSeat = Number.isInteger(vm.perspectiveSeat) ? vm.perspectiveSeat : 0;
    let meldSig = `${pSeat}#${okeySig}`;
    for (let i = 0; i < meldler.length; i++) {
      const raw = meldler[i];
      if (!raw || !Number.isInteger(raw.sahip) || raw.sahip < 0 || raw.sahip >= 4) continue;
      const tur = raw.dizi ? raw.dizi.tur : '';
      meldSig += `|${raw.indeks},${raw.sahip},${tur}:`;
      const items = Array.isArray(raw.ordered) ? raw.ordered : raw.taslar || [];
      for (let j = 0; j < items.length; j++) {
        const { ft, rep } = normalizeMeldItem(items[j]);
        if (!ft) continue;
        meldSig += rep ? `${ft.id}@${rep.renk}${rep.sayi},` : `${ft.id},`;
      }
    }

    if (meldSig === lastMeldSig) {
      const canDrop = Boolean(vm.canMeld);
      for (let i = 0; i < meldHitBoxes.length; i++) {
        const m = meldHitBoxes[i];
        m.canDrop = canDrop;
        m.hitBox.userData.canDrop = canDrop;
        const hovered =
          drag.hoverOkeyMeldIdx === m.masaDizi ||
          drag.hoverMeldIdx === m.masaDizi ||
          (m.isCift && drag.hoverCiftSeat === m.ownerSeat);
        if (!hovered) {
          m.trayMesh.material = meldTrayNormalMat;
        }
      }
      for (let i = 0; i < okeyHitBoxes.length; i++) {
        okeyHitBoxes[i].canDrop = canDrop;
        okeyHitBoxes[i].hitBox.userData.canDrop = canDrop;
      }
      for (let i = 0; i < ciftAreaHitBoxes.length; i++) {
        ciftAreaHitBoxes[i].canDrop = canDrop;
        ciftAreaHitBoxes[i].hitBox.userData.canDrop = canDrop;
      }
      return;
    }

    clearMelds();
    lastMeldSig = meldSig;
    meldNewCount = 0;

    const activeMeldTileIds = new Set();
    const bySeat = [[], [], [], []];
    for (let i = 0; i < meldler.length; i++) {
      const raw = meldler[i];
      if (!raw || !Number.isInteger(raw.sahip) || raw.sahip < 0 || raw.sahip >= 4) continue;
      // ordered yoksa (eski/sahte vm) taslar sırasıyla çiz
      const md = Array.isArray(raw.ordered)
        ? raw
        : { ...raw, ordered: (raw.taslar || []).map((ft) => ({ ft, rep: null })) };
      bySeat[md.sahip].push(md);
      for (let j = 0; j < md.ordered.length; j++) {
        const { ft } = normalizeMeldItem(md.ordered[j]);
        if (ft) activeMeldTileIds.add(ft.id);
      }
    }

    // Yeni taş sayısı önceden: 3+ yeni taş => açılış (3 tık), daha azı => işleme (tek tık)
    let incoming = 0;
    for (const id of activeMeldTileIds) {
      if (!meldTilePool.has(id)) incoming += 1;
    }
    meldSoundKind = incoming >= 3 ? 'meld' : 'place';

    meldViewGroup.rotation.y = seatGroupRotationY(pSeat);
    meldViewGroup.updateMatrixWorld(true);
    for (let s = 0; s < 4; s++) {
      layoutZoneMelds((s - pSeat + 4) % 4, s, bySeat[s], vm);
    }

    for (const [id, mesh] of Array.from(meldTilePool.entries())) {
      if (!activeMeldTileIds.has(id)) {
        rememberDeparture(id, mesh);
        disposeTileProxy(mesh);
        meldTilePool.delete(id);
      }
    }
  }

  function updateCenter(vm) {
    centerGroup.rotation.y = seatGroupRotationY(vm.perspectiveSeat);

    const count = vm.desteSayisi || 0;
    // İki sütunlu istif: görünen taş sayısı kalan desteyle orantılı (en az 1, en çok 12)
    const visibleTiles = count > 0 ? Math.max(1, Math.min(MAX_DECK_STACK, Math.ceil(count / 4))) : 0;
    const colA = Math.ceil(visibleTiles / 2);
    const colB = visibleTiles - colA;
    const layers = colA;

    if (visibleTiles > 0) {
      _scale.set(1, 1, 1);
      let idx = 0;
      for (let c = 0; c < 2; c++) {
        const n = c === 0 ? colA : colB;
        const cx = DECK_POS.x + (c === 0 ? -0.042 : 0.042);
        for (let i = 0; i < n; i++) {
          const off = UNDERSTACK_OFFSETS[(i + c * 5) % MAX_DISCARD_UNDERSTACK];
          _euler.set(Math.PI / 2, 0, off.ry * 0.25);
          _quat.setFromEuler(_euler);
          _slotVec.set(cx + off.dx * 0.5, TILE_D * 0.5 + i * (TILE_D + 0.0015), DECK_POS.z + off.dz * 0.5);
          _mat4.compose(_slotVec, _quat, _scale);
          deckStack.setMatrixAt(idx++, _mat4);
        }
      }
      deckStack.count = idx;
      deckStack.instanceMatrix.needsUpdate = true;
    } else {
      deckStack.count = 0;
      deckStack.instanceMatrix.needsUpdate = true;
    }

    const canDrawVisual = Boolean(vm.phase === 'game' && vm.canDraw);
    deckGlow.visible = Boolean(canDrawVisual && count > 0);

    const deckSig = `${count}:${canDrawVisual ? 1 : 0}`;
    if (deckSig !== lastDeckSig) {
      lastDeckSig = deckSig;
      drawDeckCountSprite(deckCountCanvas, deckCountCtx, count, canDrawVisual);
      deckCountTex.needsUpdate = true;
    }
    deckCountSprite.position.set(
      DECK_POS.x,
      layers * (TILE_D + 0.0015) + 0.055,
      DECK_POS.z
    );

    // Gösterge taşı (yüzü yukarı)
    const gDeger = Array.isArray(vm.gosterge) ? vm.gosterge[1] : null;
    const gKey = gDeger ? `${vm.gosterge[0]}:${gDeger.renk}:${gDeger.sayi}` : '';
    if (gKey !== lastGostergeKey) {
      lastGostergeKey = gKey;
      if (gostergeMesh) {
        disposeTileProxy(gostergeMesh);
        gostergeMesh = null;
      }
      if (gDeger) {
        const fakeFt = { id: -1, tas: { Normal: { renk: gDeger.renk, sayi: gDeger.sayi } } };
        gostergeMesh = tileRender.track(createTileMesh(fakeFt, null, { interactive: false }));
        gostergeHolder.add(gostergeMesh);
        // Yüzü yukarı; sayının üstü masa merkezine (izleyen oyuncuya göre okunur yön).
        // Desteden çevrilip konur gibi küçük bir düşüş.
        gostergeMesh.position.set(0, 0.06, 0);
        gostergeMesh.quaternion.copy(Q_FACE_DOWN);
        _tPos.set(0, 0, 0);
        motion.moveTo(gostergeMesh, _tPos, Q_GOSTERGE, 1, {
          dur: 0.36,
          ease: easeOutCubic,
          rotEase: easeOutBack,
          onDone: () => playOkeySound('place', { volume: 0.8 }),
        });
      }
    }
    gostergeLabel.sprite.visible = Boolean(gostergeMesh);
    // Etiket göstergenin önünde (izleyen tarafı), taşın üstünü kapatmaz
    gostergeLabel.sprite.position.set(GOSTERGE_POS.x, 0.03, GOSTERGE_POS.z + 0.15);
  }

  function rebuildPickTargets(vm) {
    pickTargets = [];
    acceptMeldTargets = [];
    okeyAcceptTargets = [];
    if (!vm || vm.phase !== 'game') return;

    // 1) Kendi ıstaka taşlarım (öncelikli)
    for (const entry of rackTilePool.values()) {
      pickTargets.push(entry.hitBox);
    }

    // 2) Deste
    pickTargets.push(deckHitBox);

    // 3) Sol komşunun atık yığını
    if (vm.leftSeat >= 0 && vm.leftSeat < 4) {
      pickTargets.push(discardHitBoxes[vm.leftSeat]);
    }

    // 4) Açılmış diziler ve çift alanları
    for (let i = 0; i < meldHitBoxes.length; i++) {
      pickTargets.push(meldHitBoxes[i].hitBox);
      if (meldHitBoxes[i].canDrop) {
        acceptMeldTargets.push(meldHitBoxes[i].hitBox);
      }
    }
    for (let i = 0; i < ciftAreaHitBoxes.length; i++) {
      pickTargets.push(ciftAreaHitBoxes[i].hitBox);
      if (ciftAreaHitBoxes[i].canDrop) {
        acceptMeldTargets.push(ciftAreaHitBoxes[i].hitBox);
      }
    }
    for (let i = 0; i < okeyHitBoxes.length; i++) {
      if (okeyHitBoxes[i].canDrop) {
        okeyAcceptTargets.push(okeyHitBoxes[i].hitBox);
      }
    }

    // 5) Kendi atık bırakma bölgem
    if (vm.mySeat !== null && seatNodes[vm.mySeat]) {
      pickTargets.push(seatNodes[vm.mySeat].dropZone);
    }
  }

  function resetHandState() {
    cancelDrag();
    clearMelds();
    for (const entry of rackTilePool.values()) {
      disposeTileProxy(entry.mesh);
    }
    rackTilePool.clear();
    for (const mesh of meldTilePool.values()) {
      disposeTileProxy(mesh);
    }
    meldTilePool.clear();
    for (const f of flyers) disposeTileProxy(f);
    flyers.clear();
    hideGhosts();
    if (leftGhost) {
      tileRender.untrack(leftGhost);
      leftGhost = null;
      leftGhostId = null;
    }
    motion.clear();
    departed.clear();
    pendingDrop.active = false;
    hoverTasId = null;
    prev.valid = false;
    prev.deck = 0;
    for (let s = 0; s < 4; s++) {
      prev.hand[s] = 0;
      prev.discardCount[s] = 0;
      prev.topId[s] = null;
      takenTop[s] = null;
      takenTopFt[s] = null;
      const node = seatNodes[s];
      node.oppTiles.count = 0;
      node.oppTiles.instanceMatrix.needsUpdate = true;
      node.discardUnderStack.count = 0;
      node.discardUnderStack.instanceMatrix.needsUpdate = true;
      node.discardGlow.visible = false;
      if (node.discardTopMesh) {
        disposeTileProxy(node.discardTopMesh);
        node.discardTopMesh = null;
        node.discardTopKey = '';
        node.discardTopId = null;
        node.discardTopFt = null;
      }
    }
    if (gostergeMesh) {
      disposeTileProxy(gostergeMesh);
      gostergeMesh = null;
      lastGostergeKey = '';
    }
  }

  function clearBoard() {
    resetHandState();
    lastHandKey = '';
    group.visible = false;
    lamp.intensity = 0;
    tileRender.sync();
    leftLabel.sprite.visible = false;
    leftLabelIdle.sprite.visible = false;
    discardLabel.sprite.visible = false;
    gostergeLabel.sprite.visible = false;
    for (let s = 0; s < 4; s++) {
      seatNodes[s].dropZone.visible = false;
    }
    pickTargets = [];
    acceptMeldTargets = [];
    okeyAcceptTargets = [];
  }

  // Rakibin çektiği taş: desteden (yüzü kapalı) ya da sol komşusunun yığınından ıstakasına uçar
  function launchOpponentDraw(seatIndex, vm) {
    const leftOfSeat = (seatIndex + 3) % 4;
    const takenId = takenTop[leftOfSeat];
    let origin = null;
    let ft = null;
    if (takenId !== null) {
      origin = departed.get(takenId) || null;
      ft = takenTopFt[leftOfSeat];
      takenTop[leftOfSeat] = null;
      takenTopFt[leftOfSeat] = null;
    }
    const fromDeck = !origin;
    if (fromDeck) {
      if (!(prev.valid && vm.desteSayisi < prev.deck)) return;
      origin = deckTopPose(_startM);
    }
    // Yüzü yalnız yığından alınan (herkesin gördüğü) taşta görünür
    const flyer = tileRender.track(
      createTileMesh(ft || null, vm.okey, { faceDown: fromDeck || !ft })
    );
    if (!fromDeck && !ft) {
      // Kimliği bilinmiyorsa yüz yine kapalı kalır
      flyer.userData._tile.face = false;
    }
    seatNodes[seatIndex].seatGroup.add(flyer);
    setPoseFromWorld(flyer, origin);
    slotPos(6, _tPos);
    flyers.add(flyer);
    motion.moveTo(flyer, _tPos, Q_RACK, 1, {
      dur: T_DRAW + 0.04,
      arc: 0.12,
      ease: easeInOutCubic,
      rotEase: easeOutCubic,
      onDone: (obj) => {
        flyers.delete(obj);
        disposeTileProxy(obj);
        playOkeySound('draw', { volume: 0.4 });
      },
    });
  }

  function applyViewModel(vm) {
    const isGame = vm.phase === 'game';
    const nextHandKey = vm.handKey || '';
    if (nextHandKey !== lastHandKey) {
      resetHandState();
      lastHandKey = nextHandKey;
    }

    departed.clear();
    for (let s = 0; s < 4; s++) {
      takenTop[s] = null;
      takenTopFt[s] = null;
    }

    // Deste ve gösterge önce güncellenir: yeni el dağıtımı destenin gerçek tepesinden başlar
    updateCenter(vm);

    // 4 koltuk: rakip sırtları, atık yığınları, atık bırakma bölgesi, isim etiketleri
    const isYanci = Boolean(vm.isYanci && Number.isInteger(vm.rackSeat));
    const showRackSeat = isGame && vm.mySeat !== null ? vm.mySeat : isYanci ? vm.rackSeat : null;

    for (let s = 0; s < 4; s++) {
      const node = seatNodes[s];
      const seat = vm.seats[s];
      const isMinePlaying = isGame && s === vm.mySeat;
      const hasOpenRack = showRackSeat !== null && s === showRackSeat;

      updateOpponentRack(node, seat.handCount, !hasOpenRack);
      updateDiscardPile(
        node,
        seat,
        vm.okey,
        isGame && s === vm.leftSeat && vm.canTakeLeft,
        s,
        vm.phase === 'game' || vm.phase === 'spectate',
        vm.perspectiveSeat
      );

      // Kendi atık alanım (sağımda) oyun boyunca görünür; atabileceğim anda parlak
      node.dropZone.visible = Boolean(isMinePlaying);
      if (!drag.hoverDiscard) {
        node.dropZone.material = vm.canPlay ? discardZoneMat : discardZoneIdleMat;
      }

      // Otururken (veya yancı izlerken) açık ıstaka önündeki isim etiketi kamerayı kapatmasın diye gizlenir
      node.nameSprite.visible = !hasOpenRack && seat.occupied;
      const nameSig = `${seat.occupied}:${seat.isMine}:${seat.name}:${seat.team || ''}:${seat.handCount}:${seat.openType}:${seat.isTurn}:${seat.isDealer}:${seat.away}:${seat.dusmus ? 1 : 0}:${seat.adminKaldirdi ? 1 : 0}`;
      if (nameSig !== node.lastNameSig) {
        node.lastNameSig = nameSig;
        drawSeatNameplate(node.nameCanvas, node.nameCtx, seat);
        node.nameTex.needsUpdate = true;
      }
    }

    updateMyRack(vm);

    // Rakip çekişleri (el sayısı tam 1 arttı): taş desteden/yığından ıstakasına uçar
    if (prev.valid) {
      for (let s = 0; s < 4; s++) {
        if (showRackSeat !== null && s === showRackSeat) continue;
        const seat = vm.seats[s];
        if (seat && seat.handCount === prev.hand[s] + 1) launchOpponentDraw(s, vm);
      }
    }

    updateMelds(vm);
    updatePileLabels(vm);
    rebuildPickTargets(vm);

    // Sonraki fark için özet
    prev.deck = vm.desteSayisi || 0;
    for (let s = 0; s < 4; s++) {
      const seat = vm.seats[s];
      prev.hand[s] = seat ? seat.handCount || 0 : 0;
      prev.discardCount[s] = seat ? seat.discardCount || 0 : 0;
      prev.topId[s] = seat && seat.lastDiscard ? seat.lastDiscard.id : null;
    }
    prev.valid = true;
  }

  // Ortalama kare süresi uzun süre kötüyse masa gölgelerini kapat (tek yönlü, dünya ışığına dokunmaz)
  function monitorPerformance(dt) {
    if (shadowsReduced || !Number.isFinite(dt) || dt <= 0) return;
    perfEma += (dt - perfEma) * 0.05;
    if (perfEma > PERF_BAD_DT) {
      perfBadTime += dt;
      if (perfBadTime > PERF_WINDOW) {
        shadowsReduced = true;
        lamp.castShadow = false;
        tileRender.setCastShadow(false);
        deckStack.castShadow = false;
        for (let s = 0; s < 4; s++) seatNodes[s].discardUnderStack.castShadow = false;
      }
    } else {
      perfBadTime = Math.max(0, perfBadTime - dt * 0.5);
    }
  }

  function update(vm, _dt) {
    lastVm = vm;

    if (!vm || !vm.hasActiveGame) {
      if (group.visible) {
        clearBoard();
      }
      lamp.intensity = 0;
      lastVersion = vm ? vm.version : -1;
      return;
    }

    group.visible = true;
    lamp.intensity = LAMP_INTENSITY;
    animatePulse(_dt);
    if (vm.version !== lastVersion) {
      lastVersion = vm.version;
      applyViewModel(vm);
    }

    tickHolds(performance.now());
    motion.update(_dt);
    // Vekil taşların dünya matrisleri güncel olsun, sonra 2 InstancedMesh'e kopyala
    group.updateMatrixWorld();
    layoutSeatPlates(seatedView || Boolean(vm.isYanci && Number.isInteger(vm.rackSeat)));
    tileRender.sync();
    monitorPerformance(_dt);
  }

  // Masada otururken (ya da yancı izlerken) rakip isim plakaları rakibin ıstakası arkasındaki masa
  // kenarına iner, sabit ekran boyutunda çizilir ve ekran kenarına / üst levhanın altına kıstırılır:
  // yan koltuk adları kenarda kesilmez ("an 21", "Bot-V" sorunu). Ayakta eski baş üstü konuma döner.
  // Her karede 3-4 sprite için birkaç matris çarpımı; yeni nesne yok.
  let platesCompact = false;
  // Plaka boyutu için görünüm yüksekliği: her karede DOM okumamak için yalnız en-boy değişince güncellenir
  let plateViewH = 600;
  let plateViewAspect = 0;
  function layoutSeatPlates(compact) {
    if (!compact) {
      if (platesCompact) {
        platesCompact = false;
        for (let s = 0; s < 4; s++) {
          seatNodes[s].nameSprite.position.set(0, PLATE_STAND_Y, PLATE_STAND_Z);
          seatNodes[s].nameSprite.scale.set(0.56, 0.1225, 1);
        }
      }
      return;
    }
    platesCompact = true;
    if (camera.aspect !== plateViewAspect) {
      plateViewAspect = camera.aspect;
      plateViewH = (domElement && domElement.clientHeight) || 600;
    }
    const viewH = Math.max(240, plateViewH);
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
    const aspect = camera.aspect > 0 ? camera.aspect : 16 / 9;
    // Plaka ekran genişliği (px): 625 px yükseklikte ~170 px (ad ~14 px), küçük pencerede 130 px altına inmez
    const platePx = Math.min(210, Math.max(130, viewH * 0.27));
    for (let s = 0; s < 4; s++) {
      const node = seatNodes[s];
      const sp = node.nameSprite;
      if (!sp.visible) continue;
      _plateV.set(0, PLATE_SEATED_Y, PLATE_SEATED_Z);
      node.seatGroup.localToWorld(_plateV);
      _plateV.applyMatrix4(camera.matrixWorldInverse);
      const depth = -_plateV.z;
      if (!(depth > 0.1)) continue;
      const hy = depth * tanV;
      const hx = hy * aspect;
      const worldW = (platePx * 2 * hy) / viewH;
      const worldH = worldW * PLATE_ASPECT;
      const maxX = Math.max(0, hx * 0.98 - worldW * 0.5);
      if (_plateV.x > maxX) _plateV.x = maxX;
      else if (_plateV.x < -maxX) _plateV.x = -maxX;
      // Üst durum levhası (~%17) ve defter sekmesi altında kalsın
      const maxY = hy * 0.66 - worldH * 0.5;
      if (_plateV.y > maxY) _plateV.y = maxY;
      _plateV.applyMatrix4(camera.matrixWorld);
      node.seatGroup.worldToLocal(_plateV);
      sp.position.copy(_plateV);
      sp.scale.set(worldW, worldH, 1);
    }
  }

  function seatLocalToGroup(seatIndex, lx, ly, lz, out) {
    const theta = seatGroupRotationY(seatIndex);
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    return out.set(lx * cos + lz * sin, ly, -lx * sin + lz * cos);
  }

  function updatePileLabels(vm) {
    const isGame = vm.phase === 'game';
    const leftOk = isGame && Number.isInteger(vm.leftSeat) && vm.leftSeat >= 0 && vm.leftSeat < 4;
    const leftHasTile = Boolean(leftOk && vm.seats[vm.leftSeat] && vm.seats[vm.leftSeat].lastDiscard);
    const takeable = Boolean(leftHasTile && vm.canTakeLeft);

    leftLabel.sprite.visible = takeable;
    leftLabelIdle.sprite.visible = leftHasTile && !takeable;
    if (leftOk) {
      seatLocalToGroup(vm.leftSeat, DISCARD_X, 0.22, DISCARD_Z, leftLabel.sprite.position);
      leftLabelIdle.sprite.position.copy(leftLabel.sprite.position);
    }

    const mineOk = isGame && vm.mySeat !== null && vm.mySeat >= 0 && vm.mySeat < 4;
    discardLabel.sprite.visible = Boolean(mineOk && vm.canPlay);
    if (mineOk) {
      seatLocalToGroup(vm.mySeat, DISCARD_X, 0.22, DISCARD_Z, discardLabel.sprite.position);
    }
  }

  // Çekilebilir deste ve alınabilir sol yığın halkası nabız gibi parlar (her karede, nesne üretmeden)
  let pulseTime = 0;
  function animatePulse(dt) {
    pulseTime += Number.isFinite(dt) ? dt : 0;
    const k = 0.5 + 0.5 * Math.sin(pulseTime * 5.0);
    glowMat.opacity = 0.45 + 0.5 * k;
    const sc = 1 + 0.06 * k;
    leftLabel.sprite.scale.set(0.20 * sc, 0.056 * sc, 1);
  }

  function setSeatedView(next) {
    seatedView = Boolean(next);
    if (!seatedView) {
      cancelDrag();
    }
  }

  function dispose() {
    activeTableResources.delete(tableRestoreResources);
    cancelDrag();
    clearBoard();
    domElement.removeEventListener('pointerdown', onPointerDown);
    domElement.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);

    tileRender.dispose();
    scene.remove(lamp);
    scene.remove(lampTarget);
    lamp.dispose();
    discardHitGeo.dispose();
    dropZoneGeo.dispose();
    deckHitGeo.dispose();
    glowRingGeo.dispose();
    slotPlaneGeo.dispose();
    glowMat.dispose();
    discardZoneTex.dispose();
    discardZoneMat.dispose();
    discardZoneActiveMat.dispose();
    discardZoneIdleMat.dispose();
    for (const lbl of [leftLabel, leftLabelIdle, discardLabel, gostergeLabel]) {
      lbl.tex.dispose();
      lbl.mat.dispose();
    }
    if (leftGhost && leftGhost.parent) leftGhost.parent.remove(leftGhost);
    if (leftGhost) tileRender.untrack(leftGhost);
    slotHighlightMat.dispose();
    meldTrayNormalMat.dispose();
    meldTrayHoverMat.dispose();
    selectedGlowMat.dispose();
    deckCountTex.dispose();
    deckCountMat.dispose();

    for (let s = 0; s < 4; s++) {
      seatNodes[s].nameTex.dispose();
      seatNodes[s].nameMat.dispose();
    }

    scene.remove(group);
  }

  return {
    group,
    update,
    setSeatedView,
    isInteracting: () => drag.mode !== 'IDLE',
    pick,
    cancelDrag,
    dispose,
  };
}
