// İstemci ayarlar deposu (localStorage, try/catch, değişim olayı) + ESC ayarlar paneli.
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent ile yazılır.

export const SETTINGS_STORAGE_KEY = 'kahvehane.ayarlar';
export const QUALITY_OPTIONS = Object.freeze(['otomatik', 'dusuk', 'orta', 'yuksek']);

export const DEFAULT_SETTINGS = Object.freeze({
  puanGostergesi: false,
  sesSeviyesi: 0.8,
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

export function sanitizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const ses = typeof src.sesSeviyesi === 'number' ? src.sesSeviyesi : NaN;
  const fare = typeof src.fareHassasiyeti === 'number' ? src.fareHassasiyeti : NaN;
  const kalite = QUALITY_OPTIONS.includes(src.kalite) ? src.kalite : DEFAULT_SETTINGS.kalite;

  return {
    puanGostergesi:
      typeof src.puanGostergesi === 'boolean'
        ? src.puanGostergesi
        : DEFAULT_SETTINGS.puanGostergesi,
    sesSeviyesi: Number.isFinite(ses)
      ? Math.round(clamp(ses, 0, 1) * 100) / 100
      : DEFAULT_SETTINGS.sesSeviyesi,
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

export const settings = createSettingsStore();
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
      background: rgba(12, 8, 6, 0.64);
      backdrop-filter: blur(3px);
      pointer-events: auto;
    }
    #settings-overlay.hidden {
      display: none;
    }
    .settings-card {
      width: min(430px, 92vw);
      max-height: 86vh;
      overflow-y: auto;
      text-align: left;
      gap: 12px;
    }
    .settings-card .okey-modal-title {
      text-align: center;
    }
    .settings-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .settings-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 10px;
      border-radius: 9px;
      background: rgba(20, 12, 8, 0.52);
      border: 1px solid rgba(255, 214, 155, 0.2);
    }
    .settings-row-col {
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
    }
    .settings-row-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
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
      accent-color: #d98c1f;
      cursor: pointer;
    }
    .settings-sub {
      font-size: 0.74rem;
      color: #d9edd9;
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
  `;
  document.head.appendChild(style);
}

// Sade, işlevsel ESC ayarlar paneli (mevcut HUD stillerini kullanır)
export function createSettingsPanel({
  store = settings,
  getPerfStatus = null,
  getPingMs = null,
  onOpenChange = null,
  onVolumeInput = null,
  onPerfFallback = null,
  extraSectionEl = null,
  onSync = null,
} = {}) {
  if (typeof document === 'undefined' || !document.body) {
    return {
      open() {},
      close() {},
      toggle() {},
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

  const title = document.createElement('div');
  title.className = 'okey-modal-title';
  title.textContent = 'Ayarlar';
  card.appendChild(title);

  const list = document.createElement('div');
  list.className = 'settings-list';

  // 1) Puan göstergesi
  const puanRow = document.createElement('div');
  puanRow.className = 'settings-row';
  const puanLabel = document.createElement('span');
  puanLabel.className = 'settings-label';
  puanLabel.textContent = 'Istaka puan göstergesi';
  const puanBtn = document.createElement('button');
  puanBtn.type = 'button';
  puanBtn.className = 'okey-btn';
  puanBtn.addEventListener('click', () => {
    store.set('puanGostergesi', !store.getKey('puanGostergesi'));
  });
  puanRow.appendChild(puanLabel);
  puanRow.appendChild(puanBtn);
  list.appendChild(puanRow);

  // 2) Ses seviyesi
  const sesRow = document.createElement('div');
  sesRow.className = 'settings-row settings-row-col';
  const sesHead = document.createElement('div');
  sesHead.className = 'settings-row-head';
  const sesLabel = document.createElement('label');
  sesLabel.className = 'settings-label';
  sesLabel.htmlFor = 'settings-ses-range';
  sesLabel.textContent = 'Ses seviyesi';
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
    onVolumeInput?.(vol);
    store.set('sesSeviyesi', vol);
  });
  sesRow.appendChild(sesHead);
  sesRow.appendChild(sesRange);
  list.appendChild(sesRow);

  // 3) Fare hassasiyeti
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

  // 4) Kalite seçimi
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
  perfBtn.className = 'okey-btn';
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

  card.appendChild(list);

  if (extraSectionEl) {
    card.appendChild(extraSectionEl);
  }

  const actions = document.createElement('div');
  actions.className = 'okey-modal-actions';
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

  function sync() {
    const cur = store.get();

    puanBtn.textContent = cur.puanGostergesi ? 'Açık' : 'Kapalı';
    puanBtn.className = cur.puanGostergesi ? 'okey-btn okey-btn-gold' : 'okey-btn';
    puanBtn.setAttribute('aria-pressed', cur.puanGostergesi ? 'true' : 'false');

    const pct = Math.round(cur.sesSeviyesi * 100);
    sesRange.value = String(pct);
    sesVal.textContent = `${pct}%`;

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
    perfBtn.className = perfOn ? 'okey-btn okey-btn-gold' : 'okey-btn';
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
  }

  store.onChange(() => sync());
  sync();

  function open() {
    if (opened) return;
    opened = true;
    sync();
    overlay.classList.remove('hidden');
    onOpenChange?.(true);
  }

  function close() {
    if (!opened) return;
    opened = false;
    overlay.classList.add('hidden');
    onOpenChange?.(false);
  }

  function toggle() {
    if (opened) close();
    else open();
  }

  return {
    open,
    close,
    toggle,
    isOpen: () => opened,
    sync,
  };
}
