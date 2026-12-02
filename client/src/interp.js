// Uzak oyuncular için zaman damgalı anlık görüntü ara değerleme ve kısa ekstrapolasyon tamponu.
// Yerel oyuncu bu tamponu kullanmaz.

export const DEFAULT_INTERP_DELAY_MS = 100;
export const DEFAULT_MAX_EXTRAP_MS = 150;
export const DEFAULT_JUMP_DIST = 6.0;

const MAX_BUFFER_SAMPLES = 16;
const MIN_SAMPLE_DT_MS = 1;
const MAX_VELOCITY_DT_SEC = 0.35;
const MAX_EXTRAP_SPEED = 7.5; // koşu hızı (6.8) üstüne ekstrapolasyon güvenlik tavanı
const DUPLICATE_POS_EPS = 1e-4;
const MAX_DUPLICATE_WALK_SKIP_MS = 65; // 40 ms sunucu tikinde tek tekrarlı yürüyüş örneğini atla; 2. tikte (duvar vb.) kabul et

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function lerpAngle(a, b, t) {
  let diff = (b - a) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export function createRemoteInterp({
  x = 0,
  z = 0,
  ry = 0,
  anim = 'idle',
  t = 0,
  delayMs = DEFAULT_INTERP_DELAY_MS,
  maxExtrapMs = DEFAULT_MAX_EXTRAP_MS,
  jumpDist = DEFAULT_JUMP_DIST,
  mapLimit = Infinity,
  mapLimitX = null,
  mapLimitZ = null,
} = {}) {
  const limitX =
    mapLimitX !== null
      ? mapLimitX
      : mapLimit && typeof mapLimit === 'object'
        ? mapLimit.x
        : mapLimit;
  const limitZ =
    mapLimitZ !== null
      ? mapLimitZ
      : mapLimit && typeof mapLimit === 'object'
        ? mapLimit.z
        : mapLimit;
  const samples = [{ t, x, z, ry, anim }];
  let vx = 0;
  let vz = 0;

  function clampAxis(val, limit) {
    if (!Number.isFinite(limit)) return val;
    return clamp(val, -limit, limit);
  }

  function updateVelocity(prev, curr) {
    // Oturan veya durmuş oyuncu ekstrapole edilmez
    if (curr.anim !== 'walk') {
      vx = 0;
      vz = 0;
      return;
    }
    const dtSec = (curr.t - prev.t) / 1000;
    if (dtSec < 0.005 || dtSec > MAX_VELOCITY_DT_SEC) {
      vx = 0;
      vz = 0;
      return;
    }
    let nextVx = (curr.x - prev.x) / dtSec;
    let nextVz = (curr.z - prev.z) / dtSec;
    const spd = Math.hypot(nextVx, nextVz);
    if (spd > MAX_EXTRAP_SPEED) {
      const scale = MAX_EXTRAP_SPEED / spd;
      nextVx *= scale;
      nextVz *= scale;
    }
    vx = nextVx;
    vz = nextVz;
  }

  function reset(nextT, nextX, nextZ, nextRy, nextAnim = 'idle') {
    samples.length = 0;
    samples.push({ t: nextT, x: nextX, z: nextZ, ry: nextRy, anim: nextAnim });
    vx = 0;
    vz = 0;
  }

  function push(nextT, nextX, nextZ, nextRy, nextAnim = 'idle') {
    if (samples.length === 0) {
      reset(nextT, nextX, nextZ, nextRy, nextAnim);
      return true;
    }

    const last = samples[samples.length - 1];
    const dist = Math.hypot(nextX - last.x, nextZ - last.z);
    if (dist > jumpDist) {
      reset(Math.max(nextT, last.t), nextX, nextZ, nextRy, nextAnim);
      return true;
    }

    // Aynı kare/patlama içinde gelen eski veya çakışan damgalarda son örneği güncelle
    if (nextT - last.t < MIN_SAMPLE_DT_MS) {
      last.x = nextX;
      last.z = nextZ;
      last.ry = nextRy;
      last.anim = nextAnim;
      if (nextT > last.t) last.t = nextT;
      if (samples.length >= 2) {
        updateVelocity(samples[samples.length - 2], last);
      } else {
        vx = 0;
        vz = 0;
      }
      return false;
    }

    // Sunucu 25 Hz yayınında yeni move yetişmeden aynı yürüyüş konumunu tek tik tekrar ederse
    // ardışık özdeş örneği tampona ekleyip dur-yetiş takılması üretme (2. tikte kabul edilir)
    if (
      nextAnim === 'walk' &&
      last.anim === 'walk' &&
      dist <= DUPLICATE_POS_EPS &&
      Math.abs(nextRy - last.ry) <= DUPLICATE_POS_EPS &&
      nextT - last.t <= MAX_DUPLICATE_WALK_SKIP_MS
    ) {
      return false;
    }

    const entry = { t: nextT, x: nextX, z: nextZ, ry: nextRy, anim: nextAnim };
    updateVelocity(last, entry);
    samples.push(entry);

    if (samples.length > MAX_BUFFER_SAMPLES) {
      samples.splice(0, samples.length - MAX_BUFFER_SAMPLES);
    }
    return false;
  }

  function snapToLatest(now) {
    if (samples.length === 0) return null;
    const last = samples[samples.length - 1];
    const snapT =
      typeof now === 'number' && Number.isFinite(now) ? Math.max(now, last.t) : last.t;
    reset(snapT, last.x, last.z, last.ry, last.anim);
    return { x: last.x, z: last.z, ry: last.ry, anim: last.anim, speed: 0 };
  }

  function sample(now) {
    const len = samples.length;
    if (len === 0) return null;

    const renderTime = now - delayMs;

    // Tek örnek veya hedef zaman en eski örneğin gerisindeyse en eski örnekte kal
    if (len === 1 || renderTime <= samples[0].t) {
      const s0 = samples[0];
      return { x: s0.x, z: s0.z, ry: s0.ry, anim: s0.anim, speed: 0 };
    }

    const newest = samples[len - 1];

    // Tampon içi doğrusal ara değerleme (konum + yön)
    if (renderTime <= newest.t) {
      let idx = 0;
      while (idx + 1 < len && samples[idx + 1].t < renderTime) {
        idx += 1;
      }
      if (idx > 0) {
        samples.splice(0, idx);
      }
      const a = samples[0];
      const b = samples[1];
      const spanMs = b.t - a.t;
      const u = spanMs > 0 ? clamp((renderTime - a.t) / spanMs, 0, 1) : 1;
      const x = a.x + (b.x - a.x) * u;
      const z = a.z + (b.z - a.z) * u;
      const ry = lerpAngle(a.ry, b.ry, u);
      const speed = spanMs > 0 ? Math.hypot(b.x - a.x, b.z - a.z) / (spanMs / 1000) : 0;
      const anim = u < 0.5 ? a.anim : b.anim;
      return { x, z, ry, anim, speed };
    }

    // Tampon boşaldı: son hıza göre en fazla maxExtrapMs ekstrapolasyon, sonra dur
    if (len > 2) {
      samples.splice(0, len - 2);
    }
    const latest = samples[samples.length - 1];
    const extrapMs = renderTime - latest.t;
    const clampedMs = Math.min(extrapMs, maxExtrapMs);
    const clampedSec = clampedMs / 1000;
    const x = clampAxis(latest.x + vx * clampedSec, limitX);
    const z = clampAxis(latest.z + vz * clampedSec, limitZ);
    const stopped = extrapMs >= maxExtrapMs;
    const speed = stopped ? 0 : Math.hypot(vx, vz);
    const anim =
      latest.anim === 'sit'
        ? 'sit'
        : stopped || speed <= 0.05
          ? 'idle'
          : latest.anim;
    return { x, z, ry: latest.ry, anim, speed };
  }

  return {
    push,
    reset,
    snapToLatest,
    sample,
    size: () => samples.length,
  };
}
