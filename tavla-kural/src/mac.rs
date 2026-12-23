//! Çoklu oyunlu tavla maç yönetimi ve puan takibi.

use rand::Rng;
use serde::{Deserialize, Serialize};

use crate::gorunum::{gorunum, Gorunum};
use crate::hamle::Hamle;
use crate::hata::TavlaHata;
use crate::oyun::{Ayarlar, Bitis, HamleSonucu, Oyun, ZarAtmaSonucu};
use crate::tahta::{Renk, Tahta};
use crate::zar::{acilis_yap, Zar};

/// Varsayılan maç hedef puanı.
pub const VARSAYILAN_HEDEF_PUAN: u8 = 5;

/// Kabul edilen standart maç hedef puanları.
pub const GECERLI_HEDEF_PUANLAR: [u8; 3] = [3, 5, 7];

/// Hedef puana kadar oynanan çoklu oyunlu tavla maçı.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Mac {
    hedef_puan: u8,
    ayarlar: Ayarlar,
    puan: [u8; 2],
    oyun: Oyun,
    oyun_no: u32,
    son_kazanan: Option<Renk>,
    mac_kazanani: Option<Renk>,
    son_oyun_puani_islendi: bool,
}

impl Mac {
    /// Belirtilen hedef puan (`3`, `5` veya `7`), ilk başlayan ve ayarlarla yeni maç başlatır.
    pub fn yeni(hedef_puan: u8, baslayan: Renk, ayarlar: Ayarlar) -> Result<Self, TavlaHata> {
        if !GECERLI_HEDEF_PUANLAR.contains(&hedef_puan) {
            return Err(TavlaHata::GecersizHedefPuan(hedef_puan));
        }
        Ok(Self {
            hedef_puan,
            ayarlar,
            puan: [0, 0],
            oyun: Oyun::yeni(baslayan, ayarlar),
            oyun_no: 1,
            son_kazanan: None,
            mac_kazanani: None,
            son_oyun_puani_islendi: false,
        })
    }

    /// Varsayılan hedef puan (5) ve varsayılan ayarlarla yeni maç başlatır.
    pub fn varsayilan(baslayan: Renk) -> Self {
        Self {
            hedef_puan: VARSAYILAN_HEDEF_PUAN,
            ayarlar: Ayarlar::default(),
            puan: [0, 0],
            oyun: Oyun::yeni(baslayan, Ayarlar::default()),
            oyun_no: 1,
            son_kazanan: None,
            mac_kazanani: None,
            son_oyun_puani_islendi: false,
        }
    }

    /// Açılış zarı atarak başlayanı belirler ve yeni maç oluşturur.
    ///
    /// Dönüş değeri: `(mac, beyaz_acilis_zari, siyah_acilis_zari)`.
    pub fn acilisla<R: Rng + ?Sized>(
        rng: &mut R,
        hedef_puan: u8,
        ayarlar: Ayarlar,
    ) -> Result<(Self, u8, u8), TavlaHata> {
        if !GECERLI_HEDEF_PUANLAR.contains(&hedef_puan) {
            return Err(TavlaHata::GecersizHedefPuan(hedef_puan));
        }
        let (baslayan, beyaz_zar, siyah_zar) = acilis_yap(rng);
        let mac = Self::yeni(hedef_puan, baslayan, ayarlar)?;
        Ok((mac, beyaz_zar, siyah_zar))
    }

    /// Hazır bir oyun kurulumuyla maç başlatır (test ve özel senaryolar için).
    pub fn kurulumdan(hedef_puan: u8, oyun: Oyun) -> Result<Self, TavlaHata> {
        if !GECERLI_HEDEF_PUANLAR.contains(&hedef_puan) {
            return Err(TavlaHata::GecersizHedefPuan(hedef_puan));
        }
        let ayarlar = oyun.ayarlar();
        let bitis = oyun.bitis();
        let mut mac = Self {
            hedef_puan,
            ayarlar,
            puan: [0, 0],
            oyun,
            oyun_no: 1,
            son_kazanan: None,
            mac_kazanani: None,
            son_oyun_puani_islendi: false,
        };
        if let Some(b) = bitis {
            mac.bitis_isle(b);
        }
        Ok(mac)
    }

    /// Maç hedef puanını döndürür.
    pub fn hedef_puan(&self) -> u8 {
        self.hedef_puan
    }

    /// Maç ayarlarını döndürür.
    pub fn ayarlar(&self) -> Ayarlar {
        self.ayarlar
    }

    /// Maç puanlarını `[Beyaz, Siyah]` olarak döndürür.
    pub fn puan(&self) -> [u8; 2] {
        self.puan
    }

    /// Belirtilen rengin mevcut maç puanını döndürür.
    pub fn renk_puani(&self, renk: Renk) -> u8 {
        self.puan[renk.indeks()]
    }

    /// Aktif (veya yeni bitmiş) oyuna salt okunur referans döndürür.
    pub fn oyun(&self) -> &Oyun {
        &self.oyun
    }

    /// Maçtaki kaçıncı oyunda olunduğunu döndürür (1'den başlar).
    pub fn oyun_no(&self) -> u32 {
        self.oyun_no
    }

    /// Maç bittiyse maç kazananını döndürür.
    pub fn kazanan(&self) -> Option<Renk> {
        self.mac_kazanani
    }

    /// Maç hedef puana ulaşarak tamamlandı mı?
    pub fn bitti_mi(&self) -> bool {
        self.mac_kazanani.is_some()
    }

    /// Aktif oyunda sıradaki oyuncu için rastgele zar atar.
    pub fn zar_at<R: Rng + ?Sized>(&mut self, rng: &mut R) -> Result<ZarAtmaSonucu, TavlaHata> {
        if self.mac_kazanani.is_some() {
            return Err(TavlaHata::MacBitti);
        }
        self.oyun.zar_at(rng)
    }

    /// Aktif oyunda belirtilen oyuncunun sırasını doğrulayarak rastgele zar atar.
    pub fn oyuncu_zar_at<R: Rng + ?Sized>(
        &mut self,
        renk: Renk,
        rng: &mut R,
    ) -> Result<ZarAtmaSonucu, TavlaHata> {
        if self.mac_kazanani.is_some() {
            return Err(TavlaHata::MacBitti);
        }
        self.oyun.oyuncu_zar_at(renk, rng)
    }

    /// Aktif oyuna dışarıdan deterministik zar verir.
    pub fn zar_ver(&mut self, zar: Zar) -> Result<ZarAtmaSonucu, TavlaHata> {
        if self.mac_kazanani.is_some() {
            return Err(TavlaHata::MacBitti);
        }
        self.oyun.zar_ver(zar)
    }

    /// Aktif oyunda tek bir pul hamlesi uygular; oyun biterse maç puanını otomatik günceller.
    pub fn hamle_yap(&mut self, renk: Renk, hamle: Hamle) -> Result<HamleSonucu, TavlaHata> {
        if self.mac_kazanani.is_some() {
            return Err(TavlaHata::MacBitti);
        }
        let sonuc = self.oyun.hamle_yap(renk, hamle)?;
        if let Some(bitis) = sonuc.oyun_bitti {
            self.bitis_isle(bitis);
        }
        Ok(sonuc)
    }

    /// Aktif oyunda kalan zarları deterministik ilk maksimal yasal diziyle oynar.
    pub fn otomatik_oyna(&mut self) -> Result<Vec<(Hamle, HamleSonucu)>, TavlaHata> {
        if self.mac_kazanani.is_some() {
            return Err(TavlaHata::MacBitti);
        }
        let sonuclar = self.oyun.otomatik_oyna()?;
        if let Some(bitis) = self.oyun.bitis() {
            self.bitis_isle(bitis);
        }
        Ok(sonuclar)
    }

    /// Önceki oyun bittiğinde, önceki oyunun kazananını başlatıcı yaparak sonraki oyunu başlatır.
    pub fn yeni_oyun(&mut self) -> Result<(), TavlaHata> {
        let baslayan = self.sonraki_oyun_hazirla()?;
        self.oyun = Oyun::yeni(baslayan, self.ayarlar);
        self.oyun_no += 1;
        self.son_oyun_puani_islendi = false;
        Ok(())
    }

    /// Önceki oyun bittiğinde özel bir tahtayla sonraki oyunu başlatır (testler için).
    pub fn yeni_oyun_kurulumdan(&mut self, tahta: Tahta) -> Result<(), TavlaHata> {
        let baslayan = self.sonraki_oyun_hazirla()?;
        let yeni = Oyun::kurulumdan(tahta, baslayan, self.ayarlar)?;
        let bitis = yeni.bitis();
        self.oyun = yeni;
        self.oyun_no += 1;
        self.son_oyun_puani_islendi = false;
        if let Some(b) = bitis {
            self.bitis_isle(b);
        }
        Ok(())
    }

    /// Maç ve aktif oyun için açık görünüm üretir.
    pub fn gorunum(&self) -> Gorunum {
        gorunum(self)
    }

    fn sonraki_oyun_hazirla(&mut self) -> Result<Renk, TavlaHata> {
        if self.mac_kazanani.is_some() {
            return Err(TavlaHata::MacBitti);
        }
        let Some(bitis) = self.oyun.bitis() else {
            return Err(TavlaHata::OyunDevamEdiyor);
        };
        if !self.son_oyun_puani_islendi {
            self.bitis_isle(bitis);
        }
        if self.mac_kazanani.is_some() {
            return Err(TavlaHata::MacBitti);
        }
        Ok(self.son_kazanan.unwrap_or(bitis.kazanan))
    }

    fn bitis_isle(&mut self, bitis: Bitis) {
        if self.son_oyun_puani_islendi {
            return;
        }
        let idx = bitis.kazanan.indeks();
        self.puan[idx] = self.puan[idx].saturating_add(bitis.puan);
        self.son_kazanan = Some(bitis.kazanan);
        self.son_oyun_puani_islendi = true;
        if self.puan[idx] >= self.hedef_puan {
            self.mac_kazanani = Some(bitis.kazanan);
        }
    }
}
