import * as THREE from 'three';
import {
  ATARI_SPOT,
  BOX_COLLIDERS,
  CIRCLE_COLLIDERS,
  GAME_ZONES,
  MAP_LIMIT_X,
  MAP_LIMIT_Z,
  OKEY_TABLE_SLOTS,
  OKEY_TABLES,
  PLANTER_SPOTS,
  PLAYER_RADIUS,
  RAIL_SEGMENTS_Z,
  BLUE_RUG_SPOTS,
  RED_RUG_SPOTS,
  RUG_SIZE,
  SEMAVER_COUNTER,
  SIDE_TABLES,
  TV_SOFAS,
  TV_SPOT,
  TV_TABLE,
  WALL_HEIGHT,
  WALL_X,
  WALL_Z,
  ZONE_EDGE_X,
} from './constants.js';
import { createTeaGlassMesh } from './tea.js';
import { addCounterPortrait } from './portrait.js';
import { StaticBatch, boxGeo, coneGeo, cylGeo, sphereGeo, torusGeo } from './world-batch.js';
import {
  carpetTexture,
  onSceneImage,
  registerSceneTexture,
  sceneTexture,
  setSceneTextureQuality,
} from './world-textures.js';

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

// Duvar, masalar, tezgâh, korkuluklar ve dekor için çarpışma çözümü (sunucuyla uyumlu yuvarlatılmış kutu)
export function resolvePlayerCollisions(pos) {
  _collisionState.x = clamp(pos.x, -MAP_LIMIT_X, MAP_LIMIT_X);
  _collisionState.z = clamp(pos.z, -MAP_LIMIT_Z, MAP_LIMIT_Z);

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

// Renk paleti (low-poly+, sıcak "man cave" kahvehane)
const C = {
  woodDark: 0x4a2d1a,
  woodMed: 0x7a4d2e,
  woodLight: 0xb07a4b,
  woodRed: 0x6e2f1f,
  leather: 0x7a2b22,
  felt: 0x1f6e3c,
  feltTeal: 0x1d5a4f,
  plaster: 0xd8bd97,
  wallWest: 0x5b3b27,
  wallEast: 0x22403a,
  brass: 0xd8a94a,
  copper: 0xc9833b,
  iron: 0x2a2522,
  black: 0x141110,
  cream: 0xf1e4c8,
  enamel: 0x1d4a37,
  marble: 0xe6dccb,
  terracotta: 0xa8553a,
  leaf: 0x3f6e38,
  leaf2: 0x55883f,
  lampGlow: 0xffe6b0,
};

function makeTextSign(text, { color = '#ffd27a', glow = '#ff9a3c', bg = 'rgba(20,10,6,0.9)', w = 2.2, h = 0.55 } = {}) {
  const cw = 512;
  const ch = Math.round((cw * h) / w);
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const g = canvas.getContext('2d');

  function draw(bgImg) {
    if (!g) return;
    g.clearRect(0, 0, cw, ch);
    if (bgImg && bgImg.naturalWidth > 0 && bgImg.naturalHeight > 0) {
      // Tabelanın yatay oranına göre ahşap zemini ortadan kırparak çiz (sünme olmasın)
      const iw = bgImg.naturalWidth;
      const ih = bgImg.naturalHeight;
      const targetAspect = cw / ch;
      let sx = 0;
      let sy = 0;
      let sw = iw;
      let sh = ih;
      if (iw / ih > targetAspect) {
        sw = ih * targetAspect;
        sx = (iw - sw) * 0.5;
      } else {
        sh = iw / targetAspect;
        sy = (ih - sh) * 0.5;
      }
      g.drawImage(bgImg, sx, sy, sw, sh, 0, 0, cw, ch);
      // Yazı kontrastı için hafif koyu perde
      g.fillStyle = 'rgba(14, 7, 3, 0.44)';
      g.fillRect(0, 0, cw, ch);
    } else {
      g.fillStyle = bg;
      g.fillRect(0, 0, cw, ch);
    }
    g.save();
    g.strokeStyle = color;
    g.lineWidth = 6;
    g.strokeRect(8, 8, cw - 16, ch - 16);
    g.font = `bold ${Math.round(ch * 0.52)}px "Trebuchet MS", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 5;
    g.strokeStyle = 'rgba(12, 6, 2, 0.78)';
    g.strokeText(text, cw / 2, ch / 2 + 2);
    g.shadowColor = glow;
    g.shadowBlur = 18;
    g.fillStyle = color;
    g.fillText(text, cw / 2, ch / 2 + 2);
    g.restore();
  }

  draw(null);
  const tex = registerSceneTexture(new THREE.CanvasTexture(canvas), {
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  onSceneImage('tabela_zemin', (img) => {
    draw(img);
    tex.needsUpdate = true;
  });
  const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
}

function makeTvScreen(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 144;
  const g = canvas.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 144);
  grad.addColorStop(0, '#1b2a3a');
  grad.addColorStop(1, '#0b1118');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 144);
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.font = 'bold 22px "Trebuchet MS", Arial, sans-serif';
  g.textAlign = 'center';
  g.fillText('KAHVEHANE TV', 128, 66);
  g.font = '14px "Trebuchet MS", Arial, sans-serif';
  g.fillStyle = 'rgba(255,255,255,0.45)';
  g.fillText('yakında', 128, 92);
  const tex = sceneTexture('tv_bekleme', {
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    fallbackCanvas: canvas,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex }));
}

// Kahvehane + oyun salonu (tek büyük salon, kemer ve korkulukla bölgeler).
// Krokisi ve gerekçesi: .calisma/MEKAN-PLAN.md
export function buildWorld(scene) {
  const lowEnd = isLowEnd();
  setSceneTextureQuality({ anisotropy: lowEnd ? 1 : 4 });

  // Loş, sıcak iç mekân atmosferi
  scene.background = new THREE.Color(0x1a110b);
  scene.fog = new THREE.Fog(0x1a110b, 30, 72);

  // --- Işık: hemisphere + gölgeli tek directional + birkaç gölgesiz point light ---
  scene.add(new THREE.HemisphereLight(0xffd6a6, 0x3a2416, lowEnd ? 0.95 : 0.7));

  const keyLight = new THREE.DirectionalLight(0xffd3a0, 1.25);
  keyLight.position.set(9, 22, 12);
  keyLight.castShadow = true;
  const sm = lowEnd ? 512 : 1024;
  keyLight.shadow.mapSize.set(sm, sm);
  keyLight.shadow.camera.near = 4;
  keyLight.shadow.camera.far = 55;
  keyLight.shadow.camera.left = -20;
  keyLight.shadow.camera.right = 20;
  keyLight.shadow.camera.top = 20;
  keyLight.shadow.camera.bottom = -20;
  keyLight.shadow.bias = -0.0006;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const pointDefs = [
    { x: 0, y: 3.3, z: -1.5, color: 0xffc27a, intensity: 22, distance: 15 }, // okey salonu
    { x: 0, y: 2.9, z: SEMAVER_COUNTER.z + 2.2, color: 0xffb066, intensity: 12, distance: 9 }, // çay ocağı
    { x: GAME_ZONES.bilardo.x, y: 2.5, z: GAME_ZONES.bilardo.z, color: 0xffe0a0, intensity: 10, distance: 9 }, // bilardo
    { x: 13.6, y: 3.0, z: 3.5, color: 0xff9f6a, intensity: 16, distance: 13 }, // kumarhane kanadı
  ];
  // Kalite profili kaç tanesinin yanacağını seçer (setPointLightCount); düşük donanım varsayılanı ilk 2'si, gölgesizdir
  const pointLights = pointDefs.map((d, i) => {
    const pl = new THREE.PointLight(d.color, d.intensity, d.distance, 2);
    pl.position.set(d.x, d.y, d.z);
    if (lowEnd && i >= 2) pl.visible = false;
    scene.add(pl);
    return pl;
  });

  // --- Paylaşılan malzemeler (birleşik mesh başına bir çizim çağrısı) ---
  const matte = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 });
  const gloss = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42 });
  const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.75 });
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true });
  const tableWoodMat = new THREE.MeshStandardMaterial({
    map: sceneTexture('masa_ahsap', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      fallbackColor: C.woodDark,
    }),
    vertexColors: true,
    roughness: 0.52,
  });
  const feltGreenMat = new THREE.MeshStandardMaterial({
    map: sceneTexture('kece_yesil', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      fallbackColor: C.felt,
    }),
    roughness: 0.92,
  });
  const ciniKusakMat = new THREE.MeshStandardMaterial({
    map: sceneTexture('cini_kusak', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      fallbackColor: '#dce6eb',
    }),
    roughness: 0.38,
  });
  const MAT = {
    matte: { material: matte, cast: true, receive: true },
    gloss: { material: gloss, cast: true, receive: true },
    metal: { material: metal, cast: true, receive: false },
    glow: { material: glow },
    tableWood: { material: tableWoodMat, cast: true, receive: true },
    feltGreen: { material: feltGreenMat, cast: true, receive: true },
  };
  // Duvar üstü gölge vermez (oda içine geniş gölge düşmesin; görünüm önceki kesitli sürümle aynı)
  const WALL_MAT = {
    matte: { material: matte, receive: true },
    gloss: { material: gloss, receive: true },
    metal: { material: metal },
    glow: { material: glow },
    ciniKusak: { material: ciniKusakMat, receive: true },
  };

  const B = new StaticBatch(); // her zaman görünen statik dekor
  const WX = WALL_X; // 17.5 -> 35 m oda eni
  const WZ = WALL_Z; // 12.0 -> 24 m oda boyu
  const H = WALL_HEIGHT;
  const WAINSCOT = 1.1;

  // --- Zemin: orta parke, batı koyu parke, doğu kumarhane halısı, dışarıda karanlık zemin ---
  const outerGround = new THREE.Mesh(
    new THREE.PlaneGeometry(140, 140),
    new THREE.MeshBasicMaterial({ color: 0x120c08 })
  );
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = -0.03;
  scene.add(outerGround);

  const wingW = WX - ZONE_EDGE_X; // 8 m
  const centerW = ZONE_EDGE_X * 2; // 19 m
  const depth = WZ * 2; // 24 m
  const parkeRepY = Math.round((19 * WZ) / WX);

  function addFloor(width, x, map, color, roughness) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      new THREE.MeshStandardMaterial({ map, color, roughness })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0, 0);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
  addFloor(
    centerW,
    0,
    sceneTexture('parke', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeatX: 6,
      repeatY: parkeRepY,
      fallbackColor: '#7c5334',
    }),
    0xffffff,
    0.72
  );
  addFloor(
    wingW,
    -(ZONE_EDGE_X + wingW / 2),
    sceneTexture('parke', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeatX: 2.5,
      repeatY: parkeRepY,
      fallbackColor: '#7c5334',
    }),
    0xcfb29e,
    0.7
  );
  addFloor(wingW, ZONE_EDGE_X + wingW / 2, carpetTexture(wingW / 1.2, depth / 1.2), 0xffffff, 0.95);

  // Kilimler: okey yuvaları sırayla kırmızı/lacivert + lounge + TV köşesi + giriş paspası (2 InstancedMesh)
  // 16:9 kilim dokusuna yakın 6.4x4.1 oran; uçlardaki açık saçak kenarı UV ile kırpılır, kenarlıklar tam oturur
  const rugGeo = new THREE.PlaneGeometry(RUG_SIZE.w, RUG_SIZE.d);
  const redRugSpots = RED_RUG_SPOTS;
  const blueRugSpots = BLUE_RUG_SPOTS;
  function addRugInstances(spots, assetName, fallbackColor) {
    if (spots.length === 0) return;
    const mesh = new THREE.InstancedMesh(
      rugGeo,
      new THREE.MeshStandardMaterial({
        map: sceneTexture(assetName, {
          wrapS: THREE.ClampToEdgeWrapping,
          wrapT: THREE.ClampToEdgeWrapping,
          repeatX: 0.95,
          repeatY: 0.99,
          offsetX: 0.025,
          offsetY: 0.005,
          fallbackColor,
        }),
        roughness: 0.95,
      }),
      spots.length
    );
    const dummy = new THREE.Object3D();
    spots.forEach((r, i) => {
      dummy.position.set(r.x, 0.012, r.z);
      dummy.rotation.set(-Math.PI / 2, r.ry, 0, 'YXZ');
      dummy.scale.set(r.sx, r.sz, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
  addRugInstances(redRugSpots, 'kilim_kirmizi', '#9e2f25');
  addRugInstances(blueRugSpots, 'kilim_lacivert', '#1f2f4a');

  // --- Dış duvarlar: hep görünür (kesit gizleme yok; kamera duvar içinde tutulur, main.js).
  // Dört duvarın üst kısmı + duvar dekoru tek birleşik grupta: malzeme başına bir çizim çağrısı.
  const wallGroup = new THREE.Group();
  scene.add(wallGroup);
  const wallGroups = { north: wallGroup, south: wallGroup, west: wallGroup, east: wallGroup };
  const wallBatchAll = new StaticBatch();
  const wallBatch = { north: wallBatchAll, south: wallBatchAll, west: wallBatchAll, east: wallBatchAll };

  const upperH = H - WAINSCOT;
  const spanX = WX * 2 + 0.8;
  const depthZ = WZ * 2;
  wallBatch.north.box('matte', spanX, upperH, 0.4, 0, WAINSCOT + upperH / 2, -WZ - 0.2, C.plaster);
  wallBatch.south.box('matte', spanX, upperH, 0.4, 0, WAINSCOT + upperH / 2, WZ + 0.2, C.plaster);
  wallBatch.west.box('matte', 0.4, upperH, depthZ, -WX - 0.2, WAINSCOT + upperH / 2, 0, C.wallWest);
  wallBatch.east.box('matte', 0.4, upperH, depthZ, WX + 0.2, WAINSCOT + upperH / 2, 0, C.wallEast);
  // Tepe kornişi
  wallBatch.north.box('matte', spanX, 0.16, 0.56, 0, H + 0.02, -WZ - 0.2, C.woodDark);
  wallBatch.south.box('matte', spanX, 0.16, 0.56, 0, H + 0.02, WZ + 0.2, C.woodDark);
  wallBatch.west.box('matte', 0.56, 0.16, depthZ, -WX - 0.2, H + 0.02, 0, C.woodDark);
  wallBatch.east.box('matte', 0.56, 0.16, depthZ, WX + 0.2, H + 0.02, 0, C.woodDark);

  // Lambri (alçak duvar gibi hep görünür) + üst pervaz
  B.box('matte', spanX, WAINSCOT, 0.44, 0, WAINSCOT / 2, -WZ - 0.18, C.woodMed);
  B.box('matte', spanX, WAINSCOT, 0.44, 0, WAINSCOT / 2, WZ + 0.18, C.woodMed);
  B.box('matte', 0.44, WAINSCOT, depthZ, -WX - 0.18, WAINSCOT / 2, 0, C.woodMed);
  B.box('matte', 0.44, WAINSCOT, depthZ, WX + 0.18, WAINSCOT / 2, 0, C.woodMed);
  B.box('gloss', spanX, 0.08, 0.52, 0, WAINSCOT, -WZ - 0.18, C.woodDark);
  B.box('gloss', spanX, 0.08, 0.52, 0, WAINSCOT, WZ + 0.18, C.woodDark);
  B.box('gloss', 0.52, 0.08, depthZ, -WX - 0.18, WAINSCOT, 0, C.woodDark);
  B.box('gloss', 0.52, 0.08, depthZ, WX + 0.18, WAINSCOT, 0, C.woodDark);
  // Lambri panel çıtaları (dikey, her 1.5 m)
  for (let x = -WX + 0.75; x < WX; x += 1.5) {
    B.box('matte', 0.06, WAINSCOT - 0.2, 0.04, x, WAINSCOT / 2, -WZ + 0.06, C.woodDark);
    B.box('matte', 0.06, WAINSCOT - 0.2, 0.04, x, WAINSCOT / 2, WZ - 0.06, C.woodDark);
  }
  for (let z = -WZ + 0.75; z < WZ; z += 1.5) {
    B.box('matte', 0.04, WAINSCOT - 0.2, 0.06, -WX + 0.06, WAINSCOT / 2, z, C.woodDark);
    B.box('matte', 0.04, WAINSCOT - 0.2, 0.06, WX - 0.06, WAINSCOT / 2, z, C.woodDark);
  }

  // Ahşap lambri üstü yatay çini kuşak (4 duvar tek birleşik mesh = 1 çizim çağrısı)
  {
    const bandH = 0.42;
    const bandY = WAINSCOT + 0.04 + bandH / 2;
    const bandRepUX = 21;
    const bandRepUZ = Math.round((21 * WZ) / WX);
    wallBatchAll.planeUV('ciniKusak', WX * 2, bandH, 0, bandY, -WZ + 0.012, 0xffffff, 0, 0, 0, bandRepUX, 1);
    wallBatchAll.planeUV('ciniKusak', WX * 2, bandH, 0, bandY, WZ - 0.012, 0xffffff, 0, Math.PI, 0, bandRepUX, 1);
    wallBatchAll.planeUV('ciniKusak', WZ * 2, bandH, -WX + 0.012, bandY, 0, 0xffffff, 0, Math.PI / 2, 0, bandRepUZ, 1);
    wallBatchAll.planeUV('ciniKusak', WZ * 2, bandH, WX - 0.012, bandY, 0, 0xffffff, 0, -Math.PI / 2, 0, bandRepUZ, 1);
  }

  // Duvar aplikleri (pirinç kol + sıcak küre); ışık maliyeti yok, yalnız emissive
  function sconce(batch, x, z, nx, nz) {
    const y = 2.55;
    batch.box('metal', 0.14, 0.22, 0.06, x, y, z, C.brass, nx ? Math.PI / 2 : 0);
    batch.add('metal', cylGeo(0.02, 0.02, 0.24, 6), C.brass, x + nx * 0.12, y, z + nz * 0.12, nz ? Math.PI / 2 : 0, 0, nx ? Math.PI / 2 : 0);
    batch.add('glow', sphereGeo(0.11, 10, 8), C.lampGlow, x + nx * 0.26, y + 0.06, z + nz * 0.26);
  }
  for (const x of [-14, -9.5, 9.5, 14]) sconce(wallBatch.north, x, -WZ + 0.04, 0, 1);
  for (const x of [-13, -7, 7, 13]) sconce(wallBatch.south, x, WZ - 0.04, 0, -1);
  for (const z of [-10.8, -3.6, 3.6, 10.8]) sconce(wallBatch.west, -WX + 0.04, z, 1, 0);
  for (const z of [-10.5, -3.5, 4.5, 10.5]) sconce(wallBatch.east, WX - 0.04, z, -1, 0);

  // --- Bölge sınırı: kolon + lento + alçak korkuluk (kamerayı kapatmaz; taraf başına ayrı) ---
  for (const [sx, segments] of [
    [-ZONE_EDGE_X, RAIL_SEGMENTS_Z.west],
    [ZONE_EDGE_X, RAIL_SEGMENTS_Z.east],
  ]) {
    const colZ = [];
    for (const [z1, z2] of segments) {
      if (z1 > -WZ) colZ.push(z1 + 0.25);
      if (z2 < WZ) colZ.push(z2 - 0.25);
    }
    for (const z of colZ) {
      B.box('matte', 0.62, 0.22, 0.62, sx, 0.11, z, C.woodDark);
      B.box('matte', 0.44, 3.4, 0.44, sx, 1.9, z, C.woodMed);
      B.box('matte', 0.6, 0.2, 0.6, sx, 3.6, z, C.woodDark);
    }
    // Ardışık korkuluk parçaları arasındaki açıklıkların üstünde lento + köşe destekleri ("kemer")
    for (let si = 0; si + 1 < segments.length; si++) {
      const za = segments[si][1];
      const zb = segments[si + 1][0];
      const len = zb - za;
      if (len <= 0.5) continue;
      B.box('matte', 0.4, 0.34, len, sx, 3.55, (za + zb) / 2, C.woodDark);
      B.add('matte', boxGeo(0.18, 0.9, 0.18), C.woodDark, sx, 3.12, za + 0.62, -0.75, 0, 0);
      B.add('matte', boxGeo(0.18, 0.9, 0.18), C.woodDark, sx, 3.12, zb - 0.62, 0.75, 0, 0);
      // Lentodan sarkan küçük fenerler
      for (let i = 1; i <= 3; i++) {
        const z = za + (len * i) / 4;
        B.cyl('metal', 0.008, 0.008, 0.5, 4, sx, 3.13, z, C.iron);
        B.add('glow', sphereGeo(0.09, 8, 6), i === 2 ? 0xff8a4c : C.lampGlow, sx, 2.82, z);
      }
    }
    // Korkuluk: üst/alt küpeşte + babalar
    for (const [z1, z2] of segments) {
      const len = z2 - z1;
      const zc = (z1 + z2) / 2;
      B.box('gloss', 0.18, 0.08, len, sx, 0.95, zc, C.woodDark);
      B.box('matte', 0.14, 0.06, len, sx, 0.12, zc, C.woodDark);
      for (let z = z1 + 0.3; z < z2 - 0.15; z += 0.32) {
        B.cyl('matte', 0.035, 0.045, 0.8, 6, sx, 0.52, z, C.woodLight);
      }
    }
  }

  // --- Okey salonu: masalar + sandalyeler (birleşik), dekor grupları masa başına ---
  const okeyDecorGroups = new Map();
  for (const tbl of OKEY_TABLES) {
    B.push(tbl.x, 0, tbl.z);
    B.boxUV('tableWood', tbl.width, 0.14, tbl.depth, 0, tbl.height - 0.07, 0, 0xffffff, 1.6, 0.9);
    B.boxUV('feltGreen', tbl.width - 0.22, 0.03, tbl.depth - 0.22, 0, tbl.height + 0.01, 0, 0xffffff, 0.8, 0.45);
    const e = tbl.width / 2 - 0.06;
    for (const lx of [-e, e]) for (const lz of [-e, e]) B.box('metal', 0.14, 0.15, 0.14, lx, tbl.height - 0.07, lz, C.brass);
    const legOffset = tbl.width / 2 - 0.2;
    for (const lx of [-legOffset, legOffset]) {
      for (const lz of [-legOffset, legOffset]) {
        B.boxUV('tableWood', 0.14, tbl.height - 0.12, 0.14, lx, (tbl.height - 0.12) / 2, lz, 0xe8dfd6, 1.6, 0.9);
      }
    }
    B.boxUV('tableWood', tbl.width - 0.4, 0.06, 0.06, 0, 0.18, 0, 0xd8cec4, 1.6, 0.9);
    B.boxUV('tableWood', 0.06, 0.06, tbl.depth - 0.4, 0, 0.18, 0, 0xd8cec4, 1.6, 0.9);
    B.pop();

    for (const s of tbl.seats) {
      B.push(s.x, 0, s.z, s.ry);
      B.box('gloss', 0.56, 0.1, 0.56, 0, 0.45, 0, C.leather);
      B.box('matte', 0.6, 0.05, 0.6, 0, 0.38, 0, C.woodMed);
      // sırtlık oyuncunun arkasında (-Z)
      B.box('gloss', 0.5, 0.36, 0.06, 0, 0.8, -0.26, C.leather);
      B.box('matte', 0.56, 0.06, 0.08, 0, 1.0, -0.27, C.woodMed);
      for (const cx of [-0.24, 0.24]) {
        B.box('matte', 0.06, 0.62, 0.06, cx, 0.69, -0.27, C.woodMed);
        for (const cz of [-0.24, 0.24]) B.box('matte', 0.06, 0.38, 0.06, cx, 0.19, cz, C.woodDark);
      }
      B.pop();
    }

    // Yancı tabureleri (her oyuncunun sağ-arka yanında; masa başına en fazla 1 dolu)
    for (const ys of tbl.yanciSeats || []) {
      B.push(ys.x, 0, ys.z, ys.ry);
      B.box('gloss', 0.42, 0.08, 0.42, 0, 0.43, 0, C.feltTeal);
      B.box('matte', 0.46, 0.04, 0.46, 0, 0.37, 0, C.woodLight);
      for (const cx of [-0.17, 0.17]) {
        for (const cz of [-0.17, 0.17]) {
          B.box('matte', 0.05, 0.36, 0.05, cx, 0.18, cz, C.woodDark);
        }
      }
      B.box('matte', 0.34, 0.035, 0.035, 0, 0.14, 0.17, C.woodMed);
      B.box('matte', 0.34, 0.035, 0.035, 0, 0.14, -0.17, C.woodMed);
      B.pop();
    }

    // Dekoratif ıstakalar ve okey taşları (aktif oyunda gizlenir)
    const decor = new THREE.Group();
    decor.position.set(tbl.x, 0, tbl.z);
    scene.add(decor);
    okeyDecorGroups.set(tbl.id, decor);
    const D = new StaticBatch();
    const rackR = tbl.width / 2 - 0.38;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      D.add('matte', boxGeo(0.82, 0.06, 0.08), C.woodLight, Math.sin(a) * rackR, tbl.height + 0.055, Math.cos(a) * rackR, 0, a, 0);
    }
    for (let i = -1; i <= 1; i++) D.box('gloss', 0.08, 0.1, 0.06, i * 0.16, tbl.height + 0.07, 0, C.cream);
    D.build(decor, { matte: { material: matte }, gloss: { material: gloss } });
  }

  // Sarkıt lambalar (yeşil emaye kahvehane lambası)
  function pendant(x, z, y = 2.45) {
    B.cyl('metal', 0.01, 0.01, H + 0.2 - y, 4, x, (H + 0.2 + y) / 2, z, C.iron);
    B.cyl('gloss', 0.1, 0.46, 0.3, 14, x, y, z, C.enamel);
    B.cyl('metal', 0.47, 0.47, 0.03, 14, x, y - 0.15, z, C.brass);
    B.cyl('glow', 0.42, 0.42, 0.01, 14, x, y - 0.16, z, C.lampGlow);
  }
  for (const s of OKEY_TABLE_SLOTS) pendant(s.x, s.z);

  // --- Çay ocağı: kuzey duvarına yaslı semaver tezgâhı ---
  const ctr = SEMAVER_COUNTER;
  B.push(ctr.x, 0, ctr.z);
  B.boxUV('tableWood', ctr.width, ctr.height - 0.08, ctr.depth, 0, (ctr.height - 0.08) / 2, 0, 0xf2dcd0, 1.6, 0.9);
  B.box('gloss', ctr.width + 0.14, 0.08, ctr.depth + 0.12, 0, ctr.height - 0.04, 0.02, C.marble);
  for (const i of [-1, 1]) B.boxUV('tableWood', 1.5, 0.6, 0.04, i * 1.45, 0.5, ctr.depth / 2 + 0.01, 0xd8c4b4, 1.6, 0.9);
  B.add('metal', cylGeo(0.03, 0.03, ctr.width, 8), C.brass, 0, 0.18, ctr.depth / 2 + 0.16, 0, 0, Math.PI / 2);
  // Semaver (tepsi + gövde + demlik + musluk + kulplar)
  const top = ctr.height;
  B.cyl('metal', 0.5, 0.5, 0.03, 16, 0, top + 0.015, 0, C.brass);
  B.cyl('metal', 0.22, 0.28, 0.16, 12, 0, top + 0.11, 0, C.copper);
  B.cyl('metal', 0.34, 0.3, 0.52, 14, 0, top + 0.45, 0, C.copper);
  B.cyl('metal', 0.36, 0.36, 0.05, 14, 0, top + 0.72, 0, C.brass);
  B.cyl('metal', 0.18, 0.24, 0.2, 12, 0, top + 0.84, 0, C.copper);
  B.cyl('metal', 0.14, 0.16, 0.22, 12, 0, top + 1.02, 0, C.brass);
  B.add('metal', sphereGeo(0.05, 8, 6), C.brass, 0, top + 1.16, 0);
  B.add('metal', cylGeo(0.03, 0.03, 0.26, 6), C.brass, 0, top + 0.32, 0.4, Math.PI / 2, 0, 0);
  B.add('metal', torusGeo(0.11, 0.02, 5, 10), C.brass, 0.38, top + 0.58, 0, 0, Math.PI / 2, 0);
  B.add('metal', torusGeo(0.11, 0.02, 5, 10), C.brass, -0.38, top + 0.58, 0, 0, Math.PI / 2, 0);
  B.cyl('metal', 0.08, 0.06, 0.08, 10, -1.0, top + 0.04, 0.25, C.brass);
  B.cyl('metal', 0.36, 0.36, 0.02, 14, 1.15, top + 0.01, 0.15, C.brass);
  B.pop();
  for (let i = 0; i < 3; i++) {
    const cup = createTeaGlassMesh();
    cup.position.set(ctr.x + 0.9 + i * 0.25, ctr.height + 0.03, ctr.z + 0.15);
    scene.add(cup);
  }
  const ocakSign = makeTextSign('ÇAY OCAĞI', { w: 1.2, h: 0.3, color: '#ffe2a0', bg: 'rgba(60,18,10,0.95)' });
  ocakSign.position.set(ctr.x, 0.55, ctr.z + ctr.depth / 2 + 0.035);
  scene.add(ocakSign);

  // Kuzey duvarı: çini tezgâh arkası, büyük portre, raflar, TV yeri, tablolar, çay afişi
  const ciniMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(ctr.width, 1.02),
    new THREE.MeshStandardMaterial({
      map: sceneTexture('cini_duvar', {
        wrapS: THREE.RepeatWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        repeatX: 2,
        repeatY: 1,
        fallbackColor: '#d9e3e8',
      }),
      roughness: 0.35,
    })
  );
  ciniMesh.position.set(ctr.x, WAINSCOT + 0.04 + 0.51, -WZ + 0.022);
  ciniMesh.receiveShadow = true;
  wallGroups.north.add(ciniMesh);
  addCounterPortrait(wallGroups.north);

  const NB = wallBatch.north;
  for (const side of [-1, 1]) {
    const sx = ctr.x + side * 1.75;
    for (const y of [2.45, 3.15]) {
      NB.box('matte', 0.9, 0.05, 0.28, sx, y, -WZ + 0.14, C.woodDark);
      NB.box('metal', 0.03, 0.14, 0.2, sx - 0.38, y - 0.08, -WZ + 0.1, C.brass);
      NB.box('metal', 0.03, 0.14, 0.2, sx + 0.38, y - 0.08, -WZ + 0.1, C.brass);
      for (let k = -1; k <= 1; k++) {
        const color = [0xb5402a, 0xd9a441, 0x6c8f3a][(k + 1 + (y > 3 ? 1 : 0)) % 3];
        NB.cyl('gloss', 0.07, 0.07, 0.2, 8, sx + k * 0.26, y + 0.125, -WZ + 0.15, color);
        NB.cyl('gloss', 0.075, 0.075, 0.03, 8, sx + k * 0.26, y + 0.24, -WZ + 0.15, C.woodLight);
      }
    }
  }

  // TV yeri: çerçeve + boş ekran + ses çubuğu (ileride ortak YouTube TV'si)
  NB.box('gloss', TV_SPOT.width + 0.16, TV_SPOT.height + 0.16, 0.1, TV_SPOT.x, TV_SPOT.y, -WZ + 0.05, C.black);
  NB.box('gloss', TV_SPOT.width * 0.55, 0.1, 0.12, TV_SPOT.x, TV_SPOT.y - TV_SPOT.height / 2 - 0.16, -WZ + 0.07, C.iron);
  const tvScreen = makeTvScreen(TV_SPOT.width, TV_SPOT.height);
  tvScreen.position.set(TV_SPOT.x, TV_SPOT.y, -WZ + 0.105);
  wallGroups.north.add(tvScreen);

  // TV'nin simetriği: duvar saati + Boğaz/Galata çerçeveli tabloları + çay ocağı yanında dikey afiş
  NB.add('gloss', cylGeo(0.36, 0.36, 0.06, 20), C.woodDark, -6.6, 3.55, -WZ + 0.04, Math.PI / 2, 0, 0);
  NB.add('matte', cylGeo(0.31, 0.31, 0.02, 20), C.cream, -6.6, 3.55, -WZ + 0.08, Math.PI / 2, 0, 0);
  NB.box('matte', 0.03, 0.22, 0.01, -6.6, 3.63, -WZ + 0.095, C.black);
  NB.add('matte', boxGeo(0.03, 0.16, 0.01), C.black, -6.55, 3.52, -WZ + 0.095, 0, 0, 1.0);
  for (const [assetName, fx, fy, fw, fh, fallbackColor, brassTrim] of [
    ['tablo_bogaz', -7.65, 2.35, 1.6, 0.9, 0x6d7b5a, true],
    ['tablo_galata', -5.55, 2.35, 1.6, 0.9, 0x45607a, true],
    ['afis_cay', -3.45, 2.45, 0.9, 1.35, 0xd8bd97, false],
  ]) {
    const pad = brassTrim ? 0.14 : 0.08;
    NB.box('gloss', fw + pad, fh + pad, 0.045, fx, fy, -WZ + 0.03, C.woodDark);
    if (brassTrim) {
      NB.box('metal', fw + 0.04, fh + 0.04, 0.05, fx, fy, -WZ + 0.034, C.brass);
    }
    const tex = sceneTexture(assetName, {
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      fallbackColor,
    });
    const artMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(fw, fh),
      new THREE.MeshStandardMaterial({
        map: tex,
        emissive: 0xffffff,
        emissiveMap: tex,
        emissiveIntensity: 0.22,
        roughness: brassTrim ? 0.65 : 0.72,
      })
    );
    artMesh.position.set(fx, fy, -WZ + 0.062);
    wallGroups.north.add(artMesh);
  }

  // --- Oyun bölgeleri (yalnız mekân + sade yer tutucu masa) ---
  // Bilardo (batı-kuzey), uzun ekseni z
  {
    const z = GAME_ZONES.bilardo;
    B.push(z.x, 0, z.z);
    for (const lx of [-0.58, 0.58]) for (const lz of [-1.1, 0, 1.1]) B.box('matte', 0.2, 0.62, 0.2, lx, 0.31, lz, C.woodDark);
    B.box('gloss', 1.56, 0.22, 2.76, 0, 0.71, 0, C.woodRed);
    B.boxUV('feltGreen', 1.36, 0.04, 2.56, 0, 0.83, 0, 0xffffff, 0.8, 0.45);
    for (const sx of [-0.73, 0.73]) B.box('gloss', 0.1, 0.08, 2.76, sx, 0.86, 0, C.woodDark);
    for (const sz of [-1.33, 1.33]) B.box('gloss', 1.56, 0.08, 0.1, 0, 0.86, sz, C.woodDark);
    for (const px of [-0.64, 0.64]) for (const pz of [-1.24, 0, 1.24]) B.cyl('matte', 0.06, 0.06, 0.012, 8, px, 0.853, pz, C.black);
    const balls = [0xd8b13a, 0x2d5fa8, 0xb8322a, 0x5a2d82, 0xd0702a, 0x2a7a3c];
    let bi = 0;
    for (let row = 0; row < 3; row++) {
      for (let k = 0; k <= row; k++) {
        B.add('gloss', sphereGeo(0.035, 8, 6), balls[bi++ % balls.length], (k - row / 2) * 0.072, 0.885, -0.6 - row * 0.064);
      }
    }
    B.add('gloss', sphereGeo(0.035, 8, 6), C.cream, 0, 0.885, 0.7);
    B.box('gloss', 0.46, 0.16, 1.9, 0, 1.95, 0, C.enamel);
    B.box('glow', 0.4, 0.01, 1.82, 0, 1.865, 0, C.lampGlow);
    for (const lz of [-0.7, 0.7]) B.cyl('metal', 0.008, 0.008, H + 0.2 - 2.03, 4, 0, (H + 0.2 + 2.03) / 2, lz, C.iron);
    B.pop();
    // ıstaka askısı (batı duvarı, lambri üstü)
    const WB = wallBatch.west;
    WB.box('matte', 0.08, 0.12, 1.4, -WX + 0.04, 1.35, -9.0, C.woodDark);
    WB.box('matte', 0.08, 0.12, 1.4, -WX + 0.04, 2.65, -9.0, C.woodDark);
    for (let i = 0; i < 4; i++) WB.cyl('gloss', 0.016, 0.026, 1.45, 6, -WX + 0.1, 2.0, -9.5 + i * 0.32, C.woodLight);
  }

  // Poker (doğu-kuzey): sekizgen masa
  {
    const z = GAME_ZONES.poker;
    B.push(z.x, 0, z.z);
    B.cyl('matte', 0.3, 0.5, 0.72, 8, 0, 0.36, 0, C.woodDark);
    B.add('gloss', cylGeo(1.15, 1.15, 0.1, 8), C.woodRed, 0, 0.78, 0, 0, Math.PI / 8, 0);
    B.add('matte', cylGeo(0.95, 0.95, 0.03, 8), C.feltTeal, 0, 0.84, 0, 0, Math.PI / 8, 0);
    const chips = [0xb8322a, 0x2d5fa8, 0x141110, 0xe8e0d0];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const h = 0.06 + (i % 3) * 0.03;
      B.cyl('gloss', 0.045, 0.045, h, 10, Math.sin(a) * 0.72, 0.855 + h / 2, Math.cos(a) * 0.72, chips[i % chips.length]);
    }
    B.pop();
    pendant(z.x, z.z, 2.3);
  }

  // Blackjack (doğu-orta): yarım ay masa, krupiye tarafı doğu duvarı
  {
    const z = GAME_ZONES.blackjack;
    const flatX = z.x + z.halfW - 0.3; // düz kenar; kavis batıya (-x) doğru
    B.push(flatX, 0, z.z);
    const half = (r, h) => new THREE.CylinderGeometry(r, r, h, 16, 1, false, Math.PI, Math.PI);
    B.box('matte', 0.5, 0.72, 1.2, -0.35, 0.36, 0, C.woodDark);
    B.add('gloss', half(1.3, 0.1), C.woodRed, 0, 0.78, 0);
    B.add('matte', half(1.12, 0.03), C.feltTeal, 0, 0.84, 0);
    B.box('gloss', 0.03, 0.1, 2.6, 0, 0.78, 0, C.woodRed); // düz kenar kapağı
    B.box('gloss', 0.3, 0.06, 0.7, -0.18, 0.86, 0, C.black);
    B.box('gloss', 0.18, 0.12, 0.26, -0.2, 0.89, 0.5, C.woodDark);
    B.pop();
    pendant(z.x - 0.4, z.z, 2.3);
  }

  // Rulet (doğu-güney): uzun masa + kuzey ucunda çark
  {
    const z = GAME_ZONES.rulet;
    B.push(z.x, 0, z.z);
    for (const lx of [-0.55, 0.55]) for (const lz of [-1.15, 1.15]) B.box('matte', 0.14, 0.64, 0.14, lx, 0.32, lz, C.woodDark);
    B.box('gloss', 1.5, 0.18, 2.7, 0, 0.73, 0, C.woodRed);
    B.box('matte', 1.3, 0.03, 1.7, 0, 0.835, 0.4, C.felt);
    for (let r = 0; r < 12; r++) {
      for (let c = 0; c < 3; c++) {
        B.box('matte', 0.3, 0.006, 0.11, (c - 1) * 0.34, 0.852, -0.25 + r * 0.125, (r + c) % 2 === 0 ? 0xb8322a : C.black);
      }
    }
    B.cyl('gloss', 0.5, 0.44, 0.12, 20, 0, 0.88, -0.85, C.woodDark);
    B.cyl('metal', 0.38, 0.38, 0.03, 20, 0, 0.95, -0.85, C.brass);
    B.add('metal', coneGeo(0.06, 0.16, 8), C.brass, 0, 1.03, -0.85);
    B.pop();
    pendant(z.x, z.z, 2.4);
  }

  // Bölge tabelaları (neon havası)
  for (const [text, group, x, z, ry] of [
    ['BİLARDO', wallGroups.west, -WX + 0.03, GAME_ZONES.bilardo.z, Math.PI / 2],
    ['POKER', wallGroups.west, -WX + 0.03, GAME_ZONES.poker.z, Math.PI / 2],
    ['BLACKJACK', wallGroups.east, WX - 0.03, GAME_ZONES.blackjack.z, -Math.PI / 2],
    ['RULET', wallGroups.east, WX - 0.03, GAME_ZONES.rulet.z, -Math.PI / 2],
  ]) {
    const s = makeTextSign(text);
    s.position.set(x, 3.3, z);
    s.rotation.y = ry;
    group.add(s);
  }

  // --- Lounge (batı-güney): divan, tavla masaları, atari dolabı, dart ---
  {
    B.push(-16.85, 0, 8.65);
    B.box('matte', 0.8, 0.36, 3.4, 0, 0.18, 0, C.woodDark);
    B.box('gloss', 0.74, 0.16, 3.3, 0, 0.44, 0, C.leather);
    B.box('gloss', 0.22, 0.5, 3.3, -0.3, 0.78, 0, C.leather);
    [0xd9a441, 0x2f4a6a, 0xd9a441].forEach((col, i) => {
      B.add('matte', boxGeo(0.14, 0.36, 0.5), col, -0.12, 0.72, (i - 1) * 1.1, 0, 0, -0.25);
    });
    B.pop();

    for (const st of SIDE_TABLES) {
      B.cyl('gloss', st.r, st.r, 0.08, 12, st.x, 0.72, st.z, C.woodLight);
      B.cyl('matte', 0.08, 0.14, 0.68, 8, st.x, 0.34, st.z, C.woodDark);
      B.box('matte', 0.5, 0.05, 0.36, st.x, 0.785, st.z, C.woodRed); // tavla
      for (const [dx, dz] of [
        [-1.05, 0],
        [1.05, 0],
        [0, 1.05],
      ]) {
        B.push(st.x + dx, 0, st.z + dz);
        B.box('matte', 0.38, 0.07, 0.38, 0, 0.4, 0, C.woodLight);
        for (const sx of [-0.13, 0.13]) for (const sz of [-0.13, 0.13]) B.box('matte', 0.06, 0.38, 0.06, sx, 0.19, sz, C.woodDark);
        B.pop();
      }
    }

    // Atari dolabı (doğuya bakar)
    const ar = ATARI_SPOT;
    B.push(ar.x, 0, ar.z, Math.PI / 2);
    B.box('gloss', 0.8, 1.75, 0.75, 0, 0.875, 0, 0x3a1f5c);
    B.box('gloss', 0.84, 0.08, 0.5, 0, 1.0, 0.45, C.black);
    B.add('glow', boxGeo(0.62, 0.48, 0.02), 0x3fd6c8, 0, 1.38, 0.38, -0.25, 0, 0);
    B.box('glow', 0.7, 0.16, 0.02, 0, 1.68, 0.385, 0xff5fa0);
    B.add('gloss', sphereGeo(0.035, 8, 6), 0xd8322a, -0.15, 1.07, 0.55);
    B.add('gloss', sphereGeo(0.03, 8, 6), 0xe8c43a, 0.1, 1.06, 0.58);
    B.pop();

    // Dart tahtası (batı duvarı)
    for (const [r, col, off] of [
      [0.4, C.black, 0.02],
      [0.32, 0xb8322a, 0.035],
      [0.24, C.cream, 0.05],
      [0.14, 0x2a7a3c, 0.065],
      [0.05, 0xb8322a, 0.08],
    ]) {
      wallBatch.west.add('matte', cylGeo(r, r, 0.02, 16), col, -WX + off, 1.75, 1.0, 0, 0, Math.PI / 2);
    }
  }

  // --- TV köşesi: TV'ye dönük iki kanepe (salon oturma yerleri 3-6) + alçak sehpa ---
  for (const sf of TV_SOFAS) {
    B.push(sf.x, 0, sf.z, sf.ry);
    B.box('matte', 2.0, 0.3, 0.86, 0, 0.15, 0, C.woodDark); // kaide
    B.box('gloss', 1.84, 0.16, 0.78, 0, 0.38, 0.02, C.leather); // minder
    B.box('gloss', 1.84, 0.56, 0.2, 0, 0.66, -0.36, C.leather); // sırtlık (oturanın arkası, -Z)
    for (const ax of [-0.96, 0.96]) B.box('gloss', 0.16, 0.5, 0.86, ax, 0.5, 0, C.leather); // kolçak
    for (const ox of [-0.48, 0.48]) {
      B.add('matte', boxGeo(0.4, 0.34, 0.12), ox < 0 ? 0xd9a441 : 0x2f4a6a, ox, 0.62, -0.22, -0.2, 0, 0);
    }
    for (const lx of [-0.9, 0.9]) for (const lz of [-0.34, 0.34]) B.box('metal', 0.06, 0.06, 0.06, lx, 0.02, lz, C.brass);
    B.pop();
  }
  B.push(TV_TABLE.x, 0, TV_TABLE.z);
  B.box('gloss', 1.3, 0.06, 0.6, 0, 0.42, 0, C.woodLight);
  for (const lx of [-0.55, 0.55]) for (const lz of [-0.22, 0.22]) B.box('matte', 0.05, 0.4, 0.05, lx, 0.2, lz, C.woodDark);
  B.cyl('metal', 0.16, 0.16, 0.02, 12, 0.3, 0.46, 0, C.brass); // çay tepsisi
  B.pop();

  // Saksılar (köşeler + giriş)
  for (const p of PLANTER_SPOTS) {
    B.cyl('matte', 0.32, 0.24, 0.55, 10, p.x, 0.275, p.z, C.terracotta);
    B.add('matte', sphereGeo(0.42, 8, 6), C.leaf, p.x, 0.95, p.z, 0, 0, 0, 1, 1.15, 1);
    B.add('matte', coneGeo(0.26, 0.9, 7), C.leaf2, p.x + 0.08, 1.35, p.z - 0.05);
  }

  // Güney duvarı: giriş kapısı (çift kanat) + tabela
  {
    const SB = wallBatch.south;
    SB.box('matte', 2.5, 2.8, 0.06, 0, 1.41, WZ - 0.03, C.woodDark);
    SB.box('gloss', 1.0, 2.5, 0.05, -0.52, 1.27, WZ - 0.08, C.woodRed);
    SB.box('gloss', 1.0, 2.5, 0.05, 0.52, 1.27, WZ - 0.08, C.woodRed);
    SB.add('metal', sphereGeo(0.05, 8, 6), C.brass, -0.12, 1.2, WZ - 0.13);
    SB.add('metal', sphereGeo(0.05, 8, 6), C.brass, 0.12, 1.2, WZ - 0.13);
    const s = makeTextSign('KAHVEHANE', { w: 2.4, h: 0.5 });
    s.position.set(0, 3.25, WZ - 0.03);
    s.rotation.y = Math.PI;
    wallGroups.south.add(s);
  }

  // Birleştir
  B.build(scene, MAT);
  wallBatchAll.build(wallGroup, WALL_MAT);

  return {
    tvScreen, // ileride YouTube dokusu bu ekrana bağlanacak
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
