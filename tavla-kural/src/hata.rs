//! Tavla kural motoru hata türleri.

use std::error::Error;
use std::fmt;

use serde::{Deserialize, Serialize};

use crate::tahta::Renk;

/// Tavla kural motorundan dönebilecek tüm hatalar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TavlaHata {
    /// Oyun zaten bitti; yeni zar atılamaz veya hamle yapılamaz.
    OyunBitti,
    /// Maç hedef puana ulaşarak tamamlandı; yeni oyun başlatılamaz.
    MacBitti,
    /// Mevcut oyun henüz bitmeden yeni oyun başlatılamaz.
    OyunDevamEdiyor,
    /// İstenen işlemi yapan oyuncunun sırası değil.
    SiraSendeDegil {
        /// Şu an sırası gelen renk.
        sira: Renk,
        /// İşlemi yapmaya çalışan renk.
        istenen: Renk,
    },
    /// Hamle yapmadan önce zar atılmalıdır.
    ZarYok,
    /// Bu turda zar zaten atıldı; önce kalan hamleler oynanmalıdır.
    ZarZatenAtildi,
    /// Zar değerleri 1..=6 aralığında olmalıdır.
    GecersizZar(u8, u8),
    /// Hamle mevcut tahta ve kalan zarlarla yasal değil veya zorunlu kuralı ihlal ediyor.
    GecersizHamle,
    /// Tahta kurulumu 15 pul bütünlüğünü veya hane sınırlarını sağlamıyor.
    GecersizTahta(String),
    /// Geçersiz maç hedef puanı (yalnız 3, 5 veya 7 olabilir).
    GecersizHedefPuan(u8),
}

impl fmt::Display for TavlaHata {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TavlaHata::OyunBitti => write!(f, "oyun zaten bitti"),
            TavlaHata::MacBitti => write!(f, "maç zaten tamamlandı"),
            TavlaHata::OyunDevamEdiyor => write!(f, "mevcut oyun bitmeden yeni oyun başlatılamaz"),
            TavlaHata::SiraSendeDegil { sira, istenen } => {
                write!(f, "sıra {:?}'da, {:?} hamle yapamaz", sira, istenen)
            }
            TavlaHata::ZarYok => write!(f, "hamle yapmadan önce zar atılmalıdır"),
            TavlaHata::ZarZatenAtildi => write!(f, "bu turda zar zaten atıldı"),
            TavlaHata::GecersizZar(a, b) => {
                write!(f, "geçersiz zar: ({}, {}) (1..=6 olmalı)", a, b)
            }
            TavlaHata::GecersizHamle => write!(f, "geçersiz hamle"),
            TavlaHata::GecersizTahta(msg) => write!(f, "geçersiz tahta kurulumu: {}", msg),
            TavlaHata::GecersizHedefPuan(p) => {
                write!(f, "geçersiz maç hedef puanı: {} (3, 5 veya 7 olmalı)", p)
            }
        }
    }
}

impl Error for TavlaHata {}
