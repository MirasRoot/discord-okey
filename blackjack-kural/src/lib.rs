//! Blackjack saf Rust kural motoru.
//!
//! Bu crate saf oyun mantığını içerir: I/O, ağ, zaman, async ve `unsafe` kod yoktur.
//! Gerçek para yoktur; tüm fiş ve bahisler tam sayı (`u64`) olarak tutulur.
//! Dışarıdan gelen tüm geçersiz girdiler `panic` yerine [`BjHata`] döndürür.

#![forbid(unsafe_code)]

pub mod gorunum;
pub mod hata;
pub mod kart;
pub mod masa;

pub use gorunum::{ElGorunumu, Gorunum, KoltukGorunumu, KrupiyeGorunumu};
pub use hata::BjHata;
pub use kart::{
    desteleri_olustur, el_degeri, Ayakkabi, ElDegeri, Kart, Renk, Rutbe, DESTE_KART_SAYISI,
    VARSAYILAN_PENETRASYON_YUZDE,
};
pub use masa::{
    Asama, Ayarlar, ElDurumu, ElSonucTuru, ElSonucu, Hamle, HamleSonucu, KoltukSonucu, Masa, Sira,
    SonElOzeti, KOLTUK_SAYISI,
};
