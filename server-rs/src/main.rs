mod okey;
mod protocol;
mod world;

use std::collections::VecDeque;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, Mutex};
use tokio::time::MissedTickBehavior;

use crate::protocol::{parse_client_msg, ClientMsg};
use crate::world::{Delivery, World, MAX_MSG_BYTES, MAX_MSG_PER_SEC, SEAT_COUNT, TICK_MS};

const LISTEN_ADDR: &str = "127.0.0.1:3001";
const MAX_PAYLOAD_BYTES: usize = 16 * 1024;
const CLIENT_CHANNEL_CAP: usize = 256;
const JOIN_TIMEOUT: Duration = Duration::from_secs(10);
const READ_TIMEOUT: Duration = Duration::from_secs(30);
const PING_INTERVAL: Duration = Duration::from_secs(15);

#[tokio::main]
async fn main() {
    let state = Arc::new(Mutex::new(World::new()));

    // 15 Hz durum yayını görevi
    let tick_state = Arc::clone(&state);
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(TICK_MS));
        ticker.set_missed_tick_behavior(MissedTickBehavior::Skip);
        loop {
            ticker.tick().await;
            let delivery = {
                let world = tick_state.lock().await;
                world.build_state_broadcast()
            };
            if let Some(d) = delivery {
                deliver(d);
            }
        }
    });

    // Hem kök yolu (/) hem Vite proxy yolu (/ws) desteklenir
    let app = Router::new()
        .route("/", get(ws_handler))
        .route("/ws", get(ws_handler))
        .with_state(state);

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

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<Mutex<World>>>,
) -> impl IntoResponse {
    // Aşırı büyük paketlere karşı koruma; >1 KB mesajlar aşağıda sessizce yok sayılır
    ws.max_message_size(MAX_PAYLOAD_BYTES)
        .max_frame_size(MAX_PAYLOAD_BYTES)
        .on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(socket: WebSocket, state: Arc<Mutex<World>>) {
    let (mut ws_sender, mut ws_receiver) = socket.split();
    let (tx, mut rx) = mpsc::channel::<String>(CLIENT_CHANNEL_CAP);

    // İstemciye giden mesajları sırayla yaz ve 15 sn'de bir WebSocket Ping gönder
    let writer_task = tokio::spawn(async move {
        let mut ping_interval = tokio::time::interval(PING_INTERVAL);
        ping_interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
        ping_interval.tick().await;
        loop {
            tokio::select! {
                maybe_text = rx.recv() => {
                    let Some(text) = maybe_text else {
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

    let (client_num, client_id) = {
        let mut world = state.lock().await;
        world.next_client_id()
    };

    let mut joined = false;
    let mut msg_times: VecDeque<Instant> = VecDeque::with_capacity(MAX_MSG_PER_SEC);
    // Bağlantıdan sonra 10 sn içinde join gelmezse soket kapatılır
    let join_deadline = tokio::time::Instant::now() + JOIN_TIMEOUT;
    // 30 sn boyunca hiç mesaj gelmezse okuma zaman aşımıyla kapatılır
    let mut last_activity = tokio::time::Instant::now();

    loop {
        let read_deadline = last_activity + READ_TIMEOUT;
        let deadline = if !joined && join_deadline < read_deadline {
            join_deadline
        } else {
            read_deadline
        };

        let next_msg = tokio::select! {
            msg = ws_receiver.next() => msg,
            _ = tokio::time::sleep_until(deadline) => break,
            _ = tx.closed() => break,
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
                    ClientMsg::Join { name } => {
                        if joined {
                            continue;
                        }
                        let deliveries = {
                            let mut world = state.lock().await;
                            world.handle_join(
                                client_id.clone(),
                                client_num,
                                name.as_deref(),
                                tx.clone(),
                                now,
                            )
                        };
                        let Some(deliveries) = deliveries else {
                            // Sunucu dolu (en fazla 64 oyuncu); join reddedilip soket kapatılır
                            break;
                        };
                        joined = true;
                        for d in deliveries {
                            deliver(d);
                        }
                    }
                    ClientMsg::Move { x, z, ry, anim } => {
                        if !joined {
                            continue;
                        }
                        let mut world = state.lock().await;
                        world.handle_move(&client_id, x, z, ry, anim, now);
                    }
                    ClientMsg::Punch { target } => {
                        if !joined {
                            continue;
                        }
                        let delivery = {
                            let mut world = state.lock().await;
                            world.handle_punch(&client_id, &target, now)
                        };
                        if let Some(d) = delivery {
                            deliver(d);
                        }
                    }
                    ClientMsg::Tea { target } => {
                        if !joined {
                            continue;
                        }
                        let delivery = {
                            let mut world = state.lock().await;
                            world.handle_tea(&client_id, &target, now)
                        };
                        if let Some(d) = delivery {
                            deliver(d);
                        }
                    }
                    ClientMsg::Sit { seat } => {
                        if !joined {
                            continue;
                        }
                        let delivery = {
                            let mut world = state.lock().await;
                            world.handle_sit(&client_id, seat)
                        };
                        if let Some(d) = delivery {
                            deliver(d);
                        }
                    }
                    ClientMsg::Stand => {
                        if !joined {
                            continue;
                        }
                        let deliveries = {
                            let mut world = state.lock().await;
                            world.handle_stand(&client_id, now)
                        };
                        for d in deliveries {
                            deliver(d);
                        }
                    }
                    ClientMsg::OkeyStart => {
                        if !joined {
                            continue;
                        }
                        let deliveries = {
                            let mut world = state.lock().await;
                            world.handle_okey_start(&client_id)
                        };
                        for d in deliveries {
                            deliver(d);
                        }
                    }
                    ClientMsg::OkeySync => {
                        if !joined {
                            continue;
                        }
                        let delivery = {
                            let world = state.lock().await;
                            world.handle_okey_sync(&client_id)
                        };
                        if let Some(d) = delivery {
                            deliver(d);
                        }
                    }
                    ClientMsg::Okey { hamle } => {
                        if !joined {
                            continue;
                        }
                        let (deliveries, next_hand_timer) = {
                            let mut world = state.lock().await;
                            world.handle_okey_hamle(&client_id, hamle)
                        };
                        for d in deliveries {
                            deliver(d);
                        }
                        if let Some((session_id, el_no)) = next_hand_timer {
                            let timer_state = Arc::clone(&state);
                            tokio::spawn(async move {
                                tokio::time::sleep(Duration::from_secs(3)).await;
                                let next_deliveries = {
                                    let mut world = timer_state.lock().await;
                                    world.start_next_okey_hand(session_id, el_no)
                                };
                                for d in next_deliveries {
                                    deliver(d);
                                }
                            });
                        }
                    }
                    ClientMsg::OkeyInvalid => {
                        if !joined {
                            continue;
                        }
                        let delivery = {
                            let world = state.lock().await;
                            world.make_okey_error(&client_id, "Geçersiz hamle biçimi.")
                        };
                        if let Some(d) = delivery {
                            deliver(d);
                        }
                    }
                }
            }
            Message::Ping(_) | Message::Pong(_) => {}
            Message::Close(_) => break,
        }
    }

    // Bağlantı kapandığında sandalyeyi boşalt ve ayrılış bildirimi gönder
    if joined {
        let deliveries = {
            let mut world = state.lock().await;
            world.remove_player(&client_id)
        };
        for d in deliveries {
            deliver(d);
        }
    }

    drop(tx);
    writer_task.abort();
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
