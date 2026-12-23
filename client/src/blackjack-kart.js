// Blackjack kart + fiş doku atlası (canvas -> THREE.CanvasTexture; okey-tiles.js atlas kalıbı).
// 52 kart yüzü (13 rütbe x 4 renk), kart arkası ve 6 fiş üst yüzü tek dokuda.
// Görseller tamamen burada çizilir (telifsiz, stilize); dış resim yok.
// Three.js dışarıdan verilir (masa3d gibi); document yoksa (Node testleri) atlas null döner, UV yardımcıları çalışır.

import { normalizeKart, RENKLER, RUTBE_KISA, FIS_CIZIM_DEGERLERI } from './blackjack-flow.js';

export const ATLAS_W = 2048;
export const ATLAS_H = 1024;
// Hücre aralığı ve hücre içindeki kart dikdörtgeni (kenarlarda mipmap sızıntısı için pay)
export const PITCH_X = 156;
export const PITCH_Y = 204;
export const KART_PX_W = 140;
export const KART_PX_H = 196;
const PAD_X = (PITCH_X - KART_PX_W) / 2;
const PAD_Y = (PITCH_Y - KART_PX_H) / 2;
export const KART_EN_BOY = KART_PX_W / KART_PX_H;
// Arka ve fişler 5. satırda (satır 4)
const EK_SATIR = 4;
const FIS_PX = 196;
const FIS_X0 = PITCH_X + 4;
const FIS_PITCH = 204;

export const FIS_STILI = {
  1: { taban: '#d9c9a3', serit: '#7a5a34', yazi: '#4a3218', ic: '#efe3c4', tabanHex: 0xd9c9a3 },
  5: { taban: '#b3322a', serit: '#f4efe2', yazi: '#ffffff', ic: '#c4463c', tabanHex: 0xb3322a },
  10: { taban: '#efe9dc', serit: '#2d5fa8', yazi: '#22488a', ic: '#f8f4ea', tabanHex: 0xefe9dc },
  25: { taban: '#2f8a4a', serit: '#f4efe2', yazi: '#ffffff', ic: '#3a9c58', tabanHex: 0x2f8a4a },
  100: { taban: '#1b1816', serit: '#f4efe2', yazi: '#ffffff', ic: '#2b2724', tabanHex: 0x1b1816 },
  500: { taban: '#6a2f8e', serit: '#f0d78c', yazi: '#ffffff', ic: '#7b3ea0', tabanHex: 0x6a2f8e },
};

const KIRMIZI = '#c81e28';
const SIYAH = '#141418';
const KAHVE_KIRMIZI = '#8e1f1a';
const LACIVERT = '#1c2f5c';
const KREM = '#f3e6c4';

function uvRect(x, y, w, h) {
  return {
    u0: x / ATLAS_W,
    v0: 1 - (y + h) / ATLAS_H,
    u1: (x + w) / ATLAS_W,
    v1: 1 - y / ATLAS_H,
  };
}

function kartHucresi(rutbe, renkIdx) {
  return { x: (rutbe - 1) * PITCH_X + PAD_X, y: renkIdx * PITCH_Y + PAD_Y };
}

/**
 * Kart yüzünün atlas UV dikdörtgeni (CanvasTexture flipY=true: tuvalin üstü v=1).
 * @returns {{u0:number, v0:number, u1:number, v1:number} | null} geçersiz kartta null
 */
export function kartUV(rutbe, renk) {
  const k = normalizeKart({ rutbe, renk });
  if (!k) return null;
  const { x, y } = kartHucresi(k.rutbe, RENKLER.indexOf(k.renk));
  return uvRect(x, y, KART_PX_W, KART_PX_H);
}

/** Kart arkasının UV dikdörtgeni. */
export function arkaUV() {
  return uvRect(PAD_X, EK_SATIR * PITCH_Y + PAD_Y, KART_PX_W, KART_PX_H);
}

/** Fiş üst yüzünün UV karesi (1/5/10/25/100/500); geçersiz değerde null. */
export function fisUV(deger) {
  const i = FIS_CIZIM_DEGERLERI.indexOf(deger);
  if (i < 0) return null;
  return uvRect(FIS_X0 + i * FIS_PITCH, EK_SATIR * PITCH_Y + PAD_Y, FIS_PX, FIS_PX);
}

// --- Çizim yardımcıları ---

function yuvarlakDikdortgen(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// Takım simgesi: (cx, cy) merkezli, s boyutlu
export function takimSimgesiCiz(ctx, renk, cx, cy, s, renkCss) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = renkCss;
  ctx.beginPath();
  if (renk === 'Kupa') {
    ctx.moveTo(0, 0.45 * s);
    ctx.bezierCurveTo(-0.1 * s, 0.32 * s, -0.5 * s, 0.1 * s, -0.5 * s, -0.15 * s);
    ctx.bezierCurveTo(-0.5 * s, -0.42 * s, -0.15 * s, -0.5 * s, 0, -0.25 * s);
    ctx.bezierCurveTo(0.15 * s, -0.5 * s, 0.5 * s, -0.42 * s, 0.5 * s, -0.15 * s);
    ctx.bezierCurveTo(0.5 * s, 0.1 * s, 0.1 * s, 0.32 * s, 0, 0.45 * s);
  } else if (renk === 'Karo') {
    ctx.moveTo(0, -0.5 * s);
    ctx.lineTo(0.36 * s, 0);
    ctx.lineTo(0, 0.5 * s);
    ctx.lineTo(-0.36 * s, 0);
  } else if (renk === 'Maca') {
    ctx.moveTo(0, -0.5 * s);
    ctx.bezierCurveTo(0.1 * s, -0.35 * s, 0.5 * s, -0.15 * s, 0.5 * s, 0.1 * s);
    ctx.bezierCurveTo(0.5 * s, 0.35 * s, 0.15 * s, 0.42 * s, 0.04 * s, 0.22 * s);
    ctx.lineTo(0.13 * s, 0.5 * s);
    ctx.lineTo(-0.13 * s, 0.5 * s);
    ctx.lineTo(-0.04 * s, 0.22 * s);
    ctx.bezierCurveTo(-0.15 * s, 0.42 * s, -0.5 * s, 0.35 * s, -0.5 * s, 0.1 * s);
    ctx.bezierCurveTo(-0.5 * s, -0.15 * s, -0.1 * s, -0.35 * s, 0, -0.5 * s);
  } else {
    // Sinek: üç yaprak + sap
    const r = 0.22 * s;
    for (const [px, py] of [
      [0, -0.24 * s],
      [-0.24 * s, 0.06 * s],
      [0.24 * s, 0.06 * s],
    ]) {
      ctx.moveTo(px + r, py);
      ctx.arc(px, py, r, 0, Math.PI * 2);
    }
    ctx.moveTo(0, 0);
    ctx.lineTo(0.13 * s, 0.5 * s);
    ctx.lineTo(-0.13 * s, 0.5 * s);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function koseCiz(ctx, x, y, rutbe, renk, renkCss) {
  ctx.fillStyle = renkCss;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = `900 ${rutbe === 10 ? 34 : 40}px "Segoe UI", Arial, sans-serif`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = renkCss;
  ctx.strokeText(RUTBE_KISA[rutbe], x + 21, y + 7, 34);
  ctx.fillText(RUTBE_KISA[rutbe], x + 21, y + 7, 34);
  takimSimgesiCiz(ctx, renk, x + 21, y + 63, 25, renkCss);
}

function resimliKartCiz(ctx, x, y, rutbe, renk, renkCss) {
  const fx = x + 40;
  const fy = y + 30;
  const fw = KART_PX_W - 80;
  const fh = KART_PX_H - 60;
  const kirmizi = renkCss === KIRMIZI;
  // İç çerçeve + çapraz çizgi deseni
  ctx.save();
  yuvarlakDikdortgen(ctx, fx, fy, fw, fh, 6);
  ctx.fillStyle = kirmizi ? '#f7e3d8' : '#e1e6f1';
  ctx.fill();
  ctx.clip();
  ctx.strokeStyle = kirmizi ? 'rgba(192,38,45,0.18)' : 'rgba(28,47,92,0.18)';
  ctx.lineWidth = 2;
  for (let d = -fh; d < fw + fh; d += 10) {
    ctx.beginPath();
    ctx.moveTo(fx + d, fy);
    ctx.lineTo(fx + d - fh, fy + fh);
    ctx.stroke();
  }
  ctx.restore();
  yuvarlakDikdortgen(ctx, fx, fy, fw, fh, 6);
  ctx.lineWidth = 3;
  ctx.strokeStyle = renkCss;
  ctx.stroke();

  const cx = fx + fw / 2;
  ctx.fillStyle = '#c9a24a';
  ctx.strokeStyle = renkCss;
  ctx.lineWidth = 2;
  if (rutbe === 13) {
    // Papaz: zikzak taç
    ctx.beginPath();
    ctx.moveTo(cx - 24, fy + 34);
    ctx.lineTo(cx - 24, fy + 14);
    ctx.lineTo(cx - 12, fy + 26);
    ctx.lineTo(cx, fy + 10);
    ctx.lineTo(cx + 12, fy + 26);
    ctx.lineTo(cx + 24, fy + 14);
    ctx.lineTo(cx + 24, fy + 34);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (rutbe === 12) {
    // Kız: inci dizisi
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(cx + i * 11, fy + 22 - Math.abs(i) * 2, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else {
    // Vale: şerit
    ctx.fillRect(cx - 24, fy + 16, 48, 12);
    ctx.strokeRect(cx - 24, fy + 16, 48, 12);
  }
  ctx.fillStyle = renkCss;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 58px Georgia, "Times New Roman", serif';
  ctx.fillText(RUTBE_KISA[rutbe], cx, fy + fh * 0.55, fw - 8);
  takimSimgesiCiz(ctx, renk, cx, fy + fh - 18, 20, renkCss);
}

function kartYuzuCiz(ctx, rutbe, renkIdx) {
  const renk = RENKLER[renkIdx];
  const { x, y } = kartHucresi(rutbe, renkIdx);
  const w = KART_PX_W;
  const h = KART_PX_H;
  const renkCss = renk === 'Kupa' || renk === 'Karo' ? KIRMIZI : SIYAH;

  yuvarlakDikdortgen(ctx, x, y, w, h, 12);
  ctx.fillStyle = '#fdfaf2';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#7d7361';
  ctx.stroke();

  koseCiz(ctx, x, y, rutbe, renk, renkCss);
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(Math.PI);
  ctx.translate(-(x + w / 2), -(y + h / 2));
  koseCiz(ctx, x, y, rutbe, renk, renkCss);
  ctx.restore();

  if (rutbe >= 11) {
    resimliKartCiz(ctx, x, y, rutbe, renk, renkCss);
  } else if (rutbe === 1) {
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, 42, 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = renkCss;
    ctx.stroke();
    takimSimgesiCiz(ctx, renk, x + w / 2, y + h / 2, 68, renkCss);
  } else {
    takimSimgesiCiz(ctx, renk, x + w / 2, y + h / 2, 72, renkCss);
  }
}

function sekizKoseliYildiz(ctx, cx, cy, ro, ri) {
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 === 0 ? ro : ri;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function kartArkasiCiz(ctx) {
  const x = PAD_X;
  const y = EK_SATIR * PITCH_Y + PAD_Y;
  const w = KART_PX_W;
  const h = KART_PX_H;
  yuvarlakDikdortgen(ctx, x, y, w, h, 12);
  ctx.fillStyle = KREM;
  ctx.fill();
  const ix = x + 9;
  const iy = y + 9;
  const iw = w - 18;
  const ih = h - 18;
  ctx.save();
  yuvarlakDikdortgen(ctx, ix, iy, iw, ih, 8);
  ctx.fillStyle = KAHVE_KIRMIZI;
  ctx.fill();
  ctx.clip();
  // Lacivert eşkenar dörtgen kafes + krem düğüm noktaları
  ctx.strokeStyle = LACIVERT;
  ctx.lineWidth = 4;
  const step = 20;
  for (let d = -ih; d < iw + ih; d += step) {
    ctx.beginPath();
    ctx.moveTo(ix + d, iy);
    ctx.lineTo(ix + d + ih, iy + ih);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ix + d, iy);
    ctx.lineTo(ix + d - ih, iy + ih);
    ctx.stroke();
  }
  ctx.fillStyle = KREM;
  for (let gy = 0; gy <= ih; gy += step / 2) {
    for (let gx = (gy / (step / 2)) % 2 === 0 ? 0 : step / 2; gx <= iw; gx += step) {
      ctx.fillRect(ix + gx - 1.5, iy + gy - 1.5, 3, 3);
    }
  }
  ctx.restore();
  // Orta madalyon
  const cx = x + w / 2;
  const cy = y + h / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 34, 0, Math.PI * 2);
  ctx.fillStyle = LACIVERT;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = KREM;
  ctx.stroke();
  sekizKoseliYildiz(ctx, cx, cy, 24, 12);
  ctx.fillStyle = '#c9a24a';
  ctx.fill();
  yuvarlakDikdortgen(ctx, ix, iy, iw, ih, 8);
  ctx.lineWidth = 3;
  ctx.strokeStyle = KREM;
  ctx.stroke();
}

function fisCiz(ctx, deger, i) {
  const st = FIS_STILI[deger];
  const r = FIS_PX / 2 - 2;
  const cx = FIS_X0 + i * FIS_PITCH + FIS_PX / 2;
  const cy = EK_SATIR * PITCH_Y + PAD_Y + FIS_PX / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = st.taban;
  ctx.fill();
  // Kenar şeritleri
  ctx.fillStyle = st.serit;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const w = 0.22;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a - w, a + w);
    ctx.arc(cx, cy, r * 0.76, a + w, a - w, true);
    ctx.closePath();
    ctx.fill();
  }
  // İç halka ve disk
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.66, 0, Math.PI * 2);
  ctx.fillStyle = st.ic;
  ctx.fill();
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 4;
  ctx.strokeStyle = st.serit;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = st.yazi;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${deger >= 100 ? 50 : 60}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(String(deger), cx, cy + 2, r * 1.2);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.stroke();
}

/** Atlası verilen 2D bağlama çizer (ATLAS_W x ATLAS_H tuval). */
export function atlasCiz(ctx) {
  ctx.clearRect(0, 0, ATLAS_W, ATLAS_H);
  for (let ri = 0; ri < 4; ri++) {
    for (let r = 1; r <= 13; r++) kartYuzuCiz(ctx, r, ri);
  }
  kartArkasiCiz(ctx);
  FIS_CIZIM_DEGERLERI.forEach((d, i) => fisCiz(ctx, d, i));
}

let atlasTex = null;

/**
 * Paylaşılan atlas dokusu (tembel kurulur, tek kopya). document yoksa null.
 * Çağıran dispose etmemeli; tüm sayfa boyunca yaşar.
 */
export function getKartAtlasi(THREE) {
  if (atlasTex) return atlasTex;
  if (!THREE || typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx) return null;
  atlasCiz(ctx);
  atlasTex = new THREE.CanvasTexture(canvas);
  if (THREE.SRGBColorSpace) atlasTex.colorSpace = THREE.SRGBColorSpace;
  atlasTex.anisotropy = 8;
  return atlasTex;
}
