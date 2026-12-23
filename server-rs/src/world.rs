use std::collections::{BTreeSet, HashMap, HashSet};
use std::f64::consts::{FRAC_PI_2, PI};
use std::fmt::Write;
use std::time::{Duration, Instant};

use blackjack_kural::{Hamle as BjHamle, KOLTUK_SAYISI as BJ_KOLTUK_SAYISI};
use okey_kural::{
    gorunum, izleyici_gorunumu, yanci_gorunumu, Hamle, Olay, Oyun, OyunAyarlari, TasId,
    OYUNCU_SAYISI, VARSAYILAN_EL_SAYISI,
};
use rand::rngs::OsRng;
use rand::Rng;
use serde::Serialize;
use tavla_kural::{Bitis as TavlaBitis, Hamle as TavlaHamle, Renk as TavlaRenk};
use tokio::sync::{mpsc, oneshot};

use crate::blackjack::{
    bj_hata_kodu_ve_mesaji, BjHataMsg, BlackjackSession, BLACKJACK_SEATS,
};
use crate::okey::{
    current_unix_ms, DefterSnapshot, OkeyBittiMsg, OkeyBozulduMsg, OkeyDurumIzleyiciMsg,
    OkeyDurumOyuncuMsg, OkeyDurumYanciMsg, OkeyElSonuMsg, OkeyHataMsg, OkeyIptalMsg, OkeySession,
    OkeyTiming, YanciGorunumPayload,
};
use crate::protocol::{
    gecerli_ikram_turu, is_valid_discord_snowflake, BlackjackSeatRef, JoinHataMsg, LeftMsg,
    PlayerSnapshot, PunchedMsg, ReplacedMsg, SeatRef, StateMsg, TeaMsg, WelcomeMsg,
    ISTAKA_YUVA_SAYISI,
};
use crate::tavla::{
    hata_kodu_ve_mesaji as tavla_hata_kodu_ve_mesaji, AcilisZarAdimi, TavlaBozulduMsg,
    TavlaDurumMsg, TavlaHataMsg, TavlaMasasi, TavlaOyunBittiMsg, TavlaOyuncuBilgi, TavlaSession,
    TavlaZamanAsimiSonucu, TavlaZarOlayiMsg, TAVLA_SEATS_PER_TABLE,
};

pub const MAP_LIMIT_X: f64 = 20.5; // iç duvar yüzü ±21.0 (constants.js MAP_LIMIT_X)
pub const MAP_LIMIT_Z: f64 = 11.5; // iç duvar yüzü ±12.0 (constants.js MAP_LIMIT_Z)
#[allow(dead_code)]
pub const MAP_LIMIT: f64 = MAP_LIMIT_X; // geriye uyum takma adı
const SPAWN_X_MIN: f64 = 4.5; // doğma alanı X ∈ [4.5, 7.5] (kahvehane)
const SPAWN_X_MAX: f64 = 7.5;
const SPAWN_Z_MIN: f64 = 2.5; // doğma alanı Z ∈ [2.5, 4.0], kuzeye bakış (kamera güney duvarına çarpmaz)
const SPAWN_Z_MAX: f64 = 4.0;
const DIVIDER_X: f64 = -5.0; // kahvehane / oyun salonu iç duvar merkezi (constants.js DIVIDER_X)
const DIVIDER_HALF_T: f64 = 0.2; // iç duvar yarı kalınlığı (0.4 m, x -5.2..-4.8)
const DOOR_Z_MIN: f64 = -0.3; // iç duvar kemerli geçiş açıklığı Z alt sınırı
const DOOR_Z_MAX: f64 = 3.3; // iç duvar kemerli geçiş açıklığı Z üst sınırı (3.6 m, merkez z=1.5)
#[allow(dead_code)]
const ARCH_SPRING_Y: f64 = 2.2; // kemer üzengi yüksekliği (constants.js ARCH_SPRING_Y ile parite)
#[allow(dead_code)]
const ARCH_APEX_Y: f64 = 4.0; // kemer tepe yüksekliği (constants.js ARCH_APEX_Y ile parite)
#[allow(dead_code)]
const DOOR_H: f64 = 2.2; // kemer üzengi yüksekliği (constants.js DOOR_H ile parite)
pub const TICK_MS: u64 = 40; // 1000 / 25 = 25 Hz
pub const MAX_MSG_BYTES: usize = 1024;
pub const MAX_MSG_PER_SEC: usize = 30;
pub const MAX_PLAYERS: usize = 64;
pub const MAX_AWAY: usize = 16;
pub const SEATS_PER_TABLE: usize = 4;
pub const SEAT_COUNT: usize = SEATS_PER_TABLE;
pub const TABLE_COUNT: usize = TABLE_DEFS.len();
pub const TAVLA_TABLE_COUNT: usize = TAVLA_TABLE_DEFS.len();

const MAX_SPEED: f64 = 6.8; // İstemcideki koşu hızı (client/src/main.js)
const PLAYER_RADIUS: f64 = 0.42;
const PUNCH_RANGE: f64 = 2.0;
const PUNCH_PUSH_DIST: f64 = 1.5;
const TEA_RANGE: f64 = 3.0;
const SIT_RANGE: f64 = 2.5;
const TABLE_HALF_EXTENT: f64 = 1.5;
pub const LOUNGE_SEAT_COUNT: usize = LOUNGE_SEATS.len();

/// Admin kaldırmada dondurulan hamle süresinin alt sınırı: son tarih geçmiş ama tick işlememişse
/// oyuncu geri oturunca anında zaman aşımı yemesin.
const MIN_DONMUS_SIRA_KALAN: Duration = Duration::from_secs(5);
const PUNCH_COOLDOWN: Duration = Duration::from_millis(1000);
const TEA_COOLDOWN: Duration = Duration::from_millis(3000);
const KNOCKBACK_LOCK: Duration = Duration::from_millis(220);
pub const RESUME_GRACE: Duration = Duration::from_secs(120);
pub const PARTICIPANT_MISSING_CONFIRM: Duration = Duration::from_secs(2);
const PARTICIPANT_MISSING_WINDOW_GRACE: Duration = Duration::from_secs(10);
pub const KICK_ERR_DISCORD_LEFT: &str =
    "Discord etkinliğinden ayrıldığın için bağlantın kapatıldı.";
pub const ADMIN_DISCORD_IDS_ENV: &str = "KAHVEHANE_ADMIN_DISCORD_IDS";
pub const ERR_TABLE_BLOCKED: &str = "Masaya oturman yönetici tarafından engellendi.";
const MAX_ADMIN_DISCORD_IDS: usize = 64;
const MAX_BLOCKED_DISCORD_IDS: usize = 256;
const BOT_HAZIR_MIN_MS: u64 = 1_000;
const BOT_HAZIR_MAX_MS: u64 = 2_000;
const BOT_TURN_MIN_MS: u64 = 1_000;
const BOT_TURN_MAX_MS: u64 = 3_000;
const BOT_DEADLINE_MARGIN: Duration = Duration::from_millis(500);

/// `KAHVEHANE_ADMIN_DISCORD_IDS` virgülle ayrılmış Discord kullanıcı kimliklerini ayrıştırır.
/// Boşlukları kırpar; yalnızca geçerli Discord snowflake kimliklerini (17-20 ASCII rakam, u64) kabul eder.
pub fn parse_admin_discord_ids(raw: &str) -> HashSet<String> {
    let mut out = HashSet::new();
    for part in raw.split(',') {
        if out.len() >= MAX_ADMIN_DISCORD_IDS {
            break;
        }
        let trimmed = part.trim();
        if is_valid_discord_snowflake(trimmed) {
            out.insert(trimmed.to_owned());
        }
    }
    out
}

/// Sunucu ortam değişkeninden admin Discord kimlik kümesini okur (kimlikler asla loglanmaz).
pub fn admin_discord_ids_from_env() -> HashSet<String> {
    match std::env::var(ADMIN_DISCORD_IDS_ENV) {
        Ok(val) => parse_admin_discord_ids(&val),
        Err(_) => HashSet::new(),
    }
}

// Oyunculara sırayla atanan sabit renk paleti
const COLOR_PALETTE: [&str; 10] = [
    "#d9534f", "#2e86ab", "#e09f3e", "#5c9e64", "#8e5ea2", "#d97a41", "#3a9d8f", "#c75b7a",
    "#4b6cb7", "#b5835a",
];

#[derive(Clone, Copy)]
struct SeatDef {
    x: f64,
    z: f64,
    ry: f64,
    stand_x: f64,
    stand_z: f64,
}

const fn lseat(x: f64, z: f64, ry: f64, stand_x: f64, stand_z: f64) -> SeatDef {
    SeatDef {
        x,
        z,
        ry,
        stand_x,
        stand_z,
    }
}

// Salon oturma yerleri (okey dışı) — constants.js LOUNGE_SEATS ile eşleşir (tek kaynak dizisi).
// 0-1: KD Emmi köşesi sedir kuzey kolu; 2: sedir doğu kolu; 3-6: TV karşısındaki iki kanepe (TV'ye bakar).
const LOUNGE_SEATS: [SeatDef; 7] = [
    lseat(14.7, -11.4, 0.0, 14.7, -10.1),
    lseat(17.65, -11.4, 0.0, 17.65, -10.1),
    lseat(20.5, -9.0, -FRAC_PI_2, 19.4, -9.0),
    lseat(8.083, -8.089, 2.79, 8.427, -9.028),
    lseat(9.117, -7.711, 2.79, 9.46, -8.65),
    lseat(11.083, -7.711, -2.79, 10.74, -8.65),
    lseat(12.117, -8.089, -2.79, 11.773, -9.028),
];

#[derive(Clone, Copy)]
struct TableDef {
    x: f64,
    z: f64,
}

// Okey masaları — constants.js ile eşleşir (3. masa eklemek tek satır)
// Salonda 4 yuva hazır: (2.4,-2.0) (9.6,-2.0) (2.4,5.0) (9.6,5.0) — constants.js OKEY_TABLE_SLOTS
const TABLE_DEFS: [TableDef; 2] = [
    TableDef { x: 2.4, z: -2.0 },
    TableDef { x: 9.6, z: -2.0 },
];

// Güneydoğu tavla masaları — client/src/constants.js SIDE_TABLES / TAVLA_TABLES ile eşleşir.
pub const TAVLA_TABLE_DEFS: [(f64, f64); 2] = [(14.0, 8.0), (18.0, 8.0)];

// Yancı sandalyesi yön sapması: atan2(0.95, 2.05) — constants.js YANCI_YAW_OFFSET ile eşleşir
const YANCI_YAW_OFFSET: f64 = 0.434;

struct OkeyTable {
    id: usize,
    x: f64,
    z: f64,
    seats: [SeatDef; SEATS_PER_TABLE],
    yanci_seats: [SeatDef; SEATS_PER_TABLE],
    occupants: [Option<String>; SEATS_PER_TABLE],
    /// Masa başına en fazla 1 yancı: (izlenen oyuncu koltuğu, yancı oyuncu id)
    yanci: Option<(usize, String)>,
    /// Geçerli oyun boyunca bu masada yancı olmuş kimlikler (Discord kimliği varsa o, yoksa oyuncu
    /// id'si). Yeni oyun başlayınca sıfırlanır; rakip elini görmüş biri admin ile oturtulamaz.
    yanci_olmuslar: HashSet<String>,
    okey: Option<OkeySession>,
}

impl OkeyTable {
    fn from_def(id: usize, def: TableDef) -> Self {
        let x = def.x;
        let z = def.z;
        Self {
            id,
            x,
            z,
            // Sıra 0→1→2→3 saat yönünün tersine: sıradaki oyuncu oturanın sağında — constants.js ile eşleşir
            seats: [
                SeatDef {
                    x,
                    z: z - 2.0,
                    ry: 0.0,
                    stand_x: x,
                    stand_z: z - 2.9,
                },
                SeatDef {
                    x: x - 2.0,
                    z,
                    ry: FRAC_PI_2,
                    stand_x: x - 2.9,
                    stand_z: z,
                },
                SeatDef {
                    x,
                    z: z + 2.0,
                    ry: PI,
                    stand_x: x,
                    stand_z: z + 2.9,
                },
                SeatDef {
                    x: x + 2.0,
                    z,
                    ry: -FRAC_PI_2,
                    stand_x: x + 2.9,
                    stand_z: z,
                },
            ],
            // Her oyuncunun sağ-arka yanında yancı sandalyesi — constants.js buildYanciSeats ile eşleşir
            yanci_seats: [
                SeatDef {
                    x: x - 0.95,
                    z: z - 2.05,
                    ry: YANCI_YAW_OFFSET,
                    stand_x: x - 1.35,
                    stand_z: z - 2.85,
                },
                SeatDef {
                    x: x - 2.05,
                    z: z + 0.95,
                    ry: FRAC_PI_2 + YANCI_YAW_OFFSET,
                    stand_x: x - 2.85,
                    stand_z: z + 1.35,
                },
                SeatDef {
                    x: x + 0.95,
                    z: z + 2.05,
                    ry: PI + YANCI_YAW_OFFSET,
                    stand_x: x + 1.35,
                    stand_z: z + 2.85,
                },
                SeatDef {
                    x: x + 2.05,
                    z: z - 0.95,
                    ry: -FRAC_PI_2 + YANCI_YAW_OFFSET,
                    stand_x: x + 2.85,
                    stand_z: z - 1.35,
                },
            ],
            occupants: [None, None, None, None],
            yanci: None,
            yanci_olmuslar: HashSet::new(),
            okey: None,
        }
    }
}

#[derive(Clone, Copy)]
struct StaticBox {
    x: f64,
    z: f64,
    half_w: f64,
    half_d: f64,
}

// Okey masaları dışındaki statik çarpışma kutuları — constants.js BOX_COLLIDERS ile eşleşir
const fn sbox(x: f64, z: f64, half_w: f64, half_d: f64) -> StaticBox {
    StaticBox {
        x,
        z,
        half_w,
        half_d,
    }
}

const OTHER_STATIC_BOXES: [StaticBox; 12] = [
    sbox(3.0, -11.3, 2.4, 0.75),    // semaver tezgâhı (kuzey duvarı)
    sbox(-12.5, -6.5, 0.85, 1.45),  // bilardo yuvası (oyun salonu)
    sbox(-12.5, 7.0, 1.15, 1.15),   // poker yuvası (oyun salonu)
    sbox(-19.0, 1.5, 0.8, 1.3),     // blackjack yuvası (oyun salonu)
    sbox(-18.3, -7.5, 0.8, 1.4),    // rulet yuvası (oyun salonu)
    sbox(-5.0, -6.15, 0.2, 5.85),   // iç duvar kuzey parçası (z -12.0..-0.3)
    sbox(-5.0, 7.65, 0.2, 4.35),    // iç duvar güney parçası (z 3.3..12.0)
    sbox(16.5, -10.2, 0.45, 0.45),  // Emmi köşesi yuvarlak masalar (sedir önü)
    sbox(18.8, -10.2, 0.45, 0.45),
    sbox(19.5, -6.6, 0.4, 0.7),     // Emmi köşesi siyah cam masa
    sbox(13.6, -8.6, 0.2, 0.2),     // Emmi köşesi tabureler
    sbox(13.9, -9.6, 0.2, 0.2),
];

/// Kilit dışında gönderilecek hazır mesaj ve alıcı kanalları
pub struct Delivery {
    pub recipients: Vec<mpsc::Sender<String>>,
    pub payload: String,
}

/// Discord katılımcı mutabakatının sonucu: gönderilecek mesajlar ve varsa izleyen doğrulama gecikmesi
pub struct ReconcileOutcome {
    pub deliveries: Vec<Delivery>,
    pub recheck_after: Option<Duration>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BotPhase {
    Hazir { masa: usize, el_no: u64 },
    Play { masa: usize, el_kimlik: u64 },
}

struct BotState {
    next_action_at: Option<Instant>,
    phase: Option<BotPhase>,
    last_el_kimlik: Option<u64>,
    turn_melds: u8,
    tried_open: bool,
    tried_melds: HashSet<(usize, TasId)>,
}

impl BotState {
    fn new() -> Self {
        Self {
            next_action_at: None,
            phase: None,
            last_el_kimlik: None,
            turn_melds: 0,
            tried_open: false,
            tried_melds: HashSet::new(),
        }
    }

    fn reset_turn(&mut self) {
        self.turn_melds = 0;
        self.tried_open = false;
        self.tried_melds.clear();
    }
}

struct Player {
    id: String,
    discord_id: Option<String>,
    avatar: Option<String>,
    tx: Option<mpsc::Sender<String>>,
    conn_id: Option<u64>,
    kick_tx: Option<oneshot::Sender<()>>,
    resume_token: String,
    disconnected_at: Option<Instant>,
    discord_missing_since: Option<Instant>,
    name: String,
    color: &'static str,
    x: f64,
    z: f64,
    ry: f64,
    anim: &'static str,
    tea_given: u32,
    seat: Option<(usize, usize)>,
    /// Salon oturma yeri (LOUNGE_SEATS dizini); okey koltuğundan bağımsız
    salon: Option<usize>,
    /// Yancı olarak oturduğu (masa, izlenen koltuk); okey koltuğu ve salondan bağımsız
    yanci: Option<(usize, usize)>,
    /// Blackjack masasında oturduğu koltuk (0..5); diğer oturma yerlerinden bağımsız
    blackjack: Option<usize>,
    /// Tavla masasında oturduğu (masa, koltuk: 0=Beyaz, 1=Siyah)
    tavla_koltuk: Option<(usize, usize)>,
    last_move_at: Instant,
    last_punch_at: Option<Instant>,
    last_tea_at: Option<Instant>,
    knockback_lock_until: Option<Instant>,
    bot: bool,
    bot_state: Option<BotState>,
}

impl Player {
    /// Oyuncu herhangi bir oturma yerinde mi (okey koltuğu, salon, yancı, blackjack veya tavla)?
    fn oturuyor_mu(&self) -> bool {
        self.seat.is_some()
            || self.salon.is_some()
            || self.yanci.is_some()
            || self.blackjack.is_some()
            || self.tavla_koltuk.is_some()
    }
}

/// Paylaşılan kahvehane dünya durumu
pub struct World {
    players: HashMap<String, Player>,
    tables: Vec<OkeyTable>,
    blackjack: BlackjackSession,
    tavla: Vec<TavlaMasasi>,
    next_player_num: u64,
    next_conn_id: u64,
    next_color_idx: usize,
    okey_timing: OkeyTiming,
    dev_dagitim: bool,
    /// Yerel dev admin kapısı (`KAHVEHANE_DEV_ADMIN=1`, yalnız web modu): bot olmayan herkes admin.
    dev_admin: bool,
    discord_not_in_instance_since: Option<Instant>,
    admin_discord_ids: HashSet<String>,
    blocked_discord_ids: HashSet<String>,
}

impl World {
    #[allow(dead_code)]
    pub fn new() -> Self {
        Self::with_timing(OkeyTiming::default())
    }

    pub fn with_timing(okey_timing: OkeyTiming) -> Self {
        Self::with_timing_dev_and_admins(okey_timing, false, HashSet::new())
    }

    pub fn with_timing_and_dev(okey_timing: OkeyTiming, dev_dagitim: bool) -> Self {
        Self::with_timing_dev_and_admins(okey_timing, dev_dagitim, HashSet::new())
    }

    pub fn with_timing_and_admins(
        okey_timing: OkeyTiming,
        admin_discord_ids: HashSet<String>,
    ) -> Self {
        Self::with_timing_dev_and_admins(okey_timing, false, admin_discord_ids)
    }

    pub fn with_timing_dev_and_admins(
        okey_timing: OkeyTiming,
        dev_dagitim: bool,
        admin_discord_ids: HashSet<String>,
    ) -> Self {
        let tables = TABLE_DEFS
            .iter()
            .enumerate()
            .map(|(id, &def)| OkeyTable::from_def(id, def))
            .collect();
        let tavla = TAVLA_TABLE_DEFS
            .iter()
            .enumerate()
            .map(|(id, &(x, z))| TavlaMasasi::yeni(id, x, z))
            .collect();
        let validated_admins: HashSet<String> = admin_discord_ids
            .into_iter()
            .filter(|id| is_valid_discord_snowflake(id))
            .take(MAX_ADMIN_DISCORD_IDS)
            .collect();
        let mut rng = rand::thread_rng();
        let blackjack = BlackjackSession::yeni(&mut rng);
        Self {
            players: HashMap::new(),
            tables,
            blackjack,
            tavla,
            next_player_num: 1,
            next_conn_id: 1,
            next_color_idx: 0,
            okey_timing,
            dev_dagitim,
            dev_admin: false,
            discord_not_in_instance_since: None,
            admin_discord_ids: validated_admins,
            blocked_discord_ids: HashSet::new(),
        }
    }

    /// Yerel dev admin kapısını açar/kapatır. Çağıran, kapıyı `dev_dagitim::dev_admin_etkin_mi` ile doğrulamalıdır.
    pub fn set_dev_admin(&mut self, etkin: bool) {
        self.dev_admin = etkin;
    }

    /// Oyuncunun yönetici olup olmadığını yalnız sunucunun doğruladığı `discord_id` üzerinden denetler.
    /// Web modunda (`discord_id == None`) asla `true` dönmez.
    pub fn is_admin(&self, player_id: &str) -> bool {
        if self.dev_admin {
            return self.players.get(player_id).is_some_and(|p| !p.bot);
        }
        if self.admin_discord_ids.is_empty() {
            return false;
        }
        self.players
            .get(player_id)
            .and_then(|p| p.discord_id.as_deref())
            .is_some_and(|did| is_valid_discord_snowflake(did) && self.admin_discord_ids.contains(did))
    }

    fn is_player_blocked(&self, player_id: &str) -> bool {
        if self.blocked_discord_ids.is_empty() {
            return false;
        }
        self.players
            .get(player_id)
            .and_then(|p| p.discord_id.as_deref())
            .is_some_and(|did| self.blocked_discord_ids.contains(did))
    }

    /// Her WebSocket bağlantısı için benzersiz bağlantı kimliği üretir
    pub fn next_conn_id(&mut self) -> u64 {
        let id = self.next_conn_id;
        self.next_conn_id = self.next_conn_id.wrapping_add(1);
        id
    }

    pub fn is_current_conn(&self, player_id: &str, conn_id: u64) -> bool {
        matches!(
            self.players.get(player_id).and_then(|p| p.conn_id),
            Some(active_id) if active_id == conn_id
        )
    }

    /// Yeni oyuncu için sıralı oyuncu numarası ve kimliği üretir
    fn next_client_id(&mut self) -> (u64, String) {
        let num = self.next_player_num;
        self.next_player_num = self.next_player_num.wrapping_add(1);
        (num, format!("p{num}"))
    }

    fn generate_unique_resume_token(&self) -> String {
        loop {
            let bytes: [u8; 16] = rand::thread_rng().gen();
            let mut token = String::with_capacity(32);
            for b in bytes {
                let _ = write!(&mut token, "{b:02x}");
            }
            if !self.players.values().any(|p| p.resume_token == token) {
                return token;
            }
        }
    }

    fn oldest_away_id(&self) -> Option<String> {
        self.players
            .values()
            .filter_map(|p| {
                let ts = p.disconnected_at?;
                let in_active_game = self.is_in_active_game(&p.id);
                Some((in_active_game, ts, &p.id))
            })
            .min_by(|a, b| {
                a.0.cmp(&b.0)
                    .then_with(|| a.1.cmp(&b.1))
                    .then_with(|| a.2.cmp(b.2))
            })
            .map(|(_, _, id)| id.clone())
    }

    pub fn is_active_okey_participant(&self, player_id: &str) -> bool {
        self.tables.iter().any(|t| {
            t.okey
                .as_ref()
                .map_or(false, |s| !s.oyun.bitti_mi() && s.seat_of(player_id).is_some())
        })
    }

    pub fn is_active_blackjack_participant(&self, player_id: &str) -> bool {
        self.blackjack.seat_of(player_id).is_some()
    }

    pub fn is_in_active_game(&self, player_id: &str) -> bool {
        self.is_active_okey_participant(player_id)
            || self.is_active_blackjack_participant(player_id)
            || self.is_active_tavla_participant(player_id)
    }

    pub fn has_active_okey_game(&self) -> bool {
        self.tables
            .iter()
            .any(|t| t.okey.as_ref().map_or(false, |s| !s.oyun.bitti_mi()))
    }

    pub fn has_active_blackjack_game(&self) -> bool {
        self.blackjack.has_seated_players()
    }

    pub fn is_active_tavla_participant(&self, player_id: &str) -> bool {
        self.tavla.iter().any(|t| {
            t.oturum
                .as_ref()
                .map_or(false, |s| !s.mac_bitti_mi() && s.seat_of(player_id).is_some())
        })
    }

    pub fn has_active_tavla_game(&self) -> bool {
        self.tavla
            .iter()
            .any(|t| t.oturum.as_ref().map_or(false, |s| !s.mac_bitti_mi()))
    }

    pub fn has_active_game(&self) -> bool {
        self.has_active_okey_game()
            || self.has_active_blackjack_game()
            || self.has_active_tavla_game()
    }

    fn tavla_table_of(&self, player_id: &str) -> Option<usize> {
        self.tavla
            .iter()
            .find(|t| {
                t.oturum
                    .as_ref()
                    .map_or(false, |s| s.seat_of(player_id).is_some())
            })
            .map(|t| t.id)
    }

    pub fn has_pending_not_in_instance(&self) -> bool {
        self.discord_not_in_instance_since.is_some() && self.has_active_game()
    }

    /// Discord Activity katılımcı listesini aktif okey masalarıyla karşılaştırır.
    /// Aktif oyunda oturan Discord oyuncusu yalnız arada ≥2 sn (ve en çok onay+10 sn pencere
    /// içinde) olan iki ardışık kontrolde listede yoksa masayı `okey_bozuldu { neden: "ayrildi" }`
    /// ile bozar.
    /// İlk eksik görülüşte oyuncu başına zaman damgası tutulur ve izleyen kontrol gecikmesi döner;
    /// arada listede görünürse sıfırlanır, pencere aşılırsa bu görülüş yeni ilk görülüş sayılır.
    /// Okey dışındaki (salon koltuğu, ayakta, oyunsuz masa) oyunculara dokunmaz.
    #[allow(dead_code)]
    pub fn reconcile_discord_participants(
        &mut self,
        active_discord_ids: &[String],
        now: Instant,
    ) -> ReconcileOutcome {
        self.reconcile_discord_participants_with_confirm(
            active_discord_ids,
            now,
            PARTICIPANT_MISSING_CONFIRM,
        )
    }

    pub fn reconcile_discord_participants_with_confirm(
        &mut self,
        active_discord_ids: &[String],
        now: Instant,
        confirm_after: Duration,
    ) -> ReconcileOutcome {
        // Geçerli katılımcı listesi geldi; oda düzeyindeki 404 beklemesi sıfırlanır.
        self.discord_not_in_instance_since = None;

        let max_window = confirm_after.saturating_add(PARTICIPANT_MISSING_WINDOW_GRACE);
        let mut deliveries = Vec::new();
        let table_count = self.tables.len();
        for masa in 0..table_count {
            let (participant_ids, admin_removed) = {
                let Some(session) = self.tables[masa].okey.as_ref() else {
                    continue;
                };
                if session.oyun.bitti_mi() {
                    continue;
                }
                (session.oyuncu_idleri.clone(), session.admin_kaldirdi)
            };

            let mut confirmed_seat: Option<usize> = None;
            for (seat, pid) in participant_ids.iter().enumerate() {
                if admin_removed[seat] {
                    continue;
                }
                let Some(player) = self.players.get_mut(pid) else {
                    continue;
                };
                let Some(discord_id) = player.discord_id.as_deref() else {
                    continue;
                };
                let still_in_instance = active_discord_ids
                    .iter()
                    .any(|id| id.as_str() == discord_id);
                if still_in_instance {
                    player.discord_missing_since = None;
                } else {
                    match player.discord_missing_since {
                        None => {
                            player.discord_missing_since = Some(now);
                        }
                        Some(first_seen) => {
                            let elapsed = now.saturating_duration_since(first_seen);
                            if elapsed > max_window {
                                player.discord_missing_since = Some(now);
                            } else if elapsed >= confirm_after && confirmed_seat.is_none() {
                                confirmed_seat = Some(seat);
                            }
                        }
                    }
                }
            }

            if let Some(seat) = confirmed_seat {
                deliveries.extend(self.abort_okey_table(masa, "ayrildi", seat, true, now));
            }
        }

        // Blackjack masasında oturan Discord oyuncularını mutabakat et; iki ardışık eksikte koltuktan kaldır.
        let bj_participants: Vec<String> = self
            .blackjack
            .oyuncu_idleri
            .iter()
            .flatten()
            .cloned()
            .collect();
        let mut confirmed_bj_removals: Vec<String> = Vec::new();
        for pid in &bj_participants {
            let Some(player) = self.players.get_mut(pid) else {
                continue;
            };
            let Some(discord_id) = player.discord_id.as_deref() else {
                continue;
            };
            let still_in_instance = active_discord_ids
                .iter()
                .any(|id| id.as_str() == discord_id);
            if still_in_instance {
                player.discord_missing_since = None;
            } else {
                match player.discord_missing_since {
                    None => {
                        player.discord_missing_since = Some(now);
                    }
                    Some(first_seen) => {
                        let elapsed = now.saturating_duration_since(first_seen);
                        if elapsed > max_window {
                            player.discord_missing_since = Some(now);
                        } else if elapsed >= confirm_after {
                            confirmed_bj_removals.push(pid.clone());
                        }
                    }
                }
            }
        }
        for pid in confirmed_bj_removals {
            deliveries.extend(self.remove_player(&pid));
        }

        // Aktif tavla masaları için aynı Discord katılımcı denetimi
        let tavla_count = self.tavla.len();
        for masa in 0..tavla_count {
            let participant_ids = {
                let Some(session) = self.tavla[masa].oturum.as_ref() else {
                    continue;
                };
                if session.mac_bitti_mi() {
                    continue;
                }
                session.oyuncu_idleri.clone()
            };

            let mut confirmed_seat: Option<usize> = None;
            for (seat, pid) in participant_ids.iter().enumerate() {
                let Some(player) = self.players.get_mut(pid) else {
                    continue;
                };
                let Some(discord_id) = player.discord_id.as_deref() else {
                    continue;
                };
                let still_in_instance = active_discord_ids
                    .iter()
                    .any(|id| id.as_str() == discord_id);
                if still_in_instance {
                    player.discord_missing_since = None;
                } else {
                    match player.discord_missing_since {
                        None => {
                            player.discord_missing_since = Some(now);
                        }
                        Some(first_seen) => {
                            let elapsed = now.saturating_duration_since(first_seen);
                            if elapsed > max_window {
                                player.discord_missing_since = Some(now);
                            } else if elapsed >= confirm_after && confirmed_seat.is_none() {
                                confirmed_seat = Some(seat);
                            }
                        }
                    }
                }
            }

            if let Some(seat) = confirmed_seat {
                deliveries.extend(self.abort_tavla_table(masa, "ayrildi", seat, true, now));
            }
        }

        // Hâlâ aktif oyunda ilk eksik beklemesinde olan oyuncu varsa izleyen doğrulamayı planla
        let mut recheck_after: Option<Duration> = None;
        for table in &self.tables {
            let Some(session) = table.okey.as_ref() else {
                continue;
            };
            if session.oyun.bitti_mi() {
                continue;
            }
            for pid in &session.oyuncu_idleri {
                let Some(first_seen) = self.players.get(pid).and_then(|p| p.discord_missing_since)
                else {
                    continue;
                };
                let rem = confirm_after.saturating_sub(now.saturating_duration_since(first_seen));
                recheck_after = Some(match recheck_after {
                    Some(prev) => prev.min(rem),
                    None => rem,
                });
            }
        }
        for pid in self.blackjack.oyuncu_idleri.iter().flatten() {
            let Some(first_seen) = self.players.get(pid).and_then(|p| p.discord_missing_since)
            else {
                continue;
            };
            let rem = confirm_after.saturating_sub(now.saturating_duration_since(first_seen));
            recheck_after = Some(match recheck_after {
                Some(prev) => prev.min(rem),
                None => rem,
            });
        }
        for tmasa in &self.tavla {
            let Some(session) = tmasa.oturum.as_ref() else {
                continue;
            };
            if session.mac_bitti_mi() {
                continue;
            }
            for pid in &session.oyuncu_idleri {
                let Some(first_seen) = self.players.get(pid).and_then(|p| p.discord_missing_since)
                else {
                    continue;
                };
                let rem = confirm_after.saturating_sub(now.saturating_duration_since(first_seen));
                recheck_after = Some(match recheck_after {
                    Some(prev) => prev.min(rem),
                    None => rem,
                });
            }
        }

        ReconcileOutcome {
            deliveries,
            recheck_after,
        }
    }

    /// Discord Activity instance 404 / NotInInstance yanıtını oda düzeyinde iki ardışık
    /// kontrol (arada ≥2 sn, en çok onay+10 sn pencere içinde) kuralıyla işler. Tek 404 tek
    /// başına masaları bozmaz; pencere aşılırsa yeni ilk görülüş sayılır.
    #[allow(dead_code)]
    pub fn reconcile_discord_not_in_instance(&mut self, now: Instant) -> ReconcileOutcome {
        self.reconcile_discord_not_in_instance_with_confirm(now, PARTICIPANT_MISSING_CONFIRM)
    }

    pub fn reconcile_discord_not_in_instance_with_confirm(
        &mut self,
        now: Instant,
        confirm_after: Duration,
    ) -> ReconcileOutcome {
        if !self.has_active_game() {
            self.discord_not_in_instance_since = None;
            return ReconcileOutcome {
                deliveries: Vec::new(),
                recheck_after: None,
            };
        }

        let max_window = confirm_after.saturating_add(PARTICIPANT_MISSING_WINDOW_GRACE);
        match self.discord_not_in_instance_since {
            None => {
                self.discord_not_in_instance_since = Some(now);
                ReconcileOutcome {
                    deliveries: Vec::new(),
                    recheck_after: Some(confirm_after),
                }
            }
            Some(first_seen) => {
                let elapsed = now.saturating_duration_since(first_seen);
                if elapsed > max_window {
                    self.discord_not_in_instance_since = Some(now);
                    return ReconcileOutcome {
                        deliveries: Vec::new(),
                        recheck_after: Some(confirm_after),
                    };
                }
                if elapsed < confirm_after {
                    return ReconcileOutcome {
                        deliveries: Vec::new(),
                        recheck_after: Some(confirm_after - elapsed),
                    };
                }
                self.discord_not_in_instance_since = None;
                let mut deliveries = Vec::new();
                let table_count = self.tables.len();
                for masa in 0..table_count {
                    let trigger_seat = {
                        let Some(session) = self.tables[masa].okey.as_ref() else {
                            continue;
                        };
                        if session.oyun.bitti_mi() {
                            continue;
                        }
                        session
                            .oyuncu_idleri
                            .iter()
                            .enumerate()
                            .find_map(|(seat, pid)| {
                                self.players
                                    .get(pid)?
                                    .discord_id
                                    .as_deref()
                                    .map(|_| seat)
                            })
                    };
                    if let Some(seat) = trigger_seat {
                        deliveries.extend(self.abort_okey_table(masa, "ayrildi", seat, true, now));
                    }
                }
                let bj_discord_pids: Vec<String> = self
                    .blackjack
                    .oyuncu_idleri
                    .iter()
                    .flatten()
                    .filter(|pid| {
                        self.players
                            .get(pid.as_str())
                            .and_then(|p| p.discord_id.as_deref())
                            .is_some()
                    })
                    .cloned()
                    .collect();
                for pid in bj_discord_pids {
                    deliveries.extend(self.remove_player(&pid));
                }
                let tavla_count = self.tavla.len();
                for masa in 0..tavla_count {
                    let trigger_seat = {
                        let Some(session) = self.tavla[masa].oturum.as_ref() else {
                            continue;
                        };
                        if session.mac_bitti_mi() {
                            continue;
                        }
                        session
                            .oyuncu_idleri
                            .iter()
                            .enumerate()
                            .find_map(|(seat, pid)| {
                                self.players
                                    .get(pid)?
                                    .discord_id
                                    .as_deref()
                                    .map(|_| seat)
                            })
                    };
                    if let Some(seat) = trigger_seat {
                        deliveries.extend(self.abort_tavla_table(masa, "ayrildi", seat, true, now));
                    }
                }
                ReconcileOutcome {
                    deliveries,
                    recheck_after: None,
                }
            }
        }
    }

    fn has_real_players(&self) -> bool {
        self.players.values().any(|p| !p.bot)
    }

    fn clear_all_bots(&mut self) {
        let bot_ids: HashSet<String> = self
            .players
            .values()
            .filter(|p| p.bot)
            .map(|p| p.id.clone())
            .collect();
        for pid in &bot_ids {
            self.players.remove(pid);
        }
        let room_empty = self.players.is_empty();
        if bot_ids.is_empty() && !room_empty {
            return;
        }
        for table in &mut self.tables {
            for slot in &mut table.occupants {
                if slot.as_ref().is_some_and(|pid| bot_ids.contains(pid)) {
                    *slot = None;
                }
            }
            if table
                .yanci
                .as_ref()
                .is_some_and(|(_, pid)| bot_ids.contains(pid))
            {
                table.yanci = None;
            }
            if table.okey.as_ref().is_some_and(|s| {
                room_empty || s.oyuncu_idleri.iter().any(|pid| bot_ids.contains(pid))
            }) {
                table.okey = None;
            }
        }
    }

    fn next_unique_bot_name(&self) -> String {
        let mut num = 1usize;
        loop {
            let candidate = format!("Bot {num}");
            if !self.players.values().any(|p| p.name == candidate) {
                return candidate;
            }
            num += 1;
        }
    }

    pub fn is_empty(&self) -> bool {
        !self.has_real_players()
    }

    pub fn has_discord_player(&self, discord_id: &str) -> bool {
        self.players
            .values()
            .any(|p| p.discord_id.as_deref() == Some(discord_id))
    }

    pub fn handle_join(
        &mut self,
        conn_id: u64,
        raw_name: Option<&str>,
        resume_token: Option<&str>,
        discord_id: Option<&str>,
        avatar: Option<&str>,
        tx: mpsc::Sender<String>,
        kick_tx: oneshot::Sender<()>,
        now: Instant,
    ) -> Option<(String, Vec<Delivery>)> {
        // Mevcut bir oturumu devralma:
        // - Discord modunda: devam jetonu yalnızca aynı discord_id ile eşleşirse kabul edilir;
        //   aksi hâlde yok sayılır. Ayrıca aynı odada aynı discord_id tekrar katılırsa
        //   mevcut "replaced" mekanizmasıyla eski bağlantı devredilir.
        // - Web modunda: yalnızca web (discord_id olmayan) oyuncusunun devam jetonu eşleştirilir.
        let matched_id = match discord_id {
            Some(did) => {
                let by_resume = resume_token.and_then(|tok| {
                    self.players
                        .values()
                        .find(|p| p.resume_token == tok && p.discord_id.as_deref() == Some(did))
                        .map(|p| p.id.clone())
                });
                by_resume.or_else(|| {
                    self.players
                        .values()
                        .find(|p| p.discord_id.as_deref() == Some(did))
                        .map(|p| p.id.clone())
                })
            }
            None => resume_token.and_then(|tok| {
                self.players
                    .values()
                    .find(|p| !p.bot && p.resume_token == tok && p.discord_id.is_none())
                    .map(|p| p.id.clone())
            }),
        };

        if let Some(existing_id) = matched_id {
            let (welcome_raw, old_tx, old_kick) = {
                let player = self.players.get_mut(&existing_id)?;
                let old_tx = player.tx.replace(tx.clone());
                let old_kick = player.kick_tx.replace(kick_tx);
                player.conn_id = Some(conn_id);
                player.disconnected_at = None;
                player.last_move_at = now;
                if discord_id.is_some() {
                    player.avatar = avatar.map(str::to_owned);
                    player.discord_missing_since = None;
                }

                let raw = serde_json::to_string(&WelcomeMsg {
                    t: "welcome",
                    id: &player.id,
                    name: &player.name,
                    color: player.color,
                    x: round3(player.x),
                    z: round3(player.z),
                    ry: round3(player.ry),
                    resume: &player.resume_token,
                    resumed: true,
                    avatar: player.avatar.as_deref(),
                })
                .ok();
                (raw, old_tx, old_kick)
            };
            if discord_id.is_some() {
                self.discord_not_in_instance_since = None;
            }

            // Aynı kimlikle önceki aktif bağlantı varsa önce replaced bildir, sonra kapat
            if let Some(prev_tx) = old_tx {
                if let Ok(replaced_raw) = serde_json::to_string(&ReplacedMsg { t: "replaced" }) {
                    let _ = prev_tx.try_send(replaced_raw);
                }
            }
            if let Some(prev_kick) = old_kick {
                let _ = prev_kick.send(());
            }

            let mut deliveries = Vec::with_capacity(3);
            if let Some(raw) = welcome_raw {
                deliveries.push(Delivery {
                    recipients: vec![tx.clone()],
                    payload: raw,
                });
            }
            deliveries.extend(self.build_state_deliveries());
            if let Some(participant_masa) = self.okey_table_of(&existing_id) {
                let mut was_dropped = false;
                let mut is_waiting_next_hand = false;
                if let Some(session) = self.tables[participant_masa].okey.as_mut() {
                    if let Some(seat) = session.seat_of(&existing_id) {
                        if !session.admin_kaldirdi[seat] {
                            session.kopma_zamani[seat] = None;
                            if session.dusmus[seat] {
                                session.dusmus[seat] = false;
                                was_dropped = true;
                            }
                        }
                    }
                    is_waiting_next_hand =
                        session.sonraki_el_bekliyor && !session.oyun.bitti_mi();
                }
                if was_dropped {
                    deliveries.extend(self.build_okey_state_deliveries(participant_masa, now));
                    if is_waiting_next_hand {
                        if let Some(d) =
                            self.build_okey_el_sonu_single(participant_masa, tx.clone())
                        {
                            deliveries.push(d);
                        }
                    }
                } else {
                    deliveries.extend(self.handle_okey_sync(
                        &existing_id,
                        Some(participant_masa),
                        now,
                    ));
                }
            } else if let Some((seat_masa, _)) =
                self.players.get(&existing_id).and_then(|p| p.seat)
            {
                if let Ok(raw) = serde_json::to_string(&OkeyIptalMsg {
                    t: "okey_iptal",
                    masa: seat_masa,
                    neden: "Sen yokken oyun sona erdi.",
                }) {
                    deliveries.push(Delivery {
                        recipients: vec![tx.clone()],
                        payload: raw,
                    });
                }
            } else {
                for masa in 0..self.tables.len() {
                    if let Some(okey_delivery) =
                        self.build_spectator_okey_delivery(masa, tx.clone(), now)
                    {
                        deliveries.push(okey_delivery);
                    } else if let Ok(raw) = serde_json::to_string(&OkeyIptalMsg {
                        t: "okey_iptal",
                        masa,
                        neden: "Sen yokken oyun sona erdi.",
                    }) {
                        deliveries.push(Delivery {
                            recipients: vec![tx.clone()],
                            payload: raw,
                        });
                    }
                }
            }
            if let Some(bj_seat) = self.blackjack.seat_of(&existing_id) {
                let was_dropped = self.blackjack.yeniden_baglandi(bj_seat);
                if was_dropped {
                    deliveries.extend(self.build_blackjack_state_deliveries(now));
                } else if let Some(d) =
                    self.build_blackjack_single_delivery(Some(bj_seat), tx.clone(), now)
                {
                    deliveries.push(d);
                }
            } else if let Some(d) = self.build_blackjack_single_delivery(None, tx.clone(), now) {
                deliveries.push(d);
            }
            // Tavla oturumu devamı ve diğer tavla masalarının izleyici durumu
            let mut resumed_tavla_masa: Option<usize> = None;
            if let Some(tmasa) = self.tavla_table_of(&existing_id) {
                resumed_tavla_masa = Some(tmasa);
                let mut was_dropped = false;
                if let Some(session) = self.tavla[tmasa].oturum.as_mut() {
                    if let Some(seat) = session.seat_of(&existing_id) {
                        session.kopma_zamani[seat] = None;
                        if session.dusmus[seat] {
                            session.dusmus[seat] = false;
                            was_dropped = true;
                        }
                        // Sırası gelen oyuncu döndü: duran süre kalan yerden işlemeye devam eder.
                        if session.sure_guncelle(now) {
                            was_dropped = true;
                        }
                    }
                }
                if was_dropped {
                    deliveries.extend(self.build_tavla_state_deliveries(tmasa, now));
                } else if let Some(d) =
                    self.build_tavla_durum_single(tmasa, Some(&existing_id), tx.clone(), now)
                {
                    deliveries.push(d);
                }
            }
            for tmasa in 0..self.tavla.len() {
                if resumed_tavla_masa == Some(tmasa) {
                    continue;
                }
                if let Some(d) = self.build_tavla_durum_single(tmasa, None, tx.clone(), now) {
                    deliveries.push(d);
                }
            }
            return Some((existing_id, deliveries));
        }

        // Oyuncu sınırı (64) doluysa en eski away oyuncuyu normal silme akışıyla çıkar; yoksa reddet
        let mut deliveries = Vec::with_capacity(3);
        while self.players.len() >= MAX_PLAYERS {
            let Some(oldest_id) = self.oldest_away_id() else {
                return None;
            };
            deliveries.extend(self.remove_player(&oldest_id));
        }

        let (client_num, client_id) = self.next_client_id();
        if self.players.contains_key(&client_id) {
            return None;
        }

        let name = sanitize_name(raw_name, client_num);
        let color = COLOR_PALETTE[self.next_color_idx % COLOR_PALETTE.len()];
        self.next_color_idx = self.next_color_idx.wrapping_add(1);
        let (x, z, ry) = pick_spawn_position();
        let resume = self.generate_unique_resume_token();

        let welcome_raw = serde_json::to_string(&WelcomeMsg {
            t: "welcome",
            id: &client_id,
            name: &name,
            color,
            x,
            z,
            ry,
            resume: &resume,
            resumed: false,
            avatar,
        })
        .ok();

        let player = Player {
            id: client_id.clone(),
            discord_id: discord_id.map(str::to_owned),
            avatar: avatar.map(str::to_owned),
            tx: Some(tx.clone()),
            conn_id: Some(conn_id),
            kick_tx: Some(kick_tx),
            resume_token: resume,
            disconnected_at: None,
            discord_missing_since: None,
            name,
            color,
            x,
            z,
            ry,
            anim: "idle",
            tea_given: 0,
            seat: None,
            salon: None,
            yanci: None,
            blackjack: None,
            tavla_koltuk: None,
            last_move_at: now,
            last_punch_at: None,
            last_tea_at: None,
            knockback_lock_until: None,
            bot: false,
            bot_state: None,
        };
        self.players.insert(client_id.clone(), player);
        if discord_id.is_some() {
            self.discord_not_in_instance_since = None;
        }

        if let Some(raw) = welcome_raw {
            deliveries.push(Delivery {
                recipients: vec![tx.clone()],
                payload: raw,
            });
        }
        deliveries.extend(self.build_state_deliveries());
        for masa in 0..self.tables.len() {
            if let Some(okey_delivery) = self.build_spectator_okey_delivery(masa, tx.clone(), now) {
                deliveries.push(okey_delivery);
            }
        }
        if self.blackjack.has_seated_players() || self.blackjack.is_odeme_beklemede() {
            if let Some(bj_delivery) = self.build_blackjack_single_delivery(None, tx.clone(), now) {
                deliveries.push(bj_delivery);
            }
        }
        for tmasa in 0..self.tavla.len() {
            if let Some(tavla_delivery) = self.build_tavla_durum_single(tmasa, None, tx.clone(), now)
            {
                deliveries.push(tavla_delivery);
            }
        }
        Some((client_id, deliveries))
    }

    pub fn handle_move(
        &mut self,
        player_id: &str,
        x: f64,
        z: f64,
        ry: f64,
        anim: &'static str,
        now: Instant,
    ) {
        let Some(player) = self.players.get_mut(player_id) else {
            return;
        };
        // Oturan oyuncu move mesajıyla yer değiştiremez
        if player.oturuyor_mu() {
            return;
        }
        // Yumruk itmesi hemen ardından gelen eski paketleri kısa süre yok say
        if let Some(until) = player.knockback_lock_until {
            if now < until {
                return;
            }
        }

        // Hız kontrolü: son kabul edilen move'dan bu yana izin verilen en fazla yarıçap
        let dt = now
            .saturating_duration_since(player.last_move_at)
            .as_secs_f64()
            .min(0.25); // uzun beklemeden sonra tek mesajla ışınlanmayı önler
        let max_dist = MAX_SPEED * dt * 1.5 + 0.3;

        let (target_x, target_z) = clamp_map(x, z);
        let dx = target_x - player.x;
        let dz = target_z - player.z;
        let dist = dx.hypot(dz);

        let (mut next_x, next_z) = if dist > max_dist && dist > 0.0 {
            let scale = max_dist / dist;
            (player.x + dx * scale, player.z + dz * scale)
        } else {
            (target_x, target_z)
        };

        // İç duvar tünel koruması: kapı dışında düzlemi geçiyorsa eski tarafa it, z korunur
        if crosses_divider(player.x, player.z, next_x, next_z) {
            let side = if player.x >= DIVIDER_X { 1.0 } else { -1.0 };
            next_x = DIVIDER_X + side * (DIVIDER_HALF_T + PLAYER_RADIUS);
        }

        // Statik kutulara (masa/tezgâh/iç duvar) karşı çarpışmayı çöz ve harita sınırına kırp
        let (resolved_x, resolved_z) = resolve_boxes_and_clamp(&self.tables, next_x, next_z);
        player.x = resolved_x;
        player.z = resolved_z;
        player.ry = ry;
        player.anim = if anim == "sit" { "idle" } else { anim };
        player.last_move_at = now;
    }

    pub fn handle_punch(
        &mut self,
        player_id: &str,
        target_id: &str,
        now: Instant,
    ) -> Option<Delivery> {
        if target_id == player_id {
            return None;
        }

        let (px, pz, pry) = {
            let player = self.players.get(player_id)?;
            if player.oturuyor_mu() {
                return None;
            }
            if let Some(last) = player.last_punch_at {
                if now.duration_since(last) < PUNCH_COOLDOWN {
                    return None;
                }
            }
            (player.x, player.z, player.ry)
        };

        let (tx, tz) = {
            let target = self.players.get(target_id)?;
            if target.oturuyor_mu() || target.disconnected_at.is_some() {
                return None;
            }
            (target.x, target.z)
        };

        let dx = tx - px;
        let dz = tz - pz;
        let dist = dx.hypot(dz);
        if dist > PUNCH_RANGE || crosses_divider(px, pz, tx, tz) {
            return None;
        }

        let (nx, nz) = if dist > 0.001 {
            (dx / dist, dz / dist)
        } else {
            (pry.sin(), pry.cos())
        };

        let (pushed_x, pushed_z) = resolve_punch_push(
            &self.tables,
            tx,
            tz,
            tx + nx * PUNCH_PUSH_DIST,
            tz + nz * PUNCH_PUSH_DIST,
        );

        if let Some(player) = self.players.get_mut(player_id) {
            player.last_punch_at = Some(now);
        }
        if let Some(target) = self.players.get_mut(target_id) {
            target.x = pushed_x;
            target.z = pushed_z;
            target.knockback_lock_until = Some(now + KNOCKBACK_LOCK);
            target.last_move_at = now + KNOCKBACK_LOCK;
        }

        let msg = PunchedMsg {
            t: "punched",
            from: player_id,
            to: target_id,
            x: round3(pushed_x),
            z: round3(pushed_z),
        };
        self.make_broadcast(&msg)
    }

    pub fn handle_ikram(
        &mut self,
        player_id: &str,
        hedef_id: &str,
        tur: &str,
        now: Instant,
    ) -> Option<Delivery> {
        let valid_tur = gecerli_ikram_turu(tur)?;
        if hedef_id == player_id {
            return None;
        }

        // Oturan oyuncu (veya yancı) da ikram edebilir; oturan oyuncuya (veya yancıya) da ikram edilebilir
        let (px, pz, p_table, p_bj, p_tavla) = {
            let player = self.players.get(player_id)?;
            if let Some(last) = player.last_tea_at {
                if now.saturating_duration_since(last) < TEA_COOLDOWN {
                    return None;
                }
            }
            (
                player.x,
                player.z,
                player.seat.or(player.yanci).map(|(m, _)| m),
                player.blackjack.is_some(),
                player.tavla_koltuk.map(|(m, _)| m),
            )
        };

        let (tx, tz, t_table, t_bj, t_tavla) = {
            let target = self.players.get(hedef_id)?;
            if target.disconnected_at.is_some() {
                return None;
            }
            (
                target.x,
                target.z,
                target.seat.or(target.yanci).map(|(m, _)| m),
                target.blackjack.is_some(),
                target.tavla_koltuk.map(|(m, _)| m),
            )
        };

        if crosses_divider(px, pz, tx, tz) {
            return None;
        }

        // İkisi aynı okey, blackjack veya tavla masasında oturuyorsa menzil sınırı yok; aksi hâlde TEA_RANGE
        let same_okey_table = matches!((p_table, t_table), (Some(pm), Some(tm)) if pm == tm);
        let same_bj_table = p_bj && t_bj;
        let same_tavla_table = matches!((p_tavla, t_tavla), (Some(pm), Some(tm)) if pm == tm);
        if !same_okey_table && !same_bj_table && !same_tavla_table {
            let dist = (tx - px).hypot(tz - pz);
            if dist > TEA_RANGE {
                return None;
            }
        }

        if let Some(player) = self.players.get_mut(player_id) {
            player.last_tea_at = Some(now);
            player.tea_given = player.tea_given.saturating_add(1);
        }

        let msg = TeaMsg {
            t: "tea",
            from: player_id,
            to: hedef_id,
            tur: valid_tur,
        };
        self.make_broadcast(&msg)
    }

    #[allow(dead_code)]
    pub fn handle_tea(
        &mut self,
        player_id: &str,
        target_id: &str,
        now: Instant,
    ) -> Option<Delivery> {
        self.handle_ikram(player_id, target_id, "cay", now)
    }

    pub fn handle_sit_deliveries(
        &mut self,
        player_id: &str,
        masa: usize,
        seat_idx: usize,
    ) -> Vec<Delivery> {
        self.handle_sit_deliveries_at(player_id, masa, seat_idx, Instant::now())
    }

    pub fn handle_sit_deliveries_at(
        &mut self,
        player_id: &str,
        masa: usize,
        seat_idx: usize,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some(table) = self.tables.get(masa) else {
            return Vec::new();
        };
        let Some(&seat_def) = table.seats.get(seat_idx) else {
            return Vec::new();
        };
        let is_occupied = table
            .occupants
            .get(seat_idx)
            .map_or(true, Option::is_some);
        let active_session_info = table
            .okey
            .as_ref()
            .filter(|s| !s.oyun.bitti_mi())
            .map(|s| {
                (
                    s.admin_kaldirdi[seat_idx],
                    s.oyuncu_idleri[seat_idx].clone(),
                    s.admin_kaldirilan_discord_id[seat_idx].clone(),
                )
            });

        let (player_name, player_tx, returning_same_id, is_admin_reclaim) = {
            let Some(player) = self.players.get(player_id) else {
                return Vec::new();
            };
            if player.oturuyor_mu() || player.disconnected_at.is_some() {
                return Vec::new();
            }
            if self.is_player_blocked(player_id) {
                return self
                    .make_okey_error(player_id, masa, ERR_TABLE_BLOCKED)
                    .into_iter()
                    .collect();
            }
            if is_occupied {
                return Vec::new();
            }
            let (same_id, reclaim) = if let Some((admin_vacated, expected_pid, expected_did)) =
                active_session_info.as_ref()
            {
                if !*admin_vacated {
                    return Vec::new();
                }
                let by_id = expected_pid == player_id;
                let by_discord = expected_did
                    .as_deref()
                    .is_some_and(|did| player.discord_id.as_deref() == Some(did));
                if !by_id && !by_discord {
                    return Vec::new();
                }
                if !by_id && self.is_active_okey_participant(player_id) {
                    return Vec::new();
                }
                (by_id, true)
            } else {
                if self.is_active_okey_participant(player_id) {
                    return Vec::new();
                }
                (false, false)
            };
            let dist = (seat_def.x - player.x).hypot(seat_def.z - player.z);
            if dist > SIT_RANGE {
                return Vec::new();
            }
            (player.name.clone(), player.tx.clone(), same_id, reclaim)
        };

        if let Some(slot) = self
            .tables
            .get_mut(masa)
            .and_then(|t| t.occupants.get_mut(seat_idx))
        {
            *slot = Some(player_id.to_owned());
        }
        if let Some(player) = self.players.get_mut(player_id) {
            player.seat = Some((masa, seat_idx));
            player.discord_missing_since = None;
            player.x = seat_def.x;
            player.z = seat_def.z;
            player.ry = seat_def.ry;
            player.anim = "sit";
            player.last_move_at = now;
        }

        if is_admin_reclaim {
            let turn_base = self.okey_timing.turn_base;
            let mut is_waiting_next_hand = false;
            if let Some(session) = self.tables[masa].okey.as_mut() {
                if !returning_same_id {
                    session.oyuncu_idleri[seat_idx] = player_id.to_owned();
                    session.oyuncu_adlari[seat_idx] = player_name;
                }
                session.admin_kaldirdi[seat_idx] = false;
                session.admin_kaldirilan_discord_id[seat_idx] = None;
                session.dusmus[seat_idx] = false;
                session.kopma_zamani[seat_idx] = None;
                session.ardisik_zaman_asimi[seat_idx] = 0;
                if !session.sonraki_el_bekliyor
                    && !session.el.bitti_mi()
                    && session.el.sira() == seat_idx
                {
                    let remaining = session.donmus_sira_kalan.take().unwrap_or(turn_base);
                    session.sira_bitis = Some(now + remaining);
                }
                is_waiting_next_hand = session.sonraki_el_bekliyor && !session.oyun.bitti_mi();
            }
            let mut deliveries = self.build_state_deliveries();
            deliveries.extend(self.build_okey_state_deliveries(masa, now));
            if is_waiting_next_hand {
                if let Some(tx) = player_tx {
                    if let Some(d) = self.build_okey_el_sonu_single(masa, tx) {
                        deliveries.push(d);
                    }
                }
            }
            return deliveries;
        }

        self.build_state_deliveries()
    }

    #[cfg(test)]
    pub fn handle_sit(&mut self, player_id: &str, masa: usize, seat_idx: usize) -> Option<Delivery> {
        self.handle_sit_deliveries(player_id, masa, seat_idx)
            .into_iter()
            .next()
    }

    /// Salon oturma yeri: okey mantığı yok; mesafe, doluluk ve okey koltuğu çakışması denetlenir.
    pub fn handle_sit_salon_deliveries(&mut self, player_id: &str, idx: usize) -> Vec<Delivery> {
        let Some(&seat_def) = LOUNGE_SEATS.get(idx) else {
            return Vec::new();
        };
        if self.players.values().any(|p| p.salon == Some(idx)) {
            return Vec::new();
        }
        let Some(player) = self.players.get_mut(player_id) else {
            return Vec::new();
        };
        if player.oturuyor_mu() || player.disconnected_at.is_some() {
            return Vec::new();
        }
        let dist = (seat_def.x - player.x).hypot(seat_def.z - player.z);
        if dist > SIT_RANGE {
            return Vec::new();
        }
        player.salon = Some(idx);
        player.x = seat_def.x;
        player.z = seat_def.z;
        player.ry = seat_def.ry;
        player.anim = "sit";
        self.build_state_deliveries()
    }

    #[cfg(test)]
    pub fn handle_sit_salon(&mut self, player_id: &str, idx: usize) -> Option<Delivery> {
        self.handle_sit_salon_deliveries(player_id, idx)
            .into_iter()
            .next()
    }

    /// Salon yerinden kaldırır (kalkış noktasına); salonda değilse false
    fn release_salon(&mut self, player_id: &str, now: Instant) -> bool {
        let Some(player) = self.players.get_mut(player_id) else {
            return false;
        };
        let Some(seat_def) = player.salon.and_then(|i| LOUNGE_SEATS.get(i).copied()) else {
            return false;
        };
        player.salon = None;
        let (sx, sz) = clamp_map(seat_def.stand_x, seat_def.stand_z);
        player.x = sx;
        player.z = sz;
        player.anim = "idle";
        player.last_move_at = now;
        true
    }

    /// Yancı geçmişi için kalıcı kimlik: Discord kimliği varsa o (yeni pid ile dönüşte aşılamasın),
    /// yoksa oyuncu id'si.
    fn yanci_kimligi(&self, player_id: &str) -> Option<String> {
        let p = self.players.get(player_id)?;
        Some(match p.discord_id.as_deref() {
            Some(did) => format!("d:{did}"),
            None => format!("p:{player_id}"),
        })
    }

    /// Yancı sandalyesine oturma: masa başına en fazla 1 yancı, izlenen koltuk dolu olmalı,
    /// mesafe ve mevcut oturma çakışması denetlenir.
    pub fn handle_yanci_otur(
        &mut self,
        player_id: &str,
        masa: usize,
        koltuk: usize,
        now: Instant,
    ) -> Vec<Delivery> {
        // Aktif bir okey elinde koltuğu olan (ör. admin tarafından kaldırılıp eli korunan) oyuncu
        // yancı olamaz: başka oyuncunun elini görüp kendi koltuğuna dönmesi hile olur.
        if self.is_active_okey_participant(player_id) {
            return Vec::new();
        }
        let seat_def = {
            let Some(table) = self.tables.get(masa) else {
                return Vec::new();
            };
            if table.yanci.is_some() {
                return Vec::new();
            }
            if table.okey.as_ref().map_or(false, |s| s.oyun.bitti_mi()) {
                return Vec::new();
            }
            if !matches!(table.occupants.get(koltuk), Some(Some(_))) {
                return Vec::new();
            }
            let Some(&def) = table.yanci_seats.get(koltuk) else {
                return Vec::new();
            };
            def
        };

        {
            let Some(player) = self.players.get(player_id) else {
                return Vec::new();
            };
            if player.oturuyor_mu() || player.disconnected_at.is_some() {
                return Vec::new();
            }
            if self.is_player_blocked(player_id) {
                return self
                    .make_okey_error(player_id, masa, ERR_TABLE_BLOCKED)
                    .into_iter()
                    .collect();
            }
        }

        let player_tx = {
            let Some(player) = self.players.get_mut(player_id) else {
                return Vec::new();
            };
            if player.oturuyor_mu() || player.disconnected_at.is_some() {
                return Vec::new();
            }
            let dist = (seat_def.x - player.x).hypot(seat_def.z - player.z);
            if dist > SIT_RANGE {
                return Vec::new();
            }
            player.yanci = Some((masa, koltuk));
            player.x = seat_def.x;
            player.z = seat_def.z;
            player.ry = seat_def.ry;
            player.anim = "sit";
            player.tx.clone()
        };

        self.tables[masa].yanci = Some((koltuk, player_id.to_owned()));
        // Rakip elini görmüş kimliği oyun boyunca hatırla (admin oturtma hilesini önler).
        if let Some(kimlik) = self.yanci_kimligi(player_id) {
            self.tables[masa].yanci_olmuslar.insert(kimlik);
        }

        let mut deliveries = Vec::with_capacity(4);
        deliveries.extend(self.build_state_deliveries());
        if let Some(tx) = player_tx {
            if let Some(session) = self.tables[masa].okey.as_ref() {
                let defter = session.build_defter();
                let sunucu_ms = current_unix_ms();
                if let Some(d) = Self::build_yanci_okey_delivery(
                    masa,
                    session,
                    koltuk,
                    &defter,
                    now,
                    sunucu_ms,
                    tx.clone(),
                ) {
                    deliveries.push(d);
                }
                if session.sonraki_el_bekliyor && !session.oyun.bitti_mi() {
                    if let Some(d) = self.build_okey_el_sonu_single(masa, tx) {
                        deliveries.push(d);
                    }
                }
            }
        }
        deliveries
    }

    /// Yancı sandalyesinden kaldırır; yancı değilse None
    fn release_yanci(
        &mut self,
        player_id: &str,
        now: Instant,
    ) -> Option<(usize, Option<mpsc::Sender<String>>)> {
        let (masa, koltuk, tx) = {
            let player = self.players.get(player_id)?;
            let (masa, koltuk) = player.yanci?;
            (masa, koltuk, player.tx.clone())
        };
        let seat_def = self
            .tables
            .get(masa)
            .and_then(|t| t.yanci_seats.get(koltuk).copied())?;
        if let Some(table) = self.tables.get_mut(masa) {
            if matches!(table.yanci.as_ref(), Some((_, pid)) if pid == player_id) {
                table.yanci = None;
            }
        }
        if let Some(player) = self.players.get_mut(player_id) {
            player.yanci = None;
            let (sx, sz) = clamp_map(seat_def.stand_x, seat_def.stand_z);
            player.x = sx;
            player.z = sz;
            player.anim = "idle";
            player.last_move_at = now;
        }
        Some((masa, tx))
    }

    /// Masadaki yancıyı (isteğe bağlı yalnız belirli bir izlenen koltuğunkini) ayağa kaldırır.
    fn stand_table_yanci(
        &mut self,
        masa: usize,
        only_watched_seat: Option<usize>,
        now: Instant,
    ) -> Option<mpsc::Sender<String>> {
        let (koltuk, yanci_pid) = {
            let table = self.tables.get_mut(masa)?;
            let should_stand = match (&table.yanci, only_watched_seat) {
                (Some((watched, _)), Some(target)) => *watched == target,
                (Some(_), None) => true,
                (None, _) => false,
            };
            if !should_stand {
                return None;
            }
            table.yanci.take()?
        };
        let seat_def = self.tables[masa].yanci_seats[koltuk];
        let player = self.players.get_mut(&yanci_pid)?;
        if player.yanci == Some((masa, koltuk)) {
            player.yanci = None;
            let (sx, sz) = clamp_map(seat_def.stand_x, seat_def.stand_z);
            player.x = sx;
            player.z = sz;
            player.anim = "idle";
            player.last_move_at = now;
        }
        player.tx.clone()
    }

    fn is_active_okey_participant_at(&self, player_id: &str, masa: usize) -> bool {
        self.tables
            .get(masa)
            .and_then(|t| t.okey.as_ref())
            .map_or(false, |s| !s.oyun.bitti_mi() && s.seat_of(player_id).is_some())
    }

    /// İzlenen oyuncunun yanındaki yancıyı kaldırması.
    /// Yalnız izlenen koltuktaki oyuncudan kabul edilir; yancı kalkıp izleyici teslimatı alır.
    pub fn handle_yanci_kaldir(&mut self, player_id: &str, now: Instant) -> Vec<Delivery> {
        let Some((masa, seat_idx)) = self.players.get(player_id).and_then(|p| p.seat) else {
            return Vec::new();
        };
        let is_watched_by_yanci = matches!(
            self.tables.get(masa).and_then(|t| t.yanci.as_ref()),
            Some((watched, _)) if *watched == seat_idx
        );
        if !is_watched_by_yanci {
            return Vec::new();
        }
        let yanci_tx = self.stand_table_yanci(masa, Some(seat_idx), now);
        let mut deliveries = Vec::with_capacity(2 + self.tables.len());
        deliveries.extend(self.build_state_deliveries());
        if let Some(tx) = yanci_tx {
            for m in 0..self.tables.len() {
                if let Some(d) = self.build_spectator_okey_delivery(m, tx.clone(), now) {
                    deliveries.push(d);
                }
            }
        }
        deliveries
    }

    pub fn handle_stand(&mut self, player_id: &str, now: Instant) -> Vec<Delivery> {
        if self.release_salon(player_id, now) {
            return self.build_state_deliveries();
        }
        if self
            .players
            .get(player_id)
            .is_some_and(|p| p.tavla_koltuk.is_some())
        {
            return self.handle_tavla_kalk(player_id, now);
        }
        if let Some((_, yanci_tx)) = self.release_yanci(player_id, now) {
            let mut deliveries = Vec::with_capacity(2 + self.tables.len());
            deliveries.extend(self.build_state_deliveries());
            if let Some(tx) = yanci_tx {
                for m in 0..self.tables.len() {
                    if let Some(d) = self.build_spectator_okey_delivery(m, tx.clone(), now) {
                        deliveries.push(d);
                    }
                }
            }
            return deliveries;
        }
        if self.release_blackjack(player_id, now) {
            let mut deliveries = self.build_state_deliveries();
            deliveries.extend(self.build_blackjack_state_deliveries(now));
            return deliveries;
        }
        let Some((masa, seat_idx, player_name, player_tx)) = self
            .players
            .get(player_id)
            .and_then(|p| p.seat.map(|(m, s)| (m, s, p.name.clone(), p.tx.clone())))
        else {
            return Vec::new();
        };
        let Some(seat_def) = self
            .tables
            .get(masa)
            .and_then(|t| t.seats.get(seat_idx).copied())
        else {
            return Vec::new();
        };
        self.release_seat(player_id, masa, seat_idx);

        if let Some(player) = self.players.get_mut(player_id) {
            player.seat = None;
            player.discord_missing_since = None;
            let (sx, sz) = clamp_map(seat_def.stand_x, seat_def.stand_z);
            player.x = sx;
            player.z = sz;
            player.anim = "idle";
            player.last_move_at = now;
        }

        // İzlenen oyuncu kalkarsa veya aktif oyun iptal olacaksa yancı da otomatik kalkar
        let will_cancel = self.is_active_okey_participant_at(player_id, masa);
        let stood_yanci_tx = self.stand_table_yanci(
            masa,
            if will_cancel { None } else { Some(seat_idx) },
            now,
        );

        let mut deliveries = Vec::with_capacity(3 + self.tables.len() * 2);
        deliveries.extend(self.build_state_deliveries());
        if let Some(d) = self.cancel_okey_if_participant(player_id, &player_name) {
            deliveries.push(d);
        }
        // Ayakta olan oyuncuya diğer masalardaki aktif oyunların izleyici görünümünü gönder
        if let Some(tx) = player_tx {
            for other_masa in 0..self.tables.len() {
                if other_masa == masa {
                    continue;
                }
                if let Some(d) = self.build_spectator_okey_delivery(other_masa, tx.clone(), now) {
                    deliveries.push(d);
                }
            }
        }
        if let Some(ytx) = stood_yanci_tx {
            for other_masa in 0..self.tables.len() {
                if let Some(d) = self.build_spectator_okey_delivery(other_masa, ytx.clone(), now) {
                    deliveries.push(d);
                }
            }
        }
        deliveries
    }

    pub fn mark_disconnected(
        &mut self,
        player_id: &str,
        conn_id: u64,
        now: Instant,
    ) -> Vec<Delivery> {
        {
            let Some(player) = self.players.get_mut(player_id) else {
                return Vec::new();
            };
            if player.conn_id != Some(conn_id) {
                return Vec::new();
            }
            player.conn_id = None;
            player.tx = None;
            player.kick_tx = None;
            player.disconnected_at = Some(now);
        }
        // Salon ve yancı yerleri kopmada hemen boşalır (okey katılımcısı değil, devam beklemeye gerek yok)
        self.release_salon(player_id, now);
        self.release_yanci(player_id, now);

        if let Some(masa) = self.okey_table_of(player_id) {
            if let Some(session) = self.tables[masa].okey.as_mut() {
                if !session.oyun.bitti_mi() {
                    if let Some(seat) = session.seat_of(player_id) {
                        if !session.admin_kaldirdi[seat] {
                            session.kopma_zamani[seat] = Some(now);
                        }
                    }
                }
            }
        }
        // Blackjack koltuğu kopmada korunur (15/30 sn penceresi); sırası gelmişse otomatik "dur".
        let mut bj_changed = false;
        if let Some(bj_seat) = self.blackjack.seat_of(player_id) {
            let mut rng = rand::thread_rng();
            bj_changed = self.blackjack.kopma_isaretle(bj_seat, &mut rng, now);
        }
        let mut tavla_sure_durdu: Option<usize> = None;
        if let Some(tmasa) = self.tavla_table_of(player_id) {
            if let Some(session) = self.tavla[tmasa].oturum.as_mut() {
                if !session.mac_bitti_mi() {
                    if let Some(seat) = session.seat_of(player_id) {
                        session.kopma_zamani[seat] = Some(now);
                        // Sırası gelen oyuncu koptuysa hamle süresi durur (rakibin kopması etkilemez).
                        if session.sure_guncelle(now) {
                            tavla_sure_durdu = Some(tmasa);
                        }
                    }
                }
            }
        }

        let mut deliveries = Vec::new();
        while self
            .players
            .values()
            .filter(|p| p.disconnected_at.is_some())
            .count()
            > MAX_AWAY
        {
            let Some(oldest_id) = self.oldest_away_id() else {
                break;
            };
            deliveries.extend(self.remove_player(&oldest_id));
        }

        deliveries.extend(self.build_state_deliveries());
        if bj_changed {
            deliveries.extend(self.build_blackjack_state_deliveries(now));
        }
        if let Some(tmasa) = tavla_sure_durdu {
            deliveries.extend(self.build_tavla_state_deliveries(tmasa, now));
        }
        deliveries
    }

    pub fn expire_disconnected(&mut self, now: Instant) -> Vec<Delivery> {
        // Aktif okey/blackjack/tavla masasındaki oyuncuların kopma/düşme süresi 15+30 kuralıyla ilgili tick'te yönetilir.
        let expired_ids: Vec<String> = self
            .players
            .values()
            .filter_map(|p| {
                let disc_at = p.disconnected_at?;
                if self.is_in_active_game(&p.id) {
                    return None;
                }
                (now.saturating_duration_since(disc_at) >= RESUME_GRACE).then(|| p.id.clone())
            })
            .collect();
        if expired_ids.is_empty() {
            return Vec::new();
        }

        let mut deliveries = Vec::new();
        for id in expired_ids {
            deliveries.extend(self.remove_player(&id));
        }
        deliveries
    }

    /// Oyuncu hâlâ bağlıysa (`conn_id` var) önce mevcut kick yoluyla soketini kapatır.
    fn kick_player_socket(&mut self, player_id: &str, mesaj: &str) {
        let Some(player) = self.players.get_mut(player_id) else {
            return;
        };
        if player.conn_id.is_none() {
            return;
        }
        player.conn_id = None;
        let tx = player.tx.take();
        let kick_tx = player.kick_tx.take();
        if let Some(tx) = tx {
            if let Ok(raw) = serde_json::to_string(&JoinHataMsg {
                t: "join_hata",
                mesaj,
                kalici: true,
            }) {
                let _ = tx.try_send(raw);
            }
        }
        if let Some(kick_tx) = kick_tx {
            let _ = kick_tx.send(());
        }
    }

    pub fn remove_player(&mut self, player_id: &str) -> Vec<Delivery> {
        self.kick_player_socket(player_id, KICK_ERR_DISCORD_LEFT);
        let Some(removed) = self.players.remove(player_id) else {
            return Vec::new();
        };
        if let Some((masa, seat_idx)) = removed.seat {
            self.release_seat(player_id, masa, seat_idx);
        }
        if let Some((ym, _)) = removed.yanci {
            if let Some(table) = self.tables.get_mut(ym) {
                if matches!(table.yanci.as_ref(), Some((_, pid)) if pid == player_id) {
                    table.yanci = None;
                }
            }
        }
        let mut tavla_bozuldu_info: Option<(usize, &'static str)> = None;
        if let Some((tmasa, tseat)) = removed.tavla_koltuk {
            if let Some(t) = self.tavla.get_mut(tmasa) {
                if t.koltuklar
                    .get(tseat)
                    .is_some_and(|slot| slot.as_deref() == Some(player_id))
                {
                    t.koltuklar[tseat] = None;
                }
                if t.oturum
                    .as_ref()
                    .is_some_and(|s| s.seat_of(player_id).is_some())
                {
                    let was_active = t
                        .oturum
                        .as_ref()
                        .is_some_and(|s| !s.mac_bitti_mi());
                    t.oturum = None;
                    tavla_bozuldu_info = Some((tmasa, if was_active { "ayrildi" } else { "dagildi" }));
                }
            }
        }
        let tavla_bozuldu_delivery = tavla_bozuldu_info.and_then(|(tmasa, neden)| {
            let msg = TavlaBozulduMsg {
                t: "tavla_bozuldu",
                masa: tmasa,
                neden,
                oyuncu_adi: &removed.name,
            };
            self.make_broadcast(&msg)
        });
        let now = Instant::now();
        let bj_removed = if removed.blackjack.is_some() || self.blackjack.seat_of(player_id).is_some() {
            let mut rng = rand::thread_rng();
            self.blackjack.kalk_oyuncu(player_id, &mut rng, now).is_some()
        } else {
            false
        };
        self.blackjack.oyuncu_ayrildi(player_id);
        let mut yanci_stood = false;
        let mut stood_yanci_tx: Option<mpsc::Sender<String>> = None;
        if let Some((masa, seat_idx)) = removed.seat {
            let will_cancel = self.is_active_okey_participant_at(player_id, masa);
            let target_seat = if will_cancel { None } else { Some(seat_idx) };
            let had_matching_yanci = self.tables.get(masa).map_or(false, |t| {
                match (&t.yanci, target_seat) {
                    (Some((watched, _)), Some(target)) => *watched == target,
                    (Some(_), None) => true,
                    (None, _) => false,
                }
            });
            if had_matching_yanci {
                yanci_stood = true;
                stood_yanci_tx = self.stand_table_yanci(masa, target_seat, now);
            }
        }

        let mut deliveries = Vec::with_capacity(3 + self.tables.len());
        let msg = LeftMsg {
            t: "left",
            id: player_id,
        };
        if let Some(d) = self.make_broadcast(&msg) {
            deliveries.push(d);
        }
        if yanci_stood {
            deliveries.extend(self.build_state_deliveries());
        }
        if let Some(d) = self.cancel_okey_if_participant(player_id, &removed.name) {
            deliveries.push(d);
        }
        if bj_removed {
            deliveries.extend(self.build_blackjack_state_deliveries(now));
        }
        if let Some(d) = tavla_bozuldu_delivery {
            deliveries.push(d);
        }
        if let Some(ytx) = stood_yanci_tx {
            for other_masa in 0..self.tables.len() {
                if let Some(d) = self.build_spectator_okey_delivery(other_masa, ytx.clone(), now) {
                    deliveries.push(d);
                }
            }
        }
        if !self.has_real_players() {
            self.clear_all_bots();
        }
        deliveries
    }

    pub fn player_table(&self, player_id: &str) -> Option<usize> {
        self.okey_table_of(player_id).or_else(|| {
            self.players
                .get(player_id)
                .and_then(|p| p.seat.or(p.yanci))
                .map(|(m, _)| m)
        })
    }

    fn okey_table_of(&self, player_id: &str) -> Option<usize> {
        self.tables
            .iter()
            .find(|t| {
                t.okey
                    .as_ref()
                    .map_or(false, |s| s.seat_of(player_id).is_some())
            })
            .map(|t| t.id)
    }

    pub fn handle_okey_start(
        &mut self,
        player_id: &str,
        masa: usize,
        takimli: bool,
        now: Instant,
    ) -> Vec<Delivery> {
        if masa >= self.tables.len() {
            return Vec::new();
        }
        let Some(player) = self.players.get(player_id) else {
            return Vec::new();
        };
        if player.bot {
            return Vec::new();
        }
        let Some((starter_masa, starter_seat)) = player.seat else {
            return self
                .make_okey_error(
                    player_id,
                    masa,
                    "Oyunu başlatmak için 1. sandalyeye oturmalısın.",
                )
                .into_iter()
                .collect();
        };
        if starter_masa != masa || starter_seat != 0 {
            return self
                .make_okey_error(
                    player_id,
                    masa,
                    "Oyunu yalnızca 1. sandalyedeki oyuncu başlatabilir.",
                )
                .into_iter()
                .collect();
        }
        self.start_okey_table_inner(Some(player_id), masa, takimli, now)
    }

    fn start_okey_table_inner(
        &mut self,
        starter_id: Option<&str>,
        masa: usize,
        takimli: bool,
        now: Instant,
    ) -> Vec<Delivery> {
        if masa >= self.tables.len() {
            return Vec::new();
        }
        if let Some(session) = self.tables[masa].okey.as_ref() {
            if !session.oyun.bitti_mi() {
                return starter_id
                    .and_then(|pid| self.make_okey_error(pid, masa, "Oyun zaten devam ediyor."))
                    .into_iter()
                    .collect();
            }
        }

        let mut oyuncu_idleri_vec = Vec::with_capacity(OYUNCU_SAYISI);
        let mut oyuncu_adlari_vec = Vec::with_capacity(OYUNCU_SAYISI);
        for (seat_idx, seat_slot) in self.tables[masa].occupants.iter().enumerate() {
            let Some(pid) = seat_slot.as_ref() else {
                return starter_id
                    .and_then(|spid| {
                        self.make_okey_error(
                            spid,
                            masa,
                            "Oyunu başlatmak için 4 sandalye de dolu olmalıdır.",
                        )
                    })
                    .into_iter()
                    .collect();
            };
            let Some(p) = self.players.get(pid) else {
                return starter_id
                    .and_then(|spid| {
                        self.make_okey_error(spid, masa, "Masadaki bir oyuncu bulunamadı.")
                    })
                    .into_iter()
                    .collect();
            };
            if seat_idx == 0 && p.bot {
                return starter_id
                    .and_then(|spid| {
                        self.make_okey_error(
                            spid,
                            masa,
                            "Oyunu başlatmak için 1. sandalyede gerçek bir oyuncu oturmalıdır.",
                        )
                    })
                    .into_iter()
                    .collect();
            }
            oyuncu_idleri_vec.push(p.id.clone());
            oyuncu_adlari_vec.push(p.name.clone());
        }

        let Ok(oyuncu_idleri): Result<[String; OYUNCU_SAYISI], _> = oyuncu_idleri_vec.try_into()
        else {
            return Vec::new();
        };
        let Ok(oyuncu_adlari): Result<[String; OYUNCU_SAYISI], _> = oyuncu_adlari_vec.try_into()
        else {
            return Vec::new();
        };

        let mut rng = rand::thread_rng();
        let ayarlar = OyunAyarlari {
            el_sayisi: VARSAYILAN_EL_SAYISI,
            takimli,
        };
        let oyun_res = if self.dev_dagitim {
            crate::dev_dagitim::oyun_baslat(&mut rng, ayarlar)
        } else {
            Oyun::ayarlarla(&mut rng, ayarlar)
        };
        let Ok(oyun) = oyun_res else {
            return Vec::new();
        };
        let Some(el) = oyun.aktif_el().cloned() else {
            return Vec::new();
        };

        let mut kopma_zamani = [None; OYUNCU_SAYISI];
        for (seat_idx, pid) in oyuncu_idleri.iter().enumerate() {
            if let Some(p) = self.players.get_mut(pid) {
                p.discord_missing_since = None;
                if p.disconnected_at.is_some() {
                    kopma_zamani[seat_idx] = Some(now);
                }
                if p.bot {
                    p.bot_state = Some(BotState::new());
                }
            }
        }
        if !self.has_active_game() {
            self.discord_not_in_instance_since = None;
        }

        // Yeni oyun: yancı geçmişi sıfırlanır; şu an izleyen varsa kaydedilir.
        let mevcut_yanci = self.tables[masa]
            .yanci
            .as_ref()
            .and_then(|(_, pid)| self.yanci_kimligi(pid));
        self.tables[masa].yanci_olmuslar = mevcut_yanci.into_iter().collect();
        self.tables[masa].okey = Some(OkeySession {
            el_no: 1,
            oyun,
            el,
            oyuncu_idleri,
            oyuncu_adlari,
            sonraki_el_bekliyor: false,
            hazir: [false; OYUNCU_SAYISI],
            sira_bitis: Some(now + self.okey_timing.turn_base),
            ardisik_zaman_asimi: [0; OYUNCU_SAYISI],
            dusmus: [false; OYUNCU_SAYISI],
            kopma_zamani,
            admin_kaldirdi: [false; OYUNCU_SAYISI],
            admin_kaldirilan_discord_id: std::array::from_fn(|_| None),
            donmus_sira_kalan: None,
            kapali_taslar: std::array::from_fn(|_| BTreeSet::new()),
            istaka_dizilimleri: std::array::from_fn(|_| None),
        });

        self.build_okey_state_deliveries(masa, now)
    }

    pub fn handle_okey_hamle(
        &mut self,
        player_id: &str,
        hamle: Hamle,
        now: Instant,
    ) -> Vec<Delivery> {
        self.handle_okey_hamle_checked(player_id, hamle, now).1
    }

    fn handle_okey_hamle_checked(
        &mut self,
        player_id: &str,
        hamle: Hamle,
        now: Instant,
    ) -> (bool, Vec<Delivery>) {
        let Some(masa) = self.okey_table_of(player_id) else {
            let (err_masa, is_yanci) = self
                .players
                .get(player_id)
                .map(|p| (p.seat.or(p.yanci).map(|(m, _)| m).unwrap_or(0), p.yanci.is_some()))
                .unwrap_or((0, false));
            let msg = if is_yanci {
                "Yancı olarak hamle yapamazsın."
            } else if self
                .tables
                .get(err_masa)
                .and_then(|t| t.okey.as_ref())
                .is_some()
            {
                "Bu oyunda oturmuyorsun."
            } else {
                "Aktif bir 101 Okey oyunu yok."
            };
            return (
                false,
                self.make_okey_error(player_id, err_masa, msg)
                    .into_iter()
                    .collect(),
            );
        };

        let timing = self.okey_timing;
        let mut hand_ended = false;
        let mut game_finished = false;
        let apply_res: Result<(), String> = (|| {
            let session = self
                .tables
                .get_mut(masa)
                .and_then(|t| t.okey.as_mut())
                .ok_or_else(|| "Aktif bir 101 Okey oyunu yok.".to_owned())?;
            let seat = session
                .seat_of(player_id)
                .ok_or_else(|| "Bu oyunda oturmuyorsun.".to_owned())?;
            if session.admin_kaldirdi[seat] {
                return Err("Yönetici tarafından kaldırıldın; tekrar oturmalısın.".to_owned());
            }
            if session.oyun.bitti_mi() {
                return Err("Oyun tamamlandı.".to_owned());
            }
            if session.sonraki_el_bekliyor || session.el.bitti_mi() {
                return Err("Yeni el için oyuncuların hazır olması bekleniyor.".to_owned());
            }
            let prev_sira = session.el.sira();
            // Okey taşının üstüne bırakılan taş okeyin yerine geçemiyorsa (ör. seri ucuna uzatma)
            // istemcinin isabet kutusu normal işlemeyi gölgelemesin: aynı taş Isle olarak denenir.
            let ilk = session.oyun.hamle_uygula(seat, hamle.clone());
            // Gerçekten uygulanan hamle (geri düşüş olduysa Isle): bonus ve el sonu tekrarı bunu kullanır
            let mut hamle = hamle;
            let sonuc = match (&hamle, ilk) {
                (Hamle::OkeyAl { masa_dizi, tas }, Err(okey_kural::KuralHatasi::IslemeBasarisiz)) => {
                    let yedek = Hamle::Isle {
                        masa_dizi: *masa_dizi,
                        tas: *tas,
                    };
                    let r = session.oyun.hamle_uygula(seat, yedek.clone());
                    if r.is_ok() {
                        hamle = yedek;
                    }
                    r
                }
                (_, r) => r,
            };
            let olaylar = sonuc.map_err(|err| err.to_string())?;

            // Oyuncu kendi bir hamlesini yaptı: ardışık zaman aşımı sayacı sıfırlanır.
            session.ardisik_zaman_asimi[seat] = 0;

            // Oyun::hamle_uygula el bittiğinde aktif_el'i alıp puanı kaydeder; istemciye
            // bitiş anının görünümünü gösterebilmek için session.el'i birebir güncel tutarız.
            if let Some(aktif) = session.oyun.aktif_el() {
                session.el = aktif.clone();
                if session.el.sira() != prev_sira {
                    let next_sira = session.el.sira();
                    if session.admin_kaldirdi[next_sira] {
                        session.sira_bitis = None;
                        session.donmus_sira_kalan = Some(timing.turn_base);
                    } else {
                        session.sira_bitis = Some(now + timing.turn_base);
                        session.donmus_sira_kalan = None;
                    }
                } else {
                    let bonus = hamle_sure_bonusu(&hamle, &olaylar, timing);
                    if !bonus.is_zero() {
                        let base = session
                            .sira_bitis
                            .unwrap_or_else(|| now + timing.turn_base);
                        session.sira_bitis = Some(base + bonus);
                    }
                }
            } else {
                let _ = session.el.uygula(seat, hamle);
                session.sira_bitis = None;
                session.donmus_sira_kalan = None;
                session.hazir = [false; OYUNCU_SAYISI];
                hand_ended = true;
                if session.oyun.bitti_mi() {
                    session.sonraki_el_bekliyor = false;
                    game_finished = true;
                } else {
                    session.sonraki_el_bekliyor = true;
                }
            }
            session.kapali_taslari_temizle();
            session.istaka_dizilimlerini_temizle();
            Ok(())
        })();

        if let Err(msg) = apply_res {
            return (
                false,
                self.make_okey_error(player_id, masa, &msg)
                    .into_iter()
                    .collect(),
            );
        }

        (
            true,
            self.build_okey_post_move_deliveries(masa, hand_ended, game_finished, now),
        )
    }

    /// Oyuncunun kendi ıstakasındaki bir taşı ters çevirmesi / geri çevirmesi (yüzü kapalı).
    /// Yalnız o oyuncunun elindeki taş için kabul edilir; kural etkisi yoktur.
    /// Kapalı taş durumu yalnız çeviren oyuncuya (onay) ve o oyuncuyu izleyen yancıya gider.
    pub fn handle_tas_cevir(
        &mut self,
        player_id: &str,
        requested_masa: Option<usize>,
        tas: TasId,
        kapali: bool,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some(masa) = self.okey_table_of(player_id) else {
            return Vec::new();
        };
        if let Some(req) = requested_masa {
            if req != masa {
                return Vec::new();
            }
        }
        let seat = {
            let Some(session) = self.tables.get_mut(masa).and_then(|t| t.okey.as_mut()) else {
                return Vec::new();
            };
            if session.oyun.bitti_mi() || session.el.bitti_mi() {
                return Vec::new();
            }
            let Some(seat) = session.seat_of(player_id) else {
                return Vec::new();
            };
            if session.admin_kaldirdi[seat] {
                return Vec::new();
            }
            if !session.el.eller()[seat].iter().any(|ft| ft.id == tas) {
                return Vec::new();
            }
            let changed = if kapali {
                session.kapali_taslar[seat].insert(tas)
            } else {
                session.kapali_taslar[seat].remove(&tas)
            };
            if !changed {
                return Vec::new();
            }
            seat
        };

        let Some(session) = self.tables[masa].okey.as_ref() else {
            return Vec::new();
        };
        let defter = session.build_defter();
        let sunucu_ms = current_unix_ms();
        let mut deliveries = Vec::with_capacity(2);

        if let Some(player_tx) = self
            .players
            .get(player_id)
            .and_then(|p| p.tx.as_ref().cloned())
        {
            if let Some(d) = Self::build_player_okey_delivery(
                masa,
                session,
                seat,
                &defter,
                now,
                sunucu_ms,
                player_tx,
            ) {
                deliveries.push(d);
            }
        }

        if let Some((izlenen, ref yanci_pid)) = self.tables[masa].yanci {
            if izlenen == seat {
                if let Some(yanci_tx) = self
                    .players
                    .get(yanci_pid)
                    .and_then(|p| p.tx.as_ref().cloned())
                {
                    if let Some(d) = Self::build_yanci_okey_delivery(
                        masa,
                        session,
                        izlenen,
                        &defter,
                        now,
                        sunucu_ms,
                        yanci_tx,
                    ) {
                        deliveries.push(d);
                    }
                }
            }
        }

        deliveries
    }

    /// Oyuncunun kendi ıstaka yuva dizilimini saklar; değiştiyse yalnız o koltuğun yancısına iletir.
    /// Yalnız o masada aktif oyunda oturan oyuncu gönderebilir (admin-kaldırmış/yancı/izleyici değil).
    /// Her kimlik oyuncunun güncel elinde ve benzersiz olmalıdır; geçersiz/değişmemiş istek yok sayılır.
    pub fn handle_istaka_dizilim(
        &mut self,
        player_id: &str,
        requested_masa: Option<usize>,
        yuvalar: Vec<Option<TasId>>,
        now: Instant,
    ) -> Vec<Delivery> {
        if yuvalar.len() > ISTAKA_YUVA_SAYISI {
            return Vec::new();
        }
        let Some(masa) = self.okey_table_of(player_id) else {
            return Vec::new();
        };
        if let Some(req) = requested_masa {
            if req != masa {
                return Vec::new();
            }
        }
        let seated_at = self.players.get(player_id).and_then(|p| p.seat);
        let seat = {
            let Some(session) = self.tables.get_mut(masa).and_then(|t| t.okey.as_mut()) else {
                return Vec::new();
            };
            if session.oyun.bitti_mi() || session.el.bitti_mi() || session.sonraki_el_bekliyor {
                return Vec::new();
            }
            let Some(seat) = session.seat_of(player_id) else {
                return Vec::new();
            };
            if session.admin_kaldirdi[seat] || seated_at != Some((masa, seat)) {
                return Vec::new();
            }
            let el_taslari = &session.el.eller()[seat];
            let mut seen = [false; 256];
            for slot in &yuvalar {
                if let Some(tas_id) = *slot {
                    let idx = tas_id.0 as usize;
                    if seen[idx] || !el_taslari.iter().any(|ft| ft.id == tas_id) {
                        return Vec::new();
                    }
                    seen[idx] = true;
                }
            }
            if session.istaka_dizilimleri[seat].as_ref() == Some(&yuvalar) {
                return Vec::new();
            }
            session.istaka_dizilimleri[seat] = Some(yuvalar);
            seat
        };

        let Some((izlenen, ref yanci_pid)) = self.tables[masa].yanci else {
            return Vec::new();
        };
        if izlenen != seat {
            return Vec::new();
        }
        let Some(yanci_tx) = self
            .players
            .get(yanci_pid)
            .and_then(|p| p.tx.as_ref().cloned())
        else {
            return Vec::new();
        };
        let Some(session) = self.tables[masa].okey.as_ref() else {
            return Vec::new();
        };
        let defter = session.build_defter();
        let sunucu_ms = current_unix_ms();
        Self::build_yanci_okey_delivery(masa, session, izlenen, &defter, now, sunucu_ms, yanci_tx)
            .into_iter()
            .collect()
    }

    pub fn handle_okey_hazir(
        &mut self,
        player_id: &str,
        requested_masa: Option<usize>,
        now: Instant,
    ) -> Vec<Delivery> {
        let participant_masa = self.okey_table_of(player_id);
        let masa = match requested_masa {
            Some(req) => {
                if req >= self.tables.len() {
                    return Vec::new();
                }
                if participant_masa != Some(req) {
                    let msg = if self.tables[req].okey.is_some() {
                        "Bu oyunda oturmuyorsun."
                    } else {
                        "Aktif bir 101 Okey oyunu yok."
                    };
                    return self
                        .make_okey_error(player_id, req, msg)
                        .into_iter()
                        .collect();
                }
                req
            }
            None => {
                let Some(m) = participant_masa else {
                    let err_masa = self
                        .players
                        .get(player_id)
                        .and_then(|p| p.seat.or(p.yanci))
                        .map(|(m, _)| m)
                        .unwrap_or(0);
                    let msg = if self
                        .tables
                        .get(err_masa)
                        .and_then(|t| t.okey.as_ref())
                        .is_some()
                    {
                        "Bu oyunda oturmuyorsun."
                    } else {
                        "Aktif bir 101 Okey oyunu yok."
                    };
                    return self
                        .make_okey_error(player_id, err_masa, msg)
                        .into_iter()
                        .collect();
                };
                m
            }
        };

        enum HazirOutcome {
            NoOp,
            Updated,
            NextHandStarted,
            StartFailed,
        }

        let timing = self.okey_timing;
        let dev_dagitim = self.dev_dagitim;
        let outcome = {
            let Some(session) = self.tables.get_mut(masa).and_then(|t| t.okey.as_mut()) else {
                return Vec::new();
            };
            let Some(seat) = session.seat_of(player_id) else {
                return Vec::new();
            };
            if session.admin_kaldirdi[seat]
                || session.oyun.bitti_mi()
                || !session.sonraki_el_bekliyor
                || session.hazir[seat]
            {
                HazirOutcome::NoOp
            } else {
                session.hazir[seat] = true;
                if session.hazir.iter().all(|&h| h) {
                    let mut rng = rand::thread_rng();
                    let next_res = if dev_dagitim {
                        crate::dev_dagitim::sonraki_el_baslat(&mut session.oyun, &mut rng)
                    } else {
                        session.oyun.sonraki_el_baslat(&mut rng)
                    };
                    match next_res {
                        Ok(yeni_el) => {
                            session.el = yeni_el.clone();
                            session.el_no = session.el_no.wrapping_add(1);
                            session.sonraki_el_bekliyor = false;
                            session.hazir = [false; OYUNCU_SAYISI];
                            session.ardisik_zaman_asimi = [0; OYUNCU_SAYISI];
                            for set in &mut session.kapali_taslar {
                                set.clear();
                            }
                            for dizilim in &mut session.istaka_dizilimleri {
                                *dizilim = None;
                            }
                            if session.admin_kaldirdi[session.el.sira()] {
                                session.sira_bitis = None;
                                session.donmus_sira_kalan = Some(timing.turn_base);
                            } else {
                                session.sira_bitis = Some(now + timing.turn_base);
                                session.donmus_sira_kalan = None;
                            }
                            HazirOutcome::NextHandStarted
                        }
                        Err(err) => {
                            session.hazir = [false; OYUNCU_SAYISI];
                            eprintln!("[okey] masa={masa} sonraki el başlatılamadı: {err}");
                            HazirOutcome::StartFailed
                        }
                    }
                } else {
                    HazirOutcome::Updated
                }
            }
        };

        match outcome {
            HazirOutcome::NoOp => Vec::new(),
            HazirOutcome::Updated => {
                let mut deliveries = Vec::with_capacity(OYUNCU_SAYISI + 2);
                if let Some(d) = self.build_okey_el_sonu_broadcast(masa) {
                    deliveries.push(d);
                }
                deliveries.extend(self.build_okey_state_deliveries(masa, now));
                deliveries
            }
            HazirOutcome::NextHandStarted => self.build_okey_state_deliveries(masa, now),
            HazirOutcome::StartFailed => {
                let mut deliveries = Vec::with_capacity(OYUNCU_SAYISI + 3);
                if let Some(d) = self.build_okey_el_sonu_broadcast(masa) {
                    deliveries.push(d);
                }
                deliveries.extend(self.build_okey_state_deliveries(masa, now));
                if let Some(session) = self.tables.get(masa).and_then(|t| t.okey.as_ref()) {
                    let hata_msg = OkeyHataMsg {
                        t: "okey_hata",
                        masa,
                        mesaj: "Yeni el başlatılamadı.",
                    };
                    if let Some(d) =
                        self.make_table_broadcast(masa, Some(&session.oyuncu_idleri), &hata_msg)
                    {
                        deliveries.push(d);
                    }
                }
                deliveries
            }
        }
    }

    /// Sunucu içi botların zamanlayıcılarını ilerletir (otomatik başlatma, el sonu hazır, tur hamlesi).
    /// `tick_okey`'den önce çağrılmalıdır; tick başına bot başına en çok bir eylem üretir.
    pub fn bot_tick(&mut self, now: Instant) -> Vec<Delivery> {
        if !self.has_real_players() {
            self.clear_all_bots();
            return Vec::new();
        }

        let mut deliveries = Vec::new();

        // Genel kural süpürmesi: koltuğu olmayan bot asla `players` içinde kalmasın
        let orphan_bot_ids: Vec<String> = self
            .players
            .values()
            .filter(|p| p.bot && p.seat.is_none())
            .map(|p| p.id.clone())
            .collect();
        if !orphan_bot_ids.is_empty() {
            for bot_id in &orphan_bot_ids {
                if self.players.remove(bot_id).is_some() {
                    let left_msg = LeftMsg {
                        t: "left",
                        id: bot_id,
                    };
                    if let Some(d) = self.make_broadcast(&left_msg) {
                        deliveries.push(d);
                    }
                }
            }
            deliveries.extend(self.build_state_deliveries());
        }

        let table_count = self.tables.len();

        // Aktif oyunlardaki botlar: tick başına bot başına en çok bir eylem
        let mut acted_bots: HashSet<String> = HashSet::new();
        let deadline_margin = BOT_DEADLINE_MARGIN.min(self.okey_timing.turn_base / 4);

        for masa in 0..table_count {
            // 2a) El sonu "Hazırım" bekleyen masadaki botlar (1-2 sn sonra otomatik hazır)
            let hazir_candidates: Option<(u64, Vec<String>)> = self.tables[masa]
                .okey
                .as_ref()
                .filter(|s| s.sonraki_el_bekliyor && !s.oyun.bitti_mi())
                .map(|s| {
                    let bots = (0..OYUNCU_SAYISI)
                        .filter(|&seat| !s.hazir[seat] && !s.admin_kaldirdi[seat])
                        .filter_map(|seat| {
                            let pid = &s.oyuncu_idleri[seat];
                            self.players
                                .get(pid)
                                .is_some_and(|p| p.bot)
                                .then(|| pid.clone())
                        })
                        .collect();
                    (s.el_no, bots)
                });

            if let Some((el_no, bots)) = hazir_candidates {
                for bot_id in bots {
                    if acted_bots.contains(&bot_id) {
                        continue;
                    }
                    let ready_now = {
                        let Some(player) = self.players.get_mut(&bot_id) else {
                            continue;
                        };
                        let state = player.bot_state.get_or_insert_with(BotState::new);
                        let desired = BotPhase::Hazir { masa, el_no };
                        if state.phase != Some(desired) {
                            let delay_ms = rand::thread_rng()
                                .gen_range(BOT_HAZIR_MIN_MS..=BOT_HAZIR_MAX_MS);
                            state.phase = Some(desired);
                            state.next_action_at = Some(now + Duration::from_millis(delay_ms));
                            state.reset_turn();
                            false
                        } else if state.next_action_at.is_some_and(|t| now >= t) {
                            state.phase = None;
                            state.next_action_at = None;
                            true
                        } else {
                            false
                        }
                    };
                    if ready_now {
                        acted_bots.insert(bot_id.clone());
                        deliveries.extend(self.handle_okey_hazir(&bot_id, Some(masa), now));
                    }
                }
                continue;
            }

            // 2b) Devam eden elde sırası gelen bot (1-3 sn rastgele, süre dolmadan)
            let active_bot: Option<(usize, String, u64, Option<Instant>)> = self.tables[masa]
                .okey
                .as_ref()
                .filter(|s| !s.oyun.bitti_mi() && !s.sonraki_el_bekliyor && !s.el.bitti_mi())
                .and_then(|s| {
                    let seat = s.el.sira();
                    if s.admin_kaldirdi[seat] {
                        return None;
                    }
                    let pid = &s.oyuncu_idleri[seat];
                    self.players
                        .get(pid)
                        .is_some_and(|p| p.bot)
                        .then(|| (seat, pid.clone(), s.el.kimlik(), s.sira_bitis))
                });

            if let Some(session) = self.tables[masa].okey.as_ref() {
                let active_seat = active_bot.as_ref().map(|(s, _, _, _)| *s);
                for seat in 0..OYUNCU_SAYISI {
                    if active_seat == Some(seat) {
                        continue;
                    }
                    let pid = &session.oyuncu_idleri[seat];
                    if let Some(player) = self.players.get_mut(pid) {
                        if player.bot {
                            if let Some(state) = player.bot_state.as_mut() {
                                if !matches!(state.phase, Some(BotPhase::Hazir { .. })) {
                                    state.phase = None;
                                    state.next_action_at = None;
                                    state.reset_turn();
                                }
                            }
                        }
                    }
                }
            }

            let Some((seat, bot_id, el_kimlik, sira_bitis)) = active_bot else {
                continue;
            };
            if acted_bots.contains(&bot_id) {
                continue;
            }

            let urgent = sira_bitis.is_some_and(|dl| now + deadline_margin >= dl);
            let should_act = {
                let Some(player) = self.players.get_mut(&bot_id) else {
                    continue;
                };
                let state = player.bot_state.get_or_insert_with(BotState::new);
                if state.last_el_kimlik != Some(el_kimlik) {
                    state.last_el_kimlik = Some(el_kimlik);
                    state.reset_turn();
                    state.phase = None;
                    state.next_action_at = None;
                }
                let desired = BotPhase::Play { masa, el_kimlik };
                if state.phase != Some(desired) {
                    if urgent {
                        state.phase = None;
                        state.next_action_at = None;
                        true
                    } else {
                        let delay_ms = rand::thread_rng()
                            .gen_range(BOT_TURN_MIN_MS..=BOT_TURN_MAX_MS);
                        let raw_target = now + Duration::from_millis(delay_ms);
                        let clamped_target = sira_bitis
                            .and_then(|dl| dl.checked_sub(deadline_margin))
                            .map_or(raw_target, |safe_dl| raw_target.min(safe_dl));
                        if now >= clamped_target {
                            state.phase = None;
                            state.next_action_at = None;
                            true
                        } else {
                            state.phase = Some(desired);
                            state.next_action_at = Some(clamped_target);
                            false
                        }
                    }
                } else if urgent || state.next_action_at.is_some_and(|t| now >= t) {
                    state.phase = None;
                    state.next_action_at = None;
                    true
                } else {
                    false
                }
            };

            if !should_act {
                continue;
            }
            acted_bots.insert(bot_id.clone());

            let (tried_open, turn_melds, tried_melds) = {
                let state = self
                    .players
                    .get(&bot_id)
                    .and_then(|p| p.bot_state.as_ref());
                match state {
                    Some(st) => (st.tried_open, st.turn_melds, st.tried_melds.clone()),
                    None => (false, 0, HashSet::new()),
                }
            };

            let mut rng = rand::thread_rng();
            let (karar, prev_hand_len) = {
                let Some(session) = self.tables[masa].okey.as_ref() else {
                    continue;
                };
                let prev_len = session.el.eller()[seat].len();
                let k = crate::bot::sonraki_hamle_sec(
                    &session.el,
                    seat,
                    tried_open,
                    turn_melds,
                    &tried_melds,
                    &mut rng,
                );
                (k, prev_len)
            };

            let Some(karar) = karar else {
                continue;
            };

            let (hamle, is_at, is_cek, is_isle) = match karar {
                crate::bot::BotHamleKarari::Cek(h) => (h, false, true, false),
                crate::bot::BotHamleKarari::Ac(h) => {
                    if let Some(st) = self
                        .players
                        .get_mut(&bot_id)
                        .and_then(|p| p.bot_state.as_mut())
                    {
                        st.tried_open = true;
                    }
                    (h, false, false, false)
                }
                crate::bot::BotHamleKarari::Isle {
                    masa_dizi,
                    tas,
                    hamle,
                } => {
                    if let Some(st) = self
                        .players
                        .get_mut(&bot_id)
                        .and_then(|p| p.bot_state.as_mut())
                    {
                        st.tried_melds.insert((masa_dizi, tas));
                    }
                    (hamle, false, false, true)
                }
                crate::bot::BotHamleKarari::At(h) => (h, true, false, false),
            };

            if is_cek {
                if let Some(st) = self
                    .players
                    .get_mut(&bot_id)
                    .and_then(|p| p.bot_state.as_mut())
                {
                    st.reset_turn();
                }
            }

            let (ok, move_dels) = self.handle_okey_hamle_checked(&bot_id, hamle, now);
            deliveries.extend(move_dels);

            if ok {
                if is_at {
                    if let Some(st) = self
                        .players
                        .get_mut(&bot_id)
                        .and_then(|p| p.bot_state.as_mut())
                    {
                        st.reset_turn();
                    }
                } else if is_isle {
                    let new_hand_len = self.tables[masa]
                        .okey
                        .as_ref()
                        .map_or(prev_hand_len, |s| s.el.eller()[seat].len());
                    if new_hand_len < prev_hand_len {
                        if let Some(st) = self
                            .players
                            .get_mut(&bot_id)
                            .and_then(|p| p.bot_state.as_mut())
                        {
                            st.turn_melds = st.turn_melds.saturating_add(1);
                        }
                    }
                }
            } else {
                // Geçersiz hamle güvenli geri dönüşü: el oynama aşamasındaysa rastgele geçerli taş at
                if let Some(st) = self
                    .players
                    .get_mut(&bot_id)
                    .and_then(|p| p.bot_state.as_mut())
                {
                    st.reset_turn();
                }
                let fallback_hamle = self.tables[masa].okey.as_ref().and_then(|s| {
                    if s.oyun.bitti_mi()
                        || s.sonraki_el_bekliyor
                        || s.el.bitti_mi()
                        || s.el.sira() != seat
                    {
                        return None;
                    }
                    match s.el.tur_asamasi() {
                        okey_kural::TurAsamasi::Oynama => crate::bot::atilacak_tas_sec(
                            &s.el.eller()[seat],
                            s.el.masa_dizileri(),
                            s.el.okey(),
                            &mut rng,
                        )
                        .map(|tas| Hamle::At { tas })
                        .or_else(|| crate::bot::guvenli_at_hamlesi(&s.el, seat, &mut rng)),
                        okey_kural::TurAsamasi::Cekme => {
                            if s.el.deste().is_empty() {
                                Some(Hamle::SoldanAlma)
                            } else {
                                Some(Hamle::DestedenCek)
                            }
                        }
                    }
                });
                if let Some(fb) = fallback_hamle {
                    let (_, fb_dels) = self.handle_okey_hamle_checked(&bot_id, fb, now);
                    deliveries.extend(fb_dels);
                }
            }
        }

        deliveries
    }

    pub fn tick_okey(&mut self, now: Instant) -> Vec<Delivery> {
        let mut deliveries = Vec::new();
        let table_count = self.tables.len();
        for masa in 0..table_count {
            deliveries.extend(self.tick_okey_table(masa, now));
        }
        deliveries
    }

    fn tick_okey_table(&mut self, masa: usize, now: Instant) -> Vec<Delivery> {
        let timing = self.okey_timing;
        let drop_after = timing.disconnect_drop;
        let abort_after = timing.disconnect_drop + timing.drop_grace;

        enum TickAction {
            None,
            BroadcastState,
            Abort {
                neden: &'static str,
                seat: usize,
                remove_player: bool,
            },
            PostTimeoutMove {
                hand_ended: bool,
                game_finished: bool,
            },
        }

        let action = {
            let Some(session) = self.tables.get_mut(masa).and_then(|t| t.okey.as_mut()) else {
                return Vec::new();
            };
            if session.oyun.bitti_mi() {
                return Vec::new();
            }

            // 1) Bağlantı düşme kontrolü (15 sn -> dusmus=true, +30 sn -> okey_bozuldu; admin_kaldirdi süresizdir)
            let mut abort_seat: Option<(Instant, usize)> = None;
            let mut dusmus_changed = false;
            for seat in 0..OYUNCU_SAYISI {
                if session.admin_kaldirdi[seat] {
                    continue;
                }
                let Some(disc_at) = session.kopma_zamani[seat] else {
                    continue;
                };
                let elapsed = now.saturating_duration_since(disc_at);
                if elapsed >= abort_after {
                    let replace = match abort_seat {
                        None => true,
                        Some((prev_ts, _)) => disc_at < prev_ts,
                    };
                    if replace {
                        abort_seat = Some((disc_at, seat));
                    }
                } else if elapsed >= drop_after && !session.dusmus[seat] {
                    session.dusmus[seat] = true;
                    dusmus_changed = true;
                }
            }

            if let Some((_, seat)) = abort_seat {
                TickAction::Abort {
                    neden: "baglanti",
                    seat,
                    remove_player: true,
                }
            } else if !session.sonraki_el_bekliyor && !session.el.bitti_mi() {
                // 2) Hamle süresi kontrolü (el arasında ve admin tarafından kaldırılmış koltukta işlemez)
                let current_sira = session.el.sira();
                let timed_out = !session.admin_kaldirdi[current_sira]
                    && session.sira_bitis.map_or(false, |deadline| now >= deadline);
                if timed_out {
                    let seat = current_sira;
                    if session.ardisik_zaman_asimi[seat] >= 1 {
                        TickAction::Abort {
                            neden: "sure_asimi",
                            seat,
                            remove_player: false,
                        }
                    } else {
                        match session.oyun.hamle_uygula(seat, Hamle::ZamanAsimi) {
                            Ok(_) => {
                                session.ardisik_zaman_asimi[seat] =
                                    session.ardisik_zaman_asimi[seat].saturating_add(1);
                                if let Some(aktif) = session.oyun.aktif_el() {
                                    session.el = aktif.clone();
                                    session.kapali_taslari_temizle();
                                    session.istaka_dizilimlerini_temizle();
                                    let next_sira = session.el.sira();
                                    if session.admin_kaldirdi[next_sira] {
                                        session.sira_bitis = None;
                                        session.donmus_sira_kalan = Some(timing.turn_base);
                                    } else {
                                        session.sira_bitis = Some(now + timing.turn_base);
                                        session.donmus_sira_kalan = None;
                                    }
                                    TickAction::PostTimeoutMove {
                                        hand_ended: false,
                                        game_finished: false,
                                    }
                                } else {
                                    let _ = session.el.uygula(seat, Hamle::ZamanAsimi);
                                    session.kapali_taslari_temizle();
                                    session.istaka_dizilimlerini_temizle();
                                    session.sira_bitis = None;
                                    session.donmus_sira_kalan = None;
                                    session.hazir = [false; OYUNCU_SAYISI];
                                    let game_finished = session.oyun.bitti_mi();
                                    session.sonraki_el_bekliyor = !game_finished;
                                    TickAction::PostTimeoutMove {
                                        hand_ended: true,
                                        game_finished,
                                    }
                                }
                            }
                            Err(err) => {
                                eprintln!(
                                    "[okey] masa={masa} koltuk={seat} zaman aşımı hamlesi uygulanamadı: {err}"
                                );
                                TickAction::Abort {
                                    neden: "sure_asimi",
                                    seat,
                                    remove_player: false,
                                }
                            }
                        }
                    }
                } else if dusmus_changed {
                    TickAction::BroadcastState
                } else {
                    TickAction::None
                }
            } else if dusmus_changed {
                TickAction::BroadcastState
            } else {
                TickAction::None
            }
        };

        match action {
            TickAction::None => Vec::new(),
            TickAction::BroadcastState => self.build_okey_state_deliveries(masa, now),
            TickAction::Abort {
                neden,
                seat,
                remove_player,
            } => self.abort_okey_table(masa, neden, seat, remove_player, now),
            TickAction::PostTimeoutMove {
                hand_ended,
                game_finished,
            } => self.build_okey_post_move_deliveries(masa, hand_ended, game_finished, now),
        }
    }

    /// Admin yetkisi #1: hedef oyuncuyu masadan (veya yancı koltuğundan) anında kaldırır.
    /// Hedef aktif okey katılımcısıysa masadan ayağa kalkar ancak koltuk ve eli korunur (süresiz
    /// rezerve; hamle süresi ve düşme sayaçları donar). Lobide/yancıda yalnız hedefi kaldırır.
    /// Admin olmayandan gelirse sessizce yok sayılır.
    pub fn handle_admin_kaldir(
        &mut self,
        admin_id: &str,
        hedef_id: &str,
        now: Instant,
    ) -> Vec<Delivery> {
        if !self.is_admin(admin_id) {
            return Vec::new();
        }
        let Some((target_masa, target_tx, target_discord_id, was_okey_seat, target_is_bot)) =
            self.players.get(hedef_id).and_then(|p| {
                if let Some((m, _)) = p.seat {
                    Some((m, p.tx.clone(), p.discord_id.clone(), true, p.bot))
                } else if let Some((m, _)) = p.yanci {
                    Some((m, p.tx.clone(), p.discord_id.clone(), false, p.bot))
                } else {
                    None
                }
            })
        else {
            return Vec::new();
        };
        let active_seat = if was_okey_seat {
            self.tables
                .get(target_masa)
                .and_then(|t| t.okey.as_ref())
                .filter(|s| !s.oyun.bitti_mi())
                .and_then(|s| s.seat_of(hedef_id))
        } else {
            None
        };
        let mut deliveries = if let Some(seat) = active_seat {
            let seat_def = self.tables[target_masa].seats[seat];
            self.release_seat(hedef_id, target_masa, seat);
            let mut removed_bot_left: Option<Delivery> = None;
            if target_is_bot {
                // Aktif oyunda admin tarafından kaldırılan bot hayalet olarak `players`'ta kalmaz;
                // koltuk ve eli `admin_kaldirdi` ile korunur (admin_oturt ile gerçek oyuncu devralabilir).
                if self.players.remove(hedef_id).is_some() {
                    let left_msg = LeftMsg {
                        t: "left",
                        id: hedef_id,
                    };
                    removed_bot_left = self.make_broadcast(&left_msg);
                }
            } else if let Some(player) = self.players.get_mut(hedef_id) {
                player.seat = None;
                player.discord_missing_since = None;
                let (sx, sz) = clamp_map(seat_def.stand_x, seat_def.stand_z);
                player.x = sx;
                player.z = sz;
                player.anim = "idle";
                player.last_move_at = now;
            }
            let stood_yanci_tx = self.stand_table_yanci(target_masa, Some(seat), now);
            let turn_base = self.okey_timing.turn_base;
            if let Some(session) = self.tables[target_masa].okey.as_mut() {
                session.dusmus[seat] = true;
                session.admin_kaldirdi[seat] = true;
                session.admin_kaldirilan_discord_id[seat] = target_discord_id;
                session.kopma_zamani[seat] = None;
                if !session.sonraki_el_bekliyor
                    && !session.el.bitti_mi()
                    && session.el.sira() == seat
                {
                    let remaining = session
                        .sira_bitis
                        .map_or(turn_base, |deadline| deadline.saturating_duration_since(now))
                        .max(MIN_DONMUS_SIRA_KALAN.min(turn_base));
                    session.donmus_sira_kalan = Some(remaining);
                    session.sira_bitis = None;
                }
            }
            let mut out = Vec::new();
            if let Some(d) = removed_bot_left {
                out.push(d);
            }
            out.extend(self.build_state_deliveries());
            out.extend(self.build_okey_state_deliveries(target_masa, now));
            if let Some(tx) = target_tx.as_ref() {
                for other_masa in 0..self.tables.len() {
                    if other_masa == target_masa {
                        continue;
                    }
                    if let Some(d) = self.build_spectator_okey_delivery(other_masa, tx.clone(), now)
                    {
                        out.push(d);
                    }
                }
            }
            if let Some(ytx) = stood_yanci_tx {
                for other_masa in 0..self.tables.len() {
                    if other_masa == target_masa {
                        continue;
                    }
                    if let Some(d) =
                        self.build_spectator_okey_delivery(other_masa, ytx.clone(), now)
                    {
                        out.push(d);
                    }
                }
            }
            out
        } else if target_is_bot {
            let mut out = self.remove_player(hedef_id);
            out.extend(self.build_state_deliveries());
            out
        } else {
            self.handle_stand(hedef_id, now)
        };
        if hedef_id != admin_id {
            if let Some(tx) = target_tx {
                let msg = if was_okey_seat {
                    "Yönetici seni masadan kaldırdı."
                } else {
                    "Yönetici seni yancı koltuğundan kaldırdı."
                };
                if let Ok(raw) = serde_json::to_string(&OkeyHataMsg {
                    t: "okey_hata",
                    masa: target_masa,
                    mesaj: msg,
                }) {
                    deliveries.push(Delivery {
                        recipients: vec![tx],
                        payload: raw,
                    });
                }
            }
        }
        deliveries
    }

    /// Admin yetkisi #2: belirli Discord kullanıcısının masaya (ve yancı koltuğuna) oturmasını engeller veya engeli kaldırır.
    /// Admin kendini engelleyemez; admin olmayandan gelirse sessizce yok sayılır.
    pub fn handle_admin_engelle(
        &mut self,
        admin_id: &str,
        hedef_discord_id: &str,
        engelle: bool,
    ) -> Vec<Delivery> {
        if !self.is_admin(admin_id) || !is_valid_discord_snowflake(hedef_discord_id) {
            return Vec::new();
        }
        if engelle {
            if self
                .players
                .get(admin_id)
                .and_then(|p| p.discord_id.as_deref())
                == Some(hedef_discord_id)
            {
                return Vec::new();
            }
            if !self.blocked_discord_ids.contains(hedef_discord_id)
                && self.blocked_discord_ids.len() >= MAX_BLOCKED_DISCORD_IDS
            {
                return Vec::new();
            }
            self.blocked_discord_ids.insert(hedef_discord_id.to_owned());
        } else {
            self.blocked_discord_ids.remove(hedef_discord_id);
        }
        self.build_state_deliveries()
    }

    /// Admin yetkisi #3: düşme (dönüş) penceresindeki dolu-rezerve koltuğa hedef oyuncuyu oturtur.
    /// Mevcut "kimse oturamaz" kuralına admin istisnasıdır; aktif (düşmemiş) koltuğa dokunmaz.
    pub fn handle_admin_oturt(
        &mut self,
        admin_id: &str,
        masa: usize,
        koltuk: usize,
        hedef_id: &str,
        now: Instant,
    ) -> Vec<Delivery> {
        if !self.is_admin(admin_id) {
            return Vec::new();
        }
        if masa >= self.tables.len() || koltuk >= SEATS_PER_TABLE {
            return Vec::new();
        }
        let seat_def = self.tables[masa].seats[koltuk];
        let (can_replace, same_admin_removed) =
            self.tables[masa].okey.as_ref().map_or((false, false), |s| {
                let seat_match = s.seat_of(hedef_id);
                let same_seat = s.admin_kaldirdi[koltuk] && seat_match == Some(koltuk);
                let ok = !s.oyun.bitti_mi()
                    && s.dusmus[koltuk]
                    && (s.kopma_zamani[koltuk].is_some() || s.admin_kaldirdi[koltuk])
                    && (seat_match.is_none() || same_seat);
                (ok, same_seat)
            });
        if !can_replace {
            return Vec::new();
        }
        if self.is_player_blocked(hedef_id)
            || (!same_admin_removed && self.is_active_okey_participant(hedef_id))
        {
            return Vec::new();
        }
        let (target_name, had_salon, had_yanci) = {
            let Some(target) = self.players.get(hedef_id) else {
                return Vec::new();
            };
            if target.disconnected_at.is_some()
                || target.conn_id.is_none()
                || target.seat.is_some()
                || target.blackjack.is_some()
                || target.tavla_koltuk.is_some()
            {
                return Vec::new();
            }
            // Aynı masanın yancısı bir rakibin elini görür; oturtulması hile olur.
            if matches!(target.yanci, Some((m, _)) if m == masa) {
                return Vec::new();
            }
            // Bu oyunda bu masada daha önce yancı olmuş biri de (kalkmış olsa bile) oturtulamaz.
            if let Some(kimlik) = self.yanci_kimligi(hedef_id) {
                if self.tables[masa].yanci_olmuslar.contains(&kimlik) {
                    return Vec::new();
                }
            }
            (
                target.name.clone(),
                target.salon.is_some(),
                target.yanci.is_some(),
            )
        };

        let turn_base = self.okey_timing.turn_base;
        let Some(old_pid) = self.tables[masa].okey.as_mut().and_then(|s| {
            s.replace_dropped_seat(koltuk, hedef_id.to_owned(), target_name, now, turn_base)
        }) else {
            return Vec::new();
        };

        if had_salon {
            self.release_salon(hedef_id, now);
        }
        if had_yanci {
            self.release_yanci(hedef_id, now);
        }

        let mut removed_bot_left: Option<Delivery> = None;
        if old_pid != hedef_id {
            if self.players.get(&old_pid).is_some_and(|p| p.bot) {
                self.players.remove(&old_pid);
                let left_msg = LeftMsg {
                    t: "left",
                    id: &old_pid,
                };
                removed_bot_left = self.make_broadcast(&left_msg);
            } else if let Some(old_player) = self.players.get_mut(&old_pid) {
                if old_player.seat == Some((masa, koltuk)) {
                    old_player.seat = None;
                    old_player.discord_missing_since = None;
                    let (sx, sz) = clamp_map(seat_def.stand_x, seat_def.stand_z);
                    old_player.x = sx;
                    old_player.z = sz;
                    old_player.anim = "idle";
                    old_player.last_move_at = now;
                }
            }
        }

        self.tables[masa].occupants[koltuk] = Some(hedef_id.to_owned());
        if let Some(target) = self.players.get_mut(hedef_id) {
            target.seat = Some((masa, koltuk));
            target.discord_missing_since = None;
            target.x = seat_def.x;
            target.z = seat_def.z;
            target.ry = seat_def.ry;
            target.anim = "sit";
            target.last_move_at = now;
        }

        let is_waiting_next_hand = self.tables[masa]
            .okey
            .as_ref()
            .is_some_and(|s| s.sonraki_el_bekliyor && !s.oyun.bitti_mi());

        let mut deliveries = Vec::new();
        if let Some(d) = removed_bot_left {
            deliveries.push(d);
        }
        deliveries.extend(self.build_state_deliveries());
        deliveries.extend(self.build_okey_state_deliveries(masa, now));
        if is_waiting_next_hand {
            if let Some(d) = self.build_okey_el_sonu_broadcast(masa) {
                deliveries.push(d);
            }
        }
        deliveries
    }

    /// Admin yetkisi #4: masadaki oyunu mevcut `okey_bozuldu` yoluyla bozar; herkes kalkar, masa açılır.
    /// Admin olmayandan gelirse sessizce yok sayılır.
    pub fn handle_admin_boz(
        &mut self,
        admin_id: &str,
        masa: usize,
        now: Instant,
    ) -> Vec<Delivery> {
        if !self.is_admin(admin_id) || masa >= self.tables.len() {
            return Vec::new();
        }
        self.abort_okey_table_inner(masa, "admin", 0, false, Some("Yönetici"), now)
    }

    /// Admin yetkisi #5: belirtilen masadaki boş 1-3. koltuklara en fazla `adet` sunucu içi bot ekler.
    /// Başlatıcı koltuğa (koltuk 0) bot yerleşmez; o koltuk gerçek oyuncuya ayrılmıştır.
    /// Aktif oyun varsa eklemez; dolu masaya fazla bot eklemez; `MAX_PLAYERS` sınırına uyar.
    /// Admin olmayandan gelirse sessizce yok sayılır.
    pub fn handle_admin_bot_ekle(
        &mut self,
        admin_id: &str,
        masa: usize,
        adet: usize,
        now: Instant,
    ) -> Vec<Delivery> {
        if !self.is_admin(admin_id) || masa >= self.tables.len() || adet == 0 {
            return Vec::new();
        }
        if self.tables[masa]
            .okey
            .as_ref()
            .is_some_and(|s| !s.oyun.bitti_mi())
        {
            return self
                .make_okey_error(admin_id, masa, "Aktif oyun varken masaya bot eklenemez.")
                .into_iter()
                .collect();
        }

        let empty_seats: Vec<usize> = (1..SEATS_PER_TABLE)
            .filter(|&s| self.tables[masa].occupants[s].is_none())
            .collect();
        if empty_seats.is_empty() {
            return Vec::new();
        }

        // Bot eklerken asla gerçek oyuncu çıkarılmaz; yalnız boş oyuncu yuvası kadar eklenir.
        let available_slots = MAX_PLAYERS.saturating_sub(self.players.len());
        let to_add = adet.min(empty_seats.len()).min(available_slots);
        if to_add == 0 {
            return Vec::new();
        }
        let mut added = 0usize;

        for seat_idx in empty_seats.into_iter().take(to_add) {
            if self.players.len() >= MAX_PLAYERS {
                break;
            }

            let (_, bot_id) = self.next_client_id();
            if self.players.contains_key(&bot_id) {
                break;
            }
            let name = self.next_unique_bot_name();
            let color = COLOR_PALETTE[self.next_color_idx % COLOR_PALETTE.len()];
            self.next_color_idx = self.next_color_idx.wrapping_add(1);
            let seat_def = self.tables[masa].seats[seat_idx];

            let bot_player = Player {
                id: bot_id.clone(),
                discord_id: None,
                avatar: None,
                tx: None,
                conn_id: None,
                kick_tx: None,
                resume_token: String::new(),
                disconnected_at: None,
                discord_missing_since: None,
                name,
                color,
                x: seat_def.x,
                z: seat_def.z,
                ry: seat_def.ry,
                anim: "sit",
                tea_given: 0,
                seat: Some((masa, seat_idx)),
                salon: None,
                yanci: None,
                blackjack: None,
                tavla_koltuk: None,
                last_move_at: now,
                last_punch_at: None,
                last_tea_at: None,
                knockback_lock_until: None,
                bot: true,
                bot_state: Some(BotState::new()),
            };

            self.players.insert(bot_id.clone(), bot_player);
            self.tables[masa].occupants[seat_idx] = Some(bot_id);
            added += 1;
        }

        if added == 0 {
            return Vec::new();
        }

        self.build_state_deliveries()
    }

    /// Admin yetkisi #6: aktif oyun yokken belirtilen masadaki tüm botları kaldırır.
    /// Admin olmayandan gelirse sessizce yok sayılır.
    pub fn handle_admin_bot_kaldir(
        &mut self,
        admin_id: &str,
        masa: usize,
        _now: Instant,
    ) -> Vec<Delivery> {
        if !self.is_admin(admin_id) || masa >= self.tables.len() {
            return Vec::new();
        }
        if self.tables[masa]
            .okey
            .as_ref()
            .is_some_and(|s| !s.oyun.bitti_mi())
        {
            return self
                .make_okey_error(admin_id, masa, "Aktif oyun varken botlar kaldırılamaz.")
                .into_iter()
                .collect();
        }

        let bot_ids: Vec<String> = self.tables[masa]
            .occupants
            .iter()
            .filter_map(|slot| slot.as_ref())
            .filter(|pid| self.players.get(*pid).is_some_and(|p| p.bot))
            .cloned()
            .collect();
        if bot_ids.is_empty() {
            return Vec::new();
        }

        let mut deliveries = Vec::new();
        for bot_id in bot_ids {
            deliveries.extend(self.remove_player(&bot_id));
        }
        deliveries.extend(self.build_state_deliveries());
        deliveries
    }

    fn abort_okey_table(
        &mut self,
        masa: usize,
        neden: &'static str,
        trigger_seat: usize,
        remove_trigger_player: bool,
        now: Instant,
    ) -> Vec<Delivery> {
        self.abort_okey_table_inner(masa, neden, trigger_seat, remove_trigger_player, None, now)
    }

    fn abort_okey_table_inner(
        &mut self,
        masa: usize,
        neden: &'static str,
        trigger_seat: usize,
        remove_trigger_player: bool,
        actor_name_override: Option<&str>,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some(session) = self.tables[masa].okey.take() else {
            return Vec::new();
        };
        let defter = session.build_defter();
        let oyuncu_adi = actor_name_override
            .map(str::to_owned)
            .unwrap_or_else(|| session.oyuncu_adlari[trigger_seat].clone());
        let trigger_pid = session.oyuncu_idleri[trigger_seat].clone();
        let participant_ids = session.oyuncu_idleri.clone();

        // 0) Kaldırılacak oyuncu hâlâ bağlıysa önce mevcut kick yoluyla soketini kapat (hayalet istemci kalmasın)
        if remove_trigger_player {
            self.kick_player_socket(&trigger_pid, KICK_ERR_DISCORD_LEFT);
        }

        let mut deliveries = Vec::new();

        // 1) okey_bozuldu yayını (masa oyuncuları + izleyiciler)
        let bozuldu_msg = OkeyBozulduMsg {
            t: "okey_bozuldu",
            masa,
            neden,
            oyuncu_adi: &oyuncu_adi,
            defter: &defter,
        };
        if let Some(d) = self.make_table_broadcast(masa, Some(&participant_ids), &bozuldu_msg) {
            deliveries.push(d);
        }

        // 2) Masadaki gerçek oyuncular otomatik kalkar (mevcut kalkma akışı); botlar koltuklarında kalır
        let mut stood_up_txs = Vec::with_capacity(SEATS_PER_TABLE);
        let seats_copy = self.tables[masa].seats;
        for seat_idx in 0..SEATS_PER_TABLE {
            let is_bot = self.tables[masa].occupants[seat_idx]
                .as_deref()
                .and_then(|pid| self.players.get(pid))
                .is_some_and(|p| p.bot);
            if is_bot {
                if let Some(pid) = self.tables[masa].occupants[seat_idx].as_deref() {
                    if let Some(bot_player) = self.players.get_mut(pid) {
                        bot_player.bot_state = Some(BotState::new());
                    }
                }
                continue;
            }
            let occupant_id = self.tables[masa].occupants[seat_idx].take();
            let Some(pid) = occupant_id else {
                continue;
            };
            if let Some(player) = self.players.get_mut(&pid) {
                player.discord_missing_since = None;
                if player.seat == Some((masa, seat_idx)) {
                    let seat_def = seats_copy[seat_idx];
                    player.seat = None;
                    let (sx, sz) = clamp_map(seat_def.stand_x, seat_def.stand_z);
                    player.x = sx;
                    player.z = sz;
                    player.anim = "idle";
                    player.last_move_at = now;
                }
                if !(remove_trigger_player && pid == trigger_pid) {
                    if let Some(tx) = player.tx.as_ref() {
                        stood_up_txs.push(tx.clone());
                    }
                }
            }
        }
        if let Some(ytx) = self.stand_table_yanci(masa, None, now) {
            stood_up_txs.push(ytx);
        }

        // 3) Bağlantı düşmesi nedeniyle bozulduysa düşen oyuncunun devam oturumu sona erer
        if remove_trigger_player {
            deliveries.extend(self.remove_player(&trigger_pid));
        }

        // 4) Güncel dünya durumunu yayınla (gerçek oyuncular ayakta, botlar koltuklarında)
        deliveries.extend(self.build_state_deliveries());

        // 5) Ayağa kalkan oyunculara diğer masalardaki aktif oyunların izleyici görünümünü gönder
        for tx in stood_up_txs {
            for other_masa in 0..self.tables.len() {
                if other_masa == masa {
                    continue;
                }
                if let Some(d) = self.build_spectator_okey_delivery(other_masa, tx.clone(), now) {
                    deliveries.push(d);
                }
            }
        }

        deliveries
    }

    pub fn handle_okey_sync(
        &self,
        player_id: &str,
        requested_masa: Option<usize>,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some(player) = self.players.get(player_id) else {
            return Vec::new();
        };
        let Some(tx) = player.tx.as_ref().cloned() else {
            return Vec::new();
        };

        if let Some(masa) = requested_masa {
            let Some(session) = self.tables.get(masa).and_then(|t| t.okey.as_ref()) else {
                return Vec::new();
            };
            let sunucu_ms = current_unix_ms();
            let mut deliveries = Vec::with_capacity(2);
            if let Some(seat) = session
                .seat_of(player_id)
                .filter(|&s| !session.admin_kaldirdi[s])
            {
                let defter = session.build_defter();
                if let Some(d) = Self::build_player_okey_delivery(
                    masa,
                    session,
                    seat,
                    &defter,
                    now,
                    sunucu_ms,
                    tx.clone(),
                ) {
                    deliveries.push(d);
                }
                if session.sonraki_el_bekliyor && !session.oyun.bitti_mi() {
                    if let Some(d) = self.build_okey_el_sonu_single(masa, tx) {
                        deliveries.push(d);
                    }
                }
                return deliveries;
            }
            if let Some((yanci_masa, izlenen)) = player.yanci {
                if yanci_masa == masa {
                    let defter = session.build_defter();
                    if let Some(d) = Self::build_yanci_okey_delivery(
                        masa,
                        session,
                        izlenen,
                        &defter,
                        now,
                        sunucu_ms,
                        tx.clone(),
                    ) {
                        deliveries.push(d);
                    }
                    if session.sonraki_el_bekliyor && !session.oyun.bitti_mi() {
                        if let Some(d) = self.build_okey_el_sonu_single(masa, tx) {
                            deliveries.push(d);
                        }
                    }
                    return deliveries;
                }
                return Vec::new();
            }
            if Self::is_table_audience(player, masa, None) {
                if let Some(d) = self.build_spectator_okey_delivery(masa, tx.clone(), now) {
                    deliveries.push(d);
                }
                if session.sonraki_el_bekliyor && !session.oyun.bitti_mi() {
                    if let Some(d) = self.build_okey_el_sonu_single(masa, tx) {
                        deliveries.push(d);
                    }
                }
                return deliveries;
            }
            return Vec::new();
        }

        if let Some(masa) = self.okey_table_of(player_id) {
            if let Some(session) = self.tables.get(masa).and_then(|t| t.okey.as_ref()) {
                if let Some(seat) = session
                    .seat_of(player_id)
                    .filter(|&s| !session.admin_kaldirdi[s])
                {
                    let sunucu_ms = current_unix_ms();
                    let defter = session.build_defter();
                    let mut deliveries = Vec::with_capacity(2);
                    if let Some(d) = Self::build_player_okey_delivery(
                        masa,
                        session,
                        seat,
                        &defter,
                        now,
                        sunucu_ms,
                        tx.clone(),
                    ) {
                        deliveries.push(d);
                    }
                    if session.sonraki_el_bekliyor && !session.oyun.bitti_mi() {
                        if let Some(d) = self.build_okey_el_sonu_single(masa, tx) {
                            deliveries.push(d);
                        }
                    }
                    return deliveries;
                }
            }
        }

        if let Some((yanci_masa, izlenen)) = player.yanci {
            if let Some(session) = self.tables.get(yanci_masa).and_then(|t| t.okey.as_ref()) {
                let sunucu_ms = current_unix_ms();
                let defter = session.build_defter();
                let mut deliveries = Vec::with_capacity(2);
                if let Some(d) = Self::build_yanci_okey_delivery(
                    yanci_masa,
                    session,
                    izlenen,
                    &defter,
                    now,
                    sunucu_ms,
                    tx.clone(),
                ) {
                    deliveries.push(d);
                }
                if session.sonraki_el_bekliyor && !session.oyun.bitti_mi() {
                    if let Some(d) = self.build_okey_el_sonu_single(yanci_masa, tx) {
                        deliveries.push(d);
                    }
                }
                return deliveries;
            }
            return Vec::new();
        }

        if player.seat.is_some() {
            return Vec::new();
        }

        let mut deliveries = Vec::new();
        for masa in 0..self.tables.len() {
            if let Some(d) = self.build_spectator_okey_delivery(masa, tx.clone(), now) {
                deliveries.push(d);
            }
        }
        deliveries
    }

    pub fn make_okey_error(&self, player_id: &str, masa: usize, mesaj: &str) -> Option<Delivery> {
        let player = self.players.get(player_id)?;
        let tx = player.tx.as_ref()?.clone();
        let raw = serde_json::to_string(&OkeyHataMsg {
            t: "okey_hata",
            masa,
            mesaj,
        })
        .ok()?;
        Some(Delivery {
            recipients: vec![tx],
            payload: raw,
        })
    }

    // --- Blackjack entegrasyonu ---

    fn verified_bj_seat(&self, player_id: &str) -> Option<usize> {
        let player = self.players.get(player_id)?;
        if player.disconnected_at.is_some() {
            return None;
        }
        let koltuk = player.blackjack?;
        if self.blackjack.seat_of(player_id) != Some(koltuk) {
            return None;
        }
        Some(koltuk)
    }

    pub fn make_bj_error(
        &self,
        player_id: &str,
        kod: &'static str,
        mesaj: &str,
    ) -> Option<Delivery> {
        let player = self.players.get(player_id)?;
        let tx = player.tx.as_ref()?.clone();
        let raw = serde_json::to_string(&BjHataMsg {
            t: "bj_hata",
            kod,
            mesaj,
        })
        .ok()?;
        Some(Delivery {
            recipients: vec![tx],
            payload: raw,
        })
    }

    fn build_blackjack_single_delivery(
        &self,
        izleyen: Option<usize>,
        tx: mpsc::Sender<String>,
        now: Instant,
    ) -> Option<Delivery> {
        let sunucu_ms = current_unix_ms();
        let msg = self.blackjack.durum_mesaji(izleyen, now, sunucu_ms);
        let payload = serde_json::to_string(&msg).ok()?;
        Some(Delivery {
            recipients: vec![tx],
            payload,
        })
    }

    /// Güncel blackjack durumunu yalnız koltuktaki oyuncunun kendisine yollar.
    fn build_blackjack_own_delivery(
        &self,
        player_id: &str,
        koltuk: usize,
        now: Instant,
    ) -> Vec<Delivery> {
        self.players
            .get(player_id)
            .and_then(|p| p.tx.clone())
            .and_then(|tx| self.build_blackjack_single_delivery(Some(koltuk), tx, now))
            .into_iter()
            .collect()
    }

    fn build_blackjack_state_deliveries(&self, now: Instant) -> Vec<Delivery> {
        let sunucu_ms = current_unix_ms();
        let mut deliveries = Vec::with_capacity(BJ_KOLTUK_SAYISI + 1);
        let mut spectator_txs = Vec::new();

        for player in self.players.values() {
            let Some(tx) = player.tx.as_ref() else {
                continue;
            };
            if let Some(seat) = self.blackjack.seat_of(&player.id) {
                let msg = self.blackjack.durum_mesaji(Some(seat), now, sunucu_ms);
                if let Ok(payload) = serde_json::to_string(&msg) {
                    deliveries.push(Delivery {
                        recipients: vec![tx.clone()],
                        payload,
                    });
                }
            } else {
                spectator_txs.push(tx.clone());
            }
        }

        if !spectator_txs.is_empty() {
            let msg = self.blackjack.durum_mesaji(None, now, sunucu_ms);
            if let Ok(payload) = serde_json::to_string(&msg) {
                deliveries.push(Delivery {
                    recipients: spectator_txs,
                    payload,
                });
            }
        }

        deliveries
    }

    fn release_blackjack(&mut self, player_id: &str, now: Instant) -> bool {
        let Some(koltuk) = self.players.get(player_id).and_then(|p| p.blackjack) else {
            return false;
        };
        let mut rng = rand::thread_rng();
        let _ = self.blackjack.kalk(koltuk, &mut rng, now);
        if let Some(player) = self.players.get_mut(player_id) {
            player.blackjack = None;
            player.discord_missing_since = None;
            if let Some(seat_def) = BLACKJACK_SEATS.get(koltuk).copied() {
                let (sx, sz) = clamp_map(seat_def.stand_x, seat_def.stand_z);
                player.x = sx;
                player.z = sz;
            }
            player.anim = "idle";
            player.last_move_at = now;
        }
        true
    }

    /// Blackjack koltuğuna oturma: menzil, doluluk, oturma çakışması ve engel denetimi yapar.
    pub fn handle_bj_otur(
        &mut self,
        player_id: &str,
        koltuk: usize,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some(&seat_def) = BLACKJACK_SEATS.get(koltuk) else {
            return self
                .make_bj_error(player_id, "gecersiz_koltuk", "Geçersiz koltuk numarası.")
                .into_iter()
                .collect();
        };

        let player_name = {
            let Some(player) = self.players.get(player_id) else {
                return Vec::new();
            };
            if player.disconnected_at.is_some() {
                return Vec::new();
            }
            if player.oturuyor_mu() || self.is_active_okey_participant(player_id) {
                return self
                    .make_bj_error(
                        player_id,
                        "zaten_oturuyor",
                        "Önce mevcut yerinden kalkmalısın.",
                    )
                    .into_iter()
                    .collect();
            }
            if self.is_player_blocked(player_id) {
                return self
                    .make_bj_error(player_id, "engelli", ERR_TABLE_BLOCKED)
                    .into_iter()
                    .collect();
            }
            let dist = (seat_def.x - player.x).hypot(seat_def.z - player.z);
            if dist > SIT_RANGE || crosses_divider(player.x, player.z, seat_def.x, seat_def.z) {
                return self
                    .make_bj_error(player_id, "menzil_disi", "Masaya daha yakın olmalısın.")
                    .into_iter()
                    .collect();
            }
            player.name.clone()
        };

        if let Err(err) = self
            .blackjack
            .otur(koltuk, player_id.to_owned(), player_name)
        {
            let (kod, mesaj) = bj_hata_kodu_ve_mesaji(&err);
            return self
                .make_bj_error(player_id, kod, &mesaj)
                .into_iter()
                .collect();
        }

        if let Some(player) = self.players.get_mut(player_id) {
            player.blackjack = Some(koltuk);
            player.discord_missing_since = None;
            player.x = seat_def.x;
            player.z = seat_def.z;
            player.ry = seat_def.ry;
            player.anim = "sit";
            player.last_move_at = now;
        }

        let mut deliveries = self.build_state_deliveries();
        deliveries.extend(self.build_blackjack_state_deliveries(now));
        deliveries
    }

    pub fn handle_bj_kalk(&mut self, player_id: &str, now: Instant) -> Vec<Delivery> {
        if !self.release_blackjack(player_id, now) {
            return self
                .make_bj_error(
                    player_id,
                    "koltukta_degil",
                    "Blackjack masasında oturmuyorsun.",
                )
                .into_iter()
                .collect();
        }
        let mut deliveries = self.build_state_deliveries();
        deliveries.extend(self.build_blackjack_state_deliveries(now));
        deliveries
    }

    pub fn handle_bj_bahis(
        &mut self,
        player_id: &str,
        miktar: u64,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some(koltuk) = self.verified_bj_seat(player_id) else {
            return self
                .make_bj_error(
                    player_id,
                    "koltukta_degil",
                    "Blackjack masasında oturmuyorsun.",
                )
                .into_iter()
                .collect();
        };
        let onceki_bahis = self.blackjack.mevcut_bahis(koltuk);
        if let Err(err) = self.blackjack.bahis_koy(koltuk, miktar, now) {
            let (kod, mesaj) = bj_hata_kodu_ve_mesaji(&err);
            return self
                .make_bj_error(player_id, kod, &mesaj)
                .into_iter()
                .collect();
        }
        if self.blackjack.mevcut_bahis(koltuk) == onceki_bahis {
            // Aynı bahsin tekrarı durumu değiştirmez; odaya yayınlanmaz, yalnız gönderene yanıt verilir.
            return self.build_blackjack_own_delivery(player_id, koltuk, now);
        }
        self.build_blackjack_state_deliveries(now)
    }

    pub fn handle_bj_hamle(
        &mut self,
        player_id: &str,
        hamle: BjHamle,
        beklenen_el: Option<(usize, usize)>,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some(koltuk) = self.verified_bj_seat(player_id) else {
            return self
                .make_bj_error(
                    player_id,
                    "koltukta_degil",
                    "Blackjack masasında oturmuyorsun.",
                )
                .into_iter()
                .collect();
        };
        // Bayat hamle uygulanmaz; `bj_durum` kaçırmış istemci takılmasın diye güncel durum yalnız ona yollanır.
        if beklenen_el.is_some_and(|(el, kart)| !self.blackjack.hamle_guncel_mi(koltuk, el, kart)) {
            return self.build_blackjack_own_delivery(player_id, koltuk, now);
        }
        let mut rng = rand::thread_rng();
        if let Err(err) = self.blackjack.hamle(koltuk, hamle, &mut rng, now) {
            let (kod, mesaj) = bj_hata_kodu_ve_mesaji(&err);
            return self
                .make_bj_error(player_id, kod, &mesaj)
                .into_iter()
                .collect();
        }
        self.build_blackjack_state_deliveries(now)
    }

    pub fn handle_bj_sigorta(
        &mut self,
        player_id: &str,
        al: bool,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some(koltuk) = self.verified_bj_seat(player_id) else {
            return self
                .make_bj_error(
                    player_id,
                    "koltukta_degil",
                    "Blackjack masasında oturmuyorsun.",
                )
                .into_iter()
                .collect();
        };
        let mut rng = rand::thread_rng();
        if let Err(err) = self.blackjack.sigorta(koltuk, al, &mut rng, now) {
            let (kod, mesaj) = bj_hata_kodu_ve_mesaji(&err);
            return self
                .make_bj_error(player_id, kod, &mesaj)
                .into_iter()
                .collect();
        }
        self.build_blackjack_state_deliveries(now)
    }

    pub fn handle_bj_doldur(&mut self, player_id: &str, now: Instant) -> Vec<Delivery> {
        let Some(koltuk) = self.verified_bj_seat(player_id) else {
            return self
                .make_bj_error(
                    player_id,
                    "koltukta_degil",
                    "Blackjack masasında oturmuyorsun.",
                )
                .into_iter()
                .collect();
        };
        if let Err(err) = self.blackjack.yeniden_doldur(koltuk) {
            let (kod, mesaj) = bj_hata_kodu_ve_mesaji(&err);
            return self
                .make_bj_error(player_id, kod, &mesaj)
                .into_iter()
                .collect();
        }
        self.build_blackjack_state_deliveries(now)
    }

    /// Admin: oyuncuyu blackjack koltuğundan kaldırır. Yalnız `is_admin` kabul edilir.
    pub fn handle_admin_bj_kaldir(
        &mut self,
        admin_id: &str,
        oyuncu_id: &str,
        now: Instant,
    ) -> Vec<Delivery> {
        if !self.is_admin(admin_id) {
            return Vec::new();
        }
        if !self.release_blackjack(oyuncu_id, now) {
            return Vec::new();
        }
        let mut deliveries = self.build_state_deliveries();
        deliveries.extend(self.build_blackjack_state_deliveries(now));
        if oyuncu_id != admin_id {
            if let Some(d) = self.make_bj_error(
                oyuncu_id,
                "admin_kaldirdi",
                "Yönetici seni blackjack masasından kaldırdı.",
            ) {
                deliveries.push(d);
            }
        }
        deliveries
    }

    /// Blackjack zamanlayıcılarını (bahis 15 sn, karar/sigorta 20 sn, ödeme 4 sn, kopma 15/30 sn) ilerletir.
    pub fn tick_blackjack(&mut self, now: Instant) -> Vec<Delivery> {
        let mut rng = rand::thread_rng();
        let outcome = self.blackjack.tick(
            &mut rng,
            now,
            self.okey_timing.disconnect_drop,
            self.okey_timing.drop_grace,
        );

        let mut deliveries = Vec::new();
        if !outcome.kaldirilanlar.is_empty() {
            for (seat, pid) in &outcome.kaldirilanlar {
                if let Some(player) = self.players.get_mut(pid) {
                    if player.blackjack == Some(*seat) {
                        player.blackjack = None;
                        player.discord_missing_since = None;
                        if let Some(seat_def) = BLACKJACK_SEATS.get(*seat).copied() {
                            let (sx, sz) = clamp_map(seat_def.stand_x, seat_def.stand_z);
                            player.x = sx;
                            player.z = sz;
                        }
                        player.anim = "idle";
                        player.last_move_at = now;
                    }
                }
            }
            deliveries.extend(self.build_state_deliveries());
        }
        if outcome.durum_degisti {
            deliveries.extend(self.build_blackjack_state_deliveries(now));
        }
        deliveries
    }

    fn cancel_okey_if_participant(
        &mut self,
        player_id: &str,
        player_name: &str,
    ) -> Option<Delivery> {
        let masa = self.okey_table_of(player_id)?;
        let (was_active, participant_ids) = {
            let session = self.tables[masa].okey.as_ref()?;
            (!session.oyun.bitti_mi(), session.oyuncu_idleri.clone())
        };
        self.tables[masa].okey = None;
        for pid in &participant_ids {
            if let Some(player) = self.players.get_mut(pid) {
                player.discord_missing_since = None;
                if player.bot {
                    player.bot_state = Some(BotState::new());
                }
            }
        }
        let neden = if was_active {
            format!("{player_name} masadan ayrıldığı için oyun iptal edildi.")
        } else {
            "Masa dağıldı.".to_owned()
        };
        let msg = OkeyIptalMsg {
            t: "okey_iptal",
            masa,
            neden: &neden,
        };
        self.make_table_broadcast(masa, Some(&participant_ids), &msg)
    }

    fn build_okey_post_move_deliveries(
        &self,
        masa: usize,
        hand_ended: bool,
        game_finished: bool,
        now: Instant,
    ) -> Vec<Delivery> {
        let mut deliveries = self.build_okey_state_deliveries(masa, now);

        if hand_ended {
            if let Some(d) = self.build_okey_el_sonu_broadcast(masa) {
                deliveries.push(d);
            }
        }

        if game_finished {
            if let Some(session) = self.tables[masa].okey.as_ref() {
                let defter = session.build_defter();
                let siralama = session.oyun.siralama();
                let kazanan = session.oyun.kazanan().unwrap_or(siralama[0]);
                let kazanan_adi = session.oyuncu_adlari[kazanan].as_str();
                let bitti_msg = OkeyBittiMsg {
                    t: "okey_bitti",
                    masa,
                    takimli: session.takimli(),
                    kazanan,
                    kazanan_adi,
                    siralama,
                    toplamlar: *session.oyun.toplamlar(),
                    oyuncu_adlari: &session.oyuncu_adlari,
                    defter: &defter,
                };
                if let Some(d) =
                    self.make_table_broadcast(masa, Some(&session.oyuncu_idleri), &bitti_msg)
                {
                    deliveries.push(d);
                }
            }
        }

        deliveries
    }

    fn build_okey_el_sonu_payload(&self, masa: usize) -> Option<String> {
        let session = self.tables.get(masa).and_then(|t| t.okey.as_ref())?;
        let kayit = session.oyun.el_gecmisi().last()?;
        let msg = OkeyElSonuMsg {
            t: "okey_el_sonu",
            masa,
            bitis: kayit.bitis,
            el_puanlari: kayit.toplam_puanlar,
            cezalar: &kayit.cezalar,
            toplamlar: *session.oyun.toplamlar(),
            oyuncu_adlari: &session.oyuncu_adlari,
            hazir: session.hazir,
            oyun_bitti: session.oyun.bitti_mi(),
        };
        serde_json::to_string(&msg).ok()
    }

    fn build_okey_el_sonu_broadcast(&self, masa: usize) -> Option<Delivery> {
        let session = self.tables.get(masa).and_then(|t| t.okey.as_ref())?;
        let payload = self.build_okey_el_sonu_payload(masa)?;
        let recipients: Vec<mpsc::Sender<String>> = self
            .players
            .values()
            .filter(|p| Self::is_table_audience(p, masa, Some(&session.oyuncu_idleri)))
            .filter_map(|p| p.tx.as_ref().cloned())
            .collect();
        if recipients.is_empty() {
            return None;
        }
        Some(Delivery {
            recipients,
            payload,
        })
    }

    fn build_okey_el_sonu_single(
        &self,
        masa: usize,
        tx: mpsc::Sender<String>,
    ) -> Option<Delivery> {
        let payload = self.build_okey_el_sonu_payload(masa)?;
        Some(Delivery {
            recipients: vec![tx],
            payload,
        })
    }

    fn build_player_okey_delivery(
        masa: usize,
        session: &OkeySession,
        seat: usize,
        defter: &DefterSnapshot,
        now: Instant,
        sunucu_ms: u64,
        tx: mpsc::Sender<String>,
    ) -> Option<Delivery> {
        let g = gorunum(&session.el, seat).ok()?;
        let msg = OkeyDurumOyuncuMsg {
            t: "okey_durum",
            masa,
            takimli: session.takimli(),
            rol: "oyuncu",
            gorunum: g,
            kapali_taslar: session.kapali_taslar_vec(seat),
            defter,
            sira_bitis_ms: session.sira_bitis_ms(now, sunucu_ms),
            sunucu_ms,
            dusmus: session.dusmus,
            admin_kaldirdi: session.admin_kaldirdi,
            hazir: session.hazir_durumu(),
        };
        let raw = serde_json::to_string(&msg).ok()?;
        Some(Delivery {
            recipients: vec![tx],
            payload: raw,
        })
    }

    fn build_yanci_okey_delivery(
        masa: usize,
        session: &OkeySession,
        izlenen: usize,
        defter: &DefterSnapshot,
        now: Instant,
        sunucu_ms: u64,
        tx: mpsc::Sender<String>,
    ) -> Option<Delivery> {
        let temel = yanci_gorunumu(&session.el, izlenen).ok()?;
        let msg = OkeyDurumYanciMsg {
            t: "okey_durum",
            masa,
            takimli: session.takimli(),
            rol: "yanci",
            izlenen,
            gorunum: YanciGorunumPayload {
                temel,
                kapali_taslar: session.kapali_taslar_vec(izlenen),
            },
            yuvalar: session.istaka_dizilimi_clone(izlenen),
            defter,
            sira_bitis_ms: session.sira_bitis_ms(now, sunucu_ms),
            sunucu_ms,
            dusmus: session.dusmus,
            admin_kaldirdi: session.admin_kaldirdi,
            hazir: session.hazir_durumu(),
        };
        let raw = serde_json::to_string(&msg).ok()?;
        Some(Delivery {
            recipients: vec![tx],
            payload: raw,
        })
    }

    fn build_spectator_okey_delivery(
        &self,
        masa: usize,
        tx: mpsc::Sender<String>,
        now: Instant,
    ) -> Option<Delivery> {
        let session = self.tables.get(masa).and_then(|t| t.okey.as_ref())?;
        let defter = session.build_defter();
        let sunucu_ms = current_unix_ms();
        let msg = OkeyDurumIzleyiciMsg {
            t: "okey_durum",
            masa,
            takimli: session.takimli(),
            rol: "izleyici",
            gorunum: izleyici_gorunumu(&session.el),
            defter: &defter,
            sira_bitis_ms: session.sira_bitis_ms(now, sunucu_ms),
            sunucu_ms,
            dusmus: session.dusmus,
            admin_kaldirdi: session.admin_kaldirdi,
            hazir: session.hazir_durumu(),
        };
        let raw = serde_json::to_string(&msg).ok()?;
        Some(Delivery {
            recipients: vec![tx],
            payload: raw,
        })
    }

    fn build_okey_state_deliveries(&self, masa: usize, now: Instant) -> Vec<Delivery> {
        let Some(session) = self.tables.get(masa).and_then(|t| t.okey.as_ref()) else {
            return Vec::new();
        };
        let defter = session.build_defter();
        let sunucu_ms = current_unix_ms();
        let mut deliveries = Vec::with_capacity(OYUNCU_SAYISI + 1);
        let mut spectator_txs = Vec::new();

        for player in self.players.values() {
            let Some(tx) = player.tx.as_ref() else {
                continue;
            };
            if let Some(seat) = session
                .seat_of(&player.id)
                .filter(|&s| !session.admin_kaldirdi[s])
            {
                if let Some(delivery) = Self::build_player_okey_delivery(
                    masa,
                    session,
                    seat,
                    &defter,
                    now,
                    sunucu_ms,
                    tx.clone(),
                ) {
                    deliveries.push(delivery);
                }
            } else if let Some((yanci_masa, izlenen)) = player.yanci {
                if yanci_masa == masa {
                    if let Some(delivery) = Self::build_yanci_okey_delivery(
                        masa,
                        session,
                        izlenen,
                        &defter,
                        now,
                        sunucu_ms,
                        tx.clone(),
                    ) {
                        deliveries.push(delivery);
                    }
                }
            } else if Self::is_table_audience(player, masa, None) {
                spectator_txs.push(tx.clone());
            }
        }

        if !spectator_txs.is_empty() {
            let msg = OkeyDurumIzleyiciMsg {
                t: "okey_durum",
                masa,
                takimli: session.takimli(),
                rol: "izleyici",
                gorunum: izleyici_gorunumu(&session.el),
                defter: &defter,
                sira_bitis_ms: session.sira_bitis_ms(now, sunucu_ms),
                sunucu_ms,
                dusmus: session.dusmus,
                admin_kaldirdi: session.admin_kaldirdi,
                hazir: session.hazir_durumu(),
            };
            if let Ok(raw) = serde_json::to_string(&msg) {
                deliveries.push(Delivery {
                    recipients: spectator_txs,
                    payload: raw,
                });
            }
        }

        deliveries
    }

    pub fn build_state_deliveries(&self) -> Vec<Delivery> {
        if self.players.is_empty() {
            return Vec::new();
        }

        let mut non_admin_txs = Vec::new();
        let mut admin_txs = Vec::new();
        for p in self.players.values() {
            let Some(tx) = p.tx.as_ref() else {
                continue;
            };
            if self.is_admin(&p.id) {
                admin_txs.push(tx.clone());
            } else {
                non_admin_txs.push(tx.clone());
            }
        }

        if non_admin_txs.is_empty() && admin_txs.is_empty() {
            return Vec::new();
        }

        let mut deliveries = Vec::with_capacity(2);

        if !non_admin_txs.is_empty() {
            let list = self.build_player_snapshots(false);
            let msg = StateMsg {
                t: "state",
                players: list,
                ben_admin: false,
                engellenenler: None,
            };
            if let Ok(payload) = serde_json::to_string(&msg) {
                deliveries.push(Delivery {
                    recipients: non_admin_txs,
                    payload,
                });
            }
        }

        if !admin_txs.is_empty() {
            let list = self.build_player_snapshots(true);
            let mut engellenenler: Vec<String> = self.blocked_discord_ids.iter().cloned().collect();
            engellenenler.sort();
            let msg = StateMsg {
                t: "state",
                players: list,
                ben_admin: true,
                engellenenler: Some(engellenenler),
            };
            if let Ok(payload) = serde_json::to_string(&msg) {
                deliveries.push(Delivery {
                    recipients: admin_txs,
                    payload,
                });
            }
        }

        deliveries
    }

    fn build_player_snapshots(&self, include_admin_fields: bool) -> Vec<PlayerSnapshot> {
        let mut list = Vec::with_capacity(self.players.len());
        for p in self.players.values() {
            let (discord_id, engelli) = if include_admin_fields {
                let blocked = p
                    .discord_id
                    .as_deref()
                    .is_some_and(|did| self.blocked_discord_ids.contains(did));
                (p.discord_id.clone(), blocked)
            } else {
                (None, false)
            };
            list.push(PlayerSnapshot {
                id: p.id.clone(),
                name: p.name.clone(),
                color: p.color.to_owned(),
                x: round3(p.x),
                z: round3(p.z),
                ry: round3(p.ry),
                anim: p.anim,
                tea_given: p.tea_given,
                seat: p.seat.map(|(_, koltuk)| koltuk),
                koltuk: p.seat.map(|(masa, koltuk)| SeatRef { masa, koltuk }),
                salon: p.salon,
                yanci: p.yanci.map(|(masa, koltuk)| SeatRef { masa, koltuk }),
                blackjack: p.blackjack.map(|koltuk| BlackjackSeatRef { koltuk }),
                tavla: p.tavla_koltuk.map(|(masa, koltuk)| SeatRef { masa, koltuk }),
                away: p.disconnected_at.is_some(),
                bot: p.bot,
                avatar: p.avatar.clone(),
                discord_id,
                engelli,
            });
        }
        list
    }

    #[cfg(test)]
    pub fn build_state_broadcast(&self) -> Option<Delivery> {
        self.build_state_deliveries().into_iter().next()
    }

    fn release_seat(&mut self, player_id: &str, masa: usize, seat_idx: usize) {
        if let Some(table) = self.tables.get_mut(masa) {
            if let Some(slot) = table.occupants.get_mut(seat_idx) {
                if slot.as_deref() == Some(player_id) {
                    *slot = None;
                }
            }
        }
    }

    fn is_table_audience(
        player: &Player,
        masa: usize,
        participant_ids: Option<&[String; OYUNCU_SAYISI]>,
    ) -> bool {
        if let Some(ids) = participant_ids {
            if ids.iter().any(|id| id == &player.id) {
                return true;
            }
        }
        if let Some((m, _)) = player.seat {
            return m == masa;
        }
        if let Some((m, _)) = player.yanci {
            return m == masa;
        }
        true
    }

    fn make_table_broadcast<T: Serialize>(
        &self,
        masa: usize,
        participant_ids: Option<&[String; OYUNCU_SAYISI]>,
        payload: &T,
    ) -> Option<Delivery> {
        let recipients: Vec<mpsc::Sender<String>> = self
            .players
            .values()
            .filter(|p| Self::is_table_audience(p, masa, participant_ids))
            .filter_map(|p| p.tx.as_ref().cloned())
            .collect();
        if recipients.is_empty() {
            return None;
        }
        let raw = serde_json::to_string(payload).ok()?;
        Some(Delivery {
            recipients,
            payload: raw,
        })
    }

    pub fn make_tavla_error(
        &self,
        player_id: &str,
        kod: &'static str,
        mesaj: &str,
    ) -> Option<Delivery> {
        let player = self.players.get(player_id)?;
        let tx = player.tx.as_ref()?.clone();
        let raw = serde_json::to_string(&TavlaHataMsg {
            t: "tavla_hata",
            kod,
            mesaj,
        })
        .ok()?;
        Some(Delivery {
            recipients: vec![tx],
            payload: raw,
        })
    }

    pub fn handle_tavla_otur(
        &mut self,
        player_id: &str,
        masa: usize,
        koltuk: usize,
        now: Instant,
    ) -> Vec<Delivery> {
        let (seat_def, is_occupied) = {
            let Some(t) = self.tavla.get(masa) else {
                return Vec::new();
            };
            let Some(&def) = t.koltuk_tanimlari.get(koltuk) else {
                return Vec::new();
            };
            let occ = t.koltuklar.get(koltuk).map_or(true, Option::is_some);
            (def, occ)
        };

        if self.is_player_blocked(player_id) {
            return self
                .make_tavla_error(player_id, "engelli", ERR_TABLE_BLOCKED)
                .into_iter()
                .collect();
        }
        if self.is_active_okey_participant(player_id) {
            return Vec::new();
        }
        if is_occupied {
            return Vec::new();
        }

        let player_tx = {
            let Some(player) = self.players.get(player_id) else {
                return Vec::new();
            };
            if player.oturuyor_mu() || player.disconnected_at.is_some() {
                return Vec::new();
            }
            let dist = (seat_def.x - player.x).hypot(seat_def.z - player.z);
            if dist > SIT_RANGE || crosses_divider(player.x, player.z, seat_def.x, seat_def.z) {
                return Vec::new();
            }
            player.tx.clone()
        };

        self.tavla[masa].koltuklar[koltuk] = Some(player_id.to_owned());
        if let Some(player) = self.players.get_mut(player_id) {
            player.tavla_koltuk = Some((masa, koltuk));
            player.discord_missing_since = None;
            player.x = seat_def.x;
            player.z = seat_def.z;
            player.ry = seat_def.ry;
            player.anim = "sit";
            player.last_move_at = now;
        }

        let mut deliveries = self.build_state_deliveries();
        if let Some(tx) = player_tx {
            if let Some(d) = self.build_tavla_durum_single(masa, Some(player_id), tx, now) {
                deliveries.push(d);
            }
        }
        deliveries
    }

    pub fn handle_tavla_kalk(&mut self, player_id: &str, now: Instant) -> Vec<Delivery> {
        let Some((masa, koltuk, player_name)) = self
            .players
            .get(player_id)
            .and_then(|p| p.tavla_koltuk.map(|(m, k)| (m, k, p.name.clone())))
        else {
            return Vec::new();
        };
        let Some(seat_def) = self
            .tavla
            .get(masa)
            .and_then(|t| t.koltuk_tanimlari.get(koltuk).copied())
        else {
            return Vec::new();
        };

        let cancelled_session: Option<(bool, [String; 2])> = {
            let t = &mut self.tavla[masa];
            if t.koltuklar
                .get(koltuk)
                .is_some_and(|slot| slot.as_deref() == Some(player_id))
            {
                t.koltuklar[koltuk] = None;
            }
            t.oturum
                .take()
                .map(|s| (!s.mac_bitti_mi(), s.oyuncu_idleri))
        };

        if let Some(player) = self.players.get_mut(player_id) {
            player.tavla_koltuk = None;
            player.discord_missing_since = None;
            let (sx, sz) = clamp_map(seat_def.stand_x, seat_def.stand_z);
            player.x = sx;
            player.z = sz;
            player.anim = "idle";
            player.last_move_at = now;
        }

        let mut deliveries = Vec::with_capacity(3);
        if let Some((was_active, participant_ids)) = cancelled_session {
            for pid in &participant_ids {
                if let Some(p) = self.players.get_mut(pid) {
                    p.discord_missing_since = None;
                }
            }
            let msg = TavlaBozulduMsg {
                t: "tavla_bozuldu",
                masa,
                neden: if was_active { "ayrildi" } else { "dagildi" },
                oyuncu_adi: &player_name,
            };
            if let Some(d) = self.make_broadcast(&msg) {
                deliveries.push(d);
            }
        }
        deliveries.extend(self.build_state_deliveries());
        deliveries
    }

    pub fn handle_tavla_start(
        &mut self,
        player_id: &str,
        hedef: u8,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some((masa, _)) = self.players.get(player_id).and_then(|p| p.tavla_koltuk) else {
            return self
                .make_tavla_error(
                    player_id,
                    "oturmuyor",
                    "Maç başlatmak için tavla masasına oturmalısın.",
                )
                .into_iter()
                .collect();
        };
        if masa >= self.tavla.len() {
            return Vec::new();
        }
        if self.tavla[masa]
            .oturum
            .as_ref()
            .is_some_and(|s| !s.mac_bitti_mi())
        {
            return self
                .make_tavla_error(player_id, "mac_devam_ediyor", "Bu masada aktif bir maç var.")
                .into_iter()
                .collect();
        }

        let mut ids_vec = Vec::with_capacity(TAVLA_SEATS_PER_TABLE);
        let mut names_vec = Vec::with_capacity(TAVLA_SEATS_PER_TABLE);
        let mut kopma_zamani = [None; 2];

        for (seat_idx, slot) in self.tavla[masa].koltuklar.iter().enumerate() {
            let Some(pid) = slot.as_ref() else {
                return self
                    .make_tavla_error(
                        player_id,
                        "eksik_oyuncu",
                        "Maçı başlatmak için iki koltuk da dolu olmalıdır.",
                    )
                    .into_iter()
                    .collect();
            };
            let Some(p) = self.players.get(pid) else {
                return self
                    .make_tavla_error(player_id, "oyuncu_yok", "Masadaki oyuncu bulunamadı.")
                    .into_iter()
                    .collect();
            };
            if p.disconnected_at.is_some() {
                kopma_zamani[seat_idx] = Some(now);
            }
            ids_vec.push(p.id.clone());
            names_vec.push(p.name.clone());
        }

        let Ok(oyuncu_idleri): Result<[String; 2], _> = ids_vec.try_into() else {
            return Vec::new();
        };
        let Ok(oyuncu_adlari): Result<[String; 2], _> = names_vec.try_into() else {
            return Vec::new();
        };

        let session = match TavlaSession::yeni(
            hedef,
            oyuncu_idleri.clone(),
            oyuncu_adlari,
            kopma_zamani,
            now,
            self.okey_timing.turn_base,
        ) {
            Ok(s) => s,
            Err(err) => {
                let (kod, msg) = tavla_hata_kodu_ve_mesaji(&err);
                return self
                    .make_tavla_error(player_id, kod, &msg)
                    .into_iter()
                    .collect();
            }
        };

        for pid in &oyuncu_idleri {
            if let Some(p) = self.players.get_mut(pid) {
                p.discord_missing_since = None;
            }
        }
        if !self.has_active_game() {
            self.discord_not_in_instance_since = None;
        }
        self.tavla[masa].oturum = Some(session);

        self.build_tavla_state_deliveries(masa, now)
    }

    pub fn handle_tavla_zar(&mut self, player_id: &str, now: Instant) -> Vec<Delivery> {
        let mut rng = OsRng;
        self.handle_tavla_zar_with_rng(player_id, &mut rng, now)
    }

    pub fn handle_tavla_zar_with_rng<R: Rng + ?Sized>(
        &mut self,
        player_id: &str,
        rng: &mut R,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some((masa, _)) = self.players.get(player_id).and_then(|p| p.tavla_koltuk) else {
            return self
                .make_tavla_error(player_id, "oturmuyor", "Zar atmak için tavla masasında oturmalısın.")
                .into_iter()
                .collect();
        };
        let turn_base = self.okey_timing.turn_base;

        enum ZarOutcome {
            Err(&'static str, String),
            StateOnly,
            ZarAndState(TavlaZarOlayiMsg),
        }

        let outcome = {
            let Some(session) = self.tavla.get_mut(masa).and_then(|t| t.oturum.as_mut()) else {
                return self
                    .make_tavla_error(player_id, "mac_yok", "Aktif bir tavla maçı yok.")
                    .into_iter()
                    .collect();
            };
            let Some(renk) = session.renk_of(player_id) else {
                return self
                    .make_tavla_error(player_id, "oyuncu_degil", "Bu maçta oturmuyorsun.")
                    .into_iter()
                    .collect();
            };

            if session.acilis.is_some() {
                match session.acilis_zari_at(renk, rng, now, turn_base) {
                    Ok(AcilisZarAdimi::Bekliyor { .. }) => ZarOutcome::StateOnly,
                    Ok(AcilisZarAdimi::Tekrar { zar }) => ZarOutcome::ZarAndState(TavlaZarOlayiMsg {
                        t: "tavla_zar_olayi",
                        masa,
                        zar,
                        gele: false,
                        renk: None,
                    }),
                    Ok(AcilisZarAdimi::Basladi { baslayan, ilk_zar }) => {
                        ZarOutcome::ZarAndState(TavlaZarOlayiMsg {
                            t: "tavla_zar_olayi",
                            masa,
                            zar: [ilk_zar.zar.0, ilk_zar.zar.1],
                            gele: ilk_zar.gele,
                            renk: Some(baslayan),
                        })
                    }
                    Err(err) => {
                        let (kod, msg) = tavla_hata_kodu_ve_mesaji(&err);
                        ZarOutcome::Err(kod, msg)
                    }
                }
            } else {
                match session.zar_at_oyuncu(renk, rng, now, turn_base) {
                    Ok(res) => ZarOutcome::ZarAndState(TavlaZarOlayiMsg {
                        t: "tavla_zar_olayi",
                        masa,
                        zar: [res.zar.0, res.zar.1],
                        gele: res.gele,
                        renk: Some(renk),
                    }),
                    Err(err) => {
                        let (kod, msg) = tavla_hata_kodu_ve_mesaji(&err);
                        ZarOutcome::Err(kod, msg)
                    }
                }
            }
        };

        match outcome {
            ZarOutcome::Err(kod, msg) => self
                .make_tavla_error(player_id, kod, &msg)
                .into_iter()
                .collect(),
            ZarOutcome::StateOnly => self.build_tavla_state_deliveries(masa, now),
            ZarOutcome::ZarAndState(zar_msg) => {
                let mut deliveries = Vec::with_capacity(4);
                if let Some(d) = self.make_broadcast(&zar_msg) {
                    deliveries.push(d);
                }
                deliveries.extend(self.build_tavla_state_deliveries(masa, now));
                deliveries
            }
        }
    }

    pub fn handle_tavla_hamle(
        &mut self,
        player_id: &str,
        hamle: TavlaHamle,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some((masa, _)) = self.players.get(player_id).and_then(|p| p.tavla_koltuk) else {
            return self
                .make_tavla_error(player_id, "oturmuyor", "Hamle yapmak için tavla masasında oturmalısın.")
                .into_iter()
                .collect();
        };
        let turn_base = self.okey_timing.turn_base;

        let apply_res: Result<Option<TavlaBitis>, (&'static str, String)> = {
            let Some(session) = self.tavla.get_mut(masa).and_then(|t| t.oturum.as_mut()) else {
                return self
                    .make_tavla_error(player_id, "mac_yok", "Aktif bir tavla maçı yok.")
                    .into_iter()
                    .collect();
            };
            let Some(renk) = session.renk_of(player_id) else {
                return self
                    .make_tavla_error(player_id, "oyuncu_degil", "Bu maçta oturmuyorsun.")
                    .into_iter()
                    .collect();
            };
            match session.hamle_uygula(renk, hamle, now, turn_base) {
                Ok(adim) => Ok(adim.oyun_bitti.filter(|_| adim.yeni_oyun_basladi)),
                Err(err) => Err(tavla_hata_kodu_ve_mesaji(&err)),
            }
        };

        match apply_res {
            Ok(oyun_bitti) => {
                let mut deliveries = self.build_tavla_oyun_bitti(masa, oyun_bitti);
                deliveries.extend(self.build_tavla_state_deliveries(masa, now));
                deliveries
            }
            Err((kod, msg)) => self
                .make_tavla_error(player_id, kod, &msg)
                .into_iter()
                .collect(),
        }
    }

    pub fn handle_tavla_hazir(&mut self, player_id: &str, now: Instant) -> Vec<Delivery> {
        let Some((masa, _)) = self.players.get(player_id).and_then(|p| p.tavla_koltuk) else {
            return self
                .make_tavla_error(player_id, "oturmuyor", "Tavla masasında oturmuyorsun.")
                .into_iter()
                .collect();
        };

        enum HazirAction {
            Err(&'static str, String),
            Updated,
            RestartMatch(u8),
        }

        let action = {
            let Some(session) = self.tavla.get_mut(masa).and_then(|t| t.oturum.as_mut()) else {
                return self
                    .make_tavla_error(player_id, "mac_yok", "Aktif bir tavla maçı yok.")
                    .into_iter()
                    .collect();
            };
            let Some(seat) = session.seat_of(player_id) else {
                return self
                    .make_tavla_error(player_id, "oyuncu_degil", "Bu maçta oturmuyorsun.")
                    .into_iter()
                    .collect();
            };
            if !session.mac_bitti_mi() {
                HazirAction::Err("mac_devam_ediyor", "Maç henüz bitmedi.".to_owned())
            } else {
                session.hazir[seat] = true;
                if session.hazir.iter().all(|&h| h) {
                    HazirAction::RestartMatch(session.mac.hedef_puan())
                } else {
                    HazirAction::Updated
                }
            }
        };

        match action {
            HazirAction::Err(kod, msg) => self
                .make_tavla_error(player_id, kod, &msg)
                .into_iter()
                .collect(),
            HazirAction::Updated => self.build_tavla_state_deliveries(masa, now),
            HazirAction::RestartMatch(hedef) => {
                // Her iki koltuk hâlâ doluysa aynı hedef puanla yeni maç başlat.
                self.handle_tavla_start(player_id, hedef, now)
            }
        }
    }

    pub fn tick_tavla(&mut self, now: Instant) -> Vec<Delivery> {
        let mut rng = OsRng;
        self.tick_tavla_with_rng(&mut rng, now)
    }

    pub fn tick_tavla_with_rng<R: Rng + ?Sized>(&mut self, rng: &mut R, now: Instant) -> Vec<Delivery> {
        let mut deliveries = Vec::new();
        let count = self.tavla.len();
        for masa in 0..count {
            deliveries.extend(self.tick_tavla_table(masa, rng, now));
        }
        deliveries
    }

    fn tick_tavla_table<R: Rng + ?Sized>(
        &mut self,
        masa: usize,
        rng: &mut R,
        now: Instant,
    ) -> Vec<Delivery> {
        let timing = self.okey_timing;
        let drop_after = timing.disconnect_drop;
        let abort_after = timing.disconnect_drop + timing.drop_grace;

        enum TavlaTickAction {
            None,
            BroadcastState,
            Otomatik {
                zar: Option<TavlaZarOlayiMsg>,
                oyun_bitti: Option<TavlaBitis>,
            },
            Abort {
                neden: &'static str,
                seat: usize,
                remove_player: bool,
            },
        }

        let action = {
            let Some(session) = self.tavla.get_mut(masa).and_then(|t| t.oturum.as_mut()) else {
                return Vec::new();
            };
            if session.mac_bitti_mi() {
                return Vec::new();
            }

            // 1) Bağlantı düşme kontrolü (15 sn -> dusmus=true, +30 sn -> tavla_bozuldu ve masa boşalır)
            let mut abort_seat: Option<(Instant, usize)> = None;
            let mut dusmus_changed = false;
            for seat in 0..TAVLA_SEATS_PER_TABLE {
                let Some(disc_at) = session.kopma_zamani[seat] else {
                    continue;
                };
                let elapsed = now.saturating_duration_since(disc_at);
                if elapsed >= abort_after {
                    let replace = match abort_seat {
                        None => true,
                        Some((prev_ts, _)) => disc_at < prev_ts,
                    };
                    if replace {
                        abort_seat = Some((disc_at, seat));
                    }
                } else if elapsed >= drop_after && !session.dusmus[seat] {
                    session.dusmus[seat] = true;
                    dusmus_changed = true;
                }
            }

            // 2) Hamle süresi duraklaması (sırası gelen oyuncu kopukken, sırada en çok 45 sn)
            let sure_degisti = abort_seat.is_none() && session.sure_guncelle(now);

            if let Some((_, seat)) = abort_seat {
                TavlaTickAction::Abort {
                    neden: "baglanti",
                    seat,
                    remove_player: true,
                }
            } else if let Some(timeout_res) =
                session.zaman_asimi_isle(rng, now, timing.turn_base)
            {
                match timeout_res {
                    TavlaZamanAsimiSonucu::OtomatikOynandi {
                        zar_olayi,
                        oyun_bitti,
                    } => TavlaTickAction::Otomatik {
                        zar: zar_olayi.map(|(renk, zres)| TavlaZarOlayiMsg {
                            t: "tavla_zar_olayi",
                            masa,
                            zar: [zres.zar.0, zres.zar.1],
                            gele: zres.gele,
                            renk: Some(renk),
                        }),
                        oyun_bitti,
                    },
                    TavlaZamanAsimiSonucu::HukmenKayip { .. } => TavlaTickAction::BroadcastState,
                }
            } else if dusmus_changed || sure_degisti {
                TavlaTickAction::BroadcastState
            } else {
                TavlaTickAction::None
            }
        };

        match action {
            TavlaTickAction::None => Vec::new(),
            TavlaTickAction::BroadcastState => self.build_tavla_state_deliveries(masa, now),
            TavlaTickAction::Otomatik { zar, oyun_bitti } => {
                let mut deliveries = Vec::with_capacity(5);
                if let Some(d) = zar.and_then(|zar_msg| self.make_broadcast(&zar_msg)) {
                    deliveries.push(d);
                }
                deliveries.extend(self.build_tavla_oyun_bitti(masa, oyun_bitti));
                deliveries.extend(self.build_tavla_state_deliveries(masa, now));
                deliveries
            }
            TavlaTickAction::Abort {
                neden,
                seat,
                remove_player,
            } => self.abort_tavla_table(masa, neden, seat, remove_player, now),
        }
    }

    /// Admin yetkisi: tavla masasındaki maçı bozar ve masayı boşaltır.
    pub fn handle_admin_tavla_boz(
        &mut self,
        admin_id: &str,
        masa: usize,
        now: Instant,
    ) -> Vec<Delivery> {
        if !self.is_admin(admin_id) || masa >= self.tavla.len() {
            return Vec::new();
        }
        self.abort_tavla_table_inner(masa, "admin", 0, false, Some("Yönetici"), now)
    }

    fn abort_tavla_table(
        &mut self,
        masa: usize,
        neden: &'static str,
        trigger_seat: usize,
        remove_trigger_player: bool,
        now: Instant,
    ) -> Vec<Delivery> {
        self.abort_tavla_table_inner(masa, neden, trigger_seat, remove_trigger_player, None, now)
    }

    fn abort_tavla_table_inner(
        &mut self,
        masa: usize,
        neden: &'static str,
        trigger_seat: usize,
        remove_trigger_player: bool,
        actor_name_override: Option<&str>,
        now: Instant,
    ) -> Vec<Delivery> {
        let Some(session) = self.tavla[masa].oturum.take() else {
            return Vec::new();
        };
        let seat_idx = trigger_seat.min(TAVLA_SEATS_PER_TABLE - 1);
        let oyuncu_adi = actor_name_override
            .map(str::to_owned)
            .unwrap_or_else(|| session.oyuncu_adlari[seat_idx].clone());
        let trigger_pid = session.oyuncu_idleri[seat_idx].clone();

        if remove_trigger_player {
            self.kick_player_socket(&trigger_pid, KICK_ERR_DISCORD_LEFT);
        }

        let mut deliveries = Vec::new();
        let bozuldu_msg = TavlaBozulduMsg {
            t: "tavla_bozuldu",
            masa,
            neden,
            oyuncu_adi: &oyuncu_adi,
        };
        if let Some(d) = self.make_broadcast(&bozuldu_msg) {
            deliveries.push(d);
        }

        // Masa boşalır: her iki oturan oyuncu kalkış noktasına geçer.
        let seat_defs = self.tavla[masa].koltuk_tanimlari;
        for s in 0..TAVLA_SEATS_PER_TABLE {
            let Some(pid) = self.tavla[masa].koltuklar[s].take() else {
                continue;
            };
            if let Some(player) = self.players.get_mut(&pid) {
                player.discord_missing_since = None;
                if player.tavla_koltuk == Some((masa, s)) {
                    player.tavla_koltuk = None;
                    let (sx, sz) = clamp_map(seat_defs[s].stand_x, seat_defs[s].stand_z);
                    player.x = sx;
                    player.z = sz;
                    player.anim = "idle";
                    player.last_move_at = now;
                }
            }
        }

        if remove_trigger_player {
            deliveries.extend(self.remove_player(&trigger_pid));
        }

        deliveries.extend(self.build_state_deliveries());
        deliveries
    }

    fn build_tavla_durum_payload(
        &self,
        masa: usize,
        session: &TavlaSession,
        benim_rengim: Option<TavlaRenk>,
        now: Instant,
        sunucu_ms: u64,
    ) -> Option<String> {
        let oyuncular = [
            Some(TavlaOyuncuBilgi {
                id: session.oyuncu_idleri[0].as_str(),
                ad: session.oyuncu_adlari[0].as_str(),
            }),
            Some(TavlaOyuncuBilgi {
                id: session.oyuncu_idleri[1].as_str(),
                ad: session.oyuncu_adlari[1].as_str(),
            }),
        ];
        let msg = TavlaDurumMsg {
            t: "tavla_durum",
            masa,
            gorunum: session.gorunum(),
            acilis: session.acilis,
            benim_rengim,
            oyuncular,
            hazir: session.hazir,
            dusmus: session.dusmus,
            sira_bitis_ms: session.sira_bitis_ms(now, sunucu_ms),
            sure_durdu: session.sure_durdu(),
            sunucu_ms,
        };
        serde_json::to_string(&msg).ok()
    }

    fn build_tavla_durum_single(
        &self,
        masa: usize,
        player_id: Option<&str>,
        tx: mpsc::Sender<String>,
        now: Instant,
    ) -> Option<Delivery> {
        let session = self.tavla.get(masa).and_then(|t| t.oturum.as_ref())?;
        let benim_rengim = player_id.and_then(|pid| session.renk_of(pid));
        let sunucu_ms = current_unix_ms();
        let payload = self.build_tavla_durum_payload(masa, session, benim_rengim, now, sunucu_ms)?;
        Some(Delivery {
            recipients: vec![tx],
            payload,
        })
    }

    /// Maç sürerken biten oyunun sonucunu yayınlar (yeni diziliş `tavla_durum` ile ardından gelir).
    fn build_tavla_oyun_bitti(&self, masa: usize, bitis: Option<TavlaBitis>) -> Vec<Delivery> {
        bitis
            .and_then(|bitis| {
                self.make_broadcast(&TavlaOyunBittiMsg {
                    t: "tavla_oyun_bitti",
                    masa,
                    bitis,
                })
            })
            .into_iter()
            .collect()
    }

    fn build_tavla_state_deliveries(&self, masa: usize, now: Instant) -> Vec<Delivery> {
        let Some(session) = self.tavla.get(masa).and_then(|t| t.oturum.as_ref()) else {
            return Vec::new();
        };
        let sunucu_ms = current_unix_ms();
        let mut deliveries = Vec::with_capacity(3);
        let mut spectator_txs = Vec::new();

        for player in self.players.values() {
            let Some(tx) = player.tx.as_ref() else {
                continue;
            };
            if let Some(renk) = session.renk_of(&player.id) {
                if let Some(payload) =
                    self.build_tavla_durum_payload(masa, session, Some(renk), now, sunucu_ms)
                {
                    deliveries.push(Delivery {
                        recipients: vec![tx.clone()],
                        payload,
                    });
                }
            } else {
                spectator_txs.push(tx.clone());
            }
        }

        if !spectator_txs.is_empty() {
            if let Some(payload) =
                self.build_tavla_durum_payload(masa, session, None, now, sunucu_ms)
            {
                deliveries.push(Delivery {
                    recipients: spectator_txs,
                    payload,
                });
            }
        }

        deliveries
    }

    fn make_broadcast<T: Serialize>(&self, payload: &T) -> Option<Delivery> {
        let recipients: Vec<mpsc::Sender<String>> = self
            .players
            .values()
            .filter_map(|p| p.tx.as_ref().cloned())
            .collect();
        if recipients.is_empty() {
            return None;
        }
        let raw = serde_json::to_string(payload).ok()?;
        Some(Delivery {
            recipients,
            payload: raw,
        })
    }
}

fn hamle_sure_bonusu(hamle: &Hamle, olaylar: &[Olay], timing: OkeyTiming) -> Duration {
    match hamle {
        Hamle::DestedenCek | Hamle::SoldanAl => timing.draw_bonus,
        Hamle::Ac { .. }
        | Hamle::YeniDizi { .. }
        | Hamle::Isle { .. }
        | Hamle::OkeyAl { .. }
        | Hamle::CiftIsle { .. } => timing.meld_bonus,
        Hamle::OtomatikAc { .. } => {
            if olaylar.iter().any(|o| matches!(o, Olay::Acildi { .. })) {
                timing.meld_bonus
            } else {
                Duration::ZERO
            }
        }
        Hamle::SoldanAlma | Hamle::SoldanGeriBirak | Hamle::At { .. } | Hamle::ZamanAsimi => {
            Duration::ZERO
        }
    }
}

fn round3(n: f64) -> f64 {
    if !n.is_finite() {
        return 0.0;
    }
    let scaled = n * 1000.0;
    if !scaled.is_finite() {
        return n;
    }
    let r = scaled.round() / 1000.0;
    if r == 0.0 {
        0.0
    } else {
        r
    }
}

fn sanitize_name(raw: Option<&str>, fallback_num: u64) -> String {
    let Some(raw_str) = raw else {
        return format!("Misafir-{fallback_num}");
    };
    // Kontrol karakterlerini temizle ve baş/son boşlukları kırp
    let cleaned: String = raw_str
        .chars()
        .filter(|&c| !matches!(c, '\u{0000}'..='\u{001F}' | '\u{007F}'..='\u{009F}'))
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return format!("Misafir-{fallback_num}");
    }
    let sliced: String = trimmed.chars().take(20).collect();
    let final_name = sliced.trim();
    if final_name.is_empty() {
        format!("Misafir-{fallback_num}")
    } else {
        final_name.to_owned()
    }
}

fn for_each_static_box(tables: &[OkeyTable], mut f: impl FnMut(StaticBox)) {
    for t in tables {
        f(StaticBox {
            x: t.x,
            z: t.z,
            half_w: TABLE_HALF_EXTENT,
            half_d: TABLE_HALF_EXTENT,
        });
    }
    for b in OTHER_STATIC_BOXES {
        f(b);
    }
}

fn expanded_box_bounds(b: StaticBox) -> (f64, f64, f64, f64) {
    (
        b.x - b.half_w - PLAYER_RADIUS,
        b.x + b.half_w + PLAYER_RADIUS,
        b.z - b.half_d - PLAYER_RADIUS,
        b.z + b.half_d + PLAYER_RADIUS,
    )
}

#[cfg(test)]
fn is_inside_expanded_box(x: f64, z: f64, b: StaticBox) -> bool {
    let closest_x = x.clamp(b.x - b.half_w, b.x + b.half_w);
    let closest_z = z.clamp(b.z - b.half_d, b.z + b.half_d);
    let dx = x - closest_x;
    let dz = z - closest_z;
    let thresh = PLAYER_RADIUS - 1e-9;
    dx * dx + dz * dz < thresh * thresh
}

fn segment_aabb_hit_t(
    x0: f64,
    z0: f64,
    x1: f64,
    z1: f64,
    min_x: f64,
    max_x: f64,
    min_z: f64,
    max_z: f64,
) -> Option<f64> {
    const EPS: f64 = 1e-9;
    let dx = x1 - x0;
    let dz = z1 - z0;

    let (tx_min, tx_max) = if dx.abs() < 1e-12 {
        if x0 <= min_x || x0 >= max_x {
            return None;
        }
        (f64::NEG_INFINITY, f64::INFINITY)
    } else {
        let inv = 1.0 / dx;
        let t1 = (min_x - x0) * inv;
        let t2 = (max_x - x0) * inv;
        (t1.min(t2), t1.max(t2))
    };

    let (tz_min, tz_max) = if dz.abs() < 1e-12 {
        if z0 <= min_z || z0 >= max_z {
            return None;
        }
        (f64::NEG_INFINITY, f64::INFINITY)
    } else {
        let inv = 1.0 / dz;
        let t1 = (min_z - z0) * inv;
        let t2 = (max_z - z0) * inv;
        (t1.min(t2), t1.max(t2))
    };

    let t_enter = tx_min.max(tz_min);
    let t_exit = tx_max.min(tz_max);

    if t_exit <= t_enter + EPS || t_exit <= EPS {
        return None;
    }
    if t_enter >= -EPS && t_enter < 1.0 {
        Some(t_enter.max(0.0))
    } else {
        None
    }
}

fn segment_disk_hit_t(
    x0: f64,
    z0: f64,
    x1: f64,
    z1: f64,
    cx: f64,
    cz: f64,
    r: f64,
) -> Option<f64> {
    const EPS: f64 = 1e-9;
    let dx = x1 - x0;
    let dz = z1 - z0;
    let a = dx * dx + dz * dz;
    if a < 1e-18 {
        return None;
    }
    let ox = x0 - cx;
    let oz = z0 - cz;
    let b = 2.0 * (ox * dx + oz * dz);
    let c = ox * ox + oz * oz - r * r;
    let disc = b * b - 4.0 * a * c;
    if disc <= 0.0 {
        return None;
    }
    let sqrt_disc = disc.sqrt();
    let inv_2a = 0.5 / a;
    let t_enter = (-b - sqrt_disc) * inv_2a;
    let t_exit = (-b + sqrt_disc) * inv_2a;
    if t_exit <= t_enter + EPS || t_exit <= EPS {
        return None;
    }
    if t_enter >= -EPS && t_enter < 1.0 {
        Some(t_enter.max(0.0))
    } else {
        None
    }
}

/// (x0, z0) -> (x1, z1) doğru parçasının PLAYER_RADIUS ile yuvarlatılmış kutuya
/// (`B ⊕ D(PLAYER_RADIUS)`) ilk giriş parametresi `t ∈ [0, 1)`.
/// Başlangıç noktası yuvarlatılmış kutunun içindeyse (veya sınırında içeri yöneliyorsa)
/// kutudan uzaklaşmayan itmelerde `Some(0.0)` dönerek ince korkuluktan tünel geçişini ve
/// köşeden kutu içine dalmayı engeller.
fn segment_expanded_box_hit_t(
    x0: f64,
    z0: f64,
    x1: f64,
    z1: f64,
    b: StaticBox,
) -> Option<f64> {
    const EPS: f64 = 1e-9;
    let x_min = b.x - b.half_w;
    let x_max = b.x + b.half_w;
    let z_min = b.z - b.half_d;
    let z_max = b.z + b.half_d;

    let closest_x = x0.clamp(x_min, x_max);
    let closest_z = z0.clamp(z_min, z_max);
    let ox = x0 - closest_x;
    let oz = z0 - closest_z;
    let dist_sq = ox * ox + oz * oz;

    let dx = x1 - x0;
    let dz = z1 - z0;
    let outward_dot = ox * dx + oz * dz;

    if dist_sq < (PLAYER_RADIUS - EPS) * (PLAYER_RADIUS - EPS) {
        if dist_sq > 1e-12 && outward_dot > EPS {
            return None;
        }
        return Some(0.0);
    }
    if dist_sq <= (PLAYER_RADIUS + EPS) * (PLAYER_RADIUS + EPS) && outward_dot < -EPS {
        return Some(0.0);
    }

    let mut best: Option<f64> = None;
    let mut consider = |cand: Option<f64>| {
        if let Some(t) = cand {
            best = Some(match best {
                Some(cur) => cur.min(t),
                None => t,
            });
        }
    };

    // Yuvarlatılmış kutu = yatay şerit ∪ dikey şerit ∪ 4 köşe dairesi
    consider(segment_aabb_hit_t(
        x0,
        z0,
        x1,
        z1,
        x_min - PLAYER_RADIUS,
        x_max + PLAYER_RADIUS,
        z_min,
        z_max,
    ));
    consider(segment_aabb_hit_t(
        x0,
        z0,
        x1,
        z1,
        x_min,
        x_max,
        z_min - PLAYER_RADIUS,
        z_max + PLAYER_RADIUS,
    ));
    for (cx, cz) in [
        (x_min, z_min),
        (x_max, z_min),
        (x_min, z_max),
        (x_max, z_max),
    ] {
        consider(segment_disk_hit_t(x0, z0, x1, z1, cx, cz, PLAYER_RADIUS));
    }

    best
}

/// `(x0, z0) -> (x1, z1)` doğru parçası `x = DIVIDER_X` iç duvar düzlemini
/// kapı açıklığı `[DOOR_Z_MIN, DOOR_Z_MAX]` dışında kesiyorsa `true` döner.
/// İstemcideki `client/src/walls.js` `crossesDivider` ile birebir aynıdır.
fn crosses_divider(x0: f64, z0: f64, x1: f64, z1: f64) -> bool {
    if !x0.is_finite() || !z0.is_finite() || !x1.is_finite() || !z1.is_finite() {
        return false;
    }
    let d0 = x0 - DIVIDER_X;
    let d1 = x1 - DIVIDER_X;
    if d0 == 0.0 && d1 == 0.0 {
        return false;
    }
    if (d0 < 0.0 && d1 < 0.0) || (d0 > 0.0 && d1 > 0.0) {
        return false;
    }
    let denom = d1 - d0;
    if denom.abs() < 1e-12 {
        return false;
    }
    let t = -d0 / denom;
    let z_cross = z0 + (z1 - z0) * t;
    z_cross < DOOR_Z_MIN || z_cross > DOOR_Z_MAX
}

#[inline]
fn clamp_map(x: f64, z: f64) -> (f64, f64) {
    (
        x.clamp(-MAP_LIMIT_X, MAP_LIMIT_X),
        z.clamp(-MAP_LIMIT_Z, MAP_LIMIT_Z),
    )
}

#[inline]
fn in_map_bounds(x: f64, z: f64) -> bool {
    (-MAP_LIMIT_X..=MAP_LIMIT_X).contains(&x) && (-MAP_LIMIT_Z..=MAP_LIMIT_Z).contains(&z)
}

/// Konum yuvarlatılmış kutunun (PLAYER_RADIUS dahil) içindeyse dışarı iter:
/// çekirdek kutunun dışındaysa `closest` noktasından uzaklaşma yönünde tam `PLAYER_RADIUS`'a
/// (harita sınırı içinde kalıyorsa), içerideyse veya radyal itme sınırı aşıyorsa
/// harita sınırları (`[-MAP_LIMIT_X, MAP_LIMIT_X] × [-MAP_LIMIT_Z, MAP_LIMIT_Z]`) içinde kalan en yakın dış kenara çıkarır.
fn eject_from_expanded_box(rx: &mut f64, rz: &mut f64, b: StaticBox) -> bool {
    const EPS: f64 = 1e-9;
    let x_min = b.x - b.half_w;
    let x_max = b.x + b.half_w;
    let z_min = b.z - b.half_d;
    let z_max = b.z + b.half_d;

    let closest_x = (*rx).clamp(x_min, x_max);
    let closest_z = (*rz).clamp(z_min, z_max);
    let dx = *rx - closest_x;
    let dz = *rz - closest_z;
    let dist_sq = dx * dx + dz * dz;

    let inside_core = *rx >= x_min && *rx <= x_max && *rz >= z_min && *rz <= z_max;
    let thresh = PLAYER_RADIUS - EPS;
    if !inside_core && dist_sq >= thresh * thresh {
        return false;
    }

    if !inside_core && dist_sq > 1e-18 {
        let dist = dist_sq.sqrt();
        let nx = closest_x + (dx / dist) * PLAYER_RADIUS;
        let nz = closest_z + (dz / dist) * PLAYER_RADIUS;
        if in_map_bounds(nx, nz) {
            *rx = nx;
            *rz = nz;
            return true;
        }
    }

    let (min_x, max_x, min_z, max_z) = expanded_box_bounds(b);
    let candidates = [
        (
            (*rx - min_x).abs(),
            min_x,
            *rz,
            (-MAP_LIMIT_X..=MAP_LIMIT_X).contains(&min_x),
        ),
        (
            (max_x - *rx).abs(),
            max_x,
            *rz,
            (-MAP_LIMIT_X..=MAP_LIMIT_X).contains(&max_x),
        ),
        (
            (*rz - min_z).abs(),
            *rx,
            min_z,
            (-MAP_LIMIT_Z..=MAP_LIMIT_Z).contains(&min_z),
        ),
        (
            (max_z - *rz).abs(),
            *rx,
            max_z,
            (-MAP_LIMIT_Z..=MAP_LIMIT_Z).contains(&max_z),
        ),
    ];

    if let Some(&(_, nx, nz, _)) = candidates
        .iter()
        .filter(|c| c.3)
        .min_by(|a, other| a.0.total_cmp(&other.0))
    {
        let (cx, cz) = clamp_map(nx, nz);
        *rx = cx;
        *rz = cz;
        return true;
    }

    if let Some(&(_, nx, nz, _)) = candidates
        .iter()
        .min_by(|a, other| a.0.total_cmp(&other.0))
    {
        let (cx, cz) = clamp_map(nx, nz);
        *rx = cx;
        *rz = cz;
        return true;
    }

    false
}

fn eject_from_all_expanded_boxes(tables: &[OkeyTable], rx: &mut f64, rz: &mut f64) {
    let (cx, cz) = clamp_map(*rx, *rz);
    *rx = cx;
    *rz = cz;

    for _ in 0..4 {
        let mut moved = false;
        for_each_static_box(tables, |b| {
            if eject_from_expanded_box(rx, rz, b) {
                moved = true;
            }
        });
        let (cx, cz) = clamp_map(*rx, *rz);
        *rx = cx;
        *rz = cz;
        if !moved {
            break;
        }
    }
}

/// Yumruk itmesini genişletilmiş statik kutulara ve harita sınırlarına karşı çözer:
/// önce itme yolunu kutuya girmeden keser (segment-kutu kesişimi), ardından konum hâlâ
/// herhangi bir genişletilmiş kutunun içindeyse en yakın dış kenara çıkarır.
fn resolve_punch_push(
    tables: &[OkeyTable],
    start_x: f64,
    start_z: f64,
    raw_end_x: f64,
    raw_end_z: f64,
) -> (f64, f64) {
    let (sx, sz) = clamp_map(start_x, start_z);
    let ex = raw_end_x;
    let ez = raw_end_z;

    let mut best_t = 1.0_f64;
    for_each_static_box(tables, |b| {
        if let Some(t) = segment_expanded_box_hit_t(sx, sz, ex, ez, b) {
            if t < best_t {
                best_t = t;
            }
        }
    });

    let (mut rx, mut rz) = clamp_map(sx + (ex - sx) * best_t, sz + (ez - sz) * best_t);

    if crosses_divider(sx, sz, rx, rz) {
        let side = if sx >= DIVIDER_X { 1.0 } else { -1.0 };
        rx = DIVIDER_X + side * (DIVIDER_HALF_T + PLAYER_RADIUS);
    }

    eject_from_all_expanded_boxes(tables, &mut rx, &mut rz);

    (rx, rz)
}

fn resolve_box(rx: &mut f64, rz: &mut f64, b: StaticBox) {
    // İstemcideki ejectFromExpandedBox ile tutarlı: radyal itme harita sınırını aşacaksa
    // harita sınırları içinde kalan en yakın dış kenara çıkar.
    eject_from_expanded_box(rx, rz, b);
}

fn resolve_boxes_and_clamp(tables: &[OkeyTable], x: f64, z: f64) -> (f64, f64) {
    let (mut rx, mut rz) = clamp_map(x, z);

    for_each_static_box(tables, |b| {
        resolve_box(&mut rx, &mut rz, b);
    });

    let (cx, cz) = clamp_map(rx, rz);
    rx = cx;
    rz = cz;

    // Harita sınırı kırpması konumu duvar dibindeki bir kutunun içine geri soktuysa dış kenara çıkar
    for _ in 0..4 {
        let mut moved = false;
        for_each_static_box(tables, |b| {
            let closest_x = rx.clamp(b.x - b.half_w, b.x + b.half_w);
            let closest_z = rz.clamp(b.z - b.half_d, b.z + b.half_d);
            let dx = rx - closest_x;
            let dz = rz - closest_z;
            if dx * dx + dz * dz < (PLAYER_RADIUS - 1e-9) * (PLAYER_RADIUS - 1e-9)
                && eject_from_expanded_box(&mut rx, &mut rz, b)
            {
                moved = true;
            }
        });
        if !moved {
            break;
        }
    }

    clamp_map(rx, rz)
}

fn pick_spawn_position() -> (f64, f64, f64) {
    // Kahvehanenin güney-ortasında, okey masalarının güneyindeki açık alan (kuzeye dönük)
    let mut rng = rand::thread_rng();
    let x = SPAWN_X_MIN + rng.gen::<f64>() * (SPAWN_X_MAX - SPAWN_X_MIN);
    let z = SPAWN_Z_MIN + rng.gen::<f64>() * (SPAWN_Z_MAX - SPAWN_Z_MIN);
    (round3(x), round3(z), PI)
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;

    fn join_plain(world: &mut World, name: &str, now: Instant) -> (String, mpsc::Receiver<String>) {
        let (tx, rx) = mpsc::channel(32);
        let (kick_tx, _kick_rx) = oneshot::channel();
        let cid = world.next_conn_id();
        let (pid, _) = world
            .handle_join(cid, Some(name), None, None, None, tx, kick_tx, now)
            .expect("oyuncu katılımı");
        (pid, rx)
    }

    fn place(world: &mut World, pid: &str, x: f64, z: f64) {
        let p = world.players.get_mut(pid).expect("oyuncu");
        p.x = x;
        p.z = z;
    }

    fn snapshot_salon(d: &Delivery, pid: &str) -> Value {
        let v: Value = serde_json::from_str(&d.payload).expect("state JSON");
        v["players"]
            .as_array()
            .expect("players")
            .iter()
            .find(|p| p["id"] == pid)
            .expect("oyuncu snapshot")["salon"]
            .clone()
    }

    #[test]
    fn salon_oturma_kalkma_ve_kopmada_birakma() {
        let mut world = World::new();
        let now = Instant::now();
        let (a, _rxa) = join_plain(&mut world, "A", now);
        let s = LOUNGE_SEATS[4];
        place(&mut world, &a, s.stand_x, s.stand_z);
        let d = world.handle_sit_salon(&a, 4).expect("salon oturma");
        assert_eq!(snapshot_salon(&d, &a), 4);
        let p = &world.players[&a];
        assert_eq!((p.x, p.z, p.anim), (s.x, s.z, "sit"));
        // Otururken move yok sayılır
        world.handle_move(&a, 0.0, 0.0, 0.0, "walk", now + Duration::from_secs(1));
        assert_eq!(world.players[&a].x, s.x);
        // İkinci kez oturma reddi
        assert!(world.handle_sit_salon(&a, 3).is_none());
        // Kalk: kalkış noktası, okey akışı yok
        let dels = world.handle_stand(&a, now);
        assert_eq!(dels.len(), 1);
        assert_eq!(snapshot_salon(&dels[0], &a), Value::Null);
        let p = &world.players[&a];
        assert_eq!((p.x, p.z, p.salon, p.anim), (s.stand_x, s.stand_z, None, "idle"));
        // Kopmada yer bırakılır
        place(&mut world, &a, s.stand_x, s.stand_z);
        assert!(world.handle_sit_salon(&a, 4).is_some());
        let cid = world.players[&a].conn_id.expect("bağlantı");
        world.mark_disconnected(&a, cid, now);
        assert_eq!(world.players[&a].salon, None);
        let (b, _rxb) = join_plain(&mut world, "B", now);
        place(&mut world, &b, s.stand_x, s.stand_z);
        assert!(world.handle_sit_salon(&b, 4).is_some());
    }

    #[test]
    fn salon_dolu_mesafe_ve_okey_cakisma_reddi() {
        let mut world = World::new();
        let now = Instant::now();
        let (a, _rxa) = join_plain(&mut world, "A", now);
        let (b, _rxb) = join_plain(&mut world, "B", now);
        let s = LOUNGE_SEATS[1];
        // Mesafe reddi
        place(&mut world, &a, 0.0, 10.0);
        assert!(world.handle_sit_salon(&a, 1).is_none());
        // Geçersiz dizin
        assert!(world.handle_sit_salon(&a, LOUNGE_SEAT_COUNT).is_none());
        // Dolu reddi
        place(&mut world, &a, s.stand_x, s.stand_z);
        place(&mut world, &b, s.stand_x, s.stand_z);
        assert!(world.handle_sit_salon(&a, 1).is_some());
        assert!(world.handle_sit_salon(&b, 1).is_none());
        // Salondaki oyuncu okey koltuğuna oturamaz
        let o = world.tables[0].seats[0];
        place(&mut world, &a, o.stand_x, o.stand_z);
        assert!(world.handle_sit(&a, 0, 0).is_none());
        assert!(world.tables[0].occupants[0].is_none());
        // Okey koltuğundaki oyuncu salona oturamaz; kalkınca okey kalkışı çalışır
        place(&mut world, &b, o.stand_x, o.stand_z);
        assert!(world.handle_sit(&b, 0, 0).is_some());
        place(&mut world, &b, LOUNGE_SEATS[2].stand_x, LOUNGE_SEATS[2].stand_z);
        assert!(world.handle_sit_salon(&b, 2).is_none());
        world.handle_stand(&b, now);
        assert!(world.tables[0].occupants[0].is_none());
        assert_eq!(world.players[&b].salon, None);
    }

    #[test]
    fn salon_kalkis_noktalari_engelsiz() {
        let world = World::new();
        for (i, s) in LOUNGE_SEATS.iter().enumerate() {
            let (rx, rz) = resolve_boxes_and_clamp(&world.tables, s.stand_x, s.stand_z);
            assert!(
                (rx - s.stand_x).abs() < 1e-9 && (rz - s.stand_z).abs() < 1e-9,
                "salon {i} kalkış noktası engelde"
            );
            assert!((s.x - s.stand_x).hypot(s.z - s.stand_z) <= SIT_RANGE);
        }
    }

    #[test]
    fn mekan_kalkis_ve_spawn_noktalari_engelsiz() {
        let world = World::new();
        // Her koltuğun kalkış noktası hiçbir statik kutu tarafından itilmemeli
        for t in &world.tables {
            for s in &t.seats {
                let (rx, rz) = resolve_boxes_and_clamp(&world.tables, s.stand_x, s.stand_z);
                assert!(
                    (rx - s.stand_x).abs() < 1e-9 && (rz - s.stand_z).abs() < 1e-9,
                    "masa {} kalkış noktası engelde: ({}, {})",
                    t.id,
                    s.stand_x,
                    s.stand_z
                );
            }
        }
        // Spawn alanının köşeleri de açık olmalı
        for (x, z) in [
            (SPAWN_X_MIN, SPAWN_Z_MIN),
            (SPAWN_X_MAX, SPAWN_Z_MIN),
            (SPAWN_X_MIN, SPAWN_Z_MAX),
            (SPAWN_X_MAX, SPAWN_Z_MAX),
        ] {
            let (rx, rz) = resolve_boxes_and_clamp(&world.tables, x, z);
            assert!((rx - x).abs() < 1e-9 && (rz - z).abs() < 1e-9);
        }
    }

    #[test]
    fn ayni_discord_id_devralma_ve_koltuk_koruma() {
        let mut world = World::new();
        let now = Instant::now();

        let (tx1, mut rx1) = mpsc::channel(16);
        let (kick_tx1, mut kick_rx1) = oneshot::channel();
        let c1 = world.next_conn_id();
        let (pid1, del1) = world
            .handle_join(
                c1,
                Some("Miraç"),
                None,
                Some("discord_100"),
                Some("a_hash01"),
                tx1,
                kick_tx1,
                now,
            )
            .expect("ilk Discord katılımı başarılı olmalı");

        let w1: Value = serde_json::from_str(&del1[0].payload).expect("welcome JSON");
        assert_eq!(w1["t"], "welcome");
        assert_eq!(w1["resumed"], false);
        assert_eq!(w1["avatar"], "a_hash01");

        // Oyuncuyu 2. sandalyenin yanına alıp oturt
        let seat2 = world.tables[0].seats[2];
        if let Some(p) = world.players.get_mut(&pid1) {
            p.x = seat2.stand_x;
            p.z = seat2.stand_z;
        }
        assert!(world.handle_sit(&pid1, 0, 2).is_some());

        // Aynı discord_id farklı bağlantıdan (jetonsuz) tekrar katılır
        let (tx2, _rx2) = mpsc::channel(16);
        let (kick_tx2, _kick_rx2) = oneshot::channel();
        let c2 = world.next_conn_id();
        let (pid2, del2) = world
            .handle_join(
                c2,
                Some("Miraç"),
                None,
                Some("discord_100"),
                Some("a_hash02"),
                tx2,
                kick_tx2,
                now,
            )
            .expect("aynı discord_id devralmalı");

        assert_eq!(pid2, pid1);
        assert!(world.is_current_conn(&pid1, c2));
        assert!(!world.is_current_conn(&pid1, c1));

        // Eski bağlantıya replaced + kick gitmiş olmalı
        let replaced_raw = rx1.try_recv().expect("eski bağlantıya replaced gelmeli");
        let replaced: Value = serde_json::from_str(&replaced_raw).expect("replaced JSON");
        assert_eq!(replaced["t"], "replaced");
        assert!(kick_rx1.try_recv().is_ok());

        // Yeni welcome resumed=true ve güncel avatar taşımalı; koltuk korunmalı
        let w2: Value = serde_json::from_str(&del2[0].payload).expect("welcome2 JSON");
        assert_eq!(w2["resumed"], true);
        assert_eq!(w2["avatar"], "a_hash02");

        let state_msg = world.build_state_broadcast().expect("state yayını");
        let state: Value = serde_json::from_str(&state_msg.payload).expect("state JSON");
        let players = state["players"].as_array().expect("players dizisi");
        assert_eq!(players.len(), 1);
        assert_eq!(players[0]["id"], pid1);
        assert_eq!(players[0]["seat"], 2);
        assert_eq!(players[0]["koltuk"]["masa"], 0);
        assert_eq!(players[0]["koltuk"]["koltuk"], 2);
        assert_eq!(players[0]["avatar"], "a_hash02");
    }

    #[test]
    fn discord_devam_jetonu_baska_discord_id_ile_yok_sayilir() {
        let mut world = World::new();
        let now = Instant::now();

        let (tx_a, mut rx_a) = mpsc::channel(16);
        let (kick_tx_a, mut kick_rx_a) = oneshot::channel();
        let c_a = world.next_conn_id();
        let (pid_a, del_a) = world
            .handle_join(
                c_a,
                Some("OyuncuA"),
                None,
                Some("disc_A"),
                None,
                tx_a,
                kick_tx_a,
                now,
            )
            .expect("A katılmalı");
        let w_a: Value = serde_json::from_str(&del_a[0].payload).expect("welcome A");
        let resume_a = w_a["resume"].as_str().expect("resume A").to_owned();

        // Farklı bir discord_id, A'nın devam jetonunu gönderir -> jeton yok sayılmalı
        let (tx_b, _rx_b) = mpsc::channel(16);
        let (kick_tx_b, _kick_rx_b) = oneshot::channel();
        let c_b = world.next_conn_id();
        let (pid_b, del_b) = world
            .handle_join(
                c_b,
                Some("OyuncuB"),
                Some(&resume_a),
                Some("disc_B"),
                None,
                tx_b,
                kick_tx_b,
                now,
            )
            .expect("B yeni oyuncu olarak katılmalı");

        assert_ne!(pid_b, pid_a);
        let w_b: Value = serde_json::from_str(&del_b[0].payload).expect("welcome B");
        assert_eq!(w_b["resumed"], false);
        assert!(rx_a.try_recv().is_err());
        assert!(kick_rx_a.try_recv().is_err());
    }

    #[test]
    fn web_join_regresyon_ve_avatar_yok() {
        let mut world = World::new();
        let now = Instant::now();

        let (tx1, _rx1) = mpsc::channel(16);
        let (kick_tx1, _kick_rx1) = oneshot::channel();
        let c1 = world.next_conn_id();
        let (pid1, del1) = world
            .handle_join(c1, Some("Ali"), None, None, None, tx1, kick_tx1, now)
            .expect("web katılımı başarılı olmalı");

        let w1: Value = serde_json::from_str(&del1[0].payload).expect("welcome JSON");
        assert_eq!(w1["t"], "welcome");
        assert_eq!(w1["name"], "Ali");
        assert_eq!(w1["resumed"], false);
        assert!(w1.get("avatar").is_none());
        let resume = w1["resume"].as_str().expect("resume").to_owned();

        let s1: Value = serde_json::from_str(&del1[1].payload).expect("state JSON");
        assert!(s1["players"][0].get("avatar").is_none());

        // Kopma ve devam jetonuyla geri dönme
        world.mark_disconnected(&pid1, c1, now);
        assert!(!world.is_empty());

        let (tx2, _rx2) = mpsc::channel(16);
        let (kick_tx2, _kick_rx2) = oneshot::channel();
        let c2 = world.next_conn_id();
        let (pid2, del2) = world
            .handle_join(
                c2,
                Some("BaskaAd"),
                Some(&resume),
                None,
                None,
                tx2,
                kick_tx2,
                now,
            )
            .expect("web resume başarılı olmalı");
        assert_eq!(pid2, pid1);
        let w2: Value = serde_json::from_str(&del2[0].payload).expect("welcome2");
        assert_eq!(w2["resumed"], true);
        assert!(w2.get("avatar").is_none());
    }

    fn dispatch_deliveries(deliveries: Vec<Delivery>) {
        for d in deliveries {
            for tx in d.recipients {
                let _ = tx.try_send(d.payload.clone());
            }
        }
    }

    fn drain_json(rx: &mut mpsc::Receiver<String>) -> Vec<Value> {
        let mut out = Vec::new();
        while let Ok(raw) = rx.try_recv() {
            out.push(serde_json::from_str(&raw).expect("geçerli JSON"));
        }
        out
    }

    fn join_and_sit(
        world: &mut World,
        name: &str,
        masa: usize,
        seat: usize,
        now: Instant,
    ) -> (String, mpsc::Receiver<String>, oneshot::Receiver<()>) {
        let (tx, rx) = mpsc::channel(32);
        let (kick_tx, kick_rx) = oneshot::channel();
        let cid = world.next_conn_id();
        let (pid, _) = world
            .handle_join(cid, Some(name), None, None, None, tx, kick_tx, now)
            .expect("oyuncu katılımı");
        let seat_def = world.tables[masa].seats[seat];
        if let Some(p) = world.players.get_mut(&pid) {
            p.x = seat_def.stand_x;
            p.z = seat_def.stand_z;
        }
        assert!(
            world.handle_sit(&pid, masa, seat).is_some(),
            "masa {masa} koltuk {seat} oturma başarısız"
        );
        (pid, rx, kick_rx)
    }

    #[test]
    fn iki_masada_es_zamanli_oyun_ve_izolasyon() {
        let mut world = World::new();
        let now = Instant::now();

        let mut t0_pids = Vec::new();
        let mut t0_rxs = Vec::new();
        let mut _kicks = Vec::new();
        for s in 0..SEATS_PER_TABLE {
            let (pid, rx, krx) = join_and_sit(&mut world, &format!("M0_{s}"), 0, s, now);
            t0_pids.push(pid);
            t0_rxs.push(rx);
            _kicks.push(krx);
        }

        let mut t1_pids = Vec::new();
        let mut t1_rxs = Vec::new();
        for s in 0..SEATS_PER_TABLE {
            let (pid, rx, krx) = join_and_sit(&mut world, &format!("M1_{s}"), 1, s, now);
            t1_pids.push(pid);
            t1_rxs.push(rx);
            _kicks.push(krx);
        }

        // Ayakta duran izleyici
        let (spec_tx, mut spec_rx) = mpsc::channel(32);
        let (spec_ktx, _spec_krx) = oneshot::channel();
        let spec_cid = world.next_conn_id();
        let (_spec_id, _) = world
            .handle_join(spec_cid, Some("Izci"), None, None, None, spec_tx, spec_ktx, now)
            .expect("izleyici katılımı");

        // İki masada ayrı ayrı oyun başlat (masa 0 takımsız, masa 1 takımlı)
        let d0 = world.handle_okey_start(&t0_pids[0], 0, false, now);
        dispatch_deliveries(d0);
        let d1 = world.handle_okey_start(&t1_pids[0], 1, true, now);
        dispatch_deliveries(d1);

        assert!(world.tables[0].okey.is_some());
        assert!(world.tables[1].okey.is_some());
        assert!(!world.tables[0].okey.as_ref().unwrap().takimli());
        assert!(world.tables[1].okey.as_ref().unwrap().takimli());

        // Masa 0 oyuncuları yalnız masa 0'ı, masa 1 oyuncuları yalnız masa 1'i almış olmalı
        for rx in &mut t0_rxs {
            let msgs = drain_json(rx);
            assert_eq!(msgs.len(), 1);
            assert_eq!(msgs[0]["t"], "okey_durum");
            assert_eq!(msgs[0]["masa"], 0);
            assert_eq!(msgs[0]["takimli"], false);
            assert_eq!(msgs[0]["rol"], "oyuncu");
        }
        for rx in &mut t1_rxs {
            let msgs = drain_json(rx);
            assert_eq!(msgs.len(), 1);
            assert_eq!(msgs[0]["t"], "okey_durum");
            assert_eq!(msgs[0]["masa"], 1);
            assert_eq!(msgs[0]["takimli"], true);
            assert_eq!(msgs[0]["rol"], "oyuncu");
        }
        let spec_msgs = drain_json(&mut spec_rx);
        assert_eq!(spec_msgs.len(), 2);
        assert!(spec_msgs.iter().any(|m| m["masa"] == 0 && m["rol"] == "izleyici"));
        assert!(spec_msgs.iter().any(|m| m["masa"] == 1 && m["rol"] == "izleyici"));

        // Masa 0'da bir hamle yap -> masa 1'in durumu ve alıcıları etkilenmemeli
        let t1_sira_once = world.tables[1].okey.as_ref().unwrap().el.sira();
        let t1_deste_once = world.tables[1].okey.as_ref().unwrap().el.deste().len();
        let t1_kimlik_once = world.tables[1].okey.as_ref().unwrap().el.kimlik();

        let t0_sira = world.tables[0].okey.as_ref().unwrap().el.sira();
        let atilacak = world.tables[0].okey.as_ref().unwrap().el.eller()[t0_sira][0].id;
        let hamle_dels = world.handle_okey_hamle(&t0_pids[t0_sira], Hamle::At { tas: atilacak }, now);
        dispatch_deliveries(hamle_dels);

        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().el.sira(),
            (t0_sira + 1) % OYUNCU_SAYISI
        );
        assert_eq!(world.tables[1].okey.as_ref().unwrap().el.sira(), t1_sira_once);
        assert_eq!(
            world.tables[1].okey.as_ref().unwrap().el.deste().len(),
            t1_deste_once
        );
        assert_eq!(
            world.tables[1].okey.as_ref().unwrap().el.kimlik(),
            t1_kimlik_once
        );
        for rx in &mut t0_rxs {
            let msgs = drain_json(rx);
            assert_eq!(msgs.len(), 1);
            assert_eq!(msgs[0]["masa"], 0);
        }
        for rx in &mut t1_rxs {
            assert!(drain_json(rx).is_empty(), "masa 0 hamlesi masa 1'e gitmemeli");
        }

        // Masa 0'dan biri kalkınca yalnız masa 0 iptal olur; masa 1 devam eder
        let stand_dels = world.handle_stand(&t0_pids[2], now);
        dispatch_deliveries(stand_dels);
        assert!(world.tables[0].okey.is_none());
        assert!(world.tables[1].okey.is_some());
        for rx in &mut t1_rxs {
            let msgs = drain_json(rx);
            assert!(
                !msgs.iter().any(|m| m["t"] == "okey_iptal"),
                "masa 0 iptali masa 1 oyuncularına gitmemeli"
            );
        }
    }

    #[test]
    fn masasiz_sit_ve_okey_start_geriye_uyumlu() {
        use crate::protocol::{parse_client_msg, ClientMsg};

        assert!(matches!(
            parse_client_msg(r#"{"t":"sit","seat":2}"#, SEAT_COUNT, TABLE_COUNT),
            Some(ClientMsg::Sit { masa: 0, seat: 2 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"sit","masa":1,"seat":3}"#, SEAT_COUNT, TABLE_COUNT),
            Some(ClientMsg::Sit { masa: 1, seat: 3 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"sit","masa":1,"koltuk":1}"#, SEAT_COUNT, TABLE_COUNT),
            Some(ClientMsg::Sit { masa: 1, seat: 1 })
        ));
        assert!(
            parse_client_msg(r#"{"t":"sit","masa":9,"seat":0}"#, SEAT_COUNT, TABLE_COUNT).is_none()
        );
        assert!(matches!(
            parse_client_msg(r#"{"t":"okey_start"}"#, SEAT_COUNT, TABLE_COUNT),
            Some(ClientMsg::OkeyStart {
                masa: 0,
                takimli: false
            })
        ));
        assert!(matches!(
            parse_client_msg(
                r#"{"t":"okey_start","masa":1,"takimli":true}"#,
                SEAT_COUNT,
                TABLE_COUNT
            ),
            Some(ClientMsg::OkeyStart {
                masa: 1,
                takimli: true
            })
        ));
    }

    #[test]
    fn takimli_bayragi_oturuma_ve_duruma_gecer() {
        let mut world = World::new();
        let now = Instant::now();
        let mut pids = Vec::new();
        let mut rxs = Vec::new();
        let mut _kicks = Vec::new();
        for s in 0..SEATS_PER_TABLE {
            let (pid, rx, krx) = join_and_sit(&mut world, &format!("T_{s}"), 0, s, now);
            pids.push(pid);
            rxs.push(rx);
            _kicks.push(krx);
        }

        let dels = world.handle_okey_start(&pids[0], 0, true, now);
        dispatch_deliveries(dels);

        let session = world.tables[0].okey.as_ref().expect("oturum kurulmalı");
        assert!(session.takimli());
        assert!(session.el.takimli());
        assert_eq!(okey_kural::takim_arkadasi(0), 2);
        assert_eq!(okey_kural::takim_arkadasi(1), 3);

        let msgs = drain_json(&mut rxs[0]);
        assert_eq!(msgs.len(), 1);
        assert_eq!(msgs[0]["t"], "okey_durum");
        assert_eq!(msgs[0]["masa"], 0);
        assert_eq!(msgs[0]["takimli"], true);
        assert_eq!(msgs[0]["defter"]["takimli"], true);
    }

    fn setup_okey_table(
        world: &mut World,
        masa: usize,
        now: Instant,
    ) -> (
        Vec<String>,
        Vec<mpsc::Receiver<String>>,
        Vec<oneshot::Receiver<()>>,
        String,
        mpsc::Receiver<String>,
        oneshot::Receiver<()>,
    ) {
        let mut pids = Vec::with_capacity(SEATS_PER_TABLE);
        let mut rxs = Vec::with_capacity(SEATS_PER_TABLE);
        let mut kicks = Vec::with_capacity(SEATS_PER_TABLE);
        for s in 0..SEATS_PER_TABLE {
            let (pid, rx, krx) = join_and_sit(world, &format!("O_{masa}_{s}"), masa, s, now);
            pids.push(pid);
            rxs.push(rx);
            kicks.push(krx);
        }
        let (spec_tx, spec_rx) = mpsc::channel(64);
        let (spec_ktx, spec_krx) = oneshot::channel();
        let spec_cid = world.next_conn_id();
        let (spec_id, _) = world
            .handle_join(spec_cid, Some("Izci"), None, None, None, spec_tx, spec_ktx, now)
            .expect("izleyici katılımı");

        let start_dels = world.handle_okey_start(&pids[0], masa, false, now);
        dispatch_deliveries(start_dels);
        (pids, rxs, kicks, spec_id, spec_rx, spec_krx)
    }

    #[test]
    fn sure_uzatma_cekme_ve_acma_isleme_hesabi() {
        use okey_kural::{AcilisTuru, Ceza, CezaTuru, TasId};

        let timing = OkeyTiming::default();
        assert_eq!(timing.turn_base, Duration::from_secs(45));
        assert_eq!(timing.draw_bonus, Duration::from_secs(5));
        assert_eq!(timing.meld_bonus, Duration::from_secs(10));

        // Saf bonus fonksiyonu doğrulaması
        assert_eq!(
            hamle_sure_bonusu(&Hamle::DestedenCek, &[], timing),
            Duration::from_secs(5)
        );
        assert_eq!(
            hamle_sure_bonusu(&Hamle::SoldanAl, &[], timing),
            Duration::from_secs(5)
        );
        assert_eq!(
            hamle_sure_bonusu(&Hamle::Ac { diziler: vec![] }, &[], timing),
            Duration::from_secs(10)
        );
        assert_eq!(
            hamle_sure_bonusu(&Hamle::YeniDizi { taslar: vec![] }, &[], timing),
            Duration::from_secs(10)
        );
        assert_eq!(
            hamle_sure_bonusu(
                &Hamle::Isle {
                    masa_dizi: 0,
                    tas: TasId(1),
                },
                &[],
                timing,
            ),
            Duration::from_secs(10)
        );
        assert_eq!(
            hamle_sure_bonusu(
                &Hamle::OkeyAl {
                    masa_dizi: 0,
                    tas: TasId(1),
                },
                &[],
                timing,
            ),
            Duration::from_secs(10)
        );
        assert_eq!(
            hamle_sure_bonusu(
                &Hamle::CiftIsle {
                    hedef_oyuncu: 1,
                    taslar: [TasId(1), TasId(2)],
                },
                &[],
                timing,
            ),
            Duration::from_secs(10)
        );
        assert_eq!(
            hamle_sure_bonusu(
                &Hamle::OtomatikAc { bloklar: vec![] },
                &[Olay::Acildi {
                    oyuncu: 0,
                    tur: AcilisTuru::SeriVeyaPer,
                    dizi_indeksleri: vec![0],
                    toplam_deger: 105,
                }],
                timing,
            ),
            Duration::from_secs(10)
        );
        assert_eq!(
            hamle_sure_bonusu(
                &Hamle::OtomatikAc { bloklar: vec![] },
                &[Olay::CezaKesildi(Ceza {
                    oyuncu: 0,
                    tur: CezaTuru::HataliAcma,
                    puan: 101,
                })],
                timing,
            ),
            Duration::ZERO
        );
        assert_eq!(
            hamle_sure_bonusu(&Hamle::SoldanGeriBirak, &[], timing),
            Duration::ZERO
        );

        // Gerçek World oturumunda başlangıç 45 sn, At sonrası yeni 45 sn, DestedenCek +5,
        // başarısız OtomatikAc +0, SoldanAl +5, SoldanGeriBirak +0 akışı
        let mut world = World::new();
        let t0 = Instant::now();
        let (pids, mut rxs, _kicks, _spec_id, _spec_rx, _spec_krx) =
            setup_okey_table(&mut world, 0, t0);

        let msgs0 = drain_json(&mut rxs[0]);
        assert_eq!(msgs0.len(), 1);
        assert_eq!(msgs0[0]["t"], "okey_durum");
        assert!(msgs0[0]["sunucu_ms"].is_u64());
        assert!(msgs0[0]["sira_bitis_ms"].is_u64());
        assert_eq!(
            msgs0[0]["sira_bitis_ms"].as_u64().unwrap() - msgs0[0]["sunucu_ms"].as_u64().unwrap(),
            45_000
        );
        assert_eq!(msgs0[0]["dusmus"], serde_json::json!([false, false, false, false]));
        assert!(msgs0[0]["hazir"].is_null());
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().sira_bitis,
            Some(t0 + Duration::from_secs(45))
        );

        // İlk 22 taşlı oyuncu t0 + 10 sn'de taş atar -> yeni sıraya t0 + 55 sn verilir
        let s0 = world.tables[0].okey.as_ref().unwrap().el.sira();
        let t_at0 = t0 + Duration::from_secs(10);
        let tas0 = world.tables[0].okey.as_ref().unwrap().el.eller()[s0][0].id;
        world.handle_okey_hamle(&pids[s0], Hamle::At { tas: tas0 }, t_at0);
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().sira_bitis,
            Some(t_at0 + Duration::from_secs(45))
        );

        // Sıradaki oyuncu DestedenCek yapar -> +5 sn (t_at0 + 50 sn)
        let s1 = world.tables[0].okey.as_ref().unwrap().el.sira();
        let t_cek1 = t0 + Duration::from_secs(15);
        world.handle_okey_hamle(&pids[s1], Hamle::DestedenCek, t_cek1);
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().sira_bitis,
            Some(t_at0 + Duration::from_secs(50))
        );

        // Başarısız OtomatikAc (boş blok -> HataliAcma) süre eklememeli
        let t_hatali = t0 + Duration::from_secs(20);
        world.handle_okey_hamle(&pids[s1], Hamle::OtomatikAc { bloklar: vec![] }, t_hatali);
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().sira_bitis,
            Some(t_at0 + Duration::from_secs(50))
        );

        // s1 taş atar -> s2 için t_at1 + 45 sn
        let t_at1 = t0 + Duration::from_secs(25);
        let tas1 = world.tables[0].okey.as_ref().unwrap().el.eller()[s1][0].id;
        world.handle_okey_hamle(&pids[s1], Hamle::At { tas: tas1 }, t_at1);
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().sira_bitis,
            Some(t_at1 + Duration::from_secs(45))
        );

        // s2 SoldanAl yapar -> +5 sn; SoldanGeriBirak -> +0 sn
        let s2 = world.tables[0].okey.as_ref().unwrap().el.sira();
        let t_sol = t0 + Duration::from_secs(30);
        world.handle_okey_hamle(&pids[s2], Hamle::SoldanAl, t_sol);
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().sira_bitis,
            Some(t_at1 + Duration::from_secs(50))
        );
        world.handle_okey_hamle(&pids[s2], Hamle::SoldanGeriBirak, t0 + Duration::from_secs(32));
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().sira_bitis,
            Some(t_at1 + Duration::from_secs(50))
        );
    }

    #[test]
    fn zaman_asiminda_hamle_ve_ikinci_ardisik_bozulma() {
        use okey_kural::CezaTuru;

        let mut world = World::new();
        let t0 = Instant::now();
        let (pids, mut rxs, _kicks, _spec_id, mut spec_rx, _spec_krx) =
            setup_okey_table(&mut world, 0, t0);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        let s0 = world.tables[0].okey.as_ref().unwrap().el.sira();
        let s0_name = world.tables[0].okey.as_ref().unwrap().oyuncu_adlari[s0].clone();

        // 44. saniyede zaman aşımı olmamalı
        assert!(world.tick_okey(t0 + Duration::from_secs(44)).is_empty());
        assert_eq!(world.tables[0].okey.as_ref().unwrap().el.sira(), s0);

        // 45. saniyede ilk zaman aşımı: Hamle::ZamanAsimi (+202) uygulanır, sıra geçer
        let t1 = t0 + Duration::from_secs(45);
        let dels1 = world.tick_okey(t1);
        dispatch_deliveries(dels1);
        {
            let sess = world.tables[0].okey.as_ref().expect("oyun sürmeli");
            assert_eq!(sess.ardisik_zaman_asimi[s0], 1);
            assert_eq!(sess.el.sira(), (s0 + 1) % OYUNCU_SAYISI);
            assert!(sess
                .el
                .cezalar()
                .iter()
                .any(|c| c.oyuncu == s0 && c.tur == CezaTuru::SureAsimi && c.puan == 202));
            assert_eq!(sess.sira_bitis, Some(t1 + Duration::from_secs(45)));
        }
        for rx in &mut rxs {
            let msgs = drain_json(rx);
            assert!(msgs.iter().any(|m| m["t"] == "okey_durum"));
        }
        assert!(drain_json(&mut spec_rx).iter().any(|m| m["t"] == "okey_durum"));

        // Diğer 3 oyuncu oynar (s1 zaman aşımıyla, s2 ve s3 elle), sıra tekrar s0'a döner
        let t2 = t1 + Duration::from_secs(45);
        dispatch_deliveries(world.tick_okey(t2));
        let s1 = (s0 + 1) % OYUNCU_SAYISI;
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().ardisik_zaman_asimi[s1],
            1
        );

        let mut t = t2;
        for _ in 0..2 {
            t += Duration::from_secs(5);
            let sr = world.tables[0].okey.as_ref().unwrap().el.sira();
            dispatch_deliveries(world.handle_okey_hamle(&pids[sr], Hamle::DestedenCek, t));
            t += Duration::from_secs(1);
            let tas = world.tables[0].okey.as_ref().unwrap().el.eller()[sr][0].id;
            dispatch_deliveries(world.handle_okey_hamle(&pids[sr], Hamle::At { tas }, t));
        }
        assert_eq!(world.tables[0].okey.as_ref().unwrap().el.sira(), s0);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        // s0 ikinci ardışık sırasında da süreyi doldurur -> ZamanAsimi uygulanmaz, okey_bozuldu
        let t_abort = t + Duration::from_secs(45);
        let abort_dels = world.tick_okey(t_abort);
        dispatch_deliveries(abort_dels);

        assert!(world.tables[0].okey.is_none());
        assert!(world.tables[0].occupants.iter().all(|o| o.is_none()));
        for pid in &pids {
            let p = world.players.get(pid).expect("oyuncu dünyada kalmalı");
            assert!(p.seat.is_none());
            assert_eq!(p.anim, "idle");
        }

        for rx in &mut rxs {
            let msgs = drain_json(rx);
            let boz = msgs
                .iter()
                .find(|m| m["t"] == "okey_bozuldu")
                .expect("okey_bozuldu gelmeli");
            assert_eq!(boz["masa"], 0);
            assert_eq!(boz["neden"], "sure_asimi");
            assert_eq!(boz["oyuncu_adi"], s0_name);
            assert!(boz["defter"].is_object());
            // İkinci ardışık zaman aşımında ekstra SureAsimi cezası eklenmemeli
            let s0_sure_ceza_sayisi = boz["defter"]["aktif_cezalar"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|c| c["oyuncu"] == s0 && c["tur"] == "SureAsimi")
                .count();
            assert_eq!(s0_sure_ceza_sayisi, 1);
            assert!(!msgs.iter().any(|m| m["t"] == "okey_iptal"));
        }
        let spec_msgs = drain_json(&mut spec_rx);
        assert!(spec_msgs
            .iter()
            .any(|m| m["t"] == "okey_bozuldu" && m["neden"] == "sure_asimi"));
    }

    #[test]
    fn zaman_asimi_sayaci_manuel_hamlede_sifirlanir() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (pids, _rxs, _kicks, _spec_id, _spec_rx, _spec_krx) =
            setup_okey_table(&mut world, 0, t0);

        let s0 = world.tables[0].okey.as_ref().unwrap().el.sira();
        let t1 = t0 + Duration::from_secs(45);
        world.tick_okey(t1);
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().ardisik_zaman_asimi[s0],
            1
        );

        // Diğer 3 oyuncu oynar, sıra s0'a döner
        let mut t = t1;
        for _ in 0..3 {
            t += Duration::from_secs(2);
            let sr = world.tables[0].okey.as_ref().unwrap().el.sira();
            world.handle_okey_hamle(&pids[sr], Hamle::DestedenCek, t);
            t += Duration::from_secs(1);
            let tas = world.tables[0].okey.as_ref().unwrap().el.eller()[sr][0].id;
            world.handle_okey_hamle(&pids[sr], Hamle::At { tas }, t);
        }
        assert_eq!(world.tables[0].okey.as_ref().unwrap().el.sira(), s0);

        // s0 kendi bir hamlesini (DestedenCek) yapar -> sayaç sıfırlanır ve +5 sn kazanır
        let t_cek = t + Duration::from_secs(1);
        world.handle_okey_hamle(&pids[s0], Hamle::DestedenCek, t_cek);
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().ardisik_zaman_asimi[s0],
            0
        );

        // 45. sn'de henüz dolmamış olmalı (+5 sn nedeniyle 50. sn'de dolar)
        assert!(world.tick_okey(t + Duration::from_secs(45)).is_empty());

        // 50. sn'de zaman aşımı olur ama sayaç sıfırlandığı için oyun bozulmaz, ZamanAsimi uygulanır
        let dels = world.tick_okey(t + Duration::from_secs(50));
        assert!(!dels.is_empty());
        let sess = world.tables[0].okey.as_ref().expect("oyun bozulmamalı");
        assert_eq!(sess.ardisik_zaman_asimi[s0], 1);
        assert_eq!(sess.el.sira(), (s0 + 1) % OYUNCU_SAYISI);
    }

    #[test]
    fn el_sonu_ve_hazir_sayimi_ile_yeni_el() {
        use okey_kural::TurAsamasi;

        let mut world = World::new();
        let t0 = Instant::now();
        let (pids, mut rxs, _kicks, spec_id, mut spec_rx, _spec_krx) =
            setup_okey_table(&mut world, 0, t0);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        // Eli deste bitene kadar oynat
        let mut t = t0;
        let mut guard = 0;
        while world.tables[0]
            .okey
            .as_ref()
            .map_or(false, |s| !s.sonraki_el_bekliyor && !s.oyun.bitti_mi())
            && guard < 300
        {
            guard += 1;
            t += Duration::from_secs(1);
            let (sira, asama, deste_bos, ilk_tas) = {
                let s = world.tables[0].okey.as_ref().unwrap();
                let sr = s.el.sira();
                (
                    sr,
                    s.el.tur_asamasi(),
                    s.el.deste().is_empty(),
                    s.el.eller()[sr][0].id,
                )
            };
            let hamle = if asama == TurAsamasi::Cekme {
                if deste_bos {
                    Hamle::SoldanAlma
                } else {
                    Hamle::DestedenCek
                }
            } else {
                Hamle::At { tas: ilk_tas }
            };
            dispatch_deliveries(world.handle_okey_hamle(&pids[sira], hamle, t));
            // Sınırlı kanal dolmasın: el bitmeden önceki mesajları boşalt.
            let el_bitti = world.tables[0].okey.as_ref().map_or(true, |s| s.sonraki_el_bekliyor);
            if !el_bitti {
                for rx in &mut rxs {
                    drain_json(rx);
                }
                drain_json(&mut spec_rx);
            }
        }

        let bitis_dagitici = {
            let sess = world.tables[0].okey.as_ref().unwrap();
            assert!(sess.sonraki_el_bekliyor);
            assert!(sess.sira_bitis.is_none());
            assert_eq!(sess.hazir, [false; OYUNCU_SAYISI]);
            sess.el.dagitici()
        };

        // Tüm oyuncular ve izleyici okey_el_sonu almış olmalı
        for rx in &mut rxs {
            let msgs = drain_json(rx);
            let el_sonu = msgs
                .iter()
                .rev()
                .find(|m| m["t"] == "okey_el_sonu")
                .expect("okey_el_sonu bekleniyordu");
            assert_eq!(el_sonu["masa"], 0);
            assert_eq!(el_sonu["bitis"], "DesteBitti");
            assert_eq!(el_sonu["oyun_bitti"], false);
            assert_eq!(
                el_sonu["hazir"],
                serde_json::json!([false, false, false, false])
            );
            let durum = msgs
                .iter()
                .rev()
                .find(|m| m["t"] == "okey_durum")
                .expect("okey_durum bekleniyordu");
            assert!(durum["sira_bitis_ms"].is_null());
            assert_eq!(
                durum["hazir"],
                serde_json::json!([false, false, false, false])
            );
        }
        assert!(drain_json(&mut spec_rx)
            .iter()
            .any(|m| m["t"] == "okey_el_sonu" && m["masa"] == 0));

        // El arasında süre işlemez
        assert!(world.tick_okey(t + Duration::from_secs(120)).is_empty());

        // İzleyici okey_hazir gönderirse okey_hata alır
        dispatch_deliveries(world.handle_okey_hazir(&spec_id, Some(0), t + Duration::from_secs(1)));
        assert!(drain_json(&mut spec_rx).iter().any(|m| m["t"] == "okey_hata"));

        // 1., 2., 3. oyuncu hazır -> yayın yapılır, yeni el başlamaz; tekrar gönderim etkisiz
        dispatch_deliveries(world.handle_okey_hazir(&pids[0], Some(0), t + Duration::from_secs(2)));
        assert!(world
            .handle_okey_hazir(&pids[0], Some(0), t + Duration::from_secs(3))
            .is_empty());
        dispatch_deliveries(world.handle_okey_hazir(&pids[1], Some(0), t + Duration::from_secs(4)));
        dispatch_deliveries(world.handle_okey_hazir(&pids[2], Some(0), t + Duration::from_secs(5)));
        {
            let sess = world.tables[0].okey.as_ref().unwrap();
            assert!(sess.sonraki_el_bekliyor);
            assert_eq!(sess.hazir, [true, true, true, false]);
        }
        let msgs0 = drain_json(&mut rxs[0]);
        let son_el_sonu = msgs0
            .iter()
            .rev()
            .find(|m| m["t"] == "okey_el_sonu")
            .unwrap();
        assert_eq!(
            son_el_sonu["hazir"],
            serde_json::json!([true, true, true, false])
        );
        for rx in &mut rxs[1..] {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        // 4. oyuncu hazır -> yeni el anında başlar, süre yeniden 45 sn kurulur
        let t_yeni = t + Duration::from_secs(6);
        dispatch_deliveries(world.handle_okey_hazir(&pids[3], Some(0), t_yeni));
        {
            let sess = world.tables[0].okey.as_ref().unwrap();
            assert!(!sess.sonraki_el_bekliyor);
            assert_eq!(sess.el_no, 2);
            assert_eq!(sess.sira_bitis, Some(t_yeni + Duration::from_secs(45)));
            assert_ne!(sess.el.dagitici(), bitis_dagitici);
        }
        let yeni_msgs = drain_json(&mut rxs[0]);
        let yeni_durum = yeni_msgs
            .iter()
            .rev()
            .find(|m| m["t"] == "okey_durum")
            .expect("yeni el okey_durum bekleniyordu");
        assert!(yeni_durum["hazir"].is_null());
        assert!(yeni_durum["sira_bitis_ms"].is_u64());
        assert_eq!(yeni_durum["gorunum"]["masa"]["durum"], "DevamEdiyor");
    }

    #[test]
    fn baglanti_kopma_dusme_ve_bozulma_gecisleri() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (pids, mut rxs, _kicks, _spec_id, mut spec_rx, _spec_krx) =
            setup_okey_table(&mut world, 0, t0);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        // Ayakta duran başka bir oyuncu (oturma reddi ve 120 sn non-okey devam kontrolü için)
        let (b_tx, _b_rx) = mpsc::channel(32);
        let (b_ktx, _b_krx) = oneshot::channel();
        let b_cid = world.next_conn_id();
        let (bystander_id, _) = world
            .handle_join(b_cid, Some("Misafir"), None, None, None, b_tx, b_ktx, t0)
            .expect("misafir katılımı");

        // Sırası gelmeyen bir koltuğu seç (s0, s1 ve s2 oynarken sırası gelmeyecek olan s3)
        let sira0 = world.tables[0].okey.as_ref().unwrap().el.sira();
        let target_seat = (sira0 + 3) % OYUNCU_SAYISI;
        let target_pid = pids[target_seat].clone();
        let target_name = world.tables[0].okey.as_ref().unwrap().oyuncu_adlari[target_seat].clone();
        let resume_tok = world.players.get(&target_pid).unwrap().resume_token.clone();
        let conn1 = world.players.get(&target_pid).unwrap().conn_id.unwrap();

        // A) 15 sn içinde dönüş: dusmus hiç true olmaz, hamle süresi normal işler
        world.mark_disconnected(&target_pid, conn1, t0);
        assert!(world.tick_okey(t0 + Duration::from_secs(14)).is_empty());
        assert!(!world.tables[0].okey.as_ref().unwrap().dusmus[target_seat]);
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().sira_bitis,
            Some(t0 + Duration::from_secs(45))
        );

        let (tx2, rx2) = mpsc::channel(64);
        let (ktx2, _krx2) = oneshot::channel();
        let conn2 = world.next_conn_id();
        let (res_pid, res_dels) = world
            .handle_join(
                conn2,
                Some(&target_name),
                Some(&resume_tok),
                None,
                None,
                tx2,
                ktx2,
                t0 + Duration::from_secs(14),
            )
            .expect("15 sn içinde dönüş");
        assert_eq!(res_pid, target_pid);
        dispatch_deliveries(res_dels);
        rxs[target_seat] = rx2;
        drain_json(&mut rxs[target_seat]);
        assert!(!world.tables[0].okey.as_ref().unwrap().dusmus[target_seat]);

        // Sırayı ilerlet ki hamle süresi test penceresiyle çakışmasın
        let t1 = t0 + Duration::from_secs(14);
        let tas0 = world.tables[0].okey.as_ref().unwrap().el.eller()[sira0][0].id;
        world.handle_okey_hamle(&pids[sira0], Hamle::At { tas: tas0 }, t1);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        // B) 15 sn sonra dusmus=true, koltuk oturmaya kapalı, 30 sn içinde dönünce dusmus=false
        world.mark_disconnected(&target_pid, conn2, t1);
        let drop_dels = world.tick_okey(t1 + Duration::from_secs(15));
        dispatch_deliveries(drop_dels);
        assert!(world.tables[0].okey.as_ref().unwrap().dusmus[target_seat]);
        let other_seat = (target_seat + 1) % OYUNCU_SAYISI;
        let other_msgs = drain_json(&mut rxs[other_seat]);
        assert!(other_msgs
            .iter()
            .any(|m| m["t"] == "okey_durum" && m["dusmus"][target_seat] == true));

        // Düşme penceresinde o koltuğa başka kimse oturamaz
        let seat_def = world.tables[0].seats[target_seat];
        if let Some(bp) = world.players.get_mut(&bystander_id) {
            bp.x = seat_def.stand_x;
            bp.z = seat_def.stand_z;
        }
        assert!(world.handle_sit(&bystander_id, 0, target_seat).is_none());

        // 44. sn'de (düşmeden 29 sn sonra) hâlâ bozulmamış ve dönebilir
        assert!(world.tick_okey(t1 + Duration::from_secs(44)).is_empty());
        let (tx3, rx3) = mpsc::channel(64);
        let (ktx3, _krx3) = oneshot::channel();
        let conn3 = world.next_conn_id();
        let (res_pid2, res_dels2) = world
            .handle_join(
                conn3,
                Some(&target_name),
                Some(&resume_tok),
                None,
                None,
                tx3,
                ktx3,
                t1 + Duration::from_secs(44),
            )
            .expect("30 sn düşme penceresinde dönüş");
        assert_eq!(res_pid2, target_pid);
        dispatch_deliveries(res_dels2);
        rxs[target_seat] = rx3;
        assert!(!world.tables[0].okey.as_ref().unwrap().dusmus[target_seat]);
        assert_eq!(
            world.players.get(&target_pid).unwrap().seat,
            Some((0, target_seat))
        );
        let other_msgs2 = drain_json(&mut rxs[other_seat]);
        assert!(other_msgs2
            .iter()
            .any(|m| m["t"] == "okey_durum" && m["dusmus"][target_seat] == false));

        // C) 15 + 30 sn dolunca okey_bozuldu { neden:"baglanti" } ve koltuklar boşalır
        let t2 = t1 + Duration::from_secs(44);
        let sr = world.tables[0].okey.as_ref().unwrap().el.sira();
        world.handle_okey_hamle(&pids[sr], Hamle::DestedenCek, t2);
        let tas = world.tables[0].okey.as_ref().unwrap().el.eller()[sr][0].id;
        world.handle_okey_hamle(&pids[sr], Hamle::At { tas }, t2);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        world.mark_disconnected(&target_pid, conn3, t2);
        dispatch_deliveries(world.tick_okey(t2 + Duration::from_secs(15)));
        assert!(world.tables[0].okey.as_ref().unwrap().dusmus[target_seat]);
        // expire_disconnected aktif okey oyuncusuna dokunmamalı
        assert!(world
            .expire_disconnected(t2 + Duration::from_secs(15))
            .is_empty());

        // Hamle süresini t2 + 20'de ilerlet ki t2 + 45'te yalnız bağlantı düşmesi tetiklensin
        let sr2 = world.tables[0].okey.as_ref().unwrap().el.sira();
        let t_mid = t2 + Duration::from_secs(20);
        world.handle_okey_hamle(&pids[sr2], Hamle::DestedenCek, t_mid);
        let tas2 = world.tables[0].okey.as_ref().unwrap().el.eller()[sr2][0].id;
        world.handle_okey_hamle(&pids[sr2], Hamle::At { tas: tas2 }, t_mid);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        let abort_dels = world.tick_okey(t2 + Duration::from_secs(45));
        dispatch_deliveries(abort_dels);

        assert!(world.tables[0].okey.is_none());
        assert!(world.tables[0].occupants.iter().all(|o| o.is_none()));
        assert!(!world.players.contains_key(&target_pid));
        for (i, pid) in pids.iter().enumerate() {
            if i == target_seat {
                continue;
            }
            assert!(world.players.get(pid).unwrap().seat.is_none());
            let msgs = drain_json(&mut rxs[i]);
            let boz = msgs
                .iter()
                .find(|m| m["t"] == "okey_bozuldu")
                .expect("okey_bozuldu bekleniyordu");
            assert_eq!(boz["masa"], 0);
            assert_eq!(boz["neden"], "baglanti");
            assert_eq!(boz["oyuncu_adi"], target_name);
            assert!(boz["defter"].is_object());
            assert!(!msgs.iter().any(|m| m["t"] == "okey_iptal"));
        }
        assert!(drain_json(&mut spec_rx)
            .iter()
            .any(|m| m["t"] == "okey_bozuldu" && m["neden"] == "baglanti"));

        // Masa artık yeni oyuna açık: bystander boşalan koltuğa oturabilir
        assert!(world.handle_sit(&bystander_id, 0, target_seat).is_some());

        // D) Masada olmayan (aktif oyunda olmayan) oyuncunun 120 sn devam davranışı korunur
        let t3 = t2 + Duration::from_secs(50);
        world.handle_stand(&bystander_id, t3);
        world.mark_disconnected(&bystander_id, b_cid, t3);
        world.tick_okey(t3 + Duration::from_secs(45));
        world.expire_disconnected(t3 + Duration::from_secs(45));
        assert!(world.players.contains_key(&bystander_id));
        world.expire_disconnected(t3 + Duration::from_secs(120));
        assert!(!world.players.contains_key(&bystander_id));
    }

    #[test]
    fn zaman_asimi_hamle_hatasinda_oyun_bozulur() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (pids, mut rxs, _kicks, _spec_id, mut spec_rx, _spec_krx) =
            setup_okey_table(&mut world, 0, t0);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        let s0_name = {
            let sess = world.tables[0].okey.as_ref().unwrap();
            sess.oyuncu_adlari[sess.el.sira()].clone()
        };

        // oyun.aktif_el'i kaldırarak hamle_uygula(ZamanAsimi) hata yolunu tetikle
        world.tables[0].okey.as_mut().unwrap().oyun =
            Oyun::bos(VARSAYILAN_EL_SAYISI, 0).expect("boş oyun");

        let t1 = t0 + Duration::from_secs(45);
        let dels = world.tick_okey(t1);
        dispatch_deliveries(dels);

        assert!(world.tables[0].okey.is_none());
        assert!(world.tables[0].occupants.iter().all(|o| o.is_none()));
        for pid in &pids {
            let p = world.players.get(pid).expect("oyuncu dünyada kalmalı");
            assert!(p.seat.is_none());
            assert_eq!(p.anim, "idle");
        }
        for rx in &mut rxs {
            let msgs = drain_json(rx);
            let boz = msgs
                .iter()
                .find(|m| m["t"] == "okey_bozuldu")
                .expect("okey_bozuldu gelmeli");
            assert_eq!(boz["masa"], 0);
            assert_eq!(boz["neden"], "sure_asimi");
            assert_eq!(boz["oyuncu_adi"], s0_name);
            assert!(boz["defter"].is_object());
            assert!(!msgs.iter().any(|m| m["t"] == "okey_iptal"));
        }
        let spec_msgs = drain_json(&mut spec_rx);
        assert!(spec_msgs
            .iter()
            .any(|m| m["t"] == "okey_bozuldu" && m["masa"] == 0 && m["neden"] == "sure_asimi"));
    }

    #[test]
    fn sonraki_el_baslat_hatasinda_hazir_sifirlanir_ve_hata_yayinlanir() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (pids, mut rxs, _kicks, _spec_id, mut spec_rx, _spec_krx) =
            setup_okey_table(&mut world, 0, t0);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        // oyun.aktif_el hâlâ Some iken sonraki_el_bekliyor=true yapıldığında
        // sonraki_el_baslat ElDevamEdiyor hatası döndürür.
        world.tables[0].okey.as_mut().unwrap().sonraki_el_bekliyor = true;

        for (i, pid) in pids.iter().take(3).enumerate() {
            dispatch_deliveries(world.handle_okey_hazir(
                pid,
                Some(0),
                t0 + Duration::from_secs(i as u64 + 1),
            ));
        }
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().hazir,
            [true, true, true, false]
        );
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        // 4. oyuncu hazır dediğinde sonraki_el_baslat hata verir:
        // hazir sıfırlanmalı ve masaya okey_hata yayınlanmalı.
        let t_fail = t0 + Duration::from_secs(4);
        let fail_dels = world.handle_okey_hazir(&pids[3], Some(0), t_fail);
        dispatch_deliveries(fail_dels);

        {
            let sess = world.tables[0].okey.as_ref().expect("oturum korunmalı");
            assert!(sess.sonraki_el_bekliyor);
            assert_eq!(sess.el_no, 1);
            assert_eq!(sess.hazir, [false; OYUNCU_SAYISI]);
        }

        for rx in &mut rxs {
            let msgs = drain_json(rx);
            let hata = msgs
                .iter()
                .find(|m| m["t"] == "okey_hata")
                .expect("okey_hata bekleniyordu");
            assert_eq!(hata["masa"], 0);
            assert_eq!(hata["mesaj"], "Yeni el başlatılamadı.");
            let durum = msgs
                .iter()
                .find(|m| m["t"] == "okey_durum")
                .expect("okey_durum bekleniyordu");
            assert_eq!(
                durum["hazir"],
                serde_json::json!([false, false, false, false])
            );
        }
        let spec_msgs = drain_json(&mut spec_rx);
        assert!(spec_msgs
            .iter()
            .any(|m| m["t"] == "okey_hata" && m["masa"] == 0));

        // Hazır bayrakları sıfırlandığı için oyuncular tekrar Hazırım diyebilmeli
        let t_retry = t0 + Duration::from_secs(5);
        let retry_dels = world.handle_okey_hazir(&pids[0], Some(0), t_retry);
        assert!(!retry_dels.is_empty());
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().hazir,
            [true, false, false, false]
        );

        // Oyun aktif_el olmadan (normal el sonu durumunda) kalan 3 oyuncu hazır deyince yeni el başlar
        world.tables[0].okey.as_mut().unwrap().oyun =
            Oyun::bos(VARSAYILAN_EL_SAYISI, 0).expect("boş oyun");
        for (i, pid) in pids.iter().skip(1).enumerate() {
            dispatch_deliveries(world.handle_okey_hazir(
                pid,
                Some(0),
                t_retry + Duration::from_secs(i as u64 + 1),
            ));
        }
        let sess = world.tables[0].okey.as_ref().unwrap();
        assert!(!sess.sonraki_el_bekliyor);
        assert_eq!(sess.el_no, 2);
    }

    #[test]
    fn discord_katilimci_mutabakati_oturan_bozar_disindakine_dokunmaz() {
        let mut world = World::new();
        let now = Instant::now();

        let mut pids = Vec::with_capacity(SEATS_PER_TABLE);
        let mut rxs = Vec::with_capacity(SEATS_PER_TABLE);
        let mut kicks = Vec::with_capacity(SEATS_PER_TABLE);
        for s in 0..SEATS_PER_TABLE {
            let (tx, rx) = mpsc::channel(32);
            let (ktx, krx) = oneshot::channel();
            let cid = world.next_conn_id();
            let did = format!("disc_{s}");
            let name = format!("D_{s}");
            let (pid, _) = world
                .handle_join(cid, Some(&name), None, Some(&did), None, tx, ktx, now)
                .expect("Discord oyuncu katılımı");
            let seat_def = world.tables[0].seats[s];
            place(&mut world, &pid, seat_def.stand_x, seat_def.stand_z);
            assert!(world.handle_sit(&pid, 0, s).is_some());
            pids.push(pid);
            rxs.push(rx);
            kicks.push(krx);
        }

        // Okey dışı iki Discord oyuncusu: biri salon koltuğunda, biri ayakta
        let (salon_tx, mut salon_rx) = mpsc::channel(32);
        let (salon_ktx, _salon_krx) = oneshot::channel();
        let salon_cid = world.next_conn_id();
        let (salon_pid, _) = world
            .handle_join(
                salon_cid,
                Some("Saloncu"),
                None,
                Some("disc_salon"),
                None,
                salon_tx,
                salon_ktx,
                now,
            )
            .expect("salon oyuncusu");
        let lounge_def = LOUNGE_SEATS[0];
        place(&mut world, &salon_pid, lounge_def.stand_x, lounge_def.stand_z);
        assert!(world.handle_sit_salon(&salon_pid, 0).is_some());

        let (stand_tx, _stand_rx) = mpsc::channel(32);
        let (stand_ktx, _stand_krx) = oneshot::channel();
        let stand_cid = world.next_conn_id();
        let (stand_pid, _) = world
            .handle_join(
                stand_cid,
                Some("Ayakta"),
                None,
                Some("disc_stand"),
                None,
                stand_tx,
                stand_ktx,
                now,
            )
            .expect("ayaktaki oyuncu");

        dispatch_deliveries(world.handle_okey_start(&pids[0], 0, false, now));
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut salon_rx);

        // Okey oyuncularının tamamı listede, salon/ayaktaki listede değil -> değişiklik yok
        let all_okey = vec![
            "disc_0".to_owned(),
            "disc_1".to_owned(),
            "disc_2".to_owned(),
            "disc_3".to_owned(),
        ];
        let ok_res = world.reconcile_discord_participants(&all_okey, now);
        assert!(ok_res.deliveries.is_empty());
        assert!(ok_res.recheck_after.is_none());
        assert!(world.tables[0].okey.is_some());
        assert!(world.players.contains_key(&salon_pid));
        assert_eq!(world.players[&salon_pid].salon, Some(0));
        assert!(world.players.contains_key(&stand_pid));

        // İlk eksik görülüş -> bozulma yok, 2 sn sonrası için kontrol planlanır
        let missing_one = vec![
            "disc_0".to_owned(),
            "disc_2".to_owned(),
            "disc_3".to_owned(),
        ];
        let first_res = world.reconcile_discord_participants(&missing_one, now);
        assert!(first_res.deliveries.is_empty());
        assert_eq!(first_res.recheck_after, Some(PARTICIPANT_MISSING_CONFIRM));
        assert!(world.tables[0].okey.is_some());
        assert!(world.players.contains_key(&pids[1]));
        assert!(kicks[1].try_recv().is_err());

        // 2 sn dolmadan yapılan ikinci kontrol -> hâlâ bozulma yok
        let early_res =
            world.reconcile_discord_participants(&missing_one, now + Duration::from_millis(1999));
        assert!(early_res.deliveries.is_empty());
        assert_eq!(early_res.recheck_after, Some(Duration::from_millis(1)));
        assert!(world.tables[0].okey.is_some());

        // 2 sn sonra yine eksik -> okey_bozuldu { neden: "ayrildi" } ve bağlı oyuncuya kick gider
        let confirm_res =
            world.reconcile_discord_participants(&missing_one, now + PARTICIPANT_MISSING_CONFIRM);
        assert!(confirm_res.recheck_after.is_none());
        dispatch_deliveries(confirm_res.deliveries);

        assert!(world.tables[0].okey.is_none());
        assert!(world.tables[0].occupants.iter().all(|o| o.is_none()));
        assert!(!world.players.contains_key(&pids[1]));

        // Bağlı oyuncu (pids[1]) kaldırılmadan önce join_hata + kick almış olmalı
        let kicked_msgs = drain_json(&mut rxs[1]);
        assert_eq!(kicked_msgs.len(), 1);
        assert_eq!(kicked_msgs[0]["t"], "join_hata");
        assert_eq!(kicked_msgs[0]["mesaj"], KICK_ERR_DISCORD_LEFT);
        assert!(kicks[1].try_recv().is_ok());

        for i in [0, 2, 3] {
            let p = world.players.get(&pids[i]).expect("kalan oyuncu dünyada olmalı");
            assert!(p.seat.is_none());
            assert_eq!(p.anim, "idle");
            let msgs = drain_json(&mut rxs[i]);
            let boz = msgs
                .iter()
                .find(|m| m["t"] == "okey_bozuldu")
                .expect("okey_bozuldu gelmeli");
            assert_eq!(boz["masa"], 0);
            assert_eq!(boz["neden"], "ayrildi");
            assert_eq!(boz["oyuncu_adi"], "D_1");
            assert!(boz["defter"].is_object());
            assert!(!msgs.iter().any(|m| m["t"] == "okey_iptal"));
            assert!(kicks[i].try_recv().is_err());
        }
        // Okey dışı oyuncular dokunulmamış olmalı
        assert!(world.players.contains_key(&salon_pid));
        assert_eq!(world.players[&salon_pid].salon, Some(0));
        assert!(world.players.contains_key(&stand_pid));
    }

    #[test]
    fn discord_katilimci_arada_gorunurse_sifirlanir_ve_404_iki_ardisik_kurali() {
        assert_eq!(PARTICIPANT_MISSING_CONFIRM, Duration::from_secs(2));

        let setup_discord_table = |now: Instant| {
            let mut world = World::new();
            let mut pids = Vec::with_capacity(SEATS_PER_TABLE);
            let mut rxs = Vec::with_capacity(SEATS_PER_TABLE);
            let mut kicks = Vec::with_capacity(SEATS_PER_TABLE);
            for s in 0..SEATS_PER_TABLE {
                let (tx, rx) = mpsc::channel(32);
                let (ktx, krx) = oneshot::channel();
                let cid = world.next_conn_id();
                let did = format!("disc_{s}");
                let name = format!("D_{s}");
                let (pid, _) = world
                    .handle_join(cid, Some(&name), None, Some(&did), None, tx, ktx, now)
                    .expect("Discord katılımı");
                let seat_def = world.tables[0].seats[s];
                place(&mut world, &pid, seat_def.stand_x, seat_def.stand_z);
                assert!(world.handle_sit(&pid, 0, s).is_some());
                pids.push(pid);
                rxs.push(rx);
                kicks.push(krx);
            }
            dispatch_deliveries(world.handle_okey_start(&pids[0], 0, false, now));
            for rx in &mut rxs {
                drain_json(rx);
            }
            (world, pids, rxs, kicks)
        };

        let all_okey = vec![
            "disc_0".to_owned(),
            "disc_1".to_owned(),
            "disc_2".to_owned(),
            "disc_3".to_owned(),
        ];
        let missing_one = vec![
            "disc_0".to_owned(),
            "disc_2".to_owned(),
            "disc_3".to_owned(),
        ];

        // 1) Arada listede görünürse zaman damgası sıfırlanır
        {
            let t0 = Instant::now();
            let (mut world, pids, _rxs, _kicks) = setup_discord_table(t0);

            let r1 = world.reconcile_discord_participants(&missing_one, t0);
            assert!(r1.deliveries.is_empty());
            assert_eq!(r1.recheck_after, Some(PARTICIPANT_MISSING_CONFIRM));

            // 1 sn sonra yeniden listede -> sıfırlanır
            let r_back =
                world.reconcile_discord_participants(&all_okey, t0 + Duration::from_secs(1));
            assert!(r_back.deliveries.is_empty());
            assert!(r_back.recheck_after.is_none());

            // t0 + 2.5 sn'de yeniden eksik -> yeni ilk eksik sayılır, bozulma yok
            let t_again = t0 + Duration::from_millis(2500);
            let r_again = world.reconcile_discord_participants(&missing_one, t_again);
            assert!(r_again.deliveries.is_empty());
            assert_eq!(r_again.recheck_after, Some(PARTICIPANT_MISSING_CONFIRM));
            assert!(world.tables[0].okey.is_some());

            // t_again + 1.999 sn -> hâlâ bozulma yok
            let r_soon = world
                .reconcile_discord_participants(&missing_one, t_again + Duration::from_millis(1999));
            assert!(r_soon.deliveries.is_empty());
            assert!(world.tables[0].okey.is_some());

            // t_again + 2 sn -> bozulur
            let r_done = world
                .reconcile_discord_participants(&missing_one, t_again + PARTICIPANT_MISSING_CONFIRM);
            assert!(!r_done.deliveries.is_empty());
            assert!(world.tables[0].okey.is_none());
            assert!(!world.players.contains_key(&pids[1]));
        }

        // 2) 404 tek seferde bozmaz; arada geçerli liste sıfırlar; 2 sn sonra ardışık 404 bozar + kick
        {
            let t0 = Instant::now();
            let (mut world, pids, mut rxs, mut kicks) = setup_discord_table(t0);

            let r1 = world.reconcile_discord_not_in_instance(t0);
            assert!(r1.deliveries.is_empty());
            assert_eq!(r1.recheck_after, Some(PARTICIPANT_MISSING_CONFIRM));
            assert!(world.has_pending_not_in_instance());
            assert!(world.tables[0].okey.is_some());

            // Geçerli katılımcı listesi 404 sayacını sıfırlar
            let r_ok =
                world.reconcile_discord_participants(&all_okey, t0 + Duration::from_secs(1));
            assert!(r_ok.deliveries.is_empty());
            assert!(!world.has_pending_not_in_instance());

            // Yeni 404 -> tekrar ilk 404, bozulma yok
            let t_404 = t0 + Duration::from_secs(3);
            let r2 = world.reconcile_discord_not_in_instance(t_404);
            assert!(r2.deliveries.is_empty());
            assert_eq!(r2.recheck_after, Some(PARTICIPANT_MISSING_CONFIRM));
            assert!(world.tables[0].okey.is_some());

            // 2 sn dolmadan 404 -> bozulma yok
            let r_early =
                world.reconcile_discord_not_in_instance(t_404 + Duration::from_millis(1999));
            assert!(r_early.deliveries.is_empty());
            assert!(world.tables[0].okey.is_some());

            // 2 sn sonra ikinci 404 -> masa bozulur ve bağlı tetikleyici oyuncu kick alır
            let r_confirm =
                world.reconcile_discord_not_in_instance(t_404 + PARTICIPANT_MISSING_CONFIRM);
            assert!(r_confirm.recheck_after.is_none());
            dispatch_deliveries(r_confirm.deliveries);

            assert!(world.tables[0].okey.is_none());
            assert!(!world.players.contains_key(&pids[0]));
            let kicked_msgs = drain_json(&mut rxs[0]);
            assert_eq!(kicked_msgs.len(), 1);
            assert_eq!(kicked_msgs[0]["t"], "join_hata");
            assert_eq!(kicked_msgs[0]["mesaj"], KICK_ERR_DISCORD_LEFT);
            assert!(kicks[0].try_recv().is_ok());

            let other_msgs = drain_json(&mut rxs[1]);
            assert!(other_msgs
                .iter()
                .any(|m| m["t"] == "okey_bozuldu" && m["neden"] == "ayrildi"));
        }
    }

    #[test]
    fn discord_eksik_ve_404_bayat_damga_pencere_asimi_sifirlanir() {
        let setup_discord_table = |now: Instant| {
            let mut world = World::new();
            let mut pids = Vec::with_capacity(SEATS_PER_TABLE);
            let mut rxs = Vec::with_capacity(SEATS_PER_TABLE);
            let mut kicks = Vec::with_capacity(SEATS_PER_TABLE);
            for s in 0..SEATS_PER_TABLE {
                let (tx, rx) = mpsc::channel(32);
                let (ktx, krx) = oneshot::channel();
                let cid = world.next_conn_id();
                let did = format!("disc_{s}");
                let name = format!("D_{s}");
                let (pid, _) = world
                    .handle_join(cid, Some(&name), None, Some(&did), None, tx, ktx, now)
                    .expect("Discord katılımı");
                let seat_def = world.tables[0].seats[s];
                place(&mut world, &pid, seat_def.stand_x, seat_def.stand_z);
                assert!(world.handle_sit(&pid, 0, s).is_some());
                pids.push(pid);
                rxs.push(rx);
                kicks.push(krx);
            }
            dispatch_deliveries(world.handle_okey_start(&pids[0], 0, false, now));
            for rx in &mut rxs {
                drain_json(rx);
            }
            (world, pids, rxs, kicks)
        };

        let missing_one = vec![
            "disc_0".to_owned(),
            "disc_2".to_owned(),
            "disc_3".to_owned(),
        ];
        let max_window = PARTICIPANT_MISSING_CONFIRM + PARTICIPANT_MISSING_WINDOW_GRACE;
        assert_eq!(max_window, Duration::from_secs(12));

        // 1) Oyuncu damgası: t0 eksik -> t0+60 sn eksik (yeni ilk görülüş, bozulma YOK) -> t0+63 sn eksik (bozulma)
        {
            let t0 = Instant::now();
            let (mut world, pids, mut rxs, mut kicks) = setup_discord_table(t0);

            let r1 = world.reconcile_discord_participants(&missing_one, t0);
            assert!(r1.deliveries.is_empty());
            assert_eq!(r1.recheck_after, Some(PARTICIPANT_MISSING_CONFIRM));
            assert_eq!(world.players[&pids[1]].discord_missing_since, Some(t0));

            let t_stale = t0 + Duration::from_secs(60);
            let r_stale = world.reconcile_discord_participants(&missing_one, t_stale);
            assert!(r_stale.deliveries.is_empty());
            assert_eq!(r_stale.recheck_after, Some(PARTICIPANT_MISSING_CONFIRM));
            assert!(world.tables[0].okey.is_some());
            assert!(world.players.contains_key(&pids[1]));
            assert!(kicks[1].try_recv().is_err());
            assert_eq!(world.players[&pids[1]].discord_missing_since, Some(t_stale));

            let t_confirm = t0 + Duration::from_secs(63);
            let r_confirm = world.reconcile_discord_participants(&missing_one, t_confirm);
            assert!(r_confirm.recheck_after.is_none());
            assert!(!r_confirm.deliveries.is_empty());
            dispatch_deliveries(r_confirm.deliveries);

            assert!(world.tables[0].okey.is_none());
            assert!(!world.players.contains_key(&pids[1]));
            assert!(kicks[1].try_recv().is_ok());
            let msgs = drain_json(&mut rxs[0]);
            assert!(msgs
                .iter()
                .any(|m| m["t"] == "okey_bozuldu" && m["neden"] == "ayrildi" && m["oyuncu_adi"] == "D_1"));
        }

        // 2) 404 oda damgası: t0 404 -> t0+60 sn 404 (yeni ilk görülüş, bozulma YOK) -> t0+63 sn 404 (bozulma)
        {
            let t0 = Instant::now();
            let (mut world, pids, mut rxs, mut kicks) = setup_discord_table(t0);

            let r1 = world.reconcile_discord_not_in_instance(t0);
            assert!(r1.deliveries.is_empty());
            assert_eq!(r1.recheck_after, Some(PARTICIPANT_MISSING_CONFIRM));
            assert_eq!(world.discord_not_in_instance_since, Some(t0));

            let t_stale = t0 + Duration::from_secs(60);
            let r_stale = world.reconcile_discord_not_in_instance(t_stale);
            assert!(r_stale.deliveries.is_empty());
            assert_eq!(r_stale.recheck_after, Some(PARTICIPANT_MISSING_CONFIRM));
            assert!(world.tables[0].okey.is_some());
            assert!(world.players.contains_key(&pids[0]));
            assert!(kicks[0].try_recv().is_err());
            assert_eq!(world.discord_not_in_instance_since, Some(t_stale));

            let t_confirm = t0 + Duration::from_secs(63);
            let r_confirm = world.reconcile_discord_not_in_instance(t_confirm);
            assert!(r_confirm.recheck_after.is_none());
            assert!(!r_confirm.deliveries.is_empty());
            dispatch_deliveries(r_confirm.deliveries);

            assert!(world.tables[0].okey.is_none());
            assert!(world.discord_not_in_instance_since.is_none());
            assert!(!world.players.contains_key(&pids[0]));
            assert!(kicks[0].try_recv().is_ok());
            let msgs = drain_json(&mut rxs[1]);
            assert!(msgs
                .iter()
                .any(|m| m["t"] == "okey_bozuldu" && m["neden"] == "ayrildi"));
        }

        // 3) Sınır kontrolü: tam max_window (12 sn) bozar; max_window + 1 ms yeni ilk görülüş olur
        {
            let t0 = Instant::now();
            let (mut world, _pids, _rxs, _kicks) = setup_discord_table(t0);
            world.reconcile_discord_participants(&missing_one, t0);
            let r_edge = world.reconcile_discord_participants(&missing_one, t0 + max_window);
            assert!(!r_edge.deliveries.is_empty());
            assert!(world.tables[0].okey.is_none());
        }
        {
            let t0 = Instant::now();
            let (mut world, pids, _rxs, _kicks) = setup_discord_table(t0);
            world.reconcile_discord_participants(&missing_one, t0);
            let t_over = t0 + max_window + Duration::from_millis(1);
            let r_over = world.reconcile_discord_participants(&missing_one, t_over);
            assert!(r_over.deliveries.is_empty());
            assert_eq!(r_over.recheck_after, Some(PARTICIPANT_MISSING_CONFIRM));
            assert!(world.tables[0].okey.is_some());
            assert_eq!(world.players[&pids[1]].discord_missing_since, Some(t_over));
        }
        {
            let t0 = Instant::now();
            let (mut world, _pids, _rxs, _kicks) = setup_discord_table(t0);
            world.reconcile_discord_not_in_instance(t0);
            let r_edge = world.reconcile_discord_not_in_instance(t0 + max_window);
            assert!(!r_edge.deliveries.is_empty());
            assert!(world.tables[0].okey.is_none());
        }
        {
            let t0 = Instant::now();
            let (mut world, _pids, _rxs, _kicks) = setup_discord_table(t0);
            world.reconcile_discord_not_in_instance(t0);
            let t_over = t0 + max_window + Duration::from_millis(1);
            let r_over = world.reconcile_discord_not_in_instance(t_over);
            assert!(r_over.deliveries.is_empty());
            assert_eq!(r_over.recheck_after, Some(PARTICIPANT_MISSING_CONFIRM));
            assert!(world.tables[0].okey.is_some());
            assert_eq!(world.discord_not_in_instance_since, Some(t_over));
        }
    }

    #[test]
    fn ikram_ayni_masada_menzilsiz_ve_geriye_uyumlu() {
        let mut world = World::new();
        let t0 = Instant::now();
        // Karşılıklı koltuklar (0 ve 2) arasındaki mesafe 4.0 > TEA_RANGE (3.0)
        let (a, _rxa, _ka) = join_and_sit(&mut world, "Ali", 0, 0, t0);
        let (b, _rxb, _kb) = join_and_sit(&mut world, "Veli", 0, 2, t0);

        let dist = (world.players[&b].x - world.players[&a].x)
            .hypot(world.players[&b].z - world.players[&a].z);
        assert!(dist > TEA_RANGE, "karşılıklı koltuklar TEA_RANGE dışında olmalı");

        let d = world
            .handle_ikram(&a, &b, "cay", t0)
            .expect("aynı okey masasında menzil sınırı olmadan ikram yapılabilmeli");
        let v: Value = serde_json::from_str(&d.payload).expect("tea JSON");
        assert_eq!(v["t"], "tea");
        assert_eq!(v["from"], a);
        assert_eq!(v["to"], b);
        assert_eq!(v["tur"], "cay");
        assert_eq!(world.players[&a].tea_given, 1);

        // Cooldown korunur
        assert!(world
            .handle_ikram(&a, &b, "cay", t0 + Duration::from_secs(1))
            .is_none());
        assert_eq!(world.players[&a].tea_given, 1);

        // Cooldown sonrası eski handle_tea yolu geriye uyumlu olarak ikram{cay}'a yönlenir
        let d2 = world
            .handle_tea(&a, &b, t0 + TEA_COOLDOWN)
            .expect("cooldown sonrası handle_tea çalışmalı");
        let v2: Value = serde_json::from_str(&d2.payload).expect("tea JSON 2");
        assert_eq!(v2["t"], "tea");
        assert_eq!(v2["from"], a);
        assert_eq!(v2["to"], b);
        assert_eq!(v2["tur"], "cay");
        assert_eq!(world.players[&a].tea_given, 2);
    }

    #[test]
    fn ikram_masa_disinda_menzil_kontrolu() {
        let mut world = World::new();
        let t0 = Instant::now();

        // Ayaktaki iki oyuncu: menzil dışı reddedilir, menzil içi kabul edilir
        let (a, _rxa) = join_plain(&mut world, "AyaktaA", t0);
        let (b, _rxb) = join_plain(&mut world, "AyaktaB", t0);
        place(&mut world, &a, 0.0, 8.0);
        place(&mut world, &b, 0.0, 8.0 + TEA_RANGE + 0.5);
        assert!(world.handle_ikram(&a, &b, "cay", t0).is_none());
        assert_eq!(world.players[&a].tea_given, 0);

        place(&mut world, &b, 0.0, 8.0 + TEA_RANGE - 0.5);
        let d = world
            .handle_ikram(&a, &b, "cay", t0)
            .expect("menzil içinde ikram başarılı olmalı");
        let v: Value = serde_json::from_str(&d.payload).expect("tea JSON");
        assert_eq!(v["t"], "tea");
        assert_eq!(v["tur"], "cay");
        assert_eq!(world.players[&a].tea_given, 1);

        // Farklı okey masalarında oturan iki oyuncu (mesafe 7.2 > TEA_RANGE): reddedilir
        let (m0, _rx0, _k0) = join_and_sit(&mut world, "Masa0", 0, 0, t0);
        let (m1, _rx1, _k1) = join_and_sit(&mut world, "Masa1", 1, 0, t0);
        assert!(world.handle_ikram(&m0, &m1, "cay", t0).is_none());

        // Biri masada, biri ayakta: menzil dışı reddedilir, menzil içi kabul edilir
        let (c, _rxc) = join_plain(&mut world, "Gezgin", t0);
        place(&mut world, &c, 0.0, 10.0);
        assert!(world.handle_ikram(&m0, &c, "cay", t0).is_none());
        let m0_pos = (world.players[&m0].x, world.players[&m0].z);
        place(&mut world, &c, m0_pos.0, m0_pos.1 - 1.5);
        assert!(world.handle_ikram(&m0, &c, "cay", t0).is_some());
    }

    #[test]
    fn ikram_bilinmeyen_tur_ve_kendine_ikram_reddi() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (a, _rxa) = join_plain(&mut world, "Ali", t0);
        let (b, _rxb) = join_plain(&mut world, "Veli", t0);
        place(&mut world, &a, 0.0, 8.0);
        place(&mut world, &b, 1.0, 8.0);

        // Bilinmeyen tür reddedilir ve sayacı/cooldown'ı etkilemez
        assert!(world.handle_ikram(&a, &b, "kahve", t0).is_none());
        assert!(world.handle_ikram(&a, &b, "", t0).is_none());
        assert!(world.handle_ikram(&a, &b, "CAY", t0).is_none());
        assert_eq!(world.players[&a].tea_given, 0);

        // Kendine ikram reddedilir (hem ayakta hem masada)
        assert!(world.handle_ikram(&a, &a, "cay", t0).is_none());
        assert!(world.handle_tea(&a, &a, t0).is_none());
        assert_eq!(world.players[&a].tea_given, 0);

        // Reddedilen çağrılar cooldown tüketmediği için hemen geçerli ikram yapılabilir
        assert!(world.handle_ikram(&a, &b, "cay", t0).is_some());
        assert_eq!(world.players[&a].tea_given, 1);
    }

    #[test]
    fn yanci_yalniz_izlenenin_elini_alir_ve_hamle_reddi() {
        let mut world = World::new();
        let now = Instant::now();

        let mut pids = Vec::new();
        let mut rxs = Vec::new();
        let mut _kicks = Vec::new();
        for s in 0..SEATS_PER_TABLE {
            let (pid, rx, krx) = join_and_sit(&mut world, &format!("O_{s}"), 0, s, now);
            pids.push(pid);
            rxs.push(rx);
            _kicks.push(krx);
        }

        dispatch_deliveries(world.handle_okey_start(&pids[0], 0, false, now));
        for rx in &mut rxs {
            drain_json(rx);
        }

        // 5. kişi, 2. koltuğun yanındaki yancı sandalyesine oturur
        let (yanci_id, mut yanci_rx) = join_plain(&mut world, "Yanci", now);
        drain_json(&mut yanci_rx);
        let y_def = world.tables[0].yanci_seats[2];
        place(&mut world, &yanci_id, y_def.stand_x, y_def.stand_z);

        let dels = world.handle_yanci_otur(&yanci_id, 0, 2, now);
        assert!(!dels.is_empty());
        dispatch_deliveries(dels);

        let msgs = drain_json(&mut yanci_rx);
        let state_msg = msgs
            .iter()
            .find(|m| m["t"] == "state")
            .expect("yanci oturunca state yayını gelmeli");
        let y_snap = state_msg["players"]
            .as_array()
            .expect("players")
            .iter()
            .find(|p| p["id"] == yanci_id)
            .expect("yanci snapshot");
        assert!(y_snap["seat"].is_null());
        assert_eq!(y_snap["yanci"]["masa"], 0);
        assert_eq!(y_snap["yanci"]["koltuk"], 2);

        let durum = msgs
            .iter()
            .find(|m| m["t"] == "okey_durum")
            .expect("yanci oturunca okey_durum gelmeli");
        assert_eq!(durum["masa"], 0);
        assert_eq!(durum["rol"], "yanci");
        assert_eq!(durum["izlenen"], 2);
        assert_eq!(durum["gorunum"]["izlenen"], 2);
        assert!(durum["gorunum"].get("el").is_none());
        assert_eq!(durum["gorunum"]["kapali_taslar"], serde_json::json!([]));

        let beklenen_el: Vec<u8> = world.tables[0]
            .okey
            .as_ref()
            .unwrap()
            .el
            .eller()[2]
            .iter()
            .map(|ft| ft.id.0)
            .collect();
        let gelen_el: Vec<u8> = durum["gorunum"]["izlenen_el"]
            .as_array()
            .expect("izlenen_el dizisi")
            .iter()
            .map(|t| t["id"].as_u64().expect("tas id") as u8)
            .collect();
        assert_eq!(gelen_el, beklenen_el);

        // Başka oyuncuların ellerindeki taş kimlikleri yancı görünümüne sızmaz
        for other in [0usize, 1, 3] {
            let diger_id = world.tables[0].okey.as_ref().unwrap().el.eller()[other][0].id.0;
            assert!(!gelen_el.contains(&diger_id));
        }

        // Yancı oyun içi hamle gönderemez; oyun durumu değişmez
        let sira_once = world.tables[0].okey.as_ref().unwrap().el.sira();
        let deste_once = world.tables[0].okey.as_ref().unwrap().el.deste().len();
        let atilacak = TasId(beklenen_el[0]);
        dispatch_deliveries(world.handle_okey_hamle(&yanci_id, Hamle::At { tas: atilacak }, now));
        let err_msgs = drain_json(&mut yanci_rx);
        assert!(err_msgs.iter().any(|m| m["t"] == "okey_hata"));
        assert_eq!(world.tables[0].okey.as_ref().unwrap().el.sira(), sira_once);
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().el.deste().len(),
            deste_once
        );

        // Yancı move ile yer değiştiremez, okey_start/okey_hazir yapamaz
        world.handle_move(&yanci_id, 0.0, 0.0, 0.0, "walk", now + Duration::from_secs(1));
        assert_eq!(world.players[&yanci_id].x, y_def.x);
        assert_eq!(world.players[&yanci_id].z, y_def.z);
        dispatch_deliveries(world.handle_okey_hazir(&yanci_id, Some(0), now));
        assert!(drain_json(&mut yanci_rx).iter().any(|m| m["t"] == "okey_hata"));
    }

    #[test]
    fn yanci_masa_basina_bir_mesafe_dolu_ve_kalkma_kurallari() {
        let mut world = World::new();
        let now = Instant::now();

        // Tüm yancı kalkış noktaları statik kutulara çarpmaz ve SIT_RANGE içindedir
        for t in &world.tables {
            for (i, ys) in t.yanci_seats.iter().enumerate() {
                let (rx, rz) = resolve_boxes_and_clamp(&world.tables, ys.stand_x, ys.stand_z);
                assert!(
                    (rx - ys.stand_x).abs() < 1e-9 && (rz - ys.stand_z).abs() < 1e-9,
                    "masa {} yanci {i} kalkış noktası engelde",
                    t.id
                );
                assert!((ys.x - ys.stand_x).hypot(ys.z - ys.stand_z) <= SIT_RANGE);
            }
        }

        let (p0, _rx0, _k0) = join_and_sit(&mut world, "P0", 0, 0, now);
        let (_p1, _rx1, _k1) = join_and_sit(&mut world, "P1", 0, 1, now);
        let (y1, mut ry1) = join_plain(&mut world, "Y1", now);
        let (y2, _ry2) = join_plain(&mut world, "Y2", now);

        // Boş koltuğa (koltuk 2 boş) yancı oturma reddi
        let y_def2 = world.tables[0].yanci_seats[2];
        place(&mut world, &y1, y_def2.stand_x, y_def2.stand_z);
        assert!(world.handle_yanci_otur(&y1, 0, 2, now).is_empty());

        // Mesafe reddi (koltuk 0 dolu ama y1 uzak)
        place(&mut world, &y1, 10.0, 10.0);
        assert!(world.handle_yanci_otur(&y1, 0, 0, now).is_empty());

        // Yaklaşınca koltuk 0'a yancı oturur
        let y_def0 = world.tables[0].yanci_seats[0];
        place(&mut world, &y1, y_def0.stand_x, y_def0.stand_z);
        assert!(!world.handle_yanci_otur(&y1, 0, 0, now).is_empty());
        assert_eq!(world.players[&y1].yanci, Some((0, 0)));

        // Masa başına 1 yancı: 2. kişi aynı masada başka koltuğa (koltuk 1) oturamaz
        let y_def1 = world.tables[0].yanci_seats[1];
        place(&mut world, &y2, y_def1.stand_x, y_def1.stand_z);
        assert!(world.handle_yanci_otur(&y2, 0, 1, now).is_empty());
        assert_eq!(world.players[&y2].yanci, None);

        // Yancı mevcut kalk yoluyla kalkınca slot boşalır ve 2. kişi oturabilir
        assert!(!world.handle_stand(&y1, now).is_empty());
        assert_eq!(world.players[&y1].yanci, None);
        assert_eq!(world.players[&y1].anim, "idle");
        assert!(world.tables[0].yanci.is_none());

        assert!(!world.handle_yanci_otur(&y2, 0, 1, now).is_empty());
        assert_eq!(world.players[&y2].yanci, Some((0, 1)));

        // Başka koltuktaki oyuncu (p0) kalkarsa koltuk 1'i izleyen y2 lobide kalır;
        // ama izlenen koltuk kalkarsa yancı da kalkar
        world.handle_stand(&p0, now);
        assert_eq!(world.players[&y2].yanci, Some((0, 1)));
        // p0 geri otursun, y2 kalksın, y1 p0'a otursun -> p0 kalkınca y1 otomatik kalkar
        let (sx0, sz0) = (world.tables[0].seats[0].stand_x, world.tables[0].seats[0].stand_z);
        place(&mut world, &p0, sx0, sz0);
        assert!(world.handle_sit(&p0, 0, 0).is_some());
        world.handle_stand(&y2, now);
        place(&mut world, &y1, y_def0.stand_x, y_def0.stand_z);
        assert!(!world.handle_yanci_otur(&y1, 0, 0, now).is_empty());
        world.handle_stand(&p0, now);
        assert_eq!(world.players[&y1].yanci, None);
        assert!(world.tables[0].yanci.is_none());

        // Aktif oyunda oyun bozulunca yancı da otomatik kalkar ve okey_bozuldu alır
        let (sx0, sz0) = (world.tables[0].seats[0].stand_x, world.tables[0].seats[0].stand_z);
        place(&mut world, &p0, sx0, sz0);
        assert!(world.handle_sit(&p0, 0, 0).is_some());
        let (_p2, _rx2, _k2) = join_and_sit(&mut world, "P2", 0, 2, now);
        let (_p3, _rx3, _k3) = join_and_sit(&mut world, "P3", 0, 3, now);
        dispatch_deliveries(world.handle_okey_start(&p0, 0, false, now));
        place(&mut world, &y1, y_def0.stand_x, y_def0.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&y1, 0, 0, now));
        drain_json(&mut ry1);

        dispatch_deliveries(world.abort_okey_table(0, "sure_asimi", 0, false, now));
        assert_eq!(world.players[&y1].yanci, None);
        assert_eq!(world.players[&y1].anim, "idle");
        assert!(world.tables[0].yanci.is_none());
        let boz_msgs = drain_json(&mut ry1);
        assert!(boz_msgs.iter().any(|m| m["t"] == "okey_bozuldu"));
    }

    #[test]
    fn tas_ters_cevirme_sadece_kendi_tasi_ve_yanciya_yansir() {
        let mut world = World::new();
        let now = Instant::now();

        let mut pids = Vec::new();
        let mut rxs = Vec::new();
        let mut _kicks = Vec::new();
        for s in 0..SEATS_PER_TABLE {
            let (pid, rx, krx) = join_and_sit(&mut world, &format!("T_{s}"), 0, s, now);
            pids.push(pid);
            rxs.push(rx);
            _kicks.push(krx);
        }

        dispatch_deliveries(world.handle_okey_start(&pids[0], 0, false, now));
        for rx in &mut rxs {
            drain_json(rx);
        }

        // İlk sıradaki oyuncunun (22 taşlı) yanına yancı otursun; ayrıca ayakta bir izleyici olsun
        let sira = world.tables[0].okey.as_ref().unwrap().el.sira();
        let diger_koltuk = (sira + 1) % OYUNCU_SAYISI;
        let kendi_tas = world.tables[0].okey.as_ref().unwrap().el.eller()[sira][0].id;
        let baska_tas = world.tables[0].okey.as_ref().unwrap().el.eller()[diger_koltuk][0].id;

        let (_izleyici_id, mut izleyici_rx) = join_plain(&mut world, "IzleyiciT", now);
        let (yanci_id, mut yanci_rx) = join_plain(&mut world, "YanciT", now);
        let y_def = world.tables[0].yanci_seats[sira];
        place(&mut world, &yanci_id, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&yanci_id, 0, sira, now));
        // handle_yanci_otur tüm oyunculara state yayını yaptığı için kanalları temizle
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut yanci_rx);
        drain_json(&mut izleyici_rx);

        // Başka oyuncunun taşını çevirme reddedilir
        let bad = world.handle_tas_cevir(&pids[sira], Some(0), baska_tas, true, now);
        assert!(bad.is_empty());
        assert!(world.tables[0].okey.as_ref().unwrap().kapali_taslar[sira].is_empty());

        // Yancı taş çeviremez
        let y_bad = world.handle_tas_cevir(&yanci_id, Some(0), kendi_tas, true, now);
        assert!(y_bad.is_empty());

        // Oyuncu kendi taşını ters çevirir -> yalnız kendisine (onay) ve onu izleyen yancıya gider
        let flip_on = world.handle_tas_cevir(&pids[sira], Some(0), kendi_tas, true, now);
        assert_eq!(flip_on.len(), 2);
        dispatch_deliveries(flip_on);
        for (seat, rx) in rxs.iter_mut().enumerate() {
            let msgs = drain_json(rx);
            if seat == sira {
                assert_eq!(msgs.len(), 1, "çeviren oyuncuya onay gitmeli");
                assert_eq!(msgs[0]["t"], "okey_durum");
                assert_eq!(msgs[0]["rol"], "oyuncu");
                assert_eq!(msgs[0]["kapali_taslar"], serde_json::json!([kendi_tas.0]));
            } else {
                assert!(msgs.is_empty(), "diğer oyunculara bilgi gitmemeli");
            }
        }
        assert!(
            drain_json(&mut izleyici_rx).is_empty(),
            "izleyicilere bilgi gitmemeli"
        );
        let y_msgs = drain_json(&mut yanci_rx);
        assert_eq!(y_msgs.len(), 1);
        assert_eq!(y_msgs[0]["t"], "okey_durum");
        assert_eq!(y_msgs[0]["rol"], "yanci");
        assert_eq!(
            y_msgs[0]["gorunum"]["kapali_taslar"],
            serde_json::json!([kendi_tas.0])
        );

        // Geri çevirir -> çeviren oyuncu ve yancıda kapali_taslar boşalır; diğerlerine gitmez
        let flip_off = world.handle_tas_cevir(&pids[sira], Some(0), kendi_tas, false, now);
        assert_eq!(flip_off.len(), 2);
        dispatch_deliveries(flip_off);
        for (seat, rx) in rxs.iter_mut().enumerate() {
            let msgs = drain_json(rx);
            if seat == sira {
                assert_eq!(msgs.len(), 1);
                assert_eq!(msgs[0]["kapali_taslar"], serde_json::json!([]));
            } else {
                assert!(msgs.is_empty(), "diğer oyunculara bilgi gitmemeli");
            }
        }
        assert!(drain_json(&mut izleyici_rx).is_empty());
        let y_msgs2 = drain_json(&mut yanci_rx);
        assert_eq!(y_msgs2.len(), 1);
        assert_eq!(y_msgs2[0]["gorunum"]["kapali_taslar"], serde_json::json!([]));

        // Yancısı olmayan başka bir oyuncu kendi taşını çevirir -> yalnız kendisine onay gider
        let other_flip = world.handle_tas_cevir(&pids[diger_koltuk], Some(0), baska_tas, true, now);
        assert_eq!(other_flip.len(), 1);
        dispatch_deliveries(other_flip);
        for (seat, rx) in rxs.iter_mut().enumerate() {
            let msgs = drain_json(rx);
            if seat == diger_koltuk {
                assert_eq!(msgs.len(), 1);
                assert_eq!(msgs[0]["kapali_taslar"], serde_json::json!([baska_tas.0]));
            } else {
                assert!(msgs.is_empty(), "diğer oyunculara bilgi gitmemeli");
            }
        }
        assert!(
            drain_json(&mut yanci_rx).is_empty(),
            "başka oyuncuyu izleyen yancıya bilgi gitmemeli"
        );
        assert!(drain_json(&mut izleyici_rx).is_empty());

        // Ters çevrilmiş taş normal hamleyle atılabilir (kural etkisi yok) ve kümeden silinir
        dispatch_deliveries(world.handle_tas_cevir(&pids[sira], Some(0), kendi_tas, true, now));
        drain_json(&mut rxs[sira]);
        drain_json(&mut yanci_rx);
        dispatch_deliveries(world.handle_okey_hamle(&pids[sira], Hamle::At { tas: kendi_tas }, now));
        assert!(world.tables[0].okey.as_ref().unwrap().kapali_taslar[sira].is_empty());
        let after_at_player = drain_json(&mut rxs[sira]);
        assert_eq!(
            after_at_player.last().expect("güncel oyuncu durumu")["kapali_taslar"],
            serde_json::json!([])
        );
        let after_at = drain_json(&mut yanci_rx);
        assert_eq!(
            after_at.last().expect("güncel yancı durumu")["gorunum"]["kapali_taslar"],
            serde_json::json!([])
        );
    }

    #[test]
    fn istaka_dizilim_yalniz_yanciya_gider_tekrarda_yayin_yapmaz() {
        let mut world = World::new();
        let now = Instant::now();
        let (pids, mut rxs, _kicks, spec_id, mut spec_rx, _spec_krx) =
            setup_okey_table(&mut world, 0, now);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        let sira = world.tables[0].okey.as_ref().unwrap().el.sira();
        let diger_koltuk = (sira + 1) % OYUNCU_SAYISI;
        let t0 = world.tables[0].okey.as_ref().unwrap().el.eller()[sira][0].id;
        let t1 = world.tables[0].okey.as_ref().unwrap().el.eller()[sira][1].id;
        let diger_t0 = world.tables[0].okey.as_ref().unwrap().el.eller()[diger_koltuk][0].id;

        // Yancı sira koltuğunun yanına oturur; başlangıçta yuvalar alanı yoktur
        let (yanci_id, mut yanci_rx) = join_plain(&mut world, "YanciD", now);
        let y_def = world.tables[0].yanci_seats[sira];
        place(&mut world, &yanci_id, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&yanci_id, 0, sira, now));
        let init_y_msgs = drain_json(&mut yanci_rx);
        let init_durum = init_y_msgs
            .iter()
            .find(|m| m["t"] == "okey_durum")
            .expect("yancı ilk okey_durum almalı");
        assert!(init_durum.get("yuvalar").is_none());
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        // Oyuncu boşluklu ıstaka dizilimi gönderir -> yalnız o koltuğun yancısı alır
        let mut yuvalar = vec![None; ISTAKA_YUVA_SAYISI];
        yuvalar[1] = Some(t0);
        yuvalar[16] = Some(t1);
        let dels = world.handle_istaka_dizilim(&pids[sira], Some(0), yuvalar.clone(), now);
        assert_eq!(dels.len(), 1, "yalnız izleyen yancıya tek teslimat yapılmalı");
        dispatch_deliveries(dels);

        for rx in &mut rxs {
            assert!(
                drain_json(rx).is_empty(),
                "hiçbir oyuncuya istaka_dizilim yayını gitmemeli"
            );
        }
        assert!(
            drain_json(&mut spec_rx).is_empty(),
            "izleyiciye istaka_dizilim yayını gitmemeli"
        );
        let y_msgs = drain_json(&mut yanci_rx);
        assert_eq!(y_msgs.len(), 1);
        assert_eq!(y_msgs[0]["t"], "okey_durum");
        assert_eq!(y_msgs[0]["rol"], "yanci");
        assert_eq!(y_msgs[0]["izlenen"], sira);
        let gelen_yuvalar = y_msgs[0]["yuvalar"].as_array().expect("yuvalar dizisi");
        assert_eq!(gelen_yuvalar.len(), ISTAKA_YUVA_SAYISI);
        assert!(gelen_yuvalar[0].is_null());
        assert_eq!(gelen_yuvalar[1], serde_json::json!(t0.0));
        assert!(gelen_yuvalar[2].is_null());
        assert_eq!(gelen_yuvalar[16], serde_json::json!(t1.0));

        // Aynı dizilim tekrar gelirse yayın yapılmaz
        assert!(world
            .handle_istaka_dizilim(&pids[sira], Some(0), yuvalar, now)
            .is_empty());
        assert!(drain_json(&mut yanci_rx).is_empty());

        // Yancısı olmayan başka oyuncu dizilim gönderir -> saklanır ama başka koltuğun yancısına sızmaz
        let mut diger_yuvalar = vec![None; ISTAKA_YUVA_SAYISI];
        diger_yuvalar[4] = Some(diger_t0);
        assert!(world
            .handle_istaka_dizilim(&pids[diger_koltuk], Some(0), diger_yuvalar.clone(), now)
            .is_empty());
        assert!(drain_json(&mut yanci_rx).is_empty());
        for rx in &mut rxs {
            assert!(drain_json(rx).is_empty());
        }
        assert!(drain_json(&mut spec_rx).is_empty());

        // Diğer oyuncular ve izleyici okey_sync ile bile yuvalar alanı almaz
        dispatch_deliveries(world.handle_okey_sync(&pids[diger_koltuk], Some(0), now));
        let p_sync = drain_json(&mut rxs[diger_koltuk]);
        assert!(p_sync[0].get("yuvalar").is_none());
        dispatch_deliveries(world.handle_okey_sync(&spec_id, Some(0), now));
        let s_sync = drain_json(&mut spec_rx);
        assert!(s_sync[0].get("yuvalar").is_none());

        // Yancı kalkıp diger_koltuk'un yanına oturunca onun saklı dizilimini hemen alır
        dispatch_deliveries(world.handle_stand(&yanci_id, now));
        drain_json(&mut yanci_rx);
        let y_def_diger = world.tables[0].yanci_seats[diger_koltuk];
        place(&mut world, &yanci_id, y_def_diger.stand_x, y_def_diger.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&yanci_id, 0, diger_koltuk, now));
        let y_msgs2 = drain_json(&mut yanci_rx);
        let durum2 = y_msgs2
            .iter()
            .find(|m| m["t"] == "okey_durum" && m["rol"] == "yanci")
            .expect("yeni koltuğa oturunca okey_durum gelmeli");
        assert_eq!(durum2["izlenen"], diger_koltuk);
        assert_eq!(durum2["yuvalar"][4], serde_json::json!(diger_t0.0));
    }

    #[test]
    fn istaka_dizilim_gecersiz_id_tekrar_ve_yetkisiz_gonderim_reddi() {
        let now = Instant::now();
        let admin_did = "900000000000000099";
        let (mut world, pids, mut rxs, _kicks) = setup_discord_okey_game(&[admin_did], now);
        let (admin_pid, _arx, _ka) = join_discord(&mut world, "Yonetici", admin_did, now);
        let (spec_id, mut spec_rx) = join_plain(&mut world, "IzciD", now);
        let (yanci_id, mut yanci_rx) = join_plain(&mut world, "YanciRed", now);

        let sira = world.tables[0].okey.as_ref().unwrap().el.sira();
        let diger_koltuk = (sira + 1) % OYUNCU_SAYISI;
        let kendi_t0 = world.tables[0].okey.as_ref().unwrap().el.eller()[sira][0].id;
        let baska_t0 = world.tables[0].okey.as_ref().unwrap().el.eller()[diger_koltuk][0].id;

        let y_def = world.tables[0].yanci_seats[sira];
        place(&mut world, &yanci_id, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&yanci_id, 0, sira, now));
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut yanci_rx);
        drain_json(&mut spec_rx);

        // Elde olmayan taş (başka oyuncunun taşı) reddedilir
        assert!(world
            .handle_istaka_dizilim(&pids[sira], Some(0), vec![Some(baska_t0)], now)
            .is_empty());
        // Aynı id iki kez gönderilirse reddedilir
        assert!(world
            .handle_istaka_dizilim(&pids[sira], Some(0), vec![Some(kendi_t0), Some(kendi_t0)], now)
            .is_empty());
        // Uzunluk sınırı (> ISTAKA_YUVA_SAYISI) reddedilir
        assert!(world
            .handle_istaka_dizilim(&pids[sira], Some(0), vec![None; ISTAKA_YUVA_SAYISI + 1], now)
            .is_empty());
        // Yanlış masa reddedilir
        assert!(world
            .handle_istaka_dizilim(&pids[sira], Some(1), vec![Some(kendi_t0)], now)
            .is_empty());
        // Yancı ve izleyici gönderemez
        assert!(world
            .handle_istaka_dizilim(&yanci_id, Some(0), vec![Some(kendi_t0)], now)
            .is_empty());
        assert!(world
            .handle_istaka_dizilim(&spec_id, Some(0), vec![Some(kendi_t0)], now)
            .is_empty());

        assert!(world.tables[0].okey.as_ref().unwrap().istaka_dizilimleri[sira].is_none());
        assert!(drain_json(&mut yanci_rx).is_empty());

        // Admin tarafından kaldırılmış oyuncu (eli korunsa bile) gönderemez
        dispatch_deliveries(world.handle_admin_kaldir(&admin_pid, &pids[sira], now));
        assert!(world.tables[0].okey.as_ref().unwrap().admin_kaldirdi[sira]);
        assert!(world
            .handle_istaka_dizilim(&pids[sira], Some(0), vec![Some(kendi_t0)], now)
            .is_empty());
        assert!(world.tables[0].okey.as_ref().unwrap().istaka_dizilimleri[sira].is_none());
    }

    #[test]
    fn istaka_dizilim_tas_atilinca_duser_ve_yeni_elde_sifirlanir() {
        use okey_kural::TurAsamasi;

        let mut world = World::new();
        let t0 = Instant::now();
        let (pids, mut rxs, _kicks, _spec_id, mut spec_rx, _spec_krx) =
            setup_okey_table(&mut world, 0, t0);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut spec_rx);

        let sira = world.tables[0].okey.as_ref().unwrap().el.sira();
        let tas0 = world.tables[0].okey.as_ref().unwrap().el.eller()[sira][0].id;
        let tas1 = world.tables[0].okey.as_ref().unwrap().el.eller()[sira][1].id;

        let (yanci_id, mut yanci_rx) = join_plain(&mut world, "YanciEl", t0);
        let y_def = world.tables[0].yanci_seats[sira];
        place(&mut world, &yanci_id, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&yanci_id, 0, sira, t0));
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut yanci_rx);
        drain_json(&mut spec_rx);

        let mut yuvalar = vec![None; ISTAKA_YUVA_SAYISI];
        yuvalar[2] = Some(tas0);
        yuvalar[5] = Some(tas1);
        dispatch_deliveries(world.handle_istaka_dizilim(&pids[sira], Some(0), yuvalar, t0));
        drain_json(&mut yanci_rx);

        // Oyuncu tas0'ı atar -> saklı dizilimde 2. yuva None olur, 5. yuva korunur; yancı günceli alır
        dispatch_deliveries(world.handle_okey_hamle(&pids[sira], Hamle::At { tas: tas0 }, t0));
        {
            let sakli = world.tables[0]
                .okey
                .as_ref()
                .unwrap()
                .istaka_dizilimleri[sira]
                .as_ref()
                .expect("dizilim saklı kalmalı");
            assert_eq!(sakli[2], None);
            assert_eq!(sakli[5], Some(tas1));
        }
        let y_after_at = drain_json(&mut yanci_rx);
        let son_durum = y_after_at
            .iter()
            .rev()
            .find(|m| m["t"] == "okey_durum" && m["rol"] == "yanci")
            .expect("atış sonrası yancı durumu");
        assert!(son_durum["yuvalar"][2].is_null());
        assert_eq!(son_durum["yuvalar"][5], serde_json::json!(tas1.0));

        // Eli bitir ve 4 oyuncu hazır deyip yeni eli başlat -> dizilimler sıfırlanır
        let mut t = t0;
        let mut guard = 0;
        while world.tables[0]
            .okey
            .as_ref()
            .map_or(false, |s| !s.sonraki_el_bekliyor && !s.oyun.bitti_mi())
            && guard < 300
        {
            guard += 1;
            t += Duration::from_secs(1);
            let (sr, asama, deste_bos, ilk_tas) = {
                let s = world.tables[0].okey.as_ref().unwrap();
                let sr = s.el.sira();
                (
                    sr,
                    s.el.tur_asamasi(),
                    s.el.deste().is_empty(),
                    s.el.eller()[sr][0].id,
                )
            };
            let hamle = if asama == TurAsamasi::Cekme {
                if deste_bos {
                    Hamle::SoldanAlma
                } else {
                    Hamle::DestedenCek
                }
            } else {
                Hamle::At { tas: ilk_tas }
            };
            dispatch_deliveries(world.handle_okey_hamle(&pids[sr], hamle, t));
            for rx in &mut rxs {
                drain_json(rx);
            }
            drain_json(&mut spec_rx);
            drain_json(&mut yanci_rx);
        }
        assert!(world.tables[0].okey.as_ref().unwrap().sonraki_el_bekliyor);

        for (i, pid) in pids.iter().enumerate() {
            t += Duration::from_secs(1);
            dispatch_deliveries(world.handle_okey_hazir(pid, Some(0), t));
            if i < pids.len() - 1 {
                drain_json(&mut yanci_rx);
            }
        }
        {
            let sess = world.tables[0].okey.as_ref().unwrap();
            assert!(!sess.sonraki_el_bekliyor);
            assert_eq!(sess.el_no, 2);
            assert!(
                sess.istaka_dizilimleri.iter().all(|d| d.is_none()),
                "yeni elde tüm saklı dizilimler sıfırlanmalı"
            );
        }
        let new_hand_y = drain_json(&mut yanci_rx);
        let new_durum = new_hand_y
            .iter()
            .rev()
            .find(|m| m["t"] == "okey_durum" && m["rol"] == "yanci")
            .expect("yeni el yancı durumu");
        assert!(
            new_durum.get("yuvalar").is_none(),
            "yeni elde eski elin yuvaları gönderilmemeli"
        );
    }

    fn mark_session_finished(session: &mut OkeySession) {
        let mut val = serde_json::to_value(&session.oyun).expect("oyun JSON");
        let el_sayisi = val["el_sayisi"].as_u64().expect("el_sayisi");
        val["tamamlanan_el_sayisi"] = serde_json::json!(el_sayisi);
        val["aktif_el"] = Value::Null;
        session.oyun = serde_json::from_value(val).expect("bitmiş oyun");
        assert!(session.oyun.bitti_mi());
    }

    #[test]
    fn yanci_kaldir_yalniz_izlenen_oyuncudan_kabul_ve_izleyici_teslimati() {
        let mut world = World::new();
        let now = Instant::now();
        let (pids, mut rxs, _kicks, stand_id, _spec_rx, _spec_krx) =
            setup_okey_table(&mut world, 0, now);
        let (p_t1, _rx_t1, _k_t1) = join_and_sit(&mut world, "M1_0", 1, 0, now);

        let (yanci_id, mut yanci_rx) = join_plain(&mut world, "YanciK", now);
        let y_def = world.tables[0].yanci_seats[2];
        place(&mut world, &yanci_id, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&yanci_id, 0, 2, now));
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut yanci_rx);

        // İzlenen koltuk dışındaki kimse yancıyı kaldıramaz
        assert!(world.handle_yanci_kaldir(&stand_id, now).is_empty());
        assert!(world.handle_yanci_kaldir(&pids[0], now).is_empty());
        assert!(world.handle_yanci_kaldir(&p_t1, now).is_empty());
        assert!(world.handle_yanci_kaldir(&yanci_id, now).is_empty());
        assert_eq!(world.players[&yanci_id].yanci, Some((0, 2)));
        assert_eq!(world.tables[0].yanci, Some((2, yanci_id.clone())));

        // Yalnız izlenen oyuncu (koltuk 2) kaldırabilir -> yancı kalkar + izleyici görünümü alır
        let dels = world.handle_yanci_kaldir(&pids[2], now);
        assert!(!dels.is_empty());
        dispatch_deliveries(dels);

        assert_eq!(world.players[&yanci_id].yanci, None);
        assert_eq!(world.players[&yanci_id].anim, "idle");
        assert_eq!(
            (world.players[&yanci_id].x, world.players[&yanci_id].z),
            (y_def.stand_x, y_def.stand_z)
        );
        assert!(world.tables[0].yanci.is_none());

        let y_msgs = drain_json(&mut yanci_rx);
        let state_msg = y_msgs
            .iter()
            .find(|m| m["t"] == "state")
            .expect("yancı kalkınca state yayını gelmeli");
        let y_snap = state_msg["players"]
            .as_array()
            .expect("players")
            .iter()
            .find(|p| p["id"] == yanci_id)
            .expect("yancı snapshot");
        assert!(y_snap.get("yanci").is_none());

        let spec_durum = y_msgs
            .iter()
            .find(|m| m["t"] == "okey_durum" && m["masa"] == 0)
            .expect("kaldırılan yancıya izleyici okey_durum gelmeli");
        assert_eq!(spec_durum["rol"], "izleyici");
        assert!(spec_durum["gorunum"].get("izlenen_el").is_none());
        assert!(spec_durum["gorunum"].get("el").is_none());

        // Yancı yokken tekrar çağırmak etkisiz
        assert!(world.handle_yanci_kaldir(&pids[2], now).is_empty());
    }

    #[test]
    fn ikram_ayni_masa_yanci_menzilsiz() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (p0, _rx0, _k0) = join_and_sit(&mut world, "P0", 0, 0, t0);
        let (_p2, _rx2, _k2) = join_and_sit(&mut world, "P2", 0, 2, t0);
        let (m1, _rxm1, _km1) = join_and_sit(&mut world, "M1", 1, 0, t0);

        let (yanci_id, _ry) = join_plain(&mut world, "YanciI", t0);
        let y_def = world.tables[0].yanci_seats[2];
        place(&mut world, &yanci_id, y_def.stand_x, y_def.stand_z);
        assert!(!world.handle_yanci_otur(&yanci_id, 0, 2, t0).is_empty());

        let dist = (world.players[&p0].x - world.players[&yanci_id].x)
            .hypot(world.players[&p0].z - world.players[&yanci_id].z);
        assert!(dist > TEA_RANGE, "karşı taraftaki oyuncu TEA_RANGE dışında olmalı");

        // Aynı masadaki yancı <-> oyuncu menzil sınırı olmadan ikram yapabilir
        assert!(world.handle_ikram(&yanci_id, &p0, "cay", t0).is_some());
        assert!(world.handle_ikram(&p0, &yanci_id, "cay", t0).is_some());

        // Farklı masadaki oyuncuya menzil dışı ikram reddedilir
        assert!(world
            .handle_ikram(&yanci_id, &m1, "cay", t0 + TEA_COOLDOWN)
            .is_none());
    }

    #[test]
    fn bitmis_oturumda_yanci_oturamaz_ve_will_cancel_sadece_aktifte() {
        let mut world = World::new();
        let now = Instant::now();
        let (pids, _rxs, _kicks, _spec_id, _spec_rx, _spec_krx) =
            setup_okey_table(&mut world, 0, now);

        // Aktif oyunda koltuk 1'e yancı otursun
        let (y1, _ry1) = join_plain(&mut world, "Y1", now);
        let y_def1 = world.tables[0].yanci_seats[1];
        place(&mut world, &y1, y_def1.stand_x, y_def1.stand_z);
        assert!(!world.handle_yanci_otur(&y1, 0, 1, now).is_empty());
        assert_eq!(world.players[&y1].yanci, Some((0, 1)));

        // Oturum bitince başka koltuk (0) kalktığında will_cancel=false olduğundan koltuk 1'in yancısı kalır
        mark_session_finished(world.tables[0].okey.as_mut().unwrap());
        world.handle_stand(&pids[0], now);
        assert_eq!(world.players[&y1].yanci, Some((0, 1)));
        assert_eq!(world.tables[0].yanci, Some((1, y1.clone())));

        // Yeniden oturup yeni bitmiş oturumda remove_player ile başka koltuk silindiğinde de koltuk 1'in yancısı kalır
        let seat0 = world.tables[0].seats[0];
        place(&mut world, &pids[0], seat0.stand_x, seat0.stand_z);
        assert!(world.handle_sit(&pids[0], 0, 0).is_some());
        dispatch_deliveries(world.handle_okey_start(&pids[0], 0, false, now));
        mark_session_finished(world.tables[0].okey.as_mut().unwrap());
        world.remove_player(&pids[0]);
        assert_eq!(world.players[&y1].yanci, Some((0, 1)));
        assert_eq!(world.tables[0].yanci, Some((1, y1.clone())));

        // Bitmiş oturumda yeni yancı oturamaz
        let mut world2 = World::new();
        let (_pids2, _rxs2, _kicks2, _spec2, _spec_rx2, _spec_krx2) =
            setup_okey_table(&mut world2, 0, now);
        mark_session_finished(world2.tables[0].okey.as_mut().unwrap());
        let (y2, _ry2) = join_plain(&mut world2, "Y2", now);
        let y2_def = world2.tables[0].yanci_seats[1];
        place(&mut world2, &y2, y2_def.stand_x, y2_def.stand_z);
        assert!(world2.handle_yanci_otur(&y2, 0, 1, now).is_empty());
        assert_eq!(world2.players[&y2].yanci, None);
        assert!(world2.tables[0].yanci.is_none());
    }

    #[test]
    fn remove_player_yanciyi_kaldirinca_izleyici_teslimati_gonderir() {
        let mut world = World::new();
        let now = Instant::now();
        let (t0_pids, _t0_rxs, _t0_kicks, _s0, _srx0, _sk0) =
            setup_okey_table(&mut world, 0, now);
        let (_t1_pids, _t1_rxs, _t1_kicks, _s1, _srx1, _sk1) =
            setup_okey_table(&mut world, 1, now);

        let (yanci_id, mut yanci_rx) = join_plain(&mut world, "YanciRem", now);
        let y_def = world.tables[0].yanci_seats[0];
        place(&mut world, &yanci_id, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&yanci_id, 0, 0, now));
        drain_json(&mut yanci_rx);

        // İzlenen oyuncu silinince yancı kalkar ve aktif diğer masanın izleyici durumunu alır
        dispatch_deliveries(world.remove_player(&t0_pids[0]));
        assert_eq!(world.players[&yanci_id].yanci, None);
        assert!(world.tables[0].yanci.is_none());

        let y_msgs = drain_json(&mut yanci_rx);
        assert!(y_msgs.iter().any(|m| m["t"] == "state"));
        let spec_t1 = y_msgs
            .iter()
            .find(|m| m["t"] == "okey_durum" && m["masa"] == 1)
            .expect("remove_player sonrası kaldırılan yancıya izleyici teslimatı gelmeli");
        assert_eq!(spec_t1["rol"], "izleyici");
    }

    #[test]
    fn tick_ve_mesaj_siniri_tutarli() {
        assert_eq!(TICK_MS, 40);
        let tick_hz = 1000 / TICK_MS as usize;
        assert_eq!(tick_hz, 25);
        // 25 Hz hareket bildirimi MAX_MSG_PER_SEC içinde ikram/okey/ping mesajlarına yer bırakmalı
        assert!(tick_hz < MAX_MSG_PER_SEC);
        assert!(MAX_MSG_PER_SEC - tick_hz >= 5);
    }

    fn join_discord(
        world: &mut World,
        name: &str,
        discord_id: &str,
        now: Instant,
    ) -> (String, mpsc::Receiver<String>, oneshot::Receiver<()>) {
        let (tx, rx) = mpsc::channel(64);
        let (kick_tx, kick_rx) = oneshot::channel();
        let cid = world.next_conn_id();
        let (pid, dels) = world
            .handle_join(
                cid,
                Some(name),
                None,
                Some(discord_id),
                None,
                tx,
                kick_tx,
                now,
            )
            .expect("Discord oyuncu katılımı");
        dispatch_deliveries(dels);
        (pid, rx, kick_rx)
    }

    #[test]
    fn dev_admin_yalniz_acikken_web_oyuncusunu_admin_yapar_botu_asla() {
        let t0 = Instant::now();
        let join_web = |world: &mut World, name: &str| {
            let (tx, rx) = mpsc::channel(64);
            let (kick_tx, kick_rx) = oneshot::channel();
            let cid = world.next_conn_id();
            let (pid, dels) = world
                .handle_join(cid, Some(name), None, None, None, tx, kick_tx, t0)
                .expect("web katılımı");
            dispatch_deliveries(dels);
            (pid, rx, kick_rx)
        };

        // Kapalıyken (varsayılan) web oyuncusu admin değildir
        let mut world = World::with_timing(OkeyTiming::default());
        let (kapali_pid, _rx0, _k0) = join_web(&mut world, "Web0");
        assert!(!world.is_admin(&kapali_pid));
        assert!(!world.is_admin("olmayan-id"));

        // Açıkken bot olmayan oyuncu admin sayılır ve state'te ben_admin gelir
        world.set_dev_admin(true);
        let (pid, mut rx, _k) = join_web(&mut world, "Web1");
        assert!(world.is_admin(&pid));
        assert!(!world.is_admin("olmayan-id"));
        drain_json(&mut rx);
        dispatch_deliveries(world.build_state_deliveries());
        let msgs = drain_json(&mut rx);
        let st = msgs.iter().rev().find(|m| m["t"] == "state").expect("state");
        assert_eq!(st["ben_admin"], true);

        // Admin komutu çalışır; eklenen botlar admin sayılmaz
        dispatch_deliveries(world.handle_admin_bot_ekle(&pid, 0, 2, t0));
        let bot_ids: Vec<String> = world
            .players
            .values()
            .filter(|p| p.bot)
            .map(|p| p.id.clone())
            .collect();
        assert_eq!(bot_ids.len(), 2);
        for b in &bot_ids {
            assert!(!world.is_admin(b));
        }
    }

    fn setup_discord_okey_game(
        admin_ids: &[&str],
        now: Instant,
    ) -> (
        World,
        Vec<String>,
        Vec<mpsc::Receiver<String>>,
        Vec<oneshot::Receiver<()>>,
    ) {
        let admins: HashSet<String> = admin_ids.iter().map(|s| (*s).to_owned()).collect();
        let mut world = World::with_timing_and_admins(OkeyTiming::default(), admins);
        let mut pids = Vec::with_capacity(SEATS_PER_TABLE);
        let mut rxs = Vec::with_capacity(SEATS_PER_TABLE);
        let mut kicks = Vec::with_capacity(SEATS_PER_TABLE);
        for s in 0..SEATS_PER_TABLE {
            let did = format!("90000000000000000{}", s + 1);
            let (pid, rx, krx) = join_discord(&mut world, &format!("D{s}"), &did, now);
            let seat_def = world.tables[0].seats[s];
            place(&mut world, &pid, seat_def.stand_x, seat_def.stand_z);
            let sit_dels = world.handle_sit_deliveries(&pid, 0, s);
            assert!(!sit_dels.is_empty());
            dispatch_deliveries(sit_dels);
            pids.push(pid);
            rxs.push(rx);
            kicks.push(krx);
        }
        let start_dels = world.handle_okey_start(&pids[0], 0, false, now);
        dispatch_deliveries(start_dels);
        for rx in &mut rxs {
            drain_json(rx);
        }
        (world, pids, rxs, kicks)
    }

    #[test]
    fn admin_env_ayristirma_bos_bozuk_bosluklu() {
        assert!(parse_admin_discord_ids("").is_empty());
        assert!(parse_admin_discord_ids("   \t\n  ").is_empty());
        assert!(parse_admin_discord_ids(",,, , ,").is_empty());
        assert!(parse_admin_discord_ids(
            "abc, 12345, 1234567890123456, 123456789012345678901, 99999999999999999999, +900000000000000001, -900000000000000001, 900000000 000000001"
        )
        .is_empty());

        let parsed = parse_admin_discord_ids(
            "  900000000000000001 , bozuk , , 900000000000000002\n, 900000000000000001 , 123 ",
        );
        assert_eq!(parsed.len(), 2);
        assert!(parsed.contains("900000000000000001"));
        assert!(parsed.contains("900000000000000002"));
    }

    #[test]
    fn admin_state_bayragi_yalniz_admine_gider_ve_web_modunda_kapali() {
        let admin_did = "900000000000000001";
        let user_did = "900000000000000002";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let now = Instant::now();

        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Yonetici", admin_did, now);
        let (user_pid, mut user_rx, _ku) = join_discord(&mut world, "Oyuncu", user_did, now);
        // Web oyuncusu adını admin Discord ID'si yapsa bile asla admin olamaz
        let (web_pid, mut web_rx) = join_plain(&mut world, admin_did, now);

        assert!(world.is_admin(&admin_pid));
        assert!(!world.is_admin(&user_pid));
        assert!(!world.is_admin(&web_pid));

        drain_json(&mut admin_rx);
        drain_json(&mut user_rx);
        drain_json(&mut web_rx);

        dispatch_deliveries(world.build_state_deliveries());

        let admin_msgs = drain_json(&mut admin_rx);
        assert_eq!(admin_msgs.len(), 1);
        assert_eq!(admin_msgs[0]["t"], "state");
        assert_eq!(admin_msgs[0]["ben_admin"], true);
        assert!(admin_msgs[0]["engellenenler"].is_array());

        let user_msgs = drain_json(&mut user_rx);
        assert_eq!(user_msgs.len(), 1);
        assert_eq!(user_msgs[0]["t"], "state");
        assert!(user_msgs[0].get("ben_admin").is_none());
        assert!(user_msgs[0].get("engellenenler").is_none());
        for p in user_msgs[0]["players"].as_array().expect("players") {
            assert!(p.get("discord_id").is_none());
            assert!(p.get("engelli").is_none());
        }

        let web_msgs = drain_json(&mut web_rx);
        assert_eq!(web_msgs.len(), 1);
        assert!(web_msgs[0].get("ben_admin").is_none());
        assert!(web_msgs[0].get("engellenenler").is_none());

        // Boş admin listeli normal web dünyasında kimse admin değil
        let mut web_world = World::new();
        let (wp, _) = join_plain(&mut web_world, "WebAdminTaklidi", now);
        assert!(!web_world.is_admin(&wp));
    }

    #[test]
    fn admin_yetkisiz_mesajlar_sessizce_yok_sayilir() {
        let now = Instant::now();
        let (mut world, pids, mut rxs, _kicks) =
            setup_discord_okey_game(&["900000000000000099"], now);
        let (bystander, mut b_rx, _kb) =
            join_discord(&mut world, "Bystander", "900000000000000005", now);
        let (web_user, mut w_rx) = join_plain(&mut world, "WebKullanici", now);
        drain_json(&mut b_rx);
        drain_json(&mut w_rx);
        for rx in &mut rxs {
            drain_json(rx);
        }

        // Koltuk 1 düşme penceresine girsin
        let c1 = world.players[&pids[1]].conn_id.expect("c1");
        world.mark_disconnected(&pids[1], c1, now);
        dispatch_deliveries(world.tick_okey(now + Duration::from_secs(15)));
        assert!(world.tables[0].okey.as_ref().unwrap().dusmus[1]);
        for rx in &mut rxs {
            drain_json(rx);
        }

        drain_json(&mut b_rx);
        drain_json(&mut w_rx);

        for unauthorized in [&pids[0], &bystander, &web_user] {
            assert!(world.handle_admin_kaldir(unauthorized, &pids[2], now).is_empty());
            assert!(world
                .handle_admin_engelle(unauthorized, "900000000000000003", true)
                .is_empty());
            assert!(world
                .handle_admin_oturt(unauthorized, 0, 1, &bystander, now)
                .is_empty());
            assert!(world.handle_admin_boz(unauthorized, 0, now).is_empty());
        }

        // Hiçbir yan etki veya cevap olmamalı
        assert!(world.has_active_okey_game());
        assert_eq!(world.players[&pids[2]].seat, Some((0, 2)));
        assert!(world.tables[0].okey.as_ref().unwrap().dusmus[1]);
        assert!(world.blocked_discord_ids.is_empty());
        assert!(drain_json(&mut b_rx).is_empty());
        assert!(drain_json(&mut w_rx).is_empty());
        assert!(drain_json(&mut rxs[0]).is_empty());
    }

    #[test]
    fn admin_kaldir_lobide_yancida_ve_aktif_oyunda_calisir() {
        let now = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, _arx, _ka) = join_discord(&mut world, "Admin", admin_did, now);
        let (p_lobby, mut rx_lobby, _kl) =
            join_discord(&mut world, "Lobici", "900000000000000002", now);
        let seat0 = world.tables[0].seats[0];
        place(&mut world, &p_lobby, seat0.stand_x, seat0.stand_z);
        assert!(!world.handle_sit_deliveries(&p_lobby, 0, 0).is_empty());
        drain_json(&mut rx_lobby);

        // 1) Lobide oturan oyuncuyu anında kaldır
        let dels = world.handle_admin_kaldir(&admin_pid, &p_lobby, now);
        assert!(!dels.is_empty());
        dispatch_deliveries(dels);
        assert_eq!(world.players[&p_lobby].seat, None);
        assert!(world.tables[0].occupants[0].is_none());
        let lobby_msgs = drain_json(&mut rx_lobby);
        assert!(lobby_msgs.iter().any(|m| m["t"] == "state"));
        assert!(lobby_msgs.iter().any(|m| m["t"] == "okey_hata"));

        // 2) Aktif oyunda yancıyı kaldır -> yalnız yancı kalkar, oyun devam eder
        let (mut world2, pids, mut rxs, _kicks) = setup_discord_okey_game(&[admin_did], now);
        let (yanci_pid, mut y_rx, _ky) =
            join_discord(&mut world2, "Yanci", "900000000000000005", now);
        let y_def = world2.tables[0].yanci_seats[2];
        place(&mut world2, &yanci_pid, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world2.handle_yanci_otur(&yanci_pid, 0, 2, now));
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut y_rx);

        let dels_yanci = world2.handle_admin_kaldir(&pids[0], &yanci_pid, now);
        assert!(!dels_yanci.is_empty());
        dispatch_deliveries(dels_yanci);
        assert_eq!(world2.players[&yanci_pid].yanci, None);
        assert!(world2.tables[0].yanci.is_none());
        assert!(world2.tables[0].okey.is_some(), "yancı kalkınca aktif oyun sürmeli");
        let y_kick_msgs = drain_json(&mut y_rx);
        assert!(y_kick_msgs.iter().any(|m| m["t"] == "okey_hata"));
        assert!(!y_kick_msgs.iter().any(|m| m["t"] == "okey_bozuldu" || m["t"] == "okey_iptal"));
        for rx in &mut rxs {
            drain_json(rx);
        }

        // 3) Aktif oyunda oturan katılımcıyı kaldır -> oyun bozulmaz, el ve koltuk korunur; yalnız hedef ve onu izleyen yancı kalkar
        place(&mut world2, &yanci_pid, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world2.handle_yanci_otur(&yanci_pid, 0, 2, now));
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut y_rx);

        let hand2_before = world2.tables[0].okey.as_ref().unwrap().el.eller()[2].clone();
        let seat2_def = world2.tables[0].seats[2];
        let dels2 = world2.handle_admin_kaldir(&pids[0], &pids[2], now);
        assert!(!dels2.is_empty());
        dispatch_deliveries(dels2);
        assert!(world2.tables[0].okey.is_some(), "aktif oyunda admin_kaldir oyunu bozmamalı");
        assert!(world2.tables[0].occupants[2].is_none());
        assert_eq!(world2.players[&pids[2]].seat, None);
        assert_eq!(
            (world2.players[&pids[2]].x, world2.players[&pids[2]].z),
            (seat2_def.stand_x, seat2_def.stand_z)
        );
        assert!(world2.tables[0].yanci.is_none());
        assert_eq!(world2.players[&yanci_pid].yanci, None);
        {
            let sess = world2.tables[0].okey.as_ref().unwrap();
            assert_eq!(sess.el.eller()[2], hand2_before);
            assert!(sess.dusmus[2]);
            assert!(sess.admin_kaldirdi[2]);
            assert!(sess.kopma_zamani[2].is_none());
        }
        for (i, pid) in pids.iter().enumerate() {
            if i != 2 {
                assert_eq!(world2.players[pid].seat, Some((0, i)));
            }
            let msgs = drain_json(&mut rxs[i]);
            assert!(
                !msgs.iter().any(|m| m["t"] == "okey_bozuldu" || m["t"] == "okey_iptal"),
                "aktif oyunda admin_kaldir oyunu bozmamalı"
            );
            let durum = msgs
                .iter()
                .rev()
                .find(|m| m["t"] == "okey_durum")
                .expect("okey_durum yayınlanmalı");
            assert_eq!(durum["dusmus"][2], true);
            assert_eq!(durum["admin_kaldirdi"][2], true);
            if i == 2 {
                assert!(msgs.iter().any(|m| m["t"] == "okey_hata"));
            }
        }
        let y_msgs = drain_json(&mut y_rx);
        assert!(!y_msgs.iter().any(|m| m["t"] == "okey_bozuldu" || m["t"] == "okey_iptal"));
    }

    #[test]
    fn admin_kaldir_eli_korur_suresiz_donar_ve_ayni_oyuncu_donunce_devam_eder() {
        let t0 = Instant::now();
        let admin_did = "900000000000000099";
        let (mut world, pids, mut rxs, _kicks) = setup_discord_okey_game(&[admin_did], t0);
        let (admin_pid, _arx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let (outsider, _orx) = join_plain(&mut world, "Ucuncu", t0);

        let sira = world.tables[0].okey.as_ref().unwrap().el.sira();
        let hand_before = world.tables[0].okey.as_ref().unwrap().el.eller()[sira].clone();
        let seat_def = world.tables[0].seats[sira];

        // 15 sn geçtikten sonra (kalan 30 sn) admin sıradaki oyuncuyu kaldırır
        let t1 = t0 + Duration::from_secs(15);
        let dels = world.handle_admin_kaldir(&admin_pid, &pids[sira], t1);
        assert!(!dels.is_empty());
        dispatch_deliveries(dels);
        for rx in &mut rxs {
            drain_json(rx);
        }

        assert_eq!(world.players[&pids[sira]].seat, None);
        assert_eq!(
            (world.players[&pids[sira]].x, world.players[&pids[sira]].z),
            (seat_def.stand_x, seat_def.stand_z)
        );
        {
            let sess = world.tables[0].okey.as_ref().expect("oyun bozulmamalı");
            assert_eq!(sess.el.eller()[sira], hand_before);
            assert_eq!(sess.el.sira(), sira);
            assert!(sess.dusmus[sira]);
            assert!(sess.admin_kaldirdi[sira]);
            assert!(sess.kopma_zamani[sira].is_none());
            assert!(sess.sira_bitis.is_none());
            assert_eq!(sess.donmus_sira_kalan, Some(Duration::from_secs(30)));
        }

        // Uzun süre geçse bile zaman aşımı hamlesi çalışmaz ve oyun bozulmaz
        assert!(world.tick_okey(t1 + Duration::from_secs(600)).is_empty());
        {
            let sess = world.tables[0].okey.as_ref().expect("oyun hâlâ sürmeli");
            assert_eq!(sess.el.sira(), sira);
            assert_eq!(sess.ardisik_zaman_asimi[sira], 0);
            assert!(sess.el.cezalar().is_empty());
        }

        // Ayakta duran kaldırılmış oyuncu oturmadan hamle yapamaz
        let tas0 = hand_before[0].id;
        dispatch_deliveries(world.handle_okey_hamle(&pids[sira], Hamle::At { tas: tas0 }, t1));
        assert!(drain_json(&mut rxs[sira]).iter().any(|m| m["t"] == "okey_hata"));
        assert_eq!(world.tables[0].okey.as_ref().unwrap().el.sira(), sira);

        // Kaldırılan oyuncu (eli korunuyor) başka koltuğun yancısı olup o eli göremez
        let diger = (sira + 1) % 4;
        let ydef = world.tables[0].yanci_seats[diger];
        place(&mut world, &pids[sira], ydef.stand_x, ydef.stand_z);
        assert!(world.handle_yanci_otur(&pids[sira], 0, diger, t1).is_empty());
        assert_eq!(world.players[&pids[sira]].yanci, None);
        assert!(world.tables[0].yanci.is_none());

        // Admin olmayan üçüncü kişi bu rezerve koltuğa oturamaz
        place(&mut world, &outsider, seat_def.stand_x, seat_def.stand_z);
        assert!(world
            .handle_sit_deliveries_at(&outsider, 0, sira, t1 + Duration::from_secs(10))
            .is_empty());
        assert_eq!(world.players[&outsider].seat, None);

        // Aynı oyuncu normal sit ile koltuğa dönünce kalan 30 sn ile devam eder
        let t2 = t1 + Duration::from_secs(600);
        place(&mut world, &pids[sira], seat_def.stand_x, seat_def.stand_z);
        let return_dels = world.handle_sit_deliveries_at(&pids[sira], 0, sira, t2);
        assert!(!return_dels.is_empty());
        dispatch_deliveries(return_dels);

        assert_eq!(world.players[&pids[sira]].seat, Some((0, sira)));
        assert_eq!(
            world.tables[0].occupants[sira].as_deref(),
            Some(pids[sira].as_str())
        );
        {
            let sess = world.tables[0].okey.as_ref().unwrap();
            assert!(!sess.dusmus[sira]);
            assert!(!sess.admin_kaldirdi[sira]);
            assert!(sess.donmus_sira_kalan.is_none());
            assert_eq!(sess.sira_bitis, Some(t2 + Duration::from_secs(30)));
            assert_eq!(sess.el.eller()[sira], hand_before);
        }
        let ret_msgs = drain_json(&mut rxs[sira]);
        assert!(ret_msgs
            .iter()
            .any(|m| m["t"] == "okey_durum" && m["rol"] == "oyuncu" && m["dusmus"][sira] == false));

        // 29. sn'de henüz zaman aşımı yok; oyuncu kendi hamlesiyle devam edebilir
        assert!(world.tick_okey(t2 + Duration::from_secs(29)).is_empty());
        let move_dels = world.handle_okey_hamle(
            &pids[sira],
            Hamle::At { tas: tas0 },
            t2 + Duration::from_secs(29),
        );
        assert!(!move_dels.is_empty());
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().el.sira(),
            (sira + 1) % OYUNCU_SAYISI
        );
    }

    #[test]
    fn admin_kaldir_sonrasi_admin_oturt_ile_baskasi_devralir() {
        let t0 = Instant::now();
        let admin_did = "900000000000000099";
        let (mut world, pids, mut rxs, _kicks) = setup_discord_okey_game(&[admin_did], t0);
        let (admin_pid, _arx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let (yedek_pid, mut yedek_rx) = join_plain(&mut world, "Devralan", t0);

        let sira = world.tables[0].okey.as_ref().unwrap().el.sira();
        let hand_before = world.tables[0].okey.as_ref().unwrap().el.eller()[sira].clone();
        let seat_def = world.tables[0].seats[sira];

        // 20 sn geçince (kalan 25 sn) admin kaldırır
        let t1 = t0 + Duration::from_secs(20);
        dispatch_deliveries(world.handle_admin_kaldir(&admin_pid, &pids[sira], t1));
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut yedek_rx);

        // Yedek normal sit ile oturamaz
        place(&mut world, &yedek_pid, seat_def.stand_x, seat_def.stand_z);
        assert!(world
            .handle_sit_deliveries_at(&yedek_pid, 0, sira, t1 + Duration::from_secs(5))
            .is_empty());

        // Admin admin_oturt ile yedek oyuncuyu koltuğa oturtur -> eli ve kalan 25 sn'yi devralır
        let t2 = t1 + Duration::from_secs(120);
        let oturt_dels = world.handle_admin_oturt(&admin_pid, 0, sira, &yedek_pid, t2);
        assert!(!oturt_dels.is_empty());
        dispatch_deliveries(oturt_dels);

        assert_eq!(world.players[&yedek_pid].seat, Some((0, sira)));
        assert_eq!(world.players[&pids[sira]].seat, None);
        assert_eq!(
            world.tables[0].occupants[sira].as_deref(),
            Some(yedek_pid.as_str())
        );
        {
            let sess = world.tables[0].okey.as_ref().expect("oyun sürmeli");
            assert_eq!(sess.oyuncu_idleri[sira], yedek_pid);
            assert_eq!(sess.oyuncu_adlari[sira], "Devralan");
            assert!(!sess.dusmus[sira]);
            assert!(!sess.admin_kaldirdi[sira]);
            assert!(sess.donmus_sira_kalan.is_none());
            assert_eq!(sess.sira_bitis, Some(t2 + Duration::from_secs(25)));
            assert_eq!(sess.el.eller()[sira], hand_before);
        }

        let y_msgs = drain_json(&mut yedek_rx);
        assert!(y_msgs
            .iter()
            .any(|m| m["t"] == "okey_durum" && m["rol"] == "oyuncu" && m["dusmus"][sira] == false));

        // 24 sn'de süre dolmaz; yedek hamle yapıp oyunu ilerletebilir
        assert!(world.tick_okey(t2 + Duration::from_secs(24)).is_empty());
        let tas = hand_before[0].id;
        let hamle_dels = world.handle_okey_hamle(
            &yedek_pid,
            Hamle::At { tas },
            t2 + Duration::from_secs(24),
        );
        assert!(!hamle_dels.is_empty());
        assert_eq!(
            world.tables[0].okey.as_ref().unwrap().el.sira(),
            (sira + 1) % OYUNCU_SAYISI
        );
    }

    #[test]
    fn admin_kaldir_sirada_olmayan_koltuga_sira_gelince_donar() {
        let t0 = Instant::now();
        let admin_did = "900000000000000099";
        let (mut world, pids, _rxs, _kicks) = setup_discord_okey_game(&[admin_did], t0);
        let (admin_pid, _arx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);

        let sira = world.tables[0].okey.as_ref().unwrap().el.sira();
        let next_seat = (sira + 1) % OYUNCU_SAYISI;

        // Sıradaki değil, bir sonraki koltuk kaldırılır
        world.handle_admin_kaldir(&admin_pid, &pids[next_seat], t0 + Duration::from_secs(5));
        assert!(world.tables[0].okey.as_ref().unwrap().sira_bitis.is_some());

        // Sıradaki oyuncu taş atınca sıra kaldırılan koltuğa geçer ve süre donar
        let tas = world.tables[0].okey.as_ref().unwrap().el.eller()[sira][0].id;
        let t1 = t0 + Duration::from_secs(10);
        world.handle_okey_hamle(&pids[sira], Hamle::At { tas }, t1);
        {
            let sess = world.tables[0].okey.as_ref().unwrap();
            assert_eq!(sess.el.sira(), next_seat);
            assert!(sess.sira_bitis.is_none());
            assert_eq!(sess.donmus_sira_kalan, Some(OkeyTiming::default().turn_base));
        }

        // Uzun süre geçse bile zaman aşımı olmaz
        assert!(world.tick_okey(t1 + Duration::from_secs(600)).is_empty());
        assert_eq!(world.tables[0].okey.as_ref().unwrap().el.sira(), next_seat);
    }

    #[test]
    fn admin_kaldir_suresi_gecmis_siradaki_icin_alt_sinir_uygular() {
        let t0 = Instant::now();
        let admin_did = "900000000000000099";
        let (mut world, pids, _rxs, _kicks) = setup_discord_okey_game(&[admin_did], t0);
        let (admin_pid, _arx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let sira = world.tables[0].okey.as_ref().unwrap().el.sira();
        let turn_base = OkeyTiming::default().turn_base;

        // Son tarih geçmiş ama tick işlememiş: kalan 0 yerine alt sınır donar
        let t1 = t0 + turn_base + Duration::from_secs(5);
        world.handle_admin_kaldir(&admin_pid, &pids[sira], t1);
        let sess = world.tables[0].okey.as_ref().unwrap();
        assert_eq!(sess.donmus_sira_kalan, Some(MIN_DONMUS_SIRA_KALAN));
        assert!(sess.sira_bitis.is_none());
    }

    #[test]
    fn admin_oturt_ayni_masanin_yancisini_reddeder() {
        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let (mut world, pids, _rxs, _kicks) = setup_discord_okey_game(&[admin_did], t0);
        let (admin_pid, _arx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let (y_pid, mut y_rx, _ky) = join_discord(&mut world, "Yanci", "900000000000000005", t0);
        drain_json(&mut y_rx);

        // Koltuk 2 admin tarafından boşaltılır
        world.handle_admin_kaldir(&admin_pid, &pids[2], t0);
        assert!(world.tables[0].okey.as_ref().unwrap().admin_kaldirdi[2]);

        // Aynı masada koltuk 1'i izleyen yancı koltuk 2'ye oturtulamaz
        let y_def = world.tables[0].yanci_seats[1];
        place(&mut world, &y_pid, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&y_pid, 0, 1, t0));
        assert!(world.players[&y_pid].yanci.is_some());
        assert!(world
            .handle_admin_oturt(&admin_pid, 0, 2, &y_pid, t0)
            .is_empty());
        assert!(world.players[&y_pid].yanci.is_some());
        assert_eq!(world.players[&y_pid].seat, None);
        // release_seat koltuğu boşaltır; el ise pids[2]'ye ait kalır
        assert!(world.tables[0].occupants[2].is_none());
        assert_eq!(world.tables[0].okey.as_ref().unwrap().oyuncu_idleri[2], pids[2]);
    }

    #[test]
    fn admin_oturt_yancilik_gecmisi_olanlari_reddeder() {
        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let (mut world, pids, _rxs, _kicks) = setup_discord_okey_game(&[admin_did], t0);
        let (admin_pid, _arx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let (y_pid, mut y_rx, _ky) = join_discord(&mut world, "Yanci", "900000000000000005", t0);
        drain_json(&mut y_rx);

        let y_def = world.tables[0].yanci_seats[1];
        place(&mut world, &y_pid, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&y_pid, 0, 1, t0));
        assert!(world.players[&y_pid].yanci.is_some());
        // Yancı kalkar, sonra admin koltuk 2'yi boşaltır
        dispatch_deliveries(world.handle_stand(&y_pid, t0));
        assert!(world.players[&y_pid].yanci.is_none());
        world.handle_admin_kaldir(&admin_pid, &pids[2], t0);
        assert!(world.tables[0].okey.as_ref().unwrap().admin_kaldirdi[2]);

        assert!(world
            .handle_admin_oturt(&admin_pid, 0, 2, &y_pid, t0)
            .is_empty());
        assert_eq!(world.players[&y_pid].seat, None);
    }

    #[test]
    fn admin_kendini_engelleyemez() {
        let now = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Admin", admin_did, now);
        drain_json(&mut admin_rx);

        // Admin kendi Discord ID'sini engelleyemez
        let self_block = world.handle_admin_engelle(&admin_pid, admin_did, true);
        assert!(self_block.is_empty());
        assert!(!world.blocked_discord_ids.contains(admin_did));
        assert!(!world.is_player_blocked(&admin_pid));
        assert!(drain_json(&mut admin_rx).is_empty());

        // Masaya normal biçimde oturabilmeye devam eder
        let seat0 = world.tables[0].seats[0];
        place(&mut world, &admin_pid, seat0.stand_x, seat0.stand_z);
        assert!(!world.handle_sit_deliveries(&admin_pid, 0, 0).is_empty());
        assert_eq!(world.players[&admin_pid].seat, Some((0, 0)));
    }

    #[test]
    fn admin_engelle_yanci_koltugunu_da_kapsar() {
        let now = Instant::now();
        let admin_did = "900000000000000001";
        let target_did = "900000000000000002";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, _arx, _ka) = join_discord(&mut world, "Admin", admin_did, now);
        let (target_pid, mut target_rx, _kt) = join_discord(&mut world, "Hedef", target_did, now);

        // İzlenecek koltuk 0 dolu olsun
        let seat0 = world.tables[0].seats[0];
        place(&mut world, &admin_pid, seat0.stand_x, seat0.stand_z);
        dispatch_deliveries(world.handle_sit_deliveries(&admin_pid, 0, 0));

        // Hedefi engelle
        dispatch_deliveries(world.handle_admin_engelle(&admin_pid, target_did, true));
        drain_json(&mut target_rx);

        // Engelli oyuncu yancı koltuğuna oturamaz ve bildirim alır
        let y_def = world.tables[0].yanci_seats[0];
        place(&mut world, &target_pid, y_def.stand_x, y_def.stand_z);
        let yanci_rej = world.handle_yanci_otur(&target_pid, 0, 0, now);
        dispatch_deliveries(yanci_rej);
        assert_eq!(world.players[&target_pid].yanci, None);
        assert!(world.tables[0].yanci.is_none());
        let rej_msgs = drain_json(&mut target_rx);
        assert_eq!(rej_msgs.len(), 1);
        assert_eq!(rej_msgs[0]["t"], "okey_hata");
        assert_eq!(rej_msgs[0]["masa"], 0);
        assert_eq!(rej_msgs[0]["mesaj"], ERR_TABLE_BLOCKED);

        // Engeli kaldır -> yancı koltuğuna oturabilir
        dispatch_deliveries(world.handle_admin_engelle(&admin_pid, target_did, false));
        drain_json(&mut target_rx);
        let yanci_ok = world.handle_yanci_otur(&target_pid, 0, 0, now);
        assert!(!yanci_ok.is_empty());
        assert_eq!(world.players[&target_pid].yanci, Some((0, 0)));
        assert_eq!(world.tables[0].yanci, Some((0, target_pid)));
    }

    #[test]
    fn admin_engelle_oturma_reddi_bildirim_ve_engel_acma() {
        let now = Instant::now();
        let admin_did = "900000000000000001";
        let target_did = "900000000000000002";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Admin", admin_did, now);
        let (target_pid, mut target_rx, _kt) = join_discord(&mut world, "Hedef", target_did, now);
        drain_json(&mut admin_rx);
        drain_json(&mut target_rx);

        // Engelle -> admin state'inde engelli görünür, hedefe sızmaz
        let block_dels = world.handle_admin_engelle(&admin_pid, target_did, true);
        assert!(!block_dels.is_empty());
        dispatch_deliveries(block_dels);
        let a_msgs = drain_json(&mut admin_rx);
        assert_eq!(a_msgs[0]["engellenenler"], serde_json::json!([target_did]));
        let t_msgs = drain_json(&mut target_rx);
        assert!(t_msgs[0].get("engellenenler").is_none());

        // Engelli oyuncu oturmaya çalışır -> oturma reddi + bildirim
        let seat0 = world.tables[0].seats[0];
        place(&mut world, &target_pid, seat0.stand_x, seat0.stand_z);
        let sit_rej = world.handle_sit_deliveries(&target_pid, 0, 0);
        dispatch_deliveries(sit_rej);
        assert_eq!(world.players[&target_pid].seat, None);
        assert!(world.tables[0].occupants[0].is_none());
        let rej_msgs = drain_json(&mut target_rx);
        assert_eq!(rej_msgs.len(), 1);
        assert_eq!(rej_msgs[0]["t"], "okey_hata");
        assert_eq!(rej_msgs[0]["mesaj"], ERR_TABLE_BLOCKED);

        // Engeli kaldır -> artık oturabilir
        let unblock_dels = world.handle_admin_engelle(&admin_pid, target_did, false);
        dispatch_deliveries(unblock_dels);
        drain_json(&mut target_rx);
        let sit_ok = world.handle_sit_deliveries(&target_pid, 0, 0);
        assert!(!sit_ok.is_empty());
        assert_eq!(world.players[&target_pid].seat, Some((0, 0)));
        assert_eq!(world.tables[0].occupants[0].as_deref(), Some(target_pid.as_str()));
    }

    #[test]
    fn admin_oturt_dusme_penceresinde_istisna_ve_aktif_koltuk_reddi() {
        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let (mut world, pids, mut rxs, _kicks) = setup_discord_okey_game(&[admin_did], t0);
        let (yedek_pid, mut yedek_rx, _ky) =
            join_discord(&mut world, "Yedek", "900000000000000005", t0);
        drain_json(&mut yedek_rx);
        for rx in &mut rxs {
            drain_json(rx);
        }

        // Aktif (düşmemiş) koltuk 2'ye admin_oturt reddedilir
        assert!(world
            .handle_admin_oturt(&pids[0], 0, 2, &yedek_pid, t0)
            .is_empty());
        assert_eq!(world.tables[0].occupants[2].as_deref(), Some(pids[2].as_str()));

        // Koltuk 2 bağlantısı kopar; ilk 15 sn içinde henüz düşmemiş -> hâlâ reddedilir
        let c2 = world.players[&pids[2]].conn_id.expect("c2");
        world.mark_disconnected(&pids[2], c2, t0);
        assert!(world
            .handle_admin_oturt(&pids[0], 0, 2, &yedek_pid, t0 + Duration::from_secs(10))
            .is_empty());

        // 15 sn sonra düşme penceresine girer (dusmus[2] = true)
        let t_drop = t0 + Duration::from_secs(15);
        dispatch_deliveries(world.tick_okey(t_drop));
        assert!(world.tables[0].okey.as_ref().unwrap().dusmus[2]);
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut yedek_rx);

        // Normal oyuncu düşme penceresindeki koltuğa kendisi oturamaz
        let seat2 = world.tables[0].seats[2];
        place(&mut world, &yedek_pid, seat2.stand_x, seat2.stand_z);
        assert!(world.handle_sit_deliveries(&yedek_pid, 0, 2).is_empty());

        // Admin istisnası ile yedek oyuncuyu koltuk 2'ye oturtur
        let oturt_dels = world.handle_admin_oturt(&pids[0], 0, 2, &yedek_pid, t_drop);
        assert!(!oturt_dels.is_empty());
        dispatch_deliveries(oturt_dels);

        assert_eq!(world.players[&yedek_pid].seat, Some((0, 2)));
        assert_eq!(world.players[&pids[2]].seat, None);
        assert_eq!(world.tables[0].occupants[2].as_deref(), Some(yedek_pid.as_str()));
        {
            let sess = world.tables[0].okey.as_ref().expect("oyun sürmeli");
            assert_eq!(sess.oyuncu_idleri[2], yedek_pid);
            assert_eq!(sess.oyuncu_adlari[2], "Yedek");
            assert!(!sess.dusmus[2]);
            assert!(sess.kopma_zamani[2].is_none());
        }

        // Yedek oyuncu oyuncu rolüyle okey_durum + state almış olmalı
        let y_msgs = drain_json(&mut yedek_rx);
        assert!(y_msgs.iter().any(|m| m["t"] == "state"));
        assert!(y_msgs
            .iter()
            .any(|m| m["t"] == "okey_durum" && m["rol"] == "oyuncu" && m["dusmus"][2] == false));

        // Eski düşme penceresi (30 sn sonrası) artık oyunu bozmamalı
        let sr = world.tables[0].okey.as_ref().unwrap().el.sira();
        let cur_pid = world.tables[0].okey.as_ref().unwrap().oyuncu_idleri[sr].clone();
        let tas = world.tables[0].okey.as_ref().unwrap().el.eller()[sr][0].id;
        world.handle_okey_hamle(&cur_pid, Hamle::At { tas }, t_drop + Duration::from_secs(10));
        let _ = world.tick_okey(t0 + Duration::from_secs(46));
        assert!(world.tables[0].okey.is_some());
    }

    #[test]
    fn admin_boz_mevcut_okey_bozuldu_yoluyla_masayi_acar() {
        let now = Instant::now();
        let admin_did = "900000000000000001";
        let (mut world, pids, mut rxs, _kicks) = setup_discord_okey_game(&[admin_did], now);

        // Yancı da otursun
        let (y_pid, mut y_rx, _ky) = join_discord(&mut world, "YanciB", "900000000000000005", now);
        let y_def = world.tables[0].yanci_seats[1];
        place(&mut world, &y_pid, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&y_pid, 0, 1, now));
        for rx in &mut rxs {
            drain_json(rx);
        }
        drain_json(&mut y_rx);

        let dels = world.handle_admin_boz(&pids[0], 0, now);
        assert!(!dels.is_empty());
        dispatch_deliveries(dels);

        assert!(world.tables[0].okey.is_none());
        assert!(world.tables[0].occupants.iter().all(|o| o.is_none()));
        assert!(world.tables[0].yanci.is_none());
        assert_eq!(world.players[&y_pid].yanci, None);

        for (i, pid) in pids.iter().enumerate() {
            assert_eq!(world.players[pid].seat, None);
            assert_eq!(world.players[pid].anim, "idle");
            let msgs = drain_json(&mut rxs[i]);
            let boz = msgs
                .iter()
                .find(|m| m["t"] == "okey_bozuldu")
                .expect("okey_bozuldu bekleniyordu");
            assert_eq!(boz["masa"], 0);
            assert_eq!(boz["neden"], "admin");
            assert_eq!(boz["oyuncu_adi"], "Yönetici");
            assert!(boz["defter"].is_object());
        }
        assert!(drain_json(&mut y_rx)
            .iter()
            .any(|m| m["t"] == "okey_bozuldu" && m["neden"] == "admin"));

        // Masa yeni oyuna açık: oyuncu tekrar oturabilir
        let seat0 = world.tables[0].seats[0];
        place(&mut world, &pids[1], seat0.stand_x, seat0.stand_z);
        assert!(!world.handle_sit_deliveries(&pids[1], 0, 0).is_empty());
    }

    fn assert_outside_all_boxes_and_in_bounds(world: &World, x: f64, z: f64, ctx: &str) {
        assert!(x.is_finite() && z.is_finite(), "{ctx}: konum sonlu olmalı");
        assert!(
            in_map_bounds(x, z),
            "{ctx}: konum harita sınırında olmalı, gelen=({x}, {z})"
        );
        for_each_static_box(&world.tables, |b| {
            assert!(
                !is_inside_expanded_box(x, z, b),
                "{ctx}: konum ({x}, {z}) genişletilmiş kutunun (merkez=({}, {})) içinde kaldı",
                b.x,
                b.z
            );
            let closest_x = x.clamp(b.x - b.half_w, b.x + b.half_w);
            let closest_z = z.clamp(b.z - b.half_d, b.z + b.half_d);
            let dist = (x - closest_x).hypot(z - closest_z);
            assert!(
                dist >= PLAYER_RADIUS - 1e-6,
                "{ctx}: konum ({x}, {z}) kutuya (merkez=({}, {})) PLAYER_RADIUS'tan yakın: {dist}",
                b.x,
                b.z
            );
        });
    }

    #[test]
    fn mekan3_koltuklar_kalkislar_ve_dogma_alani_gecerli() {
        let world = World::new();

        // Her salon koltuğu ve kalkış noktası harita içinde, statik kutu dışında ve erişilebilir
        for (i, s) in LOUNGE_SEATS.iter().enumerate() {
            assert_outside_all_boxes_and_in_bounds(
                &world,
                s.x,
                s.z,
                &format!("LOUNGE_SEATS[{i}] koltuk"),
            );
            assert_outside_all_boxes_and_in_bounds(
                &world,
                s.stand_x,
                s.stand_z,
                &format!("LOUNGE_SEATS[{i}] kalkış"),
            );
            assert!(
                (s.x - s.stand_x).hypot(s.z - s.stand_z) <= SIT_RANGE,
                "LOUNGE_SEATS[{i}] kalkış noktası SIT_RANGE dışında"
            );
        }

        // Her okey masası koltuğu, yancı koltuğu ve kalkış noktası harita içinde ve statik kutu dışında
        for t in &world.tables {
            for (i, s) in t.seats.iter().enumerate() {
                assert_outside_all_boxes_and_in_bounds(
                    &world,
                    s.x,
                    s.z,
                    &format!("masa {} koltuk {i}", t.id),
                );
                assert_outside_all_boxes_and_in_bounds(
                    &world,
                    s.stand_x,
                    s.stand_z,
                    &format!("masa {} koltuk {i} kalkış", t.id),
                );
            }
            for (i, ys) in t.yanci_seats.iter().enumerate() {
                assert_outside_all_boxes_and_in_bounds(
                    &world,
                    ys.x,
                    ys.z,
                    &format!("masa {} yancı {i}", t.id),
                );
                assert_outside_all_boxes_and_in_bounds(
                    &world,
                    ys.stand_x,
                    ys.stand_z,
                    &format!("masa {} yancı {i} kalkış", t.id),
                );
            }
        }

        // Doğma noktası köşeleri ve rastgele örnekleri harita içinde, statik kutu dışında ve kuzeye dönük
        assert!(
            SPAWN_Z_MAX + 8.4 * 0.48_f64.cos() <= MAP_LIMIT_Z + 0.2,
            "doğma alanında varsayılan kuzey kamerası güney duvar kısıtına (11.7) çarpmamalı"
        );
        assert!(
            SPAWN_X_MIN > 2.4 + TABLE_HALF_EXTENT + PLAYER_RADIUS
                && SPAWN_X_MAX < 9.6 - TABLE_HALF_EXTENT - PLAYER_RADIUS,
            "doğma alanı boş güney okey masa yuvalarının (2.4/9.6, 5.0) dışında kalmalı"
        );
        for (x, z) in [
            (SPAWN_X_MIN, SPAWN_Z_MIN),
            (SPAWN_X_MAX, SPAWN_Z_MIN),
            (SPAWN_X_MIN, SPAWN_Z_MAX),
            (SPAWN_X_MAX, SPAWN_Z_MAX),
            (
                (SPAWN_X_MIN + SPAWN_X_MAX) * 0.5,
                (SPAWN_Z_MIN + SPAWN_Z_MAX) * 0.5,
            ),
        ] {
            assert_outside_all_boxes_and_in_bounds(&world, x, z, "doğma alanı köşesi");
        }
        for _ in 0..200 {
            let (sx, sz, ry) = pick_spawn_position();
            assert!(
                (SPAWN_X_MIN..=SPAWN_X_MAX).contains(&sx)
                    && (SPAWN_Z_MIN..=SPAWN_Z_MAX).contains(&sz),
                "pick_spawn_position beklenen aralıkta değil: ({sx}, {sz})"
            );
            assert!((ry - PI).abs() < 1e-12, "doğma yönü kuzey (PI) olmalı");
            assert_outside_all_boxes_and_in_bounds(&world, sx, sz, "pick_spawn_position");
        }

        // Sınır içi ve sınır dışı konumlar clamp_map ile yeni sınıra (±20.5, ±11.5) çekilir
        assert_eq!(clamp_map(0.0, -16.8), (0.0, -MAP_LIMIT_Z));
        assert_eq!(clamp_map(-18.5, 15.0), (-18.5, MAP_LIMIT_Z));
        assert_eq!(clamp_map(-22.5, 15.0), (-MAP_LIMIT_X, MAP_LIMIT_Z));
    }

    #[test]
    fn yumruk_semaver_tezgahi_onunde_kutu_disinda_kalir() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (attacker, _rxa) = join_plain(&mut world, "Vuran", t0);
        let (victim, _rxv) = join_plain(&mut world, "Hedef", t0);
        let (bystander, _rxb) = join_plain(&mut world, "Izleyen", t0);

        // Semaver tezgâhı: OTHER_STATIC_BOXES[0] = (3.0, -11.3), half=(2.4, 0.75) -> ön yüz z = -10.13
        let sx = OTHER_STATIC_BOXES[0].x;
        let semaver_front_z = OTHER_STATIC_BOXES[0].z + OTHER_STATIC_BOXES[0].half_d + PLAYER_RADIUS;

        // 1) Tezgâhın tam önünde duran oyuncuya kuzeye doğru yumruk
        place(&mut world, &attacker, sx, -9.0);
        place(&mut world, &victim, sx, -10.0);
        place(&mut world, &bystander, sx + 4.0, -8.5);

        let d = world
            .handle_punch(&attacker, &victim, t0)
            .expect("tezgâh önünde yumruk başarılı olmalı");
        let v_msg: Value = serde_json::from_str(&d.payload).expect("punched JSON");
        assert_eq!(v_msg["t"], "punched");
        assert_eq!(v_msg["from"], attacker);
        assert_eq!(v_msg["to"], victim);

        let vx = world.players[&victim].x;
        let vz = world.players[&victim].z;
        assert_outside_all_boxes_and_in_bounds(&world, vx, vz, "semaver önü dik itme");
        assert!(
            vz >= semaver_front_z - 1e-9,
            "oyuncu tezgâh ön yüzünün ({semaver_front_z}) önünde kalmalı, gelen z={vz}"
        );
        assert!((vx - sx).abs() < 1e-9);
        assert_eq!(v_msg["x"].as_f64().unwrap(), round3(vx));
        assert_eq!(v_msg["z"].as_f64().unwrap(), round3(vz));

        // Diğer oyuncular (saldırgan ve üçüncü oyuncu) etkilenmemeli
        assert_eq!(
            (world.players[&attacker].x, world.players[&attacker].z),
            (sx, -9.0)
        );
        assert_eq!(
            (world.players[&bystander].x, world.players[&bystander].z),
            (sx + 4.0, -8.5)
        );

        // 2) Tezgâh ön yüzüne tam dayalıyken tekrar yumruk -> yine kutu dışında
        let t1 = t0 + PUNCH_COOLDOWN;
        place(&mut world, &attacker, sx, semaver_front_z + 1.0);
        place(&mut world, &victim, sx, semaver_front_z);
        assert!(world.handle_punch(&attacker, &victim, t1).is_some());
        let (vx2, vz2) = (world.players[&victim].x, world.players[&victim].z);
        assert_outside_all_boxes_and_in_bounds(&world, vx2, vz2, "semaver yüzüne dayalı itme");
        assert!(vz2 >= semaver_front_z - 1e-9);

        // 3) Tezgâha çapraz açıyla itme -> kutu dışında ve sınır içinde
        let t2 = t1 + PUNCH_COOLDOWN;
        place(&mut world, &attacker, sx - 1.2, -8.8);
        place(&mut world, &victim, sx - 0.5, -9.7);
        assert!(world.handle_punch(&attacker, &victim, t2).is_some());
        let (vx3, vz3) = (world.players[&victim].x, world.players[&victim].z);
        assert_outside_all_boxes_and_in_bounds(&world, vx3, vz3, "semaver çapraz itme");

        // 4) Tezgâh içine düşmüş bir konum bile en yakın geçerli dış kenara (ön yüze) çıkarılır
        let (ex, ez) = resolve_punch_push(&world.tables, sx, -11.4, sx, -11.5);
        assert_outside_all_boxes_and_in_bounds(&world, ex, ez, "semaver içi tahliye");
        assert!((ex - sx).abs() < 1e-9);
        assert!((ez - semaver_front_z).abs() < 1e-9);
    }

    #[test]
    fn yumruk_duvar_dibi_ve_kosede_sinir_icinde_ve_kutu_disinda() {
        let mut world = World::new();
        let mut t = Instant::now();
        let (attacker, _rxa) = join_plain(&mut world, "Vuran", t);
        let (victim, _rxv) = join_plain(&mut world, "Hedef", t);

        // 1) Açık doğu duvarı dibinde itme -> MAP_LIMIT_X'te durur
        place(&mut world, &attacker, MAP_LIMIT_X - 1.5, 0.0);
        place(&mut world, &victim, MAP_LIMIT_X - 0.5, 0.0);
        assert!(world.handle_punch(&attacker, &victim, t).is_some());
        let (x1, z1) = (world.players[&victim].x, world.players[&victim].z);
        assert_outside_all_boxes_and_in_bounds(&world, x1, z1, "doğu duvarı dibi");
        assert!((x1 - MAP_LIMIT_X).abs() < 1e-9);
        assert!((z1 - 0.0).abs() < 1e-9);

        // 2) Harita kuzey-batı köşesinde itme -> köşe sınırında kalır
        t += PUNCH_COOLDOWN;
        place(&mut world, &attacker, -MAP_LIMIT_X + 1.5, -MAP_LIMIT_Z + 1.5);
        place(&mut world, &victim, -MAP_LIMIT_X + 0.5, -MAP_LIMIT_Z + 0.5);
        assert!(world.handle_punch(&attacker, &victim, t).is_some());
        let (x2, z2) = (world.players[&victim].x, world.players[&victim].z);
        assert_outside_all_boxes_and_in_bounds(&world, x2, z2, "harita KB köşesi");
        assert!((x2 - (-MAP_LIMIT_X)).abs() < 1e-9);
        assert!((z2 - (-MAP_LIMIT_Z)).abs() < 1e-9);

        // 3) Kuzey duvarı + semaver batı kenarı köşesinde itme -> kutu dışında, sınır içinde
        t += PUNCH_COOLDOWN;
        let sx = OTHER_STATIC_BOXES[0].x;
        place(&mut world, &attacker, sx - 4.1, -10.0);
        place(&mut world, &victim, sx - 3.1, -11.0);
        assert!(world.handle_punch(&attacker, &victim, t).is_some());
        let (x3, z3) = (world.players[&victim].x, world.players[&victim].z);
        assert_outside_all_boxes_and_in_bounds(&world, x3, z3, "kuzey duvarı + semaver köşesi");

        // 4) Kuzey duvarı + iç duvar batı yüzü köşesinde itme -> kutu dışında, sınır içinde
        t += PUNCH_COOLDOWN;
        place(&mut world, &attacker, -6.9, -10.0);
        place(&mut world, &victim, -5.9, -11.0);
        assert!(world.handle_punch(&attacker, &victim, t).is_some());
        let (x4, z4) = (world.players[&victim].x, world.players[&victim].z);
        assert_outside_all_boxes_and_in_bounds(&world, x4, z4, "kuzey duvarı + iç duvar köşesi");
        assert!(x4 <= DIVIDER_X - DIVIDER_HALF_T - PLAYER_RADIUS + 1e-9);

        // 5) İnce iç duvar (genişletilmiş kalınlık 1.24 < PUNCH_PUSH_DIST=1.5) içinden tünel geçemez
        t += PUNCH_COOLDOWN;
        let wall_east_x = DIVIDER_X + DIVIDER_HALF_T + PLAYER_RADIUS; // -4.38
        place(&mut world, &attacker, -3.2, -3.0);
        place(&mut world, &victim, -4.2, -3.0);
        assert!(world.handle_punch(&attacker, &victim, t).is_some());
        let (x5, z5) = (world.players[&victim].x, world.players[&victim].z);
        assert_outside_all_boxes_and_in_bounds(&world, x5, z5, "iç duvar segment kesimi");
        assert!(
            x5 >= wall_east_x - 1e-9,
            "itme iç duvarın diğer tarafına geçmemeli: x={x5}, beklenen >= {wall_east_x}"
        );
    }

    #[test]
    fn yumruk_acik_alanda_itme_mesafesi_degismez() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (attacker, _rxa) = join_plain(&mut world, "Vuran", t0);
        let (victim, _rxv) = join_plain(&mut world, "Hedef", t0);
        let (other, _rxo) = join_plain(&mut world, "Diger", t0);

        // 1) Eksen boyunca açık alan itmesi (tam PUNCH_PUSH_DIST = 1.5)
        place(&mut world, &attacker, 0.0, 8.0);
        place(&mut world, &victim, 0.0, 9.0);
        place(&mut world, &other, 3.0, 9.0);
        assert!(world.handle_punch(&attacker, &victim, t0).is_some());
        let (x1, z1) = (world.players[&victim].x, world.players[&victim].z);
        assert!((x1 - 0.0).abs() < 1e-9);
        assert!((z1 - (9.0 + PUNCH_PUSH_DIST)).abs() < 1e-9);
        assert_outside_all_boxes_and_in_bounds(&world, x1, z1, "açık alan eksen itmesi");
        assert_eq!((world.players[&other].x, world.players[&other].z), (3.0, 9.0));

        // 2) Çapraz açık alan itmesi (3-4-5 üçgeni -> yön (0.6, 0.8), mesafe tam 1.5)
        let t1 = t0 + PUNCH_COOLDOWN;
        place(&mut world, &attacker, 0.0, 8.0);
        place(&mut world, &victim, 0.6, 8.8);
        assert!(world.handle_punch(&attacker, &victim, t1).is_some());
        let (x2, z2) = (world.players[&victim].x, world.players[&victim].z);
        let moved = (x2 - 0.6).hypot(z2 - 8.8);
        assert!((moved - PUNCH_PUSH_DIST).abs() < 1e-9);
        assert!((x2 - (0.6 + 0.6 * PUNCH_PUSH_DIST)).abs() < 1e-9);
        assert!((z2 - (8.8 + 0.8 * PUNCH_PUSH_DIST)).abs() < 1e-9);
        assert_outside_all_boxes_and_in_bounds(&world, x2, z2, "açık alan çapraz itmesi");
    }

    #[test]
    fn yumruk_yuvarlatilmis_kose_ve_sinir_kirpma_sonrasi() {
        let mut world = World::new();
        let mut t = Instant::now();
        let (attacker, _rxa) = join_plain(&mut world, "Vuran", t);
        let (victim, _rxv) = join_plain(&mut world, "Hedef", t);

        // 1) İç duvar güney parçası (OTHER_STATIC_BOXES[6]: x=-5.0, z=7.65, half_w=0.2, half_d=4.35 -> KD köşe (-4.8, 3.3))
        // kuzeydoğu yuvarlatılmış köşesinden batı-güneybatı yönüne itme -> tünel geçişi olmamalı
        place(&mut world, &attacker, -3.54, 2.72);
        place(&mut world, &victim, -4.50, 3.00);
        assert!(world.handle_punch(&attacker, &victim, t).is_some());
        let (x1, z1) = (world.players[&victim].x, world.players[&victim].z);
        assert_outside_all_boxes_and_in_bounds(&world, x1, z1, "iç duvar köşe itmesi");
        assert!(
            x1 > DIVIDER_X + DIVIDER_HALF_T,
            "iç duvar yuvarlatılmış köşesinden karşı tarafa geçmemeli: x={x1}"
        );

        // 2) Masa 0 (2.4, -2.0) kuzeydoğu yuvarlatılmış köşesinden (3.9, -3.5) masa içine itme -> girişte kesilir
        t += PUNCH_COOLDOWN;
        let t0x = world.tables[0].x;
        place(&mut world, &attacker, t0x + 2.50, -4.50);
        place(&mut world, &victim, t0x + 1.80, -3.80);
        assert!(world.handle_punch(&attacker, &victim, t).is_some());
        let (x2, z2) = (world.players[&victim].x, world.players[&victim].z);
        assert_outside_all_boxes_and_in_bounds(&world, x2, z2, "masa köşe itmesi");
        assert!(
            x2 >= t0x + TABLE_HALF_EXTENT && z2 <= -3.5,
            "köşeden masa içine dalmamalı: ({x2}, {z2})"
        );
        assert!(
            (x2 - (t0x + 1.80)).hypot(z2 - (-3.80)) < 0.3,
            "köşe itmesi girişte kesilmeli, yana fırlatılmamalı: ({x2}, {z2})"
        );

        // 3) Köşe bölgesinden kutudan uzağa (kuzeydoğuya) itme -> tam itme mesafesi korunur
        let (x3, z3) = resolve_punch_push(&world.tables, -4.50, 3.00, -3.60, 1.80);
        assert_outside_all_boxes_and_in_bounds(&world, x3, z3, "köşeden dışa itme");
        assert!((x3 - (-3.60)).abs() < 1e-9);
        assert!((z3 - 1.80).abs() < 1e-9);

        // 4) Harita sınırını aşan çapraz itmede hedef kırpması kesişimden sonra yapılır:
        // (sx+2.90, -10.5) -> (sx+2.70, -12.5) ışını semaver doğu yüzü x=sx+2.82'ye z=-11.3'te çarpar
        let sx = OTHER_STATIC_BOXES[0].x;
        let (x4, z4) = resolve_punch_push(&world.tables, sx + 2.90, -10.5, sx + 2.70, -12.5);
        assert_outside_all_boxes_and_in_bounds(&world, x4, z4, "sınır aşan çapraz itme");
        let expected_east = sx + OTHER_STATIC_BOXES[0].half_w + PLAYER_RADIUS;
        assert!(
            (x4 - expected_east).abs() < 1e-9,
            "beklenen x={expected_east}, gelen={x4}"
        );
        assert!(
            (z4 - (-11.3)).abs() < 1e-9,
            "ışın yönü bükülmemeli: beklenen z=-11.3, gelen={z4}"
        );
    }

    #[test]
    fn yuvarlatilmis_kutu_kose_yayi_tahliye_ve_semaver_sinir() {
        let world = World::new();

        // 1) Yuvarlatılmış köşe yayındaki geçerli konum (kutuya uzaklık == PLAYER_RADIUS)
        // yerinde kalmalı, yana sıçramamalı (masa 0 kuzeydoğu köşesi: (-2.1, -3.5))
        let table0_box = StaticBox {
            x: world.tables[0].x,
            z: world.tables[0].z,
            half_w: TABLE_HALF_EXTENT,
            half_d: TABLE_HALF_EXTENT,
        };
        let corner_x = table0_box.x + table0_box.half_w;
        let corner_z = table0_box.z - table0_box.half_d;
        let d = PLAYER_RADIUS * std::f64::consts::FRAC_1_SQRT_2;
        let arc_x = corner_x + d;
        let arc_z = corner_z - d;

        let mut rx = arc_x;
        let mut rz = arc_z;
        assert!(
            !eject_from_expanded_box(&mut rx, &mut rz, table0_box),
            "köşe yayındaki geçerli nokta dışarı itilmemeli"
        );
        assert!((rx - arc_x).abs() < 1e-12 && (rz - arc_z).abs() < 1e-12);

        eject_from_all_expanded_boxes(&world.tables, &mut rx, &mut rz);
        assert!((rx - arc_x).abs() < 1e-12 && (rz - arc_z).abs() < 1e-12);
        assert_outside_all_boxes_and_in_bounds(&world, rx, rz, "köşe yayı noktası");

        // 2) Köşe yayının biraz içindeki nokta closest'tan uzaklaşma yönünde tam PLAYER_RADIUS'a itilir
        let inner_d = (PLAYER_RADIUS - 0.1) * std::f64::consts::FRAC_1_SQRT_2;
        let mut ix = corner_x + inner_d;
        let mut iz = corner_z - inner_d;
        assert!(eject_from_expanded_box(&mut ix, &mut iz, table0_box));
        assert!((ix - arc_x).abs() < 1e-9 && (iz - arc_z).abs() < 1e-9);
        assert_outside_all_boxes_and_in_bounds(&world, ix, iz, "köşe yayı içi radyal itme");

        // 3) Kutu içindeki nokta en yakın dış kenara çıkarılır
        let mut bx = table0_box.x + 1.0;
        let mut bz = table0_box.z;
        assert!(eject_from_expanded_box(&mut bx, &mut bz, table0_box));
        assert!((bx - (table0_box.x + table0_box.half_w + PLAYER_RADIUS)).abs() < 1e-9);
        assert!((bz - table0_box.z).abs() < 1e-9);
        assert_outside_all_boxes_and_in_bounds(&world, bx, bz, "kutu içi nokta tahliyesi");

        // 4) Semaver tezgâhı (x=3.0, z=-11.3, half_w=2.4, half_d=0.75) arkasına ve köşesine itme:
        // kuzey duvarına (-MAP_LIMIT_Z) clamp edildikten sonra kutu içinde kalmaz
        let semaver = OTHER_STATIC_BOXES[0];
        let semaver_front_z = semaver.z + semaver.half_d + PLAYER_RADIUS;
        let semaver_east_x = semaver.x + semaver.half_w + PLAYER_RADIUS;

        let (sx1, sz1) = resolve_punch_push(&world.tables, semaver.x, -11.4, semaver.x, -13.0);
        assert_outside_all_boxes_and_in_bounds(&world, sx1, sz1, "semaver arkası itme");
        assert!((sz1 - semaver_front_z).abs() < 1e-9);

        let (mx1, mz1) = resolve_boxes_and_clamp(&world.tables, semaver.x, -11.9);
        assert_outside_all_boxes_and_in_bounds(&world, mx1, mz1, "semaver arkası clamp");
        assert!((mz1 - semaver_front_z).abs() < 1e-9);

        let (sx2, sz2) =
            resolve_punch_push(&world.tables, semaver.x + 2.5, -11.45, semaver.x + 2.2, -12.7);
        assert_outside_all_boxes_and_in_bounds(&world, sx2, sz2, "semaver köşesi itme");
        assert!(sx2 >= semaver_east_x - 1e-9);

        let (mx2, mz2) = resolve_boxes_and_clamp(&world.tables, semaver.x + 2.35, -11.8);
        assert_outside_all_boxes_and_in_bounds(&world, mx2, mz2, "semaver köşesi clamp");
        assert!(mx2 >= semaver_east_x - 1e-9);
    }

    #[test]
    fn resolve_box_duvar_dibindeki_sentetik_kutuda_sinir_disina_cikmaz() {
        // Doğu duvarı dibine yakın sentetik kutu: x ∈ [MAP_LIMIT_X - 0.8, MAP_LIMIT_X - 0.2], z ∈ [-1.0, 1.0].
        // Genişletilmiş doğu yüzü (MAP_LIMIT_X - 0.2) + PLAYER_RADIUS > MAP_LIMIT_X.
        let east_wall_box = StaticBox {
            x: MAP_LIMIT_X - 0.5,
            z: 0.0,
            half_w: 0.3,
            half_d: 1.0,
        };

        // 1) Kutu çekirdeği dışında ama doğu yüzüne yakın nokta: radyal itme MAP_LIMIT_X'i
        // aşacağı için sınır içindeki en yakın dış kenara (batı yüzü: x_min - PLAYER_RADIUS) çıkar.
        let mut rx = MAP_LIMIT_X - 0.1;
        let mut rz = 0.0;
        resolve_box(&mut rx, &mut rz, east_wall_box);
        assert!(
            in_map_bounds(rx, rz),
            "radyal itme harita sınırı dışına çıkmamalı: ({rx}, {rz})"
        );
        assert!(
            !is_inside_expanded_box(rx, rz, east_wall_box),
            "itilen konum genişletilmiş kutunun dışında kalmalı: ({rx}, {rz})"
        );
        let expected_west_x = east_wall_box.x - east_wall_box.half_w - PLAYER_RADIUS;
        assert!((rx - expected_west_x).abs() < 1e-9);
        assert!((rz - 0.0).abs() < 1e-9);

        // 2) Aynı kutunun duvar tarafındaki köşesi: çapraz radyal itme de MAP_LIMIT_X'i aşar;
        // en yakın geçerli dış kenar (güney yüzü: 1.0 + PLAYER_RADIUS) seçilir.
        let mut cx = MAP_LIMIT_X - 0.1;
        let mut cz = 1.1;
        resolve_box(&mut cx, &mut cz, east_wall_box);
        assert!(
            in_map_bounds(cx, cz),
            "köşe itmesi harita sınırı dışına çıkmamalı: ({cx}, {cz})"
        );
        assert!(
            !is_inside_expanded_box(cx, cz, east_wall_box),
            "köşe itmesi sonucu kutu dışında kalmalı: ({cx}, {cz})"
        );
        let expected_south_z = east_wall_box.z + east_wall_box.half_d + PLAYER_RADIUS;
        assert!((cx - (MAP_LIMIT_X - 0.1)).abs() < 1e-9);
        assert!((cz - expected_south_z).abs() < 1e-9);

        // 3) Negatif Z sınırı (-MAP_LIMIT_Z) dibine yakın sentetik kutu: z ∈ [-11.4, -10.8]
        let north_wall_box = StaticBox {
            x: 0.0,
            z: -11.1,
            half_w: 1.0,
            half_d: 0.3,
        };
        let mut nx = 0.0;
        let mut nz = -11.45;
        resolve_box(&mut nx, &mut nz, north_wall_box);
        assert!(
            in_map_bounds(nx, nz),
            "kuzey duvarı dibinde itme -MAP_LIMIT_Z dışına çıkmamalı: ({nx}, {nz})"
        );
        assert!(
            !is_inside_expanded_box(nx, nz, north_wall_box),
            "kuzey duvarı dibinde konum kutu dışında kalmalı: ({nx}, {nz})"
        );
        let expected_front_z = north_wall_box.z + north_wall_box.half_d + PLAYER_RADIUS;
        assert!((nx - 0.0).abs() < 1e-9);
        assert!((nz - expected_front_z).abs() < 1e-9);
    }

    #[test]
    fn ic_duvar_crosses_divider_tablo_testi() {
        // İstemcideki tests-istemci-akis.mjs crossesDivider tablo testi ile birebir aynı örnek listesi
        let cases: [(f64, f64, f64, f64, bool); 19] = [
            (-4.0, -3.0, -6.0, -3.0, true),   // kuzey duvarından doğu->batı dik geçiş
            (-6.0, -3.0, -4.0, -3.0, true),   // kuzey duvarından batı->doğu dik geçiş
            (-4.0, 5.0, -6.0, 5.0, true),     // güney duvarından doğu->batı dik geçiş
            (-6.0, 5.0, -4.0, 5.0, true),     // güney duvarından batı->doğu dik geçiş
            (-4.0, 1.5, -6.0, 1.5, false),    // kapı ortasından doğu->batı
            (-6.0, 1.5, -4.0, 1.5, false),    // kapı ortasından batı->doğu
            (-4.0, -0.3, -6.0, -0.3, false),  // kapı kuzey sınırı (DOOR_Z_MIN)
            (-4.0, 3.3, -6.0, 3.3, false),    // kapı güney sınırı (DOOR_Z_MAX)
            (-4.0, -0.31, -6.0, -0.31, true), // kapı kuzey sınırının hemen dışı
            (-4.0, 3.31, -6.0, 3.31, true),   // kapı güney sınırının hemen dışı
            (-4.0, 0.0, -6.0, 3.0, false),    // çapraz segment, x=-5'te z=1.5 (kapıdan geçer)
            (-4.0, -2.0, -6.0, 1.0, true),    // çapraz segment, x=-5'te z=-0.5 (kuzey duvar)
            (-4.0, 2.0, -6.0, 5.0, true),     // çapraz segment, x=-5'te z=3.5 (güney duvar)
            (-3.0, -3.0, -4.0, 5.0, false),   // her iki uç doğuda (kahvehane)
            (-7.0, -3.0, -6.0, 5.0, false),   // her iki uç batıda (oyun salonu)
            (-4.38, -3.0, -5.0, -3.0, true),  // doğudan duvar orta düzlemine (kapı dışı)
            (-5.62, 5.0, -5.0, 5.0, true),    // batıdan duvar orta düzlemine (kapı dışı)
            (-5.0, 1.5, -4.5, 0.5, false),    // kapı ortasından doğu odaya çıkış
            (-5.0, -3.0, -5.0, 5.0, false),   // iki uç da tam duvar düzleminde
        ];
        for (i, (x0, z0, x1, z1, expected)) in cases.iter().copied().enumerate() {
            assert_eq!(
                crosses_divider(x0, z0, x1, z1),
                expected,
                "crosses_divider vaka {i} ({x0},{z0})->({x1},{z1})"
            );
            assert_eq!(
                crosses_divider(x1, z1, x0, z0),
                expected,
                "crosses_divider simetri vaka {i} ({x1},{z1})->({x0},{z0})"
            );
        }
        assert!(!crosses_divider(f64::NAN, 0.0, -6.0, 0.0));
        assert!(!crosses_divider(-4.0, 0.0, f64::INFINITY, 0.0));
    }

    #[test]
    fn ic_duvar_tek_paketle_asilamaz_ve_kapidan_iki_yonde_gecilir() {
        let mut world = World::new();
        let mut t = Instant::now();
        let (pid, _rx) = join_plain(&mut world, "Gezgin", t);

        let east_face = DIVIDER_X + DIVIDER_HALF_T + PLAYER_RADIUS; // -4.38
        let west_face = DIVIDER_X - DIVIDER_HALF_T - PLAYER_RADIUS; // -5.62

        // 1) Tek paketle (dt=0.25, max_dist=2.85 > 1.24 duvar kalınlığı) kapı dışında hiçbir z'den aşılamaz
        for z in [-10.0, -5.0, -1.0, -0.4, 3.4, 4.0, 5.0, 10.0] {
            // Doğu -> batı
            place(&mut world, &pid, east_face, z);
            t += Duration::from_millis(250);
            world.handle_move(&pid, -7.0, z, 0.0, "walk", t);
            let p = &world.players[&pid];
            assert!(
                p.x >= east_face - 1e-9,
                "tek paketle doğudan batıya duvar aşıldı z={z}: x={}",
                p.x
            );
            assert!((p.z - z).abs() < 1e-9, "duvar kaymasında z korunmalı: z={z}, gelen={}", p.z);
            assert_outside_all_boxes_and_in_bounds(&world, p.x, p.z, "doğu->batı duvar");

            // Batı -> doğu
            place(&mut world, &pid, west_face, z);
            t += Duration::from_millis(250);
            world.handle_move(&pid, -3.0, z, 0.0, "walk", t);
            let p = &world.players[&pid];
            assert!(
                p.x <= west_face + 1e-9,
                "tek paketle batıdan doğuya duvar aşıldı z={z}: x={}",
                p.x
            );
            assert!((p.z - z).abs() < 1e-9, "duvar kaymasında z korunmalı: z={z}, gelen={}", p.z);
            assert_outside_all_boxes_and_in_bounds(&world, p.x, p.z, "batı->doğu duvar");
        }

        // Tam orta düzleme (x = DIVIDER_X) hamle de karşı tarafa atmaz
        place(&mut world, &pid, east_face, -3.0);
        t += Duration::from_millis(250);
        world.handle_move(&pid, DIVIDER_X, -3.0, 0.0, "walk", t);
        assert!(world.players[&pid].x >= east_face - 1e-9);

        place(&mut world, &pid, west_face, 5.0);
        t += Duration::from_millis(250);
        world.handle_move(&pid, DIVIDER_X, 5.0, 0.0, "walk", t);
        assert!(world.players[&pid].x <= west_face + 1e-9);

        // 2) Kapıdan (z = 1.5) iki yönde de geçilir
        place(&mut world, &pid, -4.0, 1.5);
        t += Duration::from_millis(250);
        world.handle_move(&pid, -6.0, 1.5, 0.0, "walk", t);
        let p = &world.players[&pid];
        assert!((p.x - (-6.0)).abs() < 1e-9 && (p.z - 1.5).abs() < 1e-9);
        assert_outside_all_boxes_and_in_bounds(&world, p.x, p.z, "kapı doğu->batı");

        t += Duration::from_millis(250);
        world.handle_move(&pid, -4.0, 1.5, 0.0, "walk", t);
        let p = &world.players[&pid];
        assert!((p.x - (-4.0)).abs() < 1e-9 && (p.z - 1.5).abs() < 1e-9);
        assert_outside_all_boxes_and_in_bounds(&world, p.x, p.z, "kapı batı->doğu");
    }

    #[test]
    fn ic_duvar_arkasina_yumruk_cay_yok_ve_itme_duvardan_gecmez() {
        let mut world = World::new();
        let mut t = Instant::now();
        let (a, _rxa) = join_plain(&mut world, "Ali", t);
        let (b, _rxb) = join_plain(&mut world, "Veli", t);

        // 1) Kuzey ve güney duvar arkasından (mesafe 1.4 <= PUNCH_RANGE/TEA_RANGE) yumruk ve çay reddedilir
        for z in [-3.0, 5.0] {
            place(&mut world, &a, -4.3, z);
            place(&mut world, &b, -5.7, z);
            assert!(
                world.handle_punch(&a, &b, t).is_none(),
                "duvar arkasına yumruk olmamalı (z={z})"
            );
            assert!(
                world.handle_tea(&a, &b, t).is_none(),
                "duvar arkasına çay olmamalı (z={z})"
            );
            assert!(
                world.handle_ikram(&a, &b, "cay", t).is_none(),
                "duvar arkasına ikram olmamalı (z={z})"
            );
        }

        // 2) Kapı açıklığından (z = 1.5) çay ve yumruk geçer
        place(&mut world, &a, -4.3, 1.5);
        place(&mut world, &b, -5.7, 1.5);
        assert!(world.handle_tea(&a, &b, t).is_some(), "kapıdan çay verilebilmeli");
        assert!(world.handle_punch(&a, &b, t).is_some(), "kapıdan yumruk geçebilmeli");

        // 3) Yumruk itmesi duvardan geçmez (doğu->batı ve batı->doğu)
        let east_face = DIVIDER_X + DIVIDER_HALF_T + PLAYER_RADIUS;
        let west_face = DIVIDER_X - DIVIDER_HALF_T - PLAYER_RADIUS;

        t += PUNCH_COOLDOWN;
        place(&mut world, &a, -3.2, 5.0);
        place(&mut world, &b, -4.2, 5.0);
        assert!(world.handle_punch(&a, &b, t).is_some());
        let (bx, bz) = (world.players[&b].x, world.players[&b].z);
        assert_outside_all_boxes_and_in_bounds(&world, bx, bz, "itme doğu->batı duvar");
        assert!(
            bx >= east_face - 1e-9,
            "doğudan batıya itme duvardan geçmemeli: bx={bx}"
        );

        t += PUNCH_COOLDOWN;
        place(&mut world, &a, -6.8, -3.0);
        place(&mut world, &b, -5.8, -3.0);
        assert!(world.handle_punch(&a, &b, t).is_some());
        let (bx2, bz2) = (world.players[&b].x, world.players[&b].z);
        assert_outside_all_boxes_and_in_bounds(&world, bx2, bz2, "itme batı->doğu duvar");
        assert!(
            bx2 <= west_face + 1e-9,
            "batıdan doğuya itme duvardan geçmemeli: bx={bx2}"
        );
    }

    #[test]
    fn kapi_kasasi_kosesinde_ileri_geri_sikisma_titreme_yok() {
        let mut world = World::new();
        let mut t = Instant::now();
        let (pid, _rx) = join_plain(&mut world, "KoseGezgin", t);

        // Kuzey kasa köşesine (z=-0.3, genişletilmiş z=0.12) ve güney kasa köşesine (z=3.3, genişletilmiş z=2.88)
        // 4 cm sürtünerek ileri-geri geçiş: her adımda kutu dışı, tek yönlü akıcı ilerleme, sıkışma/sıçrama yok
        for (start_z, target_z, label) in [
            (0.12, 0.08, "kuzey kasa köşesi"),
            (2.88, 2.92, "güney kasa köşesi"),
        ] {
            place(&mut world, &pid, -4.2, start_z);
            for _ in 0..14 {
                let (px, pz) = (world.players[&pid].x, world.players[&pid].z);
                t += Duration::from_millis(40);
                world.handle_move(&pid, px - 0.12, target_z, 0.0, "walk", t);
                let (nx, nz) = (world.players[&pid].x, world.players[&pid].z);
                assert_outside_all_boxes_and_in_bounds(&world, nx, nz, label);
                let step = (nx - px).hypot(nz - pz);
                assert!(
                    nx < px - 0.08 && step <= 0.25,
                    "{label} batıya geçişte sıkışma/titreme: ({px},{pz})->({nx},{nz})"
                );
            }
            assert!(
                world.players[&pid].x < -5.7,
                "{label} batı odaya geçmeli, x={}",
                world.players[&pid].x
            );

            // Geri dönüş (batı -> doğu)
            for _ in 0..14 {
                let (px, pz) = (world.players[&pid].x, world.players[&pid].z);
                t += Duration::from_millis(40);
                world.handle_move(&pid, px + 0.12, target_z, 0.0, "walk", t);
                let (nx, nz) = (world.players[&pid].x, world.players[&pid].z);
                assert_outside_all_boxes_and_in_bounds(&world, nx, nz, label);
                let step = (nx - px).hypot(nz - pz);
                assert!(
                    nx > px + 0.08 && step <= 0.25,
                    "{label} doğuya dönüşte sıkışma/titreme: ({px},{pz})->({nx},{nz})"
                );
            }
            assert!(
                world.players[&pid].x > -4.25,
                "{label} doğu odaya dönmeli, x={}",
                world.players[&pid].x
            );
        }
    }

    #[test]
    fn blackjack_tabureleri_duvar_ve_kutu_disinda() {
        // İstemci constants.js BLACKJACK_SEAT_SPOTS ile aynı 5 tabure:
        // (-19.5 + 1.85*cos a, 1.5 + 1.85*sin a), a = -60,-30,0,30,60°, r = 0.24
        const STOOL_R: f64 = 0.24;
        const WALL_X_ROOM: f64 = 21.0;
        const WALL_Z_ROOM: f64 = 12.0;
        let world = World::new();
        let stools: Vec<(f64, f64)> = [-60.0_f64, -30.0, 0.0, 30.0, 60.0]
            .into_iter()
            .map(|deg| {
                let a = deg.to_radians();
                (-19.5 + 1.85 * a.cos(), 1.5 + 1.85 * a.sin())
            })
            .collect();

        for (i, &(sx, sz)) in stools.iter().enumerate() {
            assert!(
                sx.abs() + STOOL_R <= WALL_X_ROOM && sz.abs() + STOOL_R <= WALL_Z_ROOM,
                "BLACKJACK tabure {i} dış duvar içinde değil: ({sx}, {sz})"
            );
            assert!(
                in_map_bounds(sx, sz),
                "BLACKJACK tabure {i} harita sınırı dışında: ({sx}, {sz})"
            );
            for_each_static_box(&world.tables, |b| {
                let cx = sx.clamp(b.x - b.half_w, b.x + b.half_w);
                let cz = sz.clamp(b.z - b.half_d, b.z + b.half_d);
                let dist = (sx - cx).hypot(sz - cz);
                assert!(
                    dist >= STOOL_R - 1e-9,
                    "BLACKJACK tabure {i} ({sx}, {sz}) kutuya ({}, {}) çakışıyor: dist={dist}",
                    b.x,
                    b.z
                );
            });
            for (j, &(ox, oz)) in stools.iter().enumerate().skip(i + 1) {
                let pair_dist = (sx - ox).hypot(sz - oz);
                assert!(
                    pair_dist >= 2.0 * STOOL_R,
                    "BLACKJACK tabure {i} ve {j} çakışıyor: dist={pair_dist}"
                );
            }
        }
    }

    #[test]
    fn admin_olmayan_bot_ekleyemez_ve_kaldiramaz() {
        let now = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, _arx, _ka) = join_discord(&mut world, "Yonetici", admin_did, now);
        let (normal_pid, mut nrx, _kn) =
            join_discord(&mut world, "Normal", "900000000000000002", now);
        let (web_pid, mut wrx) = join_plain(&mut world, "WebKullanici", now);
        drain_json(&mut nrx);
        drain_json(&mut wrx);

        for unauthorized in [&normal_pid, &web_pid] {
            assert!(world
                .handle_admin_bot_ekle(unauthorized, 0, 2, now)
                .is_empty());
            assert!(world
                .handle_admin_bot_kaldir(unauthorized, 0, now)
                .is_empty());
        }
        assert!(world.tables[0].occupants.iter().all(Option::is_none));
        assert!(drain_json(&mut nrx).is_empty());
        assert!(drain_json(&mut wrx).is_empty());

        // Admin 1 bot ekledikten sonra bot koltuk 1'e oturur (koltuk 0 boş kalır), admin olmayan kaldıramaz
        dispatch_deliveries(world.handle_admin_bot_ekle(&admin_pid, 0, 1, now));
        assert!(world.tables[0].occupants[0].is_none());
        assert!(world.tables[0].occupants[1].is_some());
        assert_eq!(
            world.tables[0].occupants.iter().filter(|o| o.is_some()).count(),
            1
        );
        assert!(world
            .handle_admin_bot_kaldir(&normal_pid, 0, now)
            .is_empty());
        assert!(world.handle_admin_bot_kaldir(&web_pid, 0, now).is_empty());
        assert_eq!(
            world.tables[0].occupants.iter().filter(|o| o.is_some()).count(),
            1
        );
    }

    #[test]
    fn dolu_masaya_fazla_bot_eklenmez_ve_aktif_oyunda_eklenmez() {
        let now = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Yonetici", admin_did, now);
        let (p1_pid, _p1_rx, _k1) = join_discord(&mut world, "Oyuncu1", "900000000000000002", now);

        // Koltuk 0'a admin, koltuk 1'e gerçek oyuncu otursun (2 boş koltuk kalır: 2 ve 3)
        let s0 = world.tables[0].seats[0];
        let s1 = world.tables[0].seats[1];
        place(&mut world, &admin_pid, s0.stand_x, s0.stand_z);
        place(&mut world, &p1_pid, s1.stand_x, s1.stand_z);
        dispatch_deliveries(world.handle_sit_deliveries_at(&admin_pid, 0, 0, now));
        dispatch_deliveries(world.handle_sit_deliveries_at(&p1_pid, 0, 1, now));
        drain_json(&mut admin_rx);

        // 3 bot istense bile yalnız 2 boş koltuğa eklenir
        let add_dels = world.handle_admin_bot_ekle(&admin_pid, 0, 3, now);
        assert!(!add_dels.is_empty());
        dispatch_deliveries(add_dels);

        assert!(world.tables[0].occupants.iter().all(Option::is_some));
        let bot_ids: Vec<String> = world
            .players
            .values()
            .filter(|p| p.bot)
            .map(|p| p.id.clone())
            .collect();
        assert_eq!(bot_ids.len(), 2);
        for bid in &bot_ids {
            let b = &world.players[bid];
            assert!(b.bot);
            assert!(b.tx.is_none());
            assert!(b.conn_id.is_none());
            assert!(b.disconnected_at.is_none());
            assert!(b.discord_id.is_none());
            assert_eq!(b.anim, "sit");
        }
        let mut bot_names: Vec<String> = bot_ids
            .iter()
            .map(|id| world.players[id].name.clone())
            .collect();
        bot_names.sort();
        assert_eq!(bot_names, vec!["Bot 1".to_owned(), "Bot 2".to_owned()]);

        // State snapshot'ında bot bayrağı yalnız botlarda true
        let msgs = drain_json(&mut admin_rx);
        let state_msg = msgs
            .iter()
            .rev()
            .find(|m| m["t"] == "state")
            .expect("state bekleniyordu");
        let snap_players = state_msg["players"].as_array().expect("players");
        for sp in snap_players {
            let pid = sp["id"].as_str().unwrap();
            if world.players[pid].bot {
                assert_eq!(sp["bot"], true);
            } else {
                assert!(sp.get("bot").is_none());
            }
        }

        // Dolu masaya ek bot eklenmez
        assert!(world.handle_admin_bot_ekle(&admin_pid, 0, 1, now).is_empty());
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 2);

        // Koltuk 0 gerçek oyuncu olduğu için bot_tick otomatik başlatmaz
        assert!(world.bot_tick(now + Duration::from_secs(10)).is_empty());
        assert!(world.tables[0].okey.is_none());

        // Gerçek oyuncu (koltuk 0) oyunu başlatır
        dispatch_deliveries(world.handle_okey_start(&admin_pid, 0, false, now));
        assert!(world.tables[0].okey.is_some());
        drain_json(&mut admin_rx);

        // Aktif oyun varken bot eklenmez ve botlar kaldırılmaz
        dispatch_deliveries(world.handle_admin_bot_ekle(&admin_pid, 0, 1, now));
        assert!(drain_json(&mut admin_rx).iter().any(|m| m["t"] == "okey_hata"));
        dispatch_deliveries(world.handle_admin_bot_kaldir(&admin_pid, 0, now));
        assert!(drain_json(&mut admin_rx).iter().any(|m| m["t"] == "okey_hata"));
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 2);

        // Oyun bozulunca gerçek oyuncular kalkar, botlar koltuklarında kalır; botlar admin_bot_kaldir ile kaldırılır
        dispatch_deliveries(world.handle_admin_boz(&admin_pid, 0, now));
        assert!(world.tables[0].okey.is_none());
        assert!(world.tables[0].occupants[0].is_none());
        assert!(world.tables[0].occupants[1].is_none());
        assert_eq!(world.players[&admin_pid].seat, None);
        assert_eq!(world.players[&p1_pid].seat, None);
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 2);
        assert!(world.tables[0].occupants[2].is_some());
        assert!(world.tables[0].occupants[3].is_some());

        dispatch_deliveries(world.handle_admin_bot_kaldir(&admin_pid, 0, now));
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 0);
        assert!(world.tables[0].occupants.iter().all(Option::is_none));

        dispatch_deliveries(world.handle_admin_bot_ekle(&admin_pid, 1, 2, now));
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 2);
        dispatch_deliveries(world.handle_admin_bot_kaldir(&admin_pid, 1, now));
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 0);
        assert!(world.tables[1].occupants.iter().all(Option::is_none));
    }

    #[test]
    fn gercek_baslatici_ve_uc_bot_masasi_zaman_asimi_panik_olmadan_oynar() {
        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);

        // Admin koltuk 0'a oturur, 3 bot koltuk 1-3'e yerleşir
        let s0 = world.tables[0].seats[0];
        place(&mut world, &admin_pid, s0.stand_x, s0.stand_z);
        dispatch_deliveries(world.handle_sit_deliveries_at(&admin_pid, 0, 0, t0));
        dispatch_deliveries(world.handle_admin_bot_ekle(&admin_pid, 0, 3, t0));
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 3);
        assert!(world.tables[0].occupants.iter().all(Option::is_some));
        assert_eq!(
            world.tables[0].occupants[0].as_deref(),
            Some(admin_pid.as_str())
        );

        // Bot tick oyunu kendiliğinden başlatmaz; gerçek oyuncu (koltuk 0) başlatır
        assert!(world.bot_tick(t0 + Duration::from_secs(10)).is_empty());
        assert!(world.tables[0].okey.is_none());
        dispatch_deliveries(world.handle_okey_start(&admin_pid, 0, false, t0));
        assert!(world.tables[0].okey.is_some());

        // Simüle edilmiş zamanı ilerlet: en az bir el biter ve 2. el başlar
        let mut t = t0 + Duration::from_millis(200);
        let step = Duration::from_millis(200);
        let mut hand_completed = false;
        let mut second_hand_started = false;
        let empty_tried = HashSet::new();

        for _ in 0..4000 {
            let mut dels = Vec::new();
            let seat0_action = world.tables[0].okey.as_ref().and_then(|s| {
                if s.oyun.bitti_mi() {
                    return None;
                }
                if s.sonraki_el_bekliyor {
                    return (!s.hazir[0]).then_some(None);
                }
                if !s.el.bitti_mi() && s.el.sira() == 0 {
                    let mut rng = rand::thread_rng();
                    let karar = crate::bot::sonraki_hamle_sec(
                        &s.el,
                        0,
                        true,
                        crate::bot::MAX_TUR_ISLEME,
                        &empty_tried,
                        &mut rng,
                    )?;
                    let hamle = match karar {
                        crate::bot::BotHamleKarari::Cek(h)
                        | crate::bot::BotHamleKarari::Ac(h)
                        | crate::bot::BotHamleKarari::At(h)
                        | crate::bot::BotHamleKarari::Isle { hamle: h, .. } => h,
                    };
                    return Some(Some(hamle));
                }
                None
            });
            match seat0_action {
                Some(None) => dels.extend(world.handle_okey_hazir(&admin_pid, Some(0), t)),
                Some(Some(hamle)) => dels.extend(world.handle_okey_hamle(&admin_pid, hamle, t)),
                None => {}
            }

            dels.extend(world.bot_tick(t));
            dels.extend(world.tick_okey(t));
            dispatch_deliveries(dels);
            drain_json(&mut admin_rx);

            if let Some(session) = world.tables[0].okey.as_ref() {
                assert!(
                    session.ardisik_zaman_asimi.iter().all(|&c| c == 0),
                    "botlar zaman aşımı yememeli"
                );
                assert!(
                    !session
                        .el
                        .cezalar()
                        .iter()
                        .any(|c| c.tur == okey_kural::CezaTuru::SureAsimi),
                    "aktif elde SureAsimi cezası olmamalı"
                );
                for kayit in session.oyun.el_gecmisi() {
                    assert!(
                        !kayit
                            .cezalar
                            .iter()
                            .any(|c| c.tur == okey_kural::CezaTuru::SureAsimi),
                        "biten elde SureAsimi cezası olmamalı"
                    );
                }
                if !session.oyun.el_gecmisi().is_empty() {
                    hand_completed = true;
                }

                if session.el_no >= 2 || session.oyun.bitti_mi() {
                    second_hand_started = true;
                    break;
                }
            }
            t += step;
        }

        assert!(hand_completed, "en az bir el tamamlanmalı");
        assert!(
            second_hand_started,
            "botlar el sonunda otomatik hazır olup sonraki eli başlatmalı"
        );
    }

    #[test]
    fn gercek_oyuncu_odadan_cikinca_botlar_temizlenir_ve_tx_none_panik_yok() {
        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let s0 = world.tables[0].seats[0];
        place(&mut world, &admin_pid, s0.stand_x, s0.stand_z);
        dispatch_deliveries(world.handle_sit_deliveries_at(&admin_pid, 0, 0, t0));
        dispatch_deliveries(world.handle_admin_bot_ekle(&admin_pid, 0, 3, t0));

        let bot_id = world.tables[0].occupants[1].clone().expect("bot 1");
        assert!(world.players[&bot_id].bot);
        assert!(world.players[&bot_id].tx.is_none());

        // tx None olan bota hata/yayın teslimatları paniklemez
        assert!(world.make_okey_error(&bot_id, 0, "deneme").is_none());
        dispatch_deliveries(world.handle_okey_start(&admin_pid, 0, false, t0));
        assert!(world.tables[0].okey.is_some());
        dispatch_deliveries(world.build_state_deliveries());
        // Aktif oyundaki kopma 15+30 kuralıyla tick'te yönetilir (expire_disconnected atlar);
        // bu test oyun dışı temizliği sınar, o yüzden oyun önce bozulur.
        dispatch_deliveries(world.handle_admin_boz(&admin_pid, 0, t0 + Duration::from_secs(1)));
        assert!(!world.is_in_active_game(&admin_pid));
        drain_json(&mut admin_rx);

        // Gerçek oyuncu kopup süresi dolunca (expire_disconnected -> remove_player) botlar temizlenir
        let cid = world.players[&admin_pid].conn_id.expect("admin conn");
        dispatch_deliveries(world.mark_disconnected(&admin_pid, cid, t0 + Duration::from_secs(5)));
        // Henüz away penceresinde: gerçek oyuncu kaydı duruyor
        assert!(!world.is_empty());

        let t_expire = t0 + Duration::from_secs(5) + RESUME_GRACE;
        dispatch_deliveries(world.expire_disconnected(t_expire));
        assert!(world.is_empty());
        assert!(world.players.is_empty());
        assert!(world.tables[0].occupants.iter().all(Option::is_none));
        assert!(world.tables[0].okey.is_none());

        // Yalnız bot kaldığı bir senaryoda doğrudan remove_player da temizler
        let (admin2, _rx2, _k2) = join_discord(&mut world, "Yonetici2", admin_did, t_expire);
        dispatch_deliveries(world.handle_admin_bot_ekle(&admin2, 1, 2, t_expire));
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 2);
        dispatch_deliveries(world.remove_player(&admin2));
        assert!(world.is_empty());
        assert!(world.players.is_empty());
        assert!(world.tables[1].occupants.iter().all(Option::is_none));
    }

    #[test]
    fn bot_koltuk_sifira_oturmaz_ve_yalniz_botlarla_oyun_baslamaz() {
        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let (p1_pid, mut p1_rx, _k1) =
            join_discord(&mut world, "Oyuncu1", "900000000000000002", t0);
        drain_json(&mut admin_rx);
        drain_json(&mut p1_rx);

        // Boş masa 0'a 3 bot eklenir: yalnız koltuk 1-3 dolar, koltuk 0 boş kalır
        let add_dels = world.handle_admin_bot_ekle(&admin_pid, 0, 3, t0);
        assert!(!add_dels.is_empty());
        dispatch_deliveries(add_dels);
        assert!(world.tables[0].occupants[0].is_none());
        for seat in 1..SEATS_PER_TABLE {
            let pid = world.tables[0].occupants[seat]
                .as_deref()
                .expect("koltuk 1-3 bot dolu olmalı");
            assert!(world.players[pid].bot);
        }
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 3);

        // Koltuk 0 boş olsa da tekrar bot eklenemez (4. bot koltuk 0'a oturamaz)
        assert!(world.handle_admin_bot_ekle(&admin_pid, 0, 1, t0).is_empty());
        assert!(world.tables[0].occupants[0].is_none());
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 3);

        // adet=4 gelse bile en fazla 3 bot (koltuk 1-3) yerleşir, koltuk 0 boş kalır
        dispatch_deliveries(world.handle_admin_bot_ekle(&admin_pid, 1, 4, t0));
        assert!(world.tables[1].occupants[0].is_none());
        assert_eq!(
            world.tables[1].occupants[1..]
                .iter()
                .filter(|o| o.is_some())
                .count(),
            3
        );
        dispatch_deliveries(world.handle_admin_bot_kaldir(&admin_pid, 1, t0));

        // Koltuk 0 boş ve yalnız botlar varken bot_tick uzun süre ilerlese de oyun başlamaz
        assert!(world.bot_tick(t0 + Duration::from_secs(5)).is_empty());
        assert!(world.bot_tick(t0 + Duration::from_secs(60)).is_empty());
        assert!(world.tables[0].okey.is_none());

        // Ayaktaki gerçek oyuncu veya bot başlatmayı denerse reddedilir
        drain_json(&mut admin_rx);
        dispatch_deliveries(world.handle_okey_start(&admin_pid, 0, false, t0));
        assert!(world.tables[0].okey.is_none());
        assert!(drain_json(&mut admin_rx).iter().any(|m| m["t"] == "okey_hata"));

        let bot1_id = world.tables[0].occupants[1].clone().expect("bot 1");
        assert!(world.handle_okey_start(&bot1_id, 0, false, t0).is_empty());
        assert!(world.tables[0].okey.is_none());

        // Başka masada koltuk 1'de oturan gerçek oyuncu + 2 bot varken koltuk 0 boşsa oyun başlamaz
        let m1_s1 = world.tables[1].seats[1];
        place(&mut world, &p1_pid, m1_s1.stand_x, m1_s1.stand_z);
        dispatch_deliveries(world.handle_sit_deliveries_at(&p1_pid, 1, 1, t0));
        dispatch_deliveries(world.handle_admin_bot_ekle(&admin_pid, 1, 3, t0));
        assert!(world.tables[1].occupants[0].is_none());
        assert!(world.tables[1].occupants[2].is_some());
        assert!(world.tables[1].occupants[3].is_some());
        drain_json(&mut p1_rx);
        dispatch_deliveries(world.handle_okey_start(&p1_pid, 1, false, t0));
        assert!(world.tables[1].okey.is_none());
        assert!(drain_json(&mut p1_rx).iter().any(|m| m["t"] == "okey_hata"));

        // Gerçek oyuncu koltuk 0'a oturunca oyunu başlatabilir
        let s0 = world.tables[0].seats[0];
        place(&mut world, &admin_pid, s0.stand_x, s0.stand_z);
        dispatch_deliveries(world.handle_sit_deliveries_at(&admin_pid, 0, 0, t0));
        dispatch_deliveries(world.handle_okey_start(&admin_pid, 0, false, t0));
        assert!(world.tables[0]
            .okey
            .as_ref()
            .is_some_and(|s| !s.oyun.bitti_mi()));

        // Oyun bitince bot_tick otomatik yeni oyun başlatmaz; koltuk 0'daki gerçek oyuncu yeniden başlatır
        mark_session_finished(world.tables[0].okey.as_mut().expect("masa 0 oturumu"));
        assert!(world.bot_tick(t0 + Duration::from_secs(30)).is_empty());
        assert!(world.tables[0]
            .okey
            .as_ref()
            .is_some_and(|s| s.oyun.bitti_mi()));

        let t_restart = t0 + Duration::from_secs(35);
        dispatch_deliveries(world.handle_okey_start(&admin_pid, 0, false, t_restart));
        let new_sess = world.tables[0].okey.as_ref().expect("yeni oturum başlamalı");
        assert!(!new_sess.oyun.bitti_mi());
        assert_eq!(new_sess.el_no, 1);
    }

    #[test]
    fn aktif_oyunda_admin_kaldir_botu_silip_koltugu_rezerve_eder_ve_oturt_devralir() {
        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let (yedek_pid, mut yedek_rx) = join_plain(&mut world, "Devralan", t0);
        let (yanci_pid, mut yanci_rx) = join_plain(&mut world, "YanciBot", t0);

        // Masa 0: koltuk 0'da gerçek oyuncu (admin), koltuk 1-3'te 3 bot
        let s0 = world.tables[0].seats[0];
        place(&mut world, &admin_pid, s0.stand_x, s0.stand_z);
        dispatch_deliveries(world.handle_sit_deliveries_at(&admin_pid, 0, 0, t0));
        dispatch_deliveries(world.handle_admin_bot_ekle(&admin_pid, 0, 3, t0));
        let t_start = t0 + Duration::from_secs(1);
        dispatch_deliveries(world.handle_okey_start(&admin_pid, 0, false, t_start));
        assert!(world.tables[0].okey.is_some());

        // Sıra koltuk 0'da başladıysa tek tur oynatıp sırayı bir bota (koltuk 1-3) geçir
        let empty_tried = HashSet::new();
        for _ in 0..4 {
            let hamle_opt = world.tables[0].okey.as_ref().and_then(|s| {
                if s.el.sira() != 0 {
                    return None;
                }
                let mut rng = rand::thread_rng();
                let karar = crate::bot::sonraki_hamle_sec(
                    &s.el,
                    0,
                    true,
                    crate::bot::MAX_TUR_ISLEME,
                    &empty_tried,
                    &mut rng,
                )?;
                Some(match karar {
                    crate::bot::BotHamleKarari::Cek(h)
                    | crate::bot::BotHamleKarari::Ac(h)
                    | crate::bot::BotHamleKarari::At(h)
                    | crate::bot::BotHamleKarari::Isle { hamle: h, .. } => h,
                })
            });
            let Some(hamle) = hamle_opt else {
                break;
            };
            dispatch_deliveries(world.handle_okey_hamle(&admin_pid, hamle, t_start));
        }

        let sira = world.tables[0].okey.as_ref().unwrap().el.sira();
        assert_ne!(sira, 0, "sıra bir bot koltuğunda olmalı");
        let target_bot_id = world.tables[0].occupants[sira]
            .clone()
            .expect("sıradaki bot");
        assert!(world.players[&target_bot_id].bot);
        let hand_before = world.tables[0].okey.as_ref().unwrap().el.eller()[sira].clone();

        // Yancı sıradaki botun yanına otursun
        let y_def = world.tables[0].yanci_seats[sira];
        place(&mut world, &yanci_pid, y_def.stand_x, y_def.stand_z);
        dispatch_deliveries(world.handle_yanci_otur(&yanci_pid, 0, sira, t_start));
        drain_json(&mut admin_rx);
        drain_json(&mut yedek_rx);
        drain_json(&mut yanci_rx);

        // Aktif oyunda admin sıradaki botu kaldırır -> koltuk rezerve edilir, bot hayalet kalmadan silinir
        let t1 = t_start + Duration::from_secs(10);
        let dels = world.handle_admin_kaldir(&admin_pid, &target_bot_id, t1);
        assert!(!dels.is_empty());
        dispatch_deliveries(dels);

        assert!(world.tables[0].okey.is_some(), "oyun bozulmamalı");
        assert!(world.tables[0].occupants[sira].is_none());
        assert!(
            !world.players.contains_key(&target_bot_id),
            "kaldırılan bot players içinde hayalet kalmamalı"
        );
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 2);
        assert!(
            world
                .players
                .values()
                .filter(|p| p.bot)
                .all(|p| p.seat.is_some()),
            "koltuğu olmayan bot asla players'ta kalmamalı"
        );
        assert!(world.tables[0].yanci.is_none());
        assert_eq!(world.players[&yanci_pid].yanci, None);

        {
            let sess = world.tables[0].okey.as_ref().unwrap();
            assert_eq!(sess.el.eller()[sira], hand_before);
            assert!(sess.dusmus[sira]);
            assert!(sess.admin_kaldirdi[sira]);
            assert!(sess.kopma_zamani[sira].is_none());
            assert!(sess.sira_bitis.is_none());
            assert!(sess.donmus_sira_kalan.is_some());
        }

        let admin_msgs = drain_json(&mut admin_rx);
        assert!(admin_msgs
            .iter()
            .any(|m| m["t"] == "left" && m["id"] == target_bot_id));
        assert!(admin_msgs
            .iter()
            .any(|m| m["t"] == "okey_durum" && m["admin_kaldirdi"][sira] == true));

        // Süre donduğu için uzun süre geçse bile zaman aşımı veya bozulma olmaz
        assert!(world.tick_okey(t1 + Duration::from_secs(300)).is_empty());

        // Gerçek oyuncu admin_oturt ile kaldırılan botun koltuğunu ve elini devralır
        let t2 = t1 + Duration::from_secs(60);
        let oturt_dels = world.handle_admin_oturt(&admin_pid, 0, sira, &yedek_pid, t2);
        assert!(!oturt_dels.is_empty());
        dispatch_deliveries(oturt_dels);

        assert_eq!(world.players[&yedek_pid].seat, Some((0, sira)));
        assert_eq!(
            world.tables[0].occupants[sira].as_deref(),
            Some(yedek_pid.as_str())
        );
        {
            let sess = world.tables[0].okey.as_ref().unwrap();
            assert_eq!(sess.oyuncu_idleri[sira], yedek_pid);
            assert_eq!(sess.el.eller()[sira], hand_before);
            assert!(!sess.dusmus[sira]);
            assert!(!sess.admin_kaldirdi[sira]);
            assert!(sess.sira_bitis.is_some());
        }
        let y_msgs = drain_json(&mut yedek_rx);
        assert!(y_msgs
            .iter()
            .any(|m| m["t"] == "okey_durum" && m["rol"] == "oyuncu"));
        // Zaten silinmiş bot için yinelenen left yayını gitmemeli
        let admin_msgs2 = drain_json(&mut admin_rx);
        assert!(!admin_msgs2
            .iter()
            .any(|m| m["t"] == "left" && m["id"] == target_bot_id));

        // Savunma amaçlı bot_tick süpürmesi: koltuksuz kalmış bir bot varsa temizler
        let other_seat = (1..OYUNCU_SAYISI)
            .find(|&s| s != sira)
            .expect("diğer bot koltuğu");
        let orphan_bot_id = world.tables[0].occupants[other_seat]
            .take()
            .expect("diğer bot");
        assert!(world.players[&orphan_bot_id].bot);
        world.players.get_mut(&orphan_bot_id).unwrap().seat = None;
        drain_json(&mut admin_rx);
        dispatch_deliveries(world.bot_tick(t2 + Duration::from_secs(1)));
        assert!(!world.players.contains_key(&orphan_bot_id));
        assert!(drain_json(&mut admin_rx)
            .iter()
            .any(|m| m["t"] == "left" && m["id"] == orphan_bot_id));
    }

    #[test]
    fn bot_ekle_max_players_doluysa_gercek_oyuncu_cikarmaz() {
        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let mut real_ids = vec![admin_pid.clone()];
        let mut _rxs = Vec::new();

        // MAX_PLAYERS - 1 gerçek oyuncu doldur; ilk 2 gerçek oyuncuyu away (kopmuş) yap
        for i in 1..(MAX_PLAYERS - 1) {
            let (pid, rx) = join_plain(&mut world, &format!("Oyuncu{i}"), t0);
            real_ids.push(pid);
            _rxs.push(rx);
        }
        assert_eq!(world.players.len(), MAX_PLAYERS - 1);

        let away1 = real_ids[1].clone();
        let away2 = real_ids[2].clone();
        let c1 = world.players[&away1].conn_id.expect("c1");
        let c2 = world.players[&away2].conn_id.expect("c2");
        world.mark_disconnected(&away1, c1, t0);
        world.mark_disconnected(&away2, c2, t0 + Duration::from_secs(1));
        assert!(world.players[&away1].disconnected_at.is_some());
        assert!(world.players[&away2].disconnected_at.is_some());
        drain_json(&mut admin_rx);

        // Yalnız 1 boş yuva var: 3 bot istense de yalnız 1 bot eklenir, away oyuncular silinmez
        let dels1 = world.handle_admin_bot_ekle(&admin_pid, 0, 3, t0 + Duration::from_secs(2));
        assert!(!dels1.is_empty());
        dispatch_deliveries(dels1);
        assert_eq!(world.players.len(), MAX_PLAYERS);
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 1);
        for rid in &real_ids {
            assert!(
                world.players.contains_key(rid),
                "bot eklerken gerçek oyuncu ({rid}) çıkarılmamalı"
            );
        }
        drain_json(&mut admin_rx);

        // Oda tamamen dolu (away oyuncular olsa bile): hiç bot eklenmez ve boş teslimat döner
        let dels2 = world.handle_admin_bot_ekle(&admin_pid, 0, 2, t0 + Duration::from_secs(3));
        assert!(dels2.is_empty(), "yer yokken boş teslimat dönmeli");
        assert!(drain_json(&mut admin_rx).is_empty());
        assert_eq!(world.players.len(), MAX_PLAYERS);
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 1);
        for rid in &real_ids {
            assert!(
                world.players.contains_key(rid),
                "oda doluyken gerçek oyuncu ({rid}) çıkarılmamalı"
            );
        }
    }

    #[test]
    fn botlar_abort_boz_ve_iptalde_koltukta_kalir_yalniz_izinli_yollardan_silinir() {
        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let (p1_pid, mut p1_rx, _k1) =
            join_discord(&mut world, "Oyuncu1", "900000000000000002", t0);

        let seat0 = world.tables[0].seats[0];
        let seat1 = world.tables[0].seats[1];
        place(&mut world, &admin_pid, seat0.stand_x, seat0.stand_z);
        place(&mut world, &p1_pid, seat1.stand_x, seat1.stand_z);
        dispatch_deliveries(world.handle_sit_deliveries_at(&admin_pid, 0, 0, t0));
        dispatch_deliveries(world.handle_sit_deliveries_at(&p1_pid, 0, 1, t0));
        dispatch_deliveries(world.handle_admin_bot_ekle(&admin_pid, 0, 2, t0));

        let bot2_id = world.tables[0].occupants[2].clone().expect("bot 2");
        let bot3_id = world.tables[0].occupants[3].clone().expect("bot 3");

        // 1) admin_boz -> gerçek oyuncular kalkar, botlar koltuklarında kalır
        dispatch_deliveries(world.handle_okey_start(&admin_pid, 0, false, t0));
        drain_json(&mut admin_rx);
        drain_json(&mut p1_rx);

        dispatch_deliveries(world.handle_admin_boz(&admin_pid, 0, t0 + Duration::from_secs(1)));
        assert!(world.tables[0].okey.is_none());
        assert_eq!(world.players[&admin_pid].seat, None);
        assert_eq!(world.players[&p1_pid].seat, None);
        assert!(world.tables[0].occupants[0].is_none());
        assert!(world.tables[0].occupants[1].is_none());
        assert_eq!(
            world.tables[0].occupants[2].as_deref(),
            Some(bot2_id.as_str())
        );
        assert_eq!(
            world.tables[0].occupants[3].as_deref(),
            Some(bot3_id.as_str())
        );
        assert_eq!(world.players[&bot2_id].seat, Some((0, 2)));
        assert_eq!(world.players[&bot3_id].seat, Some((0, 3)));
        let boz_msgs = drain_json(&mut admin_rx);
        assert!(boz_msgs.iter().any(|m| m["t"] == "okey_bozuldu"));
        assert!(!boz_msgs
            .iter()
            .any(|m| m["t"] == "left" && (m["id"] == bot2_id || m["id"] == bot3_id)));

        // 2) cancel_okey_if_participant (gerçek oyuncu kalkarsa) -> botlar koltuklarında kalır
        let t1 = t0 + Duration::from_secs(2);
        place(&mut world, &admin_pid, seat0.stand_x, seat0.stand_z);
        place(&mut world, &p1_pid, seat1.stand_x, seat1.stand_z);
        dispatch_deliveries(world.handle_sit_deliveries_at(&admin_pid, 0, 0, t1));
        dispatch_deliveries(world.handle_sit_deliveries_at(&p1_pid, 0, 1, t1));
        dispatch_deliveries(world.handle_okey_start(&admin_pid, 0, false, t1));
        drain_json(&mut admin_rx);

        dispatch_deliveries(world.handle_stand(&p1_pid, t1 + Duration::from_secs(1)));
        assert!(world.tables[0].okey.is_none());
        assert_eq!(
            world.tables[0].occupants[2].as_deref(),
            Some(bot2_id.as_str())
        );
        assert_eq!(
            world.tables[0].occupants[3].as_deref(),
            Some(bot3_id.as_str())
        );
        assert_eq!(world.players[&bot2_id].seat, Some((0, 2)));
        assert_eq!(world.players[&bot3_id].seat, Some((0, 3)));

        // 3) abort_okey_table (bağlantı düşmesiyle p1 silinir ama odada admin var) -> botlar kalır
        let t2 = t0 + Duration::from_secs(5);
        place(&mut world, &p1_pid, seat1.stand_x, seat1.stand_z);
        dispatch_deliveries(world.handle_sit_deliveries_at(&p1_pid, 0, 1, t2));
        dispatch_deliveries(world.handle_okey_start(&admin_pid, 0, false, t2));
        drain_json(&mut admin_rx);

        dispatch_deliveries(world.abort_okey_table(
            0,
            "baglanti",
            1,
            true,
            t2 + Duration::from_secs(1),
        ));
        assert!(world.tables[0].okey.is_none());
        assert!(!world.players.contains_key(&p1_pid));
        assert_eq!(world.players[&admin_pid].seat, None);
        assert_eq!(
            world.tables[0].occupants[2].as_deref(),
            Some(bot2_id.as_str())
        );
        assert_eq!(
            world.tables[0].occupants[3].as_deref(),
            Some(bot3_id.as_str())
        );
        assert_eq!(world.players[&bot2_id].seat, Some((0, 2)));
        assert_eq!(world.players[&bot3_id].seat, Some((0, 3)));

        // 4) İzinli yol (a): admin "Botları Kaldır" ile botlar silinir
        dispatch_deliveries(world.handle_admin_bot_kaldir(
            &admin_pid,
            0,
            t2 + Duration::from_secs(2),
        ));
        assert_eq!(world.players.values().filter(|p| p.bot).count(), 0);
        assert!(world.tables[0].occupants.iter().all(Option::is_none));
    }

    #[test]
    fn blackjack_tabureleri_ve_kalkis_noktalari_parite_ve_engelsiz() {
        let world = World::new();
        let acilar = [-60.0_f64, -30.0, 0.0, 30.0, 60.0];
        for (i, deg) in acilar.into_iter().enumerate() {
            let a = deg.to_radians();
            let s = BLACKJACK_SEATS[i];
            assert!((s.x - (-19.5 + 1.85 * a.cos())).abs() < 1e-12);
            assert!((s.z - (1.5 + 1.85 * a.sin())).abs() < 1e-12);
            assert_outside_all_boxes_and_in_bounds(
                &world,
                s.stand_x,
                s.stand_z,
                &format!("BLACKJACK_SEATS[{i}] kalkış"),
            );
            assert!(
                (s.x - s.stand_x).hypot(s.z - s.stand_z) <= SIT_RANGE,
                "BLACKJACK_SEATS[{i}] kalkış noktası SIT_RANGE içinde olmalı"
            );
        }
    }

    #[test]
    fn blackjack_otur_kalk_menzil_ve_okey_cakisma_reddi() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (a, mut rxa) = join_plain(&mut world, "Ali", t0);
        let (b, mut rxb) = join_plain(&mut world, "Veli", t0);
        drain_json(&mut rxa);
        drain_json(&mut rxb);

        let bj2 = BLACKJACK_SEATS[2];

        // Menzil dışı oturma -> bj_hata (menzil_disi)
        place(&mut world, &a, 5.0, 3.0);
        dispatch_deliveries(world.handle_bj_otur(&a, 2, t0));
        assert_eq!(world.players[&a].blackjack, None);
        let err_msgs = drain_json(&mut rxa);
        assert!(err_msgs
            .iter()
            .any(|m| m["t"] == "bj_hata" && m["kod"] == "menzil_disi"));

        // Menzil içinde oturma -> state'te blackjack: { koltuk: 2 } ve bj_durum
        place(&mut world, &a, bj2.stand_x, bj2.stand_z);
        dispatch_deliveries(world.handle_bj_otur(&a, 2, t0));
        assert_eq!(world.players[&a].blackjack, Some(2));
        assert_eq!(world.players[&a].anim, "sit");
        assert!(world.has_active_game());
        assert!(world.is_in_active_game(&a));

        let a_msgs = drain_json(&mut rxa);
        let state_msg = a_msgs
            .iter()
            .find(|m| m["t"] == "state")
            .expect("state bekleniyordu");
        let snap_a = state_msg["players"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == a)
            .expect("a snapshot");
        assert_eq!(snap_a["blackjack"], serde_json::json!({ "koltuk": 2 }));
        assert!(a_msgs
            .iter()
            .any(|m| m["t"] == "bj_durum" && m["benim_koltugum"] == 2));

        // Otururken hareket yok sayılır
        world.handle_move(&a, 0.0, 0.0, 0.0, "walk", t0 + Duration::from_secs(1));
        assert!((world.players[&a].x - bj2.x).abs() < 1e-9);

        // Blackjack'te oturan oyuncu aynı anda okey/salon/yancı koltuğuna oturamaz
        let o0 = world.tables[0].seats[0];
        place(&mut world, &a, o0.stand_x, o0.stand_z);
        assert!(world.handle_sit(&a, 0, 0).is_none());
        assert!(world.tables[0].occupants[0].is_none());
        let l0 = LOUNGE_SEATS[0];
        place(&mut world, &a, l0.stand_x, l0.stand_z);
        assert!(world.handle_sit_salon(&a, 0).is_none());
        assert_eq!(world.players[&a].salon, None);

        // Okey koltuğunda oturan b, blackjack koltuğuna oturamaz
        place(&mut world, &b, o0.stand_x, o0.stand_z);
        assert!(world.handle_sit(&b, 0, 0).is_some());
        drain_json(&mut rxb);
        place(&mut world, &b, BLACKJACK_SEATS[0].stand_x, BLACKJACK_SEATS[0].stand_z);
        dispatch_deliveries(world.handle_bj_otur(&b, 0, t0));
        assert_eq!(world.players[&b].blackjack, None);
        assert!(drain_json(&mut rxb)
            .iter()
            .any(|m| m["t"] == "bj_hata" && m["kod"] == "zaten_oturuyor"));

        // bj_kalk ile kalkış -> stand noktasına döner ve blackjack alanı silinir
        dispatch_deliveries(world.handle_bj_kalk(&a, t0 + Duration::from_secs(2)));
        assert_eq!(world.players[&a].blackjack, None);
        assert_eq!(world.players[&a].anim, "idle");
        assert!((world.players[&a].x - bj2.stand_x).abs() < 1e-9);
        assert!((world.players[&a].z - bj2.stand_z).abs() < 1e-9);
        assert!(!world.has_active_blackjack_game());
        let after_kalk = drain_json(&mut rxa);
        let st2 = after_kalk
            .iter()
            .find(|m| m["t"] == "state")
            .expect("kalk state");
        let snap_a2 = st2["players"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == a)
            .unwrap();
        assert!(snap_a2.get("blackjack").is_none());

        // Genel stand mesajı da blackjack koltuğundan kaldırır
        dispatch_deliveries(world.handle_bj_otur(&a, 2, t0 + Duration::from_secs(3)));
        assert_eq!(world.players[&a].blackjack, Some(2));
        dispatch_deliveries(world.handle_stand(&a, t0 + Duration::from_secs(4)));
        assert_eq!(world.players[&a].blackjack, None);
    }

    #[test]
    fn blackjack_ayni_bahis_yayinlanmaz_ve_bayat_hamle_dusurulur() {
        use crate::blackjack::{BlackjackTiming, BJ_BAHIS_SURESI};
        use blackjack_kural::{Ayakkabi, Ayarlar, Kart, Renk, Rutbe};

        let mut world = World::new();
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                Kart::yeni(Renk::Maca, Rutbe::Sekiz),  // p1 kart 1
                Kart::yeni(Renk::Karo, Rutbe::Yedi),   // krupiye açık
                Kart::yeni(Renk::Kupa, Rutbe::Sekiz),  // p1 kart 2 (çift)
                Kart::yeni(Renk::Sinek, Rutbe::Vale),  // krupiye kapalı -> 17
                Kart::yeni(Renk::Maca, Rutbe::On),     // el 1 -> 18
                Kart::yeni(Renk::Maca, Rutbe::Uc),     // el 2 -> 11
                Kart::yeni(Renk::Karo, Rutbe::Dokuz),  // el 2 -> 20
            ],
            6,
        );
        world.blackjack =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());
        let t0 = Instant::now();
        let (p1, _rx) = join_plain(&mut world, "Birinci", t0);
        let (_izleyen, _rx2) = join_plain(&mut world, "Izleyen", t0);
        // Yalnız gönderene tek yanıt: izleyene yayın yok
        let yalniz_gonderene = |d: Vec<Delivery>| d.len() == 1 && d[0].recipients.len() == 1;
        place(&mut world, &p1, BLACKJACK_SEATS[0].stand_x, BLACKJACK_SEATS[0].stand_z);
        dispatch_deliveries(world.handle_bj_otur(&p1, 0, t0));

        assert_eq!(world.handle_bj_bahis(&p1, 100, t0).len(), 2);
        assert!(yalniz_gonderene(world.handle_bj_bahis(&p1, 100, t0)), "aynı bahis yayınlanmamalı");
        assert_eq!(world.handle_bj_bahis(&p1, 50, t0).len(), 2, "değişen bahis yayınlanmalı");

        let t = t0 + BJ_BAHIS_SURESI;
        dispatch_deliveries(world.tick_blackjack(t));
        assert_eq!(world.handle_bj_hamle(&p1, BjHamle::Bol, Some((0, 2)), t).len(), 2);
        // İlk elde Dur; çift basışın ikincisi 2. eli kapatmamalı
        assert_eq!(world.handle_bj_hamle(&p1, BjHamle::Dur, Some((0, 2)), t).len(), 2);
        assert!(yalniz_gonderene(world.handle_bj_hamle(&p1, BjHamle::Dur, Some((0, 2)), t)));
        // Kart çek çift basış: ikincisi eski kart sayısını taşır
        assert_eq!(world.handle_bj_hamle(&p1, BjHamle::KartCek, Some((1, 2)), t).len(), 2);
        assert!(yalniz_gonderene(world.handle_bj_hamle(&p1, BjHamle::KartCek, Some((1, 2)), t)));
        let (g, izinli) = world.blackjack.build_gorunum(Some(0), t, 0);
        let k0 = g.koltuklar[0].as_ref().expect("k0");
        assert_eq!(k0.eller[1].kartlar.len(), 3);
        assert_eq!(k0.eller[1].toplam, 20);
        assert!(!izinli.is_empty(), "2. el hâlâ oynanabilir olmalı");
    }

    #[test]
    fn blackjack_world_iki_oyuncu_tam_el_hata_ve_kapali_kart_gizliligi() {
        use crate::blackjack::{BlackjackTiming, BJ_BAHIS_SURESI, BJ_ODEME_BEKLEME};
        use blackjack_kural::{Ayakkabi, Ayarlar, Kart, Renk, Rutbe};

        let mut world = World::new();
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                Kart::yeni(Renk::Maca, Rutbe::Dokuz),  // p1 kart 1
                Kart::yeni(Renk::Kupa, Rutbe::On),     // p2 kart 1
                Kart::yeni(Renk::Karo, Rutbe::Yedi),   // krupiye açık (7)
                Kart::yeni(Renk::Sinek, Rutbe::Dokuz), // p1 kart 2 (18)
                Kart::yeni(Renk::Maca, Rutbe::On),     // p2 kart 2 (20)
                Kart::yeni(Renk::Sinek, Rutbe::Vale),  // krupiye kapalı (benzersiz: Vale -> 17)
            ],
            6,
        );
        world.blackjack =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());

        let t0 = Instant::now();
        let (p1, mut rx1) = join_plain(&mut world, "Birinci", t0);
        let (p2, mut rx2) = join_plain(&mut world, "Ikinci", t0);
        let (spec, mut rxs) = join_plain(&mut world, "Izleyici", t0);

        place(&mut world, &p1, BLACKJACK_SEATS[0].stand_x, BLACKJACK_SEATS[0].stand_z);
        place(&mut world, &p2, BLACKJACK_SEATS[1].stand_x, BLACKJACK_SEATS[1].stand_z);
        dispatch_deliveries(world.handle_bj_otur(&p1, 0, t0));
        dispatch_deliveries(world.handle_bj_otur(&p2, 1, t0));
        dispatch_deliveries(world.handle_bj_bahis(&p1, 100, t0));
        dispatch_deliveries(world.handle_bj_bahis(&p2, 200, t0));
        drain_json(&mut rx1);
        drain_json(&mut rx2);
        drain_json(&mut rxs);

        // Bahis süresi dolunca dağıtım yapılır
        let t_deal = t0 + BJ_BAHIS_SURESI;
        dispatch_deliveries(world.tick_blackjack(t_deal));

        // Kapalı kart (Vale) ne oyuncuya ne izleyiciye sızar
        for rx in [&mut rx1, &mut rx2, &mut rxs] {
            let msgs = drain_json(rx);
            let durum = msgs
                .iter()
                .rev()
                .find(|m| m["t"] == "bj_durum")
                .expect("bj_durum bekleniyordu");
            let raw = serde_json::to_string(durum).unwrap();
            assert!(!raw.contains("Vale"), "kapalı kart JSON'a sızmamalı: {raw}");
            assert!(durum["gorunum"]["krupiye"]["kartlar"][1].is_null());
            assert_eq!(durum["gorunum"]["krupiye"]["toplam"], 7);
        }

        // Sırası olmayan p2 ve oturmuyor olan spec hamle gönderirse yalnız gönderene bj_hata gider
        dispatch_deliveries(world.handle_bj_hamle(&p2, BjHamle::Dur, None, t_deal));
        assert!(drain_json(&mut rx2)
            .iter()
            .any(|m| m["t"] == "bj_hata" && m["kod"] == "sira_sende_degil"));
        assert!(drain_json(&mut rx1).is_empty());

        dispatch_deliveries(world.handle_bj_hamle(&spec, BjHamle::Dur, None, t_deal));
        assert!(drain_json(&mut rxs)
            .iter()
            .any(|m| m["t"] == "bj_hata" && m["kod"] == "koltukta_degil"));
        assert!(drain_json(&mut rx1).is_empty());

        // p1 Dur, p2 Dur -> krupiye 17 -> her ikisi kazanır, Odeme aşaması
        dispatch_deliveries(world.handle_bj_hamle(&p1, BjHamle::Dur, None, t_deal));
        drain_json(&mut rx1);
        drain_json(&mut rx2);
        drain_json(&mut rxs);

        let t_end = t_deal + Duration::from_secs(1);
        dispatch_deliveries(world.handle_bj_hamle(&p2, BjHamle::Dur, None, t_end));
        let msgs1 = drain_json(&mut rx1);
        let odeme = msgs1
            .iter()
            .rev()
            .find(|m| m["t"] == "bj_durum")
            .expect("ödeme bj_durum");
        assert_eq!(odeme["gorunum"]["asama"], "Odeme");
        assert_eq!(odeme["gorunum"]["krupiye"]["kartlar"][1]["rutbe"], "Vale");
        assert_eq!(odeme["gorunum"]["krupiye"]["toplam"], 17);
        assert_eq!(odeme["gorunum"]["koltuklar"][0]["son_net"], 100);
        assert_eq!(odeme["gorunum"]["koltuklar"][1]["son_net"], 200);

        // 4 sn sonra yeni Bahis aşamasına geçer
        dispatch_deliveries(world.tick_blackjack(t_end + BJ_ODEME_BEKLEME));
        let next_msgs = drain_json(&mut rx1);
        assert!(next_msgs
            .iter()
            .any(|m| m["t"] == "bj_durum" && m["gorunum"]["asama"] == "Bahis"));
    }

    #[test]
    fn blackjack_admin_kaldir_yetki_kontrolu() {
        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let (target_pid, mut target_rx, _kt) =
            join_discord(&mut world, "Hedef", "900000000000000002", t0);
        let (web_pid, mut web_rx) = join_plain(&mut world, "WebKullanici", t0);

        let s1 = BLACKJACK_SEATS[1];
        place(&mut world, &target_pid, s1.stand_x, s1.stand_z);
        dispatch_deliveries(world.handle_bj_otur(&target_pid, 1, t0));
        assert_eq!(world.players[&target_pid].blackjack, Some(1));
        drain_json(&mut admin_rx);
        drain_json(&mut target_rx);
        drain_json(&mut web_rx);

        // Admin olmayan Discord oyuncusu ve web kullanıcısı sessizce yok sayılır
        assert!(world.handle_admin_bj_kaldir(&target_pid, &target_pid, t0).is_empty());
        assert!(world.handle_admin_bj_kaldir(&web_pid, &target_pid, t0).is_empty());
        assert_eq!(world.players[&target_pid].blackjack, Some(1));
        assert!(drain_json(&mut target_rx).is_empty());
        assert!(drain_json(&mut web_rx).is_empty());

        // Admin kaldırır -> koltuk boşalır, hedefe bj_hata gider
        let dels = world.handle_admin_bj_kaldir(&admin_pid, &target_pid, t0);
        assert!(!dels.is_empty());
        dispatch_deliveries(dels);
        assert_eq!(world.players[&target_pid].blackjack, None);
        assert_eq!(world.blackjack.seat_of(&target_pid), None);
        let t_msgs = drain_json(&mut target_rx);
        assert!(t_msgs
            .iter()
            .any(|m| m["t"] == "bj_hata" && m["kod"] == "admin_kaldirdi"));
        assert!(t_msgs.iter().any(|m| m["t"] == "bj_durum"));
        assert!(t_msgs.iter().any(|m| m["t"] == "state"));
    }

    #[test]
    fn blackjack_kopma_otomatik_dur_pencere_ve_discord_reconcile() {
        use crate::blackjack::{BlackjackTiming, BJ_BAHIS_SURESI};
        use blackjack_kural::{Ayakkabi, Ayarlar, Kart, Renk, Rutbe};

        let t0 = Instant::now();
        let mut world = World::new();
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                Kart::yeni(Renk::Maca, Rutbe::On),
                Kart::yeni(Renk::Kupa, Rutbe::Dokuz),
                Kart::yeni(Renk::Karo, Rutbe::Sekiz),
                Kart::yeni(Renk::Sinek, Rutbe::On),
                Kart::yeni(Renk::Maca, Rutbe::Dokuz),
                Kart::yeni(Renk::Kupa, Rutbe::Dokuz),
            ],
            6,
        );
        world.blackjack =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());

        let (p1, mut rx1, _k1) = join_discord(&mut world, "Disc1", "900000000000000011", t0);
        let (p2, mut rx2, _k2) = join_discord(&mut world, "Disc2", "900000000000000012", t0);

        place(&mut world, &p1, BLACKJACK_SEATS[0].stand_x, BLACKJACK_SEATS[0].stand_z);
        place(&mut world, &p2, BLACKJACK_SEATS[1].stand_x, BLACKJACK_SEATS[1].stand_z);
        dispatch_deliveries(world.handle_bj_otur(&p1, 0, t0));
        dispatch_deliveries(world.handle_bj_otur(&p2, 1, t0));
        dispatch_deliveries(world.handle_bj_bahis(&p1, 100, t0));
        dispatch_deliveries(world.handle_bj_bahis(&p2, 100, t0));

        let t_deal = t0 + BJ_BAHIS_SURESI;
        dispatch_deliveries(world.tick_blackjack(t_deal));
        assert_eq!(world.blackjack.masa.sira().map(|s| s.koltuk), Some(0));
        drain_json(&mut rx1);
        drain_json(&mut rx2);

        // p1 sırasında kopar -> otomatik dur, sıra p2'ye geçer, koltuğu korunur
        let cid1 = world.players[&p1].conn_id.expect("cid1");
        let t_disc = t_deal + Duration::from_secs(1);
        dispatch_deliveries(world.mark_disconnected(&p1, cid1, t_disc));
        assert_eq!(world.blackjack.masa.sira().map(|s| s.koltuk), Some(1));
        assert_eq!(world.players[&p1].blackjack, Some(0));
        assert_eq!(world.blackjack.seat_of(&p1), Some(0));

        // 15+30 = 45 sn sonra p1 koltuktan kaldırılır (expire_disconnected daha önce silmez)
        assert!(world.expire_disconnected(t_disc + Duration::from_secs(20)).is_empty());
        dispatch_deliveries(world.tick_blackjack(t_disc + Duration::from_secs(45)));
        assert_eq!(world.players[&p1].blackjack, None);
        assert_eq!(world.blackjack.seat_of(&p1), None);

        // p2 hâlâ koltukta; Discord katılımcı mutabakatı 2 ardışık eksikte yalnız p2'yi kaldırır
        let t_rec = t_disc + Duration::from_secs(50);
        let out1 = world.reconcile_discord_participants_with_confirm(
            &["900000000000000011".to_owned()],
            t_rec,
            PARTICIPANT_MISSING_CONFIRM,
        );
        assert!(out1.deliveries.is_empty());
        assert!(out1.recheck_after.is_some());
        assert_eq!(world.blackjack.seat_of(&p2), Some(1));

        let out2 = world.reconcile_discord_participants_with_confirm(
            &["900000000000000011".to_owned()],
            t_rec + PARTICIPANT_MISSING_CONFIRM,
            PARTICIPANT_MISSING_CONFIRM,
        );
        // Kalan bağlı oyuncu yok (p1 kopuk, p2 kaldırıldı) -> teslimat boş olabilir; asıl kontrol koltuk/oyuncu.
        let _ = out2;
        assert_eq!(world.blackjack.seat_of(&p2), None);
        assert!(!world.players.contains_key(&p2));
    }

    // --- Tavla sunucu entegrasyon testleri ---

    fn join_and_sit_tavla(
        world: &mut World,
        name: &str,
        masa: usize,
        koltuk: usize,
        now: Instant,
    ) -> (String, mpsc::Receiver<String>, String) {
        let (tx, rx) = mpsc::channel(64);
        let (kick_tx, _kick_rx) = oneshot::channel();
        let cid = world.next_conn_id();
        let (pid, join_dels) = world
            .handle_join(cid, Some(name), None, None, None, tx, kick_tx, now)
            .expect("oyuncu katılımı");
        let welcome: Value = serde_json::from_str(&join_dels[0].payload).expect("welcome");
        let resume = welcome["resume"].as_str().expect("resume").to_owned();
        let seat_def = world.tavla[masa].koltuk_tanimlari[koltuk];
        place(world, &pid, seat_def.stand_x, seat_def.stand_z);
        let sit_dels = world.handle_tavla_otur(&pid, masa, koltuk, now);
        assert!(!sit_dels.is_empty(), "tavla oturma başarısız");
        dispatch_deliveries(sit_dels);
        (pid, rx, resume)
    }

    #[test]
    fn tavla_kalkis_noktalari_engelsiz() {
        let world = World::new();
        assert_eq!(world.tavla.len(), 2);
        assert_eq!(TAVLA_TABLE_DEFS, [(14.0, 8.0), (18.0, 8.0)]);
        for t in &world.tavla {
            for (i, s) in t.koltuk_tanimlari.iter().enumerate() {
                assert_outside_all_boxes_and_in_bounds(
                    &world,
                    s.stand_x,
                    s.stand_z,
                    &format!("tavla masa {} koltuk {} kalkış", t.id, i),
                );
                let (rx, rz) = resolve_boxes_and_clamp(&world.tables, s.stand_x, s.stand_z);
                assert!(
                    (rx - s.stand_x).abs() < 1e-9 && (rz - s.stand_z).abs() < 1e-9,
                    "tavla masa {} koltuk {} kalkış noktası engelde",
                    t.id,
                    i
                );
                assert!((s.x - s.stand_x).hypot(s.z - s.stand_z) <= SIT_RANGE);
            }
        }
    }

    #[test]
    fn tavla_ve_blackjack_ayni_anda_oturulamaz() {
        let mut world = World::new();
        let now = Instant::now();
        let (a, mut rxa) = join_plain(&mut world, "OyuncuA", now);
        let (b, mut rxb) = join_plain(&mut world, "OyuncuB", now);
        drain_json(&mut rxa);
        drain_json(&mut rxb);

        // 1) A tavla koltuğuna oturur -> blackjack koltuğuna oturamaz (bj_hata: zaten_oturuyor)
        let t0_s0 = world.tavla[0].koltuk_tanimlari[0];
        place(&mut world, &a, t0_s0.stand_x, t0_s0.stand_z);
        assert!(!world.handle_tavla_otur(&a, 0, 0, now).is_empty());
        assert_eq!(world.players[&a].tavla_koltuk, Some((0, 0)));
        assert!(world.players[&a].oturuyor_mu());
        drain_json(&mut rxa);

        let bj0 = BLACKJACK_SEATS[0];
        place(&mut world, &a, bj0.stand_x, bj0.stand_z);
        dispatch_deliveries(world.handle_bj_otur(&a, 0, now));
        assert_eq!(world.players[&a].blackjack, None);
        assert!(drain_json(&mut rxa)
            .iter()
            .any(|m| m["t"] == "bj_hata" && m["kod"] == "zaten_oturuyor"));

        // 2) B blackjack koltuğuna oturur -> tavla koltuğuna oturamaz
        place(&mut world, &b, bj0.stand_x, bj0.stand_z);
        dispatch_deliveries(world.handle_bj_otur(&b, 0, now));
        assert_eq!(world.players[&b].blackjack, Some(0));
        assert!(world.players[&b].oturuyor_mu());
        drain_json(&mut rxb);

        let t1_s0 = world.tavla[1].koltuk_tanimlari[0];
        place(&mut world, &b, t1_s0.stand_x, t1_s0.stand_z);
        assert!(world.handle_tavla_otur(&b, 1, 0, now).is_empty());
        assert_eq!(world.players[&b].tavla_koltuk, None);

        // 3) Tavladan kalkan A blackjack'e, blackjack'ten kalkan B tavlaya oturabilir
        dispatch_deliveries(world.handle_tavla_kalk(&a, now));
        assert_eq!(world.players[&a].tavla_koltuk, None);
        dispatch_deliveries(world.handle_bj_kalk(&b, now));
        assert_eq!(world.players[&b].blackjack, None);

        place(&mut world, &a, bj0.stand_x, bj0.stand_z);
        dispatch_deliveries(world.handle_bj_otur(&a, 0, now));
        assert_eq!(world.players[&a].blackjack, Some(0));

        place(&mut world, &b, t1_s0.stand_x, t1_s0.stand_z);
        assert!(!world.handle_tavla_otur(&b, 1, 0, now).is_empty());
        assert_eq!(world.players[&b].tavla_koltuk, Some((1, 0)));
    }

    #[test]
    fn tavla_oturma_dolu_koltuk_ve_okey_cakisma_reddi() {
        let mut world = World::new();
        let now = Instant::now();
        let (p1, mut rx1, _) = join_and_sit_tavla(&mut world, "Beyaz", 0, 0, now);
        let (p2, _rx2, _) = join_and_sit_tavla(&mut world, "Siyah", 0, 1, now);
        let (p3, _rx3) = join_plain(&mut world, "Ucuncu", now);

        // State snapshot içinde tavla koltuğu yayınlanmalı
        let msgs1 = drain_json(&mut rx1);
        let state_msg = msgs1
            .iter()
            .rev()
            .find(|m| m["t"] == "state")
            .expect("state");
        let p1_snap = state_msg["players"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == p1)
            .unwrap();
        assert_eq!(p1_snap["tavla"]["masa"], 0);
        assert_eq!(p1_snap["tavla"]["koltuk"], 0);

        // Başkası dolu koltuğa oturamaz
        let s0 = world.tavla[0].koltuk_tanimlari[0];
        place(&mut world, &p3, s0.stand_x, s0.stand_z);
        assert!(world.handle_tavla_otur(&p3, 0, 0, now).is_empty());

        // Tavla koltuğundaki oyuncu hareket edemez ve okey/salon/yancı koltuğuna oturamaz
        let old_x = world.players[&p1].x;
        world.handle_move(&p1, 0.0, 0.0, 0.0, "walk", now + Duration::from_secs(1));
        assert_eq!(world.players[&p1].x, old_x);
        let okey_seat = world.tables[0].seats[0];
        place(&mut world, &p1, okey_seat.stand_x, okey_seat.stand_z);
        assert!(world.handle_sit(&p1, 0, 0).is_none());
        let salon_seat = LOUNGE_SEATS[0];
        place(&mut world, &p1, salon_seat.stand_x, salon_seat.stand_z);
        assert!(world.handle_sit_salon(&p1, 0).is_none());

        // Okey koltuğundaki oyuncu tavla koltuğuna oturamaz; önce kalkmalı
        place(&mut world, &p3, okey_seat.stand_x, okey_seat.stand_z);
        assert!(world.handle_sit(&p3, 0, 0).is_some());
        let t1_s0 = world.tavla[1].koltuk_tanimlari[0];
        place(&mut world, &p3, t1_s0.stand_x, t1_s0.stand_z);
        assert!(world.handle_tavla_otur(&p3, 1, 0, now).is_empty());
        // Kalkınca oturabilir
        dispatch_deliveries(world.handle_stand(&p3, now));
        place(&mut world, &p3, t1_s0.stand_x, t1_s0.stand_z);
        assert!(!world.handle_tavla_otur(&p3, 1, 0, now).is_empty());
        assert_eq!(world.players[&p3].tavla_koltuk, Some((1, 0)));
        assert_eq!(world.players[&p2].tavla_koltuk, Some((0, 1)));
    }

    #[test]
    fn tavla_acilis_iki_tek_zar_sira_kontrolu_ve_izleyici() {
        use rand::rngs::mock::StepRng;

        let mut world = World::new();
        let now = Instant::now();
        let (p1, mut rx1, _) = join_and_sit_tavla(&mut world, "Beyaz", 0, 0, now);
        let (p2, mut rx2, _) = join_and_sit_tavla(&mut world, "Siyah", 0, 1, now);
        let (_spec, mut spec_rx) = join_plain(&mut world, "Izleyici", now);
        drain_json(&mut rx1);
        drain_json(&mut rx2);
        drain_json(&mut spec_rx);

        // Maçı başlat (hedef 5)
        dispatch_deliveries(world.handle_tavla_start(&p1, 5, now));
        let m1 = drain_json(&mut rx1);
        let m2 = drain_json(&mut rx2);
        let ms = drain_json(&mut spec_rx);
        assert_eq!(m1[0]["t"], "tavla_durum");
        assert_eq!(m1[0]["benim_rengim"], "Beyaz");
        assert_eq!(m1[0]["acilis"]["beyaz"], Value::Null);
        assert_eq!(m2[0]["benim_rengim"], "Siyah");
        assert_eq!(ms[0]["t"], "tavla_durum");
        assert_eq!(ms[0]["benim_rengim"], Value::Null);

        // Açılışta iki oyuncu tek zar atar -> farklı değerle başlatıcı belirlenir ve iki zar otomatik atılır
        let mut rng_b = StepRng::new(1, 715_827_883); // 1
        let mut rng_s = StepRng::new(3_000_000_000, 715_827_883); // 5 -> Siyah başlar
        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p1, &mut rng_b, now));
        let after_b = drain_json(&mut rx1);
        assert_eq!(after_b[0]["acilis"]["beyaz"], 1);
        assert_eq!(after_b[0]["acilis"]["siyah"], Value::Null);
        drain_json(&mut rx2);
        drain_json(&mut spec_rx);

        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p2, &mut rng_s, now));
        let m1_start = drain_json(&mut rx1);
        let m2_start = drain_json(&mut rx2);
        let ms_start = drain_json(&mut spec_rx);

        assert!(m1_start.iter().any(|m| m["t"] == "tavla_zar_olayi" && m["renk"] == "Siyah"));
        let durum_siyah = m2_start.iter().find(|m| m["t"] == "tavla_durum").expect("durum");
        assert_eq!(durum_siyah["acilis"], Value::Null);
        assert_eq!(durum_siyah["gorunum"]["sira"], "Siyah");
        assert!(durum_siyah["gorunum"]["zarlar"].is_array());
        assert!(ms_start.iter().any(|m| m["t"] == "tavla_durum" && m["benim_rengim"].is_null()));

        // Sırası olmayanın (Beyaz) hamlesi reddedilir
        let first_legal = world.tavla[0]
            .oturum
            .as_ref()
            .unwrap()
            .mac
            .oyun()
            .yasal_ilk_hamleler()[0];
        dispatch_deliveries(world.handle_tavla_hamle(&p1, first_legal, now));
        let err_msgs = drain_json(&mut rx1);
        assert_eq!(err_msgs.len(), 1);
        assert_eq!(err_msgs[0]["t"], "tavla_hata");
        assert_eq!(err_msgs[0]["kod"], "sira_sende_degil");
        assert!(drain_json(&mut rx2).is_empty());

        // Sırası olan (Siyah) yasal hamleyi uygular
        dispatch_deliveries(world.handle_tavla_hamle(&p2, first_legal, now));
        assert!(drain_json(&mut rx2).iter().any(|m| m["t"] == "tavla_durum"));
        assert!(drain_json(&mut spec_rx).iter().any(|m| m["t"] == "tavla_durum"));

        // Geçersiz/yasal olmayan hamle tavla_hata döndürür (panik yok)
        let bad_move = TavlaHamle {
            kaynak: tavla_kural::Kaynak::Hane(2),
            hedef: tavla_kural::Hedef::Hane(1),
            zar: 1,
        };
        dispatch_deliveries(world.handle_tavla_hamle(&p2, bad_move, now));
        let bad_err = drain_json(&mut rx2);
        assert!(bad_err.iter().any(|m| m["t"] == "tavla_hata"));
    }

    #[test]
    fn tavla_zaman_asimi_otomatik_oynama_ikinci_asim_mac_kaybi_ve_hazir() {
        use rand::rngs::mock::StepRng;

        let mut world = World::new();
        let t0 = Instant::now();
        let (p1, mut rx1, _) = join_and_sit_tavla(&mut world, "Beyaz", 0, 0, t0);
        let (p2, mut rx2, _) = join_and_sit_tavla(&mut world, "Siyah", 0, 1, t0);

        dispatch_deliveries(world.handle_tavla_start(&p1, 3, t0));
        // Açılışı Beyaz başlatacak biçimde deterministik kur
        let mut rng_b = StepRng::new(3_000_000_000, 715_827_883);
        let mut rng_s = StepRng::new(1, 715_827_883);
        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p1, &mut rng_b, t0));
        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p2, &mut rng_s, t0));
        drain_json(&mut rx1);
        drain_json(&mut rx2);

        assert_eq!(
            world.tavla[0].oturum.as_ref().unwrap().mac.oyun().sira(),
            TavlaRenk::Beyaz
        );

        // 1. zaman aşımı (45 sn): Beyaz otomatik oynar, sıra Siyah'a geçer
        let mut tick_rng = StepRng::new(100, 715_827_883);
        let t1 = t0 + Duration::from_secs(45);
        dispatch_deliveries(world.tick_tavla_with_rng(&mut tick_rng, t1));
        {
            let sess = world.tavla[0].oturum.as_ref().unwrap();
            assert_eq!(sess.ardisik_asim, [1, 0]);
            assert_eq!(sess.mac.oyun().sira(), TavlaRenk::Siyah);
            assert!(!sess.mac_bitti_mi());
        }

        // Siyah kendi turunu oynar -> sıra Beyaz'a döner
        let t2 = t1 + Duration::from_secs(2);
        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p2, &mut tick_rng, t2));
        while world.tavla[0].oturum.as_ref().unwrap().mac.oyun().sira() == TavlaRenk::Siyah
            && world.tavla[0].oturum.as_ref().unwrap().mac.oyun().zar().is_some()
        {
            let h = world.tavla[0]
                .oturum
                .as_ref()
                .unwrap()
                .mac
                .oyun()
                .yasal_ilk_hamleler()[0];
            dispatch_deliveries(world.handle_tavla_hamle(&p2, h, t2));
        }
        assert_eq!(
            world.tavla[0].oturum.as_ref().unwrap().mac.oyun().sira(),
            TavlaRenk::Beyaz
        );
        drain_json(&mut rx1);
        drain_json(&mut rx2);

        // 2. ardışık zaman aşımı (Beyaz): Beyaz maçı kaybeder, Siyah kazanır
        let t3 = t2 + Duration::from_secs(46);
        dispatch_deliveries(world.tick_tavla_with_rng(&mut tick_rng, t3));
        {
            let sess = world.tavla[0].oturum.as_ref().unwrap();
            assert!(sess.mac_bitti_mi());
            assert_eq!(sess.mac_kazanani(), Some(TavlaRenk::Siyah));
        }
        let end_msgs = drain_json(&mut rx1);
        assert!(end_msgs
            .iter()
            .any(|m| m["t"] == "tavla_durum" && m["gorunum"]["mac_kazanani"] == "Siyah"));

        // Maç sonu + iki oyuncu hazır -> yeni maç başlar (açılış durumuna döner)
        dispatch_deliveries(world.handle_tavla_hazir(&p1, t3 + Duration::from_secs(1)));
        assert_eq!(world.tavla[0].oturum.as_ref().unwrap().hazir, [true, false]);
        dispatch_deliveries(world.handle_tavla_hazir(&p2, t3 + Duration::from_secs(2)));
        {
            let sess = world.tavla[0].oturum.as_ref().unwrap();
            assert!(!sess.mac_bitti_mi());
            assert!(sess.acilis.is_some());
            assert_eq!(sess.hazir, [false, false]);
            assert_eq!(sess.mac.hedef_puan(), 3);
        }
    }

    #[test]
    fn tavla_zar_atip_bekleyen_oyuncu_ikinci_dolumda_kaybeder() {
        use rand::rngs::mock::StepRng;

        let mut world = World::new();
        let t0 = Instant::now();
        let (p1, mut rx1, _) = join_and_sit_tavla(&mut world, "Beyaz", 0, 0, t0);
        let (p2, mut rx2, _) = join_and_sit_tavla(&mut world, "Siyah", 0, 1, t0);
        dispatch_deliveries(world.handle_tavla_start(&p1, 3, t0));
        let mut rng_b = StepRng::new(3_000_000_000, 715_827_883);
        let mut rng_s = StepRng::new(1, 715_827_883);
        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p1, &mut rng_b, t0));
        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p2, &mut rng_s, t0));
        assert_eq!(
            world.tavla[0].oturum.as_ref().unwrap().mac.oyun().sira(),
            TavlaRenk::Beyaz
        );

        // 1. dolum: sunucu Beyaz'ın zarlarını oynar
        let mut rng = StepRng::new(100, 715_827_883);
        let t1 = t0 + Duration::from_secs(45);
        dispatch_deliveries(world.tick_tavla_with_rng(&mut rng, t1));
        assert_eq!(world.tavla[0].oturum.as_ref().unwrap().ardisik_asim, [1, 0]);

        // Siyah sırasını kendi bitirir
        let t2 = t1 + Duration::from_secs(2);
        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p2, &mut rng, t2));
        while world.tavla[0].oturum.as_ref().unwrap().mac.oyun().sira() == TavlaRenk::Siyah
            && world.tavla[0].oturum.as_ref().unwrap().mac.oyun().zar().is_some()
        {
            let h = world.tavla[0].oturum.as_ref().unwrap().mac.oyun().yasal_ilk_hamleler()[0];
            dispatch_deliveries(world.handle_tavla_hamle(&p2, h, t2));
        }

        // Beyaz zar atar (sayaç sıfırlanmaz) ve bekler
        let t3 = t2 + Duration::from_secs(1);
        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p1, &mut rng, t3));
        {
            let sess = world.tavla[0].oturum.as_ref().unwrap();
            assert_eq!(sess.mac.oyun().sira(), TavlaRenk::Beyaz);
            assert!(sess.mac.oyun().zar().is_some());
            assert_eq!(sess.ardisik_asim, [1, 0]);
        }
        drain_json(&mut rx1);
        drain_json(&mut rx2);

        // Süre Siyah'ın sırası geçtiği t2'de başladı; zar atmak süreyi uzatmaz.
        // Dolmadan bir şey olmaz; dolunca Beyaz maçı kaybeder.
        dispatch_deliveries(world.tick_tavla_with_rng(&mut rng, t2 + Duration::from_secs(44)));
        assert!(!world.tavla[0].oturum.as_ref().unwrap().mac_bitti_mi());
        dispatch_deliveries(world.tick_tavla_with_rng(&mut rng, t2 + Duration::from_secs(45)));
        let sess = world.tavla[0].oturum.as_ref().unwrap();
        assert_eq!(sess.mac_kazanani(), Some(TavlaRenk::Siyah));
        assert!(drain_json(&mut rx2)
            .iter()
            .any(|m| m["t"] == "tavla_durum" && m["gorunum"]["mac_kazanani"] == "Siyah"));
    }

    #[test]
    fn tavla_mac_icinde_biten_oyunun_sonucu_yayinlanir() {
        use tavla_kural::{Ayarlar, Hedef, Kaynak, Mac, Oyun, Tahta, Zar};

        // Beyaz tek pulunu 1'den toplayacak, Siyah hiç toplamamış -> mars (2 puan), 5 puanlık maç sürer
        let kur = |world: &mut World, zarli: bool| {
            let mut haneler = [0i8; 24];
            haneler[0] = 1;
            haneler[12] = -15;
            let tahta = Tahta {
                haneler,
                bar: [0, 0],
                toplanan: [14, 0],
            };
            let mut oyun = Oyun::kurulumdan(tahta, TavlaRenk::Beyaz, Ayarlar::default()).unwrap();
            if zarli {
                oyun.zar_ver(Zar(3, 2)).unwrap();
            }
            let sess = world.tavla[0].oturum.as_mut().unwrap();
            sess.acilis = None;
            sess.mac = Mac::kurulumdan(5, oyun).unwrap();
        };

        // zarli=true: elle hamle; zarli=false: süre aşımında otomatik oynama
        for zarli in [true, false] {
            let mut world = World::new();
            let t0 = Instant::now();
            let (p1, mut rx1, _) = join_and_sit_tavla(&mut world, "Beyaz", 0, 0, t0);
            let (_p2, mut rx2, _) = join_and_sit_tavla(&mut world, "Siyah", 0, 1, t0);
            dispatch_deliveries(world.handle_tavla_start(&p1, 5, t0));
            kur(&mut world, zarli);
            drain_json(&mut rx1);
            drain_json(&mut rx2);

            if zarli {
                let h = TavlaHamle {
                    kaynak: Kaynak::Hane(1),
                    hedef: Hedef::Topla,
                    zar: 3,
                };
                dispatch_deliveries(world.handle_tavla_hamle(&p1, h, t0));
            } else {
                dispatch_deliveries(world.tick_tavla(t0 + Duration::from_secs(45)));
            }

            for rx in [&mut rx1, &mut rx2] {
                let msgs = drain_json(rx);
                let i_bitti = msgs
                    .iter()
                    .position(|m| m["t"] == "tavla_oyun_bitti")
                    .expect("oyun sonucu yayınlanmalı");
                assert_eq!(msgs[i_bitti]["masa"], 0);
                assert_eq!(msgs[i_bitti]["bitis"]["kazanan"], "Beyaz");
                assert_eq!(msgs[i_bitti]["bitis"]["puan"], 2);
                let i_durum = msgs.iter().position(|m| m["t"] == "tavla_durum").unwrap();
                assert!(i_bitti < i_durum);
                assert_eq!(msgs[i_durum]["gorunum"]["mac_puani"][0], 2);
                assert_eq!(msgs[i_durum]["gorunum"]["bitis"], serde_json::Value::Null);
            }
            assert_eq!(world.tavla[0].oturum.as_ref().unwrap().mac.oyun_no(), 2);
        }
    }

    #[test]
    fn tavla_kopma_donme_ve_sure_dolunca_bozulma() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (p1, _rx1, resume1) = join_and_sit_tavla(&mut world, "Beyaz", 0, 0, t0);
        let (_p2, mut rx2, _) = join_and_sit_tavla(&mut world, "Siyah", 0, 1, t0);
        dispatch_deliveries(world.handle_tavla_start(&p1, 5, t0));
        drain_json(&mut rx2);

        // Kopma -> 16 sn sonra dusmus[0] = true
        let cid1 = world.players[&p1].conn_id.unwrap();
        dispatch_deliveries(world.mark_disconnected(&p1, cid1, t0));
        dispatch_deliveries(world.tick_tavla(t0 + Duration::from_secs(16)));
        assert!(world.tavla[0].oturum.as_ref().unwrap().dusmus[0]);

        // 30 sn dolmadan (t0 + 25 sn) geri dönerse aynı koltukla devam eder
        let (tx_re, mut rx_re) = mpsc::channel(64);
        let (kick_re, _krx) = oneshot::channel();
        let cid_re = world.next_conn_id();
        let (pid_re, dels_re) = world
            .handle_join(
                cid_re,
                Some("Beyaz"),
                Some(&resume1),
                None,
                None,
                tx_re,
                kick_re,
                t0 + Duration::from_secs(25),
            )
            .expect("dönüş başarılı");
        assert_eq!(pid_re, p1);
        dispatch_deliveries(dels_re);
        assert!(!world.tavla[0].oturum.as_ref().unwrap().dusmus[0]);
        assert!(world.tavla[0].oturum.as_ref().unwrap().kopma_zamani[0].is_none());
        assert!(drain_json(&mut rx_re).iter().any(|m| m["t"] == "tavla_durum"));

        // Tekrar kopsun ve 15+30 = 45 sn dolsun -> tavla_bozuldu ve masa boşalır
        let t_disc = t0 + Duration::from_secs(30);
        dispatch_deliveries(world.mark_disconnected(&p1, cid_re, t_disc));
        drain_json(&mut rx2);
        dispatch_deliveries(world.tick_tavla(t_disc + Duration::from_secs(46)));
        assert!(world.tavla[0].oturum.is_none());
        assert!(world.tavla[0].koltuklar.iter().all(Option::is_none));
        assert!(drain_json(&mut rx2)
            .iter()
            .any(|m| m["t"] == "tavla_bozuldu" && m["neden"] == "baglanti"));
    }

    /// Açılışı Beyaz kazanacak biçimde kurar; Beyaz'ın sırası t0'da başlar (bitiş t0 + 45 sn).
    fn tavla_beyaz_sirada(
        world: &mut World,
        t0: Instant,
    ) -> (String, String, mpsc::Receiver<String>, String, mpsc::Receiver<String>) {
        use rand::rngs::mock::StepRng;
        let (p1, mut rx1, resume1) = join_and_sit_tavla(world, "Beyaz", 0, 0, t0);
        let (p2, mut rx2, _) = join_and_sit_tavla(world, "Siyah", 0, 1, t0);
        dispatch_deliveries(world.handle_tavla_start(&p1, 3, t0));
        let mut rng_b = StepRng::new(3_000_000_000, 715_827_883);
        let mut rng_s = StepRng::new(1, 715_827_883);
        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p1, &mut rng_b, t0));
        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p2, &mut rng_s, t0));
        drain_json(&mut rx1);
        drain_json(&mut rx2);
        let sess = world.tavla[0].oturum.as_ref().unwrap();
        assert!(sess.acilis.is_none());
        assert_eq!(sess.mac.oyun().sira(), TavlaRenk::Beyaz);
        assert_eq!(sess.sira_bitis, Some(t0 + Duration::from_secs(45)));
        (p1, resume1, rx1, p2, rx2)
    }

    fn tavla_kop(world: &mut World, pid: &str, now: Instant) {
        let cid = world.players[pid].conn_id.unwrap();
        dispatch_deliveries(world.mark_disconnected(pid, cid, now));
    }

    fn tavla_don(world: &mut World, name: &str, resume: &str, now: Instant) -> mpsc::Receiver<String> {
        let (tx, rx) = mpsc::channel(256);
        let (kick, _krx) = oneshot::channel();
        let cid = world.next_conn_id();
        let (_, dels) = world
            .handle_join(cid, Some(name), Some(resume), None, None, tx, kick, now)
            .expect("dönüş başarılı");
        dispatch_deliveries(dels);
        rx
    }

    fn tavla_tick(world: &mut World, now: Instant) {
        use rand::rngs::mock::StepRng;
        let mut rng = StepRng::new(100, 715_827_883);
        dispatch_deliveries(world.tick_tavla_with_rng(&mut rng, now));
    }

    #[test]
    fn tavla_sirasi_gelen_kopunca_sure_durur_ve_45_snde_oyun_bozulur() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (p1, _resume, _rx1, _p2, mut rx2) = tavla_beyaz_sirada(&mut world, t0);
        let s = |sec: u64| t0 + Duration::from_secs(sec);

        tavla_kop(&mut world, &p1, s(10));
        let msgs = drain_json(&mut rx2);
        let durum = msgs
            .iter()
            .rev()
            .find(|m| m["t"] == "tavla_durum")
            .expect("kopmada süre durumu yayınlanır");
        assert_eq!(durum["sure_durdu"], true);
        let kalan = durum["sira_bitis_ms"].as_u64().unwrap() - durum["sunucu_ms"].as_u64().unwrap();
        assert!((34_000..=35_000).contains(&kalan), "kalan {kalan}");

        // Asıl bitiş (t0+45) geçse de süre dolmaz, sıra Beyaz'da kalır
        for sec in [26, 44, 46, 54] {
            tavla_tick(&mut world, s(sec));
            let sess = world.tavla[0].oturum.as_ref().expect("oturum sürüyor");
            assert_eq!(sess.ardisik_asim, [0, 0], "t0+{sec}");
            assert_eq!(sess.mac.oyun().sira(), TavlaRenk::Beyaz);
            assert!(sess.sure_durdu());
        }
        // Kopmadan 45 sn sonra: süre kaybı değil, "oyun bozuldu"
        drain_json(&mut rx2);
        tavla_tick(&mut world, s(55));
        assert!(world.tavla[0].oturum.is_none());
        assert!(drain_json(&mut rx2)
            .iter()
            .any(|m| m["t"] == "tavla_bozuldu" && m["neden"] == "baglanti"));
    }

    #[test]
    fn tavla_donunce_kalan_sure_korunur() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (p1, resume1, _rx1, _p2, mut rx2) = tavla_beyaz_sirada(&mut world, t0);
        let s = |sec: u64| t0 + Duration::from_secs(sec);

        tavla_kop(&mut world, &p1, s(10));
        tavla_tick(&mut world, s(20));
        drain_json(&mut rx2);
        // 20 sn kopuk kaldı; 35 sn kalmıştı, dönünce yine 35 sn
        let _rx = tavla_don(&mut world, "Beyaz", &resume1, s(30));
        {
            let sess = world.tavla[0].oturum.as_ref().unwrap();
            assert!(!sess.sure_durdu());
            assert_eq!(sess.etkin_sira_bitis(s(30)), Some(s(65)));
            assert_eq!(sess.sira_duraklama, Duration::from_secs(20));
        }
        let durum = drain_json(&mut rx2)
            .into_iter()
            .rev()
            .find(|m| m["t"] == "tavla_durum")
            .expect("dönüşte süre yayınlanır");
        assert_eq!(durum["sure_durdu"], false);
        let kalan = durum["sira_bitis_ms"].as_u64().unwrap() - durum["sunucu_ms"].as_u64().unwrap();
        assert!((34_000..=35_000).contains(&kalan), "kalan {kalan}");

        tavla_tick(&mut world, s(64));
        assert_eq!(world.tavla[0].oturum.as_ref().unwrap().ardisik_asim, [0, 0]);
        tavla_tick(&mut world, s(65));
        let sess = world.tavla[0].oturum.as_ref().unwrap();
        assert_eq!(sess.ardisik_asim, [1, 0], "kalan süre bitince normal süre dolumu");
    }

    #[test]
    fn tavla_rakip_kopmasi_sureyi_durdurmaz() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (_p1, _resume, _rx1, p2, _rx2) = tavla_beyaz_sirada(&mut world, t0);
        let s = |sec: u64| t0 + Duration::from_secs(sec);

        tavla_kop(&mut world, &p2, s(5));
        assert!(!world.tavla[0].oturum.as_ref().unwrap().sure_durdu());
        tavla_tick(&mut world, s(44));
        assert_eq!(world.tavla[0].oturum.as_ref().unwrap().ardisik_asim, [0, 0]);
        tavla_tick(&mut world, s(45));
        let sess = world.tavla[0].oturum.as_ref().unwrap();
        assert_eq!(sess.ardisik_asim, [1, 0], "Beyaz'ın süresi rakip kopukken de işler");
        // Sıra kopuk Siyah'a geçince onun süresi durur (taze hak)
        assert_eq!(sess.mac.oyun().sira(), TavlaRenk::Siyah);
        assert!(sess.sure_durdu());
        assert_eq!(sess.sira_duraklama, Duration::ZERO);
    }

    #[test]
    fn tavla_tekrarli_kopmada_duraklama_siniri_45_sn() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (p1, resume1, _rx1, _p2, mut rx2) = tavla_beyaz_sirada(&mut world, t0);
        let s = |sec: u64| t0 + Duration::from_secs(sec);

        // 1. kopma: 30 sn duraklama
        tavla_kop(&mut world, &p1, s(5));
        let _r1 = tavla_don(&mut world, "Beyaz", &resume1, s(35));
        assert_eq!(world.tavla[0].oturum.as_ref().unwrap().sira_duraklama, Duration::from_secs(30));
        // 2. kopma: yalnız 15 sn hak kaldı; t0+55'te hak biter, süre kopukken işlemeye başlar
        tavla_kop(&mut world, &p1, s(40));
        tavla_tick(&mut world, s(50));
        assert!(world.tavla[0].oturum.as_ref().unwrap().sure_durdu());
        drain_json(&mut rx2);
        tavla_tick(&mut world, s(55));
        let durum = drain_json(&mut rx2)
            .into_iter()
            .rev()
            .find(|m| m["t"] == "tavla_durum")
            .expect("hak bitince süre yeniden yayınlanır");
        assert_eq!(durum["sure_durdu"], false);
        {
            let sess = world.tavla[0].oturum.as_ref().unwrap();
            assert!(!sess.sure_durdu(), "hak bitince süre kopukken de işler");
            assert_eq!(sess.sira_duraklama, Duration::from_secs(45));
            assert_eq!(sess.sira_bitis, Some(s(90)));
        }
        let _r2 = tavla_don(&mut world, "Beyaz", &resume1, s(60));
        // 3. kopma: artık durmaz
        tavla_kop(&mut world, &p1, s(75));
        assert!(!world.tavla[0].oturum.as_ref().unwrap().sure_durdu());
        tavla_tick(&mut world, s(89));
        assert_eq!(world.tavla[0].oturum.as_ref().unwrap().ardisik_asim, [0, 0]);
        tavla_tick(&mut world, s(90));
        let sess = world.tavla[0].oturum.as_ref().expect("bağlantı penceresi dolmadı, oyun sürer");
        assert_eq!(sess.ardisik_asim, [1, 0], "kopukken süre doldu: normal süre dolumu");
    }

    #[test]
    fn tavla_sira_degisince_duraklama_hakki_yenilenir() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (p1, resume1, _rx1, p2, _rx2) = tavla_beyaz_sirada(&mut world, t0);
        let s = |sec: u64| t0 + Duration::from_secs(sec);

        // Beyaz bu sıradaki 45 sn hakkının tamamını kullanır
        tavla_kop(&mut world, &p1, s(1));
        let _r1 = tavla_don(&mut world, "Beyaz", &resume1, s(41));
        tavla_kop(&mut world, &p1, s(42));
        tavla_tick(&mut world, s(47));
        let _r2 = tavla_don(&mut world, "Beyaz", &resume1, s(48));
        assert_eq!(world.tavla[0].oturum.as_ref().unwrap().sira_bitis, Some(s(90)));
        // Süre dolar, sıra Siyah'a geçer
        tavla_tick(&mut world, s(90));
        {
            let sess = world.tavla[0].oturum.as_ref().unwrap();
            assert_eq!(sess.ardisik_asim, [1, 0]);
            assert_eq!(sess.mac.oyun().sira(), TavlaRenk::Siyah);
            assert_eq!(sess.sira_duraklama, Duration::ZERO);
        }
        // Siyah oynar, sıra Beyaz'a döner
        use rand::rngs::mock::StepRng;
        let mut rng = StepRng::new(7, 715_827_883);
        let t2 = s(91);
        dispatch_deliveries(world.handle_tavla_zar_with_rng(&p2, &mut rng, t2));
        while world.tavla[0].oturum.as_ref().unwrap().mac.oyun().sira() == TavlaRenk::Siyah
            && world.tavla[0].oturum.as_ref().unwrap().mac.oyun().zar().is_some()
        {
            let h = world.tavla[0].oturum.as_ref().unwrap().mac.oyun().yasal_ilk_hamleler()[0];
            dispatch_deliveries(world.handle_tavla_hamle(&p2, h, t2));
        }
        assert_eq!(world.tavla[0].oturum.as_ref().unwrap().mac.oyun().sira(), TavlaRenk::Beyaz);
        // Yeni sırada Beyaz'ın hakkı yenilendi: kopunca süre yine durur
        tavla_kop(&mut world, &p1, s(92));
        let sess = world.tavla[0].oturum.as_ref().unwrap();
        assert!(sess.sure_durdu());
        assert_eq!(sess.sira_duraklama, Duration::ZERO);
        tavla_tick(&mut world, s(136));
        let sess = world.tavla[0].oturum.as_ref().unwrap();
        assert_eq!(sess.ardisik_asim, [1, 0], "durmuş süre dolmaz");
        assert_eq!(sess.mac.oyun().sira(), TavlaRenk::Beyaz);
    }

    #[test]
    fn tavla_acilis_zarinda_sure_durmaz() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (p1, _rx1, _) = join_and_sit_tavla(&mut world, "Beyaz", 0, 0, t0);
        let (_p2, _rx2, _) = join_and_sit_tavla(&mut world, "Siyah", 0, 1, t0);
        dispatch_deliveries(world.handle_tavla_start(&p1, 3, t0));
        tavla_kop(&mut world, &p1, t0 + Duration::from_secs(1));
        assert!(!world.tavla[0].oturum.as_ref().unwrap().sure_durdu());
        // Açılış süresi dolunca sunucu açılışı tamamlar (ceza yok)
        tavla_tick(&mut world, t0 + Duration::from_secs(45));
        let sess = world.tavla[0].oturum.as_ref().unwrap();
        assert!(sess.acilis.is_none());
        assert_eq!(sess.ardisik_asim, [0, 0]);
        // Başlatıcı kopuk Beyaz'sa onun sırasında süre durur
        assert_eq!(sess.sure_durdu(), sess.mac.oyun().sira() == TavlaRenk::Beyaz);
    }

    #[test]
    fn tavla_kalkinca_mac_bozulur_ve_admin_tavla_boz() {
        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let (admin_pid, _admin_rx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let (p1, mut rx1, _) = join_and_sit_tavla(&mut world, "Beyaz", 0, 0, t0);
        let (p2, mut rx2, _) = join_and_sit_tavla(&mut world, "Siyah", 0, 1, t0);
        dispatch_deliveries(world.handle_tavla_start(&p1, 5, t0));
        drain_json(&mut rx1);
        drain_json(&mut rx2);

        // Tavla koltuğundan kalkınca maç bozulur ve rakibe bildirilir
        dispatch_deliveries(world.handle_tavla_kalk(&p1, t0 + Duration::from_secs(1)));
        assert!(world.tavla[0].oturum.is_none());
        assert!(world.tavla[0].koltuklar[0].is_none());
        assert_eq!(world.players[&p1].tavla_koltuk, None);
        assert!(drain_json(&mut rx2)
            .iter()
            .any(|m| m["t"] == "tavla_bozuldu" && m["neden"] == "ayrildi"));

        // Tekrar oturup maç başlat -> admin olmayan bozamaz, admin bozabilir
        let s0 = world.tavla[0].koltuk_tanimlari[0];
        place(&mut world, &p1, s0.stand_x, s0.stand_z);
        dispatch_deliveries(world.handle_tavla_otur(&p1, 0, 0, t0 + Duration::from_secs(2)));
        dispatch_deliveries(world.handle_tavla_start(&p1, 5, t0 + Duration::from_secs(2)));
        drain_json(&mut rx1);
        drain_json(&mut rx2);

        assert!(world
            .handle_admin_tavla_boz(&p1, 0, t0 + Duration::from_secs(3))
            .is_empty());
        assert!(world.tavla[0].oturum.is_some());

        dispatch_deliveries(world.handle_admin_tavla_boz(
            &admin_pid,
            0,
            t0 + Duration::from_secs(3),
        ));
        assert!(world.tavla[0].oturum.is_none());
        assert!(world.tavla[0].koltuklar.iter().all(Option::is_none));
        assert_eq!(world.players[&p1].tavla_koltuk, None);
        assert_eq!(world.players[&p2].tavla_koltuk, None);
        assert!(drain_json(&mut rx2)
            .iter()
            .any(|m| m["t"] == "tavla_bozuldu" && m["neden"] == "admin"));
    }

    #[test]
    fn blackjack_resume_masa_bosalmissa_bos_durum_gonderir() {
        let mut world = World::new();
        let t0 = Instant::now();
        let (tx1, mut rx1) = mpsc::channel(32);
        let (kick_tx1, _kick_rx1) = oneshot::channel();
        let cid1 = world.next_conn_id();
        let (pid1, del1) = world
            .handle_join(cid1, Some("Ali"), None, None, None, tx1, kick_tx1, t0)
            .expect("katılım başarılı olmalı");
        let w1: Value = serde_json::from_str(&del1[0].payload).expect("welcome JSON");
        let resume = w1["resume"].as_str().expect("resume").to_owned();
        drain_json(&mut rx1);

        // Oyuncu oturur, sonra bağlantısı kopar ve süre dolunca koltuktan kaldırılır (masa tamamen boşalır)
        let s0 = BLACKJACK_SEATS[0];
        place(&mut world, &pid1, s0.stand_x, s0.stand_z);
        dispatch_deliveries(world.handle_bj_otur(&pid1, 0, t0));
        assert!(world.has_active_blackjack_game());
        drain_json(&mut rx1);

        let t_disc = t0 + Duration::from_secs(1);
        dispatch_deliveries(world.mark_disconnected(&pid1, cid1, t_disc));
        dispatch_deliveries(world.tick_blackjack(t_disc + Duration::from_secs(45)));
        assert!(!world.blackjack.has_seated_players());
        assert!(!world.blackjack.is_odeme_beklemede());
        assert_eq!(world.players[&pid1].blackjack, None);

        // Oyuncu resume jetonuyla geri bağlanınca masa boşalmış olsa bile boş bj_durum almalı
        let (tx2, mut rx2) = mpsc::channel(32);
        let (kick_tx2, _kick_rx2) = oneshot::channel();
        let cid2 = world.next_conn_id();
        let (pid2, del2) = world
            .handle_join(cid2, Some("Ali"), Some(&resume), None, None, tx2, kick_tx2, t_disc + Duration::from_secs(46))
            .expect("resume başarılı olmalı");
        assert_eq!(pid2, pid1);
        dispatch_deliveries(del2);

        let msgs = drain_json(&mut rx2);
        let welcome2 = msgs.iter().find(|m| m["t"] == "welcome").expect("welcome bekleniyordu");
        assert_eq!(welcome2["resumed"], true);
        let bj_durum = msgs
            .iter()
            .find(|m| m["t"] == "bj_durum")
            .expect("masa boşalmışken de resume ile bj_durum gönderilmeli");
        assert!(bj_durum["benim_koltugum"].is_null());
        assert_eq!(bj_durum["gorunum"]["asama"], "Bahis");
        assert!(bj_durum["gorunum"]["krupiye"]["kartlar"].as_array().unwrap().is_empty());
        assert!(bj_durum["gorunum"]["koltuklar"]
            .as_array()
            .unwrap()
            .iter()
            .all(Value::is_null));
    }

    #[test]
    fn blackjack_admin_kaldir_el_ortasinda_ayrildi_ve_oturma_koltuk_bosaliyor() {
        use crate::blackjack::{BlackjackTiming, BJ_BAHIS_SURESI, BJ_ODEME_BEKLEME};
        use blackjack_kural::{Ayakkabi, Ayarlar, Kart, Renk, Rutbe};

        let t0 = Instant::now();
        let admin_did = "900000000000000001";
        let mut world = World::with_timing_and_admins(
            OkeyTiming::default(),
            parse_admin_discord_ids(admin_did),
        );
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                Kart::yeni(Renk::Maca, Rutbe::On),    // p1 k1
                Kart::yeni(Renk::Kupa, Rutbe::Dokuz), // p2 k1
                Kart::yeni(Renk::Karo, Rutbe::Yedi),  // D açık
                Kart::yeni(Renk::Sinek, Rutbe::Dokuz),// p1 k2 (19)
                Kart::yeni(Renk::Maca, Rutbe::Dokuz), // p2 k2 (18)
                Kart::yeni(Renk::Kupa, Rutbe::On),    // D kapalı (17)
            ],
            6,
        );
        world.blackjack =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());

        let (admin_pid, mut admin_rx, _ka) = join_discord(&mut world, "Yonetici", admin_did, t0);
        let (p1, mut rx1) = join_plain(&mut world, "Birinci", t0);
        let (p2, mut rx2) = join_plain(&mut world, "Ikinci", t0);
        let (p3, mut rx3) = join_plain(&mut world, "Ucuncu", t0);

        let s0 = BLACKJACK_SEATS[0];
        let s1 = BLACKJACK_SEATS[1];
        place(&mut world, &p1, s0.stand_x, s0.stand_z);
        place(&mut world, &p2, s1.stand_x, s1.stand_z);
        dispatch_deliveries(world.handle_bj_otur(&p1, 0, t0));
        dispatch_deliveries(world.handle_bj_otur(&p2, 1, t0));
        dispatch_deliveries(world.handle_bj_bahis(&p1, 100, t0));
        dispatch_deliveries(world.handle_bj_bahis(&p2, 100, t0));

        let t_deal = t0 + BJ_BAHIS_SURESI;
        dispatch_deliveries(world.tick_blackjack(t_deal));
        assert_eq!(world.blackjack.masa.sira().map(|s| s.koltuk), Some(0));
        drain_json(&mut admin_rx);
        drain_json(&mut rx1);
        drain_json(&mut rx2);
        drain_json(&mut rx3);

        // El ortasında admin p1'i koltuk 0'dan kaldırır -> ayrildi: true, sıra p2'ye geçer
        dispatch_deliveries(world.handle_admin_bj_kaldir(&admin_pid, &p1, t_deal));
        assert_eq!(world.players[&p1].blackjack, None);
        assert_eq!(world.blackjack.seat_of(&p1), None);
        assert_eq!(world.blackjack.masa.sira().map(|s| s.koltuk), Some(1));

        let m1 = drain_json(&mut rx1);
        assert!(m1.iter().any(|m| m["t"] == "bj_hata" && m["kod"] == "admin_kaldirdi"));
        let m2 = drain_json(&mut rx2);
        let durum2 = m2
            .iter()
            .rev()
            .find(|m| m["t"] == "bj_durum")
            .expect("p2 bj_durum bekleniyordu");
        assert_eq!(durum2["gorunum"]["koltuklar"][0]["ayrildi"], true);
        assert_eq!(durum2["gorunum"]["koltuklar"][0]["id"], p1);

        // El bitmeden başka oyuncu koltuk 0'a oturmaya çalışırsa KoltukBosaliyor reddi alır
        place(&mut world, &p3, s0.stand_x, s0.stand_z);
        dispatch_deliveries(world.handle_bj_otur(&p3, 0, t_deal));
        assert_eq!(world.players[&p3].blackjack, None);
        let m3 = drain_json(&mut rx3);
        assert!(m3
            .iter()
            .any(|m| m["t"] == "bj_hata" && m["kod"] == "koltuk_bosaliyor"));

        // El ve ödeme beklemesi bitince koltuk 0 boşalır ve p3 oturabilir
        let t_end = t_deal + Duration::from_secs(1);
        dispatch_deliveries(world.handle_bj_hamle(&p2, BjHamle::Dur, None, t_end));
        dispatch_deliveries(world.tick_blackjack(t_end + BJ_ODEME_BEKLEME));
        dispatch_deliveries(world.handle_bj_otur(&p3, 0, t_end + BJ_ODEME_BEKLEME));
        assert_eq!(world.players[&p3].blackjack, Some(0));
    }
}
