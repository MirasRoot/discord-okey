// Kahvehane TV modülü (Faz 1: yalnız yönetici istemcisinde aktif, yerel 2D YouTube oynatıcı + 3D ekran dokusu).
// Saf yardımcılar DOM'a ve ağa dokunmaz (Node birim testlerinde doğrudan çalıştırılabilir).
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent / value ile yazılır.

import * as THREE from 'three';
import { INTERACT, TV_SPOT, WALL_INNER } from './constants.js';

export const YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

export const TV_SCREEN_TARGET = Object.freeze({
  x: TV_SPOT.x,
  y: TV_SPOT.y,
  z: -WALL_INNER + 0.105,
  width: TV_SPOT.width,
  height: TV_SPOT.height,
});

const TV_STYLE_ID = 'kahvehane-tv-styles';
const YOUTUBE_API_SRC = 'https://www.youtube.com/iframe_api';
const YOUTUBE_API_TIMEOUT_MS = 10000;
const DRAG_THRESHOLD_PX = 6;

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const ALLOWED_SHORT_HOSTS = new Set(['youtu.be', 'www.youtu.be']);

const YT_URL_PREFIX_RE =
  /^(?:(?:www\.|m\.|music\.)?youtube(?:-nocookie)?\.com|(?:www\.)?youtu\.be)\//i;

/**
 * Verilen dizgenin geçerli 11 karakterlik YouTube video ID'si olup olmadığını doğrular.
 */
export function isValidYouTubeVideoId(id) {
  return typeof id === 'string' && YOUTUBE_ID_RE.test(id);
}

/**
 * Doğrudan 11 karakterlik video ID'si ya da YouTube bağlantısından
 * (youtu.be/, watch?v=, /embed/, /shorts/) video ID'si ayıklar ve doğrular.
 * Geçersizse null döner.
 */
export function extractYouTubeVideoId(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (YOUTUBE_ID_RE.test(trimmed)) {
    return trimmed;
  }

  let candidateUrl = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidateUrl)) {
    if (!YT_URL_PREFIX_RE.test(candidateUrl)) {
      return null;
    }
    candidateUrl = `https://${candidateUrl}`;
  }

  let parsed;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);
  let extracted = null;

  if (ALLOWED_SHORT_HOSTS.has(host)) {
    extracted = segments[0] || null;
  } else if (ALLOWED_YT_HOSTS.has(host)) {
    const first = (segments[0] || '').toLowerCase();
    if (first === 'watch') {
      extracted = parsed.searchParams.get('v');
    } else if (first === 'embed' || first === 'shorts') {
      extracted = segments[1] || null;
    }
  }

  return isValidYouTubeVideoId(extracted) ? extracted : null;
}

/**
 * YouTube IFrame API onError kodlarını okunur Türkçe hata mesajına çevirir.
 */
export function getYouTubeErrorMessage(code) {
  const num = typeof code === 'number' ? code : Number(code);
  if (num === 101 || num === 150) {
    return 'Bu video gömülü oynatmaya kapalı';
  }
  if (num === 2) {
    return 'Geçersiz video';
  }
  if (num === 5) {
    return 'HTML5 oynatıcı hatası oluştu';
  }
  if (num === 100) {
    return 'Video bulunamadı veya gizli';
  }
  if (Number.isFinite(num)) {
    return `Video oynatılamadı (hata kodu: ${num})`;
  }
  return 'Video oynatılamadı';
}

/**
 * Ayarlardaki Ana ses değerini (0..1) YouTube setVolume aralığına (0..100 tam sayı) çevirir.
 */
export function masterVolumeToYouTube(sesSeviyesi) {
  if (typeof sesSeviyesi !== 'number' || !Number.isFinite(sesSeviyesi)) return 0;
  const clamped = Math.max(0, Math.min(1, sesSeviyesi));
  return Math.round(clamped * 100);
}

/**
 * 3D TV ekranındaki durum yazısını döndürür. Yönetici değilse null (eski doku korunur).
 */
export function getTvScreenText({ isAdmin = false, isOn = false } = {}) {
  if (!isAdmin) return null;
  return isOn ? 'TV AÇIK — izlemek için tıkla/E' : 'TV';
}

/**
 * Oyuncunun TV karşısındaki kanepelerden birinde (salon 3..6) oturup oturmadığını döndürür.
 */
export function isPlayerOnTvSofa(me) {
  return Boolean(me && Number.isInteger(me.salon) && me.salon >= 3 && me.salon <= 6);
}

let ytApiPromise = null;

function ensureYouTubeIframeApi() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Tarayıcı ortamı yok'));
  }
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const prevReady = window.onYouTubeIframeAPIReady;

    function finishOk() {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      resolve(window.YT);
    }

    function finishErr(err) {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      ytApiPromise = null;
      reject(err);
    }

    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === 'function') {
        try {
          prevReady();
        } catch {
          // Önceki geri çağırım hatasını yok say
        }
      }
      if (window.YT && typeof window.YT.Player === 'function') {
        finishOk();
      } else {
        finishErr(new Error('YouTube API yüklenemedi'));
      }
    };

    const existing = document.querySelector(`script[src="${YOUTUBE_API_SRC}"]`);
    if (!existing) {
      const script = document.createElement('script');
      script.src = YOUTUBE_API_SRC;
      script.async = true;
      script.addEventListener('error', () => {
        finishErr(new Error('YouTube IFrame API betiği engellendi veya yüklenemedi'));
      });
      (document.head || document.body).appendChild(script);
    }

    timer = setTimeout(() => {
      if (window.YT && typeof window.YT.Player === 'function') {
        finishOk();
      } else {
        finishErr(new Error('YouTube oynatıcı yüklenirken zaman aşımı oluştu'));
      }
    }, YOUTUBE_API_TIMEOUT_MS);
  });

  return ytApiPromise;
}

function ensureTvStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(TV_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = TV_STYLE_ID;
  style.textContent = `
    #tv-overlay {
      position: fixed;
      inset: 0;
      z-index: 38;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px;
      background: rgba(12, 8, 6, 0.72);
      backdrop-filter: blur(4px);
      pointer-events: auto;
    }
    #tv-overlay.hidden {
      display: none;
    }
    .tv-panel-card {
      width: min(760px, calc(100vw - 16px));
      max-height: 94vh;
      overflow-y: auto;
      border-radius: 14px;
      padding: 14px 16px 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      position: relative;
      color: var(--kh-cream, #fbf1dc);
    }
    .tv-panel-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 8px;
      border-bottom: 1px solid rgba(201, 162, 74, 0.42);
      flex-shrink: 0;
    }
    .tv-panel-title-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .tv-panel-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: #6b5b49;
      flex-shrink: 0;
    }
    .tv-panel-dot.on {
      background: #6be68d;
      box-shadow: 0 0 8px rgba(107, 230, 141, 0.75);
    }
    .tv-panel-title {
      font-family: var(--kh-serif, Georgia, serif);
      font-size: 1.06rem;
      font-weight: 700;
      color: var(--kh-brass-hi, #f0d78c);
      letter-spacing: 0.3px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .tv-panel-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .tv-player-stage {
      width: min(720px, calc(100vw - 48px));
      min-width: 480px;
      min-height: 270px;
      aspect-ratio: 16 / 9;
      margin: 0 auto;
      background: #0a0c10;
      border: 1px solid rgba(201, 162, 74, 0.48);
      border-radius: 8px;
      overflow: hidden;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .tv-player-mount {
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .tv-player-mount iframe {
      display: block;
      width: 100%;
      height: 100%;
      border: 0;
    }
    .tv-player-placeholder {
      padding: 18px;
      text-align: center;
      color: var(--kh-muted, #d8c4a0);
      font-size: 0.9rem;
      line-height: 1.45;
    }
    .tv-controls-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      padding: 8px 10px;
      border-radius: 8px;
      background: rgba(10, 5, 2, 0.38);
      border: 1px solid rgba(201, 162, 74, 0.22);
    }
    .tv-url-input {
      flex: 1 1 240px;
      min-width: 0;
      padding: 7px 10px;
      border-radius: 7px;
      border: 1px solid var(--kh-brass-lo, #7a5a22);
      background: rgba(18, 10, 6, 0.9);
      color: var(--kh-cream, #fbf1dc);
      font-family: inherit;
      font-size: 0.86rem;
      outline: none;
      user-select: text;
    }
    .tv-url-input:focus {
      border-color: var(--kh-brass-hi, #f0d78c);
      box-shadow: 0 0 0 2px rgba(201, 162, 74, 0.24);
    }
    .tv-status-bar {
      min-height: 18px;
      font-size: 0.82rem;
      color: var(--kh-muted, #d8c4a0);
      padding: 0 2px;
      word-break: break-word;
    }
    .tv-status-bar.error {
      color: #ff9c8f;
      font-weight: 600;
    }
    @media (max-width: 540px) {
      .tv-panel-card {
        padding: 10px 10px 10px;
      }
      .tv-player-stage {
        width: min(calc(100vw - 36px), 480px);
        min-width: 200px;
        min-height: 200px;
        aspect-ratio: 16 / 9;
      }
    }
  `;
  document.head.appendChild(style);
}

function drawTvCanvas(canvas, isOn) {
  const g = canvas.getContext('2d');
  if (!g) return;
  const w = canvas.width;
  const h = canvas.height;

  g.clearRect(0, 0, w, h);

  if (!isOn) {
    // Kapalıyken sade koyu ekran + küçük "TV" yazısı
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#13171e');
    grad.addColorStop(1, '#090b0f');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);

    g.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    g.lineWidth = 2;
    g.strokeRect(8, 8, w - 16, h - 16);

    g.fillStyle = 'rgba(220, 210, 195, 0.36)';
    g.font = '600 22px "Segoe UI", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('TV', w / 2, h / 2);
    return;
  }

  // Yönetici ve TV açıkken: koyu ahşap/altın vurgulu ekran + "TV AÇIK — izlemek için tıkla/E"
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#2a1c12');
  grad.addColorStop(0.5, '#19110c');
  grad.addColorStop(1, '#100a07');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);

  g.strokeStyle = 'rgba(201, 162, 74, 0.72)';
  g.lineWidth = 4;
  g.strokeRect(10, 10, w - 20, h - 20);

  // Canlı durum noktası
  g.save();
  g.beginPath();
  g.arc(w / 2, h * 0.33, 9, 0, Math.PI * 2);
  g.fillStyle = '#6be68d';
  g.shadowColor = 'rgba(107, 230, 141, 0.85)';
  g.shadowBlur = 14;
  g.fill();
  g.restore();

  g.fillStyle = '#f0d78c';
  g.font = '700 25px "Segoe UI", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('TV AÇIK — izlemek için tıkla/E', w / 2, h * 0.57);
}

/**
 * Yönetici kapılı TV denetleyicisi (3D CanvasTexture + tıklama raycast + 2D YT.Player paneli).
 * Admin olmayan istemcide 3D TV mesh'ine ve sahne davranışına hiç dokunmaz.
 */
export function createTvController({
  world = null,
  camera = null,
  domElement = null,
  getMe = null,
  isJoined = null,
  isBlockedByUi = null,
  isAimLocked = null,
  getAimedTarget = null,
  initialVolume = 0.8,
  onOpenChange = null,
} = {}) {
  if (typeof document === 'undefined' || !document.body) {
    return {
      setAdmin() {},
      isAdmin: () => false,
      isOpen: () => false,
      isOn: () => false,
      open() {
        return false;
      },
      close() {
        return false;
      },
      setMasterVolume() {},
      dispose() {},
    };
  }

  let adminEnabled = false;
  let panelOpen = false;
  let tvOn = false;
  let activeVideoId = null;
  let masterVolume = typeof initialVolume === 'number' ? initialVolume : 0.8;

  // 3D ekran dokusu durumu (yalnız admin etkinleştirildiğinde kurulur)
  let originalScreenMap = null;
  let screenCanvas = null;
  let screenTexture = null;
  let lastDrawnState = null;

  // 2D panel ve YT.Player durumu (ilk açılışta tembel kurulur)
  let overlayEl = null;
  let dotEl = null;
  let turnOffBtn = null;
  let mountEl = null;
  let urlInput = null;
  let statusEl = null;
  let player = null;
  let playerReady = false;
  let loadSeq = 0;

  // 3D tıklama raycast yardımcıları
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let pointerDownInfo = null;

  function pauseVideoSafe() {
    if (!player || !playerReady) return;
    try {
      if (typeof player.pauseVideo === 'function') {
        player.pauseVideo();
      }
    } catch {
      // Oynatıcı duraklatma hatasını yok say
    }
  }

  function applyVolumeSafe() {
    if (!player || !playerReady) return;
    try {
      if (typeof player.setVolume === 'function') {
        player.setVolume(masterVolumeToYouTube(masterVolume));
      }
    } catch {
      // Ses ayarı hatasını yok say
    }
  }

  function destroyPlayer() {
    loadSeq += 1;
    playerReady = false;
    if (player) {
      try {
        if (typeof player.pauseVideo === 'function') player.pauseVideo();
      } catch {
        // yoksay
      }
      try {
        if (typeof player.destroy === 'function') player.destroy();
      } catch {
        // yoksay
      }
      player = null;
    }
    if (mountEl) {
      renderPlaceholder();
    }
  }

  function setStatus(text, isError = false) {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.classList.toggle('error', Boolean(isError));
  }

  function renderPlaceholder() {
    if (!mountEl) return;
    const ph = document.createElement('div');
    ph.className = 'tv-player-placeholder';
    ph.textContent = 'Aşağıya bir YouTube bağlantısı veya 11 haneli video ID girip "Yükle" düğmesine basın.';
    mountEl.replaceChildren(ph);
  }

  function syncScreenTexture() {
    if (!adminEnabled || !screenCanvas || !screenTexture) return;
    const nextState = tvOn ? 'on' : 'off';
    if (nextState === lastDrawnState) return;
    lastDrawnState = nextState;
    drawTvCanvas(screenCanvas, tvOn);
    screenTexture.needsUpdate = true;
  }

  function syncPanelHeader() {
    if (dotEl) dotEl.classList.toggle('on', tvOn);
    if (turnOffBtn) turnOffBtn.disabled = !tvOn && !activeVideoId;
  }

  function setTvOn(next) {
    const val = Boolean(next);
    if (val === tvOn) {
      syncPanelHeader();
      return;
    }
    tvOn = val;
    syncPanelHeader();
    syncScreenTexture();
  }

  function attachAdminScreenTexture() {
    const tvScreen = world && world.tvScreen;
    if (!tvScreen || !tvScreen.material || screenTexture) return;
    originalScreenMap = tvScreen.material.map || null;
    screenCanvas = document.createElement('canvas');
    screenCanvas.width = 512;
    screenCanvas.height = 288;
    screenTexture = new THREE.CanvasTexture(screenCanvas);
    screenTexture.colorSpace = THREE.SRGBColorSpace;
    screenTexture.wrapS = THREE.ClampToEdgeWrapping;
    screenTexture.wrapT = THREE.ClampToEdgeWrapping;
    screenTexture.generateMipmaps = true;
    screenTexture.minFilter = THREE.LinearMipmapLinearFilter;
    screenTexture.magFilter = THREE.LinearFilter;

    lastDrawnState = null;
    tvScreen.material.map = screenTexture;
    tvScreen.material.needsUpdate = true;
    syncScreenTexture();
  }

  function restoreOriginalScreenTexture() {
    const tvScreen = world && world.tvScreen;
    if (tvScreen && tvScreen.material && screenTexture) {
      tvScreen.material.map = originalScreenMap;
      tvScreen.material.needsUpdate = true;
    }
    if (screenTexture) {
      screenTexture.dispose();
      screenTexture = null;
    }
    screenCanvas = null;
    originalScreenMap = null;
    lastDrawnState = null;
  }

  function ensureOverlay() {
    if (overlayEl) return;
    ensureTvStyles();

    overlayEl = document.createElement('div');
    overlayEl.id = 'tv-overlay';
    overlayEl.className = 'hidden';
    overlayEl.setAttribute('role', 'dialog');
    overlayEl.setAttribute('aria-modal', 'true');
    overlayEl.setAttribute('aria-label', 'Kahvehane TV');

    const card = document.createElement('div');
    card.className = 'kh-panel tv-panel-card';

    // Başlık (kapat düğmesi video alanının tamamen dışında)
    const header = document.createElement('div');
    header.className = 'tv-panel-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'tv-panel-title-wrap';
    dotEl = document.createElement('span');
    dotEl.className = 'tv-panel-dot';
    dotEl.setAttribute('aria-hidden', 'true');
    const titleEl = document.createElement('div');
    titleEl.className = 'tv-panel-title';
    titleEl.textContent = 'Kahvehane TV';
    titleWrap.appendChild(dotEl);
    titleWrap.appendChild(titleEl);

    const actions = document.createElement('div');
    actions.className = 'tv-panel-actions';

    turnOffBtn = document.createElement('button');
    turnOffBtn.type = 'button';
    turnOffBtn.className = 'okey-btn okey-btn-danger';
    turnOffBtn.textContent = "TV'yi Kapat";
    turnOffBtn.addEventListener('click', () => {
      turnOffTv();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'okey-btn';
    closeBtn.textContent = 'Kapat (Esc)';
    closeBtn.addEventListener('click', () => {
      close();
    });

    actions.appendChild(turnOffBtn);
    actions.appendChild(closeBtn);
    header.appendChild(titleWrap);
    header.appendChild(actions);

    // 16:9 video alanı (üstüne hiçbir öğe bindirilmez)
    const stage = document.createElement('div');
    stage.className = 'tv-player-stage';
    mountEl = document.createElement('div');
    mountEl.className = 'tv-player-mount';
    renderPlaceholder();
    stage.appendChild(mountEl);

    // Video URL / ID girişi (video alanının altında, yalnız yönetici)
    const form = document.createElement('form');
    form.className = 'tv-controls-bar';

    urlInput = document.createElement('input');
    urlInput.type = 'text';
    urlInput.className = 'tv-url-input';
    urlInput.placeholder = 'YouTube URL veya 11 haneli video ID…';
    urlInput.autocomplete = 'off';
    urlInput.spellcheck = false;
    urlInput.setAttribute('aria-label', 'YouTube bağlantısı veya video ID');

    const loadBtn = document.createElement('button');
    loadBtn.type = 'submit';
    loadBtn.className = 'okey-btn okey-btn-gold';
    loadBtn.textContent = 'Yükle';

    form.appendChild(urlInput);
    form.appendChild(loadBtn);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      loadVideoFromInput(urlInput.value);
    });

    statusEl = document.createElement('div');
    statusEl.className = 'tv-status-bar';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');

    card.appendChild(header);
    card.appendChild(stage);
    card.appendChild(form);
    card.appendChild(statusEl);
    overlayEl.appendChild(card);

    overlayEl.addEventListener('click', (e) => {
      if (e.target === overlayEl) {
        close();
      }
    });

    document.body.appendChild(overlayEl);
    syncPanelHeader();
  }

  async function loadVideoFromInput(rawInput) {
    if (!adminEnabled) return;
    const videoId = extractYouTubeVideoId(rawInput);
    if (!videoId) {
      setStatus('Geçersiz video bağlantısı veya ID (11 karakterlik YouTube ID bekleniyor).', true);
      return;
    }

    activeVideoId = videoId;
    setTvOn(true);
    setStatus('YouTube oynatıcı hazırlanıyor…', false);

    // Mevcut YT.Player hazırsa kullanıcı tıklamasıyla başlamak üzere sıraya al (cue)
    if (player && playerReady && typeof player.cueVideoById === 'function') {
      try {
        player.cueVideoById(videoId);
        applyVolumeSafe();
        setStatus('Video hazır — oynatmak için oynatıcıya tıklayın.', false);
        return;
      } catch {
        destroyPlayer();
      }
    }

    const seq = ++loadSeq;
    try {
      const YT = await ensureYouTubeIframeApi();
      if (!adminEnabled || seq !== loadSeq) return;

      if (player) {
        try {
          player.destroy();
        } catch {
          // yoksay
        }
        player = null;
        playerReady = false;
      }

      const hostDiv = document.createElement('div');
      mountEl.replaceChildren(hostDiv);

      player = new YT.Player(hostDiv, {
        width: '100%',
        height: '100%',
        videoId,
        playerVars: {
          playsinline: 1,
          enablejsapi: 1,
          origin: window.location.origin,
          controls: 1,
          autoplay: 0,
          rel: 0,
        },
        events: {
          onReady() {
            if (!adminEnabled || seq !== loadSeq) return;
            playerReady = true;
            applyVolumeSafe();
            if (!panelOpen || document.visibilityState === 'hidden') {
              pauseVideoSafe();
            }
            setStatus('Video hazır — oynatmak için oynatıcıya tıklayın.', false);
          },
          onError(ev) {
            if (!adminEnabled || seq !== loadSeq) return;
            const code = ev ? ev.data : undefined;
            setStatus(getYouTubeErrorMessage(code), true);
          },
        },
      });
    } catch (err) {
      if (!adminEnabled || seq !== loadSeq) return;
      const msg = err instanceof Error ? err.message : 'YouTube oynatıcı başlatılamadı';
      setStatus(msg, true);
    }
  }

  function open() {
    if (!adminEnabled) return false;
    ensureOverlay();
    setTvOn(true);
    if (!panelOpen) {
      panelOpen = true;
      overlayEl.classList.remove('hidden');
      onOpenChange?.(true);
    }
    syncPanelHeader();
    applyVolumeSafe();
    if (!activeVideoId && urlInput) {
      try {
        urlInput.focus();
      } catch {
        // yoksay
      }
    }
    return true;
  }

  function close() {
    pauseVideoSafe();
    if (!panelOpen) return false;
    panelOpen = false;
    if (overlayEl) {
      overlayEl.classList.add('hidden');
    }
    if (!activeVideoId) {
      setTvOn(false);
    }
    syncPanelHeader();
    onOpenChange?.(false);
    return true;
  }

  function turnOffTv() {
    destroyPlayer();
    activeVideoId = null;
    if (urlInput) urlInput.value = '';
    setStatus('', false);
    setTvOn(false);
    if (panelOpen) {
      panelOpen = false;
      if (overlayEl) overlayEl.classList.add('hidden');
      onOpenChange?.(false);
    }
    syncPanelHeader();
  }

  function setAdmin(next) {
    const enabled = Boolean(next);
    if (enabled === adminEnabled) return;
    adminEnabled = enabled;
    if (adminEnabled) {
      attachAdminScreenTexture();
    } else {
      turnOffTv();
      if (overlayEl && overlayEl.parentNode) {
        overlayEl.parentNode.removeChild(overlayEl);
      }
      overlayEl = null;
      dotEl = null;
      turnOffBtn = null;
      mountEl = null;
      urlInput = null;
      statusEl = null;
      restoreOriginalScreenTexture();
    }
  }

  function setMasterVolume(vol) {
    if (typeof vol === 'number' && Number.isFinite(vol)) {
      masterVolume = vol;
      applyVolumeSafe();
    }
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') {
      pauseVideoSafe();
    }
  }

  function canInteractWithTv(me) {
    if (!me) return false;
    if (isPlayerOnTvSofa(me)) return true;
    const dist = Math.hypot(TV_SCREEN_TARGET.x - me.x, TV_SCREEN_TARGET.z - me.z);
    return dist <= INTERACT.TV_RANGE;
  }

  function pickTvAtClient(clientX, clientY) {
    const tvScreen = world && world.tvScreen;
    if (!tvScreen || !camera || !domElement) return false;
    const rect = domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(tvScreen, false);
    return hits.length > 0;
  }

  function onCanvasPointerDown(e) {
    if (!adminEnabled || e.button !== 0) return;
    if (!isJoined?.() || isBlockedByUi?.()) return;
    pointerDownInfo = {
      x: e.clientX,
      y: e.clientY,
      wasAimLocked: Boolean(isAimLocked?.()),
    };
  }

  function onCanvasPointerUp(e) {
    if (e.button !== 0 || !pointerDownInfo) return;
    const down = pointerDownInfo;
    pointerDownInfo = null;

    if (!adminEnabled || !isJoined?.() || isBlockedByUi?.()) return;
    const me = getMe?.();
    if (!me) return;

    if (down.wasAimLocked) {
      const aimed = getAimedTarget?.();
      if (aimed && aimed.kind === 'tv' && aimed.canTv) {
        open();
      }
      return;
    }

    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (moved > DRAG_THRESHOLD_PX) return;
    if (!canInteractWithTv(me)) return;
    if (pickTvAtClient(down.x, down.y)) {
      open();
    }
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  if (domElement) {
    domElement.addEventListener('pointerdown', onCanvasPointerDown);
    domElement.addEventListener('pointerup', onCanvasPointerUp);
  }

  function dispose() {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (domElement) {
      domElement.removeEventListener('pointerdown', onCanvasPointerDown);
      domElement.removeEventListener('pointerup', onCanvasPointerUp);
    }
    setAdmin(false);
  }

  return {
    setAdmin,
    isAdmin: () => adminEnabled,
    isOpen: () => panelOpen,
    isOn: () => tvOn,
    open,
    close,
    turnOffTv,
    setMasterVolume,
    dispose,
  };
}
