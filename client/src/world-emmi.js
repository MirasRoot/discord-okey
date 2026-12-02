import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  EMMI_GLASS_CHAIRS,
  EMMI_GLASS_TABLE,
  EMMI_ROUND_TABLES,
  EMMI_STOOLS,
  WALL_HEIGHT,
  WALL_X,
  WALL_Z,
} from './constants.js';
import { addFramedPortrait, ejderhaPortreTexture, makePassepartoutCanvas } from './portrait.js';
import { StaticBatch, boxGeo, coneGeo, cylGeo, sphereGeo, torusGeo } from './world-batch.js';
import { registerSceneTexture, sceneTexture } from './world-textures.js';

const EMMI_PANEL_Z1 = -5.0; // doğu duvarı dikey çıtalı ahşap panelin güney ucu
const EMMI_SHIFT_X = 3.5; // Mekân 4 (+3.5 m doğuya kayma: eski WX 17.5 -> yeni WALL_X 21.0)
// Doğu duvarı Emmi paneli: referanstaki koyu antrasit (füme) dikey tahta
const EMMI_PANEL = { bg: 0x1f2328, slat1: 0x2e3339, slat2: 0x373d44 };
// Doğu duvarı sopalı küçük bayrak (rafın üstünde, tüfek namlusunun altında): z -7.4, y 3.0
const STICK_FLAG = { z: -7.4, y: 3.02, off: 0.1 };

// Türk bayrağı (oran 3:2; resmî ölçüler G=yükseklik)
function makeTurkishFlagCanvas() {
  const W = 600;
  const Hh = 400;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = Hh;
  const g = c.getContext('2d');
  if (!g) return c;
  const G = Hh;
  g.fillStyle = '#e30a17';
  g.fillRect(0, 0, W, Hh);
  const cy = G / 2;
  const outerX = G * 0.53125;
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(outerX, cy, G / 4, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#e30a17';
  g.beginPath();
  g.arc(outerX + G / 16, cy, G / 5, 0, Math.PI * 2);
  g.fill();
  const starR = G / 8;
  const sx = G * 0.854167;
  const inner = starR * 0.381966;
  g.fillStyle = '#ffffff';
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? starR : inner;
    const px = sx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
  g.fill();
  return c;
}

// Düzlem içi döndürme yardımcısı: (ox, oy) çevresinde ang açısıyla döndürülmüş yerel (lx, ly) noktasına parça ekler
function addRot(B, key, geo, color, ox, oy, z, ang, lx, ly, lrz = 0) {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  B.add(key, geo, color, ox + lx * c - ly * s, oy + lx * s + ly * c, z, 0, 0, ang + lrz);
}

const GUN_WOOD = 0x8a4c24;
const GUN_WOOD_DARK = 0x6a3818;
const GUN_STEEL = 0x6a7078;
const LEATHER = 0x5a3519;
// Doğu duvarı nokta ışık almaz (yalnız yarımküre ışığı): metal yerine parlak boya tonlu 'gloss' ile okunur kalır
const EAST_BRASS = 0xe8bc62;
const EAST_BRASS_DARK = 0xb88a3a;

// Eski çakmaklı tabanca (namlu -x yönünde); (x, y) kabza-namlu birleşimi, ang düzlem içi eğim
function addPistol(B, C, x, y, z, ang) {
  addRot(B, 'gloss', cylGeo(0.014, 0.016, 0.26, 8), GUN_STEEL, x, y, z, ang, -0.2, 0.012, Math.PI / 2);
  addRot(B, 'gloss', cylGeo(0.02, 0.02, 0.02, 8), EAST_BRASS, x, y, z, ang, -0.33, 0.012, Math.PI / 2);
  addRot(B, 'gloss', boxGeo(0.22, 0.042, 0.03), GUN_WOOD, x, y, z, ang, -0.13, -0.008);
  addRot(B, 'gloss', boxGeo(0.06, 0.05, 0.034), GUN_STEEL, x, y, z, ang, 0.0, 0.01);
  addRot(B, 'gloss', boxGeo(0.02, 0.04, 0.02), GUN_STEEL, x, y, z, ang, 0.02, 0.05, -0.4); // horoz
  addRot(B, 'gloss', boxGeo(0.06, 0.15, 0.034), GUN_WOOD, x, y, z, ang, 0.07, -0.06, 0.55); // kabza
  addRot(B, 'gloss', sphereGeo(0.03, 8, 6), EAST_BRASS, x, y, z, ang, 0.11, -0.13);
  addRot(B, 'gloss', torusGeo(0.025, 0.005, 4, 10), EAST_BRASS, x, y, z, ang, -0.02, -0.04);
  // duvar askı çivisi
  B.add('gloss', cylGeo(0.007, 0.007, 0.08, 6), EAST_BRASS, x - 0.08, y + 0.035, z - 0.04, Math.PI / 2, 0, 0);
}

// Fişeklik U eğrisi (yerel x = dünya z): uçlar tüfeğin altında, ortası sarkık
const BELT = { x0: -9.3, x1: -8.0, y0: 2.95, y1: 3.05, sag: 0.36, z: 0.11, count: 30 };
function beltPoint(t) {
  return {
    x: BELT.x0 + (BELT.x1 - BELT.x0) * t,
    y: BELT.y0 + (BELT.y1 - BELT.y0) * t - BELT.sag * Math.sin(Math.PI * t),
  };
}
// Yay uzunluğuna göre eşit aralıklı t değerleri
function beltSamples(n) {
  const steps = 200;
  const acc = [0];
  let prev = beltPoint(0);
  for (let i = 1; i <= steps; i++) {
    const p = beltPoint(i / steps);
    acc.push(acc[i - 1] + Math.hypot(p.x - prev.x, p.y - prev.y));
    prev = p;
  }
  const total = acc[steps];
  const out = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const target = ((k + 0.5) / n) * total;
    while (j < steps && acc[j + 1] < target) j++;
    const f = (target - acc[j]) / Math.max(1e-6, acc[j + 1] - acc[j]);
    out.push((j + f) / steps);
  }
  return out;
}
function beltTangent(t) {
  const a = beltPoint(Math.max(0, t - 0.002));
  const b = beltPoint(Math.min(1, t + 0.002));
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
}

// Doğu duvarı dizisi (yerel çerçevede; çağıran WB.push(EX, 0, 0, -PI/2) yapar)
function addEastWallArms(B, C) {
  // Av tüfeği: dipçik kuzeyde alçak (z -9.65, y 2.98), namlu güneye yükselir (~z -7.8, y 3.7)
  {
    const ox = -9.65;
    const oy = 2.98;
    const a = 0.37; // ~21°
    const z = 0.15;
    addRot(B, 'gloss', boxGeo(0.42, 0.15, 0.05), GUN_WOOD, ox, oy, z, a, 0.21, -0.02); // dipçik
    addRot(B, 'gloss', boxGeo(0.02, 0.155, 0.052), EAST_BRASS_DARK, ox, oy, z, a, 0.0, -0.02); // dipçik plakası
    addRot(B, 'gloss', boxGeo(0.22, 0.08, 0.044), GUN_WOOD_DARK, ox, oy, z, a, 0.51, 0.005); // bilek
    addRot(B, 'gloss', boxGeo(0.82, 0.055, 0.04), GUN_WOOD, ox, oy, z, a, 1.02, 0.012); // kundak
    addRot(B, 'gloss', cylGeo(0.014, 0.016, 1.38, 8), GUN_STEEL, ox, oy, z + 0.01, a, 1.3, 0.04, Math.PI / 2); // namlu
    for (const s of [0.82, 1.1, 1.38]) {
      addRot(B, 'gloss', cylGeo(0.021, 0.021, 0.024, 8), EAST_BRASS, ox, oy, z + 0.01, a, s, 0.03, Math.PI / 2);
    }
    addRot(B, 'gloss', boxGeo(0.15, 0.05, 0.05), GUN_STEEL, ox, oy, z, a, 0.64, 0.025); // çakmak plakası
    addRot(B, 'gloss', boxGeo(0.025, 0.05, 0.02), GUN_STEEL, ox, oy, z + 0.02, a, 0.6, 0.065, -0.5); // horoz
    addRot(B, 'gloss', torusGeo(0.035, 0.006, 4, 10), EAST_BRASS, ox, oy, z, a, 0.66, -0.05);
    // Kayış: dipçikten kundak ucuna sarkık deri (5 parça)
    {
      const p0 = { s: 0.33, n: -0.08 };
      const p1 = { s: 1.32, n: -0.035 };
      const segs = 5;
      const sag = 0.17;
      const pts = [];
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const s = p0.s + (p1.s - p0.s) * t;
        const n = p0.n + (p1.n - p0.n) * t;
        const lx = s * Math.cos(a) - n * Math.sin(a);
        const ly = s * Math.sin(a) + n * Math.cos(a) - sag * Math.sin(Math.PI * t);
        pts.push([ox + lx, oy + ly]);
      }
      for (let i = 0; i < segs; i++) {
        const [x0, y0] = pts[i];
        const [x1, y1] = pts[i + 1];
        const len = Math.hypot(x1 - x0, y1 - y0);
        B.add('matte', boxGeo(len + 0.01, 0.028, 0.01), LEATHER, (x0 + x1) / 2, (y0 + y1) / 2, z - 0.03, 0, 0, Math.atan2(y1 - y0, x1 - x0));
      }
    }
    // Askı çivileri
    for (const s of [0.5, 1.25]) {
      const lx = ox + s * Math.cos(a) + 0.045 * Math.sin(a);
      const ly = oy + s * Math.sin(a) - 0.045 * Math.cos(a);
      B.add('gloss', cylGeo(0.008, 0.008, 0.12, 6), EAST_BRASS, lx, ly, z - 0.04, Math.PI / 2, 0, 0);
    }
  }

  // 2 tabanca: biri dipçiğin kuzeyinde (askılığın üstü), biri tüfek bileğinin üstünde
  addPistol(B, C, -10.35, 3.3, 0.13, -0.12);
  addPistol(B, C, -9.0, 3.72, 0.13, 0.28);

  // Fişeklik deri kemeri (fişekler ayrı InstancedMesh) + uç kancaları
  {
    const segs = 16;
    for (let i = 0; i < segs; i++) {
      const p0 = beltPoint(i / segs);
      const p1 = beltPoint((i + 1) / segs);
      const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      B.add('matte', boxGeo(len + 0.012, 0.085, 0.016), 0x6a4020, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2, BELT.z - 0.02, 0, 0, Math.atan2(p1.y - p0.y, p1.x - p0.x));
    }
    for (const t of [0, 1]) {
      const p = beltPoint(t);
      B.add('gloss', cylGeo(0.008, 0.008, 0.1, 6), EAST_BRASS, p.x, p.y + 0.03, BELT.z - 0.05, Math.PI / 2, 0, 0);
    }
  }

  // Fişekliğin içinde pirinç madalyon (referansta U'nun ortasında)
  {
    const mx = -8.65;
    const my = 2.86;
    B.add('gloss', cylGeo(0.12, 0.12, 0.02, 20), EAST_BRASS, mx, my, 0.1, Math.PI / 2, 0, 0);
    B.add('gloss', torusGeo(0.12, 0.012, 4, 20), EAST_BRASS_DARK, mx, my, 0.112);
    B.add('matte', cylGeo(0.09, 0.09, 0.006, 18), 0xd9c79a, mx, my, 0.113, Math.PI / 2, 0, 0);
    B.add('matte', cylGeo(0.045, 0.045, 0.006, 12), 0x8a5a2a, mx, my, 0.117, Math.PI / 2, 0, 0);
  }

  // Sopalı küçük bayrak: küçük ahşap raf + pirinç ayak + sopa (bayrak kumaşı çerçeveli bayrakla birleşik mesh'te)
  {
    const fz = STICK_FLAG.z;
    B.box('matte', 0.5, 0.03, 0.16, fz + 0.03, 2.64, 0.17, C.woodDark);
    B.add('matte', boxGeo(0.03, 0.14, 0.11), C.woodDark, fz - 0.17, 2.56, 0.145, 0, 0, 0);
    B.add('matte', boxGeo(0.03, 0.14, 0.11), C.woodDark, fz + 0.23, 2.56, 0.145, 0, 0, 0);
    B.cyl('gloss', 0.035, 0.045, 0.03, 10, fz, 2.67, STICK_FLAG.off, EAST_BRASS);
    B.cyl('matte', 0.008, 0.008, 0.5, 6, fz, 2.92, STICK_FLAG.off, C.woodMed);
    B.add('gloss', sphereGeo(0.016, 8, 6), EAST_BRASS, fz, 3.18, STICK_FLAG.off);
  }
}

// 30 pirinç fişek (InstancedMesh, tek çizim çağrısı): U eğrisine dik, uçları dışa bakar
function makeBandolierCartridges(EX) {
  const profile = [
    [0, 0],
    [0.017, 0],
    [0.017, 0.058],
    [0.015, 0.064],
    [0.012, 0.068],
    [0.012, 0.086],
    [0.008, 0.1],
    [0, 0.108],
  ].map(([r, y]) => new THREE.Vector2(r * 1.35, y * 1.25));
  const geo = new THREE.LatheGeometry(profile, 8);
  geo.translate(0, -0.04, 0); // kemer hattı kovanın alt üçte birinde
  const mesh = new THREE.InstancedMesh(
    geo,
    new THREE.MeshStandardMaterial({ color: 0xe0ac4c, roughness: 0.4, metalness: 0.2, emissive: 0x2a1804 }),
    BELT.count
  );
  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  for (const [i, t] of beltSamples(BELT.count).entries()) {
    const p = beltPoint(t);
    const tg = beltTangent(t);
    // dış normal (U'nun içbükey tarafının tersi); yerel (x, y) -> dünya (z, y)
    const nx = tg.y;
    const ny = -tg.x;
    dir.set(0, ny, nx).normalize();
    dummy.position.set(EX - BELT.z - 0.012, p.y, p.x);
    dummy.quaternion.setFromUnitVectors(up, dir);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

// KD "Emmi köşesi" (x 13..21, z -12..-5): mevcut öğeler +3.5 m kayma ve constants EMMI_* ile
export function buildEmmi(ctx) {
  const { scene, wallGroup, ceilingGroup, mats, C, fans } = ctx;
  const hanging = ctx.hanging || [];
  const B = new StaticBatch();
  const WB = new StaticBatch();
  const CB = new StaticBatch();
  const WX = WALL_X;
  const WZ = WALL_Z;
  const H = WALL_HEIGHT;
  const zb = -WZ + 0.03;
  const EX = WX;
  const sx = (oldX) => oldX + EMMI_SHIFT_X;

  // --- 1) Kuzey duvarı: kilim, raf+kitaplar, Türk bayrağı, hat levhası, 2 portre, tespih, saat, saz ---
  const kilimW = 7.6;
  const kilimH = 2.75;
  WB.planeUV(
    'duvarKilim',
    kilimW,
    kilimH,
    sx(13.5), // 17.0 (x 13.2..20.8)
    1.15 + kilimH / 2,
    zb,
    0xffffff,
    0,
    0,
    0,
    kilimW / (kilimH * 2),
    1
  );

  // Sol kenarda raf + kitaplar + küçük çerçeve (x 13.2..14.2, y 2.2)
  WB.box('matte', 1.0, 0.04, 0.24, sx(10.2), 2.2, zb + 0.12, C.woodDark);
  for (const bx of [sx(9.8), sx(10.6)]) {
    WB.box('metal', 0.03, 0.12, 0.18, bx, 2.12, zb + 0.09, C.iron);
  }
  {
    const ws = [0.05, 0.04, 0.06, 0.045, 0.05, 0.035, 0.055, 0.04, 0.05];
    const hs = [0.3, 0.26, 0.32, 0.28, 0.24, 0.3, 0.27, 0.31, 0.25];
    const cols = [0x7a1f1a, 0x1f3a5a, 0x3d5a2a, 0x6b4a22, 0x2a2a2a, 0x8a6a2a, 0x5a1f3a, 0xc8b48a, 0x24404a];
    let bx = sx(9.76);
    for (let i = 0; i < ws.length; i++) {
      const lean = i === ws.length - 1 ? -0.28 : 0;
      WB.add(
        'matte',
        boxGeo(ws[i], hs[i], 0.19),
        cols[i],
        bx + ws[i] / 2 + (lean ? 0.05 : 0),
        2.22 + hs[i] / 2,
        zb + 0.11,
        0,
        0,
        lean
      );
      bx += ws[i] + 0.004;
    }
    WB.add('gloss', boxGeo(0.2, 0.25, 0.02), C.woodDark, sx(10.55), 2.35, zb + 0.06, -0.1, 0, 0);
    WB.add('matte', boxGeo(0.15, 0.2, 0.022), C.cream, sx(10.55), 2.35, zb + 0.062, -0.1, 0, 0);
  }

  // Çerçeveli Türk bayrağı (x 15.1, y 2.95; 1.1×0.75)
  const flagX = sx(11.6);
  WB.box('metal', 1.1, 0.75, 0.035, flagX, 2.95, zb + 0.0175, 0xc99a3c);
  WB.box('matte', 1.02, 0.67, 0.01, flagX, 2.95, zb + 0.035, C.cream);
  {
    const flagTex = registerSceneTexture(new THREE.CanvasTexture(makeTurkishFlagCanvas()), {
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
    });
    // Çerçeveli bayrak + doğu duvarındaki sopalı küçük bayrak aynı dokuyu paylaşır: tek geometri, tek çizim çağrısı
    const bigFlag = new THREE.PlaneGeometry(0.84, 0.56);
    bigFlag.translate(flagX, 2.95, zb + 0.042);
    const smallFlag = new THREE.PlaneGeometry(0.3, 0.2, 3, 1);
    {
      // hafif dalga: serbest uç duvardan biraz açılır
      const pos = smallFlag.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const u = (pos.getX(i) + 0.15) / 0.3;
        pos.setZ(i, Math.sin(u * Math.PI * 1.5) * 0.018 + u * 0.035);
      }
    }
    smallFlag.rotateY(-Math.PI / 2); // doğu duvarına paralel, yüzü batıya (-X)
    smallFlag.translate(WX - STICK_FLAG.off, STICK_FLAG.y, STICK_FLAG.z + 0.165);
    const flagGeo = mergeGeometries([bigFlag, smallFlag], false);
    bigFlag.dispose();
    smallFlag.dispose();
    const flag = new THREE.Mesh(
      flagGeo,
      new THREE.MeshStandardMaterial({
        map: flagTex,
        emissive: 0xffffff,
        emissiveMap: flagTex,
        emissiveIntensity: 0.2,
        roughness: 0.8,
      })
    );
    flag.matrixAutoUpdate = false;
    wallGroup.add(flag);
  }

  // Siyah hat levhası (x 16.8, y 3.05; 0.8×1.15)
  const hatX = sx(13.3);
  WB.box('gloss', 0.8, 1.15, 0.04, hatX, 3.05, zb + 0.02, 0x1e140d);
  WB.box('metal', 0.74, 1.09, 0.042, hatX, 3.05, zb + 0.021, 0xb8892f);
  WB.planeUV('hat', 0.7, 1.05, hatX, 3.05, zb + 0.045, 0xffffff);

  // İki portre yuvası (x 16.2 / 17.4, y 1.98): sol ejderha portresi, sağ boş krem paspartu
  addFramedPortrait(wallGroup, {
    x: sx(12.7),
    y: 1.98,
    z: zb,
    w: 0.6,
    h: 0.9,
    texture: ejderhaPortreTexture(),
    frameBatch: WB,
  });
  addFramedPortrait(wallGroup, {
    x: sx(13.9),
    y: 1.98,
    z: zb,
    w: 0.6,
    h: 0.9,
    texture: sceneTexture('portre_sag', { fallbackCanvas: makePassepartoutCanvas() }),
    frameBatch: WB,
  });

  // Kehribar tespih: referansta sağ portrenin hemen sağında, tabanca çerçevesinin altında asılı
  // (sıra soldan sağa: sağ portre → tespih → bakır süs tabağı → saz). 33 tane + imame InstancedMesh
  {
    const tx = 18.2;
    const nailY = 2.45;
    WB.add('metal', cylGeo(0.008, 0.008, 0.04, 6), C.brass, tx, nailY, zb + 0.02, Math.PI / 2, 0, 0);
    const beads = new THREE.InstancedMesh(
      sphereGeo(0.021, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0xd9841c, roughness: 0.28, emissive: 0x3a1800 }),
      34
    );
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 33; i++) {
      const th = ((i + 0.5) / 33) * Math.PI * 2;
      dummy.position.set(tx + 0.11 * Math.sin(th), nailY - 0.01 - 0.26 * (1 - Math.cos(th)), zb + 0.024);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      beads.setMatrixAt(i, dummy.matrix);
    }
    dummy.position.set(tx, nailY - 0.58, zb + 0.024);
    dummy.scale.set(0.9, 2.0, 0.9);
    dummy.updateMatrix();
    beads.setMatrixAt(33, dummy.matrix);
    beads.instanceMatrix.needsUpdate = true;
    wallGroup.add(beads);
    WB.add('matte', coneGeo(0.032, 0.12, 8), 0x8a1a12, tx, nailY - 0.68, zb + 0.024);
  }

  // Tabanca çerçevesi (x 18.0, y 3.2; 0.7×0.45): hat levhasının sağında, koyu kadife zeminli kutu
  // içinde yaldız tabanca + küçük hançer (referanstaki gibi)
  {
    const fx = 18.0;
    const fy = 3.2;
    WB.box('gloss', 0.7, 0.45, 0.05, fx, fy, zb + 0.025, 0x24160d);
    WB.box('metal', 0.64, 0.39, 0.052, fx, fy, zb + 0.026, 0xb8892f);
    WB.box('matte', 0.6, 0.35, 0.054, fx, fy, zb + 0.027, 0x14100e); // siyah kadife zemin
    const pz = zb + 0.062;
    WB.push(fx + 0.04, fy + 0.03, pz, 0);
    WB.box('metal', 0.3, 0.034, 0.012, 0.0, 0.04, 0, 0xc9a04a); // namlu
    WB.box('metal', 0.06, 0.05, 0.014, -0.14, 0.035, 0, 0xb8892f); // namlu ağzı bileziği
    WB.box('metal', 0.1, 0.06, 0.014, 0.17, 0.03, 0, 0xc9a04a); // mekanizma
    WB.add('metal', boxGeo(0.07, 0.16, 0.014), 0xb8892f, 0.23, -0.05, 0, 0, 0, 0.5); // kabza
    WB.add('metal', torusGeo(0.03, 0.006, 4, 10), 0xc9a04a, 0.14, -0.015, 0);
    WB.pop();
    // küçük hançer (sol alt köşede çapraz)
    WB.add('metal', boxGeo(0.018, 0.17, 0.01), 0xd8d0c0, fx - 0.2, fy - 0.03, pz, 0, 0, 0.6);
    WB.add('metal', boxGeo(0.06, 0.012, 0.012), 0xb8892f, fx - 0.155, fy - 0.095, pz, 0, 0, 0.6);
    WB.add('matte', boxGeo(0.022, 0.07, 0.014), 0x7a1f1a, fx - 0.13, fy - 0.135, pz, 0, 0, 0.6);
  }

  // Bakır süs tabağı (r 0.2): referansta tespihin sağında, portrelerle aynı yükseklikte
  {
    const px = 18.9;
    const py = 2.12;
    WB.add('metal', cylGeo(0.008, 0.008, 0.04, 6), C.brass, px, py + 0.22, zb + 0.02, Math.PI / 2, 0, 0);
    WB.add('metal', cylGeo(0.2, 0.2, 0.024, 24), C.copper, px, py, zb + 0.016, Math.PI / 2, 0, 0);
    WB.add('metal', torusGeo(0.19, 0.016, 5, 24), 0xa8652a, px, py, zb + 0.03);
    WB.add('matte', cylGeo(0.125, 0.125, 0.01, 20), 0x6e1a16, px, py, zb + 0.032, Math.PI / 2, 0, 0);
    WB.add('metal', torusGeo(0.125, 0.008, 4, 20), C.brass, px, py, zb + 0.036);
    WB.add('matte', cylGeo(0.07, 0.07, 0.006, 16), 0x2f5a3a, px, py, zb + 0.038, Math.PI / 2, 0, 0);
    WB.add('metal', cylGeo(0.035, 0.035, 0.008, 12), C.brass, px, py, zb + 0.042, Math.PI / 2, 0, 0);
  }

  // Duvar saati (x 19.3, y 3.4)
  {
    const cx = sx(15.8);
    WB.add('gloss', cylGeo(0.22, 0.22, 0.05, 20), C.woodDark, cx, 3.4, zb + 0.025, Math.PI / 2, 0, 0);
    WB.add('matte', cylGeo(0.19, 0.19, 0.02, 20), C.cream, cx, 3.4, zb + 0.055, Math.PI / 2, 0, 0);
    WB.box('matte', 0.02, 0.13, 0.01, cx, 3.45, zb + 0.068, C.black);
    WB.add('matte', boxGeo(0.02, 0.1, 0.01), C.black, cx + 0.03, 3.382, zb + 0.068, 0, 0, 1.0);
  }

  // Saz (x 20.1, y 1.7..2.95)
  {
    const sazBody = new THREE.LatheGeometry(
      [
        [0, 0],
        [0.06, 0.01],
        [0.1, 0.05],
        [0.12, 0.12],
        [0.115, 0.2],
        [0.09, 0.28],
        [0.05, 0.34],
        [0.02, 0.37],
        [0, 0.375],
      ].map(([r, y]) => new THREE.Vector2(r, y)),
      14
    );
    const sazX = sx(16.6);
    const sz = zb + 0.06;
    WB.add('gloss', sazBody, 0xdc6a1c, sazX, 1.7, sz, 0, 0, 0, 1.25, 1.25, 0.5);
    sazBody.dispose();
    WB.add('matte', cylGeo(0.03, 0.03, 0.01, 12), 0x2a1408, sazX, 1.9, sz + 0.076, Math.PI / 2, 0, 0);
    WB.box('gloss', 0.05, 0.74, 0.03, sazX, 2.49, sz + 0.02, 0x6b3a1a);
    WB.box('gloss', 0.06, 0.12, 0.035, sazX, 2.92, sz + 0.02, 0x5a2e12);
    for (const py of [2.88, 2.92, 2.96]) {
      WB.add('matte', cylGeo(0.008, 0.008, 0.12, 6), C.cream, sazX, py, sz + 0.02, 0, 0, Math.PI / 2);
    }
  }

  // --- 2) Doğu duvarı: koyu dikey çıtalı ahşap panel (z -12..-5 tam boy) + askılık + harita tablosu ---
  const panelLen = EMMI_PANEL_Z1 + WZ;
  WB.box('matte', 0.06, H, panelLen, EX - 0.03, H / 2, (-WZ + EMMI_PANEL_Z1) / 2, EMMI_PANEL.bg);
  {
    let k = 0;
    for (let z = -WZ + 0.06; z < EMMI_PANEL_Z1 - 0.03; z += 0.14) {
      WB.box('matte', 0.025, H, 0.05, EX - 0.0725, H / 2, z, k++ % 2 ? EMMI_PANEL.slat2 : EMMI_PANEL.slat1);
    }
  }

  // Askılık + kalpak, heybe, çanta (z -11.2..-10, y 2.4..2.98)
  WB.box('matte', 0.04, 0.08, 1.7, EX - 0.105, 2.98, -10.6, C.woodDark);
  for (const pz of [-11.05, -10.5, -10.05]) {
    WB.add('metal', cylGeo(0.012, 0.012, 0.12, 6), C.brass, EX - 0.18, 2.95, pz, 0, 0, Math.PI / 2);
  }
  WB.cyl('matte', 0.115, 0.13, 0.17, 12, EX - 0.26, 2.8, -11.05, 0x1c1814); // kalpak
  WB.add('matte', sphereGeo(0.115, 10, 6), 0x24201b, EX - 0.26, 2.885, -11.05, 0, 0, 0, 1, 0.35, 1);
  WB.box('matte', 0.07, 0.34, 0.3, EX - 0.17, 2.66, -10.5, 0x8a2a1c); // heybe
  for (const [hy, hc] of [
    [2.56, C.cream],
    [2.66, 0x1f2f4a],
    [2.76, C.cream],
  ]) {
    WB.box('matte', 0.074, 0.03, 0.3, EX - 0.17, hy, -10.5, hc);
  }
  WB.box('matte', 0.05, 0.12, 0.08, EX - 0.17, 2.88, -10.5, 0x6e2016);
  for (const tz of [-10.62, -10.5, -10.38]) {
    WB.add('matte', coneGeo(0.018, 0.07, 6), 0xd9a441, EX - 0.17, 2.46, tz, Math.PI, 0, 0);
  }
  WB.box('gloss', 0.08, 0.24, 0.3, EX - 0.18, 2.48, -10.05, 0x5a3218); // çanta
  WB.box('metal', 0.082, 0.03, 0.05, EX - 0.18, 2.52, -10.05, C.brass);
  for (const s of [-1, 1]) {
    WB.add('matte', boxGeo(0.012, 0.36, 0.022), 0x3a2010, EX - 0.17, 2.77, -10.05 + s * 0.065, s * 0.38, 0, 0);
  }

  // Doğu duvarı harita tablosu yer tutucusu (z -6.6, y 2.3, 0.9×0.7; tablo_harita dokusu)
  WB.box('gloss', 0.04, 0.72, 0.92, EX - 0.105, 2.3, -6.6, C.woodDark);
  WB.box('metal', 0.042, 0.65, 0.85, EX - 0.106, 2.3, -6.6, C.brass);
  WB.planeUV('tabloHarita', 0.81, 0.61, EX - 0.13, 2.3, -6.6, 0xffffff, 0, -Math.PI / 2, 0);

  // --- 2b) Doğu duvarı silah ve süs dizisi (referans: tüfek çapraz, 2 tabanca, U sarkık fişeklik,
  // fişekliğin içinde pirinç madalyon, raf üstünde sopalı küçük bayrak, sağ altta harita tablosu).
  // Yalnız dekor: etkileşim ve çarpışma yok. Yerel çerçeve: x = dünya z, y = y, z = duvardan odaya (dünya -x).
  WB.push(EX, 0, 0, -Math.PI / 2);
  addEastWallArms(WB, C);
  WB.pop();
  wallGroup.add(makeBandolierCartridges(EX));

  // --- 3) L-sedir (LOUNGE_SEATS 0-2 ile hizalı: kuzey kolu x 13.3..20.96, doğu kolu z -11.05..-6.0) ---
  {
    const T = 0.6;
    const sbox = (w, h, d, x, y, z, tint = 0xffffff) => B.boxUV('sedir', w, h, d, x, y, z, tint, T, T);
    const NX1 = sx(9.8); // 13.3
    const XE = EX - 0.04; // 20.96
    const ZN = -WZ + 0.04; // -11.96
    const ZF = -11.05;
    const XF = sx(16.55); // 20.05
    const ZS = -6.0;
    const BACK_T = 0.18;
    const mid = (a, b) => (a + b) / 2;

    sbox(XE - NX1, 0.24, ZF - ZN, mid(NX1, XE), 0.18, mid(ZN, ZF), 0x8c8c8c);
    sbox(XE - XF, 0.24, ZS - ZF, mid(XF, XE), 0.18, mid(ZF, ZS), 0x8c8c8c);
    B.box('matte', XE - NX1, 0.06, ZF + 0.04 - ZN, mid(NX1, XE), 0.03, mid(ZN, ZF + 0.04), C.woodDark);
    B.box('matte', XE - XF + 0.04, 0.06, ZS - ZF, mid(XF - 0.04, XE), 0.03, mid(ZF, ZS), C.woodDark);
    B.box('matte', XE - NX1, 0.02, 0.01, mid(NX1, XE), 0.08, ZF + 0.005, C.cream);
    B.box('matte', 0.01, 0.02, ZS - ZF, XF - 0.005, 0.08, mid(ZF, ZS), C.cream);

    sbox(
      XE - BACK_T - (NX1 + 0.16),
      0.16,
      ZF + 0.03 - (ZN + BACK_T),
      mid(NX1 + 0.16, XE - BACK_T),
      0.38,
      mid(ZN + BACK_T, ZF + 0.03)
    );
    sbox(
      XE - BACK_T - (XF - 0.03),
      0.16,
      ZS - 0.16 - (ZF + 0.03),
      mid(XF - 0.03, XE - BACK_T),
      0.38,
      mid(ZF + 0.03, ZS - 0.16)
    );
    sbox(XE - (NX1 + 0.16), 0.54, BACK_T, mid(NX1 + 0.16, XE), 0.73, ZN + BACK_T / 2, 0xe8e8e8);
    sbox(BACK_T, 0.54, ZS - 0.16 - (ZN + BACK_T), XE - BACK_T / 2, 0.73, mid(ZN + BACK_T, ZS - 0.16), 0xe8e8e8);
    sbox(0.16, 0.36, ZF - ZN, NX1 + 0.08, 0.48, mid(ZN, ZF), 0xd0d0d0);
    sbox(XE - XF, 0.36, 0.16, mid(XF, XE), 0.48, ZS - 0.08, 0xd0d0d0);
  }

  // --- 4) 2 yuvarlak ahşap masa (EMMI_ROUND_TABLES) ---
  for (const t of EMMI_ROUND_TABLES) {
    B.cyl('gloss', t.r, t.r, 0.05, 20, t.x, 0.715, t.z, 0xc08a52);
    B.cyl('gloss', t.r * 0.86, t.r * 0.86, 0.04, 16, t.x, 0.67, t.z, 0xa8743f);
    B.cyl('gloss', 0.045, 0.06, 0.56, 10, t.x, 0.37, t.z, 0xb47e48);
    B.cyl('gloss', 0.085, 0.085, 0.12, 10, t.x, 0.3, t.z, 0xb47e48);
    for (const ry of [Math.PI / 4, -Math.PI / 4]) {
      B.add('gloss', boxGeo(0.72, 0.06, 0.09), 0xa8743f, t.x, 0.06, t.z, 0, ry, 0);
    }
  }

  // --- 5) Siyah cam masa + 2 gri-mavi sandalye (EMMI_GLASS_TABLE / EMMI_GLASS_CHAIRS) ---
  {
    const g = EMMI_GLASS_TABLE;
    const tw = g.halfW * 2;
    const td = g.halfD * 2;
    const ty = 0.6;
    B.box('gloss', tw, 0.03, td, g.x, ty, g.z, 0x0b0b0e);
    for (const s of [-1, 1]) {
      B.box('metal', 0.025, 0.05, td + 0.05, g.x + s * (g.halfW + 0.0125), ty, g.z, 0xd4a43c);
      B.box('metal', tw + 0.05, 0.05, 0.025, g.x, ty, g.z + s * (g.halfD + 0.0125), 0xd4a43c);
    }
    for (const lx of [-1, 1]) {
      for (const lz of [-1, 1]) {
        B.box(
          'metal',
          0.03,
          ty - 0.03,
          0.03,
          g.x + lx * (g.halfW - 0.03),
          (ty - 0.03) / 2,
          g.z + lz * (g.halfD - 0.03),
          0xd4a43c
        );
      }
      B.box('metal', 0.03, 0.03, td - 0.06, g.x + lx * (g.halfW - 0.03), 0.06, g.z, 0xd4a43c);
    }
    B.cyl('gloss', 0.07, 0.06, 0.03, 12, g.x + 0.08, ty + 0.03, g.z - 0.35, 0xf0eee8);
    for (const ch of EMMI_GLASS_CHAIRS) {
      B.push(ch.x, 0, ch.z, Math.PI / 2);
      B.box('matte', 0.46, 0.09, 0.44, 0, 0.47, 0, 0x71849a);
      B.add('matte', boxGeo(0.46, 0.46, 0.07), 0x71849a, 0, 0.76, -0.22, -0.12, 0, 0);
      B.box('matte', 0.07, 0.3, 0.3, -0.2, 0.62, -0.08, 0x6a7d92);
      B.box('matte', 0.07, 0.3, 0.3, 0.2, 0.62, -0.08, 0x6a7d92);
      for (const lx of [-0.19, 0.19]) {
        for (const lz of [-0.18, 0.18]) {
          B.box('metal', 0.025, 0.43, 0.025, lx, 0.215, lz, 0x1e1e20);
        }
      }
      B.pop();
    }
  }

  // --- 6) Tabureler (EMMI_STOOLS) ---
  for (const st of EMMI_STOOLS) {
    B.push(st.x, 0, st.z);
    B.box('gloss', 0.34, 0.05, 0.34, 0, 0.47, 0, 0xb1262b);
    B.box('matte', 0.36, 0.03, 0.36, 0, 0.435, 0, C.woodLight);
    for (const lx of [-0.14, 0.14]) {
      for (const lz of [-0.14, 0.14]) {
        B.box('matte', 0.04, 0.42, 0.04, lx, 0.21, lz, C.woodLight);
      }
    }
    B.box('matte', 0.28, 0.03, 0.03, 0, 0.14, 0.14, C.woodMed);
    B.box('matte', 0.28, 0.03, 0.03, 0, 0.14, -0.14, C.woodMed);
    B.pop();
  }

  // --- 7) Sarkan öğeler: avize (14.0, -8.0), hoparlör (17.9, -11.7), Emmi vantilatörü (18.5, -9.0) ---
  {
    const ax = sx(10.5); // 14.0
    const az = -8.0;
    CB.cyl('metal', 0.012, 0.012, H - 3.92, 4, ax, (H + 3.92) / 2, az, C.brass);
    CB.add('metal', sphereGeo(0.07, 10, 8), C.brass, ax, 3.9, az);
    CB.cyl('metal', 0.05, 0.12, 0.1, 12, ax, 3.8, az, C.brass);
    CB.cyl('metal', 0.02, 0.02, 0.3, 6, ax, 3.6, az, C.brass);
    for (const [a0, rr, n, yy] of [
      [0, 0.32, 6, 3.76],
      [Math.PI / 4, 0.19, 4, 3.5],
    ]) {
      CB.add('metal', torusGeo(rr, 0.012, 5, 24), C.brass, ax, yy, az, Math.PI / 2, 0, 0);
      for (let i = 0; i < n; i++) {
        const a = a0 + (i / n) * Math.PI * 2;
        const px = ax + Math.cos(a) * rr;
        const pz = az + Math.sin(a) * rr;
        CB.cyl('metal', 0.035, 0.025, 0.03, 8, px, yy + 0.02, pz, C.brass);
        CB.cyl('matte', 0.016, 0.016, 0.08, 6, px, yy + 0.075, pz, C.cream);
        CB.add('glow', sphereGeo(0.035, 8, 6), 0xffd27a, px, yy + 0.14, pz);
        CB.add('matte', sphereGeo(0.018, 6, 4), 0xf4f0e6, px, yy - 0.06, pz, 0, 0, 0, 1, 1.6, 1);
      }
    }
    CB.add('glow', sphereGeo(0.05, 8, 6), 0xffd27a, ax, 3.36, az);

    // Hoparlör kutusu (17.9, 4.1, -11.7)
    const spX = sx(14.4);
    CB.box('matte', 0.32, 0.42, 0.26, spX, 4.1, -11.7, 0x151515);
    CB.box('matte', 0.26, 0.34, 0.01, spX, 4.1, -11.565, 0x2c2c2c);
    CB.box('metal', 0.05, 0.05, 0.18, spX, 4.1, -11.915, C.iron);
    hanging.push({ x: ax, z: az, r: 0.36, yMin: 3.3 });
    hanging.push({ x: spX, z: -11.7, r: 0.25, yMin: 3.88 });
  }

  // Emmi tavan vantilatörü (18.5, -9.0)
  {
    const fanGroup = new THREE.Group();
    fanGroup.position.set(sx(15.0), 0, -9.0);
    ceilingGroup.add(fanGroup);
    const F = new StaticBatch();
    F.cyl('matte', 0.07, 0.07, 0.05, 12, 0, H - 0.025, 0, 0xe8e6e0);
    F.cyl('matte', 0.015, 0.015, 0.3, 6, 0, H - 0.2, 0, 0xd8d6d0);
    F.cyl('matte', 0.13, 0.11, 0.12, 14, 0, 4.0, 0, 0xe8e6e0);
    F.cyl('matte', 0.05, 0.03, 0.05, 10, 0, 3.915, 0, 0xd0cec8);
    for (let k = 0; k < 3; k++) {
      F.push(0, 0, 0, (k * Math.PI * 2) / 3);
      F.box('matte', 0.16, 0.02, 0.05, 0.17, 3.99, 0, 0x9a9890);
      F.add('matte', boxGeo(0.56, 0.012, 0.13), 0xf0eee8, 0.43, 3.985, 0, 0.14, 0, 0);
      F.pop();
    }
    F.build(fanGroup, { matte: { material: mats.matte } });
    fans.push(fanGroup);
    hanging.push({ x: fanGroup.position.x, z: fanGroup.position.z, r: 0.72, yMin: 3.9 });
  }

  B.build(scene, mats.batch);
  WB.build(wallGroup, mats.wall);
  CB.build(ceilingGroup, mats.ceilingBatch);
}
