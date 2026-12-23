// Tavla önizleme (geliştirici sayfası, sunucusuz): sabit örnek görünümler, sürükle-bırak niyeti, zar animasyonu.
// Vite girişine eklenmez; `vite` dev sunucusunda /tavla-onizleme.html ile açılır.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createTavlaBoard3D } from './tavla-board3d.js';
import { createTavlaUI, TAVLA_MSG } from './tavla-ui.js';
import { gorunumuCevir, hamleNiyeti, niyetZarAdaylari, hamleOlustur, yerdenHedef } from './tavla-flow.js';

const MASA_Y = 0.88;

function bos() {
  return new Array(24).fill(0);
}
function baslangic() {
  const t = bos();
  t[23] = 2; t[12] = 5; t[7] = 3; t[5] = 5;
  t[0] = -2; t[11] = -5; t[16] = -3; t[18] = -5;
  return t;
}
function gor(ek) {
  return {
    tahta: baslangic(), bar: [0, 0], toplanan: [0, 0], sira: 'Beyaz', zarlar: null, kalan_zarlar: [],
    mac_puani: [1, 2], hedef_puan: 5, mac_kazanani: null, bitis: null, ...ek,
  };
}

const ORNEKLER = {
  'Başlangıç': () => gor({}),
  'Oyun ortası': () => {
    const t = bos();
    t[23] = 1; t[12] = 3; t[7] = 2; t[5] = 6; t[4] = 2; // Beyaz: 14 tahtada + 1 barda
    t[0] = -2; t[11] = -3; t[16] = -2; t[18] = -4; t[19] = -2; t[20] = -1; t[21] = -1; // Siyah: 15
    return gor({ tahta: t, bar: [1, 0], sira: 'Beyaz', zarlar: [6, 3], kalan_zarlar: [6, 3] });
  },
  'Toplama': () => {
    const t = bos();
    t[0] = 3; t[1] = 2; t[2] = 3; t[3] = 2; t[5] = 1; // Beyaz 11 evde, 4 toplanmış
    t[23] = -4; t[22] = -3; t[20] = -3; t[18] = -2; // Siyah 12 evde, 3 toplanmış
    return gor({ tahta: t, toplanan: [4, 3], sira: 'Beyaz', zarlar: [5, 2], kalan_zarlar: [5, 2] });
  },
  'Bitiş (Mars)': () => {
    const t = bos();
    t[18] = -6; t[20] = -5; t[12] = -4;
    return gor({ tahta: t, toplanan: [15, 0], mac_puani: [3, 2], bitis: { kazanan: 'Beyaz', puan: 2, tur: 'Mars' } });
  },
};

const kap = document.getElementById('sahne');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
kap.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b120b);
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.05, 50);
camera.position.set(0, 1.42, 0.78); // oturan oyuncu bakışı
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, MASA_Y, 0);
controls.update();

// Önizleme ışıkları (tahta modülü ışık eklemez)
scene.add(new THREE.HemisphereLight(0xffe8c8, 0x2a1a10, 0.7));
const lamba = new THREE.DirectionalLight(0xfff0d8, 2.2);
lamba.position.set(0.8, 2.6, 0.9);
lamba.castShadow = true;
lamba.shadow.mapSize.set(2048, 2048);
lamba.shadow.camera.left = -1; lamba.shadow.camera.right = 1;
lamba.shadow.camera.top = 1; lamba.shadow.camera.bottom = -1;
lamba.shadow.bias = -0.0004;
scene.add(lamba);

// Basit kahvehane masası
const masa = new THREE.Mesh(
  new THREE.BoxGeometry(1.2, 0.04, 1.0),
  new THREE.MeshStandardMaterial({ color: 0x6b4a2e, roughness: 0.6 }),
);
masa.position.set(0, MASA_Y - 0.02, 0);
masa.receiveShadow = true;
scene.add(masa);
const ayak = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, MASA_Y - 0.04, 16), masa.material);
ayak.position.set(0, (MASA_Y - 0.04) / 2, 0);
scene.add(ayak);

const board = createTavlaBoard3D({ THREE, scene, position: { x: 0, y: MASA_Y, z: 0 }, rotationY: 0 });

let gorunum = ORNEKLER['Başlangıç']();
let benim = 'Beyaz';
const logEl = document.getElementById('log');
function log(s) {
  logEl.textContent = `${s}\n${logEl.textContent}`.slice(0, 2000);
}

const ui = createTavlaUI({
  send: (msg) => {
    log(`send ${JSON.stringify(msg)}`);
    if (msg.t === TAVLA_MSG.ZAR) {
      const a = 1 + Math.floor(Math.random() * 6);
      const b = 1 + Math.floor(Math.random() * 6);
      gorunum = { ...gorunum, zarlar: [a, b], kalan_zarlar: a === b ? [a, a, a, a] : [a, b] };
      board.rollDice([a, b]);
      yenile();
    }
  },
});

function yenile() {
  board.update(gorunum, benim);
  ui.update(gorunum, benim, {
    adlar: { Beyaz: 'Miraç', Siyah: 'Rakip' },
    siraBitisMs: 1_000_045_000,
    sunucuMs: 1_000_000_000,
    oturuyor: true,
  });
}

const ornekKap = document.getElementById('ornekler');
for (const ad of Object.keys(ORNEKLER)) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = ad;
  b.addEventListener('click', () => {
    gorunum = ORNEKLER[ad]();
    yenile();
  });
  ornekKap.appendChild(b);
}
const perspKap = document.getElementById('perspektif');
for (const [ad, r] of [['Beyaz', 'Beyaz'], ['Siyah', 'Siyah'], ['İzleyici', null]]) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = ad;
  b.addEventListener('click', () => {
    benim = r;
    yenile();
  });
  perspKap.appendChild(b);
}
document.getElementById('zarDemo').addEventListener('click', () => {
  const a = 1 + Math.floor(Math.random() * 6);
  const b = 1 + Math.floor(Math.random() * 6);
  board.rollDice([a, b]);
  log(`rollDice ${a}-${b}`);
});
document.getElementById('geleDemo').addEventListener('click', () => ui.gele('Siyah'));

// Sürükle-bırak → hamle niyeti (önizlemede sunucu yok; niyet yalnız loglanır)
const raycaster = new THREE.Raycaster();
const fare = new THREE.Vector2();
function isin(e) {
  const r = renderer.domElement.getBoundingClientRect();
  fare.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(fare, camera);
  return raycaster;
}
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const pick = board.pickAt(isin(e));
  const bd = board.beginDrag(pick);
  if (bd) {
    controls.enabled = false;
    renderer.domElement.setPointerCapture(e.pointerId);
  }
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!controls.enabled) board.updateDrag(isin(e));
});
renderer.domElement.addEventListener('pointerup', async () => {
  if (controls.enabled) return;
  controls.enabled = true;
  const son = board.endDrag(true);
  if (!son) return;
  const model = gorunumuCevir(gorunum, benim);
  const args = { kaynak: son.kaynak, hedef: yerdenHedef(son.yer), kalanZarlar: model ? model.kalanZarlar : [], model };
  let hamle = hamleNiyeti(args);
  if (!hamle) {
    const adaylar = niyetZarAdaylari(args);
    if (adaylar.length > 1) {
      const z = await ui.zarSec(adaylar);
      hamle = z ? hamleOlustur(args.kaynak, args.hedef, z) : null;
    }
  }
  log(hamle ? `niyet ${JSON.stringify(hamle)}` : `niyet yok (${JSON.stringify(son)})`);
  if (hamle) ui.hamleGonder(hamle);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

yenile();
renderer.setAnimationLoop((t) => {
  board.tick(t);
  controls.update();
  renderer.render(scene, camera);
});
window.__tavla = { board, ui, THREE, camera };
