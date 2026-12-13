// İstemci ayarlar deposu (localStorage, try/catch, değişim olayı) + ESC ayarlar paneli.
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent ile yazılır.
import { setEnabled, setVolume } from './audio-engine.js';
import { isSoundMuted, onSoundMuteChange, toggleSoundMuted } from './okey-sound.js';

export const SETTINGS_STORAGE_KEY = 'kahvehane.ayarlar';
export const QUALITY_OPTIONS = Object.freeze(['otomatik', 'dusuk', 'orta', 'yuksek']);

export const DEFAULT_SETTINGS = Object.freeze({
  puanGostergesi: false,
  sesSeviyesi: 0.8,
  // Kanal kazancı doğrusal: 0.25 x master 0.64 = ~0.16; efektlerin (0.8 -> ~0.51) ~10 dB altında
  muzikSeviyesi: 0.25,
  muzikAcik: true,
  efektSeviyesi: 0.8,
  fareHassasiyeti: 1.0,
  kalite: 'otomatik',
  perfKatmani: false,
});

const QUALITY_LABELS = {
  otomatik: 'Otomatik',
  dusuk: 'Düşük',
  orta: 'Orta',
  yuksek: 'Yüksek',
};

const PANEL_STYLE_ID = 'kahvehane-settings-styles';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function getDefaultStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function sanitizeUnitVolume(val, fallback) {
  const num = typeof val === 'number' ? val : NaN;
  return Number.isFinite(num) ? Math.round(clamp(num, 0, 1) * 100) / 100 : fallback;
}

export function sanitizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fare = typeof src.fareHassasiyeti === 'number' ? src.fareHassasiyeti : NaN;
  const kalite = QUALITY_OPTIONS.includes(src.kalite) ? src.kalite : DEFAULT_SETTINGS.kalite;

  return {
    puanGostergesi:
      typeof src.puanGostergesi === 'boolean'
        ? src.puanGostergesi
        : DEFAULT_SETTINGS.puanGostergesi,
    sesSeviyesi: sanitizeUnitVolume(src.sesSeviyesi, DEFAULT_SETTINGS.sesSeviyesi),
    muzikSeviyesi: sanitizeUnitVolume(src.muzikSeviyesi, DEFAULT_SETTINGS.muzikSeviyesi),
    muzikAcik: typeof src.muzikAcik === 'boolean' ? src.muzikAcik : DEFAULT_SETTINGS.muzikAcik,
    efektSeviyesi: sanitizeUnitVolume(src.efektSeviyesi, DEFAULT_SETTINGS.efektSeviyesi),
    fareHassasiyeti: Number.isFinite(fare)
      ? Math.round(clamp(fare, 0.2, 3.0) * 100) / 100
      : DEFAULT_SETTINGS.fareHassasiyeti,
    kalite,
    perfKatmani:
      typeof src.perfKatmani === 'boolean' ? src.perfKatmani : DEFAULT_SETTINGS.perfKatmani,
  };
}

export function loadSettings(storage = getDefaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { ...DEFAULT_SETTINGS };
  }
  try {
    const raw = storage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return sanitizeSettings(parsed);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(state, storage = getDefaultStorage()) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitizeSettings(state)));
    return true;
  } catch {
    return false;
  }
}

export function createSettingsStore(storage = getDefaultStorage()) {
  let state = loadSettings(storage);
  const listeners = new Set();

  function get() {
    return { ...state };
  }

  function getKey(key) {
    return state[key];
  }

  function set(keyOrPatch, value) {
    const patch =
      typeof keyOrPatch === 'string'
        ? { [keyOrPatch]: value }
        : keyOrPatch && typeof keyOrPatch === 'object'
          ? keyOrPatch
          : null;
    if (!patch) return false;

    const next = sanitizeSettings({ ...state, ...patch });
    const changed = [];
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
      if (next[k] !== state[k]) changed.push(k);
    }
    if (changed.length === 0) return false;

    state = next;
    saveSettings(state, storage);
    const snapshot = get();
    for (const fn of listeners) {
      fn(snapshot, changed);
    }
    return true;
  }

  function reset() {
    return set({ ...DEFAULT_SETTINGS });
  }

  function onChange(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return { get, getKey, set, reset, onChange };
}

export function applyAudioSettings(state) {
  if (!state || typeof state !== 'object') return;
  if (typeof state.sesSeviyesi === 'number') setVolume('master', state.sesSeviyesi);
  if (typeof state.muzikSeviyesi === 'number') setVolume('music', state.muzikSeviyesi);
  if (typeof state.muzikAcik === 'boolean') setEnabled('music', state.muzikAcik);
  if (typeof state.efektSeviyesi === 'number') setVolume('sfx', state.efektSeviyesi);
}

export const settings = createSettingsStore();
applyAudioSettings(settings.get());
settings.onChange((next, changed) => {
  if (changed.includes('sesSeviyesi')) setVolume('master', next.sesSeviyesi);
  if (changed.includes('muzikSeviyesi')) setVolume('music', next.muzikSeviyesi);
  if (changed.includes('muzikAcik')) setEnabled('music', next.muzikAcik);
  if (changed.includes('efektSeviyesi')) setVolume('sfx', next.efektSeviyesi);
});
export const getSettings = () => settings.get();
export const setSetting = (key, value) => settings.set(key, value);
export const updateSettings = (patch) => settings.set(patch);
export const onSettingsChange = (fn) => settings.onChange(fn);

function ensurePanelStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(PANEL_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = PANEL_STYLE_ID;
  style.textContent = `
    #settings-overlay {
      position: fixed;
      inset: 0;
      z-index: 42;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px;
      background: rgba(12, 8, 6, 0.64);
      backdrop-filter: blur(3px);
      pointer-events: auto;
    }
    #settings-overlay.hidden {
      display: none;
    }
    .settings-card {
      width: min(440px, 92vw);
      max-height: min(92vh, 680px);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      text-align: left;
      gap: 10px;
      padding: 16px 18px 12px;
    }
    .settings-card.has-admin {
      width: min(860px, 94vw);
    }
    .settings-columns {
      display: flex;
      flex-direction: row;
      align-items: stretch;
      gap: 16px;
      flex: 1 1 auto;
      min-height: 0;
      overflow: hidden;
    }
    .settings-col-main {
      display: flex;
      flex-direction: column;
      gap: 6px;
      flex: 1 1 0;
      min-width: 0;
      min-height: 0;
      padding: 2px 2px 4px;
      border: 1px solid transparent;
      border-radius: 8px;
      overflow-y: auto;
      scrollbar-width: thin;
      scrollbar-color: rgba(201, 162, 74, 0.45) rgba(10, 5, 2, 0.25);
    }
    .settings-col-main::-webkit-scrollbar {
      width: 6px;
    }
    .settings-col-main::-webkit-scrollbar-track {
      background: rgba(10, 5, 2, 0.25);
      border-radius: 3px;
    }
    .settings-col-main::-webkit-scrollbar-thumb {
      background: rgba(201, 162, 74, 0.45);
      border-radius: 3px;
    }
    .settings-col-divider {
      display: none;
      flex: 0 0 1px;
      width: 1px;
      align-self: stretch;
      margin: 4px 0;
      background: linear-gradient(
        180deg,
        transparent,
        rgba(201, 162, 74, 0.65) 12%,
        rgba(240, 215, 140, 0.48) 50%,
        rgba(201, 162, 74, 0.65) 88%,
        transparent
      );
      pointer-events: none;
    }
    .settings-card.has-admin .settings-col-divider {
      display: block;
    }
    .settings-card .okey-modal-title {
      text-align: center;
      padding-bottom: 7px;
      border-bottom: 1px solid rgba(201, 162, 74, 0.4);
      flex-shrink: 0;
    }
    .settings-footer {
      flex-shrink: 0;
      padding-top: 8px;
      border-top: 1px solid rgba(201, 162, 74, 0.24);
    }
    .settings-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .settings-group {
      margin: 5px 2px 1px;
      font-family: var(--kh-serif, Georgia, serif);
      font-size: 0.74rem;
      font-weight: 700;
      letter-spacing: 1.4px;
      text-transform: uppercase;
      color: var(--kh-brass, #c9a24a);
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .settings-group::after {
      content: '';
      flex: 1 1 auto;
      height: 1px;
      background: linear-gradient(90deg, rgba(201, 162, 74, 0.45), transparent);
    }
    .settings-group:first-child {
      margin-top: 0;
    }
    .settings-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 4px 10px;
      border-radius: 7px;
      background: rgba(10, 5, 2, 0.32);
      border: 1px solid rgba(201, 162, 74, 0.16);
    }
    .settings-toggle {
      min-width: 70px;
      padding-top: 3px;
      padding-bottom: 3px;
      border-radius: 999px;
      text-align: center;
    }
    .settings-toggle.on {
      background: linear-gradient(180deg, var(--kh-felt-hi, #2f7d52), var(--kh-felt, #1f5a3a));
      border-color: var(--kh-brass, #c9a24a);
      color: #f6fff2;
    }
    .settings-row-col {
      flex-direction: column;
      align-items: stretch;
      gap: 2px;
    }
    .settings-row-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .settings-row-actions {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .settings-label {
      font-size: 0.86rem;
      font-weight: 600;
      color: #fff3e6;
    }
    .settings-val {
      font-size: 0.82rem;
      font-weight: 700;
      color: #ffe2b3;
      font-variant-numeric: tabular-nums;
      min-width: 44px;
      text-align: right;
    }
    .settings-range {
      width: 100%;
      height: 16px;
      background: transparent;
      cursor: pointer;
      -webkit-appearance: none;
      appearance: none;
    }
    .settings-range::-webkit-slider-runnable-track {
      height: 4px;
      border-radius: 2px;
      background: linear-gradient(180deg, #120a05, #3a2414);
      box-shadow: 0 1px 0 rgba(255, 226, 170, 0.15);
    }
    .settings-range::-webkit-slider-thumb {
      -webkit-appearance: none;
      width: 16px;
      height: 16px;
      margin-top: -6px;
      border-radius: 50%;
      background: radial-gradient(circle at 35% 30%, #f0d78c, #a87e2c 70%);
      border: 1px solid #5a3a12;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.6);
    }
    .settings-range::-moz-range-track {
      height: 4px;
      border-radius: 2px;
      background: #2a180d;
    }
    .settings-range::-moz-range-thumb {
      width: 14px;
      height: 14px;
      border-radius: 50%;
      background: #c9a24a;
      border: 1px solid #5a3a12;
    }
    .settings-range:focus-visible {
      outline: 2px solid var(--kh-cini-hi, #5fb3e6);
      outline-offset: 2px;
    }
    .settings-sub {
      font-size: 0.74rem;
      color: var(--kh-muted, #d8c4a0);
    }
    .settings-quality-btns {
      justify-content: space-between;
    }
    .settings-quality-btns .okey-btn {
      flex: 1 1 0;
      text-align: center;
    }
    .settings-ping-val {
      min-width: 64px;
    }
    .settings-ping-val.ping-good {
      color: #8ef0a8;
    }
    .settings-ping-val.ping-warn {
      color: #ffd97d;
    }
    .settings-ping-val.ping-bad {
      color: #ff8c7a;
    }
    @media (max-width: 899px) {
      .settings-card {
        max-height: 90vh;
        overflow-y: auto;
      }
      .settings-card.has-admin {
        width: min(440px, 92vw);
      }
      .settings-columns {
        flex-direction: column;
        gap: 12px;
        flex: 0 0 auto;
        overflow: visible;
      }
      .settings-col-main {
        flex: 0 0 auto;
        overflow-y: visible;
      }
      .settings-card.has-admin .settings-col-divider {
        width: auto;
        height: 1px;
        margin: 2px 0;
        background: linear-gradient(
          90deg,
          transparent,
          rgba(201, 162, 74, 0.65) 12%,
          rgba(240, 215, 140, 0.48) 50%,
          rgba(201, 162, 74, 0.65) 88%,
          transparent
        );
      }
    }
  `;
  document.head.appendChild(style);
}

// ESC ayarlar paneli: HUD'la aynı ahşap/pirinç dil, başlıklı gruplar
export function createSettingsPanel({
  store = settings,
  getPerfStatus = null,
  getPingMs = null,
  onOpenChange = null,
  onVolumeInput = null,
  onPerfFallback = null,
  onResetTeamScorePos = null,
  extraSectionEl = null,
  onSync = null,
  onFocusExtra = null,
  onClearExtraFocus = null,
} = {}) {
  if (typeof document === 'undefined' || !document.body) {
    return {
      open() {},
      openAdmin() {},
      close() {},
      toggle() {},
      toggleAdmin() {},
      isOpen: () => false,
      sync() {},
    };
  }

  ensurePanelStyles();

  const overlay = document.createElement('div');
  overlay.id = 'settings-overlay';
  overlay.className = 'hidden';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Ayarlar');

  const card = document.createElement('div');
  card.className = 'okey-modal-card settings-card';

  const columns = document.createElement('div');
  columns.className = 'settings-columns';

  const mainCol = document.createElement('div');
  mainCol.className = 'settings-col-main';

  const title = document.createElement('div');
  title.className = 'okey-modal-title';
  title.textContent = 'Ayarlar';
  mainCol.appendChild(title);

  const list = document.createElement('div');
  list.className = 'settings-list';

  function addGroup(text) {
    const g = document.createElement('div');
    g.className = 'settings-group';
    g.textContent = text;
    list.appendChild(g);
  }

  addGroup('Oyun');

  // 1) Puan göstergesi
  const puanRow = document.createElement('div');
  puanRow.className = 'settings-row';
  const puanLabel = document.createElement('span');
  puanLabel.className = 'settings-label';
  puanLabel.textContent = 'Istaka puan göstergesi';
  const puanBtn = document.createElement('button');
  puanBtn.type = 'button';
  puanBtn.className = 'okey-btn settings-toggle';
  puanBtn.addEventListener('click', () => {
    store.set('puanGostergesi', !store.getKey('puanGostergesi'));
  });
  puanRow.appendChild(puanLabel);
  puanRow.appendChild(puanBtn);
  list.appendChild(puanRow);

  // 1b) Takım puan paneli konumunu sıfırla
  if (typeof onResetTeamScorePos === 'function') {
    const resetPosRow = document.createElement('div');
    resetPosRow.className = 'settings-row';
    const resetPosLabel = document.createElement('span');
    resetPosLabel.className = 'settings-label';
    resetPosLabel.textContent = 'Takım puan paneli konumu';
    const resetPosBtn = document.createElement('button');
    resetPosBtn.type = 'button';
    resetPosBtn.className = 'okey-btn';
    resetPosBtn.textContent = 'Konumu Sıfırla';
    resetPosBtn.addEventListener('click', () => {
      onResetTeamScorePos();
    });
    resetPosRow.appendChild(resetPosLabel);
    resetPosRow.appendChild(resetPosBtn);
    list.appendChild(resetPosRow);
  }

  // 2) Ses (Ana ses, Müzik, Efektler)
  addGroup('Ses');
  const sesRow = document.createElement('div');
  sesRow.className = 'settings-row settings-row-col';
  const sesHead = document.createElement('div');
  sesHead.className = 'settings-row-head';
  const sesLabel = document.createElement('label');
  sesLabel.className = 'settings-label';
  sesLabel.htmlFor = 'settings-ses-range';
  sesLabel.textContent = 'Ana ses';
  const sesVal = document.createElement('span');
  sesVal.className = 'settings-val';
  sesHead.appendChild(sesLabel);
  sesHead.appendChild(sesVal);
  const sesRange = document.createElement('input');
  sesRange.id = 'settings-ses-range';
  sesRange.type = 'range';
  sesRange.className = 'settings-range';
  sesRange.min = '0';
  sesRange.max = '100';
  sesRange.step = '5';
  sesRange.addEventListener('input', () => {
    const vol = Math.round(Number(sesRange.value)) / 100;
    store.set('sesSeviyesi', vol);
  });
  sesRow.appendChild(sesHead);
  sesRow.appendChild(sesRange);
  list.appendChild(sesRow);

  // 2b) Müzik kaydırıcı + aç/kapa
  const muzikRow = document.createElement('div');
  muzikRow.className = 'settings-row settings-row-col';
  const muzikHead = document.createElement('div');
  muzikHead.className = 'settings-row-head';
  const muzikLabel = document.createElement('label');
  muzikLabel.className = 'settings-label';
  muzikLabel.htmlFor = 'settings-muzik-range';
  muzikLabel.textContent = 'Müzik';
  const muzikActions = document.createElement('div');
  muzikActions.className = 'settings-row-actions';
  const muzikVal = document.createElement('span');
  muzikVal.className = 'settings-val';
  const muzikBtn = document.createElement('button');
  muzikBtn.type = 'button';
  muzikBtn.className = 'okey-btn settings-toggle';
  muzikBtn.addEventListener('click', () => {
    store.set('muzikAcik', !store.getKey('muzikAcik'));
  });
  muzikActions.appendChild(muzikVal);
  muzikActions.appendChild(muzikBtn);
  muzikHead.appendChild(muzikLabel);
  muzikHead.appendChild(muzikActions);
  const muzikRange = document.createElement('input');
  muzikRange.id = 'settings-muzik-range';
  muzikRange.type = 'range';
  muzikRange.className = 'settings-range';
  muzikRange.min = '0';
  muzikRange.max = '100';
  muzikRange.step = '5';
  muzikRange.addEventListener('input', () => {
    const vol = Math.round(Number(muzikRange.value)) / 100;
    store.set('muzikSeviyesi', vol);
  });
  muzikRow.appendChild(muzikHead);
  muzikRow.appendChild(muzikRange);
  list.appendChild(muzikRow);

  // 2c) Efektler kaydırıcı + sessize alma düğmesi (üst levhadaki hoparlör ikonuyla aynı tercih)
  const efektRow = document.createElement('div');
  efektRow.className = 'settings-row settings-row-col';
  const efektHead = document.createElement('div');
  efektHead.className = 'settings-row-head';
  const efektLabel = document.createElement('label');
  efektLabel.className = 'settings-label';
  efektLabel.htmlFor = 'settings-efekt-range';
  efektLabel.textContent = 'Efektler';
  const efektActions = document.createElement('div');
  efektActions.className = 'settings-row-actions';
  const efektVal = document.createElement('span');
  efektVal.className = 'settings-val';
  const muteBtn = document.createElement('button');
  muteBtn.type = 'button';
  muteBtn.className = 'okey-btn settings-toggle';
  muteBtn.addEventListener('click', () => {
    toggleSoundMuted();
    sync();
  });
  efektActions.appendChild(efektVal);
  efektActions.appendChild(muteBtn);
  efektHead.appendChild(efektLabel);
  efektHead.appendChild(efektActions);
  const efektRange = document.createElement('input');
  efektRange.id = 'settings-efekt-range';
  efektRange.type = 'range';
  efektRange.className = 'settings-range';
  efektRange.min = '0';
  efektRange.max = '100';
  efektRange.step = '5';
  efektRange.addEventListener('input', () => {
    const vol = Math.round(Number(efektRange.value)) / 100;
    onVolumeInput?.(vol);
    store.set('efektSeviyesi', vol);
  });
  efektRow.appendChild(efektHead);
  efektRow.appendChild(efektRange);
  list.appendChild(efektRow);

  // 3) Fare hassasiyeti
  addGroup('Kontrol');
  const fareRow = document.createElement('div');
  fareRow.className = 'settings-row settings-row-col';
  const fareHead = document.createElement('div');
  fareHead.className = 'settings-row-head';
  const fareLabel = document.createElement('label');
  fareLabel.className = 'settings-label';
  fareLabel.htmlFor = 'settings-fare-range';
  fareLabel.textContent = 'Fare hassasiyeti';
  const fareVal = document.createElement('span');
  fareVal.className = 'settings-val';
  fareHead.appendChild(fareLabel);
  fareHead.appendChild(fareVal);
  const fareRange = document.createElement('input');
  fareRange.id = 'settings-fare-range';
  fareRange.type = 'range';
  fareRange.className = 'settings-range';
  fareRange.min = '0.25';
  fareRange.max = '2.5';
  fareRange.step = '0.05';
  fareRange.addEventListener('input', () => {
    const sens = Number(fareRange.value);
    store.set('fareHassasiyeti', sens);
  });
  fareRow.appendChild(fareHead);
  fareRow.appendChild(fareRange);
  list.appendChild(fareRow);

  const controlsHelpRow = document.createElement('div');
  controlsHelpRow.className = 'settings-row settings-row-col';
  const controlsHelp1 = document.createElement('span');
  controlsHelp1.className = 'settings-sub';
  controlsHelp1.textContent =
    'WASD yürü · Shift koş · E etkileşim · F yumruk · Q kalk · Alt / tık: kamera · ESC ayarlar';
  const controlsHelp2 = document.createElement('span');
  controlsHelp2.className = 'settings-sub';
  controlsHelp2.textContent =
    'Masada: D desteden çek · A soldan al · Enter seçili taşı at';
  controlsHelpRow.appendChild(controlsHelp1);
  controlsHelpRow.appendChild(controlsHelp2);
  list.appendChild(controlsHelpRow);

  // 4) Kalite seçimi
  addGroup('Görüntü');
  const qualRow = document.createElement('div');
  qualRow.className = 'settings-row settings-row-col';
  const qualHead = document.createElement('div');
  qualHead.className = 'settings-row-head';
  const qualLabel = document.createElement('span');
  qualLabel.className = 'settings-label';
  qualLabel.textContent = 'Grafik kalitesi';
  const qualStatus = document.createElement('span');
  qualStatus.className = 'settings-sub';
  qualHead.appendChild(qualLabel);
  qualHead.appendChild(qualStatus);
  const qualBtnsWrap = document.createElement('div');
  qualBtnsWrap.className = 'okey-btn-group settings-quality-btns';
  const qualBtns = new Map();
  for (let i = 0; i < QUALITY_OPTIONS.length; i++) {
    const opt = QUALITY_OPTIONS[i];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'okey-btn';
    btn.textContent = QUALITY_LABELS[opt] || opt;
    btn.addEventListener('click', () => {
      store.set('kalite', opt);
      sync();
    });
    qualBtns.set(opt, btn);
    qualBtnsWrap.appendChild(btn);
  }
  qualRow.appendChild(qualHead);
  qualRow.appendChild(qualBtnsWrap);
  list.appendChild(qualRow);

  // 5) FPS / Performans katmanı
  const perfRow = document.createElement('div');
  perfRow.className = 'settings-row';
  const perfLabel = document.createElement('span');
  perfLabel.className = 'settings-label';
  perfLabel.textContent = 'FPS / Performans katmanı (F3)';
  const perfBtn = document.createElement('button');
  perfBtn.type = 'button';
  perfBtn.className = 'okey-btn settings-toggle';
  perfBtn.addEventListener('click', () => {
    const perfInfo = typeof getPerfStatus === 'function' ? getPerfStatus() : null;
    const currentlyOn =
      perfInfo && typeof perfInfo.perfVisible === 'boolean'
        ? perfInfo.perfVisible
        : store.getKey('perfKatmani');
    const next = !currentlyOn;
    if (!store.set('perfKatmani', next)) {
      onPerfFallback?.(next);
    }
    sync();
  });
  perfRow.appendChild(perfLabel);
  perfRow.appendChild(perfBtn);
  list.appendChild(perfRow);

  // 6) Bağlantı gecikmesi (Ping)
  addGroup('Bağlantı');
  const pingRow = document.createElement('div');
  pingRow.className = 'settings-row';
  const pingLabel = document.createElement('span');
  pingLabel.className = 'settings-label';
  pingLabel.textContent = 'Bağlantı gecikmesi (Ping)';
  const pingVal = document.createElement('span');
  pingVal.className = 'settings-val settings-ping-val';
  pingVal.textContent = '—';
  pingRow.appendChild(pingLabel);
  pingRow.appendChild(pingVal);
  list.appendChild(pingRow);

  mainCol.appendChild(list);
  columns.appendChild(mainCol);

  if (extraSectionEl) {
    const divider = document.createElement('div');
    divider.className = 'settings-col-divider';
    divider.setAttribute('aria-hidden', 'true');
    columns.appendChild(divider);
    columns.appendChild(extraSectionEl);
  }

  card.appendChild(columns);

  const actions = document.createElement('div');
  actions.className = 'okey-modal-actions settings-footer';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'okey-btn okey-btn-primary';
  closeBtn.textContent = 'Kapat (Esc)';
  closeBtn.addEventListener('click', () => close());
  actions.appendChild(closeBtn);
  card.appendChild(actions);

  overlay.appendChild(card);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  document.body.appendChild(overlay);

  let opened = false;

  function isExtraActive() {
    return Boolean(extraSectionEl && !extraSectionEl.classList.contains('hidden'));
  }

  function syncLayout() {
    const active = isExtraActive();
    card.classList.toggle('has-admin', active);
    overlay.setAttribute('aria-label', active ? 'Ayarlar ve Yönetici Paneli' : 'Ayarlar');
  }

  function clearExtraFocus() {
    onClearExtraFocus?.();
    if (extraSectionEl) {
      extraSectionEl.classList.remove('admin-focused');
    }
  }

  function focusExtra() {
    if (!isExtraActive()) return false;
    if (typeof onFocusExtra === 'function') {
      return Boolean(onFocusExtra());
    }
    extraSectionEl.classList.add('admin-focused');
    const firstControl = extraSectionEl.querySelector(
      'button:not(:disabled), select:not(:disabled)'
    );
    const target = firstControl || extraSectionEl;
    if (typeof target.focus === 'function') {
      target.focus();
    }
    if (typeof extraSectionEl.scrollIntoView === 'function') {
      extraSectionEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    return true;
  }

  function isExtraFocused() {
    if (!isExtraActive()) return false;
    if (extraSectionEl.classList.contains('admin-focused')) return true;
    return Boolean(
      typeof document !== 'undefined' &&
        document.activeElement &&
        extraSectionEl.contains(document.activeElement)
    );
  }

  mainCol.addEventListener('pointerdown', () => clearExtraFocus());
  mainCol.addEventListener('focusin', () => clearExtraFocus());

  if (extraSectionEl && typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver(() => syncLayout());
    observer.observe(extraSectionEl, { attributes: true, attributeFilter: ['class'] });
  }

  function sync() {
    const cur = store.get();

    puanBtn.textContent = cur.puanGostergesi ? 'Açık' : 'Kapalı';
    puanBtn.className = cur.puanGostergesi ? 'okey-btn settings-toggle on' : 'okey-btn settings-toggle';
    puanBtn.setAttribute('aria-pressed', cur.puanGostergesi ? 'true' : 'false');

    const pct = Math.round(cur.sesSeviyesi * 100);
    sesRange.value = String(pct);
    sesVal.textContent = `${pct}%`;

    const muzikPct = Math.round(cur.muzikSeviyesi * 100);
    muzikRange.value = String(muzikPct);
    muzikVal.textContent = `${muzikPct}%`;
    muzikBtn.textContent = cur.muzikAcik ? 'Açık' : 'Kapalı';
    muzikBtn.className = cur.muzikAcik ? 'okey-btn settings-toggle on' : 'okey-btn settings-toggle';
    muzikBtn.setAttribute('aria-pressed', cur.muzikAcik ? 'true' : 'false');

    const efektPct = Math.round(cur.efektSeviyesi * 100);
    efektRange.value = String(efektPct);
    efektVal.textContent = `${efektPct}%`;

    const muted = isSoundMuted();
    muteBtn.textContent = muted ? 'Kapalı' : 'Açık';
    muteBtn.className = muted ? 'okey-btn settings-toggle' : 'okey-btn settings-toggle on';
    muteBtn.setAttribute('aria-pressed', muted ? 'false' : 'true');

    fareRange.value = String(cur.fareHassasiyeti);
    fareVal.textContent = `${cur.fareHassasiyeti.toFixed(2)}x`;

    for (const [opt, btn] of qualBtns.entries()) {
      const active = cur.kalite === opt;
      btn.className = active ? 'okey-btn okey-btn-gold' : 'okey-btn';
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    const perfInfo = typeof getPerfStatus === 'function' ? getPerfStatus() : null;
    if (perfInfo && perfInfo.quality) {
      const activeLabel = QUALITY_LABELS[perfInfo.quality] || perfInfo.quality;
      qualStatus.textContent = perfInfo.isSoftware
        ? `Aktif: ${activeLabel} (yazılım)`
        : cur.kalite === 'otomatik'
          ? `Aktif: ${activeLabel}`
          : '';
    } else {
      qualStatus.textContent = '';
    }

    const perfOn =
      perfInfo && typeof perfInfo.perfVisible === 'boolean'
        ? perfInfo.perfVisible
        : cur.perfKatmani;
    perfBtn.textContent = perfOn ? 'Açık' : 'Kapalı';
    perfBtn.className = perfOn ? 'okey-btn settings-toggle on' : 'okey-btn settings-toggle';
    perfBtn.setAttribute('aria-pressed', perfOn ? 'true' : 'false');

    const pingMs = typeof getPingMs === 'function' ? getPingMs() : null;
    if (typeof pingMs === 'number' && Number.isFinite(pingMs) && pingMs >= 0) {
      const rounded = Math.round(pingMs);
      pingVal.textContent = `${rounded} ms`;
      pingVal.className =
        rounded < 80
          ? 'settings-val settings-ping-val ping-good'
          : rounded < 160
            ? 'settings-val settings-ping-val ping-warn'
            : 'settings-val settings-ping-val ping-bad';
    } else {
      pingVal.textContent = '—';
      pingVal.className = 'settings-val settings-ping-val';
    }

    onSync?.();
    syncLayout();
  }

  store.onChange(() => sync());
  onSoundMuteChange(() => sync());
  sync();

  function open({ focusAdmin = false } = {}) {
    if (!opened) {
      opened = true;
      sync();
      overlay.classList.remove('hidden');
      onOpenChange?.(true);
    }
    if (focusAdmin && isExtraActive()) {
      focusExtra();
    } else if (!focusAdmin) {
      clearExtraFocus();
    }
  }

  function openAdmin() {
    onSync?.();
    syncLayout();
    if (!isExtraActive()) return;
    if (!opened) {
      open({ focusAdmin: true });
      return;
    }
    sync();
    if (isExtraActive()) {
      focusExtra();
    }
  }

  function close() {
    if (!opened) return;
    opened = false;
    clearExtraFocus();
    overlay.classList.add('hidden');
    onOpenChange?.(false);
  }

  function toggle() {
    if (opened) close();
    else open();
  }

  function toggleAdmin() {
    onSync?.();
    syncLayout();
    if (!isExtraActive()) return;
    if (!opened) {
      open({ focusAdmin: true });
      return;
    }
    if (isExtraFocused()) {
      close();
      return;
    }
    sync();
    if (isExtraActive()) {
      focusExtra();
    }
  }

  return {
    open,
    openAdmin,
    close,
    toggle,
    toggleAdmin,
    isOpen: () => opened,
    sync,
  };
}
