mod discord;
mod okey;
mod protocol;
mod world;

use std::collections::{HashMap, VecDeque};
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
use tokio::sync::{mpsc, oneshot, Mutex};
use tokio::time::MissedTickBehavior;

use crate::discord::{DiscordClient, DiscordConfig, DiscordError};
use crate::protocol::{parse_client_msg, ClientMsg, JoinHataMsg};
use crate::world::{
    Delivery, World, MAX_MSG_BYTES, MAX_MSG_PER_SEC, SEAT_COUNT, TABLE_COUNT, TICK_MS,
};

const LISTEN_ADDR: &str = "127.0.0.1:3001";
const MAX_PAYLOAD_BYTES: usize = 16 * 1024;
const CLIENT_CHANNEL_CAP: usize = 256;
const JOIN_TIMEOUT: Duration = Duration::from_secs(10);
const READ_TIMEOUT: Duration = Duration::from_secs(30);
const PING_INTERVAL: Duration = Duration::from_secs(15);

const WEB_ROOM_KEY: &str = "web";
const MAX_ROOMS: usize = 64;
const MAX_DISCORD_ROOMS_PER_USER: usize = 2;
const DISCORD_ROOM_IDLE_TTL: Duration = Duration::from_secs(5 * 60);
const TOKEN_MAX_BODY_BYTES: usize = 4 * 1024;
const TOKEN_BODY_TIMEOUT: Duration = Duration::from_secs(5);
const IP_RATE_WINDOW: Duration = Duration::from_secs(60);
const IP_RATE_LIMIT: usize = 20;
const IP_RATE_MAX_ENTRIES: usize = 4096;
const TOKEN_BAD_BODY_LIMIT: usize = 20;
const CLIENT_IP_HEADER_ENV: &str = "KAHVEHANE_CLIENT_IP_HEADER";
const WEB_MODE_ENV: &str = "KAHVEHANE_WEB_MODE";
const JOIN_ERR_DISCORD: &str = "Discord doğrulaması başarısız.";
const JOIN_ERR_WEB_DISABLED: &str = "Bu sunucu yalnız Discord üzerinden açılır.";

struct RoomStore {
    rooms: HashMap<String, Arc<Mutex<World>>>,
    empty_since: HashMap<String, Instant>,
}

impl RoomStore {
    fn new() -> Self {
        let mut rooms = HashMap::new();
        rooms.insert(WEB_ROOM_KEY.to_owned(), Arc::new(Mutex::new(World::new())));
        Self {
            rooms,
            empty_since: HashMap::new(),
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
        let world = Arc::new(Mutex::new(World::new()));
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
                let [s0, s1, s2, s3, ..] = v6.segments();
                IpAddr::V6(Ipv6Addr::new(s0, s1, s2, s3, 0, 0, 0, 0))
            }
        }
    }
}

struct IpRateLimiter {
    entries: HashMap<IpAddr, VecDeque<Instant>>,
    limit: usize,
    max_entries: usize,
}

impl IpRateLimiter {
    fn new() -> Self {
        Self::with_limits(IP_RATE_LIMIT, IP_RATE_MAX_ENTRIES)
    }

    fn with_limits(limit: usize, max_entries: usize) -> Self {
        Self {
            entries: HashMap::new(),
            limit,
            max_entries: max_entries.max(1),
        }
    }

    fn is_limited(&mut self, ip: IpAddr, now: Instant) -> bool {
        let key = normalize_rate_limit_ip(ip);
        let (empty, limited) = {
            let Some(times) = self.entries.get_mut(&key) else {
                return false;
            };
            prune_window(times, now);
            (times.is_empty(), times.len() >= self.limit)
        };
        if empty {
            self.entries.remove(&key);
            return false;
        }
        limited
    }

    fn check_and_record(&mut self, ip: IpAddr, now: Instant) -> bool {
        if self.limit == 0 {
            return false;
        }
        let key = normalize_rate_limit_ip(ip);
        if let Some(times) = self.entries.get_mut(&key) {
            prune_window(times, now);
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
                    .map(|(&k, _)| k);
                let Some(evict) = oldest_ip else {
                    return false;
                };
                self.entries.remove(&evict);
            }
        }

        let mut times = VecDeque::with_capacity(4);
        times.push_back(now);
        self.entries.insert(key, times);
        true
    }

    fn prune_expired(&mut self, now: Instant) {
        self.entries.retain(|_, times| {
            prune_window(times, now);
            !times.is_empty()
        });
    }
}

fn prune_window(times: &mut VecDeque<Instant>, now: Instant) {
    while let Some(&front) = times.front() {
        if now.saturating_duration_since(front) >= IP_RATE_WINDOW {
            times.pop_front();
        } else {
            break;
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

#[derive(Clone)]
struct AppState {
    rooms: Arc<Mutex<RoomStore>>,
    discord: Option<Arc<DiscordClient>>,
    ip_limiter: Arc<Mutex<IpRateLimiter>>,
    token_bad_body_limiter: Arc<Mutex<IpRateLimiter>>,
    client_ip_header: Option<HeaderName>,
    token_body_timeout: Duration,
    web_mode: bool,
}

impl AppState {
    fn new(rooms: Arc<Mutex<RoomStore>>, discord: Option<Arc<DiscordClient>>) -> Self {
        Self {
            rooms,
            discord,
            ip_limiter: Arc::new(Mutex::new(IpRateLimiter::new())),
            token_bad_body_limiter: Arc::new(Mutex::new(IpRateLimiter::with_limits(
                TOKEN_BAD_BODY_LIMIT,
                IP_RATE_MAX_ENTRIES,
            ))),
            client_ip_header: None,
            token_body_timeout: TOKEN_BODY_TIMEOUT,
            web_mode: true,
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

    let rooms = Arc::new(Mutex::new(RoomStore::new()));
    let mut state = AppState::new(Arc::clone(&rooms), discord);
    state.client_ip_header = client_ip_header_from_env();
    state.web_mode = web_mode_from_env();

    // 15 Hz durum yayını, away süre aşımı, boş Discord odalarını ve IP hız sınırlarını temizleme görevi
    let tick_rooms = Arc::clone(&rooms);
    let tick_ip_limiter = Arc::clone(&state.ip_limiter);
    let tick_bad_body_limiter = Arc::clone(&state.token_bad_body_limiter);
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(TICK_MS));
        ticker.set_missed_tick_behavior(MissedTickBehavior::Skip);
        loop {
            ticker.tick().await;
            let now = Instant::now();
            let deliveries = tick_all_rooms(&tick_rooms, now, DISCORD_ROOM_IDLE_TTL).await;
            for d in deliveries {
                deliver(d);
            }
            tick_ip_limiter.lock().await.prune_expired(now);
            tick_bad_body_limiter.lock().await.prune_expired(now);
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
            let mut out = world.expire_disconnected(now);
            if let Some(d) = world.build_state_broadcast() {
                out.push(d);
            }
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
    if state
        .ip_limiter
        .lock()
        .await
        .is_limited(client_ip, Instant::now())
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
        Ok(Ok(_)) | Ok(Err(_)) => {
            if !state
                .token_bad_body_limiter
                .lock()
                .await
                .check_and_record(client_ip, Instant::now())
            {
                return StatusCode::TOO_MANY_REQUESTS.into_response();
            }
            return StatusCode::BAD_REQUEST.into_response();
        }
        Err(_) => {
            if !state
                .token_bad_body_limiter
                .lock()
                .await
                .check_and_record(client_ip, Instant::now())
            {
                return StatusCode::TOO_MANY_REQUESTS.into_response();
            }
            return StatusCode::REQUEST_TIMEOUT.into_response();
        }
    };
    if !state
        .ip_limiter
        .lock()
        .await
        .check_and_record(client_ip, Instant::now())
    {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }
    let Ok(req) = serde_json::from_slice::<TokenReq>(&bytes) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    if !discord::validate_code(&req.code) {
        return StatusCode::BAD_REQUEST.into_response();
    }
    match discord.exchange_code(&req.code).await {
        Ok(access_token) => (StatusCode::OK, Json(TokenRes { access_token })).into_response(),
        Err(DiscordError::InvalidInput) => StatusCode::BAD_REQUEST.into_response(),
        Err(DiscordError::Busy) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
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
    // Aşırı büyük paketlere karşı koruma; >1 KB mesajlar aşağıda sessizce yok sayılır
    ws.max_message_size(MAX_PAYLOAD_BYTES)
        .max_frame_size(MAX_PAYLOAD_BYTES)
        .on_upgrade(move |socket| handle_socket(socket, state, client_ip))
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

async fn handle_socket(socket: WebSocket, state: AppState, client_ip: IpAddr) {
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
    let mut conn_id: u64 = 0;
    let mut player_id: Option<String> = None;
    let mut flush_writer = false;
    let mut msg_times: VecDeque<Instant> = VecDeque::with_capacity(MAX_MSG_PER_SEC);
    // Bağlantıdan sonra 10 sn içinde join gelmezse soket kapatılır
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

                        let (target_room_key, join_name, discord_id, avatar) =
                            match mode.as_deref() {
                                Some("discord") => {
                                    let ip_allowed = state
                                        .ip_limiter
                                        .lock()
                                        .await
                                        .check_and_record(client_ip, Instant::now());
                                    let verified = if ip_allowed {
                                        match (
                                            state.discord.as_ref(),
                                            access_token.as_deref(),
                                            instance_id.as_deref(),
                                        ) {
                                            (Some(client), Some(tok), Some(inst))
                                                if discord::validate_access_token(tok)
                                                    && discord::validate_instance_id(inst) =>
                                            {
                                                match client.fetch_me(tok).await {
                                                    Ok(user) => {
                                                        match client
                                                            .verify_instance(inst, &user.id)
                                                            .await
                                                        {
                                                            Ok(()) => {
                                                                Some((inst.to_owned(), user))
                                                            }
                                                            Err(_) => None,
                                                        }
                                                    }
                                                    Err(_) => None,
                                                }
                                            }
                                            _ => None,
                                        }
                                    } else {
                                        None
                                    };

                                    let Some((inst, user)) = verified else {
                                        if let Ok(err_raw) = serde_json::to_string(&JoinHataMsg {
                                            t: "join_hata",
                                            mesaj: JOIN_ERR_DISCORD,
                                        }) {
                                            let _ = tx.try_send(err_raw);
                                        }
                                        flush_writer = true;
                                        break;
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
                                }) {
                                    let _ = tx.try_send(err_raw);
                                }
                                flush_writer = true;
                                break;
                            }
                        };
                        conn_id = cid;
                        room_world = Some(world_arc);
                        player_id = Some(assigned_id);
                        for d in deliveries {
                            deliver(d);
                        }
                    }
                    other => {
                        let (Some(world_arc), Some(pid)) =
                            (room_world.as_ref(), player_id.as_deref())
                        else {
                            continue;
                        };
                        let (still_active, deliveries, next_hand_timer) = {
                            let mut world = world_arc.lock().await;
                            if !world.is_current_conn(pid, conn_id) {
                                (false, Vec::new(), None)
                            } else {
                                match other {
                                    ClientMsg::Join { .. } => unreachable!(),
                                    ClientMsg::Move { x, z, ry, anim } => {
                                        world.handle_move(pid, x, z, ry, anim, now);
                                        (true, Vec::new(), None)
                                    }
                                    ClientMsg::Punch { target } => (
                                        true,
                                        world.handle_punch(pid, &target, now).into_iter().collect(),
                                        None,
                                    ),
                                    ClientMsg::Tea { target } => (
                                        true,
                                        world.handle_tea(pid, &target, now).into_iter().collect(),
                                        None,
                                    ),
                                    ClientMsg::Sit { masa, seat } => (
                                        true,
                                        world.handle_sit(pid, masa, seat).into_iter().collect(),
                                        None,
                                    ),
                                    ClientMsg::Stand => (true, world.handle_stand(pid, now), None),
                                    ClientMsg::OkeyStart { masa, takimli } => (
                                        true,
                                        world.handle_okey_start(pid, masa, takimli),
                                        None,
                                    ),
                                    ClientMsg::OkeySync { masa } => {
                                        (true, world.handle_okey_sync(pid, masa), None)
                                    }
                                    ClientMsg::Okey { hamle } => {
                                        let (d, timer) = world.handle_okey_hamle(pid, hamle);
                                        (true, d, timer)
                                    }
                                    ClientMsg::OkeyInvalid => {
                                        let masa = world.player_table(pid).unwrap_or(0);
                                        (
                                            true,
                                            world
                                                .make_okey_error(
                                                    pid,
                                                    masa,
                                                    "Geçersiz hamle biçimi.",
                                                )
                                                .into_iter()
                                                .collect(),
                                            None,
                                        )
                                    }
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
                        if let Some((masa, session_id, el_no)) = next_hand_timer {
                            let timer_world = Arc::clone(world_arc);
                            tokio::spawn(async move {
                                tokio::time::sleep(Duration::from_secs(3)).await;
                                let next_deliveries = {
                                    let mut world = timer_world.lock().await;
                                    world.start_next_okey_hand(masa, session_id, el_no)
                                };
                                for d in next_deliveries {
                                    deliver(d);
                                }
                            });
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
        let deliveries = {
            let mut world = world_arc.lock().await;
            world.mark_disconnected(pid, conn_id, Instant::now())
        };
        for d in deliveries {
            deliver(d);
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

        // 15 adet /api/token isteği (bad_code negatif önbellekten döndüğü için token kovası tüketilmez)
        for _ in 0..15 {
            let r = http
                .post(format!("http://{addr}/api/token"))
                .header("x-forwarded-for", "203.0.113.99, 198.51.100.5")
                .json(&serde_json::json!({ "code": "bad_code" }))
                .send()
                .await
                .expect("token isteği");
            assert_eq!(r.status(), reqwest::StatusCode::BAD_GATEWAY);
        }
        assert_eq!(mock_state.token_calls.load(Ordering::SeqCst), 1);

        // Aynı IP için 5 adet Discord join denemesi -> toplam 20
        let now = Instant::now();
        {
            let mut limiter = ip_limiter.lock().await;
            for _ in 0..5 {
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
        for i in 1..=IP_RATE_LIMIT {
            let spoofed = format!("198.51.100.{i}");
            let r = http
                .post(format!("http://{addr}/api/token"))
                .header("x-forwarded-for", spoofed)
                .json(&serde_json::json!({ "code": "bad_code" }))
                .send()
                .await
                .expect("istek");
            assert_eq!(r.status(), reqwest::StatusCode::BAD_GATEWAY);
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
    fn ipv6_64_tek_kova_ve_ipv4_mapped_normalizasyon() {
        let v4: IpAddr = "198.51.100.10".parse().unwrap();
        let v4_mapped: IpAddr = "::ffff:198.51.100.10".parse().unwrap();
        let v6_a: IpAddr = "2001:db8:abcd:12:1111:2222:3333:4444".parse().unwrap();
        let v6_b: IpAddr = "2001:db8:abcd:12:aaaa:bbbb:cccc:dddd".parse().unwrap();
        let v6_c: IpAddr = "2001:db8:abcd:12::1".parse().unwrap();
        let v6_d: IpAddr = "2001:db8:abcd:12::ffff".parse().unwrap();
        let v6_other_prefix: IpAddr = "2001:db8:abcd:13::1".parse().unwrap();
        let v6_prefix: IpAddr = "2001:db8:abcd:12::".parse().unwrap();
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

        // Yalnız limitli kayıtlar varken yeni IP reddedilmeli ve limitli kayıtlar silinmemeli
        assert!(!limiter.check_and_record(ip5, t0 + Duration::from_secs(7)));
        assert_eq!(limiter.entries.len(), 3);
        assert!(limiter.entries.contains_key(&ip1));
        assert!(limiter.entries.contains_key(&ip3));
        assert!(limiter.entries.contains_key(&ip4));
        assert!(!limiter.entries.contains_key(&ip5));

        // ip1'in ilk zaman damgası pencere dışına çıkınca artık limitli olmaz ve düşürülebilir
        let after_first = t0 + IP_RATE_WINDOW;
        assert!(limiter.check_and_record(ip5, after_first));
        assert_eq!(limiter.entries.len(), 3);
        assert!(!limiter.entries.contains_key(&ip1));
        assert!(limiter.entries.contains_key(&ip5));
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

        // Geçerli gövdeli istek hâlâ kabul edilip ana IP sayacına yazılmalı
        let r_ok = http
            .post(format!("http://{addr}/api/token"))
            .json(&serde_json::json!({ "code": "good_code" }))
            .send()
            .await
            .expect("geçerli istek");
        assert_eq!(r_ok.status(), reqwest::StatusCode::OK);
        assert_eq!(ip_limiter.lock().await.entries.len(), 1);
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
}
