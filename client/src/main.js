import * as THREE from 'three';
import { createAdminPanel } from './admin.js';
import { createAvatar } from './avatar.js';
import { handleBlackjackServerMsg, wrapBlackjackSend } from './blackjack-flow.js';
import { createBlackjackTable3D } from './blackjack-masa3d.js';
import { createBlackjackUI } from './blackjack-ui.js';
import { createCameraControls } from './camera-controls.js';
import {
  BLACKJACK_SEAT_SPOTS,
  GAME_ZONES,
  INTERACT,
  LOUNGE_SEATS,
  MAP_LIMIT_X,
  MAP_LIMIT_Z,
  OKEY_TABLE,
  OKEY_TABLES,
  TAVLA_TABLE_Y,
  TAVLA_TABLES,
} from './constants.js';
import { bootDiscord, isInDiscord, onParticipantsUpdate } from './discord.js';
import { createTargetHighlight, pickCrosshairTarget, pickProximitySeat } from './hedef.js';
import {
  CAM_LINTEL_MAX_Y,
  clampCameraXZToRoom,
  constrainCameraToRoom,
} from './kamera-kisit.js';
import { createEfektler } from './efektler.js';
import { createIkram } from './ikram.js';
import { createRemoteInterp, lerpAngle } from './interp.js';
import { createNetClient } from './net.js';
import {
  createOkeyTable3D,
  markCachedTexturesForRestore as markOkeyTableTexturesForRestore,
} from './okey-table3d.js';
import {
  SEATED_CAM_FOV,
  TABLE_Y,
  getSeatedCameraPose,
  getYanciCameraPose,
  markCachedTexturesForRestore as markOkeyTileTexturesForRestore,
} from './okey-tiles.js';
import { createOkeyUI } from './okey-ui.js';
import { adjustTableNameplates } from './okey-hud.js';
import { installAudioUnlock } from './audio-engine.js';
import { playIntro } from './intro.js';
import { isSoundMuted, setSoundMuted } from './okey-sound.js';
import { createSettingsPanel, settings } from './settings.js';
import { createTavlaBoard3D } from './tavla-board3d.js';
import {
  BEYAZ as TAVLA_BEYAZ,
  SIYAH as TAVLA_SIYAH,
  gorunumuCevir as tavlaGorunumuCevir,
  hamleNiyeti as tavlaHamleNiyeti,
  hamleOlustur as tavlaHamleOlustur,
  niyetZarAdaylari as tavlaNiyetZarAdaylari,
  yerdenHedef as tavlaYerdenHedef,
} from './tavla-flow.js';
import { createTavlaUI, TAVLA_MSG } from './tavla-ui.js';
import { createTeaFlightManager } from './tea.js';
import { createTvController, isPlayerOnTvSofa, TV_SCREEN_TARGET } from './tv.js';
import { createUI } from './ui.js';
import { createPerfAndQuality } from './perf.js';
import { buildWorld, isLowEnd, resolvePlayerCollisions } from './world.js';
import { markCachedTexturesForRestore as markWorldTexturesForRestore } from './world-textures.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

// --- Sahne ve Renderer (Discord girişinden bağımsız ve önce kurulur) ---
const container = document.getElementById('app');
const WEBGL_RELOAD_STORAGE_KEY = 'kahvehane_webgl_reloaded';
const WEBGL_RESTORE_WAIT_MS = 5000;

function getViewportSize() {
  const rawW = window.innerWidth || (container ? container.clientWidth : 0) || 0;
  const rawH = window.innerHeight || (container ? container.clientHeight : 0) || 0;
  return {
    width: Math.max(1, Math.floor(rawW)),
    height: Math.max(1, Math.floor(rawH)),
  };
}

function initSceneWithRetry() {
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let createdScene = null;
    let createdRenderer = null;
    let createdPerf = null;
    let createdTargetHighlight = null;
    const createdPerfPanels = [];
    try {
      const scene = new THREE.Scene();
      createdScene = scene;
      const { width, height } = getViewportSize();
      const camera = new THREE.PerspectiveCamera(55, width / height, 0.1, 120);
      const rendererOpts =
        attempt === 1
          ? { antialias: true, powerPreference: 'high-performance' }
          : { antialias: false, powerPreference: 'default' };
      const renderer = new THREE.WebGLRenderer(rendererOpts);
      createdRenderer = renderer;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(width, height);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      if (container) {
        container.replaceChildren(renderer.domElement);
      }

      const world = buildWorld(scene);
      const prevBodyChildren =
        typeof document !== 'undefined' && document.body ? new Set(document.body.children) : null;
      // Kalite profili (DPR, gölge türü, ışık sayısı) + ?perf=1 / F3 ölçüm katmanı
      const perf = createPerfAndQuality({
        renderer,
        scene,
        camera,
        world,
        isLowEnd: isLowEnd(),
        initialQuality: settings.getKey('kalite'),
        initialPerfVisible: settings.getKey('perfKatmani'),
      });
      createdPerf = perf;
      if (prevBodyChildren && document.body) {
        for (let ci = 0; ci < document.body.children.length; ci += 1) {
          const el = document.body.children[ci];
          if (!prevBodyChildren.has(el) && el.id !== 'perf-sw-tip') {
            createdPerfPanels.push(el);
          }
        }
      }
      // perf kurulumu 0x0 iframe boyutunda setSize(0,0) yaptıysa güvenli boyuta sabitle
      renderer.setSize(width, height);
      const teaFlights = createTeaFlightManager(scene, (x, z) => efektler.teaArrived(x, z));
      const targetHighlight = createTargetHighlight(scene);
      createdTargetHighlight = targetHighlight;

      return {
        scene,
        camera,
        renderer,
        world,
        perf,
        teaFlights,
        targetHighlight,
        lastViewportW: width,
        lastViewportH: height,
      };
    } catch (err) {
      lastErr = err;
      console.error(`3D sahne kurulumu başarısız (deneme ${attempt}/2):`, err);
      try {
        createdTargetHighlight?.dispose?.();
      } catch {
        // Temizleme hatasını yok say
      }
      try {
        createdPerf?.setPerfVisible?.(false);
      } catch {
        // Temizleme hatasını yok say
      }
      for (let i = 0; i < createdPerfPanels.length; i += 1) {
        try {
          if (createdPerfPanels[i] && createdPerfPanels[i].parentNode) {
            createdPerfPanels[i].parentNode.removeChild(createdPerfPanels[i]);
          }
        } catch {
          // Temizleme hatasını yok say
        }
      }
      try {
        createdScene?.clear?.();
      } catch {
        // Temizleme hatasını yok say
      }
      if (createdRenderer) {
        try {
          if (createdRenderer.domElement && createdRenderer.domElement.parentNode) {
            createdRenderer.domElement.parentNode.removeChild(createdRenderer.domElement);
          }
          createdRenderer.dispose();
        } catch {
          // Temizleme hatasını yok say
        }
      }
    }
  }
  throw lastErr;
}

const sceneBoot = initSceneWithRetry();
const { scene, camera, renderer, world, perf, teaFlights, targetHighlight } = sceneBoot;
let efektlerHataLog = false;
const efektler = createEfektler(); // yumruk/çay/sandalye sesleri (efektler.js)
let lastViewportW = sceneBoot.lastViewportW;
let lastViewportH = sceneBoot.lastViewportH;
let webglContextLost = false;
let webglRestoreTimer = null;

installAudioUnlock();

function syncRendererViewport(force = false) {
  const vp = getViewportSize();
  const canvasEmpty =
    !renderer.domElement || renderer.domElement.width === 0 || renderer.domElement.height === 0;
  if (!force && !canvasEmpty && vp.width === lastViewportW && vp.height === lastViewportH) {
    return;
  }
  lastViewportW = vp.width;
  lastViewportH = vp.height;
  camera.aspect = vp.width / vp.height;
  camera.updateProjectionMatrix();
  renderer.setSize(vp.width, vp.height);
}

function tryAutoReloadForWebGL() {
  try {
    if (sessionStorage.getItem(WEBGL_RELOAD_STORAGE_KEY) === '1') {
      return false;
    }
    sessionStorage.setItem(WEBGL_RELOAD_STORAGE_KEY, '1');
  } catch {
    // sessionStorage erişilemezse yenileme döngüsü riskine karşı sayfa yenileme yapma
    return false;
  }
  window.location.reload();
  return true;
}

function refreshSceneAfterContextRestore() {
  const texKeys = [
    'map',
    'alphaMap',
    'aoMap',
    'bumpMap',
    'clearcoatMap',
    'clearcoatNormalMap',
    'clearcoatRoughnessMap',
    'displacementMap',
    'emissiveMap',
    'envMap',
    'lightMap',
    'metalnessMap',
    'normalMap',
    'roughnessMap',
    'specularMap',
  ];
  if (scene.background && scene.background.isTexture) {
    scene.background.needsUpdate = true;
  }
  if (scene.environment && scene.environment.isTexture) {
    scene.environment.needsUpdate = true;
  }
  scene.traverse((obj) => {
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (let i = 0; i < mats.length; i++) {
      const mat = mats[i];
      if (!mat) continue;
      for (let k = 0; k < texKeys.length; k++) {
        const tex = mat[texKeys[k]];
        if (tex) tex.needsUpdate = true;
      }
      mat.needsUpdate = true;
    }
  });
  markWorldTexturesForRestore();
  markOkeyTileTexturesForRestore();
  markOkeyTableTexturesForRestore();
  if (typeof renderer.resetState === 'function') {
    renderer.resetState();
  }
  if (renderer.shadowMap) {
    renderer.shadowMap.needsUpdate = true;
  }
  syncRendererViewport(true);
}

renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  webglContextLost = true;
  console.warn('WebGL bağlamı kaybedildi.');
  if (webglRestoreTimer === null) {
    webglRestoreTimer = setTimeout(() => {
      webglRestoreTimer = null;
      if (webglContextLost) {
        tryAutoReloadForWebGL();
      }
    }, WEBGL_RESTORE_WAIT_MS);
  }
});

renderer.domElement.addEventListener('webglcontextrestored', () => {
  if (webglRestoreTimer !== null) {
    clearTimeout(webglRestoreTimer);
    webglRestoreTimer = null;
  }
  console.warn('WebGL bağlamı geri yüklendi.');
  refreshSceneAfterContextRestore();
  webglContextLost = false;
});

// --- Oyun Durumu ---
const players = new Map(); // id -> oyuncu kaydı
const tableSeatsOccupied = OKEY_TABLES.map(() => [null, null, null, null]);
const tableYanciOccupied = OKEY_TABLES.map(() => null); // masa başına en fazla 1 yancı: { id, seat, name } | null
// Salon oturma yerleri (okey dışı): dizin -> oyuncu id
const loungeOccupied = LOUNGE_SEATS.map(() => null);
// Blackjack tabureleri (0..4): dizin -> oyuncu id
const blackjackOccupied = BLACKJACK_SEAT_SPOTS.map(() => null);
// El ortasında kalktığı için el bitene kadar boşalmayan blackjack koltukları (`ayrildi: true`)
const blackjackLeaving = BLACKJACK_SEAT_SPOTS.map(() => false);
// world-salon.js blackjack masası: flatX = zn.x - zn.halfW + 0.3 (-19.5), z = zn.z (1.5), feltTop = 0.85
const BJ_TABLE_FLAT_X = GAME_ZONES.blackjack.x - GAME_ZONES.blackjack.halfW + 0.3;
const BJ_TABLE_Z = GAME_ZONES.blackjack.z;
const BJ_TABLE_TOP_Y = 0.855;
const tavlaSeatsOccupied = TAVLA_TABLES.map(() => [null, null]);
const tavlaStates = TAVLA_TABLES.map(() => ({
  gorunum: null,
  acilis: null,
  benimRengim: null,
  oyuncular: [null, null],
  hazir: [false, false],
  dusmus: [false, false],
  siraBitisMs: null,
  sunucuMs: null,
}));
const seenIds = new Set();

function baslangicTavlaGorunumu() {
  const t = new Array(24).fill(0);
  t[23] = 2;
  t[12] = 5;
  t[7] = 3;
  t[5] = 5;
  t[0] = -2;
  t[11] = -5;
  t[16] = -3;
  t[18] = -5;
  return {
    tahta: t,
    bar: [0, 0],
    toplanan: [0, 0],
    sira: TAVLA_BEYAZ,
    zarlar: null,
    kalan_zarlar: [],
    mac_puani: [0, 0],
    hedef_puan: null,
    mac_kazanani: null,
    bitis: null,
  };
}

function getTavlaSeatedCameraPose(tableId, seatIndex, outPos, outLookAt, aspect) {
  const tbl = TAVLA_TABLES[tableId] || TAVLA_TABLES[0];
  const k = clamp(0.96 / Math.max(0.65, aspect || 1.6), 1.0, 1.55);
  const lx = 0.03;
  const ly = 0.58 * k;
  const lz = 0.74 * k;
  const yBase = tbl.y ?? TAVLA_TABLE_Y;
  if (seatIndex === 1) {
    outPos.set(tbl.x + lz, yBase + ly, tbl.z - lx);
    outLookAt.set(tbl.x + 0.01, yBase, tbl.z - lx);
  } else {
    outPos.set(tbl.x - lz, yBase + ly, tbl.z + lx);
    outLookAt.set(tbl.x - 0.01, yBase, tbl.z + lx);
  }
}

const MOVE_SEND_INTERVAL_MS = 40; // 25 Hz birikimli konum gönderimi (30/sn sınırında ikram/okey/ping için pay bırakır)
const MOVE_CATCHUP_MAX_MS = 120; // Uzun kare gecikmesinde birikimli zamanlamayı şimdiki zamana sıfırla
const MOVE_STOP_CONFIRM_MS = 250; // Durduktan ~250 ms sonra son konumu bir kez daha doğrula
const MOVE_IDLE_HEARTBEAT_MS = 1000; // Duruyorken ~1 sn'de bir konum tazele (hız kırpması/limit sapmasını düzeltir)
const BG_FRAME_GAP_MS = 300; // arka plandan dönünce uzak oyuncu tamponlarını snap et
const LOCAL_TEA_DEDUP_MS = 2500;
const PING_INTERVAL_OPEN_MS = 2000;
const PING_INTERVAL_IDLE_MS = 5000;
const PING_TIMEOUT_MS = 5000;

let myId = null;
let joined = false;
let seatedCount = 0;
let isAdmin = false;
let adminBlockedIds = [];

let lastPunchSentAt = 0;
let lastMoveSentAt = -Infinity;
let lastMovePacketAt = -Infinity;
let lastSentMoveX = null;
let lastSentMoveZ = null;
let lastSentMoveRy = null;
let lastSentMoveAnim = null;
let wasMoving = false;
let stopConfirmAt = null;

const pendingLocalTeas = [];

let pingSeq = 0;
let pendingPingId = null;
let pendingPingSentAt = 0;
let lastPingSentAt = -Infinity;
let currentPingMs = null;

function resetLastSentMove() {
  lastSentMoveX = null;
  lastSentMoveZ = null;
  lastSentMoveRy = null;
  lastSentMoveAnim = null;
  lastMovePacketAt = -Infinity;
  wasMoving = false;
  stopConfirmAt = null;
}

function prunePendingLocalTeas(now) {
  for (let i = pendingLocalTeas.length - 1; i >= 0; i--) {
    if (now - pendingLocalTeas[i].sentAt > LOCAL_TEA_DEDUP_MS) {
      pendingLocalTeas.splice(i, 1);
    }
  }
}

function recordLocalTeaFlight(targetId, now) {
  prunePendingLocalTeas(now);
  pendingLocalTeas.push({ targetId, sentAt: now });
}

function consumeLocalTeaFlight(targetId, now) {
  prunePendingLocalTeas(now);
  for (let i = 0; i < pendingLocalTeas.length; i++) {
    if (pendingLocalTeas[i].targetId === targetId) {
      pendingLocalTeas.splice(i, 1);
      return true;
    }
  }
  return false;
}

function snapAllRemotePlayers(now = performance.now()) {
  for (const p of players.values()) {
    if (p.id === myId || !p.interp) continue;
    const snapped = p.interp.snapToLatest(now);
    if (snapped) {
      p.x = snapped.x;
      p.z = snapped.z;
      p.ry = snapped.ry;
      p.anim = snapped.anim;
      p.speed = 0;
    }
  }
}

function sendPingNow(now = performance.now()) {
  if (!joined || !myId) return;
  if (pendingPingId !== null) return;
  if (now - lastPingSentAt < 600) return;
  pingSeq = (pingSeq + 1) >>> 0;
  if (pingSeq === 0) pingSeq = 1;
  pendingPingId = pingSeq;
  pendingPingSentAt = now;
  lastPingSentAt = now;
  net.send({ t: 'ping', id: pingSeq });
}

function updatePingLoop(now) {
  if (!joined || !myId || document.visibilityState !== 'visible') return;
  if (pendingPingId !== null && now - pendingPingSentAt > PING_TIMEOUT_MS) {
    pendingPingId = null;
  }
  const interval =
    settingsPanel && settingsPanel.isOpen() ? PING_INTERVAL_OPEN_MS : PING_INTERVAL_IDLE_MS;
  if (pendingPingId === null && now - lastPingSentAt >= interval) {
    sendPingNow(now);
  }
}

// Mevcut crosshair etkileşim hedefi (ayaktayken her karede güncellenir)
let aimedTarget = null;
const aimRayDir = new THREE.Vector3();

// Ayaktaki WASD kontrol ipucu yalnız bir kez gösterilir
const STANDING_HINT_STORAGE_KEY = 'kahvehane.kontrolIpucu';
let standingHintDone = false;
try {
  standingHintDone = localStorage.getItem(STANDING_HINT_STORAGE_KEY) === '1';
} catch {
  standingHintDone = false;
}
let standingHintJoinedAt = null;
let standingWalkAccumSec = 0;

function markStandingHintDone() {
  if (standingHintDone) return;
  standingHintDone = true;
  try {
    localStorage.setItem(STANDING_HINT_STORAGE_KEY, '1');
  } catch {
    // Depolama yazılamazsa yok say
  }
}

// --- Kamera ve Giriş Kontrolleri ---
const inDiscord = isInDiscord();
const keys = new Set();

let camYaw = 0;
let camPitch = 0.48;
let camDistance = 8.4;
let activeCamDist = 8.4;

// Her karede yeni Vector3 üretmemek için önceden ayrılmış vektörler
const camTarget = new THREE.Vector3(OKEY_TABLE.x, 1.1, OKEY_TABLE.z);
const camOrigin = new THREE.Vector3();
const shoulderOrigin = new THREE.Vector3();
const altCamPos = new THREE.Vector3();
const desiredLookAt = new THREE.Vector3();
const desiredCamPos = new THREE.Vector3();
const seatedCamPos = new THREE.Vector3();
const seatedLookAt = new THREE.Vector3();
const camForward = new THREE.Vector3();
const camRight = new THREE.Vector3();
const camUp = new THREE.Vector3(0, 1, 0);

let parallaxX = 0;
let parallaxY = 0;

// Oturmuşken tekerlek yakınlaştırması: 0 = varsayılan kadraj, 1 = en yakın. İmlecin masada gösterdiği
// noktaya doğru yaklaşır; koltuktan kalkınca sıfırlanır.
let seatZoom = 0;
let seatZoomTarget = 0;
let seatZoomKey = '';
const seatZoomFocus = new THREE.Vector3();
const seatZoomPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TABLE_Y);
const seatZoomRay = new THREE.Raycaster();
const seatZoomNdc = new THREE.Vector2();
const seatZoomHit = new THREE.Vector3();
const SEAT_ZOOM_MOVE = 0.5; // en yakında kameranın odak noktasına kat ettiği oran
const SEAT_ZOOM_LOOK = 0.75; // en yakında bakış noktasının odağa kayma oranı

let tables3d = [];
let bjTable3D = null;
let bjHudVisible = false;
let tavlaBoards = [];
let tavlaUI = null;
let tavlaDragActive = false;
let tavlaDragTableId = null;
let tavlaDragPointerId = null;
const tavlaRaycaster = new THREE.Raycaster();
const tavlaMouse = new THREE.Vector2();
let adminPanel = null;
let settingsPanel = null;
let ikram = null;
let tvController = null;

const POINTER_UNLOCK_ESC_GUARD_MS = 50;
let wasPointerLocked = document.pointerLockElement === renderer.domElement;
let ignoreNextPointerUnlock = false;
let settingsOpenedByUnlockAt = -Infinity;

function isPlayerStanding(me) {
  return Boolean(
    joined &&
      me &&
      me.seat === null &&
      me.salon === null &&
      me.yanci === null &&
      me.blackjack === null &&
      me.tavlaSeat === null &&
      !okeyUI.isSpectating()
  );
}

function syncCameraSuspension() {
  const uiOpen = Boolean(
    (settingsPanel && settingsPanel.isOpen()) ||
      (ikram && ikram.isOpen()) ||
      (tvController && tvController.isOpen())
  );
  if (uiOpen && document.pointerLockElement === renderer.domElement) {
    ignoreNextPointerUnlock = true;
  }
  cameraControls.setSuspended(uiOpen);
}

const cameraControls = createCameraControls({
  domElement: renderer.domElement,
  inDiscord,
  onLook(dYaw, dPitch) {
    camYaw -= dYaw;
    camPitch = clamp(camPitch + dPitch, 0.15, 1.45);
  },
  getSensitivity: () => settings.getKey('fareHassasiyeti'),
  onParallax(px, py) {
    parallaxX = px;
    parallaxY = py;
  },
});

// Tek ESC: fare kilidi kullanıcı tarafından (ESC) bırakıldığında ayarlar panelini otomatik aç.
// Kodun kendisi kilidi bıraktığında (oturma, menü açma) veya pencere odak kaybettiğinde açılmaz.
document.addEventListener('pointerlockchange', () => {
  const nowLocked = document.pointerLockElement === renderer.domElement;
  const unlockedByTransition = wasPointerLocked && !nowLocked;
  wasPointerLocked = nowLocked;

  if (nowLocked) {
    ignoreNextPointerUnlock = false;
    return;
  }

  if (!unlockedByTransition) return;

  if (ignoreNextPointerUnlock) {
    ignoreNextPointerUnlock = false;
    return;
  }

  const me = myId ? players.get(myId) : null;
  const uiOpen = Boolean(
    (settingsPanel && settingsPanel.isOpen()) ||
      (ikram && ikram.isOpen()) ||
      (tvController && tvController.isOpen()) ||
      okeyUI.hasOpenModal() ||
      blackjackUI.isRulesOpen() ||
      (tavlaUI && tavlaUI.isRulesPanelOpen())
  );
  const windowActive =
    document.visibilityState === 'visible' &&
    (typeof document.hasFocus !== 'function' || document.hasFocus());

  if (windowActive && !uiOpen && isPlayerStanding(me) && settingsPanel) {
    settingsOpenedByUnlockAt = performance.now();
    settingsPanel.open();
  }
});

renderer.domElement.addEventListener(
  'wheel',
  (e) => {
    const me = myId ? players.get(myId) : null;
    if (me && (me.seat !== null || me.yanci !== null)) {
      e.preventDefault();
      const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      const prevTarget = seatZoomTarget;
      seatZoomTarget = clamp(seatZoomTarget - step * 0.0011, 0, 1);
      if (seatZoomTarget > prevTarget) {
        // Yakınlaşırken odak imlecin masa düzlemindeki noktası (masa sınırına kırpılır)
        const rect = renderer.domElement.getBoundingClientRect();
        seatZoomNdc.set(
          ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
          -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
        );
        seatZoomRay.setFromCamera(seatZoomNdc, camera);
        const tblId = me.seat !== null ? me.tableId : me.yanciTableId;
        const tbl = OKEY_TABLES[tblId ?? 0] || OKEY_TABLE;
        if (seatZoomRay.ray.intersectPlane(seatZoomPlane, seatZoomHit)) {
          const lim = Math.min(tbl.width, tbl.depth) * 0.5 - 0.1;
          seatZoomHit.x = clamp(seatZoomHit.x, tbl.x - lim, tbl.x + lim);
          seatZoomHit.z = clamp(seatZoomHit.z, tbl.z - lim, tbl.z + lim);
        } else {
          seatZoomHit.set(tbl.x, TABLE_Y, tbl.z);
        }
        // İlk tıkta odağa atla, sonrakilerde yumuşakça kaydır
        if (prevTarget <= 0.001) seatZoomFocus.copy(seatZoomHit);
        else seatZoomFocus.lerp(seatZoomHit, 0.35);
      }
      return;
    }
    if (
      me &&
      (me.salon !== null || me.blackjack !== null || me.tavlaSeat !== null || okeyUI.isSpectating())
    ) {
      return;
    }
    e.preventDefault();
    camDistance = clamp(camDistance + e.deltaY * 0.005, 4.5, 14.0);
  },
  { passive: false }
);

window.addEventListener('resize', () => {
  syncRendererViewport();
});

window.addEventListener('blur', () => {
  keys.clear();
  for (let i = 0; i < tables3d.length; i++) tables3d[i].cancelDrag();
  cancelTavlaDrag();
});

function extractSeatInfo(sp) {
  if (sp && sp.koltuk && Number.isInteger(sp.koltuk.masa) && Number.isInteger(sp.koltuk.koltuk)) {
    const m = sp.koltuk.masa;
    const s = sp.koltuk.koltuk;
    if (m >= 0 && m < OKEY_TABLES.length && s >= 0 && s < 4) {
      return { tableId: m, seat: s };
    }
  }
  if (sp && Number.isInteger(sp.seat) && sp.seat >= 0 && sp.seat < 4) {
    const m = Number.isInteger(sp.masa) && sp.masa >= 0 && sp.masa < OKEY_TABLES.length ? sp.masa : 0;
    return { tableId: m, seat: sp.seat };
  }
  return { tableId: null, seat: null };
}

function extractSalon(sp) {
  return sp && Number.isInteger(sp.salon) && sp.salon >= 0 && sp.salon < LOUNGE_SEATS.length ? sp.salon : null;
}

function extractYanciInfo(sp) {
  if (sp && sp.yanci && Number.isInteger(sp.yanci.masa) && Number.isInteger(sp.yanci.koltuk)) {
    const m = sp.yanci.masa;
    const s = sp.yanci.koltuk;
    if (m >= 0 && m < OKEY_TABLES.length && s >= 0 && s < 4) {
      return { tableId: m, seat: s };
    }
  }
  return { tableId: null, seat: null };
}

function extractBlackjack(sp) {
  if (
    sp &&
    sp.blackjack &&
    Number.isInteger(sp.blackjack.koltuk) &&
    sp.blackjack.koltuk >= 0 &&
    sp.blackjack.koltuk < BLACKJACK_SEAT_SPOTS.length
  ) {
    return sp.blackjack.koltuk;
  }
  return null;
}

function extractTavlaInfo(sp) {
  if (sp && sp.tavla && Number.isInteger(sp.tavla.masa) && Number.isInteger(sp.tavla.koltuk)) {
    const m = sp.tavla.masa;
    const k = sp.tavla.koltuk;
    if (m >= 0 && m < TAVLA_TABLES.length && k >= 0 && k < 2) {
      return { tableId: m, seat: k };
    }
  }
  return { tableId: null, seat: null };
}

function getPlayerTableId(p) {
  if (!p) return null;
  if (p.seat !== null && p.tableId !== null) return p.tableId;
  if (p.yanci !== null && p.yanciTableId !== null) return p.yanciTableId;
  return null;
}

// Kamera dış/iç duvarların ve tavanın içinde kalır (saf geometri: kamera-kisit.js)
const CAM_SHOULDER_RIGHT = 0.45;
const CAM_SHOULDER_UP = 0.25;
const HEAD_CENTER_STAND = 1.56;
const HEAD_TOP_STAND = 1.79;
const HEAD_CENTER_SIT = 1.39;
const HEAD_TOP_SIT = 1.62;
const CAM_CLOSE_HEAD_CLEARANCE = 0.4; // yakın mesafede kamerayı baş hizasının ~0.4 m üstüne çıkar
const STAND_CLOSE_MIN_Y = Math.min(HEAD_TOP_STAND + CAM_CLOSE_HEAD_CLEARANCE, CAM_LINTEL_MAX_Y);
const SIT_CLOSE_MIN_Y = Math.min(HEAD_TOP_SIT + CAM_CLOSE_HEAD_CLEARANCE, CAM_LINTEL_MAX_Y);
const CAM_CLOSE_LIFT_START = 1.4;
const CAM_CLOSE_LIFT_FULL = 0.9;
const AVATAR_FADE_DIST = 0.9;
const AVATAR_HIDE_DIST = 0.5;
const AVATAR_FADE_OPACITY = 0.25;
// UI-2: masada otururken (ya da yancı izlerken) aynı masadaki diğer oyuncular soluklaşır; gizlenmez
// (kahvehane hissi kalır). Yan komşular kadrajın kenarına düştüğü için daha soluk, karşıdaki hafif.
const TABLE_PEER_SIDE_OPACITY = 0.3;
const TABLE_PEER_ACROSS_OPACITY = 0.6;

// İzleyen koltuğa göre aynı masadaki başka oyuncunun avatar opaklığı (masada değilse 1)
function tablePeerOpacity(p, viewTable, viewSeat, viewerIsYanci = false) {
  if (viewTable === null || !p || !Number.isInteger(p.seat) || p.tableId !== viewTable) return 1;
  const rel = (p.seat - viewSeat + 4) % 4;
  // Yancı, izlediği oyuncunun omzundan bakar: o oyuncu ıstakanın önüne girmesin diye hafif soluk
  if (rel === 0) return viewerIsYanci ? TABLE_PEER_ACROSS_OPACITY : 1;
  return rel === 2 ? TABLE_PEER_ACROSS_OPACITY : TABLE_PEER_SIDE_OPACITY;
}

function updateLocalAvatarVisibility(me) {
  if (!me) return;
  // Okey veya tavla masasında otururken kendi avatarım masa kamerasını kapatmasın diye gizlenir
  if (me.seat !== null || me.yanci !== null || me.tavlaSeat !== null) {
    me.avatar.setVisibility(false);
    return;
  }
  const isSitting = me.salon !== null || me.blackjack !== null;
  const headY = isSitting ? HEAD_CENTER_SIT : HEAD_CENTER_STAND;
  const dx = camera.position.x - me.x;
  const dy = camera.position.y - headY;
  const dz = camera.position.z - me.z;
  const horizDist = Math.hypot(dx, dz);
  const dist3D = Math.hypot(dx, dy, dz);
  // Baş/gövde yüksekliği civarındayken yatay yakınlığı baz al (baş üstüne kalkınca da soluklaşsın/gizlensin)
  const dist = Math.abs(dy) < 1.4 ? horizDist : dist3D;

  if (dist < AVATAR_HIDE_DIST) {
    me.avatar.setVisibility(false);
  } else if (dist < AVATAR_FADE_DIST) {
    me.avatar.setVisibility(true, AVATAR_FADE_OPACITY);
  } else {
    me.avatar.setVisibility(true, 1);
  }
}

// --- Oyuncu Yönetimi ---
function addPlayer(data) {
  const isAway = Boolean(data.away);
  const seatInfo = extractSeatInfo(data);
  const yanciInfo = extractYanciInfo(data);
  const tavlaInfo = extractTavlaInfo(data);
  const avatar = createAvatar({
    name: data.name,
    color: data.color,
    teaGiven: data.teaGiven || 0,
    away: isAway,
  });
  avatar.group.position.set(data.x, 0, data.z);
  avatar.group.rotation.y = data.ry || 0;
  scene.add(avatar.group);

  const record = {
    id: data.id,
    name: data.name,
    color: data.color,
    teaGiven: data.teaGiven || 0,
    tableId: seatInfo.tableId,
    seat: seatInfo.seat,
    yanciTableId: yanciInfo.tableId,
    yanci: yanciInfo.seat,
    tavlaTableId: tavlaInfo.tableId,
    tavlaSeat: tavlaInfo.seat,
    salon: extractSalon(data),
    blackjack: extractBlackjack(data),
    away: isAway,
    bot: Boolean(data.bot),
    discordId: typeof data.discord_id === 'string' ? data.discord_id : null,
    engelli: Boolean(data.engelli),
    anim: data.anim || 'idle',
    x: data.x,
    z: data.z,
    ry: data.ry || 0,
    speed: 0,
    interp:
      data.id !== myId
        ? createRemoteInterp({
            x: data.x,
            z: data.z,
            ry: data.ry || 0,
            anim: data.anim || 'idle',
            t: performance.now(),
            mapLimit: { x: MAP_LIMIT_X, z: MAP_LIMIT_Z },
          })
        : null,
    avatar,
  };
  players.set(data.id, record);
  return record;
}

function removePlayer(id) {
  const p = players.get(id);
  if (!p) return;
  scene.remove(p.avatar.group);
  p.avatar.dispose();
  players.delete(id);
}

function clearAllPlayers() {
  for (const id of Array.from(players.keys())) {
    removePlayer(id);
  }
  for (let t = 0; t < tableSeatsOccupied.length; t++) {
    tableSeatsOccupied[t].fill(null);
  }
  tableYanciOccupied.fill(null);
  loungeOccupied.fill(null);
  blackjackOccupied.fill(null);
  for (let t = 0; t < tavlaSeatsOccupied.length; t++) {
    tavlaSeatsOccupied[t].fill(null);
  }
  blackjackLeaving.fill(false);
  seatedCount = 0;
}

function getAvatarById(id) {
  const p = players.get(id);
  return p ? p.avatar : null;
}

// --- Arayüz ve Ağ ---
const net = createNetClient({
  onConnected() {
    ui.setReconnecting(false);
  },
  onDisconnected() {
    pendingPingId = null;
    currentPingMs = null;
    pendingLocalTeas.length = 0;
    isAdmin = false;
    adminBlockedIds = [];
    if (adminPanel) adminPanel.setAdmin(false);
    if (tvController) tvController.setAdmin(false);
    if (settingsPanel && settingsPanel.isOpen()) settingsPanel.sync();
    if (joined) {
      ui.setReconnecting(true);
    }
  },
  onReplaced() {
    pendingPingId = null;
    currentPingMs = null;
    pendingLocalTeas.length = 0;
    isAdmin = false;
    adminBlockedIds = [];
    if (adminPanel) adminPanel.setAdmin(false);
    if (tvController) tvController.setAdmin(false);
    if (settingsPanel && settingsPanel.isOpen()) settingsPanel.sync();
    ui.setReplaced(true);
  },
  onJoinError(mesaj, info) {
    if (inDiscord) {
      if (info?.fatal) {
        joined = false;
        ui.setReconnecting(false);
        ui.setDiscordError(info?.step || 'server');
        return;
      }
      if (info?.retrying) {
        // Discord katılımı veya oyun içi yeniden bağlanma sessizce yeniden deneniyor
        return;
      }
    }
    const text = mesaj || 'Sunucuya katılınamadı.';
    if (info?.fatal) {
      joined = false;
      ui.setReconnecting(false);
      // Web modu kalıcı ret: eski sahnede kalmasın, mesaj okunduktan sonra giriş ekranına dön
      setTimeout(() => window.location.reload(), 3000);
    }
    ui.showToast(text, 'error');
  },
  onMessage(msg) {
    handleServerMessage(msg);
  },
});

const ui = createUI({
  discordMode: inDiscord,
  onJoin(name) {
    joined = true;
    net.connect(name);
  },
});

const okeyUI = createOkeyUI({
  send: (payload) => net.send(payload),
  showToast: (message, variant) => ui.showToast(message, variant),
  onStand: () => net.send({ t: 'stand' }),
  showScoreIndicator: settings.getKey('puanGostergesi'),
});

const blackjackUI = createBlackjackUI({
  send: wrapBlackjackSend((payload) => net.send(payload)),
  onStand: () => net.send({ t: 'bj_kalk' }),
  bindKeyboard: false,
});
blackjackUI.hide();

function syncBlackjackHudVisibility(me) {
  const shouldShow = Boolean(me && me.blackjack !== null);
  if (shouldShow === bjHudVisible) return;
  bjHudVisible = shouldShow;
  if (shouldShow) {
    blackjackUI.show();
  } else {
    blackjackUI.hide();
  }
}

tavlaUI = createTavlaUI({
  send: (payload) => net.send(payload),
  onStand: () => net.send({ t: TAVLA_MSG.KALK }),
  isBlocked: () =>
    Boolean(
      (settingsPanel && settingsPanel.isOpen()) ||
        (ikram && ikram.isOpen()) ||
        (tvController && tvController.isOpen()) ||
        okeyUI.hasOpenModal() ||
        blackjackUI.isRulesOpen()
    ),
});
tavlaUI.update(null, null, { oturuyor: false });

settings.onChange((next, changed) => {
  if (changed.includes('sesSeviyesi') && tvController) {
    tvController.setMasterVolume(next.sesSeviyesi);
  }
  if (changed.includes('kalite')) perf.setQuality(next.kalite);
  if (changed.includes('perfKatmani')) perf.setPerfVisible(next.perfKatmani);
  if (changed.includes('puanGostergesi')) okeyUI.setScoreIndicator(next.puanGostergesi);
});

adminPanel = createAdminPanel({
  send: (payload) => net.send(payload),
  getPlayers: () => players.values(),
  getMyId: () => myId,
  getBlockedIds: () => adminBlockedIds,
  getTableInfo: (tableId) => okeyUI.getTableAdminInfo(tableId),
  tableCount: OKEY_TABLES.length,
  getTavlaTableInfo: (tableId) => {
    const st = tavlaStates[tableId];
    const hasSession = Boolean(st && st.gorunum);
    const ongoing = Boolean(hasSession && !st.gorunum.mac_kazanani);
    return { hasSession, ongoing };
  },
  tavlaTableCount: TAVLA_TABLES.length,
});

settingsPanel = createSettingsPanel({
  store: settings,
  getPerfStatus: () => ({
    quality: perf.getQuality(),
    isSoftware: perf.isSoftwareRenderer(),
    perfVisible: perf.isPerfVisible(),
  }),
  getPingMs: () => currentPingMs,
  extraSectionEl: adminPanel.element,
  onSync: () => adminPanel.sync(),
  onFocusExtra: () => adminPanel.focus(),
  onClearExtraFocus: () => adminPanel.clearFocus(),
  onOpenChange(open) {
    if (open) {
      keys.clear();
      if (ikram) ikram.close();
      if (tvController && tvController.isOpen()) tvController.close();
      if (okeyUI) okeyUI.closeRulesPanel();
      if (blackjackUI) blackjackUI.closeRules();
      if (tavlaUI) tavlaUI.closeRulesPanel();
      if (document.pointerLockElement === renderer.domElement && document.exitPointerLock) {
        ignoreNextPointerUnlock = true;
        document.exitPointerLock();
      }
      sendPingNow(performance.now());
    }
    syncCameraSuspension();
  },
  onVolumeInput(vol) {
    if (vol > 0 && isSoundMuted()) {
      setSoundMuted(false);
    }
  },
  onPerfFallback(next) {
    perf.setPerfVisible(next);
  },
});

const tableLamps = [];
function buildTables3DWithRetry() {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const built = [];
    try {
      for (let i = 0; i < OKEY_TABLES.length; i++) {
        const table = OKEY_TABLES[i];
        const t3d = createOkeyTable3D({
          scene,
          camera,
          domElement: renderer.domElement,
          table,
          onIntent: (intent) => okeyUI.handleIntent(intent, table.id),
        });
        built.push(t3d);
        adjustTableNameplates(t3d.group);
      }
      return built;
    } catch (err) {
      console.error(`3D okey masaları kurulumu başarısız (deneme ${attempt}/2):`, err);
      for (let i = 0; i < built.length; i++) {
        const t3d = built[i];
        if (!t3d) continue;
        try {
          if (typeof t3d.dispose === 'function') {
            t3d.dispose();
          }
        } catch {
          // Temizleme hatasını yok say
        }
        try {
          if (t3d.group && t3d.group.parent) {
            t3d.group.parent.remove(t3d.group);
          }
        } catch {
          // Temizleme hatasını yok say
        }
      }
      if (attempt === 2) {
        return [];
      }
    }
  }
  return [];
}
tables3d = buildTables3DWithRetry();

try {
  // Düz kenar (krupiye) batıda, kavis doğuya (+x) baktığı için masa3d Math.PI döndürülür.
  bjTable3D = createBlackjackTable3D({
    THREE,
    scene,
    position: { x: BJ_TABLE_FLAT_X, y: BJ_TABLE_TOP_Y, z: BJ_TABLE_Z },
    rotationY: Math.PI,
    koltukSayisi: BLACKJACK_SEAT_SPOTS.length,
  });
} catch (err) {
  console.error('3D blackjack masası kurulumu başarısız:', err);
}

try {
  tavlaBoards = TAVLA_TABLES.map((tbl) => {
    const board = createTavlaBoard3D({
      THREE,
      scene,
      position: { x: tbl.x, y: tbl.y, z: tbl.z },
      rotationY: -Math.PI / 2,
    });
    board.update(baslangicTavlaGorunumu(), null);
    return board;
  });
} catch (err) {
  console.error('3D tavla tahtaları kurulumu başarısız:', err);
  tavlaBoards = [];
}

function tavlaRayFromEvent(e) {
  const r = renderer.domElement.getBoundingClientRect();
  tavlaMouse.set(
    ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1,
    -((e.clientY - r.top) / Math.max(1, r.height)) * 2 + 1
  );
  tavlaRaycaster.setFromCamera(tavlaMouse, camera);
  return tavlaRaycaster;
}

function cancelTavlaDrag() {
  if (!tavlaDragActive) return false;
  const tid = tavlaDragTableId;
  const pid = tavlaDragPointerId;
  tavlaDragActive = false;
  tavlaDragTableId = null;
  tavlaDragPointerId = null;
  if (pid !== null && renderer.domElement.hasPointerCapture?.(pid)) {
    try {
      renderer.domElement.releasePointerCapture(pid);
    } catch {
      // yoksay
    }
  }
  if (tid !== null && tavlaBoards[tid]) {
    tavlaBoards[tid].endDrag(false);
  }
  return true;
}

function resetTavlaAll() {
  cancelTavlaDrag();
  for (let i = 0; i < tavlaStates.length; i++) {
    tavlaStates[i] = {
      gorunum: null,
      acilis: null,
      benimRengim: null,
      oyuncular: [null, null],
      hazir: [false, false],
      dusmus: [false, false],
      siraBitisMs: null,
      sunucuMs: null,
    };
    if (tavlaBoards[i]) {
      tavlaBoards[i].group.rotation.y = -Math.PI / 2;
      tavlaBoards[i].update(baslangicTavlaGorunumu(), null);
    }
  }
  if (tavlaUI) {
    tavlaUI.update(null, null, { oturuyor: false });
  }
}

function syncTavlaBoardsAndUI() {
  const me = myId ? players.get(myId) : null;
  const myTavlaMasa = me && Number.isInteger(me.tavlaTableId) ? me.tavlaTableId : null;
  const myTavlaSeat = me && Number.isInteger(me.tavlaSeat) ? me.tavlaSeat : null;

  for (let i = 0; i < tavlaBoards.length; i++) {
    const board = tavlaBoards[i];
    const st = tavlaStates[i];
    if (!board) continue;
    const myColorAtTable =
      myTavlaMasa === i && myTavlaSeat !== null
        ? myTavlaSeat === 1
          ? TAVLA_SIYAH
          : TAVLA_BEYAZ
        : null;
    const desiredRotY = myColorAtTable === TAVLA_SIYAH ? Math.PI / 2 : -Math.PI / 2;
    if (Math.abs(board.group.rotation.y - desiredRotY) > 1e-6) {
      board.group.rotation.y = desiredRotY;
      board.update(st.gorunum || baslangicTavlaGorunumu(), myColorAtTable);
    }
  }

  if (!tavlaUI) return;
  if (myTavlaMasa === null || myTavlaSeat === null) {
    tavlaUI.update(null, null, { oturuyor: false });
    return;
  }

  const st = tavlaStates[myTavlaMasa];
  const myColor = myTavlaSeat === 1 ? TAVLA_SIYAH : TAVLA_BEYAZ;
  const occ = tavlaSeatsOccupied[myTavlaMasa] || [null, null];
  const koltuklar = [0, 1].map((idx) => {
    const pid = occ[idx];
    if (!pid) return null;
    const p = players.get(pid);
    return p ? { id: p.id, ad: p.name } : null;
  });
  const adlar = {
    [TAVLA_BEYAZ]: (st.oyuncular[0] && st.oyuncular[0].ad) || (koltuklar[0] && koltuklar[0].ad) || undefined,
    [TAVLA_SIYAH]: (st.oyuncular[1] && st.oyuncular[1].ad) || (koltuklar[1] && koltuklar[1].ad) || undefined,
  };
  tavlaUI.update(st.gorunum, myColor, {
    oturuyor: true,
    masa: myTavlaMasa,
    koltuklar,
    ikiKoltukDolu: Boolean(occ[0] && occ[1]),
    adlar,
    acilis: st.acilis,
    hazirlar: {
      [TAVLA_BEYAZ]: Boolean(st.hazir[0]),
      [TAVLA_SIYAH]: Boolean(st.hazir[1]),
    },
    dusmus: {
      [TAVLA_BEYAZ]: Boolean(st.dusmus[0]),
      [TAVLA_SIYAH]: Boolean(st.dusmus[1]),
    },
    siraBitisMs: st.siraBitisMs,
    sunucuMs: st.sunucuMs,
  });
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !joined) return;
  const me = myId ? players.get(myId) : null;
  if (!me || me.tavlaTableId === null || me.tavlaSeat === null) return;
  if (
    (settingsPanel && settingsPanel.isOpen()) ||
    (ikram && ikram.isOpen()) ||
    (tvController && tvController.isOpen()) ||
    (tavlaUI && tavlaUI.isRulesPanelOpen())
  ) {
    return;
  }
  const tid = me.tavlaTableId;
  const st = tavlaStates[tid];
  const board = tavlaBoards[tid];
  if (!board || !st || !st.gorunum || st.acilis || st.gorunum.bitis || st.gorunum.mac_kazanani) {
    return;
  }
  const pick = board.pickAt(tavlaRayFromEvent(e));
  const bd = board.beginDrag(pick);
  if (bd) {
    tavlaDragActive = true;
    tavlaDragTableId = tid;
    tavlaDragPointerId = e.pointerId;
    try {
      renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // yoksay
    }
  }
});

renderer.domElement.addEventListener('pointermove', (e) => {
  if (!tavlaDragActive || tavlaDragTableId === null) return;
  const board = tavlaBoards[tavlaDragTableId];
  if (board) board.updateDrag(tavlaRayFromEvent(e));
});

async function finishTavlaPointerDrag(e, committed) {
  if (!tavlaDragActive || tavlaDragTableId === null) return;
  const tid = tavlaDragTableId;
  const pid = tavlaDragPointerId;
  tavlaDragActive = false;
  tavlaDragTableId = null;
  tavlaDragPointerId = null;
  if (pid !== null && renderer.domElement.hasPointerCapture?.(pid)) {
    try {
      renderer.domElement.releasePointerCapture(pid);
    } catch {
      // yoksay
    }
  }
  const board = tavlaBoards[tid];
  const st = tavlaStates[tid];
  if (!board) return;
  const son = board.endDrag(committed);
  if (!committed || !son || !st || !st.gorunum) return;
  const me = myId ? players.get(myId) : null;
  const myColor =
    me && me.tavlaTableId === tid && me.tavlaSeat !== null
      ? me.tavlaSeat === 1
        ? TAVLA_SIYAH
        : TAVLA_BEYAZ
      : st.benimRengim;
  const model = tavlaGorunumuCevir(st.gorunum, myColor);
  const args = {
    kaynak: son.kaynak,
    hedef: tavlaYerdenHedef(son.yer),
    kalanZarlar: model ? model.kalanZarlar : [],
    model,
  };
  let hamle = tavlaHamleNiyeti(args);
  if (!hamle) {
    const adaylar = tavlaNiyetZarAdaylari(args);
    if (adaylar.length > 1 && tavlaUI) {
      const z = await tavlaUI.zarSec(adaylar);
      hamle = z ? tavlaHamleOlustur(args.kaynak, args.hedef, z) : null;
    }
  }
  if (hamle && tavlaUI) {
    tavlaUI.hamleGonder(hamle);
  } else if (tavlaStates[tid] && tavlaStates[tid].gorunum) {
    board.update(tavlaStates[tid].gorunum, myColor);
  }
}

renderer.domElement.addEventListener('pointerup', (e) => {
  void finishTavlaPointerDrag(e, true);
});
renderer.domElement.addEventListener('pointercancel', (e) => {
  void finishTavlaPointerDrag(e, false);
});
ikram = createIkram({
  camera,
  domElement: renderer.domElement,
  getMe: () => (myId ? players.get(myId) : null),
  getPlayers: () => players.values(),
  getPlayerById: (id) => players.get(id) || null,
  isJoined: () => joined,
  isSameTable: (me, target) => {
    const myTbl = getPlayerTableId(me);
    if (myTbl !== null && myTbl === getPlayerTableId(target)) return true;
    if (me && target && me.blackjack !== null && target.blackjack !== null) return true;
    return Boolean(
      me && target && me.tavlaTableId !== null && me.tavlaTableId === target.tavlaTableId
    );
  },
  isStanding: (me) => isPlayerStanding(me),
  isAimLocked: () => cameraControls.isLocked() || cameraControls.isFreeLook(),
  isBlockedByGame: (x, y) => {
    if (tavlaDragActive) return true;
    const me = myId ? players.get(myId) : null;
    if (me && me.tavlaSeat !== null && me.tavlaTableId !== null) {
      const board = tavlaBoards[me.tavlaTableId];
      if (board && renderer.domElement) {
        const r = renderer.domElement.getBoundingClientRect();
        tavlaMouse.set(
          ((x - r.left) / Math.max(1, r.width)) * 2 - 1,
          -((y - r.top) / Math.max(1, r.height)) * 2 + 1
        );
        tavlaRaycaster.setFromCamera(tavlaMouse, camera);
        if (board.pickAt(tavlaRaycaster) !== null) return true;
      }
    }
    return tables3d.some((t) => t.pick(x, y) !== null);
  },
  onOpenChange: () => syncCameraSuspension(),
  getExtraPickTargets() {
    const out = [];
    for (let ti = 0; ti < tables3d.length; ti++) {
      const t3d = tables3d[ti];
      if (!t3d || !t3d.group || !t3d.group.visible) continue;
      const occ = tableSeatsOccupied[ti];
      if (!occ) continue;
      let seatIdx = 0;
      for (let i = 0; i < t3d.group.children.length && seatIdx < 4; i++) {
        const grp = t3d.group.children[i];
        if (!grp || !grp.isGroup) continue;
        let nameSprite = null;
        for (let ci = 0; ci < grp.children.length; ci++) {
          const ch = grp.children[ci];
          if (ch && ch.isSprite && ch.position.z > 0.5) {
            nameSprite = ch;
            break;
          }
        }
        if (!nameSprite) continue;
        const pid = occ[seatIdx];
        seatIdx += 1;
        if (!pid || pid === myId || !nameSprite.visible) continue;
        const p = players.get(pid);
        if (p && !p.away) {
          out.push({ object: nameSprite, playerId: pid });
        }
      }
    }
    return out;
  },
  resolveDomTarget(el) {
    const me = myId ? players.get(myId) : null;
    if (!me || me.tableId === null) return null;
    const seatCard = el.closest('.okey-lobby-seat');
    if (!seatCard || seatCard.classList.contains('empty') || seatCard.classList.contains('me')) {
      return null;
    }
    const parent = seatCard.parentElement;
    if (!parent) return null;
    const idx = Array.prototype.indexOf.call(parent.children, seatCard);
    const occ = tableSeatsOccupied[me.tableId];
    const pid = occ && idx >= 0 && idx < occ.length ? occ[idx] : null;
    return pid && pid !== myId ? players.get(pid) || null : null;
  },
  send: (payload) => {
    if (payload && (payload.t === 'ikram' || payload.t === 'tea')) {
      const tur = payload.tur || 'cay';
      const targetId = payload.hedef || payload.target;
      if (tur === 'cay' && targetId) {
        const receiver = players.get(targetId) || null;
        teaFlights.spawn(
          targetId,
          receiver ? { x: receiver.x, y: 1.0, z: receiver.z } : null
        );
        recordLocalTeaFlight(targetId, performance.now());
      }
    }
    net.send(payload);
  },
  onEffect(tur, msg, _giver, receiver) {
    if (tur === 'cay') {
      if (msg.from === myId && consumeLocalTeaFlight(msg.to, performance.now())) {
        return;
      }
      teaFlights.spawn(
        msg.to,
        receiver ? { x: receiver.x, y: 1.0, z: receiver.z } : null
      );
    }
  },
  showToast: (message, variant) => ui.showToast(message, variant),
});

tvController = createTvController({
  world,
  camera,
  domElement: renderer.domElement,
  getMe: () => (myId ? players.get(myId) : null),
  isJoined: () => joined,
  isBlockedByUi: () =>
    Boolean(
      (settingsPanel && settingsPanel.isOpen()) ||
        (ikram && ikram.isOpen()) ||
        okeyUI.hasOpenModal() ||
        blackjackUI.isRulesOpen() ||
        (tavlaUI && tavlaUI.isRulesPanelOpen()) ||
        (tvController && tvController.isOpen())
    ),
  isAimLocked: () => cameraControls.isLocked() || cameraControls.isFreeLook(),
  getAimedTarget: () => aimedTarget,
  initialVolume: settings.getKey('sesSeviyesi'),
  onOpenChange(open) {
    if (open) {
      keys.clear();
      if (ikram) ikram.close();
      if (document.pointerLockElement === renderer.domElement && document.exitPointerLock) {
        ignoreNextPointerUnlock = true;
        document.exitPointerLock();
      }
    }
    syncCameraSuspension();
  },
});

// Masa lambaları (gölgeli SpotLight): oyun yokken intensity 0 olsa da gölge haritası her kare
// çizilir ve her malzemede ışık/gölge maliyeti ödenir; söndüğünde görünmez yapılır (animate).
scene.traverse((o) => {
  if (o.isSpotLight) tableLamps.push(o);
});

window.addEventListener('focus', () => {
  if (joined) okeyUI.requestSync();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    const now = performance.now();
    lastTime = now;
    pendingPingId = null;
    snapAllRemotePlayers(now);
    if (joined) {
      okeyUI.requestSync();
    }
  }
});

function syncOkeySeats() {
  const me = myId ? players.get(myId) : null;
  const tableSeats = tableSeatsOccupied.map((occ) =>
    occ.map((pid) => {
      if (!pid) return null;
      const p = players.get(pid);
      return p ? { id: p.id, name: p.name, color: p.color, away: Boolean(p.away) } : null;
    })
  );
  okeyUI.syncTables({
    myId,
    myTableId: me ? me.tableId : null,
    mySeat: me ? me.seat : null,
    myYanciTableId: me ? me.yanciTableId : null,
    myYanciSeat: me ? me.yanci : null,
    tableSeats,
    tableYanci: tableYanciOccupied.map((y) => (y ? { ...y } : null)),
  });
}

function handleServerMessage(msg) {
  if (msg.t === 'pong') {
    if (pendingPingId !== null && msg.id === pendingPingId) {
      currentPingMs = Math.max(0, Math.round(performance.now() - pendingPingSentAt));
      pendingPingId = null;
      if (settingsPanel && settingsPanel.isOpen()) {
        settingsPanel.sync();
      }
    }
    return;
  }

  if (msg.t === 'welcome') {
    const isResume = msg.resumed === true;
    joined = true;
    if (standingHintJoinedAt === null) {
      standingHintJoinedAt = performance.now();
    }
    ui.hideLoginOverlay();
    resetLastSentMove();
    pendingPingId = null;
    lastPingSentAt = -Infinity;
    if (isResume) {
      // Oturum devamı: okey arayüzünü ve mevcut oyuncu kaydını kapatmadan state/okey_durum bekle
      myId = msg.id;
      let me = players.get(myId);
      if (!me) {
        me = addPlayer({
          id: msg.id,
          name: msg.name,
          color: msg.color,
          x: msg.x,
          z: msg.z,
          ry: msg.ry || Math.PI,
          anim: 'idle',
          teaGiven: 0,
          seat: null,
          away: false,
        });
        camTarget.set(me.x, 1.3, me.z);
        ui.setPlayerCount(players.size);
        syncOkeySeats();
      } else {
        me.name = msg.name;
        me.away = false;
        if (
          me.seat === null &&
          me.yanci === null &&
          me.blackjack === null &&
          me.tavlaSeat === null
        ) {
          me.x = msg.x;
          me.z = msg.z;
          me.ry = msg.ry || Math.PI;
        }
        me.avatar.setLabel(me.name, me.teaGiven, false, false);
      }
      sendPingNow(performance.now());
      return;
    }

    clearAllPlayers();
    pendingLocalTeas.length = 0;
    currentPingMs = null;
    isAdmin = false;
    adminBlockedIds = [];
    if (adminPanel) adminPanel.setAdmin(false);
    if (tvController) tvController.setAdmin(false);
    okeyUI.resetOnDisconnect();
    bjHudVisible = false;
    blackjackUI.update(null, null);
    blackjackUI.hide();
    if (bjTable3D) bjTable3D.update(null, null);
    resetTavlaAll();
    myId = msg.id;
    const me = addPlayer({
      id: msg.id,
      name: msg.name,
      color: msg.color,
      x: msg.x,
      z: msg.z,
      ry: msg.ry || Math.PI,
      anim: 'idle',
      teaGiven: 0,
      seat: null,
      away: false,
    });
    camTarget.set(me.x, 1.3, me.z);
    ui.setPlayerCount(players.size);
    syncOkeySeats();
    syncTavlaBoardsAndUI();
    sendPingNow(performance.now());
    return;
  }

  if (msg.t === 'state' && Array.isArray(msg.players)) {
    const recvNow = performance.now();
    const isHidden = document.visibilityState === 'hidden';
    seenIds.clear();
    for (let t = 0; t < tableSeatsOccupied.length; t++) {
      tableSeatsOccupied[t].fill(null);
    }
    tableYanciOccupied.fill(null);
    loungeOccupied.fill(null);
    blackjackOccupied.fill(null);
    for (let t = 0; t < tavlaSeatsOccupied.length; t++) {
      tavlaSeatsOccupied[t].fill(null);
    }
    seatedCount = 0;

    for (let i = 0; i < msg.players.length; i++) {
      const sp = msg.players[i];
      seenIds.add(sp.id);

      const seatInfo = extractSeatInfo(sp);
      if (seatInfo.tableId !== null && seatInfo.seat !== null) {
        tableSeatsOccupied[seatInfo.tableId][seatInfo.seat] = sp.id;
        seatedCount += 1;
      }
      const yanciInfo = extractYanciInfo(sp);
      if (yanciInfo.tableId !== null && yanciInfo.seat !== null) {
        tableYanciOccupied[yanciInfo.tableId] = {
          id: sp.id,
          seat: yanciInfo.seat,
          name: sp.name,
        };
      }
      const salon = extractSalon(sp);
      if (salon !== null) loungeOccupied[salon] = sp.id;
      const blackjack = extractBlackjack(sp);
      if (blackjack !== null) blackjackOccupied[blackjack] = sp.id;
      const tavlaInfo = extractTavlaInfo(sp);
      if (tavlaInfo.tableId !== null && tavlaInfo.seat !== null) {
        tavlaSeatsOccupied[tavlaInfo.tableId][tavlaInfo.seat] = sp.id;
      }

      if (sp.id === myId) {
        let me = players.get(myId);
        if (!me) {
          me = addPlayer(sp);
        }
        me.name = sp.name;
        me.teaGiven = sp.teaGiven || 0;
        me.away = Boolean(sp.away);
        me.bot = Boolean(sp.bot);
        me.discordId = typeof sp.discord_id === 'string' ? sp.discord_id : null;
        me.engelli = Boolean(sp.engelli);

        // Oturma/kalkma durumu sunucudan senkronlanır
        if (
          seatInfo.tableId !== me.tableId ||
          seatInfo.seat !== me.seat ||
          salon !== me.salon ||
          yanciInfo.tableId !== me.yanciTableId ||
          yanciInfo.seat !== me.yanci ||
          blackjack !== me.blackjack ||
          tavlaInfo.tableId !== me.tavlaTableId ||
          tavlaInfo.seat !== me.tavlaSeat
        ) {
          const salonSatDown = salon !== null && me.salon !== salon;
          const bjSatDown = blackjack !== null && me.blackjack !== blackjack;
          const bjStoodUp = me.blackjack !== null && blackjack === null;
          const tavlaSatDown =
            tavlaInfo.tableId !== null &&
            tavlaInfo.seat !== null &&
            (me.tavlaTableId !== tavlaInfo.tableId || me.tavlaSeat !== tavlaInfo.seat);
          const tavlaStoodUp = me.tavlaSeat !== null && tavlaInfo.seat === null;
          me.tableId = seatInfo.tableId;
          me.seat = seatInfo.seat;
          me.yanciTableId = yanciInfo.tableId;
          me.yanci = yanciInfo.seat;
          me.tavlaTableId = tavlaInfo.tableId;
          me.tavlaSeat = tavlaInfo.seat;
          me.salon = salon;
          me.blackjack = blackjack;
          me.x = sp.x;
          me.z = sp.z;
          if (salonSatDown) {
            // Kalkınca takip kamerası oturduğu yönün arkasından devam etsin
            camYaw = LOUNGE_SEATS[salon].ry + Math.PI;
          }
          if (bjSatDown) {
            camYaw = sp.ry + Math.PI;
          }
          if (bjStoodUp) {
            blackjackUI.closeRules();
          }
          if (tavlaSatDown) {
            const ts = TAVLA_TABLES[tavlaInfo.tableId]?.seats[tavlaInfo.seat];
            if (ts) camYaw = ts.ry + Math.PI;
          }
          if (tavlaStoodUp) {
            cancelTavlaDrag();
            if (tavlaUI) tavlaUI.closeRulesPanel();
          }
          if (
            me.seat !== null ||
            me.salon !== null ||
            me.yanci !== null ||
            me.blackjack !== null ||
            me.tavlaSeat !== null
          ) {
            me.ry = sp.ry;
            me.anim = 'sit';
            markStandingHintDone();
          } else {
            me.anim = 'idle';
            resetLastSentMove();
          }
        }
        syncBlackjackHudVisibility(me);
        me.avatar.setLabel(me.name, me.teaGiven, false, me.away);
        continue;
      }

      let remote = players.get(sp.id);
      if (!remote) {
        remote = addPlayer(sp);
      } else {
        remote.name = sp.name;
        remote.teaGiven = sp.teaGiven || 0;
        remote.tableId = seatInfo.tableId;
        remote.seat = seatInfo.seat;
        remote.yanciTableId = yanciInfo.tableId;
        remote.yanci = yanciInfo.seat;
        remote.tavlaTableId = tavlaInfo.tableId;
        remote.tavlaSeat = tavlaInfo.seat;
        remote.salon = salon;
        remote.blackjack = blackjack;
        remote.away = Boolean(sp.away);
        remote.bot = Boolean(sp.bot);
        remote.discordId = typeof sp.discord_id === 'string' ? sp.discord_id : null;
        remote.engelli = Boolean(sp.engelli);

        const remoteAnim = sp.anim || 'idle';
        if (!remote.interp) {
          remote.interp = createRemoteInterp({
            x: remote.x,
            z: remote.z,
            ry: remote.ry,
            anim: remote.anim,
            t: recvNow,
            mapLimit: { x: MAP_LIMIT_X, z: MAP_LIMIT_Z },
          });
        }
        if (isHidden) {
          remote.interp.reset(recvNow, sp.x, sp.z, sp.ry, remoteAnim);
          remote.x = sp.x;
          remote.z = sp.z;
          remote.ry = sp.ry;
          remote.anim = remoteAnim;
          remote.speed = 0;
        } else {
          const snapped = remote.interp.push(recvNow, sp.x, sp.z, sp.ry, remoteAnim);
          if (snapped) {
            remote.x = sp.x;
            remote.z = sp.z;
            remote.ry = sp.ry;
            remote.anim = remoteAnim;
            remote.speed = 0;
          }
        }
      }
    }

    for (const id of Array.from(players.keys())) {
      if (!seenIds.has(id) && id !== myId) {
        removePlayer(id);
      }
    }

    ui.setPlayerCount(players.size);
    syncOkeySeats();
    syncTavlaBoardsAndUI();
    const nextAdmin = msg.ben_admin === true;
    isAdmin = nextAdmin;
    adminBlockedIds =
      nextAdmin && Array.isArray(msg.engellenenler)
        ? msg.engellenenler.filter((id) => typeof id === 'string')
        : [];
    if (adminPanel) {
      adminPanel.setAdmin(nextAdmin);
      if (nextAdmin && settingsPanel && settingsPanel.isOpen()) {
        adminPanel.sync();
      }
    }
    if (tvController) {
      tvController.setAdmin(nextAdmin);
    }
    return;
  }

  if (msg.t === 'left') {
    ikram.closeIfTarget(msg.id);
    removePlayer(msg.id);
    for (let t = 0; t < tableSeatsOccupied.length; t++) {
      for (let i = 0; i < tableSeatsOccupied[t].length; i++) {
        if (tableSeatsOccupied[t][i] === msg.id) tableSeatsOccupied[t][i] = null;
      }
      if (tableYanciOccupied[t] && tableYanciOccupied[t].id === msg.id) {
        tableYanciOccupied[t] = null;
      }
    }
    for (let i = 0; i < loungeOccupied.length; i++) {
      if (loungeOccupied[i] === msg.id) loungeOccupied[i] = null;
    }
    for (let i = 0; i < blackjackOccupied.length; i++) {
      if (blackjackOccupied[i] === msg.id) blackjackOccupied[i] = null;
    }
    for (let t = 0; t < tavlaSeatsOccupied.length; t++) {
      for (let i = 0; i < tavlaSeatsOccupied[t].length; i++) {
        if (tavlaSeatsOccupied[t][i] === msg.id) tavlaSeatsOccupied[t][i] = null;
      }
    }
    ui.setPlayerCount(players.size);
    syncOkeySeats();
    syncTavlaBoardsAndUI();
    if (isAdmin && adminPanel && settingsPanel && settingsPanel.isOpen()) {
      adminPanel.sync();
    }
    return;
  }

  if (msg.t === 'okey_durum') {
    okeyUI.handleOkeyDurum(msg);
    if (isAdmin && adminPanel && settingsPanel && settingsPanel.isOpen()) {
      adminPanel.sync();
    }
    return;
  }

  if (msg.t === 'okey_el_sonu') {
    okeyUI.handleOkeyElSonu(msg);
    return;
  }

  if (msg.t === 'okey_bozuldu') {
    okeyUI.handleOkeyBozuldu(msg);
    if (isAdmin && adminPanel && settingsPanel && settingsPanel.isOpen()) {
      adminPanel.sync();
    }
    return;
  }

  if (msg.t === 'okey_hata') {
    okeyUI.handleOkeyHata(msg);
    return;
  }

  if (msg.t === 'okey_bitti') {
    okeyUI.handleOkeyBitti(msg);
    if (isAdmin && adminPanel && settingsPanel && settingsPanel.isOpen()) {
      adminPanel.sync();
    }
    return;
  }

  if (msg.t === 'okey_iptal') {
    okeyUI.handleOkeyIptal(msg);
    if (isAdmin && adminPanel && settingsPanel && settingsPanel.isOpen()) {
      adminPanel.sync();
    }
    return;
  }

  if (
    handleBlackjackServerMsg(msg, {
      table3d: bjTable3D,
      ui: blackjackUI,
      showToast: (message, variant) => ui.showToast(message, variant),
      onGorunum: (gorunum) => {
        const list = Array.isArray(gorunum?.koltuklar) ? gorunum.koltuklar : [];
        for (let i = 0; i < blackjackLeaving.length; i++) {
          blackjackLeaving[i] = Boolean(list[i] && list[i].ayrildi);
        }
      },
    })
  ) {
    return;
  }

  if (msg.t === 'tavla_zar_olayi') {
    const masa = Number.isInteger(msg.masa) ? msg.masa : -1;
    if (masa >= 0 && masa < tavlaBoards.length && Array.isArray(msg.zar)) {
      const me = myId ? players.get(myId) : null;
      const mySeatedHere = Boolean(me && me.tavlaTableId === masa && me.tavlaSeat !== null);
      const myColor = mySeatedHere ? (me.tavlaSeat === 1 ? TAVLA_SIYAH : TAVLA_BEYAZ) : null;
      const benimAtis = myColor ? msg.renk === myColor : msg.renk === TAVLA_BEYAZ;
      tavlaBoards[masa].rollDice(msg.zar, { benimAtis });
      if (mySeatedHere) {
        if (msg.gele && tavlaUI) {
          tavlaUI.gele(msg.renk);
        } else if (msg.renk == null && msg.zar.length === 2) {
          ui.showToast(`Açılış zarı eşit (${msg.zar[0]}-${msg.zar[1]}), tekrar atın!`);
        }
      }
    }
    return;
  }

  if (msg.t === 'tavla_durum') {
    const masa = Number.isInteger(msg.masa) ? msg.masa : -1;
    if (masa >= 0 && masa < tavlaStates.length) {
      const st = tavlaStates[masa];
      st.gorunum = msg.gorunum || null;
      st.acilis = msg.acilis || null;
      st.benimRengim = msg.benim_rengim ?? null;
      st.oyuncular = Array.isArray(msg.oyuncular)
        ? [msg.oyuncular[0] || null, msg.oyuncular[1] || null]
        : [null, null];
      st.hazir = Array.isArray(msg.hazir) ? [Boolean(msg.hazir[0]), Boolean(msg.hazir[1])] : [false, false];
      st.dusmus = Array.isArray(msg.dusmus) ? [Boolean(msg.dusmus[0]), Boolean(msg.dusmus[1])] : [false, false];
      st.siraBitisMs = Number.isFinite(msg.sira_bitis_ms) ? msg.sira_bitis_ms : null;
      st.sunucuMs = Number.isFinite(msg.sunucu_ms) ? msg.sunucu_ms : null;
      const board = tavlaBoards[masa];
      if (board && st.gorunum) {
        const desiredRotY = st.benimRengim === TAVLA_SIYAH ? Math.PI / 2 : -Math.PI / 2;
        board.group.rotation.y = desiredRotY;
        board.update(st.gorunum, st.benimRengim);
      }
      syncTavlaBoardsAndUI();
      if (isAdmin && adminPanel && settingsPanel && settingsPanel.isOpen()) {
        adminPanel.sync();
      }
    }
    return;
  }

  if (msg.t === 'tavla_bozuldu') {
    const masa = Number.isInteger(msg.masa) ? msg.masa : -1;
    if (masa >= 0 && masa < tavlaStates.length) {
      const me = myId ? players.get(myId) : null;
      const wasSeatedHere = Boolean(me && me.tavlaTableId === masa && me.tavlaSeat !== null);
      if (tavlaDragTableId === masa) cancelTavlaDrag();
      tavlaStates[masa] = {
        gorunum: null,
        acilis: null,
        benimRengim: null,
        oyuncular: [null, null],
        hazir: [false, false],
        dusmus: [false, false],
        siraBitisMs: null,
        sunucuMs: null,
      };
      if (tavlaBoards[masa]) {
        const myColorAtTable = wasSeatedHere ? (me.tavlaSeat === 1 ? TAVLA_SIYAH : TAVLA_BEYAZ) : null;
        tavlaBoards[masa].group.rotation.y = myColorAtTable === TAVLA_SIYAH ? Math.PI / 2 : -Math.PI / 2;
        tavlaBoards[masa].update(baslangicTavlaGorunumu(), myColorAtTable);
      }
      if (wasSeatedHere) {
        const ad = msg.oyuncu_adi || 'Oyuncu';
        const metin =
          msg.neden === 'admin'
            ? 'Yönetici tavla maçını bozdu.'
            : msg.neden === 'baglanti'
              ? `${ad} bağlantısı koptu, tavla maçı bozuldu.`
              : msg.neden === 'dagildi'
                ? 'Tavla masası dağıldı.'
                : `${ad} masadan ayrıldığı için tavla maçı bozuldu.`;
        ui.showToast(metin, 'error');
      }
      syncTavlaBoardsAndUI();
      if (isAdmin && adminPanel && settingsPanel && settingsPanel.isOpen()) {
        adminPanel.sync();
      }
    }
    return;
  }

  if (msg.t === 'tavla_hata') {
    const text = (msg && msg.mesaj) || 'Geçersiz hamle.';
    ui.showToast(text, 'error');
    const me = myId ? players.get(myId) : null;
    if (me && me.tavlaTableId !== null && me.tavlaSeat !== null) {
      const st = tavlaStates[me.tavlaTableId];
      const board = tavlaBoards[me.tavlaTableId];
      if (board && st && st.gorunum) {
        const myColor = me.tavlaSeat === 1 ? TAVLA_SIYAH : TAVLA_BEYAZ;
        board.update(st.gorunum, myColor);
      }
    }
    return;
  }

  if (msg.t === 'punched') {
    const attacker = players.get(msg.from);
    const victim = players.get(msg.to);
    const recvNow = performance.now();

    if (attacker && (attacker.id !== myId || recvNow - lastPunchSentAt > 1500)) {
      attacker.avatar.triggerPunch();
      efektler.punch(attacker, victim);
    } else if (attacker && victim) {
      // yerel yumruk: whoosh zaten çalındı, yalnız onaylı darbeyi çal
      efektler.punch(attacker, victim, { whoosh: false });
    }
    if (victim) {
      victim.avatar.triggerStagger();
      if (victim.id === myId) {
        // Hedef istemci konumunu sunucunun otoriter konumuna eşitler
        victim.x = msg.x;
        victim.z = msg.z;
        resolvePlayerCollisions(victim);
        lastSentMoveX = round3(victim.x);
        lastSentMoveZ = round3(victim.z);
      } else if (victim.interp) {
        victim.interp.push(recvNow, msg.x, msg.z, victim.ry, victim.anim);
      } else {
        victim.x = msg.x;
        victim.z = msg.z;
      }
    }
    return;
  }

  if (msg.t === 'tea' || msg.t === 'ikram') {
    ikram.handleServerEvent(msg);
  }
}

// --- Klavye Etkileşimleri ---
window.addEventListener('keydown', (e) => {
  if (e.code === 'F3') {
    e.preventDefault();
    if (!e.repeat) {
      const next = !perf.isPerfVisible();
      if (!settings.set('perfKatmani', next)) {
        perf.setPerfVisible(next);
        if (settingsPanel) settingsPanel.sync();
      }
    }
    return;
  }

  if (!joined) return;

  if (e.code === 'F9' && isAdmin && settingsPanel) {
    e.preventDefault();
    if (!e.repeat) {
      if (tvController && tvController.isOpen()) {
        tvController.close();
      }
      settingsPanel.toggleAdmin();
    }
    return;
  }

  if (settingsPanel && settingsPanel.isOpen()) {
    if (e.code === 'Escape' && !e.repeat) {
      if (performance.now() - settingsOpenedByUnlockAt >= POINTER_UNLOCK_ESC_GUARD_MS) {
        settingsPanel.close();
      }
    }
    return;
  }

  if (tvController && tvController.isOpen()) {
    if (e.code === 'Escape' && !e.repeat) {
      tvController.close();
    }
    return;
  }

  keys.add(e.code);

  if (e.repeat) return;
  const me = players.get(myId);
  if (!me) return;

  const now = performance.now();

  if (e.code === 'Escape') {
    if (cameraControls.consumeEscape(e)) {
      return;
    }
    if (ikram.close()) {
      return;
    }
    if (okeyUI.closeModal()) {
      return;
    }
    if (okeyUI.closeRulesPanel()) {
      return;
    }
    if (blackjackUI.isRulesOpen()) {
      blackjackUI.closeRules();
      return;
    }
    if (tavlaUI && tavlaUI.closeRulesPanel()) {
      return;
    }
    if (tables3d.some((t) => t.cancelDrag())) {
      return;
    }
    if (cancelTavlaDrag()) {
      return;
    }
    if (okeyUI.hasSelection()) {
      okeyUI.clearSelection();
      return;
    }
    if (settingsPanel) {
      if (tvController && tvController.isOpen()) {
        tvController.close();
      }
      settingsPanel.open();
    }
    return;
  }

  if (
    me.seat !== null &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !(ikram && ikram.isOpen()) &&
    okeyUI.handleShortcut(e.code)
  ) {
    e.preventDefault();
    return;
  }

  if (
    me.blackjack !== null &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !(ikram && ikram.isOpen())
  ) {
    const targetTag =
      e.target && typeof e.target.tagName === 'string' ? e.target.tagName.toUpperCase() : '';
    const isEditable =
      targetTag === 'INPUT' ||
      targetTag === 'TEXTAREA' ||
      targetTag === 'SELECT' ||
      Boolean(e.target && e.target.isContentEditable);
    if (!isEditable) {
      if (e.code === 'KeyK') {
        e.preventDefault();
        blackjackUI.toggleRules();
        return;
      }
      blackjackUI.handleKeyDown(e);
    }
  }

  if (
    me.tavlaSeat !== null &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !(ikram && ikram.isOpen()) &&
    tavlaUI &&
    tavlaUI.handleShortcut(e.code)
  ) {
    if (tavlaUI.isRulesPanelOpen()) cancelTavlaDrag();
    e.preventDefault();
    return;
  }

  if (e.code === 'KeyQ') {
    if (okeyUI.hasOpenModal()) {
      return;
    }
    if (me.blackjack !== null) {
      net.send({ t: 'bj_kalk' });
      return;
    }
    if (me.yanci !== null) {
      net.send({ t: 'stand' });
      return;
    }
    if (okeyUI.isSpectating()) {
      okeyUI.setSpectating(false);
      return;
    }
    if (me.salon !== null) {
      net.send({ t: 'stand' });
      return;
    }
    if (me.tavlaSeat !== null) {
      net.send({ t: TAVLA_MSG.KALK });
      return;
    }
    if (me.seat !== null) {
      okeyUI.requestStand();
    }
    return;
  }

  if (e.code === 'KeyE') {
    if (isAdmin && tvController && isPlayerOnTvSofa(me)) {
      tvController.open();
      return;
    }
    // Okey masasında (oyuncu/yancı), salon koltuğunda veya izlerken E hiçbir şey yapmaz
    if (!isPlayerStanding(me) || !aimedTarget) {
      return;
    }
    if (isAdmin && tvController && aimedTarget.kind === 'tv' && aimedTarget.canTv) {
      tvController.open();
      return;
    }
    if (aimedTarget.kind === 'watch' && aimedTarget.canWatch) {
      okeyUI.setSpectating(true, aimedTarget.tableId);
      return;
    }
    if (aimedTarget.canSit) {
      if (aimedTarget.kind === 'salon') {
        net.send({ t: 'sit', salon: aimedTarget.index });
      } else if (aimedTarget.kind === 'yanci') {
        net.send({
          t: 'yanci_otur',
          masa: aimedTarget.tableId,
          koltuk: aimedTarget.index,
        });
      } else if (aimedTarget.kind === 'blackjack') {
        net.send({ t: 'bj_otur', koltuk: aimedTarget.index });
      } else if (aimedTarget.kind === 'tavla_seat') {
        net.send({ t: TAVLA_MSG.OTUR, masa: aimedTarget.tableId, koltuk: aimedTarget.index });
      } else if (aimedTarget.kind === 'seat') {
        net.send({ t: 'sit', masa: aimedTarget.tableId, seat: aimedTarget.index });
      }
      return;
    }
    if (aimedTarget.kind === 'player' && aimedTarget.canTea && aimedTarget.player) {
      ikram.sendIkram(aimedTarget.player.id, 'cay');
    }
    return;
  }

  if (e.code === 'KeyF') {
    if (
      isPlayerStanding(me) &&
      aimedTarget &&
      aimedTarget.kind === 'player' &&
      aimedTarget.canPunch &&
      aimedTarget.player
    ) {
      if (now - lastPunchSentAt >= INTERACT.PUNCH_COOLDOWN_MS) {
        lastPunchSentAt = now;
        me.avatar.triggerPunch();
        efektler.punch(me, null, { impact: false }); // yalnız whoosh; darbe sunucu onayından gelir
        net.send({ t: 'punch', target: aimedTarget.player.id });
      }
    }
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

// --- Ana Oyun Döngüsü ---
let lastTime = performance.now();

function updateLocalMovement(me, dt, now) {
  if (
    me.seat !== null ||
    me.salon !== null ||
    me.yanci !== null ||
    me.blackjack !== null ||
    me.tavlaSeat !== null
  ) {
    me.anim = 'sit';
    me.speed = 0;
    return;
  }

  const fwdX = -Math.sin(camYaw);
  const fwdZ = -Math.cos(camYaw);
  const rightX = Math.cos(camYaw);
  const rightZ = -Math.sin(camYaw);

  let mx = 0;
  let mz = 0;

  if (keys.has('KeyW') || keys.has('ArrowUp')) {
    mx += fwdX;
    mz += fwdZ;
  }
  if (keys.has('KeyS') || keys.has('ArrowDown')) {
    mx -= fwdX;
    mz -= fwdZ;
  }
  if (keys.has('KeyD') || keys.has('ArrowRight')) {
    mx += rightX;
    mz += rightZ;
  }
  if (keys.has('KeyA') || keys.has('ArrowLeft')) {
    mx -= rightX;
    mz -= rightZ;
  }

  const len = Math.hypot(mx, mz);
  if (len > 0.001) {
    mx /= len;
    mz /= len;
    const isRunning = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const moveSpeed = isRunning ? 6.8 : 4.0;

    const prevX = me.x;
    const prevZ = me.z;
    me.x += mx * moveSpeed * dt;
    me.z += mz * moveSpeed * dt;
    resolvePlayerCollisions(me, { x: prevX, z: prevZ });

    const targetYaw = Math.atan2(mx, mz);
    me.ry = lerpAngle(me.ry, targetYaw, 1 - Math.exp(-15 * dt));
    me.anim = 'walk';
    me.speed = moveSpeed;
    if (!standingHintDone && isPlayerStanding(me)) {
      standingWalkAccumSec += dt;
      if (standingWalkAccumSec >= 1.5) {
        markStandingHintDone();
      }
    }
  } else {
    me.anim = 'idle';
    me.speed = 0;
  }

  if (me.anim === 'walk') {
    wasMoving = true;
    stopConfirmAt = null;
  }

  // Ortalama 25 Hz birikimli konum bildirimi (30/sn sınırını aşmaz; durunca ~250 ms sonra onay ve duruyorken ~1 sn'de bir tazeleme)
  const rx = round3(me.x);
  const rz = round3(me.z);
  const rry = round3(me.ry);
  const changed =
    rx !== lastSentMoveX ||
    rz !== lastSentMoveZ ||
    rry !== lastSentMoveRy ||
    me.anim !== lastSentMoveAnim;

  const stopConfirmDue = !changed && stopConfirmAt !== null && now >= stopConfirmAt;
  const idleHeartbeatDue =
    !changed && me.anim === 'idle' && now - lastMovePacketAt >= MOVE_IDLE_HEARTBEAT_MS;

  if ((changed || stopConfirmDue || idleHeartbeatDue) && now - lastMoveSentAt >= MOVE_SEND_INTERVAL_MS) {
    if (now - lastMoveSentAt > MOVE_CATCHUP_MAX_MS) {
      lastMoveSentAt = now;
    } else {
      lastMoveSentAt += MOVE_SEND_INTERVAL_MS;
    }
    lastMovePacketAt = now;
    lastSentMoveX = rx;
    lastSentMoveZ = rz;
    lastSentMoveRy = rry;
    lastSentMoveAnim = me.anim;
    if (me.anim === 'idle' && wasMoving) {
      wasMoving = false;
      stopConfirmAt = now + MOVE_STOP_CONFIRM_MS;
    } else if (stopConfirmDue) {
      stopConfirmAt = null;
    }
    net.send({
      t: 'move',
      x: rx,
      z: rz,
      ry: rry,
      anim: me.anim,
    });
  }
}

function updateInteractions(me) {
  aimedTarget = null;

  if (!me) {
    targetHighlight.update(null);
    ui.setOkeyPanel(false, 0);
    ui.setHint('');
    return;
  }

  ui.setOkeyPanel(false, seatedCount);

  // İzleyici izlediği masadan uzaklaşırsa izleme ekranı otomatik kapanır
  if (okeyUI.isSpectating()) {
    const specTableId = okeyUI.getSpectatingTableId();
    const specTable = OKEY_TABLES[specTableId];
    const specDist = specTable ? Math.hypot(specTable.x - me.x, specTable.z - me.z) : Infinity;
    if (!specTable || !okeyUI.hasActiveGame(specTableId) || specDist > INTERACT.WATCH_RANGE + 1.5) {
      okeyUI.setSpectating(false);
    }
  }

  if (!standingHintDone) {
    if (
      me.seat !== null ||
      me.salon !== null ||
      me.yanci !== null ||
      me.blackjack !== null ||
      me.tavlaSeat !== null ||
      (standingHintJoinedAt !== null && performance.now() - standingHintJoinedAt >= 12000)
    ) {
      markStandingHintDone();
    }
  }

  const standing = isPlayerStanding(me);
  const settingsOpen = Boolean(settingsPanel && settingsPanel.isOpen());
  const tvOpen = Boolean(tvController && tvController.isOpen());
  if (standing && !settingsOpen && !tvOpen) {
    const effectiveBlackjackOccupied = blackjackOccupied.map((occ, i) =>
      occ ?? (blackjackLeaving[i] ? '__leaving__' : null)
    );
    camera.getWorldDirection(aimRayDir);
    aimedTarget = pickCrosshairTarget({
      rayOrigin: camera.position,
      rayDir: aimRayDir,
      me,
      players: players.values(),
      tables: OKEY_TABLES,
      tableSeatsOccupied,
      tableYanciOccupied,
      loungeSeats: LOUNGE_SEATS,
      loungeOccupied,
      blackjackSeats: BLACKJACK_SEAT_SPOTS,
      blackjackOccupied: effectiveBlackjackOccupied,
      tavlaTables: TAVLA_TABLES,
      tavlaSeatsOccupied,
      hasActiveGame: (ti) => okeyUI.hasActiveGame(ti),
      isGameFinished: (ti) => okeyUI.isGameFinished(ti),
      tvTarget: isAdmin ? TV_SCREEN_TARGET : null,
    });
    if (!aimedTarget) {
      aimedTarget = pickProximitySeat({
        me,
        tables: OKEY_TABLES,
        tableSeatsOccupied,
        loungeSeats: LOUNGE_SEATS,
        loungeOccupied,
        blackjackSeats: BLACKJACK_SEAT_SPOTS,
        blackjackOccupied: effectiveBlackjackOccupied,
        tavlaTables: TAVLA_TABLES,
        tavlaSeatsOccupied,
      });
    }
  }

  const aimedPlayerId =
    aimedTarget && aimedTarget.kind === 'player' && aimedTarget.player
      ? aimedTarget.player.id
      : null;

  // Vurgulama etiketlerini yalnız crosshair hedefi için güncelle
  for (const p of players.values()) {
    if (p.id === myId) continue;
    p.avatar.setLabel(
      p.name,
      p.teaGiven,
      aimedPlayerId !== null && p.id === aimedPlayerId,
      p.away
    );
  }

  // Sandalye / yancı taburesi / salon koltuğu / aktif masa kenar vurgusu
  targetHighlight.update(aimedTarget && aimedTarget.kind !== 'player' ? aimedTarget : null);

  if (me.seat !== null || me.tavlaSeat !== null) {
    // 2D Okey / Tavla HUD açıkken alt ipucu çubuğu çakışmaması için gizlenir
    ui.setHint('');
    return;
  }

  if (me.blackjack !== null) {
    // Blackjack HUD alt yarıda açıkken alt ipucu çubuğu çakışmaması için gizlenir
    ui.setHint('');
    return;
  }

  if (me.yanci !== null) {
    if (okeyUI.hasActiveGame(me.yanciTableId)) {
      ui.setHint('');
    } else {
      ui.setHint('Q: Kalk (Yancı)', false);
    }
    return;
  }

  if (me.salon !== null) {
    if (isAdmin && tvController && isPlayerOnTvSofa(me)) {
      ui.setHint(
        tvController.isOn() ? 'E: TV İzle  ·  Q: Kalk' : 'E: TV Aç  ·  Q: Kalk',
        false
      );
    } else {
      ui.setHint('Q: Kalk', false);
    }
    return;
  }

  if (okeyUI.isSpectating()) {
    ui.setHint('');
    return;
  }

  if (aimedTarget) {
    if (aimedTarget.kind === 'tv') {
      ui.setHint(
        tvController && tvController.isOn() ? 'E / Tıkla: TV İzle' : 'E / Tıkla: TV Aç',
        false
      );
    } else if (aimedTarget.kind === 'watch') {
      ui.setHint('E: İzle', false);
    } else if (aimedTarget.kind === 'yanci') {
      ui.setHint('E: Yancı otur', false);
    } else if (aimedTarget.kind === 'tavla_seat') {
      ui.setHint('E: Otur (Tavla)', false);
    } else if (
      aimedTarget.kind === 'seat' ||
      aimedTarget.kind === 'salon' ||
      aimedTarget.kind === 'blackjack'
    ) {
      ui.setHint('E: Otur', false);
    } else if (aimedTarget.kind === 'player') {
      ui.setHint(aimedTarget.canPunch ? 'F: Yumruk  E: Çay ısmarla' : 'E: Çay ısmarla', false);
    } else {
      ui.setHint(standingHintDone ? '' : cameraControls.getStandingHint(), !standingHintDone);
    }
  } else {
    ui.setHint(standingHintDone ? '' : cameraControls.getStandingHint(), !standingHintDone);
  }
}

function updateCamera(me, dt) {
  const damp = 1 - Math.exp(-8 * dt);
  let targetFov = 55;

  const isTableSeated = Boolean(
    me && !(me.salon !== null && LOUNGE_SEATS[me.salon]) && (me.seat !== null || me.yanci !== null)
  );
  if (!isTableSeated) {
    seatZoom = 0;
    seatZoomTarget = 0;
    seatZoomKey = '';
  }

  if (!me) {
    // Giriş ekranı arkasında yavaş dönen manzara kamerası
    camYaw += dt * 0.12;
    desiredLookAt.set(OKEY_TABLE.x, 1.2, OKEY_TABLE.z);
    camTarget.lerp(desiredLookAt, damp);
    activeCamDist += (11.5 - activeCamDist) * damp;

    const horizDist = Math.cos(camPitch) * activeCamDist;
    desiredCamPos.set(
      camTarget.x + Math.sin(camYaw) * horizDist,
      camTarget.y + Math.sin(camPitch) * activeCamDist,
      camTarget.z + Math.cos(camYaw) * horizDist
    );
    constrainCameraToRoom(camTarget, desiredCamPos);
    camera.position.copy(desiredCamPos);
  } else if (me.salon !== null && LOUNGE_SEATS[me.salon]) {
    // Salon yerinde: oturanın arkasından, baktığı yöne (TV kanepelerinde TV'ye) dönük sabit kamera
    const s = LOUNGE_SEATS[me.salon];
    const fx = Math.sin(s.ry);
    const fz = Math.cos(s.ry);
    if (s.lookAt) desiredLookAt.set(s.lookAt.x, s.lookAt.y, s.lookAt.z);
    else desiredLookAt.set(s.x + fx * 4, 1.1, s.z + fz * 4);
    camTarget.lerp(desiredLookAt, damp);
    desiredCamPos.set(s.x - fx * 2.4, 2.0, s.z - fz * 2.4);
    seatedLookAt.set(s.x, 1.3, s.z);
    constrainCameraToRoom(seatedLookAt, desiredCamPos);
    const remDist = Math.hypot(desiredCamPos.x - s.x, desiredCamPos.z - s.z);
    if (remDist < 1.6) {
      // Duvara bitişik yerlerde (divan vb.) kamera baş hizasının ~0.4 m üstüne (lento altına kısıtlı) ve hafif öne alınır
      desiredCamPos.set(s.x + fx * 0.35, SIT_CLOSE_MIN_Y, s.z + fz * 0.35);
      constrainCameraToRoom(seatedLookAt, desiredCamPos);
    }
    camera.position.lerp(desiredCamPos, damp);
    constrainCameraToRoom(seatedLookAt, camera.position);
    clampCameraXZToRoom(camera.position);
    if (Math.hypot(camera.position.x - s.x, camera.position.z - s.z) < CAM_CLOSE_LIFT_FULL) {
      if (camera.position.y < SIT_CLOSE_MIN_Y) camera.position.y = SIT_CLOSE_MIN_Y;
    }
  } else if (me.blackjack !== null && BLACKJACK_SEAT_SPOTS[me.blackjack]) {
    // Blackjack taburesi: omzun biraz üstünden masanın ortasına (krupiye alanı) bakar
    const s = BLACKJACK_SEAT_SPOTS[me.blackjack];
    const dx = s.x - BJ_TABLE_FLAT_X;
    const dz = s.z - BJ_TABLE_Z;
    const r = Math.hypot(dx, dz) || 1;
    const ux = dx / r;
    const uz = dz / r;
    // Oyuncunun sağ omzu yönü (forward = (-ux, 0, -uz), right = forward × up = (uz, 0, -ux))
    const rx = uz;
    const rz = -ux;

    seatedLookAt.set(BJ_TABLE_FLAT_X + 0.45, BJ_TABLE_TOP_Y + 0.02, BJ_TABLE_Z);
    desiredCamPos.set(s.x + ux * 0.62 + rx * 0.2, 2.12, s.z + uz * 0.62 + rz * 0.2);
    camForward.subVectors(seatedLookAt, desiredCamPos).normalize();
    camRight.crossVectors(camForward, camUp).normalize();
    desiredCamPos.addScaledVector(camRight, parallaxX * 0.025);
    desiredCamPos.y += parallaxY * 0.015;

    constrainCameraToRoom(seatedLookAt, desiredCamPos);
    camera.position.lerp(desiredCamPos, damp);
    constrainCameraToRoom(seatedLookAt, camera.position);
    clampCameraXZToRoom(camera.position);
    camTarget.lerp(seatedLookAt, damp);
  } else if (me.seat !== null) {
    // Oturunca koltuğa özel 3D masa kamerası (göz hizası, FOV 55, hafif parallax)
    targetFov = SEATED_CAM_FOV;
    // En-boy oranı + yüksekliğe göre kadraj: ıstaka altta eylem çubuğunun üstünde, deste+gösterge ortada
    getSeatedCameraPose(
      me.seat,
      seatedCamPos,
      seatedLookAt,
      camera.aspect,
      me.tableId ?? 0,
      lastViewportH
    );
    camForward.subVectors(seatedLookAt, seatedCamPos).normalize();
    camRight.crossVectors(camForward, camUp).normalize();
    desiredCamPos.copy(seatedCamPos).addScaledVector(camRight, parallaxX * 0.025);
    desiredCamPos.y += parallaxY * 0.015;

    // Tekerlek yakınlaştırması (koltuk/masa değişince sıfırlanır)
    const zoomKey = `${me.tableId ?? 0}:${me.seat}`;
    if (zoomKey !== seatZoomKey) {
      seatZoomKey = zoomKey;
      seatZoom = 0;
      seatZoomTarget = 0;
    }
    seatZoom += (seatZoomTarget - seatZoom) * (1 - Math.exp(-10 * dt));
    if (seatZoom > 0.0005) {
      const k = seatZoom;
      desiredCamPos.x += (seatZoomFocus.x - desiredCamPos.x) * k * SEAT_ZOOM_MOVE;
      desiredCamPos.z += (seatZoomFocus.z - desiredCamPos.z) * k * SEAT_ZOOM_MOVE;
      // Yükseklik daha az iner: masaya sürtünmeden üstten bakmaya devam eder
      desiredCamPos.y += (seatZoomFocus.y - desiredCamPos.y) * k * SEAT_ZOOM_MOVE * 0.55;
      seatedLookAt.lerp(seatZoomFocus, k * SEAT_ZOOM_LOOK);
    }

    constrainCameraToRoom(seatedLookAt, desiredCamPos);
    camera.position.lerp(desiredCamPos, damp);
    constrainCameraToRoom(seatedLookAt, camera.position);
    camTarget.lerp(seatedLookAt, damp);
  } else if (me.tavlaSeat !== null && Number.isInteger(me.tavlaTableId)) {
    // Tavla koltuğu: tahtayı üstten-önden gören masa kamerası + hafif parallax
    targetFov = SEATED_CAM_FOV;
    getTavlaSeatedCameraPose(me.tavlaTableId, me.tavlaSeat, seatedCamPos, seatedLookAt, camera.aspect);
    camForward.subVectors(seatedLookAt, seatedCamPos).normalize();
    camRight.crossVectors(camForward, camUp).normalize();
    desiredCamPos.copy(seatedCamPos).addScaledVector(camRight, parallaxX * 0.02);
    desiredCamPos.y += parallaxY * 0.012;
    constrainCameraToRoom(seatedLookAt, desiredCamPos);
    camera.position.lerp(desiredCamPos, damp);
    constrainCameraToRoom(seatedLookAt, camera.position);
    clampCameraXZToRoom(camera.position);
    camTarget.lerp(seatedLookAt, damp);
  } else if (me.yanci !== null) {
    // Yancı oturunca izlenen oyuncunun omzu hizasından masa + ıstaka kamerası
    targetFov = 62;
    getYanciCameraPose(me.yanci, seatedCamPos, seatedLookAt, camera.aspect, me.yanciTableId ?? 0);
    camForward.subVectors(seatedLookAt, seatedCamPos).normalize();
    camRight.crossVectors(camForward, camUp).normalize();
    desiredCamPos.copy(seatedCamPos).addScaledVector(camRight, parallaxX * 0.025);
    desiredCamPos.y += parallaxY * 0.015;

    const zoomKey = `y:${me.yanciTableId ?? 0}:${me.yanci}`;
    if (zoomKey !== seatZoomKey) {
      seatZoomKey = zoomKey;
      seatZoom = 0;
      seatZoomTarget = 0;
    }
    seatZoom += (seatZoomTarget - seatZoom) * (1 - Math.exp(-10 * dt));
    if (seatZoom > 0.0005) {
      const k = seatZoom;
      desiredCamPos.x += (seatZoomFocus.x - desiredCamPos.x) * k * SEAT_ZOOM_MOVE;
      desiredCamPos.z += (seatZoomFocus.z - desiredCamPos.z) * k * SEAT_ZOOM_MOVE;
      desiredCamPos.y += (seatZoomFocus.y - desiredCamPos.y) * k * SEAT_ZOOM_MOVE * 0.55;
      seatedLookAt.lerp(seatZoomFocus, k * SEAT_ZOOM_LOOK);
    }

    constrainCameraToRoom(seatedLookAt, desiredCamPos);
    camera.position.lerp(desiredCamPos, damp);
    constrainCameraToRoom(seatedLookAt, camera.position);
    camTarget.lerp(seatedLookAt, damp);
  } else if (okeyUI.isSpectating()) {
    // İzleyici kamerası: izlenen masaya ~45° yukarıdan bakar
    const specTableId = okeyUI.getSpectatingTableId();
    const specTable = OKEY_TABLES[specTableId] || OKEY_TABLE;
    const specPitch = Math.PI / 4;
    const specDist = specTable.width * 1.5; // masa boyutuyla ölçeklenir (2.2 m -> 3.3)
    desiredLookAt.set(specTable.x, TABLE_Y, specTable.z);
    camTarget.lerp(desiredLookAt, damp);
    const specHoriz = Math.cos(specPitch) * specDist;
    desiredCamPos.set(
      camTarget.x + Math.sin(camYaw) * specHoriz,
      camTarget.y + Math.sin(specPitch) * specDist,
      camTarget.z + Math.cos(camYaw) * specHoriz
    );
    constrainCameraToRoom(camTarget, desiredCamPos);
    camera.position.lerp(desiredCamPos, damp);
    constrainCameraToRoom(camTarget, camera.position);
  } else {
    // Ayakta yürürken sağ omuz üstü takip kamerası (crosshair kendi kafanın üstüne düşmez)
    const rightX = Math.cos(camYaw);
    const rightZ = -Math.sin(camYaw);
    const shoulderY = 1.35 + CAM_SHOULDER_UP;
    camOrigin.set(me.x, shoulderY, me.z);
    desiredLookAt.set(
      me.x + rightX * CAM_SHOULDER_RIGHT,
      shoulderY,
      me.z + rightZ * CAM_SHOULDER_RIGHT
    );
    constrainCameraToRoom(camOrigin, desiredLookAt);
    clampCameraXZToRoom(desiredLookAt);
    shoulderOrigin.copy(desiredLookAt);
    activeCamDist += (camDistance - activeCamDist) * damp;

    const horizDist = Math.cos(camPitch) * activeCamDist;
    desiredCamPos.set(
      shoulderOrigin.x + Math.sin(camYaw) * horizDist,
      shoulderOrigin.y + Math.sin(camPitch) * activeCamDist,
      shoulderOrigin.z + Math.cos(camYaw) * horizDist
    );
    // Kamera çarpışması: dış/iç duvarların gerisine veya tavanın üstüne geçmez, hedefe doğru yaklaşır
    constrainCameraToRoom(shoulderOrigin, desiredCamPos);
    // Omuz pivotu duvar tarafına düşüp kamera pivota kadar çekildiyse (salonda iç duvara yaslanma),
    // oyuncu merkezinden aynı açıyla dene; daha uzun mesafe veriyorsa pivotu merkeze al (kamera kafa içine çökmesin)
    const shoulderDist = desiredCamPos.distanceTo(shoulderOrigin);
    if (shoulderDist < activeCamDist * 0.5) {
      altCamPos.set(
        camOrigin.x + Math.sin(camYaw) * horizDist,
        camOrigin.y + Math.sin(camPitch) * activeCamDist,
        camOrigin.z + Math.cos(camYaw) * horizDist
      );
      constrainCameraToRoom(camOrigin, altCamPos);
      if (altCamPos.distanceTo(camOrigin) > shoulderDist + 0.3) {
        desiredCamPos.copy(altCamPos);
        shoulderOrigin.copy(camOrigin);
        desiredLookAt.copy(camOrigin);
      }
    }

    // Duvara/kapı kasasına yaslanınca kamera kafa içine girmesin: yakın mesafede baş üstüne çıkar (lento altına kısıtlı)
    const constrainedHoriz = Math.hypot(desiredCamPos.x - me.x, desiredCamPos.z - me.z);
    if (constrainedHoriz < CAM_CLOSE_LIFT_START) {
      const rawT = clamp(
        (CAM_CLOSE_LIFT_START - constrainedHoriz) / (CAM_CLOSE_LIFT_START - CAM_CLOSE_LIFT_FULL),
        0,
        1
      );
      const liftT = rawT * rawT * (3 - 2 * rawT);
      if (desiredCamPos.y < STAND_CLOSE_MIN_Y) {
        desiredCamPos.y += (STAND_CLOSE_MIN_Y - desiredCamPos.y) * liftT;
      }
      // Yakın mesafede bakış yönü (camYaw, camPitch) korunur
      const cosP = Math.cos(camPitch);
      const lookAhead = 4.0;
      const fwdLookX = desiredCamPos.x - Math.sin(camYaw) * cosP * lookAhead;
      const fwdLookY = desiredCamPos.y - Math.sin(camPitch) * lookAhead;
      const fwdLookZ = desiredCamPos.z - Math.cos(camYaw) * cosP * lookAhead;
      desiredLookAt.x += (fwdLookX - desiredLookAt.x) * liftT;
      desiredLookAt.y += (fwdLookY - desiredLookAt.y) * liftT;
      desiredLookAt.z += (fwdLookZ - desiredLookAt.z) * liftT;
    }

    camTarget.lerp(desiredLookAt, damp);
    camera.position.lerp(desiredCamPos, damp);
    // Lerp sonrası gerçek kamera konumuna aynı kısıt: içe çekme anlık, uzaklaşma lerp
    constrainCameraToRoom(shoulderOrigin, camera.position);
    clampCameraXZToRoom(camera.position);

    if (Math.hypot(camera.position.x - me.x, camera.position.z - me.z) < CAM_CLOSE_LIFT_FULL) {
      if (camera.position.y < STAND_CLOSE_MIN_Y) camera.position.y = STAND_CLOSE_MIN_Y;
    }
  }

  if (Math.abs(camera.fov - targetFov) > 0.02) {
    camera.fov += (targetFov - camera.fov) * damp;
    camera.updateProjectionMatrix();
  }

  camera.lookAt(camTarget);
}

function animate(now) {
  requestAnimationFrame(animate);
  const rawDtMs = now - lastTime;
  const dt = Math.min(0.05, Math.max(0, rawDtMs / 1000));
  lastTime = now;

  if (rawDtMs > BG_FRAME_GAP_MS) {
    pendingPingId = null;
    snapAllRemotePlayers(now);
  }

  updatePingLoop(now);

  const me = myId ? players.get(myId) : null;
  const isStanding = isPlayerStanding(me);
  if (!isStanding && document.pointerLockElement === renderer.domElement) {
    ignoreNextPointerUnlock = true;
  }
  cameraControls.setStanding(isStanding);
  syncCameraSuspension();

  if (me) {
    updateLocalMovement(me, dt, now);
  }

  // Masada oturan/izleyen için aynı masadaki diğer avatarlar soluklaşır (UI-2)
  let peerViewTable = null;
  let peerViewSeat = 0;
  let peerViewerIsYanci = false;
  if (me && me.salon === null && me.seat !== null && Number.isInteger(me.tableId)) {
    peerViewTable = me.tableId;
    peerViewSeat = me.seat;
  } else if (me && me.salon === null && me.yanci !== null && Number.isInteger(me.yanciTableId)) {
    peerViewTable = me.yanciTableId;
    peerViewSeat = me.yanci;
    peerViewerIsYanci = true;
  }

  // Tüm oyuncuların konum, zaman damgalı ara değerleme ve prosedürel animasyonlarını güncelle
  for (const p of players.values()) {
    if (p.id !== myId && p.interp) {
      const pose = p.interp.sample(now);
      if (pose) {
        p.x = pose.x;
        p.z = pose.z;
        p.ry = pose.ry;
        p.anim = pose.anim;
        p.speed = pose.speed;
      }
    }

    p.avatar.group.position.set(p.x, 0, p.z);
    p.avatar.group.rotation.y = p.ry;
    if (p.id !== myId) {
      let opacity = tablePeerOpacity(p, peerViewTable, peerViewSeat, peerViewerIsYanci);
      if (
        me &&
        me.tavlaSeat !== null &&
        Number.isInteger(me.tavlaTableId) &&
        p.tavlaTableId === me.tavlaTableId
      ) {
        opacity = TABLE_PEER_ACROSS_OPACITY;
      }
      p.avatar.setVisibility(true, opacity);
    }
    p.avatar.update(dt, p.anim, p.speed);
  }

  updateCamera(me, dt);
  camera.updateMatrixWorld();
  // Kamera bir vantilatör/avize/hoparlörün hemen yanına/üstüne gelince sarkan tavan öğeleri gizlenir; görünürken vantilatörler döner
  world.updateCeilingForCamera(camera.position);
  world.update(dt);
  updateLocalAvatarVisibility(me);
  updateInteractions(me);

  for (let i = 0; i < OKEY_TABLES.length; i++) {
    const okeyVm = okeyUI.buildViewModel(i);
    world.setOkeyDecorVisible(i, !okeyVm.hasActiveGame);
    const t3d = tables3d[i];
    if (t3d) {
      t3d.setSeatedView(Boolean(me && me.seat !== null && me.tableId === i));
      t3d.update(okeyVm, dt);
    }
  }

  if (bjTable3D) {
    bjTable3D.tick(now);
  }
  for (let i = 0; i < tavlaBoards.length; i++) {
    tavlaBoards[i].tick(now);
  }

  for (let i = 0; i < tableLamps.length; i++) {
    tableLamps[i].visible = tableLamps[i].intensity > 0;
  }

  teaFlights.update(dt, getAvatarById);
  try {
    efektler.update(players, myId);
  } catch (e) {
    // ses hatası render döngüsünü durdurmasın; en fazla bir kez logla
    if (!efektlerHataLog) {
      efektlerHataLog = true;
      console.warn('efektler.update hata:', e);
    }
  }
  ikram.update(now);

  if (!webglContextLost) {
    syncRendererViewport();
    perf.beginRender();
    renderer.render(scene, camera);
    perf.endRender();
  }
}

function startDiscordAuth() {
  ui.setDiscordStatus("Discord'a bağlanılıyor…");
  bootDiscord()
    .then((session) => {
      if (!session) return;
      ui.setDiscordStatus('Oyun sunucusuna bağlanılıyor…');
      net.connectDiscord({
        accessToken: session.accessToken,
        instanceId: session.instanceId,
      });
      onParticipantsUpdate(session.sdk, () => net.notifyParticipantsChanged());
    })
    .catch((err) => {
      const safeStep = err && typeof err.step === 'string' ? err.step : 'unknown';
      console.warn('Discord başlatma hatası (adım):', safeStep);
      ui.setDiscordError(err);
    });
}

// 3D sahne ve render döngüsü Discord girişinden bağımsız ve önce başlar
requestAnimationFrame(animate);
// S5 giriş videosu dünya yüklenirken üstte oynar; hata verse de oyun açılışı sürer
try {
  playIntro();
} catch {
  // intro isteğe bağlıdır
}
if (inDiscord) {
  startDiscordAuth();
}
