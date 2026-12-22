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
import { StaticBatch, boxGeo, coneGeo, cylGeo, sphereGeo, torusGeo } from './world-batch.js';
import { registerSceneTexture } from './world-textures.js';

let cachedYakindaPlaqueMat = null;

// Levha ölçüleri (m): yürüyüş kamerasından (6-9 m) okunacak büyüklükte
const PLAQUE_W = 0.72;
const PLAQUE_H = 0.22;

function makeYakindaPlaqueCanvas() {
  const w = 512;
  const h = 160;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) {
    // Açık pirinç zemin (koyu harfle yüksek kontrast)
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#ecc874');
    grad.addColorStop(0.5, '#d9b05a');
    grad.addColorStop(1, '#bf9440');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);

    g.strokeStyle = '#2a170a';
    g.lineWidth = 9;
    g.strokeRect(5, 5, w - 10, h - 10);
    g.strokeStyle = 'rgba(255, 244, 210, 0.55)';
    g.lineWidth = 3;
    g.strokeRect(16, 16, w - 32, h - 32);

    // Kalın, alanı dolduran koyu harfler (genişliğe sığacak şekilde ölçeklenir)
    const text = 'YAKINDA';
    const maxW = w - 64;
    let size = 112;
    g.font = `900 ${size}px "Arial Black", "Segoe UI Black", Arial, sans-serif`;
    const mw = g.measureText(text).width;
    if (mw > maxW) {
      size = Math.floor((size * maxW) / mw);
      g.font = `900 ${size}px "Arial Black", "Segoe UI Black", Arial, sans-serif`;
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.strokeStyle = '#140a04';
    g.lineWidth = 4;
    g.strokeText(text, w / 2, h / 2 + 4);
    g.fillStyle = '#140a04';
    g.fillText(text, w / 2, h / 2 + 4);
  }
  return c;
}

function getYakindaPlaqueMaterial() {
  if (cachedYakindaPlaqueMat) return cachedYakindaPlaqueMat;
  const tex = registerSceneTexture(new THREE.CanvasTexture(makeYakindaPlaqueCanvas()), {
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  // Mat (ışıltısız) yüzey; loş salonda da okunsun diye dokunun kendisinden hafif öz ışıma
  cachedYakindaPlaqueMat = new THREE.MeshStandardMaterial({
    map: tex,
    emissive: 0xffffff,
    emissiveMap: tex,
    emissiveIntensity: 0.24,
    roughness: 0.62,
    metalness: 0.1,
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
 * İsteğe bağlı `humps: [{ dx, dz, r, h }]`: örtü altında kalan çıkıntılar (ör. rulet çarkı) için
 * masa merkezine (yarım ayda flatX'e) göre konumlanan keten tümsekler.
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
    humps = [],
    ropeX = x,
    ropeZ = z + 1.2,
    ropeRy = 0,
    ropeSpan = 1.25,
  } = station;

  // 1) Krem keten toz örtüsü (sarkık, hafif eğik etek panelleri; kutuda köşeleri daha aşağı sarkar)
  if (drape) {
    const midY = topY - drapeDrop / 2 + 0.015;
    if (shape === 'round') {
      B.cyl('linen', radius + 0.05, radius + 0.08, 0.036, 16, x, topY + 0.02, z, C.linen);
      B.cyl('linen', radius + 0.07, radius + 0.16, drapeDrop, 16, x, midY, z, C.linenShade);
    } else if (shape === 'half') {
      const topHalf = new THREE.CylinderGeometry(radius + 0.04, radius + 0.06, 0.036, 20, 1, false, 0, Math.PI);
      B.add('linen', topHalf, C.linen, flatX, topY + 0.02, z);
      topHalf.dispose();
      const skirtHalf = new THREE.CylinderGeometry(radius + 0.05, radius + 0.13, drapeDrop, 20, 1, false, 0, Math.PI);
      B.add('linen', skirtHalf, C.linenShade, flatX, midY, z);
      skirtHalf.dispose();
      B.add('linen', boxGeo(0.028, drapeDrop, radius * 2 + 0.08), C.linenShade, flatX - 0.03, midY, z, 0, 0, -0.14);
    } else {
      const w = halfW * 2;
      const d = halfD * 2;
      const out = drapeDrop * 0.07;
      B.box('linen', w + 0.06, 0.036, d + 0.06, x, topY + 0.02, z, C.linen);
      // 4 sarkık kenar paneli (hafif dışa açılı, kırışık hissiyatı için ton farkı)
      B.add('linen', boxGeo(w + 0.08, drapeDrop, 0.026), C.linenShade, x, midY, z - halfD - 0.02 - out, 0.14, 0, 0);
      B.add('linen', boxGeo(w + 0.08, drapeDrop, 0.026), C.linenShade, x, midY, z + halfD + 0.02 + out, -0.14, 0, 0);
      B.add('linen', boxGeo(0.026, drapeDrop, d + 0.08), C.linen, x - halfW - 0.02 - out, midY, z, 0, 0, -0.14);
      B.add('linen', boxGeo(0.026, drapeDrop, d + 0.08), C.linen, x + halfW + 0.02 + out, midY, z, 0, 0, 0.14);
      // Köşelerde daha aşağı sarkan uçlar (45° döndürülmüş ince paneller)
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          B.add(
            'linen',
            boxGeo(0.16, drapeDrop * 1.25, 0.022),
            C.linenShade,
            x + sx * (halfW + 0.03 + out),
            topY - drapeDrop * 0.6,
            z + sz * (halfD + 0.03 + out),
            0,
            sx * sz > 0 ? Math.PI / 4 : -Math.PI / 4,
            0
          );
        }
      }
    }
    // Örtü altında kalan çıkıntılar için keten tümsekler
    for (const hp of humps) {
      const hx = (shape === 'half' ? flatX : x) + (hp.dx || 0);
      const hz = z + (hp.dz || 0);
      const hr = hp.r || 0.4;
      const hh = hp.h || 0.15;
      B.cyl('linen', hr * 0.78, hr + 0.06, hh, 14, hx, topY + 0.02 + hh / 2, hz, C.linen);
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

  // Kordon ortasında pirinç "YAKINDA" levhası (ön ve arka yüz); askılar kordona kadar uzanır
  const plaqueY = hookY - sag - 0.03 - PLAQUE_H / 2;
  const plaqueTop = plaqueY + PLAQUE_H / 2;
  B.box('metal', PLAQUE_W + 0.03, PLAQUE_H + 0.03, 0.016, 0, plaqueY, 0, C.brassDark);
  const hookX = Math.min(PLAQUE_W * 0.36, halfSpan * 0.8);
  for (const hx of [-hookX, hookX]) {
    const t = hx / halfSpan;
    const ropeY = hookY - sag * (1 - t * t);
    const len = Math.max(0.02, ropeY - plaqueTop + 0.012);
    B.cyl('metal', 0.006, 0.006, len, 6, hx, plaqueTop + len / 2, 0, C.brassDark);
  }
  B.planeUV('yakindaPlaque', PLAQUE_W, PLAQUE_H, 0, plaqueY, 0.0095, 0xffffff);
  B.planeUV('yakindaPlaque', PLAQUE_W, PLAQUE_H, 0, plaqueY, -0.0095, 0xffffff, 0, Math.PI, 0);

  B.pop();

  if (ownBatch) {
    B.build(scene, withYakindaMat(mats.batch));
  }
  return true;
}

// Salon modülüne özgü renkler (paylaşılan paletin dışında kalanlar)
const RED_ACCENT = 0x8a1712;
const BLACK_POCKET = 0x15110f;
const ZERO_GREEN = 0x1f6b3a;
const RULET_RED = 0x8c1a16;
const LINE_CREAM = 0xe9dcbc;
const CHIP_COLORS = [0xe9e2d0, 0xa3161c, 0x1d3f7a, 0x1f5f32, 0x141110];
const ATARI_SCREEN = 0x3fd6c8;
const ATARI_MARQUEE = 0xffc266;
const ROULETTE_REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

// Yarım silindir/disk (x ≥ 0 yarısı; düz kenar yerel x = 0 boyunca)
function halfCyl(rTop, rBot, h, seg = 20) {
  return new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, false, 0, Math.PI);
}

// Oyun salonu (batı kanat, x -21..-5.2): gerçek görünümlü sade istasyonlar + "YAKINDA" görsel dili.
// Tüm parçalar tek StaticBatch'te (malzeme anahtarı başına bir çizim çağrısı); çarpışma eklenmez,
// gövdeler GAME_ZONES / ATARI_SPOT / BLACKJACK_SEAT_SPOTS kutu-daireleri içinde kalır.
export function buildSalon(ctx) {
  const { scene, mats, C } = ctx;
  const B = new StaticBatch();
  const H = WALL_HEIGHT;

  // Tavana asılı tek yeşil emaye abajur (aktif istasyonda parlak, pasif istasyonda sönük)
  function addPendant(x, z, y, active) {
    const glowKey = active ? 'glow' : 'glowDim';
    const glowCol = active ? C.lampGlow : C.lampDim;
    B.cyl('metal', 0.07, 0.07, 0.025, 10, x, H - 0.02, z, C.brassDark); // tavan göbeği
    B.cyl('metal', 0.008, 0.008, H - y - 0.16, 4, x, (H + y + 0.16) / 2, z, C.brassDark);
    B.cyl('metal', 0.03, 0.03, 0.06, 8, x, y + 0.17, z, C.brass);
    B.cyl('gloss', 0.07, 0.4, 0.27, 14, x, y, z, C.enamel);
    B.add('metal', torusGeo(0.405, 0.014, 6, 20), C.brass, x, y - 0.135, z, Math.PI / 2, 0, 0);
    B.cyl(glowKey, 0.37, 0.37, 0.01, 14, x, y - 0.13, z, glowCol);
  }

  // =========================================================================================
  // 1) Bilardo (-12.5, -6.5), uzun eksen z: maun gövde, tornalı 6 ayak, yeşil çuha, banda,
  //    6 cep, sedef nişan noktaları, üçlü yeşil abajur, kuzey duvarında ıstaka askısı
  // =========================================================================================
  {
    const zn = GAME_ZONES.bilardo;
    const active = isStationActive('bilardo');
    const OW = 1.56; // dış en (x)
    const OD = 2.78; // dış boy (z)
    const railW = 0.12;
    const railTop = 0.875;
    const bedTop = 0.83;
    B.push(zn.x, 0, zn.z);
    // Tornalı ayaklar (6): taban + gövde + şişkin boğum + başlık
    for (const lx of [-0.6, 0.6]) {
      for (const lz of [-1.18, 0, 1.18]) {
        B.cyl('matte', 0.085, 0.1, 0.06, 10, lx, 0.03, lz, C.mahoganyDark);
        B.cyl('gloss', 0.065, 0.05, 0.5, 10, lx, 0.31, lz, C.mahogany);
        B.add('gloss', sphereGeo(0.095, 10, 8), C.mahogany, lx, 0.24, lz, 0, 0, 0, 1, 0.8, 1);
        B.cyl('gloss', 0.09, 0.07, 0.08, 10, lx, 0.58, lz, C.mahoganyDark);
      }
    }
    // Etek + alt pervaz
    B.box('gloss', OW - 0.06, 0.2, OD - 0.06, 0, 0.7, 0, C.mahogany);
    B.box('matte', OW - 0.02, 0.03, OD - 0.02, 0, 0.6, 0, C.mahoganyDark);
    // Oyun yatağı (çuha)
    const bedW = OW - railW * 2;
    const bedD = OD - railW * 2;
    B.boxUV('feltGreen', bedW, 0.04, bedD, 0, bedTop - 0.02, 0, 0xffffff, 0.8, 0.45);
    // Banda lastikleri (çuha kaplı, cep boşluklarıyla)
    const cushH = 0.035;
    const cushY = bedTop + cushH / 2;
    const longLen = bedD / 2 - 0.13;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        B.boxUV('feltGreen', 0.045, cushH, longLen, sx * (bedW / 2 - 0.022), cushY, sz * (bedD / 4), 0xffffff, 0.8, 0.45);
      }
    }
    for (const sz of [-1, 1]) {
      B.boxUV('feltGreen', bedW - 0.24, cushH, 0.045, 0, cushY, sz * (bedD / 2 - 0.022), 0xffffff, 0.8, 0.45);
    }
    // Maun bandalar (üst ray)
    for (const sx of [-1, 1]) B.box('gloss', railW, 0.07, OD, sx * (OW / 2 - railW / 2), railTop - 0.035, 0, C.mahoganyDark);
    for (const sz of [-1, 1]) B.box('gloss', OW - railW * 2, 0.07, railW, 0, railTop - 0.035, sz * (OD / 2 - railW / 2), C.mahoganyDark);
    // 6 cep: siyah ağız + deri sepet + pirinç cep kapağı
    for (const sx of [-1, 1]) {
      for (const pz of [-(bedD / 2), 0, bedD / 2]) {
        const px = sx * (bedW / 2);
        B.cyl('matte', 0.058, 0.058, 0.02, 12, px, railTop + 0.002, pz, BLACK_POCKET);
        B.cyl('velvet', 0.06, 0.045, 0.14, 10, px, railTop - 0.12, pz, BLACK_POCKET);
        B.cyl('metal', 0.075, 0.075, 0.012, 12, px + sx * 0.02, railTop + 0.001, pz, C.brassDark);
      }
    }
    // Sedef nişan noktaları (uzun bandada 6, kısa bandada 3)
    for (const sx of [-1, 1]) {
      for (const f of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) {
        B.cyl('gloss', 0.011, 0.011, 0.004, 6, sx * (OW / 2 - railW / 2), railTop + 0.002, f * (bedD / 2), C.cream);
      }
    }
    for (const sz of [-1, 1]) {
      for (const f of [-0.5, 0, 0.5]) {
        B.cyl('gloss', 0.011, 0.011, 0.004, 6, f * (bedW / 2), railTop + 0.002, sz * (OD / 2 - railW / 2), C.cream);
      }
    }
    B.pop();

    // Üçlü yeşil abajur: maun kiriş + pirinç uç başlıkları, iki askı
    {
      const ly = 1.95;
      const glowKey = active ? 'glow' : 'glowDim';
      const glowCol = active ? C.lampGlow : C.lampDim;
      B.box('gloss', 0.08, 0.06, 1.7, zn.x, ly + 0.2, zn.z, C.mahoganyDark);
      for (const ez of [-0.86, 0.86]) {
        B.box('metal', 0.09, 0.07, 0.03, zn.x, ly + 0.2, zn.z + ez, C.brass);
        B.cyl('metal', 0.006, 0.006, H - ly - 0.23, 4, zn.x, (H + ly + 0.23) / 2, zn.z + ez * 0.8, C.brassDark);
      }
      for (const sz of [-0.62, 0, 0.62]) {
        B.cyl('metal', 0.012, 0.012, 0.1, 6, zn.x, ly + 0.13, zn.z + sz, C.brass);
        B.cyl('gloss', 0.06, 0.24, 0.17, 14, zn.x, ly, zn.z + sz, C.enamel);
        B.add('metal', torusGeo(0.243, 0.01, 6, 18), C.brass, zn.x, ly - 0.085, zn.z + sz, Math.PI / 2, 0, 0);
        B.cyl(glowKey, 0.225, 0.225, 0.008, 14, zn.x, ly - 0.082, zn.z + sz, glowCol);
      }
    }

    // Istaka askısı (kuzey duvarı, x = bilardo.x; lambri üstü): maun pano, 6 ıstaka, tebeşirler
    {
      const wz = -WALL_Z + 0.035;
      const ax = zn.x;
      B.box('gloss', 1.25, 1.55, 0.03, ax, 1.88, wz, C.mahogany);
      B.box('gloss', 1.33, 0.08, 0.05, ax, 2.67, wz + 0.015, C.mahoganyDark); // üst korniş
      B.box('metal', 1.29, 0.018, 0.01, ax, 2.62, wz + 0.04, C.brass);
      B.box('gloss', 1.2, 0.06, 0.12, ax, 1.16, wz + 0.06, C.mahoganyDark); // alt yuva rafı
      B.box('gloss', 1.2, 0.04, 0.07, ax, 2.38, wz + 0.04, C.mahoganyDark); // üst kelepçe rafı
      for (let i = 0; i < 6; i++) {
        const cx = ax - 0.5 + i * 0.2;
        const cz = wz + 0.075;
        B.cyl('matte', 0.017, 0.016, 0.5, 8, cx, 1.44, cz, i % 2 ? C.black : C.mahoganyDark); // dipçik
        B.cyl('metal', 0.0165, 0.0165, 0.03, 8, cx, 1.705, cz, C.brass); // birleşim halkası
        B.cyl('matte', 0.009, 0.015, 0.9, 8, cx, 2.17, cz, C.woodLight); // incelen gövde
        B.cyl('gloss', 0.0092, 0.0092, 0.025, 6, cx, 2.63, cz, C.cream); // yüksük
      }
      for (const tx of [-0.52, 0.52]) B.box('matte', 0.04, 0.03, 0.04, ax + tx, 1.205, wz + 0.08, 0x3b5f9a);
    }

    addYakindaOrtusu(ctx, {
      key: 'bilardo',
      batch: B,
      x: zn.x,
      z: zn.z,
      shape: 'box',
      halfW: OW / 2,
      halfD: OD / 2,
      topY: 0.9,
      drapeDrop: 0.32,
      ropeX: zn.x + 1.18,
      ropeZ: zn.z,
      ropeRy: Math.PI / 2,
      ropeSpan: 1.4,
    });
  }

  // =========================================================================================
  // 2) Rulet (-18.3, -7.5), uzun eksen z, çark kuzeyde, krupiye batıda:
  //    maun masa + bordo kadife kenar + yeşil çuhada siyah-kırmızı yerleşim + pirinç çark
  // =========================================================================================
  {
    const zn = GAME_ZONES.rulet;
    const active = isStationActive('rulet');
    const topY = 0.85;
    B.push(zn.x, 0, zn.z);
    // Ayaklar ve etek
    for (const lx of [-0.58, 0.58]) {
      for (const lz of [-1.2, 1.2]) {
        B.cyl('gloss', 0.05, 0.04, 0.66, 8, lx, 0.33, lz, C.mahoganyDark);
        B.cyl('metal', 0.048, 0.048, 0.03, 8, lx, 0.015, lz, C.brassDark);
      }
    }
    B.box('gloss', 1.5, 0.16, 2.72, 0, 0.74, 0, C.mahogany);
    B.box('matte', 1.36, 0.04, 2.58, 0, 0.64, 0, C.mahoganyDark);
    // Bordo kadife kol dayama kenarı (güney ve iki uzun kenar), kuzey ucu maun
    B.box('velvet', 1.56, 0.07, 0.09, 0, 0.845, 1.33, C.velvet);
    for (const sx of [-1, 1]) B.box('velvet', 0.09, 0.07, 2.74, sx * 0.735, 0.845, 0, C.velvet);
    B.box('gloss', 1.42, 0.05, 0.09, 0, 0.84, -1.33, C.mahoganyDark);
    // Çuha (tüm üst yüz)
    B.boxUV('feltGreen', 1.38, 0.03, 2.58, 0, topY - 0.01, 0, 0xffffff, 0.8, 0.45);
    // Sayı ızgarası: 12 sıra × 3 sütun, krem çizgi zemin üstünde kırmızı/siyah hücreler
    const cellW = 0.17;
    const cellD = 0.12;
    const gx0 = -0.12; // ızgara merkezi x (doğuda dış bahis şeridi)
    const gz0 = -0.24; // ilk sıra (kuzey, sıfıra yakın)
    B.box('matte', cellW * 3 + 0.02, 0.004, cellD * 13 + 0.04, gx0, topY + 0.007, gz0 + (cellD * 11) / 2 - cellD / 2, LINE_CREAM);
    for (let row = 0; row < 12; row++) {
      for (let col = 0; col < 3; col++) {
        const n = row * 3 + col + 1;
        B.box('matte', cellW - 0.014, 0.005, cellD - 0.014, gx0 + (col - 1) * cellW, topY + 0.009, gz0 + row * cellD, ROULETTE_REDS.has(n) ? RULET_RED : BLACK_POCKET);
      }
    }
    // Sıfır (yeşil) ve doğu kenarında dış bahis şeridi
    B.box('matte', cellW * 3 - 0.014, 0.005, cellD - 0.014, gx0, topY + 0.009, gz0 - cellD, ZERO_GREEN);
    B.box('matte', 0.17, 0.004, cellD * 12 + 0.02, gx0 + cellW * 1.5 + 0.095, topY + 0.007, gz0 + (cellD * 11) / 2, LINE_CREAM);
    for (let k = 0; k < 6; k++) {
      const col = k === 2 ? RULET_RED : k === 3 ? BLACK_POCKET : ZERO_GREEN;
      B.box('matte', 0.15, 0.005, cellD * 2 - 0.014, gx0 + cellW * 1.5 + 0.095, topY + 0.009, gz0 + cellD * (2 * k + 0.5), col);
    }
    // Pirinç çark (kuzey ucunda): maun kase, pirinç kenar, kırmızı/siyah cepli rotor, haç tepe
    const wz = -0.86;
    B.cyl('gloss', 0.44, 0.38, 0.14, 24, 0, topY + 0.05, wz, C.mahoganyDark);
    B.add('metal', torusGeo(0.43, 0.018, 6, 28), C.brass, 0, topY + 0.12, wz, Math.PI / 2, 0, 0);
    B.cyl('gloss', 0.4, 0.4, 0.01, 24, 0, topY + 0.118, wz, C.mahogany); // top yolu
    B.cyl('metal', 0.3, 0.3, 0.012, 24, 0, topY + 0.124, wz, C.brassDark);
    const pocketsN = 37;
    for (let i = 0; i < pocketsN; i++) {
      const a = (i / pocketsN) * Math.PI * 2;
      const col = i === 0 ? ZERO_GREEN : i % 2 ? RULET_RED : BLACK_POCKET;
      B.add('matte', boxGeo(0.04, 0.012, 0.075), col, Math.sin(a) * 0.255, topY + 0.132, wz + Math.cos(a) * 0.255, 0, a, 0);
    }
    B.add('metal', coneGeo(0.16, 0.06, 16), C.brass, 0, topY + 0.16, wz);
    B.cyl('metal', 0.014, 0.014, 0.12, 8, 0, topY + 0.22, wz, C.brass);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      B.add('metal', cylGeo(0.007, 0.007, 0.16, 6), C.brass, Math.sin(a) * 0.08, topY + 0.26, wz + Math.cos(a) * 0.08, Math.PI / 2, a, 0);
      B.add('metal', sphereGeo(0.016, 8, 6), C.brass, Math.sin(a) * 0.16, topY + 0.26, wz + Math.cos(a) * 0.16);
    }
    B.pop();
    addPendant(zn.x, zn.z + 0.2, 2.35, active);

    addYakindaOrtusu(ctx, {
      key: 'rulet',
      batch: B,
      x: zn.x,
      z: zn.z,
      shape: 'box',
      halfW: 0.78,
      halfD: 1.37,
      topY: 0.9,
      drapeDrop: 0.3,
      humps: [{ dx: 0, dz: -0.86, r: 0.48, h: 0.28 }],
      ropeX: zn.x + 1.08,
      ropeZ: zn.z,
      ropeRy: Math.PI / 2,
      ropeSpan: 1.35,
    });
  }

  // =========================================================================================
  // 3) Blackjack (-19.0, 1.5): maun yarım ay masa, düz kenar (krupiye) batıda flatX = -19.5,
  //    kavis doğuya; yeşil çuha, bordo kadife kol dayama, fiş rafı, kart ayakkabısı yeri,
  //    krupiye yayı + 5 bahis halkası, 5 tabure, krupiye arkası maun pano + pirinç çerçeveli koyu ayna.
  //    Kart/fiş oyun katmanı ayrı modülde çizilir; burada yalnız mobilya.
  // =========================================================================================
  {
    const zn = GAME_ZONES.blackjack;
    const active = isStationActive('blackjack');
    const flatX = zn.x - zn.halfW + 0.3; // -19.5
    const R = 1.3;
    const feltTop = 0.85;
    B.push(flatX, 0, zn.z);
    // Taşıyıcı: krupiye tarafında maun gövde + kavis altında iki ayak
    B.box('gloss', 0.5, 0.66, 1.5, 0.3, 0.33, 0, C.mahoganyDark);
    B.box('metal', 0.52, 0.025, 1.52, 0.3, 0.0125, 0, C.brassDark);
    for (const a of [0.55, Math.PI - 0.55]) {
      const lx = Math.sin(a) * 0.95;
      const lz = Math.cos(a) * 0.95;
      B.cyl('gloss', 0.05, 0.04, 0.66, 8, lx, 0.33, lz, C.mahoganyDark);
      B.cyl('metal', 0.05, 0.05, 0.025, 8, lx, 0.0125, lz, C.brassDark);
    }
    // Masa gövdesi (maun etek), çuha, kadife kol dayama + maun alt kuşak
    {
      const body = halfCyl(R - 0.06, R - 0.1, 0.14, 24);
      B.add('gloss', body, C.mahogany, 0, 0.74, 0);
      body.dispose();
      const felt = halfCyl(R - 0.1, R - 0.1, 0.03, 24);
      B.add('feltGreen', felt, 0xffffff, 0, feltTop - 0.015, 0);
      felt.dispose();
      // Torus XY düzleminde: önce z ekseninde -90° (yay x ≥ 0 tarafına), sonra x ekseninde 90° (yatay)
      const rail = new THREE.TorusGeometry(R - 0.07, 0.06, 8, 28, Math.PI);
      B.add('velvet', rail, C.velvet, 0, feltTop + 0.005, 0, Math.PI / 2, 0, -Math.PI / 2);
      rail.dispose();
      const railBase = new THREE.TorusGeometry(R - 0.07, 0.035, 6, 28, Math.PI);
      B.add('gloss', railBase, C.mahoganyDark, 0, feltTop - 0.05, 0, Math.PI / 2, 0, -Math.PI / 2);
      railBase.dispose();
    }
    // Düz (krupiye) kenar: maun kapak + pirinç şerit
    B.box('gloss', 0.07, 0.15, 2 * R - 0.02, 0, 0.78, 0, C.mahoganyDark);
    B.box('metal', 0.075, 0.015, 2 * R - 0.04, 0, 0.857, 0, C.brass);
    // Statik raf, ayakkabı/ıskarta altlığı ve çuha çizgileri yalnız istasyon pasifken çizilir;
    // aktifken blackjack-masa3d.js tam 3D katmanı (şeffaf ayakkabı/atık, kavisli yazı ve halkalar) çizer.
    if (!active) {
      // Fiş rafı (krupiye önü, ortada): koyu zemin, pirinç çerçeve, 8 bölme
      {
        const tx = 0.2;
        const tw = 0.2;
        const td = 0.66;
        B.box('matte', tw, 0.02, td, tx, feltTop + 0.002, 0, C.black);
        B.box('metal', tw + 0.02, 0.018, 0.012, tx, feltTop + 0.012, -td / 2, C.brass);
        B.box('metal', tw + 0.02, 0.018, 0.012, tx, feltTop + 0.012, td / 2, C.brass);
        B.box('metal', 0.012, 0.018, td, tx - tw / 2, feltTop + 0.012, 0, C.brass);
        B.box('metal', 0.012, 0.018, td, tx + tw / 2, feltTop + 0.012, 0, C.brass);
        for (let i = 1; i < 8; i++) {
          B.box('matte', tw - 0.01, 0.014, 0.006, tx, feltTop + 0.01, -td / 2 + (td / 8) * i, C.mahoganyDark);
        }
      }
      // Kart ayakkabısı yeri (krupiyenin solu, -z) ve atık kart yeri (+z): pirinç çerçeveli koyu taban
      for (const [sz, sw, sd] of [
        [-0.72, 0.17, 0.3],
        [0.72, 0.15, 0.2],
      ]) {
        B.box('matte', sw, 0.006, sd, 0.22, feltTop + 0.002, sz, C.mahoganyDark);
        B.box('metal', sw + 0.02, 0.01, 0.01, 0.22, feltTop + 0.006, sz - sd / 2, C.brass);
        B.box('metal', sw + 0.02, 0.01, 0.01, 0.22, feltTop + 0.006, sz + sd / 2, C.brass);
        B.box('metal', 0.01, 0.01, sd, 0.22 - sw / 2, feltTop + 0.006, sz, C.brass);
        B.box('metal', 0.01, 0.01, sd, 0.22 + sw / 2, feltTop + 0.006, sz, C.brass);
      }
      // Çuha baskısı: krupiye yayı + 5 bahis halkası (taburelerle aynı açılarda)
      {
        const arc = new THREE.RingGeometry(0.6, 0.613, 28, 1, -Math.PI / 2 + 0.25, Math.PI - 0.5);
        B.add('matte', arc, LINE_CREAM, 0, feltTop + 0.0015, 0, -Math.PI / 2, 0, 0);
        arc.dispose();
        for (const s of BLACKJACK_SEAT_SPOTS) {
          const a = Math.atan2(s.z - zn.z, s.x - flatX);
          const ring = new THREE.RingGeometry(0.085, 0.098, 20);
          B.add('matte', ring, LINE_CREAM, Math.cos(a) * 0.92, feltTop + 0.0015, Math.sin(a) * 0.92, -Math.PI / 2, 0, 0);
          ring.dispose();
        }
      }
    }
    B.pop();
    addPendant(zn.x + 0.35, zn.z, 2.3, active);

    // 5 tabure (BLACKJACK_SEAT_SPOTS): pirinç taban, maun gövde, pirinç ayak halkası, kadife minder
    for (const s of BLACKJACK_SEAT_SPOTS) {
      B.push(s.x, 0, s.z);
      B.cyl('metal', 0.17, 0.2, 0.03, 14, 0, 0.015, 0, C.brassDark);
      B.cyl('gloss', 0.035, 0.045, 0.5, 8, 0, 0.27, 0, C.mahoganyDark);
      B.add('metal', torusGeo(0.15, 0.012, 6, 16), C.brass, 0, 0.24, 0, Math.PI / 2, 0, 0);
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2;
        B.add('metal', cylGeo(0.006, 0.006, 0.12, 4), C.brass, Math.sin(a) * 0.09, 0.24, Math.cos(a) * 0.09, Math.PI / 2, a, 0);
      }
      B.cyl('gloss', 0.19, 0.17, 0.04, 14, 0, 0.53, 0, C.mahogany);
      B.cyl('velvet', 0.2, 0.2, 0.07, 14, 0, 0.585, 0, C.velvet);
      B.add('velvet', torusGeo(0.18, 0.03, 6, 18), C.velvetDark, 0, 0.6, 0, Math.PI / 2, 0, 0);
      B.pop();
    }

    // Krupiye arkası batı duvarında maun pano + pirinç çerçeveli koyu ayna (metal anahtarı: ek çağrı yok)
    {
      const px = -WALL_X + 0.03;
      B.box('gloss', 0.04, 2.0, 2.8, px, 2.15, zn.z, C.mahoganyDark);
      B.box('gloss', 0.05, 0.1, 2.96, px + 0.01, 3.2, zn.z, C.mahogany); // üst korniş
      B.box('metal', 0.02, 1.4, 2.0, px + 0.03, 2.2, zn.z, C.mirrorDark);
      for (const fy of [-0.72, 0.72]) B.box('metal', 0.03, 0.04, 2.08, px + 0.035, 2.2 + fy, zn.z, C.brass);
      for (const fz of [-1.02, 1.02]) B.box('metal', 0.03, 1.48, 0.04, px + 0.035, 2.2, zn.z + fz, C.brass);
    }

    addYakindaOrtusu(ctx, {
      key: 'blackjack',
      batch: B,
      x: zn.x,
      z: zn.z,
      shape: 'half',
      flatX,
      radius: R,
      topY: 0.9,
      drapeDrop: 0.3,
      ropeX: flatX + 2.45,
      ropeZ: zn.z,
      ropeRy: Math.PI / 2,
      ropeSpan: 1.5,
    });
  }

  // =========================================================================================
  // 4) Poker (-12.5, 7.0): bordo kadife kenarlı sekizgen masa, yeşil çuha, çip kuleleri
  //    (yalnız aktifken; örtülüyken örtü altında kalır), yeşil sarkıt abajur
  // =========================================================================================
  {
    const zn = GAME_ZONES.poker;
    const active = isStationActive('poker');
    const feltTop = 0.84;
    B.push(zn.x, 0, zn.z);
    // Kaide: çapraz 4 ayak + sekizgen sütun
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      B.add('gloss', boxGeo(0.12, 0.08, 0.62), C.mahoganyDark, Math.sin(a) * 0.3, 0.04, Math.cos(a) * 0.3, 0, a, 0);
      B.cyl('metal', 0.04, 0.04, 0.02, 8, Math.sin(a) * 0.58, 0.01, Math.cos(a) * 0.58, C.brassDark);
    }
    B.cyl('gloss', 0.2, 0.26, 0.6, 8, 0, 0.38, 0, C.mahogany);
    B.cyl('metal', 0.21, 0.21, 0.02, 8, 0, 0.66, 0, C.brass);
    // Etek, çuha, kadife kenar (sekizgen torus; köşeleri silindirle hizalı)
    B.cyl('gloss', 1.02, 0.96, 0.12, 8, 0, 0.74, 0, C.mahogany);
    B.cyl('feltGreen', 0.97, 0.97, 0.03, 8, 0, feltTop - 0.015, 0, 0xffffff);
    B.add('velvet', torusGeo(1.06, 0.075, 8, 8), C.velvet, 0, feltTop + 0.01, 0, Math.PI / 2, 0, 0);
    B.add('gloss', torusGeo(1.04, 0.04, 6, 8), C.mahoganyDark, 0, feltTop - 0.05, 0, Math.PI / 2, 0, 0);
    B.add('gloss', torusGeo(0.92, 0.02, 4, 8), C.mahoganyLight, 0, feltTop + 0.002, 0, Math.PI / 2, 0, 0); // maun iç şerit
    // Çip kuleleri (8 oyuncu yeri) yalnız aktifken
    if (active) {
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
        const cx = Math.sin(a) * 0.7;
        const cz = Math.cos(a) * 0.7;
        for (let s = 0; s < 3; s++) {
          const col = CHIP_COLORS[(k + s) % CHIP_COLORS.length];
          const hgt = 0.04 + ((k + s * 3) % 4) * 0.02;
          const ox = Math.cos(a) * (s - 1) * 0.06;
          const oz = -Math.sin(a) * (s - 1) * 0.06;
          B.cyl('matte', 0.025, 0.025, hgt, 10, cx + ox, feltTop + hgt / 2, cz + oz, col);
        }
      }
    }
    B.pop();
    addPendant(zn.x, zn.z, 2.3, active);

    addYakindaOrtusu(ctx, {
      key: 'poker',
      batch: B,
      x: zn.x,
      z: zn.z,
      shape: 'round',
      radius: 1.1,
      topY: 0.9,
      drapeDrop: 0.3,
      ropeX: zn.x + 1.48,
      ropeZ: zn.z,
      ropeRy: Math.PI / 2,
      ropeSpan: 1.35,
    });
  }

  // =========================================================================================
  // 5) Atari (-8.2, -11.3, güneye bakar): ahşap desenli yan panelli 70'ler dolabı.
  //    Kapalıyken koyu cam ekran ve sönük pano (parlama yok); aktifken parlayan ekran.
  // =========================================================================================
  {
    const ar = ATARI_SPOT;
    const active = isStationActive('atari');
    const halfW = 0.31;
    // Yan profil (yerel z ileri/güney, y yukarı)
    const profile = [
      [-0.38, 0],
      [0.32, 0],
      [0.32, 0.8],
      [0.42, 0.85],
      [0.42, 0.95],
      [0.22, 1.0],
      [0.08, 1.52],
      [0.16, 1.54],
      [0.16, 1.8],
      [-0.38, 1.8],
    ];
    const sideShape = (sign) => {
      const sh = new THREE.Shape();
      profile.forEach(([pz, py], i) => (i ? sh.lineTo(sign * pz, py) : sh.moveTo(sign * pz, py)));
      sh.closePath();
      return new THREE.ShapeGeometry(sh);
    };
    B.push(ar.x, 0, ar.z, 0);
    // Ahşap desenli yan paneller (sol dışa -x, sağ dışa +x; ShapeGeometry normali +z'den döndürülür)
    {
      const left = sideShape(1);
      B.add('tableWood', left, C.woodLight, -halfW - 0.012, 0, 0, 0, -Math.PI / 2, 0);
      left.dispose();
      const right = sideShape(-1);
      B.add('tableWood', right, C.woodLight, halfW + 0.012, 0, 0, 0, Math.PI / 2, 0);
      right.dispose();
    }
    // Siyah iç gövde (profilin içini dolduran kutular)
    B.box('matte', halfW * 2, 0.8, 0.7, 0, 0.4, -0.03, C.black);
    B.box('matte', halfW * 2, 0.55, 0.44, 0, 1.0, -0.16, C.black);
    B.box('matte', halfW * 2, 0.28, 0.54, 0, 1.66, -0.11, C.black);
    // Ekran: eğik koyu cam + çerçeve
    {
      const sy = 1.26;
      const sz = 0.155;
      const tilt = -Math.atan2(0.14, 0.52);
      B.add('matte', boxGeo(halfW * 2, 0.56, 0.03), C.black, 0, sy, sz - 0.02, tilt, 0, 0);
      B.add(active ? 'glow' : 'gloss', boxGeo(0.46, 0.38, 0.012), active ? ATARI_SCREEN : C.glassDark, 0, sy, sz, tilt, 0, 0);
    }
    // Üst pano (marquee): kapalıyken sönük
    B.box(active ? 'glow' : 'matte', halfW * 2 - 0.04, 0.18, 0.012, 0, 1.67, 0.166, active ? ATARI_MARQUEE : 0x3a2414);
    B.box('metal', halfW * 2, 0.015, 0.02, 0, 1.575, 0.165, C.brassDark);
    // Kumanda paneli: siyah üst yüz, kırmızı başlı kol, iki düğme
    {
      const tilt = Math.atan2(0.05, 0.2);
      B.add('matte', boxGeo(halfW * 2 + 0.02, 0.03, 0.26), C.iron, 0, 0.93, 0.3, tilt, 0, 0);
      B.cyl('metal', 0.008, 0.008, 0.08, 6, -0.1, 0.98, 0.31, C.silver);
      B.add('gloss', sphereGeo(0.025, 10, 8), RED_ACCENT, -0.1, 1.025, 0.31);
      for (const [bx, bc] of [
        [0.06, RED_ACCENT],
        [0.14, 0xd8a12a],
      ]) {
        B.cyl('gloss', 0.022, 0.022, 0.02, 10, bx, 0.955, 0.3, bc);
      }
    }
    // Para kapağı + iki sikke yuvası + tekme pervazı
    B.box('metal', 0.26, 0.26, 0.012, 0, 0.5, 0.326, C.gunMetal);
    for (const cx of [-0.055, 0.055]) {
      B.box(active ? 'glow' : 'matte', 0.04, 0.07, 0.006, cx, 0.55, 0.334, active ? 0xff8a3a : 0x4a2a14);
    }
    B.box('matte', halfW * 2, 0.08, 0.012, 0, 0.04, 0.326, C.iron);
    B.pop();

    addYakindaOrtusu(ctx, {
      key: 'atari',
      batch: B,
      x: ar.x,
      z: ar.z,
      drape: false,
      ropeX: ar.x,
      ropeZ: ar.z + 0.95,
      ropeRy: 0,
      ropeSpan: 1.05,
    });
  }

  // =========================================================================================
  // 6) Dart (-17.0, y 1.73, güney duvarı z 11.97, kuzeye bakar; atış çizgisi z 9.6):
  //    maun dolap (kapalıyken kapaklar kapalı; aktifken açık + mantar tahta),
  //    yanında yazısız siyah tebeşir tahtası, yerde pirinç atış çizgisi
  // =========================================================================================
  {
    const dartX = -17.0;
    const dartY = 1.73;
    const active = isStationActive('dart');
    const wz = WALL_Z - 0.03; // dolap arka yüzü
    const cabW = 0.8;
    const cabH = 0.9;
    const cabD = 0.1;
    const fz = wz - cabD - 0.0125; // kapalı kapak merkezi
    // Dolap kasası
    B.box('gloss', cabW, cabH, 0.02, dartX, dartY, wz - 0.01, C.mahoganyDark);
    B.box('gloss', cabW, 0.04, cabD, dartX, dartY + cabH / 2 - 0.02, wz - cabD / 2, C.mahogany);
    B.box('gloss', cabW, 0.04, cabD, dartX, dartY - cabH / 2 + 0.02, wz - cabD / 2, C.mahogany);
    B.box('gloss', 0.04, cabH, cabD, dartX - cabW / 2 + 0.02, dartY, wz - cabD / 2, C.mahogany);
    B.box('gloss', 0.04, cabH, cabD, dartX + cabW / 2 - 0.02, dartY, wz - cabD / 2, C.mahogany);
    B.box('gloss', cabW + 0.06, 0.05, cabD + 0.03, dartX, dartY + cabH / 2 + 0.025, wz - cabD / 2, C.mahoganyDark); // korniş
    const doorW = cabW / 2;
    const addDoor = (cx, cz, knobSide) => {
      B.push(cx, dartY, cz);
      B.box('gloss', doorW - 0.01, cabH - 0.02, 0.025, 0, 0, 0, C.mahogany);
      // Yükseltilmiş göbek panel + pirinç çıtalar + topuz
      B.box('gloss', doorW - 0.1, cabH - 0.14, 0.012, 0, 0, -0.016, C.mahoganyLight);
      B.box('metal', doorW - 0.08, 0.008, 0.006, 0, (cabH - 0.12) / 2, -0.02, C.brassDark);
      B.box('metal', doorW - 0.08, 0.008, 0.006, 0, -(cabH - 0.12) / 2, -0.02, C.brassDark);
      B.add('metal', sphereGeo(0.016, 8, 6), C.brass, knobSide * (doorW / 2 - 0.04), 0, -0.03);
      B.pop();
    };
    if (active) {
      // İç: siyah arka + mantar tahta (20 dilim, çift/üçlü halkalar, merkez)
      B.box('matte', cabW - 0.08, cabH - 0.08, 0.01, dartX, dartY, wz - 0.025, C.black);
      B.push(dartX, dartY, wz - 0.05);
      B.add('matte', cylGeo(0.32, 0.32, 0.03, 24), C.black, 0, 0, 0, Math.PI / 2, 0, 0);
      for (let i = 0; i < 20; i++) {
        const seg = new THREE.CylinderGeometry(0.225, 0.225, 0.012, 2, 1, false, (i * Math.PI) / 10 - Math.PI / 20, Math.PI / 10);
        B.add('matte', seg, i % 2 ? C.cork : BLACK_POCKET, 0, 0, -0.016, Math.PI / 2, 0, 0);
        seg.dispose();
      }
      B.add('matte', torusGeo(0.215, 0.009, 4, 40), RULET_RED, 0, 0, -0.023);
      B.add('matte', torusGeo(0.135, 0.008, 4, 40), ZERO_GREEN, 0, 0, -0.023);
      B.add('matte', cylGeo(0.03, 0.03, 0.014, 14), ZERO_GREEN, 0, 0, -0.022, Math.PI / 2, 0, 0);
      B.add('matte', cylGeo(0.013, 0.013, 0.016, 12), RULET_RED, 0, 0, -0.024, Math.PI / 2, 0, 0);
      B.pop();
      // Açık kapaklar (duvara yaslanmış, dolabın iki yanında)
      addDoor(dartX - cabW / 2 - doorW / 2, wz - 0.02, 1);
      addDoor(dartX + cabW / 2 + doorW / 2, wz - 0.02, -1);
    } else {
      // Kapalı kapaklar ("Henüz yok" görsel dili) + pirinç menteşeler
      addDoor(dartX - doorW / 2, fz, 1);
      addDoor(dartX + doorW / 2, fz, -1);
      for (const hy of [-0.3, 0.3]) {
        B.box('metal', 0.012, 0.07, 0.01, dartX - cabW / 2 + 0.006, dartY + hy, fz - 0.015, C.brassDark);
        B.box('metal', 0.012, 0.07, 0.01, dartX + cabW / 2 - 0.006, dartY + hy, fz - 0.015, C.brassDark);
      }
    }
    // Yazısız siyah tebeşir tahtası (dolabın batısında; açık kapak payı bırakılır)
    {
      const bx = dartX - 1.25;
      const by = 1.78;
      B.box('gloss', 0.66, 0.86, 0.025, bx, by, wz - 0.012, C.mahoganyLight);
      B.box('matte', 0.56, 0.76, 0.01, bx, by, wz - 0.028, C.chalkboard);
      B.box('gloss', 0.66, 0.03, 0.07, bx, by - 0.44, wz - 0.035, C.mahogany); // tebeşir rafı
      B.box('matte', 0.08, 0.012, 0.012, bx + 0.12, by - 0.418, wz - 0.045, C.cream);
    }
    // Pirinç atış çizgisi (z = 9.6) + uç başlıkları
    B.box('metal', 0.8, 0.008, 0.04, dartX, 0.004, 9.6, C.brass);
    for (const ex of [-0.41, 0.41]) B.cyl('metal', 0.02, 0.02, 0.012, 8, dartX + ex, 0.006, 9.6, C.brassDark);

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

  // Salon saksıları (PLANTER_SPOTS içinden batı kanatta kalanlar): maun saksı + pirinç kuşaklar
  for (const p of PLANTER_SPOTS) {
    if (p.x >= DIVIDER_X) continue;
    B.cyl('gloss', 0.3, 0.23, 0.54, 10, p.x, 0.27, p.z, C.mahoganyDark);
    B.cyl('metal', 0.31, 0.31, 0.03, 10, p.x, 0.52, p.z, C.brass);
    B.cyl('metal', 0.27, 0.27, 0.02, 10, p.x, 0.12, p.z, C.brassDark);
    B.add('matte', sphereGeo(0.4, 8, 6), C.leaf, p.x, 0.92, p.z, 0, 0, 0, 1, 1.15, 1);
    B.add('matte', coneGeo(0.24, 0.85, 7), C.leaf2, p.x + 0.06, 1.32, p.z - 0.04);
  }

  B.build(scene, withYakindaMat(mats.batch));
}
