// Harita ve etkileşim sabitleri (server/index.js ile eşleşir)

export const MAP_SIZE = 30;
export const MAP_LIMIT = 14;
export const PLAYER_RADIUS = 0.42;

export const OKEY_TABLE = {
  x: 0,
  z: -2.0,
  width: 2.8,
  depth: 2.8,
  height: 0.85,
};

// 4 sandalye: sunucuyla aynı konum, yön ve kalkış noktası
export const SEATS = [
  // Sıra (kural motoru 0→1→2→3) saat yönünün tersine: sıradaki oyuncu oturanın SAĞINDA.
  { index: 0, x: 0, z: -4.0, ry: 0, standX: 0, standZ: -4.9 },
  { index: 1, x: -2.0, z: -2.0, ry: Math.PI / 2, standX: -2.9, standZ: -2.0 },
  { index: 2, x: 0, z: 0.0, ry: Math.PI, standX: 0, standZ: 0.9 },
  { index: 3, x: 2.0, z: -2.0, ry: -Math.PI / 2, standX: 2.9, standZ: -2.0 },
];

// Köşedeki semaver tezgâhı
export const SEMAVER_COUNTER = {
  x: -8.5,
  z: -9.5,
  width: 3.6,
  depth: 1.3,
  height: 1.0,
};

// Çay bardağının fırlatıldığı semaver noktası
export const SEMAVER_ORIGIN = {
  x: -8.5,
  y: 1.95,
  z: -9.5,
};

// Küçük yan masalar ve ağaçlar
export const SIDE_TABLES = [
  { x: 7.5, z: -7.5, r: 0.65 },
  { x: -6.5, z: 6.5, r: 0.65 },
  { x: 6.5, z: 7.5, r: 0.65 },
];

export const TREES = [
  { x: -11.5, z: 4.0, scale: 1.15 },
  { x: -10.8, z: 11.2, scale: 1.0 },
  { x: 11.4, z: 3.6, scale: 1.1 },
  { x: 10.8, z: 10.8, scale: 1.25 },
  { x: -2.8, z: 12.2, scale: 0.95 },
  { x: 4.4, z: 12.0, scale: 1.05 },
];

// AABB çarpışma kutuları
export const BOX_COLLIDERS = [
  { x: OKEY_TABLE.x, z: OKEY_TABLE.z, halfW: 1.5, halfD: 1.5 },
  { x: SEMAVER_COUNTER.x, z: SEMAVER_COUNTER.z, halfW: 1.9, halfD: 0.75 },
];

// Dairesel çarpışma engelleri (yan masalar + ağaç gövdeleri)
export const CIRCLE_COLLIDERS = [
  ...SIDE_TABLES.map((t) => ({ x: t.x, z: t.z, r: t.r + 0.08 })),
  ...TREES.map((t) => ({ x: t.x, z: t.z, r: 0.45 * t.scale })),
];

export const INTERACT = {
  HIGHLIGHT_RANGE: 3.0,
  TEA_RANGE: 3.0,
  PUNCH_RANGE: 2.0,
  SIT_RANGE: 2.5,
  WATCH_RANGE: 4.2,
  PUNCH_COOLDOWN_MS: 1000,
  TEA_COOLDOWN_MS: 3000,
};
