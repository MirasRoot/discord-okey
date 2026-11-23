//! 101 Okey taş modelleri ve 106 taşlık tam set.

use serde::{Deserialize, Serialize};

use crate::hata::KuralHatasi;

/// 101 Okey'deki toplam fiziksel taş sayısı (4 renk × 13 sayı × 2 + 2 sahte okey).
pub const TOPLAM_TAS_SAYISI: usize = 106;

/// Okey taşı renkleri.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum Renk {
    Sari,
    Mavi,
    Siyah,
    Kirmizi,
}

impl Renk {
    /// Dört rengin sabit sıralı listesi.
    pub const HEPSI: [Renk; 4] = [Renk::Sari, Renk::Mavi, Renk::Siyah, Renk::Kirmizi];

    /// Rengin 0..4 aralığındaki sabit indeksi.
    pub const fn indeks(self) -> usize {
        match self {
            Renk::Sari => 0,
            Renk::Mavi => 1,
            Renk::Siyah => 2,
            Renk::Kirmizi => 3,
        }
    }
}

/// Bir normal taşın renk ve sayı değeri (1..=13).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct TasDegeri {
    pub renk: Renk,
    pub sayi: u8,
}

impl TasDegeri {
    /// Sayı 1..=13 aralığında ise yeni `TasDegeri` üretir.
    pub fn yeni(renk: Renk, sayi: u8) -> Result<Self, KuralHatasi> {
        if !(1..=13).contains(&sayi) {
            return Err(KuralHatasi::GecersizSayi(sayi));
        }
        Ok(Self { renk, sayi })
    }
}

/// Taş türü: 1..=13 normal taş veya sahte okey.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum Tas {
    Normal { renk: Renk, sayi: u8 },
    SahteOkey,
}

impl Tas {
    /// Bu taş, verilen elin okey (joker) taşı mı?
    ///
    /// Sahte okey joker değildir; okey olan taşın kendisi gibi oynar.
    pub fn okey_mi(&self, okey: TasDegeri) -> bool {
        match *self {
            Tas::Normal { renk, sayi } => renk == okey.renk && sayi == okey.sayi,
            Tas::SahteOkey => false,
        }
    }

    /// Taşın dizi değerlendirmesindeki etkin değerini döndürür:
    /// - Gerçek okey (joker) için `Ok(None)`,
    /// - Sahte okey için `Ok(Some(okey))` (okey olan taşın kendisi),
    /// - Diğer normal taşlar için `Ok(Some(TasDegeri { renk, sayi }))`.
    pub fn etkin_deger(&self, okey: TasDegeri) -> Result<Option<TasDegeri>, KuralHatasi> {
        if !(1..=13).contains(&okey.sayi) {
            return Err(KuralHatasi::GecersizSayi(okey.sayi));
        }
        match *self {
            Tas::Normal { renk, sayi } => {
                if !(1..=13).contains(&sayi) {
                    return Err(KuralHatasi::GecersizSayi(sayi));
                }
                if renk == okey.renk && sayi == okey.sayi {
                    Ok(None)
                } else {
                    Ok(Some(TasDegeri { renk, sayi }))
                }
            }
            Tas::SahteOkey => Ok(Some(okey)),
        }
    }

    /// Elde kalan bu taşın puanlama yüz değerini döndürür.
    ///
    /// Gerçek okey 101, sahte okey okey taşının sayısı, normal taş kendi sayısıdır.
    pub fn elde_puani(&self, okey: TasDegeri) -> i32 {
        match *self {
            Tas::Normal { renk, sayi } => {
                if renk == okey.renk && sayi == okey.sayi {
                    101
                } else {
                    sayi as i32
                }
            }
            Tas::SahteOkey => okey.sayi as i32,
        }
    }
}

/// Her fiziksel taşa atanan benzersiz kimlik (0..106).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct TasId(pub u8);

/// Kimliği ve türüyle birlikte bir fiziksel taş.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct FizikselTas {
    pub id: TasId,
    pub tas: Tas,
}

/// 106 taşlık standart tam seti üretir:
/// 4 renk × 1..=13 × 2 adet + 2 sahte okey.
pub fn tam_set() -> Vec<(TasId, Tas)> {
    let mut set = Vec::with_capacity(TOPLAM_TAS_SAYISI);
    let mut id: u8 = 0;

    for &renk in &Renk::HEPSI {
        for sayi in 1..=13 {
            for _ in 0..2 {
                set.push((TasId(id), Tas::Normal { renk, sayi }));
                id += 1;
            }
        }
    }

    for _ in 0..2 {
        set.push((TasId(id), Tas::SahteOkey));
        id += 1;
    }

    set
}
