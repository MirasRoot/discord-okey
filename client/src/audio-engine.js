// Ortak Web Audio motoru: tek AudioContext, master / music / sfx kanal düğümleri,
// algısal (kuadratik) kazanç eğrisi, ilk kullanıcı jestinde açma ve sekme gizlenince yumuşak kısma.

const HIDE_FADE_SEC = 0.2;
const SHOW_FADE_SEC = 0.3;

const volumes = {
  master: 0.8,
  music: 0.25,
  sfx: 0.8,
};

const enabled = {
  music: true,
  sfx: true,
};

let ctx = null;
let masterGain = null;
let musicGain = null;
let sfxGain = null;
let unlockInstalled = false;
let visibilityInstalled = false;
let hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';

// Algısal (kuadratik) seviye eğrisi: [0..1] kıstırılır, NaN/sayı dışı -> 0
export function volumeToGain(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  const clamped = Math.max(0, Math.min(1, v));
  return clamped * clamped;
}

// Kanal (müzik/efekt) seviyesi doğrusal: [0..1] kıstırılır, NaN/sayı dışı -> 0
export function channelToGain(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

// Etkin lineer kazanç: sekme gizliyse veya kanal kapalıysa 0, aksi halde master (kuadratik) x kanal (doğrusal)
export function effectiveGain({ master = 1, kanal = 1, enabled: isOn = true, hidden: isHidden = false } = {}) {
  if (isHidden || !isOn) return 0;
  return volumeToGain(master) * channelToGain(kanal);
}

function applyMasterGain({ rampSec = 0 } = {}) {
  if (!ctx || !masterGain) return;
  const target = hidden ? 0 : volumeToGain(volumes.master);
  const param = masterGain.gain;
  const now = ctx.currentTime;
  try {
    if (rampSec > 0) {
      if (typeof param.cancelAndHoldAtTime === 'function') {
        param.cancelAndHoldAtTime(now);
      } else {
        param.cancelScheduledValues(now);
      }
      // Rampa başlangıcını her zaman şimdiye sabitle (önceki rampa bitmişse ani sıçrama olmasın)
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(target, now + rampSec);
    } else {
      param.cancelScheduledValues(now);
      param.setValueAtTime(target, now);
    }
  } catch {
    param.value = target;
  }
}

function applyChannelGain(channel) {
  const node = channel === 'music' ? musicGain : channel === 'sfx' ? sfxGain : null;
  if (!ctx || !node) return;
  const target = enabled[channel] ? channelToGain(volumes[channel]) : 0;
  const param = node.gain;
  try {
    param.cancelScheduledValues(ctx.currentTime);
    param.setValueAtTime(target, ctx.currentTime);
  } catch {
    param.value = target;
  }
}

function onVisibilityChange() {
  if (typeof document === 'undefined') return;
  const nextHidden = document.visibilityState === 'hidden';
  if (nextHidden === hidden) return;
  hidden = nextHidden;
  if (hidden) {
    applyMasterGain({ rampSec: HIDE_FADE_SEC });
  } else {
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    applyMasterGain({ rampSec: SHOW_FADE_SEC });
  }
}

function installVisibilityListener() {
  if (visibilityInstalled || typeof document === 'undefined') return;
  visibilityInstalled = true;
  hidden = document.visibilityState === 'hidden';
  document.addEventListener('visibilitychange', onVisibilityChange);
}

function ensureContext() {
  if (ctx) return ctx;
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
  } catch {
    ctx = null;
    return null;
  }

  installVisibilityListener();

  masterGain = ctx.createGain();
  masterGain.gain.value = hidden ? 0 : volumeToGain(volumes.master);
  // Yumuşak master limiter: toplamda kırpılmayı (clipping) önler. Kompresörün otomatik telafi
  // kazancı (~+3 dB) sonrasındaki trim ile geri alınır; düğüm kurulamazsa doğrudan çıkışa bağlanır.
  try {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    const trim = ctx.createGain();
    trim.gain.value = 0.708; // -3 dB
    masterGain.connect(limiter);
    limiter.connect(trim);
    trim.connect(ctx.destination);
  } catch {
    masterGain.connect(ctx.destination);
  }

  musicGain = ctx.createGain();
  musicGain.gain.value = enabled.music ? channelToGain(volumes.music) : 0;
  musicGain.connect(masterGain);

  sfxGain = ctx.createGain();
  sfxGain.gain.value = enabled.sfx ? channelToGain(volumes.sfx) : 0;
  sfxGain.connect(masterGain);

  return ctx;
}

function onGesture() {
  const c = ensureContext();
  if (c && c.state !== 'running') {
    c.resume().catch(() => {});
  }
}

// İlk (ve sonraki) kullanıcı jestlerinde AudioContext'i açar/sürdürür; tekrar çağrılması zararsızdır.
export function installAudioUnlock() {
  installVisibilityListener();
  if (unlockInstalled || typeof window === 'undefined') return;
  unlockInstalled = true;
  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onGesture, { capture: true, passive: true });
}

export function getAudioContext() {
  return ctx;
}

export function getChannel(channel) {
  if (channel !== 'music' && channel !== 'sfx') return null;
  if (!ensureContext()) return null;
  return channel === 'music' ? musicGain : sfxGain;
}

export function getVolume(channel) {
  if (channel !== 'master' && channel !== 'music' && channel !== 'sfx') return 0;
  return volumes[channel];
}

export function setVolume(channel, value) {
  if (channel !== 'master' && channel !== 'music' && channel !== 'sfx') return 0;
  const num = Number(value);
  if (!Number.isFinite(num)) return volumes[channel];
  const clamped = Math.max(0, Math.min(1, num));
  volumes[channel] = clamped;
  if (channel === 'master') {
    applyMasterGain({ rampSec: 0 });
  } else {
    applyChannelGain(channel);
  }
  return clamped;
}

export function isEnabled(channel) {
  if (channel !== 'music' && channel !== 'sfx') return false;
  return enabled[channel];
}

export function setEnabled(channel, value) {
  if (channel !== 'music' && channel !== 'sfx') return false;
  enabled[channel] = Boolean(value);
  applyChannelGain(channel);
  return enabled[channel];
}

export function resume() {
  installVisibilityListener();
  const c = ensureContext();
  if (!c) return Promise.resolve(null);
  if (c.state !== 'running') {
    return c.resume().then(() => c).catch(() => c);
  }
  return Promise.resolve(c);
}

// Bir medya öğesinin (ör. intro videosu) sesini müzik kanalına bağlar; master/müzik seviyesi ve açık/kapalı durumu geçerli olur.
// Bağlanamazsa (bağlam yok/askıda, öğe zaten bağlı) null döner; başarıda bağlantıyı kesen bir fonksiyon döner.
export function connectMediaToMusic(mediaEl) {
  if (!mediaEl || typeof mediaEl !== 'object') return null;
  const c = ensureContext();
  if (!c || c.state !== 'running' || !musicGain || typeof c.createMediaElementSource !== 'function') return null;
  try {
    const src = c.createMediaElementSource(mediaEl);
    src.connect(musicGain);
    return () => {
      try {
        src.disconnect();
      } catch {
        // zaten bağlı değil
      }
    };
  } catch {
    return null;
  }
}
