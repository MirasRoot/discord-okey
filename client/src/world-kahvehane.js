import * as THREE from 'three';
import {
  ARCH_APEX_Y,
  ARCH_CENTER_Z,
  ARCH_SPRING_Y,
  DIVIDER_HALF_T,
  DIVIDER_X,
  DOOR_Z_MAX,
  DOOR_Z_MIN,
  OKEY_TABLES,
  OKEY_TABLE_SLOTS,
  PLANTER_SPOTS,
  SEMAVER_COUNTER,
  SIDE_TABLES,
  STATION_ACTIVE,
  TV_SOFAS,
  TV_SPOT,
  TV_TABLE,
  WALL_HEIGHT,
  WALL_X,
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

// Çay ocağı ışıltısız ahşap pano tabelası (boyalı yazı, emissive yok)
function makeCayOcagiSignMesh(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = Math.round((640 * h) / w);
  const g = canvas.getContext('2d');
  if (g) {
    const W = canvas.width;
    const Hc = canvas.height;
    const grad = g.createLinearGradient(0, 0, 0, Hc);
    grad.addColorStop(0, '#4a2a16');
    grad.addColorStop(0.5, '#3a2010');
    grad.addColorStop(1, '#2e180c');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, Hc);
    // ahşap lif çizgileri
    g.globalAlpha = 0.18;
    g.strokeStyle = '#1a0d05';
    for (let i = 0; i < 26; i++) {
      const y = (i / 26) * Hc + Math.sin(i * 2.3) * 3;
      g.lineWidth = 1 + (i % 3);
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(W * 0.3, y + 4, W * 0.6, y - 4, W, y + 2);
      g.stroke();
    }
    g.globalAlpha = 1;
    // boyalı çift kenar fitili
    g.strokeStyle = '#c99a48';
    g.lineWidth = 4;
    g.strokeRect(14, 12, W - 28, Hc - 24);
    g.lineWidth = 1.5;
    g.strokeRect(24, 21, W - 48, Hc - 42);
    g.fillStyle = '#ecdcb8';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `bold ${Math.round(Hc * 0.46)}px Georgia, 'Times New Roman', serif`;
    g.fillText('ÇAY OCAĞI', W / 2, Hc / 2 + 3);
  }
  const tex = registerSceneTexture(new THREE.CanvasTexture(canvas), {
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
}

// Yerel duvar çerçevesi: x duvar boyunca, y yukarı, z duvardan odaya. Dikdörtgene kırpılmış çapraz (45°) kafes.
function addDiagonalLattice(B, key, color, cx, cy, w, h, z, spacing, slat) {
  const hw = w / 2;
  const hh = h / 2;
  const step = spacing * Math.SQRT2;
  const cMax = hw + hh;
  for (const sign of [1, -1]) {
    for (let c = -cMax + step / 2; c < cMax; c += step) {
      // sign=1: v = u - c ; sign=-1: v = c - u
      let lo;
      let hi;
      if (sign === 1) {
        lo = Math.max(-hw, -hh + c);
        hi = Math.min(hw, hh + c);
      } else {
        lo = Math.max(-hw, c - hh);
        hi = Math.min(hw, c + hh);
      }
      if (hi - lo < 0.02) continue;
      const um = (lo + hi) / 2;
      const vm = sign === 1 ? um - c : c - um;
      const len = (hi - lo) * Math.SQRT2;
      B.add(key, boxGeo(len, slat, slat), color, cx + um, cy + vm, z, 0, 0, (sign * Math.PI) / 4);
    }
  }
}

// Kafesli ahşap pencere (yerel çerçeve): alt kısım çapraz kafes, üstte tepe camı; dışarısı gece laciverdi
function addKafesliPencere(B, C, cx, sillY, w, h) {
  const cy = sillY + h / 2;
  const t = 0.1;
  B.box('gloss', w, h, 0.012, cx, cy, 0.014, 0x16202b); // cam (gece)
  B.box('gloss', w, h * 0.3, 0.013, cx, sillY + h * 0.85, 0.015, 0x1f2c3a); // tepe camı biraz açık
  // kasa
  B.box('matte', w + t * 2, t, 0.1, cx, sillY + h + t / 2, 0.05, C.woodDark);
  B.box('matte', w + t * 2, t, 0.1, cx, sillY - t / 2, 0.05, C.woodDark);
  B.box('matte', t, h, 0.1, cx - w / 2 - t / 2, cy, 0.05, C.woodDark);
  B.box('matte', t, h, 0.1, cx + w / 2 + t / 2, cy, 0.05, C.woodDark);
  // denizlik + alt konsol
  B.box('gloss', w + 0.34, 0.05, 0.2, cx, sillY - t - 0.025, 0.1, C.woodMed);
  B.box('matte', w + 0.1, 0.07, 0.06, cx, sillY - t - 0.085, 0.04, C.woodDark);
  // orta kayıt + tepe kayıtı
  const transomY = sillY + h * 0.7;
  B.box('matte', 0.06, h, 0.07, cx, cy, 0.05, C.woodDark);
  B.box('matte', w, 0.07, 0.08, cx, transomY, 0.055, C.woodDark);
  // tepe camı bölmeleri
  for (const fx of [-w / 4, w / 4]) {
    B.box('matte', 0.03, h * 0.3, 0.04, cx + fx, sillY + h * 0.85, 0.035, C.woodDark);
  }
  // alt kafes (iki kanat)
  const kh = transomY - sillY - 0.035;
  const kw = w / 2 - 0.03;
  for (const side of [-1, 1]) {
    addDiagonalLattice(B, 'matte', C.woodMed, cx + side * (kw / 2 + 0.03), sillY + kh / 2, kw, kh, 0.066, 0.15, 0.022);
  }
}

// Ahşap camekânlı dolap (yerel çerçeve; arka yüz z0'da duvara yaslı): altta tablalı kapaklar, üstte camlı raflar
function addCamekanliDolap(B, C, cx, w, h, d, z0) {
  const zc = z0 + d / 2;
  const zf = z0 + d;
  const inW = w - 0.08;
  // gövde
  B.box('matte', w, 0.1, d, cx, 0.05, zc, C.woodDeep); // baza
  for (const s of [-1, 1]) {
    B.boxUV('tableWood', 0.04, h - 0.1, d, cx + s * (w / 2 - 0.02), 0.1 + (h - 0.1) / 2, zc, 0xc8a890, 1.6, 0.9);
  }
  B.box('matte', inW, h - 0.1, 0.02, cx, 0.1 + (h - 0.1) / 2, z0 + 0.01, 0x3e2615); // iç arkalık
  B.boxUV('tableWood', w + 0.06, 0.05, d + 0.04, cx, h + 0.025, zc + 0.02, 0xc8a890, 1.6, 0.9);
  B.box('gloss', w + 0.14, 0.08, d + 0.08, cx, h + 0.09, zc + 0.04, C.woodDark); // taç pervazı
  B.box('gloss', w + 0.08, 0.04, d + 0.05, cx, h + 0.15, zc + 0.025, C.woodMed);
  // alt bölüm: iki tablalı kapak + pirinç topuzlar
  const doorW = inW / 2 - 0.01;
  for (const s of [-1, 1]) {
    const dx = cx + s * (doorW / 2 + 0.005);
    B.boxUV('tableWood', doorW, 0.78, 0.025, dx, 0.52, zf - 0.0125, 0xd8b8a0, 1.6, 0.9);
    B.box('gloss', doorW - 0.14, 0.56, 0.02, dx, 0.52, zf + 0.004, C.woodMed);
    B.box('gloss', doorW - 0.2, 0.5, 0.02, dx, 0.52, zf + 0.008, C.woodDark);
    B.add('metal', sphereGeo(0.022, 8, 6), C.brass, cx + s * 0.06, 0.62, zf + 0.02);
  }
  // tezgâh tablası
  B.boxUV('tableWood', w + 0.04, 0.045, d + 0.03, cx, 0.935, zc + 0.015, 0xd8b8a0, 1.6, 0.9);
  // üst bölüm: raflar
  const shelfYs = [1.38, 1.8];
  for (const sy of shelfYs) {
    B.box('matte', inW, 0.022, d - 0.05, cx, sy, zc - 0.01, C.woodDark);
  }
  // camlı kapak kayıtları (iki kanat, üçer göz)
  const topY = h;
  const glassH = topY - 0.96;
  const gcY = 0.96 + glassH / 2;
  B.box('matte', inW, 0.04, 0.03, cx, 0.98, zf - 0.015, C.woodDark);
  B.box('matte', inW, 0.05, 0.03, cx, topY - 0.025, zf - 0.015, C.woodDark);
  for (const fx of [-inW / 2 + 0.02, -0.02, 0.02, inW / 2 - 0.02]) {
    B.box('matte', 0.04, glassH, 0.03, cx + fx, gcY, zf - 0.015, C.woodDark);
  }
  for (const sy of shelfYs) {
    B.box('matte', inW, 0.018, 0.026, cx, sy + 0.01, zf - 0.013, C.woodDark);
  }
  B.add('metal', sphereGeo(0.016, 8, 6), C.brass, cx - 0.06, 1.5, zf + 0.008);
  B.add('metal', sphereGeo(0.016, 8, 6), C.brass, cx + 0.06, 1.5, zf + 0.008);
  // cam izlenimi: her gözde ince çapraz parıltı çizgisi (ayrı saydam malzeme yok, çağrı artmaz)
  for (const s of [-1, 1]) {
    for (const yy of [1.17, 1.59, 2.02]) {
      B.add('gloss', boxGeo(0.008, 0.2, 0.002), 0xb8b0a4, cx + s * inW * 0.22, yy, zf - 0.004, 0, 0, 0.5);
    }
  }
  // raf içerikleri: ince belli bardaklar, dik duran tabaklar, bakır cezve, şekerlik
  const glassCol = 0xd6cfbf;
  const rows = [0.96, ...shelfYs];
  rows.forEach((ry, ri) => {
    const base = ry + 0.011;
    if (ri === 1) {
      // tabaklar (dik, arkalığa yaslı)
      const pn = Math.floor(inW / 0.24);
      for (let i = 0; i < pn; i++) {
        const px = cx - inW / 2 + 0.14 + i * 0.24;
        B.add('gloss', cylGeo(0.1, 0.1, 0.012, 16), 0xece4d4, px, base + 0.1, z0 + 0.06, Math.PI / 2 - 0.12, 0, 0);
        B.add('gloss', cylGeo(0.05, 0.05, 0.014, 12), 0x9a2a22, px, base + 0.1, z0 + 0.062, Math.PI / 2 - 0.12, 0, 0);
      }
      return;
    }
    const n = Math.max(4, Math.floor(inW / 0.11) - 2);
    for (let i = 0; i < n; i++) {
      const gx = cx - inW / 2 + 0.1 + i * ((inW - 0.2) / Math.max(1, n - 1));
      const gz = zc + 0.02;
      if (ri === 2 && i === Math.floor(n / 2)) {
        // bakır cezve
        B.cyl('metal', 0.045, 0.06, 0.1, 10, gx, base + 0.05, gz, C.copper);
        B.add('metal', boxGeo(0.16, 0.014, 0.018), C.brassDark, gx + 0.12, base + 0.1, gz, 0, 0, 0.35);
        continue;
      }
      if (ri === 0 && i === 1) {
        // şekerlik
        B.cyl('gloss', 0.05, 0.04, 0.07, 12, gx, base + 0.035, gz, 0xece4d4);
        B.add('gloss', sphereGeo(0.05, 10, 6), 0xece4d4, gx, base + 0.075, gz, 0, 0, 0, 1, 0.45, 1);
        continue;
      }
      B.cyl('gloss', 0.036, 0.036, 0.006, 10, gx, base + 0.003, gz, 0xece4d4); // çay tabağı
      B.cyl('gloss', 0.017, 0.021, 0.04, 8, gx, base + 0.026, gz, glassCol);
      B.cyl('gloss', 0.024, 0.017, 0.046, 8, gx, base + 0.069, gz, glassCol);
    }
  });
}

export const RUG_Y = 0.012;

// Kahvehane yer halıları: aktif okey masaları + TV köşesi (eski acd03d1 4.6×3.1 lacivert +3.5 X kayma) + tavla köşesi + sokak kapısı paspası
export const KAHVEHANE_RUGS = [
  ...OKEY_TABLES.map((tbl, i) => ({
    key: i % 2 === 0 ? 'kilimKirmizi' : 'kilimLacivert',
    x: tbl.x,
    z: tbl.z,
    w: 6.4,
    d: 4.1,
    ry: 0,
  })),
  { key: 'kilimLacivert', x: TV_SPOT.x, z: -9.1, w: 4.6, d: 3.1, ry: 0 },
  { key: 'kilimKirmizi', x: 16.0, z: 8.1, w: 6.4, d: 4.1, ry: 0 },
  { key: 'kilimKirmizi', x: 6.0, z: 10.55, w: 3.0, d: 1.9, ry: 0 },
];

// Kahvehane bölümü (doğu kanat, x -4.8..21): okey masaları, çay ocağı, TV, kanepeler, tavla, temel dekor
export function buildKahvehane(ctx) {
  const { scene, wallGroup, ceilingGroup, mats, C, fans } = ctx;
  const hanging = ctx.hanging || [];
  const B = new StaticBatch();
  const WB = new StaticBatch();
  const CB = new StaticBatch();
  const H = WALL_HEIGHT;
  const WAINSCOT = 1.15;

  // --- 0) Yer halıları (push(ry) -> planeUV(rx=-PI/2) -> pop ile Euler sırası yatay kalır, y=0.012) ---
  for (const rug of KAHVEHANE_RUGS) {
    B.push(rug.x, RUG_Y, rug.z, rug.ry);
    B.planeUV(rug.key, rug.w, rug.d, 0, 0, 0, 0xffffff, -Math.PI / 2, 0, 0);
    B.pop();
  }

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
    CB.add('glow', sphereGeo(0.125, 12, 8), 0xe39a45, s.x, y, s.z); // amber cam küre
    CB.add('metal', torusGeo(0.128, 0.01, 4, 16), C.brass, s.x, y, s.z, Math.PI / 2, 0, 0);
    CB.add('metal', sphereGeo(0.02, 6, 4), C.brass, s.x, y - 0.13, s.z);
    hanging.push({ x: s.x, z: s.z, r: 0.14, yMin: y - 0.15 });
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
    hanging.push({ x: fanGroup.position.x, z: fanGroup.position.z, r: 0.72, yMin: 3.9 });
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
  // Bardak tepsisi (bakır, kenarlı): çay bardakları bunun üstünde
  B.cyl('metal', 0.36, 0.36, 0.02, 18, 1.15, top + 0.01, 0.15, C.copper);
  B.add('metal', torusGeo(0.355, 0.014, 4, 24), C.brassDark, 1.15, top + 0.024, 0.15, Math.PI / 2, 0, 0);
  // Bakır tepsi + 3 cezve (sol)
  B.cyl('metal', 0.3, 0.3, 0.02, 18, -1.25, top + 0.01, 0.12, C.copper);
  B.add('metal', torusGeo(0.295, 0.014, 4, 24), C.brassDark, -1.25, top + 0.024, 0.12, Math.PI / 2, 0, 0);
  for (const [cxo, czo, sc, ry] of [
    [-1.38, 0.02, 1.0, 0.4],
    [-1.12, 0.06, 0.85, -0.5],
    [-1.28, 0.28, 0.7, 1.6],
  ]) {
    B.push(cxo, top + 0.02, czo, ry, sc);
    B.cyl('metal', 0.05, 0.065, 0.11, 12, 0, 0.055, 0, C.copper);
    B.cyl('metal', 0.058, 0.05, 0.025, 12, 0, 0.122, 0, C.copper);
    B.add('metal', boxGeo(0.2, 0.016, 0.022), C.brassDark, 0.15, 0.12, 0, 0, 0, 0.32);
    B.add('matte', boxGeo(0.09, 0.022, 0.026), C.woodDeep, 0.25, 0.155, 0, 0, 0, 0.32);
    B.pop();
  }
  // Şekerlik (bardak tepsisinin yanında)
  B.cyl('gloss', 0.07, 0.055, 0.09, 12, 0.55, top + 0.045, 0.25, 0xece4d4);
  B.add('gloss', sphereGeo(0.07, 10, 6), 0xece4d4, 0.55, top + 0.095, 0.25, 0, 0, 0, 1, 0.45, 1);
  B.pop();

  for (let i = 0; i < 3; i++) {
    const cup = createTeaGlassMesh();
    cup.position.set(ctr.x + 0.9 + i * 0.25, ctr.height + 0.03, ctr.z + 0.15);
    scene.add(cup);
  }

  // Çay ocağı arkası: kilim parçası + iki katlı ahşap bardak rafı + ışıltısız ahşap pano tabela (çini/kavanoz yok)
  WB.planeUV('duvarKilim', 2.6, 1.15, ctr.x, 1.92, -WALL_Z + 0.022, 0xffffff, 0, 0, 0, 1.15, 1);
  WB.push(ctr.x, 0, -WALL_Z, 0);
  {
    const shelfW = 2.0;
    WB.box('matte', 0.05, 0.62, 0.05, -shelfW / 2 + 0.02, 2.95, 0.035, C.woodDark); // yan dikmeler
    WB.box('matte', 0.05, 0.62, 0.05, shelfW / 2 - 0.02, 2.95, 0.035, C.woodDark);
    for (const sy of [2.68, 3.04]) {
      WB.box('gloss', shelfW, 0.04, 0.2, 0, sy, 0.11, C.woodMed);
      WB.box('matte', shelfW, 0.05, 0.02, 0, sy + 0.035, 0.2, C.woodDark); // ön çıta
      for (const bx of [-0.7, 0.7]) {
        WB.add('matte', boxGeo(0.03, 0.14, 0.03), C.woodDark, bx, sy - 0.07, 0.09, 0.6, 0, 0); // konsol
      }
      // ince belli çay bardakları + tabakları
      const n = 13;
      for (let i = 0; i < n; i++) {
        const gx = -shelfW / 2 + 0.16 + i * ((shelfW - 0.32) / (n - 1));
        const base = sy + 0.02;
        WB.cyl('gloss', 0.036, 0.036, 0.006, 10, gx, base + 0.003, 0.11, 0xece4d4);
        WB.cyl('gloss', 0.017, 0.021, 0.04, 8, gx, base + 0.026, 0.11, 0xd6cfbf);
        WB.cyl('gloss', 0.024, 0.017, 0.046, 8, gx, base + 0.069, 0.11, 0xd6cfbf);
      }
    }
    // Ahşap pano tabela çerçevesi (yazı ayrı boyalı tuval)
    WB.box('gloss', 2.3, 0.56, 0.05, 0, 3.6, 0.03, C.woodDark);
    WB.box('matte', 2.36, 0.04, 0.07, 0, 3.9, 0.04, C.woodDeep);
    for (const hx of [-0.9, 0.9]) {
      WB.add('metal', cylGeo(0.012, 0.012, 0.03, 6), C.brass, hx, 3.84, 0.06, Math.PI / 2, 0, 0);
    }
  }
  WB.pop();
  {
    const sign = makeCayOcagiSignMesh(2.18, 0.44);
    sign.position.set(ctr.x, 3.6, -WALL_Z + 0.057);
    sign.matrixAutoUpdate = false;
    sign.updateMatrix();
    wallGroup.add(sign);
  }

  // --- 3b) Kuzey duvarı batı: ahşap camekânlı dolap + kafesli pencere (x -4.5..0.5) ---
  B.push(0, 0, -WALL_Z, 0);
  addCamekanliDolap(B, C, -3.3, 1.7, 2.25, 0.32, 0.065);
  B.pop();
  WB.push(0, 0, -WALL_Z, 0);
  addKafesliPencere(WB, C, -0.75, 1.32, 1.8, 1.95);
  WB.pop();

  // --- 3c) Doğu duvarı güneyi: kafesli pencere (z 3.0) + camekânlı dolap (z 8.0, tavla köşesinin arkası) ---
  WB.push(WALL_X, 0, 0, -Math.PI / 2); // yerel x = dünya z, yerel z = duvardan odaya
  addKafesliPencere(WB, C, 3.0, 1.32, 1.8, 1.95);
  WB.pop();
  B.push(WALL_X, 0, 0, -Math.PI / 2);
  addCamekanliDolap(B, C, 8.0, 1.6, 2.25, 0.32, 0.065);
  B.pop();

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

  // --- 6) Güneydoğu tavla masaları (SIDE_TABLES) + hasır tabureler (+ pasifse "YAKINDA" örtüsü) ---
  for (const st of SIDE_TABLES) {
    B.cyl('gloss', st.r, st.r, 0.08, 12, st.x, 0.72, st.z, C.woodMed);
    B.cyl('matte', 0.08, 0.14, 0.68, 8, st.x, 0.34, st.z, C.woodDeep);
    // Aktif tavla tahtası tavla-board3d.js tarafından main.js'te masa üstüne (y=0.76) yerleştirilir.
    if (!STATION_ACTIVE.tavla) {
      B.box('matte', 0.5, 0.05, 0.36, st.x, 0.785, st.z, C.woodRed);
    }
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
    const fx = DIVIDER_X + DIVIDER_HALF_T + 0.042; // -4.758 (çerçeve arka yüzü -4.778: x >= -4.78)
    for (const [matKey, fz, fy, fw, fh] of [
      ['tabloBogaz', -7.2, 2.38, 1.6, 0.9],
      ['tabloGalata', -3.0, 2.38, 1.6, 0.9],
    ]) {
      WB.box('matte', 0.04, fh + 0.14, fw + 0.14, fx, fy, fz, C.woodDeep);
      WB.box('metal', 0.044, fh + 0.04, fw + 0.04, fx + 0.004, fy, fz, C.brass);
      WB.planeUV(matKey, fw, fh, fx + 0.028, fy, fz, 0xffffff, 0, Math.PI / 2, 0);
    }

    // Kilim yolluk (güney parça, kapının güneyinde; ahşap askı çubuğu + püskül saçak)
    const face = DIVIDER_X + DIVIDER_HALF_T; // -4.8
    const yz = 6.8;
    const yw = 3.4;
    const yh = 0.92;
    const yy = 2.35;
    WB.planeUV('duvarKilim', yw, yh, face + 0.03, yy, yz, 0xffffff, 0, Math.PI / 2, 0, yw / (yh * 2), 1);
    WB.add('matte', cylGeo(0.022, 0.022, yw + 0.2, 8), C.woodDark, face + 0.05, yy + yh / 2 + 0.02, yz, Math.PI / 2, 0, 0);
    for (const ez of [-1, 1]) {
      WB.add('metal', sphereGeo(0.03, 8, 6), C.brass, face + 0.05, yy + yh / 2 + 0.02, yz + ez * (yw / 2 + 0.1));
    }
    for (let i = 0; i < 24; i++) {
      const z = yz - yw / 2 + 0.07 + i * ((yw - 0.14) / 23);
      WB.box('matte', 0.01, 0.09, 0.018, face + 0.03, yy - yh / 2 - 0.045, z, C.cream);
    }

    // Kemer tacı + kilit taşı + üzengi başlıkları ve kaideleri (kahvehane yüzü)
    const ax = face + 0.045; // -4.755 (en arka yüz x >= -4.78)
    WB.box('gloss', 0.06, 0.24, 0.24, ax, ARCH_APEX_Y + 0.05, ARCH_CENTER_Z, C.woodMed);
    WB.box('gloss', 0.07, 0.05, 0.30, ax + 0.005, ARCH_APEX_Y + 0.19, ARCH_CENTER_Z, C.woodDark);
    WB.box('gloss', 0.066, 0.16, 0.15, ax + 0.005, ARCH_APEX_Y + 0.05, ARCH_CENTER_Z, C.woodDeep);
    WB.add('metal', sphereGeo(0.026, 8, 6), C.brass, ax + 0.042, ARCH_APEX_Y + 0.05, ARCH_CENTER_Z);
    // Spandrel köşelik rozetleri (kemer kavsi dışında, korniş altında)
    for (const sz of [-1.48, 1.48]) {
      WB.add('matte', cylGeo(0.065, 0.065, 0.024, 12), C.woodMed, face + 0.02, ARCH_APEX_Y - 0.18, ARCH_CENTER_Z + sz, 0, 0, Math.PI / 2);
      WB.add('matte', cylGeo(0.036, 0.036, 0.028, 10), C.woodDeep, face + 0.024, ARCH_APEX_Y - 0.18, ARCH_CENTER_Z + sz, 0, 0, Math.PI / 2);
      WB.add('metal', sphereGeo(0.016, 8, 6), C.brass, face + 0.04, ARCH_APEX_Y - 0.18, ARCH_CENTER_Z + sz);
    }
    // Üzengi başlıkları ve dikme kaideleri
    for (const pz of [DOOR_Z_MIN - 0.05, DOOR_Z_MAX + 0.05]) {
      WB.box('gloss', 0.05, 0.08, 0.17, face + 0.05, ARCH_SPRING_Y - 0.04, pz, C.woodMed);
      WB.box('gloss', 0.055, 0.03, 0.20, face + 0.053, ARCH_SPRING_Y + 0.015, pz, C.woodDark);
      WB.box('gloss', 0.05, 0.12, 0.15, face + 0.05, 0.06, pz, C.woodMed);
    }
  }

  // --- 8) Güney duvarı x=6.0 dekor sokak kapısı (tabelasız): çift kanat tablalı ahşap kapı, kafesli tepe camı,
  // pirinç tokmak ve kollar, mermer eşik. Yerel çerçeve: x duvar boyunca, z duvardan odaya.
  WB.push(6.0, 0, WALL_Z, Math.PI);
  {
    const dw = 2.0;
    const dh = 2.35;
    const t = 0.12;
    WB.box('matte', dw + 0.1, dh + 0.62, 0.02, 0, (dh + 0.62) / 2, 0.012, 0x120b07); // kapı boşluğu gölgesi
    // kasa
    WB.box('gloss', t, dh + 0.6, 0.1, -dw / 2 - t / 2, (dh + 0.6) / 2, 0.05, C.woodDark);
    WB.box('gloss', t, dh + 0.6, 0.1, dw / 2 + t / 2, (dh + 0.6) / 2, 0.05, C.woodDark);
    WB.box('gloss', dw + t * 2 + 0.12, 0.14, 0.12, 0, dh + 0.6 + 0.07, 0.06, C.woodDeep);
    WB.box('gloss', dw + t * 2 + 0.2, 0.05, 0.15, 0, dh + 0.6 + 0.165, 0.075, C.woodDark);
    // tepe camı (kafesli)
    WB.box('gloss', dw, 0.5, 0.012, 0, dh + 0.3, 0.016, 0x16202b);
    WB.box('matte', dw, 0.06, 0.08, 0, dh + 0.03, 0.045, C.woodDeep);
    addDiagonalLattice(WB, 'matte', C.woodLight, 0, dh + 0.31, dw - 0.04, 0.48, 0.05, 0.13, 0.02);
    // kanatlar (üç tablalı)
    for (const sd of [-1, 1]) {
      const lx = sd * (dw / 4 + 0.005);
      const lw = dw / 2 - 0.01;
      WB.box('gloss', lw, dh, 0.05, lx, dh / 2, 0.035, 0x8a5634);
      for (const [py, ph] of [
        [0.45, 0.6],
        [1.3, 0.82],
        [2.0, 0.36],
      ]) {
        WB.box('gloss', lw - 0.18, ph, 0.02, lx, py, 0.065, 0x6a3c22);
        WB.box('gloss', lw - 0.26, ph - 0.08, 0.02, lx, py, 0.07, 0x9a6440);
      }
      WB.box('metal', 0.03, 0.2, 0.02, sd * 0.09, 1.08, 0.085, C.brassDark); // kol plakası
      WB.add('metal', cylGeo(0.014, 0.014, 0.12, 6), C.brass, sd * 0.04, 1.04, 0.11, 0, 0, Math.PI / 2);
    }
    WB.box('matte', 0.02, dh, 0.03, 0, dh / 2, 0.07, C.woodDeep); // orta kayıt
    // pirinç tokmak (sağ kanat, göz hizası)
    WB.add('metal', cylGeo(0.035, 0.035, 0.02, 10), C.brass, dw / 4, 1.55, 0.08, Math.PI / 2, 0, 0);
    WB.add('metal', torusGeo(0.06, 0.011, 5, 14), C.brass, dw / 4, 1.48, 0.095);
    // mermer eşik
    WB.box('gloss', dw + t * 2 + 0.1, 0.04, 0.24, 0, 0.02, 0.12, C.marble);
  }
  WB.pop();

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
