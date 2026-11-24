use std::collections::HashMap;
use std::f64::consts::{FRAC_PI_2, PI};
use std::fmt::Write;
use std::time::{Duration, Instant};

use okey_kural::{
    gorunum, izleyici_gorunumu, Hamle, Oyun, OyunAyarlari, OYUNCU_SAYISI, VARSAYILAN_EL_SAYISI,
};
use rand::Rng;
use serde::Serialize;
use tokio::sync::{mpsc, oneshot};

use crate::okey::{
    DefterSnapshot, OkeyBittiMsg, OkeyDurumIzleyiciMsg, OkeyDurumOyuncuMsg, OkeyHataMsg,
    OkeyIptalMsg, OkeySession,
};
use crate::protocol::{
    LeftMsg, PlayerSnapshot, PunchedMsg, ReplacedMsg, SeatRef, StateMsg, TeaMsg, WelcomeMsg,
};

pub const MAP_LIMIT: f64 = 14.0;
pub const TICK_MS: u64 = 67; // Math.round(1000 / 15) ≈ 15 Hz
pub const MAX_MSG_BYTES: usize = 1024;
pub const MAX_MSG_PER_SEC: usize = 30;
pub const MAX_PLAYERS: usize = 64;
pub const MAX_AWAY: usize = 16;
pub const SEATS_PER_TABLE: usize = 4;
pub const SEAT_COUNT: usize = SEATS_PER_TABLE;
pub const TABLE_COUNT: usize = TABLE_DEFS.len();

const MAX_SPEED: f64 = 6.8; // İstemcideki koşu hızı (client/src/main.js)
const PLAYER_RADIUS: f64 = 0.42;
const PUNCH_RANGE: f64 = 2.0;
const PUNCH_PUSH_DIST: f64 = 1.5;
const TEA_RANGE: f64 = 3.0;
const SIT_RANGE: f64 = 2.5;
const TABLE_HALF_EXTENT: f64 = 1.5;

const PUNCH_COOLDOWN: Duration = Duration::from_millis(1000);
const TEA_COOLDOWN: Duration = Duration::from_millis(3000);
const KNOCKBACK_LOCK: Duration = Duration::from_millis(220);
pub const RESUME_GRACE: Duration = Duration::from_secs(120);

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

#[derive(Clone, Copy)]
struct TableDef {
    x: f64,
    z: f64,
}

// Okey masaları — constants.js ile eşleşir (3. masa eklemek tek satır)
const TABLE_DEFS: [TableDef; 2] = [
    TableDef { x: 0.0, z: -2.0 },
    TableDef { x: -8.0, z: -2.0 },
];

struct OkeyTable {
    id: usize,
    x: f64,
    z: f64,
    seats: [SeatDef; SEATS_PER_TABLE],
    occupants: [Option<String>; SEATS_PER_TABLE],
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
            occupants: [None, None, None, None],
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

// Okey masaları dışındaki statik çarpışma kutuları — constants.js ile eşleşir
const OTHER_STATIC_BOXES: [StaticBox; 1] = [StaticBox {
    x: -8.5,
    z: -9.5,
    half_w: 1.9,
    half_d: 0.75,
}];

/// Kilit dışında gönderilecek hazır mesaj ve alıcı kanalları
pub struct Delivery {
    pub recipients: Vec<mpsc::Sender<String>>,
    pub payload: String,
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
    name: String,
    color: &'static str,
    x: f64,
    z: f64,
    ry: f64,
    anim: &'static str,
    tea_given: u32,
    seat: Option<(usize, usize)>,
    last_move_at: Instant,
    last_punch_at: Option<Instant>,
    last_tea_at: Option<Instant>,
    knockback_lock_until: Option<Instant>,
}

/// Paylaşılan kahvehane dünya durumu
pub struct World {
    players: HashMap<String, Player>,
    tables: Vec<OkeyTable>,
    next_player_num: u64,
    next_conn_id: u64,
    next_color_idx: usize,
    next_okey_session_id: u64,
}

impl World {
    pub fn new() -> Self {
        let tables = TABLE_DEFS
            .iter()
            .enumerate()
            .map(|(id, &def)| OkeyTable::from_def(id, def))
            .collect();
        Self {
            players: HashMap::new(),
            tables,
            next_player_num: 1,
            next_conn_id: 1,
            next_color_idx: 0,
            next_okey_session_id: 1,
        }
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
            .filter_map(|p| p.disconnected_at.map(|ts| (ts, &p.id)))
            .min_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(b.1)))
            .map(|(_, id)| id.clone())
    }

    pub fn is_empty(&self) -> bool {
        self.players.is_empty()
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
                    .find(|p| p.resume_token == tok && p.discord_id.is_none())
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
            if let Some(state_delivery) = self.build_state_broadcast() {
                deliveries.push(state_delivery);
            }
            if let Some(participant_masa) = self.okey_table_of(&existing_id) {
                deliveries.extend(self.handle_okey_sync(&existing_id, Some(participant_masa)));
            } else if let Some((seat_masa, _)) =
                self.players.get(&existing_id).and_then(|p| p.seat)
            {
                if let Ok(raw) = serde_json::to_string(&OkeyIptalMsg {
                    t: "okey_iptal",
                    masa: seat_masa,
                    neden: "Sen yokken oyun sona erdi.",
                }) {
                    deliveries.push(Delivery {
                        recipients: vec![tx],
                        payload: raw,
                    });
                }
            } else {
                for masa in 0..self.tables.len() {
                    if let Some(okey_delivery) =
                        self.build_spectator_okey_delivery(masa, tx.clone())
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
            name,
            color,
            x,
            z,
            ry,
            anim: "idle",
            tea_given: 0,
            seat: None,
            last_move_at: now,
            last_punch_at: None,
            last_tea_at: None,
            knockback_lock_until: None,
        };
        self.players.insert(client_id.clone(), player);

        if let Some(raw) = welcome_raw {
            deliveries.push(Delivery {
                recipients: vec![tx.clone()],
                payload: raw,
            });
        }
        if let Some(state_delivery) = self.build_state_broadcast() {
            deliveries.push(state_delivery);
        }
        for masa in 0..self.tables.len() {
            if let Some(okey_delivery) = self.build_spectator_okey_delivery(masa, tx.clone()) {
                deliveries.push(okey_delivery);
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
        if player.seat.is_some() {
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

        let target_x = x.clamp(-MAP_LIMIT, MAP_LIMIT);
        let target_z = z.clamp(-MAP_LIMIT, MAP_LIMIT);
        let dx = target_x - player.x;
        let dz = target_z - player.z;
        let dist = dx.hypot(dz);

        let (next_x, next_z) = if dist > max_dist && dist > 0.0 {
            let scale = max_dist / dist;
            (player.x + dx * scale, player.z + dz * scale)
        } else {
            (target_x, target_z)
        };

        // Statik kutulara (masa/tezgâh) karşı çarpışmayı çöz ve harita sınırına kırp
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
            if player.seat.is_some() {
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
            if target.seat.is_some() || target.disconnected_at.is_some() {
                return None;
            }
            (target.x, target.z)
        };

        let dx = tx - px;
        let dz = tz - pz;
        let dist = dx.hypot(dz);
        if dist > PUNCH_RANGE {
            return None;
        }

        let (nx, nz) = if dist > 0.001 {
            (dx / dist, dz / dist)
        } else {
            (pry.sin(), pry.cos())
        };

        let (pushed_x, pushed_z) = resolve_boxes_and_clamp(
            &self.tables,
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

    pub fn handle_tea(
        &mut self,
        player_id: &str,
        target_id: &str,
        now: Instant,
    ) -> Option<Delivery> {
        if target_id == player_id {
            return None;
        }

        // Oturan oyuncu da çay ısmarlayabilir; oturan oyuncuya da çay ısmarlanabilir
        let (px, pz) = {
            let player = self.players.get(player_id)?;
            if let Some(last) = player.last_tea_at {
                if now.duration_since(last) < TEA_COOLDOWN {
                    return None;
                }
            }
            (player.x, player.z)
        };

        let (tx, tz) = {
            let target = self.players.get(target_id)?;
            if target.disconnected_at.is_some() {
                return None;
            }
            (target.x, target.z)
        };

        let dist = (tx - px).hypot(tz - pz);
        if dist > TEA_RANGE {
            return None;
        }

        if let Some(player) = self.players.get_mut(player_id) {
            player.last_tea_at = Some(now);
            player.tea_given = player.tea_given.saturating_add(1);
        }

        let msg = TeaMsg {
            t: "tea",
            from: player_id,
            to: target_id,
        };
        self.make_broadcast(&msg)
    }

    pub fn handle_sit(&mut self, player_id: &str, masa: usize, seat_idx: usize) -> Option<Delivery> {
        let seat_def = {
            let table = self.tables.get(masa)?;
            if table.occupants.get(seat_idx)?.is_some() {
                return None;
            }
            *table.seats.get(seat_idx)?
        };

        let player = self.players.get_mut(player_id)?;
        if player.seat.is_some() {
            return None;
        }

        let dist = (seat_def.x - player.x).hypot(seat_def.z - player.z);
        if dist > SIT_RANGE {
            return None;
        }

        if let Some(slot) = self.tables.get_mut(masa)?.occupants.get_mut(seat_idx) {
            *slot = Some(player_id.to_owned());
        }
        player.seat = Some((masa, seat_idx));
        player.x = seat_def.x;
        player.z = seat_def.z;
        player.ry = seat_def.ry;
        player.anim = "sit";

        self.build_state_broadcast()
    }

    pub fn handle_stand(&mut self, player_id: &str, now: Instant) -> Vec<Delivery> {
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
            player.x = seat_def.stand_x.clamp(-MAP_LIMIT, MAP_LIMIT);
            player.z = seat_def.stand_z.clamp(-MAP_LIMIT, MAP_LIMIT);
            player.anim = "idle";
            player.last_move_at = now;
        }

        let mut deliveries = Vec::with_capacity(2 + self.tables.len());
        if let Some(d) = self.build_state_broadcast() {
            deliveries.push(d);
        }
        if let Some(d) = self.cancel_okey_if_participant(player_id, &player_name) {
            deliveries.push(d);
        }
        // Ayakta olan oyuncuya diğer masalardaki aktif oyunların izleyici görünümünü gönder
        if let Some(tx) = player_tx {
            for other_masa in 0..self.tables.len() {
                if other_masa == masa {
                    continue;
                }
                if let Some(d) = self.build_spectator_okey_delivery(other_masa, tx.clone()) {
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

        if let Some(d) = self.build_state_broadcast() {
            deliveries.push(d);
        }
        deliveries
    }

    pub fn expire_disconnected(&mut self, now: Instant) -> Vec<Delivery> {
        let expired_ids: Vec<String> = self
            .players
            .values()
            .filter_map(|p| {
                let disc_at = p.disconnected_at?;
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

    pub fn remove_player(&mut self, player_id: &str) -> Vec<Delivery> {
        let Some(removed) = self.players.remove(player_id) else {
            return Vec::new();
        };
        if let Some((masa, seat_idx)) = removed.seat {
            self.release_seat(player_id, masa, seat_idx);
        }

        let mut deliveries = Vec::with_capacity(2);
        let msg = LeftMsg {
            t: "left",
            id: player_id,
        };
        if let Some(d) = self.make_broadcast(&msg) {
            deliveries.push(d);
        }
        if let Some(d) = self.cancel_okey_if_participant(player_id, &removed.name) {
            deliveries.push(d);
        }
        deliveries
    }

    pub fn player_table(&self, player_id: &str) -> Option<usize> {
        self.okey_table_of(player_id)
            .or_else(|| self.players.get(player_id).and_then(|p| p.seat).map(|(m, _)| m))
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
    ) -> Vec<Delivery> {
        if masa >= self.tables.len() {
            return Vec::new();
        }
        let Some((starter_masa, starter_seat)) = self.players.get(player_id).and_then(|p| p.seat)
        else {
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
        if let Some(session) = self.tables[masa].okey.as_ref() {
            if !session.oyun.bitti_mi() {
                return self
                    .make_okey_error(player_id, masa, "Oyun zaten devam ediyor.")
                    .into_iter()
                    .collect();
            }
        }

        let mut oyuncu_idleri_vec = Vec::with_capacity(OYUNCU_SAYISI);
        let mut oyuncu_adlari_vec = Vec::with_capacity(OYUNCU_SAYISI);
        for seat_slot in &self.tables[masa].occupants {
            let Some(pid) = seat_slot.as_ref() else {
                return self
                    .make_okey_error(
                        player_id,
                        masa,
                        "Oyunu başlatmak için 4 sandalye de dolu olmalıdır.",
                    )
                    .into_iter()
                    .collect();
            };
            let Some(p) = self.players.get(pid) else {
                return self
                    .make_okey_error(player_id, masa, "Masadaki bir oyuncu bulunamadı.")
                    .into_iter()
                    .collect();
            };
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
        let Ok(oyun) = Oyun::ayarlarla(
            &mut rng,
            OyunAyarlari {
                el_sayisi: VARSAYILAN_EL_SAYISI,
                takimli,
            },
        ) else {
            return Vec::new();
        };
        let Some(el) = oyun.aktif_el().cloned() else {
            return Vec::new();
        };

        let session_id = self.next_okey_session_id;
        self.next_okey_session_id = self.next_okey_session_id.wrapping_add(1);

        self.tables[masa].okey = Some(OkeySession {
            id: session_id,
            el_no: 1,
            oyun,
            el,
            oyuncu_idleri,
            oyuncu_adlari,
            sonraki_el_bekliyor: false,
        });

        self.build_okey_state_deliveries(masa)
    }

    pub fn handle_okey_hamle(
        &mut self,
        player_id: &str,
        hamle: Hamle,
    ) -> (Vec<Delivery>, Option<(usize, u64, u64)>) {
        let Some(masa) = self.okey_table_of(player_id) else {
            let err_masa = self
                .players
                .get(player_id)
                .and_then(|p| p.seat)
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
            return (
                self.make_okey_error(player_id, err_masa, msg)
                    .into_iter()
                    .collect(),
                None,
            );
        };

        let mut next_hand_timer = None;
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
            if session.oyun.bitti_mi() {
                return Err("Oyun tamamlandı.".to_owned());
            }
            if session.sonraki_el_bekliyor || session.el.bitti_mi() {
                return Err("Yeni el başlıyor, lütfen bekleyin.".to_owned());
            }
            session
                .oyun
                .hamle_uygula(seat, hamle.clone())
                .map(|_| ())
                .map_err(|err| err.to_string())?;

            // Oyun::hamle_uygula el bittiğinde aktif_el'i alıp puanı kaydeder; istemciye
            // bitiş anının görünümünü gösterebilmek için session.el'i birebir güncel tutarız.
            if let Some(aktif) = session.oyun.aktif_el() {
                session.el = aktif.clone();
            } else {
                let _ = session.el.uygula(seat, hamle);
                if session.oyun.bitti_mi() {
                    session.sonraki_el_bekliyor = false;
                    game_finished = true;
                } else {
                    session.sonraki_el_bekliyor = true;
                    next_hand_timer = Some((masa, session.id, session.el_no));
                }
            }
            Ok(())
        })();

        if let Err(msg) = apply_res {
            return (
                self.make_okey_error(player_id, masa, &msg)
                    .into_iter()
                    .collect(),
                None,
            );
        }

        let mut deliveries = self.build_okey_state_deliveries(masa);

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

        (deliveries, next_hand_timer)
    }

    pub fn start_next_okey_hand(
        &mut self,
        masa: usize,
        session_id: u64,
        expected_el_no: u64,
    ) -> Vec<Delivery> {
        let started = {
            let Some(session) = self.tables.get_mut(masa).and_then(|t| t.okey.as_mut()) else {
                return Vec::new();
            };
            if session.id != session_id
                || session.el_no != expected_el_no
                || !session.sonraki_el_bekliyor
                || session.oyun.bitti_mi()
            {
                return Vec::new();
            }
            let mut rng = rand::thread_rng();
            let yeni_el = match session.oyun.sonraki_el_baslat(&mut rng) {
                Ok(el) => el.clone(),
                Err(_) => return Vec::new(),
            };
            session.el = yeni_el;
            session.el_no = session.el_no.wrapping_add(1);
            session.sonraki_el_bekliyor = false;
            true
        };
        if started {
            self.build_okey_state_deliveries(masa)
        } else {
            Vec::new()
        }
    }

    pub fn handle_okey_sync(
        &self,
        player_id: &str,
        requested_masa: Option<usize>,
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
            if let Some(seat) = session.seat_of(player_id) {
                let defter = session.build_defter();
                return Self::build_player_okey_delivery(masa, session, seat, &defter, tx)
                    .into_iter()
                    .collect();
            }
            if Self::is_table_audience(player, masa, None) {
                return self
                    .build_spectator_okey_delivery(masa, tx)
                    .into_iter()
                    .collect();
            }
            return Vec::new();
        }

        if let Some(masa) = self.okey_table_of(player_id) {
            if let Some(session) = self.tables.get(masa).and_then(|t| t.okey.as_ref()) {
                if let Some(seat) = session.seat_of(player_id) {
                    let defter = session.build_defter();
                    return Self::build_player_okey_delivery(masa, session, seat, &defter, tx)
                        .into_iter()
                        .collect();
                }
            }
        }

        if player.seat.is_some() {
            return Vec::new();
        }

        let mut deliveries = Vec::new();
        for masa in 0..self.tables.len() {
            if let Some(d) = self.build_spectator_okey_delivery(masa, tx.clone()) {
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

    fn build_player_okey_delivery(
        masa: usize,
        session: &OkeySession,
        seat: usize,
        defter: &DefterSnapshot,
        tx: mpsc::Sender<String>,
    ) -> Option<Delivery> {
        let g = gorunum(&session.el, seat).ok()?;
        let msg = OkeyDurumOyuncuMsg {
            t: "okey_durum",
            masa,
            takimli: session.takimli(),
            rol: "oyuncu",
            gorunum: g,
            defter,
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
    ) -> Option<Delivery> {
        let session = self.tables.get(masa).and_then(|t| t.okey.as_ref())?;
        let defter = session.build_defter();
        let msg = OkeyDurumIzleyiciMsg {
            t: "okey_durum",
            masa,
            takimli: session.takimli(),
            rol: "izleyici",
            gorunum: izleyici_gorunumu(&session.el),
            defter: &defter,
        };
        let raw = serde_json::to_string(&msg).ok()?;
        Some(Delivery {
            recipients: vec![tx],
            payload: raw,
        })
    }

    fn build_okey_state_deliveries(&self, masa: usize) -> Vec<Delivery> {
        let Some(session) = self.tables.get(masa).and_then(|t| t.okey.as_ref()) else {
            return Vec::new();
        };
        let defter = session.build_defter();
        let mut deliveries = Vec::with_capacity(OYUNCU_SAYISI + 1);
        let mut spectator_txs = Vec::new();

        for player in self.players.values() {
            let Some(tx) = player.tx.as_ref() else {
                continue;
            };
            if let Some(seat) = session.seat_of(&player.id) {
                if let Some(delivery) =
                    Self::build_player_okey_delivery(masa, session, seat, &defter, tx.clone())
                {
                    deliveries.push(delivery);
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

    pub fn build_state_broadcast(&self) -> Option<Delivery> {
        if self.players.is_empty() || !self.players.values().any(|p| p.tx.is_some()) {
            return None;
        }

        let mut list = Vec::with_capacity(self.players.len());
        for p in self.players.values() {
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
                away: p.disconnected_at.is_some(),
                avatar: p.avatar.clone(),
            });
        }

        let msg = StateMsg {
            t: "state",
            players: list,
        };
        self.make_broadcast(&msg)
    }

    fn release_seat(&mut self, player_id: &str, masa: usize, seat_idx: usize) {
        if let Some(slot) = self
            .tables
            .get_mut(masa)
            .and_then(|t| t.occupants.get_mut(seat_idx))
        {
            if slot.as_deref() == Some(player_id) {
                *slot = None;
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
        match player.seat {
            Some((m, _)) => m == masa,
            None => true,
        }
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

fn resolve_box(rx: &mut f64, rz: &mut f64, b: StaticBox) {
    let closest_x = (*rx).clamp(b.x - b.half_w, b.x + b.half_w);
    let closest_z = (*rz).clamp(b.z - b.half_d, b.z + b.half_d);
    let dx = *rx - closest_x;
    let dz = *rz - closest_z;
    let dist_sq = dx * dx + dz * dz;

    if dist_sq < PLAYER_RADIUS * PLAYER_RADIUS {
        if dist_sq > 1e-6 {
            let dist = dist_sq.sqrt();
            let push = PLAYER_RADIUS - dist;
            *rx += (dx / dist) * push;
            *rz += (dz / dist) * push;
        } else {
            // Tam kutu merkezindeyse en yakın kenardan dışarı it
            let pen_x = b.half_w + PLAYER_RADIUS - (*rx - b.x).abs();
            let pen_z = b.half_d + PLAYER_RADIUS - (*rz - b.z).abs();
            if pen_x < pen_z {
                *rx += if *rx >= b.x { pen_x } else { -pen_x };
            } else {
                *rz += if *rz >= b.z { pen_z } else { -pen_z };
            }
        }
    }
}

fn resolve_boxes_and_clamp(tables: &[OkeyTable], x: f64, z: f64) -> (f64, f64) {
    let mut rx = x.clamp(-MAP_LIMIT, MAP_LIMIT);
    let mut rz = z.clamp(-MAP_LIMIT, MAP_LIMIT);

    for t in tables {
        resolve_box(
            &mut rx,
            &mut rz,
            StaticBox {
                x: t.x,
                z: t.z,
                half_w: TABLE_HALF_EXTENT,
                half_d: TABLE_HALF_EXTENT,
            },
        );
    }

    for b in OTHER_STATIC_BOXES {
        resolve_box(&mut rx, &mut rz, b);
    }

    (
        rx.clamp(-MAP_LIMIT, MAP_LIMIT),
        rz.clamp(-MAP_LIMIT, MAP_LIMIT),
    )
}

fn pick_spawn_position() -> (f64, f64, f64) {
    // Çay bahçesi girişinde masaya dönük açık alan
    let mut rng = rand::thread_rng();
    let x = (rng.gen::<f64>() - 0.5) * 5.0;
    let z = 3.2 + rng.gen::<f64>() * 2.5;
    (round3(x), round3(z), PI)
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;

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
        let d0 = world.handle_okey_start(&t0_pids[0], 0, false);
        dispatch_deliveries(d0);
        let d1 = world.handle_okey_start(&t1_pids[0], 1, true);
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
        let (hamle_dels, _) = world.handle_okey_hamle(&t0_pids[t0_sira], Hamle::At { tas: atilacak });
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

        let dels = world.handle_okey_start(&pids[0], 0, true);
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
}
