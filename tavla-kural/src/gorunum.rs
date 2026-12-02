//! Oyuncular ve izleyiciler için ortak açık tavla görünümü.

use serde::{Deserialize, Serialize};

use crate::mac::Mac;
use crate::oyun::{Bitis, Oyun};
use crate::tahta::{Renk, HANE_SAYISI};
use crate::zar::Zar;

/// Tavla masasının serileştirilebilir açık görünümü.
///
/// Tavlada gizli bilgi olmadığından her oyuncu ve izleyici aynı görünümü alır.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Gorunum {
    /// 24 haneli perspektifsiz mutlak tahta (pozitif Beyaz, negatif Siyah).
    pub tahta: [i8; HANE_SAYISI],
    /// Barda bekleyen pul sayıları: `[Beyaz, Siyah]`.
    pub bar: [u8; 2],
    /// Toplanmış pul sayıları: `[Beyaz, Siyah]`.
    pub toplanan: [u8; 2],
    /// Sıranın hangi renkte olduğu.
    pub sira: Renk,
    /// Aktif turda atılmış zarlar (henüz zar atılmadıysa `None`).
    pub zarlar: Option<Zar>,
    /// Bu turda henüz oynanmamış zar değerleri.
    pub kalan_zarlar: Vec<u8>,
    /// Maç puanı: `[Beyaz, Siyah]` (tekil oyunda `[0, 0]`).
    pub mac_puani: [u8; 2],
    /// Maç hedef puanı (tekil oyunda `None`).
    pub hedef_puan: Option<u8>,
    /// Maç tamamlandıysa kazanan renk.
    pub mac_kazanani: Option<Renk>,
    /// Aktif oyun tamamlandıysa bitiş bilgisi.
    pub bitis: Option<Bitis>,
}

/// Bir maçın güncel açık görünümünü üretir.
pub fn gorunum(mac: &Mac) -> Gorunum {
    let oyun = mac.oyun();
    let tahta = oyun.tahta();
    Gorunum {
        tahta: tahta.haneler,
        bar: tahta.bar,
        toplanan: tahta.toplanan,
        sira: oyun.sira(),
        zarlar: oyun.zar(),
        kalan_zarlar: oyun.kalan_zarlar().to_vec(),
        mac_puani: mac.puan(),
        hedef_puan: Some(mac.hedef_puan()),
        mac_kazanani: mac.kazanan(),
        bitis: oyun.bitis(),
    }
}

/// Tekil bir oyunun açık görünümünü üretir (`mac_puani = [0, 0]`).
pub fn oyun_gorunumu(oyun: &Oyun) -> Gorunum {
    let tahta = oyun.tahta();
    Gorunum {
        tahta: tahta.haneler,
        bar: tahta.bar,
        toplanan: tahta.toplanan,
        sira: oyun.sira(),
        zarlar: oyun.zar(),
        kalan_zarlar: oyun.kalan_zarlar().to_vec(),
        mac_puani: [0, 0],
        hedef_puan: None,
        mac_kazanani: None,
        bitis: oyun.bitis(),
    }
}
