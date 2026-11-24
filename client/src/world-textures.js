import * as THREE from 'three';

// Küçük prosedürel dokular (harici asset yok). Tohumlu rastgele: her açılışta aynı görünüm.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finish(canvas, repeatX = 1, repeatY = 1) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  return tex;
}

// Ahşap parke: 8 sıra kayan uçlu tahta, ton farkı + derz + damar
export function plankTexture(repeatX, repeatY, seed = 7) {
  const S = 256;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  const r = rng(seed);
  const rows = 8;
  const rowH = S / rows;
  for (let row = 0; row < rows; row++) {
    let x = -r() * 120;
    while (x < S) {
      const len = 90 + r() * 80;
      const l = 0.82 + r() * 0.3;
      g.fillStyle = `rgb(${Math.round(150 * l)},${Math.round(100 * l)},${Math.round(62 * l)})`;
      g.fillRect(x, row * rowH, len, rowH);
      // damar çizgileri
      g.strokeStyle = 'rgba(60,35,18,0.18)';
      g.lineWidth = 1;
      for (let k = 0; k < 3; k++) {
        const y = row * rowH + 4 + r() * (rowH - 8);
        g.beginPath();
        g.moveTo(x, y);
        g.bezierCurveTo(x + len * 0.3, y + 2, x + len * 0.6, y - 2, x + len, y + 1);
        g.stroke();
      }
      g.fillStyle = 'rgba(30,16,8,0.55)';
      g.fillRect(x, row * rowH, 2, rowH);
      x += len;
    }
    g.fillStyle = 'rgba(30,16,8,0.6)';
    g.fillRect(0, row * rowH, S, 2);
  }
  return finish(c, repeatX, repeatY);
}

// Kumarhane halısı: koyu bordo zemin, altın baklava ızgarası
export function carpetTexture(repeatX, repeatY) {
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.fillStyle = '#4a1016';
  g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(214,170,80,0.55)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(S / 2, 0);
  g.lineTo(S, S / 2);
  g.lineTo(S / 2, S);
  g.lineTo(0, S / 2);
  g.closePath();
  g.stroke();
  g.fillStyle = 'rgba(214,170,80,0.7)';
  g.beginPath();
  g.arc(S / 2, S / 2, 6, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(20,40,60,0.6)';
  for (const [x, y] of [
    [0, 0],
    [S, 0],
    [0, S],
    [S, S],
  ]) {
    g.beginPath();
    g.arc(x, y, 10, 0, Math.PI * 2);
    g.fill();
  }
  return finish(c, repeatX, repeatY);
}

// Kilim: bordür + ortada baklava göbekler (Anadolu motifi esintisi)
export function kilimTexture() {
  const W = 256;
  const H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#9e2f25';
  g.fillRect(0, 0, W, H);
  // dış bordür
  g.fillStyle = '#1f2f4a';
  g.fillRect(0, 0, W, 22);
  g.fillRect(0, H - 22, W, 22);
  g.fillRect(0, 0, 22, H);
  g.fillRect(W - 22, 0, 22, H);
  g.fillStyle = '#e2b25a';
  for (let i = 0; i < W; i += 16) {
    for (const y of [11, H - 11]) {
      g.beginPath();
      g.moveTo(i, y);
      g.lineTo(i + 8, y - 6);
      g.lineTo(i + 16, y);
      g.lineTo(i + 8, y + 6);
      g.fill();
    }
  }
  for (let i = 0; i < H; i += 16) {
    for (const x of [11, W - 11]) {
      g.beginPath();
      g.moveTo(x, i);
      g.lineTo(x - 6, i + 8);
      g.lineTo(x, i + 16);
      g.lineTo(x + 6, i + 8);
      g.fill();
    }
  }
  // iç çizgi
  g.strokeStyle = '#f1dfb8';
  g.lineWidth = 3;
  g.strokeRect(30, 30, W - 60, H - 60);
  // göbekler
  const centers = [
    [W / 2, H / 2, 56],
    [W / 2, 70, 26],
    [W / 2, H - 70, 26],
  ];
  for (const [cx, cy, s] of centers) {
    g.fillStyle = '#1f2f4a';
    g.beginPath();
    g.moveTo(cx, cy - s);
    g.lineTo(cx + s, cy);
    g.lineTo(cx, cy + s);
    g.lineTo(cx - s, cy);
    g.fill();
    g.fillStyle = '#e2b25a';
    const t = s * 0.55;
    g.beginPath();
    g.moveTo(cx, cy - t);
    g.lineTo(cx + t, cy);
    g.lineTo(cx, cy + t);
    g.lineTo(cx - t, cy);
    g.fill();
    g.fillStyle = '#9e2f25';
    const u = s * 0.22;
    g.fillRect(cx - u / 2, cy - u / 2, u, u);
  }
  const tex = finish(c, 1, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// Çini: mavi-beyaz karo (çay ocağı tezgâh arkası)
export function ciniTexture(repeatX, repeatY) {
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.fillStyle = '#eef1f2';
  g.fillRect(0, 0, S, S);
  g.strokeStyle = '#1d5d8f';
  g.fillStyle = '#2a76b0';
  g.lineWidth = 4;
  g.strokeRect(2, 2, S - 4, S - 4);
  // dört yapraklı lale/çiçek
  for (let k = 0; k < 4; k++) {
    g.save();
    g.translate(S / 2, S / 2);
    g.rotate((k * Math.PI) / 2);
    g.beginPath();
    g.ellipse(0, -24, 10, 22, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  g.fillStyle = '#c0392b';
  g.beginPath();
  g.arc(S / 2, S / 2, 9, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#1d5d8f';
  for (const [x, y] of [
    [0, 0],
    [S, 0],
    [0, S],
    [S, S],
  ]) {
    g.beginPath();
    g.arc(x, y, 16, 0, Math.PI * 2);
    g.fill();
  }
  return finish(c, repeatX, repeatY);
}
