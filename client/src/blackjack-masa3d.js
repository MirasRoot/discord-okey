// Blackjack oyun katmanı (3D): mevcut yarım ay masa dekorunun (world.js) ÜSTÜNE konur.
// Keçe üzerinde bahis halkaları, krupiye kart alanı, sigorta yayı, kart ayakkabısı, fiş rafı;
// kart dağıtma / çevirme / toplama ve fiş ödeme animasyonları. Ses yok, yeni ışık yok.
//
// Yerel çerçeve (rotationY = 0 iken world.js ile aynı):
//   orijin = masanın düz kenarının ortası, y = keçe üstü (position.y verilmezse 0.855 varsayılır),
//   krupiye +x tarafında (düz kenar), oyuncular kavisli -x tarafında.
//   Koltuk 0 krupiyenin solunda (+z ucu), koltuk 4 sağında (-z ucu).
//   world.js için önerilen çağrı: position {x: 14.3, y: 0.855, z: 1.0}, rotationY 0.
//
// API: createBlackjackTable3D({THREE, scene, position, rotationY, koltukSayisi}) ->
//   { root, update(gorunum, benimKoltugum), tick(nowMs), dispose(), durum() }

import {
  elSonucu,
  FIS_CIZIM_DEGERLERI,
  FIS_DEGERLERI,
  fisAyristir,
  gorunumuNormalizeEt,
  KOLTUK_SAYISI,
} from './blackjack-flow.js';
import { arkaUV, FIS_STILI, fisUV, getKartAtlasi, kartUV } from './blackjack-kart.js';

export const KECE_Y = 0.855;
export const KART_W = 0.118;
export const KART_H = 0.165;
export const FIS_R = 0.032;
export const FIS_H = 0.007;
export const HALKA_R = 0.96; // bahis halkası merkezlerinin yarıçapı
export const KART_R = 0.77; // oyuncu kartlarının başlangıç yarıçapı
export const SIGORTA_R = 0.61;
export const KOLTUK_YAYI = (120 * Math.PI) / 180;

export const KRUPIYE_KART_X = -0.35;
const KRUPIYE_KART_Z0 = -0.18;
const KRUPIYE_KART_ADIM = 0.122;
const MAX_EL_KART = 22;
export const AYAKKABI_POS = { x: -0.2, y: 0, z: 0.76 };
const AYAKKABI_YAW = -0.45;
const AYAKKABI_AGZI = {
  x: AYAKKABI_POS.x - 0.1 * Math.cos(AYAKKABI_YAW),
  y: 0.05,
  z: AYAKKABI_POS.z + 0.1 * Math.sin(AYAKKABI_YAW),
};
const ISKARTA_POS = { x: -0.2, y: 0.024, z: -0.76 };
const ISKARTA_YAW = 0.45;
const RAF_POS = { x: -0.17, y: 0, z: 0 };
const RAF_UST = 0.016;
const RAF_YIGIN_Z = [-0.21, -0.07, 0.07, 0.21];
const RAF_YIGIN_ADET = 10;
const ODEME_BEKLE_MAX_MS = 2600; // ödeme gösterimi 4 sn; fişler süre bitmeden yerine varsın
const FIS_KAPASITE = 320; // fiş değeri başına en çok örnek

const DAGIT_ARALIK_MS = 220;
const DAGIT_SURE_MS = 420;
const CEVIR_SURE_MS = 450;
const TASI_SURE_MS = 350;
const TOPLA_SURE_MS = 520;
const ODEME_SURE_MS = 600;

function clamp01(t) {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function easeInOut(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAci(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export function koltukAcisi(i, koltukSayisi = KOLTUK_SAYISI) {
  if (koltukSayisi <= 1) return 0;
  return KOLTUK_YAYI / 2 - (i * KOLTUK_YAYI) / (koltukSayisi - 1);
}

/** Koltuk i için r yarıçapında, oyuncunun sağına doğru `yanal` kaydırılmış yerel nokta. */
export function koltukNoktasi(i, r, yanal = 0, koltukSayisi = KOLTUK_SAYISI) {
  const phi = koltukAcisi(i, koltukSayisi);
  const ux = -Math.cos(phi);
  const uz = Math.sin(phi);
  const tx = Math.sin(phi);
  const tz = Math.cos(phi);
  return { x: ux * r + tx * yanal, z: uz * r + tz * yanal, yaw: phi - Math.PI / 2 };
}

function elYanal(h, nEller) {
  if (nEller <= 1) return 0;
  return h === 0 ? -0.09 : 0.09;
}

export function oyuncuKartKonumu(i, h, nEller, j, koltukSayisi = KOLTUK_SAYISI) {
  const split = nEller > 1;
  const baseYanal = elYanal(h, nEller) + (split ? 0 : -0.02);
  const stepYanal = split ? 0.026 : 0.036;
  const stepUp = split ? 0.018 : 0.024;
  const p = koltukNoktasi(i, KART_R - j * stepUp, baseYanal + j * stepYanal, koltukSayisi);
  return { x: p.x, y: 0.0018 + j * 0.0012, z: p.z, yaw: p.yaw };
}

export function krupiyeKartKonumu(j) {
  return {
    x: KRUPIYE_KART_X,
    y: 0.0018 + j * 0.0012,
    z: KRUPIYE_KART_Z0 + j * KRUPIYE_KART_ADIM,
    yaw: -Math.PI / 2,
  };
}

function bahisYiginKonumu(i, h, nEller, koltukSayisi) {
  const p = koltukNoktasi(i, HALKA_R, nEller > 1 ? (h === 0 ? -0.055 : 0.055) : 0, koltukSayisi);
  return { x: p.x, y: 0, z: p.z };
}

/**
 * Masanın tamamını kadraja dolduran yüksek masa üstü blackjack kamera pozu.
 */
export function getBlackjackCameraPose({
  flatX = 0,
  tableZ = 0,
  topY = KECE_Y,
  seatZ = tableZ,
  aspect = 16 / 9,
  outPos,
  outLook,
} = {}) {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  const aspectBoost = a < 1.55 ? Math.min(8, Math.max(0, (1.55 - a) * 16)) : 0;
  const fov = 50 + aspectBoost;
  const sZ = Number.isFinite(seatZ) ? seatZ : tableZ;
  const dz = Math.max(-0.1, Math.min(0.1, (sZ - tableZ) * 0.06));
  const px = flatX + 1.78;
  const py = topY + 1.325; // topY = 0.855 -> y = 2.18
  const pz = tableZ + dz;
  const lx = flatX + 0.66;
  const ly = topY + 0.02;
  const lz = tableZ + dz * 0.35;
  if (outPos) outPos.set(px, py, pz);
  if (outLook) outLook.set(lx, ly, lz);
  return { fov, pos: { x: px, y: py, z: pz }, look: { x: lx, y: ly, z: lz } };
}

function uvAyarla(geo, rect) {
  const uv = geo.attributes.uv;
  if (!geo.userData.baseUv) {
    geo.userData.baseUv = new Float32Array(uv.array);
  }
  const base = geo.userData.baseUv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, lerp(rect.u0, rect.u1, base[i * 2]), lerp(rect.v0, rect.v1, base[i * 2 + 1]));
  }
  uv.needsUpdate = true;
}

function createFeltOverlayTexture(koltukSayisi) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const W = 2048;
  const H = 1024;
  const R_MAX = 1.18;
  const S = H / R_MAX; // piksel / metre
  const cx = W / 2;
  const cy = 0;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, W, H);

  const yayCiz = (rM, maxAci, strokeStyle, lineWidth) => {
    ctx.beginPath();
    ctx.arc(cx, cy, rM * S, Math.PI / 2 - maxAci, Math.PI / 2 + maxAci);
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  };

  const kavisliYazi = (metin, rM, font, fillStyle, harfBosluk = 5) => {
    const chars = Array.from(metin);
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const widths = chars.map((ch) => ctx.measureText(ch).width);
    const totalW = widths.reduce((acc, w) => acc + w, 0) + harfBosluk * Math.max(0, chars.length - 1);
    const rPx = rM * S;
    let theta = -(totalW / rPx) * 0.5;
    for (let k = 0; k < chars.length; k++) {
      const w = widths[k];
      const mid = theta + (w * 0.5) / rPx;
      ctx.save();
      ctx.translate(cx + rPx * Math.sin(mid), cy + rPx * Math.cos(mid));
      ctx.rotate(-mid);
      ctx.fillStyle = fillStyle;
      ctx.fillText(chars[k], 0, 0);
      ctx.restore();
      theta += (w + harfBosluk) / rPx;
    }
  };

  // Dış çevre süs yayı (kadife kol dayama içi)
  yayCiz(1.095, (82 * Math.PI) / 180, 'rgba(234, 217, 173, 0.42)', 3);

  // Üst kural yayları ve Türkçe masa yazıları
  yayCiz(0.455, (64 * Math.PI) / 180, 'rgba(234, 217, 173, 0.46)', 2.5);
  yayCiz(0.56, (68 * Math.PI) / 180, 'rgba(234, 217, 173, 0.42)', 2.5);
  kavisliYazi('BLACKJACK 3:2 ÖDER', 0.494, '800 32px Georgia, "Times New Roman", serif', '#f3dfa4', 5);
  kavisliYazi("KRUPİYE 17'DE DURUR", 0.536, '700 22px "Segoe UI", system-ui, sans-serif', '#efe4c8', 4);

  // Sigorta şeridi (koyu zümrüt bant + altın sınırlar + kavisli yazı)
  const sigMax = (70 * Math.PI) / 180;
  ctx.beginPath();
  ctx.arc(cx, cy, 0.646 * S, Math.PI / 2 - sigMax, Math.PI / 2 + sigMax);
  ctx.arc(cx, cy, 0.576 * S, Math.PI / 2 + sigMax, Math.PI / 2 - sigMax, true);
  ctx.closePath();
  ctx.fillStyle = 'rgba(6, 34, 18, 0.44)';
  ctx.fill();
  yayCiz(0.576, sigMax, 'rgba(214, 180, 96, 0.62)', 2.5);
  yayCiz(0.646, sigMax, 'rgba(214, 180, 96, 0.62)', 2.5);
  kavisliYazi('SİGORTA 2:1 ÖDER', 0.613, '800 24px "Segoe UI", system-ui, sans-serif', '#f2dc9b', 5);

  // 5 koltuk için bahis çemberi ve kart yerleşim çerçeveleri
  for (let i = 0; i < koltukSayisi; i++) {
    const phi = koltukAcisi(i, koltukSayisi);
    const bx = cx + HALKA_R * S * Math.sin(phi);
    const by = cy + HALKA_R * S * Math.cos(phi);
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(-phi);

    // Dış koyu madalyon + çift altın/krem halka
    ctx.beginPath();
    ctx.arc(0, 0, 0.088 * S, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(6, 34, 18, 0.36)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(243, 230, 196, 0.78)';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 0.064 * S, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(214, 180, 96, 0.58)';
    ctx.stroke();

    // Merkezde ince eşkenar dörtgen amblem
    const d = 0.018 * S;
    ctx.beginPath();
    ctx.moveTo(0, -d);
    ctx.lineTo(d, 0);
    ctx.lineTo(0, d);
    ctx.lineTo(-d, 0);
    ctx.closePath();
    ctx.strokeStyle = 'rgba(214, 180, 96, 0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();
  }

  return canvas;
}

export function createBlackjackTable3D({
  THREE,
  scene,
  position = { x: 0, y: KECE_Y, z: 0 },
  rotationY = 0,
  koltukSayisi = KOLTUK_SAYISI,
} = {}) {
  if (!THREE) throw new Error('createBlackjackTable3D: THREE gerekli');
  const N = Number.isInteger(koltukSayisi) && koltukSayisi > 0 ? koltukSayisi : KOLTUK_SAYISI;

  const root = new THREE.Group();
  root.name = 'blackjack-masa3d';
  root.position.set(position.x ?? 0, Number.isFinite(position.y) ? position.y : KECE_Y, position.z ?? 0);
  root.rotation.y = rotationY || 0;
  if (scene) scene.add(root);

  const atlas = getKartAtlasi(THREE);
  const sahipGeo = new Set();
  const sahipMat = new Set();
  const g = (geo) => (sahipGeo.add(geo), geo);
  const m = (mat) => (sahipMat.add(mat), mat);

  // --- Malzemeler ---
  const kartYuzMat = m(
    atlas
      ? new THREE.MeshBasicMaterial({
          map: atlas,
          toneMapped: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -2,
        })
      : new THREE.MeshBasicMaterial({ color: 0xfdfaf2 })
  );
  const kartArkaMat = atlas ? kartYuzMat : m(new THREE.MeshBasicMaterial({ color: 0x8e1f1a }));
  const halkaMat = (renk, opak) =>
    m(new THREE.MeshBasicMaterial({ color: renk, transparent: true, opacity: opak, depthWrite: false }));

  // --- Paylaşılan kart geometrisi (arka yüz) ---
  const arkaGeo = g(new THREE.PlaneGeometry(KART_W, KART_H));
  uvAyarla(arkaGeo, arkaUV());
  arkaGeo.rotateX(Math.PI / 2); // aşağı bakar

  // --- Keçe işaretleri ---
  const isaret = new THREE.Group();
  isaret.name = 'bj-kece-isaretleri';
  root.add(isaret);

  let overlayTex = null;
  const overlayCanvas = createFeltOverlayTexture(N);
  if (overlayCanvas) {
    overlayTex = new THREE.CanvasTexture(overlayCanvas);
    if (THREE.SRGBColorSpace) overlayTex.colorSpace = THREE.SRGBColorSpace;
    overlayTex.anisotropy = 8;
    const overlayGeo = g(new THREE.PlaneGeometry(2.36, 1.18));
    overlayGeo.rotateX(-Math.PI / 2);
    overlayGeo.rotateY(-Math.PI / 2);
    const overlayMat = m(
      new THREE.MeshBasicMaterial({
        map: overlayTex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        toneMapped: false,
      })
    );
    const overlayMesh = new THREE.Mesh(overlayGeo, overlayMat);
    overlayMesh.position.set(-0.59, 0.001, 0);
    overlayMesh.renderOrder = 1;
    overlayMesh.name = 'bj-cuha-overlay';
    isaret.add(overlayMesh);
  }

  const halkalar = [];
  const halkaGeo = g(new THREE.RingGeometry(0.068, 0.083, 48));
  halkaGeo.rotateX(-Math.PI / 2);
  for (let i = 0; i < N; i++) {
    const p = koltukNoktasi(i, HALKA_R, 0, N);
    const mat = halkaMat(0xf3e6c4, 0.55);
    const mesh = new THREE.Mesh(halkaGeo, mat);
    mesh.position.set(p.x, 0.0014, p.z);
    mesh.renderOrder = 2;
    mesh.name = `bj-halka-${i}`;
    isaret.add(mesh);
    halkalar.push(mesh);
  }

  {
    // Krupiye kart alanı ince çerçevesi (sigorta yayı overlay'de çizili olduğu için ayrı 3D halka konmaz)
    const x0 = KRUPIYE_KART_X - KART_H / 2 - 0.014;
    const x1 = KRUPIYE_KART_X + KART_H / 2 + 0.014;
    const z0 = KRUPIYE_KART_Z0 - KART_W / 2 - 0.016;
    const z1 = KRUPIYE_KART_Z0 + 3 * KRUPIYE_KART_ADIM + KART_W / 2 + 0.016;
    const pts = [
      new THREE.Vector3(x0, 0.0012, z0),
      new THREE.Vector3(x1, 0.0012, z0),
      new THREE.Vector3(x1, 0.0012, z1),
      new THREE.Vector3(x0, 0.0012, z1),
    ];
    const cerceveGeo = g(new THREE.BufferGeometry().setFromPoints(pts));
    const cerceve = new THREE.LineLoop(
      cerceveGeo,
      m(new THREE.LineBasicMaterial({ color: 0xf3e6c4, transparent: true, opacity: 0.28 }))
    );
    cerceve.name = 'bj-krupiye-alani';
    isaret.add(cerceve);
  }

  const akrilikMat = m(
    new THREE.MeshStandardMaterial({
      color: 0xd9f2fb,
      transparent: true,
      opacity: 0.3,
      roughness: 0.14,
      metalness: 0.08,
      depthWrite: false,
    })
  );
  const akrilikKenarMat = m(
    new THREE.MeshBasicMaterial({
      color: 0xe6f8ff,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    })
  );
  const tabanMat = m(new THREE.MeshStandardMaterial({ color: 0x161311, roughness: 0.65 }));
  const desteMat = m(new THREE.MeshStandardMaterial({ color: 0xe9e2d2, roughness: 0.55 }));

  // --- Şeffaf akrilik kart dağıtıcı (shoe) — sağ üst ---
  {
    const ayakkabi = new THREE.Group();
    ayakkabi.name = 'bj-ayakkabi';
    ayakkabi.position.set(AYAKKABI_POS.x, AYAKKABI_POS.y, AYAKKABI_POS.z);
    ayakkabi.rotation.y = AYAKKABI_YAW;

    const taban = new THREE.Mesh(g(new THREE.BoxGeometry(0.28, 0.006, 0.138)), tabanMat);
    taban.position.set(0.005, 0.003, 0);
    taban.name = 'bj-ayakkabi-taban';
    ayakkabi.add(taban);

    // İçerideki kart destesi ve itici blok
    const deste = new THREE.Mesh(g(new THREE.BoxGeometry(0.13, 0.106, KART_W - 0.004)), desteMat);
    deste.position.set(0.008, 0.059, 0);
    deste.rotation.z = 0.12;
    deste.name = 'bj-ayakkabi-deste';
    ayakkabi.add(deste);

    const itici = new THREE.Mesh(g(new THREE.BoxGeometry(0.032, 0.108, KART_W - 0.008)), tabanMat);
    itici.position.set(0.095, 0.06, 0);
    itici.name = 'bj-ayakkabi-itici';
    ayakkabi.add(itici);

    // Şeffaf akrilik yan duvarlar, arka duvar ve üst kapak
    for (const sz of [-0.064, 0.064]) {
      const yan = new THREE.Mesh(g(new THREE.BoxGeometry(0.26, 0.13, 0.005)), akrilikMat);
      yan.position.set(0.008, 0.071, sz);
      ayakkabi.add(yan);
      const cizgi = new THREE.Mesh(g(new THREE.BoxGeometry(0.26, 0.004, 0.006)), akrilikKenarMat);
      cizgi.position.set(0.008, 0.136, sz);
      ayakkabi.add(cizgi);
    }
    const arkaDuvar = new THREE.Mesh(g(new THREE.BoxGeometry(0.005, 0.13, 0.132)), akrilikMat);
    arkaDuvar.position.set(0.136, 0.071, 0);
    ayakkabi.add(arkaDuvar);
    const ustKapak = new THREE.Mesh(g(new THREE.BoxGeometry(0.22, 0.005, 0.132)), akrilikMat);
    ustKapak.position.set(0.028, 0.135, 0);
    ayakkabi.add(ustKapak);

    // Eğik ağız yatağı + ağızda görünen kart arkası
    const agizYatak = new THREE.Mesh(g(new THREE.BoxGeometry(0.14, 0.008, KART_W - 0.008)), tabanMat);
    agizYatak.position.set(-0.074, 0.064, 0);
    agizYatak.rotation.set(0, 0, Math.PI - 2.25);
    agizYatak.name = 'bj-ayakkabi-yatak';
    ayakkabi.add(agizYatak);

    const agiz = new THREE.Mesh(arkaGeo, kartArkaMat);
    agiz.position.set(-0.08, 0.068, 0);
    agiz.rotation.order = 'ZYX';
    agiz.rotation.set(0, Math.PI / 2, -2.25);
    agiz.name = 'bj-ayakkabi-agzi';
    ayakkabi.add(agiz);
    root.add(ayakkabi);
  }

  // --- Şeffaf akrilik atık kutusu (discard tray) — sol üst ---
  {
    const iskarta = new THREE.Group();
    iskarta.name = 'bj-iskarta';
    iskarta.position.set(ISKARTA_POS.x, 0, ISKARTA_POS.z);
    iskarta.rotation.y = ISKARTA_YAW;

    const taban = new THREE.Mesh(g(new THREE.BoxGeometry(0.185, 0.006, 0.138)), tabanMat);
    taban.position.set(0, 0.003, 0);
    iskarta.add(taban);

    const yigin = new THREE.Mesh(g(new THREE.BoxGeometry(KART_H - 0.004, 0.016, KART_W - 0.004)), desteMat);
    yigin.position.set(0, 0.014, 0);
    iskarta.add(yigin);

    const ustKart = new THREE.Mesh(arkaGeo, kartArkaMat);
    ustKart.position.set(0, 0.0225, 0);
    ustKart.rotation.order = 'ZYX';
    ustKart.rotation.set(0, -Math.PI / 2, Math.PI);
    iskarta.add(ustKart);

    for (const sz of [-0.064, 0.064]) {
      const yan = new THREE.Mesh(g(new THREE.BoxGeometry(0.18, 0.095, 0.005)), akrilikMat);
      yan.position.set(0, 0.053, sz);
      iskarta.add(yan);
      const cizgi = new THREE.Mesh(g(new THREE.BoxGeometry(0.18, 0.004, 0.006)), akrilikKenarMat);
      cizgi.position.set(0, 0.1, sz);
      iskarta.add(cizgi);
    }
    const arkaDuvar = new THREE.Mesh(g(new THREE.BoxGeometry(0.005, 0.095, 0.132)), akrilikMat);
    arkaDuvar.position.set(0.088, 0.053, 0);
    iskarta.add(arkaDuvar);

    root.add(iskarta);
  }

  // --- Fiş rafı ---
  {
    const rafGrup = new THREE.Group();
    rafGrup.name = 'bj-fis-rafi';
    rafGrup.position.set(RAF_POS.x, 0, RAF_POS.z);
    const raf = new THREE.Mesh(g(new THREE.BoxGeometry(0.14, RAF_UST, 0.58)), tabanMat);
    raf.position.y = RAF_UST / 2;
    rafGrup.add(raf);
    const pirincMat = m(new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: 0.35, metalness: 0.6 }));
    for (const sx of [-0.072, 0.072]) {
      const cit = new THREE.Mesh(g(new THREE.BoxGeometry(0.006, RAF_UST + 0.006, 0.588)), pirincMat);
      cit.position.set(sx, (RAF_UST + 0.006) / 2, 0);
      rafGrup.add(cit);
    }
    for (const sz of [-0.291, 0.291]) {
      const cit = new THREE.Mesh(g(new THREE.BoxGeometry(0.148, RAF_UST + 0.006, 0.006)), pirincMat);
      cit.position.set(0, (RAF_UST + 0.006) / 2, sz);
      rafGrup.add(cit);
    }
    root.add(rafGrup);
  }

  // --- Fiş InstancedMesh'leri (değer başına bir tane) ---
  const fisMeshleri = new Map();
  {
    const ustMat = atlas ? m(new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.45 })) : null;
    for (const deger of FIS_CIZIM_DEGERLERI) {
      const geo = g(new THREE.CylinderGeometry(FIS_R, FIS_R, FIS_H, 24, 1));
      const uv = fisUV(deger);
      const govdeSayi = (24 + 1) * (1 + 1);
      const uva = geo.attributes.uv;
      for (let i = govdeSayi; i < uva.count; i++) {
        uva.setXY(i, lerp(uv.u0, uv.u1, uva.getX(i)), lerp(uv.v0, uv.v1, uva.getY(i)));
      }
      uva.needsUpdate = true;
      const st = FIS_STILI[deger];
      const yanMat = m(new THREE.MeshStandardMaterial({ color: st.tabanHex, roughness: 0.5 }));
      const kapak = ustMat || m(new THREE.MeshStandardMaterial({ color: st.tabanHex, roughness: 0.45 }));
      const mesh = new THREE.InstancedMesh(geo, [yanMat, kapak, kapak], FIS_KAPASITE);
      mesh.name = `bj-fis-${deger}`;
      mesh.count = 0;
      // Tüm masa ve toplama alanını kapsayan sabit bounding sphere: frustum culling açık kalır, kenarda kaybolmaz
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(-0.5, 0.1, 0), 1.6);
      mesh.boundingBox = new THREE.Box3(new THREE.Vector3(-1.4, -0.05, -1.3), new THREE.Vector3(0.1, 0.35, 1.3));
      mesh.frustumCulled = true;
      root.add(mesh);
      fisMeshleri.set(deger, mesh);
    }
  }

  // --- Durum ---
  let simdi = 0;
  let sonrakiDagitim = 0;
  const kartlar = new Map(); // anahtar -> kart nesnesi
  const yiginlar = new Map(); // anahtar -> fiş yığını
  const oncekiElSayisi = new Array(N).fill(0);
  let oncekiAsama = null;
  let odemeYapildi = false;
  const toplananlar = new Set();
  let fisKirli = true;
  let siraKoltugu = null;
  let benim = null;
  let sonGorunum = null;
  let toplamaSayaci = 0;
  let disposed = false;

  // Raf yığınları (dekor; her zaman durur)
  FIS_DEGERLERI.forEach((deger, idx) => {
    yiginlar.set(`raf:${deger}`, yiginOlustur(`raf:${deger}`, new Array(RAF_YIGIN_ADET).fill(deger), {
      x: RAF_POS.x,
      y: RAF_UST,
      z: RAF_YIGIN_Z[idx],
    }));
  });

  function yiginOlustur(key, fisler, pos) {
    let tohum = 0;
    for (let i = 0; i < key.length; i++) tohum = (tohum * 31 + key.charCodeAt(i)) % 9973;
    return {
      key,
      fisler,
      tohum,
      pos: new THREE.Vector3(pos.x, pos.y, pos.z),
      anim: null,
      durum: 'aktif',
    };
  }

  // --- Kartlar ---
  function kartOlustur(key, kart) {
    const outer = new THREE.Group();
    outer.name = `bj-kart-${key}`;
    const flip = new THREE.Group();
    outer.add(flip);
    const yuzGeo = new THREE.PlaneGeometry(KART_W, KART_H);
    uvAyarla(yuzGeo, (kart && kartUV(kart.rutbe, kart.renk)) || arkaUV());
    yuzGeo.rotateX(-Math.PI / 2);
    const yuz = new THREE.Mesh(yuzGeo, kartYuzMat);
    yuz.name = 'yuz';
    const arka = new THREE.Mesh(arkaGeo, kartArkaMat);
    arka.name = 'arka';
    flip.add(yuz);
    flip.add(arka);
    root.add(outer);
    return { key, outer, flip, yuz, yuzGeo, kart, kuyruk: [], durum: 'aktif', acik: false };
  }

  function kartYuzunuAyarla(k, kart) {
    k.kart = kart;
    uvAyarla(k.yuzGeo, (kart && kartUV(kart.rutbe, kart.renk)) || arkaUV());
  }

  function kartKaldir(k) {
    root.remove(k.outer);
    k.yuzGeo.dispose();
    kartlar.delete(k.key);
  }

  // Kart animasyonları sıraya girer; her adımın başlangıç dönüşümü adım başlarken yakalanır
  // (yarıda kalan animasyonun üstüne yeni hedef gelince kart sıçramaz).
  function kartAnim(k, hedef, { gecikme = 0, sure = TASI_SURE_MS, acik = k.acik, kaldir = 0, gizliBekle = false } = {}) {
    // Arka plan/yavaş karelerde kuyruk sınırsız büyümesin ve bas zamanı ileri kaymasın (aktif adım 0 korunur)
    if (k.kuyruk.length >= 4) k.kuyruk.length = 1;
    const son = k.kuyruk.length ? k.kuyruk[k.kuyruk.length - 1] : null;
    const bas = Math.max(simdi + gecikme, son ? son.bas + son.sure : -Infinity);
    k.kuyruk.push({
      bas,
      sure,
      from: null,
      to: { x: hedef.x, y: hedef.y, z: hedef.z, yaw: hedef.yaw ?? null, flip: acik ? 0 : Math.PI },
      kaldir,
      gizliBekle,
    });
    k.acik = acik;
    if (gizliBekle && k.kuyruk.length === 1) k.outer.visible = false;
  }

  function kartHedefi(k) {
    if (k.kuyruk.length) return k.kuyruk[k.kuyruk.length - 1].to;
    return {
      x: k.outer.position.x,
      y: k.outer.position.y,
      z: k.outer.position.z,
      yaw: k.outer.rotation.y,
    };
  }

  function kartAnimAdim(k) {
    const o = k.outer;
    while (k.kuyruk.length) {
      const a = k.kuyruk[0];
      if (simdi < a.bas) {
        if (a.gizliBekle) o.visible = false;
        return true;
      }
      if (!a.from) {
        a.from = { x: o.position.x, y: o.position.y, z: o.position.z, yaw: o.rotation.y, flip: k.flip.rotation.z };
        if (a.to.yaw === null) a.to.yaw = a.from.yaw;
      }
      o.visible = true;
      const t = a.sure > 0 ? clamp01((simdi - a.bas) / a.sure) : 1;
      const e = easeInOut(t);
      const lift = a.kaldir * Math.sin(Math.PI * t);
      o.position.set(lerp(a.from.x, a.to.x, e), lerp(a.from.y, a.to.y, e) + lift, lerp(a.from.z, a.to.z, e));
      o.rotation.y = lerpAci(a.from.yaw, a.to.yaw, e);
      k.flip.rotation.z = lerp(a.from.flip, a.to.flip, e);
      if (t < 1) return true;
      k.kuyruk.shift();
    }
    if (k.durum === 'toplaniyor') kartKaldir(k);
    return false;
  }

  function kartlariGuncelle(gv) {
    const sekmeGizli = typeof document !== 'undefined' && Boolean(document.hidden);
    // Arka plan sekmesinde rAF/tick durduğunda eski topla:* kartlarının sınırsız birikmesini önle (eskiden sil)
    const toplananKartlar = Array.from(kartlar.values()).filter((k) => k.durum === 'toplaniyor');
    const silKart = sekmeGizli ? toplananKartlar.length : Math.max(0, toplananKartlar.length - 24);
    for (let idx = 0; idx < silKart; idx++) kartKaldir(toplananKartlar[idx]);

    const hedefler = new Map();
    gv.krupiye.kartlar.slice(0, MAX_EL_KART).forEach((kart, j) => {
      hedefler.set(`k:${j}`, { kart, konum: krupiyeKartKonumu(j), sira: j * 100 + 90 });
    });
    for (let i = 0; i < N; i++) {
      const kol = gv.koltuklar[i];
      const eller = kol ? kol.eller.slice(0, 4) : [];
      // Bölme: tek elin ikinci kartı yeni elin ilk kartı olur (yeni kart gibi uçmaz, kayar)
      if (oncekiElSayisi[i] === 1 && eller.length === 2) {
        const eski = kartlar.get(`s${i}:h0:c1`);
        if (eski && !kartlar.has(`s${i}:h1:c0`)) {
          kartlar.delete(eski.key);
          eski.key = `s${i}:h1:c0`;
          kartlar.set(eski.key, eski);
        }
      }
      oncekiElSayisi[i] = eller.length;
      eller.forEach((el, h) => {
        el.kartlar.slice(0, MAX_EL_KART).forEach((kart, j) => {
          hedefler.set(`s${i}:h${h}:c${j}`, {
            kart,
            konum: oyuncuKartKonumu(i, h, eller.length, j, N),
            sira: j * 100 + i * 10 + h,
          });
        });
      });
    }

    // Kalkanlar: sekme gizliyse anında temizlenir, görünürse ıskartaya toplanır
    let toplamaSira = 0;
    for (const k of Array.from(kartlar.values())) {
      if (hedefler.has(k.key) || k.durum === 'toplaniyor') continue;
      if (sekmeGizli) {
        kartKaldir(k);
        continue;
      }
      k.durum = 'toplaniyor';
      // Yeni elde aynı anahtar tekrar kullanılabilsin diye toplanan kart ayrı anahtara taşınır
      kartlar.delete(k.key);
      toplamaSayaci += 1;
      k.key = `topla:${toplamaSayaci}`;
      kartlar.set(k.key, k);
      kartAnim(k, { ...ISKARTA_POS, yaw: ISKARTA_YAW - Math.PI / 2 }, {
        gecikme: toplamaSira * 35,
        sure: TOPLA_SURE_MS,
        acik: false,
        kaldir: 0.04,
      });
      toplamaSira += 1;
    }

    const yeniler = [];
    for (const [key, h] of hedefler) {
      const k = kartlar.get(key);
      if (!k) {
        yeniler.push([key, h]);
        continue;
      }
      const acik = h.kart !== null;
      const kartDegisti =
        (k.kart === null) !== (h.kart === null) ||
        (k.kart && h.kart && (k.kart.rutbe !== h.kart.rutbe || k.kart.renk !== h.kart.renk));
      const o = kartHedefi(k);
      const yawFark = o.yaw === null || h.konum.yaw == null ? 0 : Math.abs(lerpAci(o.yaw, h.konum.yaw, 1) - o.yaw);
      const yerDegisti =
        Math.hypot(o.x - h.konum.x, o.z - h.konum.z) > 0.001 ||
        Math.abs(o.y - h.konum.y) > 0.0003 ||
        yawFark > 0.005;
      if (kartDegisti) kartYuzunuAyarla(k, h.kart);
      if (kartDegisti || yerDegisti || acik !== k.acik) {
        kartAnim(k, h.konum, {
          sure: acik !== k.acik ? CEVIR_SURE_MS : TASI_SURE_MS,
          acik,
          kaldir: acik !== k.acik ? 0.035 : 0.01,
        });
      }
    }

    yeniler.sort((a, b) => a[1].sira - b[1].sira);
    for (const [key, h] of yeniler) {
      const k = kartOlustur(key, h.kart);
      k.outer.position.set(AYAKKABI_AGZI.x, AYAKKABI_AGZI.y, AYAKKABI_AGZI.z);
      k.outer.rotation.y = AYAKKABI_YAW - Math.PI / 2;
      k.flip.rotation.z = Math.PI;
      k.acik = false;
      kartlar.set(key, k);
      const bas = Math.max(simdi, sonrakiDagitim);
      sonrakiDagitim = bas + DAGIT_ARALIK_MS;
      kartAnim(k, h.konum, {
        gecikme: bas - simdi,
        sure: DAGIT_SURE_MS,
        acik: h.kart !== null,
        kaldir: 0.06,
        gizliBekle: true,
      });
    }
  }

  // --- Fiş yığınları ---
  function yiginAnim(y, hedef, { gecikme = 0, sure = ODEME_SURE_MS, kaldir = 0.05, sonra = null } = {}) {
    y.anim = {
      bas: simdi + gecikme,
      sure,
      from: { x: y.pos.x, y: y.pos.y, z: y.pos.z },
      to: { x: hedef.x, y: hedef.y ?? 0, z: hedef.z },
      kaldir,
      sonra,
    };
    fisKirli = true;
  }

  function yiginAnimAdim(y) {
    const a = y.anim;
    if (!a) return false;
    if (simdi < a.bas) return true;
    const t = a.sure > 0 ? clamp01((simdi - a.bas) / a.sure) : 1;
    const e = easeInOut(t);
    y.pos.set(lerp(a.from.x, a.to.x, e), lerp(a.from.y, a.to.y, e) + a.kaldir * Math.sin(Math.PI * t), lerp(a.from.z, a.to.z, e));
    if (t >= 1) {
      y.anim = null;
      if (a.sonra === 'kaldir') yiginlar.delete(y.key);
      return false;
    }
    return true;
  }

  function ayniDizi(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  // Yığını hedefe kaydırıp kaldırır; anahtar boşalır ki yeni elde aynı anahtar yeniden kurulabilsin
  function yiginTopla(y, hedef, opts) {
    yiginlar.delete(y.key);
    toplamaSayaci += 1;
    y.key = `topla:${toplamaSayaci}`;
    y.durum = 'toplaniyor';
    yiginlar.set(y.key, y);
    yiginAnim(y, hedef, { ...opts, sonra: 'kaldir' });
  }

  function odemeBaslat(gv) {
    const kk = gv.krupiye.kartlar;
    const krupiyeBJ = kk.length === 2 && kk.every(Boolean) && gv.krupiye.toplam === 21;
    let sira = 0;
    // Fişler krupiyenin kartları açılıp dağıtıldıktan sonra hareket eder (kartlar bu çağrıdan önce kuyruğa girdi)
    let kartBitis = simdi;
    for (const k of kartlar.values()) {
      const son = k.kuyruk[k.kuyruk.length - 1];
      if (k.durum === 'aktif' && son) kartBitis = Math.max(kartBitis, son.bas + son.sure);
    }
    const bekle = Math.min(kartBitis - simdi, ODEME_BEKLE_MAX_MS);
    const rafUst = { x: RAF_POS.x, y: RAF_UST, z: RAF_POS.z };
    for (let i = 0; i < N; i++) {
      const kol = gv.koltuklar[i];
      if (!kol) continue;
      kol.eller.forEach((el, h) => {
        const sonuc = elSonucu(el, gv.krupiye);
        const bKey = `b${i}:h${h}`;
        if (sonuc === 'Kazandi' || sonuc === 'Blackjack') {
          const miktar = sonuc === 'Blackjack' ? Math.floor(el.bahis * 1.5) : el.bahis;
          const odemeFisler = fisAyristir(miktar);
          if (odemeFisler.length > 0) {
            const pKey = `p${i}:h${h}`;
            const y = yiginOlustur(pKey, odemeFisler, rafUst);
            y.durum = 'odeme';
            yiginlar.set(pKey, y);
            const p = koltukNoktasi(
              i,
              kol.eller.length > 1 ? HALKA_R + 0.072 : HALKA_R,
              kol.eller.length > 1 ? (h === 0 ? -0.055 : 0.055) : 0.072,
              N
            );
            yiginAnim(y, { x: p.x, y: 0, z: p.z }, { gecikme: bekle + sira * 160 });
            sira += 1;
          }
        } else if (sonuc === 'Kaybetti') {
          const y = yiginlar.get(bKey);
          toplananlar.add(bKey);
          if (y) {
            yiginTopla(y, rafUst, { gecikme: bekle + sira * 160 });
            sira += 1;
          }
        }
      });
      if (kol.sigorta > 0) {
        const insKey = `b${i}:ins`;
        if (krupiyeBJ) {
          const insOdeme = fisAyristir(kol.sigorta * 2);
          if (insOdeme.length > 0) {
            const p = koltukNoktasi(i, SIGORTA_R, 0.04, N);
            const y = yiginOlustur(`p${i}:ins`, insOdeme, rafUst);
            y.durum = 'odeme';
            yiginlar.set(y.key, y);
            yiginAnim(y, { x: p.x, y: 0, z: p.z }, { gecikme: bekle + sira * 160 });
            sira += 1;
          }
        } else {
          const y = yiginlar.get(insKey);
          toplananlar.add(insKey);
          if (y) {
            yiginTopla(y, rafUst, { gecikme: bekle + sira * 160 });
            sira += 1;
          }
        }
      }
    }
  }

  function yiginlariGuncelle(gv) {
    if (gv.asama === 'Odeme' && !odemeYapildi) {
      odemeYapildi = true;
      odemeBaslat(gv);
    }
    if (gv.asama !== 'Odeme') {
      odemeYapildi = false;
      toplananlar.clear();
    }

    const hedefler = new Map();
    for (let i = 0; i < N; i++) {
      const kol = gv.koltuklar[i];
      if (!kol) continue;
      if (kol.eller.length > 0) {
        kol.eller.forEach((el, h) => {
          if (el.bahis > 0) hedefler.set(`b${i}:h${h}`, { fisler: fisAyristir(el.bahis), konum: bahisYiginKonumu(i, h, kol.eller.length, N) });
        });
      } else if (kol.bahis > 0) {
        hedefler.set(`b${i}:h0`, { fisler: fisAyristir(kol.bahis), konum: bahisYiginKonumu(i, 0, 1, N) });
      }
      if (kol.sigorta > 0) {
        const p = koltukNoktasi(i, SIGORTA_R, 0, N);
        hedefler.set(`b${i}:ins`, { fisler: fisAyristir(kol.sigorta), konum: { x: p.x, y: 0, z: p.z } });
      }
    }
    for (const key of toplananlar) hedefler.delete(key);

    // Artık istenmeyen bahis / ödeme yığınları: sekme gizliyse anında temizlenir, tavan aşılınca en eskiler silinir
    const sekmeGizli = typeof document !== 'undefined' && Boolean(document.hidden);
    const toplananYiginlar = Array.from(yiginlar.values()).filter((y) => y.durum === 'toplaniyor');
    const silYigin = sekmeGizli ? toplananYiginlar.length : Math.max(0, toplananYiginlar.length - 16);
    for (let idx = 0; idx < silYigin; idx++) {
      yiginlar.delete(toplananYiginlar[idx].key);
      fisKirli = true;
    }
    const rafUst = { x: RAF_POS.x, y: RAF_UST, z: RAF_POS.z };
    for (const y of Array.from(yiginlar.values())) {
      if (y.key.startsWith('raf:') || y.durum === 'toplaniyor') continue;
      if (y.durum === 'odeme' && gv.asama === 'Odeme') continue;
      if (hedefler.has(y.key)) continue;
      if (sekmeGizli) {
        yiginlar.delete(y.key);
        fisKirli = true;
        continue;
      }
      if (y.key.endsWith(':ins') && gv.asama !== 'Odeme' && gv.asama !== 'Bahis') {
        yiginTopla(y, rafUst, { sure: 450, kaldir: 0.03 });
        continue;
      }
      const colonIdx = y.key.indexOf(':');
      const i = colonIdx > 1 ? Number(y.key.slice(1, colonIdx)) : 0;
      const p = koltukNoktasi(Number.isInteger(i) ? i : 0, 1.2, 0, N);
      yiginTopla(y, { x: p.x, y: 0, z: p.z }, { sure: 450, kaldir: 0.02 });
    }

    for (const [key, h] of hedefler) {
      let y = yiginlar.get(key);
      if (!y) {
        y = yiginOlustur(key, h.fisler, h.konum);
        yiginlar.set(key, y);
        fisKirli = true;
        continue;
      }
      if (!ayniDizi(y.fisler, h.fisler)) {
        y.fisler = h.fisler;
        fisKirli = true;
      }
      const to = y.anim ? y.anim.to : y.pos;
      if (Math.hypot(to.x - h.konum.x, to.z - h.konum.z) > 0.001) {
        yiginAnim(y, h.konum, { sure: TASI_SURE_MS, kaldir: 0.015 });
      }
    }
  }

  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3(1, 1, 1);

  function fisleriCiz() {
    const sayac = new Map(FIS_CIZIM_DEGERLERI.map((d) => [d, 0]));
    for (const y of yiginlar.values()) {
      // Sırası gelmemiş ödeme yığını rafın üstünde havada durmasın
      if (y.durum === 'odeme' && y.anim && simdi < y.anim.bas) continue;
      y.fisler.forEach((deger, idx) => {
        const mesh = fisMeshleri.get(deger);
        const n = sayac.get(deger);
        if (!mesh || n >= FIS_KAPASITE) return;
        // Hafif düzensizlik: yığın + sıra numarasından belirlenimli
        const tohum = (idx * 37 + y.tohum * 11) % 17;
        _e.set(0, tohum * 0.37, 0);
        _q.setFromEuler(_e);
        _p.set(y.pos.x + ((tohum % 3) - 1) * 0.0007, y.pos.y + FIS_H * (idx + 0.5), y.pos.z + ((tohum % 5) - 2) * 0.0004);
        _m.compose(_p, _q, _s);
        mesh.setMatrixAt(n, _m);
        sayac.set(deger, n + 1);
      });
    }
    for (const [deger, mesh] of fisMeshleri) {
      mesh.count = sayac.get(deger);
      mesh.instanceMatrix.needsUpdate = true;
    }
    fisKirli = false;
  }

  function halkalariBoya() {
    for (let i = 0; i < halkalar.length; i++) {
      const mat = halkalar[i].material;
      const kol = sonGorunum ? sonGorunum.koltuklar[i] : null;
      const dolu = Boolean(kol);
      if (kol && kol.ayrildi) {
        mat.color.setHex(0x9c8f7a);
        mat.opacity = 0.25;
      } else if (i === siraKoltugu) {
        mat.color.setHex(0xf0d78c);
        mat.opacity = 0.75;
      } else if (i === benim) {
        mat.color.setHex(0x5fb3e6);
        mat.opacity = 0.75;
      } else {
        mat.color.setHex(0xf3e6c4);
        mat.opacity = dolu ? 0.75 : 0.3;
      }
    }
  }

  function update(gorunum, benimKoltugum = null) {
    if (disposed) return;
    const gv = gorunumuNormalizeEt(gorunum);
    sonGorunum = gv;
    benim = Number.isInteger(benimKoltugum) ? benimKoltugum : null;
    siraKoltugu = gv.asama === 'OyuncuSirasi' && gv.sira ? gv.sira.koltuk : null;
    if (gv.asama === 'Bahis' && oncekiAsama !== 'Bahis') sonrakiDagitim = simdi;
    kartlariGuncelle(gv);
    yiginlariGuncelle(gv);
    if (fisKirli) fisleriCiz();
    halkalariBoya();
    oncekiAsama = gv.asama;
  }

  function tick(nowMs) {
    if (disposed) return;
    if (Number.isFinite(nowMs)) simdi = nowMs;
    for (const k of Array.from(kartlar.values())) kartAnimAdim(k);
    let fisAnim = false;
    for (const y of Array.from(yiginlar.values())) {
      if (y.anim) {
        yiginAnimAdim(y);
        fisAnim = true;
      }
    }
    if (fisAnim || fisKirli) fisleriCiz();
    if (siraKoltugu !== null && halkalar[siraKoltugu]) {
      halkalar[siraKoltugu].material.opacity = 0.55 + 0.4 * (0.5 + 0.5 * Math.sin(simdi / 220));
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (root.parent) root.parent.remove(root);
    for (const k of kartlar.values()) k.yuzGeo.dispose();
    kartlar.clear();
    yiginlar.clear();
    for (const mesh of fisMeshleri.values()) {
      mesh.count = 0;
      if (typeof mesh.dispose === 'function') mesh.dispose();
    }
    for (const geo of sahipGeo) geo.dispose();
    for (const mat of sahipMat) mat.dispose(); // paylaşılan atlas dokusu dispose edilmez
    if (overlayTex) {
      overlayTex.dispose();
      overlayTex = null;
    }
    sahipGeo.clear();
    sahipMat.clear();
  }

  /** Test / hata ayıklama için sayısal özet. */
  function durum() {
    let fis = 0;
    for (const mesh of fisMeshleri.values()) fis += mesh.count;
    const tumKartlar = Array.from(kartlar.values());
    const aktifKartlar = tumKartlar.filter((k) => k.durum === 'aktif');
    const animda =
      tumKartlar.some((k) => k.kuyruk.length > 0) ||
      Array.from(yiginlar.values()).some((y) => Boolean(y.anim));
    return {
      kartSayisi: aktifKartlar.length,
      acikKartSayisi: aktifKartlar.filter((k) => k.acik).length,
      toplananKartSayisi: tumKartlar.length - aktifKartlar.length,
      yiginAnahtarlari: Array.from(yiginlar.keys()),
      fisSayisi: fis,
      halkaSayisi: halkalar.length,
      animda,
      disposed,
    };
  }

  fisleriCiz();
  return { root, update, tick, dispose, durum };
}
