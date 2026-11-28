import * as THREE from 'three';

// Gemini sahne dokuları (Vite statik URL analizi + saf Node uyumu için sabit dizge)
const SCENE_ASSET_URLS = {
  parke: new URL('./assets/sahne/parke.webp', import.meta.url).href,
  kilim_kirmizi: new URL('./assets/sahne/kilim_kirmizi.webp', import.meta.url).href,
  kilim_lacivert: new URL('./assets/sahne/kilim_lacivert.webp', import.meta.url).href,
  cini_duvar: new URL('./assets/sahne/cini_duvar.webp', import.meta.url).href,
  cini_kusak: new URL('./assets/sahne/cini_kusak.webp', import.meta.url).href,
  masa_ahsap: new URL('./assets/sahne/masa_ahsap.webp', import.meta.url).href,
  kece_yesil: new URL('./assets/sahne/kece_yesil.webp', import.meta.url).href,
  tablo_bogaz: new URL('./assets/sahne/tablo_bogaz.webp', import.meta.url).href,
  tablo_galata: new URL('./assets/sahne/tablo_galata.webp', import.meta.url).href,
  afis_cay: new URL('./assets/sahne/afis_cay.webp', import.meta.url).href,
  tv_bekleme: new URL('./assets/sahne/tv_bekleme.webp', import.meta.url).href,
  tabela_zemin: new URL('./assets/sahne/tabela_zemin.webp', import.meta.url).href,
};

let currentAnisotropy = 4;
let currentMaxSize = 0; // 0 = orijinal boyut; orta/düşük kalitede en büyük kenar (px)

const trackedTextures = new Set();
const imageCache = new Map(); // name -> { name, url, status, img, scaled, textures, listeners }
const textureCache = new Map(); // varyant anahtarı -> THREE.Texture

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function makeFallbackCanvas(color = '#7a5236') {
  const c = makeCanvas(2, 2);
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = typeof color === 'number' ? `#${color.toString(16).padStart(6, '0')}` : color;
    g.fillRect(0, 0, 2, 2);
  }
  return c;
}

function isImageReady(img) {
  if (!img) return false;
  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) {
    return img.complete && img.naturalWidth > 0;
  }
  return true;
}

function configureTexture(tex, { wrapS, wrapT, repeatX = 1, repeatY = 1, offsetX = 0, offsetY = 0 } = {}) {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = currentAnisotropy;
  if (wrapS !== undefined) tex.wrapS = wrapS;
  if (wrapT !== undefined) tex.wrapT = wrapT;
  tex.repeat.set(repeatX, repeatY);
  tex.offset.set(offsetX, offsetY);
  trackedTextures.add(tex);
  return tex;
}

export function registerSceneTexture(tex, opts = {}) {
  return configureTexture(tex, opts);
}

// WebGL bağlamı geri yüklendiğinde önbellekteki tüm sahne dokularını yeniden yüklemeye işaretle
export function markCachedTexturesForRestore() {
  for (const tex of trackedTextures) {
    if (tex && isImageReady(tex.image)) {
      tex.needsUpdate = true;
    }
  }
}

function scaledImageFor(entry, maxSize) {
  const img = entry.img;
  if (!img) return null;
  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  if (!maxSize || (w <= maxSize && h <= maxSize) || w === 0 || h === 0) {
    return img;
  }
  let cached = entry.scaled.get(maxSize);
  if (cached) return cached;
  const scale = maxSize / Math.max(w, h);
  const tw = Math.max(1, Math.round(w * scale));
  const th = Math.max(1, Math.round(h * scale));
  const c = makeCanvas(tw, th);
  const g = c.getContext('2d');
  if (g) {
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, tw, th);
  }
  entry.scaled.set(maxSize, c);
  return c;
}

function getOrLoadImageEntry(name) {
  let entry = imageCache.get(name);
  if (entry) return entry;

  const url = SCENE_ASSET_URLS[name];
  entry = {
    name,
    url: url || null,
    status: url ? 'loading' : 'error',
    img: null,
    scaled: new Map(),
    textures: new Set(),
    listeners: new Set(),
  };
  imageCache.set(name, entry);

  if (!url || typeof Image === 'undefined') {
    entry.status = 'error';
    return entry;
  }

  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    entry.img = img;
    entry.status = 'loaded';
    const data = scaledImageFor(entry, currentMaxSize) || img;
    for (const tex of entry.textures) {
      tex.dispose(); // boyut degisti: GL deposunu yeniden ayir (texStorage2D sabit boyut)
      tex.image = data;
      tex.anisotropy = currentAnisotropy;
      tex.needsUpdate = true;
    }
    for (const fn of entry.listeners) {
      try {
        fn(img);
      } catch {
        // yükleme dinleyicisi hatası sahneyi durdurmasın
      }
    }
    entry.listeners.clear();
  };
  img.onerror = () => {
    entry.status = 'error';
    entry.listeners.clear();
    // Yedek renk/canvas dokusu olduğu gibi kalır
  };
  img.src = url;
  return entry;
}

// Kalite profiline göre anisotropy (en çok 4, düşükte 1) ve isteğe bağlı azami doku boyutu
export function setSceneTextureQuality({ anisotropy, maxSize } = {}) {
  const nextAniso =
    Number.isFinite(anisotropy) ? Math.max(1, Math.min(4, Math.floor(anisotropy))) : currentAnisotropy;
  const nextMaxSize =
    Number.isFinite(maxSize) && maxSize >= 0 ? Math.floor(maxSize) : currentMaxSize;

  const anisoChanged = nextAniso !== currentAnisotropy;
  const sizeChanged = nextMaxSize !== currentMaxSize;
  currentAnisotropy = nextAniso;
  currentMaxSize = nextMaxSize;

  if (sizeChanged) {
    for (const entry of imageCache.values()) {
      if (entry.status !== 'loaded' || !entry.img) continue;
      const data = scaledImageFor(entry, currentMaxSize) || entry.img;
      for (const tex of entry.textures) {
        if (tex.image !== data) {
          tex.dispose();
          tex.image = data;
          tex.anisotropy = currentAnisotropy;
          tex.needsUpdate = true;
        }
      }
    }
  }

  if (anisoChanged) {
    for (const tex of trackedTextures) {
      if (tex.anisotropy !== currentAnisotropy) {
        tex.anisotropy = currentAnisotropy;
        if (isImageReady(tex.image)) {
          tex.needsUpdate = true;
        }
      }
    }
  }
}

// Paylaşılan görseli tek kez yükler ve hazır olunca geri çağırma çalıştırır (CanvasTexture tabelalar için)
export function onSceneImage(name, callback) {
  if (typeof callback !== 'function') return;
  const entry = getOrLoadImageEntry(name);
  if (entry.status === 'loaded' && entry.img) {
    try {
      callback(entry.img);
    } catch {
      // yoksay
    }
  } else if (entry.status === 'loading') {
    entry.listeners.add(callback);
  }
}

// Paylaşılan önbellekli sahne dokusu: yüklenmeden önce (veya hata halinde) yedek renk/tuval görünür
export function sceneTexture(
  name,
  {
    wrapS = THREE.ClampToEdgeWrapping,
    wrapT = THREE.ClampToEdgeWrapping,
    repeatX = 1,
    repeatY = 1,
    offsetX = 0,
    offsetY = 0,
    fallbackColor = '#7a5236',
    fallbackCanvas = null,
  } = {}
) {
  const entry = getOrLoadImageEntry(name);
  const cacheKey = fallbackCanvas
    ? null
    : `${name}|${wrapS}|${wrapT}|${repeatX}|${repeatY}|${offsetX}|${offsetY}|${fallbackColor}`;

  if (cacheKey) {
    const cached = textureCache.get(cacheKey);
    if (cached) return cached;
  }

  const initialImage =
    entry.status === 'loaded' && entry.img
      ? scaledImageFor(entry, currentMaxSize) || entry.img
      : fallbackCanvas || makeFallbackCanvas(fallbackColor);

  const tex = new THREE.Texture(initialImage);
  configureTexture(tex, { wrapS, wrapT, repeatX, repeatY, offsetX, offsetY });
  tex.needsUpdate = true;

  entry.textures.add(tex);
  if (cacheKey) textureCache.set(cacheKey, tex);
  return tex;
}

// --- Mevcut prosedürel dokular (kumarhane halısı + geriye uyum) ---
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function finish(canvas, repeatX = 1, repeatY = 1) {
  const tex = new THREE.CanvasTexture(canvas);
  return configureTexture(tex, {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX,
    repeatY,
  });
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
  g.strokeStyle = '#f1dfb8';
  g.lineWidth = 3;
  g.strokeRect(30, 30, W - 60, H - 60);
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

// Çini: mavi-beyaz karo (yedek / geriye uyum)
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
