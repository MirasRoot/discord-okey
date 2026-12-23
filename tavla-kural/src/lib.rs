//! Geleneksel tavla saf Rust kural motoru.
//!
//! Bu crate yalnız oyun kurallarını içerir: ağ, zaman, I/O ve `unsafe` kod yoktur.
//! Geçersiz tüm dış girdiler `panic` yerine [`TavlaHata`] döndürür.

#![forbid(unsafe_code)]

pub mod gorunum;
pub mod hamle;
pub mod hata;
pub mod mac;
pub mod oyun;
pub mod tahta;
pub mod zar;

pub use gorunum::{gorunum, oyun_gorunumu, Gorunum};
pub use hamle::{
    hamle_yasal_mi, ilk_maksimal_dizi, kalan_zarlarla_yasal_diziler, tek_zar_hamleleri,
    yasal_diziler, yasal_ilk_hamleler, Hamle, Hedef, Kaynak,
};
pub use hata::TavlaHata;
pub use mac::{Mac, GECERLI_HEDEF_PUANLAR, VARSAYILAN_HEDEF_PUAN};
pub use oyun::{bitis_hesapla, Ayarlar, Bitis, BitisTuru, HamleSonucu, Oyun, ZarAtmaSonucu};
pub use tahta::{Renk, Tahta, HANE_SAYISI, PUL_SAYISI};
pub use zar::{acilis_yap, acilis_zari, tek_zar_at, zar_at, AcilisSonucu, Zar};
