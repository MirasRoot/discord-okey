mod discord;
mod okey;
mod protocol;
mod world;

use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::body::{to_bytes, Body};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::StatusCode;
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
use crate::world::{Delivery, World, MAX_MSG_BYTES, MAX_MSG_PER_SEC, SEAT_COUNT, TICK_MS};

const LISTEN_ADDR: &str = "127.0.0.1:3001";
const MAX_PAYLOAD_BYTES: usize = 16 * 1024;
const CLIENT_CHANNEL_CAP: usize = 256;
const JOIN_TIMEOUT: Duration = Duration::from_secs(10);
const READ_TIMEOUT: Duration = Duration::from_secs(30);
const PING_INTERVAL: Duration = Duration::from_secs(15);

const WEB_ROOM_KEY: &str = "web";
const MAX_ROOMS: usize = 64;
const DISCORD_ROOM_IDLE_TTL: Duration = Duration::from_secs(5 * 60);
const TOKEN_MAX_BODY_BYTES: usize = 4 * 1024;
const JOIN_ERR_DISCORD: &str = "Discord doğrulaması başarısız.";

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

#[derive(Clone)]
struct AppState {
    rooms: Arc<Mutex<RoomStore>>,
    discord: Option<Arc<DiscordClient>>,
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
    let state = AppState {
        rooms: Arc::clone(&rooms),
        discord,
    };

    // 15 Hz durum yayını, away süre aşımı ve boş Discord odalarını temizleme görevi
    let tick_rooms = Arc::clone(&rooms);
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(TICK_MS));
        ticker.set_missed_tick_behavior(MissedTickBehavior::Skip);
        loop {
            ticker.tick().await;
            let deliveries =
                tick_all_rooms(&tick_rooms, Instant::now(), DISCORD_ROOM_IDLE_TTL).await;
            for d in deliveries {
                deliver(d);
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

    if let Err(err) = axum::serve(listener, app).await {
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

async fn token_handler(State(state): State<AppState>, body: Body) -> impl IntoResponse {
    let Some(discord) = state.discord.as_ref() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let Ok(bytes) = to_bytes(body, TOKEN_MAX_BODY_BYTES).await else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let Ok(req) = serde_json::from_slice::<TokenReq>(&bytes) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    if !discord::validate_code(&req.code) {
        return StatusCode::BAD_REQUEST.into_response();
    }
    match discord.exchange_code(&req.code).await {
        Ok(access_token) => (StatusCode::OK, Json(TokenRes { access_token })).into_response(),
        Err(DiscordError::InvalidInput) => StatusCode::BAD_REQUEST.into_response(),
        Err(_) => StatusCode::BAD_GATEWAY.into_response(),
    }
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
) -> impl IntoResponse {
    // Aşırı büyük paketlere karşı koruma; >1 KB mesajlar aşağıda sessizce yok sayılır
    ws.max_message_size(MAX_PAYLOAD_BYTES)
        .max_frame_size(MAX_PAYLOAD_BYTES)
        .on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(socket: WebSocket, state: AppState) {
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

                let Some(parsed) = parse_client_msg(&text, SEAT_COUNT) else {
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
                                    let verified = match (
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
                                                        Ok(()) => Some((inst.to_owned(), user)),
                                                        Err(_) => None,
                                                    }
                                                }
                                                Err(_) => None,
                                            }
                                        }
                                        _ => None,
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
                                None | Some("web") => (WEB_ROOM_KEY.to_owned(), name, None, None),
                                Some(_) => break,
                            };

                        let world_arc = {
                            let mut store = state.rooms.lock().await;
                            store.get_or_create_room(&target_room_key)
                        };
                        let Some(world_arc) = world_arc else {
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
                        };

                        let join_now = Instant::now();
                        last_activity = tokio::time::Instant::now();
                        let join_res = {
                            let mut world = world_arc.lock().await;
                            let cid = world.next_conn_id();
                            conn_id = cid;
                            world.handle_join(
                                cid,
                                join_name.as_deref(),
                                resume.as_deref(),
                                discord_id.as_deref(),
                                avatar.as_deref(),
                                tx.clone(),
                                kick_tx,
                                join_now,
                            )
                        };
                        let Some((assigned_id, deliveries)) = join_res else {
                            // Oda dolu (en fazla 64 oyuncu); join reddedilip soket kapatılır
                            break;
                        };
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
                                    ClientMsg::Sit { seat } => (
                                        true,
                                        world.handle_sit(pid, seat).into_iter().collect(),
                                        None,
                                    ),
                                    ClientMsg::Stand => (true, world.handle_stand(pid, now), None),
                                    ClientMsg::OkeyStart => {
                                        (true, world.handle_okey_start(pid), None)
                                    }
                                    ClientMsg::OkeySync => (
                                        true,
                                        world.handle_okey_sync(pid).into_iter().collect(),
                                        None,
                                    ),
                                    ClientMsg::Okey { hamle } => {
                                        let (d, timer) = world.handle_okey_hamle(pid, hamle);
                                        (true, d, timer)
                                    }
                                    ClientMsg::OkeyInvalid => (
                                        true,
                                        world
                                            .make_okey_error(pid, "Geçersiz hamle biçimi.")
                                            .into_iter()
                                            .collect(),
                                        None,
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
                        if let Some((session_id, el_no)) = next_hand_timer {
                            let timer_world = Arc::clone(world_arc);
                            tokio::spawn(async move {
                                tokio::time::sleep(Duration::from_secs(3)).await;
                                let next_deliveries = {
                                    let mut world = timer_world.lock().await;
                                    world.start_next_okey_hand(session_id, el_no)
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
    use serde_json::Value;

    use super::*;
    use crate::discord::test_helpers::{env_lock, spawn_mock_discord, EnvGuard};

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
        let disabled_state = AppState {
            rooms: Arc::new(Mutex::new(RoomStore::new())),
            discord: None,
        };
        let l1 = TcpListener::bind("127.0.0.1:0").await.expect("bind 1");
        let addr1 = l1.local_addr().expect("addr 1");
        tokio::spawn(async move {
            let _ = axum::serve(l1, build_router(disabled_state)).await;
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
        let enabled_state = AppState {
            rooms: Arc::new(Mutex::new(RoomStore::new())),
            discord: Some(Arc::new(DiscordClient::new(cfg))),
        };
        let l2 = TcpListener::bind("127.0.0.1:0").await.expect("bind 2");
        let addr2 = l2.local_addr().expect("addr 2");
        tokio::spawn(async move {
            let _ = axum::serve(l2, build_router(enabled_state)).await;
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
}
