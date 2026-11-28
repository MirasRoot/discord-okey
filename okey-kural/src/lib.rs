//! 101 Okey (standart, varyantsız) kural motoru.
//!
//! Bu crate saf oyun mantığını içerir: I/O, ağ, async ve `unsafe` kod yoktur.
//! Dışarıdan gelen tüm geçersiz girdiler `panic` yerine [`KuralHatasi`] döndürür.

#![forbid(unsafe_code)]

pub mod dizi;
pub mod gorunum;
pub mod gosterge;
pub mod hata;
pub mod oyun;
pub mod puan;
pub mod tas;

pub use dizi::{
    cift_olarak_degerlendir, dizi_degerlendir, per_olarak_degerlendir, seri_olarak_degerlendir,
    Dizi, DiziTuru,
};
pub use gorunum::{
    gorunum, izleyici_gorunumu, yanci_gorunumu, AcikMasaBilgisi, IzleyiciGorunumu,
    MasaDizisiGorunumu, OyuncuGorunumu, YanciGorunumu,
};
pub use gosterge::{gosterge_sec, okey_bul, sahte_okey_degeri};
pub use hata::KuralHatasi;
pub use oyun::{
    sagdaki, soldaki, takim_arkadasi, AcilisTuru, Bitis, BitisTuru, Ceza, CezaTuru, El, ElDurumu,
    ElKurulum, Hamle, MasaDizisi, Olay, TurAsamasi, ACILIS_BARAJI, CIFT_ACILIS_BARAJI,
    OYUNCU_SAYISI, TUR_BASINA_ISLEME_SINIRI,
};
pub use puan::{
    el_kalan_puani, el_puanla, ElKaydi, Oyun, OyunAyarlari, GECERLI_EL_SAYILARI,
    VARSAYILAN_EL_SAYISI,
};
pub use tas::{tam_set, FizikselTas, Renk, Tas, TasDegeri, TasId, TOPLAM_TAS_SAYISI};
