//! Tekil tavla oyunu durum makinesi, zar atışı, tek tek hamle ve bitiş puanlaması.

use rand::Rng;
use serde::{Deserialize, Serialize};

use crate::gorunum::{oyun_gorunumu, Gorunum};
use crate::hamle::{
    bir_zar_cikar, hamle_var_mi, hamle_yasal_mi, ilk_maksimal_dizi, kalan_zarlarla_yasal_diziler,
    tahta_hamle_uygula, yasal_ilk_hamleler, Hamle,
};
use crate::hata::TavlaHata;
use crate::tahta::{Renk, Tahta, PUL_SAYISI};
use crate::zar::{acilis_yap, zar_at as rastgele_zar_at, Zar};

/// Tavla oyun ayarları.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
pub struct Ayarlar {
    /// Katmerli mars (3 puan) kuralı etkin mi? Varsayılan: `false`.
    pub katmerli_mars: bool,
}

/// Oyun bitiş türü.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum BitisTuru {
    /// Rakip en az 1 pul toplamıştır (1 puan).
    Normal,
    /// Rakip hiç pul toplayamamıştır (2 puan).
    Mars,
    /// Rakip hiç pul toplayamamış ve barda ya da kazananın evinde pulu kalmıştır (3 puan).
    KatmerliMars,
}

/// Biten bir tavla oyununun sonucu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Bitis {
    /// 15 pulu ilk toplayan kazanan renk.
    pub kazanan: Renk,
    /// Kazanılan puan (`1`, `2` veya `3`).
    pub puan: u8,
    /// Bitiş türü (normal, mars veya katmerli mars).
    pub tur: BitisTuru,
}

/// Zar atma veya deterministik zar verme işleminin sonucu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ZarAtmaSonucu {
    /// Atılan zar çifti.
    pub zar: Zar,
    /// Hiç yasal hamle olmadığı için sıra otomatik karşıya geçtiyse `true` ("gele").
    pub gele: bool,
    /// İşlem sonrasında sıranın kimde olduğu.
    pub sira: Renk,
}

/// Tek bir pul hamlesinin sonucu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct HamleSonucu {
    /// Kalan zarlar bittiği veya başka yasal hamle kalmadığı için sıra rakibe geçtiyse `true`.
    pub sira_gecti: bool,
    /// Bu hamlede rakibin tek pulu kırılıp bara gönderildiyse `true`.
    pub kirilan: bool,
    /// Bu hamleyle 15. pul da toplandıysa oyun bitiş bilgisi.
    pub oyun_bitti: Option<Bitis>,
}

/// Kazanan 15. pulu topladığında bitiş puanını ve türünü hesaplar.
pub fn bitis_hesapla(tahta: &Tahta, kazanan: Renk, ayarlar: Ayarlar) -> Bitis {
    let rakip = kazanan.rakip();
    if tahta.toplanan_sayisi(rakip) > 0 {
        return Bitis {
            kazanan,
            puan: 1,
            tur: BitisTuru::Normal,
        };
    }

    if ayarlar.katmerli_mars
        && (tahta.bar_sayisi(rakip) > 0 || tahta.rakip_kazanan_evinde_mi(kazanan))
    {
        return Bitis {
            kazanan,
            puan: 3,
            tur: BitisTuru::KatmerliMars,
        };
    }

    Bitis {
        kazanan,
        puan: 2,
        tur: BitisTuru::Mars,
    }
}

/// Tek bir tavla oyununun eksiksiz durumu.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Oyun {
    tahta: Tahta,
    sira: Renk,
    zar: Option<Zar>,
    son_zar: Option<Zar>,
    kalan_zarlar: Vec<u8>,
    ayarlar: Ayarlar,
    bitis: Option<Bitis>,
}

impl Oyun {
    /// Başlangıç dizilişiyle, belirtilen renk başlayacak şekilde yeni bir oyun oluşturur.
    ///
    /// Başlayan oyuncu ilk hamlesi için [`Oyun::zar_at`] veya [`Oyun::zar_ver`] ile iki zar atar.
    pub fn yeni(baslayan: Renk, ayarlar: Ayarlar) -> Self {
        Self {
            tahta: Tahta::baslangic(),
            sira: baslayan,
            zar: None,
            son_zar: None,
            kalan_zarlar: Vec::new(),
            ayarlar,
            bitis: None,
        }
    }

    /// Varsayılan ayarlarla (`katmerli_mars = false`) yeni bir oyun oluşturur.
    pub fn varsayilan(baslayan: Renk) -> Self {
        Self::yeni(baslayan, Ayarlar::default())
    }

    /// Açılış tek zarını atarak başlayanı belirler ve iki zar atmaya hazır yeni oyun döndürür.
    ///
    /// Dönüş değeri: `(oyun, beyaz_acilis_zari, siyah_acilis_zari)`.
    pub fn acilisla<R: Rng + ?Sized>(rng: &mut R, ayarlar: Ayarlar) -> (Self, u8, u8) {
        let (baslayan, beyaz_zar, siyah_zar) = acilis_yap(rng);
        (Self::yeni(baslayan, ayarlar), beyaz_zar, siyah_zar)
    }

    /// Özel bir tahta kurulumundan doğrulanmış bir oyun oluşturur.
    pub fn kurulumdan(tahta: Tahta, sira: Renk, ayarlar: Ayarlar) -> Result<Self, TavlaHata> {
        tahta.butunluk_dogrula()?;
        let bitis = if tahta.toplanan_sayisi(Renk::Beyaz) == PUL_SAYISI {
            Some(bitis_hesapla(&tahta, Renk::Beyaz, ayarlar))
        } else if tahta.toplanan_sayisi(Renk::Siyah) == PUL_SAYISI {
            Some(bitis_hesapla(&tahta, Renk::Siyah, ayarlar))
        } else {
            None
        };
        Ok(Self {
            tahta,
            sira,
            zar: None,
            son_zar: None,
            kalan_zarlar: Vec::new(),
            ayarlar,
            bitis,
        })
    }

    /// Güncel tahtaya salt okunur referans döndürür.
    pub fn tahta(&self) -> &Tahta {
        &self.tahta
    }

    /// Sıranın hangi renkte olduğunu döndürür.
    pub fn sira(&self) -> Renk {
        self.sira
    }

    /// Aktif turda atılmış zarları döndürür (henüz zar atılmadıysa `None`).
    pub fn zar(&self) -> Option<Zar> {
        self.zar
    }

    /// En son atılan zarları döndürür ("gele" ile sıra geçmiş olsa bile).
    pub fn son_zar(&self) -> Option<Zar> {
        self.son_zar
    }

    /// Aktif turda henüz kullanılmamış zar değerlerini döndürür.
    pub fn kalan_zarlar(&self) -> &[u8] {
        &self.kalan_zarlar
    }

    /// Oyun ayarlarını döndürür.
    pub fn ayarlar(&self) -> Ayarlar {
        self.ayarlar
    }

    /// Oyun bittiyse bitiş bilgisini döndürür.
    pub fn bitis(&self) -> Option<Bitis> {
        self.bitis
    }

    /// Oyun tamamlandı mı?
    pub fn bitti_mi(&self) -> bool {
        self.bitis.is_some()
    }

    /// Sıradaki oyuncu için rastgele iki zar atar.
    ///
    /// Hiç yasal hamle yoksa ("gele") sıra otomatik olarak rakibe geçer.
    pub fn zar_at<R: Rng + ?Sized>(&mut self, rng: &mut R) -> Result<ZarAtmaSonucu, TavlaHata> {
        let zar = rastgele_zar_at(rng);
        self.zar_ver(zar)
    }

    /// Belirtilen oyuncunun sırasını doğrulayarak rastgele iki zar atar.
    pub fn oyuncu_zar_at<R: Rng + ?Sized>(
        &mut self,
        renk: Renk,
        rng: &mut R,
    ) -> Result<ZarAtmaSonucu, TavlaHata> {
        if self.bitis.is_some() {
            return Err(TavlaHata::OyunBitti);
        }
        if self.sira != renk {
            return Err(TavlaHata::SiraSendeDegil {
                sira: self.sira,
                istenen: renk,
            });
        }
        self.zar_at(rng)
    }

    /// Sıradaki oyuncu için dışarıdan deterministik zar verir (testler ve tekrar oynatma için).
    ///
    /// Hiç yasal hamle yoksa ("gele") sıra otomatik olarak rakibe geçer.
    pub fn zar_ver(&mut self, zar: Zar) -> Result<ZarAtmaSonucu, TavlaHata> {
        if self.bitis.is_some() {
            return Err(TavlaHata::OyunBitti);
        }
        if self.zar.is_some() {
            return Err(TavlaHata::ZarZatenAtildi);
        }
        let zar = zar.dogrula()?;
        let kalan = zar.kalan_zarlar();
        self.son_zar = Some(zar);

        if !hamle_var_mi(&self.tahta, self.sira, &kalan) {
            self.zar = None;
            self.kalan_zarlar.clear();
            self.sira = self.sira.rakip();
            return Ok(ZarAtmaSonucu {
                zar,
                gele: true,
                sira: self.sira,
            });
        }

        self.zar = Some(zar);
        self.kalan_zarlar = kalan;
        Ok(ZarAtmaSonucu {
            zar,
            gele: false,
            sira: self.sira,
        })
    }

    /// Kalan zarlarla mevcut durum için tüm tam maksimal yasal hamle dizilerini döndürür.
    pub fn yasal_diziler(&self) -> Vec<Vec<Hamle>> {
        if self.bitis.is_some() || self.zar.is_none() {
            return Vec::new();
        }
        kalan_zarlarla_yasal_diziler(&self.tahta, self.sira, &self.kalan_zarlar)
    }

    /// Kalan zarlarla şu an yapılabilecek tüm geçerli tekil sonraki hamleleri döndürür.
    pub fn yasal_ilk_hamleler(&self) -> Vec<Hamle> {
        if self.bitis.is_some() || self.zar.is_none() {
            return Vec::new();
        }
        yasal_ilk_hamleler(&self.tahta, self.sira, &self.kalan_zarlar)
    }

    /// Belirtilen oyuncu adına tek bir pul hamlesi uygular.
    ///
    /// Hamle, kalan zarlarla en az bir maksimal yasal dizinin öneki olmalıdır.
    /// Kalan zarlar bittiğinde veya yasal hamle kalmadığında sıra otomatik karşıya geçer.
    pub fn hamle_yap(&mut self, renk: Renk, hamle: Hamle) -> Result<HamleSonucu, TavlaHata> {
        if self.bitis.is_some() {
            return Err(TavlaHata::OyunBitti);
        }
        if self.sira != renk {
            return Err(TavlaHata::SiraSendeDegil {
                sira: self.sira,
                istenen: renk,
            });
        }
        if self.zar.is_none() || self.kalan_zarlar.is_empty() {
            return Err(TavlaHata::ZarYok);
        }
        if !hamle_yasal_mi(&self.tahta, renk, &self.kalan_zarlar, hamle) {
            return Err(TavlaHata::GecersizHamle);
        }

        let (yeni_tahta, kirilan) = tahta_hamle_uygula(&self.tahta, renk, hamle);
        self.tahta = yeni_tahta;
        debug_assert_eq!(self.tahta.toplam_pul(Renk::Beyaz), PUL_SAYISI as u16);
        debug_assert_eq!(self.tahta.toplam_pul(Renk::Siyah), PUL_SAYISI as u16);

        self.kalan_zarlar = bir_zar_cikar(&self.kalan_zarlar, hamle.zar);

        if self.tahta.toplanan_sayisi(renk) == PUL_SAYISI {
            let bitis = bitis_hesapla(&self.tahta, renk, self.ayarlar);
            self.bitis = Some(bitis);
            self.zar = None;
            self.kalan_zarlar.clear();
            return Ok(HamleSonucu {
                sira_gecti: false,
                kirilan,
                oyun_bitti: Some(bitis),
            });
        }

        if self.kalan_zarlar.is_empty() || !hamle_var_mi(&self.tahta, renk, &self.kalan_zarlar) {
            self.zar = None;
            self.kalan_zarlar.clear();
            self.sira = renk.rakip();
            return Ok(HamleSonucu {
                sira_gecti: true,
                kirilan,
                oyun_bitti: None,
            });
        }

        Ok(HamleSonucu {
            sira_gecti: false,
            kirilan,
            oyun_bitti: None,
        })
    }

    /// Kalan zarlarla deterministik ilk maksimal yasal diziyi oynar (zaman aşımı yardımcısı).
    pub fn otomatik_oyna(&mut self) -> Result<Vec<(Hamle, HamleSonucu)>, TavlaHata> {
        if self.bitis.is_some() {
            return Err(TavlaHata::OyunBitti);
        }
        if self.zar.is_none() || self.kalan_zarlar.is_empty() {
            return Err(TavlaHata::ZarYok);
        }

        let renk = self.sira;
        let dizi = ilk_maksimal_dizi(&self.tahta, renk, &self.kalan_zarlar);
        let mut oynananlar = Vec::with_capacity(dizi.len());
        for hamle in dizi {
            let sonuc = self.hamle_yap(renk, hamle)?;
            oynananlar.push((hamle, sonuc));
        }
        Ok(oynananlar)
    }

    /// Tekil oyun için açık görünüm üretir.
    pub fn gorunum(&self) -> Gorunum {
        oyun_gorunumu(self)
    }
}
