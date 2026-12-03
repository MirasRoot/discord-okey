// Kamera oda, iç duvar ve tavan kısıtlaması için saf geometri yardımcıları (DOM ve Three.js yok)
import {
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
// Yakın mesafe baş üstü yükselmesinin kapı lentosunun (y = DOOR_H) şişirilmiş alt yüzüne takılmaması için üst sınır
export const CAM_LINTEL_MAX_Y = DOOR_H - CAM_WALL_PAD - 0.05;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * origin -> origin + (dx, dy, dz) doğru parçasının (t ∈ [0, 1]) `pad` kadar şişirilmiş AABB ile
 * ilk kesişim parametresini (tEnter ∈ [0, 1]) döner; kesişim yoksa null.
 */
export function intersectSegmentAABB(ox, oy, oz, dx, dy, dz, box, pad = 0) {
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

  return tEnter;
}

/**
 * Kamerayı dış duvarlar (WALL_X/WALL_Z), iç duvar 3 AABB parçası (0.25 m şişirilmiş) ve
 * tavan düzlemi (y ≤ WALL_HEIGHT - 0.15) içinde tutar.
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

  // 3) İç duvar 3 AABB slab testi (0.25 m şişirilmiş)
  for (let i = 0; i < INTERIOR_WALLS.length; i++) {
    const tBox = intersectSegmentAABB(ox, oy, oz, dx, dy, dz, INTERIOR_WALLS[i], CAM_WALL_PAD);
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
