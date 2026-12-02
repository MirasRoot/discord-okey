import * as THREE from 'three';
import {
  DIVIDER_HALF_T,
  DIVIDER_X,
  OKEY_TABLES,
  OKEY_TABLE_SLOTS,
  PLANTER_SPOTS,
  SEMAVER_COUNTER,
  SIDE_TABLES,
  TV_SOFAS,
  TV_SPOT,
  TV_TABLE,
  WALL_HEIGHT,
  WALL_Z,
} from './constants.js';
import { createTeaGlassMesh } from './tea.js';
import { StaticBatch, boxGeo, coneGeo, cylGeo, sphereGeo, torusGeo } from './world-batch.js';
import { addYakindaOrtusu, withYakindaMat } from './world-salon.js';
import { registerSceneTexture } from './world-textures.js';

function makeTvScreen(w, h) {
  // Kapalı ekran: düz koyu tuval (yayın başlayınca tv.js map'i değiştirir)
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 36;
  const g = canvas.getContext('2d');
  if (g) {
    const grad = g.createLinearGradient(0, 0, 0, 36);
    grad.addColorStop(0, '#141b22');
    grad.addColorStop(1, '#07090c');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 36);
  }
  const tex = registerSceneTexture(new THREE.CanvasTexture(canvas), {
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex }));
}

// Kahvehane bölümü (doğu kanat, x -4.8..21): okey masaları, çay ocağı, TV, kanepeler, tavla, temel dekor
export function buildKahvehane(ctx) {
  const { scene, wallGroup, ceilingGroup, mats, C, fans } = ctx;
  const B = new StaticBatch();
  const WB = new StaticBatch();
  const CB = new StaticBatch();
  const H = WALL_HEIGHT;
  const WAINSCOT = 1.15;

  // --- 1) Okey masaları + hasır oturaklı ahşap sandalyeler + yancı tabureleri + dekor grupları ---
  const okeyDecorGroups = new Map();
  for (const tbl of OKEY_TABLES) {
    B.push(tbl.x, 0, tbl.z);
    B.boxUV('tableWood', tbl.width, 0.14, tbl.depth, 0, tbl.height - 0.07, 0, 0xffffff, 1.6, 0.9);
    B.boxUV('feltGreen', tbl.width - 0.22, 0.03, tbl.depth - 0.22, 0, tbl.height + 0.01, 0, 0xffffff, 0.8, 0.45);
    const e = tbl.width / 2 - 0.06;
    for (const lx of [-e, e]) {
      for (const lz of [-e, e]) {
        B.box('metal', 0.14, 0.15, 0.14, lx, tbl.height - 0.07, lz, C.brass);
      }
    }
    const legOffset = tbl.width / 2 - 0.2;
    for (const lx of [-legOffset, legOffset]) {
      for (const lz of [-legOffset, legOffset]) {
        B.boxUV('tableWood', 0.14, tbl.height - 0.12, 0.14, lx, (tbl.height - 0.12) / 2, lz, 0xe8dfd6, 1.6, 0.9);
      }
    }
    B.boxUV('tableWood', tbl.width - 0.4, 0.06, 0.06, 0, 0.18, 0, 0xd8cec4, 1.6, 0.9);
    B.boxUV('tableWood', 0.06, 0.06, tbl.depth - 0.4, 0, 0.18, 0, 0xd8cec4, 1.6, 0.9);
    B.pop();

    // Hasır oturaklı ahşap kahvehane sandalyeleri
    for (const s of tbl.seats) {
      B.push(s.x, 0, s.z, s.ry);
      B.box('matte', 0.54, 0.07, 0.54, 0, 0.44, 0, C.wicker);
      B.box('matte', 0.6, 0.05, 0.6, 0, 0.38, 0, C.woodDark);
      // Sırtlık (-Z, oyuncunun arkası): ahşap çerçeve + yatay çıtalar
      B.box('matte', 0.54, 0.07, 0.06, 0, 0.98, -0.27, C.woodDark);
      B.box('matte', 0.48, 0.06, 0.04, 0, 0.82, -0.27, C.woodMed);
      B.box('matte', 0.48, 0.06, 0.04, 0, 0.66, -0.27, C.woodMed);
      for (const cx of [-0.24, 0.24]) {
        B.box('matte', 0.06, 0.62, 0.06, cx, 0.69, -0.27, C.woodDark);
        for (const cz of [-0.24, 0.24]) {
          B.box('matte', 0.06, 0.38, 0.06, cx, 0.19, cz, C.woodDark);
        }
      }
      B.pop();
    }

    // Yancı tabureleri (hasır oturaklı)
    for (const ys of tbl.yanciSeats || []) {
      B.push(ys.x, 0, ys.z, ys.ry);
      B.box('matte', 0.42, 0.07, 0.42, 0, 0.425, 0, C.wicker);
      B.box('matte', 0.46, 0.04, 0.46, 0, 0.37, 0, C.woodMed);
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
    for (let i = -1; i <= 1; i++) {
      D.box('gloss', 0.08, 0.1, 0.06, i * 0.16, tbl.height + 0.07, 0, C.cream);
    }
    D.build(decor, { matte: { material: mats.matte }, gloss: { material: mats.gloss } });
  }

  // --- 2) Amber cam küreli küçük pirinç avizeler (OKEY_TABLE_SLOTS üstü) ---
  for (const s of OKEY_TABLE_SLOTS) {
    const y = 2.85;
    CB.cyl('metal', 0.07, 0.05, 0.06, 10, s.x, H - 0.03, s.z, C.brassDark);
    CB.cyl('metal', 0.01, 0.01, H - y - 0.16, 6, s.x, (H + y + 0.16) / 2, s.z, C.brass);
    CB.cyl('metal', 0.11, 0.07, 0.08, 12, s.x, y + 0.16, s.z, C.brass);
    CB.add('glow', sphereGeo(0.16, 10, 8), C.amberGlass, s.x, y, s.z);
  }

  // Kahvehane tavan vantilatörü (okey yuvalarının ortası)
  if (OKEY_TABLE_SLOTS.length > 0) {
    let sx = 0;
    let sz = 0;
    for (const s of OKEY_TABLE_SLOTS) {
      sx += s.x;
      sz += s.z;
    }
    const fanGroup = new THREE.Group();
    fanGroup.position.set(sx / OKEY_TABLE_SLOTS.length, 0, sz / OKEY_TABLE_SLOTS.length);
    ceilingGroup.add(fanGroup);
    const F = new StaticBatch();
    F.cyl('matte', 0.07, 0.07, 0.05, 12, 0, H - 0.025, 0, C.woodDeep);
    F.cyl('matte', 0.015, 0.015, 0.3, 6, 0, H - 0.2, 0, C.woodDark);
    F.cyl('matte', 0.13, 0.11, 0.12, 14, 0, 4.0, 0, C.woodDeep);
    F.cyl('matte', 0.05, 0.03, 0.05, 10, 0, 3.915, 0, C.brassDark);
    for (let k = 0; k < 3; k++) {
      F.push(0, 0, 0, (k * Math.PI * 2) / 3);
      F.box('matte', 0.16, 0.02, 0.05, 0.17, 3.99, 0, C.brassDark);
      F.add('matte', boxGeo(0.56, 0.012, 0.13), C.woodMed, 0.43, 3.985, 0, 0.14, 0, 0);
      F.pop();
    }
    F.build(fanGroup, { matte: { material: mats.matte } });
    fans.push(fanGroup);
  }

  // --- 3) Çay ocağı: kuzey duvarına yaslı semaver tezgâhı + bakır semaver + çay bardakları ---
  const ctr = SEMAVER_COUNTER;
  B.push(ctr.x, 0, ctr.z);
  B.boxUV('tableWood', ctr.width, ctr.height - 0.08, ctr.depth, 0, (ctr.height - 0.08) / 2, 0, 0xf2dcd0, 1.6, 0.9);
  B.box('gloss', ctr.width + 0.14, 0.08, ctr.depth + 0.12, 0, ctr.height - 0.04, 0.02, C.marble);
  for (const i of [-1, 1]) {
    B.boxUV('tableWood', 1.5, 0.6, 0.04, i * 1.45, 0.5, ctr.depth / 2 + 0.01, 0xd8c4b4, 1.6, 0.9);
  }
  B.add('metal', cylGeo(0.03, 0.03, ctr.width, 8), C.brass, 0, 0.18, ctr.depth / 2 + 0.16, 0, 0, Math.PI / 2);

  // Bakır semaver (tepsi + gövde + demlik + musluk + kulplar)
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

  // Çay ocağı arkası temel yer tutucu: kilim parçası + basit ahşap bardak rafı (çini/kavanoz yok)
  WB.planeUV('duvarKilim', 2.6, 1.15, ctr.x, 1.92, -WALL_Z + 0.022, 0xffffff, 0, 0, 0, 1.15, 1);
  WB.box('matte', 1.6, 0.05, 0.22, ctr.x, 2.75, -WALL_Z + 0.12, C.woodDeep);
  for (const bx of [-0.65, 0.65]) {
    WB.box('metal', 0.03, 0.12, 0.18, ctr.x + bx, 2.68, -WALL_Z + 0.1, C.iron);
  }

  // --- 4) TV ekranı + çerçeve + ses çubuğu (TV_SPOT arayüzü korunur) ---
  WB.box('gloss', TV_SPOT.width + 0.16, TV_SPOT.height + 0.16, 0.1, TV_SPOT.x, TV_SPOT.y, -WALL_Z + 0.05, C.black);
  {
    const sbH = 0.07;
    const sbY = Math.max(WAINSCOT + 0.06 + sbH / 2, TV_SPOT.y - TV_SPOT.height / 2 - sbH / 2 - 0.01);
    WB.box('gloss', TV_SPOT.width * 0.55, sbH, 0.08, TV_SPOT.x, sbY, -WALL_Z + 0.142, C.iron);
  }
  const tvScreen = makeTvScreen(TV_SPOT.width, TV_SPOT.height);
  tvScreen.position.set(TV_SPOT.x, TV_SPOT.y, -WALL_Z + 0.105);
  wallGroup.add(tvScreen);

  // --- 5) TV kanepeleri (sedir kumaşı) + TV sehpası ---
  for (const sf of TV_SOFAS) {
    B.push(sf.x, 0, sf.z, sf.ry);
    B.box('matte', 2.0, 0.3, 0.86, 0, 0.15, 0, C.woodDeep);
    B.boxUV('sedir', 1.84, 0.16, 0.78, 0, 0.38, 0.02, 0xffffff, 0.6, 0.6);
    B.boxUV('sedir', 1.84, 0.56, 0.2, 0, 0.66, -0.36, 0xe8e8e8, 0.6, 0.6);
    for (const ax of [-0.96, 0.96]) {
      B.boxUV('sedir', 0.16, 0.5, 0.86, ax, 0.5, 0, 0xd0d0d0, 0.6, 0.6);
    }
    for (const lx of [-0.9, 0.9]) {
      for (const lz of [-0.34, 0.34]) {
        B.box('metal', 0.06, 0.06, 0.06, lx, 0.02, lz, C.brass);
      }
    }
    B.pop();
  }
  B.push(TV_TABLE.x, 0, TV_TABLE.z);
  B.box('gloss', 1.3, 0.06, 0.6, 0, 0.42, 0, C.woodMed);
  for (const lx of [-0.55, 0.55]) {
    for (const lz of [-0.22, 0.22]) {
      B.box('matte', 0.05, 0.4, 0.05, lx, 0.2, lz, C.woodDeep);
    }
  }
  B.cyl('metal', 0.16, 0.16, 0.02, 12, 0.3, 0.46, 0, C.brass);
  B.pop();

  // --- 6) Güneydoğu tavla masaları (SIDE_TABLES) + hasır tabureler + "YAKINDA" örtüsü ---
  for (const st of SIDE_TABLES) {
    B.cyl('gloss', st.r, st.r, 0.08, 12, st.x, 0.72, st.z, C.woodMed);
    B.cyl('matte', 0.08, 0.14, 0.68, 8, st.x, 0.34, st.z, C.woodDeep);
    B.box('matte', 0.5, 0.05, 0.36, st.x, 0.785, st.z, C.woodRed);
    for (const [dx, dz] of [
      [-1.05, 0],
      [1.05, 0],
      [0, 1.05],
    ]) {
      B.push(st.x + dx, 0, st.z + dz);
      B.box('matte', 0.38, 0.07, 0.38, 0, 0.4, 0, C.wicker);
      for (const sx of [-0.13, 0.13]) {
        for (const sz of [-0.13, 0.13]) {
          B.box('matte', 0.06, 0.38, 0.06, sx, 0.19, sz, C.woodDeep);
        }
      }
      B.pop();
    }
    addYakindaOrtusu(ctx, {
      key: 'tavla',
      batch: B,
      x: st.x,
      z: st.z,
      shape: 'round',
      radius: st.r,
      topY: 0.81,
      drapeDrop: 0.24,
      ropeX: st.x,
      ropeZ: st.z - 1.05,
      ropeRy: Math.PI,
      ropeSpan: 1.05,
    });
  }

  // --- 7) İç duvar kahvehane yüzü (x >= -4.78): Boğaz & Galata çerçeveli tablolar ---
  {
    const fx = DIVIDER_X + DIVIDER_HALF_T + 0.025; // -4.775
    for (const [matKey, fz, fy, fw, fh] of [
      ['tabloBogaz', -7.2, 2.38, 1.6, 0.9],
      ['tabloGalata', -3.0, 2.38, 1.6, 0.9],
    ]) {
      WB.box('matte', 0.04, fh + 0.14, fw + 0.14, fx, fy, fz, C.woodDeep);
      WB.box('metal', 0.044, fh + 0.04, fw + 0.04, fx + 0.004, fy, fz, C.brass);
      WB.planeUV(matKey, fw, fh, fx + 0.028, fy, fz, 0xffffff, 0, Math.PI / 2, 0);
    }
  }

  // --- 8) Güney duvarı x=6.0 dekor sokak kapısı (tabelasız, temel yer tutucu) ---
  {
    const doorX = 6.0;
    WB.box('matte', 2.4, 2.75, 0.06, doorX, 1.38, WALL_Z - 0.03, C.woodDeep);
    WB.box('matte', 0.98, 2.48, 0.05, doorX - 0.51, 1.25, WALL_Z - 0.075, C.woodDark);
    WB.box('matte', 0.98, 2.48, 0.05, doorX + 0.51, 1.25, WALL_Z - 0.075, C.woodDark);
    WB.add('metal', sphereGeo(0.048, 8, 6), C.brass, doorX - 0.11, 1.18, WALL_Z - 0.125);
    WB.add('metal', sphereGeo(0.048, 8, 6), C.brass, doorX + 0.11, 1.18, WALL_Z - 0.125);
  }

  // --- 9) Kahvehane saksıları (PLANTER_SPOTS içinden doğu kanatta kalanlar) ---
  for (const p of PLANTER_SPOTS) {
    if (p.x < DIVIDER_X) continue;
    B.cyl('matte', 0.32, 0.24, 0.55, 10, p.x, 0.275, p.z, C.terracotta);
    B.add('matte', sphereGeo(0.42, 8, 6), C.leaf, p.x, 0.95, p.z, 0, 0, 0, 1, 1.15, 1);
    B.add('matte', coneGeo(0.26, 0.9, 7), C.leaf2, p.x + 0.08, 1.35, p.z - 0.05);
  }

  B.build(scene, withYakindaMat(mats.batch));
  WB.build(wallGroup, mats.wall);
  CB.build(ceilingGroup, mats.ceilingBatch);

  return { tvScreen, okeyDecorGroups };
}
