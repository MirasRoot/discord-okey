import * as THREE from 'three';
import {
  ARCH_APEX_Y,
  ARCH_CENTER_Z,
  ARCH_RADIUS,
  ARCH_SPRING_Y,
  BOX_COLLIDERS,
  CIRCLE_COLLIDERS,
  DIVIDER_HALF_T,
  DIVIDER_X,
  DOOR_Z_MAX,
  DOOR_Z_MIN,
  GAME_ZONES,
  INTERIOR_WALLS,
  MAP_LIMIT_X,
  MAP_LIMIT_Z,
  PLAYER_RADIUS,
  SEMAVER_COUNTER,
  WALL_HEIGHT,
  WALL_X,
  WALL_Z,
} from './constants.js';
import { crossesDivider } from './walls.js';
import { StaticBatch, boxGeo } from './world-batch.js';
import { buildEmmi } from './world-emmi.js';
import { buildKahvehane } from './world-kahvehane.js';
import { C, createWorldMaterials } from './world-materials.js';
import { buildSalon } from './world-salon.js';
import { setSceneTextureQuality } from './world-textures.js';
import { isCameraNearHanging } from './kamera-kisit.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

const BOX_EJECT_EPS = 1e-9;
const _collisionState = { x: 0, z: 0 };

function ejectFromExpandedBox(state, box) {
  const xMin = box.x - box.halfW;
  const xMax = box.x + box.halfW;
  const zMin = box.z - box.halfD;
  const zMax = box.z + box.halfD;

  const cx = clamp(state.x, xMin, xMax);
  const cz = clamp(state.z, zMin, zMax);
  const dx = state.x - cx;
  const dz = state.z - cz;
  const distSq = dx * dx + dz * dz;

  const insideCore = state.x >= xMin && state.x <= xMax && state.z >= zMin && state.z <= zMax;
  const thresh = PLAYER_RADIUS - BOX_EJECT_EPS;
  if (!insideCore && distSq >= thresh * thresh) {
    return false;
  }

  if (!insideCore && distSq > 1e-18) {
    const dist = Math.sqrt(distSq);
    const nx = cx + (dx / dist) * PLAYER_RADIUS;
    const nz = cz + (dz / dist) * PLAYER_RADIUS;
    if (nx >= -MAP_LIMIT_X && nx <= MAP_LIMIT_X && nz >= -MAP_LIMIT_Z && nz <= MAP_LIMIT_Z) {
      state.x = nx;
      state.z = nz;
      return true;
    }
  }

  const minX = xMin - PLAYER_RADIUS;
  const maxX = xMax + PLAYER_RADIUS;
  const minZ = zMin - PLAYER_RADIUS;
  const maxZ = zMax + PLAYER_RADIUS;

  const candidates = [
    [Math.abs(state.x - minX), minX, state.z, minX >= -MAP_LIMIT_X && minX <= MAP_LIMIT_X],
    [Math.abs(maxX - state.x), maxX, state.z, maxX >= -MAP_LIMIT_X && maxX <= MAP_LIMIT_X],
    [Math.abs(state.z - minZ), state.x, minZ, minZ >= -MAP_LIMIT_Z && minZ <= MAP_LIMIT_Z],
    [Math.abs(maxZ - state.z), state.x, maxZ, maxZ >= -MAP_LIMIT_Z && maxZ <= MAP_LIMIT_Z],
  ];

  let best = null;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (c[3] && (!best || c[0] < best[0])) {
      best = c;
    }
  }
  if (!best) {
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!best || c[0] < best[0]) {
        best = c;
      }
    }
  }
  if (best) {
    state.x = clamp(best[1], -MAP_LIMIT_X, MAP_LIMIT_X);
    state.z = clamp(best[2], -MAP_LIMIT_Z, MAP_LIMIT_Z);
    return true;
  }
  return false;
}

// Duvar, masalar, tezgâh ve dekor için çarpışma çözümü (sunucuyla uyumlu yuvarlatılmış kutu + iç duvar geçiş koruması)
export function resolvePlayerCollisions(pos, prev) {
  const hasPrev = Boolean(prev && Number.isFinite(prev.x) && Number.isFinite(prev.z));
  let startX = pos.x;
  const startZ = pos.z;
  if (hasPrev && crossesDivider(prev.x, prev.z, startX, startZ)) {
    const side = prev.x >= DIVIDER_X ? 1 : -1;
    startX = DIVIDER_X + side * (DIVIDER_HALF_T + PLAYER_RADIUS);
  }

  _collisionState.x = clamp(startX, -MAP_LIMIT_X, MAP_LIMIT_X);
  _collisionState.z = clamp(startZ, -MAP_LIMIT_Z, MAP_LIMIT_Z);

  // Yuvarlatılmış kutu itme
  for (let i = 0; i < BOX_COLLIDERS.length; i++) {
    ejectFromExpandedBox(_collisionState, BOX_COLLIDERS[i]);
  }

  // Dairesel engellerden itme
  for (let i = 0; i < CIRCLE_COLLIDERS.length; i++) {
    const c = CIRCLE_COLLIDERS[i];
    const dx = _collisionState.x - c.x;
    const dz = _collisionState.z - c.z;
    const minDist = PLAYER_RADIUS + c.r;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDist * minDist) {
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = minDist - dist;
        _collisionState.x += (dx / dist) * push;
        _collisionState.z += (dz / dist) * push;
      } else {
        _collisionState.x += minDist;
      }
    }
  }

  if (hasPrev && crossesDivider(prev.x, prev.z, _collisionState.x, _collisionState.z)) {
    const side = prev.x >= DIVIDER_X ? 1 : -1;
    _collisionState.x = DIVIDER_X + side * (DIVIDER_HALF_T + PLAYER_RADIUS);
  }

  _collisionState.x = clamp(_collisionState.x, -MAP_LIMIT_X, MAP_LIMIT_X);
  _collisionState.z = clamp(_collisionState.z, -MAP_LIMIT_Z, MAP_LIMIT_Z);

  // Harita sınırı kırpması veya dairesel itme konumu bir kutunun içine soktuysa dış kenara çıkar (en fazla 4 tur)
  for (let round = 0; round < 4; round++) {
    let moved = false;
    for (let i = 0; i < BOX_COLLIDERS.length; i++) {
      if (ejectFromExpandedBox(_collisionState, BOX_COLLIDERS[i])) {
        moved = true;
      }
    }
    _collisionState.x = clamp(_collisionState.x, -MAP_LIMIT_X, MAP_LIMIT_X);
    _collisionState.z = clamp(_collisionState.z, -MAP_LIMIT_Z, MAP_LIMIT_Z);
    if (!moved) {
      break;
    }
  }

  pos.x = _collisionState.x;
  pos.z = _collisionState.z;
}

// Düşük donanım (dokunmatik küçük ekran ya da az çekirdek): daha az ışık, küçük gölge haritası
export function isLowEnd() {
  try {
    const touchSmall =
      (navigator.maxTouchPoints || 0) > 0 && Math.min(window.screen.width, window.screen.height) < 820;
    const fewCores = (navigator.hardwareConcurrency || 8) <= 4;
    return touchSmall || fewCores;
  } catch {
    return false;
  }
}

function makeArchSpandrelGeo(radius, topHeight, tileScale, wainscotY, springY) {
  const sh = new THREE.Shape();
  sh.moveTo(-radius, 0);
  sh.lineTo(-radius, topHeight);
  sh.lineTo(radius, topHeight);
  sh.lineTo(radius, 0);
  sh.absarc(0, 0, radius, 0, Math.PI, false);
  const geo = new THREE.ShapeGeometry(sh, 32);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  if (pos && uv) {
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i);
      const v = pos.getY(i);
      uv.setXY(i, (u + radius) / tileScale, (v + springY - wainscotY) / tileScale);
    }
    uv.needsUpdate = true;
  }
  return geo;
}

function addArchRing(batch, key, color, x, springY, centerZ, radius, thickX, radialT, segments = 32) {
  const dTheta = Math.PI / segments;
  const rOut = radius + radialT / 2;
  const segLen = 2 * rOut * Math.tan(dTheta / 2) + 0.006;
  const geo = boxGeo(thickX, segLen, radialT);
  for (let i = 0; i < segments; i++) {
    const theta = (i + 0.5) * dTheta;
    const y = springY + radius * Math.sin(theta);
    const z = centerZ + radius * Math.cos(theta);
    batch.add(key, geo, color, x, y, z, -theta, 0, 0);
  }
}

// Mekân 4 kabuğu: 2 zemin (kahvehane parke + salon halı), 42×24 dış duvarlar, kemerli iç duvar,
// koyu ahşap tavan + kirişler, ışıklar ve alt sahne modülleri (kahvehane, Emmi köşesi, oyun salonu).
export function buildWorld(scene) {
  const lowEnd = isLowEnd();
  setSceneTextureQuality({ anisotropy: lowEnd ? 1 : 4 });

  // Loş, sıcak iç mekân atmosferi
  scene.background = new THREE.Color(0x1a110b);
  scene.fog = new THREE.Fog(0x1a110b, 30, 72);

  // --- Işıklar (PLAN-MEKAN4 §4: yeni ışık yok; 4 nokta ışık yeni konum/mesafelerde, keyLight ±22) ---
  scene.add(new THREE.HemisphereLight(0xffd6a6, 0x3a2416, lowEnd ? 0.95 : 0.7));

  const keyLight = new THREE.DirectionalLight(0xffd3a0, 1.25);
  keyLight.position.set(9, 22, 12);
  keyLight.castShadow = true;
  const sm = lowEnd ? 512 : 1024;
  keyLight.shadow.mapSize.set(sm, sm);
  keyLight.shadow.camera.near = 4;
  keyLight.shadow.camera.far = 55;
  keyLight.shadow.camera.left = -22;
  keyLight.shadow.camera.right = 22;
  keyLight.shadow.camera.top = 20;
  keyLight.shadow.camera.bottom = -20;
  keyLight.shadow.bias = -0.0006;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const pointDefs = [
    { x: 6.0, y: 3.3, z: -1.5, color: 0xffc27a, intensity: 22, distance: 12 }, // okey salonu
    { x: SEMAVER_COUNTER.x, y: 2.9, z: SEMAVER_COUNTER.z + 2.2, color: 0xffb066, intensity: 12, distance: 9 }, // çay ocağı (3.0, 2.9, -9.1)
    { x: GAME_ZONES.bilardo.x, y: 2.5, z: GAME_ZONES.bilardo.z, color: 0xffe0a0, intensity: 10, distance: 9 }, // bilardo (-12.5, 2.5, -6.5)
    { x: -14.0, y: 3.0, z: 2.0, color: 0xff9f6a, intensity: 16, distance: 11 }, // oyun salonu
  ];
  const pointLights = pointDefs.map((d, i) => {
    const pl = new THREE.PointLight(d.color, d.intensity, d.distance, 2);
    pl.position.set(d.x, d.y, d.z);
    if (lowEnd && i >= 2) pl.visible = false;
    scene.add(pl);
    return pl;
  });

  const mats = createWorldMaterials();

  const WX = WALL_X; // 21.0 (42 m oda eni)
  const WZ = WALL_Z; // 12.0 (24 m oda boyu)
  const H = WALL_HEIGHT; // 4.4
  const depthZ = WZ * 2; // 24.0
  const WAINSCOT_KAHVE = 1.15;
  const WAINSCOT_SALON = 1.0;
  const EMMI_PANEL_Z1 = -5.0; // doğu duvarında Emmi tam boy ahşap panelinin güney sınırı
  const KAHVE_MIN_X = DIVIDER_X + DIVIDER_HALF_T; // -4.8
  const SALON_MAX_X = DIVIDER_X - DIVIDER_HALF_T; // -5.2

  // --- 1) Zeminler: dış karanlık düzlem + 2 oda zemini (kahvehane tek mesh parke, salon salon_hali) ---
  const outerGround = new THREE.Mesh(
    new THREE.PlaneGeometry(140, 140),
    new THREE.MeshBasicMaterial({ color: 0x120c08 })
  );
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = -0.03;
  outerGround.matrixAutoUpdate = false;
  outerGround.updateMatrix();
  scene.add(outerGround);

  function addStaticFloor(width, x, material) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depthZ), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0, 0);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    scene.add(mesh);
  }
  // Kahvehane zemini (x: DIVIDER_X..WX) ve salon zemini (x: -WX..DIVIDER_X) kapı eşiğinde kesintisiz birleşir
  addStaticFloor(WX - DIVIDER_X, (DIVIDER_X + WX) / 2, mats.parkeFloor);
  addStaticFloor(DIVIDER_X + WX, (-WX + DIVIDER_X) / 2, mats.salonFloor);

  // --- 2) Gruplar: duvarlar (gölge vermez) ve tavan sarkan öğeleri ---
  const wallGroup = new THREE.Group();
  scene.add(wallGroup);
  const ceilingGroup = new THREE.Group(); // kamera tavanın üstüne çıkınca gizlenen sarkan öğeler
  scene.add(ceilingGroup);
  const fans = [];

  const wallBatch = new StaticBatch();

  // Dış duvar taşıyıcı kabuğu (42×24)
  const spanX = WX * 2 + 0.8;
  wallBatch.box('matte', spanX, H, 0.4, 0, H / 2, -WZ - 0.2, C.woodDeep);
  wallBatch.box('matte', spanX, H, 0.4, 0, H / 2, WZ + 0.2, C.woodDeep);
  wallBatch.box('matte', 0.4, H, depthZ, -WX - 0.2, H / 2, 0, C.mahoganyDark);
  wallBatch.box('matte', 0.4, H, depthZ, WX + 0.2, H / 2, 0, C.woodDeep);

  // --- 2a) Kahvehane dış duvar yüzleri (alt 1.15 m koyu çıtalı lambri, üstü siva_tutun, ince tahta korniş) ---
  const kahveW = WX - KAHVE_MIN_X; // 25.8
  const kahveCx = (KAHVE_MIN_X + WX) / 2; // 8.1
  const kahveUpperH = H - WAINSCOT_KAHVE; // 3.25
  const kahveUpperY = WAINSCOT_KAHVE + kahveUpperH / 2;

  // Kuzey duvarı kahvehane bölümü (x: -4.8..21.0, z = -12)
  wallBatch.box('matte', kahveW, WAINSCOT_KAHVE, 0.02, kahveCx, WAINSCOT_KAHVE / 2, -WZ + 0.01, C.lambriBg);
  {
    let k = 0;
    for (let x = KAHVE_MIN_X + 0.2; x < WX - 0.1; x += 0.35) {
      wallBatch.box(
        'matte',
        0.06,
        WAINSCOT_KAHVE - 0.08,
        0.022,
        x,
        WAINSCOT_KAHVE / 2,
        -WZ + 0.024,
        k++ % 2 ? C.lambriSlat2 : C.lambriSlat1
      );
    }
  }
  wallBatch.box('gloss', kahveW, 0.06, 0.06, kahveCx, WAINSCOT_KAHVE, -WZ + 0.03, C.woodDark);
  wallBatch.planeUV('sivaTutun', kahveW, kahveUpperH, kahveCx, kahveUpperY, -WZ + 0.008, 0xffffff, 0, 0, 0, kahveW / 2.6, kahveUpperH / 2.6);
  wallBatch.box('matte', kahveW, 0.1, 0.08, kahveCx, H - 0.055, -WZ + 0.04, C.cornice);

  // Güney duvarı kahvehane bölümü (x: -4.8..21.0, z = +12; x 4.8..7.2 sokak kapısı için pervaz/çıta bırakılır)
  wallBatch.box('matte', kahveW, WAINSCOT_KAHVE, 0.02, kahveCx, WAINSCOT_KAHVE / 2, WZ - 0.01, C.lambriBg);
  {
    const doorMinX = 4.78;
    const doorMaxX = 7.22;
    let k = 0;
    for (let x = KAHVE_MIN_X + 0.2; x < WX - 0.1; x += 0.35) {
      if (x > doorMinX && x < doorMaxX) continue;
      wallBatch.box(
        'matte',
        0.06,
        WAINSCOT_KAHVE - 0.08,
        0.022,
        x,
        WAINSCOT_KAHVE / 2,
        WZ - 0.024,
        k++ % 2 ? C.lambriSlat2 : C.lambriSlat1
      );
    }
    const leftLen = doorMinX - KAHVE_MIN_X;
    const rightLen = WX - doorMaxX;
    wallBatch.box('gloss', leftLen, 0.06, 0.06, (KAHVE_MIN_X + doorMinX) / 2, WAINSCOT_KAHVE, WZ - 0.03, C.woodDark);
    wallBatch.box('gloss', rightLen, 0.06, 0.06, (doorMaxX + WX) / 2, WAINSCOT_KAHVE, WZ - 0.03, C.woodDark);
  }
  wallBatch.planeUV('sivaTutun', kahveW, kahveUpperH, kahveCx, kahveUpperY, WZ - 0.008, 0xffffff, 0, Math.PI, 0, kahveW / 2.6, kahveUpperH / 2.6);
  wallBatch.box('matte', kahveW, 0.1, 0.08, kahveCx, H - 0.055, WZ - 0.04, C.cornice);

  // Doğu duvarı kahvehane bölümü (z: -5..12; z -12..-5 Emmi köşesinin tam boy dikey çıtalı paneline aittir)
  {
    const eastLen = WZ - EMMI_PANEL_Z1; // 17.0
    const eastCz = (EMMI_PANEL_Z1 + WZ) / 2; // 3.5
    wallBatch.box('matte', 0.02, WAINSCOT_KAHVE, eastLen, WX - 0.01, WAINSCOT_KAHVE / 2, eastCz, C.lambriBg);
    let k = 0;
    for (let z = EMMI_PANEL_Z1 + 0.2; z < WZ - 0.1; z += 0.35) {
      wallBatch.box(
        'matte',
        0.022,
        WAINSCOT_KAHVE - 0.08,
        0.06,
        WX - 0.024,
        WAINSCOT_KAHVE / 2,
        z,
        k++ % 2 ? C.lambriSlat2 : C.lambriSlat1
      );
    }
    wallBatch.box('gloss', 0.06, 0.06, eastLen, WX - 0.03, WAINSCOT_KAHVE, eastCz, C.woodDark);
    wallBatch.planeUV('sivaTutun', eastLen, kahveUpperH, WX - 0.008, kahveUpperY, eastCz, 0xffffff, 0, -Math.PI / 2, 0, eastLen / 2.6, kahveUpperH / 2.6);
    wallBatch.box('matte', 0.08, 0.1, eastLen, WX - 0.04, H - 0.055, eastCz, C.cornice);
  }

  // --- 2b) Oyun salonu dış duvar yüzleri (alt 1.0 m çerçeveli maun lambri + pirinç çıta, üstü salon_duvar) ---
  const salonW = SALON_MAX_X + WX; // 15.8
  const salonCx = (-WX + SALON_MAX_X) / 2; // -13.1
  const salonUpperH = H - WAINSCOT_SALON; // 3.4
  const salonUpperY = WAINSCOT_SALON + salonUpperH / 2;

  // Kuzey duvarı salon bölümü (x: -21..-5.2, z = -12)
  wallBatch.box('matte', salonW, WAINSCOT_SALON, 0.024, salonCx, WAINSCOT_SALON / 2, -WZ + 0.012, C.mahogany);
  for (let x = -WX + 0.9; x < SALON_MAX_X - 0.5; x += 1.6) {
    wallBatch.box('gloss', 1.2, 0.64, 0.018, x, 0.5, -WZ + 0.028, C.mahoganyDark);
  }
  wallBatch.box('gloss', salonW, 0.06, 0.06, salonCx, WAINSCOT_SALON, -WZ + 0.03, C.mahoganyDark);
  wallBatch.box('metal', salonW, 0.024, 0.024, salonCx, WAINSCOT_SALON + 0.045, -WZ + 0.014, C.brass);
  wallBatch.box('metal', salonW, 0.024, 0.022, salonCx, 3.85, -WZ + 0.014, C.brass);
  wallBatch.planeUV('salonDuvar', salonW, salonUpperH, salonCx, salonUpperY, -WZ + 0.008, 0xffffff, 0, 0, 0, salonW / 2.2, salonUpperH / 2.2);
  wallBatch.box('matte', salonW, 0.12, 0.09, salonCx, H - 0.065, -WZ + 0.045, C.mahoganyDark);

  // Güney duvarı salon bölümü (x: -21..-5.2, z = +12)
  wallBatch.box('matte', salonW, WAINSCOT_SALON, 0.024, salonCx, WAINSCOT_SALON / 2, WZ - 0.012, C.mahogany);
  for (let x = -WX + 0.9; x < SALON_MAX_X - 0.5; x += 1.6) {
    wallBatch.box('gloss', 1.2, 0.64, 0.018, x, 0.5, WZ - 0.028, C.mahoganyDark);
  }
  wallBatch.box('gloss', salonW, 0.06, 0.06, salonCx, WAINSCOT_SALON, WZ - 0.03, C.mahoganyDark);
  wallBatch.box('metal', salonW, 0.024, 0.024, salonCx, WAINSCOT_SALON + 0.045, WZ - 0.014, C.brass);
  wallBatch.box('metal', salonW, 0.024, 0.022, salonCx, 3.85, WZ - 0.014, C.brass);
  wallBatch.planeUV('salonDuvar', salonW, salonUpperH, salonCx, salonUpperY, WZ - 0.008, 0xffffff, 0, Math.PI, 0, salonW / 2.2, salonUpperH / 2.2);
  wallBatch.box('matte', salonW, 0.12, 0.09, salonCx, H - 0.065, WZ - 0.045, C.mahoganyDark);

  // Batı duvarı salon bölümü (x = -21, z: -12..12)
  wallBatch.box('matte', 0.024, WAINSCOT_SALON, depthZ, -WX + 0.012, WAINSCOT_SALON / 2, 0, C.mahogany);
  for (let z = -WZ + 0.9; z < WZ - 0.5; z += 1.6) {
    wallBatch.box('gloss', 0.018, 0.64, 1.2, -WX + 0.028, 0.5, z, C.mahoganyDark);
  }
  wallBatch.box('gloss', 0.06, 0.06, depthZ, -WX + 0.03, WAINSCOT_SALON, 0, C.mahoganyDark);
  wallBatch.box('metal', 0.024, 0.024, depthZ, -WX + 0.014, WAINSCOT_SALON + 0.045, 0, C.brass);
  wallBatch.box('metal', 0.022, 0.024, depthZ, -WX + 0.014, 3.85, 0, C.brass);
  wallBatch.planeUV('salonDuvar', depthZ, salonUpperH, -WX + 0.008, salonUpperY, 0, 0xffffff, 0, Math.PI / 2, 0, depthZ / 2.2, salonUpperH / 2.2);
  wallBatch.box('matte', 0.09, 0.12, depthZ, -WX + 0.045, H - 0.065, 0, C.mahoganyDark);

  // --- 2c) Kemerli iç duvar (INTERIOR_WALLS: kuzey parça, güney parça, kemer spandreli; iki yüz farklı malzeme) ---
  for (const seg of INTERIOR_WALLS) {
    const w = seg.maxX - seg.minX;
    const h = seg.maxY - seg.minY;
    const d = seg.maxZ - seg.minZ;
    const cx = (seg.minX + seg.maxX) / 2;
    const cy = (seg.minY + seg.maxY) / 2;
    const cz = (seg.minZ + seg.maxZ) / 2;
    const isFullHeight = !seg.isArchSpandrel && seg.minY < WAINSCOT_KAHVE;

    // Duvar çekirdeği (yüz düzlemlerinden 8 mm içeride — z-fighting olmaz; spandrelde yalnız tepe üstü şerit)
    if (isFullHeight) {
      wallBatch.box('matte', w - 0.016, h, d, cx, cy, cz, C.woodDeep);
    } else if (H > ARCH_APEX_Y) {
      const topStripH = H - ARCH_APEX_Y;
      wallBatch.box('matte', w - 0.016, topStripH, d, cx, ARCH_APEX_Y + topStripH / 2, cz, C.woodDeep);
    }

    // Kahvehane yüzü (+X, x = seg.maxX = -4.8): sıva + alt lambri (veya kemer spandreli)
    if (isFullHeight) {
      wallBatch.box('matte', 0.016, WAINSCOT_KAHVE, d, seg.maxX - 0.002, WAINSCOT_KAHVE / 2, cz, C.lambriBg);
      let k = 0;
      for (let z = seg.minZ + 0.2; z < seg.maxZ - 0.15; z += 0.35) {
        wallBatch.box(
          'matte',
          0.014,
          WAINSCOT_KAHVE - 0.08,
          0.06,
          seg.maxX + 0.008,
          WAINSCOT_KAHVE / 2,
          z,
          k++ % 2 ? C.lambriSlat2 : C.lambriSlat1
        );
      }
      wallBatch.box('gloss', 0.034, 0.06, d, seg.maxX + 0.007, WAINSCOT_KAHVE, cz, C.woodDark);
      const upperH = seg.maxY - WAINSCOT_KAHVE;
      wallBatch.planeUV(
        'sivaTutun',
        d,
        upperH,
        seg.maxX,
        WAINSCOT_KAHVE + upperH / 2,
        cz,
        0xffffff,
        0,
        Math.PI / 2,
        0,
        d / 2.6,
        upperH / 2.6
      );
    } else {
      // Kemer spandreli kahvehane yüzü (+X)
      const spandrelKahve = makeArchSpandrelGeo(ARCH_RADIUS, h, 2.6, WAINSCOT_KAHVE, ARCH_SPRING_Y);
      wallBatch.add('sivaTutun', spandrelKahve, 0xffffff, seg.maxX, ARCH_SPRING_Y, cz, 0, Math.PI / 2, 0);
      spandrelKahve.dispose();
    }
    wallBatch.box('matte', 0.06, 0.1, d, seg.maxX + 0.025, H - 0.055, cz, C.cornice);

    // Oyun salonu yüzü (-X, x = seg.minX = -5.2): maun lambri + pirinç çıta + salon duvarı.
    // Bu yüz anahtar ışığı (+X yönünden) hiç almadığından lambri bir ton açık maunla boyanır.
    if (isFullHeight) {
      wallBatch.box('matte', 0.016, WAINSCOT_SALON, d, seg.minX + 0.002, WAINSCOT_SALON / 2, cz, C.mahoganyLight);
      for (let z = seg.minZ + 0.9; z <= seg.maxZ - 0.85; z += 1.6) {
        wallBatch.box('gloss', 0.014, 0.64, 1.2, seg.minX - 0.007, 0.5, z, C.mahogany);
      }
      wallBatch.box('gloss', 0.034, 0.06, d, seg.minX - 0.007, WAINSCOT_SALON, cz, C.mahogany);
      wallBatch.box('metal', 0.02, 0.024, d, seg.minX - 0.006, WAINSCOT_SALON + 0.045, cz, C.brass);
      wallBatch.box('metal', 0.018, 0.024, d, seg.minX - 0.006, 3.85, cz, C.brass);
      const upperH = seg.maxY - WAINSCOT_SALON;
      wallBatch.planeUV(
        'salonDuvar',
        d,
        upperH,
        seg.minX,
        WAINSCOT_SALON + upperH / 2,
        cz,
        0xffffff,
        0,
        -Math.PI / 2,
        0,
        d / 2.2,
        upperH / 2.2
      );
    } else {
      // Kemer spandreli salon yüzü (-X)
      const spandrelSalon = makeArchSpandrelGeo(ARCH_RADIUS, h, 2.2, WAINSCOT_SALON, ARCH_SPRING_Y);
      wallBatch.add('salonDuvar', spandrelSalon, 0xffffff, seg.minX, ARCH_SPRING_Y, cz, 0, -Math.PI / 2, 0);
      spandrelSalon.dispose();
    }
    wallBatch.box('matte', 0.06, 0.12, d, seg.minX - 0.025, H - 0.065, cz, C.mahoganyDark);
  }

  // Kemer sövesi/pervazı (kahvehane yüzü oymalı ahşap, salon yüzü maun + pirinç, yerde 3.6 m pirinç eşik)
  {
    const doorW = DOOR_Z_MAX - DOOR_Z_MIN;
    const wallT = DIVIDER_HALF_T * 2;
    // İç yan söve dikmeleri (y 0..ARCH_SPRING_Y) ve yarım daire kemer karnı (intrados)
    wallBatch.box('gloss', wallT + 0.02, ARCH_SPRING_Y, 0.04, DIVIDER_X, ARCH_SPRING_Y / 2, DOOR_Z_MIN + 0.02, C.woodDeep);
    wallBatch.box('gloss', wallT + 0.02, ARCH_SPRING_Y, 0.04, DIVIDER_X, ARCH_SPRING_Y / 2, DOOR_Z_MAX - 0.02, C.woodDeep);
    addArchRing(wallBatch, 'gloss', C.woodDeep, DIVIDER_X, ARCH_SPRING_Y, ARCH_CENTER_Z, ARCH_RADIUS - 0.018, wallT + 0.02, 0.044, 32);

    // Kahvehane yüzü ahşap dikme ve kemer pervazı
    wallBatch.box('gloss', 0.045, ARCH_SPRING_Y, 0.12, KAHVE_MIN_X + 0.02, ARCH_SPRING_Y / 2, DOOR_Z_MIN - 0.05, C.woodDark);
    wallBatch.box('gloss', 0.045, ARCH_SPRING_Y, 0.12, KAHVE_MIN_X + 0.02, ARCH_SPRING_Y / 2, DOOR_Z_MAX + 0.05, C.woodDark);
    addArchRing(wallBatch, 'gloss', C.woodDark, KAHVE_MIN_X + 0.022, ARCH_SPRING_Y, ARCH_CENTER_Z, ARCH_RADIUS + 0.05, 0.05, 0.12, 32);

    // Salon yüzü maun dikme ve kemer pervazı + ince pirinç kemer hatı
    wallBatch.box('gloss', 0.045, ARCH_SPRING_Y, 0.12, SALON_MAX_X - 0.02, ARCH_SPRING_Y / 2, DOOR_Z_MIN - 0.05, C.mahogany);
    wallBatch.box('gloss', 0.045, ARCH_SPRING_Y, 0.12, SALON_MAX_X - 0.02, ARCH_SPRING_Y / 2, DOOR_Z_MAX + 0.05, C.mahogany);
    addArchRing(wallBatch, 'gloss', C.mahogany, SALON_MAX_X - 0.022, ARCH_SPRING_Y, ARCH_CENTER_Z, ARCH_RADIUS + 0.05, 0.05, 0.12, 32);
    wallBatch.box('metal', 0.02, ARCH_SPRING_Y, 0.024, SALON_MAX_X - 0.042, ARCH_SPRING_Y / 2, DOOR_Z_MIN - 0.01, C.brass);
    wallBatch.box('metal', 0.02, ARCH_SPRING_Y, 0.024, SALON_MAX_X - 0.042, ARCH_SPRING_Y / 2, DOOR_Z_MAX + 0.01, C.brass);
    addArchRing(wallBatch, 'metal', C.brass, SALON_MAX_X - 0.042, ARCH_SPRING_Y, ARCH_CENTER_Z, ARCH_RADIUS + 0.01, 0.02, 0.024, 32);

    // Pirinç eşik (3.6 m)
    wallBatch.box('metal', wallT + 0.06, 0.012, doorW, DIVIDER_X, 0.006, ARCH_CENTER_Z, C.brass);
  }

  // --- 3) Tavan: tüm 42×24 oda koyu ahşap + tavan kirişleri (her 3 m) ---
  {
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(WX * 2, depthZ), mats.ceiling);
    ceiling.rotation.x = Math.PI / 2; // normal aşağı (-y); kamera üstteyken arkası görünmez
    ceiling.position.set(0, H - 0.005, 0);
    ceiling.matrixAutoUpdate = false;
    ceiling.updateMatrix();
    scene.add(ceiling);
  }

  const ceilingBeams = new StaticBatch();
  // Kahvehane tavan kirişleri (her 3 m; avize, hoparlör ve vantilatörlerle çakışmaz)
  for (let x = -2.0; x <= 19.0; x += 3.0) {
    ceilingBeams.box('matte', 0.18, 0.16, depthZ, x, H - 0.085, 0, C.beamWood);
  }
  // Oyun salonu tavan kirişleri (maun)
  for (const x of [-17.0, -13.0, -9.0]) {
    ceilingBeams.box('matte', 0.16, 0.14, depthZ, x, H - 0.075, 0, C.mahoganyDark);
  }

  wallBatch.build(wallGroup, mats.wall);
  ceilingBeams.build(ceilingGroup, mats.ceilingBatch);

  // --- 4) Bölge modülleri (her biri kendi StaticBatch'iyle) ---
  // Sarkan tavan öğeleri: {x, z, r (yatay yarıçap), yMin (en alt nokta)}; kamera yakınındaysa tavan grubu gizlenir
  const hanging = [];
  const ctx = { scene, wallGroup, ceilingGroup, mats, C, fans, hanging };
  const { tvScreen, okeyDecorGroups } = buildKahvehane(ctx);
  buildEmmi(ctx);
  buildSalon(ctx);

  return {
    tvScreen, // YouTube TV dokusu bu ekrana bağlanır (tv.js)
    // Kare başı: tavan vantilatörleri döner (gizliyken atlanır)
    update(dt) {
      if (!ceilingGroup.visible) return;
      const step = (Number.isFinite(dt) ? dt : 0) * 2.4;
      for (let i = 0; i < fans.length; i++) fans[i].rotation.y -= step;
    },
    // Kamera tavan seviyesine yaklaşınca/üstüne çıkınca sarkan öğeler (kirişler, vantilatör, avize, hoparlör) gizlenir
    setCeilingVisible(visible) {
      ceilingGroup.visible = Boolean(visible);
    },
    // Kamera bir sarkan öğenin yatay yarıçapı (+pay) içinde ve onun alt ucunun yakınında/üstündeyse tavan öğeleri gizlenir
    updateCeilingForCamera(pos) {
      ceilingGroup.visible = !isCameraNearHanging(hanging, pos);
    },
    // Kalite profili: ilk n nokta ışık yanar (ışık sayısı değişince shader'lar bir kez yeniden derlenir)
    setPointLightCount(n) {
      pointLights.forEach((pl, i) => (pl.visible = i < n));
    },
    setTextureQuality(opts) {
      setSceneTextureQuality(opts);
    },
    setOkeyDecorVisible(tableIdOrVisible, maybeVisible) {
      if (typeof tableIdOrVisible === 'number') {
        const group = okeyDecorGroups.get(tableIdOrVisible);
        if (group) group.visible = Boolean(maybeVisible);
      } else {
        const group = okeyDecorGroups.get(0);
        if (group) group.visible = Boolean(tableIdOrVisible);
      }
    },
  };
}
