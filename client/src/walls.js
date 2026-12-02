// İç duvar (kahvehane / oyun salonu) saf geometri yardımcıları (DOM ve Three.js yok)
import { DIVIDER_X, DOOR_Z_MAX, DOOR_Z_MIN, INTERIOR_WALLS } from './constants.js';

export { INTERIOR_WALLS };

/**
 * (x0, z0) -> (x1, z1) doğru parçası x = DIVIDER_X iç duvar düzlemini
 * kapı açıklığı [DOOR_Z_MIN, DOOR_Z_MAX] dışında kesiyorsa true döner.
 * Sunucudaki server-rs/src/world.rs crosses_divider ile birebir eşleşir.
 */
export function crossesDivider(x0, z0, x1, z1) {
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(z0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(z1)
  ) {
    return false;
  }
  const d0 = x0 - DIVIDER_X;
  const d1 = x1 - DIVIDER_X;
  if (d0 === 0 && d1 === 0) return false;
  if ((d0 < 0 && d1 < 0) || (d0 > 0 && d1 > 0)) return false;
  const denom = d1 - d0;
  if (Math.abs(denom) < 1e-12) return false;
  const t = -d0 / denom;
  const zCross = z0 + (z1 - z0) * t;
  return zCross < DOOR_Z_MIN || zCross > DOOR_Z_MAX;
}
