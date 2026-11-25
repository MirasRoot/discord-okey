use okey_kural::{Hamle, TasId};
use serde::Serialize;
use serde_json::Value;

/// Desteklenen ikram türleri (oyundan bağımsız; ileride yeni türler eklenebilir)
pub const IKRAM_TURLERI: [&str; 1] = ["cay"];

/// Verilen ikram türünü kayıtlı sabit listesinde doğrular
pub fn gecerli_ikram_turu(tur: &str) -> Option<&'static str> {
    IKRAM_TURLERI.iter().copied().find(|&t| t == tur)
}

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
    Ikram {
        hedef: String,
        tur: &'static str,
    },
    Sit {
        masa: usize,
        seat: usize,
    },
    /// Salon oturma yeri (`{ t:"sit", salon: i }`); okey `masa/seat` yolundan bağımsız
    SitSalon {
        salon: usize,
    },
    /// Yancı sandalyesine oturma (`{ t:"yanci_otur", masa, koltuk }`)
    YanciOtur {
        masa: usize,
        koltuk: usize,
    },
    /// İzlenen oyuncunun yanındaki yancıyı kaldırması (`{ t:"yanci_kaldir" }`)
    YanciKaldir,
    /// Istakadaki taşı ters çevirme (`{ t:"tas_cevir", masa, tas, kapali }`)
    TasCevir {
        masa: Option<usize>,
        tas: TasId,
        kapali: bool,
    },
    Stand,
    OkeyStart {
        masa: usize,
        takimli: bool,
    },
    OkeySync {
        masa: Option<usize>,
    },
    OkeyHazir {
        masa: Option<usize>,
    },
    Okey {
        hamle: Hamle,
    },
    OkeyInvalid,
    /// Discord katılımcı değişikliği ipucu (`{ t: "katilimci_degisti" }`); içerik taşınmaz
    KatilimciDegisti,
    /// İstemci RTT ölçümü için hafif ping (`{ t: "ping", id?: u32 }`)
    Ping {
        id: u32,
    },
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
pub struct SeatRef {
    pub masa: usize,
    pub koltuk: usize,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub koltuk: Option<SeatRef>,
    /// Salon oturma yeri dizini (yoksa null)
    pub salon: Option<usize>,
    /// Yancı olarak oturduğu masa ve izlediği oyuncu koltuğu
    #[serde(skip_serializing_if = "Option::is_none")]
    pub yanci: Option<SeatRef>,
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
    pub tur: &'static str,
}

#[derive(Serialize)]
pub struct LeftMsg<'a> {
    pub t: &'static str,
    pub id: &'a str,
}

#[derive(Serialize)]
pub struct PongMsg {
    pub t: &'static str,
    pub id: u32,
}

/// JSON metnini güvenli biçimde ayrıştırır; geçersiz/bilinmeyen paketlerde None döner.
pub fn parse_client_msg(raw: &str, seat_count: usize, table_count: usize) -> Option<ClientMsg> {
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
        "ikram" => {
            let tur_raw = obj.get("tur").and_then(Value::as_str)?;
            let tur = gecerli_ikram_turu(tur_raw)?;
            let hedef = obj.get("hedef").and_then(Value::as_str)?.to_owned();
            Some(ClientMsg::Ikram { hedef, tur })
        }
        "sit" => {
            if let Some(v) = obj.get("salon").filter(|v| !v.is_null()) {
                let salon = parse_index(v, crate::world::LOUNGE_SEAT_COUNT)?;
                return Some(ClientMsg::SitSalon { salon });
            }
            let masa = match obj.get("masa") {
                None | Some(Value::Null) => 0,
                Some(v) => parse_index(v, table_count)?,
            };
            let seat_val = obj.get("koltuk").or_else(|| obj.get("seat"))?;
            let seat = parse_index(seat_val, seat_count)?;
            Some(ClientMsg::Sit { masa, seat })
        }
        "stand" => Some(ClientMsg::Stand),
        "yanci_otur" => {
            let masa = match obj.get("masa") {
                None | Some(Value::Null) => 0,
                Some(v) => parse_index(v, table_count)?,
            };
            let seat_val = obj.get("koltuk").or_else(|| obj.get("seat"))?;
            let koltuk = parse_index(seat_val, seat_count)?;
            Some(ClientMsg::YanciOtur { masa, koltuk })
        }
        "yanci_kaldir" => Some(ClientMsg::YanciKaldir),
        "tas_cevir" => {
            let masa = match obj.get("masa") {
                None | Some(Value::Null) => None,
                Some(v) => Some(parse_index(v, table_count)?),
            };
            let tas_val = obj.get("tas")?;
            let tas_idx = parse_index(tas_val, 256)?;
            let kapali = obj.get("kapali")?.as_bool()?;
            Some(ClientMsg::TasCevir {
                masa,
                tas: TasId(tas_idx as u8),
                kapali,
            })
        }
        "okey_start" => {
            let masa = match obj.get("masa") {
                None | Some(Value::Null) => 0,
                Some(v) => parse_index(v, table_count)?,
            };
            let takimli = match obj.get("takimli") {
                None | Some(Value::Null) => false,
                Some(v) => v.as_bool()?,
            };
            Some(ClientMsg::OkeyStart { masa, takimli })
        }
        "okey_sync" => {
            let masa = match obj.get("masa") {
                None | Some(Value::Null) => None,
                Some(v) => Some(parse_index(v, table_count)?),
            };
            Some(ClientMsg::OkeySync { masa })
        }
        "okey_hazir" => {
            let masa = match obj.get("masa") {
                None | Some(Value::Null) => None,
                Some(v) => Some(parse_index(v, table_count)?),
            };
            Some(ClientMsg::OkeyHazir { masa })
        }
        "okey" => {
            let hamle_val = obj.get("hamle")?;
            match serde_json::from_value::<Hamle>(hamle_val.clone()) {
                // ZamanAsimi yalnız sunucunun iç zamanlayıcı API'sidir; istemciden kabul edilmez.
                Ok(Hamle::ZamanAsimi) | Err(_) => Some(ClientMsg::OkeyInvalid),
                Ok(hamle) => Some(ClientMsg::Okey { hamle }),
            }
        }
        "katilimci_degisti" => Some(ClientMsg::KatilimciDegisti),
        "ping" => {
            let id = match obj.get("id") {
                None | Some(Value::Null) => 0,
                Some(v) => parse_u32(v)?,
            };
            Some(ClientMsg::Ping { id })
        }
        // Bilinmeyen mesaj türleri sessizce yok sayılır
        _ => None,
    }
}

/// Negatif olmayan 32-bit tam sayı doğrulaması (ping kimliği vb.)
fn parse_u32(val: &Value) -> Option<u32> {
    if let Some(i) = val.as_u64() {
        return u32::try_from(i).ok();
    }
    if let Some(f) = val.as_f64() {
        if f.is_finite() && f.fract() == 0.0 && f >= 0.0 && f <= u32::MAX as f64 {
            return Some(f as u32);
        }
    }
    None
}

/// JS Number.isInteger ile uyumlu masa/sandalye dizini doğrulaması
fn parse_index(val: &Value, limit: usize) -> Option<usize> {
    if let Some(i) = val.as_u64() {
        let idx = usize::try_from(i).ok()?;
        return (idx < limit).then_some(idx);
    }
    if let Some(f) = val.as_f64() {
        if f.is_finite() && f.fract() == 0.0 && f >= 0.0 && f < limit as f64 {
            return Some(f as usize);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn istemci_zaman_asimi_gonderemez() {
        let msg = parse_client_msg(r#"{"t":"okey","hamle":"ZamanAsimi"}"#, 4, 4);
        assert!(matches!(msg, Some(ClientMsg::OkeyInvalid)));
    }

    #[test]
    fn diger_okey_hamleleri_ayristirilir() {
        let soldan_alma = parse_client_msg(r#"{"t":"okey","hamle":"SoldanAlma"}"#, 4, 4);
        assert!(matches!(
            soldan_alma,
            Some(ClientMsg::Okey {
                hamle: Hamle::SoldanAlma
            })
        ));

        let otomatik_ac = parse_client_msg(
            r#"{"t":"okey","hamle":{"OtomatikAc":{"bloklar":[[1,2,3],[10,11]]}}}"#,
            4,
            4,
        );
        match otomatik_ac {
            Some(ClientMsg::Okey {
                hamle: Hamle::OtomatikAc { bloklar },
            }) => {
                assert_eq!(
                    bloklar,
                    vec![
                        vec![TasId(1), TasId(2), TasId(3)],
                        vec![TasId(10), TasId(11)],
                    ]
                );
            }
            _ => panic!("OtomatikAc ayrıştırılmalıydı"),
        }

        let cift_isle = parse_client_msg(
            r#"{"t":"okey","hamle":{"CiftIsle":{"hedef_oyuncu":2,"taslar":[7,8]}}}"#,
            4,
            4,
        );
        match cift_isle {
            Some(ClientMsg::Okey {
                hamle:
                    Hamle::CiftIsle {
                        hedef_oyuncu,
                        taslar,
                    },
            }) => {
                assert_eq!(hedef_oyuncu, 2);
                assert_eq!(taslar, [TasId(7), TasId(8)]);
            }
            _ => panic!("CiftIsle ayrıştırılmalıydı"),
        }
    }

    #[test]
    fn okey_hazir_ayristirilir() {
        assert!(matches!(
            parse_client_msg(r#"{"t":"okey_hazir","masa":0}"#, 4, 2),
            Some(ClientMsg::OkeyHazir { masa: Some(0) })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"okey_hazir","masa":1}"#, 4, 2),
            Some(ClientMsg::OkeyHazir { masa: Some(1) })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"okey_hazir"}"#, 4, 2),
            Some(ClientMsg::OkeyHazir { masa: None })
        ));
        assert!(parse_client_msg(r#"{"t":"okey_hazir","masa":5}"#, 4, 2).is_none());
        assert!(matches!(
            parse_client_msg(r#"{"t":"sit","salon":3}"#, 4, 2),
            Some(ClientMsg::SitSalon { salon: 3 })
        ));
        assert!(parse_client_msg(r#"{"t":"sit","salon":99}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"sit","salon":-1}"#, 4, 2).is_none());
        assert!(matches!(
            parse_client_msg(r#"{"t":"sit","salon":null,"masa":1,"seat":2}"#, 4, 2),
            Some(ClientMsg::Sit { masa: 1, seat: 2 })
        ));
    }

    #[test]
    fn katilimci_degisti_ayristirilir() {
        assert!(matches!(
            parse_client_msg(r#"{"t":"katilimci_degisti"}"#, 4, 2),
            Some(ClientMsg::KatilimciDegisti)
        ));
        // İstemcinin eklediği alanlar yok sayılır; yalnız ipucu olarak kabul edilir
        assert!(matches!(
            parse_client_msg(r#"{"t":"katilimci_degisti","users":["sahte"]}"#, 4, 2),
            Some(ClientMsg::KatilimciDegisti)
        ));
    }

    #[test]
    fn ikram_mesaji_ayristirilir_ve_bilinmeyen_tur_reddedilir() {
        assert_eq!(IKRAM_TURLERI, ["cay"]);
        assert_eq!(gecerli_ikram_turu("cay"), Some("cay"));
        assert_eq!(gecerli_ikram_turu("kahve"), None);

        match parse_client_msg(r#"{"t":"ikram","hedef":"p2","tur":"cay"}"#, 4, 2) {
            Some(ClientMsg::Ikram { hedef, tur }) => {
                assert_eq!(hedef, "p2");
                assert_eq!(tur, "cay");
            }
            _ => panic!("geçerli ikram mesajı ClientMsg::Ikram olarak ayrıştırılmalıydı"),
        }

        // Geriye uyumlu eski tea mesajı
        match parse_client_msg(r#"{"t":"tea","target":"p3"}"#, 4, 2) {
            Some(ClientMsg::Tea { target }) => assert_eq!(target, "p3"),
            _ => panic!("eski tea mesajı geriye uyumlu ayrıştırılmalıydı"),
        }

        // Bilinmeyen tür veya eksik alanlar reddedilir
        assert!(parse_client_msg(r#"{"t":"ikram","hedef":"p2","tur":"kahve"}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"ikram","hedef":"p2","tur":""}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"ikram","hedef":"p2"}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"ikram","tur":"cay"}"#, 4, 2).is_none());
    }

    #[test]
    fn yanci_kaldir_ayristirilir() {
        assert!(matches!(
            parse_client_msg(r#"{"t":"yanci_kaldir"}"#, 4, 2),
            Some(ClientMsg::YanciKaldir)
        ));
    }

    #[test]
    fn yanci_otur_ve_tas_cevir_ayristirilir() {
        assert!(matches!(
            parse_client_msg(r#"{"t":"yanci_otur","masa":1,"koltuk":2}"#, 4, 2),
            Some(ClientMsg::YanciOtur { masa: 1, koltuk: 2 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"yanci_otur","koltuk":0}"#, 4, 2),
            Some(ClientMsg::YanciOtur { masa: 0, koltuk: 0 })
        ));
        assert!(parse_client_msg(r#"{"t":"yanci_otur","masa":2,"koltuk":0}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"yanci_otur","masa":0,"koltuk":4}"#, 4, 2).is_none());

        assert!(matches!(
            parse_client_msg(r#"{"t":"tas_cevir","masa":0,"tas":17,"kapali":true}"#, 4, 2),
            Some(ClientMsg::TasCevir {
                masa: Some(0),
                tas: TasId(17),
                kapali: true,
            })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"tas_cevir","tas":5,"kapali":false}"#, 4, 2),
            Some(ClientMsg::TasCevir {
                masa: None,
                tas: TasId(5),
                kapali: false,
            })
        ));
        assert!(parse_client_msg(r#"{"t":"tas_cevir","masa":0,"tas":5,"kapali":"evet"}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"tas_cevir","masa":0,"tas":-1,"kapali":true}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"tas_cevir","masa":0,"tas":300,"kapali":true}"#, 4, 2).is_none());
    }

    #[test]
    fn ping_mesaji_ayristirilir_ve_sinirlanir() {
        assert!(matches!(
            parse_client_msg(r#"{"t":"ping"}"#, 4, 2),
            Some(ClientMsg::Ping { id: 0 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"ping","id":null}"#, 4, 2),
            Some(ClientMsg::Ping { id: 0 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"ping","id":42}"#, 4, 2),
            Some(ClientMsg::Ping { id: 42 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"ping","id":4294967295}"#, 4, 2),
            Some(ClientMsg::Ping { id: u32::MAX })
        ));
        // Sınır dışı veya geçersiz türler reddedilir
        assert!(parse_client_msg(r#"{"t":"ping","id":-1}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"ping","id":1.5}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"ping","id":4294967296}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"ping","id":"42"}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"ping","id":true}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"ping","id":{}}"#, 4, 2).is_none());

        let pong = serde_json::to_value(&PongMsg { t: "pong", id: 7 }).expect("pong JSON");
        assert_eq!(pong, serde_json::json!({ "t": "pong", "id": 7 }));
    }
}
