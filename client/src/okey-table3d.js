import * as THREE from 'three';
import { OKEY_TABLE } from './constants.js';
import {
  DECK_POS,
  DISCARD_X,
  DISCARD_Z,
  GOSTERGE_POS,
  MELD_BASE_Z,
  MELD_MAX_W,
  PILE_SCALE,
  RACK_COLS,
  RACK_FRONT_Z,
  RACK_SIZE,
  RACK_TILT_X,
  TABLE_HALF,
  TABLE_Y,
  TILE_D,
  TILE_H,
  TILE_W,
  createRackMesh,
  createTileMesh,
  getTileGeometry,
  getTileMaterial,
  seatGroupRotationY,
  slotPos,
  updateTileVisual,
} from './okey-tiles.js';

const MAX_DISCARD_UNDERSTACK = 12;
const DECK_LAYERS_PER_COLUMN = 6;
const MAX_DECK_STACK = DECK_LAYERS_PER_COLUMN * 2;
const GOSTERGE_SCALE = 1.3;
const DRAG_THRESHOLD_PX = 6;
const DRAG_HOLD_MS = 150;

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

// Sabit deterministik atık yığını sapmaları (titreme yok)
const UNDERSTACK_OFFSETS = Array.from({ length: MAX_DISCARD_UNDERSTACK }, (_, i) => ({
  dx: Math.sin(i * 2.3) * 0.004,
  dz: Math.cos(i * 1.9) * 0.004,
  ry: Math.sin(i * 3.1) * 0.09,
}));

function drawSeatNameplate(canvas, ctx, seat) {
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (!seat || !seat.occupied) return;

  const baseName = seat.isMine ? `${seat.name} (Sen)` : seat.name;
  const awayTag = seat.away ? ' (uzakta)' : '';
  const openTag =
    seat.openType === 'Cift' ? ' · Çift' : seat.openType === 'SeriVeyaPer' ? ' · Açık' : '';
  const dealerTag = seat.isDealer ? ' [D]' : '';
  const line1 = `${baseName}${awayTag}${dealerTag}`;
  const line2 = `${seat.handCount} taş${openTag}`;

  const padX = 18;
  const pillW = w - 16;
  const pillH = h - 12;
  const x = 8;
  const y = 6;
  const r = 18;

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + pillW - r, y);
  ctx.quadraticCurveTo(x + pillW, y, x + pillW, y + r);
  ctx.lineTo(x + pillW, y + pillH - r);
  ctx.quadraticCurveTo(x + pillW, y + pillH, x + pillW - r, y + pillH);
  ctx.lineTo(x + r, y + pillH);
  ctx.quadraticCurveTo(x, y + pillH, x, y + pillH - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();

  ctx.fillStyle = seat.isTurn
    ? 'rgba(148, 98, 12, 0.90)'
    : seat.away
      ? 'rgba(72, 34, 26, 0.80)'
      : 'rgba(18, 36, 24, 0.82)';
  ctx.fill();

  ctx.lineWidth = seat.isTurn ? 5 : 2.5;
  ctx.strokeStyle = seat.isTurn
    ? '#ffe066'
    : seat.away
      ? 'rgba(255, 170, 140, 0.7)'
      : 'rgba(195, 236, 204, 0.45)';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 32px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = seat.isTurn ? '#fffdf0' : '#f4fff4';
  ctx.fillText(line1, w * 0.5, h * 0.36, pillW - padX * 2);

  ctx.font = '600 24px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = seat.isTurn ? '#ffebb3' : '#cfe8d4';
  ctx.fillText(line2, w * 0.5, h * 0.72, pillW - padX * 2);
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

  ctx.strokeStyle = '#ffe066';
  ctx.lineWidth = 6;
  ctx.setLineDash([12, 8]);
  ctx.strokeRect(8, 8, 112, 112);

  ctx.fillStyle = 'rgba(255, 224, 102, 0.14)';
  ctx.fillRect(8, 8, 112, 112);

  ctx.setLineDash([]);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255, 246, 210, 0.92)';
  ctx.fillText('AT', 64, 64);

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

export function createOkeyTable3D({ scene, camera, domElement, onIntent }) {
  const group = new THREE.Group();
  group.position.set(OKEY_TABLE.x, TABLE_Y, OKEY_TABLE.z);
  group.visible = false;
  scene.add(group);

  let seatedView = false;
  let lastVm = null;
  let lastVersion = -1;
  let currentMySeatParent = -1;

  // Paylaşılan küçük geometriler/materyaller
  const underStackGeo = new THREE.BoxGeometry(TILE_W, 0.0045, TILE_H);
  const deckSlabGeo = new THREE.BoxGeometry(TILE_W, TILE_D, TILE_H);
  const discardHitGeo = new THREE.BoxGeometry(0.14, 0.10, 0.15);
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
  const meldTrayAcceptMat = new THREE.MeshBasicMaterial({
    color: 0x2a7a42,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const meldTrayHoverMat = new THREE.MeshBasicMaterial({
    color: 0xd9a21b,
    transparent: true,
    opacity: 0.78,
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
    seatGroup.add(oppTiles);

    // Atık yığını (alttaki en çok 12 taş + üstteki açık taş)
    const discardGroup = new THREE.Group();
    discardGroup.position.set(DISCARD_X, 0, DISCARD_Z);
    discardGroup.scale.setScalar(PILE_SCALE);
    seatGroup.add(discardGroup);

    const discardUnderStack = new THREE.InstancedMesh(
      underStackGeo,
      stackMat,
      MAX_DISCARD_UNDERSTACK
    );
    discardUnderStack.count = 0;
    discardUnderStack.frustumCulled = false;
    discardGroup.add(discardUnderStack);

    const discardGlow = new THREE.Mesh(glowRingGeo, glowMat);
    discardGlow.rotation.x = -Math.PI / 2;
    discardGlow.position.y = 0.003;
    discardGlow.visible = false;
    discardGroup.add(discardGlow);

    const discardHit = new THREE.Mesh(discardHitGeo, invisMat);
    discardHit.position.y = 0.05;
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

    // Açılmış diziler grubu
    const meldsGroup = new THREE.Group();
    seatGroup.add(meldsGroup);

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
    nameSprite.position.set(0, 0.30, TABLE_HALF - 0.08);
    nameSprite.scale.set(0.86, 0.19, 1);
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
      dropZone,
      meldsGroup,
      nameCanvas,
      nameCtx,
      nameTex,
      nameMat,
      nameSprite,
      lastNameSig: '',
    });
  }

  // --- Kendi Istaka Havuzu ve 26 Görünmez Yuva ---
  const myRackGroup = new THREE.Group();
  const rackTilePool = new Map(); // tasId -> { mesh, hitBox, slot }
  const slotPlanes = [];
  const slotPlaneGeo = new THREE.PlaneGeometry(0.078, 0.115);

  for (let i = 0; i < RACK_SIZE; i++) {
    const plane = new THREE.Mesh(slotPlaneGeo, invisMat);
    slotPos(i, plane.position);
    plane.rotation.x = RACK_TILT_X;
    plane.userData = { hitKind: 'rackSlot', slot: i };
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
  gostergeLabel.sprite.scale.set(0.15, 0.042, 1);
  gostergeLabel.sprite.visible = false;
  group.add(gostergeLabel.sprite);

  // Desteden / soldan sürüklenen taşın hayaleti (oyuncunun seatGroup'unda)
  const deckGhost = new THREE.Mesh(getTileGeometry(), getTileMaterial('back'));
  deckGhost.visible = false;
  let leftGhost = null;
  let leftGhostId = null;

  // --- Merkez Kümesi (Deste + Gösterge) ---
  const centerGroup = new THREE.Group();
  group.add(centerGroup);
  centerGroup.add(gostergeLabel.sprite);

  const deckStack = new THREE.InstancedMesh(deckSlabGeo, backMat, MAX_DECK_STACK);
  // Katmanlar ayırt edilsin diye her taşa hafif farklı ton (istif görünümü)
  const _deckColA = new THREE.Color(0xf1e7cc);
  const _deckColB = new THREE.Color(0xc9bb98);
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

  const gostergeHolder = new THREE.Group();
  gostergeHolder.position.set(GOSTERGE_POS.x, TILE_D * 0.5 * GOSTERGE_SCALE + 0.001, GOSTERGE_POS.z);
  gostergeHolder.scale.setScalar(GOSTERGE_SCALE);
  centerGroup.add(gostergeHolder);
  let gostergeMesh = null;
  let lastGostergeKey = '';

  // Masa dizileri havuzu + vurgu kutuları
  const meldTilePool = new Map(); // tasId -> Mesh
  let meldHitBoxes = []; // { hitBox, trayMesh, masaDizi, canAccept }
  let meldTrayGeos = [];

  // Raycast hedefleri (vm güncellendiğinde yenilenir)
  let pickTargets = [];
  let acceptMeldTargets = [];

  // --- Etkileşim (IDLE -> PRESSED -> DRAGGING) ---
  // source: 'rack' (ıstakadaki taşım) | 'deck' (desteden çek) | 'left' (soldan al)
  const drag = {
    mode: 'IDLE', // 'IDLE' | 'PRESSED' | 'DRAGGING'
    source: null,
    pointerId: -1,
    startX: 0,
    startY: 0,
    hit: null,
    tasId: null,
    fromSlot: -1,
    holdTimer: null,
    hoverSlot: -1,
    hoverMeldIdx: -1,
    hoverDiscard: false,
  };

  function clearHoldTimer() {
    if (drag.holdTimer !== null) {
      clearTimeout(drag.holdTimer);
      drag.holdTimer = null;
    }
  }

  function clearDragHighlights() {
    slotHighlight.visible = false;
    drag.hoverSlot = -1;
    drag.hoverMeldIdx = -1;
    drag.hoverDiscard = false;

    for (let i = 0; i < meldHitBoxes.length; i++) {
      const m = meldHitBoxes[i];
      m.trayMesh.material = m.canAccept ? meldTrayAcceptMat : meldTrayNormalMat;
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

  function snapTileToSlot(tasId) {
    const entry = rackTilePool.get(tasId);
    if (!entry || !lastVm) return;
    slotPos(entry.slot, entry.mesh.position);
    if (lastVm.selectedIds.has(tasId)) {
      entry.mesh.position.y += 0.025;
    }
    entry.mesh.rotation.set(RACK_TILT_X, 0, 0);
  }

  function resetDragState() {
    drag.mode = 'IDLE';
    drag.source = null;
    drag.pointerId = -1;
    drag.hit = null;
    drag.tasId = null;
    drag.fromSlot = -1;
  }

  function cancelDrag() {
    clearHoldTimer();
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
    if (hit.hitKind === 'deck' && lastVm.canDraw) return 'deck';
    if (isLeftPileHit(hit) && lastVm.canTakeLeft) return 'left';
    return null;
  }

  function beginDragging() {
    if (drag.mode !== 'PRESSED' || !drag.hit) return;
    const source = dragSourceOf(drag.hit);
    if (!source || !lastVm || lastVm.mySeat === null) return;
    clearHoldTimer();

    if (source === 'rack') {
      drag.tasId = drag.hit.tasId;
      drag.fromSlot = drag.hit.slot;
    } else {
      drag.tasId = null;
      drag.fromSlot = -1;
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
          if (leftGhost && leftGhost.parent) leftGhost.parent.remove(leftGhost);
          leftGhost = createTileMesh(topFt, lastVm.okey, { interactive: false });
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
      Math.abs(localPt.x) > 0.64 ||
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
      mesh.position.set(_localPoint.x, 0.065, _localPoint.z);
      // Sürüklerken yüzü yukarı hafif eğik dursun
      mesh.rotation.set(-Math.PI * 0.34, 0, 0);
    }

    clearDragHighlights();

    // Desteden / soldan çekilen taş yalnız ıstakaya bırakılabilir
    if (drag.source === 'rack') {
      // Bırakma hedefini değerlendir: 1) Açılmış dizi, 2) Atık bölgesi, 3) Istaka yuvası
      if (lastVm.canMeld && acceptMeldTargets.length > 0) {
        const mHits = _raycaster.intersectObjects(acceptMeldTargets, false);
        if (mHits.length > 0) {
          const idx = mHits[0].object.userData.masaDizi;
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
    if (!lastVm || lastVm.phase !== 'game') return;

    if (e.button === 2) {
      cancelDrag();
      onIntent?.({ type: 'clearSelection' });
      return;
    }
    if (e.button !== 0) return;

    const hit = pick(e.clientX, e.clientY);
    if (!hit) return;

    clearHoldTimer();
    hideGhosts();
    drag.mode = 'PRESSED';
    drag.source = null;
    drag.pointerId = e.pointerId;
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    drag.hit = hit;
    drag.tasId = hit.hitKind === 'rackTile' ? hit.tasId : null;
    drag.fromSlot = hit.hitKind === 'rackTile' ? hit.slot : -1;

    if (hit.hitKind === 'rackTile') {
      drag.holdTimer = setTimeout(() => {
        drag.holdTimer = null;
        beginDragging();
      }, DRAG_HOLD_MS);
    }
  }

  function onPointerMove(e) {
    if (drag.mode === 'IDLE') {
      if (lastVm && lastVm.phase === 'game' && seatedView) {
        const hit = pick(e.clientX, e.clientY);
        if (!hit) {
          domElement.style.cursor = '';
        } else if (dragSourceOf(hit)) {
          domElement.style.cursor = 'grab';
        } else if (hit.hitKind === 'tableMeld' && lastVm.canMeld && hit.canAccept) {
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
    clearHoldTimer();

    const mode = drag.mode;
    const source = drag.source;
    const hit = drag.hit;
    const tasId = drag.tasId;
    const fromSlot = drag.fromSlot;
    const hoverMeldIdx = drag.hoverMeldIdx;
    const hoverDiscard = drag.hoverDiscard;
    const hoverSlot = drag.hoverSlot;

    resetDragState();
    clearDragHighlights();
    hideGhosts();
    domElement.style.cursor = '';

    if (mode === 'PRESSED' && hit) {
      // Tıklama: yedek yol (deste / sol yığın tıkla-al, taş seç, diziye işle)
      if (hit.hitKind === 'rackTile') {
        onIntent?.({ type: 'clickTile', tasId: hit.tasId });
      } else if (hit.hitKind === 'deck') {
        onIntent?.({ type: 'drawDeck' });
      } else if (isLeftPileHit(hit)) {
        onIntent?.({ type: 'takeLeft' });
      } else if (hit.hitKind === 'tableMeld') {
        onIntent?.({ type: 'meldToTable', masaDizi: hit.masaDizi });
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
      snapTileToSlot(tasId);
      if (hoverMeldIdx >= 0) {
        onIntent?.({ type: 'meldToTable', masaDizi: hoverMeldIdx, tasId });
      } else if (hoverDiscard) {
        onIntent?.({ type: 'discardTile', tasId });
      } else if (hoverSlot >= 0 && hoverSlot !== fromSlot) {
        onIntent?.({ type: 'moveRackTile', fromSlot, toSlot: hoverSlot });
      }
    }
  }

  function onPointerCancel() {
    cancelDrag();
  }

  function onContextMenu(e) {
    if (lastVm && lastVm.phase === 'game') {
      e.preventDefault();
      cancelDrag();
      onIntent?.({ type: 'clearSelection' });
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
    for (let i = 0; i < meldTrayGeos.length; i++) {
      meldTrayGeos[i].dispose();
    }
    meldTrayGeos = [];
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

  function updateDiscardPile(node, seat, okey, isTakeable) {
    const underCount = Math.min(MAX_DISCARD_UNDERSTACK, Math.max(0, (seat.discardCount || 0) - 1));
    const inst = node.discardUnderStack;

    if (underCount > 0) {
      _scale.set(1, 1, 1);
      for (let i = 0; i < underCount; i++) {
        const off = UNDERSTACK_OFFSETS[i];
        _slotVec.set(off.dx, 0.0025 + i * 0.0045, off.dz);
        _euler.set(0, off.ry, 0);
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

    if (!topFt) {
      if (node.discardTopMesh) {
        node.discardGroup.remove(node.discardTopMesh);
        node.discardTopMesh = null;
        node.discardTopKey = '';
      }
    } else {
      if (!node.discardTopMesh || node.discardTopKey !== topKey) {
        if (node.discardTopMesh) {
          node.discardGroup.remove(node.discardTopMesh);
        }
        node.discardTopMesh = createTileMesh(topFt, okey, { interactive: false });
        node.discardTopMesh.rotation.set(-Math.PI / 2, 0, 0);
        node.discardGroup.add(node.discardTopMesh);
        node.discardTopKey = topKey;
      }
      node.discardTopMesh.position.set(0, underCount * 0.0045 + TILE_D * 0.5 + 0.001, 0);
    }

    node.discardGlow.visible = Boolean(isTakeable);
  }

  function updateMyRack(vm) {
    const mySeat = vm.mySeat;
    if (vm.phase !== 'game' || mySeat === null) {
      if (myRackGroup.parent) myRackGroup.parent.remove(myRackGroup);
      currentMySeatParent = -1;
      for (const entry of rackTilePool.values()) {
        myRackGroup.remove(entry.mesh);
        if (entry.mesh.userData._frame) entry.mesh.userData._frame.material.dispose();
      }
      rackTilePool.clear();
      return;
    }

    if (currentMySeatParent !== mySeat) {
      if (myRackGroup.parent) myRackGroup.parent.remove(myRackGroup);
      seatNodes[mySeat].seatGroup.add(myRackGroup);
      currentMySeatParent = mySeat;
    }

    // Taslak grup indeks haritası
    const draftMap = new Map();
    for (let gi = 0; gi < vm.draftGroups.length; gi++) {
      const g = vm.draftGroups[gi];
      for (let j = 0; j < g.length; j++) {
        draftMap.set(g[j], gi);
      }
    }

    const activeIds = new Set();
    for (let slot = 0; slot < RACK_SIZE; slot++) {
      const tasId = vm.myRack[slot];
      if (tasId === null || tasId === undefined) continue;
      const ft = vm.tilesById.get(tasId);
      if (!ft) continue;

      activeIds.add(tasId);
      const isSelected = vm.selectedIds.has(tasId);
      const draftIndex = draftMap.has(tasId) ? draftMap.get(tasId) : -1;
      const isLeftPending = vm.leftPendingId !== null && vm.leftPendingId === tasId;

      let entry = rackTilePool.get(tasId);
      if (!entry) {
        const mesh = createTileMesh(ft, vm.okey, { interactive: true });
        myRackGroup.add(mesh);
        entry = { mesh, hitBox: mesh.userData._hitBox, slot };
        rackTilePool.set(tasId, entry);
      }

      entry.slot = slot;
      entry.hitBox.userData = { hitKind: 'rackTile', tasId, slot };
      updateTileVisual(entry.mesh, ft, vm.okey, {
        isSelected,
        draftIndex,
        isLeftPending,
      });

      // Sürüklenen taşı yerinden zıplatma
      if (drag.mode === 'DRAGGING' && drag.tasId === tasId) {
        continue;
      }

      slotPos(slot, entry.mesh.position);
      if (isSelected) {
        entry.mesh.position.y += 0.025;
      }
      entry.mesh.rotation.set(RACK_TILT_X, 0, 0);
    }

    // Artık elde olmayan taşları havuzdan kaldır
    for (const [id, entry] of Array.from(rackTilePool.entries())) {
      if (!activeIds.has(id)) {
        myRackGroup.remove(entry.mesh);
        if (entry.mesh.userData._frame) entry.mesh.userData._frame.material.dispose();
        rackTilePool.delete(id);
        if (drag.tasId === id) {
          cancelDrag();
        }
      }
    }
  }

  function layoutSeatMelds(seatNode, melds, vm) {
    if (melds.length === 0) return;

    function packRows(scale, pitch, gap, maxW) {
      const rows = [];
      let curRow = [];
      let curW = 0;
      for (let i = 0; i < melds.length; i++) {
        const md = melds[i];
        const count = Array.isArray(md.ordered) ? md.ordered.length : 0;
        const w = Math.max(1, count) * pitch;
        const extra = curRow.length > 0 ? gap : 0;
        if (curRow.length > 0 && curW + extra + w > maxW) {
          rows.push({ items: curRow, width: curW });
          curRow = [{ md, w }];
          curW = w;
        } else {
          curRow.push({ md, w });
          curW += extra + w;
        }
      }
      if (curRow.length > 0) rows.push({ items: curRow, width: curW });
      return rows;
    }

    let tileScale = 0.78;
    let pitch = 0.062;
    let gap = 0.040;
    let rowStep = 0.100;
    let rows = packRows(tileScale, pitch, gap, MELD_MAX_W);

    if (rows.length > 2) {
      tileScale = 0.65;
      pitch = 0.052;
      gap = 0.030;
      rowStep = 0.086;
      rows = packRows(tileScale, pitch, gap, MELD_MAX_W + 0.04);
    }

    // İlk sıra sahibinin ıstakasının hemen önünde; sonraki sıralar masa merkezine doğru
    const baseZ = MELD_BASE_Z;
    const trayDepth = TILE_H * tileScale + 0.014;
    const tileY = (TILE_D * tileScale) * 0.5 + 0.004;

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const z = baseZ - r * rowStep;
      let cursorX = -row.width * 0.5;

      for (let mi = 0; mi < row.items.length; mi++) {
        const { md, w } = row.items[mi];
        const centerX = cursorX + w * 0.5;
        const isCift = md.dizi && md.dizi.tur === 'Cift';
        const canAccept = Boolean(vm.canMeld && !isCift);

        // Dizi altlığı (işleme vurgusu)
        const trayGeo = new THREE.PlaneGeometry(w + 0.016, trayDepth);
        meldTrayGeos.push(trayGeo);
        const trayMesh = new THREE.Mesh(
          trayGeo,
          canAccept ? meldTrayAcceptMat : meldTrayNormalMat
        );
        trayMesh.rotation.x = -Math.PI / 2;
        trayMesh.position.set(centerX, 0.0025, z);
        seatNode.meldsGroup.add(trayMesh);

        // Dizi raycast isabet kutusu
        const hitGeo = new THREE.BoxGeometry(w + 0.024, 0.05, trayDepth + 0.016);
        meldTrayGeos.push(hitGeo);
        const hitBox = new THREE.Mesh(hitGeo, invisMat);
        hitBox.position.set(centerX, 0.025, z);
        hitBox.userData = {
          hitKind: 'tableMeld',
          masaDizi: md.indeks,
          canAccept,
        };
        seatNode.meldsGroup.add(hitBox);
        meldHitBoxes.push({ hitBox, trayMesh, masaDizi: md.indeks, canAccept });

        // Dizi içindeki taşlar (orderTableMeldTiles sırası)
        const tiles = md.ordered;
        for (let ti = 0; ti < tiles.length; ti++) {
          const { ft, rep } = normalizeMeldItem(tiles[ti]);
          if (!ft) continue;
          let mesh = meldTilePool.get(ft.id);
          if (!mesh) {
            mesh = createTileMesh(ft, vm.okey, { rep, interactive: false });
            meldTilePool.set(ft.id, mesh);
          } else {
            updateTileVisual(mesh, ft, vm.okey, { rep });
          }

          if (mesh.parent !== seatNode.meldsGroup) {
            if (mesh.parent) mesh.parent.remove(mesh);
            seatNode.meldsGroup.add(mesh);
          }

          const tx = cursorX + (ti + 0.5) * pitch;
          mesh.position.set(tx, tileY, z);
          mesh.rotation.set(-Math.PI / 2, 0, 0);
          mesh.scale.setScalar(tileScale);
        }

        cursorX += w + gap;
      }
    }
  }

  function updateMelds(vm) {
    clearMelds();

    const activeMeldTileIds = new Set();
    const bySeat = [[], [], [], []];
    const meldler = Array.isArray(vm.meldler) ? vm.meldler : [];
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

    for (let s = 0; s < 4; s++) {
      layoutSeatMelds(seatNodes[s], bySeat[s], vm);
    }

    for (const [id, mesh] of Array.from(meldTilePool.entries())) {
      if (!activeMeldTileIds.has(id)) {
        if (mesh.parent) mesh.parent.remove(mesh);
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
          _euler.set(0, off.ry * 0.25, 0);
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
        gostergeHolder.remove(gostergeMesh);
        gostergeMesh = null;
      }
      if (gDeger) {
        const fakeFt = { id: -1, tas: { Normal: { renk: gDeger.renk, sayi: gDeger.sayi } } };
        gostergeMesh = createTileMesh(fakeFt, null, { interactive: false });
        // Yüzü yukarı; sayının üstü masa merkezine (izleyen oyuncuya göre okunur yön)
        gostergeMesh.rotation.set(-Math.PI / 2, 0, 0);
        gostergeHolder.add(gostergeMesh);
      }
    }
    gostergeLabel.sprite.visible = Boolean(gostergeMesh);
    // Etiket göstergenin solunda, taşın üstünü kapatmaz
    gostergeLabel.sprite.position.set(GOSTERGE_POS.x - 0.16, 0.03, GOSTERGE_POS.z);
  }

  function rebuildPickTargets(vm) {
    pickTargets = [];
    acceptMeldTargets = [];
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

    // 4) Açılmış diziler
    for (let i = 0; i < meldHitBoxes.length; i++) {
      pickTargets.push(meldHitBoxes[i].hitBox);
      if (meldHitBoxes[i].canAccept) {
        acceptMeldTargets.push(meldHitBoxes[i].hitBox);
      }
    }

    // 5) Kendi atık bırakma bölgem
    if (vm.mySeat !== null && seatNodes[vm.mySeat]) {
      pickTargets.push(seatNodes[vm.mySeat].dropZone);
    }
  }

  function clearBoard() {
    cancelDrag();
    group.visible = false;
    clearMelds();
    for (const entry of rackTilePool.values()) {
      myRackGroup.remove(entry.mesh);
      if (entry.mesh.userData._frame) entry.mesh.userData._frame.material.dispose();
    }
    rackTilePool.clear();
    for (const mesh of meldTilePool.values()) {
      if (mesh.parent) mesh.parent.remove(mesh);
    }
    meldTilePool.clear();
    hideGhosts();
    leftLabel.sprite.visible = false;
    leftLabelIdle.sprite.visible = false;
    discardLabel.sprite.visible = false;
    gostergeLabel.sprite.visible = false;
    for (let s = 0; s < 4; s++) {
      const node = seatNodes[s];
      node.oppTiles.count = 0;
      node.oppTiles.instanceMatrix.needsUpdate = true;
      node.discardUnderStack.count = 0;
      node.discardUnderStack.instanceMatrix.needsUpdate = true;
      node.discardGlow.visible = false;
      node.dropZone.visible = false;
      if (node.discardTopMesh) {
        node.discardGroup.remove(node.discardTopMesh);
        node.discardTopMesh = null;
        node.discardTopKey = '';
      }
    }
    if (gostergeMesh) {
      gostergeHolder.remove(gostergeMesh);
      gostergeMesh = null;
      lastGostergeKey = '';
    }
    pickTargets = [];
    acceptMeldTargets = [];
  }

  function update(vm, _dt) {
    lastVm = vm;

    if (!vm || !vm.hasActiveGame) {
      if (group.visible) {
        clearBoard();
      }
      lastVersion = vm ? vm.version : -1;
      return;
    }

    group.visible = true;
    animatePulse(_dt);
    if (vm.version === lastVersion) return;
    lastVersion = vm.version;

    const isGame = vm.phase === 'game';

    // 4 koltuk: rakip sırtları, atık yığınları, atık bırakma bölgesi, isim etiketleri
    for (let s = 0; s < 4; s++) {
      const node = seatNodes[s];
      const seat = vm.seats[s];
      const isMinePlaying = isGame && s === vm.mySeat;

      updateOpponentRack(node, seat.handCount, !isMinePlaying);
      updateDiscardPile(
        node,
        seat,
        vm.okey,
        isGame && s === vm.leftSeat && vm.canTakeLeft
      );

      // Kendi atık alanım (sağımda) oyun boyunca görünür; atabileceğim anda parlak
      node.dropZone.visible = Boolean(isMinePlaying);
      if (!drag.hoverDiscard) {
        node.dropZone.material = vm.canPlay ? discardZoneMat : discardZoneIdleMat;
      }

      // Otururken kendi isim etiketim kameranın tam önünü kapatmasın diye gizlenir
      node.nameSprite.visible = !isMinePlaying && seat.occupied;
      const nameSig = `${seat.occupied}:${seat.isMine}:${seat.name}:${seat.handCount}:${seat.openType}:${seat.isTurn}:${seat.isDealer}:${seat.away}`;
      if (nameSig !== node.lastNameSig) {
        node.lastNameSig = nameSig;
        drawSeatNameplate(node.nameCanvas, node.nameCtx, seat);
        node.nameTex.needsUpdate = true;
      }
    }

    updateMyRack(vm);
    updateMelds(vm);
    updateCenter(vm);
    updatePileLabels(vm);
    rebuildPickTargets(vm);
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
      seatLocalToGroup(vm.leftSeat, DISCARD_X, 0.13, DISCARD_Z, leftLabel.sprite.position);
      leftLabelIdle.sprite.position.copy(leftLabel.sprite.position);
    }

    const mineOk = isGame && vm.mySeat !== null && vm.mySeat >= 0 && vm.mySeat < 4;
    discardLabel.sprite.visible = Boolean(mineOk && vm.canPlay);
    if (mineOk) {
      seatLocalToGroup(vm.mySeat, DISCARD_X, 0.13, DISCARD_Z, discardLabel.sprite.position);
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
    cancelDrag();
    clearBoard();
    domElement.removeEventListener('pointerdown', onPointerDown);
    domElement.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);

    underStackGeo.dispose();
    deckSlabGeo.dispose();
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
    slotHighlightMat.dispose();
    meldTrayNormalMat.dispose();
    meldTrayAcceptMat.dispose();
    meldTrayHoverMat.dispose();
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
