//! Kural motoru hata türleri.

use std::error::Error;
use std::fmt;

use serde::{Deserialize, Serialize};

use crate::tas::TasId;

/// Kural motorundan dönebilecek tüm hatalar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum KuralHatasi {
    /// Oyuncu indeksi 0..4 aralığı dışında.
    GecersizOyuncu(usize),
    /// Taş sayısı 1..=13 aralığı dışında.
    GecersizSayi(u8),
    /// Destede geçerli gösterge olabilecek normal taş yok.
    GostergeSecilemedi,
    /// Taş grubu geçerli bir per, seri veya çift oluşturmuyor.
    GecersizDizi,
    /// El zaten bitmiş durumda, yeni hamle kabul edilmez.
    ElBitti,
    /// Hamleyi gönderen oyuncunun sırası değil.
    SiraSendeDegil { sira: usize, istenen: usize },
    /// Taş çekmeden açma, yeni dizi, işleme veya atma yapılamaz.
    OnceCekmelisin,
    /// Bu turda zaten taş çekildi (veya ilk oyuncunun 22 taşlı ilk turu).
    ZatenCektin,
    /// Soldaki oyuncunun alınabilecek atık taşı yok.
    SoldaTasYok,
    /// Soldan alınan taş bu turda bir dizide (veya açılışta) kullanılmadı.
    SoldanAlinanKullanilmadi(TasId),
    /// Soldan alınan taş bu durumda geri bırakılamaz.
    SoldanGeriBirakilamaz,
    /// Geri bırakılan taş aynı turda tekrar soldan alınamaz; desteden çekilmelidir.
    SoldanTekrarAlinamaz,
    /// Belirtilen taş oyuncunun elinde bulunmuyor.
    TasEldeYok(TasId),
    /// Aynı hamlede aynı fiziksel taş birden fazla kez verildi.
    TekrarliTas(TasId),
    /// Oyuncu bu elde zaten açmış.
    ZatenAcildi,
    /// Açmamış oyuncu yeni dizi koyamaz veya işleme yapamaz.
    AcilmamisOyuncu,
    /// Çiftle açan oyuncu sonradan yeni per veya seri açamaz.
    CiftAcanDiziAcamaz,
    /// Seri/per açılışında toplam değer 101 barajının altında.
    YetersizAcilis { toplam: u32, gereken: u32 },
    /// Çiftle açılışta çift sayısı 5'ten az.
    YetersizCift { adet: usize, gereken: usize },
    /// Aynı açılış hamlesinde çiftler ile per/seriler karıştırılamaz.
    KarisikAcilis,
    /// Masada belirtilen indekste dizi yok.
    GecersizMasaDizisi(usize),
    /// Çift dizisine taş işlenemez.
    CifteIslenemez,
    /// Seçilen taş belirtilen masa dizisine yasal olarak eklenemiyor.
    IslemeBasarisiz,
    /// Tur taş atarak bitmek zorunda olduğundan elde en az bir taş kalmalıdır.
    AtilacakTasKalmadi,
    /// Kurulumda tekrar eden taş kimliği var.
    GecersizKurulum(String),
    /// Geçersiz oyun el sayısı (standart oyunlar için 3, 5, 7, 9 veya 11 olmalıdır).
    GecersizElSayisi(usize),
    /// Oyun tamamlandı, yeni el başlatılamaz.
    OyunBitti,
    /// Aktif bir el yok.
    AktifElYok,
    /// Mevcut el henüz bitmedi.
    ElDevamEdiyor,
    /// Bu el puan defterine zaten kaydedilmiş.
    ElZatenKaydedildi,
    /// Kapalı deste boş olduğu için desteden taş çekilemez.
    DesteBos,
    /// Deste boş değilken soldan almama (pas) yapılamaz.
    DesteBosDegil,
    /// Çifte işleme hedefi olan oyuncu bu elde çiftle açmamış.
    HedefCiftAcmamis(usize),
    /// (Artık kilit uygulanmıyor; geriye uyumluluk için korunur.)
    HataliAcmaBuTurYapildi,
    /// Takımlı modda takım arkadaşının açtığı dizi veya çifte işleme yapılamaz.
    TakimArkadasinaIslenemez,
    /// Aynı turda bir masa dizisine en çok 2 taş işlenebilir.
    IslemeSiniriAsildi,
    /// Otomatik açma barajı (101 puan / 5 çift) tutmadı; hatalı açma cezası bu elde zaten yazıldı.
    AcilisBarajiTutmadi,
}

impl fmt::Display for KuralHatasi {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            KuralHatasi::GecersizOyuncu(o) => write!(f, "geçersiz oyuncu indeksi: {}", o),
            KuralHatasi::GecersizSayi(s) => write!(f, "geçersiz taş sayısı: {} (1..=13 olmalı)", s),
            KuralHatasi::GostergeSecilemedi => {
                write!(f, "destede gösterge seçilebilecek normal taş bulunamadı")
            }
            KuralHatasi::GecersizDizi => write!(f, "taş grubu geçerli bir dizi oluşturmuyor"),
            KuralHatasi::ElBitti => write!(f, "el zaten bitti"),
            KuralHatasi::SiraSendeDegil { sira, istenen } => {
                write!(f, "sıra oyuncu {}'de, oyuncu {} hamle yapamaz", sira, istenen)
            }
            KuralHatasi::OnceCekmelisin => write!(f, "önce desteden veya soldan taş çekmelisin"),
            KuralHatasi::ZatenCektin => write!(f, "bu turda tekrar taş çekilemez"),
            KuralHatasi::SoldaTasYok => write!(f, "soldaki oyuncunun alınabilecek taşı yok"),
            KuralHatasi::SoldanAlinanKullanilmadi(id) => {
                write!(f, "soldan alınan taş ({:?}) bu turda kullanılmalıdır", id)
            }
            KuralHatasi::SoldanGeriBirakilamaz => {
                write!(f, "soldan alınan taş geri bırakılamaz")
            }
            KuralHatasi::SoldanTekrarAlinamaz => {
                write!(f, "geri bırakılan taş aynı turda tekrar soldan alınamaz")
            }
            KuralHatasi::TasEldeYok(id) => write!(f, "taş ({:?}) oyuncunun elinde yok", id),
            KuralHatasi::TekrarliTas(id) => {
                write!(f, "aynı taş ({:?}) birden fazla kez kullanılamaz", id)
            }
            KuralHatasi::ZatenAcildi => write!(f, "oyuncu bu elde zaten açtı"),
            KuralHatasi::AcilmamisOyuncu => write!(f, "bu hamle için önce el açılmalıdır"),
            KuralHatasi::CiftAcanDiziAcamaz => {
                write!(f, "çiftle açan oyuncu yeni per veya seri açamaz")
            }
            KuralHatasi::YetersizAcilis { toplam, gereken } => {
                write!(f, "yetersiz açılış: {} (en az {} gerekli)", toplam, gereken)
            }
            KuralHatasi::YetersizCift { adet, gereken } => {
                write!(f, "yetersiz çift: {} (en az {} gerekli)", adet, gereken)
            }
            KuralHatasi::KarisikAcilis => {
                write!(f, "açılışta çiftler ile seri/perler karıştırılamaz")
            }
            KuralHatasi::GecersizMasaDizisi(i) => write!(f, "geçersiz masa dizisi indeksi: {}", i),
            KuralHatasi::CifteIslenemez => write!(f, "çift dizisine taş işlenemez"),
            KuralHatasi::IslemeBasarisiz => write!(f, "taş bu masa dizisine uymuyor"),
            KuralHatasi::AtilacakTasKalmadi => {
                write!(f, "tur taş atarak bitmeli, elde en az bir taş kalmalıdır")
            }
            KuralHatasi::GecersizKurulum(msg) => write!(f, "geçersiz el kurulumu: {}", msg),
            KuralHatasi::GecersizElSayisi(n) => {
                write!(f, "geçersiz el sayısı: {} (3, 5, 7, 9 veya 11 olmalı)", n)
            }
            KuralHatasi::OyunBitti => write!(f, "oyun zaten tamamlandı"),
            KuralHatasi::AktifElYok => write!(f, "şu an aktif bir el yok"),
            KuralHatasi::ElDevamEdiyor => write!(f, "mevcut el bitmeden yeni el başlatılamaz"),
            KuralHatasi::ElZatenKaydedildi => write!(f, "bu el puan defterine zaten kaydedildi"),
            KuralHatasi::DesteBos => write!(f, "deste boş, desteden taş çekilemez"),
            KuralHatasi::DesteBosDegil => {
                write!(f, "deste boş değilken soldan almama (pas) yapılamaz")
            }
            KuralHatasi::HedefCiftAcmamis(o) => {
                write!(f, "hedef oyuncu ({}) bu elde çiftle açmamış", o)
            }
            KuralHatasi::HataliAcmaBuTurYapildi => {
                write!(f, "bu turda zaten hatalı açma yapıldı, tekrar denenemez")
            }
            KuralHatasi::TakimArkadasinaIslenemez => {
                write!(
                    f,
                    "takımlı modda takım arkadaşının dizisine veya çiftine işleme yapılamaz"
                )
            }
            KuralHatasi::IslemeSiniriAsildi => {
                write!(f, "aynı turda bir diziye en çok 2 taş işlenebilir")
            }
            KuralHatasi::AcilisBarajiTutmadi => {
                write!(f, "açmak için 101 puan ya da 5 çift gerekiyor")
            }
        }
    }
}

impl Error for KuralHatasi {}
