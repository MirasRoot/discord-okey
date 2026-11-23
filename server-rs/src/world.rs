use std::collections::HashMap;
use std::f64::consts::{FRAC_PI_2, PI};
use std::time::{Duration, Instant};

use rand::Rng;
use serde::Serialize;
use tokio::sync::mpsc;

use crate::protocol::{LeftMsg, PlayerSnapshot, PunchedMsg, StateMsg, TeaMsg, WelcomeMsg};

pub const MAP_LIMIT: f64 = 14.0;
pub const TICK_MS: u64 = 67; // Math.round(1000 / 15) ≈ 15 Hz
pub const MAX_MSG_BYTES: usize = 1024;
pub const MAX_MSG_PER_SEC: usize = 30;
pub const MAX_PLAYERS: usize = 64;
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
    SeatDef {
        x: 0.0,
        z: -3.65,
        ry: 0.0,
        stand_x: 0.0,
        stand_z: -4.55,
    },
    SeatDef {
        x: 1.65,
        z: -2.0,
        ry: -FRAC_PI_2,
        stand_x: 2.55,
        stand_z: -2.0,
    },
    SeatDef {
        x: 0.0,
        z: -0.35,
        ry: PI,
        stand_x: 0.0,
        stand_z: 0.55,
    },
    SeatDef {
        x: -1.65,
        z: -2.0,
        ry: FRAC_PI_2,
        stand_x: -2.55,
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
        half_w: 1.2,
        half_d: 1.2,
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
    tx: mpsc::Sender<String>,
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
    next_color_idx: usize,
}

impl World {
    pub fn new() -> Self {
        Self {
            players: HashMap::new(),
            seats: [None, None, None, None],
            next_player_num: 1,
            next_color_idx: 0,
        }
    }

    /// Yeni bağlantı için sıralı oyuncu numarası ve kimliği üretir
    pub fn next_client_id(&mut self) -> (u64, String) {
        let num = self.next_player_num;
        self.next_player_num = self.next_player_num.wrapping_add(1);
        (num, format!("p{num}"))
    }

    pub fn handle_join(
        &mut self,
        client_id: String,
        client_num: u64,
        raw_name: Option<&str>,
        tx: mpsc::Sender<String>,
        now: Instant,
    ) -> Option<Vec<Delivery>> {
        // Oyuncu sınırı (64) doluysa veya kimlik zaten varsa join reddedilir
        if self.players.contains_key(&client_id) || self.players.len() >= MAX_PLAYERS {
            return None;
        }

        let name = sanitize_name(raw_name, client_num);
        let color = COLOR_PALETTE[self.next_color_idx % COLOR_PALETTE.len()];
        self.next_color_idx = self.next_color_idx.wrapping_add(1);
        let (x, z, ry) = pick_spawn_position();

        let welcome_raw = serde_json::to_string(&WelcomeMsg {
            t: "welcome",
            id: &client_id,
            name: &name,
            color,
            x,
            z,
            ry,
        })
        .ok();

        let player = Player {
            id: client_id.clone(),
            tx: tx.clone(),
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
        self.players.insert(client_id, player);

        let mut deliveries = Vec::with_capacity(2);
        if let Some(raw) = welcome_raw {
            deliveries.push(Delivery {
                recipients: vec![tx],
                payload: raw,
            });
        }
        if let Some(state_delivery) = self.build_state_broadcast() {
            deliveries.push(state_delivery);
        }
        Some(deliveries)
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
            if target.seat.is_some() {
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

    pub fn handle_stand(&mut self, player_id: &str, now: Instant) -> Option<Delivery> {
        let seat_idx = self.players.get(player_id)?.seat?;
        let seat_def = *SEATS.get(seat_idx)?;
        self.release_seat(player_id, seat_idx);

        if let Some(player) = self.players.get_mut(player_id) {
            player.seat = None;
            player.x = seat_def.stand_x.clamp(-MAP_LIMIT, MAP_LIMIT);
            player.z = seat_def.stand_z.clamp(-MAP_LIMIT, MAP_LIMIT);
            player.anim = "idle";
            player.last_move_at = now;
        }

        self.build_state_broadcast()
    }

    pub fn remove_player(&mut self, player_id: &str) -> Option<Delivery> {
        let removed = self.players.remove(player_id)?;
        if let Some(seat_idx) = removed.seat {
            self.release_seat(player_id, seat_idx);
        }

        let msg = LeftMsg {
            t: "left",
            id: player_id,
        };
        self.make_broadcast(&msg)
    }

    pub fn build_state_broadcast(&self) -> Option<Delivery> {
        if self.players.is_empty() {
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
        if self.players.is_empty() {
            return None;
        }
        let raw = serde_json::to_string(payload).ok()?;
        let recipients = self.players.values().map(|p| p.tx.clone()).collect();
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
