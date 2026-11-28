// Okey taş sesleri: WebAudio ile sentezlenen kısa "tak"lar (ses dosyası yok).
// Ortak AudioContext ve ilk-jest açma mantığı audio-engine.js'dedir; çıkış sfx kanalına bağlanır.
// Sessiz tercihi localStorage'da tutulur; erişim her zaman try/catch içinde.

import {
  getAudioContext,
  getChannel,
  getVolume,
  installAudioUnlock,
  resume,
  setEnabled,
  setVolume,
} from './audio-engine.js';

const MUTE_KEY = 'kahvehane.okey.sesKapali';

let noiseBuf = null;
let noiseBufCtx = null;
let muted = readMuted();
const listeners = new Set();

setEnabled('sfx', !muted);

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

function ensureNoiseBuffer(ctx) {
  if (noiseBuf && noiseBufCtx === ctx) return noiseBuf;
  // 0.12 sn beyaz gürültü tamponu (tüm tıklar paylaşır)
  const len = Math.floor(ctx.sampleRate * 0.12);
  noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  noiseBufCtx = ctx;
  return noiseBuf;
}

// İlk (ve sonraki) jestlerde ortak bağlamı açar; tekrar çağrılması zararsızdır.
export function installSoundUnlock() {
  installAudioUnlock();
}

export function isSoundMuted() {
  return muted;
}

export function setSoundMuted(value) {
  muted = Boolean(value);
  writeMuted(muted);
  setEnabled('sfx', !muted);
  if (!muted) resume();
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
  return getVolume('sfx');
}

export function setSoundVolume(value) {
  return setVolume('sfx', value);
}

// Tek "tak": kısa bant geçiren gürültü + aşağı kayan üçgen ton (+ isteğe bağlı alçak gövde vuruşu)
function tak(
  ctx,
  out,
  buf,
  t,
  { vol = 1, bp = 1800, q = 1.2, noiseMs = 25, toneHz = 520, toneMs = 80, toneVol = 0.12, thump = 0 }
) {
  const detune = 1 + (Math.random() - 0.5) * 0.08;

  const src = ctx.createBufferSource();
  src.buffer = buf;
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
  ng.connect(out);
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
    og.connect(out);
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
    g2.connect(out);
    o2.start(t);
    o2.stop(t + 0.13);
  }
}

// kind: 'place' | 'discard' | 'draw' | 'meld' | 'select' | 'tick'
export function playOkeySound(kind, { volume = 1, delay = 0 } = {}) {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return;
  if (getVolume('master') <= 0.0001 || getVolume('sfx') <= 0.0001) return;
  const out = getChannel('sfx');
  if (!out) return;
  const buf = ensureNoiseBuffer(ctx);
  const t = ctx.currentTime + Math.max(0, delay) + 0.005;
  const v = Math.max(0, Math.min(1.5, volume));
  try {
    switch (kind) {
      case 'place':
        tak(ctx, out, buf, t, { vol: 0.6 * v, bp: 1700, toneHz: 480, toneVol: 0.10 });
        break;
      case 'discard':
        tak(ctx, out, buf, t, {
          vol: 1.0 * v,
          bp: 1400,
          q: 1.0,
          noiseMs: 34,
          toneHz: 420,
          toneMs: 90,
          toneVol: 0.12,
          thump: 0.20,
        });
        break;
      case 'draw':
        tak(ctx, out, buf, t, { vol: 0.75 * v, bp: 2400, toneHz: 660, toneMs: 70, toneVol: 0.10 });
        break;
      case 'meld':
        for (let i = 0; i < 3; i++) {
          tak(ctx, out, buf, t + i * 0.06, {
            vol: 0.7 * v,
            bp: 1600 + i * 180,
            toneHz: 500 + i * 40,
            toneVol: 0.09,
          });
        }
        break;
      case 'select':
        tak(ctx, out, buf, t, { vol: 0.35 * v, bp: 3000, q: 1.6, noiseMs: 12, toneVol: 0 });
        break;
      case 'tick':
        tak(ctx, out, buf, t, {
          vol: 0.32 * v,
          bp: 2800,
          q: 2.2,
          noiseMs: 10,
          toneHz: 880,
          toneMs: 28,
          toneVol: 0.08,
        });
        break;
      default:
        break;
    }
  } catch {
    // ses sentezi başarısız olursa oyun etkilenmez
  }
}
