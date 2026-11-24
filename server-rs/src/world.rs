use std::collections::HashMap;
use std::f64::consts::{FRAC_PI_2, PI};
use std::fmt::Write;
use std::time::{Duration, Instant};

use okey_kural::{
    gorunum, izleyici_gorunumu, El, Hamle, KuralHatasi, Oyun, OYUNCU_SAYISI, VARSAYILAN_EL_SAYISI,
};
use rand::Rng;
use serde::Serialize;
use tokio::sync::{mpsc, oneshot};

use crate::okey::{
    DefterSnapshot, OkeyBittiMsg, OkeyDurumIzleyiciMsg, OkeyDurumOyuncuMsg, OkeyHataMsg,
    OkeyIptalMsg, OkeySession,
};
use crate::protocol::{
    LeftMsg, PlayerSnapshot, PunchedMsg, ReplacedMsg, StateMsg, TeaMsg, WelcomeMsg,
};

pub const MAP_LIMIT: f64 = 14.0;
pub const TICK_MS: u64 = 67; // Math.round(1000 / 15) ≈ 15 Hz
pub const MAX_MSG_BYTES: usize = 1024;
pub const MAX_MSG_PER_SEC: usize = 30;
pub const MAX_PLAYERS: usize = 64;
pub const MAX_AWAY: usize = 16;
pub const SEAT_COUNT: usize = SEATS.len();

const MAX_SPEED: f64 = 6.8; // İstemcideki koşu hızı (client/src/main.js)
const PLAYER_RADIUS: f64 = 0.42;
const PUNCH_RANGE: f64 = 2.0;
const PUNCH_PUSH_DIST: f64 = 1.5;
const TEA_RANGE: f64 = 3.0;
const SIT_RANGE: f64 = 2.5;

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

// Okey masası (0, -2) etrafındaki 4 sandalye — istemci constants.js ile birebir eşleşir
const SEATS: [SeatDef; 4] = [
    // Sıra 0→1→2→3 saat yönünün tersine: sıradaki oyuncu oturanın sağında (istemci constants.js ile aynı)
    SeatDef {
        x: 0.0,
        z: -4.0,
        ry: 0.0,
        stand_x: 0.0,
        stand_z: -4.9,
    },
    SeatDef {
        x: -2.0,
        z: -2.0,
        ry: FRAC_PI_2,
        stand_x: -2.9,
        stand_z: -2.0,
    },
    SeatDef {
        x: 0.0,
        z: 0.0,
        ry: PI,
        stand_x: 0.0,
        stand_z: 0.9,
    },
    SeatDef {
        x: 2.0,
        z: -2.0,
        ry: -FRAC_PI_2,
        stand_x: 2.9,
        stand_z: -2.0,
    },
];

#[derive(Clone, Copy)]
struct StaticBox {
    x: f64,
    z: f64,
    half_w: f64,
    half_d: f64,
}

// İtme sonrası oyuncunun masa/tezgâh içine girmemesi için çarpışma kutuları
const STATIC_BOXES: [StaticBox; 2] = [
    StaticBox {
        x: 0.0,
        z: -2.0,
        half_w: 1.5,
        half_d: 1.5,
    }, // Okey masası
    StaticBox {
        x: -8.5,
        z: -9.5,
        half_w: 1.9,
        half_d: 0.75,
    }, // Semaver tezgâhı
];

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
    seat: Option<usize>,
    last_move_at: Instant,
    last_punch_at: Option<Instant>,
    last_tea_at: Option<Instant>,
    knockback_lock_until: Option<Instant>,
}

/// Paylaşılan kahvehane dünya durumu
pub struct World {
    players: HashMap<String, Player>,
    seats: [Option<String>; SEAT_COUNT],
    next_player_num: u64,
    next_conn_id: u64,
    next_color_idx: usize,
    okey: Option<OkeySession>,
    next_okey_session_id: u64,
}

impl World {
    pub fn new() -> Self {
        Self {
            players: HashMap::new(),
            seats: [None, None, None, None],
            next_player_num: 1,
            next_conn_id: 1,
            next_color_idx: 0,
            okey: None,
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
            let in_okey_session = self
                .okey
                .as_ref()
                .map_or(false, |session| session.seat_of(&existing_id).is_some());
            if in_okey_session {
                if let Some(okey_delivery) = self.handle_okey_sync(&existing_id) {
                    deliveries.push(okey_delivery);
                }
            } else if let Ok(raw) = serde_json::to_string(&OkeyIptalMsg {
                t: "okey_iptal",
                neden: "Sen yokken oyun sona erdi.",
            }) {
                deliveries.push(Delivery {
                    recipients: vec![tx],
                    payload: raw,
                });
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
        if let Some(okey_delivery) = self.build_spectator_okey_delivery(tx) {
            deliveries.push(okey_delivery);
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
        let (resolved_x, resolved_z) = resolve_boxes_and_clamp(next_x, next_z);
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

        let (pushed_x, pushed_z) =
            resolve_boxes_and_clamp(tx + nx * PUNCH_PUSH_DIST, tz + nz * PUNCH_PUSH_DIST);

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

    pub fn handle_sit(&mut self, player_id: &str, seat_idx: usize) -> Option<Delivery> {
        let seat_def = *SEATS.get(seat_idx)?;
        if self.seats.get(seat_idx)?.is_some() {
            return None;
        }

        let player = self.players.get_mut(player_id)?;
        if player.seat.is_some() {
            return None;
        }

        let dist = (seat_def.x - player.x).hypot(seat_def.z - player.z);
        if dist > SIT_RANGE {
            return None;
        }

        if let Some(slot) = self.seats.get_mut(seat_idx) {
            *slot = Some(player_id.to_owned());
        }
        player.seat = Some(seat_idx);
        player.x = seat_def.x;
        player.z = seat_def.z;
        player.ry = seat_def.ry;
        player.anim = "sit";

        self.build_state_broadcast()
    }

    pub fn handle_stand(&mut self, player_id: &str, now: Instant) -> Vec<Delivery> {
        let Some((seat_idx, player_name)) = self
            .players
            .get(player_id)
            .and_then(|p| p.seat.map(|s| (s, p.name.clone())))
        else {
            return Vec::new();
        };
        let Some(seat_def) = SEATS.get(seat_idx).copied() else {
            return Vec::new();
        };
        self.release_seat(player_id, seat_idx);

        if let Some(player) = self.players.get_mut(player_id) {
            player.seat = None;
            player.x = seat_def.stand_x.clamp(-MAP_LIMIT, MAP_LIMIT);
            player.z = seat_def.stand_z.clamp(-MAP_LIMIT, MAP_LIMIT);
            player.anim = "idle";
            player.last_move_at = now;
        }

        let mut deliveries = Vec::with_capacity(2);
        if let Some(d) = self.build_state_broadcast() {
            deliveries.push(d);
        }
        if let Some(d) = self.cancel_okey_if_participant(player_id, &player_name) {
            deliveries.push(d);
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
        if let Some(seat_idx) = removed.seat {
            self.release_seat(player_id, seat_idx);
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

    pub fn handle_okey_start(&mut self, player_id: &str) -> Vec<Delivery> {
        let Some(starter_seat) = self.players.get(player_id).and_then(|p| p.seat) else {
            return self
                .make_okey_error(player_id, "Oyunu başlatmak için 1. sandalyeye oturmalısın.")
                .into_iter()
                .collect();
        };
        if starter_seat != 0 {
            return self
                .make_okey_error(player_id, "Oyunu yalnızca 1. sandalyedeki oyuncu başlatabilir.")
                .into_iter()
                .collect();
        }
        if let Some(session) = self.okey.as_ref() {
            if !session.oyun.bitti_mi() {
                return self
                    .make_okey_error(player_id, "Oyun zaten devam ediyor.")
                    .into_iter()
                    .collect();
            }
        }

        let mut oyuncu_idleri_vec = Vec::with_capacity(OYUNCU_SAYISI);
        let mut oyuncu_adlari_vec = Vec::with_capacity(OYUNCU_SAYISI);
        for seat_slot in &self.seats {
            let Some(pid) = seat_slot.as_ref() else {
                return self
                    .make_okey_error(
                        player_id,
                        "Oyunu başlatmak için 4 sandalye de dolu olmalıdır.",
                    )
                    .into_iter()
                    .collect();
            };
            let Some(p) = self.players.get(pid) else {
                return self
                    .make_okey_error(player_id, "Masadaki bir oyuncu bulunamadı.")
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
        let ilk_dagitici = rng.gen_range(0..OYUNCU_SAYISI);
        let Ok(oyun) = Oyun::bos(VARSAYILAN_EL_SAYISI, ilk_dagitici) else {
            return Vec::new();
        };
        let el = El::yeni(&mut rng, ilk_dagitici);

        let session_id = self.next_okey_session_id;
        self.next_okey_session_id = self.next_okey_session_id.wrapping_add(1);

        self.okey = Some(OkeySession {
            id: session_id,
            el_no: 1,
            oyun,
            el,
            oyuncu_idleri,
            oyuncu_adlari,
            sonraki_el_bekliyor: false,
        });

        self.build_okey_state_deliveries()
    }

    pub fn handle_okey_hamle(
        &mut self,
        player_id: &str,
        hamle: Hamle,
    ) -> (Vec<Delivery>, Option<(u64, u64)>) {
        let apply_res: Result<(), String> = (|| {
            let session = self
                .okey
                .as_mut()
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
                .el
                .uygula(seat, hamle)
                .map(|_| ())
                .map_err(|err| err.to_string())
        })();

        if let Err(msg) = apply_res {
            return (
                self.make_okey_error(player_id, &msg).into_iter().collect(),
                None,
            );
        }

        let mut next_hand_timer = None;
        let mut game_finished = false;
        let mut score_record_err = false;
        if let Some(session) = self.okey.as_mut() {
            if session.el.bitti_mi() {
                match session.oyun.biten_el_kaydet(&session.el) {
                    Ok(_) | Err(KuralHatasi::ElZatenKaydedildi) => {
                        if session.oyun.bitti_mi() {
                            session.sonraki_el_bekliyor = false;
                            game_finished = true;
                        } else {
                            session.sonraki_el_bekliyor = true;
                            next_hand_timer = Some((session.id, session.el_no));
                        }
                    }
                    Err(err) => {
                        eprintln!("Biten el puan kaydı hatası: {err}");
                        score_record_err = true;
                    }
                }
            }
        }

        if score_record_err {
            self.okey = None;
            let msg = OkeyIptalMsg {
                t: "okey_iptal",
                neden: "Puan kaydı hatası, oyun iptal edildi.",
            };
            let deliveries = self.make_broadcast(&msg).into_iter().collect();
            return (deliveries, None);
        }

        let mut deliveries = self.build_okey_state_deliveries();

        if game_finished {
            if let Some(session) = self.okey.as_ref() {
                let defter = session.build_defter();
                let siralama = session.oyun.siralama();
                let kazanan = session.oyun.kazanan().unwrap_or(siralama[0]);
                let kazanan_adi = session.oyuncu_adlari[kazanan].as_str();
                let bitti_msg = OkeyBittiMsg {
                    t: "okey_bitti",
                    kazanan,
                    kazanan_adi,
                    siralama,
                    toplamlar: *session.oyun.toplamlar(),
                    oyuncu_adlari: &session.oyuncu_adlari,
                    defter: &defter,
                };
                if let Some(d) = self.make_broadcast(&bitti_msg) {
                    deliveries.push(d);
                }
            }
        }

        (deliveries, next_hand_timer)
    }

    pub fn start_next_okey_hand(&mut self, session_id: u64, expected_el_no: u64) -> Vec<Delivery> {
        let started = {
            let Some(session) = self.okey.as_mut() else {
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
            let dagitici = session.oyun.sonraki_dagitici();
            session.el = El::yeni(&mut rng, dagitici);
            session.el_no = session.el_no.wrapping_add(1);
            session.sonraki_el_bekliyor = false;
            true
        };
        if started {
            self.build_okey_state_deliveries()
        } else {
            Vec::new()
        }
    }

    pub fn handle_okey_sync(&self, player_id: &str) -> Option<Delivery> {
        let session = self.okey.as_ref()?;
        let player = self.players.get(player_id)?;
        let tx = player.tx.as_ref()?.clone();
        if let Some(seat) = session.seat_of(player_id) {
            let defter = session.build_defter();
            Self::build_player_okey_delivery(session, seat, &defter, tx)
        } else {
            self.build_spectator_okey_delivery(tx)
        }
    }

    pub fn make_okey_error(&self, player_id: &str, mesaj: &str) -> Option<Delivery> {
        let player = self.players.get(player_id)?;
        let tx = player.tx.as_ref()?.clone();
        let raw = serde_json::to_string(&OkeyHataMsg {
            t: "okey_hata",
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
        let (is_participant, was_active) = match self.okey.as_ref() {
            Some(session) => (
                session.seat_of(player_id).is_some(),
                !session.oyun.bitti_mi(),
            ),
            None => return None,
        };
        if !is_participant {
            return None;
        }
        self.okey = None;
        let neden = if was_active {
            format!("{player_name} masadan ayrıldığı için oyun iptal edildi.")
        } else {
            "Masa dağıldı.".to_owned()
        };
        let msg = OkeyIptalMsg {
            t: "okey_iptal",
            neden: &neden,
        };
        self.make_broadcast(&msg)
    }

    fn build_player_okey_delivery(
        session: &OkeySession,
        seat: usize,
        defter: &DefterSnapshot,
        tx: mpsc::Sender<String>,
    ) -> Option<Delivery> {
        let g = gorunum(&session.el, seat).ok()?;
        let msg = OkeyDurumOyuncuMsg {
            t: "okey_durum",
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

    fn build_spectator_okey_delivery(&self, tx: mpsc::Sender<String>) -> Option<Delivery> {
        let session = self.okey.as_ref()?;
        let defter = session.build_defter();
        let msg = OkeyDurumIzleyiciMsg {
            t: "okey_durum",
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

    fn build_okey_state_deliveries(&self) -> Vec<Delivery> {
        let Some(session) = self.okey.as_ref() else {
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
                    Self::build_player_okey_delivery(session, seat, &defter, tx.clone())
                {
                    deliveries.push(delivery);
                }
            } else {
                spectator_txs.push(tx.clone());
            }
        }

        if !spectator_txs.is_empty() {
            let msg = OkeyDurumIzleyiciMsg {
                t: "okey_durum",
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
                seat: p.seat,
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

    fn release_seat(&mut self, player_id: &str, seat_idx: usize) {
        if let Some(slot) = self.seats.get_mut(seat_idx) {
            if slot.as_deref() == Some(player_id) {
                *slot = None;
            }
        }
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

fn resolve_boxes_and_clamp(x: f64, z: f64) -> (f64, f64) {
    let mut rx = x.clamp(-MAP_LIMIT, MAP_LIMIT);
    let mut rz = z.clamp(-MAP_LIMIT, MAP_LIMIT);

    for b in STATIC_BOXES {
        let closest_x = rx.clamp(b.x - b.half_w, b.x + b.half_w);
        let closest_z = rz.clamp(b.z - b.half_d, b.z + b.half_d);
        let dx = rx - closest_x;
        let dz = rz - closest_z;
        let dist_sq = dx * dx + dz * dz;

        if dist_sq < PLAYER_RADIUS * PLAYER_RADIUS {
            if dist_sq > 1e-6 {
                let dist = dist_sq.sqrt();
                let push = PLAYER_RADIUS - dist;
                rx += (dx / dist) * push;
                rz += (dz / dist) * push;
            } else {
                // Tam kutu merkezindeyse en yakın kenardan dışarı it
                let pen_x = b.half_w + PLAYER_RADIUS - (rx - b.x).abs();
                let pen_z = b.half_d + PLAYER_RADIUS - (rz - b.z).abs();
                if pen_x < pen_z {
                    rx += if rx >= b.x { pen_x } else { -pen_x };
                } else {
                    rz += if rz >= b.z { pen_z } else { -pen_z };
                }
            }
        }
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
        if let Some(p) = world.players.get_mut(&pid1) {
            p.x = SEATS[2].stand_x;
            p.z = SEATS[2].stand_z;
        }
        assert!(world.handle_sit(&pid1, 2).is_some());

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
}
