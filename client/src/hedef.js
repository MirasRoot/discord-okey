// Ayaktayken crosshair (ekran ortası ışını) ile hedef seçimi ve hafif kenar vurgusu.
// Saf fonksiyonlar DOM'a dokunmaz (Node birim testlerinde doğrudan çalıştırılabilir).

import * as THREE from 'three';
import { BLACKJACK_SEAT_SPOTS, INTERACT, LOUNGE_SEATS, OKEY_TABLES, TV_SPOT } from './constants.js';
import { crossesDivider } from './walls.js';

export const DEFAULT_TARGET_RANGES = Object.freeze({
  tea: INTERACT.TEA_RANGE,
  punch: INTERACT.PUNCH_RANGE,
  sit: INTERACT.SIT_RANGE,
  watch: INTERACT.WATCH_RANGE,
  tv: INTERACT.TV_RANGE,
});

// Görünür 3D nesne boyutlarıyla uyumlu isabet kutuları (world.js & avatar.js)
const SEAT_BOX = Object.freeze({ halfW: 0.36, halfD: 0.36, minY: 0, maxY: 1.08 });
const YANCI_BOX = Object.freeze({ halfW: 0.3, halfD: 0.3, minY: 0, maxY: 0.56 });
const TAVLA_SEAT_BOX = Object.freeze({ halfW: 0.3, halfD: 0.3, minY: 0, maxY: 0.56 });
const SALON_BOX = Object.freeze({ halfW: 0.48, halfD: 0.46, minY: 0, maxY: 1.05 });
const BLACKJACK_BOX = Object.freeze({ halfW: 0.32, halfD: 0.32, minY: 0, maxY: 0.72 });
const PLAYER_STAND_BOX = Object.freeze({ halfW: 0.42, halfD: 0.42, minY: 0, maxY: 1.92 });
const PLAYER_SIT_BOX = Object.freeze({ halfW: 0.42, halfD: 0.42, minY: 0.15, maxY: 1.72 });

const ME_REF_Y = 1.35;
const BEHIND_ME_MARGIN = 0.55;

/**
 * Y ekseni etrafında `box.ry` kadar dönmüş kutuyla ışın kesişimi (slab yöntemi).
 * `dir` birim vektör olmalıdır. Kesişim yoksa null, varsa `>= minT` en yakın uzaklığı döner.
 */
export function intersectRayOrientedBox(origin, dir, box, minT = 0) {
  const ox = origin.x - box.x;
  const oy = origin.y;
  const oz = origin.z - box.z;

  const ry = box.ry || 0;
  let lox;
  let loz;
  let ldx;
  let ldz;
  if (ry === 0) {
    lox = ox;
    loz = oz;
    ldx = dir.x;
    ldz = dir.z;
  } else {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    lox = ox * c - oz * s;
    loz = ox * s + oz * c;
    ldx = dir.x * c - dir.z * s;
    ldz = dir.x * s + dir.z * c;
  }
  const ldy = dir.y;

  let tmin = -Infinity;
  let tmax = Infinity;

  if (Math.abs(ldx) < 1e-8) {
    if (lox < -box.halfW || lox > box.halfW) return null;
  } else {
    const inv = 1 / ldx;
    let t1 = (-box.halfW - lox) * inv;
    let t2 = (box.halfW - lox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (Math.abs(ldy) < 1e-8) {
    if (oy < box.minY || oy > box.maxY) return null;
  } else {
    const inv = 1 / ldy;
    let t1 = (box.minY - oy) * inv;
    let t2 = (box.maxY - oy) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (Math.abs(ldz) < 1e-8) {
    if (loz < -box.halfD || loz > box.halfD) return null;
  } else {
    const inv = 1 / ldz;
    let t1 = (-box.halfD - loz) * inv;
    let t2 = (box.halfD - loz) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (tmax < minT) return null;
  return tmin >= minT ? tmin : minT;
}

function isPlayerSeated(p) {
  return (
    p.seat != null ||
    p.salon != null ||
    p.yanci != null ||
    p.blackjack != null ||
    p.tavla != null ||
    p.tavlaSeat != null
  );
}

function finalizeSitTarget(candidate, playerDist, maxRange) {
  if (playerDist > maxRange) return null;
  return {
    ...candidate,
    playerDist,
    canTea: false,
    canPunch: false,
    canSit: true,
    canWatch: false,
  };
}

/**
 * Ekran ortası ışınından isabet eden İLK hedefi seçer (oyuncu / sandalye / yancı / salon koltuğu / aktif masa).
 * İlk isabet eden hedef menzil dışındaysa null döner (en yakına düşme yoktur).
 */
export function pickCrosshairTarget({
  rayOrigin,
  rayDir,
  me,
  players = [],
  tables = OKEY_TABLES,
  tableSeatsOccupied = [],
  tableYanciOccupied = [],
  loungeSeats = LOUNGE_SEATS,
  loungeOccupied = [],
  blackjackSeats = BLACKJACK_SEAT_SPOTS,
  blackjackOccupied = [],
  tavlaTables = [],
  tavlaSeatsOccupied = [],
  hasActiveGame = null,
  isGameFinished = null,
  tvTarget = null,
  ranges = DEFAULT_TARGET_RANGES,
  minRayT = null,
} = {}) {
  if (!rayOrigin || !rayDir || !me) return null;

  const dirLen = Math.hypot(rayDir.x, rayDir.y, rayDir.z);
  if (!(dirLen > 1e-8)) return null;
  const unitDir = {
    x: rayDir.x / dirLen,
    y: rayDir.y / dirLen,
    z: rayDir.z / dirLen,
  };

  let effectiveMinT;
  if (typeof minRayT === 'number' && Number.isFinite(minRayT)) {
    effectiveMinT = Math.max(0, minRayT);
  } else {
    const meAlong =
      (me.x - rayOrigin.x) * unitDir.x +
      (ME_REF_Y - rayOrigin.y) * unitDir.y +
      (me.z - rayOrigin.z) * unitDir.z;
    effectiveMinT = Math.max(0, meAlong - BEHIND_ME_MARGIN);
  }

  let best = null;
  let bestRayDist = Infinity;
  const box = { x: 0, z: 0, ry: 0, halfW: 0, halfD: 0, minY: 0, maxY: 0 };

  // 1) Oyuncular (away olanlar, kendimiz ve iç duvar arkasındakiler hariç)
  if (players) {
    for (const p of players) {
      if (!p || p.id === me.id || p.away) continue;
      if (crossesDivider(me.x, me.z, p.x, p.z)) continue;
      const seated = isPlayerSeated(p);
      const dims = seated ? PLAYER_SIT_BOX : PLAYER_STAND_BOX;
      box.x = p.x;
      box.z = p.z;
      box.ry = 0;
      box.halfW = dims.halfW;
      box.halfD = dims.halfD;
      box.minY = dims.minY;
      box.maxY = dims.maxY;

      const t = intersectRayOrientedBox(rayOrigin, unitDir, box, effectiveMinT);
      if (t !== null && t < bestRayDist) {
        bestRayDist = t;
        best = {
          kind: 'player',
          player: p,
          x: p.x,
          z: p.z,
          rayDist: t,
          isStandingTarget: !seated,
        };
      }
    }
  }

  // 2) Okey sandalyeleri, yancı tabureleri ve izlenebilir aktif masalar
  if (Array.isArray(tables)) {
    for (let ti = 0; ti < tables.length; ti++) {
      const tbl = tables[ti];
      if (!tbl) continue;
      const tableId = tbl.id ?? ti;
      const occ = tableSeatsOccupied[ti] || [];

      if (Array.isArray(tbl.seats)) {
        for (let si = 0; si < tbl.seats.length; si++) {
          const s = tbl.seats[si];
          if (!s) continue;
          const seatIndex = s.index ?? si;
          if (occ[seatIndex] != null) continue;
          if (crossesDivider(me.x, me.z, s.x, s.z)) continue;

          box.x = s.x;
          box.z = s.z;
          box.ry = s.ry || 0;
          box.halfW = SEAT_BOX.halfW;
          box.halfD = SEAT_BOX.halfD;
          box.minY = SEAT_BOX.minY;
          box.maxY = SEAT_BOX.maxY;

          const t = intersectRayOrientedBox(rayOrigin, unitDir, box, effectiveMinT);
          if (t !== null && t < bestRayDist) {
            bestRayDist = t;
            best = {
              kind: 'seat',
              tableId,
              index: seatIndex,
              seat: s,
              x: s.x,
              z: s.z,
              ry: s.ry || 0,
              rayDist: t,
            };
          }
        }
      }

      const canCheckYanci =
        tableYanciOccupied[ti] == null &&
        !(typeof isGameFinished === 'function' && isGameFinished(tableId)) &&
        Array.isArray(tbl.yanciSeats);

      if (canCheckYanci) {
        for (let si = 0; si < tbl.yanciSeats.length; si++) {
          const ys = tbl.yanciSeats[si];
          if (!ys) continue;
          const seatIndex = ys.index ?? si;
          if (occ[seatIndex] == null) continue;
          if (crossesDivider(me.x, me.z, ys.x, ys.z)) continue;

          box.x = ys.x;
          box.z = ys.z;
          box.ry = ys.ry || 0;
          box.halfW = YANCI_BOX.halfW;
          box.halfD = YANCI_BOX.halfD;
          box.minY = YANCI_BOX.minY;
          box.maxY = YANCI_BOX.maxY;

          const t = intersectRayOrientedBox(rayOrigin, unitDir, box, effectiveMinT);
          if (t !== null && t < bestRayDist) {
            bestRayDist = t;
            best = {
              kind: 'yanci',
              tableId,
              index: seatIndex,
              seat: ys,
              x: ys.x,
              z: ys.z,
              ry: ys.ry || 0,
              rayDist: t,
            };
          }
        }
      }

      if (
        typeof hasActiveGame === 'function' &&
        hasActiveGame(tableId) &&
        !crossesDivider(me.x, me.z, tbl.x, tbl.z)
      ) {
        const w = tbl.width || 2.8;
        const d = tbl.depth || 2.8;
        const h = tbl.height || 0.85;
        box.x = tbl.x;
        box.z = tbl.z;
        box.ry = 0;
        box.halfW = w * 0.5;
        box.halfD = d * 0.5;
        box.minY = 0;
        box.maxY = h + 0.08;

        const t = intersectRayOrientedBox(rayOrigin, unitDir, box, effectiveMinT);
        if (t !== null && t < bestRayDist) {
          bestRayDist = t;
          best = {
            kind: 'watch',
            tableId,
            table: tbl,
            x: tbl.x,
            z: tbl.z,
            width: w,
            depth: d,
            height: h,
            rayDist: t,
          };
        }
      }
    }
  }

  // 3) Salon oturma yerleri (divan ve TV kanepeleri)
  if (Array.isArray(loungeSeats)) {
    for (let i = 0; i < loungeSeats.length; i++) {
      const ls = loungeSeats[i];
      if (!ls) continue;
      const idx = ls.index ?? i;
      if (loungeOccupied[idx] != null) continue;
      if (crossesDivider(me.x, me.z, ls.x, ls.z)) continue;

      box.x = ls.x;
      box.z = ls.z;
      box.ry = ls.ry || 0;
      box.halfW = SALON_BOX.halfW;
      box.halfD = SALON_BOX.halfD;
      box.minY = SALON_BOX.minY;
      box.maxY = SALON_BOX.maxY;

      const t = intersectRayOrientedBox(rayOrigin, unitDir, box, effectiveMinT);
      if (t !== null && t < bestRayDist) {
        bestRayDist = t;
        best = {
          kind: 'salon',
          index: idx,
          seat: ls,
          x: ls.x,
          z: ls.z,
          ry: ls.ry || 0,
          rayDist: t,
        };
      }
    }
  }

  // 3b) Blackjack tabureleri
  if (Array.isArray(blackjackSeats)) {
    for (let i = 0; i < blackjackSeats.length; i++) {
      const bs = blackjackSeats[i];
      if (!bs) continue;
      const idx = bs.index ?? i;
      if (blackjackOccupied[idx] != null) continue;
      if (crossesDivider(me.x, me.z, bs.x, bs.z)) continue;

      box.x = bs.x;
      box.z = bs.z;
      box.ry = bs.ry || 0;
      box.halfW = BLACKJACK_BOX.halfW;
      box.halfD = BLACKJACK_BOX.halfD;
      box.minY = BLACKJACK_BOX.minY;
      box.maxY = BLACKJACK_BOX.maxY;

      const t = intersectRayOrientedBox(rayOrigin, unitDir, box, effectiveMinT);
      if (t !== null && t < bestRayDist) {
        bestRayDist = t;
        best = {
          kind: 'blackjack',
          index: idx,
          seat: bs,
          x: bs.x,
          z: bs.z,
          ry: bs.ry || 0,
          rayDist: t,
        };
      }
    }
  }

  // 3c) Tavla masası tabureleri (her masada 2 oyuncu koltuğu)
  if (Array.isArray(tavlaTables)) {
    for (let ti = 0; ti < tavlaTables.length; ti++) {
      const tbl = tavlaTables[ti];
      if (!tbl || !Array.isArray(tbl.seats)) continue;
      const tableId = tbl.id ?? ti;
      const occ = tavlaSeatsOccupied[ti] || [];

      for (let si = 0; si < tbl.seats.length; si++) {
        const s = tbl.seats[si];
        if (!s) continue;
        const seatIndex = s.index ?? si;
        if (occ[seatIndex] != null) continue;
        if (crossesDivider(me.x, me.z, s.x, s.z)) continue;

        box.x = s.x;
        box.z = s.z;
        box.ry = s.ry || 0;
        box.halfW = TAVLA_SEAT_BOX.halfW;
        box.halfD = TAVLA_SEAT_BOX.halfD;
        box.minY = TAVLA_SEAT_BOX.minY;
        box.maxY = TAVLA_SEAT_BOX.maxY;

        const t = intersectRayOrientedBox(rayOrigin, unitDir, box, effectiveMinT);
        if (t !== null && t < bestRayDist) {
          bestRayDist = t;
          best = {
            kind: 'tavla_seat',
            tableId,
            index: seatIndex,
            seat: s,
            x: s.x,
            z: s.z,
            ry: s.ry || 0,
            rayDist: t,
          };
        }
      }
    }
  }

  // 4) TV ekranı (yalnız yönetici için tvTarget verildiğinde aktif)
  if (
    tvTarget &&
    typeof tvTarget === 'object' &&
    !crossesDivider(me.x, me.z, tvTarget.x, tvTarget.z)
  ) {
    const w = tvTarget.width || TV_SPOT.width;
    const h = tvTarget.height || TV_SPOT.height;
    box.x = tvTarget.x;
    box.z = tvTarget.z;
    box.ry = 0;
    box.halfW = w * 0.5;
    box.halfD = 0.2;
    box.minY = tvTarget.y - h * 0.5;
    box.maxY = tvTarget.y + h * 0.5;

    const t = intersectRayOrientedBox(rayOrigin, unitDir, box, effectiveMinT);
    if (t !== null && t < bestRayDist) {
      bestRayDist = t;
      best = {
        kind: 'tv',
        x: tvTarget.x,
        y: tvTarget.y,
        z: tvTarget.z,
        width: w,
        height: h,
        rayDist: t,
      };
    }
  }

  if (!best) return null;

  const playerDist = Math.hypot(best.x - me.x, best.z - me.z);
  const teaRange = ranges.tea ?? DEFAULT_TARGET_RANGES.tea;
  const punchRange = ranges.punch ?? DEFAULT_TARGET_RANGES.punch;
  const sitRange = ranges.sit ?? DEFAULT_TARGET_RANGES.sit;
  const watchRange = ranges.watch ?? DEFAULT_TARGET_RANGES.watch;
  const tvRange = ranges.tv ?? DEFAULT_TARGET_RANGES.tv;

  if (best.kind === 'player') {
    const canTea = playerDist <= teaRange;
    const canPunch = Boolean(best.isStandingTarget) && playerDist <= punchRange;
    if (!canTea && !canPunch) return null;
    return {
      kind: 'player',
      player: best.player,
      x: best.x,
      z: best.z,
      rayDist: best.rayDist,
      playerDist,
      canTea,
      canPunch,
      canSit: false,
      canWatch: false,
    };
  }

  if (
    best.kind === 'seat' ||
    best.kind === 'yanci' ||
    best.kind === 'salon' ||
    best.kind === 'blackjack' ||
    best.kind === 'tavla_seat'
  ) {
    return finalizeSitTarget(best, playerDist, sitRange);
  }

  if (best.kind === 'watch') {
    if (playerDist > watchRange) return null;
    return {
      ...best,
      playerDist,
      canTea: false,
      canPunch: false,
      canSit: false,
      canWatch: true,
    };
  }

  if (best.kind === 'tv') {
    if (playerDist > tvRange) return null;
    return {
      ...best,
      playerDist,
      canTea: false,
      canPunch: false,
      canSit: false,
      canWatch: false,
      canTv: true,
    };
  }

  return null;
}

/**
 * Nişangâh şartı olmadan oyuncunun yakınındaki (radius içindeki) en yakın boş okey sandalyesini
 * veya boş salon koltuğunu seçer. Yancı tabureleri dahil değildir.
 * Dönüş nesnesi pickCrosshairTarget ile birebir aynı biçimdedir.
 */
export function pickProximitySeat({
  me,
  tables = OKEY_TABLES,
  tableSeatsOccupied = [],
  loungeSeats = LOUNGE_SEATS,
  loungeOccupied = [],
  blackjackSeats = BLACKJACK_SEAT_SPOTS,
  blackjackOccupied = [],
  tavlaTables = [],
  tavlaSeatsOccupied = [],
  radius = 1.6,
} = {}) {
  if (!me || !Number.isFinite(me.x) || !Number.isFinite(me.z)) return null;
  if (!(typeof radius === 'number' && Number.isFinite(radius) && radius >= 0)) return null;
  const maxRange = Math.min(radius, DEFAULT_TARGET_RANGES.sit);

  let best = null;
  let bestDist = Infinity;

  if (Array.isArray(tables)) {
    for (let ti = 0; ti < tables.length; ti++) {
      const tbl = tables[ti];
      if (!tbl || !Array.isArray(tbl.seats)) continue;
      const tableId = tbl.id ?? ti;
      const occ = tableSeatsOccupied[ti] || [];

      for (let si = 0; si < tbl.seats.length; si++) {
        const s = tbl.seats[si];
        if (!s) continue;
        const seatIndex = s.index ?? si;
        if (occ[seatIndex] != null) continue;
        if (crossesDivider(me.x, me.z, s.x, s.z)) continue;

        const dist = Math.hypot(s.x - me.x, s.z - me.z);
        if (dist <= maxRange && dist < bestDist) {
          bestDist = dist;
          best = {
            kind: 'seat',
            tableId,
            index: seatIndex,
            seat: s,
            x: s.x,
            z: s.z,
            ry: s.ry || 0,
            rayDist: dist,
          };
        }
      }
    }
  }

  if (Array.isArray(loungeSeats)) {
    for (let i = 0; i < loungeSeats.length; i++) {
      const ls = loungeSeats[i];
      if (!ls) continue;
      const idx = ls.index ?? i;
      if (loungeOccupied[idx] != null) continue;
      if (crossesDivider(me.x, me.z, ls.x, ls.z)) continue;

      const dist = Math.hypot(ls.x - me.x, ls.z - me.z);
      if (dist <= maxRange && dist < bestDist) {
        bestDist = dist;
        best = {
          kind: 'salon',
          index: idx,
          seat: ls,
          x: ls.x,
          z: ls.z,
          ry: ls.ry || 0,
          rayDist: dist,
        };
      }
    }
  }

  if (Array.isArray(blackjackSeats)) {
    for (let i = 0; i < blackjackSeats.length; i++) {
      const bs = blackjackSeats[i];
      if (!bs) continue;
      const idx = bs.index ?? i;
      if (blackjackOccupied[idx] != null) continue;
      if (crossesDivider(me.x, me.z, bs.x, bs.z)) continue;

      const dist = Math.hypot(bs.x - me.x, bs.z - me.z);
      if (dist <= maxRange && dist < bestDist) {
        bestDist = dist;
        best = {
          kind: 'blackjack',
          index: idx,
          seat: bs,
          x: bs.x,
          z: bs.z,
          ry: bs.ry || 0,
          rayDist: dist,
        };
      }
    }
  }

  if (Array.isArray(tavlaTables)) {
    for (let ti = 0; ti < tavlaTables.length; ti++) {
      const tbl = tavlaTables[ti];
      if (!tbl || !Array.isArray(tbl.seats)) continue;
      const tableId = tbl.id ?? ti;
      const occ = tavlaSeatsOccupied[ti] || [];

      for (let si = 0; si < tbl.seats.length; si++) {
        const s = tbl.seats[si];
        if (!s) continue;
        const seatIndex = s.index ?? si;
        if (occ[seatIndex] != null) continue;
        if (crossesDivider(me.x, me.z, s.x, s.z)) continue;

        const dist = Math.hypot(s.x - me.x, s.z - me.z);
        if (dist <= maxRange && dist < bestDist) {
          bestDist = dist;
          best = {
            kind: 'tavla_seat',
            tableId,
            index: seatIndex,
            seat: s,
            x: s.x,
            z: s.z,
            ry: s.ry || 0,
            rayDist: dist,
          };
        }
      }
    }
  }

  if (!best) return null;
  return finalizeSitTarget(best, bestDist, maxRange);
}

/**
 * Crosshair ile hedeflenen sandalye / salon koltuğu / tabure / masa kenarı için hafif vurgu çizgisi.
 */
export function createTargetHighlight(scene) {
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const edges = new THREE.EdgesGeometry(unitBox);
  unitBox.dispose();

  const mat = new THREE.LineBasicMaterial({
    color: 0xffe066,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const outline = new THREE.LineSegments(edges, mat);
  outline.visible = false;
  outline.renderOrder = 2;
  outline.raycast = () => {};
  scene.add(outline);

  function update(target) {
    if (!target) {
      outline.visible = false;
      return;
    }
    if (target.kind === 'seat') {
      outline.position.set(target.x, 0.45, target.z);
      outline.rotation.set(0, target.ry || 0, 0);
      outline.scale.set(0.64, 0.16, 0.64);
      outline.visible = true;
      return;
    }
    if (target.kind === 'yanci') {
      outline.position.set(target.x, 0.43, target.z);
      outline.rotation.set(0, target.ry || 0, 0);
      outline.scale.set(0.5, 0.14, 0.5);
      outline.visible = true;
      return;
    }
    if (target.kind === 'tavla_seat') {
      outline.position.set(target.x, 0.4, target.z);
      outline.rotation.set(0, target.ry || 0, 0);
      outline.scale.set(0.46, 0.12, 0.46);
      outline.visible = true;
      return;
    }
    if (target.kind === 'salon') {
      const isTvSofa = target.index >= 3;
      outline.position.set(target.x, isTvSofa ? 0.4 : 0.44, target.z);
      outline.rotation.set(0, target.ry || 0, 0);
      outline.scale.set(isTvSofa ? 0.9 : 0.94, 0.18, isTvSofa ? 0.8 : 0.78);
      outline.visible = true;
      return;
    }
    if (target.kind === 'blackjack') {
      outline.position.set(target.x, 0.58, target.z);
      outline.rotation.set(0, target.ry || 0, 0);
      outline.scale.set(0.46, 0.14, 0.46);
      outline.visible = true;
      return;
    }
    if (target.kind === 'watch') {
      const w = (target.width || 2.8) + 0.06;
      const d = (target.depth || 2.8) + 0.06;
      const h = target.height || 0.85;
      outline.position.set(target.x, h - 0.07, target.z);
      outline.rotation.set(0, 0, 0);
      outline.scale.set(w, 0.18, d);
      outline.visible = true;
      return;
    }
    if (target.kind === 'tv') {
      const w = (target.width || TV_SPOT.width) + 0.12;
      const h = (target.height || TV_SPOT.height) + 0.12;
      outline.position.set(target.x, target.y, target.z);
      outline.rotation.set(0, 0, 0);
      outline.scale.set(w, h, 0.14);
      outline.visible = true;
      return;
    }
    outline.visible = false;
  }

  function dispose() {
    scene.remove(outline);
    edges.dispose();
    mat.dispose();
  }

  return { update, dispose, object: outline };
}
