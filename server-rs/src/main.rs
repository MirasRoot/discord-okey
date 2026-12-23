mod blackjack;
mod bot;
mod dev_dagitim;
mod discord;
mod okey;
mod protocol;
mod tavla;
mod world;

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::net::{IpAddr, Ipv6Addr, SocketAddr};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::body::{to_bytes, Body};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, State};
use axum::http::header::HeaderName;
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot, Mutex, Notify};
use tokio::time::MissedTickBehavior;

use crate::discord::{
    DiscordClient, DiscordConfig, DiscordError, DiscordUser, KnownTokenUse, ParticipantsFetch,
    VerifyInstanceOutcome,
};
use crate::okey::OkeyTiming;
use crate::protocol::{parse_client_msg, ClientMsg, JoinHataMsg, PongMsg};
use crate::world::{
    admin_discord_ids_from_env, Delivery, World, MAX_MSG_BYTES, MAX_MSG_PER_SEC,
    PARTICIPANT_MISSING_CONFIRM, SEAT_COUNT, TABLE_COUNT, TICK_MS,
};

const LISTEN_ADDR: &str = "127.0.0.1:3001";
const MAX_PAYLOAD_BYTES: usize = 16 * 1024;
const CLIENT_CHANNEL_CAP: usize = 256;
const JOIN_TIMEOUT: Duration = Duration::from_secs(5);
const READ_TIMEOUT: Duration = Duration::from_secs(30);
const PING_INTERVAL: Duration = Duration::from_secs(15);
const CLIENT_PING_MIN_INTERVAL: Duration = Duration::from_millis(500);

const WEB_ROOM_KEY: &str = "web";
const MAX_ROOMS: usize = 64;
const MAX_DISCORD_ROOMS_PER_USER: usize = 2;
const DISCORD_ROOM_IDLE_TTL: Duration = Duration::from_secs(5 * 60);
const PARTICIPANT_CHECK_INTERVAL: Duration = Duration::from_secs(2);
const TOKEN_MAX_BODY_BYTES: usize = 4 * 1024;
const TOKEN_BODY_TIMEOUT: Duration = Duration::from_secs(5);
const IP_RATE_WINDOW: Duration = Duration::from_secs(60);
const IP_RATE_LIMIT: usize = 20;
const IP_RATE_MAX_ENTRIES: usize = 4096;
const TOKEN_BAD_BODY_LIMIT: usize = 20;
const AUTH_FAIL_WINDOW: Duration = Duration::from_secs(10 * 60);
const AUTH_FAIL_LIMIT: usize = 5;
/// Kilitli IP anahtarında son denemeden bu kadar sonra tek bir deneme geçer: ortak IP'deki geçerli
/// oyuncu 10 dk beklemez. Discord'a gitmeyen deneme aralığı tüketmez.
/// Kalan risk: aynı IP'de sürekli bozuk kod yollayan biri bu denemeleri kapabilir; o sırada yeni
/// giriş gecikir, jetonu tanınan oyuncu etkilenmez.
const AUTH_FAIL_PROBE_INTERVAL: Duration = Duration::from_secs(5);
/// Kilitli IP'de başarılı takas en çok bu aralıkla bir hatayı siler; tek hesaplı biri başarılı ve bozuk
/// kodları sırayla yollayıp kilidi sürekli açık tutamasın.
const AUTH_FAIL_FORGIVE_INTERVAL: Duration = Duration::from_secs(60);
/// Başarılı girişler IP sınırından düşülür; aynı pencerede en çok `ip_rate_limit` x bu kadar başarı kabul edilir.
const IP_SUCCESS_FACTOR: usize = 3;
const WS_PREJOIN_PER_IP: usize = 16;
/// Kota dolunca yalnız bu kadar süredir `join` göndermemiş soket tahliye edilir.
const WS_PREJOIN_EVICT_MIN_AGE: Duration = Duration::from_secs(1);
const WS_PREJOIN_GLOBAL: usize = 200;
const WS_MAX_GLOBAL: usize = 2000;
const IP_DIVERSITY_LOG_INTERVAL: Duration = Duration::from_secs(10 * 60);
const IP_RATE_LIMIT_ENV: &str = "KAHVEHANE_IP_RATE_LIMIT";
const AUTH_FAIL_LIMIT_ENV: &str = "KAHVEHANE_AUTH_FAIL_LIMIT";
const WS_PREJOIN_PER_IP_ENV: &str = "KAHVEHANE_WS_PREJOIN_PER_IP";
const WS_PREJOIN_GLOBAL_ENV: &str = "KAHVEHANE_WS_PREJOIN_GLOBAL";
const WS_MAX_GLOBAL_ENV: &str = "KAHVEHANE_WS_MAX_GLOBAL";
const CLIENT_IP_HEADER_ENV: &str = "KAHVEHANE_CLIENT_IP_HEADER";
const WEB_MODE_ENV: &str = "KAHVEHANE_WEB_MODE";
const JOIN_ERR_DISCORD: &str = "Discord doğrulaması başarısız.";
const JOIN_ERR_WEB_DISABLED: &str = "Bu sunucu yalnız Discord üzerinden açılır.";

struct RoomStore {
    rooms: HashMap<String, Arc<Mutex<World>>>,
    empty_since: HashMap<String, Instant>,
    okey_timing: OkeyTiming,
    admin_discord_ids: HashSet<String>,
}

impl RoomStore {
    #[cfg(test)]
    fn new() -> Self {
        Self::with_timing_dev_and_admins(OkeyTiming::default(), false, HashSet::new())
    }

    fn with_timing_dev_and_admins(
        okey_timing: OkeyTiming,
        dev_dagitim: bool,
        admin_discord_ids: HashSet<String>,
    ) -> Self {
        let mut rooms = HashMap::new();
        // Web odasında admin her zaman tamamen kapalıdır (boş admin kümesi).
        rooms.insert(
            WEB_ROOM_KEY.to_owned(),
            Arc::new(Mutex::new(World::with_timing_and_dev(
                okey_timing,
                dev_dagitim,
            ))),
        );
        Self {
            rooms,
            empty_since: HashMap::new(),
            okey_timing,
            admin_discord_ids,
        }
    }

    fn get_or_create_room(&mut self, key: &str) -> Option<Arc<Mutex<World>>> {
        if let Some(existing) = self.rooms.get(key) {
            self.empty_since.remove(key);
            return Some(Arc::clone(existing));
        }
        if self.rooms.len() >= MAX_ROOMS {
            return None;
        }
        // Web odasında admin asla etkinleştirilmez; yalnız Discord odalarına aktarılır.
        let world = if key == WEB_ROOM_KEY {
            Arc::new(Mutex::new(World::with_timing(self.okey_timing)))
        } else {
            Arc::new(Mutex::new(World::with_timing_and_admins(
                self.okey_timing,
                self.admin_discord_ids.clone(),
            )))
        };
        self.rooms.insert(key.to_owned(), Arc::clone(&world));
        self.empty_since.remove(key);
        Some(world)
    }
}

fn normalize_rate_limit_ip(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V4(v4) => IpAddr::V4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                IpAddr::V4(v4)
            } else {
                // /48: tek bir önek sahibinin /64 rotasyonuyla Discord kovasını tüketmesini önler
                let [s0, s1, s2, ..] = v6.segments();
                IpAddr::V6(Ipv6Addr::new(s0, s1, s2, 0, 0, 0, 0, 0))
            }
        }
    }
}

fn normalize_ipv6_48(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V4(v4) => IpAddr::V4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                IpAddr::V4(v4)
            } else {
                let [s0, s1, s2, ..] = v6.segments();
                IpAddr::V6(Ipv6Addr::new(s0, s1, s2, 0, 0, 0, 0, 0))
            }
        }
    }
}

struct IpRateLimiter {
    entries: HashMap<IpAddr, VecDeque<Instant>>,
    limit: usize,
    window: Duration,
    max_entries: usize,
}

impl IpRateLimiter {
    #[cfg(test)]
    fn new() -> Self {
        Self::with_limits(IP_RATE_LIMIT, IP_RATE_MAX_ENTRIES)
    }

    fn with_limits(limit: usize, max_entries: usize) -> Self {
        Self::with_limits_and_window(limit, IP_RATE_WINDOW, max_entries)
    }

    fn with_limits_and_window(limit: usize, window: Duration, max_entries: usize) -> Self {
        Self {
            entries: HashMap::new(),
            limit,
            window,
            max_entries: max_entries.max(1),
        }
    }

    fn active_count(&mut self, ip: IpAddr, now: Instant) -> usize {
        let key = normalize_rate_limit_ip(ip);
        let (empty, count) = {
            let Some(times) = self.entries.get_mut(&key) else {
                return 0;
            };
            prune_window(times, now, self.window);
            (times.is_empty(), times.len())
        };
        if empty {
            self.entries.remove(&key);
            return 0;
        }
        count
    }

    fn is_limited(&mut self, ip: IpAddr, now: Instant) -> bool {
        if self.limit == 0 {
            return false;
        }
        self.active_count(ip, now) >= self.limit
    }

    fn check_and_record(&mut self, ip: IpAddr, now: Instant) -> bool {
        if self.limit == 0 {
            return true;
        }
        let key = normalize_rate_limit_ip(ip);
        if let Some(times) = self.entries.get_mut(&key) {
            prune_window(times, now, self.window);
            if times.len() >= self.limit {
                return false;
            }
            times.push_back(now);
            return true;
        }

        if self.entries.len() >= self.max_entries {
            self.prune_expired(now);
            while self.entries.len() >= self.max_entries {
                let oldest_ip = self
                    .entries
                    .iter()
                    .filter(|(_, times)| times.len() < self.limit)
                    .min_by_key(|(_, times)| times.back().copied())
                    .or_else(|| {
                        self.entries
                            .iter()
                            .min_by_key(|(_, times)| times.back().copied())
                    })
                    .map(|(&k, _)| k);
                let Some(evict) = oldest_ip else {
                    break;
                };
                self.entries.remove(&evict);
            }
        }

        let mut times = VecDeque::with_capacity(4);
        times.push_back(now);
        self.entries.insert(key, times);
        true
    }

    /// Son kaydı geri alır (istek Discord'a gitmedi ya da başarılı oldu).
    fn refund(&mut self, ip: IpAddr) {
        let key = normalize_rate_limit_ip(ip);
        if let Some(times) = self.entries.get_mut(&key) {
            times.pop_back();
            if times.is_empty() {
                self.entries.remove(&key);
            }
        }
    }

    fn prune_expired(&mut self, now: Instant) {
        let window = self.window;
        self.entries.retain(|_, times| {
            prune_window(times, now, window);
            !times.is_empty()
        });
    }
}

fn prune_window(times: &mut VecDeque<Instant>, now: Instant, window: Duration) {
    while let Some(&front) = times.front() {
        if now.saturating_duration_since(front) >= window {
            times.pop_front();
        } else {
            break;
        }
    }
}

struct AuthFailState {
    limiter: IpRateLimiter,
    pending: HashMap<IpAddr, usize>,
    /// Kilitli anahtarda geçen son deneme; `prune_expired` temizler
    probes: HashMap<IpAddr, Instant>,
    /// Kilidin başarıyla son gevşetildiği an; `prune_expired` temizler
    forgiven: HashMap<IpAddr, Instant>,
}

/// Başarısız Discord kimlik doğrulamalarını IP başına pencere içinde sayar ve
/// dış API çağrısından önce eşzamanlı denemeler için yer ayırarak (rezerv) TOCTOU yarışını önler.
/// `limit == 0` olduğunda kilit tamamen kapalıdır.
struct AuthFailLimiter {
    limit: usize,
    state: std::sync::Mutex<AuthFailState>,
}

struct AuthFailReservation {
    limiter: Option<Arc<AuthFailLimiter>>,
    ip_key: IpAddr,
    /// Kilitliyken geçen denemeyse önceki deneme anı (istek gitmezse geri yüklenir)
    probe: Option<Option<Instant>>,
}

impl AuthFailLimiter {
    fn new(limit: usize) -> Self {
        Self::with_limits_and_window(limit, AUTH_FAIL_WINDOW, IP_RATE_MAX_ENTRIES)
    }

    fn with_limits_and_window(limit: usize, window: Duration, max_entries: usize) -> Self {
        Self {
            limit,
            state: std::sync::Mutex::new(AuthFailState {
                limiter: IpRateLimiter::with_limits_and_window(limit, window, max_entries),
                pending: HashMap::new(),
                probes: HashMap::new(),
                forgiven: HashMap::new(),
            }),
        }
    }

    fn is_over_limit(&self, st: &mut AuthFailState, key: IpAddr, now: Instant) -> bool {
        let recorded = st.limiter.active_count(key, now);
        let pending = st.pending.get(&key).copied().unwrap_or(0);
        if recorded >= self.limit {
            // Kilitli: aralıkta bir, aynı anda tek deneme
            let last_fail = st.limiter.entries.get(&key).and_then(|t| t.back()).copied();
            return pending > 0
                || last_fail.max(st.probes.get(&key).copied()).is_some_and(|t| {
                    now.saturating_duration_since(t) < AUTH_FAIL_PROBE_INTERVAL
                });
        }
        (recorded > 0 && recorded.saturating_add(pending) >= self.limit)
            // Kayıtsız anahtarda da eşzamanlı bekleyen doğrulamaya üst sınır (ortak IP'ye geniş pay)
            || pending >= self.limit.saturating_mul(4)
    }

    fn is_limited(&self, ip: IpAddr, now: Instant) -> bool {
        if self.limit == 0 {
            return false;
        }
        let key = normalize_ipv6_48(ip);
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        self.is_over_limit(&mut st, key, now)
    }

    fn try_reserve(self: &Arc<Self>, ip: IpAddr, now: Instant) -> Option<AuthFailReservation> {
        let ip_key = normalize_ipv6_48(ip);
        if self.limit == 0 {
            return Some(AuthFailReservation {
                limiter: None,
                ip_key,
                probe: None,
            });
        }
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if self.is_over_limit(&mut st, ip_key, now) {
            return None;
        }
        let pending = st.pending.get(&ip_key).copied().unwrap_or(0);
        st.pending.insert(ip_key, pending + 1);
        let probe = (st.limiter.active_count(ip_key, now) >= self.limit)
            .then(|| st.probes.insert(ip_key, now));
        Some(AuthFailReservation {
            limiter: Some(Arc::clone(self)),
            ip_key,
            probe,
        })
    }

    fn release_pending(&self, ip_key: IpAddr) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(count) = st.pending.get_mut(&ip_key) {
            if *count <= 1 {
                st.pending.remove(&ip_key);
            } else {
                *count -= 1;
            }
        }
    }

    fn commit_failure(&self, ip_key: IpAddr, now: Instant) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(count) = st.pending.get_mut(&ip_key) {
            if *count <= 1 {
                st.pending.remove(&ip_key);
            } else {
                *count -= 1;
            }
        }
        if self.limit > 0 && !st.limiter.check_and_record(ip_key, now) {
            // Kilitliyken başarısız olan deneme de yazılır: aralık ve pencere yeniden başlar
            if let Some(times) = st.limiter.entries.get_mut(&ip_key) {
                times.pop_front();
                times.push_back(now);
            }
        }
    }

    /// Deneme aralığını eski hâline getirir; `previous` yoksa kaydı siler.
    fn restore_probe(&self, ip_key: IpAddr, previous: Option<Instant>) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        match previous {
            Some(t) => st.probes.insert(ip_key, t),
            None => st.probes.remove(&ip_key),
        };
    }

    /// Kilitli IP'de tek kullanımlık kodla başarılı takas bir hatayı siler, kilit hızla çözülür.
    fn forgive_one(&self, ip: IpAddr, now: Instant) {
        let key = normalize_ipv6_48(ip);
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let st = &mut *guard;
        if self.limit == 0 || st.limiter.active_count(key, now) < self.limit {
            return;
        }
        if st.forgiven.get(&key).is_some_and(|&t| {
            now.saturating_duration_since(t) < AUTH_FAIL_FORGIVE_INTERVAL
        }) {
            return;
        }
        st.forgiven.insert(key, now);
        if let Some(times) = st.limiter.entries.get_mut(&key) {
            times.pop_front();
            if times.is_empty() {
                st.limiter.entries.remove(&key);
            }
        }
    }

    fn prune_expired(&self, now: Instant) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.limiter.prune_expired(now);
        st.probes
            .retain(|_, t| now.saturating_duration_since(*t) < AUTH_FAIL_PROBE_INTERVAL);
        st.forgiven
            .retain(|_, t| now.saturating_duration_since(*t) < AUTH_FAIL_FORGIVE_INTERVAL);
    }

    #[cfg(test)]
    fn counts(&self, ip: IpAddr, now: Instant) -> (usize, usize) {
        let key = normalize_ipv6_48(ip);
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let recorded = st.limiter.active_count(key, now);
        let pending = st.pending.get(&key).copied().unwrap_or(0);
        (recorded, pending)
    }

    #[cfg(test)]
    fn is_empty(&self) -> bool {
        let st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.limiter.entries.is_empty() && st.pending.is_empty()
    }
}

impl AuthFailReservation {
    fn record_failure(mut self, now: Instant) {
        if let Some(limiter) = self.limiter.take() {
            limiter.commit_failure(self.ip_key, now);
        }
    }

    /// Discord'a istek gitmedi: deneme aralığı tüketilmiş sayılmaz.
    fn cancel_unsent(self) {
        if let (Some(limiter), Some(previous)) = (self.limiter.as_ref(), self.probe) {
            limiter.restore_probe(self.ip_key, previous);
        }
    }

    /// Doğrulama başarılı: sıradaki oyuncu aralığı beklemez.
    fn succeed(self) {
        if let (Some(limiter), Some(_)) = (self.limiter.as_ref(), self.probe) {
            limiter.restore_probe(self.ip_key, None);
        }
    }
}

impl Drop for AuthFailReservation {
    fn drop(&mut self) {
        if let Some(limiter) = self.limiter.take() {
            limiter.release_pending(self.ip_key);
        }
    }
}

/// `join` bekleyen soket. Kimlik artan sırada verilir; `BTreeMap` sırası yaş sırasıdır.
struct PrejoinSlot {
    ip_key: IpAddr,
    since: Instant,
    /// `join` geldi, doğrulanıyor: tahliye edilmez
    joining: bool,
    evict: Arc<Notify>,
}

struct WsConnState {
    prejoin: BTreeMap<u64, PrejoinSlot>,
    next_slot: u64,
    joined_total: usize,
    joined_per_ip: HashMap<IpAddr, usize>,
}

struct WsConnLimiter {
    state: std::sync::Mutex<WsConnState>,
    max_prejoin_per_ip: usize,
    max_prejoin_global: usize,
    max_global: usize,
}

struct WsPrejoinGuard {
    limiter: Arc<WsConnLimiter>,
    ip_key: IpAddr,
    slot: u64,
    evict: Arc<Notify>,
}

struct WsJoinedGuard {
    limiter: Arc<WsConnLimiter>,
    ip_key: IpAddr,
}

impl WsConnLimiter {
    #[cfg(test)]
    fn new() -> Self {
        Self::with_limits(WS_PREJOIN_PER_IP, WS_PREJOIN_GLOBAL, WS_MAX_GLOBAL)
    }

    fn with_limits(
        max_prejoin_per_ip: usize,
        max_prejoin_global: usize,
        max_global: usize,
    ) -> Self {
        Self {
            state: std::sync::Mutex::new(WsConnState {
                prejoin: BTreeMap::new(),
                next_slot: 0,
                joined_total: 0,
                joined_per_ip: HashMap::new(),
            }),
            max_prejoin_per_ip,
            max_prejoin_global,
            max_global,
        }
    }

    fn try_acquire_prejoin(self: &Arc<Self>, ip: IpAddr) -> Option<WsPrejoinGuard> {
        self.try_acquire_prejoin_at(ip, Instant::now())
    }

    /// Kota doluysa `join` göndermeden bekleyen en eski soketi kapatıp yerini verir; boş soketler
    /// (özellikle ortak IP'de) yeni girişi tıkayamaz. Tahliye edilecek soket yoksa `None`.
    fn try_acquire_prejoin_at(self: &Arc<Self>, ip: IpAddr, now: Instant) -> Option<WsPrejoinGuard> {
        let ip_key = normalize_ipv6_48(ip);
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if st.prejoin.values().filter(|s| s.ip_key == ip_key).count() >= self.max_prejoin_per_ip {
            Self::evict_idle(&mut st, Some(ip_key), now)?;
        }
        if st.prejoin.len() >= self.max_prejoin_global
            || st.prejoin.len().saturating_add(st.joined_total) >= self.max_global
        {
            Self::evict_idle(&mut st, None, now)?;
        }
        let slot = st.next_slot;
        st.next_slot += 1;
        let evict = Arc::new(Notify::new());
        st.prejoin.insert(
            slot,
            PrejoinSlot {
                ip_key,
                since: now,
                joining: false,
                evict: Arc::clone(&evict),
            },
        );
        Some(WsPrejoinGuard {
            limiter: Arc::clone(self),
            ip_key,
            slot,
            evict,
        })
    }

    /// Boşta bekleyen en eski soketi çıkarır. `only` verilmezse en çok bekleyen soketi olan anahtardan seçer.
    fn evict_idle(st: &mut WsConnState, only: Option<IpAddr>, now: Instant) -> Option<()> {
        let mut per_ip: HashMap<IpAddr, usize> = HashMap::new();
        for s in st.prejoin.values() {
            *per_ip.entry(s.ip_key).or_insert(0) += 1;
        }
        let victim = st
            .prejoin
            .iter()
            .filter(|(_, s)| {
                !s.joining
                    && only.map_or(true, |k| s.ip_key == k)
                    && now.saturating_duration_since(s.since) >= WS_PREJOIN_EVICT_MIN_AGE
            })
            .min_by_key(|(&id, s)| (std::cmp::Reverse(per_ip[&s.ip_key]), id))
            .map(|(&id, _)| id)?;
        let slot = st.prejoin.remove(&victim)?;
        slot.evict.notify_one();
        Some(())
    }

    /// `join` geldi: soket artık tahliye edilemez. Yeri bu arada alındıysa `false`.
    fn mark_joining(&self, slot: u64) -> bool {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        match st.prejoin.get_mut(&slot) {
            Some(s) => {
                s.joining = true;
                true
            }
            None => false,
        }
    }

    fn promote_prejoin(&self, slot: u64, ip_key: IpAddr) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.prejoin.remove(&slot);
        st.joined_total += 1;
        *st.joined_per_ip.entry(ip_key).or_insert(0) += 1;
    }

    fn release_prejoin(&self, slot: u64) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.prejoin.remove(&slot);
    }

    fn release_joined(&self, ip_key: IpAddr) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.joined_total = st.joined_total.saturating_sub(1);
        if let Some(count) = st.joined_per_ip.get_mut(&ip_key) {
            if *count <= 1 {
                st.joined_per_ip.remove(&ip_key);
            } else {
                *count -= 1;
            }
        }
    }

    /// Bağlı (join sonrası) oyuncular için (farklı normalize IP anahtarı sayısı, bağlı oyuncu sayısı).
    fn joined_ip_diversity(&self) -> (usize, usize) {
        let st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        (st.joined_per_ip.len(), st.joined_total)
    }

    #[cfg(test)]
    fn prejoin_counts(&self, ip: IpAddr) -> (usize, usize) {
        let ip_key = normalize_ipv6_48(ip);
        let st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        (
            st.prejoin.len(),
            st.prejoin.values().filter(|s| s.ip_key == ip_key).count(),
        )
    }
}

impl WsPrejoinGuard {
    fn promote_to_joined(self) -> WsJoinedGuard {
        // Yuva burada silinir; ardından çalışan `Drop` etkisiz kalır
        self.limiter.promote_prejoin(self.slot, self.ip_key);
        WsJoinedGuard {
            limiter: Arc::clone(&self.limiter),
            ip_key: self.ip_key,
        }
    }
}

impl Drop for WsPrejoinGuard {
    fn drop(&mut self) {
        self.limiter.release_prejoin(self.slot);
    }
}

impl Drop for WsJoinedGuard {
    fn drop(&mut self) {
        self.limiter.release_joined(self.ip_key);
    }
}

fn format_ip_diversity_log(distinct_keys: usize, joined_players: usize) -> String {
    format!("ip_cesitliligi: {distinct_keys} farkli anahtar / {joined_players} oyuncu")
}

fn ip_diversity_log_line(distinct_keys: usize, joined_players: usize) -> Option<String> {
    if joined_players == 0 {
        return None;
    }
    Some(format_ip_diversity_log(distinct_keys, joined_players))
}

fn parse_usize_env_value(key: &str, raw: Option<&str>, default: usize, allow_zero: bool) -> usize {
    let Some(val) = raw else {
        return default;
    };
    let trimmed = val.trim();
    if trimmed.is_empty() {
        return default;
    }
    match trimmed.parse::<usize>() {
        Ok(n) if allow_zero || n > 0 => n,
        _ => {
            eprintln!(
                "UYARI: {key} değeri geçersiz ({trimmed:?}); varsayılan ({default}) kullanılacak."
            );
            default
        }
    }
}

fn read_usize_env(key: &str, default: usize, allow_zero: bool) -> usize {
    let raw = std::env::var(key).ok();
    parse_usize_env_value(key, raw.as_deref(), default, allow_zero)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ServerLimits {
    ip_rate_limit: usize,
    auth_fail_limit: usize,
    ws_prejoin_per_ip: usize,
    ws_prejoin_global: usize,
    ws_max_global: usize,
}

impl Default for ServerLimits {
    fn default() -> Self {
        Self {
            ip_rate_limit: IP_RATE_LIMIT,
            auth_fail_limit: AUTH_FAIL_LIMIT,
            ws_prejoin_per_ip: WS_PREJOIN_PER_IP,
            ws_prejoin_global: WS_PREJOIN_GLOBAL,
            ws_max_global: WS_MAX_GLOBAL,
        }
    }
}

impl ServerLimits {
    fn from_env() -> Self {
        let limits = Self {
            ip_rate_limit: read_usize_env(IP_RATE_LIMIT_ENV, IP_RATE_LIMIT, true),
            auth_fail_limit: read_usize_env(AUTH_FAIL_LIMIT_ENV, AUTH_FAIL_LIMIT, true),
            ws_prejoin_per_ip: read_usize_env(WS_PREJOIN_PER_IP_ENV, WS_PREJOIN_PER_IP, false),
            ws_prejoin_global: read_usize_env(WS_PREJOIN_GLOBAL_ENV, WS_PREJOIN_GLOBAL, false),
            ws_max_global: read_usize_env(WS_MAX_GLOBAL_ENV, WS_MAX_GLOBAL, false),
        };
        if let Some(warning) = limits.consistency_warning() {
            eprintln!("{warning}");
        }
        limits
    }

    fn consistency_warning(&self) -> Option<String> {
        if self.ws_max_global < self.ws_prejoin_global {
            Some(format!(
                "UYARI: {WS_MAX_GLOBAL_ENV} ({}) değeri {WS_PREJOIN_GLOBAL_ENV} ({}) değerinden küçük; toplam bağlantı tavanı pre-join sınırını kısıtlayacak.",
                self.ws_max_global, self.ws_prejoin_global
            ))
        } else {
            None
        }
    }
}

fn parse_client_ip_header(raw: &str) -> Option<HeaderName> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    HeaderName::from_bytes(trimmed.as_bytes()).ok()
}

fn client_ip_header_from_env() -> Option<HeaderName> {
    let val = std::env::var(CLIENT_IP_HEADER_ENV).ok()?;
    parse_client_ip_header(&val)
}

fn parse_web_mode(raw: &str) -> bool {
    // Kapanma yönünde güvenli: yalnız boş, "1" veya "on" web modunu açar; diğer her değer kapatır
    let normalized = raw.trim();
    normalized.is_empty() || normalized == "1" || normalized.eq_ignore_ascii_case("on")
}

fn web_mode_from_env() -> bool {
    match std::env::var(WEB_MODE_ENV) {
        Ok(val) => parse_web_mode(&val),
        Err(_) => true,
    }
}

fn extract_client_ip(
    headers: &HeaderMap,
    peer_addr: SocketAddr,
    client_ip_header: Option<&HeaderName>,
) -> Option<IpAddr> {
    let Some(header_name) = client_ip_header else {
        return Some(peer_addr.ip());
    };
    let raw = headers
        .get_all(header_name)
        .iter()
        .last()
        .and_then(|v| v.to_str().ok())?;
    let candidate = if header_name.as_str() == "x-forwarded-for" {
        raw.rsplit(',').next()?
    } else {
        raw
    };
    candidate.trim().parse::<IpAddr>().ok()
}

#[derive(Default)]
struct ParticipantCheckEntry {
    last_check_at: Option<Instant>,
    in_flight: bool,
    pending: bool,
    auto_pending: bool,
    auto_is_error_retry: bool,
    trailing_scheduled: bool,
}

#[derive(Clone)]
struct AppState {
    rooms: Arc<Mutex<RoomStore>>,
    discord: Option<Arc<DiscordClient>>,
    ip_limiter: Arc<Mutex<IpRateLimiter>>,
    ip_success_limiter: Arc<Mutex<IpRateLimiter>>,
    token_bad_body_limiter: Arc<Mutex<IpRateLimiter>>,
    auth_fail_limiter: Arc<AuthFailLimiter>,
    ws_conn_limiter: Arc<WsConnLimiter>,
    participant_checks: Arc<Mutex<HashMap<String, ParticipantCheckEntry>>>,
    participant_check_interval: Duration,
    participant_missing_confirm: Duration,
    client_ip_header: Option<HeaderName>,
    token_body_timeout: Duration,
    client_ping_min_interval: Duration,
    web_mode: bool,
}

impl AppState {
    #[cfg(test)]
    fn new(rooms: Arc<Mutex<RoomStore>>, discord: Option<Arc<DiscordClient>>) -> Self {
        Self::with_limits(rooms, discord, ServerLimits::default())
    }

    fn with_limits(
        rooms: Arc<Mutex<RoomStore>>,
        discord: Option<Arc<DiscordClient>>,
        limits: ServerLimits,
    ) -> Self {
        Self {
            rooms,
            discord,
            ip_limiter: Arc::new(Mutex::new(IpRateLimiter::with_limits(
                limits.ip_rate_limit,
                IP_RATE_MAX_ENTRIES,
            ))),
            ip_success_limiter: Arc::new(Mutex::new(IpRateLimiter::with_limits(
                limits.ip_rate_limit.saturating_mul(IP_SUCCESS_FACTOR),
                IP_RATE_MAX_ENTRIES,
            ))),
            token_bad_body_limiter: Arc::new(Mutex::new(IpRateLimiter::with_limits(
                TOKEN_BAD_BODY_LIMIT,
                IP_RATE_MAX_ENTRIES,
            ))),
            auth_fail_limiter: Arc::new(AuthFailLimiter::new(limits.auth_fail_limit)),
            ws_conn_limiter: Arc::new(WsConnLimiter::with_limits(
                limits.ws_prejoin_per_ip,
                limits.ws_prejoin_global,
                limits.ws_max_global,
            )),
            participant_checks: Arc::new(Mutex::new(HashMap::new())),
            participant_check_interval: PARTICIPANT_CHECK_INTERVAL,
            participant_missing_confirm: PARTICIPANT_MISSING_CONFIRM,
            client_ip_header: None,
            token_body_timeout: TOKEN_BODY_TIMEOUT,
            client_ping_min_interval: CLIENT_PING_MIN_INTERVAL,
            web_mode: true,
        }
    }

    /// Discord'a gidecek, henüz tanınmayan istek için IP sınırlarını uygular ve yer ayırır.
    async fn reserve_discord_call(&self, ip: IpAddr, now: Instant) -> Option<AuthFailReservation> {
        if self.ip_success_limiter.lock().await.is_limited(ip, now) {
            return None;
        }
        let reservation = self.auth_fail_limiter.try_reserve(ip, now)?;
        if !self.ip_limiter.lock().await.check_and_record(ip, now) {
            reservation.cancel_unsent();
            return None;
        }
        Some(reservation)
    }

    /// Başarılı doğrulama IP sınırını tüketmez; ayrı ve daha geniş başarı tavanına yazılır.
    async fn record_discord_success(&self, ip: IpAddr, now: Instant) {
        self.ip_limiter.lock().await.refund(ip);
        let _ = self.ip_success_limiter.lock().await.check_and_record(ip, now);
    }

    /// Bozuk gövde/kod Discord'a gitmez ve ortak IP kotasını yemez; yalnız kendi sınırına yazılır.
    async fn bad_token_request(&self, ip: IpAddr, status: StatusCode) -> axum::response::Response {
        if self
            .token_bad_body_limiter
            .lock()
            .await
            .check_and_record(ip, Instant::now())
        {
            status.into_response()
        } else {
            StatusCode::TOO_MANY_REQUESTS.into_response()
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum JoinRoomError {
    UserRoomLimit,
    ServerRoomLimit,
    RoomFull,
}

#[derive(Deserialize)]
struct TokenReq {
    code: String,
}

#[derive(Serialize)]
struct TokenRes {
    access_token: String,
}

#[tokio::main]
async fn main() {
    let discord = DiscordConfig::from_env().map(|cfg| Arc::new(DiscordClient::new(cfg)));
    if discord.is_some() {
        println!("Discord Activity modu etkin.");
    } else {
        println!("Discord Activity modu kapalı (env eksik); yalnız web modu etkin.");
    }

    let web_mode = web_mode_from_env();
    let dev_dagitim = dev_dagitim::from_env(web_mode, discord.is_some());
    if dev_dagitim {
        eprintln!("DEV DAĞITIM AÇIK - yalnız yerel test");
    }

    let dev_admin = dev_dagitim::dev_admin_from_env(web_mode, discord.is_some());
    if dev_admin {
        eprintln!("UYARI: KAHVEHANE_DEV_ADMIN AÇIK - web modundaki herkes admin; yalnız yerel test, prod'da kullanma");
    }

    let admin_discord_ids = if discord.is_some() {
        admin_discord_ids_from_env()
    } else {
        HashSet::new()
    };

    let rooms = Arc::new(Mutex::new(RoomStore::with_timing_dev_and_admins(
        OkeyTiming::from_env(),
        dev_dagitim,
        admin_discord_ids,
    )));
    if dev_admin {
        let web_world = rooms.lock().await.rooms.get(WEB_ROOM_KEY).cloned();
        if let Some(w) = web_world {
            w.lock().await.set_dev_admin(true);
        }
    }
    let limits = ServerLimits::from_env();
    let mut state = AppState::with_limits(Arc::clone(&rooms), discord, limits);
    state.client_ip_header = client_ip_header_from_env();
    state.web_mode = web_mode;

    // 25 Hz durum yayını, away süre aşımı, boş Discord odalarını ve IP hız sınırlarını temizleme görevi
    let tick_rooms = Arc::clone(&rooms);
    let tick_discord = state.discord.clone();
    let tick_ip_limiter = Arc::clone(&state.ip_limiter);
    let tick_ip_success_limiter = Arc::clone(&state.ip_success_limiter);
    let tick_bad_body_limiter = Arc::clone(&state.token_bad_body_limiter);
    let tick_auth_fail_limiter = Arc::clone(&state.auth_fail_limiter);
    let tick_participant_checks = Arc::clone(&state.participant_checks);
    let tick_participant_interval = state.participant_check_interval;
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(TICK_MS));
        ticker.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let mut prune_ticks: u32 = 0;
        loop {
            ticker.tick().await;
            let now = Instant::now();
            let deliveries = tick_all_rooms(&tick_rooms, now, DISCORD_ROOM_IDLE_TTL).await;
            for d in deliveries {
                deliver(d);
            }
            prune_ticks = prune_ticks.wrapping_add(1);
            if prune_ticks % 25 == 0 {
                tick_ip_limiter.lock().await.prune_expired(now);
                tick_ip_success_limiter.lock().await.prune_expired(now);
                tick_bad_body_limiter.lock().await.prune_expired(now);
                tick_auth_fail_limiter.prune_expired(now);
                if let Some(discord) = tick_discord.as_ref() {
                    discord.prune_user_verify_limiter(now);
                }
                {
                    let mut checks = tick_participant_checks.lock().await;
                    prune_participant_checks(&mut checks, now, tick_participant_interval);
                }
            }
        }
    });

    // Teşhis (gizlilik dostu): her 10 dakikada bir bağlı oyuncuların IP anahtarı çeşitliliğini yaz
    let diag_ws_limiter = Arc::clone(&state.ws_conn_limiter);
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(IP_DIVERSITY_LOG_INTERVAL);
        interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
        interval.tick().await;
        loop {
            interval.tick().await;
            let (distinct_keys, joined_players) = diag_ws_limiter.joined_ip_diversity();
            if let Some(line) = ip_diversity_log_line(distinct_keys, joined_players) {
                println!("{line}");
            }
        }
    });

    let app = build_router(state);

    // Varsayılan yalnız yerel; konteynerde KAHVEHANE_ADDR=0.0.0.0:3001 verilir.
    let addr = std::env::var("KAHVEHANE_ADDR").unwrap_or_else(|_| LISTEN_ADDR.to_string());
    let listener = match TcpListener::bind(addr.as_str()).await {
        Ok(l) => l,
        Err(err) => {
            eprintln!("Sunucu {addr} adresine bağlanamadı: {err}");
            return;
        }
    };

    println!("Kahvehane sunucusu ws://{addr} üzerinde hazır.");

    if let Err(err) = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    {
        eprintln!("Sunucu hatası: {err}");
    }
}

fn build_router(state: AppState) -> Router {
    // Hem kök yolu (/) hem Vite proxy yolu (/ws) ve Discord token ucu (/api/token) desteklenir
    Router::new()
        .route("/", get(ws_handler))
        .route("/ws", get(ws_handler))
        .route("/api/token", post(token_handler))
        .with_state(state)
}

async fn tick_all_rooms(
    rooms: &Arc<Mutex<RoomStore>>,
    now: Instant,
    discord_idle_ttl: Duration,
) -> Vec<Delivery> {
    let snapshot: Vec<(String, Arc<Mutex<World>>)> = {
        let store = rooms.lock().await;
        store
            .rooms
            .iter()
            .map(|(k, v)| (k.clone(), Arc::clone(v)))
            .collect()
    };

    let mut all_deliveries = Vec::new();
    let mut discord_empty_statuses: Vec<(String, bool)> = Vec::new();

    for (key, world_arc) in &snapshot {
        let (deliveries, is_empty) = {
            let mut world = world_arc.lock().await;
            let mut out = world.bot_tick(now);
            out.extend(world.tick_okey(now));
            out.extend(world.tick_blackjack(now));
            out.extend(world.tick_tavla(now));
            out.extend(world.expire_disconnected(now));
            out.extend(world.build_state_deliveries());
            (out, world.is_empty())
        };
        all_deliveries.extend(deliveries);
        if key != WEB_ROOM_KEY {
            discord_empty_statuses.push((key.clone(), is_empty));
        }
    }

    // Snapshot klonlarını bırak ki Arc::strong_count yalnızca RoomStore + etkin bağlantıları yansıtsın
    drop(snapshot);

    if !discord_empty_statuses.is_empty() {
        let mut store = rooms.lock().await;
        for (key, was_empty) in discord_empty_statuses {
            if !was_empty {
                store.empty_since.remove(&key);
                continue;
            }
            let since = *store.empty_since.entry(key.clone()).or_insert(now);
            if now.saturating_duration_since(since) >= discord_idle_ttl {
                let should_remove = if let Some(world_arc) = store.rooms.get(&key) {
                    if Arc::strong_count(world_arc) == 1 {
                        let world = world_arc.lock().await;
                        world.is_empty()
                    } else {
                        false
                    }
                } else {
                    false
                };
                if should_remove {
                    store.rooms.remove(&key);
                    store.empty_since.remove(&key);
                }
            }
        }
    }

    all_deliveries
}

async fn token_handler(
    State(state): State<AppState>,
    ConnectInfo(peer_addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Body,
) -> impl IntoResponse {
    let Some(discord) = state.discord.as_ref() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let Some(client_ip) = extract_client_ip(&headers, peer_addr, state.client_ip_header.as_ref())
    else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let now = Instant::now();
    if state.ip_limiter.lock().await.is_limited(client_ip, now)
        || state.ip_success_limiter.lock().await.is_limited(client_ip, now)
        || state.auth_fail_limiter.is_limited(client_ip, now)
    {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }
    let bytes = match tokio::time::timeout(
        state.token_body_timeout,
        to_bytes(body, TOKEN_MAX_BODY_BYTES),
    )
    .await
    {
        Ok(Ok(bytes)) if !bytes.is_empty() => bytes,
        Ok(_) => return state.bad_token_request(client_ip, StatusCode::BAD_REQUEST).await,
        Err(_) => {
            return state
                .bad_token_request(client_ip, StatusCode::REQUEST_TIMEOUT)
                .await
        }
    };
    let req = match serde_json::from_slice::<TokenReq>(&bytes) {
        Ok(req) if discord::validate_code(&req.code) => req,
        _ => return state.bad_token_request(client_ip, StatusCode::BAD_REQUEST).await,
    };
    let Some(auth_reservation) = state.reserve_discord_call(client_ip, Instant::now()).await else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    match discord.exchange_code(&req.code).await {
        Ok(access_token) => {
            auth_reservation.succeed();
            state.auth_fail_limiter.forgive_one(client_ip, Instant::now());
            state.record_discord_success(client_ip, Instant::now()).await;
            (StatusCode::OK, Json(TokenRes { access_token })).into_response()
        }
        Err(DiscordError::InvalidInput) => StatusCode::BAD_REQUEST.into_response(),
        Err(DiscordError::Busy) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
        Err(DiscordError::Unauthorized) => {
            auth_reservation.record_failure(Instant::now());
            StatusCode::BAD_GATEWAY.into_response()
        }
        Err(err @ (DiscordError::UnauthorizedCached | DiscordError::BusyLocal)) => {
            auth_reservation.cancel_unsent();
            state.ip_limiter.lock().await.refund(client_ip);
            if err == DiscordError::BusyLocal {
                StatusCode::SERVICE_UNAVAILABLE.into_response()
            } else {
                StatusCode::BAD_GATEWAY.into_response()
            }
        }
        Err(_) => StatusCode::BAD_GATEWAY.into_response(),
    }
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    ConnectInfo(peer_addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let Some(client_ip) = extract_client_ip(&headers, peer_addr, state.client_ip_header.as_ref())
    else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let Some(prejoin_guard) = state.ws_conn_limiter.try_acquire_prejoin(client_ip) else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    // Aşırı büyük paketlere karşı koruma; >1 KB mesajlar aşağıda sessizce yok sayılır
    ws.max_message_size(MAX_PAYLOAD_BYTES)
        .max_frame_size(MAX_PAYLOAD_BYTES)
        .on_upgrade(move |socket| handle_socket(socket, state, client_ip, prejoin_guard))
        .into_response()
}

#[allow(clippy::too_many_arguments)]
async fn join_room(
    rooms: &Arc<Mutex<RoomStore>>,
    target_room_key: &str,
    join_name: Option<&str>,
    resume: Option<&str>,
    discord_id: Option<&str>,
    avatar: Option<&str>,
    tx: mpsc::Sender<String>,
    kick_tx: oneshot::Sender<()>,
    now: Instant,
) -> Result<(Arc<Mutex<World>>, u64, String, Vec<Delivery>), JoinRoomError> {
    if let Some(did) = discord_id {
        let mut store = rooms.lock().await;
        let mut other_discord_rooms = 0usize;
        for (key, world_arc) in &store.rooms {
            if key == WEB_ROOM_KEY || key == target_room_key {
                continue;
            }
            let world = world_arc.lock().await;
            if world.has_discord_player(did) {
                other_discord_rooms += 1;
                if other_discord_rooms >= MAX_DISCORD_ROOMS_PER_USER {
                    return Err(JoinRoomError::UserRoomLimit);
                }
            }
        }

        let world_arc = store
            .get_or_create_room(target_room_key)
            .ok_or(JoinRoomError::ServerRoomLimit)?;
        let mut world = world_arc.lock().await;
        let cid = world.next_conn_id();
        let (assigned_id, deliveries) = world
            .handle_join(
                cid,
                join_name,
                resume,
                Some(did),
                avatar,
                tx,
                kick_tx,
                now,
            )
            .ok_or(JoinRoomError::RoomFull)?;
        drop(world);
        drop(store);
        return Ok((world_arc, cid, assigned_id, deliveries));
    }

    let world_arc = {
        let mut store = rooms.lock().await;
        store
            .get_or_create_room(target_room_key)
            .ok_or(JoinRoomError::ServerRoomLimit)?
    };
    let mut world = world_arc.lock().await;
    let cid = world.next_conn_id();
    let (assigned_id, deliveries) = world
        .handle_join(cid, join_name, resume, None, avatar, tx, kick_tx, now)
        .ok_or(JoinRoomError::RoomFull)?;
    drop(world);
    Ok((world_arc, cid, assigned_id, deliveries))
}

/// Discord jetonunu ve instance üyeliğini doğrular. `Err(true)`: kalıcı ret, `Err(false)`: geçici.
/// Tanınan jeton başarısızlık kilidine takılmaz; kendi sınırına ve IP'nin başarı tavanına yazılır
/// (çok jeton biriktiren tek IP küresel kovayı boşaltamaz; kalan risk: aynı IP'de yaklaşık 6 geçerli
/// jetonu olan biri başarı tavanını doldurup o IP'yi en çok 60 sn'lik pencerelerle bekletebilir).
/// Tanınmayan için önce yer ayrılır.
async fn verify_discord_join(
    state: &AppState,
    client: &DiscordClient,
    client_ip: IpAddr,
    token: &str,
    instance_id: &str,
) -> Result<DiscordUser, bool> {
    if !discord::validate_access_token(token) {
        return Err(true);
    }
    let now = Instant::now();
    let reservation = match client.use_known_token(token, now) {
        KnownTokenUse::Exhausted => return Err(false),
        KnownTokenUse::Allowed => {
            if !state
                .ip_success_limiter
                .lock()
                .await
                .check_and_record(client_ip, now)
            {
                return Err(false);
            }
            None
        }
        KnownTokenUse::Unknown => {
            Some(state.reserve_discord_call(client_ip, now).await.ok_or(false)?)
        }
    };
    let user = match client.fetch_me(token).await {
        Ok(user) => {
            if let Some(reservation) = reservation {
                reservation.succeed();
                state.record_discord_success(client_ip, Instant::now()).await;
            }
            user
        }
        Err(DiscordError::Unauthorized) => {
            if let Some(reservation) = reservation {
                reservation.record_failure(Instant::now());
            }
            return Err(true);
        }
        Err(err @ (DiscordError::UnauthorizedCached | DiscordError::BusyLocal)) => {
            // Discord'a istek gitmedi: hangi sayaca yazıldıysa oradan geri alınır
            if let Some(reservation) = reservation {
                reservation.cancel_unsent();
                state.ip_limiter.lock().await.refund(client_ip);
            } else {
                state.ip_success_limiter.lock().await.refund(client_ip);
            }
            return Err(err == DiscordError::UnauthorizedCached);
        }
        Err(DiscordError::InvalidInput) => return Err(true),
        Err(_) => return Err(false),
    };
    match client.verify_instance_detailed(instance_id, &user.id).await {
        Ok(VerifyInstanceOutcome::Verified) => Ok(user),
        _ => Err(false),
    }
}

async fn handle_socket(
    socket: WebSocket,
    state: AppState,
    client_ip: IpAddr,
    prejoin_guard: WsPrejoinGuard,
) {
    let evict = Arc::clone(&prejoin_guard.evict);
    let mut prejoin_guard = Some(prejoin_guard);
    let mut joined_guard: Option<WsJoinedGuard> = None;
    let (mut ws_sender, mut ws_receiver) = socket.split();
    let (tx, mut rx) = mpsc::channel::<String>(CLIENT_CHANNEL_CAP);

    // İstemciye giden mesajları sırayla yaz ve 15 sn'de bir WebSocket Ping gönder
    let mut writer_task = tokio::spawn(async move {
        let mut ping_interval = tokio::time::interval(PING_INTERVAL);
        ping_interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
        ping_interval.tick().await;
        loop {
            tokio::select! {
                biased;
                maybe_text = rx.recv() => {
                    let Some(text) = maybe_text else {
                        let _ = ws_sender.send(Message::Close(None)).await;
                        break;
                    };
                    if ws_sender.send(Message::Text(text.into())).await.is_err() {
                        break;
                    }
                }
                _ = ping_interval.tick() => {
                    if ws_sender.send(Message::Ping(Default::default())).await.is_err() {
                        break;
                    }
                }
            }
        }
    });

    let (kick_tx, mut kick_rx) = oneshot::channel::<()>();
    let mut pending_kick_tx = Some(kick_tx);

    let mut room_world: Option<Arc<Mutex<World>>> = None;
    let mut room_key: Option<String> = None;
    let mut conn_id: u64 = 0;
    let mut player_id: Option<String> = None;
    let mut flush_writer = false;
    let mut msg_times: VecDeque<Instant> = VecDeque::with_capacity(MAX_MSG_PER_SEC);
    let mut last_client_ping_at: Option<Instant> = None;
    // Bağlantıdan sonra 5 sn içinde join gelmezse soket kapatılır
    let join_deadline = tokio::time::Instant::now() + JOIN_TIMEOUT;
    // 30 sn boyunca hiç mesaj gelmezse okuma zaman aşımıyla kapatılır
    let mut last_activity = tokio::time::Instant::now();

    loop {
        let read_deadline = last_activity + READ_TIMEOUT;
        let deadline = if player_id.is_none() && join_deadline < read_deadline {
            join_deadline
        } else {
            read_deadline
        };

        let next_msg = tokio::select! {
            biased;
            // Ön giriş kotası doldu ve bu soket hâlâ `join` göndermedi: yerini yeni bağlantıya bırakır
            _ = evict.notified(), if prejoin_guard.is_some() => break,
            res = &mut kick_rx => {
                flush_writer = res.is_ok();
                break;
            }
            _ = tx.closed() => break,
            _ = tokio::time::sleep_until(deadline) => break,
            msg = ws_receiver.next() => msg,
        };

        let Some(Ok(msg)) = next_msg else {
            break;
        };

        if matches!(msg, Message::Close(_)) {
            break;
        }

        // Hız sınırlayıcı: her frame (text, binary, oversize) önce sayaca girer
        let now = Instant::now();
        while let Some(&front) = msg_times.front() {
            if now.duration_since(front) >= Duration::from_secs(1) {
                msg_times.pop_front();
            } else {
                break;
            }
        }
        let rate_limited = msg_times.len() >= MAX_MSG_PER_SEC;
        if !rate_limited {
            msg_times.push_back(now);
        }

        match msg {
            Message::Binary(_) => {
                // Binary frame kabul edilmez; soket kapatılır
                break;
            }
            Message::Text(text) => {
                if rate_limited || text.len() > MAX_MSG_BYTES {
                    continue;
                }
                last_activity = tokio::time::Instant::now();

                let Some(parsed) = parse_client_msg(&text, SEAT_COUNT, TABLE_COUNT) else {
                    continue;
                };

                match parsed {
                    ClientMsg::Join {
                        name,
                        resume,
                        mode,
                        access_token,
                        instance_id,
                    } => {
                        if player_id.is_some() {
                            continue;
                        }
                        let Some(kick_tx) = pending_kick_tx.take() else {
                            break;
                        };
                        if !prejoin_guard
                            .as_ref()
                            .is_some_and(|g| g.limiter.mark_joining(g.slot))
                        {
                            break;
                        }

                        let (target_room_key, join_name, discord_id, avatar) =
                            match mode.as_deref() {
                                Some("discord") => {
                                    let verified = match (
                                        state.discord.as_ref(),
                                        access_token.as_deref(),
                                        instance_id.as_deref(),
                                    ) {
                                        (Some(client), Some(tok), Some(inst))
                                            if discord::validate_instance_id(inst) =>
                                        {
                                            verify_discord_join(&state, client, client_ip, tok, inst)
                                                .await
                                                .map(|user| (inst.to_owned(), user))
                                        }
                                        _ => Err(false),
                                    };

                                    let (inst, user) = match verified {
                                        Ok(pair) => pair,
                                        Err(kalici) => {
                                            if let Ok(err_raw) =
                                                serde_json::to_string(&JoinHataMsg {
                                                    t: "join_hata",
                                                    mesaj: JOIN_ERR_DISCORD,
                                                    kalici,
                                                })
                                            {
                                                let _ = tx.try_send(err_raw);
                                            }
                                            flush_writer = true;
                                            break;
                                        }
                                    };

                                    (
                                        format!("d:{inst}"),
                                        Some(user.display_name),
                                        Some(user.id),
                                        user.avatar,
                                    )
                                }
                                None | Some("web") => {
                                    if !state.web_mode {
                                        if let Ok(err_raw) = serde_json::to_string(&JoinHataMsg {
                                            t: "join_hata",
                                            mesaj: JOIN_ERR_WEB_DISABLED,
                                            kalici: true,
                                        }) {
                                            let _ = tx.try_send(err_raw);
                                        }
                                        flush_writer = true;
                                        break;
                                    }
                                    (WEB_ROOM_KEY.to_owned(), name, None, None)
                                }
                                Some(_) => break,
                            };

                        let join_now = Instant::now();
                        last_activity = tokio::time::Instant::now();
                        let (world_arc, cid, assigned_id, deliveries) = match join_room(
                            &state.rooms,
                            &target_room_key,
                            join_name.as_deref(),
                            resume.as_deref(),
                            discord_id.as_deref(),
                            avatar.as_deref(),
                            tx.clone(),
                            kick_tx,
                            join_now,
                        )
                        .await
                        {
                            Ok(joined) => joined,
                            Err(JoinRoomError::UserRoomLimit | JoinRoomError::ServerRoomLimit) => {
                                if discord_id.is_some() {
                                    if let Ok(err_raw) = serde_json::to_string(&JoinHataMsg {
                                        t: "join_hata",
                                        mesaj: JOIN_ERR_DISCORD,
                                        kalici: false,
                                    }) {
                                        let _ = tx.try_send(err_raw);
                                    }
                                    flush_writer = true;
                                }
                                break;
                            }
                            Err(JoinRoomError::RoomFull) => {
                                // Oda dolu (en fazla 64 oyuncu); join reddedilip soket kapatılır.
                                // İstemci normal kopma sanıp sonsuz yeniden bağlanmasın diye join_hata gönder.
                                if let Ok(err_raw) = serde_json::to_string(&JoinHataMsg {
                                    t: "join_hata",
                                    mesaj: "Oda dolu.",
                                    kalici: true,
                                }) {
                                    let _ = tx.try_send(err_raw);
                                }
                                flush_writer = true;
                                break;
                            }
                        };
                        if let Some(pg) = prejoin_guard.take() {
                            joined_guard = Some(pg.promote_to_joined());
                        }
                        conn_id = cid;
                        room_world = Some(world_arc);
                        room_key = Some(target_room_key);
                        player_id = Some(assigned_id);
                        for d in deliveries {
                            deliver(d);
                        }
                    }
                    ClientMsg::Ping { id } => {
                        if player_id.is_none() {
                            continue;
                        }
                        let allowed = last_client_ping_at.map_or(true, |prev| {
                            now.saturating_duration_since(prev) >= state.client_ping_min_interval
                        });
                        if allowed {
                            last_client_ping_at = Some(now);
                            if let Ok(raw) = serde_json::to_string(&PongMsg { t: "pong", id }) {
                                let _ = tx.try_send(raw);
                            }
                        }
                    }
                    other => {
                        let (Some(world_arc), Some(pid)) =
                            (room_world.as_ref(), player_id.as_deref())
                        else {
                            continue;
                        };
                        let (still_active, trigger_check, deliveries) = {
                            let mut world = world_arc.lock().await;
                            if !world.is_current_conn(pid, conn_id) {
                                (false, false, Vec::new())
                            } else {
                                match other {
                                    ClientMsg::Join { .. } | ClientMsg::Ping { .. } => {
                                        unreachable!()
                                    }
                                    ClientMsg::Move { x, z, ry, anim } => {
                                        world.handle_move(pid, x, z, ry, anim, now);
                                        (true, false, Vec::new())
                                    }
                                    ClientMsg::Punch { target } => (
                                        true,
                                        false,
                                        world.handle_punch(pid, &target, now).into_iter().collect(),
                                    ),
                                    ClientMsg::Tea { target } => (
                                        true,
                                        false,
                                        world
                                            .handle_ikram(pid, &target, "cay", now)
                                            .into_iter()
                                            .collect(),
                                    ),
                                    ClientMsg::Ikram { hedef, tur } => (
                                        true,
                                        false,
                                        world
                                            .handle_ikram(pid, &hedef, tur, now)
                                            .into_iter()
                                            .collect(),
                                    ),
                                    ClientMsg::Sit { masa, seat } => (
                                        true,
                                        false,
                                        world.handle_sit_deliveries_at(pid, masa, seat, now),
                                    ),
                                    ClientMsg::SitSalon { salon } => (
                                        true,
                                        false,
                                        world.handle_sit_salon_deliveries(pid, salon),
                                    ),
                                    ClientMsg::YanciOtur { masa, koltuk } => (
                                        true,
                                        false,
                                        world.handle_yanci_otur(pid, masa, koltuk, now),
                                    ),
                                    ClientMsg::YanciKaldir => (
                                        true,
                                        false,
                                        world.handle_yanci_kaldir(pid, now),
                                    ),
                                    ClientMsg::TasCevir { masa, tas, kapali } => (
                                        true,
                                        false,
                                        world.handle_tas_cevir(pid, masa, tas, kapali, now),
                                    ),
                                    ClientMsg::IstakaDizilim { masa, yuvalar } => (
                                        true,
                                        false,
                                        world.handle_istaka_dizilim(pid, masa, yuvalar, now),
                                    ),
                                    ClientMsg::Stand => (true, false, world.handle_stand(pid, now)),
                                    ClientMsg::OkeyStart { masa, takimli } => (
                                        true,
                                        false,
                                        world.handle_okey_start(pid, masa, takimli, now),
                                    ),
                                    ClientMsg::OkeySync { masa } => {
                                        (true, false, world.handle_okey_sync(pid, masa, now))
                                    }
                                    ClientMsg::OkeyHazir { masa } => {
                                        (true, false, world.handle_okey_hazir(pid, masa, now))
                                    }
                                    ClientMsg::Okey { hamle } => {
                                        (true, false, world.handle_okey_hamle(pid, hamle, now))
                                    }
                                    ClientMsg::OkeyInvalid => {
                                        let masa = world.player_table(pid).unwrap_or(0);
                                        (
                                            true,
                                            false,
                                            world
                                                .make_okey_error(
                                                    pid,
                                                    masa,
                                                    "Geçersiz hamle biçimi.",
                                                )
                                                .into_iter()
                                                .collect(),
                                        )
                                    }
                                    ClientMsg::KatilimciDegisti => {
                                        (true, world.has_active_game(), Vec::new())
                                    }
                                    ClientMsg::AdminKaldir { hedef } => (
                                        true,
                                        false,
                                        world.handle_admin_kaldir(pid, &hedef, now),
                                    ),
                                    ClientMsg::AdminEngelle {
                                        hedef_discord_id,
                                        engelle,
                                    } => (
                                        true,
                                        false,
                                        world.handle_admin_engelle(pid, &hedef_discord_id, engelle),
                                    ),
                                    ClientMsg::AdminOturt {
                                        masa,
                                        koltuk,
                                        hedef,
                                    } => (
                                        true,
                                        false,
                                        world.handle_admin_oturt(pid, masa, koltuk, &hedef, now),
                                    ),
                                    ClientMsg::AdminBoz { masa } => (
                                        true,
                                        false,
                                        world.handle_admin_boz(pid, masa, now),
                                    ),
                                    ClientMsg::AdminBotEkle { masa, adet } => (
                                        true,
                                        false,
                                        world.handle_admin_bot_ekle(pid, masa, adet, now),
                                    ),
                                    ClientMsg::AdminBotKaldir { masa } => (
                                        true,
                                        false,
                                        world.handle_admin_bot_kaldir(pid, masa, now),
                                    ),
                                    ClientMsg::BjOtur { koltuk } => (
                                        true,
                                        false,
                                        world.handle_bj_otur(pid, koltuk, now),
                                    ),
                                    ClientMsg::BjKalk => (
                                        true,
                                        false,
                                        world.handle_bj_kalk(pid, now),
                                    ),
                                    ClientMsg::BjBahis { miktar } => (
                                        true,
                                        false,
                                        world.handle_bj_bahis(pid, miktar, now),
                                    ),
                                    ClientMsg::BjHamle { hamle, beklenen_el } => (
                                        true,
                                        false,
                                        world.handle_bj_hamle(pid, hamle, beklenen_el, now),
                                    ),
                                    ClientMsg::BjSigorta { al } => (
                                        true,
                                        false,
                                        world.handle_bj_sigorta(pid, al, now),
                                    ),
                                    ClientMsg::BjDoldur => (
                                        true,
                                        false,
                                        world.handle_bj_doldur(pid, now),
                                    ),
                                    ClientMsg::AdminBjKaldir { oyuncu } => (
                                        true,
                                        false,
                                        world.handle_admin_bj_kaldir(pid, &oyuncu, now),
                                    ),
                                    ClientMsg::TavlaOtur { masa, koltuk } => (
                                        true,
                                        false,
                                        world.handle_tavla_otur(pid, masa, koltuk, now),
                                    ),
                                    ClientMsg::TavlaKalk => (
                                        true,
                                        false,
                                        world.handle_tavla_kalk(pid, now),
                                    ),
                                    ClientMsg::TavlaStart { hedef } => (
                                        true,
                                        false,
                                        world.handle_tavla_start(pid, hedef, now),
                                    ),
                                    ClientMsg::TavlaZar => (
                                        true,
                                        false,
                                        world.handle_tavla_zar(pid, now),
                                    ),
                                    ClientMsg::TavlaHamle { hamle } => (
                                        true,
                                        false,
                                        world.handle_tavla_hamle(pid, hamle, now),
                                    ),
                                    ClientMsg::TavlaHamleInvalid => (
                                        true,
                                        false,
                                        world
                                            .make_tavla_error(
                                                pid,
                                                "gecersiz_hamle",
                                                "Geçersiz hamle biçimi.",
                                            )
                                            .into_iter()
                                            .collect(),
                                    ),
                                    ClientMsg::TavlaHazir => (
                                        true,
                                        false,
                                        world.handle_tavla_hazir(pid, now),
                                    ),
                                    ClientMsg::AdminTavlaBoz { masa } => (
                                        true,
                                        false,
                                        world.handle_admin_tavla_boz(pid, masa, now),
                                    ),
                                }
                            }
                        };
                        if !still_active {
                            flush_writer = true;
                            break;
                        }
                        for d in deliveries {
                            deliver(d);
                        }
                        if trigger_check {
                            if let Some(rk) = room_key.as_deref() {
                                trigger_participant_check(&state, rk, Arc::clone(world_arc)).await;
                            }
                        }
                    }
                }
            }
            Message::Ping(_) | Message::Pong(_) => {
                if !rate_limited {
                    last_activity = tokio::time::Instant::now();
                }
            }
            Message::Close(_) => break,
        }
    }

    // Bağlantı kapandığında/zaman aşımında oyuncuyu hemen silme; bekleme süresine al
    if let (Some(world_arc), Some(pid)) = (room_world.as_ref(), player_id.as_deref()) {
        let (should_check, deliveries) = {
            let mut world = world_arc.lock().await;
            let was_active_game =
                world.is_current_conn(pid, conn_id) && world.is_in_active_game(pid);
            let deliveries = world.mark_disconnected(pid, conn_id, Instant::now());
            (was_active_game, deliveries)
        };
        for d in deliveries {
            deliver(d);
        }
        if should_check {
            if let Some(rk) = room_key.as_deref() {
                trigger_participant_check(&state, rk, Arc::clone(world_arc)).await;
            }
        }
    }

    drop(tx);
    if flush_writer {
        // Kuyruklanan `replaced` veya `join_hata` mesajının ve Close çerçevesinin gönderilmesini bekle
        if tokio::time::timeout(Duration::from_secs(2), &mut writer_task)
            .await
            .is_err()
        {
            writer_task.abort();
        }
    } else {
        writer_task.abort();
    }
    drop(prejoin_guard);
    drop(joined_guard);
}

/// Mesajları kilit dışında, engellemeden tüm alıcı kanallarına iletir
fn deliver(delivery: Delivery) {
    let Delivery {
        recipients,
        payload,
    } = delivery;
    let count = recipients.len();
    for (idx, tx) in recipients.into_iter().enumerate() {
        if idx + 1 == count {
            let _ = tx.try_send(payload);
            break;
        }
        let _ = tx.try_send(payload.clone());
    }
}

fn prune_participant_checks(
    map: &mut HashMap<String, ParticipantCheckEntry>,
    now: Instant,
    interval: Duration,
) {
    map.retain(|_, entry| {
        entry.in_flight
            || entry.trailing_scheduled
            || entry.pending
            || entry.auto_pending
            || entry
                .last_check_at
                .map_or(false, |ts| now.saturating_duration_since(ts) < interval)
    });
}

/// Oda başına en sık `participant_check_interval` (2 sn) aralıkla Discord instance
/// katılımcı listesini kontrol eder; arada gelen ipuçları tek izleyen çağrıda birleştirilir.
/// İlk eksik görülüşte ≥2 sn sonra doğrulama tekrarı otomatik planlanır; Busy/Upstream
/// nedeniyle atlanan kontrol debounce aralığı sonrası en çok 1 kez tekrarlanır.
/// Web odasında veya Discord kapalıyken çağrı yapılmaz.
async fn trigger_participant_check(
    state: &AppState,
    room_key: &str,
    world_arc: Arc<Mutex<World>>,
) {
    let Some(instance_id) = room_key.strip_prefix("d:") else {
        return;
    };
    let Some(discord) = state.discord.as_ref().cloned() else {
        return;
    };

    let interval = state.participant_check_interval;
    let confirm_after = state.participant_missing_confirm;
    let now = Instant::now();

    let spawn_delay = {
        let mut map = state.participant_checks.lock().await;
        let entry = map.entry(room_key.to_owned()).or_default();
        if entry.in_flight || entry.trailing_scheduled {
            entry.pending = true;
            None
        } else if let Some(last) = entry.last_check_at {
            let elapsed = now.saturating_duration_since(last);
            if elapsed < interval {
                entry.pending = true;
                entry.trailing_scheduled = true;
                Some(interval - elapsed)
            } else {
                entry.in_flight = true;
                entry.pending = false;
                entry.auto_pending = false;
                entry.auto_is_error_retry = false;
                entry.last_check_at = Some(now);
                Some(Duration::ZERO)
            }
        } else {
            entry.in_flight = true;
            entry.pending = false;
            entry.auto_pending = false;
            entry.auto_is_error_retry = false;
            entry.last_check_at = Some(now);
            Some(Duration::ZERO)
        }
    };

    if let Some(delay) = spawn_delay {
        spawn_participant_check(
            discord,
            Arc::clone(&state.participant_checks),
            interval,
            confirm_after,
            room_key.to_owned(),
            instance_id.to_owned(),
            world_arc,
            delay,
        );
    }
}

#[allow(clippy::too_many_arguments)]
fn spawn_participant_check(
    discord: Arc<DiscordClient>,
    checks: Arc<Mutex<HashMap<String, ParticipantCheckEntry>>>,
    interval: Duration,
    confirm_after: Duration,
    room_key: String,
    instance_id: String,
    world_arc: Arc<Mutex<World>>,
    initial_delay: Duration,
) {
    tokio::spawn(async move {
        let mut delay = initial_delay;
        let mut current_is_error_retry = false;
        loop {
            if !delay.is_zero() {
                tokio::time::sleep(delay).await;
                let has_active_game = world_arc.lock().await.has_active_game();
                let run_mode = {
                    let mut map = checks.lock().await;
                    let Some(entry) = map.get_mut(&room_key) else {
                        return;
                    };
                    entry.trailing_scheduled = false;
                    let wants_run = entry.pending || entry.auto_pending;
                    if !wants_run || entry.in_flight || !has_active_game {
                        entry.pending = false;
                        entry.auto_pending = false;
                        entry.auto_is_error_retry = false;
                        None
                    } else {
                        let is_err_retry = !entry.pending && entry.auto_is_error_retry;
                        entry.pending = false;
                        entry.auto_pending = false;
                        entry.auto_is_error_retry = false;
                        entry.in_flight = true;
                        entry.last_check_at = Some(Instant::now());
                        Some(is_err_retry)
                    }
                };
                match run_mode {
                    Some(is_err_retry) => current_is_error_retry = is_err_retry,
                    None => return,
                }
            }

            let mut follow_up: Option<(Duration, bool)> = None;
            let has_active_game = world_arc.lock().await.has_active_game();
            if has_active_game {
                match discord
                    .fetch_instance_participants_detailed(&instance_id)
                    .await
                {
                    Ok(ParticipantsFetch::Users(users)) => {
                        let outcome = {
                            let mut world = world_arc.lock().await;
                            world.reconcile_discord_participants_with_confirm(
                                &users,
                                Instant::now(),
                                confirm_after,
                            )
                        };
                        for d in outcome.deliveries {
                            deliver(d);
                        }
                        if let Some(recheck) = outcome.recheck_after {
                            follow_up = Some((recheck, false));
                        }
                    }
                    Ok(ParticipantsFetch::NotInInstanceFresh) => {
                        let outcome = {
                            let mut world = world_arc.lock().await;
                            world.reconcile_discord_not_in_instance_with_confirm(
                                Instant::now(),
                                confirm_after,
                            )
                        };
                        for d in outcome.deliveries {
                            deliver(d);
                        }
                        if let Some(recheck) = outcome.recheck_after {
                            let wait = recheck
                                .max(discord.neg_instance_cache_ttl() + Duration::from_millis(5));
                            follow_up = Some((wait, false));
                        }
                    }
                    Ok(ParticipantsFetch::NotInInstanceCached { retry_after }) => {
                        let needs_confirm = world_arc.lock().await.has_pending_not_in_instance();
                        if needs_confirm {
                            follow_up = Some((retry_after + Duration::from_millis(5), false));
                        } else if !current_is_error_retry {
                            follow_up = Some((retry_after + Duration::from_millis(5), true));
                        }
                    }
                    Err(err) => {
                        eprintln!(
                            "[discord] katılımcı kontrolü atlandı (room={room_key}, hata={err:?})"
                        );
                        if matches!(err, DiscordError::Busy | DiscordError::Upstream)
                            && !current_is_error_retry
                        {
                            follow_up = Some((interval, true));
                        }
                    }
                }
            }

            let next_delay = {
                let mut map = checks.lock().await;
                let Some(entry) = map.get_mut(&room_key) else {
                    return;
                };
                entry.in_flight = false;

                if let Some((auto_wait, is_err_retry)) = follow_up {
                    entry.auto_pending = true;
                    entry.auto_is_error_retry = is_err_retry;
                    if !entry.trailing_scheduled {
                        let now = Instant::now();
                        let elapsed = entry
                            .last_check_at
                            .map(|t| now.saturating_duration_since(t))
                            .unwrap_or(interval);
                        let debounce_rem = interval.saturating_sub(elapsed);
                        let wait = debounce_rem.max(auto_wait);
                        if wait.is_zero() {
                            let run_is_err_retry = !entry.pending && entry.auto_is_error_retry;
                            entry.pending = false;
                            entry.auto_pending = false;
                            entry.auto_is_error_retry = false;
                            entry.in_flight = true;
                            entry.last_check_at = Some(now);
                            current_is_error_retry = run_is_err_retry;
                            Some(Duration::ZERO)
                        } else {
                            entry.trailing_scheduled = true;
                            Some(wait)
                        }
                    } else {
                        None
                    }
                } else if entry.pending && !entry.trailing_scheduled {
                    let now = Instant::now();
                    let elapsed = entry
                        .last_check_at
                        .map(|t| now.saturating_duration_since(t))
                        .unwrap_or(interval);
                    let rem = interval.saturating_sub(elapsed);
                    if rem.is_zero() {
                        entry.pending = false;
                        entry.auto_pending = false;
                        entry.auto_is_error_retry = false;
                        entry.in_flight = true;
                        entry.last_check_at = Some(now);
                        current_is_error_retry = false;
                        Some(Duration::ZERO)
                    } else {
                        entry.trailing_scheduled = true;
                        Some(rem)
                    }
                } else {
                    None
                }
            };

            match next_delay {
                Some(d) => delay = d,
                None => return,
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::Ordering;

    use serde_json::Value;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    use super::*;
    use crate::discord::test_helpers::{
        env_lock, spawn_mock_discord, spawn_mock_discord_full, EnvGuard,
    };

    #[tokio::test]
    async fn oda_izolasyonu_farkli_instance_farkli_dunya() {
        let mut store = RoomStore::new();
        let web_room = store.get_or_create_room(WEB_ROOM_KEY).expect("web odası");
        let room_a = store.get_or_create_room("d:inst-A").expect("oda A");
        let room_b = store.get_or_create_room("d:inst-B").expect("oda B");

        assert!(!Arc::ptr_eq(&room_a, &room_b));
        assert!(!Arc::ptr_eq(&room_a, &web_room));

        let now = Instant::now();
        let (tx_w, _rx_w) = mpsc::channel(16);
        let (k_w, _kr_w) = oneshot::channel();
        {
            let mut w = web_room.lock().await;
            let cid = w.next_conn_id();
            w.handle_join(cid, Some("WebAli"), None, None, None, tx_w, k_w, now)
                .expect("web katılımı");
        }

        let (tx_a, _rx_a) = mpsc::channel(16);
        let (k_a, _kr_a) = oneshot::channel();
        {
            let mut w = room_a.lock().await;
            let cid = w.next_conn_id();
            w.handle_join(
                cid,
                Some("DiscA"),
                None,
                Some("uid_a"),
                Some("av_a"),
                tx_a,
                k_a,
                now,
            )
            .expect("A katılımı");
        }

        let (tx_b, _rx_b) = mpsc::channel(16);
        let (k_b, _kr_b) = oneshot::channel();
        {
            let mut w = room_b.lock().await;
            let cid = w.next_conn_id();
            w.handle_join(
                cid,
                Some("DiscB"),
                None,
                Some("uid_b"),
                Some("av_b"),
                tx_b,
                k_b,
                now,
            )
            .expect("B katılımı");
        }

        let state_a: Value = serde_json::from_str(
            &room_a
                .lock()
                .await
                .build_state_broadcast()
                .expect("state A")
                .payload,
        )
        .expect("JSON A");
        let state_b: Value = serde_json::from_str(
            &room_b
                .lock()
                .await
                .build_state_broadcast()
                .expect("state B")
                .payload,
        )
        .expect("JSON B");
        let state_w: Value = serde_json::from_str(
            &web_room
                .lock()
                .await
                .build_state_broadcast()
                .expect("state web")
                .payload,
        )
        .expect("JSON web");

        assert_eq!(state_a["players"].as_array().unwrap().len(), 1);
        assert_eq!(state_a["players"][0]["name"], "DiscA");
        assert_eq!(state_b["players"].as_array().unwrap().len(), 1);
        assert_eq!(state_b["players"][0]["name"], "DiscB");
        assert_eq!(state_w["players"].as_array().unwrap().len(), 1);
        assert_eq!(state_w["players"][0]["name"], "WebAli");
    }

    #[tokio::test]
    async fn oda_sayisi_siniri_ve_bos_discord_odasi_silme() {
        let rooms = Arc::new(Mutex::new(RoomStore::new()));
        {
            let mut store = rooms.lock().await;
            // "web" dahil en fazla MAX_ROOMS (64) oda
            for i in 1..MAX_ROOMS {
                assert!(
                    store.get_or_create_room(&format!("d:inst-{i}")).is_some(),
                    "oda {i} oluşturulabilmeli"
                );
            }
            assert!(store.get_or_create_room("d:overflow").is_none());
        }

        let t0 = Instant::now();
        // İlk tick tüm boş Discord odaları için empty_since kaydeder
        tick_all_rooms(&rooms, t0, DISCORD_ROOM_IDLE_TTL).await;
        assert_eq!(rooms.lock().await.rooms.len(), MAX_ROOMS);

        // 5 dakikadan önce silinmemeli
        tick_all_rooms(
            &rooms,
            t0 + DISCORD_ROOM_IDLE_TTL - Duration::from_secs(1),
            DISCORD_ROOM_IDLE_TTL,
        )
        .await;
        assert_eq!(rooms.lock().await.rooms.len(), MAX_ROOMS);

        // 5 dakika dolunca boş Discord odaları silinmeli, "web" kalmalı
        tick_all_rooms(&rooms, t0 + DISCORD_ROOM_IDLE_TTL, DISCORD_ROOM_IDLE_TTL).await;
        let store = rooms.lock().await;
        assert_eq!(store.rooms.len(), 1);
        assert!(store.rooms.contains_key(WEB_ROOM_KEY));
    }

    #[tokio::test]
    async fn api_token_kapali_503_gecersiz_400_ve_basari_200() {
        let http = reqwest::Client::new();

        // 1) Discord kapalıyken 503
        let disabled_state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), None);
        let l1 = TcpListener::bind("127.0.0.1:0").await.expect("bind 1");
        let addr1 = l1.local_addr().expect("addr 1");
        tokio::spawn(async move {
            let _ = axum::serve(
                l1,
                build_router(disabled_state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let r503 = http
            .post(format!("http://{addr1}/api/token"))
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("503 isteği");
        assert_eq!(r503.status(), reqwest::StatusCode::SERVICE_UNAVAILABLE);

        // 2) Sahte Discord API bağlıyken 200 / 400 / 502
        let (mock_base, _) = spawn_mock_discord().await;
        let cfg = {
            let _lock = env_lock().lock().await;
            let _guard = EnvGuard::set(&[
                ("DISCORD_CLIENT_ID", Some("test_app")),
                ("DISCORD_CLIENT_SECRET", Some("test_secret")),
                ("DISCORD_BOT_TOKEN", Some("test_bot_token")),
                ("DISCORD_API_BASE", Some(&mock_base)),
            ]);
            DiscordConfig::from_env().expect("cfg")
        };
        let enabled_state = AppState::new(
            Arc::new(Mutex::new(RoomStore::new())),
            Some(Arc::new(DiscordClient::new(cfg))),
        );
        let l2 = TcpListener::bind("127.0.0.1:0").await.expect("bind 2");
        let addr2 = l2.local_addr().expect("addr 2");
        tokio::spawn(async move {
            let _ = axum::serve(
                l2,
                build_router(enabled_state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        // Başarılı takas -> 200
        let r200 = http
            .post(format!("http://{addr2}/api/token"))
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("200 isteği");
        assert_eq!(r200.status(), reqwest::StatusCode::OK);
        let body200: Value = r200.json().await.expect("JSON 200");
        assert_eq!(body200["access_token"], "tok_ok");

        // Bozuk JSON -> 400 ayrıntısız
        let r400_json = http
            .post(format!("http://{addr2}/api/token"))
            .body("{bozuk")
            .send()
            .await
            .expect("400 json");
        assert_eq!(r400_json.status(), reqwest::StatusCode::BAD_REQUEST);
        assert!(r400_json.text().await.unwrap().is_empty());

        // >4 KB gövde -> 400 ayrıntısız
        let huge = format!("{{\"code\":\"{}\"}}", "a".repeat(TOKEN_MAX_BODY_BYTES + 10));
        let r400_big = http
            .post(format!("http://{addr2}/api/token"))
            .body(huge)
            .send()
            .await
            .expect("400 büyük");
        assert_eq!(r400_big.status(), reqwest::StatusCode::BAD_REQUEST);

        // Geçersiz kod (Discord reddi) -> 502 ayrıntısız
        let r502 = http
            .post(format!("http://{addr2}/api/token"))
            .json(&serde_json::json!({ "code": "bad_code" }))
            .send()
            .await
            .expect("502 isteği");
        assert_eq!(r502.status(), reqwest::StatusCode::BAD_GATEWAY);
        assert!(r502.text().await.unwrap().is_empty());
    }

    async fn mock_discord_client_full() -> (Arc<DiscordClient>, crate::discord::test_helpers::MockDiscordState) {
        let (mock_base, mock_state) = spawn_mock_discord_full().await;
        let cfg = {
            let _lock = env_lock().lock().await;
            let _guard = EnvGuard::set(&[
                ("DISCORD_CLIENT_ID", Some("test_app")),
                ("DISCORD_CLIENT_SECRET", Some("test_secret")),
                ("DISCORD_BOT_TOKEN", Some("test_bot_token")),
                ("DISCORD_API_BASE", Some(&mock_base)),
            ]);
            DiscordConfig::from_env().expect("cfg")
        };
        (Arc::new(DiscordClient::new(cfg)), mock_state)
    }

    #[tokio::test]
    async fn ip_siniri_discord_join_ve_api_token_toplam_20() {
        // X-Forwarded-For etkinleştirildiğinde en sağdaki değer alınır; yok/geçersizde None döner
        let peer: SocketAddr = "127.0.0.1:50000".parse().expect("peer");
        let xff = HeaderName::from_static("x-forwarded-for");
        let mut h = HeaderMap::new();
        assert_eq!(extract_client_ip(&h, peer, Some(&xff)), None);
        h.insert(
            "x-forwarded-for",
            axum::http::HeaderValue::from_static("203.0.113.10, 10.0.0.1"),
        );
        assert_eq!(
            extract_client_ip(&h, peer, Some(&xff)),
            Some("10.0.0.1".parse::<IpAddr>().unwrap())
        );
        h.insert(
            "x-forwarded-for",
            axum::http::HeaderValue::from_static("not-an-ip"),
        );
        assert_eq!(extract_client_ip(&h, peer, Some(&xff)), None);

        let (discord, mock_state) = mock_discord_client_full().await;
        let mut state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));
        state.client_ip_header = Some(xff);
        let ip_limiter = Arc::clone(&state.ip_limiter);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let http = reqwest::Client::new();
        let test_ip: IpAddr = "198.51.100.5".parse().expect("ip");

        // 15 adet geçerli /api/token isteği (patlama 20 içinde kalır, auth_fail_limiter tetiklenmez)
        for _ in 0..15 {
            let r = http
                .post(format!("http://{addr}/api/token"))
                .header("x-forwarded-for", "203.0.113.99, 198.51.100.5")
                .json(&serde_json::json!({ "code": "good_code" }))
                .send()
                .await
                .expect("token isteği");
            assert_eq!(r.status(), reqwest::StatusCode::OK);
        }
        assert_eq!(mock_state.token_calls.load(Ordering::SeqCst), 15);

        // Başarılı istekler IP sınırını tüketmez; 20 sonuçsuz istek doldurur
        assert!(ip_limiter.lock().await.entries.is_empty());
        let now = Instant::now();
        {
            let mut limiter = ip_limiter.lock().await;
            for _ in 0..IP_RATE_LIMIT {
                assert!(limiter.check_and_record(test_ip, now));
            }
        }

        // 21. istek (/api/token) reddedilmeli (429)
        let r_blocked = http
            .post(format!("http://{addr}/api/token"))
            .header("x-forwarded-for", "198.51.100.5")
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("engellenen istek");
        assert_eq!(r_blocked.status(), reqwest::StatusCode::TOO_MANY_REQUESTS);
        assert!(r_blocked.text().await.unwrap().is_empty());

        // Aynı IP için Discord join de reddedilmeli
        assert!(!ip_limiter.lock().await.check_and_record(test_ip, Instant::now()));

        // Farklı IP etkilenmemeli
        let r_other = http
            .post(format!("http://{addr}/api/token"))
            .header("x-forwarded-for", "198.51.100.6")
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("diğer IP");
        assert_eq!(r_other.status(), reqwest::StatusCode::OK);

        // Süre dolunca tick temizliği kaydı silmeli ve IP yeniden kabul edilmeli
        let after_window = Instant::now() + IP_RATE_WINDOW + Duration::from_secs(1);
        {
            let mut limiter = ip_limiter.lock().await;
            limiter.prune_expired(after_window);
            assert!(limiter.entries.is_empty());
            assert!(limiter.check_and_record(test_ip, after_window));
        }
    }

    #[tokio::test]
    async fn client_ip_baslik_env_yokken_xff_yok_sayilir() {
        {
            let _lock = env_lock().lock().await;
            let _guard = EnvGuard::set(&[(CLIENT_IP_HEADER_ENV, None)]);
            assert!(client_ip_header_from_env().is_none());
            let _guard_empty = EnvGuard::set(&[(CLIENT_IP_HEADER_ENV, Some("   "))]);
            assert!(client_ip_header_from_env().is_none());
        }

        let peer: SocketAddr = "127.0.0.1:50000".parse().expect("peer");
        let mut h = HeaderMap::new();
        h.insert(
            "x-forwarded-for",
            axum::http::HeaderValue::from_static("203.0.113.10"),
        );
        h.insert(
            "cf-connecting-ip",
            axum::http::HeaderValue::from_static("203.0.113.11"),
        );
        assert_eq!(
            extract_client_ip(&h, peer, None),
            Some("127.0.0.1".parse::<IpAddr>().unwrap())
        );

        // Uçtan uca: env yokken sahte XFF ile IP sınırı aşılamamalı
        let (discord, _mock_state) = mock_discord_client_full().await;
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));
        let ip_limiter = Arc::clone(&state.ip_limiter);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let http = reqwest::Client::new();
        for i in 1..=3 {
            let spoofed = format!("198.51.100.{i}");
            let r = http
                .post(format!("http://{addr}/api/token"))
                .header("x-forwarded-for", spoofed)
                .json(&serde_json::json!({ "code": "good_code" }))
                .send()
                .await
                .expect("istek");
            assert_eq!(r.status(), reqwest::StatusCode::OK);
        }
        for _ in 0..IP_RATE_LIMIT {
            assert!(ip_limiter
                .lock()
                .await
                .check_and_record("127.0.0.1".parse().unwrap(), Instant::now()));
        }

        let blocked = http
            .post(format!("http://{addr}/api/token"))
            .header("x-forwarded-for", "198.51.100.99")
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("engellenen istek");
        assert_eq!(blocked.status(), reqwest::StatusCode::TOO_MANY_REQUESTS);

        let limiter = ip_limiter.lock().await;
        assert_eq!(limiter.entries.len(), 1);
        assert!(limiter
            .entries
            .contains_key(&"127.0.0.1".parse::<IpAddr>().unwrap()));
    }

    #[tokio::test]
    async fn client_ip_xff_en_sagdaki_ve_ozel_baslik() {
        let xff = {
            let _lock = env_lock().lock().await;
            let _guard = EnvGuard::set(&[(CLIENT_IP_HEADER_ENV, Some(" X-Forwarded-For "))]);
            client_ip_header_from_env().expect("x-forwarded-for başlığı")
        };
        assert_eq!(xff.as_str(), "x-forwarded-for");

        let peer: SocketAddr = "127.0.0.1:50000".parse().expect("peer");
        let mut h = HeaderMap::new();
        h.insert(
            "x-forwarded-for",
            axum::http::HeaderValue::from_static("203.0.113.10, 198.51.100.7, 10.0.0.5"),
        );
        assert_eq!(
            extract_client_ip(&h, peer, Some(&xff)),
            Some("10.0.0.5".parse::<IpAddr>().unwrap())
        );

        // Birden fazla X-Forwarded-For başlığı varsa son başlıktaki en sağdaki değer alınır
        h.append(
            "x-forwarded-for",
            axum::http::HeaderValue::from_static("192.0.2.1, 192.0.2.42"),
        );
        assert_eq!(
            extract_client_ip(&h, peer, Some(&xff)),
            Some("192.0.2.42".parse::<IpAddr>().unwrap())
        );

        // En sağdaki değer geçersiz veya boşsa soket adresine düşülmez, reddedilir (None)
        let mut h_bad = HeaderMap::new();
        h_bad.insert(
            "x-forwarded-for",
            axum::http::HeaderValue::from_static("203.0.113.10, not-an-ip"),
        );
        assert_eq!(extract_client_ip(&h_bad, peer, Some(&xff)), None);

        h_bad.insert("x-forwarded-for", axum::http::HeaderValue::from_static(""));
        assert_eq!(extract_client_ip(&h_bad, peer, Some(&xff)), None);

        h_bad.insert(
            "x-forwarded-for",
            axum::http::HeaderValue::from_static("203.0.113.10,   "),
        );
        assert_eq!(extract_client_ip(&h_bad, peer, Some(&xff)), None);

        // Özel tekil başlık (cf-connecting-ip): yalnız o başlık okunur, yoksa None döner
        let cf = {
            let _lock = env_lock().lock().await;
            let _guard = EnvGuard::set(&[(CLIENT_IP_HEADER_ENV, Some("cf-connecting-ip"))]);
            client_ip_header_from_env().expect("cf-connecting-ip başlığı")
        };
        let mut h_cf = HeaderMap::new();
        h_cf.insert(
            "x-forwarded-for",
            axum::http::HeaderValue::from_static("203.0.113.10"),
        );
        assert_eq!(extract_client_ip(&h_cf, peer, Some(&cf)), None);
        h_cf.insert(
            "cf-connecting-ip",
            axum::http::HeaderValue::from_static("198.51.100.9"),
        );
        assert_eq!(
            extract_client_ip(&h_cf, peer, Some(&cf)),
            Some("198.51.100.9".parse::<IpAddr>().unwrap())
        );
    }

    #[test]
    fn ip_tablosu_dolunca_en_eski_kayit_duser() {
        let t0 = Instant::now();

        // Küçük tabloda LRU/en eski son dokunuş zaman damgası düşürme
        let mut small = IpRateLimiter::with_limits(IP_RATE_LIMIT, 3);
        let ip1: IpAddr = "198.51.100.1".parse().unwrap();
        let ip2: IpAddr = "198.51.100.2".parse().unwrap();
        let ip3: IpAddr = "198.51.100.3".parse().unwrap();
        let ip4: IpAddr = "198.51.100.4".parse().unwrap();

        assert!(small.check_and_record(ip1, t0));
        assert!(small.check_and_record(ip2, t0 + Duration::from_secs(1)));
        assert!(small.check_and_record(ip3, t0 + Duration::from_secs(2)));
        // ip1 güncellenince en eski son etkinlik ip2 olur
        assert!(small.check_and_record(ip1, t0 + Duration::from_secs(3)));

        assert!(small.check_and_record(ip4, t0 + Duration::from_secs(4)));
        assert_eq!(small.entries.len(), 3);
        assert!(!small.entries.contains_key(&ip2));
        assert!(small.entries.contains_key(&ip1));
        assert!(small.entries.contains_key(&ip3));
        assert!(small.entries.contains_key(&ip4));

        // Varsayılan 4096'lık tabloda 4097. IP reddedilmez, en eski kayıt düşer
        let mut full = IpRateLimiter::new();
        let oldest = IpAddr::V4(std::net::Ipv4Addr::new(10, 0, 0, 0));
        for i in 0..IP_RATE_MAX_ENTRIES {
            let ip = IpAddr::V4(std::net::Ipv4Addr::new(
                10,
                0,
                (i / 256) as u8,
                (i % 256) as u8,
            ));
            assert!(full.check_and_record(ip, t0 + Duration::from_millis(i as u64)));
        }
        assert_eq!(full.entries.len(), IP_RATE_MAX_ENTRIES);

        let newcomer = IpAddr::V4(std::net::Ipv4Addr::new(10, 1, 0, 1));
        assert!(full.check_and_record(
            newcomer,
            t0 + Duration::from_millis(IP_RATE_MAX_ENTRIES as u64)
        ));
        assert_eq!(full.entries.len(), IP_RATE_MAX_ENTRIES);
        assert!(!full.entries.contains_key(&oldest));
        assert!(full.entries.contains_key(&newcomer));
    }

    #[test]
    fn ipv6_48_tek_kova_ve_ipv4_mapped_normalizasyon() {
        let v4: IpAddr = "198.51.100.10".parse().unwrap();
        let v4_mapped: IpAddr = "::ffff:198.51.100.10".parse().unwrap();
        let v6_a: IpAddr = "2001:db8:abcd:12:1111:2222:3333:4444".parse().unwrap();
        let v6_b: IpAddr = "2001:db8:abcd:12:aaaa:bbbb:cccc:dddd".parse().unwrap();
        let v6_c: IpAddr = "2001:db8:abcd:12::1".parse().unwrap();
        let v6_d: IpAddr = "2001:db8:abcd:12::ffff".parse().unwrap();
        let v6_other_prefix: IpAddr = "2001:db8:abce:13::1".parse().unwrap();
        let v6_prefix: IpAddr = "2001:db8:abcd::".parse().unwrap();
        let v6_loopback: IpAddr = "::1".parse().unwrap();
        let v6_zero: IpAddr = "::".parse().unwrap();

        assert_eq!(normalize_rate_limit_ip(v4), v4);
        assert_eq!(normalize_rate_limit_ip(v4_mapped), v4);
        assert_eq!(normalize_rate_limit_ip(v6_a), v6_prefix);
        assert_eq!(normalize_rate_limit_ip(v6_b), v6_prefix);
        assert_eq!(normalize_rate_limit_ip(v6_loopback), v6_zero);

        let t0 = Instant::now();
        let mut limiter = IpRateLimiter::with_limits(3, 16);

        // Aynı /64 önekindeki farklı IPv6 adresleri tek kovada sayılmalı
        assert!(limiter.check_and_record(v6_a, t0));
        assert!(limiter.check_and_record(v6_b, t0 + Duration::from_secs(1)));
        assert!(limiter.check_and_record(v6_c, t0 + Duration::from_secs(2)));
        assert_eq!(limiter.entries.len(), 1);
        assert!(limiter.entries.contains_key(&v6_prefix));

        // 4. farklı adres aynı /64'te olduğu için reddedilmeli
        assert!(limiter.is_limited(v6_d, t0 + Duration::from_secs(3)));
        assert!(!limiter.check_and_record(v6_d, t0 + Duration::from_secs(3)));

        // Farklı /64 öneki ayrı kovada kabul edilmeli
        assert!(limiter.check_and_record(v6_other_prefix, t0 + Duration::from_secs(3)));
        assert_eq!(limiter.entries.len(), 2);

        // IPv4 ve IPv4-mapped IPv6 aynı kovayı paylaşmalı
        assert!(limiter.check_and_record(v4, t0 + Duration::from_secs(4)));
        assert!(limiter.check_and_record(v4_mapped, t0 + Duration::from_secs(5)));
        assert!(limiter.check_and_record(v4, t0 + Duration::from_secs(6)));
        assert_eq!(limiter.entries.len(), 3);
        assert!(limiter.is_limited(v4_mapped, t0 + Duration::from_secs(7)));
        assert!(!limiter.check_and_record(v4_mapped, t0 + Duration::from_secs(7)));
    }

    #[test]
    fn ip_tablosu_limitli_kayit_lru_ile_silinmez() {
        let t0 = Instant::now();
        let mut limiter = IpRateLimiter::with_limits(2, 3);

        let ip1: IpAddr = "198.51.100.1".parse().unwrap();
        let ip2: IpAddr = "198.51.100.2".parse().unwrap();
        let ip3: IpAddr = "198.51.100.3".parse().unwrap();
        let ip4: IpAddr = "198.51.100.4".parse().unwrap();
        let ip5: IpAddr = "198.51.100.5".parse().unwrap();

        // ip1 sınırı doldurur ve tablodaki en eski kayıt olur
        assert!(limiter.check_and_record(ip1, t0));
        assert!(limiter.check_and_record(ip1, t0 + Duration::from_secs(1)));
        assert!(limiter.is_limited(ip1, t0 + Duration::from_secs(1)));

        // ip2 ve ip3 sınırın altında kalır
        assert!(limiter.check_and_record(ip2, t0 + Duration::from_secs(2)));
        assert!(limiter.check_and_record(ip3, t0 + Duration::from_secs(3)));

        // Tablo doluyken ip4 gelince en eski limitli olmayan kayıt (ip2) düşmeli; limitli ip1 korunmalı
        assert!(limiter.check_and_record(ip4, t0 + Duration::from_secs(4)));
        assert_eq!(limiter.entries.len(), 3);
        assert!(limiter.entries.contains_key(&ip1));
        assert!(limiter.is_limited(ip1, t0 + Duration::from_secs(4)));
        assert!(!limiter.entries.contains_key(&ip2));
        assert!(limiter.entries.contains_key(&ip3));
        assert!(limiter.entries.contains_key(&ip4));

        // ip3 ve ip4 de sınırı doldurunca yalnız limitli kayıtlar kalır
        assert!(limiter.check_and_record(ip3, t0 + Duration::from_secs(5)));
        assert!(limiter.check_and_record(ip4, t0 + Duration::from_secs(6)));

        // Tüm kayıtlar sınırdayken yeni IP reddedilmez: en eski kayıt (ip1) LRU ile düşer
        assert!(limiter.check_and_record(ip5, t0 + Duration::from_secs(7)));
        assert_eq!(limiter.entries.len(), 3);
        assert!(!limiter.entries.contains_key(&ip1));
        assert!(limiter.entries.contains_key(&ip3));
        assert!(limiter.entries.contains_key(&ip4));
        assert!(limiter.entries.contains_key(&ip5));

        // Yeni eklenen ip5 fail-open değil; kendi sınırına ulaşınca engellenir
        assert!(limiter.check_and_record(ip5, t0 + Duration::from_secs(8)));
        assert!(!limiter.check_and_record(ip5, t0 + Duration::from_secs(9)));
    }

    #[tokio::test]
    async fn client_ip_baslik_tanimli_yok_veya_gecersizse_400() {
        let (discord, mock_state) = mock_discord_client_full().await;
        let mut state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));
        state.client_ip_header = Some(HeaderName::from_static("cf-connecting-ip"));
        let ip_limiter = Arc::clone(&state.ip_limiter);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let http = reqwest::Client::new();

        // /api/token: başlık yok -> 400
        let r_missing = http
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("başlık yok");
        assert_eq!(r_missing.status(), reqwest::StatusCode::BAD_REQUEST);

        // /api/token: başlık boş -> 400
        let r_empty = http
            .post(format!("http://{addr}/api/token"))
            .header("cf-connecting-ip", "")
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("başlık boş");
        assert_eq!(r_empty.status(), reqwest::StatusCode::BAD_REQUEST);

        // /api/token: başlık geçersiz -> 400
        let r_invalid = http
            .post(format!("http://{addr}/api/token"))
            .header("cf-connecting-ip", "not-an-ip")
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("başlık geçersiz");
        assert_eq!(r_invalid.status(), reqwest::StatusCode::BAD_REQUEST);

        assert_eq!(mock_state.token_calls.load(Ordering::SeqCst), 0);
        assert!(ip_limiter.lock().await.entries.is_empty());

        // /api/token: geçerli başlık -> 200
        let r_ok = http
            .post(format!("http://{addr}/api/token"))
            .header("cf-connecting-ip", "198.51.100.20")
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("geçerli başlık");
        assert_eq!(r_ok.status(), reqwest::StatusCode::OK);
        assert_eq!(mock_state.token_calls.load(Ordering::SeqCst), 1);

        // WebSocket yükseltme: başlık yok / boş / geçersiz -> 400 (bağlantı kurulmaz)
        async fn ws_upgrade_header(addr: SocketAddr, extra_header: Option<&str>) -> String {
            let mut stream = TcpStream::connect(addr).await.expect("ws tcp bağlantı");
            let mut req = String::from(concat!(
                "GET /ws HTTP/1.1\r\n",
                "Host: localhost\r\n",
                "Upgrade: websocket\r\n",
                "Connection: Upgrade\r\n",
                "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n",
                "Sec-WebSocket-Version: 13\r\n",
            ));
            if let Some(h) = extra_header {
                req.push_str(h);
                req.push_str("\r\n");
            }
            req.push_str("\r\n");
            stream
                .write_all(req.as_bytes())
                .await
                .expect("ws upgrade yazımı");
            stream.flush().await.expect("ws upgrade flush");

            let mut buf = Vec::new();
            let mut tmp = [0u8; 512];
            let header_end = tokio::time::timeout(Duration::from_secs(3), async {
                loop {
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n".as_slice()) {
                        return pos + 4;
                    }
                    let n = stream.read(&mut tmp).await.expect("ws yanıt okuma");
                    assert!(n > 0, "ws yanıtı erken kapandı");
                    buf.extend_from_slice(&tmp[..n]);
                }
            })
            .await
            .expect("ws yanıt zaman aşımı");
            String::from_utf8_lossy(&buf[..header_end]).into_owned()
        }

        let ws_missing = ws_upgrade_header(addr, None).await;
        assert!(
            ws_missing.starts_with("HTTP/1.1 400"),
            "başlık yokken 400 bekleniyordu, gelen: {ws_missing:?}"
        );

        let ws_empty = ws_upgrade_header(addr, Some("cf-connecting-ip: ")).await;
        assert!(
            ws_empty.starts_with("HTTP/1.1 400"),
            "başlık boşken 400 bekleniyordu, gelen: {ws_empty:?}"
        );

        let ws_invalid = ws_upgrade_header(addr, Some("cf-connecting-ip: not-an-ip")).await;
        assert!(
            ws_invalid.starts_with("HTTP/1.1 400"),
            "başlık geçersizken 400 bekleniyordu, gelen: {ws_invalid:?}"
        );

        let ws_ok = ws_upgrade_header(addr, Some("cf-connecting-ip: 198.51.100.20")).await;
        assert!(
            ws_ok.starts_with("HTTP/1.1 101"),
            "geçerli başlıkta 101 bekleniyordu, gelen: {ws_ok:?}"
        );
    }

    #[tokio::test]
    async fn api_token_bos_govde_ana_sayaci_sisirmiyor() {
        let (discord, _mock_state) = mock_discord_client_full().await;
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));
        let ip_limiter = Arc::clone(&state.ip_limiter);
        let ip_success = Arc::clone(&state.ip_success_limiter);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let http = reqwest::Client::new();
        for _ in 0..TOKEN_BAD_BODY_LIMIT {
            let r = http
                .post(format!("http://{addr}/api/token"))
                .send()
                .await
                .expect("boş gövde isteği");
            assert_eq!(r.status(), reqwest::StatusCode::BAD_REQUEST);
        }
        assert!(
            ip_limiter.lock().await.entries.is_empty(),
            "boş gövdeli istekler ana IP sayacını şişirmemeli"
        );

        // Ayrı bozuk-gövde sayacı dolunca 429 dönmeli
        let r_bad_429 = http
            .post(format!("http://{addr}/api/token"))
            .send()
            .await
            .expect("boş gövde 429");
        assert_eq!(r_bad_429.status(), reqwest::StatusCode::TOO_MANY_REQUESTS);

        // Geçerli gövdeli istek hâlâ kabul edilir; başarı ana sayaçtan düşülüp başarı tavanına yazılır
        let r_ok = http
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("geçerli istek");
        assert_eq!(r_ok.status(), reqwest::StatusCode::OK);
        assert!(ip_limiter.lock().await.entries.is_empty());
        assert_eq!(ip_success.lock().await.entries.len(), 1);
    }

    #[tokio::test]
    async fn api_token_429_devre_kesici_503() {
        let (discord, mock_state) = mock_discord_client_full().await;
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let http = reqwest::Client::new();
        let r1 = http
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "rate_limit_code" }))
            .send()
            .await
            .expect("429 tetikleyici");
        assert_eq!(r1.status(), reqwest::StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(mock_state.token_calls.load(Ordering::SeqCst), 1);

        // Devre açıkken /api/token 503 dönmeli ve API'ye gitmemeli
        let r2 = http
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("devre açık istek");
        assert_eq!(r2.status(), reqwest::StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(mock_state.token_calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn kullanici_basina_en_cok_iki_discord_odasi() {
        let rooms = Arc::new(Mutex::new(RoomStore::new()));
        let now = Instant::now();

        // 1. Discord odası -> başarılı
        let (tx1, _rx1) = mpsc::channel(16);
        let (k1, _kr1) = oneshot::channel();
        let (room1, _cid1, pid1, _) = join_room(
            &rooms,
            "d:inst-1",
            Some("Miraç"),
            None,
            Some("disc_u1"),
            None,
            tx1,
            k1,
            now,
        )
        .await
        .expect("1. oda katılımı");

        // 2. Discord odası -> başarılı
        let (tx2, _rx2) = mpsc::channel(16);
        let (k2, _kr2) = oneshot::channel();
        let _ = join_room(
            &rooms,
            "d:inst-2",
            Some("Miraç"),
            None,
            Some("disc_u1"),
            None,
            tx2,
            k2,
            now,
        )
        .await
        .expect("2. oda katılımı");

        // Mevcut odalardan birine tekrar katılım (devralma) izinli olmalı
        let (tx1b, _rx1b) = mpsc::channel(16);
        let (k1b, _kr1b) = oneshot::channel();
        let _ = join_room(
            &rooms,
            "d:inst-1",
            Some("Miraç"),
            None,
            Some("disc_u1"),
            None,
            tx1b,
            k1b,
            now,
        )
        .await
        .expect("aynı odaya tekrar katılım");

        // 3. farklı Discord odası -> UserRoomLimit ile reddedilmeli ve oda oluşturulmamalı
        let (tx3, _rx3) = mpsc::channel(16);
        let (k3, _kr3) = oneshot::channel();
        let res3 = join_room(
            &rooms,
            "d:inst-3",
            Some("Miraç"),
            None,
            Some("disc_u1"),
            None,
            tx3,
            k3,
            now,
        )
        .await;
        let Err(err3) = res3 else {
            panic!("3. Discord odası reddedilmeliydi");
        };
        assert_eq!(err3, JoinRoomError::UserRoomLimit);
        assert!(!rooms.lock().await.rooms.contains_key("d:inst-3"));

        // Başka bir kullanıcı 3. odayı açabilmeli
        let (tx_u2, _rx_u2) = mpsc::channel(16);
        let (k_u2, _kr_u2) = oneshot::channel();
        let _ = join_room(
            &rooms,
            "d:inst-3",
            Some("Diğer"),
            None,
            Some("disc_u2"),
            None,
            tx_u2,
            k_u2,
            now,
        )
        .await
        .expect("başka kullanıcı 3. odaya katılabilmeli");

        // İlk kullanıcı 1. odadan çıkınca 3. odaya katılabilmeli
        room1.lock().await.remove_player(&pid1);
        let (tx3_ok, _rx3_ok) = mpsc::channel(16);
        let (k3_ok, _kr3_ok) = oneshot::channel();
        let _ = join_room(
            &rooms,
            "d:inst-3",
            Some("Miraç"),
            None,
            Some("disc_u1"),
            None,
            tx3_ok,
            k3_ok,
            now,
        )
        .await
        .expect("boşalan kota sonrası 3. odaya katılım");
    }

    #[tokio::test]
    async fn api_token_govde_zaman_asimi_408() {
        assert_eq!(TOKEN_BODY_TIMEOUT, Duration::from_secs(5));

        let (discord, mock_state) = mock_discord_client_full().await;
        let mut state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));
        state.token_body_timeout = Duration::from_millis(150);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let mut stream = TcpStream::connect(addr).await.expect("tcp bağlantı");
        // 64 bayt vaat edip yalnız 11 bayt göndererek slowloris benzetimi yap
        let partial_req = concat!(
            "POST /api/token HTTP/1.1\r\n",
            "Host: localhost\r\n",
            "Content-Type: application/json\r\n",
            "Content-Length: 64\r\n",
            "\r\n",
            "{\"code\":\"ab"
        );
        stream
            .write_all(partial_req.as_bytes())
            .await
            .expect("kısmi gövde yazımı");
        stream.flush().await.expect("flush");

        let mut buf = [0u8; 512];
        let n = tokio::time::timeout(Duration::from_secs(3), stream.read(&mut buf))
            .await
            .expect("yanıt zaman aşımına uğramamalı")
            .expect("yanıt okuma");
        let resp = String::from_utf8_lossy(&buf[..n]);
        assert!(
            resp.starts_with("HTTP/1.1 408"),
            "beklenen 408 yanıtı, gelen: {resp:?}"
        );
        assert_eq!(mock_state.token_calls.load(Ordering::SeqCst), 0);
    }

    async fn ws_connect(addr: SocketAddr) -> (TcpStream, Vec<u8>) {
        let mut stream = TcpStream::connect(addr).await.expect("ws tcp bağlantı");
        let req = concat!(
            "GET /ws HTTP/1.1\r\n",
            "Host: localhost\r\n",
            "Upgrade: websocket\r\n",
            "Connection: Upgrade\r\n",
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n",
            "Sec-WebSocket-Version: 13\r\n",
            "\r\n"
        );
        stream
            .write_all(req.as_bytes())
            .await
            .expect("ws upgrade yazımı");
        stream.flush().await.expect("ws upgrade flush");

        let mut buf = Vec::new();
        let mut tmp = [0u8; 512];
        let header_end = tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n".as_slice()) {
                    return pos + 4;
                }
                let n = stream.read(&mut tmp).await.expect("ws el sıkışma okuma");
                assert!(n > 0, "ws el sıkışma erken kapandı");
                buf.extend_from_slice(&tmp[..n]);
            }
        })
        .await
        .expect("ws el sıkışma zaman aşımı");

        let header = String::from_utf8_lossy(&buf[..header_end]);
        assert!(
            header.starts_with("HTTP/1.1 101"),
            "beklenen 101 yanıtı, gelen: {header:?}"
        );
        buf.drain(..header_end);
        (stream, buf)
    }

    async fn ws_send_text(stream: &mut TcpStream, text: &str) {
        let payload = text.as_bytes();
        let mask: [u8; 4] = [0x12, 0x34, 0x56, 0x78];
        let mut frame = Vec::with_capacity(payload.len() + 14);
        frame.push(0x81);
        if payload.len() < 126 {
            frame.push(0x80 | (payload.len() as u8));
        } else {
            let len = u16::try_from(payload.len()).expect("test yükü < 64 KB");
            frame.push(0x80 | 126);
            frame.extend_from_slice(&len.to_be_bytes());
        }
        frame.extend_from_slice(&mask);
        for (i, &b) in payload.iter().enumerate() {
            frame.push(b ^ mask[i % 4]);
        }
        stream.write_all(&frame).await.expect("ws çerçeve yazımı");
        stream.flush().await.expect("ws çerçeve flush");
    }

    async fn ws_read_frame(stream: &mut TcpStream, buf: &mut Vec<u8>) -> Option<(u8, Vec<u8>)> {
        let mut tmp = [0u8; 512];
        tokio::time::timeout(Duration::from_secs(3), async {
            while buf.len() < 2 {
                match stream.read(&mut tmp).await {
                    Ok(0) | Err(_) => return None,
                    Ok(n) => buf.extend_from_slice(&tmp[..n]),
                }
            }
            let opcode = buf[0] & 0x0f;
            let len_code = (buf[1] & 0x7f) as usize;
            let (header_len, payload_len) = if len_code < 126 {
                (2, len_code)
            } else if len_code == 126 {
                while buf.len() < 4 {
                    match stream.read(&mut tmp).await {
                        Ok(0) | Err(_) => return None,
                        Ok(n) => buf.extend_from_slice(&tmp[..n]),
                    }
                }
                (4, u16::from_be_bytes([buf[2], buf[3]]) as usize)
            } else {
                while buf.len() < 10 {
                    match stream.read(&mut tmp).await {
                        Ok(0) | Err(_) => return None,
                        Ok(n) => buf.extend_from_slice(&tmp[..n]),
                    }
                }
                let len = u64::from_be_bytes(buf[2..10].try_into().unwrap()) as usize;
                (10, len)
            };
            let total = header_len + payload_len;
            while buf.len() < total {
                match stream.read(&mut tmp).await {
                    Ok(0) | Err(_) => return None,
                    Ok(n) => buf.extend_from_slice(&tmp[..n]),
                }
            }
            let payload = buf[header_len..total].to_vec();
            buf.drain(..total);
            Some((opcode, payload))
        })
        .await
        .expect("ws çerçeve okuma zaman aşımı")
    }

    #[tokio::test]
    async fn web_modu_env_ve_join_kabul_red() {
        // 1) KAHVEHANE_WEB_MODE ortam değişkeni ayrıştırması
        {
            let _lock = env_lock().lock().await;
            {
                let _g = EnvGuard::set(&[(WEB_MODE_ENV, None)]);
                assert!(web_mode_from_env());
            }
            for on_val in ["", "1", "on", "ON", " 1 "] {
                let _g = EnvGuard::set(&[(WEB_MODE_ENV, Some(on_val))]);
                assert!(web_mode_from_env(), "açık olmalı: {on_val:?}");
            }
            for off_val in ["0", "off", "OFF", " Off ", " 0 "] {
                let _g = EnvGuard::set(&[(WEB_MODE_ENV, Some(off_val))]);
                assert!(!web_mode_from_env(), "kapalı olmalı: {off_val:?}");
            }
        }

        // 2) web_mode = false: web join (mode yok ve mode="web") reddedilir, Discord join kabul edilir
        let (discord, _mock_state) = mock_discord_client_full().await;
        let closed_rooms = Arc::new(Mutex::new(RoomStore::new()));
        let mut closed_state = AppState::new(Arc::clone(&closed_rooms), Some(discord));
        closed_state.web_mode = false;

        let l_closed = TcpListener::bind("127.0.0.1:0").await.expect("bind kapalı");
        let addr_closed = l_closed.local_addr().expect("addr kapalı");
        tokio::spawn(async move {
            let _ = axum::serve(
                l_closed,
                build_router(closed_state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        for payload in [
            r#"{"t":"join","name":"Ali"}"#,
            r#"{"t":"join","mode":"web","name":"Veli"}"#,
        ] {
            let (mut stream, mut buf) = ws_connect(addr_closed).await;
            ws_send_text(&mut stream, payload).await;
            let (opcode, raw) = ws_read_frame(&mut stream, &mut buf)
                .await
                .expect("join_hata çerçevesi bekleniyordu");
            assert_eq!(opcode, 0x1);
            let msg: Value = serde_json::from_slice(&raw).expect("join_hata JSON");
            assert_eq!(msg["t"], "join_hata");
            assert_eq!(msg["mesaj"], JOIN_ERR_WEB_DISABLED);

            let closed = ws_read_frame(&mut stream, &mut buf).await;
            assert!(
                matches!(closed, None | Some((0x8, _))),
                "bağlantı kapatılmalıydı, gelen: {closed:?}"
            );
        }
        {
            let web_world = Arc::clone(
                closed_rooms
                    .lock()
                    .await
                    .rooms
                    .get(WEB_ROOM_KEY)
                    .expect("web odası"),
            );
            assert!(web_world.lock().await.is_empty());
        }

        // Discord yolu web_mode kapalıyken çalışmaya devam etmeli
        {
            let (mut stream, mut buf) = ws_connect(addr_closed).await;
            ws_send_text(
                &mut stream,
                r#"{"t":"join","mode":"discord","access_token":"tok_ok","instance_id":"inst-1:abc"}"#,
            )
            .await;
            let (opcode, raw) = ws_read_frame(&mut stream, &mut buf)
                .await
                .expect("discord welcome bekleniyordu");
            assert_eq!(opcode, 0x1);
            let msg: Value = serde_json::from_slice(&raw).expect("discord welcome JSON");
            assert_eq!(msg["t"], "welcome");
            assert_eq!(msg["name"], "Miraç");
        }

        // 3) web_mode = true: web join kabul edilir
        let open_state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), None);
        assert!(open_state.web_mode);

        let l_open = TcpListener::bind("127.0.0.1:0").await.expect("bind açık");
        let addr_open = l_open.local_addr().expect("addr açık");
        tokio::spawn(async move {
            let _ = axum::serve(
                l_open,
                build_router(open_state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        for (payload, expected_name) in [
            (r#"{"t":"join","name":"Ali"}"#, "Ali"),
            (r#"{"t":"join","mode":"web","name":"Veli"}"#, "Veli"),
        ] {
            let (mut stream, mut buf) = ws_connect(addr_open).await;
            ws_send_text(&mut stream, payload).await;
            let (opcode, raw) = ws_read_frame(&mut stream, &mut buf)
                .await
                .expect("web welcome bekleniyordu");
            assert_eq!(opcode, 0x1);
            let msg: Value = serde_json::from_slice(&raw).expect("web welcome JSON");
            assert_eq!(msg["t"], "welcome");
            assert_eq!(msg["name"], expected_name);
        }
    }

    fn walk_to(world: &mut World, pid: &str, target_x: f64, target_z: f64, t: &mut Instant) {
        for _ in 0..12 {
            *t += Duration::from_millis(250);
            world.handle_move(pid, target_x, target_z, 0.0, "walk", *t);
        }
    }

    fn sit_at_table0(world: &mut World, pid: &str, seat: usize) {
        let mut t = Instant::now() + Duration::from_secs(1);
        walk_to(world, pid, 6.0, 5.0, &mut t);
        match seat {
            0 => {
                walk_to(world, pid, 6.0, -4.5, &mut t);
                walk_to(world, pid, 2.4, -4.5, &mut t);
            }
            1 => {
                walk_to(world, pid, 6.0, -4.5, &mut t);
                walk_to(world, pid, 0.0, -4.5, &mut t);
                walk_to(world, pid, 0.0, -2.0, &mut t);
            }
            2 => {
                walk_to(world, pid, 2.4, 1.0, &mut t);
            }
            3 => {
                walk_to(world, pid, 6.0, -2.0, &mut t);
            }
            _ => panic!("geçersiz koltuk: {seat}"),
        }
        assert!(
            world.handle_sit(pid, 0, seat).is_some(),
            "masa 0 koltuk {seat} oturma başarısız"
        );
    }

    fn sit_at_lounge3(world: &mut World, pid: &str) {
        let mut t = Instant::now() + Duration::from_secs(1);
        walk_to(world, pid, 0.0, 5.0, &mut t);
        walk_to(world, pid, 6.0, -8.9, &mut t);
        walk_to(world, pid, 8.4, -8.9, &mut t);
        assert!(
            world.handle_sit_salon(pid, 3).is_some(),
            "salon koltuk 3 oturma başarısız"
        );
    }

    async fn ws_read_until_type(
        stream: &mut TcpStream,
        buf: &mut Vec<u8>,
        expected_t: &str,
    ) -> Value {
        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                let (opcode, raw) = ws_read_frame(stream, buf)
                    .await
                    .expect("ws çerçevesi bekleniyordu");
                if opcode != 0x1 {
                    continue;
                }
                let msg: Value = serde_json::from_slice(&raw).expect("ws JSON");
                if msg["t"] == expected_t {
                    return msg;
                }
            }
        })
        .await
        .expect("beklenen ws mesajı zaman aşımına uğradı")
    }

    async fn wait_for_calls(counter: &Arc<std::sync::atomic::AtomicUsize>, target: usize) {
        tokio::time::timeout(Duration::from_secs(2), async {
            while counter.load(Ordering::SeqCst) < target {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("beklenen Discord API çağrı sayısına ulaşılamadı");
    }

    async fn spawn_discord_test_server_with_neg_ttl(
        interval: Option<Duration>,
        neg_ttl: Option<Duration>,
    ) -> (
        SocketAddr,
        Arc<Mutex<RoomStore>>,
        crate::discord::test_helpers::MockDiscordState,
    ) {
        let (mock_base, mock_state) = spawn_mock_discord_full().await;
        let cfg = {
            let _lock = env_lock().lock().await;
            let _guard = EnvGuard::set(&[
                ("DISCORD_CLIENT_ID", Some("test_app")),
                ("DISCORD_CLIENT_SECRET", Some("test_secret")),
                ("DISCORD_BOT_TOKEN", Some("test_bot_token")),
                ("DISCORD_API_BASE", Some(&mock_base)),
            ]);
            DiscordConfig::from_env().expect("cfg")
        };
        let mut client = DiscordClient::new(cfg);
        if let Some(ttl) = neg_ttl {
            client = client.with_neg_instance_cache_ttl(ttl);
        }
        let rooms = Arc::new(Mutex::new(RoomStore::new()));
        let mut state = AppState::new(Arc::clone(&rooms), Some(Arc::new(client)));
        if let Some(iv) = interval {
            state.participant_check_interval = iv;
            state.participant_missing_confirm = iv;
        }
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("test bind");
        let addr = listener.local_addr().expect("test addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });
        (addr, rooms, mock_state)
    }

    async fn spawn_discord_test_server(
        interval: Option<Duration>,
    ) -> (
        SocketAddr,
        Arc<Mutex<RoomStore>>,
        crate::discord::test_helpers::MockDiscordState,
    ) {
        spawn_discord_test_server_with_neg_ttl(interval, None).await
    }

    async fn join_ws_discord(
        addr: SocketAddr,
        token: &str,
        instance_id: &str,
    ) -> (TcpStream, Vec<u8>, String) {
        let (mut stream, mut buf) = ws_connect(addr).await;
        let join_msg = format!(
            r#"{{"t":"join","mode":"discord","access_token":"{token}","instance_id":"{instance_id}"}}"#
        );
        ws_send_text(&mut stream, &join_msg).await;
        let welcome = ws_read_until_type(&mut stream, &mut buf, "welcome").await;
        let pid = welcome["id"].as_str().expect("welcome id").to_owned();
        (stream, buf, pid)
    }

    async fn setup_ws_discord_okey_game(
        addr: SocketAddr,
        rooms: &Arc<Mutex<RoomStore>>,
        instance_id: &str,
    ) -> (Arc<Mutex<World>>, Vec<(TcpStream, Vec<u8>, String)>) {
        let mut clients = Vec::with_capacity(SEAT_COUNT);
        for tok in ["tok_u1", "tok_u2", "tok_u3", "tok_u4"] {
            clients.push(join_ws_discord(addr, tok, instance_id).await);
        }
        let room_key = format!("d:{instance_id}");
        let world_arc = {
            let store = rooms.lock().await;
            Arc::clone(store.rooms.get(&room_key).expect("Discord odası bulunmalı"))
        };
        let deliveries = {
            let mut world = world_arc.lock().await;
            for (seat, (_, _, pid)) in clients.iter().enumerate() {
                sit_at_table0(&mut world, pid, seat);
            }
            let dels = world.handle_okey_start(&clients[0].2, 0, false, Instant::now());
            assert!(world.has_active_okey_game());
            dels
        };
        for d in deliveries {
            deliver(d);
        }
        (world_arc, clients)
    }

    #[tokio::test]
    async fn discord_katilimci_ayrildi_aninda_bozulma_ve_listede_olan_degisiklik_yok() {
        // 1) Listede olan oyuncular: ipucu gelince değişiklik yok, oyun sürer
        {
            let (addr, rooms, mock_state) = spawn_discord_test_server(None).await;
            mock_state.set_instance_users("inst-stay", &["10001", "10002", "10003", "10004"]);
            let (world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-stay").await;

            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            wait_for_calls(&mock_state.verify_calls, before + 1).await;
            tokio::time::sleep(Duration::from_millis(40)).await;

            let world = world_arc.lock().await;
            assert!(world.has_active_okey_game());
            assert!(world.has_discord_player("10002"));
        }

        // 2) Listede olmayan bağlı oturan oyuncu: ilk eksik bozmaz; otomatik 2. kontrolde bozulur ve soketine kick gider
        {
            let (addr, rooms, mock_state) =
                spawn_discord_test_server(Some(Duration::from_millis(120))).await;
            mock_state.set_instance_users("inst-leave", &["10001", "10002", "10003", "10004"]);
            let (world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-leave").await;

            mock_state.set_instance_users("inst-leave", &["10001", "10003", "10004"]);
            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;

            // İlk eksik kontrolde henüz bozulma olmamalı
            wait_for_calls(&mock_state.verify_calls, before + 1).await;
            tokio::time::sleep(Duration::from_millis(30)).await;
            assert!(world_arc.lock().await.has_active_okey_game());

            // Otomatik planlanan 2. kontrol bozmayı tetiklemeli
            let boz0 = {
                let c = &mut clients[0];
                ws_read_until_type(&mut c.0, &mut c.1, "okey_bozuldu").await
            };
            assert_eq!(boz0["masa"], 0);
            assert_eq!(boz0["neden"], "ayrildi");
            assert_eq!(boz0["oyuncu_adi"], "Oyuncu2");
            assert!(boz0["defter"].is_object());

            let boz2 = {
                let c = &mut clients[2];
                ws_read_until_type(&mut c.0, &mut c.1, "okey_bozuldu").await
            };
            assert_eq!(boz2["neden"], "ayrildi");
            assert_eq!(boz2["oyuncu_adi"], "Oyuncu2");

            // Hâlâ bağlı olan Oyuncu2 soketine join_hata + kapanış (kick) gitmeli; hayalet kalmamalı
            let kick_msg = {
                let c = &mut clients[1];
                ws_read_until_type(&mut c.0, &mut c.1, "join_hata").await
            };
            assert_eq!(kick_msg["mesaj"], crate::world::KICK_ERR_DISCORD_LEFT);
            let closed = {
                let c = &mut clients[1];
                ws_read_frame(&mut c.0, &mut c.1).await
            };
            assert!(
                matches!(closed, None | Some((0x8, _))),
                "kovulan oyuncunun soketi kapanmalıydı, gelen: {closed:?}"
            );

            let world = world_arc.lock().await;
            assert!(!world.has_active_okey_game());
            assert!(!world.has_discord_player("10002"));
        }

        // 3) Kopma anında kontrol: listede yoksa iki ardışık doğrulamayla 15/30 sn beklemeden bozulma
        {
            let (addr, rooms, mock_state) =
                spawn_discord_test_server(Some(Duration::from_millis(120))).await;
            mock_state.set_instance_users("inst-disc", &["10001", "10002", "10003", "10004"]);
            let (world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-disc").await;

            mock_state.set_instance_users("inst-disc", &["10001", "10003", "10004"]);
            // Oyuncu 2 bağlantısını kapatır
            let _dropped = clients.remove(1);
            drop(_dropped);

            let boz = {
                let c = &mut clients[0];
                ws_read_until_type(&mut c.0, &mut c.1, "okey_bozuldu").await
            };
            assert_eq!(boz["masa"], 0);
            assert_eq!(boz["neden"], "ayrildi");
            assert_eq!(boz["oyuncu_adi"], "Oyuncu2");
            assert!(boz["defter"].is_object());
            assert!(!world_arc.lock().await.has_active_okey_game());
        }

        // 4) Kopma anında oyuncu hâlâ Discord listesindeyse anında bozulmaz (15+30 sn kuralı sürer)
        {
            let (addr, rooms, mock_state) = spawn_discord_test_server(None).await;
            mock_state.set_instance_users("inst-disc-stay", &["10001", "10002", "10003", "10004"]);
            let (world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-disc-stay").await;

            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            let _dropped = clients.remove(1);
            drop(_dropped);
            wait_for_calls(&mock_state.verify_calls, before + 1).await;
            tokio::time::sleep(Duration::from_millis(40)).await;

            assert!(world_arc.lock().await.has_active_okey_game());
        }
    }

    #[tokio::test]
    async fn discord_katilimci_api_hatasi_ve_devre_acik_degisiklik_yok() {
        // 1) Discord API 500 hatası -> oyun bozulmaz
        {
            let (addr, rooms, mock_state) = spawn_discord_test_server(None).await;
            mock_state.set_instance_users("inst-err-500", &["10001", "10002", "10003", "10004"]);
            let (world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-err-500").await;

            mock_state.set_instance_status("inst-err-500", StatusCode::INTERNAL_SERVER_ERROR);
            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            wait_for_calls(&mock_state.verify_calls, before + 1).await;
            tokio::time::sleep(Duration::from_millis(40)).await;

            assert!(world_arc.lock().await.has_active_okey_game());
        }

        // 2) Discord API 429 (devre kesici açılır) -> oyun bozulmaz ve devre açıkken API'ye gidilmez
        {
            let (addr, rooms, mock_state) =
                spawn_discord_test_server(Some(Duration::from_millis(50))).await;
            mock_state.set_instance_users("inst-err-429", &["10001", "10002", "10003", "10004"]);
            let (world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-err-429").await;

            mock_state.set_instance_status("inst-err-429", StatusCode::TOO_MANY_REQUESTS);
            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            wait_for_calls(&mock_state.verify_calls, before + 1).await;
            tokio::time::sleep(Duration::from_millis(80)).await;

            // Devre açıkken ikinci ipucu API'ye gitmemeli ve oyuncu listeden çıkarılmış olsa bile oyun bozulmamalı
            mock_state.set_instance_users("inst-err-429", &["10001", "10003", "10004"]);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            tokio::time::sleep(Duration::from_millis(60)).await;

            assert_eq!(mock_state.verify_calls.load(Ordering::SeqCst), before + 1);
            assert!(world_arc.lock().await.has_active_okey_game());
        }
    }

    #[tokio::test]
    async fn discord_katilimci_debounce_bes_ipucu_tek_cagri_ve_birlestirme() {
        assert_eq!(PARTICIPANT_CHECK_INTERVAL, Duration::from_secs(2));
        assert_eq!(PARTICIPANT_MISSING_CONFIRM, Duration::from_secs(2));

        // 1) Varsayılan 2 sn pencerede 5 ipucu -> yalnız 1 API çağrısı
        {
            let (addr, rooms, mock_state) = spawn_discord_test_server(None).await;
            mock_state.set_instance_users("inst-deb", &["10001", "10002", "10003", "10004"]);
            let (_world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-deb").await;

            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            for _ in 0..5 {
                ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            tokio::time::sleep(Duration::from_millis(150)).await;

            assert_eq!(
                mock_state.verify_calls.load(Ordering::SeqCst) - before,
                1,
                "2 sn içinde 5 ipucu yalnız 1 Discord API çağrısı yapmalı"
            );
        }

        // 2) Kısa aralıkla arada gelen 4 ipucu pencere sonunda tek çağrıda birleştirilir,
        //    ilk eksik sonrası otomatik 2. doğrulama çağrısı ile masa bozulur
        {
            let (addr, rooms, mock_state) =
                spawn_discord_test_server(Some(Duration::from_millis(150))).await;
            mock_state.set_instance_users("inst-coal", &["10001", "10002", "10003", "10004"]);
            let (_world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-coal").await;

            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            wait_for_calls(&mock_state.verify_calls, before + 1).await;

            // Pencere içinde oyuncu ayrılır ve 4 ipucu peş peşe gelir -> tek birleştirilmiş ilk-eksik + 1 otomatik doğrulama
            mock_state.set_instance_users("inst-coal", &["10001", "10003", "10004"]);
            for _ in 0..4 {
                ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            }

            let boz = {
                let c = &mut clients[0];
                ws_read_until_type(&mut c.0, &mut c.1, "okey_bozuldu").await
            };
            assert_eq!(boz["neden"], "ayrildi");
            assert_eq!(boz["oyuncu_adi"], "Oyuncu2");
            assert_eq!(
                mock_state.verify_calls.load(Ordering::SeqCst) - before,
                3,
                "ilk kontrol + birleştirilmiş ilk-eksik + otomatik doğrulama toplam 3 çağrı olmalı"
            );
        }
    }

    #[tokio::test]
    async fn discord_katilimci_okey_disi_oyuncu_ve_web_modu_yok_sayilir() {
        // 1) Okey dışı (salon koltuğundaki) oyuncu listeden çıkarsa bozulma olmaz
        {
            let (addr, rooms, mock_state) = spawn_discord_test_server(None).await;
            mock_state.set_instance_users(
                "inst-salon",
                &["10001", "10002", "10003", "10004", "10005"],
            );
            let (world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-salon").await;
            let (_s5, _b5, pid5) = join_ws_discord(addr, "tok_u5", "inst-salon").await;
            {
                let mut world = world_arc.lock().await;
                sit_at_lounge3(&mut world, &pid5);
            }

            // Salon oyuncusu (10005) Discord'dan çıkar; 4 okey oyuncusu listede
            mock_state.set_instance_users("inst-salon", &["10001", "10002", "10003", "10004"]);
            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            wait_for_calls(&mock_state.verify_calls, before + 1).await;
            tokio::time::sleep(Duration::from_millis(40)).await;

            let world = world_arc.lock().await;
            assert!(world.has_active_okey_game());
            assert!(world.has_discord_player("10005"));
        }

        // 2) Aktif okey oyunu olmayan odada ipucu bozulma veya API çağrısı üretmez
        {
            let (addr, rooms, mock_state) = spawn_discord_test_server(None).await;
            mock_state.set_instance_users("inst-no-game", &["10005"]);
            let (mut s5, _b5, _pid5) = join_ws_discord(addr, "tok_u5", "inst-no-game").await;
            let before = mock_state.verify_calls.load(Ordering::SeqCst);

            mock_state.set_instance_users("inst-no-game", &[]);
            ws_send_text(&mut s5, r#"{"t":"katilimci_degisti"}"#).await;
            tokio::time::sleep(Duration::from_millis(80)).await;

            assert_eq!(mock_state.verify_calls.load(Ordering::SeqCst), before);
            let world_arc = Arc::clone(
                rooms
                    .lock()
                    .await
                    .rooms
                    .get("d:inst-no-game")
                    .expect("oda bulunmalı"),
            );
            assert!(world_arc.lock().await.has_discord_player("10005"));
        }

        // 3) Web modunda ipucu ve kopma Discord API'ye gitmez, oyun etkilenmez
        {
            let (addr, rooms, mock_state) = spawn_discord_test_server(None).await;
            let mut web_clients = Vec::with_capacity(SEAT_COUNT);
            for i in 1..=SEAT_COUNT {
                let (mut stream, mut buf) = ws_connect(addr).await;
                ws_send_text(&mut stream, &format!(r#"{{"t":"join","name":"Web{i}"}}"#)).await;
                let welcome = ws_read_until_type(&mut stream, &mut buf, "welcome").await;
                let pid = welcome["id"].as_str().expect("web welcome id").to_owned();
                web_clients.push((stream, buf, pid));
            }
            let web_world = Arc::clone(
                rooms
                    .lock()
                    .await
                    .rooms
                    .get(WEB_ROOM_KEY)
                    .expect("web odası"),
            );
            {
                let mut world = web_world.lock().await;
                for (seat, (_, _, pid)) in web_clients.iter().enumerate() {
                    sit_at_table0(&mut world, pid, seat);
                }
                world.handle_okey_start(&web_clients[0].2, 0, false, Instant::now());
                assert!(world.has_active_okey_game());
            }

            assert_eq!(mock_state.verify_calls.load(Ordering::SeqCst), 0);
            ws_send_text(&mut web_clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            let _dropped = web_clients.remove(1);
            drop(_dropped);
            tokio::time::sleep(Duration::from_millis(100)).await;

            assert_eq!(mock_state.verify_calls.load(Ordering::SeqCst), 0);
            assert!(web_world.lock().await.has_active_okey_game());
        }
    }

    #[tokio::test]
    async fn discord_404_tek_sefer_bozmaz_ve_iki_ardisik_bozar() {
        // 1) Tek 404 bozmaz; ikinci taze kontrolde liste dönerse oyun sürer
        {
            let (addr, rooms, mock_state) = spawn_discord_test_server_with_neg_ttl(
                Some(Duration::from_millis(80)),
                Some(Duration::from_millis(100)),
            )
            .await;
            mock_state.set_instance_users("inst-404-rec", &["10001", "10002", "10003", "10004"]);
            let (world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-404-rec").await;

            mock_state.set_instance_status("inst-404-rec", StatusCode::NOT_FOUND);
            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            wait_for_calls(&mock_state.verify_calls, before + 1).await;
            tokio::time::sleep(Duration::from_millis(30)).await;
            assert!(world_arc.lock().await.has_active_okey_game());

            // 2. taze kontrol öncesi Discord yeniden 200 döner -> bozulma olmamalı
            mock_state.set_instance_users("inst-404-rec", &["10001", "10002", "10003", "10004"]);
            wait_for_calls(&mock_state.verify_calls, before + 2).await;
            tokio::time::sleep(Duration::from_millis(40)).await;
            assert!(world_arc.lock().await.has_active_okey_game());
        }

        // 2) İki ardışık taze 404 masayı bozar ve bağlı tetikleyici sokete kick gider
        {
            let (addr, rooms, mock_state) = spawn_discord_test_server_with_neg_ttl(
                Some(Duration::from_millis(80)),
                Some(Duration::from_millis(100)),
            )
            .await;
            mock_state.set_instance_users("inst-404-twice", &["10001", "10002", "10003", "10004"]);
            let (world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-404-twice").await;

            mock_state.set_instance_status("inst-404-twice", StatusCode::NOT_FOUND);
            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            wait_for_calls(&mock_state.verify_calls, before + 1).await;
            tokio::time::sleep(Duration::from_millis(30)).await;
            assert!(world_arc.lock().await.has_active_okey_game());

            // Otomatik 2. taze 404 bozmayı tetikler
            let boz = {
                let c = &mut clients[1];
                ws_read_until_type(&mut c.0, &mut c.1, "okey_bozuldu").await
            };
            assert_eq!(boz["neden"], "ayrildi");
            assert_eq!(boz["oyuncu_adi"], "Oyuncu1");

            let kick_msg = {
                let c = &mut clients[0];
                ws_read_until_type(&mut c.0, &mut c.1, "join_hata").await
            };
            assert_eq!(kick_msg["mesaj"], crate::world::KICK_ERR_DISCORD_LEFT);
            let closed = {
                let c = &mut clients[0];
                ws_read_frame(&mut c.0, &mut c.1).await
            };
            assert!(matches!(closed, None | Some((0x8, _))));
            assert!(!world_arc.lock().await.has_active_okey_game());
        }
    }

    #[tokio::test]
    async fn discord_atlanan_kontrol_en_cok_bir_tekrar_ve_429_join_izolasyonu() {
        // 1) Sürekli 500 -> debounce aralığı sonrası en çok 1 tekrar (sonsuz döngü yok)
        {
            let (addr, rooms, mock_state) =
                spawn_discord_test_server(Some(Duration::from_millis(70))).await;
            mock_state.set_instance_users("inst-retry-cap", &["10001", "10002", "10003", "10004"]);
            let (world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-retry-cap").await;

            mock_state.set_instance_status("inst-retry-cap", StatusCode::INTERNAL_SERVER_ERROR);
            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;

            wait_for_calls(&mock_state.verify_calls, before + 2).await;
            tokio::time::sleep(Duration::from_millis(220)).await;
            assert_eq!(
                mock_state.verify_calls.load(Ordering::SeqCst) - before,
                2,
                "atlanan kontrol en çok 1 kez tekrarlanmalı (toplam 2 çağrı)"
            );
            assert!(world_arc.lock().await.has_active_okey_game());
        }

        // 2) İlk kontrol 500 ile atlanır, tek tekrar iyileşen yanıtı yakalar ve doğrulama ile bozar
        {
            let (addr, rooms, mock_state) =
                spawn_discord_test_server(Some(Duration::from_millis(80))).await;
            mock_state.set_instance_users("inst-retry-ok", &["10001", "10002", "10003", "10004"]);
            let (world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-retry-ok").await;

            mock_state.set_instance_status("inst-retry-ok", StatusCode::INTERNAL_SERVER_ERROR);
            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            wait_for_calls(&mock_state.verify_calls, before + 1).await;

            mock_state.set_instance_users("inst-retry-ok", &["10001", "10003", "10004"]);
            let boz = {
                let c = &mut clients[0];
                ws_read_until_type(&mut c.0, &mut c.1, "okey_bozuldu").await
            };
            assert_eq!(boz["neden"], "ayrildi");
            assert_eq!(boz["oyuncu_adi"], "Oyuncu2");
            assert!(!world_arc.lock().await.has_active_okey_game());
        }

        // 3) Katılımcı route 429'u yeni Discord WS join yolunu Busy yapmamalı
        {
            let (addr, rooms, mock_state) =
                spawn_discord_test_server(Some(Duration::from_millis(50))).await;
            mock_state.set_instance_users("inst-429-iso", &["10001", "10002", "10003", "10004"]);
            mock_state.set_instance_users("inst-join-ok", &["10005"]);
            let (_world_arc, mut clients) =
                setup_ws_discord_okey_game(addr, &rooms, "inst-429-iso").await;

            mock_state.set_instance_status("inst-429-iso", StatusCode::TOO_MANY_REQUESTS);
            let before = mock_state.verify_calls.load(Ordering::SeqCst);
            ws_send_text(&mut clients[0].0, r#"{"t":"katilimci_degisti"}"#).await;
            wait_for_calls(&mock_state.verify_calls, before + 1).await;
            tokio::time::sleep(Duration::from_millis(80)).await;

            // Katılımcı route askıdayken yeni bir Discord oyuncusu başka odaya sorunsuz katılabilmeli
            let (_s5, _b5, pid5) = join_ws_discord(addr, "tok_u5", "inst-join-ok").await;
            assert!(!pid5.is_empty());
        }
    }

    #[tokio::test]
    async fn ws_ping_pong_hiz_siniri_ve_join_sarti() {
        assert_eq!(CLIENT_PING_MIN_INTERVAL, Duration::from_millis(500));

        let mut state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), None);
        state.client_ping_min_interval = Duration::from_millis(100);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let (mut stream, mut buf) = ws_connect(addr).await;

        // Join öncesi ping yok sayılır (pong dönmez)
        ws_send_text(&mut stream, r#"{"t":"ping","id":1}"#).await;
        ws_send_text(&mut stream, r#"{"t":"join","name":"Pinger"}"#).await;
        let (opcode, raw) = ws_read_frame(&mut stream, &mut buf)
            .await
            .expect("ilk yanıt welcome bekleniyordu");
        assert_eq!(opcode, 0x1);
        let first: Value = serde_json::from_slice(&raw).expect("welcome JSON");
        assert_eq!(first["t"], "welcome");

        // Join sonrası geçerli ping -> aynı id ile pong
        ws_send_text(&mut stream, r#"{"t":"ping","id":42}"#).await;
        let pong1 = ws_read_until_type(&mut stream, &mut buf, "pong").await;
        assert_eq!(pong1["id"], 42);

        // Aralık dolmadan ikinci ping yok sayılır; aralık sonrası yeni ping kabul edilir
        ws_send_text(&mut stream, r#"{"t":"ping","id":43}"#).await;
        tokio::time::sleep(Duration::from_millis(120)).await;
        ws_send_text(&mut stream, r#"{"t":"ping","id":44}"#).await;
        let pong2 = ws_read_until_type(&mut stream, &mut buf, "pong").await;
        assert_eq!(pong2["id"], 44);
    }

    #[tokio::test]
    async fn ws_25hz_move_ve_eylem_mesajlari_limiti_asmaz() {
        assert_eq!(TICK_MS, 40);
        assert_eq!(MAX_MSG_PER_SEC, 30);

        let mut state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), None);
        state.client_ping_min_interval = Duration::from_millis(80);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let (mut stream, mut buf) = ws_connect(addr).await;
        ws_send_text(&mut stream, r#"{"t":"join","name":"Kosucu"}"#).await;
        let _welcome = ws_read_until_type(&mut stream, &mut buf, "welcome").await;
        let _state = ws_read_until_type(&mut stream, &mut buf, "state").await;

        // 1 join + 25 move + 1 ping = 27 <= MAX_MSG_PER_SEC (30): ping hâlâ yanıtlanmalı
        for i in 0..25 {
            let x = (i as f64) * 0.05;
            ws_send_text(
                &mut stream,
                &format!(r#"{{"t":"move","x":{x:.3},"z":9.0,"ry":0.0,"anim":"walk"}}"#),
            )
            .await;
        }
        ws_send_text(&mut stream, r#"{"t":"ping","id":99}"#).await;
        let pong = ws_read_until_type(&mut stream, &mut buf, "pong").await;
        assert_eq!(pong["id"], 99);

        // 3 move daha -> toplam 30/sn sınırına ulaşılır; sonraki ping (31.) hız sınırından düşer
        for i in 0..3 {
            let x = 1.5 + (i as f64) * 0.05;
            ws_send_text(
                &mut stream,
                &format!(r#"{{"t":"move","x":{x:.3},"z":9.0,"ry":0.0,"anim":"walk"}}"#),
            )
            .await;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        ws_send_text(&mut stream, r#"{"t":"ping","id":100}"#).await;
        let dropped = tokio::time::timeout(
            Duration::from_millis(120),
            ws_read_until_type(&mut stream, &mut buf, "pong"),
        )
        .await;
        assert!(
            dropped.is_err(),
            "MAX_MSG_PER_SEC aşıldığında ek ping yok sayılmalıydı"
        );
    }

    #[tokio::test]
    async fn admin_env_ve_web_modunda_admin_tamamen_kapali() {
        use crate::world::{parse_admin_discord_ids, ADMIN_DISCORD_IDS_ENV};

        let admins = {
            let _lock = env_lock().lock().await;
            let _guard = EnvGuard::set(&[(
                ADMIN_DISCORD_IDS_ENV,
                Some("  900000000000000001 , bozuk , 900000000000000002 "),
            )]);
            let from_env = admin_discord_ids_from_env();
            assert_eq!(from_env.len(), 2);
            assert!(from_env.contains("900000000000000001"));
            assert!(from_env.contains("900000000000000002"));
            let _empty = EnvGuard::set(&[(ADMIN_DISCORD_IDS_ENV, Some("   "))]);
            assert!(admin_discord_ids_from_env().is_empty());
            from_env
        };
        assert_eq!(
            admins,
            parse_admin_discord_ids("900000000000000001,900000000000000002")
        );

        // RoomStore: env'de admin ID'leri olsa bile "web" odasında admin tamamen kapalıdır
        let rooms = Arc::new(Mutex::new(RoomStore::with_timing_dev_and_admins(
            OkeyTiming::default(),
            false,
            admins,
        )));
        let state = AppState::new(Arc::clone(&rooms), None);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        // Web istemcisi sahte admin/discord_id alanları ve admin ID adıyla katılır
        let (mut s1, mut b1) = ws_connect(addr).await;
        ws_send_text(
            &mut s1,
            r#"{"t":"join","mode":"web","name":"900000000000000001","admin":true,"ben_admin":true,"discord_id":"900000000000000001"}"#,
        )
        .await;
        let w1 = ws_read_until_type(&mut s1, &mut b1, "welcome").await;
        let pid1 = w1["id"].as_str().expect("p1 id").to_owned();
        let st1 = ws_read_until_type(&mut s1, &mut b1, "state").await;
        assert!(st1.get("ben_admin").is_none());
        assert!(st1.get("engellenenler").is_none());

        // 2. web oyuncusu masaya otursun
        let (mut s2, mut b2) = ws_connect(addr).await;
        ws_send_text(&mut s2, r#"{"t":"join","name":"Masadaki"}"#).await;
        let w2 = ws_read_until_type(&mut s2, &mut b2, "welcome").await;
        let pid2 = w2["id"].as_str().expect("p2 id").to_owned();
        let web_world = Arc::clone(
            rooms
                .lock()
                .await
                .rooms
                .get(WEB_ROOM_KEY)
                .expect("web odası"),
        );
        {
            let mut w = web_world.lock().await;
            assert!(!w.is_admin(&pid1));
            sit_at_table0(&mut w, &pid2, 0);
        }

        // Web modunda tüm admin komutları sessizce yok sayılır
        ws_send_text(
            &mut s1,
            &format!(r#"{{"t":"admin_kaldir","hedef":"{pid2}"}}"#),
        )
        .await;
        ws_send_text(
            &mut s1,
            r#"{"t":"admin_engelle","hedef_discord_id":"900000000000000002","engelle":true}"#,
        )
        .await;
        ws_send_text(
            &mut s1,
            &format!(r#"{{"t":"admin_oturt","masa":0,"koltuk":0,"hedef":"{pid1}"}}"#),
        )
        .await;
        ws_send_text(&mut s1, r#"{"t":"admin_boz","masa":0}"#).await;
        ws_send_text(&mut s1, r#"{"t":"admin_bot_ekle","masa":0,"adet":2}"#).await;
        ws_send_text(&mut s1, r#"{"t":"admin_bot_kaldir","masa":0}"#).await;

        // Ping göndererek önceki mesajların işlendiğini senkronize et; arada admin cevabı olmamalı
        ws_send_text(&mut s1, r#"{"t":"ping","id":77}"#).await;
        let pong = ws_read_until_type(&mut s1, &mut b1, "pong").await;
        assert_eq!(pong["id"], 77);

        // Masadaki oyuncu hâlâ koltuğunda (hiçbir admin komutu etki etmedi)
        let st_after = web_world
            .lock()
            .await
            .build_state_broadcast()
            .expect("state");
        let st_val: Value = serde_json::from_str(&st_after.payload).expect("state JSON");
        assert!(st_val.get("ben_admin").is_none());
        let p2_snap = st_val["players"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == pid2)
            .expect("p2 snapshot");
        assert_eq!(p2_snap["seat"], 0);
    }

    #[tokio::test]
    async fn discord_join_hata_kalici_alani_dogrulama() {
        let (discord, _mock_state) = mock_discord_client_full().await;
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));
        let ip_limiter = Arc::clone(&state.ip_limiter);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        async fn discord_join_expect_error(addr: SocketAddr, payload: &str) -> Value {
            let (mut stream, mut buf) = ws_connect(addr).await;
            ws_send_text(&mut stream, payload).await;
            let (opcode, raw) = ws_read_frame(&mut stream, &mut buf)
                .await
                .expect("join_hata çerçevesi bekleniyordu");
            assert_eq!(opcode, 0x1);
            let msg: Value = serde_json::from_slice(&raw).expect("join_hata JSON");
            let closed = ws_read_frame(&mut stream, &mut buf).await;
            assert!(
                matches!(closed, None | Some((0x8, _))),
                "bağlantı kapatılmalıydı, gelen: {closed:?}"
            );
            msg
        }

        // 1) fetch_me -> Unauthorized (401) => kalici: true
        let unauth = discord_join_expect_error(
            addr,
            r#"{"t":"join","mode":"discord","access_token":"tok_wrong","instance_id":"inst-1:abc"}"#,
        )
        .await;
        assert_eq!(unauth["t"], "join_hata");
        assert_eq!(unauth["mesaj"], JOIN_ERR_DISCORD);
        assert_eq!(unauth["kalici"], true);

        // 2) fetch_me -> InvalidInput (geçersiz jeton biçimi) => kalici: true
        let invalid_tok = discord_join_expect_error(
            addr,
            r#"{"t":"join","mode":"discord","access_token":"tok with space","instance_id":"inst-1:abc"}"#,
        )
        .await;
        assert_eq!(invalid_tok["t"], "join_hata");
        assert_eq!(invalid_tok["mesaj"], JOIN_ERR_DISCORD);
        assert_eq!(invalid_tok["kalici"], true);

        // 3) fetch_me -> Busy (429 hız sınırı) => kalici: false
        let busy = discord_join_expect_error(
            addr,
            r#"{"t":"join","mode":"discord","access_token":"tok_429_user","instance_id":"inst-1:abc"}"#,
        )
        .await;
        assert_eq!(busy["t"], "join_hata");
        assert_eq!(busy["mesaj"], JOIN_ERR_DISCORD);
        assert_eq!(busy["kalici"], false);

        // 4) verify_instance başarısızlığı (500 Upstream) => kalici: false
        let verify_err = discord_join_expect_error(
            addr,
            r#"{"t":"join","mode":"discord","access_token":"tok_ok","instance_id":"inst-500"}"#,
        )
        .await;
        assert_eq!(verify_err["t"], "join_hata");
        assert_eq!(verify_err["mesaj"], JOIN_ERR_DISCORD);
        assert_eq!(verify_err["kalici"], false);

        // 5) IP hız sınırı aşıldığında => kalici: false
        {
            let loopback: IpAddr = "127.0.0.1".parse().expect("loopback ip");
            let now = Instant::now();
            let mut limiter = ip_limiter.lock().await;
            while limiter.check_and_record(loopback, now) {}
        }
        let rate_limited = discord_join_expect_error(
            addr,
            r#"{"t":"join","mode":"discord","access_token":"tok_u1","instance_id":"inst-1:abc"}"#,
        )
        .await;
        assert_eq!(rate_limited["t"], "join_hata");
        assert_eq!(rate_limited["mesaj"], JOIN_ERR_DISCORD);
        assert_eq!(rate_limited["kalici"], false);
    }

    #[test]
    fn ip_tablosu_hepsi_sinirdayken_lru_tahliye() {
        let t0 = Instant::now();
        let mut limiter = IpRateLimiter::with_limits(2, IP_RATE_MAX_ENTRIES);
        let oldest = IpAddr::V4(std::net::Ipv4Addr::new(10, 0, 0, 0));

        // 4096 girdinin tamamını sınıra (2/2) doldur
        for i in 0..IP_RATE_MAX_ENTRIES {
            let ip = IpAddr::V4(std::net::Ipv4Addr::new(
                10,
                0,
                (i / 256) as u8,
                (i % 256) as u8,
            ));
            let ts = t0 + Duration::from_millis((i * 2) as u64);
            assert!(limiter.check_and_record(ip, ts));
            assert!(limiter.check_and_record(ip, ts + Duration::from_millis(1)));
            assert!(limiter.is_limited(ip, ts + Duration::from_millis(1)));
        }
        assert_eq!(limiter.entries.len(), IP_RATE_MAX_ENTRIES);

        // 4097. IP hepsi sınırdayken reddedilmemeli; en eski kayıt (10.0.0.0) düşmeli
        let newcomer = IpAddr::V4(std::net::Ipv4Addr::new(10, 1, 0, 1));
        let t_new = t0 + Duration::from_secs(20);
        assert!(limiter.check_and_record(newcomer, t_new));
        assert_eq!(limiter.entries.len(), IP_RATE_MAX_ENTRIES);
        assert!(!limiter.entries.contains_key(&oldest));
        assert!(limiter.entries.contains_key(&newcomer));

        // Fail-open değil: yeni IP de kendi sınırına ulaşınca engellenmeli
        assert!(limiter.check_and_record(newcomer, t_new + Duration::from_millis(1)));
        assert!(!limiter.check_and_record(newcomer, t_new + Duration::from_millis(2)));
    }

    #[tokio::test]
    async fn auth_fail_uc_basarisizlik_kilidi_ve_sure_dolunca_acilir() {
        assert_eq!(AUTH_FAIL_LIMIT, 5);
        assert_eq!(AUTH_FAIL_WINDOW, Duration::from_secs(10 * 60));

        // 1) Birim: 5 başarısızlık 10 dk boyunca kilitler, süre dolunca açılır
        let t0 = Instant::now();
        let ip_unit: IpAddr = "198.51.100.30".parse().unwrap();
        let fail_lim = Arc::new(AuthFailLimiter::with_limits_and_window(
            AUTH_FAIL_LIMIT,
            AUTH_FAIL_WINDOW,
            16,
        ));
        for i in 0..(AUTH_FAIL_LIMIT - 1) {
            let ts = t0 + Duration::from_secs(i as u64);
            let res = fail_lim
                .try_reserve(ip_unit, ts)
                .expect("limit altı rezerv izinli olmalı");
            res.record_failure(ts);
            assert!(!fail_lim.is_limited(ip_unit, ts + Duration::from_millis(1)));
        }
        let ts_last = t0 + Duration::from_secs((AUTH_FAIL_LIMIT - 1) as u64);
        fail_lim
            .try_reserve(ip_unit, ts_last)
            .expect("son rezerv")
            .record_failure(ts_last);
        assert!(fail_lim.is_limited(ip_unit, ts_last + Duration::from_secs(1)));
        // Pencere boyunca hatalar sayılı kalır: aralık dolunca aynı anda yalnız tek deneme geçer
        let near_end = t0 + AUTH_FAIL_WINDOW - Duration::from_secs(1);
        assert_eq!(fail_lim.counts(ip_unit, near_end), (AUTH_FAIL_LIMIT, 0));
        let probe = fail_lim.try_reserve(ip_unit, near_end).expect("tek deneme");
        assert!(fail_lim.is_limited(ip_unit, near_end));
        drop(probe);
        assert!(!fail_lim.is_limited(ip_unit, t0 + AUTH_FAIL_WINDOW));

        // 2) Uçtan uca: 3 /api/token (invalid_grant) + 2 WS fetch_me (401) -> 5 başarısızlıkta iki uç da Discord'a gitmeden reddedilir
        let (discord, mock_state) = mock_discord_client_full().await;
        let mut state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));
        state.client_ip_header = Some(HeaderName::from_static("x-forwarded-for"));

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        async fn ws_connect_with_xff(addr: SocketAddr, xff: &str) -> (TcpStream, Vec<u8>) {
            let mut stream = TcpStream::connect(addr).await.expect("ws tcp bağlantı");
            let req = format!(
                concat!(
                    "GET /ws HTTP/1.1\r\n",
                    "Host: localhost\r\n",
                    "Upgrade: websocket\r\n",
                    "Connection: Upgrade\r\n",
                    "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n",
                    "Sec-WebSocket-Version: 13\r\n",
                    "x-forwarded-for: {}\r\n",
                    "\r\n"
                ),
                xff
            );
            stream.write_all(req.as_bytes()).await.expect("ws yazım");
            stream.flush().await.expect("ws flush");

            let mut buf = Vec::new();
            let mut tmp = [0u8; 512];
            let header_end = tokio::time::timeout(Duration::from_secs(3), async {
                loop {
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n".as_slice()) {
                        return pos + 4;
                    }
                    let n = stream.read(&mut tmp).await.expect("ws okuma");
                    assert!(n > 0, "ws el sıkışma erken kapandı");
                    buf.extend_from_slice(&tmp[..n]);
                }
            })
            .await
            .expect("ws zaman aşımı");
            let header = String::from_utf8_lossy(&buf[..header_end]);
            assert!(header.starts_with("HTTP/1.1 101"), "101 bekleniyordu: {header:?}");
            buf.drain(..header_end);
            (stream, buf)
        }

        let http = reqwest::Client::new();
        for code in ["bad_code_a", "bad_code_b", "bad_code_c"] {
            let r = http
                .post(format!("http://{addr}/api/token"))
                .header("x-forwarded-for", "198.51.100.30")
                .json(&serde_json::json!({ "code": code }))
                .send()
                .await
                .expect("token bad code");
            assert_eq!(r.status(), reqwest::StatusCode::BAD_GATEWAY);
        }
        assert_eq!(mock_state.token_calls.load(Ordering::SeqCst), 3);

        // 4. ve 5. başarısızlık: WS Discord join'de geçersiz jeton (401)
        for tok in ["tok_wrong_lock_1", "tok_wrong_lock_2"] {
            let (mut s, mut b) = ws_connect_with_xff(addr, "198.51.100.30").await;
            ws_send_text(
                &mut s,
                &format!(
                    r#"{{"t":"join","mode":"discord","access_token":"{tok}","instance_id":"inst-1:abc"}}"#
                ),
            )
            .await;
            let err_msg = ws_read_until_type(&mut s, &mut b, "join_hata").await;
            assert_eq!(err_msg["kalici"], true);
        }
        assert_eq!(mock_state.me_calls.load(Ordering::SeqCst), 2);

        // Kilitli IP: /api/token Discord'a gitmeden 429 döner
        let r_locked = http
            .post(format!("http://{addr}/api/token"))
            .header("x-forwarded-for", "198.51.100.30")
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("kilitli token");
        assert_eq!(r_locked.status(), reqwest::StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(mock_state.token_calls.load(Ordering::SeqCst), 3);

        // Kilitli IP: WS Discord join de Discord'a gitmeden reddedilir
        {
            let (mut s, mut b) = ws_connect_with_xff(addr, "198.51.100.30").await;
            ws_send_text(
                &mut s,
                r#"{"t":"join","mode":"discord","access_token":"tok_ok","instance_id":"inst-1:abc"}"#,
            )
            .await;
            let err_msg = ws_read_until_type(&mut s, &mut b, "join_hata").await;
            assert_eq!(err_msg["mesaj"], JOIN_ERR_DISCORD);
            assert_eq!(err_msg["kalici"], false);
        }
        assert_eq!(mock_state.me_calls.load(Ordering::SeqCst), 2);

        // Farklı IP etkilenmez: hem /api/token hem WS join çalışır
        let r_other = http
            .post(format!("http://{addr}/api/token"))
            .header("x-forwarded-for", "198.51.100.31")
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("diğer IP token");
        assert_eq!(r_other.status(), reqwest::StatusCode::OK);
        assert_eq!(mock_state.token_calls.load(Ordering::SeqCst), 4);

        {
            let (mut s, mut b) = ws_connect_with_xff(addr, "198.51.100.31").await;
            ws_send_text(
                &mut s,
                r#"{"t":"join","mode":"discord","access_token":"tok_ok","instance_id":"inst-1:abc"}"#,
            )
            .await;
            let welcome = ws_read_until_type(&mut s, &mut b, "welcome").await;
            assert_eq!(welcome["name"], "Miraç");
        }
        assert_eq!(mock_state.me_calls.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn auth_fail_kilitliyken_aralikta_tek_deneme_gecer_ve_basari_kilidi_cozer() {
        let ip: IpAddr = "198.51.100.77".parse().unwrap();
        let lim = Arc::new(AuthFailLimiter::new(5));
        let t0 = Instant::now();
        for _ in 0..5 {
            lim.try_reserve(ip, t0).expect("rezerv").record_failure(t0);
        }
        assert!(lim.try_reserve(ip, t0 + Duration::from_secs(4)).is_none());

        // Aralık dolunca tek deneme; o sürerken ikincisi geçmez, başarısızsa aralık yeniden başlar
        let t1 = t0 + AUTH_FAIL_PROBE_INTERVAL;
        let probe = lim.try_reserve(ip, t1).expect("tek deneme");
        assert!(lim.try_reserve(ip, t1).is_none());
        probe.record_failure(t1);
        assert_eq!(lim.counts(ip, t1), (5, 0));
        assert!(lim.try_reserve(ip, t1 + Duration::from_secs(4)).is_none());

        // Saldırı üst sınırı: bir dakikada en çok 12 deneme
        let mut passed = 0;
        for s in 0..60 {
            let t = t1 + Duration::from_secs(s);
            if let Some(res) = lim.try_reserve(ip, t) {
                res.record_failure(t);
                passed += 1;
            }
        }
        assert!(passed <= 12, "geçen deneme: {passed}");

        // Başarılı takas bir hatayı siler, kilit hemen açılır
        let t2 = t1 + Duration::from_secs(60);
        lim.forgive_one(ip, t2);
        assert_eq!(lim.counts(ip, t2), (4, 0));
        assert!(!lim.is_limited(ip, t2));
        // Kilitli değilken hata silinmez; yeniden kilitlenince de aralık dolmadan gevşemez
        lim.forgive_one(ip, t2);
        assert_eq!(lim.counts(ip, t2), (4, 0));
        lim.try_reserve(ip, t2).expect("rezerv").record_failure(t2);
        lim.forgive_one(ip, t2 + Duration::from_secs(59));
        assert_eq!(lim.counts(ip, t2), (5, 0));

        // Sonuçsuz deneme aralığı başlatır; gönderilmeyen ve başarılı deneme tüketmez
        let t3 = t2 + AUTH_FAIL_PROBE_INTERVAL;
        lim.try_reserve(ip, t3).expect("gitmeyen").cancel_unsent();
        lim.try_reserve(ip, t3).expect("başarılı").succeed();
        drop(lim.try_reserve(ip, t3).expect("sonuçsuz"));
        assert!(lim.try_reserve(ip, t3 + Duration::from_secs(4)).is_none());
        let t4 = t3 + AUTH_FAIL_PROBE_INTERVAL;
        assert!(!lim.is_limited(ip, t4));
        lim.prune_expired(t4 + AUTH_FAIL_WINDOW);
        let st = lim.state.lock().unwrap();
        assert!(st.probes.is_empty() && st.forgiven.is_empty() && st.pending.is_empty());
    }

    #[tokio::test]
    async fn ortak_ip_kilitliyken_taninan_oyuncu_girer_bozuk_istek_kotayi_yemez() {
        let (discord, mock_state) = mock_discord_client_full().await;
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));
        let auth_fail = Arc::clone(&state.auth_fail_limiter);
        let ip_limiter = Arc::clone(&state.ip_limiter);
        let ip_success = Arc::clone(&state.ip_success_limiter);
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });
        let http = reqwest::Client::new();
        let loopback: IpAddr = "127.0.0.1".parse().unwrap();
        let post = |body: serde_json::Value| {
            http.post(format!("http://{addr}/api/token")).json(&body).send()
        };

        // Bozuk istekler ortak kotaya yazılmaz
        for _ in 0..3 {
            let r = post(serde_json::json!({ "code": "" })).await.expect("bozuk");
            assert_eq!(r.status(), reqwest::StatusCode::BAD_REQUEST);
        }
        assert!(ip_limiter.lock().await.entries.is_empty());

        // Aynı bozuk kodun önbellekten dönen tekrarı tek hata sayılır
        for _ in 0..3 {
            let r = post(serde_json::json!({ "code": "bad_same" })).await.expect("kod");
            assert_eq!(r.status(), reqwest::StatusCode::BAD_GATEWAY);
        }
        assert_eq!(auth_fail.counts(loopback, Instant::now()), (1, 0));

        // Oyuncu jetonunu aldı; ardından aynı IP'den gelen hatalar IP'yi kilitledi
        let r = post(serde_json::json!({ "code": "good_code" })).await.expect("takas");
        assert_eq!(r.status(), reqwest::StatusCode::OK);
        // (ilk hata yukarıdaki bad_same; kilitli değilken başarı hatayı silmez)
        for i in 1..AUTH_FAIL_LIMIT {
            let r = post(serde_json::json!({ "code": format!("bad_{i}") })).await.expect("kod");
            assert_eq!(r.status(), reqwest::StatusCode::BAD_GATEWAY);
        }
        assert!(auth_fail.is_limited(loopback, Instant::now()));

        let join = |tok: &str| {
            format!(
                r#"{{"t":"join","mode":"discord","access_token":"{tok}","instance_id":"inst-1:abc"}}"#
            )
        };
        // Tanınmayan jeton Discord'a gitmeden reddedilir, tanınan girer
        let me_before = mock_state.me_calls.load(Ordering::SeqCst);
        let (mut s, mut b) = ws_connect(addr).await;
        ws_send_text(&mut s, &join("tok_u1")).await;
        assert_eq!(ws_read_until_type(&mut s, &mut b, "join_hata").await["kalici"], false);
        assert_eq!(mock_state.me_calls.load(Ordering::SeqCst), me_before);
        let (mut s, mut b) = ws_connect(addr).await;
        ws_send_text(&mut s, &join("tok_ok")).await;
        assert_eq!(ws_read_until_type(&mut s, &mut b, "welcome").await["name"], "Miraç");

        // Başarı tavanı dolunca tanınan jeton da Discord'a gitmez
        {
            let mut lim = ip_success.lock().await;
            while lim.check_and_record(loopback, Instant::now()) {}
        }
        let me_before = mock_state.me_calls.load(Ordering::SeqCst);
        let (mut s, mut b) = ws_connect(addr).await;
        ws_send_text(&mut s, &join("tok_ok")).await;
        assert_eq!(ws_read_until_type(&mut s, &mut b, "join_hata").await["kalici"], false);
        assert_eq!(mock_state.me_calls.load(Ordering::SeqCst), me_before);
    }

    #[tokio::test]
    async fn tek_jeton_tavani_dolduramaz_ve_devre_acikken_ip_kotasi_yanmaz() {
        let (discord, mock_state) = mock_discord_client_full().await;
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(Arc::clone(&discord)));
        let ip: IpAddr = "198.51.100.90".parse().unwrap();

        // Sahte instance ile aynı jeton: ilk doğrulama + 10 tanınan kullanım, sonrası Discord'a gitmez
        for _ in 0..30 {
            let res = verify_discord_join(&state, &discord, ip, "tok_ok", "inst-yok").await;
            assert_eq!(res.err(), Some(false));
        }
        let used = 1 + crate::discord::KNOWN_TOKEN_LIMIT;
        assert_eq!(mock_state.me_calls.load(Ordering::SeqCst), used);
        let count = |lim: &IpRateLimiter| lim.entries.get(&ip).map_or(0, |t| t.len());
        assert_eq!(count(&*state.ip_success_limiter.lock().await), used);
        assert!(state.ip_limiter.lock().await.entries.is_empty());

        // IP kotası doluyken reddedilen istek kilitli IP'nin deneme aralığını tüketmez
        let now = Instant::now();
        for _ in 0..AUTH_FAIL_LIMIT {
            let res = state.auth_fail_limiter.try_reserve(ip, now).expect("rezerv");
            res.record_failure(now);
        }
        let later = now + AUTH_FAIL_PROBE_INTERVAL;
        while state.ip_limiter.lock().await.check_and_record(ip, later) {}
        assert!(state.reserve_discord_call(ip, later).await.is_none());
        assert!(!state.auth_fail_limiter.is_limited(ip, later));

        // Devre açık: ne tanınmayan ne tanınan jeton IP sayaçlarını tüketir
        let (discord, mock_state) = mock_discord_client_full().await;
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(Arc::clone(&discord)));
        assert!(discord.exchange_code("good_code").await.is_ok());
        assert_eq!(discord.fetch_me("tok_429").await, Err(DiscordError::Busy));
        let me_before = mock_state.me_calls.load(Ordering::SeqCst);
        for tok in ["tok_u1", "tok_u1", "tok_ok", "tok_ok"] {
            let res = verify_discord_join(&state, &discord, ip, tok, "inst-1:abc").await;
            assert_eq!(res.err(), Some(false));
        }
        assert_eq!(mock_state.me_calls.load(Ordering::SeqCst), me_before);
        assert!(state.ip_limiter.lock().await.entries.is_empty());
        assert!(state.ip_success_limiter.lock().await.entries.is_empty());
        assert!(state.auth_fail_limiter.is_empty());

        // /api/token de 503 döner (istemci yeniden dener) ve kotayı yakmaz
        let ip_limiter = Arc::clone(&state.ip_limiter);
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });
        let r = reqwest::Client::new()
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("devre açık");
        assert_eq!(r.status(), reqwest::StatusCode::SERVICE_UNAVAILABLE);
        assert!(ip_limiter.lock().await.entries.is_empty());
    }

    #[tokio::test]
    async fn ws_kota_dolunca_en_eski_bos_soket_tahliye_edilir() {
        let ip: IpAddr = "198.51.100.60".parse().unwrap();
        let other: IpAddr = "198.51.100.61".parse().unwrap();
        let t0 = Instant::now();
        let later = t0 + WS_PREJOIN_EVICT_MIN_AGE;

        // IP kotası: genç soket ve doğrulanan soket tahliye edilmez, en eski boş olan edilir
        let lim = Arc::new(WsConnLimiter::with_limits(2, 10, 100));
        let a = lim.try_acquire_prejoin_at(ip, t0).expect("a");
        let b = lim.try_acquire_prejoin_at(ip, t0).expect("b");
        assert!(lim.try_acquire_prejoin_at(ip, t0).is_none());
        assert!(lim.mark_joining(a.slot));
        let c = lim.try_acquire_prejoin_at(ip, later).expect("b'nin yeri");
        assert!(!lim.mark_joining(b.slot));
        b.evict.notified().await;
        drop(b);
        assert_eq!(lim.prejoin_counts(ip), (2, 2));
        assert!(lim.mark_joining(c.slot));
        assert!(lim.try_acquire_prejoin_at(ip, later).is_none());
        let ja = a.promote_to_joined();
        assert_eq!(lim.prejoin_counts(ip), (1, 1));
        drop((ja, c));
        assert_eq!(lim.prejoin_counts(ip), (0, 0));

        // Küresel kota: en çok boş soketi olan IP'den düşer
        let glob = Arc::new(WsConnLimiter::with_limits(8, 3, 100));
        let single = glob.try_acquire_prejoin_at(other, t0).expect("tek");
        let _m1 = glob.try_acquire_prejoin_at(ip, t0).expect("m1");
        let _m2 = glob.try_acquire_prejoin_at(ip, t0).expect("m2");
        let _n = glob
            .try_acquire_prejoin_at("198.51.100.62".parse().unwrap(), later)
            .expect("yeni");
        assert!(glob.mark_joining(single.slot));
        assert_eq!(glob.prejoin_counts(ip), (3, 1));

        // Uçtan uca: boş soketler kotayı doldurmuşken yeni oyuncu girer, en eski soket kapanır
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), None);
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });
        let mut idle = Vec::new();
        for _ in 0..WS_PREJOIN_PER_IP {
            idle.push(ws_connect(addr).await);
        }
        tokio::time::sleep(WS_PREJOIN_EVICT_MIN_AGE + Duration::from_millis(100)).await;
        let (mut s, mut b) = ws_connect(addr).await;
        ws_send_text(&mut s, r#"{"t":"join","name":"Yeni"}"#).await;
        ws_read_until_type(&mut s, &mut b, "welcome").await;
        // JOIN_TIMEOUT (5 sn) dolmadan kapanmalı
        tokio::time::timeout(Duration::from_secs(2), async {
            let mut buf = [0u8; 256];
            while !matches!(idle[0].0.read(&mut buf).await, Ok(0) | Err(_)) {}
        })
        .await
        .expect("en eski boş soket kapanmalı");
    }

    #[tokio::test]
    async fn auth_fail_429_ve_500_sayilmaz() {
        let (discord, _mock_state) = mock_discord_client_full().await;
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));
        let auth_fail_limiter = Arc::clone(&state.auth_fail_limiter);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let loopback: IpAddr = "127.0.0.1".parse().unwrap();

        // 4 kez Discord 429 (Busy) alan WS join başarısızlık sayılmamalı
        for _ in 0..4 {
            let (mut s, mut b) = ws_connect(addr).await;
            ws_send_text(
                &mut s,
                r#"{"t":"join","mode":"discord","access_token":"tok_429_user","instance_id":"inst-1:abc"}"#,
            )
            .await;
            let err_msg = ws_read_until_type(&mut s, &mut b, "join_hata").await;
            assert_eq!(err_msg["kalici"], false);
        }
        assert!(!auth_fail_limiter.is_limited(loopback, Instant::now()));
        assert!(auth_fail_limiter.is_empty());

        // 4 kez Discord 500 (Upstream) alan /api/token başarısızlık sayılmamalı
        let http = reqwest::Client::new();
        for _ in 0..4 {
            let r = http
                .post(format!("http://{addr}/api/token"))
                .json(&serde_json::json!({ "code": "server_err_code" }))
                .send()
                .await
                .expect("500 token");
            assert_eq!(r.status(), reqwest::StatusCode::BAD_GATEWAY);
        }
        assert!(auth_fail_limiter.is_empty());

        // Geçerli istek hâlâ kabul edilmeli
        let r_ok = http
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("good token");
        assert_eq!(r_ok.status(), reqwest::StatusCode::OK);

        // /api/token Discord 429 (503) de başarısızlık sayılmamalı
        let r_429 = http
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "rate_limit_code" }))
            .send()
            .await
            .expect("429 token");
        assert_eq!(r_429.status(), reqwest::StatusCode::SERVICE_UNAVAILABLE);
        assert!(auth_fail_limiter.is_empty());
    }

    #[tokio::test]
    async fn auth_fail_invalid_grant_sayilir_invalid_client_sayilmaz() {
        let (discord, mock_state) = mock_discord_client_full().await;
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));
        let auth_fail_limiter = Arc::clone(&state.auth_fail_limiter);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let http = reqwest::Client::new();
        let loopback: IpAddr = "127.0.0.1".parse().unwrap();

        // invalid_client (400), 401 ve 403 -> Upstream, auth_fail_limiter saymaz
        for code in [
            "invalid_client_code",
            "invalid_client_code",
            "invalid_client_code",
            "invalid_client_code",
            "unauth_client_code",
            "forbidden_client_code",
        ] {
            let r = http
                .post(format!("http://{addr}/api/token"))
                .json(&serde_json::json!({ "code": code }))
                .send()
                .await
                .expect("yapılandırma hatası isteği");
            assert_eq!(r.status(), reqwest::StatusCode::BAD_GATEWAY);
        }
        assert!(auth_fail_limiter.is_empty());

        // IP hâlâ kilitli değil
        let r_ok = http
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("geçerli kod");
        assert_eq!(r_ok.status(), reqwest::StatusCode::OK);

        // 5 adet invalid_grant -> sayılır ve IP'yi kilitler
        for i in 0..AUTH_FAIL_LIMIT {
            let r = http
                .post(format!("http://{addr}/api/token"))
                .json(&serde_json::json!({ "code": format!("bad_ig_{i}") }))
                .send()
                .await
                .expect("invalid_grant isteği");
            assert_eq!(r.status(), reqwest::StatusCode::BAD_GATEWAY);
        }
        assert_eq!(auth_fail_limiter.counts(loopback, Instant::now()), (AUTH_FAIL_LIMIT, 0));

        let calls_before = mock_state.token_calls.load(Ordering::SeqCst);
        let r_locked = http
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("kilitli istek");
        assert_eq!(r_locked.status(), reqwest::StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(mock_state.token_calls.load(Ordering::SeqCst), calls_before);
    }

    #[tokio::test]
    async fn sinir_env_ayristirma_ve_sifir_kilidi_kapatir() {
        // 1) Env ayrıştırma: eksik/boş/geçersiz -> varsayılan; geçerli -> okunan; ip_rate/auth_fail 0 -> kapalı
        {
            let _lock = env_lock().lock().await;
            {
                let _g = EnvGuard::set(&[
                    (IP_RATE_LIMIT_ENV, None),
                    (AUTH_FAIL_LIMIT_ENV, None),
                    (WS_PREJOIN_PER_IP_ENV, None),
                    (WS_PREJOIN_GLOBAL_ENV, None),
                    (WS_MAX_GLOBAL_ENV, None),
                ]);
                assert_eq!(
                    ServerLimits::from_env(),
                    ServerLimits {
                        ip_rate_limit: 20,
                        auth_fail_limit: 5,
                        ws_prejoin_per_ip: 16,
                        ws_prejoin_global: 200,
                        ws_max_global: 2000,
                    }
                );
            }
            {
                let _g = EnvGuard::set(&[
                    (IP_RATE_LIMIT_ENV, Some(" 35 ")),
                    (AUTH_FAIL_LIMIT_ENV, Some(" 7 ")),
                    (WS_PREJOIN_PER_IP_ENV, Some("24")),
                    (WS_PREJOIN_GLOBAL_ENV, Some("300")),
                    (WS_MAX_GLOBAL_ENV, Some("4000")),
                ]);
                assert_eq!(
                    ServerLimits::from_env(),
                    ServerLimits {
                        ip_rate_limit: 35,
                        auth_fail_limit: 7,
                        ws_prejoin_per_ip: 24,
                        ws_prejoin_global: 300,
                        ws_max_global: 4000,
                    }
                );
            }
            {
                let _g = EnvGuard::set(&[
                    (IP_RATE_LIMIT_ENV, Some("gecersiz")),
                    (AUTH_FAIL_LIMIT_ENV, Some("bozuk")),
                    (WS_PREJOIN_PER_IP_ENV, Some("0")),
                    (WS_PREJOIN_GLOBAL_ENV, Some("-5")),
                    (WS_MAX_GLOBAL_ENV, Some("99999999999999999999999999999")),
                ]);
                assert_eq!(ServerLimits::from_env(), ServerLimits::default());
            }
            {
                let _g = EnvGuard::set(&[
                    (IP_RATE_LIMIT_ENV, Some("0")),
                    (AUTH_FAIL_LIMIT_ENV, Some("0")),
                    (WS_PREJOIN_PER_IP_ENV, Some("   ")),
                    (WS_PREJOIN_GLOBAL_ENV, Some("")),
                    (WS_MAX_GLOBAL_ENV, None),
                ]);
                assert_eq!(
                    ServerLimits::from_env(),
                    ServerLimits {
                        ip_rate_limit: 0,
                        auth_fail_limit: 0,
                        ws_prejoin_per_ip: WS_PREJOIN_PER_IP,
                        ws_prejoin_global: WS_PREJOIN_GLOBAL,
                        ws_max_global: WS_MAX_GLOBAL,
                    }
                );
            }
        }

        // Tutarlılık uyarısı (WS_MAX_GLOBAL < WS_PREJOIN_GLOBAL) ve boşta teşhis logu susturma
        assert!(ServerLimits {
            ws_max_global: 100,
            ws_prejoin_global: 200,
            ..ServerLimits::default()
        }
        .consistency_warning()
        .is_some());
        assert!(ServerLimits {
            ws_max_global: 200,
            ws_prejoin_global: 200,
            ..ServerLimits::default()
        }
        .consistency_warning()
        .is_none());
        assert_eq!(ip_diversity_log_line(0, 0), None);
        assert_eq!(
            ip_diversity_log_line(1, 2),
            Some("ip_cesitliligi: 1 farkli anahtar / 2 oyuncu".to_owned())
        );

        // 2) KAHVEHANE_AUTH_FAIL_LIMIT=0 iken kilit tamamen kapalı
        let lim_off = Arc::new(AuthFailLimiter::new(0));
        let ip: IpAddr = "198.51.100.77".parse().unwrap();
        let now = Instant::now();
        for _ in 0..10 {
            let r = lim_off
                .try_reserve(ip, now)
                .expect("limit=0 iken rezerv hep izinli");
            r.record_failure(now);
            assert!(!lim_off.is_limited(ip, now));
        }
        assert!(lim_off.is_empty());

        // Uçtan uca /api/token: limit=0 ile 6 invalid_grant sonrası bile IP kilitlenmez
        let (discord, _mock_state) = mock_discord_client_full().await;
        let state = AppState::with_limits(
            Arc::new(Mutex::new(RoomStore::new())),
            Some(discord),
            ServerLimits {
                auth_fail_limit: 0,
                ..ServerLimits::default()
            },
        );
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let http = reqwest::Client::new();
        for i in 0..6 {
            let r = http
                .post(format!("http://{addr}/api/token"))
                .json(&serde_json::json!({ "code": format!("bad_off_{i}") }))
                .send()
                .await
                .expect("kilit kapalı bad code");
            assert_eq!(r.status(), reqwest::StatusCode::BAD_GATEWAY);
        }
        let r_ok = http
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("kilit kapalı good code");
        assert_eq!(r_ok.status(), reqwest::StatusCode::OK);
    }

    #[tokio::test]
    async fn ws_conn_limiter_guard_sayaci_ve_sinirlar() {
        assert_eq!(WS_PREJOIN_PER_IP, 16);
        assert_eq!(WS_PREJOIN_GLOBAL, 200);
        assert_eq!(WS_MAX_GLOBAL, 2000);
        assert_eq!(JOIN_TIMEOUT, Duration::from_secs(5));
        assert_eq!(IP_DIVERSITY_LOG_INTERVAL, Duration::from_secs(10 * 60));

        // 1) Pre-join guard sayacı: IP başına 16 sınırı, IPv4-mapped/IPv6 /64 normalizasyonu ve Drop ile azalma
        let limiter = Arc::new(WsConnLimiter::new());
        let ip1: IpAddr = "198.51.100.50".parse().unwrap();
        let ip1_mapped: IpAddr = "::ffff:198.51.100.50".parse().unwrap();
        let mut guards = Vec::new();
        for i in 0..WS_PREJOIN_PER_IP {
            let target = if i % 2 == 0 { ip1 } else { ip1_mapped };
            guards.push(
                limiter
                    .try_acquire_prejoin(target)
                    .expect("sınır içi izinli"),
            );
        }
        assert_eq!(
            limiter.prejoin_counts(ip1),
            (WS_PREJOIN_PER_IP, WS_PREJOIN_PER_IP)
        );
        assert!(limiter.try_acquire_prejoin(ip1).is_none());
        assert!(limiter.try_acquire_prejoin(ip1_mapped).is_none());

        // Bir guard düşünce sayaç azalır ve yeni bağlantı kabul edilir
        guards.pop();
        assert_eq!(
            limiter.prejoin_counts(ip1),
            (WS_PREJOIN_PER_IP - 1, WS_PREJOIN_PER_IP - 1)
        );
        guards.push(
            limiter
                .try_acquire_prejoin(ip1)
                .expect("boşalan yer alınabilmeli"),
        );
        assert_eq!(
            limiter.prejoin_counts(ip1),
            (WS_PREJOIN_PER_IP, WS_PREJOIN_PER_IP)
        );

        // Join'e terfi pre-join yuvasını bırakır ve bağlı sayaca geçer
        let joined1 = guards.pop().unwrap().promote_to_joined();
        assert_eq!(
            limiter.prejoin_counts(ip1),
            (WS_PREJOIN_PER_IP - 1, WS_PREJOIN_PER_IP - 1)
        );
        assert_eq!(limiter.joined_ip_diversity(), (1, 1));
        let joined2 = guards.pop().unwrap().promote_to_joined();
        assert_eq!(limiter.joined_ip_diversity(), (1, 2));
        assert_eq!(
            format_ip_diversity_log(1, 2),
            "ip_cesitliligi: 1 farkli anahtar / 2 oyuncu"
        );

        drop(guards);
        assert_eq!(limiter.prejoin_counts(ip1), (0, 0));
        assert!(limiter.state.lock().unwrap().prejoin.is_empty());
        assert_eq!(limiter.joined_ip_diversity(), (1, 2));

        drop(joined1);
        assert_eq!(limiter.joined_ip_diversity(), (1, 1));
        drop(joined2);
        assert_eq!(limiter.joined_ip_diversity(), (0, 0));
        assert!(limiter.state.lock().unwrap().joined_per_ip.is_empty());

        // IPv6 /64 aynı kovada sayılır
        let v6_a: IpAddr = "2001:db8:1:2::1".parse().unwrap();
        let v6_b: IpAddr = "2001:db8:1:2::abcd".parse().unwrap();
        let v6_lim = Arc::new(WsConnLimiter::with_limits(2, 10, 100));
        let g1 = v6_lim.try_acquire_prejoin(v6_a).expect("v6 #1");
        let g2 = v6_lim.try_acquire_prejoin(v6_b).expect("v6 #2");
        assert!(v6_lim.try_acquire_prejoin(v6_a).is_none());
        let j1 = g1.promote_to_joined();
        let j2 = g2.promote_to_joined();
        assert_eq!(v6_lim.joined_ip_diversity(), (1, 2));
        assert!(v6_lim.try_acquire_prejoin(v6_b).is_some());
        drop((j1, j2));
        assert_eq!(v6_lim.joined_ip_diversity(), (0, 0));

        // 2) Küresel pre-join ve küresel toplam (MAX_GLOBAL) üst sınırları
        let g_lim = Arc::new(WsConnLimiter::with_limits(8, 3, 4));
        let a: IpAddr = "198.51.100.1".parse().unwrap();
        let b: IpAddr = "198.51.100.2".parse().unwrap();
        let c: IpAddr = "198.51.100.3".parse().unwrap();
        let ga1 = g_lim.try_acquire_prejoin(a).expect("a1");
        let ga2 = g_lim.try_acquire_prejoin(a).expect("a2");
        let gb1 = g_lim.try_acquire_prejoin(b).expect("b1");
        // prejoin_global=3 doldu
        assert!(g_lim.try_acquire_prejoin(c).is_none());
        // ga1 ve ga2 join olunca pre-join boşalır (1/3), toplam=3/4
        let _ja1 = ga1.promote_to_joined();
        let _ja2 = ga2.promote_to_joined();
        let _gc1 = g_lim
            .try_acquire_prejoin(c)
            .expect("pre-join boşalınca c kabul");
        // Artık prejoin(2) + joined(2) == max_global(4) -> 5. reddedilir
        assert!(g_lim.try_acquire_prejoin(c).is_none());
        drop(gb1);
        assert!(g_lim.try_acquire_prejoin(c).is_some());
    }

    #[tokio::test]
    async fn ws_prejoin_join_sonrasi_birakilir_ayni_ipden_20_oyuncu_ve_prejoin_red() {
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), None);
        let ws_limiter = Arc::clone(&state.ws_conn_limiter);
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let loopback: IpAddr = "127.0.0.1".parse().unwrap();

        // Aynı IP'den 20 oyuncu join olup eşzamanlı bağlı kalabilmeli (pre-join IP sınırı 16 olsa bile)
        let mut joined_conns = Vec::with_capacity(20);
        for i in 0..20 {
            let (mut stream, mut buf) = ws_connect(addr).await;
            ws_send_text(&mut stream, &format!(r#"{{"t":"join","name":"Oyuncu{i}"}}"#)).await;
            let welcome = ws_read_until_type(&mut stream, &mut buf, "welcome").await;
            assert_eq!(welcome["t"], "welcome");
            joined_conns.push((stream, buf));
        }
        assert_eq!(ws_limiter.prejoin_counts(loopback), (0, 0));
        assert_eq!(ws_limiter.joined_ip_diversity(), (1, 20));

        // 20 bağlı oyuncu varken aynı IP'den 16 join-öncesi bağlantı kabul edilir, 17. reddedilir (429)
        let mut prejoin_conns = Vec::with_capacity(WS_PREJOIN_PER_IP);
        for _ in 0..WS_PREJOIN_PER_IP {
            prejoin_conns.push(ws_connect(addr).await);
        }
        assert_eq!(
            ws_limiter.prejoin_counts(loopback),
            (WS_PREJOIN_PER_IP, WS_PREJOIN_PER_IP)
        );

        let mut extra = TcpStream::connect(addr).await.expect("17. pre-join tcp");
        let req = concat!(
            "GET /ws HTTP/1.1\r\n",
            "Host: localhost\r\n",
            "Upgrade: websocket\r\n",
            "Connection: Upgrade\r\n",
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n",
            "Sec-WebSocket-Version: 13\r\n",
            "\r\n"
        );
        extra.write_all(req.as_bytes()).await.expect("17. yazım");
        extra.flush().await.expect("17. flush");
        let mut buf = [0u8; 512];
        let n = tokio::time::timeout(Duration::from_secs(3), extra.read(&mut buf))
            .await
            .expect("17. yanıt zaman aşımı")
            .expect("17. yanıt okuma");
        let resp = String::from_utf8_lossy(&buf[..n]);
        assert!(
            resp.starts_with("HTTP/1.1 429"),
            "pre-join IP sınırı aşılınca 429 bekleniyordu, gelen: {resp:?}"
        );

        // Bir pre-join bağlantısı kapanınca guard düşer ve yeni bağlantı 101 ile kabul edilir
        prejoin_conns.pop();
        tokio::time::timeout(Duration::from_secs(2), async {
            while ws_limiter.prejoin_counts(loopback).1 >= WS_PREJOIN_PER_IP {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("kapanan pre-join sayacı düşürmeli");
        let reopened = ws_connect(addr).await;
        prejoin_conns.push(reopened);

        // Tüm bağlantılar kapanınca hem pre-join hem bağlı sayaçlar 0'a dönmeli
        drop(prejoin_conns);
        drop(joined_conns);
        tokio::time::timeout(Duration::from_secs(2), async {
            while ws_limiter.prejoin_counts(loopback).0 > 0
                || ws_limiter.joined_ip_diversity().1 > 0
            {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("tüm guardlar Drop ile sıfırlanmalı");
        assert_eq!(ws_limiter.prejoin_counts(loopback), (0, 0));
        assert_eq!(ws_limiter.joined_ip_diversity(), (0, 0));
    }

    #[tokio::test]
    async fn auth_fail_not_in_instance_taze_sayilir_onbellek_sayilmaz() {
        let (mock_base, mock_state) = spawn_mock_discord_full().await;
        let cfg = {
            let _lock = env_lock().lock().await;
            let _guard = EnvGuard::set(&[
                ("DISCORD_CLIENT_ID", Some("test_app")),
                ("DISCORD_CLIENT_SECRET", Some("test_secret")),
                ("DISCORD_BOT_TOKEN", Some("test_bot_token")),
                ("DISCORD_API_BASE", Some(&mock_base)),
            ]);
            DiscordConfig::from_env().expect("cfg")
        };
        let discord = Arc::new(
            DiscordClient::new(cfg).with_user_verify_window(Duration::from_millis(300)),
        );
        let state = AppState::new(Arc::new(Mutex::new(RoomStore::new())), Some(discord));
        let auth_fail_limiter = Arc::clone(&state.auth_fail_limiter);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let loopback: IpAddr = "127.0.0.1".parse().unwrap();

        // 1. taze NotInInstance -> IP auth-fail sayacına yazılmaz, user.id sınırına (1/2) sayılır
        {
            let (mut s, mut b) = ws_connect(addr).await;
            ws_send_text(
                &mut s,
                r#"{"t":"join","mode":"discord","access_token":"tok_ok","instance_id":"inst-missing-a"}"#,
            )
            .await;
            let err_msg = ws_read_until_type(&mut s, &mut b, "join_hata").await;
            assert_eq!(err_msg["mesaj"], JOIN_ERR_DISCORD);
            assert_eq!(err_msg["kalici"], false);
        }
        assert_eq!(mock_state.verify_calls.load(Ordering::SeqCst), 1);
        assert_eq!(auth_fail_limiter.counts(loopback, Instant::now()), (0, 0));

        // Aynı instance için negatif önbellek isabetleri Discord'a gitmez ve user.id sınırını tüketmez
        for _ in 0..2 {
            let (mut s, mut b) = ws_connect(addr).await;
            ws_send_text(
                &mut s,
                r#"{"t":"join","mode":"discord","access_token":"tok_ok","instance_id":"inst-missing-a"}"#,
            )
            .await;
            let err_msg = ws_read_until_type(&mut s, &mut b, "join_hata").await;
            assert_eq!(err_msg["kalici"], false);
        }
        assert_eq!(mock_state.verify_calls.load(Ordering::SeqCst), 1);
        assert_eq!(auth_fail_limiter.counts(loopback, Instant::now()), (0, 0));

        // 2. taze NotInInstance -> user.id sınırı (2/2) dolar, IP auth-fail yine 0 kalır
        {
            let (mut s, mut b) = ws_connect(addr).await;
            ws_send_text(
                &mut s,
                r#"{"t":"join","mode":"discord","access_token":"tok_ok","instance_id":"inst-missing-b"}"#,
            )
            .await;
            let err_msg = ws_read_until_type(&mut s, &mut b, "join_hata").await;
            assert_eq!(err_msg["kalici"], false);
        }
        assert_eq!(mock_state.verify_calls.load(Ordering::SeqCst), 2);
        assert_eq!(auth_fail_limiter.counts(loopback, Instant::now()), (0, 0));

        // 3. taze çağrı aynı user.id için pencere içinde Discord'a gitmeden geçici hatayla reddedilir
        {
            let (mut s, mut b) = ws_connect(addr).await;
            ws_send_text(
                &mut s,
                r#"{"t":"join","mode":"discord","access_token":"tok_ok","instance_id":"inst-1:abc"}"#,
            )
            .await;
            let err_msg = ws_read_until_type(&mut s, &mut b, "join_hata").await;
            assert_eq!(err_msg["mesaj"], JOIN_ERR_DISCORD);
            assert_eq!(err_msg["kalici"], false);
        }
        assert_eq!(mock_state.verify_calls.load(Ordering::SeqCst), 2);
        assert_eq!(auth_fail_limiter.counts(loopback, Instant::now()), (0, 0));

        // Aynı IP'deki farklı kullanıcı etkilenmez ve sorunsuz katılır
        mock_state.set_instance_users("inst-other-user", &["10001"]);
        {
            let (mut s, mut b) = ws_connect(addr).await;
            ws_send_text(
                &mut s,
                r#"{"t":"join","mode":"discord","access_token":"tok_u1","instance_id":"inst-other-user"}"#,
            )
            .await;
            let welcome = ws_read_until_type(&mut s, &mut b, "welcome").await;
            assert_eq!(welcome["name"], "Oyuncu1");
        }
        assert_eq!(mock_state.verify_calls.load(Ordering::SeqCst), 3);

        // Pencere süresi dolunca ilk kullanıcı yeniden verify yapıp katılabilir
        tokio::time::sleep(Duration::from_millis(350)).await;
        {
            let (mut s, mut b) = ws_connect(addr).await;
            ws_send_text(
                &mut s,
                r#"{"t":"join","mode":"discord","access_token":"tok_ok","instance_id":"inst-1:abc"}"#,
            )
            .await;
            let welcome = ws_read_until_type(&mut s, &mut b, "welcome").await;
            assert_eq!(welcome["name"], "Miraç");
        }
        assert_eq!(mock_state.verify_calls.load(Ordering::SeqCst), 4);
        assert_eq!(auth_fail_limiter.counts(loopback, Instant::now()), (0, 0));
    }

    #[tokio::test]
    async fn auth_fail_eszamanli_rezerv_limiti_asmaz() {
        // 1) Birim: recorded == 0 iken 10 eşzamanlı rezerv geçer (CGNAT / ortak IP),
        //    recorded > 0 iken recorded + pending >= limit kontrolü devreye girer
        let lim = Arc::new(AuthFailLimiter::new(5));
        let ip: IpAddr = "198.51.100.88".parse().unwrap();
        let now = Instant::now();

        let mut clean_reserves = Vec::with_capacity(10);
        for _ in 0..10 {
            clean_reserves.push(
                lim.try_reserve(ip, now)
                    .expect("recorded == 0 iken eşzamanlı rezerv sınırlanmamalı"),
            );
        }
        assert_eq!(lim.counts(ip, now), (0, 10));
        assert!(!lim.is_limited(ip, now));
        drop(clean_reserves);
        assert_eq!(lim.counts(ip, now), (0, 0));
        assert!(lim.is_empty());

        let r1 = lim.try_reserve(ip, now).expect("r1");
        let r2 = lim.try_reserve(ip, now).expect("r2");
        let r3 = lim.try_reserve(ip, now).expect("r3");
        assert_eq!(lim.counts(ip, now), (0, 3));

        r1.record_failure(now);
        assert_eq!(lim.counts(ip, now), (1, 2));

        let r4 = lim.try_reserve(ip, now).expect("r4");
        let r5 = lim.try_reserve(ip, now).expect("r5");
        assert_eq!(lim.counts(ip, now), (1, 4));
        assert!(lim.is_limited(ip, now));
        assert!(lim.try_reserve(ip, now).is_none());

        // Başarı (Drop) bekleyen sayacı geri alır
        drop(r2);
        assert_eq!(lim.counts(ip, now), (1, 3));
        let r6 = lim.try_reserve(ip, now).expect("boşalan rezerv alınabilmeli");
        assert!(lim.try_reserve(ip, now).is_none());

        r3.record_failure(now);
        r4.record_failure(now);
        r5.record_failure(now);
        r6.record_failure(now);
        assert_eq!(lim.counts(ip, now), (5, 0));
        assert!(lim.try_reserve(ip, now).is_none());

        // 2a) Eşzamanlı 10 görev recorded == 0 iken bariyerle yarışır -> 10'u da geçer
        let clean_lim = Arc::new(AuthFailLimiter::new(5));
        let clean_barrier = Arc::new(tokio::sync::Barrier::new(10));
        let mut clean_handles = Vec::with_capacity(10);
        for _ in 0..10 {
            let l = Arc::clone(&clean_lim);
            let b = Arc::clone(&clean_barrier);
            clean_handles.push(tokio::spawn(async move {
                b.wait().await;
                let res = l.try_reserve(ip, Instant::now());
                let acquired = res.is_some();
                if let Some(_guard) = res {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
                acquired
            }));
        }
        let mut clean_acquired = 0usize;
        for h in clean_handles {
            if h.await.expect("temiz görev") {
                clean_acquired += 1;
            }
        }
        assert_eq!(clean_acquired, 10);
        assert_eq!(clean_lim.counts(ip, Instant::now()), (0, 0));

        // 2b) recorded > 0 (1 başarısızlık) varken 20 görev yarışır -> yalnız kalan 4'ü geçer
        let race_lim = Arc::new(AuthFailLimiter::new(5));
        race_lim
            .try_reserve(ip, Instant::now())
            .expect("ilk başarısızlık rezervi")
            .record_failure(Instant::now());
        let barrier = Arc::new(tokio::sync::Barrier::new(20));
        let mut handles = Vec::with_capacity(20);
        for _ in 0..20 {
            let l = Arc::clone(&race_lim);
            let b = Arc::clone(&barrier);
            handles.push(tokio::spawn(async move {
                b.wait().await;
                let res = l.try_reserve(ip, Instant::now());
                let acquired = res.is_some();
                if let Some(guard) = res {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                    guard.record_failure(Instant::now());
                }
                acquired
            }));
        }
        let mut acquired_count = 0usize;
        for h in handles {
            if h.await.expect("görev") {
                acquired_count += 1;
            }
        }
        assert_eq!(acquired_count, 4);
        assert_eq!(race_lim.counts(ip, Instant::now()), (5, 0));

        // 3) Uçtan uca /api/token eşzamanlılık testi: 1 başarısızlık sonrası yavaş invalid_grant sunucusuna
        //    12 paralel istek -> yalnız kalan 4 gider (toplam 5)
        async fn slow_invalid_grant(
            State(calls): State<Arc<std::sync::atomic::AtomicUsize>>,
        ) -> impl IntoResponse {
            calls.fetch_add(1, Ordering::SeqCst);
            tokio::time::sleep(Duration::from_millis(80)).await;
            (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "invalid_grant" })),
            )
        }

        let mock_calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let mock_app = Router::new()
            .route("/oauth2/token", post(slow_invalid_grant))
            .with_state(Arc::clone(&mock_calls));
        let mock_listener = TcpListener::bind("127.0.0.1:0").await.expect("mock bind");
        let mock_addr = mock_listener.local_addr().expect("mock addr");
        tokio::spawn(async move {
            let _ = axum::serve(mock_listener, mock_app).await;
        });

        let cfg = DiscordConfig {
            client_id: "test_app".to_owned(),
            client_secret: "test_secret".to_owned(),
            bot_token: "test_bot_token".to_owned(),
            api_base: format!("http://{mock_addr}"),
        };
        let state = AppState::new(
            Arc::new(Mutex::new(RoomStore::new())),
            Some(Arc::new(DiscordClient::new(cfg))),
        );
        let auth_fail_limiter = Arc::clone(&state.auth_fail_limiter);
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let http = reqwest::Client::new();
        let first = http
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "race_bad_init" }))
            .send()
            .await
            .expect("ilk başarısız token isteği");
        assert_eq!(first.status(), reqwest::StatusCode::BAD_GATEWAY);
        assert_eq!(mock_calls.load(Ordering::SeqCst), 1);

        let futs: Vec<_> = (0..12)
            .map(|i| {
                let c = http.clone();
                async move {
                    c.post(format!("http://{addr}/api/token"))
                        .json(&serde_json::json!({ "code": format!("race_bad_{i}") }))
                        .send()
                        .await
                        .expect("paralel token isteği")
                        .status()
                }
            })
            .collect();
        let statuses = futures_util::future::join_all(futs).await;
        let bad_gw = statuses
            .iter()
            .filter(|&&s| s == reqwest::StatusCode::BAD_GATEWAY)
            .count();
        let too_many = statuses
            .iter()
            .filter(|&&s| s == reqwest::StatusCode::TOO_MANY_REQUESTS)
            .count();

        let remaining = AUTH_FAIL_LIMIT - 1;
        assert_eq!(mock_calls.load(Ordering::SeqCst), AUTH_FAIL_LIMIT);
        assert_eq!(bad_gw, remaining);
        assert_eq!(too_many, 12 - remaining);
        let loopback: IpAddr = "127.0.0.1".parse().unwrap();
        assert_eq!(
            auth_fail_limiter.counts(loopback, Instant::now()),
            (AUTH_FAIL_LIMIT, 0)
        );
    }

    #[test]
    fn ipv6_48_normalizasyon_prejoin_ve_auth_fail() {
        let v6_sub1: IpAddr = "2001:db8:abcd:0001::1".parse().unwrap();
        let v6_sub2: IpAddr = "2001:db8:abcd:0002::99".parse().unwrap();
        let v6_other48: IpAddr = "2001:db8:abce:0001::1".parse().unwrap();
        let v6_prefix48: IpAddr = "2001:db8:abcd::".parse().unwrap();
        let v4: IpAddr = "198.51.100.42".parse().unwrap();
        let v4_mapped: IpAddr = "::ffff:198.51.100.42".parse().unwrap();

        assert_eq!(normalize_ipv6_48(v6_sub1), v6_prefix48);
        assert_eq!(normalize_ipv6_48(v6_sub2), v6_prefix48);
        assert_ne!(normalize_ipv6_48(v6_other48), v6_prefix48);
        assert_eq!(normalize_ipv6_48(v4), v4);
        assert_eq!(normalize_ipv6_48(v4_mapped), v4);

        // 1) WsConnLimiter prejoin: aynı /48 farklı /64 aynı anahtarda sayılır
        let ws_lim = Arc::new(WsConnLimiter::with_limits(2, 10, 100));
        let g1 = ws_lim.try_acquire_prejoin(v6_sub1).expect("sub1");
        let g2 = ws_lim.try_acquire_prejoin(v6_sub2).expect("sub2");
        assert_eq!(ws_lim.prejoin_counts(v6_sub1), (2, 2));
        assert_eq!(ws_lim.prejoin_counts(v6_sub2), (2, 2));
        assert!(ws_lim.try_acquire_prejoin(v6_sub1).is_none());
        assert!(ws_lim.try_acquire_prejoin(v6_sub2).is_none());
        let g3 = ws_lim
            .try_acquire_prejoin(v6_other48)
            .expect("farklı /48 izinli olmalı");
        drop((g1, g2, g3));

        // 2) AuthFailLimiter: aynı /48 farklı /64 aynı anahtarda kilitlenir
        let t0 = Instant::now();
        let af_lim = Arc::new(AuthFailLimiter::new(2));
        af_lim
            .try_reserve(v6_sub1, t0)
            .expect("af1")
            .record_failure(t0);
        af_lim
            .try_reserve(v6_sub2, t0)
            .expect("af2")
            .record_failure(t0);
        assert_eq!(af_lim.counts(v6_sub1, t0), (2, 0));
        assert_eq!(af_lim.counts(v6_sub2, t0), (2, 0));
        assert!(af_lim.is_limited(v6_sub1, t0));
        assert!(af_lim.is_limited(v6_sub2, t0));
        assert!(af_lim.try_reserve(v6_sub2, t0).is_none());
        assert!(!af_lim.is_limited(v6_other48, t0));
        assert!(af_lim.try_reserve(v6_other48, t0).is_some());

        // IPv4 ve IPv4-mapped AuthFailLimiter'da aynı anahtarı paylaşır
        af_lim
            .try_reserve(v4, t0)
            .expect("v4")
            .record_failure(t0);
        af_lim
            .try_reserve(v4_mapped, t0)
            .expect("v4_mapped")
            .record_failure(t0);
        assert!(af_lim.is_limited(v4, t0));
        assert!(af_lim.is_limited(v4_mapped, t0));

        // 3) IpRateLimiter de /48: aynı /48 farklı /64 aynı kovada (/64 rotasyonu Discord kovasını tüketemez)
        let mut ip_lim = IpRateLimiter::with_limits(1, 16);
        assert!(ip_lim.check_and_record(v6_sub1, t0));
        assert!(ip_lim.is_limited(v6_sub1, t0));
        assert!(ip_lim.is_limited(v6_sub2, t0));
        assert!(!ip_lim.check_and_record(v6_sub2, t0));
    }

    #[tokio::test]
    async fn ip_limiter_env_sifir_kapali() {
        // 1) Birim: limit == 0 iken IpRateLimiter her isteği kabul eder ve tablo doldurmaz
        let mut lim = IpRateLimiter::with_limits(0, 16);
        let ip: IpAddr = "198.51.100.90".parse().unwrap();
        let now = Instant::now();
        for _ in 0..30 {
            assert!(!lim.is_limited(ip, now));
            assert!(lim.check_and_record(ip, now));
        }
        assert!(lim.entries.is_empty());

        // 2) Env: KAHVEHANE_IP_RATE_LIMIT=0 -> kapalı, geçersiz -> varsayılan (20)
        {
            let _lock = env_lock().lock().await;
            {
                let _g = EnvGuard::set(&[(IP_RATE_LIMIT_ENV, Some("0"))]);
                assert_eq!(ServerLimits::from_env().ip_rate_limit, 0);
            }
            {
                let _g = EnvGuard::set(&[(IP_RATE_LIMIT_ENV, Some("gecersiz"))]);
                assert_eq!(ServerLimits::from_env().ip_rate_limit, IP_RATE_LIMIT);
            }
        }

        // 3) Uçtan uca: ip_rate_limit == 0 iken 20'den fazla /api/token + WS Discord join kabul edilir
        let (discord, _mock_state) = mock_discord_client_full().await;
        let state = AppState::with_limits(
            Arc::new(Mutex::new(RoomStore::new())),
            Some(discord),
            ServerLimits {
                ip_rate_limit: 0,
                ..ServerLimits::default()
            },
        );
        let ip_limiter = Arc::clone(&state.ip_limiter);
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let http = reqwest::Client::new();
        for i in 0..(IP_RATE_LIMIT + 3) {
            if i >= IP_RATE_LIMIT {
                // DiscordClient token kovasının (patlama 20, dolum 10/sn) dolması için kısa bekleme
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
            let r = http
                .post(format!("http://{addr}/api/token"))
                .json(&serde_json::json!({ "code": "good_code" }))
                .send()
                .await
                .expect("token isteği");
            assert_eq!(r.status(), reqwest::StatusCode::OK);
        }

        tokio::time::sleep(Duration::from_millis(150)).await;
        let (mut s, mut b) = ws_connect(addr).await;
        ws_send_text(
            &mut s,
            r#"{"t":"join","mode":"discord","access_token":"tok_ok","instance_id":"inst-1:abc"}"#,
        )
        .await;
        let welcome = ws_read_until_type(&mut s, &mut b, "welcome").await;
        assert_eq!(welcome["name"], "Miraç");
        assert!(ip_limiter.lock().await.entries.is_empty());
    }
}
