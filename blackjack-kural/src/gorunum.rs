//! Oyuncu ve izleyiciler için gizli bilgi sızdırmayan Blackjack masa görünümleri.

use serde::{Deserialize, Serialize};

use crate::kart::{ElDegeri, Kart};
use crate::masa::{Asama, Ayarlar, ElDurumu, Hamle, Sira, SonElOzeti, KOLTUK_SAYISI};

/// Krupiyenin istemciye gönderilen görünümü.
///
/// `kapali_kart`, oyun `Asama::Krupiye` aşamasına gelene kadar her zaman `None`
/// (JSON'da `null`) olarak gönderilir ve `gorunen_deger` hesabına katılmaz.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KrupiyeGorunumu {
    pub acik_kart: Option<Kart>,
    pub kapali_kart: Option<Kart>,
    pub kapali_kart_var: bool,
    pub ek_kartlar: Vec<Kart>,
    pub gorunen_deger: ElDegeri,
}

/// Bir oyuncu elinin görünümü.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ElGorunumu {
    pub kartlar: Vec<Kart>,
    pub deger: ElDegeri,
    pub bahis: u64,
    pub bolunmus: bool,
    pub ikiye_katlandi: bool,
    pub durum: ElDurumu,
}

/// Masadaki bir koltuğun görünümü.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KoltukGorunumu {
    pub koltuk: usize,
    pub fis: u64,
    pub bahis: u64,
    pub eller: Vec<ElGorunumu>,
    pub sigorta_bahsi: u64,
    pub sigorta_karari: Option<bool>,
    pub ayrildi: bool,
}

/// İstemciye gönderilecek tam masa görünümü.
///
/// Ayakkabı içeriği asla gönderilmez; yalnızca kalan ve toplam kart sayıları paylaşılır.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Gorunum {
    pub izleyen: Option<usize>,
    pub asama: Asama,
    pub ayarlar: Ayarlar,
    pub sira: Option<Sira>,
    pub krupiye: KrupiyeGorunumu,
    pub koltuklar: [Option<KoltukGorunumu>; KOLTUK_SAYISI],
    pub kalan_kart_sayisi: usize,
    pub toplam_kart_sayisi: usize,
    pub izinli_hamleler: Vec<Hamle>,
    pub son_el: Option<SonElOzeti>,
}
