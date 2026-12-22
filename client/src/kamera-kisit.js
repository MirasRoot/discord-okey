// Kamera oda, iç duvar (kemerli geçiş dahil) ve tavan kısıtlaması için saf geometri yardımcıları (DOM ve Three.js yok)
import {
  ARCH_CENTER_Z,
  ARCH_RADIUS,
  ARCH_SPRING_Y,
  DOOR_H,
  INTERIOR_WALLS,
  WALL_HEIGHT,
  WALL_X,
  WALL_Z,
} from './constants.js';

export const CAM_WALL_X = WALL_X - 0.3;
export const CAM_WALL_Z = WALL_Z - 0.3;
export const CAM_WALL_PAD = 0.25;
export const CAM_CEILING_Y = WALL_HEIGHT - 0.15;
export const CAM_PULL_BACK_EPS = 0.02;
// Yakın mesafe baş üstü yükselmesinin kemer üzengisinin (y = DOOR_H = ARCH_SPRING_Y) şişirilmiş altına takılmaması için üst sınır
export const CAM_LINTEL_MAX_Y = DOOR_H - CAM_WALL_PAD - 0.05;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function dist3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function intersectSegmentAABBInterval(ox, oy, oz, dx, dy, dz, box, pad = 0) {
  const minX = box.minX - pad;
  const maxX = box.maxX + pad;
  const minY = box.minY - pad;
  const maxY = box.maxY + pad;
  const minZ = box.minZ - pad;
  const maxZ = box.maxZ + pad;

  let tEnter = 0;
  let tExit = 1;

  if (Math.abs(dx) < 1e-9) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tEnter) tEnter = t1;
    if (t2 < tExit) tExit = t2;
    if (tEnter > tExit) return null;
  }

  if (Math.abs(dy) < 1e-9) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (minY - oy) * inv;
    let t2 = (maxY - oy) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tEnter) tEnter = t1;
    if (t2 < tExit) tExit = t2;
    if (tEnter > tExit) return null;
  }

  if (Math.abs(dz) < 1e-9) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tEnter) tEnter = t1;
    if (t2 < tExit) tExit = t2;
    if (tEnter > tExit) return null;
  }

  return { tEnter, tExit };
}

/**
 * origin -> origin + (dx, dy, dz) doğru parçasının (t ∈ [0, 1]) `pad` kadar şişirilmiş AABB ile
 * ilk kesişim parametresini (tEnter ∈ [0, 1]) döner; kesişim yoksa null.
 * origin pad içindeyken dışarı çıkışı/köşeden sıyrılmayı t=0'da kilitlemez: yalnız iç çekirdeğe giren
 * veya duvar çekirdeği içinde başlayan ışını keser.
 */
export function intersectSegmentAABB(ox, oy, oz, dx, dy, dz, box, pad = 0) {
  const iv = intersectSegmentAABBInterval(ox, oy, oz, dx, dy, dz, box, pad);
  if (!iv || iv.tExit <= 1e-9) return null;
  if (iv.tEnter > 0 || pad <= 0) return iv.tEnter;

  const inner = intersectSegmentAABBInterval(ox, oy, oz, dx, dy, dz, box, pad * 0.5);
  if (inner && inner.tExit > 1e-9 && inner.tEnter > 0) return inner.tEnter;

  const core = intersectSegmentAABBInterval(ox, oy, oz, dx, dy, dz, box, 0);
  if (!core || core.tExit <= 1e-9) return null;
  return core.tEnter;
}

function intersectSegmentArchSpandrelOnce(ox, oy, oz, dx, dy, dz, box, pad = 0) {
  // Üzengi çizgisi altında kemer yanları boş (açıklık [DOOR_Z_MIN, DOOR_Z_MAX] yan duvarlarca sınırlanır)
  const spandrelBox = {
    minX: box.minX,
    maxX: box.maxX,
    minY: ARCH_SPRING_Y + pad,
    maxY: box.maxY,
    minZ: box.minZ,
    maxZ: box.maxZ,
  };
  const iv = intersectSegmentAABBInterval(ox, oy, oz, dx, dy, dz, spandrelBox, pad);
  if (!iv || iv.tExit <= 1e-9) return null;

  const t0 = iv.tEnter;
  const t1 = iv.tExit;
  const rOpen = Math.max(0, ARCH_RADIUS - pad);
  const rOpenSq = rOpen * rOpen;
  const uz0 = oz + t0 * dz - ARCH_CENTER_Z;
  const uy0 = oy + t0 * dy - ARCH_SPRING_Y;
  const d0Sq = uz0 * uz0 + uy0 * uy0;

  if (d0Sq >= rOpenSq) {
    return { tHit: t0, hitAtEntry: t0 === 0 };
  }

  const a = dz * dz + dy * dy;
  if (a < 1e-12) return null;
  const b = 2 * (uz0 * dz + uy0 * dy);
  const c = d0Sq - rOpenSq;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sqrtDisc = Math.sqrt(disc);
  const s = b >= 0 ? (-2 * c) / (b + sqrtDisc) : (-b + sqrtDisc) / (2 * a);
  const tHit = t0 + s;
  if (tHit > t1) return null;
  return { tHit, hitAtEntry: false };
}

/**
 * Yarım daire kemer spandreli için analitik (y, z) kesişimi (t=0 pad kilidine karşı güvenli fallback dahil).
 */
export function intersectSegmentArchSpandrel(ox, oy, oz, dx, dy, dz, box, pad = 0) {
  const hit = intersectSegmentArchSpandrelOnce(ox, oy, oz, dx, dy, dz, box, pad);
  if (!hit) return null;
  if (!hit.hitAtEntry || pad <= 0) return hit.tHit;

  const inner = intersectSegmentArchSpandrelOnce(ox, oy, oz, dx, dy, dz, box, pad * 0.5);
  if (inner && !inner.hitAtEntry) return inner.tHit;

  const core = intersectSegmentArchSpandrelOnce(ox, oy, oz, dx, dy, dz, box, 0);
  if (!core) return null;
  return core.tHit;
}

/**
 * Kamerayı dış duvarlar (WALL_X/WALL_Z), iç duvar parçaları (yan duvarlar + kemer spandreli, 0.25 m şişirilmiş)
 * ve tavan düzlemi (y ≤ WALL_HEIGHT - 0.15) içinde tutar.
 * En küçük kesişim t için `pos = origin + (pos - origin) * max(0, t - 0.02)` uygular.
 * `pos` yerinde güncellenir; kısıt uygulandıysa true, engel yoksa false döner.
 */
export function constrainCameraToRoom(origin, pos) {
  if (!origin || !pos) return false;
  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;
  const dx = pos.x - ox;
  const dy = pos.y - oy;
  const dz = pos.z - oz;

  let t = 1;
  let hit = false;

  // 1) Dış duvarlar (WALL_X / WALL_Z)
  if (pos.x > CAM_WALL_X) {
    hit = true;
    t = dx > 1e-9 && ox < CAM_WALL_X ? Math.min(t, (CAM_WALL_X - ox) / dx) : 0;
  } else if (pos.x < -CAM_WALL_X) {
    hit = true;
    t = dx < -1e-9 && ox > -CAM_WALL_X ? Math.min(t, (-CAM_WALL_X - ox) / dx) : 0;
  }
  if (pos.z > CAM_WALL_Z) {
    hit = true;
    t = dz > 1e-9 && oz < CAM_WALL_Z ? Math.min(t, (CAM_WALL_Z - oz) / dz) : 0;
  } else if (pos.z < -CAM_WALL_Z) {
    hit = true;
    t = dz < -1e-9 && oz > -CAM_WALL_Z ? Math.min(t, (-CAM_WALL_Z - oz) / dz) : 0;
  }

  // 2) Tavan düzlemi (y <= WALL_HEIGHT - 0.15)
  if (pos.y > CAM_CEILING_Y) {
    hit = true;
    t = dy > 1e-9 && oy < CAM_CEILING_Y ? Math.min(t, (CAM_CEILING_Y - oy) / dy) : 0;
  }

  // 3) İç duvar 3 parçası: iki yan AABB + kemer spandreli analitik yarım daire testi (0.25 m şişirilmiş)
  for (let i = 0; i < INTERIOR_WALLS.length; i++) {
    const wall = INTERIOR_WALLS[i];
    const tBox = wall.isArchSpandrel
      ? intersectSegmentArchSpandrel(ox, oy, oz, dx, dy, dz, wall, CAM_WALL_PAD)
      : intersectSegmentAABB(ox, oy, oz, dx, dy, dz, wall, CAM_WALL_PAD);
    if (tBox !== null) {
      hit = true;
      if (tBox < t) t = tBox;
    }
  }

  if (hit) {
    const s = Math.max(0, t - CAM_PULL_BACK_EPS);
    pos.x = ox + dx * s;
    pos.y = oy + dy * s;
    pos.z = oz + dz * s;
    if (pos.y > CAM_CEILING_Y) {
      pos.y = CAM_CEILING_Y;
    }
  }
  return hit;
}

export function clampCameraXZToRoom(pos) {
  if (!pos) return;
  pos.x = clamp(pos.x, -CAM_WALL_X, CAM_WALL_X);
  pos.z = clamp(pos.z, -CAM_WALL_Z, CAM_WALL_Z);
}

/**
 * Ayakta yürürken omuz kamerasının tek karelik adımı (DOM/Three.js yok).
 * - Sert omuz↔merkez pivot atlaması yerine duvar yakınlığına orantılı sürekli shoulderScale.
 * - Lerp sonrası içe çekmede tek karede ışınlanma yerine hızlı ama sönümlü içe çekme.
 * - Yakın mesafede baş üstü yükselme ve camTarget yumuşak sönümlemesi (post-snap ezmesi yok).
 */
export function stepStandingCamera(state, me, camYaw, camPitch, camDistance, dt, cfg = {}) {
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const damp = 1 - Math.exp(-8 * safeDt);
  const pivotDamp = 1 - Math.exp(-12 * safeDt);
  const pullDamp = 1 - Math.exp(-16 * safeDt);

  const shoulderRight = cfg.shoulderRight ?? 0.45;
  const shoulderY = cfg.shoulderY ?? 1.6;
  const closeMinY = cfg.closeMinY ?? Math.min(1.79 + 0.4, CAM_LINTEL_MAX_Y);
  const closeLiftStart = cfg.closeLiftStart ?? 1.4;
  const closeLiftFull = cfg.closeLiftFull ?? 0.9;

  if (!Number.isFinite(state.shoulderScale)) state.shoulderScale = 1;
  state.activeCamDist += (camDistance - state.activeCamDist) * damp;

  const rightX = Math.cos(camYaw);
  const rightZ = -Math.sin(camYaw);
  const camOrigin = { x: me.x, y: shoulderY, z: me.z };

  const probeShoulder = {
    x: me.x + rightX * shoulderRight,
    y: shoulderY,
    z: me.z + rightZ * shoulderRight,
  };
  constrainCameraToRoom(camOrigin, probeShoulder);
  clampCameraXZToRoom(probeShoulder);
  const kClear = shoulderRight > 1e-6
    ? Math.hypot(probeShoulder.x - camOrigin.x, probeShoulder.z - camOrigin.z) / shoulderRight
    : 1;

  const horizDist = Math.cos(camPitch) * state.activeCamDist;
  const offX = Math.sin(camYaw) * horizDist;
  const offY = Math.sin(camPitch) * state.activeCamDist;
  const offZ = Math.cos(camYaw) * horizDist;

  const rayShoulder = {
    x: probeShoulder.x + offX,
    y: probeShoulder.y + offY,
    z: probeShoulder.z + offZ,
  };
  constrainCameraToRoom(probeShoulder, rayShoulder);
  const dShoulder = dist3(probeShoulder, rayShoulder);

  const rayCenter = {
    x: camOrigin.x + offX,
    y: camOrigin.y + offY,
    z: camOrigin.z + offZ,
  };
  constrainCameraToRoom(camOrigin, rayCenter);
  const dCenter = dist3(camOrigin, rayCenter);

  // Omuz ışını daraldıkça ve merkez ışını daha ferah kaldıkça omuz ofsetini sürekli küçült
  const nearWall = clamp((2.2 - dShoulder) / 1.6, 0, 1);
  const centerAdv = clamp((dCenter - dShoulder) / 1.0, 0, 1);
  const targetScale = kClear * (1 - nearWall * centerAdv);
  state.shoulderScale += (targetScale - state.shoulderScale) * pivotDamp;

  const shoulderOrigin = {
    x: me.x + rightX * shoulderRight * state.shoulderScale,
    y: shoulderY,
    z: me.z + rightZ * shoulderRight * state.shoulderScale,
  };
  constrainCameraToRoom(camOrigin, shoulderOrigin);
  clampCameraXZToRoom(shoulderOrigin);

  const desiredLookAt = { x: shoulderOrigin.x, y: shoulderOrigin.y, z: shoulderOrigin.z };
  const desiredCamPos = {
    x: shoulderOrigin.x + offX,
    y: shoulderOrigin.y + offY,
    z: shoulderOrigin.z + offZ,
  };
  constrainCameraToRoom(shoulderOrigin, desiredCamPos);

  const constrainedHoriz = Math.hypot(desiredCamPos.x - me.x, desiredCamPos.z - me.z);
  if (constrainedHoriz < closeLiftStart) {
    const rawT = clamp((closeLiftStart - constrainedHoriz) / (closeLiftStart - closeLiftFull), 0, 1);
    const liftT = rawT * rawT * (3 - 2 * rawT);
    if (desiredCamPos.y < closeMinY) {
      desiredCamPos.y += (closeMinY - desiredCamPos.y) * liftT;
      constrainCameraToRoom(shoulderOrigin, desiredCamPos);
    }
    const cosP = Math.cos(camPitch);
    const lookAhead = 2.0;
    const fwdLookX = desiredCamPos.x - Math.sin(camYaw) * cosP * lookAhead;
    const fwdLookY = desiredCamPos.y - Math.sin(camPitch) * lookAhead;
    const fwdLookZ = desiredCamPos.z - Math.cos(camYaw) * cosP * lookAhead;
    desiredLookAt.x += (fwdLookX - desiredLookAt.x) * liftT;
    desiredLookAt.y += (fwdLookY - desiredLookAt.y) * liftT;
    desiredLookAt.z += (fwdLookZ - desiredLookAt.z) * liftT;
  }

  state.camTarget.x += (desiredLookAt.x - state.camTarget.x) * damp;
  state.camTarget.y += (desiredLookAt.y - state.camTarget.y) * damp;
  state.camTarget.z += (desiredLookAt.z - state.camTarget.z) * damp;

  state.cameraPos.x += (desiredCamPos.x - state.cameraPos.x) * damp;
  state.cameraPos.y += (desiredCamPos.y - state.cameraPos.y) * damp;
  state.cameraPos.z += (desiredCamPos.z - state.cameraPos.z) * damp;

  clampCameraXZToRoom(state.cameraPos);
  if (state.cameraPos.y > CAM_CEILING_Y) state.cameraPos.y = CAM_CEILING_Y;

  // Lerp sonrası engel çekmesi: hem omuz hem merkez görüşü engelliyse hızlı sönümlü içe çek
  const constrainedS = { x: state.cameraPos.x, y: state.cameraPos.y, z: state.cameraPos.z };
  if (constrainCameraToRoom(shoulderOrigin, constrainedS)) {
    const constrainedC = { x: state.cameraPos.x, y: state.cameraPos.y, z: state.cameraPos.z };
    if (constrainCameraToRoom(camOrigin, constrainedC)) {
      const targetPos = dist3(camOrigin, constrainedC) > dist3(shoulderOrigin, constrainedS)
        ? constrainedC
        : constrainedS;
      state.cameraPos.x += (targetPos.x - state.cameraPos.x) * pullDamp;
      state.cameraPos.y += (targetPos.y - state.cameraPos.y) * pullDamp;
      state.cameraPos.z += (targetPos.z - state.cameraPos.z) * pullDamp;
      clampCameraXZToRoom(state.cameraPos);
      if (state.cameraPos.y > CAM_CEILING_Y) state.cameraPos.y = CAM_CEILING_Y;
    }
  }

  // Yakın çekilmede baş üstü yüksekliği kademeli ve engele saygılı şekilde koru
  const postHoriz = Math.hypot(state.cameraPos.x - me.x, state.cameraPos.z - me.z);
  if (postHoriz < closeLiftStart && state.cameraPos.y < closeMinY) {
    const rawPost = clamp((closeLiftStart - postHoriz) / (closeLiftStart - closeLiftFull), 0, 1);
    const postLiftT = rawPost * rawPost * (3 - 2 * rawPost);
    const lifted = {
      x: state.cameraPos.x,
      y: state.cameraPos.y + (closeMinY - state.cameraPos.y) * postLiftT * pullDamp,
      z: state.cameraPos.z,
    };
    constrainCameraToRoom(shoulderOrigin, lifted);
    state.cameraPos.y = Math.min(CAM_CEILING_Y, lifted.y);
  }
}

// Saf: kamera konumu bir sarkan tavan öğesine (vantilatör kanadı, avize, hoparlör) çarpacak kadar yakın mı
export function isCameraNearHanging(hanging, pos, pad = 0.45, yPad = 0.25) {
  if (!Array.isArray(hanging) || !pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) return false;
  for (const h of hanging) {
    const dx = pos.x - h.x;
    const dz = pos.z - h.z;
    const rr = h.r + pad;
    if (dx * dx + dz * dz < rr * rr && pos.y > h.yMin - yPad) return true;
  }
  return false;
}
