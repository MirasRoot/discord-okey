import * as THREE from 'three';
import {
  ATARI_SPOT,
  BLACKJACK_SEAT_SPOTS,
  DIVIDER_X,
  GAME_ZONES,
  PLANTER_SPOTS,
  STATION_ACTIVE,
  WALL_HEIGHT,
  WALL_X,
  WALL_Z,
} from './constants.js';
import { StaticBatch, boxGeo, coneGeo, cylGeo, sphereGeo } from './world-batch.js';
import { registerSceneTexture } from './world-textures.js';

let cachedYakindaPlaqueMat = null;

function makeYakindaPlaqueCanvas() {
  const w = 256;
  const h = 96;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#d6ad58');
    grad.addColorStop(0.5, '#be903b');
    grad.addColorStop(1, '#9d7229');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);

    g.strokeStyle = '#3b2412';
    g.lineWidth = 5;
    g.strokeRect(5, 5, w - 10, h - 10);
    g.strokeStyle = 'rgba(255, 240, 198, 0.45)';
    g.lineWidth = 2;
    g.strokeRect(11, 11, w - 22, h - 22);

    g.fillStyle = '#24140a';
    g.font = 'bold 42px Georgia, "Times New Roman", serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('YAKINDA', w / 2, h / 2 + 2);
  }
  return c;
}

function getYakindaPlaqueMaterial() {
  if (cachedYakindaPlaqueMat) return cachedYakindaPlaqueMat;
  const tex = registerSceneTexture(new THREE.CanvasTexture(makeYakindaPlaqueCanvas()), {
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  cachedYakindaPlaqueMat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.48,
    metalness: 0.35,
  });
  return cachedYakindaPlaqueMat;
}

// İstasyonun aktif olup olmadığını STATION_ACTIVE bayrağından okur
export function isStationActive(key) {
  return Boolean(key && STATION_ACTIVE[key]);
}

// StaticBatch build() çağrısına "YAKINDA" levha malzemesini ekler (tek çizim çağrısında birleşir)
export function withYakindaMat(matSpec) {
  return {
    ...matSpec,
    yakindaPlaque: { material: getYakindaPlaqueMaterial(), receive: true },
  };
}

/**
 * "Henüz yok" görsel dili (PLAN-MEKAN4 §3):
 * Oynanamayan istasyonlara krem keten toz örtüsü (isteğe bağlı) + iki pirinç direk +
 * bordo kadife kordon + ışıltısız "YAKINDA" pirinç levhası ekler. Çarpışma oluşturmaz.
 * STATION_ACTIVE[station.key] true ise hiçbir şey eklemez.
 */
export function addYakindaOrtusu(ctx, station) {
  if (!station) return false;
  if (station.key && isStationActive(station.key)) return false;

  const { scene, mats, C } = ctx;
  const ownBatch = !station.batch;
  const B = station.batch || new StaticBatch();

  const {
    x = 0,
    z = 0,
    shape = 'box',
    halfW = 0.8,
    halfD = 1.2,
    radius = 0.8,
    flatX = x,
    topY = 0.86,
    drapeDrop = 0.28,
    drape = true,
    ropeX = x,
    ropeZ = z + 1.2,
    ropeRy = 0,
    ropeSpan = 1.25,
  } = station;

  // 1) Krem keten toz örtüsü (sarkık, hafif eğik etek panelleri)
  if (drape) {
    if (shape === 'round') {
      B.cyl('linen', radius + 0.05, radius + 0.08, 0.036, 16, x, topY + 0.02, z, C.linen);
      B.cyl('linen', radius + 0.07, radius + 0.16, drapeDrop, 16, x, topY - drapeDrop / 2 + 0.015, z, C.linenShade);
    } else if (shape === 'half') {
      const topHalf = new THREE.CylinderGeometry(radius + 0.04, radius + 0.06, 0.036, 16, 1, false, 0, Math.PI);
      B.add('linen', topHalf, C.linen, flatX, topY + 0.02, z);
      topHalf.dispose();
      const skirtHalf = new THREE.CylinderGeometry(radius + 0.05, radius + 0.13, drapeDrop, 16, 1, false, 0, Math.PI);
      B.add('linen', skirtHalf, C.linenShade, flatX, topY - drapeDrop / 2 + 0.015, z);
      skirtHalf.dispose();
      B.add(
        'linen',
        boxGeo(0.028, drapeDrop, radius * 2 + 0.08),
        C.linenShade,
        flatX - 0.03,
        topY - drapeDrop / 2 + 0.015,
        z,
        0,
        0,
        -0.14
      );
    } else {
      const w = halfW * 2;
      const d = halfD * 2;
      const midY = topY - drapeDrop / 2 + 0.015;
      const out = drapeDrop * 0.07;
      B.box('linen', w + 0.06, 0.036, d + 0.06, x, topY + 0.02, z, C.linen);
      // 4 sarkık kenar paneli (hafif dışa açılı, kırışık hissiyatı için ton farkı)
      B.add('linen', boxGeo(w + 0.08, drapeDrop, 0.026), C.linenShade, x, midY, z - halfD - 0.02 - out, 0.14, 0, 0);
      B.add('linen', boxGeo(w + 0.08, drapeDrop, 0.026), C.linenShade, x, midY, z + halfD + 0.02 + out, -0.14, 0, 0);
      B.add('linen', boxGeo(0.026, drapeDrop, d + 0.08), C.linen, x - halfW - 0.02 - out, midY, z, 0, 0, -0.14);
      B.add('linen', boxGeo(0.026, drapeDrop, d + 0.08), C.linen, x + halfW + 0.02 + out, midY, z, 0, 0, 0.14);
    }
  }

  // 2) İstasyon önünde iki pirinç direk + bordo kadife kordon + "YAKINDA" levhası
  const halfSpan = ropeSpan / 2;
  B.push(ropeX, 0, ropeZ, ropeRy);

  for (const sx of [-halfSpan, halfSpan]) {
    B.cyl('metal', 0.11, 0.135, 0.03, 12, sx, 0.015, 0, C.brassDark);
    B.cyl('metal', 0.022, 0.026, 0.85, 10, sx, 0.44, 0, C.brass);
    B.add('metal', sphereGeo(0.04, 8, 6), C.brass, sx, 0.89, 0);
  }

  // Bordo kadife sarkık kordon (6 parçalı katenari eğrisi)
  const segs = 6;
  const sag = 0.14;
  const hookY = 0.81;
  for (let i = 0; i < segs; i++) {
    const t0 = (i / segs) * 2 - 1;
    const t1 = ((i + 1) / segs) * 2 - 1;
    const x0 = t0 * halfSpan;
    const x1 = t1 * halfSpan;
    const y0 = hookY - sag * (1 - t0 * t0);
    const y1 = hookY - sag * (1 - t1 * t1);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    const rz = -Math.atan2(dx, dy);
    B.add('velvet', cylGeo(0.022, 0.022, len + 0.016, 8), C.velvet, (x0 + x1) / 2, (y0 + y1) / 2, 0, 0, 0, rz);
  }

  // Kordon ortasında küçük pirinç "YAKINDA" levhası (ön ve arka yüz)
  const plaqueY = hookY - sag - 0.075;
  B.box('metal', 0.34, 0.13, 0.016, 0, plaqueY, 0, C.brass);
  for (const hx of [-0.11, 0.11]) {
    B.cyl('metal', 0.006, 0.006, 0.04, 6, hx, plaqueY + 0.075, 0, C.brassDark);
  }
  B.planeUV('yakindaPlaque', 0.31, 0.105, 0, plaqueY, 0.0095, 0xffffff);
  B.planeUV('yakindaPlaque', 0.31, 0.105, 0, plaqueY, -0.0095, 0xffffff, 0, Math.PI, 0);

  B.pop();

  if (ownBatch) {
    B.build(scene, withYakindaMat(mats.batch));
  }
  return true;
}

// Oyun salonu (batı kanat, x -21..-5.2): M3 sade yer tutucular + "YAKINDA" görsel dili
export function buildSalon(ctx) {
  const { scene, wallGroup, mats, C } = ctx;
  const B = new StaticBatch();
  const WB = new StaticBatch();
  const H = WALL_HEIGHT;

  // Masa üstü yeşil abajur (aktif istasyonda parlak, pasif istasyonda sönük)
  function addSalonLamp(x, z, y, active, width = 0.46, depth = 0.46) {
    const glowKey = active ? 'glow' : 'glowDim';
    const glowCol = active ? C.lampGlow : C.lampDim;
    if (depth > width * 1.5) {
      // Bilardo uzun üçlü abajur yer tutucusu
      B.box('gloss', width, 0.15, depth, x, y, z, C.enamel);
      B.box(glowKey, width - 0.06, 0.012, depth - 0.08, x, y - 0.08, z, glowCol);
      for (const lz of [-depth * 0.35, depth * 0.35]) {
        B.cyl('metal', 0.008, 0.008, H - y - 0.07, 4, x, (H + y + 0.07) / 2, z + lz, C.brassDark);
      }
    } else {
      B.cyl('metal', 0.009, 0.009, H - y, 4, x, (H + y) / 2, z, C.brassDark);
      B.cyl('gloss', 0.1, 0.42, 0.28, 12, x, y, z, C.enamel);
      B.cyl('metal', 0.43, 0.43, 0.025, 12, x, y - 0.14, z, C.brass);
      B.cyl(glowKey, 0.38, 0.38, 0.012, 12, x, y - 0.152, z, glowCol);
    }
  }

  // 1) Bilardo (-12.5, -6.5), uzun eksen z
  {
    const z = GAME_ZONES.bilardo;
    const active = isStationActive('bilardo');
    B.push(z.x, 0, z.z);
    for (const lx of [-0.58, 0.58]) {
      for (const lz of [-1.1, 0, 1.1]) {
        B.box('matte', 0.2, 0.62, 0.2, lx, 0.31, lz, C.mahoganyDark);
      }
    }
    B.box('gloss', 1.56, 0.22, 2.76, 0, 0.71, 0, C.mahogany);
    B.boxUV('feltGreen', 1.36, 0.04, 2.56, 0, 0.83, 0, 0xffffff, 0.8, 0.45);
    for (const sx of [-0.73, 0.73]) B.box('gloss', 0.1, 0.08, 2.76, sx, 0.86, 0, C.mahoganyDark);
    for (const sz of [-1.33, 1.33]) B.box('gloss', 1.56, 0.08, 0.1, 0, 0.86, sz, C.mahoganyDark);
    B.pop();
    addSalonLamp(z.x, z.z, 2.05, active, 0.44, 1.9);

    // Istaka askısı (kuzey duvarı x = bilardo.x, lambri üstü)
    WB.box('matte', 1.3, 0.09, 0.08, z.x, 1.35, -WALL_Z + 0.05, C.mahoganyDark);
    WB.box('matte', 1.3, 0.09, 0.08, z.x, 2.6, -WALL_Z + 0.05, C.mahoganyDark);
    for (let i = 0; i < 4; i++) {
      WB.cyl('matte', 0.015, 0.024, 1.4, 6, z.x - 0.45 + i * 0.3, 1.98, -WALL_Z + 0.1, C.woodLight);
    }

    addYakindaOrtusu(ctx, {
      key: 'bilardo',
      batch: B,
      x: z.x,
      z: z.z,
      shape: 'box',
      halfW: 0.78,
      halfD: 1.38,
      topY: 0.9,
      ropeX: z.x + 1.18,
      ropeZ: z.z,
      ropeRy: Math.PI / 2,
      ropeSpan: 1.4,
    });
  }

  // 2) Rulet (-18.3, -7.5), uzun eksen z, çark kuzeyde, krupiye batıda
  {
    const z = GAME_ZONES.rulet;
    const active = isStationActive('rulet');
    B.push(z.x, 0, z.z);
    for (const lx of [-0.55, 0.55]) {
      for (const lz of [-1.15, 1.15]) {
        B.box('matte', 0.14, 0.64, 0.14, lx, 0.32, lz, C.mahoganyDark);
      }
    }
    B.box('gloss', 1.5, 0.18, 2.7, 0, 0.73, 0, C.mahogany);
    B.box('velvet', 1.54, 0.06, 2.74, 0, 0.83, 0, C.velvet);
    B.boxUV('feltGreen', 1.28, 0.03, 1.72, 0, 0.85, 0.38, 0xffffff, 0.8, 0.45);
    // Kuzey ucunda çark gövdesi (yer tutucu)
    B.cyl('gloss', 0.48, 0.42, 0.12, 16, 0, 0.89, -0.82, C.mahoganyDark);
    B.cyl('metal', 0.36, 0.36, 0.03, 16, 0, 0.96, -0.82, C.brass);
    B.add('metal', coneGeo(0.055, 0.14, 8), C.brass, 0, 1.03, -0.82);
    B.pop();
    addSalonLamp(z.x, z.z, 2.4, active);

    addYakindaOrtusu(ctx, {
      key: 'rulet',
      batch: B,
      x: z.x,
      z: z.z,
      shape: 'box',
      halfW: 0.78,
      halfD: 1.38,
      topY: 0.97,
      ropeX: z.x + 1.08,
      ropeZ: z.z,
      ropeRy: Math.PI / 2,
      ropeSpan: 1.35,
    });
  }

  // 3) Blackjack (-19.0, 1.5): yarım ay masa, düz kenar batıda (flatX = -19.5), kavis doğuya + 5 tabure
  {
    const z = GAME_ZONES.blackjack;
    const active = isStationActive('blackjack');
    const flatX = z.x - z.halfW + 0.3; // -19.5
    B.push(flatX, 0, z.z);
    B.box('matte', 0.52, 0.72, 1.3, 0.38, 0.36, 0, C.mahoganyDark);

    const rimHalf = new THREE.CylinderGeometry(1.3, 1.3, 0.1, 16, 1, false, 0, Math.PI);
    B.add('velvet', rimHalf, C.velvet, 0, 0.78, 0);
    rimHalf.dispose();

    const bodyHalf = new THREE.CylinderGeometry(1.24, 1.24, 0.12, 16, 1, false, 0, Math.PI);
    B.add('gloss', bodyHalf, C.mahogany, 0, 0.73, 0);
    bodyHalf.dispose();

    const feltHalf = new THREE.CylinderGeometry(1.12, 1.12, 0.03, 16, 1, false, 0, Math.PI);
    B.add('matte', feltHalf, C.feltTeal, 0, 0.84, 0);
    feltHalf.dispose();

    B.box('gloss', 0.04, 0.12, 2.6, 0, 0.77, 0, C.mahoganyDark); // batı düz kenar kapağı
    B.box('gloss', 0.26, 0.06, 0.65, 0.22, 0.86, 0, C.black); // fiş kutusu yer tutucu
    B.pop();
    addSalonLamp(z.x + 0.25, z.z, 2.35, active);

    // 5 tabure (BLACKJACK_SEAT_SPOTS sabitinden okunur)
    for (const s of BLACKJACK_SEAT_SPOTS) {
      B.push(s.x, 0, s.z);
      B.cyl('metal', 0.16, 0.2, 0.03, 10, 0, 0.015, 0, C.brassDark);
      B.cyl('matte', 0.035, 0.045, 0.48, 8, 0, 0.26, 0, C.mahoganyDark);
      B.cyl('metal', 0.15, 0.15, 0.018, 12, 0, 0.19, 0, C.brass);
      B.cyl('velvet', 0.2, 0.19, 0.09, 12, 0, 0.54, 0, C.velvet);
      B.pop();
    }

    // Krupiye arkası batı duvarında maun pano + koyu ayna yer tutucusu
    WB.box('matte', 0.06, 1.8, 2.6, -WALL_X + 0.04, 2.2, z.z, C.mahoganyDark);
    WB.box('mirror', 0.03, 1.45, 2.2, -WALL_X + 0.075, 2.2, z.z, C.mirrorDark);

    addYakindaOrtusu(ctx, {
      key: 'blackjack',
      batch: B,
      x: z.x,
      z: z.z,
      shape: 'half',
      flatX,
      radius: 1.3,
      topY: 0.86,
      ropeX: flatX + 2.45,
      ropeZ: z.z,
      ropeRy: Math.PI / 2,
      ropeSpan: 1.5,
    });
  }

  // 4) Poker (-12.5, 7.0): sekizgen masa
  {
    const z = GAME_ZONES.poker;
    const active = isStationActive('poker');
    B.push(z.x, 0, z.z);
    B.cyl('matte', 0.3, 0.5, 0.72, 8, 0, 0.36, 0, C.mahoganyDark);
    B.add('velvet', cylGeo(1.15, 1.15, 0.1, 8), C.velvet, 0, 0.78, 0, 0, Math.PI / 8, 0);
    B.add('matte', cylGeo(0.95, 0.95, 0.03, 8), C.feltTeal, 0, 0.84, 0, 0, Math.PI / 8, 0);
    B.pop();
    addSalonLamp(z.x, z.z, 2.35, active);

    addYakindaOrtusu(ctx, {
      key: 'poker',
      batch: B,
      x: z.x,
      z: z.z,
      shape: 'round',
      radius: 1.15,
      topY: 0.86,
      ropeX: z.x + 1.48,
      ropeZ: z.z,
      ropeRy: Math.PI / 2,
      ropeSpan: 1.35,
    });
  }

  // 5) Atari (-8.2, -11.3, güneye bakar): kapalıyken koyu cam ekran, parlama yok
  {
    const ar = ATARI_SPOT;
    const active = isStationActive('atari');
    B.push(ar.x, 0, ar.z, 0); // güneye (+Z) bakar
    B.box('gloss', 0.82, 1.76, 0.74, 0, 0.88, 0, C.mahogany);
    B.box('matte', 0.76, 1.72, 0.76, 0, 0.88, 0.01, C.mahoganyDark);
    B.box('gloss', 0.82, 0.08, 0.44, 0, 1.0, 0.42, C.black);
    // Ekran: aktif değilken koyu cam (parlama yok)
    B.add(
      active ? 'glow' : 'gloss',
      boxGeo(0.62, 0.46, 0.02),
      active ? 0x3fd6c8 : C.glassDark,
      0,
      1.37,
      0.38,
      -0.24,
      0,
      0
    );
    B.box(active ? 'glow' : 'matte', 0.7, 0.15, 0.02, 0, 1.68, 0.39, active ? 0xffc266 : C.mahoganyDark);
    B.pop();

    addYakindaOrtusu(ctx, {
      key: 'atari',
      batch: B,
      x: ar.x,
      z: ar.z,
      drape: false,
      ropeX: ar.x,
      ropeZ: ar.z + 0.85,
      ropeRy: 0,
      ropeSpan: 1.05,
    });
  }

  // 6) Dart (-17.0, y=1.73, z=11.97 kuzeye bakar, atış çizgisi z=9.6): kapalıyken kapakları kapalı dolap
  {
    const dartX = -17.0;
    const dartY = 1.73;
    const active = isStationActive('dart');
    const wallZ = WALL_Z - 0.04;
    if (active) {
      // Açık dolap + mantar tahta
      WB.box('matte', 0.82, 0.9, 0.08, dartX, dartY, wallZ, C.mahoganyDark);
      WB.box('matte', 0.4, 0.88, 0.04, dartX - 0.62, dartY, wallZ - 0.03, C.mahogany);
      WB.box('matte', 0.4, 0.88, 0.04, dartX + 0.62, dartY, wallZ - 0.03, C.mahogany);
      WB.add('matte', cylGeo(0.32, 0.32, 0.03, 16), C.cork, dartX, dartY, wallZ - 0.055, Math.PI / 2, 0, 0);
    } else {
      // Kapalı maun dolap kapakları ("Henüz yok" görsel dili)
      WB.box('matte', 0.84, 0.92, 0.1, dartX, dartY, wallZ - 0.02, C.mahoganyDark);
      WB.box('matte', 0.39, 0.84, 0.03, dartX - 0.205, dartY, wallZ - 0.085, C.mahogany);
      WB.box('matte', 0.39, 0.84, 0.03, dartX + 0.205, dartY, wallZ - 0.085, C.mahogany);
    }
    // Pirinç atış çizgisi (z = 9.6)
    B.box('metal', 0.8, 0.008, 0.04, dartX, 0.004, 9.6, C.brass);

    addYakindaOrtusu(ctx, {
      key: 'dart',
      batch: B,
      x: dartX,
      z: WALL_Z - 0.2,
      drape: false,
      ropeX: dartX,
      ropeZ: WALL_Z - 0.85,
      ropeRy: Math.PI,
      ropeSpan: 1.1,
    });
  }

  // Salon saksıları (PLANTER_SPOTS içinden batı kanatta kalanlar)
  for (const p of PLANTER_SPOTS) {
    if (p.x >= DIVIDER_X) continue;
    B.cyl('matte', 0.3, 0.23, 0.54, 10, p.x, 0.27, p.z, C.mahoganyDark);
    B.cyl('metal', 0.31, 0.31, 0.03, 10, p.x, 0.52, p.z, C.brass);
    B.add('matte', sphereGeo(0.4, 8, 6), C.leaf, p.x, 0.92, p.z, 0, 0, 0, 1, 1.15, 1);
    B.add('matte', coneGeo(0.24, 0.85, 7), C.leaf2, p.x + 0.06, 1.32, p.z - 0.04);
  }

  B.build(scene, withYakindaMat(mats.batch));
  WB.build(wallGroup, mats.wall);
}
