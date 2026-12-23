use blackjack_kural::{Hamle as BjHamle, KOLTUK_SAYISI as BJ_KOLTUK_SAYISI};
use okey_kural::{Hamle, TasId};
use serde::Serialize;
use serde_json::Value;
use tavla_kural::{
    Hamle as TavlaHamle, Hedef as TavlaHedef, Kaynak as TavlaKaynak, GECERLI_HEDEF_PUANLAR,
    VARSAYILAN_HEDEF_PUAN,
};

/// Bir koltuktaki en çok el (bir kez bölünür) ve bir elde olabilecek en çok kart (6 destede 21 as)
const BJ_MAX_EL: usize = 2;
const BJ_MAX_EL_KART: usize = 21;

/// Desteklenen ikram türleri (oyundan bağımsız; ileride yeni türler eklenebilir)
pub const IKRAM_TURLERI: [&str; 1] = ["cay"];

/// Verilen ikram türünü kayıtlı sabit listesinde doğrular
pub fn gecerli_ikram_turu(tur: &str) -> Option<&'static str> {
    IKRAM_TURLERI.iter().copied().find(|&t| t == tur)
}

const MIN_DISCORD_SNOWFLAKE_LEN: usize = 17;
const MAX_DISCORD_SNOWFLAKE_LEN: usize = 20;
const MAX_PLAYER_ID_LEN: usize = 32;
/// 101 Okey ıstaka yuva sayısı (2 sıra × 15 sütun = 30; istemci `RACK_SIZE` ile eşleşir).
pub const ISTAKA_YUVA_SAYISI: usize = 30;

/// Discord kullanıcı snowflake kimliğini doğrular: 17-20 ASCII rakam ve geçerli u64.
pub fn is_valid_discord_snowflake(s: &str) -> bool {
    let len = s.len();
    (MIN_DISCORD_SNOWFLAKE_LEN..=MAX_DISCORD_SNOWFLAKE_LEN).contains(&len)
        && s.bytes().all(|b| b.is_ascii_digit())
        && s.parse::<u64>().is_ok()
}

/// İstemciden gelen oyuncu kimliğini doğrular (kısa, ASCII alfanümerik / `_` / `-`).
fn parse_player_id(val: &Value) -> Option<String> {
    let s = val.as_str()?;
    if s.is_empty()
        || s.len() > MAX_PLAYER_ID_LEN
        || !s
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return None;
    }
    Some(s.to_owned())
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
    /// Oyuncunun kendi ıstaka yuva dizilimi (`{ t:"istaka_dizilim", masa, yuvalar }`)
    IstakaDizilim {
        masa: Option<usize>,
        yuvalar: Vec<Option<TasId>>,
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
    /// Admin: oyuncuyu masadan anında kaldır (`{ t: "admin_kaldir", hedef }`)
    AdminKaldir {
        hedef: String,
    },
    /// Admin: belirli Discord kullanıcısının masaya oturmasını engelle/aç
    AdminEngelle {
        hedef_discord_id: String,
        engelle: bool,
    },
    /// Admin: düşme (dönüş) penceresinde dolu-rezerve koltuğa oturtma
    AdminOturt {
        masa: usize,
        koltuk: usize,
        hedef: String,
    },
    /// Admin: masadaki oyunu bozma / yeniden başlatma
    AdminBoz {
        masa: usize,
    },
    /// Admin: masadaki boş koltuklara bot ekleme (`{ t: "admin_bot_ekle", masa, adet }`, adet 1..=3)
    AdminBotEkle {
        masa: usize,
        adet: usize,
    },
    /// Admin: aktif oyun yokken o masadaki botları kaldırma (`{ t: "admin_bot_kaldir", masa }`)
    AdminBotKaldir {
        masa: usize,
    },
    /// Blackjack masasında koltuğa oturma (`{ t: "bj_otur", koltuk }`)
    BjOtur {
        koltuk: usize,
    },
    /// Blackjack masasından kalkma (`{ t: "bj_kalk" }`)
    BjKalk,
    /// Blackjack bahis koyma (`{ t: "bj_bahis", miktar }`)
    BjBahis {
        miktar: u64,
    },
    /// Blackjack oyuncu hamlesi (`{ t: "bj_hamle", hamle: "KartCek"|"Dur"|"IkiyeKatla"|"Bol", el?, kart? }`).
    /// `el` + `kart` (istemcinin gördüğü el indeksi ve o eldeki kart sayısı) birlikte gelir ya da hiç gelmez.
    BjHamle {
        hamle: BjHamle,
        beklenen_el: Option<(usize, usize)>,
    },
    /// Blackjack sigorta kararı (`{ t: "bj_sigorta", al }`)
    BjSigorta {
        al: bool,
    },
    /// Blackjack fiş bittiğinde yeniden dolum (`{ t: "bj_doldur" }`)
    BjDoldur,
    /// Admin: oyuncuyu blackjack koltuğundan kaldırma (`{ t: "admin_bj_kaldir", oyuncu }`)
    AdminBjKaldir {
        oyuncu: String,
    },
    /// Tavla masası koltuğuna oturma (`{ t: "tavla_otur", masa, koltuk }`)
    TavlaOtur {
        masa: usize,
        koltuk: usize,
    },
    /// Tavla koltuğundan kalkma (`{ t: "tavla_kalk" }`)
    TavlaKalk,
    /// Tavla maçı başlatma (`{ t: "tavla_start", hedef: 3 | 5 | 7 }`)
    TavlaStart {
        hedef: u8,
    },
    /// Tavla zar atışı (açılış tek zar veya tur zarı) (`{ t: "tavla_zar" }`)
    TavlaZar,
    /// Tavla tek pul hamlesi (`{ t: "tavla_hamle", hamle }`)
    TavlaHamle {
        hamle: TavlaHamle,
    },
    /// Biçimi veya sınırları geçersiz tavla hamlesi (`tavla_hata` ile yanıtlanır)
    TavlaHamleInvalid,
    /// Maç sonu yeni maç için hazır bildirimi (`{ t: "tavla_hazir" }`)
    TavlaHazir,
    /// Admin: tavla masasındaki maçı bozma (`{ t: "admin_tavla_boz", masa }`)
    AdminTavlaBoz {
        masa: usize,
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
    pub kalici: bool,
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
pub struct BlackjackSeatRef {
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
    /// Blackjack masasında oturduğu koltuk (`{ koltuk }`); oturmuyorsa gönderilmez
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blackjack: Option<BlackjackSeatRef>,
    /// Tavla masasında oturduğu masa ve koltuk (0 = Beyaz, 1 = Siyah)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tavla: Option<SeatRef>,
    #[serde(skip_serializing_if = "is_false")]
    pub away: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub bot: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
    /// Yalnız admin'e giden state yayınında doldurulur; diğerlerine asla gönderilmez.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub discord_id: Option<String>,
    /// Yalnız admin'e giden state yayınında doldurulur; diğerlerine asla gönderilmez.
    #[serde(skip_serializing_if = "is_false")]
    pub engelli: bool,
}

#[derive(Serialize)]
pub struct StateMsg {
    pub t: &'static str,
    pub players: Vec<PlayerSnapshot>,
    /// Yalnız adminin kendisine true olarak gider; diğerlerine asla gönderilmez.
    #[serde(skip_serializing_if = "is_false")]
    pub ben_admin: bool,
    /// Yalnız adminin kendisine giden engelli Discord kimlik listesi; diğerlerine asla gönderilmez.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engellenenler: Option<Vec<String>>,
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
        "istaka_dizilim" => {
            let masa = match obj.get("masa") {
                None | Some(Value::Null) => None,
                Some(v) => Some(parse_index(v, table_count)?),
            };
            let raw_yuvalar = obj.get("yuvalar")?.as_array()?;
            if raw_yuvalar.len() > ISTAKA_YUVA_SAYISI {
                return None;
            }
            let mut yuvalar = Vec::with_capacity(raw_yuvalar.len());
            for elem in raw_yuvalar {
                if elem.is_null() {
                    yuvalar.push(None);
                } else {
                    let tas_idx = parse_index(elem, 256)?;
                    yuvalar.push(Some(TasId(tas_idx as u8)));
                }
            }
            Some(ClientMsg::IstakaDizilim { masa, yuvalar })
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
        "admin_kaldir" => {
            let hedef = parse_player_id(obj.get("hedef")?)?;
            Some(ClientMsg::AdminKaldir { hedef })
        }
        "admin_engelle" => {
            let hedef_discord_id = obj
                .get("hedef_discord_id")
                .and_then(Value::as_str)
                .filter(|s| is_valid_discord_snowflake(s))?
                .to_owned();
            let engelle = obj.get("engelle")?.as_bool()?;
            Some(ClientMsg::AdminEngelle {
                hedef_discord_id,
                engelle,
            })
        }
        "admin_oturt" => {
            let masa = parse_index(obj.get("masa")?, table_count)?;
            let koltuk = parse_index(obj.get("koltuk")?, seat_count)?;
            let hedef = parse_player_id(obj.get("hedef")?)?;
            Some(ClientMsg::AdminOturt {
                masa,
                koltuk,
                hedef,
            })
        }
        "admin_boz" => {
            let masa = parse_index(obj.get("masa")?, table_count)?;
            Some(ClientMsg::AdminBoz { masa })
        }
        "admin_bot_ekle" => {
            let masa = parse_index(obj.get("masa")?, table_count)?;
            let adet = parse_index(obj.get("adet")?, 4)?;
            if !(1..=3).contains(&adet) {
                return None;
            }
            Some(ClientMsg::AdminBotEkle { masa, adet })
        }
        "admin_bot_kaldir" => {
            let masa = parse_index(obj.get("masa")?, table_count)?;
            Some(ClientMsg::AdminBotKaldir { masa })
        }
        "bj_otur" => {
            if !has_only_keys(obj, &["t", "koltuk"]) {
                return None;
            }
            let koltuk = parse_index(obj.get("koltuk")?, BJ_KOLTUK_SAYISI)?;
            Some(ClientMsg::BjOtur { koltuk })
        }
        "bj_kalk" => {
            if !has_only_keys(obj, &["t"]) {
                return None;
            }
            Some(ClientMsg::BjKalk)
        }
        "bj_bahis" => {
            if !has_only_keys(obj, &["t", "miktar"]) {
                return None;
            }
            let miktar = parse_u64(obj.get("miktar")?)?;
            Some(ClientMsg::BjBahis { miktar })
        }
        "bj_hamle" => {
            if !has_only_keys(obj, &["t", "hamle", "el", "kart"]) {
                return None;
            }
            let beklenen_el = match (obj.get("el"), obj.get("kart")) {
                (None, None) => None,
                (Some(el), Some(kart)) => {
                    Some((parse_index(el, BJ_MAX_EL)?, parse_index(kart, BJ_MAX_EL_KART + 1)?))
                }
                _ => return None,
            };
            let hamle = match obj.get("hamle")?.as_str()? {
                "KartCek" => BjHamle::KartCek,
                "Dur" => BjHamle::Dur,
                "IkiyeKatla" => BjHamle::IkiyeKatla,
                "Bol" => BjHamle::Bol,
                _ => return None,
            };
            Some(ClientMsg::BjHamle { hamle, beklenen_el })
        }
        "bj_sigorta" => {
            if !has_only_keys(obj, &["t", "al"]) {
                return None;
            }
            let al = obj.get("al")?.as_bool()?;
            Some(ClientMsg::BjSigorta { al })
        }
        "bj_doldur" => {
            if !has_only_keys(obj, &["t"]) {
                return None;
            }
            Some(ClientMsg::BjDoldur)
        }
        "admin_bj_kaldir" => {
            if !has_only_keys(obj, &["t", "oyuncu"]) {
                return None;
            }
            let oyuncu = parse_player_id(obj.get("oyuncu")?)?;
            Some(ClientMsg::AdminBjKaldir { oyuncu })
        }
        "tavla_otur" => {
            let masa = parse_index(obj.get("masa")?, crate::world::TAVLA_TABLE_COUNT)?;
            let koltuk = parse_index(obj.get("koltuk")?, crate::tavla::TAVLA_SEATS_PER_TABLE)?;
            Some(ClientMsg::TavlaOtur { masa, koltuk })
        }
        "tavla_kalk" => Some(ClientMsg::TavlaKalk),
        "tavla_start" => {
            let hedef = match obj.get("hedef") {
                None | Some(Value::Null) => VARSAYILAN_HEDEF_PUAN,
                Some(v) => {
                    let h = parse_index(v, 8)? as u8;
                    if !GECERLI_HEDEF_PUANLAR.contains(&h) {
                        return None;
                    }
                    h
                }
            };
            Some(ClientMsg::TavlaStart { hedef })
        }
        "tavla_zar" => Some(ClientMsg::TavlaZar),
        "tavla_hamle" => {
            let Some(hamle_val) = obj.get("hamle") else {
                return Some(ClientMsg::TavlaHamleInvalid);
            };
            match parse_tavla_hamle(hamle_val) {
                Some(hamle) => Some(ClientMsg::TavlaHamle { hamle }),
                None => Some(ClientMsg::TavlaHamleInvalid),
            }
        }
        "tavla_hazir" => Some(ClientMsg::TavlaHazir),
        "admin_tavla_boz" => {
            let masa = parse_index(obj.get("masa")?, crate::world::TAVLA_TABLE_COUNT)?;
            Some(ClientMsg::AdminTavlaBoz { masa })
        }
        // Bilinmeyen mesaj türleri sessizce yok sayılır
        _ => None,
    }
}

/// JSON nesnesinin yalnızca izinli alan anahtarlarını içerdiğini doğrular (bilinmeyen alan reddi).
fn has_only_keys(obj: &serde_json::Map<String, Value>, allowed: &[&str]) -> bool {
    obj.keys().all(|k| allowed.contains(&k.as_str()))
}

/// Negatif olmayan 64-bit tam sayı doğrulaması (bahis miktarı vb.; taşma ve kesir reddedilir).
fn parse_u64(val: &Value) -> Option<u64> {
    if let Some(i) = val.as_u64() {
        return Some(i);
    }
    if let Some(f) = val.as_f64() {
        if f.is_finite() && f.fract() == 0.0 && f >= 0.0 && f <= 9_007_199_254_740_991.0 {
            return Some(f as u64);
        }
    }
    None
}

/// `[min, max]` aralığında kesin tam sayı doğrulaması.
fn parse_range_u8(val: &Value, min: u8, max: u8) -> Option<u8> {
    let idx = parse_index(val, (max as usize) + 1)?;
    let v = u8::try_from(idx).ok()?;
    (v >= min && v <= max).then_some(v)
}

/// Tavla hamlesini katı biçimde doğrular: yalnız bilinen alanlar, hane 1..=24, zar 1..=6.
fn parse_tavla_hamle(val: &Value) -> Option<TavlaHamle> {
    let map = val.as_object()?;
    if map.len() != 3 {
        return None;
    }
    let kaynak = match map.get("kaynak")? {
        Value::String(s) if s == "Bar" => TavlaKaynak::Bar,
        Value::Object(kobj) if kobj.len() == 1 => {
            let p = parse_range_u8(kobj.get("Hane")?, 1, 24)?;
            TavlaKaynak::Hane(p)
        }
        _ => return None,
    };
    let hedef = match map.get("hedef")? {
        Value::String(s) if s == "Topla" => TavlaHedef::Topla,
        Value::Object(hobj) if hobj.len() == 1 => {
            let p = parse_range_u8(hobj.get("Hane")?, 1, 24)?;
            TavlaHedef::Hane(p)
        }
        _ => return None,
    };
    let zar = parse_range_u8(map.get("zar")?, 1, 6)?;
    Some(TavlaHamle { kaynak, hedef, zar })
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

        let okey_al = parse_client_msg(
            r#"{"t":"okey","hamle":{"OkeyAl":{"masa_dizi":1,"tas":15}}}"#,
            4,
            4,
        );
        match okey_al {
            Some(ClientMsg::Okey {
                hamle: Hamle::OkeyAl { masa_dizi, tas },
            }) => {
                assert_eq!(masa_dizi, 1);
                assert_eq!(tas, TasId(15));
            }
            _ => panic!("OkeyAl ayrıştırılmalıydı"),
        }
        assert!(matches!(
            parse_client_msg(r#"{"t":"okey","hamle":{"OkeyAl":{"masa_dizi":1}}}"#, 4, 4),
            Some(ClientMsg::OkeyInvalid)
        ));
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
    fn istaka_dizilim_ayristirilir_ve_gecersiz_girdiler_reddedilir() {
        // Geçerli: masa + karışık TasId ve null
        match parse_client_msg(
            r#"{"t":"istaka_dizilim","masa":1,"yuvalar":[0,null,17,105,null]}"#,
            4,
            2,
        ) {
            Some(ClientMsg::IstakaDizilim { masa, yuvalar }) => {
                assert_eq!(masa, Some(1));
                assert_eq!(
                    yuvalar,
                    vec![
                        Some(TasId(0)),
                        None,
                        Some(TasId(17)),
                        Some(TasId(105)),
                        None,
                    ]
                );
            }
            _ => panic!("geçerli istaka_dizilim ayrıştırılmalıydı"),
        }

        // Geçerli: masa yok ve tam ISTAKA_YUVA_SAYISI (30) uzunlukta
        let otuz_yuva: Vec<serde_json::Value> = (0..ISTAKA_YUVA_SAYISI)
            .map(|i| {
                if i % 3 == 0 {
                    serde_json::json!(i)
                } else {
                    serde_json::Value::Null
                }
            })
            .collect();
        let raw_30 = serde_json::json!({ "t": "istaka_dizilim", "yuvalar": otuz_yuva }).to_string();
        match parse_client_msg(&raw_30, 4, 2) {
            Some(ClientMsg::IstakaDizilim { masa, yuvalar }) => {
                assert_eq!(masa, None);
                assert_eq!(yuvalar.len(), ISTAKA_YUVA_SAYISI);
                assert_eq!(yuvalar[0], Some(TasId(0)));
                assert_eq!(yuvalar[1], None);
                assert_eq!(yuvalar[3], Some(TasId(3)));
            }
            _ => panic!("30 yuvalık istaka_dizilim ayrıştırılmalıydı"),
        }

        // Geçerli: boş dizi
        assert!(matches!(
            parse_client_msg(r#"{"t":"istaka_dizilim","masa":0,"yuvalar":[]}"#, 4, 2),
            Some(ClientMsg::IstakaDizilim { masa: Some(0), ref yuvalar }) if yuvalar.is_empty()
        ));

        // Fazla uzun (> ISTAKA_YUVA_SAYISI) reddedilir
        let otuz_bir: Vec<serde_json::Value> = vec![serde_json::Value::Null; ISTAKA_YUVA_SAYISI + 1];
        let raw_31 = serde_json::json!({ "t": "istaka_dizilim", "masa": 0, "yuvalar": otuz_bir }).to_string();
        assert!(parse_client_msg(&raw_31, 4, 2).is_none());

        // Bozuk elemanlar reddedilir
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":0,"yuvalar":["5"]}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":0,"yuvalar":[-1]}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":0,"yuvalar":[1.5]}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":0,"yuvalar":[256]}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":0,"yuvalar":[true]}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":0,"yuvalar":[{}]}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":0,"yuvalar":[[]]}"#, 4, 2).is_none());

        // Eksik veya yanlış tipli alanlar reddedilir
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":0}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim"}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":0,"yuvalar":null}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":0,"yuvalar":"abc"}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":2,"yuvalar":[1]}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":-1,"yuvalar":[1]}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"istaka_dizilim","masa":"0","yuvalar":[1]}"#, 4, 2).is_none());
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

    #[test]
    fn admin_mesajlari_ayristirilir_ve_gecersiz_girdiler_reddedilir() {
        assert!(is_valid_discord_snowflake("900000000000000001"));
        assert!(is_valid_discord_snowflake("10000000000000000")); // 17 rakam
        assert!(is_valid_discord_snowflake("18446744073709551615")); // u64::MAX (20 rakam)
        assert!(!is_valid_discord_snowflake("1234567890123456")); // 16 rakam
        assert!(!is_valid_discord_snowflake("123456789012345678901")); // 21 rakam
        assert!(!is_valid_discord_snowflake("99999999999999999999")); // > u64::MAX
        assert!(!is_valid_discord_snowflake("90000000000000000a"));
        assert!(!is_valid_discord_snowflake(" 900000000000000001"));

        assert!(matches!(
            parse_client_msg(r#"{"t":"admin_kaldir","hedef":"p2"}"#, 4, 2),
            Some(ClientMsg::AdminKaldir { ref hedef }) if hedef == "p2"
        ));
        assert!(parse_client_msg(r#"{"t":"admin_kaldir","hedef":""}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_kaldir","hedef":"p 2"}"#, 4, 2).is_none());
        assert!(parse_client_msg(
            &format!(r#"{{"t":"admin_kaldir","hedef":"{}"}}"#, "a".repeat(33)),
            4,
            2
        )
        .is_none());
        assert!(parse_client_msg(r#"{"t":"admin_kaldir"}"#, 4, 2).is_none());

        assert!(matches!(
            parse_client_msg(
                r#"{"t":"admin_engelle","hedef_discord_id":"900000000000000002","engelle":true}"#,
                4,
                2
            ),
            Some(ClientMsg::AdminEngelle {
                ref hedef_discord_id,
                engelle: true,
            }) if hedef_discord_id == "900000000000000002"
        ));
        assert!(matches!(
            parse_client_msg(
                r#"{"t":"admin_engelle","hedef_discord_id":"900000000000000002","engelle":false}"#,
                4,
                2
            ),
            Some(ClientMsg::AdminEngelle {
                ref hedef_discord_id,
                engelle: false,
            }) if hedef_discord_id == "900000000000000002"
        ));
        assert!(parse_client_msg(
            r#"{"t":"admin_engelle","hedef_discord_id":"12345","engelle":true}"#,
            4,
            2
        )
        .is_none());
        assert!(parse_client_msg(
            r#"{"t":"admin_engelle","hedef_discord_id":"900000000000000002","engelle":"evet"}"#,
            4,
            2
        )
        .is_none());

        assert!(matches!(
            parse_client_msg(
                r#"{"t":"admin_oturt","masa":1,"koltuk":3,"hedef":"p5"}"#,
                4,
                2
            ),
            Some(ClientMsg::AdminOturt {
                masa: 1,
                koltuk: 3,
                ref hedef,
            }) if hedef == "p5"
        ));
        assert!(
            parse_client_msg(r#"{"t":"admin_oturt","masa":2,"koltuk":0,"hedef":"p5"}"#, 4, 2)
                .is_none()
        );
        assert!(
            parse_client_msg(r#"{"t":"admin_oturt","masa":0,"koltuk":4,"hedef":"p5"}"#, 4, 2)
                .is_none()
        );
        assert!(parse_client_msg(
            r#"{"t":"admin_oturt","masa":-1,"koltuk":0,"hedef":"p5"}"#,
            4,
            2
        )
        .is_none());
        assert!(parse_client_msg(
            r#"{"t":"admin_oturt","masa":0,"koltuk":0,"hedef":""}"#,
            4,
            2
        )
        .is_none());

        assert!(matches!(
            parse_client_msg(r#"{"t":"admin_boz","masa":0}"#, 4, 2),
            Some(ClientMsg::AdminBoz { masa: 0 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"admin_boz","masa":1}"#, 4, 2),
            Some(ClientMsg::AdminBoz { masa: 1 })
        ));
        assert!(parse_client_msg(r#"{"t":"admin_boz","masa":2}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_boz","masa":-1}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_boz"}"#, 4, 2).is_none());

        assert!(matches!(
            parse_client_msg(r#"{"t":"admin_bot_ekle","masa":0,"adet":1}"#, 4, 2),
            Some(ClientMsg::AdminBotEkle { masa: 0, adet: 1 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"admin_bot_ekle","masa":1,"adet":3}"#, 4, 2),
            Some(ClientMsg::AdminBotEkle { masa: 1, adet: 3 })
        ));
        assert!(parse_client_msg(r#"{"t":"admin_bot_ekle","masa":0,"adet":0}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_bot_ekle","masa":0,"adet":4}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_bot_ekle","masa":0,"adet":-1}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_bot_ekle","masa":0,"adet":1.5}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_bot_ekle","masa":0,"adet":"2"}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_bot_ekle","masa":0}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_bot_ekle","masa":2,"adet":1}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_bot_ekle","adet":1}"#, 4, 2).is_none());

        assert!(matches!(
            parse_client_msg(r#"{"t":"admin_bot_kaldir","masa":0}"#, 4, 2),
            Some(ClientMsg::AdminBotKaldir { masa: 0 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"admin_bot_kaldir","masa":1}"#, 4, 2),
            Some(ClientMsg::AdminBotKaldir { masa: 1 })
        ));
        assert!(parse_client_msg(r#"{"t":"admin_bot_kaldir","masa":2}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_bot_kaldir","masa":-1}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_bot_kaldir"}"#, 4, 2).is_none());

        let normal_snap = PlayerSnapshot {
            id: "p1".to_owned(),
            name: "Ali".to_owned(),
            color: "#d9534f".to_owned(),
            x: 0.0,
            z: 0.0,
            ry: 0.0,
            anim: "idle",
            tea_given: 0,
            seat: None,
            koltuk: None,
            salon: None,
            yanci: None,
            blackjack: None,
            tavla: None,
            away: false,
            bot: false,
            avatar: None,
            discord_id: None,
            engelli: false,
        };
        let normal_json = serde_json::to_value(&normal_snap).expect("normal snapshot JSON");
        assert!(normal_json.get("bot").is_none());
        assert!(normal_json.get("tavla").is_none());

        let bot_snap = PlayerSnapshot {
            bot: true,
            ..normal_snap
        };
        let bot_json = serde_json::to_value(&bot_snap).expect("bot snapshot JSON");
        assert_eq!(bot_json["bot"], true);
    }

    #[test]
    fn blackjack_mesajlari_ayristirilir_ve_bilinmeyen_alan_tip_reddedilir() {
        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_otur","koltuk":0}"#, 4, 2),
            Some(ClientMsg::BjOtur { koltuk: 0 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_otur","koltuk":4}"#, 4, 2),
            Some(ClientMsg::BjOtur { koltuk: 4 })
        ));
        assert!(parse_client_msg(r#"{"t":"bj_otur","koltuk":5}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"bj_otur","koltuk":-1}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"bj_otur","koltuk":"0"}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"bj_otur","koltuk":0,"ekstra":1}"#, 4, 2).is_none());

        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_kalk"}"#, 4, 2),
            Some(ClientMsg::BjKalk)
        ));
        assert!(parse_client_msg(r#"{"t":"bj_kalk","fazla":true}"#, 4, 2).is_none());

        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_bahis","miktar":100}"#, 4, 2),
            Some(ClientMsg::BjBahis { miktar: 100 })
        ));
        assert!(parse_client_msg(r#"{"t":"bj_bahis","miktar":-10}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"bj_bahis","miktar":10.5}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"bj_bahis","miktar":"100"}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"bj_bahis","miktar":100,"ek":0}"#, 4, 2).is_none());

        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_hamle","hamle":"KartCek"}"#, 4, 2),
            Some(ClientMsg::BjHamle {
                hamle: BjHamle::KartCek,
                beklenen_el: None
            })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_hamle","hamle":"Dur"}"#, 4, 2),
            Some(ClientMsg::BjHamle {
                hamle: BjHamle::Dur,
                beklenen_el: None
            })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_hamle","hamle":"IkiyeKatla"}"#, 4, 2),
            Some(ClientMsg::BjHamle {
                hamle: BjHamle::IkiyeKatla,
                beklenen_el: None
            })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_hamle","hamle":"Bol"}"#, 4, 2),
            Some(ClientMsg::BjHamle {
                hamle: BjHamle::Bol,
                beklenen_el: None
            })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_hamle","hamle":"Dur","el":1,"kart":3}"#, 4, 2),
            Some(ClientMsg::BjHamle {
                hamle: BjHamle::Dur,
                beklenen_el: Some((1, 3))
            })
        ));
        for bozuk in [
            r#"{"t":"bj_hamle","hamle":"Dur","el":1}"#,
            r#"{"t":"bj_hamle","hamle":"Dur","kart":3}"#,
            r#"{"t":"bj_hamle","hamle":"Dur","el":2,"kart":3}"#,
            r#"{"t":"bj_hamle","hamle":"Dur","el":0,"kart":-1}"#,
            r#"{"t":"bj_hamle","hamle":"Dur","el":null,"kart":2}"#,
        ] {
            assert!(parse_client_msg(bozuk, 4, 2).is_none(), "{bozuk}");
        }
        assert!(parse_client_msg(r#"{"t":"bj_hamle","hamle":"Teslim"}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"bj_hamle","hamle":1}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"bj_hamle","hamle":"Dur","x":1}"#, 4, 2).is_none());

        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_sigorta","al":true}"#, 4, 2),
            Some(ClientMsg::BjSigorta { al: true })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_sigorta","al":false}"#, 4, 2),
            Some(ClientMsg::BjSigorta { al: false })
        ));
        assert!(parse_client_msg(r#"{"t":"bj_sigorta","al":"evet"}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"bj_sigorta","al":true,"x":1}"#, 4, 2).is_none());

        assert!(matches!(
            parse_client_msg(r#"{"t":"bj_doldur"}"#, 4, 2),
            Some(ClientMsg::BjDoldur)
        ));
        assert!(parse_client_msg(r#"{"t":"bj_doldur","x":1}"#, 4, 2).is_none());

        assert!(matches!(
            parse_client_msg(r#"{"t":"admin_bj_kaldir","oyuncu":"p2"}"#, 4, 2),
            Some(ClientMsg::AdminBjKaldir { ref oyuncu }) if oyuncu == "p2"
        ));
        assert!(parse_client_msg(r#"{"t":"admin_bj_kaldir","oyuncu":""}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_bj_kaldir","oyuncu":"p2","x":1}"#, 4, 2).is_none());

        let bj_snap = PlayerSnapshot {
            id: "p1".to_owned(),
            name: "Ali".to_owned(),
            color: "#d9534f".to_owned(),
            x: -17.65,
            z: 1.5,
            ry: -1.571,
            anim: "sit",
            tea_given: 0,
            seat: None,
            koltuk: None,
            salon: None,
            yanci: None,
            blackjack: Some(BlackjackSeatRef { koltuk: 2 }),
            tavla: None,
            away: false,
            bot: false,
            avatar: None,
            discord_id: None,
            engelli: false,
        };
        let bj_json = serde_json::to_value(&bj_snap).expect("bj snapshot JSON");
        assert_eq!(bj_json["blackjack"], serde_json::json!({ "koltuk": 2 }));
    }

    #[test]
    fn tavla_mesajlari_ayristirilir_ve_gecersiz_girdiler_reddedilir() {
        // tavla_otur
        assert!(matches!(
            parse_client_msg(r#"{"t":"tavla_otur","masa":0,"koltuk":1}"#, 4, 2),
            Some(ClientMsg::TavlaOtur { masa: 0, koltuk: 1 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"tavla_otur","masa":1,"koltuk":0}"#, 4, 2),
            Some(ClientMsg::TavlaOtur { masa: 1, koltuk: 0 })
        ));
        assert!(parse_client_msg(r#"{"t":"tavla_otur","masa":2,"koltuk":0}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"tavla_otur","masa":0,"koltuk":2}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"tavla_otur","masa":-1,"koltuk":0}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"tavla_otur","koltuk":0}"#, 4, 2).is_none());

        // tavla_kalk, tavla_zar, tavla_hazir
        assert!(matches!(
            parse_client_msg(r#"{"t":"tavla_kalk"}"#, 4, 2),
            Some(ClientMsg::TavlaKalk)
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"tavla_zar"}"#, 4, 2),
            Some(ClientMsg::TavlaZar)
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"tavla_hazir"}"#, 4, 2),
            Some(ClientMsg::TavlaHazir)
        ));

        // tavla_start
        assert!(matches!(
            parse_client_msg(r#"{"t":"tavla_start"}"#, 4, 2),
            Some(ClientMsg::TavlaStart { hedef: 5 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"tavla_start","hedef":3}"#, 4, 2),
            Some(ClientMsg::TavlaStart { hedef: 3 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"tavla_start","hedef":7}"#, 4, 2),
            Some(ClientMsg::TavlaStart { hedef: 7 })
        ));
        assert!(parse_client_msg(r#"{"t":"tavla_start","hedef":4}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"tavla_start","hedef":0}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"tavla_start","hedef":"5"}"#, 4, 2).is_none());

        // tavla_hamle: normal, bar, topla
        assert!(matches!(
            parse_client_msg(
                r#"{"t":"tavla_hamle","hamle":{"kaynak":{"Hane":13},"hedef":{"Hane":8},"zar":5}}"#,
                4,
                2
            ),
            Some(ClientMsg::TavlaHamle {
                hamle: TavlaHamle {
                    kaynak: TavlaKaynak::Hane(13),
                    hedef: TavlaHedef::Hane(8),
                    zar: 5,
                }
            })
        ));
        assert!(matches!(
            parse_client_msg(
                r#"{"t":"tavla_hamle","hamle":{"kaynak":"Bar","hedef":{"Hane":22},"zar":3}}"#,
                4,
                2
            ),
            Some(ClientMsg::TavlaHamle {
                hamle: TavlaHamle {
                    kaynak: TavlaKaynak::Bar,
                    hedef: TavlaHedef::Hane(22),
                    zar: 3,
                }
            })
        ));
        assert!(matches!(
            parse_client_msg(
                r#"{"t":"tavla_hamle","hamle":{"kaynak":{"Hane":4},"hedef":"Topla","zar":6}}"#,
                4,
                2
            ),
            Some(ClientMsg::TavlaHamle {
                hamle: TavlaHamle {
                    kaynak: TavlaKaynak::Hane(4),
                    hedef: TavlaHedef::Topla,
                    zar: 6,
                }
            })
        ));

        // tavla_hamle geçersiz biçimler / sınır dışı hane ve zar -> TavlaHamleInvalid
        for bad in [
            r#"{"t":"tavla_hamle"}"#,
            r#"{"t":"tavla_hamle","hamle":null}"#,
            r#"{"t":"tavla_hamle","hamle":{"kaynak":{"Hane":0},"hedef":{"Hane":1},"zar":1}}"#,
            r#"{"t":"tavla_hamle","hamle":{"kaynak":{"Hane":25},"hedef":{"Hane":20},"zar":5}}"#,
            r#"{"t":"tavla_hamle","hamle":{"kaynak":{"Hane":10},"hedef":{"Hane":0},"zar":5}}"#,
            r#"{"t":"tavla_hamle","hamle":{"kaynak":{"Hane":10},"hedef":{"Hane":25},"zar":5}}"#,
            r#"{"t":"tavla_hamle","hamle":{"kaynak":{"Hane":10},"hedef":{"Hane":5},"zar":0}}"#,
            r#"{"t":"tavla_hamle","hamle":{"kaynak":{"Hane":10},"hedef":{"Hane":5},"zar":7}}"#,
            r#"{"t":"tavla_hamle","hamle":{"kaynak":"Topla","hedef":"Bar","zar":3}}"#,
            r#"{"t":"tavla_hamle","hamle":{"kaynak":{"Hane":6},"hedef":{"Hane":4},"zar":2,"ekstra":1}}"#,
            r#"{"t":"tavla_hamle","hamle":{"kaynak":{"Hane":6,"x":1},"hedef":{"Hane":4},"zar":2}}"#,
        ] {
            assert!(
                matches!(
                    parse_client_msg(bad, 4, 2),
                    Some(ClientMsg::TavlaHamleInvalid)
                ),
                "geçersiz hamle TavlaHamleInvalid dönmeliydi: {bad}"
            );
        }

        // admin_tavla_boz
        assert!(matches!(
            parse_client_msg(r#"{"t":"admin_tavla_boz","masa":0}"#, 4, 2),
            Some(ClientMsg::AdminTavlaBoz { masa: 0 })
        ));
        assert!(matches!(
            parse_client_msg(r#"{"t":"admin_tavla_boz","masa":1}"#, 4, 2),
            Some(ClientMsg::AdminTavlaBoz { masa: 1 })
        ));
        assert!(parse_client_msg(r#"{"t":"admin_tavla_boz","masa":2}"#, 4, 2).is_none());
        assert!(parse_client_msg(r#"{"t":"admin_tavla_boz"}"#, 4, 2).is_none());
    }
}
