// Harita ve etkileşim sabitleri (server-rs/src/world.rs ile eşleşir)
// Yerleşim krokisi: .calisma/MEKAN-PLAN.md

export const WALL_X = 21.0; // doğu/batı iç duvar yüzleri (oda eni 42 m)
export const WALL_Z = 12.0; // kuzey/güney iç duvar yüzleri (oda boyu 24 m)
export const MAP_LIMIT_X = 20.5; // oyuncu merkezinin X sınırı (20.5 + 0.42 yarıçap < 21.0)
export const MAP_LIMIT_Z = 11.5; // oyuncu merkezinin Z sınırı (11.5 + 0.42 yarıçap < 12.0)
// Geriye uyum takma adları (tv.js ve eski referanslar için silinmez)
export const WALL_INNER = WALL_Z;
export const MAP_LIMIT = MAP_LIMIT_X;
export const MAP_SIZE = 44;
export const WALL_HEIGHT = 4.4;
export const PLAYER_RADIUS = 0.42;

// Kahvehane (doğu) ile oyun salonu (batı) arasındaki kemerli iç duvar — server-rs/src/world.rs ile eşleşir
export const DIVIDER_X = -5.0;
export const DIVIDER_HALF_T = 0.2; // kalınlık 0.4 m (x -5.2..-4.8)
export const DOOR_Z_MIN = -0.3;
export const DOOR_Z_MAX = 3.3; // kemerli geçiş genişliği 3.6 m (z -0.3..3.3, merkez 1.5)
export const ARCH_CENTER_Z = (DOOR_Z_MIN + DOOR_Z_MAX) / 2; // 1.5
export const ARCH_RADIUS = (DOOR_Z_MAX - DOOR_Z_MIN) / 2; // 1.8
export const ARCH_SPRING_Y = 2.2; // kemer üzengi yüksekliği (yarım daire buradan başlar)
export const ARCH_APEX_Y = 4.0; // kemer tepe yüksekliği (2.2 + 1.8 = 4.0 m, tavan 4.4 m)
export const DOOR_H = ARCH_SPRING_Y; // geriye uyum + sunucu paritesi (üzengi seviyesi 2.2 m)

// İç duvarın 3 parçası (kuzey parça, güney parça, kemer spandrel AABB) — kamera/çizim kaynağı
export const INTERIOR_WALLS = [
  {
    minX: DIVIDER_X - DIVIDER_HALF_T,
    maxX: DIVIDER_X + DIVIDER_HALF_T,
    minY: 0,
    maxY: WALL_HEIGHT,
    minZ: -WALL_Z,
    maxZ: DOOR_Z_MIN,
  },
  {
    minX: DIVIDER_X - DIVIDER_HALF_T,
    maxX: DIVIDER_X + DIVIDER_HALF_T,
    minY: 0,
    maxY: WALL_HEIGHT,
    minZ: DOOR_Z_MAX,
    maxZ: WALL_Z,
  },
  {
    minX: DIVIDER_X - DIVIDER_HALF_T,
    maxX: DIVIDER_X + DIVIDER_HALF_T,
    minY: ARCH_SPRING_Y,
    maxY: WALL_HEIGHT,
    minZ: DOOR_Z_MIN,
    maxZ: DOOR_Z_MAX,
    isArchSpandrel: true,
  },
];

// Yeni oyuncu doğma bölgesi (kahvehane güney-orta, kuzeye bakış; varsayılan kamera güney duvarına çarpmaz) — server-rs/src/world.rs ile eşleşir
export const SPAWN_ZONE = {
  minX: 4.5,
  maxX: 7.5,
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

// Okey alanındaki masa yuvaları (4 masaya yer var: 2 aktif + 2 yedek)
export const OKEY_TABLE_SLOTS = [
  { x: 2.4, z: -2.0 },
  { x: 9.6, z: -2.0 },
  { x: 2.4, z: 5.0 },
  { x: 9.6, z: 5.0 },
];

// Aktif okey masaları — server-rs/src/world.rs TABLE_DEFS ile eşleşir.
// 3. masa: buraya { id: 2, x: 2.4, z: 5.0 } satırı (+ sunucuda TABLE_DEFS satırı).
const OKEY_TABLE_COORDS = [
  { id: 0, x: 2.4, z: -2.0 },
  { id: 1, x: 9.6, z: -2.0 },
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
  x: 3.0,
  z: -11.3,
  width: 4.6,
  depth: 1.3,
  height: 1.0,
};

// Çay bardağının fırlatıldığı semaver noktası
export const SEMAVER_ORIGIN = {
  x: 3.0,
  y: 1.95,
  z: -11.3,
};

// Oyun salonu (batı, x -21.0..-5.2) masa yuvaları.
// halfW/halfD: çarpışma kutusu — sunucudaki OTHER_STATIC_BOXES ile eşleşir.
export const GAME_ZONES = {
  bilardo: { x: -12.5, z: -6.5, halfW: 0.85, halfD: 1.45 },
  poker: { x: -12.5, z: 7.0, halfW: 1.15, halfD: 1.15 },
  blackjack: { x: -19.0, z: 1.5, halfW: 0.8, halfD: 1.3 },
  rulet: { x: -18.3, z: -7.5, halfW: 0.8, halfD: 1.4 },
};

// TV yeri (kuzey duvarı, çay ocağının doğusu): ortak YouTube TV'si
export const TV_SPOT = { x: 10.1, y: 2.65, width: 5.0, height: 2.8125 }; // 16:9, çerçeve x 7.5–12.7

// TV karşısındaki iki kanepe (merkez + yön: TV'ye dönük). Oturma yerleri LOUNGE_SEATS 3-6.
export const TV_SOFAS = [
  { x: 8.6, z: -7.9, ry: 2.79 },
  { x: 11.6, z: -7.9, ry: -2.79 },
];

// TV sehpası
export const TV_TABLE = { x: TV_SPOT.x, z: -9.8, r: 0.6 };

// Salon oturma yerleri (okey dışı) — server-rs/src/world.rs LOUNGE_SEATS ile eşleşir.
// 0-1: KD Emmi köşesi sedir kuzey kolu; 2: sedir doğu kolu; 3-6: TV kanepeleri. lookAt: oturunca kameranın baktığı nokta.
const TV_LOOK = { x: TV_SPOT.x, y: TV_SPOT.y - 0.2, z: -WALL_INNER };
export const LOUNGE_SEATS = [
  { index: 0, x: 14.7, z: -11.4, ry: 0, standX: 14.7, standZ: -10.1 },
  { index: 1, x: 17.65, z: -11.4, ry: 0, standX: 17.65, standZ: -10.1 },
  { index: 2, x: 20.5, z: -9.0, ry: -Math.PI / 2, standX: 19.4, standZ: -9.0 },
  { index: 3, x: 8.083, z: -8.089, ry: 2.79, standX: 8.427, standZ: -9.028, lookAt: TV_LOOK },
  { index: 4, x: 9.117, z: -7.711, ry: 2.79, standX: 9.46, standZ: -8.65, lookAt: TV_LOOK },
  { index: 5, x: 11.083, z: -7.711, ry: -2.79, standX: 10.74, standZ: -8.65, lookAt: TV_LOOK },
  { index: 6, x: 12.117, z: -8.089, ry: -2.79, standX: 11.773, standZ: -9.028, lookAt: TV_LOOK },
];

// Güneydoğu tavla masaları — server-rs/src/world.rs TAVLA_TABLE_DEFS ile eşleşir.
export const SIDE_TABLES = [
  { x: 14.0, z: 8.0, r: 0.65 },
  { x: 18.0, z: 8.0, r: 0.65 },
];

export const TAVLA_TABLE_Y = 0.76; // masa üst yüzeyi (world-kahvehane.js silindir y=0.72, h=0.08)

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

// Saksı, atari dolabı ve blackjack tabure konumları (adlandırılmış sabitler; indeks bağımlılığı yok)
export const PLANTER_SPOTS = [
  { x: -4.2, z: 11.3, r: 0.45 },
  { x: 20.4, z: 11.3, r: 0.45 },
  { x: -6.0, z: 11.3, r: 0.45 },
];
export const ATARI_SPOT = { x: -8.2, z: -11.3, r: 0.55 };

// Blackjack masası önündeki 5 tabure (düz kenar flatX = -19.5 merkezli, r=1.85 yay, a = -60,-30,0,30,60°)
export const BLACKJACK_SEAT_SPOTS = [-60, -30, 0, 30, 60].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return {
    x: -19.5 + 1.85 * Math.cos(a),
    z: 1.5 + 1.85 * Math.sin(a),
    r: 0.24,
  };
});

// KD "Emmi köşesi" mobilyası (sedir LOUNGE_SEATS 0-2 ile hizalı).
// Sedir ve cam masa sandalyeleri sunucu çarpışma kutusu almaz (koltuk noktaları sedirin üstünde, world.rs testi);
// yalnız istemci DECOR_CIRCLES ile dekor çarpışması alır (TV kanepeleriyle aynı yöntem).
export const EMMI_ROUND_TABLES = [
  { x: 16.5, z: -10.2, r: 0.45 },
  { x: 18.8, z: -10.2, r: 0.45 },
];
export const EMMI_GLASS_TABLE = { x: 19.5, z: -6.6, halfW: 0.4, halfD: 0.7 };
export const EMMI_GLASS_CHAIRS = [
  { x: 18.6, z: -6.25, r: 0.26 },
  { x: 18.6, z: -6.95, r: 0.26 },
];
export const EMMI_STOOLS = [
  { x: 13.6, z: -8.6, half: 0.2 },
  { x: 13.9, z: -9.6, half: 0.2 },
];
// L-sedir istemci dekor daireleri: kuzey kolu x 13.3–20.96 / z -11.96…-11.05, doğu kolu x 20.05–20.96 / z -11.05…-6.0
// (oturma noktaları dairelerin içinde, kalkış noktaları LOUNGE_SEATS 0-2 standX/standZ ve erişim koridoru dışında)
const EMMI_SEDIR_CIRCLES = [
  ...[13.75, 14.5, 15.25, 16.0, 16.75, 17.5, 18.25, 19.0, 19.75, 20.5].map((x) => ({ x, z: -11.5, r: 0.45 })),
  ...[-10.75, -10.0, -9.25, -8.5, -7.75, -7.0, -6.45].map((z) => ({ x: 20.5, z, r: 0.45 })),
];

// Küçük dekor engelleri (saksılar, atari dolabı, blackjack tabureleri, TV sehpası/kanepeleri, sedir ve cam masa sandalyeleri) — yalnız istemci
export const DECOR_CIRCLES = [
  ...PLANTER_SPOTS,
  ATARI_SPOT,
  ...BLACKJACK_SEAT_SPOTS,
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
  // İç duvar (kuzey ve güney parçalar; kemerli geçiş z -0.3..3.3 açık)
  { x: DIVIDER_X, z: (-WALL_Z + DOOR_Z_MIN) / 2, halfW: DIVIDER_HALF_T, halfD: (DOOR_Z_MIN + WALL_Z) / 2 },
  { x: DIVIDER_X, z: (DOOR_Z_MAX + WALL_Z) / 2, halfW: DIVIDER_HALF_T, halfD: (WALL_Z - DOOR_Z_MAX) / 2 },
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

// İstasyonların aktiflik durumu (yalnız istemci; false olanlar "YAKINDA" görsel diliyle örtülür)
export const STATION_ACTIVE = {
  okey: true,
  blackjack: true,
  bilardo: false,
  rulet: false,
  poker: false,
  atari: false,
  dart: false,
  tavla: true,
};
