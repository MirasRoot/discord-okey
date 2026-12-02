// Harita ve etkileşim sabitleri (server-rs/src/world.rs ile eşleşir)
// Yerleşim krokisi: .calisma/MEKAN-PLAN.md

export const WALL_X = 17.5; // doğu/batı iç duvar yüzleri (oda eni 35 m)
export const WALL_Z = 12.0; // kuzey/güney iç duvar yüzleri (oda boyu 24 m)
export const MAP_LIMIT_X = 17.0; // oyuncu merkezinin X sınırı (17.0 + 0.42 yarıçap < 17.5)
export const MAP_LIMIT_Z = 11.5; // oyuncu merkezinin Z sınırı (11.5 + 0.42 yarıçap < 12.0)
// Geriye uyum takma adları (tv.js ve eski referanslar için silinmez)
export const WALL_INNER = WALL_Z;
export const MAP_LIMIT = MAP_LIMIT_X;
export const MAP_SIZE = 36;
export const WALL_HEIGHT = 4.4;
export const PLAYER_RADIUS = 0.42;

// Yeni oyuncu doğma bölgesi (güney-orta, kuzeye bakış; varsayılan kamera güney duvarına çarpmaz) — server-rs/src/world.rs ile eşleşir
export const SPAWN_ZONE = {
  minX: -1.5,
  maxX: 1.5,
  minZ: 2.5,
  maxZ: 4.0,
  ry: Math.PI,
};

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
  { x: -3.6, z: -2.0 },
  { x: 3.6, z: -2.0 },
  { x: -3.6, z: 5.0 },
  { x: 3.6, z: 5.0 },
];

// Kilim yerleşimi (world.js çizer, efektler.js ayak sesi yüzeyi için okur): 6.4x4.1 m düzlem * sx/sz, ry ile döner
export const RUG_SIZE = { w: 6.4, d: 4.1 };
export const RED_RUG_SPOTS = [
  ...OKEY_TABLE_SLOTS.filter((_, i) => i % 2 === 0).map((s) => ({ x: s.x, z: s.z, sx: 1, sz: 1, ry: 0 })),
  { x: -13.4, z: 8.8, sx: 0.92, sz: 1.0, ry: Math.PI / 2 },
  { x: 0, z: 10.6, sx: 0.48, sz: 0.48, ry: 0 },
];
export const BLUE_RUG_SPOTS = [
  ...OKEY_TABLE_SLOTS.filter((_, i) => i % 2 === 1).map((s) => ({ x: s.x, z: s.z, sx: 1, sz: 1, ry: 0 })),
  { x: 6.6, z: -9.2, sx: 0.72, sz: 0.76, ry: 0 },
];

// Aktif okey masaları — server-rs/src/world.rs TABLE_DEFS ile eşleşir.
// 3. masa: buraya { id: 2, x: -3.6, z: 5.0 } satırı (+ sunucuda TABLE_DEFS satırı).
const OKEY_TABLE_COORDS = [
  { id: 0, x: -3.6, z: -2.0 },
  { id: 1, x: 3.6, z: -2.0 },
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
  z: -11.3,
  width: 4.6,
  depth: 1.3,
  height: 1.0,
};

// Çay bardağının fırlatıldığı semaver noktası
export const SEMAVER_ORIGIN = {
  x: 0,
  y: 1.95,
  z: -11.3,
};

// İleride gelecek oyunların masa yuvaları (şimdilik sade yer tutucu modeller).
// halfW/halfD: çarpışma kutusu — sunucudaki OTHER_STATIC_BOXES ile eşleşir.
export const GAME_ZONES = {
  bilardo: { x: -13.5, z: -7.0, halfW: 0.85, halfD: 1.45 },
  poker: { x: -13.5, z: 6.0, halfW: 1.15, halfD: 1.15 },
  blackjack: { x: 13.8, z: 1.0, halfW: 0.8, halfD: 1.3 },
  rulet: { x: 13.5, z: 8.0, halfW: 0.8, halfD: 1.4 },
};

// Bölge sınırındaki alçak korkuluklar (kolonlar dahil); taraf başına ayrı (doğu kuzeyi Emmi köşesine açık)
export const ZONE_EDGE_X = 9.5;
export const RAIL_SEGMENTS_Z = {
  west: [
    [-12.0, -6.5],
    [-1.0, 3.0],
    [8.0, 12.0],
  ],
  east: [
    [-1.0, 3.0],
    [8.0, 12.0],
  ],
};
export const RAILS = [
  ...RAIL_SEGMENTS_Z.west.map(([z1, z2]) => ({
    x: -ZONE_EDGE_X,
    z: (z1 + z2) / 2,
    halfW: 0.25,
    halfD: (z2 - z1) / 2,
  })),
  ...RAIL_SEGMENTS_Z.east.map(([z1, z2]) => ({
    x: ZONE_EDGE_X,
    z: (z1 + z2) / 2,
    halfW: 0.25,
    halfD: (z2 - z1) / 2,
  })),
];

// TV yeri (kuzey duvarı, çay ocağının doğusu): ortak YouTube TV'si
export const TV_SPOT = { x: 6.6, y: 2.65, width: 5.0, height: 2.8125 }; // 16:9, çerçeve x 4.0–9.2

// TV karşısındaki iki kanepe (merkez + yön: TV'ye dönük). Oturma yerleri LOUNGE_SEATS 3-6.
export const TV_SOFAS = [
  { x: 5.1, z: -7.9, ry: 2.79 },
  { x: 8.1, z: -7.9, ry: -2.79 },
];

// TV sehpası
export const TV_TABLE = { x: TV_SPOT.x, z: -9.8, r: 0.6 };

// Salon oturma yerleri (okey dışı) — server-rs/src/world.rs LOUNGE_SEATS ile eşleşir.
// 0-1: KD Emmi köşesi sedir kuzey kolu; 2: sedir doğu kolu; 3-6: TV kanepeleri. lookAt: oturunca kameranın baktığı nokta.
const TV_LOOK = { x: TV_SPOT.x, y: TV_SPOT.y - 0.2, z: -WALL_INNER };
export const LOUNGE_SEATS = [
  { index: 0, x: 11.2, z: -11.4, ry: 0, standX: 11.2, standZ: -10.1 },
  { index: 1, x: 14.15, z: -11.4, ry: 0, standX: 14.15, standZ: -10.1 },
  { index: 2, x: 17.0, z: -9.0, ry: -Math.PI / 2, standX: 15.9, standZ: -9.0 },
  { index: 3, x: 4.583, z: -8.089, ry: 2.79, standX: 4.927, standZ: -9.028, lookAt: TV_LOOK },
  { index: 4, x: 5.617, z: -7.711, ry: 2.79, standX: 5.96, standZ: -8.65, lookAt: TV_LOOK },
  { index: 5, x: 7.583, z: -7.711, ry: -2.79, standX: 7.24, standZ: -8.65, lookAt: TV_LOOK },
  { index: 6, x: 8.617, z: -8.089, ry: -2.79, standX: 8.273, standZ: -9.028, lookAt: TV_LOOK },
];

// Güney-orta tavla masaları — server-rs/src/world.rs TAVLA_TABLE_DEFS ile eşleşir.
export const SIDE_TABLES = [
  { x: -6.0, z: 9.0, r: 0.65 },
  { x: 6.0, z: 9.0, r: 0.65 },
];

export const TAVLA_TABLE_Y = 0.76; // masa üst yüzeyi (world.js silindir y=0.72, h=0.08)

function buildTavlaSeats(tableId, tx, tz) {
  // Koltuk 0 (Beyaz): -x taburesi, masaya (+x) bakar; Koltuk 1 (Siyah): +x taburesi, masaya (-x) bakar.
  // z+1.05 taburesi izleyici/dekor kalır. server-rs/src/world.rs TAVLA_TABLE_DEFS ile eşleşir.
  return [
    { tableId, index: 0, x: tx - 1.05, z: tz, ry: Math.PI / 2, standX: tx - 1.65, standZ: tz },
    { tableId, index: 1, x: tx + 1.05, z: tz, ry: -Math.PI / 2, standX: tx + 1.65, standZ: tz },
  ];
}

export const TAVLA_TABLES = SIDE_TABLES.map((st, id) => ({
  id,
  x: st.x,
  z: st.z,
  r: st.r,
  y: TAVLA_TABLE_Y,
  seats: buildTavlaSeats(id, st.x, st.z),
}));

// Saksı ve atari dolabı konumları (adlandırılmış sabitler; indeks bağımlılığı yok)
export const PLANTER_SPOTS = [
  { x: -16.7, z: -11.2, r: 0.45 },
  { x: 16.7, z: 11.2, r: 0.45 },
  { x: -3.2, z: 11.3, r: 0.45 },
  { x: 3.2, z: 11.3, r: 0.45 },
];
export const ATARI_SPOT = { x: -16.6, z: -1.5, r: 0.55 };

// KD "Emmi köşesi" mobilyası (referans fotoğraf kesiti; sedir LOUNGE_SEATS 0-2 ile hizalı).
// Sedir ve cam masa sandalyeleri sunucu çarpışma kutusu almaz (koltuk noktaları sedirin üstünde, world.rs testi);
// yalnız istemci DECOR_CIRCLES ile dekor çarpışması alır (TV kanepeleriyle aynı yöntem).
export const EMMI_ROUND_TABLES = [
  { x: 13.0, z: -10.2, r: 0.45 },
  { x: 15.3, z: -10.2, r: 0.45 },
];
export const EMMI_GLASS_TABLE = { x: 16.0, z: -6.6, halfW: 0.4, halfD: 0.7 };
export const EMMI_GLASS_CHAIRS = [
  { x: 15.1, z: -6.25, r: 0.26 },
  { x: 15.1, z: -6.95, r: 0.26 },
];
export const EMMI_STOOLS = [
  { x: 10.1, z: -8.6, half: 0.2 },
  { x: 10.4, z: -9.6, half: 0.2 },
];
// L-sedir istemci dekor daireleri: kuzey kolu x 9.8–17.46 / z -11.96…-11.05, doğu kolu x 16.55–17.46 / z -11.05…-6.0
// (oturma noktaları dairelerin içinde, kalkış noktaları LOUNGE_SEATS 0-2 standX/standZ ve erişim koridoru dışında)
const EMMI_SEDIR_CIRCLES = [
  ...[10.25, 11.0, 11.75, 12.5, 13.25, 14.0, 14.75, 15.5, 16.25, 17.0].map((x) => ({ x, z: -11.5, r: 0.45 })),
  ...[-10.75, -10.0, -9.25, -8.5, -7.75, -7.0, -6.45].map((z) => ({ x: 17.0, z, r: 0.45 })),
];

// Küçük dekor engelleri (saksılar, atari dolabı, divan, TV sehpası/kanepeleri, sedir ve cam masa sandalyeleri) — yalnız istemci
export const DECOR_CIRCLES = [
  ...PLANTER_SPOTS,
  ATARI_SPOT,
  { x: -16.85, z: 7.7, r: 0.6 }, // batı divan
  { x: -16.85, z: 9.6, r: 0.6 }, // batı divan
  TV_TABLE, // TV sehpası
  // TV kanepeleri (her biri iki daire; oturma yerleri dairelerin içinde, kalkış noktaları dışında)
  ...TV_SOFAS.flatMap((s) => [-0.5, 0.5].map((o) => ({ x: s.x + Math.cos(s.ry) * o, z: s.z - Math.sin(s.ry) * o, r: 0.55 }))),
  ...EMMI_SEDIR_CIRCLES,
  ...EMMI_GLASS_CHAIRS,
];

// AABB çarpışma kutuları — server-rs/src/world.rs ile eşleşir (masalar + OTHER_STATIC_BOXES)
export const BOX_COLLIDERS = [
  ...OKEY_TABLES.map((t) => ({ x: t.x, z: t.z, halfW: 1.5, halfD: 1.5 })),
  { x: SEMAVER_COUNTER.x, z: SEMAVER_COUNTER.z, halfW: 2.4, halfD: 0.75 },
  ...Object.values(GAME_ZONES).map(({ x, z, halfW, halfD }) => ({ x, z, halfW, halfD })),
  ...RAILS,
  // Emmi köşesi (server-rs/src/world.rs OTHER_STATIC_BOXES sonundaki 5 kutu)
  ...EMMI_ROUND_TABLES.map(({ x, z, r }) => ({ x, z, halfW: r, halfD: r })),
  { ...EMMI_GLASS_TABLE },
  ...EMMI_STOOLS.map(({ x, z, half }) => ({ x, z, halfW: half, halfD: half })),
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
