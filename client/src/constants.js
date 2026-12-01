// Harita ve etkileşim sabitleri (server-rs/src/world.rs ile eşleşir)
// Yerleşim krokisi: .calisma/MEKAN-PLAN.md

export const MAP_SIZE = 36; // iç duvar yüzleri ±17.5 (+ duvar kalınlığı)
export const MAP_LIMIT = 17.0; // oyuncu merkezinin sınırı (17.0 + 0.42 yarıçap < 17.5)
export const WALL_INNER = 17.5;
export const WALL_HEIGHT = 4.4;
export const PLAYER_RADIUS = 0.42;

const OKEY_TABLE_DIM = {
  width: 2.8,
  depth: 2.8,
  height: 0.85,
};

function buildTableSeats(tableId, tx, tz) {
  // Sıra (kural motoru 0→1→2→3) saat yönünün tersine: sıradaki oyuncu oturanın SAĞINDA.
  // server-rs/src/world.rs TABLE_DEFS ile eşleşir.
  return [
    { tableId, index: 0, x: tx, z: tz - 2.0, ry: 0, standX: tx, standZ: tz - 2.9 },
    { tableId, index: 1, x: tx - 2.0, z: tz, ry: Math.PI / 2, standX: tx - 2.9, standZ: tz },
    { tableId, index: 2, x: tx, z: tz + 2.0, ry: Math.PI, standX: tx, standZ: tz + 2.9 },
    { tableId, index: 3, x: tx + 2.0, z: tz, ry: -Math.PI / 2, standX: tx + 2.9, standZ: tz },
  ];
}

const YANCI_YAW_OFFSET = 0.434; // Math.atan2(0.95, 2.05) — server-rs/src/world.rs ile eşleşir

function buildYanciSeats(tableId, tx, tz) {
  // Her oyuncunun sağ-arka yanında yancı sandalyesi (4 olası yer; masa başına en fazla 1 dolu).
  return [
    { tableId, index: 0, kind: 'yanci', x: tx - 0.95, z: tz - 2.05, ry: YANCI_YAW_OFFSET, standX: tx - 1.35, standZ: tz - 2.85 },
    { tableId, index: 1, kind: 'yanci', x: tx - 2.05, z: tz + 0.95, ry: Math.PI / 2 + YANCI_YAW_OFFSET, standX: tx - 2.85, standZ: tz + 1.35 },
    { tableId, index: 2, kind: 'yanci', x: tx + 0.95, z: tz + 2.05, ry: Math.PI + YANCI_YAW_OFFSET, standX: tx + 1.35, standZ: tz + 2.85 },
    { tableId, index: 3, kind: 'yanci', x: tx + 2.05, z: tz - 0.95, ry: -Math.PI / 2 + YANCI_YAW_OFFSET, standX: tx + 2.85, standZ: tz - 1.35 },
  ];
}

// Okey salonundaki masa yuvaları (kilim + sarkıt lamba her yuvada hazır; 4 masaya yer var)
export const OKEY_TABLE_SLOTS = [
  { x: -3.6, z: -2.5 },
  { x: 3.6, z: -2.5 },
  { x: -3.6, z: -9.5 },
  { x: 3.6, z: -9.5 },
];

// Kilim yerleşimi (world.js çizer, efektler.js ayak sesi yüzeyi için okur): 6.4x4.1 m düzlem * sx/sz, ry ile döner
export const RUG_SIZE = { w: 6.4, d: 4.1 };
export const RED_RUG_SPOTS = [
  ...OKEY_TABLE_SLOTS.filter((_, i) => i % 2 === 0).map((s) => ({ x: s.x, z: s.z, sx: 1, sz: 1, ry: 0 })),
  { x: -13.4, z: 8.8, sx: 0.92, sz: 1.0, ry: Math.PI / 2 },
  { x: 0, z: 15.6, sx: 0.48, sz: 0.48, ry: 0 },
];
export const BLUE_RUG_SPOTS = [
  ...OKEY_TABLE_SLOTS.filter((_, i) => i % 2 === 1).map((s) => ({ x: s.x, z: s.z, sx: 1, sz: 1, ry: 0 })),
  { x: 6.6, z: -14.7, sx: 0.72, sz: 0.76, ry: 0 },
];

// Aktif okey masaları — server-rs/src/world.rs TABLE_DEFS ile eşleşir.
// 3. masa: buraya { id: 2, x: -3.6, z: -9.5 } satırı (+ sunucuda TABLE_DEFS satırı).
const OKEY_TABLE_COORDS = [
  { id: 0, x: -3.6, z: -2.5 },
  { id: 1, x: 3.6, z: -2.5 },
];

export const OKEY_TABLES = OKEY_TABLE_COORDS.map(({ id, x, z }) => ({
  id,
  x,
  z,
  ...OKEY_TABLE_DIM,
  seats: buildTableSeats(id, x, z),
  yanciSeats: buildYanciSeats(id, x, z),
}));

// Geriye uyum takma adları (masa 0)
export const OKEY_TABLE = OKEY_TABLES[0];
export const SEATS = OKEY_TABLES[0].seats;

// Kuzey duvarına yaslı semaver tezgâhı (çay ocağı)
export const SEMAVER_COUNTER = {
  x: 0,
  z: -16.8,
  width: 4.6,
  depth: 1.3,
  height: 1.0,
};

// Çay bardağının fırlatıldığı semaver noktası
export const SEMAVER_ORIGIN = {
  x: 0,
  y: 1.95,
  z: -16.8,
};

// İleride gelecek oyunların masa yuvaları (şimdilik sade yer tutucu modeller).
// halfW/halfD: çarpışma kutusu — sunucudaki OTHER_STATIC_BOXES ile eşleşir.
export const GAME_ZONES = {
  bilardo: { x: -13.5, z: -10.5, halfW: 0.85, halfD: 1.45 },
  poker: { x: 13.5, z: -12.0, halfW: 1.15, halfD: 1.15 },
  blackjack: { x: 13.8, z: -3.0, halfW: 0.8, halfD: 1.3 },
  rulet: { x: 13.5, z: 6.0, halfW: 0.8, halfD: 1.4 },
};

// Bölge sınırındaki alçak korkuluklar (kolonlar dahil); açıklıklar z∈[-14.25,-7.75] ve [2.75,9.25]
export const ZONE_EDGE_X = 9.5;
export const RAIL_SEGMENTS_Z = [
  [-17.5, -14.25],
  [-7.75, 2.75],
  [9.25, 17.5],
];
export const RAILS = [];
for (const sx of [-ZONE_EDGE_X, ZONE_EDGE_X]) {
  for (const [z1, z2] of RAIL_SEGMENTS_Z) {
    RAILS.push({ x: sx, z: (z1 + z2) / 2, halfW: 0.25, halfD: (z2 - z1) / 2 });
  }
}

// TV yeri (kuzey duvarı, çay ocağının doğusu): ileride ortak YouTube TV'si
export const TV_SPOT = { x: 6.6, y: 2.6, width: 4.2, height: 2.36 };

// TV karşısındaki iki kanepe (merkez + yön: TV'ye dönük). Oturma yerleri LOUNGE_SEATS 3-6.
export const TV_SOFAS = [
  { x: 5.1, z: -13.4, ry: 2.79 },
  { x: 8.1, z: -13.4, ry: -2.79 },
];

// Salon oturma yerleri (okey dışı) — server-rs/src/world.rs LOUNGE_SEATS ile eşleşir.
// 0-2: lounge divanı (doğuya bakar); 3-6: TV kanepeleri. lookAt: oturunca kameranın baktığı nokta.
const TV_LOOK = { x: TV_SPOT.x, y: TV_SPOT.y - 0.2, z: -WALL_INNER };
export const LOUNGE_SEATS = [
  { index: 0, x: -16.75, z: 7.55, ry: Math.PI / 2, standX: -15.5, standZ: 7.55 },
  { index: 1, x: -16.75, z: 8.65, ry: Math.PI / 2, standX: -15.5, standZ: 8.65 },
  { index: 2, x: -16.75, z: 9.75, ry: Math.PI / 2, standX: -15.5, standZ: 9.75 },
  { index: 3, x: 4.583, z: -13.589, ry: 2.79, standX: 4.927, standZ: -14.528, lookAt: TV_LOOK },
  { index: 4, x: 5.617, z: -13.211, ry: 2.79, standX: 5.96, standZ: -14.15, lookAt: TV_LOOK },
  { index: 5, x: 7.583, z: -13.211, ry: -2.79, standX: 7.24, standZ: -14.15, lookAt: TV_LOOK },
  { index: 6, x: 8.617, z: -13.589, ry: -2.79, standX: 8.273, standZ: -14.528, lookAt: TV_LOOK },
];

// Lounge (batı-güney) yan masaları
export const SIDE_TABLES = [
  { x: -13.0, z: 5.0, r: 0.65 },
  { x: -12.6, z: 12.6, r: 0.65 },
];

// Küçük dekor engelleri (saksılar, divanlar, atari dolabı) — yalnız istemci (eski ağaçlar gibi)
export const DECOR_CIRCLES = [
  { x: -16.7, z: -16.7, r: 0.45 },
  { x: 16.7, z: -16.7, r: 0.45 },
  { x: -3.2, z: 16.8, r: 0.45 },
  { x: 3.2, z: 16.8, r: 0.45 },
  { x: -16.6, z: -3.0, r: 0.55 }, // atari dolabı
  { x: -16.85, z: 7.7, r: 0.6 }, // divan
  { x: -16.85, z: 9.6, r: 0.6 }, // divan
  { x: 6.6, z: -15.3, r: 0.6 }, // TV sehpası
  // TV kanepeleri (her biri iki daire; oturma yerleri dairelerin içinde, kalkış noktaları dışında)
  ...TV_SOFAS.flatMap((s) => [-0.5, 0.5].map((o) => ({ x: s.x + Math.cos(s.ry) * o, z: s.z - Math.sin(s.ry) * o, r: 0.55 }))),
];

// AABB çarpışma kutuları — server-rs/src/world.rs ile eşleşir (masalar + OTHER_STATIC_BOXES)
export const BOX_COLLIDERS = [
  ...OKEY_TABLES.map((t) => ({ x: t.x, z: t.z, halfW: 1.5, halfD: 1.5 })),
  { x: SEMAVER_COUNTER.x, z: SEMAVER_COUNTER.z, halfW: 2.4, halfD: 0.75 },
  ...Object.values(GAME_ZONES).map(({ x, z, halfW, halfD }) => ({ x, z, halfW, halfD })),
  ...RAILS,
];

// Dairesel çarpışma engelleri (yan masalar + dekor)
export const CIRCLE_COLLIDERS = [
  ...SIDE_TABLES.map((t) => ({ x: t.x, z: t.z, r: t.r + 0.08 })),
  ...DECOR_CIRCLES,
];

export const INTERACT = {
  HIGHLIGHT_RANGE: 3.0,
  TEA_RANGE: 3.0,
  PUNCH_RANGE: 2.0,
  SIT_RANGE: 2.5,
  WATCH_RANGE: 4.2,
  TV_RANGE: 7.0,
  PUNCH_COOLDOWN_MS: 1000,
  TEA_COOLDOWN_MS: 3000,
};

// S5 giriş (intro) videosu: aynı kaynaklı (public/) sabit yol; dosya yoksa intro sessizce atlanır
export const INTRO_VIDEO_URL = '/intro/intro.webm';
export const INTRO_STORAGE_KEY = 'kahvehane.introSonGosterim';
export const INTRO_START_TIMEOUT_MS = 1500;
// Oynatma başladıktan sonra intro'nun en fazla kalacağı süre (takılan akışa karşı emniyet)
export const INTRO_MAX_PLAY_MS = 15000;
