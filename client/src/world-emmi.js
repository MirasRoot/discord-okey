import * as THREE from 'three';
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

// KD "Emmi köşesi" (x 13..21, z -12..-5): mevcut öğeler +3.5 m kayma ve constants EMMI_* ile
export function buildEmmi(ctx) {
  const { scene, wallGroup, ceilingGroup, mats, C, fans } = ctx;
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
    const flag = new THREE.Mesh(
      new THREE.PlaneGeometry(0.84, 0.56),
      new THREE.MeshStandardMaterial({
        map: flagTex,
        emissive: 0xffffff,
        emissiveMap: flagTex,
        emissiveIntensity: 0.2,
        roughness: 0.8,
      })
    );
    flag.position.set(flagX, 2.95, zb + 0.042);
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

  // Kehribar tespih (x 19.0, y 2.45): 33 tane + imame InstancedMesh
  {
    const tx = sx(15.5);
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
  WB.box('matte', 0.06, H, panelLen, EX - 0.03, H / 2, (-WZ + EMMI_PANEL_Z1) / 2, C.lambriBg);
  {
    let k = 0;
    for (let z = -WZ + 0.06; z < EMMI_PANEL_Z1 - 0.03; z += 0.14) {
      WB.box('matte', 0.025, H, 0.05, EX - 0.0725, H / 2, z, k++ % 2 ? C.lambriSlat2 : C.lambriSlat1);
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
  }

  B.build(scene, mats.batch);
  WB.build(wallGroup, mats.wall);
  CB.build(ceilingGroup, mats.ceilingBatch);
}
