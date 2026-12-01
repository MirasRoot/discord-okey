// Ses efektleri: ayak sesi (zemine göre), yumruk, çay bardağı şıngırtısı, sandalye gıcırtısı.
// Hepsi WebAudio ile sentezlenir (ses dosyası yok) ve audio-engine'in sfx kanalına bağlanır.
// Sunucu değişikliği yok: mevcut state/punched/tea olaylarından ve enterpole uzak konumlardan türetilir.

import { BLUE_RUG_SPOTS, RED_RUG_SPOTS, RUG_SIZE, ZONE_EDGE_X } from './constants.js';
import { getAudioContext, getChannel, getVolume } from './audio-engine.js';
import { isSoundMuted } from './okey-sound.js';

export const HEAR_MAX_DIST = 10; // bu mesafeden uzaktaki sesler çalınmaz
export const HEAR_REF_DIST = 1.5; // bu mesafe içinde tam ses
const MOVING_MIN_SPEED = 0.3; // altında "duruyor" sayılır (m/sn)
const RUGS = [...RED_RUG_SPOTS, ...BLUE_RUG_SPOTS];

// Parke (ahşap zemin) adım sesi ayarları. Ses üç katmandan oluşur:
//   1) topuk "tok" klik: çok kısa yüksek bant gürültü, keskin atak,
//   2) ahşap modal tınlama: birkaç sinüs modu, kısa üstel sönüm (uzun gürültü kuyruğu yok),
//   3) parmak ucu ikinci teması: topuktan biraz sonra, daha kısık ve daha kuru.
// Nadiren tahtanın hafif gıcırtısı eklenir. Hepsi sfx kanalına ve mesafe kazancına (v) uyar.
export const PARKE_ADIM = {
  // Topuk klik: bant geçiren gürültü merkez frekansı (Hz), Q, süre (sn), kazanç
  klik: { frekans: 3200, q: 0.9, sure: 0.006, kazanc: 0.5 },
  // Ahşap modları: frekans (Hz), sönüm süresi (sn, ~-44..-54 dB'e iniş), kazanç.
  // 200-700 Hz gövde modları + 1-2 kHz "tahta" parlaklığı. Düşük mod en uzun sürer.
  modlar: [
    { frekans: 225, sure: 0.09, kazanc: 0.16 },
    { frekans: 395, sure: 0.07, kazanc: 0.12 },
    { frekans: 640, sure: 0.055, kazanc: 0.08 },
    { frekans: 1480, sure: 0.04, kazanc: 0.05 },
  ],
  modAtakSn: 0.0015, // sinüs modu doğrusal atak süresi (başlangıçta çıtırtı olmasın)
  modSapma: 0.012, // her modun kendi küçük frekans sapması (±oran), mekanik tekrar hissi olmasın
  // Parmak ucu teması: gecikme aralığı (sn), seviye aralığı (dB), ilk N gövde modu,
  // modların süre çarpanı (daha kuru) ve perde çarpanı (biraz daha ince temas)
  parmak: { gecikmeMin: 0.06, gecikmeMax: 0.11, dbMin: -10, dbMax: -8, modSayisi: 2, sureCarpani: 0.6, perdeCarpani: 1.08 },
  // Adım başına varyasyon: perde ±oran (0.05 = ±%5), kazanç ±dB
  perdeSapma: 0.05,
  kazancSapmaDb: 1.5,
  // Nadir gıcırtı: olasılık, glide frekans aralığı (Hz), süre (sn), kazanç (çok kısık), topuğa göre gecikme (sn)
  gicirti: { olasilik: 0.08, fMin: 600, fMax: 1200, sureMin: 0.09, sureMax: 0.16, kazanc: 0.022, gecikme: 0.012 },
};

const dbToGain = (db) => Math.pow(10, db / 20);
const araliktan = (rnd, a, b) => a + (b - a) * rnd();

// Saf: bir parke adımının planı (frekanslar, süreler, kazançlar). rnd [0,1) üretir; testte sabitlenir.
// Kazançlar mesafe kazancı (v) ile çarpılmadan önceki değerlerdir.
export function parkeAdimPlani(rnd = Math.random, ayar = PARKE_ADIM) {
  const perde = 1 + (rnd() * 2 - 1) * ayar.perdeSapma;
  const kazanc = dbToGain((rnd() * 2 - 1) * ayar.kazancSapmaDb);
  const klik = { frekans: ayar.klik.frekans * perde, q: ayar.klik.q, sure: ayar.klik.sure, kazanc: ayar.klik.kazanc * kazanc };
  const modlar = ayar.modlar.map((m) => ({
    frekans: m.frekans * perde * (1 + (rnd() * 2 - 1) * ayar.modSapma),
    sure: m.sure,
    kazanc: m.kazanc * kazanc,
  }));
  const p = ayar.parmak;
  const pk = kazanc * dbToGain(araliktan(rnd, p.dbMin, p.dbMax));
  const parmak = {
    gecikme: araliktan(rnd, p.gecikmeMin, p.gecikmeMax),
    klik: { ...klik, frekans: klik.frekans * p.perdeCarpani, kazanc: ayar.klik.kazanc * pk },
    modlar: modlar.slice(0, p.modSayisi).map((m, i) => ({
      frekans: m.frekans * p.perdeCarpani,
      sure: m.sure * p.sureCarpani,
      kazanc: ayar.modlar[i].kazanc * pk,
    })),
  };
  const g = ayar.gicirti;
  let gicirti = null;
  if (rnd() < g.olasilik) {
    gicirti = {
      f0: araliktan(rnd, g.fMin, g.fMax),
      f1: araliktan(rnd, g.fMin, g.fMax),
      sure: araliktan(rnd, g.sureMin, g.sureMax),
      kazanc: g.kazanc * kazanc,
      gecikme: g.gecikme,
    };
  }
  return { perde, kazanc, klik, modlar, parmak, gicirti };
}

// --- Saf yardımcılar (test edilir) ---

// Mesafeye göre kazanç: ref içinde 1, max'ta 0, arada kuadratik düşüş
export function distanceGain(dist, maxDist = HEAR_MAX_DIST, refDist = HEAR_REF_DIST) {
  if (!Number.isFinite(dist) || dist < 0) return 0;
  if (dist >= maxDist) return 0;
  if (dist <= refDist) return 1;
  const k = 1 - (dist - refDist) / (maxDist - refDist);
  return k * k;
}

// Nokta kilimin içinde mi (ry kadar dönmüş dikdörtgen)
export function insideRug(x, z, rug) {
  const dx = x - rug.x;
  const dz = z - rug.z;
  const c = Math.cos(rug.ry || 0);
  const s = Math.sin(rug.ry || 0);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return Math.abs(lx) <= (RUG_SIZE.w / 2) * rug.sx && Math.abs(lz) <= (RUG_SIZE.d / 2) * rug.sz;
}

// Zemin türü: kilim > doğu kanat halısı > parke
export function surfaceAt(x, z) {
  for (let i = 0; i < RUGS.length; i++) {
    if (insideRug(x, z, RUGS[i])) return 'kilim';
  }
  if (x > ZONE_EDGE_X) return 'hali';
  return 'parke';
}

// Adım uzunluğu (m): yürüyüş (4 m/sn) ve koşu (6.8 m/sn); ritim = hız / adım uzunluğu
export function strideForSpeed(speed) {
  return speed > 5.2 ? 1.25 : 0.85;
}

// Yürüme animasyonunda ayağın yere bastığı an sayısı: bacak sin(faz) ile salınır; salınım sıfırdan
// geçerken (faz = kπ) bacak dik, gövde en aşağıda, ayak yerde. Tepe noktasında (π/2 + kπ) iki ayak
// havadadır. prev -> next arasında geçilen temas sayısı (en çok 2).
export function ayakTemasSayisi(prevPhase, nextPhase) {
  if (!Number.isFinite(prevPhase) || !Number.isFinite(nextPhase) || nextPhase <= prevPhase) return 0;
  const sira = (ph) => Math.floor(ph / Math.PI);
  return Math.min(sira(nextPhase) - sira(prevPhase), 2);
}

// Animasyonun ayak temas sayacından bu karede çalınacak adım sesi sayısı (sayaç geri giderse 0)
export function temasFarki(onceki, simdiki) {
  if (!Number.isFinite(onceki) || !Number.isFinite(simdiki) || simdiki <= onceki) return 0;
  return Math.min(simdiki - onceki, 2);
}

// Yürüyen oyuncunun biriken mesafesinden kaç adım sesi çıkacağını hesaplar (avatar sayacı yoksa yedek)
export function stepAdvance(accum, speed, dt, anim = 'walk') {
  if (anim !== 'walk' || !(speed > MOVING_MIN_SPEED) || !(dt > 0)) return { accum: 0, steps: 0 };
  const stride = strideForSpeed(speed);
  let a = accum + speed * dt;
  let steps = 0;
  while (a >= stride && steps < 2) {
    a -= stride;
    steps++;
  }
  if (a >= stride) a = 0; // uzun kare/gecikme: birikimi at, art arda adım patlaması olmasın
  return { accum: a, steps };
}

// Anahtar başına bekleme + tür başına pencere içi ses sınırı (kalabalıkta gürültü/CPU patlamasını önler)
// Tür bazlı bekleme: adım koşuda ~184 ms aralıklı (200 ms bekleme her ikinci adımı düşürürdü), çay için bekleme yok
const KIND_COOLDOWN_MS = { step: 100, clink: 0 };
// Tür bazlı pencere sınırı: koşan birkaç oyuncu adım penceresini doldurmasın (kendi adımların düşmesin)
const KIND_MAX_PER_WINDOW = { step: 8 };
export function createVoiceLimiter({ cooldownMs = 200, maxPerWindow = 4, windowMs = 250, cooldownByKind = KIND_COOLDOWN_MS, maxByKind = {} } = {}) {
  const lastByKey = new Map();
  const recent = new Map(); // tür -> zaman damgaları
  return {
    tryAcquire(kind, key, nowMs) {
      const id = `${kind}:${key}`;
      const last = lastByKey.get(id);
      const cd = cooldownByKind && cooldownByKind[kind] !== undefined ? cooldownByKind[kind] : cooldownMs;
      if (last !== undefined && nowMs - last < cd) return false;
      const list = (recent.get(kind) || []).filter((t) => nowMs - t < windowMs);
      const max = maxByKind && maxByKind[kind] !== undefined ? maxByKind[kind] : maxPerWindow;
      if (list.length >= max) {
        recent.set(kind, list);
        return false;
      }
      list.push(nowMs);
      recent.set(kind, list);
      lastByKey.set(id, nowMs);
      if (lastByKey.size > 256) {
        for (const [k, t] of lastByKey) if (nowMs - t > 5000) lastByKey.delete(k);
      }
      return true;
    },
  };
}

export function isSeatedPlayer(p) {
  if (!p) return false;
  return (
    (p.seat !== null && p.seat !== undefined) ||
    (p.salon !== null && p.salon !== undefined) ||
    (p.yanci !== null && p.yanci !== undefined)
  );
}

// --- Sentez ---

let noiseBuf = null;
let noiseCtx = null;
function noise(ctx) {
  if (noiseBuf && noiseCtx === ctx) return noiseBuf;
  const len = Math.floor(ctx.sampleRate * 0.8);
  noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  noiseCtx = ctx;
  return noiseBuf;
}

function noiseBurst(ctx, out, t, { type = 'bandpass', f0, f1 = f0, q = 1, dur = 0.05, vol = 0.3 }) {
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  const filt = ctx.createBiquadFilter();
  filt.type = type;
  filt.Q.value = q;
  filt.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) filt.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + Math.min(0.012, dur * 0.3));
  g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
  src.connect(filt);
  filt.connect(g);
  g.connect(out);
  src.onended = () => {
    src.disconnect();
    filt.disconnect();
    g.disconnect();
  };
  // ofset + süre tampon uzunluğuna (0.8 sn) sığar; kesilen patlama tık sesi yapmasın
  src.start(t, Math.random() * 0.2, Math.min(dur + 0.02, 0.5));
}

function tone(ctx, out, t, { type = 'sine', f0, f1 = f0, dur = 0.1, vol = 0.2 }) {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(Math.max(0.0006, vol), t);
  g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
  osc.connect(g);
  g.connect(out);
  osc.onended = () => {
    osc.disconnect();
    g.disconnect();
  };
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

// Ahşap modu: doğrusal kısa atak + üstel sönüm, tek sinüs
function woodMode(ctx, out, t, { frekans, sure, kazanc }, atak) {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(frekans, t);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(Math.max(0.0006, kazanc), t + atak);
  g.gain.exponentialRampToValueAtTime(0.0003, t + atak + sure);
  osc.connect(g);
  g.connect(out);
  osc.onended = () => {
    osc.disconnect();
    g.disconnect();
  };
  osc.start(t);
  osc.stop(t + atak + sure + 0.01);
}

// Tahta gıcırtısı: dar bantlı üçgen dalga glide, yumuşak giriş/çıkış
function woodCreak(ctx, out, t, { f0, f1, sure, kazanc }) {
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(f1, t + sure);
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.Q.value = 3;
  filt.frequency.setValueAtTime(Math.sqrt(f0 * f1), t);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, kazanc), t + sure * 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, t + sure);
  osc.connect(filt);
  filt.connect(g);
  g.connect(out);
  osc.onended = () => {
    osc.disconnect();
    filt.disconnect();
    g.disconnect();
  };
  osc.start(t);
  osc.stop(t + sure + 0.01);
}

// Parke: topuk klik + ahşap modları, ardından kısık parmak ucu teması, nadiren gıcırtı
function synthParke(ctx, out, t, v) {
  const plan = parkeAdimPlani();
  const atak = PARKE_ADIM.modAtakSn;
  const k = plan.klik;
  noiseBurst(ctx, out, t, { f0: k.frekans, q: k.q, dur: k.sure, vol: k.kazanc * v });
  for (const m of plan.modlar) woodMode(ctx, out, t, { ...m, kazanc: m.kazanc * v }, atak);
  const p = plan.parmak;
  const tp = t + p.gecikme;
  noiseBurst(ctx, out, tp, { f0: p.klik.frekans, q: p.klik.q, dur: p.klik.sure, vol: p.klik.kazanc * v });
  for (const m of p.modlar) woodMode(ctx, out, tp, { ...m, kazanc: m.kazanc * v }, atak);
  if (plan.gicirti) {
    const c = plan.gicirti;
    woodCreak(ctx, out, t + c.gecikme, { ...c, kazanc: c.kazanc * v });
  }
}

function synthStep(ctx, out, t, surface, v) {
  const r = 0.9 + Math.random() * 0.2; // her adımda hafif ton farkı
  if (surface === 'parke') {
    synthParke(ctx, out, t, v);
  } else if (surface === 'hali') {
    noiseBurst(ctx, out, t, { type: 'lowpass', f0: 520 * r, q: 0.6, dur: 0.07, vol: 0.22 * v });
    tone(ctx, out, t, { f0: 95 * r, f1: 60, dur: 0.07, vol: 0.08 * v });
  } else {
    // kilim: halıdan biraz dolgun, hafif hışırtılı
    noiseBurst(ctx, out, t, { type: 'lowpass', f0: 800 * r, q: 0.7, dur: 0.06, vol: 0.2 * v });
    noiseBurst(ctx, out, t + 0.012, { f0: 2600, q: 0.8, dur: 0.035, vol: 0.05 * v });
    tone(ctx, out, t, { f0: 110 * r, f1: 62, dur: 0.08, vol: 0.12 * v });
  }
}

function synthPunch(ctx, out, t, whoosh, hit, hitDelay = 0.11) {
  if (whoosh > 0.01) {
    noiseBurst(ctx, out, t, { f0: 500, f1: 2200, q: 0.9, dur: 0.14, vol: 0.28 * whoosh });
  }
  if (hit > 0.01) {
    const th = t + hitDelay;
    tone(ctx, out, th, { f0: 190, f1: 48, dur: 0.16, vol: 0.5 * hit });
    noiseBurst(ctx, out, th, { type: 'lowpass', f0: 900, q: 0.7, dur: 0.09, vol: 0.4 * hit });
  }
}

function synthClink(ctx, out, t, v) {
  // Bardak-tabak: yüksek, hızlı sönen sinüs ortak tonları; iki vuruş
  const partials = [2480, 3720, 5890];
  for (let n = 0; n < 2; n++) {
    const tt = t + n * 0.075;
    const k = n === 0 ? 1 : 0.55;
    for (let i = 0; i < partials.length; i++) {
      const f = partials[i] * (1 + (Math.random() - 0.5) * 0.02);
      tone(ctx, out, tt, { f0: f, dur: 0.28 - i * 0.07, vol: (0.16 / (i + 1)) * v * k });
    }
    noiseBurst(ctx, out, tt, { f0: 5200, q: 2, dur: 0.012, vol: 0.12 * v * k });
  }
}

function synthChair(ctx, out, t, sitting, v) {
  const a = sitting ? 150 : 230;
  const b = sitting ? 240 : 140;
  tone(ctx, out, t, { type: 'sawtooth', f0: a, f1: b, dur: 0.26, vol: 0.05 * v });
  noiseBurst(ctx, out, t, { f0: 620, f1: 380, q: 5, dur: 0.24, vol: 0.1 * v });
  if (sitting) tone(ctx, out, t + 0.22, { f0: 120, f1: 55, dur: 0.12, vol: 0.28 * v });
  else noiseBurst(ctx, out, t + 0.02, { type: 'lowpass', f0: 700, dur: 0.05, vol: 0.12 * v });
}

// --- Yönetici ---

// Zamanlama payı: saldırı/atak başı kırpılmasın
const SES_ONDE_SN = 0.02;

export function createEfektler() {
  const limiter = createVoiceLimiter({ maxByKind: KIND_MAX_PER_WINDOW });
  const stepAccum = new Map(); // oyuncu id -> biriken mesafe (avatar sayacı yoksa yedek)
  const footCount = new Map(); // oyuncu id -> son görülen ayak temas sayacı
  const prevSeated = new Map(); // oyuncu id -> son oturma durumu
  let listener = { x: 0, z: 0 };

  // Hazır, sessiz değil ve sekme görünürse bağlam/kanal döner; aksi halde hiçbir şey zamanlanmaz
  function ready() {
    if (isSoundMuted()) return null;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return null;
    const ctx = getAudioContext();
    if (!ctx || ctx.state !== 'running') return null;
    if (getVolume('master') <= 0.0001 || getVolume('sfx') <= 0.0001) return null;
    const out = getChannel('sfx');
    return out ? { ctx, out } : null;
  }

  function gainAt(x, z) {
    return distanceGain(Math.hypot(x - listener.x, z - listener.z));
  }

  function play(kind, key, x, z, fn) {
    const v = gainAt(x, z);
    if (v <= 0.01) return;
    try {
      const r = ready(); // ready() hatası da oyunu etkilemesin
      if (!r) return;
      if (!limiter.tryAcquire(kind, key, performance.now())) return;
      fn(r.ctx, r.out, r.ctx.currentTime + SES_ONDE_SN, v);
    } catch {
      // ses sentezi başarısız olursa oyun etkilenmez
    }
  }

  // Her karede: ayak sesleri + otur/kalk geçişleri. Yerel oyuncu yoksa hiçbir şey yapmaz.
  function update(players, myId, dt) {
    const me = players.get(myId);
    if (!me) return;
    listener = { x: me.x, z: me.z };
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    for (const p of players.values()) {
      const seated = isSeatedPlayer(p);
      const was = prevSeated.get(p.id);
      prevSeated.set(p.id, seated);
      if (hidden) {
        stepAccum.delete(p.id);
        footCount.delete(p.id);
        continue;
      }
      if (was !== undefined && was !== seated) {
        play('chair', p.id, p.x, p.z, (ctx, out, t, v) => synthChair(ctx, out, t, seated, v));
      }
      if (seated) {
        stepAccum.delete(p.id);
        footCount.delete(p.id);
        continue;
      }
      let steps = 0;
      const temas = p.avatar && typeof p.avatar.getFootfalls === 'function' ? p.avatar.getFootfalls() : NaN;
      if (Number.isFinite(temas)) {
        // Ses animasyondaki ayak temasına bağlı: ilk karede yalnız sayaç kaydedilir
        if (footCount.has(p.id)) steps = temasFarki(footCount.get(p.id), temas);
        footCount.set(p.id, temas);
      } else {
        const speed = Number.isFinite(p.speed) ? p.speed : 0;
        const res = stepAdvance(stepAccum.get(p.id) || 0, speed, Math.min(dt, 0.1), p.anim);
        if (res.accum > 0) stepAccum.set(p.id, res.accum);
        else stepAccum.delete(p.id);
        steps = res.steps;
      }
      if (steps > 0) {
        const surface = surfaceAt(p.x, p.z);
        play('step', p.id, p.x, p.z, (ctx, out, t, v) => synthStep(ctx, out, t, surface, v));
      }
    }
    if (prevSeated.size > players.size + 8) {
      for (const id of Array.from(prevSeated.keys())) {
        if (!players.has(id)) {
          prevSeated.delete(id);
          stepAccum.delete(id);
          footCount.delete(id);
        }
      }
    }
  }

  // Yumruk: saldıran konumunda whoosh, kurban konumunda darbe
  // opts.whoosh=false: yalnız darbe (sunucu onaylı); opts.impact=false: yalnız whoosh (yerel tahmin, ıska olabilir)
  function punch(attacker, victim, { whoosh = true, impact = true } = {}) {
    if (!attacker) return;
    const target = victim || attacker;
    const vw = whoosh ? gainAt(attacker.x, attacker.z) : 0;
    const vh = impact ? gainAt(target.x, target.z) : 0;
    if (Math.max(vw, vh) <= 0.01) return;
    const r = ready();
    const kind = whoosh ? 'punch' : 'punchHit';
    if (!r || !limiter.tryAcquire(kind, attacker.id, performance.now())) return;
    try {
      synthPunch(r.ctx, r.out, r.ctx.currentTime + SES_ONDE_SN, vw, vh, whoosh ? 0.11 : 0);
    } catch {
      // yoksay
    }
  }

  // Çay bardağı alıcının eline vardığında
  function teaArrived(x, z, key = 'cay') {
    play('clink', key, x, z, (ctx, out, t, v) => synthClink(ctx, out, t, v));
  }

  return { update, punch, teaArrived };
}
