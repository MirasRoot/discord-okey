import * as THREE from 'three';
import { createAdminPanel } from './admin.js';
import { createAvatar } from './avatar.js';
import { createCameraControls } from './camera-controls.js';
import { INTERACT, LOUNGE_SEATS, MAP_LIMIT, OKEY_TABLE, OKEY_TABLES, WALL_INNER } from './constants.js';
import { bootDiscord, isInDiscord, onParticipantsUpdate } from './discord.js';
import { createIkram } from './ikram.js';
import { createRemoteInterp, lerpAngle } from './interp.js';
import { createNetClient } from './net.js';
import { createOkeyTable3D } from './okey-table3d.js';
import { TABLE_Y, getSeatedCameraPose, getYanciCameraPose } from './okey-tiles.js';
import { createOkeyUI } from './okey-ui.js';
import { adjustTableNameplates } from './okey-hud.js';
import { isSoundMuted, setSoundMuted, setSoundVolume } from './okey-sound.js';
import { createSettingsPanel, settings } from './settings.js';
import { createTeaFlightManager } from './tea.js';
import { createUI } from './ui.js';
import { createPerfAndQuality } from './perf.js';
import { buildWorld, isLowEnd, resolvePlayerCollisions } from './world.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

// --- Sahne ve Renderer ---
const container = document.getElementById('app');
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 120);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
container.appendChild(renderer.domElement);

const world = buildWorld(scene);
setSoundVolume(settings.getKey('sesSeviyesi'));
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
const teaFlights = createTeaFlightManager(scene);

// --- Oyun Durumu ---
const players = new Map(); // id -> oyuncu kaydı
const tableSeatsOccupied = OKEY_TABLES.map(() => [null, null, null, null]);
const tableYanciOccupied = OKEY_TABLES.map(() => null); // masa başına en fazla 1 yancı: { id, seat, name } | null
// Salon oturma yerleri (okey dışı): dizin -> oyuncu id
const loungeOccupied = LOUNGE_SEATS.map(() => null);
// En yakın boş yer aramasında her karede nesne üretmemek için hazır hedefler
const LOUNGE_TARGETS = LOUNGE_SEATS.map((s) => ({ kind: 'salon', index: s.index, x: s.x, z: s.z }));
const seenIds = new Set();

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

// Mevcut etkileşim hedefleri (her karede güncellenir)
let nearestPlayer = null;
let nearestPlayerDist = Infinity;
let nearestEmptySeat = null;
let nearestSeatDist = Infinity;
let nearestWatchTableId = null;
let ePrefersSit = false;
let ePrefersWatch = false;

// --- Kamera ve Giriş Kontrolleri ---
const inDiscord = isInDiscord();
const keys = new Set();

let camYaw = 0;
let camPitch = 0.48;
let camDistance = 8.4;
let activeCamDist = 8.4;

// Her karede yeni Vector3 üretmemek için önceden ayrılmış vektörler
const camTarget = new THREE.Vector3(OKEY_TABLE.x, 1.1, OKEY_TABLE.z);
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
let adminPanel = null;
let settingsPanel = null;
let ikram = null;

function syncCameraSuspension() {
  const uiOpen = Boolean(
    (settingsPanel && settingsPanel.isOpen()) || (ikram && ikram.isOpen())
  );
  cameraControls.setSuspended(uiOpen);
}


const cameraControls = createCameraControls({
  domElement: renderer.domElement,
  inDiscord,
  onLook(dYaw, dPitch) {
    camYaw -= dYaw;
    camPitch = clamp(camPitch + dPitch, 0.15, 1.15);
  },
  getSensitivity: () => settings.getKey('fareHassasiyeti'),
  onParallax(px, py) {
    parallaxX = px;
    parallaxY = py;
  },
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
    if (me && (me.salon !== null || okeyUI.isSpectating())) return;
    e.preventDefault();
    camDistance = clamp(camDistance + e.deltaY * 0.005, 4.5, 14.0);
  },
  { passive: false }
);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

window.addEventListener('blur', () => {
  keys.clear();
  for (let i = 0; i < tables3d.length; i++) tables3d[i].cancelDrag();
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

function getPlayerTableId(p) {
  if (!p) return null;
  if (p.seat !== null && p.tableId !== null) return p.tableId;
  if (p.yanci !== null && p.yanciTableId !== null) return p.yanciTableId;
  return null;
}

// Kamera dış duvarların içinde kalır: origin -> pos doğrusu duvar düzlemini geçiyorsa pos öne çekilir
const CAM_WALL_LIMIT = WALL_INNER - 0.3;
const HEAD_CENTER_STAND = 1.56;
const HEAD_TOP_STAND = 1.79;
const HEAD_CENTER_SIT = 1.39;
const HEAD_TOP_SIT = 1.62;
const CAM_CLOSE_HEAD_CLEARANCE = 0.4; // yakın mesafede kamerayı baş hizasının ~0.4 m üstüne çıkar
const CAM_CLOSE_LIFT_START = 1.4;
const CAM_CLOSE_LIFT_FULL = 0.9;
const AVATAR_FADE_DIST = 0.9;
const AVATAR_HIDE_DIST = 0.5;
const AVATAR_FADE_OPACITY = 0.25;

function constrainCameraToRoom(origin, pos) {
  let t = 1;
  const L = CAM_WALL_LIMIT;
  const dx = pos.x - origin.x;
  const dz = pos.z - origin.z;
  if (pos.x > L && dx > 1e-6) t = Math.min(t, (L - origin.x) / dx);
  else if (pos.x < -L && dx < -1e-6) t = Math.min(t, (-L - origin.x) / dx);
  if (pos.z > L && dz > 1e-6) t = Math.min(t, (L - origin.z) / dz);
  else if (pos.z < -L && dz < -1e-6) t = Math.min(t, (-L - origin.z) / dz);
  if (t < 1) {
    t = Math.max(0, t);
    pos.set(origin.x + dx * t, origin.y + (pos.y - origin.y) * t, origin.z + dz * t);
  }
}

function clampCameraXZToRoom(pos) {
  pos.x = clamp(pos.x, -CAM_WALL_LIMIT, CAM_WALL_LIMIT);
  pos.z = clamp(pos.z, -CAM_WALL_LIMIT, CAM_WALL_LIMIT);
}

function updateLocalAvatarVisibility(me) {
  if (!me) return;
  // Okey masasında (oyuncu veya yancı olarak) otururken kendi avatarım masa kamerasını kapatmasın diye gizlenir
  if (me.seat !== null || me.yanci !== null) {
    me.avatar.setVisibility(false);
    return;
  }
  const isSitting = me.salon !== null;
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
    salon: extractSalon(data),
    away: isAway,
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
            mapLimit: MAP_LIMIT,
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
    if (settingsPanel && settingsPanel.isOpen()) settingsPanel.sync();
    ui.setReplaced(true);
  },
  onJoinError(mesaj, info) {
    const text = mesaj || 'Sunucuya katılınamadı.';
    if (inDiscord && info?.fatal) {
      joined = false;
      ui.setReconnecting(false);
      ui.setDiscordError(text);
      return;
    }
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

if (inDiscord) {
  ui.setDiscordStatus("Discord'a bağlanılıyor…");
  bootDiscord()
    .then((session) => {
      if (!session) return;
      joined = true;
      ui.hideLoginOverlay();
      net.connectDiscord({
        accessToken: session.accessToken,
        instanceId: session.instanceId,
      });
      onParticipantsUpdate(session.sdk, () => net.notifyParticipantsChanged());
    })
    .catch((err) => {
      const safeErr =
        err instanceof Error
          ? `${err.name}: ${err.message}`
          : typeof err?.message === 'string'
            ? err.message
            : 'Bilinmeyen Discord hatası';
      console.warn('Discord başlatma hatası:', safeErr);
      ui.setDiscordError('Discord bağlantısı kurulamadı. Lütfen tekrar deneyin.');
    });
}

const okeyUI = createOkeyUI({
  send: (payload) => net.send(payload),
  showToast: (message, variant) => ui.showToast(message, variant),
  onStand: () => net.send({ t: 'stand' }),
  showScoreIndicator: settings.getKey('puanGostergesi'),
});

settings.onChange((next, changed) => {
  if (changed.includes('sesSeviyesi')) setSoundVolume(next.sesSeviyesi);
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
  onOpenChange(open) {
    if (open) {
      keys.clear();
      if (ikram) ikram.close();
      if (document.exitPointerLock) document.exitPointerLock();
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
tables3d = OKEY_TABLES.map((table) => {
  const t3d = createOkeyTable3D({
    scene,
    camera,
    domElement: renderer.domElement,
    table,
    onIntent: (intent) => okeyUI.handleIntent(intent, table.id),
  });
  adjustTableNameplates(t3d.group);
  return t3d;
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
    return myTbl !== null && myTbl === getPlayerTableId(target);
  },
  isStanding: (me) =>
    Boolean(me && me.seat === null && me.salon === null && me.yanci === null && !okeyUI.isSpectating()),
  isBlockedByGame: (x, y) => tables3d.some((t) => t.pick(x, y) !== null),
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
        if (me.seat === null && me.yanci === null) {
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
    okeyUI.resetOnDisconnect();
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

      if (sp.id === myId) {
        let me = players.get(myId);
        if (!me) {
          me = addPlayer(sp);
        }
        me.name = sp.name;
        me.teaGiven = sp.teaGiven || 0;
        me.away = Boolean(sp.away);
        me.discordId = typeof sp.discord_id === 'string' ? sp.discord_id : null;
        me.engelli = Boolean(sp.engelli);

        // Oturma/kalkma durumu sunucudan senkronlanır
        if (
          seatInfo.tableId !== me.tableId ||
          seatInfo.seat !== me.seat ||
          salon !== me.salon ||
          yanciInfo.tableId !== me.yanciTableId ||
          yanciInfo.seat !== me.yanci
        ) {
          const salonSatDown = salon !== null && me.salon !== salon;
          me.tableId = seatInfo.tableId;
          me.seat = seatInfo.seat;
          me.yanciTableId = yanciInfo.tableId;
          me.yanci = yanciInfo.seat;
          me.salon = salon;
          me.x = sp.x;
          me.z = sp.z;
          if (salonSatDown) {
            // Kalkınca takip kamerası oturduğu yönün arkasından devam etsin
            camYaw = LOUNGE_SEATS[salon].ry + Math.PI;
          }
          if (me.seat !== null || me.salon !== null || me.yanci !== null) {
            me.ry = sp.ry;
            me.anim = 'sit';
          } else {
            me.anim = 'idle';
            resetLastSentMove();
          }
        }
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
        remote.salon = salon;
        remote.away = Boolean(sp.away);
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
            mapLimit: MAP_LIMIT,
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
    ui.setPlayerCount(players.size);
    syncOkeySeats();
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

  if (msg.t === 'punched') {
    const attacker = players.get(msg.from);
    const victim = players.get(msg.to);
    const recvNow = performance.now();

    if (attacker && (attacker.id !== myId || recvNow - lastPunchSentAt > 1500)) {
      attacker.avatar.triggerPunch();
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
      settingsPanel.toggle();
    }
    return;
  }

  if (settingsPanel && settingsPanel.isOpen()) {
    if (e.code === 'Escape' && !e.repeat) {
      settingsPanel.close();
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
    if (tables3d.some((t) => t.cancelDrag())) {
      return;
    }
    if (okeyUI.hasSelection()) {
      okeyUI.clearSelection();
      return;
    }
    if (settingsPanel) {
      settingsPanel.open();
    }
    return;
  }

  if (e.code === 'KeyQ') {
    if (okeyUI.hasOpenModal()) {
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
    if (me.seat !== null) {
      okeyUI.requestStand();
    }
    return;
  }

  if (e.code === 'KeyE') {
    if (
      me.seat === null &&
      me.salon === null &&
      me.yanci === null &&
      ePrefersWatch &&
      nearestWatchTableId !== null
    ) {
      okeyUI.setSpectating(true, nearestWatchTableId);
      return;
    }
    if (
      me.seat === null &&
      me.salon === null &&
      me.yanci === null &&
      ePrefersSit &&
      nearestEmptySeat
    ) {
      if (nearestEmptySeat.kind === 'salon') {
        net.send({ t: 'sit', salon: nearestEmptySeat.index });
      } else if (nearestEmptySeat.kind === 'yanci') {
        net.send({
          t: 'yanci_otur',
          masa: nearestEmptySeat.tableId,
          koltuk: nearestEmptySeat.index,
        });
      } else {
        net.send({ t: 'sit', masa: nearestEmptySeat.tableId, seat: nearestEmptySeat.index });
      }
      return;
    }
    if (nearestPlayer && nearestPlayerDist <= INTERACT.TEA_RANGE) {
      ikram.sendIkram(nearestPlayer.id, 'cay');
    }
    return;
  }

  if (e.code === 'KeyF') {
    if (
      me.seat === null &&
      me.salon === null &&
      me.yanci === null &&
      nearestPlayer &&
      nearestPlayerDist <= INTERACT.PUNCH_RANGE &&
      nearestPlayer.seat === null &&
      nearestPlayer.salon === null &&
      nearestPlayer.yanci === null
    ) {
      if (now - lastPunchSentAt >= INTERACT.PUNCH_COOLDOWN_MS) {
        lastPunchSentAt = now;
        me.avatar.triggerPunch();
        net.send({ t: 'punch', target: nearestPlayer.id });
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
  if (me.seat !== null || me.salon !== null || me.yanci !== null) {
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

    me.x += mx * moveSpeed * dt;
    me.z += mz * moveSpeed * dt;
    resolvePlayerCollisions(me);

    const targetYaw = Math.atan2(mx, mz);
    me.ry = lerpAngle(me.ry, targetYaw, 1 - Math.exp(-15 * dt));
    me.anim = 'walk';
    me.speed = moveSpeed;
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
  nearestPlayer = null;
  nearestPlayerDist = Infinity;
  nearestEmptySeat = null;
  nearestSeatDist = Infinity;
  nearestWatchTableId = null;
  ePrefersSit = false;
  ePrefersWatch = false;

  if (!me) {
    ui.setOkeyPanel(false, 0);
    ui.setHint('');
    return;
  }

  // En yakın oyuncuyu bul (<= 3 birim; away oyuncular hedef alınmaz)
  for (const p of players.values()) {
    if (p.id === myId || p.away) continue;
    const d = Math.hypot(p.x - me.x, p.z - me.z);
    if (d <= INTERACT.HIGHLIGHT_RANGE && d < nearestPlayerDist) {
      nearestPlayerDist = d;
      nearestPlayer = p;
    }
  }

  // Vurgulama etiketlerini güncelle
  for (const p of players.values()) {
    if (p.id === myId) continue;
    p.avatar.setLabel(
      p.name,
      p.teaGiven,
      nearestPlayer !== null && p.id === nearestPlayer.id,
      p.away
    );
  }

  ui.setOkeyPanel(false, seatedCount);

  if (me.seat !== null) {
    // 2D Okey masası alt yarıda açıkken alt ipucu çubuğu çakışmaması için gizlenir
    ui.setHint('');
    return;
  }

  if (me.yanci !== null) {
    ePrefersSit = false;
    ePrefersWatch = false;
    nearestEmptySeat = null;
    nearestWatchTableId = null;
    if (okeyUI.hasActiveGame(me.yanciTableId)) {
      ui.setHint('');
    } else {
      ui.setHint(nearestPlayer ? 'Q: Kalk  E: Çay ısmarla' : 'Q: Kalk (Yancı)', false);
    }
    return;
  }

  if (me.salon !== null) {
    ePrefersSit = false;
    ePrefersWatch = false;
    nearestEmptySeat = null;
    nearestWatchTableId = null;
    ui.setHint(nearestPlayer ? 'Q: Kalk  E: Çay ısmarla' : 'Q: Kalk', false);
    return;
  }

  // İzleyici izlediği masadan uzaklaşırsa izleme ekranı otomatik kapanır
  if (okeyUI.isSpectating()) {
    const specTableId = okeyUI.getSpectatingTableId();
    const specTable = OKEY_TABLES[specTableId];
    const specDist = specTable ? Math.hypot(specTable.x - me.x, specTable.z - me.z) : Infinity;
    if (!specTable || !okeyUI.hasActiveGame(specTableId) || specDist > INTERACT.WATCH_RANGE + 1.5) {
      okeyUI.setSpectating(false);
    } else {
      ui.setHint('');
      return;
    }
  }

  // Tüm masalardaki en yakın boş sandalyeyi bul (<= 2.5 birim)
  for (let ti = 0; ti < OKEY_TABLES.length; ti++) {
    const tbl = OKEY_TABLES[ti];
    const occ = tableSeatsOccupied[ti];
    for (let si = 0; si < tbl.seats.length; si++) {
      if (occ[si] !== null) continue;
      const s = tbl.seats[si];
      const d = Math.hypot(s.x - me.x, s.z - me.z);
      if (d <= INTERACT.SIT_RANGE && d < nearestSeatDist) {
        nearestSeatDist = d;
        nearestEmptySeat = s;
      }
    }
    if (
      tableYanciOccupied[ti] === null &&
      !okeyUI.isGameFinished(ti) &&
      Array.isArray(tbl.yanciSeats)
    ) {
      for (let si = 0; si < tbl.yanciSeats.length; si++) {
        if (occ[si] === null) continue;
        const ys = tbl.yanciSeats[si];
        const d = Math.hypot(ys.x - me.x, ys.z - me.z);
        if (d <= INTERACT.SIT_RANGE && d < nearestSeatDist) {
          nearestSeatDist = d;
          nearestEmptySeat = ys;
        }
      }
    }
  }

  // Salon oturma yerleri (divan, TV kanepeleri): okey koltuğuyla birlikte en yakını seçilir
  for (let i = 0; i < LOUNGE_TARGETS.length; i++) {
    if (loungeOccupied[i] !== null) continue;
    const s = LOUNGE_TARGETS[i];
    const d = Math.hypot(s.x - me.x, s.z - me.z);
    if (d <= INTERACT.SIT_RANGE && d < nearestSeatDist) {
      nearestSeatDist = d;
      nearestEmptySeat = s;
    }
  }

  // İzlenebilir en yakın aktif masayı bul
  let nearestWatchDist = Infinity;
  for (let ti = 0; ti < OKEY_TABLES.length; ti++) {
    if (!okeyUI.hasActiveGame(ti)) continue;
    const tbl = OKEY_TABLES[ti];
    const d = Math.hypot(tbl.x - me.x, tbl.z - me.z);
    if (d <= INTERACT.WATCH_RANGE && d < nearestWatchDist) {
      nearestWatchDist = d;
      nearestWatchTableId = ti;
    }
  }

  const canWatch = nearestWatchTableId !== null;
  ePrefersWatch = canWatch && nearestEmptySeat === null;
  ePrefersSit =
    !ePrefersWatch &&
    nearestEmptySeat !== null &&
    (nearestPlayer === null || nearestSeatDist <= nearestPlayerDist);

  const canPunch =
    nearestPlayer !== null &&
    nearestPlayerDist <= INTERACT.PUNCH_RANGE &&
    nearestPlayer.seat === null &&
    nearestPlayer.salon === null &&
    nearestPlayer.yanci === null;

  if (ePrefersWatch) {
    ui.setHint(canPunch ? 'F: Yumruk  E: İzle' : 'E: İzle', false);
  } else if (ePrefersSit) {
    const sitLabel =
      nearestEmptySeat && nearestEmptySeat.kind === 'yanci' ? 'E: Yancı otur' : 'E: Otur';
    ui.setHint(canPunch ? `F: Yumruk  ${sitLabel}` : sitLabel, false);
  } else if (nearestPlayer) {
    ui.setHint(canPunch ? 'F: Yumruk  E: Çay ısmarla' : 'E: Çay ısmarla', false);
  } else {
    ui.setHint(cameraControls.getStandingHint(), true);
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
      // Duvara bitişik yerlerde (divan vb.) kamera baş hizasının ~0.4 m üstüne ve hafif öne alınır
      desiredCamPos.set(s.x + fx * 0.35, HEAD_TOP_SIT + CAM_CLOSE_HEAD_CLEARANCE, s.z + fz * 0.35);
      constrainCameraToRoom(seatedLookAt, desiredCamPos);
    }
    camera.position.lerp(desiredCamPos, damp);
    clampCameraXZToRoom(camera.position);
    if (Math.hypot(camera.position.x - s.x, camera.position.z - s.z) < CAM_CLOSE_LIFT_FULL) {
      const minY = HEAD_TOP_SIT + CAM_CLOSE_HEAD_CLEARANCE;
      if (camera.position.y < minY) camera.position.y = minY;
    }
  } else if (me.seat !== null) {
    // Oturunca koltuğa özel 3D masa kamerası (FOV 62, hafif parallax)
    targetFov = 62;
    // En-boy oranına göre kadraj: ıstaka altta, deste+gösterge ortada, iki atık yığını görünür
    getSeatedCameraPose(me.seat, seatedCamPos, seatedLookAt, camera.aspect, me.tableId ?? 0);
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

    camera.position.lerp(desiredCamPos, damp);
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

    camera.position.lerp(desiredCamPos, damp);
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
  } else {
    // Ayakta yürürken normal takip kamerası
    desiredLookAt.set(me.x, 1.35, me.z);
    activeCamDist += (camDistance - activeCamDist) * damp;

    const horizDist = Math.cos(camPitch) * activeCamDist;
    desiredCamPos.set(
      me.x + Math.sin(camYaw) * horizDist,
      1.35 + Math.sin(camPitch) * activeCamDist,
      me.z + Math.cos(camYaw) * horizDist
    );
    // Kamera çarpışması: dış duvarın gerisine geçmez, oyuncuya doğru yaklaşır (lerp yumuşatır)
    constrainCameraToRoom(desiredLookAt, desiredCamPos);

    // Duvara yaslanınca kamera kafa içine girmesin: yakın mesafede baş hizasının ~0.4 m üstüne çıkar
    const constrainedHoriz = Math.hypot(desiredCamPos.x - me.x, desiredCamPos.z - me.z);
    if (constrainedHoriz < CAM_CLOSE_LIFT_START) {
      const rawT = clamp(
        (CAM_CLOSE_LIFT_START - constrainedHoriz) / (CAM_CLOSE_LIFT_START - CAM_CLOSE_LIFT_FULL),
        0,
        1
      );
      const liftT = rawT * rawT * (3 - 2 * rawT);
      const minY = HEAD_TOP_STAND + CAM_CLOSE_HEAD_CLEARANCE;
      if (desiredCamPos.y < minY) {
        desiredCamPos.y += (minY - desiredCamPos.y) * liftT;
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
    clampCameraXZToRoom(camera.position);

    if (Math.hypot(camera.position.x - me.x, camera.position.z - me.z) < CAM_CLOSE_LIFT_FULL) {
      const minY = HEAD_TOP_STAND + CAM_CLOSE_HEAD_CLEARANCE;
      if (camera.position.y < minY) camera.position.y = minY;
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
  const isStanding = Boolean(
    joined && me && me.seat === null && me.salon === null && me.yanci === null && !okeyUI.isSpectating()
  );
  cameraControls.setStanding(isStanding);
  syncCameraSuspension();

  if (me) {
    updateLocalMovement(me, dt, now);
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
      p.avatar.group.visible = true;
    }
    p.avatar.update(dt, p.anim, p.speed);
  }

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

  for (let i = 0; i < tableLamps.length; i++) {
    tableLamps[i].visible = tableLamps[i].intensity > 0;
  }

  teaFlights.update(dt, getAvatarById);
  ikram.update(now);
  updateCamera(me, dt);
  updateLocalAvatarVisibility(me);

  perf.beginRender();
  renderer.render(scene, camera);
  perf.endRender();
}

requestAnimationFrame(animate);
