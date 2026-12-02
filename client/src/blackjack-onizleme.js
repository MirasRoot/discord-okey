// Sunucusuz Blackjack geliştirici önizlemesi: 3D yarım ay masa + blackjack-masa3d + blackjack-ui HUD.
// Güvenlik kuralı: innerHTML yok; tüm metinler textContent ile yazılır.

import * as THREE from 'three';
import { BJ_AYAR, elDegeri, sigortaMiktari } from './blackjack-flow.js';
import { ATLAS_H, ATLAS_W, atlasCiz } from './blackjack-kart.js';
import { createBlackjackTable3D, KECE_Y } from './blackjack-masa3d.js';
import { BJ_MSG, createBlackjackUI } from './blackjack-ui.js';

const BENIM_KOLTUK = 2; // Ortadaki koltuk (kavisin merkezi)
const stage = document.getElementById('stage');
const scenariosEl = document.getElementById('dev-scenarios');
const logEl = document.getElementById('dev-log');
const atlasToggleBtn = document.getElementById('atlas-toggle');
const atlasWrap = document.getElementById('atlas-preview');

// --- 1) Three.js sahnesi ve temel yarım ay masa (world.js ölçüleriyle aynı) ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b120d);

const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.05, 40);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
stage.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0xffeedd, 0.65));
const lamp = new THREE.PointLight(0xffd79e, 2.4, 8);
lamp.position.set(-0.55, 2.25, 0);
scene.add(lamp);
const fill = new THREE.DirectionalLight(0xd9e8ff, 0.45);
fill.position.set(-2.2, 2.0, 1.5);
scene.add(fill);

// Zemin + yarım ay masa dekor tabanı (düz kenar x = 0, kavis -x'e doğru, keçe üstü y = 0.855)
{
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10),
    new THREE.MeshStandardMaterial({ color: 0x2a1c14, roughness: 0.9 })
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  const half = (r, h) => new THREE.CylinderGeometry(r, r, h, 32, 1, false, Math.PI, Math.PI);
  const woodDark = new THREE.MeshStandardMaterial({ color: 0x3b2316, roughness: 0.7 });
  const woodRim = new THREE.MeshStandardMaterial({ color: 0x62261b, roughness: 0.45 });
  const felt = new THREE.MeshStandardMaterial({ color: 0x1a5640, roughness: 0.88 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.72, 1.2), woodDark);
  base.position.set(-0.35, 0.36, 0);
  scene.add(base);

  const rim = new THREE.Mesh(half(1.3, 0.1), woodRim);
  rim.position.set(0, 0.78, 0);
  scene.add(rim);

  const feltMesh = new THREE.Mesh(half(1.12, 0.03), felt);
  feltMesh.position.set(0, 0.84, 0);
  scene.add(feltMesh);

  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.1, 2.6), woodRim);
  cap.position.set(0, 0.78, 0);
  scene.add(cap);
}

const masa = createBlackjackTable3D({
  THREE,
  scene,
  position: { x: 0, y: KECE_Y, z: 0 },
  rotationY: 0,
  koltukSayisi: 5,
});

// --- 2) Basit kamera yörünge kontrolü ---
const camTarget = new THREE.Vector3(-0.52, KECE_Y + 0.02, 0);
let camYaw = Math.PI; // -x tarafından +x'e (krupiyeye) bakar
let camPitch = 0.76;
let camDist = 1.68;

function updateCamera() {
  const horiz = Math.cos(camPitch) * camDist;
  camera.position.set(
    camTarget.x + Math.cos(camYaw) * horiz,
    camTarget.y + Math.sin(camPitch) * camDist,
    camTarget.z + Math.sin(camYaw) * horiz
  );
  camera.lookAt(camTarget);
}
updateCamera();

let dragging = false;
let lastX = 0;
let lastY = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  dragging = true;
  lastX = e.clientX;
  lastY = e.clientY;
});
window.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  lastX = e.clientX;
  lastY = e.clientY;
  camYaw -= dx * 0.006;
  camPitch = Math.max(0.22, Math.min(1.38, camPitch + dy * 0.005));
  updateCamera();
});
window.addEventListener('pointerup', () => {
  dragging = false;
});
renderer.domElement.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    camDist = Math.max(0.85, Math.min(3.2, camDist + e.deltaY * 0.0014));
    updateCamera();
  },
  { passive: false }
);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- 3) Örnek görünümler ---
function elKur(kartlar, bahis, durum = 'Oynuyor', bolunmus = false) {
  const d = elDegeri(kartlar, { bolunmus });
  return { kartlar, toplam: d.toplam, yumusak: d.yumusak, durum, bahis };
}

function senaryoBahis() {
  const now = Date.now();
  return {
    asama: 'Bahis',
    sira: null,
    krupiye: { kartlar: [], toplam: null },
    koltuklar: [
      { id: 'p0', ad: 'Ali', fis: 850, bahis: 150, sigorta: null, eller: [], son_net: null },
      { id: 'p1', ad: 'Ece', fis: 950, bahis: 50, sigorta: null, eller: [], son_net: null },
      { id: 'me', ad: 'Sen', fis: 1000, bahis: 0, sigorta: null, eller: [], son_net: null },
      { id: 'p3', ad: 'Can', fis: 600, bahis: 200, sigorta: null, eller: [], son_net: null },
      null,
    ],
    kalan_kart: 294,
    ayarlar: { min_bahis: BJ_AYAR.minBahis, max_bahis: BJ_AYAR.maxBahis },
    sunucu_ms: now,
    bitis_ms: now + BJ_AYAR.bahisSureSn * 1000,
  };
}

function senaryoOyuncuSirasi() {
  const now = Date.now();
  return {
    asama: 'OyuncuSirasi',
    sira: { koltuk: BENIM_KOLTUK, el: 0 },
    krupiye: { kartlar: [{ rutbe: 10, renk: 'Maca' }, null], toplam: 10 },
    koltuklar: [
      {
        id: 'p0',
        ad: 'Ali',
        fis: 850,
        bahis: 150,
        sigorta: null,
        eller: [elKur([{ rutbe: 10, renk: 'Kupa' }, { rutbe: 9, renk: 'Sinek' }], 150, 'Durdu')],
        son_net: null,
      },
      {
        id: 'p1',
        ad: 'Ece',
        fis: 950,
        bahis: 50,
        sigorta: null,
        eller: [elKur([{ rutbe: 'A', renk: 'Karo' }, { rutbe: 'K', renk: 'Maca' }], 50, 'Blackjack')],
        son_net: null,
      },
      {
        id: 'me',
        ad: 'Sen',
        fis: 900,
        bahis: 100,
        sigorta: null,
        eller: [elKur([{ rutbe: 8, renk: 'Kupa' }, { rutbe: 8, renk: 'Maca' }], 100, 'Oynuyor')],
        son_net: null,
      },
      {
        id: 'p3',
        ad: 'Can',
        fis: 600,
        bahis: 200,
        sigorta: null,
        eller: [elKur([{ rutbe: 'A', renk: 'Sinek' }, { rutbe: 6, renk: 'Karo' }], 200, 'Oynuyor')],
        son_net: null,
      },
      null,
    ],
    kalan_kart: 282,
    ayarlar: { min_bahis: 10, max_bahis: 500 },
    sunucu_ms: now,
    bitis_ms: now + BJ_AYAR.kararSureSn * 1000,
  };
}

function senaryoBolunmus() {
  const now = Date.now();
  return {
    asama: 'OyuncuSirasi',
    sira: { koltuk: BENIM_KOLTUK, el: 1 },
    krupiye: { kartlar: [{ rutbe: 6, renk: 'Karo' }, null], toplam: 6 },
    koltuklar: [
      null,
      {
        id: 'p1',
        ad: 'Ece',
        fis: 900,
        bahis: 100,
        sigorta: null,
        eller: [elKur([{ rutbe: 10, renk: 'Maca' }, { rutbe: 8, renk: 'Kupa' }], 100, 'Durdu')],
        son_net: null,
      },
      {
        id: 'me',
        ad: 'Sen',
        fis: 800,
        bahis: 100,
        sigorta: null,
        eller: [
          elKur([{ rutbe: 8, renk: 'Kupa' }, { rutbe: 'J', renk: 'Sinek' }], 100, 'Durdu', true),
          elKur([{ rutbe: 8, renk: 'Maca' }, { rutbe: 3, renk: 'Karo' }], 100, 'Oynuyor', true),
        ],
        son_net: null,
      },
      null,
      null,
    ],
    kalan_kart: 274,
    ayarlar: { min_bahis: 10, max_bahis: 500 },
    sunucu_ms: now,
    bitis_ms: now + BJ_AYAR.kararSureSn * 1000,
  };
}

function senaryoSigorta() {
  const now = Date.now();
  return {
    asama: 'Sigorta',
    sira: null,
    krupiye: { kartlar: [{ rutbe: 'A', renk: 'Maca' }, null], toplam: 11 },
    koltuklar: [
      {
        id: 'p0',
        ad: 'Ali',
        fis: 800,
        bahis: 100,
        sigorta: 50,
        eller: [elKur([{ rutbe: 10, renk: 'Sinek' }, { rutbe: 7, renk: 'Kupa' }], 100, 'Oynuyor')],
        son_net: null,
      },
      null,
      {
        id: 'me',
        ad: 'Sen',
        fis: 900,
        bahis: 100,
        sigorta: null,
        eller: [elKur([{ rutbe: 'Q', renk: 'Karo' }, { rutbe: 9, renk: 'Kupa' }], 100, 'Oynuyor')],
        son_net: null,
      },
      null,
      null,
    ],
    kalan_kart: 268,
    ayarlar: { min_bahis: 10, max_bahis: 500 },
    sunucu_ms: now,
    bitis_ms: now + BJ_AYAR.kararSureSn * 1000,
  };
}

function senaryoKrupiye() {
  return {
    asama: 'Krupiye',
    sira: null,
    krupiye: {
      kartlar: [
        { rutbe: 10, renk: 'Maca' },
        { rutbe: 6, renk: 'Karo' },
        { rutbe: 2, renk: 'Sinek' },
      ],
      toplam: 18,
    },
    koltuklar: [
      {
        id: 'p0',
        ad: 'Ali',
        fis: 850,
        bahis: 150,
        sigorta: null,
        eller: [elKur([{ rutbe: 10, renk: 'Kupa' }, { rutbe: 9, renk: 'Sinek' }], 150, 'Durdu')],
        son_net: null,
      },
      {
        id: 'p1',
        ad: 'Ece',
        fis: 950,
        bahis: 50,
        sigorta: null,
        eller: [elKur([{ rutbe: 10, renk: 'Sinek' }, { rutbe: 6, renk: 'Kupa' }, { rutbe: 9, renk: 'Karo' }], 50, 'Patladi')],
        son_net: null,
      },
      {
        id: 'me',
        ad: 'Sen',
        fis: 900,
        bahis: 100,
        sigorta: null,
        eller: [elKur([{ rutbe: 'A', renk: 'Karo' }, { rutbe: 'Q', renk: 'Kupa' }], 100, 'Blackjack')],
        son_net: null,
      },
      {
        id: 'p3',
        ad: 'Can',
        fis: 600,
        bahis: 200,
        sigorta: null,
        eller: [elKur([{ rutbe: 9, renk: 'Maca' }, { rutbe: 9, renk: 'Karo' }], 200, 'Durdu')],
        son_net: null,
      },
      null,
    ],
    kalan_kart: 260,
    ayarlar: { min_bahis: 10, max_bahis: 500 },
  };
}

function senaryoOdeme() {
  const g = senaryoKrupiye();
  g.asama = 'Odeme';
  g.koltuklar[0].fis = 1150;
  g.koltuklar[0].son_net = 150;
  g.koltuklar[1].son_net = -50;
  g.koltuklar[2].fis = 1150;
  g.koltuklar[2].son_net = 150;
  g.koltuklar[3].fis = 800;
  g.koltuklar[3].son_net = 0;
  return g;
}

function senaryoFisBitti() {
  const now = Date.now();
  return {
    asama: 'Bahis',
    sira: null,
    krupiye: { kartlar: [], toplam: null },
    koltuklar: [
      null,
      null,
      { id: 'me', ad: 'Sen', fis: 0, bahis: 0, sigorta: null, eller: [], son_net: -200 },
      null,
      null,
    ],
    kalan_kart: 248,
    ayarlar: { min_bahis: 10, max_bahis: 500 },
    sunucu_ms: now,
    bitis_ms: now + BJ_AYAR.bahisSureSn * 1000,
  };
}

const SENARYOLAR = [
  { id: 'bahis', ad: 'Bahis', kur: senaryoBahis },
  { id: 'sira', ad: 'Sıra (Çift 8)', kur: senaryoOyuncuSirasi },
  { id: 'bol', ad: 'Bölünmüş El', kur: senaryoBolunmus },
  { id: 'sigorta', ad: 'Sigorta', kur: senaryoSigorta },
  { id: 'krupiye', ad: 'Krupiye', kur: senaryoKrupiye },
  { id: 'odeme', ad: 'Ödeme', kur: senaryoOdeme },
  { id: 'doldur', ad: 'Fiş Bitti', kur: senaryoFisBitti },
];

// --- 4) HUD + basit yerel sahte etkileşim ---
let aktifGorunum = null;
const ornekKartlar = [
  { rutbe: 5, renk: 'Sinek' },
  { rutbe: 4, renk: 'Kupa' },
  { rutbe: 'J', renk: 'Karo' },
  { rutbe: 7, renk: 'Maca' },
  { rutbe: 3, renk: 'Kupa' },
];
let ornekIdx = 0;

function sahteKart() {
  const k = ornekKartlar[ornekIdx % ornekKartlar.length];
  ornekIdx += 1;
  return { ...k };
}

function uygula(g) {
  aktifGorunum = g;
  masa.update(g, BENIM_KOLTUK);
  ui.update(g, BENIM_KOLTUK);
}

function handleMockSend(msg) {
  logEl.textContent = `Gönderildi: ${JSON.stringify(msg)}`;
  if (!aktifGorunum) return;
  const g = structuredClone(aktifGorunum);
  const k = g.koltuklar[BENIM_KOLTUK];
  if (!k) return;

  if (msg.type === BJ_MSG.bahis && g.asama === 'Bahis' && k.bahis === 0) {
    k.bahis = msg.miktar;
    k.fis = Math.max(0, k.fis - msg.miktar);
    uygula(g);
  } else if (msg.type === BJ_MSG.doldur) {
    k.fis = BJ_AYAR.baslangicFis;
    k.son_net = null;
    uygula(g);
  } else if (msg.type === BJ_MSG.sigorta && g.asama === 'Sigorta') {
    const tutar = msg.al ? sigortaMiktari(k.bahis) : 0;
    k.sigorta = tutar;
    k.fis = Math.max(0, k.fis - tutar);
    uygula(g);
  } else if (msg.type === BJ_MSG.hamle && g.asama === 'OyuncuSirasi' && g.sira?.koltuk === BENIM_KOLTUK) {
    const el = k.eller[g.sira.el];
    if (!el || el.durum !== 'Oynuyor') return;
    if (msg.hamle === 'KartCek') {
      el.kartlar.push(sahteKart());
      const d = elDegeri(el.kartlar, { bolunmus: k.eller.length > 1 });
      el.toplam = d.toplam;
      el.yumusak = d.yumusak;
      if (d.patladi) el.durum = 'Patladi';
      else if (d.toplam === 21) el.durum = 'Durdu';
    } else if (msg.hamle === 'Dur') {
      el.durum = 'Durdu';
    } else if (msg.hamle === 'IkiyeKatla' && k.fis >= el.bahis) {
      k.fis -= el.bahis;
      el.bahis *= 2;
      el.kartlar.push(sahteKart());
      const d = elDegeri(el.kartlar, { bolunmus: k.eller.length > 1 });
      el.toplam = d.toplam;
      el.yumusak = d.yumusak;
      el.durum = d.patladi ? 'Patladi' : 'IkiyeKatladi';
    } else if (msg.hamle === 'Bol' && k.eller.length === 1 && el.kartlar.length === 2 && k.fis >= el.bahis) {
      k.fis -= el.bahis;
      const [c0, c1] = el.kartlar;
      k.eller = [
        elKur([c0, sahteKart()], el.bahis, 'Oynuyor', true),
        elKur([c1, sahteKart()], el.bahis, 'Oynuyor', true),
      ];
      g.sira = { koltuk: BENIM_KOLTUK, el: 0 };
    }
    uygula(g);
  }
}

const ui = createBlackjackUI({ send: handleMockSend });

const btnMap = new Map();
function secSenaryo(id) {
  const s = SENARYOLAR.find((x) => x.id === id) || SENARYOLAR[0];
  for (const [k, btn] of btnMap) btn.classList.toggle('active', k === s.id);
  logEl.textContent = `Senaryo: ${s.ad}`;
  uygula(s.kur());
}

for (const s of SENARYOLAR) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dev-btn';
  btn.textContent = s.ad;
  btn.addEventListener('click', () => secSenaryo(s.id));
  btnMap.set(s.id, btn);
  scenariosEl.appendChild(btn);
}

// --- 5) Kart atlası inceleme tuvali ---
let atlasBuilt = false;
atlasToggleBtn.addEventListener('click', () => {
  const willShow = atlasWrap.classList.contains('hidden');
  if (willShow && !atlasBuilt) {
    const c = document.createElement('canvas');
    c.width = ATLAS_W;
    c.height = ATLAS_H;
    const ctx = c.getContext('2d');
    if (ctx) atlasCiz(ctx);
    atlasWrap.appendChild(c);
    atlasBuilt = true;
  }
  atlasWrap.classList.toggle('hidden', !willShow);
  atlasToggleBtn.textContent = willShow ? 'Kart Atlasını Gizle' : 'Kart Atlasını Göster';
});

// İlk tick'i zamanlayıp ilk senaryoyu aç
masa.tick(performance.now());
secSenaryo('sira');

function animate(now) {
  requestAnimationFrame(animate);
  masa.tick(now);
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);
