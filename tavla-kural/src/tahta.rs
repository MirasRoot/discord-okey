//! Tavla tahtası, oyuncu renkleri ve perspektif hane yardımcıları.

use serde::{Deserialize, Serialize};

use crate::hata::TavlaHata;

/// Tahtadaki toplam hane sayısı.
pub const HANE_SAYISI: usize = 24;

/// Her oyuncunun sahip olduğu toplam pul sayısı.
pub const PUL_SAYISI: u8 = 15;

/// Tavla oyuncusu rengi.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Renk {
    /// Mutlak tahtada pozitif değerlerle temsil edilen, 24'ten 1'e ilerleyen oyuncu (ev 1..=6).
    Beyaz,
    /// Mutlak tahtada negatif değerlerle temsil edilen, Beyaz'ın aynası yönde ilerleyen oyuncu.
    Siyah,
}

impl Renk {
    /// Her iki rengin sabit dizisi (`[Beyaz, Siyah]`).
    pub const HEPSI: [Renk; 2] = [Renk::Beyaz, Renk::Siyah];

    /// Dizi indekslemesi için renk indeksi (`Beyaz => 0`, `Siyah => 1`).
    pub const fn indeks(self) -> usize {
        match self {
            Renk::Beyaz => 0,
            Renk::Siyah => 1,
        }
    }

    /// Karşı oyuncunun rengini döndürür.
    pub const fn rakip(self) -> Renk {
        match self {
            Renk::Beyaz => Renk::Siyah,
            Renk::Siyah => Renk::Beyaz,
        }
    }

    /// Mutlak tahta dizisindeki işaret (`Beyaz => 1`, `Siyah => -1`).
    pub const fn isaret(self) -> i8 {
        match self {
            Renk::Beyaz => 1,
            Renk::Siyah => -1,
        }
    }
}

/// 24 haneli mutlak tavla tahtası, bar ve toplanan pul sayaçları.
///
/// Mutlak `haneler` dizisinde indeks `0..24`, Beyaz'ın `1..=24` perspektif hanelerine
/// karşılık gelir. Pozitif değerler Beyaz, negatif değerler Siyah pulları gösterir.
/// Siyah'ın `p` (`1..=24`) perspektif hanesi Beyaz'ın `25 - p` hanesidir (indeks `24 - p`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Tahta {
    /// 24 haneli mutlak tahta (pozitif Beyaz, negatif Siyah).
    pub haneler: [i8; HANE_SAYISI],
    /// Barda (kırık) bekleyen pul sayıları: `[Beyaz, Siyah]`.
    pub bar: [u8; 2],
    /// Toplanmış pul sayıları: `[Beyaz, Siyah]`.
    pub toplanan: [u8; 2],
}

impl Default for Tahta {
    fn default() -> Self {
        Self::baslangic()
    }
}

impl Tahta {
    /// Geleneksel tavla başlangıç dizilişini oluşturur.
    ///
    /// Her oyuncunun kendi numaralandırmasıyla: 24'te 2, 13'te 5, 8'de 3, 6'da 5 pul (pip = 167).
    pub fn baslangic() -> Self {
        let mut tahta = Self::bos();
        // Beyaz: p=24 (2), p=13 (5), p=8 (3), p=6 (5)
        tahta.haneler[23] = 2;
        tahta.haneler[12] = 5;
        tahta.haneler[7] = 3;
        tahta.haneler[5] = 5;
        // Siyah (ayna, indeks = 24 - p): p=24 (idx 0), p=13 (idx 11), p=8 (idx 16), p=6 (idx 18)
        tahta.haneler[0] = -2;
        tahta.haneler[11] = -5;
        tahta.haneler[16] = -3;
        tahta.haneler[18] = -5;
        tahta
    }

    /// Tüm haneleri, barı ve toplanan sayaçları sıfır olan boş tahta oluşturur.
    pub const fn bos() -> Self {
        Self {
            haneler: [0; HANE_SAYISI],
            bar: [0, 0],
            toplanan: [0, 0],
        }
    }

    /// Oyuncu perspektifindeki hane numarasını (`1..=24`, ev `1..=6`) mutlak dizi indeksine (`0..24`) çevirir.
    pub const fn perspektif_to_indeks(renk: Renk, hane: u8) -> Option<usize> {
        if hane < 1 || hane > 24 {
            return None;
        }
        Some(match renk {
            Renk::Beyaz => (hane - 1) as usize,
            Renk::Siyah => (24 - hane) as usize,
        })
    }

    /// Mutlak dizi indeksini (`0..24`) belirtilen oyuncunun perspektif hane numarasına (`1..=24`) çevirir.
    pub const fn indeks_to_perspektif(renk: Renk, indeks: usize) -> Option<u8> {
        if indeks >= HANE_SAYISI {
            return None;
        }
        Some(match renk {
            Renk::Beyaz => (indeks + 1) as u8,
            Renk::Siyah => (24 - indeks) as u8,
        })
    }

    /// Belirtilen oyuncunun perspektif hanesindeki kendi pul sayısını döndürür.
    pub fn pul_sayisi(&self, renk: Renk, perspektif_hane: u8) -> u8 {
        let Some(idx) = Self::perspektif_to_indeks(renk, perspektif_hane) else {
            return 0;
        };
        let deger = self.haneler[idx];
        match renk {
            Renk::Beyaz if deger > 0 => deger as u8,
            Renk::Siyah if deger < 0 => deger.unsigned_abs(),
            _ => 0,
        }
    }

    /// Belirtilen oyuncunun perspektif hanesindeki rakip pul sayısını döndürür.
    pub fn rakip_pul_sayisi(&self, renk: Renk, perspektif_hane: u8) -> u8 {
        let Some(idx) = Self::perspektif_to_indeks(renk, perspektif_hane) else {
            return 0;
        };
        let deger = self.haneler[idx];
        match renk {
            Renk::Beyaz if deger < 0 => deger.unsigned_abs(),
            Renk::Siyah if deger > 0 => deger as u8,
            _ => 0,
        }
    }

    /// Belirtilen oyuncunun perspektif hanesinde kendi kapısı (2+ pul) var mı?
    pub fn kapi_mi(&self, renk: Renk, perspektif_hane: u8) -> bool {
        self.pul_sayisi(renk, perspektif_hane) >= 2
    }

    /// Belirtilen oyuncunun perspektif hanesinde rakip kapısı (2+ rakip pul) var mı?
    pub fn rakip_kapisi_mi(&self, renk: Renk, perspektif_hane: u8) -> bool {
        self.rakip_pul_sayisi(renk, perspektif_hane) >= 2
    }

    /// Oyuncu kendi perspektifindeki `perspektif_hane` hanesine inebilir mi (boş, kendi pulu veya tek rakip)?
    pub fn inilebilir_mi(&self, renk: Renk, perspektif_hane: u8) -> bool {
        (1..=24).contains(&perspektif_hane) && self.rakip_pul_sayisi(renk, perspektif_hane) <= 1
    }

    /// Oyuncunun perspektif hanesinde kırılabilir tek rakip pul var mı?
    pub fn tek_rakip_mi(&self, renk: Renk, perspektif_hane: u8) -> bool {
        self.rakip_pul_sayisi(renk, perspektif_hane) == 1
    }

    /// Oyuncunun bardaki pul sayısını döndürür.
    pub const fn bar_sayisi(&self, renk: Renk) -> u8 {
        self.bar[renk.indeks()]
    }

    /// Oyuncunun topladığı pul sayısını döndürür.
    pub const fn toplanan_sayisi(&self, renk: Renk) -> u8 {
        self.toplanan[renk.indeks()]
    }

    /// Oyuncunun perspektif hanesine pul yerleştirir (özel tahta kurulumları için yardımcı).
    pub fn pul_koy(&mut self, renk: Renk, perspektif_hane: u8, adet: u8) -> Result<(), TavlaHata> {
        let idx = Self::perspektif_to_indeks(renk, perspektif_hane).ok_or_else(|| {
            TavlaHata::GecersizTahta(format!("geçersiz hane numarası: {}", perspektif_hane))
        })?;
        if adet > PUL_SAYISI {
            return Err(TavlaHata::GecersizTahta(format!(
                "tek haneye {} pul konulamaz",
                adet
            )));
        }
        let mevcut = i16::from(self.haneler[idx]);
        let isaret = i16::from(renk.isaret());
        if adet == 0 {
            if mevcut * isaret > 0 {
                self.haneler[idx] = 0;
            }
            return Ok(());
        }
        if mevcut * isaret < 0 {
            return Err(TavlaHata::GecersizTahta(format!(
                "{}. hanede rakip pulu bulunuyor",
                perspektif_hane
            )));
        }
        self.haneler[idx] = (adet as i8) * renk.isaret();
        Ok(())
    }

    /// Oyuncunun tahta + bar + toplanan toplam pul sayısını hesaplar.
    pub fn toplam_pul(&self, renk: Renk) -> u16 {
        let isaret = i16::from(renk.isaret());
        let tahtada: u16 = self
            .haneler
            .iter()
            .filter(|&&v| i16::from(v) * isaret > 0)
            .map(|&v| v.unsigned_abs() as u16)
            .sum();
        tahtada + self.bar[renk.indeks()] as u16 + self.toplanan[renk.indeks()] as u16
    }

    /// Her iki oyuncunun tam 15 pulu olduğunu ve tahtanın tutarlı olduğunu doğrular.
    pub fn butunluk_dogrula(&self) -> Result<(), TavlaHata> {
        for (idx, &v) in self.haneler.iter().enumerate() {
            if v.unsigned_abs() > PUL_SAYISI {
                return Err(TavlaHata::GecersizTahta(format!(
                    "indeks {} üzerinde geçersiz pul sayısı: {}",
                    idx, v
                )));
            }
        }
        for renk in Renk::HEPSI {
            let toplam = self.toplam_pul(renk);
            if toplam != PUL_SAYISI as u16 {
                return Err(TavlaHata::GecersizTahta(format!(
                    "{:?} toplam pul sayısı {}, 15 olmalı",
                    renk, toplam
                )));
            }
        }
        if self.toplanan[0] == PUL_SAYISI && self.toplanan[1] == PUL_SAYISI {
            return Err(TavlaHata::GecersizTahta(
                "her iki oyuncu aynı anda 15 pul toplamış olamaz".to_string(),
            ));
        }
        Ok(())
    }

    /// Oyuncunun kalan tüm pulları evinde (`1..=6`) ve barı boş mu?
    pub fn tum_pullar_evde_mi(&self, renk: Renk) -> bool {
        if self.bar_sayisi(renk) > 0 {
            return false;
        }
        for p in 7..=24 {
            if self.pul_sayisi(renk, p) > 0 {
                return false;
            }
        }
        true
    }

    /// Oyuncunun tahtadaki en geri (en büyük numaralı, `1..=24`) pul hanesini döndürür.
    pub fn en_geri_hane(&self, renk: Renk) -> Option<u8> {
        (1..=24).rev().find(|&p| self.pul_sayisi(renk, p) > 0)
    }

    /// Oyuncunun evindeki (`1..=6`) en geri pul hanesini döndürür.
    pub fn evde_en_geri_hane(&self, renk: Renk) -> Option<u8> {
        (1..=6).rev().find(|&p| self.pul_sayisi(renk, p) > 0)
    }

    /// Rakibin kazanan oyuncunun evinde (`kazanan` perspektifinde `1..=6`) pulu var mı?
    pub fn rakip_kazanan_evinde_mi(&self, kazanan: Renk) -> bool {
        (1..=6).any(|p| self.rakip_pul_sayisi(kazanan, p) > 0)
    }

    /// Oyuncunun kalan toplam pip sayısını hesaplar (bardaki her pul 25 pip sayılır).
    pub fn pip(&self, renk: Renk) -> u16 {
        let tahta_pip: u16 = (1..=24u8)
            .map(|p| (p as u16) * (self.pul_sayisi(renk, p) as u16))
            .sum();
        tahta_pip + (self.bar_sayisi(renk) as u16) * 25
    }
}
