use okey_kural::Hamle;
use serde::Serialize;
use serde_json::Value;

/// İstemciden gelen doğrulanmış mesaj türleri
pub enum ClientMsg {
    Join {
        name: Option<String>,
        resume: Option<String>,
        mode: Option<String>,
        access_token: Option<String>,
        instance_id: Option<String>,
    },
    Move {
        x: f64,
        z: f64,
        ry: f64,
        anim: &'static str,
    },
    Punch {
        target: String,
    },
    Tea {
        target: String,
    },
    Sit {
        seat: usize,
    },
    Stand,
    OkeyStart,
    OkeySync,
    Okey {
        hamle: Hamle,
    },
    OkeyInvalid,
}

#[derive(Serialize)]
pub struct WelcomeMsg<'a> {
    pub t: &'static str,
    pub id: &'a str,
    pub name: &'a str,
    pub color: &'a str,
    pub x: f64,
    pub z: f64,
    pub ry: f64,
    pub resume: &'a str,
    pub resumed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<&'a str>,
}

#[derive(Serialize)]
pub struct JoinHataMsg<'a> {
    pub t: &'static str,
    pub mesaj: &'a str,
}

#[derive(Serialize)]
pub struct ReplacedMsg {
    pub t: &'static str,
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Serialize)]
pub struct PlayerSnapshot {
    pub id: String,
    pub name: String,
    pub color: String,
    pub x: f64,
    pub z: f64,
    pub ry: f64,
    pub anim: &'static str,
    #[serde(rename = "teaGiven")]
    pub tea_given: u32,
    pub seat: Option<usize>,
    #[serde(skip_serializing_if = "is_false")]
    pub away: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
}

#[derive(Serialize)]
pub struct StateMsg {
    pub t: &'static str,
    pub players: Vec<PlayerSnapshot>,
}

#[derive(Serialize)]
pub struct PunchedMsg<'a> {
    pub t: &'static str,
    pub from: &'a str,
    pub to: &'a str,
    pub x: f64,
    pub z: f64,
}

#[derive(Serialize)]
pub struct TeaMsg<'a> {
    pub t: &'static str,
    pub from: &'a str,
    pub to: &'a str,
}

#[derive(Serialize)]
pub struct LeftMsg<'a> {
    pub t: &'static str,
    pub id: &'a str,
}

/// JSON metnini güvenli biçimde ayrıştırır; geçersiz/bilinmeyen paketlerde None döner.
pub fn parse_client_msg(raw: &str, seat_count: usize) -> Option<ClientMsg> {
    let value: Value = serde_json::from_str(raw).ok()?;
    let obj = value.as_object()?;
    let msg_type = obj.get("t")?.as_str()?;

    match msg_type {
        "join" => {
            let name = obj.get("name").and_then(Value::as_str).map(str::to_owned);
            let resume = obj
                .get("resume")
                .and_then(Value::as_str)
                .filter(|s| {
                    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
                })
                .map(str::to_ascii_lowercase);
            let mode = match obj.get("mode") {
                None | Some(Value::Null) => None,
                Some(v) => match v.as_str() {
                    Some("web") => Some("web".to_owned()),
                    Some("discord") => Some("discord".to_owned()),
                    _ => return None,
                },
            };
            let access_token = obj
                .get("access_token")
                .and_then(Value::as_str)
                .map(str::to_owned);
            let instance_id = obj
                .get("instance_id")
                .and_then(Value::as_str)
                .map(str::to_owned);
            Some(ClientMsg::Join {
                name,
                resume,
                mode,
                access_token,
                instance_id,
            })
        }
        "move" => {
            let x = obj.get("x").and_then(Value::as_f64)?;
            let z = obj.get("z").and_then(Value::as_f64)?;
            let ry = obj.get("ry").and_then(Value::as_f64)?;
            if !x.is_finite() || !z.is_finite() || !ry.is_finite() {
                return None;
            }
            let anim = match obj.get("anim").and_then(Value::as_str)? {
                "idle" => "idle",
                "walk" => "walk",
                "sit" => "sit",
                _ => return None,
            };
            Some(ClientMsg::Move { x, z, ry, anim })
        }
        "punch" => {
            let target = obj.get("target").and_then(Value::as_str)?.to_owned();
            Some(ClientMsg::Punch { target })
        }
        "tea" => {
            let target = obj.get("target").and_then(Value::as_str)?.to_owned();
            Some(ClientMsg::Tea { target })
        }
        "sit" => {
            let seat = parse_seat_index(obj.get("seat")?, seat_count)?;
            Some(ClientMsg::Sit { seat })
        }
        "stand" => Some(ClientMsg::Stand),
        "okey_start" => Some(ClientMsg::OkeyStart),
        "okey_sync" => Some(ClientMsg::OkeySync),
        "okey" => {
            let hamle_val = obj.get("hamle")?;
            match serde_json::from_value::<Hamle>(hamle_val.clone()) {
                Ok(hamle) => Some(ClientMsg::Okey { hamle }),
                Err(_) => Some(ClientMsg::OkeyInvalid),
            }
        }
        // Bilinmeyen mesaj türleri sessizce yok sayılır
        _ => None,
    }
}

/// JS Number.isInteger ile uyumlu sandalye dizini doğrulaması
fn parse_seat_index(val: &Value, seat_count: usize) -> Option<usize> {
    if let Some(i) = val.as_u64() {
        let idx = usize::try_from(i).ok()?;
        return (idx < seat_count).then_some(idx);
    }
    if let Some(f) = val.as_f64() {
        if f.is_finite() && f.fract() == 0.0 && f >= 0.0 && f < seat_count as f64 {
            return Some(f as usize);
        }
    }
    None
}
