//! Zar üretimi, geleneksel zar adları ve açılış zarı kuralları.

use std::cmp::Ordering;

use rand::Rng;
use serde::{Deserialize, Serialize};

use crate::hata::TavlaHata;
use crate::tahta::Renk;

/// İki tavla zarını temsil eder (her biri `1..=6`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Zar(pub u8, pub u8);

impl Zar {
    /// Değerleri doğrulanmış (`1..=6`) bir zar çifti oluşturur.
    pub fn yeni(a: u8, b: u8) -> Result<Self, TavlaHata> {
        if !(1..=6).contains(&a) || !(1..=6).contains(&b) {
            return Err(TavlaHata::GecersizZar(a, b));
        }
        Ok(Self(a, b))
    }

    /// İki zarın geçerli `1..=6` aralığında olup olmadığını doğrular.
    pub fn dogrula(self) -> Result<Self, TavlaHata> {
        Self::yeni(self.0, self.1)
    }

    /// Atılan zar çift (eş) mi?
    pub const fn cift_mi(self) -> bool {
        self.0 == self.1
    }

    /// Bu zar atışının başlangıçta sağladığı oynanabilir zar değerlerini döndürür (çiftte 4 adet).
    pub fn kalan_zarlar(self) -> Vec<u8> {
        if self.cift_mi() {
            vec![self.0; 4]
        } else {
            vec![self.0, self.1]
        }
    }

    /// Geleneksel Türkçe tavla zar adını döndürür.
    pub const fn ad(self) -> &'static str {
        let (buyuk, kucuk) = if self.0 >= self.1 {
            (self.0, self.1)
        } else {
            (self.1, self.0)
        };
        match (buyuk, kucuk) {
            (1, 1) => "Hep Yek",
            (2, 2) => "Dubara",
            (3, 3) => "Dü Se",
            (4, 4) => "Dört Cihar",
            (5, 5) => "Dü Beş",
            (6, 6) => "Düşeş",
            (2, 1) => "Yek-i Dü",
            (3, 1) => "Se Yek",
            (3, 2) => "Seba-i Dü",
            (4, 1) => "Cihar-ı Yek",
            (4, 2) => "Cihar-i Dü",
            (4, 3) => "Cihar-ü Se",
            (5, 1) => "Penc-i Yek",
            (5, 2) => "Penc-i Dü",
            (5, 3) => "Penc-ü Se",
            (5, 4) => "Cihar-ü Penc",
            (6, 1) => "Şeş-i Yek",
            (6, 2) => "Şeş-i Dü",
            (6, 3) => "Şeş-ü Se",
            (6, 4) => "Şeş Cihar",
            (6, 5) => "Şeş Beş",
            _ => "Geçersiz Zar",
        }
    }
}

/// Verilen üreteçle `1..=6` aralığında tek bir zar atar.
pub fn tek_zar_at<R: Rng + ?Sized>(rng: &mut R) -> u8 {
    rng.gen_range(1..=6)
}

/// Verilen üreteçle iki tavla zarı atar.
pub fn zar_at<R: Rng + ?Sized>(rng: &mut R) -> Zar {
    Zar(tek_zar_at(rng), tek_zar_at(rng))
}

/// Açılış tek zar atışının sonucu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum AcilisSonucu {
    /// İki oyuncu eşit zar attı; açılış zarı tekrar atılmalıdır.
    Tekrar,
    /// Büyük atan oyuncu oyuna başlar ve ilk hamlesi için iki zarı yeniden atar.
    Baslayan(Renk),
}

/// İki oyuncunun açılış için attığı tek zarları değerlendirir.
///
/// Eşitlikte [`AcilisSonucu::Tekrar`], aksi halde büyük atan oyuncu döner.
/// Kazanan oyuncu geleneksel usule göre iki zarı yeniden atarak oyuna başlar.
pub fn acilis_zari(beyaz: u8, siyah: u8) -> Result<AcilisSonucu, TavlaHata> {
    if !(1..=6).contains(&beyaz) || !(1..=6).contains(&siyah) {
        return Err(TavlaHata::GecersizZar(beyaz, siyah));
    }
    Ok(match beyaz.cmp(&siyah) {
        Ordering::Greater => AcilisSonucu::Baslayan(Renk::Beyaz),
        Ordering::Less => AcilisSonucu::Baslayan(Renk::Siyah),
        Ordering::Equal => AcilisSonucu::Tekrar,
    })
}

/// Eşitlik bozulana kadar açılış zarlarını atar ve `(baslayan, beyaz_zari, siyah_zari)` döndürür.
pub fn acilis_yap<R: Rng + ?Sized>(rng: &mut R) -> (Renk, u8, u8) {
    loop {
        let beyaz = tek_zar_at(rng);
        let siyah = tek_zar_at(rng);
        if let Ok(AcilisSonucu::Baslayan(renk)) = acilis_zari(beyaz, siyah) {
            return (renk, beyaz, siyah);
        }
    }
}
