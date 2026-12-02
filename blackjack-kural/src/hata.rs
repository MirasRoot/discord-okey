//! Blackjack kural motoru hata türleri.

use std::error::Error;
use std::fmt;

use serde::{Deserialize, Serialize};

use crate::masa::{Asama, Sira};

/// Kural motorundan dönebilecek tüm hatalar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum BjHata {
    /// Koltuk indeksi 0..5 aralığı dışında.
    GecersizKoltuk(usize),
    /// Belirtilen koltuk zaten dolu.
    KoltukDolu(usize),
    /// Koltukta el ortasında ayrılan oyuncunun eli sürüyor; el bitince boşalır.
    KoltukBosaliyor(usize),
    /// Belirtilen koltuk boş (veya oyuncu masadan ayrılmış).
    KoltukBos(usize),
    /// Hamleyi gönderen oyuncunun sırası değil.
    SiraSendeDegil { sira: Option<Sira>, istenen: usize },
    /// İstenen işlem oyunun mevcut aşamasında geçerli değil.
    YanlisAsama { beklenen: Asama, mevcut: Asama },
    /// Bahis miktarı min_bahis..=max_bahis aralığı dışında.
    GecersizBahis { miktar: u64, min: u64, max: u64 },
    /// Oyuncunun fişi bu işlem için yetersiz.
    YetersizFis { mevcut: u64, gereken: u64 },
    /// Dağıtım başlatmak için en az bir oyuncunun bahis koymuş olması gerekir.
    BahisYok,
    /// Belirtilen koltuk bu elde aktif değil.
    ElAktifDegil(usize),
    /// Mevcut el bölünemez (aynı rütbe değil, 2 kart değil veya bölme sınırına ulaşıldı).
    BolmeYok,
    /// Mevcut elde ikiye katlama yapılamaz (2 kart değil veya bölünmüş elde DAS kapalı).
    IkiyeKatlamaYok,
    /// Bu bahis için sigorta alınamaz (ör. sigorta bedeli 0).
    SigortaYok,
    /// Oyuncu bu elde sigorta kararını zaten verdi.
    SigortaZatenKararVerildi(usize),
    /// Aktif bahsi veya devam eden eli olan oyuncu yeniden dolum yapamaz.
    AktifBahisVar,
    /// Oyuncunun fişi en az min_bahis olduğundan yeniden dolum gerekmez.
    YenidenDolumGereksiz,
}

impl fmt::Display for BjHata {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BjHata::GecersizKoltuk(k) => write!(f, "geçersiz koltuk indeksi: {}", k),
            BjHata::KoltukDolu(k) => write!(f, "koltuk {} zaten dolu", k),
            BjHata::KoltukBosaliyor(k) => write!(f, "koltuk {} el bitince boşalır", k),
            BjHata::KoltukBos(k) => write!(f, "koltuk {} boş", k),
            BjHata::SiraSendeDegil { sira, istenen } => {
                write!(f, "sıra {:?} konumunda, koltuk {} hamle yapamaz", sira, istenen)
            }
            BjHata::YanlisAsama { beklenen, mevcut } => {
                write!(f, "yanlış aşama: {:?} bekleniyordu, mevcut {:?}", beklenen, mevcut)
            }
            BjHata::GecersizBahis { miktar, min, max } => {
                write!(f, "geçersiz bahis: {} ({}..={} aralığında olmalı)", miktar, min, max)
            }
            BjHata::YetersizFis { mevcut, gereken } => {
                write!(f, "yetersiz fiş: mevcut {}, gereken {}", mevcut, gereken)
            }
            BjHata::BahisYok => write!(f, "dağıtım için en az bir bahis konulmalıdır"),
            BjHata::ElAktifDegil(k) => write!(f, "koltuk {} bu elde aktif değil", k),
            BjHata::BolmeYok => write!(f, "bu el bölünemez"),
            BjHata::IkiyeKatlamaYok => write!(f, "bu elde ikiye katlama yapılamaz"),
            BjHata::SigortaYok => write!(f, "bu bahis için sigorta alınamaz"),
            BjHata::SigortaZatenKararVerildi(k) => {
                write!(f, "koltuk {} sigorta kararını zaten verdi", k)
            }
            BjHata::AktifBahisVar => {
                write!(f, "aktif bahis veya devam eden el varken yeniden dolum yapılamaz")
            }
            BjHata::YenidenDolumGereksiz => {
                write!(f, "fiş miktarı en az bahis sınırında, yeniden dolum yapılamaz")
            }
        }
    }
}

impl Error for BjHata {}
