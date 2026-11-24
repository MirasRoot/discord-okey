// Okey taş sesleri: WebAudio ile sentezlenen kısa "tak"lar (ses dosyası yok).
// AudioContext ilk kullanıcı jestinde oluşturulur/sürdürülür (Discord iframe otomatik oynatma kuralı).
// Sessiz tercihi localStorage'da tutulur; erişim her zaman try/catch içinde.

const MUTE_KEY = 'kahvehane.okey.sesKapali';

let ctx = null;
let master = null;
let noiseBuf = null;
let unlockInstalled = false;
let muted = readMuted();
let masterVolume = 0.8;
const listeners = new Set();

function readMuted() {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeMuted(value) {
  try {
    window.localStorage.setItem(MUTE_KEY, value ? '1' : '0');
  } catch {
    // depolama kapalı olabilir (gizli pencere / iframe); tercih yalnız bu oturumda geçerli
  }
}

function ensureContext() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
  } catch {
    ctx = null;
    return null;
  }
  master = ctx.createGain();
  master.gain.value = masterVolume;
  master.connect(ctx.destination);

  // 0.12 sn beyaz gürültü tamponu (tüm tıklar paylaşır)
  const len = Math.floor(ctx.sampleRate * 0.12);
  noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return ctx;
}

function onGesture() {
  if (muted) return;
  const c = ensureContext();
  if (c && c.state !== 'running') {
    c.resume().catch(() => {});
  }
}

// İlk (ve sonraki) jestlerde bağlamı açar; tekrar çağrılması zararsızdır.
export function installSoundUnlock() {
  if (unlockInstalled || typeof window === 'undefined') return;
  unlockInstalled = true;
  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onGesture, { capture: true, passive: true });
}

export function isSoundMuted() {
  return muted;
}

export function setSoundMuted(value) {
  muted = Boolean(value);
  writeMuted(muted);
  if (!muted) onGesture();
  for (const fn of listeners) fn(muted);
}

export function toggleSoundMuted() {
  setSoundMuted(!muted);
  return muted;
}

export function onSoundMuteChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getSoundVolume() {
  return masterVolume;
}

export function setSoundVolume(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return masterVolume;
  masterVolume = Math.max(0, Math.min(1, num));
  if (master) master.gain.value = masterVolume;
  return masterVolume;
}

// Tek "tak": kısa bant geçiren gürültü + aşağı kayan üçgen ton (+ isteğe bağlı alçak gövde vuruşu)
function tak(t, { vol = 1, bp = 1800, q = 1.2, noiseMs = 25, toneHz = 520, toneMs = 80, toneVol = 0.12, thump = 0 }) {
  const detune = 1 + (Math.random() - 0.5) * 0.08;

  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.value = bp * detune;
  filt.Q.value = q;
  const ng = ctx.createGain();
  const nDur = noiseMs / 1000;
  ng.gain.setValueAtTime(0.35 * vol, t);
  ng.gain.exponentialRampToValueAtTime(0.0008, t + nDur);
  src.connect(filt);
  filt.connect(ng);
  ng.connect(master);
  src.start(t, Math.random() * 0.05, nDur + 0.01);

  if (toneVol > 0) {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const tDur = toneMs / 1000;
    osc.frequency.setValueAtTime(toneHz * detune, t);
    osc.frequency.exponentialRampToValueAtTime(toneHz * 0.5 * detune, t + tDur);
    const og = ctx.createGain();
    og.gain.setValueAtTime(toneVol * vol, t);
    og.gain.exponentialRampToValueAtTime(0.0005, t + tDur);
    osc.connect(og);
    og.connect(master);
    osc.start(t);
    osc.stop(t + tDur + 0.02);
  }

  if (thump > 0) {
    // Çuha/ahşaba düşen taşın tok gövdesi
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(170, t);
    o2.frequency.exponentialRampToValueAtTime(85, t + 0.09);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(thump * vol, t);
    g2.gain.exponentialRampToValueAtTime(0.0005, t + 0.11);
    o2.connect(g2);
    g2.connect(master);
    o2.start(t);
    o2.stop(t + 0.13);
  }
}

// kind: 'place' | 'discard' | 'draw' | 'meld' | 'select' | 'tick'
export function playOkeySound(kind, { volume = 1, delay = 0 } = {}) {
  if (muted || masterVolume <= 0.0001 || !ctx || ctx.state !== 'running' || !noiseBuf) return;
  const t = ctx.currentTime + Math.max(0, delay) + 0.005;
  const v = Math.max(0, Math.min(1.5, volume));
  try {
    switch (kind) {
      case 'place':
        tak(t, { vol: 0.6 * v, bp: 1700, toneHz: 480, toneVol: 0.10 });
        break;
      case 'discard':
        tak(t, { vol: 1.0 * v, bp: 1400, q: 1.0, noiseMs: 34, toneHz: 420, toneMs: 90, toneVol: 0.12, thump: 0.20 });
        break;
      case 'draw':
        tak(t, { vol: 0.75 * v, bp: 2400, toneHz: 660, toneMs: 70, toneVol: 0.10 });
        break;
      case 'meld':
        for (let i = 0; i < 3; i++) {
          tak(t + i * 0.06, { vol: 0.7 * v, bp: 1600 + i * 180, toneHz: 500 + i * 40, toneVol: 0.09 });
        }
        break;
      case 'select':
        tak(t, { vol: 0.35 * v, bp: 3000, q: 1.6, noiseMs: 12, toneVol: 0 });
        break;
      case 'tick':
        tak(t, { vol: 0.32 * v, bp: 2800, q: 2.2, noiseMs: 10, toneHz: 880, toneMs: 28, toneVol: 0.08 });
        break;
      default:
        break;
    }
  } catch {
    // ses sentezi başarısız olursa oyun etkilenmez
  }
}
