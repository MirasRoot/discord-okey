//! 101 Okey el durumu makinesi, hamleler ve olaylar.

use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, Ordering};

use rand::seq::SliceRandom;
use rand::Rng;
use serde::{Deserialize, Serialize};

use crate::dizi::{
    cift_olarak_degerlendir, dizi_degerlendir, per_olarak_degerlendir, seri_olarak_degerlendir,
    Dizi, DiziTuru,
};
use crate::gosterge::{gosterge_sec, okey_bul};
use crate::hata::KuralHatasi;
use crate::tas::{tam_set, FizikselTas, Renk, Tas, TasDegeri, TasId};

static SONRAKI_EL_KIMLIGI: AtomicU64 = AtomicU64::new(1);

fn yeni_el_kimligi() -> u64 {
    SONRAKI_EL_KIMLIGI.fetch_add(1, Ordering::Relaxed)
}

/// Masa üzerindeki sabit oyuncu sayısı.
pub const OYUNCU_SAYISI: usize = 4;

/// Seri/per ile açma için minimum toplam değer barajı.
pub const ACILIS_BARAJI: u32 = 101;

/// Çiftle açma için minimum çift sayısı.
pub const CIFT_ACILIS_BARAJI: usize = 5;

/// Aynı turda tek bir masa dizisine (per/seri) işlenebilecek en fazla taş sayısı.
pub const TUR_BASINA_ISLEME_SINIRI: usize = 2;

/// Saat yönünün tersine bir sonraki (sağdaki) oyuncunun indeksini döndürür.
///
/// Masa yönü tek kaynak tanımı:
/// - Oyuncular 0, 1, 2, 3 olarak numaralandırılır.
/// - Sıra saat yönünün tersine `0 -> 1 -> 2 -> 3 -> 0` şeklinde ilerler.
/// - Her oyuncunun **sağı** `(oyuncu + 1) mod 4` (sıradaki oyuncu),
///   **solu** `(oyuncu + 3) mod 4` (bir önceki oyuncu)'dır.
/// - Dağıtıcının sağı ilk oyuncudur (22 taş alır).
/// - Oyuncu taşını sağına atar; sağındaki oyuncu bu taşı solundan alabilir.
pub const fn sagdaki(oyuncu: usize) -> usize {
    (oyuncu % OYUNCU_SAYISI + 1) % OYUNCU_SAYISI
}

/// Saat yönünün tersine bir önceki (soldaki) oyuncunun indeksini döndürür.
///
/// Ayrıntılı yön tanımı için bkz. [`sagdaki`].
pub const fn soldaki(oyuncu: usize) -> usize {
    (oyuncu % OYUNCU_SAYISI + OYUNCU_SAYISI - 1) % OYUNCU_SAYISI
}

/// Takımlı modda karşıda oturan takım arkadaşının indeksini döndürür: `(oyuncu + 2) mod 4`.
pub const fn takim_arkadasi(oyuncu: usize) -> usize {
    (oyuncu % OYUNCU_SAYISI + 2) % OYUNCU_SAYISI
}

/// Sıradaki oyuncunun tur aşaması.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum TurAsamasi {
    /// Oyuncu desteden çekebilir veya soldaki oyuncunun son atığını alabilir.
    Cekme,
    /// Oyuncu çekti (veya ilk oyuncunun 22 taşlı ilk turu); açabilir/işleyebilir ve taş atmalıdır.
    Oynama,
}

/// Oyuncunun bu elde nasıl açtığı.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum AcilisTuru {
    Acilmadi,
    SeriVeyaPer,
    Cift,
}

/// Bir oyuncunun elini bitirme türü (GDD 6.7 ve 6.8).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum BitisTuru {
    Normal,
    Okeyle,
    Ciftle,
    CiftleOkeyle,
    Elden,
    EldenOkeyle,
}

/// Elin sonlanma biçimi.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Bitis {
    OyuncuBitti { kazanan: usize, tur: BitisTuru },
    DesteBitti,
    DortCiftIptal,
}

/// Elin anlık durumu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ElDurumu {
    DevamEdiyor,
    Bitti(Bitis),
}

/// El içi ceza türleri (+ puan, kötü).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CezaTuru {
    /// Masadaki bir diziye eklenebilecek taşı atmak (+101).
    IslekTasAtma,
    /// Okey taşını bitiş taşı dışında atmak (+101).
    OkeyAtma,
    /// Yetersiz açılış cezası (GDD 6.4 tanımı; `Hamle::Ac` yetersiz açılışı reddeder).
    YetersizAcilis,
    /// Soldan alınan taşı kullanamayıp geri bırakma cezası (+101).
    SoldanAlamadi,
    /// Soldan atılan taşın sağdaki oyuncu tarafından kullanılması cezası (değer × 10; gerçek okey hariç).
    SoldanKullanilan,
    /// Masadaki dizisine veya çiftine başka bir oyuncu tarafından işleme yapılması cezası
    /// (tek taşta değer × 10; çift işlemede işlenen iki taşın toplam değeri × 10).
    Islenen,
    /// `Hamle::OtomatikAc` ile açılış eşiğine ulaşamama cezası (+101).
    HataliAcma,
    /// Hamle süresi dolduğunda sıra sahibine yazılan ceza (+202).
    SureAsimi,
}

/// Kaydedilmiş bir ceza olayı.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Ceza {
    pub oyuncu: usize,
    pub tur: CezaTuru,
    pub puan: i32,
}

/// Masaya açılmış bir dizi ve fiziksel taşları.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MasaDizisi {
    pub sahip: usize,
    pub taslar: Vec<FizikselTas>,
    pub dizi: Dizi,
}

impl MasaDizisi {
    /// Verilen taşın bu masa dizisine yasal olarak eklenip (genişletilip) eklenemeyeceğini değerlendirir.
    ///
    /// Çift dizilerine tek taş işlenerek genişletilemez. Per dizileri per (3→4), seri dizileri
    /// mevcut okeyleri kaydırmadan yalnızca uçlardan (`bas - 1` veya `bitis + 1`) genişleyebilir.
    /// Masadaki okeyin temsil ettiği gerçek taşı koyarak okeyi ele alma işlemi
    /// [`MasaDizisi::okey_almayi_degerlendir`] üzerinden değerlendirilir.
    pub fn islemeyi_degerlendir(&self, tas: Tas, okey: TasDegeri) -> Result<Dizi, KuralHatasi> {
        if self.dizi.tur == DiziTuru::Cift {
            return Err(KuralHatasi::CifteIslenemez);
        }

        match self.dizi.tur {
            DiziTuru::Per => {
                let mut aday: Vec<Tas> = Vec::with_capacity(self.taslar.len() + 1);
                for ft in &self.taslar {
                    aday.push(ft.tas);
                }
                aday.push(tas);
                per_olarak_degerlendir(&aday, okey).map_err(|_| KuralHatasi::IslemeBasarisiz)
            }
            DiziTuru::Seri => {
                let (Some(ilk), Some(son)) = (
                    self.dizi.temsil_edilen.first().copied(),
                    self.dizi.temsil_edilen.last().copied(),
                ) else {
                    return Err(KuralHatasi::IslemeBasarisiz);
                };
                if self.taslar.len() >= 13 {
                    return Err(KuralHatasi::IslemeBasarisiz);
                }
                let renk = ilk.renk;
                let bas = ilk.sayi;
                let bitis = son.sayi;
                let (yeni_bas, yeni_bitis) = match tas.etkin_deger(okey)? {
                    Some(deger) => {
                        if deger.renk != renk {
                            return Err(KuralHatasi::IslemeBasarisiz);
                        }
                        if bas > 1 && deger.sayi == bas - 1 {
                            (bas - 1, bitis)
                        } else if bitis < 13 && deger.sayi == bitis + 1 {
                            (bas, bitis + 1)
                        } else {
                            return Err(KuralHatasi::IslemeBasarisiz);
                        }
                    }
                    None => {
                        if bitis < 13 {
                            (bas, bitis + 1)
                        } else if bas > 1 {
                            (bas - 1, bitis)
                        } else {
                            return Err(KuralHatasi::IslemeBasarisiz);
                        }
                    }
                };

                let mut aday: Vec<Tas> = Vec::with_capacity(self.taslar.len() + 1);
                for ft in &self.taslar {
                    aday.push(ft.tas);
                }
                aday.push(tas);
                seri_olarak_degerlendir(&aday, okey).map_err(|_| KuralHatasi::IslemeBasarisiz)?;

                let temsil_edilen: Vec<TasDegeri> = (yeni_bas..=yeni_bitis)
                    .map(|sayi| TasDegeri { renk, sayi })
                    .collect();
                let deger: u32 = temsil_edilen.iter().map(|t| t.sayi as u32).sum();
                Ok(Dizi {
                    tur: DiziTuru::Seri,
                    temsil_edilen,
                    deger,
                })
            }
            DiziTuru::Cift => Err(KuralHatasi::CifteIslenemez),
        }
    }

    /// Verilen gerçek taşın bu masa dizisindeki (seri, per veya çift) bir okeyin yerine
    /// geçerek okeyin ele alınmasını sağlayıp sağlayamayacağını değerlendirir.
    ///
    /// Başarıda `(okey_indeksi, guncel_dizi, konan_tas_yuz_degeri)` döndürür.
    pub fn okey_almayi_degerlendir(
        &self,
        tas: Tas,
        okey: TasDegeri,
    ) -> Result<(usize, Dizi, i32), KuralHatasi> {
        // Gerçek okey ile okey alınamaz; konan taş gerçek değer taşımalıdır (normal veya sahte okey).
        let Some(konan_deger) = tas.etkin_deger(okey)? else {
            return Err(KuralHatasi::IslemeBasarisiz);
        };

        let Some(okey_pos) = self.taslar.iter().position(|ft| ft.tas.okey_mi(okey)) else {
            return Err(KuralHatasi::IslemeBasarisiz);
        };

        let mut gercekler: Vec<TasDegeri> = Vec::with_capacity(self.taslar.len());
        for ft in &self.taslar {
            if let Some(d) = ft.tas.etkin_deger(okey)? {
                gercekler.push(d);
            }
        }

        match self.dizi.tur {
            DiziTuru::Seri => {
                let okey_konumu = self
                    .dizi
                    .temsil_edilen
                    .iter()
                    .any(|&td| td == konan_deger && !gercekler.contains(&td));
                if !okey_konumu {
                    return Err(KuralHatasi::IslemeBasarisiz);
                }
                let mut aday: Vec<Tas> = self.taslar.iter().map(|ft| ft.tas).collect();
                aday[okey_pos] = tas;
                seri_olarak_degerlendir(&aday, okey).map_err(|_| KuralHatasi::IslemeBasarisiz)?;
                Ok((okey_pos, self.dizi.clone(), konan_deger.sayi as i32))
            }
            DiziTuru::Per => {
                let Some(per_sayi) = gercekler
                    .first()
                    .map(|d| d.sayi)
                    .or_else(|| self.dizi.temsil_edilen.first().map(|d| d.sayi))
                else {
                    return Err(KuralHatasi::IslemeBasarisiz);
                };
                // Okey yalnız 3 farklı gerçek renk + okeyden oluşan 4'lü perden, eksik (4.) renk
                // konunca alınır (Miraç, 11-28). 3'lü perde eksik renk konması normal 3->4 işlemedir.
                if gercekler.len() != 3
                    || konan_deger.sayi != per_sayi
                    || gercekler.iter().any(|d| d.renk == konan_deger.renk)
                {
                    return Err(KuralHatasi::IslemeBasarisiz);
                }
                let mut aday: Vec<Tas> = self.taslar.iter().map(|ft| ft.tas).collect();
                aday[okey_pos] = tas;
                let yeni_dizi =
                    per_olarak_degerlendir(&aday, okey).map_err(|_| KuralHatasi::IslemeBasarisiz)?;
                Ok((okey_pos, yeni_dizi, konan_deger.sayi as i32))
            }
            DiziTuru::Cift => {
                if gercekler.len() != 1 || gercekler[0] != konan_deger {
                    return Err(KuralHatasi::IslemeBasarisiz);
                }
                let mut aday: Vec<Tas> = self.taslar.iter().map(|ft| ft.tas).collect();
                aday[okey_pos] = tas;
                let yeni_dizi = cift_olarak_degerlendir(&aday, okey)
                    .map_err(|_| KuralHatasi::IslemeBasarisiz)?;
                Ok((okey_pos, yeni_dizi, konan_deger.sayi as i32))
            }
        }
    }

    /// Bu taş bu masa dizisine yasal olarak işlenebilir veya dizideki okeyin yerine konabilir mi?
    pub fn tas_islenebilir_mi(&self, tas: Tas, okey: TasDegeri) -> bool {
        self.islemeyi_degerlendir(tas, okey).is_ok()
            || self.okey_almayi_degerlendir(tas, okey).is_ok()
    }
}

/// Oyuncunun gönderebileceği hamleler.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum Hamle {
    /// Ortadaki kapalı desteden bir taş çek. Deste boşsa `KuralHatasi::DesteBos` döner.
    DestedenCek,
    /// Soldaki oyuncunun son attığı taşı al (aynı turda bir dizide kullanılmak zorunda).
    SoldanAl,
    /// Deste boşken soldaki taşı almadan pas geç (el `Bitis::DesteBitti` ile biter).
    SoldanAlma,
    /// Bu turda soldan alınan ve henüz kullanılmamış taşı soldaki atığa geri bırak (+101 ceza).
    ///
    /// Yalnız bu tur başka açma, yeni dizi veya işleme yapılmamışsa geçerlidir;
    /// deste boşsa el `Bitis::DesteBitti` ile biter, değilse oyuncu yalnızca `DestedenCek` yapabilir.
    SoldanGeriBirak,
    /// İlk kez el aç (seri/per ile ≥101 veya ≥5 çift).
    Ac { diziler: Vec<Vec<TasId>> },
    /// Istakadaki bloklardan geçerli seri/per veya çiftleri otomatik seçerek aç (yetersizse +101 `HataliAcma`).
    OtomatikAc { bloklar: Vec<Vec<TasId>> },
    /// Seri/per ile açmış oyuncunun yeni bir per veya seri indirmesi.
    YeniDizi { taslar: Vec<TasId> },
    /// Açmış oyuncunun masadaki herhangi bir per veya seriye tek taş işlemesi.
    Isle { masa_dizi: usize, tas: TasId },
    /// Açmış oyuncunun masadaki okeyli bir diziye (seri, per veya çift) okeyin temsil ettiği
    /// gerçek taşı koyarak okeyi eline alması.
    OkeyAl { masa_dizi: usize, tas: TasId },
    /// Açmış oyuncunun çiftle açmış bir oyuncunun önüne geçerli bir çift işlemesi.
    CiftIsle {
        hedef_oyuncu: usize,
        taslar: [TasId; 2],
    },
    /// Bir taş atarak turu bitir (son taşsa el biter).
    At { tas: TasId },
    /// Süre aşımı: +202 ceza, gerekirse soldan geri bırakma, desteden çekme ve en yüksek taşı atma.
    ZamanAsimi,
}

/// Bir hamlenin ürettiği durum değişiklikleri.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum Olay {
    DestedenCekildi {
        oyuncu: usize,
        tas: TasId,
    },
    SoldanAlindi {
        oyuncu: usize,
        tas: TasId,
    },
    SoldanGeriBirakildi {
        oyuncu: usize,
        tas: TasId,
    },
    Acildi {
        oyuncu: usize,
        tur: AcilisTuru,
        dizi_indeksleri: Vec<usize>,
        toplam_deger: u32,
    },
    YeniDiziAcildi {
        oyuncu: usize,
        masa_dizi: usize,
        dizi: Dizi,
    },
    Islendi {
        oyuncu: usize,
        masa_dizi: usize,
        tas: TasId,
        dizi: Dizi,
    },
    OkeyAlindi {
        oyuncu: usize,
        masa_dizi: usize,
        konan_tas: TasId,
        alinan_okey: TasId,
        dizi: Dizi,
    },
    CiftIslendi {
        oyuncu: usize,
        hedef_oyuncu: usize,
        masa_dizi: usize,
        dizi: Dizi,
    },
    Atildi {
        oyuncu: usize,
        tas: TasId,
    },
    CezaKesildi(Ceza),
    ElBitti {
        bitis: Bitis,
    },
}

/// Deterministik senaryolar ve testler için özel el başlangıç kurulumu.
#[derive(Debug, Clone)]
pub struct ElKurulum {
    pub dagitici: usize,
    pub gosterge: (TasId, TasDegeri),
    pub eller: [Vec<FizikselTas>; OYUNCU_SAYISI],
    pub deste: Vec<FizikselTas>,
}

/// Tek bir 101 Okey elinin tam sunucu durumu.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct El {
    kimlik: u64,
    #[serde(default)]
    takimli: bool,
    dagitici: usize,
    sira: usize,
    tur_asama: TurAsamasi,
    durum: ElDurumu,
    gosterge: (TasId, TasDegeri),
    okey: TasDegeri,
    eller: [Vec<FizikselTas>; OYUNCU_SAYISI],
    deste: Vec<FizikselTas>,
    masa_dizileri: Vec<MasaDizisi>,
    /// Her oyuncunun sağındaki atık yığını (son eleman en son atılan taştır).
    atiklar: [Vec<FizikselTas>; OYUNCU_SAYISI],
    acilislar: [AcilisTuru; OYUNCU_SAYISI],
    cezalar: Vec<Ceza>,
    soldan_alinan: Option<TasId>,
    soldan_alinan_kullanildi: bool,
    soldan_geri_birakti: bool,
    bu_turda_acti: bool,
    bu_turda_masaya_oynadi: bool,
    #[serde(default)]
    bu_turda_hatali_acti: bool,
    #[serde(default)]
    bu_turda_dizi_isleme: Vec<(usize, usize)>,
}

/// Bir taşın yer aldığı doğrulanmış dizide temsil ettiği yüz değerini (1..=13) döndürür.
///
/// Normal taş kendi sayısını, sahte okey okeyin sayısını, gerçek okey (joker) ise dizide
/// doldurduğu taşın sayısını temsil eder (aynı seride iki joker varsa en yüksek joker konumu).
fn tasin_dizideki_degeri(tas: Tas, taslar: &[FizikselTas], dizi: &Dizi, okey: TasDegeri) -> i32 {
    if let Ok(Some(deger)) = tas.etkin_deger(okey) {
        return deger.sayi as i32;
    }
    match dizi.tur {
        DiziTuru::Per | DiziTuru::Cift => dizi
            .temsil_edilen
            .first()
            .map(|t| t.sayi as i32)
            .unwrap_or(okey.sayi as i32),
        DiziTuru::Seri => {
            let mut gercek_sayilar = [false; 14];
            for ft in taslar {
                if let Ok(Some(d)) = ft.tas.etkin_deger(okey) {
                    if (d.sayi as usize) < gercek_sayilar.len() {
                        gercek_sayilar[d.sayi as usize] = true;
                    }
                }
            }
            dizi.temsil_edilen
                .iter()
                .filter(|t| !gercek_sayilar[t.sayi as usize])
                .map(|t| t.sayi as i32)
                .max()
                .unwrap_or(okey.sayi as i32)
        }
    }
}

/// Mevcut bir masa dizisine tek taş işlendiğinde o taşın dizide temsil ettiği yüz değerini (1..=13) döndürür.
fn islenen_tasin_degeri(tas: Tas, eski_dizi: &Dizi, yeni_dizi: &Dizi, okey: TasDegeri) -> i32 {
    if let Ok(Some(deger)) = tas.etkin_deger(okey) {
        return deger.sayi as i32;
    }
    yeni_dizi.deger.saturating_sub(eski_dizi.deger) as i32
}

impl El {
    /// Yeni bir takımsız el oluşturur: 106 taşı karıştırır, sahte okey olmayan gösterge seçer,
    /// dağıtıcının sağına 22, diğer üç oyuncuya 21 taş dağıtır; kalan 20 taş destedir.
    pub fn yeni<R: Rng + ?Sized>(rng: &mut R, dagitici: usize) -> El {
        Self::yeni_ayarli(rng, dagitici, false)
    }

    /// Belirtilen takım ayarıyla yeni bir el oluşturur.
    pub fn yeni_ayarli<R: Rng + ?Sized>(rng: &mut R, dagitici: usize, takimli: bool) -> El {
        let dagitici = dagitici % OYUNCU_SAYISI;
        let mut ham_deste = tam_set();
        ham_deste.shuffle(rng);

        let (gosterge_id, gosterge_deger) = match gosterge_sec(&mut ham_deste, rng) {
            Ok(g) => g,
            Err(_) => (
                TasId(0),
                TasDegeri {
                    renk: Renk::Sari,
                    sayi: 1,
                },
            ),
        };
        let okey = match okey_bul(gosterge_deger) {
            Ok(o) => o,
            Err(_) => TasDegeri {
                renk: gosterge_deger.renk,
                sayi: 1,
            },
        };

        let ilk_oyuncu = sagdaki(dagitici);
        let mut eller: [Vec<FizikselTas>; OYUNCU_SAYISI] =
            [Vec::new(), Vec::new(), Vec::new(), Vec::new()];

        let mut mevcut = ilk_oyuncu;
        for adim in 0..OYUNCU_SAYISI {
            let adet = if adim == 0 { 22 } else { 21 };
            eller[mevcut].reserve(adet);
            for _ in 0..adet {
                if let Some((id, tas)) = ham_deste.pop() {
                    eller[mevcut].push(FizikselTas { id, tas });
                }
            }
            mevcut = sagdaki(mevcut);
        }

        let deste: Vec<FizikselTas> = ham_deste
            .into_iter()
            .map(|(id, tas)| FizikselTas { id, tas })
            .collect();

        El {
            kimlik: yeni_el_kimligi(),
            takimli,
            dagitici,
            sira: ilk_oyuncu,
            tur_asama: TurAsamasi::Oynama,
            durum: ElDurumu::DevamEdiyor,
            gosterge: (gosterge_id, gosterge_deger),
            okey,
            eller,
            deste,
            masa_dizileri: Vec::new(),
            atiklar: [Vec::new(), Vec::new(), Vec::new(), Vec::new()],
            acilislar: [AcilisTuru::Acilmadi; OYUNCU_SAYISI],
            cezalar: Vec::new(),
            soldan_alinan: None,
            soldan_alinan_kullanildi: false,
            soldan_geri_birakti: false,
            bu_turda_acti: false,
            bu_turda_masaya_oynadi: false,
            bu_turda_hatali_acti: false,
            bu_turda_dizi_isleme: Vec::new(),
        }
    }

    /// Önceden hazırlanmış başlangıç durumuyla takımsız el oluşturur ve tutarlılığını doğrular.
    pub fn kurulumdan(kurulum: ElKurulum) -> Result<El, KuralHatasi> {
        Self::kurulumdan_ayarli(kurulum, false)
    }

    /// Önceden hazırlanmış başlangıç durumu ve takım ayarıyla el oluşturur ve tutarlılığını doğrular.
    pub fn kurulumdan_ayarli(kurulum: ElKurulum, takimli: bool) -> Result<El, KuralHatasi> {
        if kurulum.dagitici >= OYUNCU_SAYISI {
            return Err(KuralHatasi::GecersizOyuncu(kurulum.dagitici));
        }
        let okey = okey_bul(kurulum.gosterge.1)?;

        let mut gorulen = HashSet::new();
        gorulen.insert(kurulum.gosterge.0);

        for (o, el) in kurulum.eller.iter().enumerate() {
            for ft in el {
                if let Tas::Normal { sayi, .. } = ft.tas {
                    if !(1..=13).contains(&sayi) {
                        return Err(KuralHatasi::GecersizSayi(sayi));
                    }
                }
                if !gorulen.insert(ft.id) {
                    return Err(KuralHatasi::GecersizKurulum(format!(
                        "oyuncu {} elinde tekrarlı taş kimliği: {:?}",
                        o, ft.id
                    )));
                }
            }
        }
        for ft in &kurulum.deste {
            if let Tas::Normal { sayi, .. } = ft.tas {
                if !(1..=13).contains(&sayi) {
                    return Err(KuralHatasi::GecersizSayi(sayi));
                }
            }
            if !gorulen.insert(ft.id) {
                return Err(KuralHatasi::GecersizKurulum(format!(
                    "destede tekrarlı taş kimliği: {:?}",
                    ft.id
                )));
            }
        }

        let ilk_oyuncu = sagdaki(kurulum.dagitici);
        Ok(El {
            kimlik: yeni_el_kimligi(),
            takimli,
            dagitici: kurulum.dagitici,
            sira: ilk_oyuncu,
            tur_asama: TurAsamasi::Oynama,
            durum: ElDurumu::DevamEdiyor,
            gosterge: kurulum.gosterge,
            okey,
            eller: kurulum.eller,
            deste: kurulum.deste,
            masa_dizileri: Vec::new(),
            atiklar: [Vec::new(), Vec::new(), Vec::new(), Vec::new()],
            acilislar: [AcilisTuru::Acilmadi; OYUNCU_SAYISI],
            cezalar: Vec::new(),
            soldan_alinan: None,
            soldan_alinan_kullanildi: false,
            soldan_geri_birakti: false,
            bu_turda_acti: false,
            bu_turda_masaya_oynadi: false,
            bu_turda_hatali_acti: false,
            bu_turda_dizi_isleme: Vec::new(),
        })
    }

    /// Bu elin benzersiz kimliği.
    pub fn kimlik(&self) -> u64 {
        self.kimlik
    }

    /// Bu el takımlı (eşli) modda mı oynanıyor?
    pub fn takimli(&self) -> bool {
        self.takimli
    }

    fn takim_arkadasi_mi(&self, a: usize, b: usize) -> bool {
        self.takimli && takim_arkadasi(a) == b
    }

    pub fn dagitici(&self) -> usize {
        self.dagitici
    }

    pub fn sira(&self) -> usize {
        self.sira
    }

    pub fn tur_asamasi(&self) -> TurAsamasi {
        self.tur_asama
    }

    pub fn durum(&self) -> ElDurumu {
        self.durum
    }

    pub fn bitti_mi(&self) -> bool {
        !matches!(self.durum, ElDurumu::DevamEdiyor)
    }

    pub fn gosterge(&self) -> (TasId, TasDegeri) {
        self.gosterge
    }

    pub fn okey(&self) -> TasDegeri {
        self.okey
    }

    pub fn eller(&self) -> &[Vec<FizikselTas>; OYUNCU_SAYISI] {
        &self.eller
    }

    pub fn deste(&self) -> &[FizikselTas] {
        &self.deste
    }

    pub fn masa_dizileri(&self) -> &[MasaDizisi] {
        &self.masa_dizileri
    }

    pub fn atiklar(&self) -> &[Vec<FizikselTas>; OYUNCU_SAYISI] {
        &self.atiklar
    }

    pub fn acilislar(&self) -> &[AcilisTuru; OYUNCU_SAYISI] {
        &self.acilislar
    }

    pub fn cezalar(&self) -> &[Ceza] {
        &self.cezalar
    }

    /// Bu turda soldan alınıp henüz bir dizide kullanılmamış taş varsa kimliğini döndürür.
    pub fn soldan_alinan_bekleyen(&self) -> Option<TasId> {
        if !self.soldan_alinan_kullanildi {
            self.soldan_alinan
        } else {
            None
        }
    }

    /// Verilen oyuncu bu turda soldan taş almış ve o taşı bir dizide kullanmışsa `true` döndürür.
    pub fn soldan_alinan_kullanildi_mi(&self, oyuncu: usize) -> bool {
        oyuncu < OYUNCU_SAYISI
            && self.sira == oyuncu
            && self.soldan_alinan.is_some()
            && self.soldan_alinan_kullanildi
    }

    /// Verilen oyuncu bu turda soldan aldığı taşı şu an geri bırakabilir mi?
    pub fn soldan_geri_birakabilir_mi(&self, oyuncu: usize) -> bool {
        !self.bitti_mi()
            && oyuncu < OYUNCU_SAYISI
            && self.sira == oyuncu
            && self.tur_asama == TurAsamasi::Oynama
            && self.soldan_alinan.is_some()
            && !self.soldan_alinan_kullanildi
            && !self.bu_turda_masaya_oynadi
    }

    /// Sıradaki oyuncu bu turda soldan aldığı taşı geri bıraktı mı?
    ///
    /// `true` ise oyuncu bu turda tekrar `SoldanAl` yapamaz, yalnız `DestedenCek` yapabilir.
    pub fn soldan_geri_birakti(&self) -> bool {
        self.soldan_geri_birakti
    }

    /// Sıradaki oyuncu bu turda hatalı açma yaptı mı?
    pub fn bu_turda_hatali_acti(&self) -> bool {
        self.bu_turda_hatali_acti
    }

    /// Verilen taş belirtilen oyuncu için masadaki mevcut dizilerden en az birine işlenebilir mi?
    ///
    /// Takımlı modda oyuncunun takım arkadaşının açtığı diziler hariç tutulur.
    pub fn tas_oyuncu_icin_islek_mi(&self, oyuncu: usize, tas: Tas) -> bool {
        self.masa_dizileri.iter().any(|md| {
            !self.takim_arkadasi_mi(oyuncu, md.sahip) && md.tas_islenebilir_mi(tas, self.okey)
        })
    }

    /// Verilen taş sıradaki oyuncu açısından masadaki mevcut dizilerden en az birine işlenebilir mi?
    ///
    /// Takımlı modda sıradaki oyuncunun takım arkadaşının açtığı diziler hariç tutulur.
    pub fn tas_masaya_islek_mi(&self, tas: Tas) -> bool {
        self.tas_oyuncu_icin_islek_mi(self.sira, tas)
    }

    fn elde_bul(&self, oyuncu: usize, tas_id: TasId) -> Option<FizikselTas> {
        self.eller[oyuncu].iter().copied().find(|ft| ft.id == tas_id)
    }

    fn elden_cikar(&mut self, oyuncu: usize, tas_id: TasId) -> Option<FizikselTas> {
        let pos = self.eller[oyuncu].iter().position(|ft| ft.id == tas_id)?;
        Some(self.eller[oyuncu].remove(pos))
    }

    /// Verilen oyuncunun hamlesini doğrular ve uygular.
    ///
    /// Hata dönerse el durumunda hiçbir değişiklik yapılmaz.
    pub fn uygula(&mut self, oyuncu: usize, hamle: Hamle) -> Result<Vec<Olay>, KuralHatasi> {
        if oyuncu >= OYUNCU_SAYISI {
            return Err(KuralHatasi::GecersizOyuncu(oyuncu));
        }
        if self.bitti_mi() {
            return Err(KuralHatasi::ElBitti);
        }
        if oyuncu != self.sira {
            return Err(KuralHatasi::SiraSendeDegil {
                sira: self.sira,
                istenen: oyuncu,
            });
        }

        match hamle {
            Hamle::DestedenCek => self.desteden_cek(oyuncu),
            Hamle::SoldanAl => self.soldan_al(oyuncu),
            Hamle::SoldanAlma => self.soldan_alma(),
            Hamle::SoldanGeriBirak => self.soldan_geri_birak(oyuncu),
            Hamle::Ac { diziler } => self.ac(oyuncu, diziler),
            Hamle::OtomatikAc { bloklar } => self.otomatik_ac(oyuncu, bloklar),
            Hamle::YeniDizi { taslar } => self.yeni_dizi(oyuncu, taslar),
            Hamle::Isle { masa_dizi, tas } => self.isle(oyuncu, masa_dizi, tas),
            Hamle::OkeyAl { masa_dizi, tas } => self.okey_al(oyuncu, masa_dizi, tas),
            Hamle::CiftIsle {
                hedef_oyuncu,
                taslar,
            } => self.cift_isle(oyuncu, hedef_oyuncu, taslar),
            Hamle::At { tas } => self.at(oyuncu, tas),
            Hamle::ZamanAsimi => self.zaman_asimi(oyuncu),
        }
    }

    fn desteden_cek(&mut self, oyuncu: usize) -> Result<Vec<Olay>, KuralHatasi> {
        if self.tur_asama != TurAsamasi::Cekme {
            return Err(KuralHatasi::ZatenCektin);
        }
        let Some(ft) = self.deste.pop() else {
            return Err(KuralHatasi::DesteBos);
        };
        let id = ft.id;
        self.eller[oyuncu].push(ft);
        self.tur_asama = TurAsamasi::Oynama;
        self.soldan_alinan = None;
        self.soldan_alinan_kullanildi = false;
        self.soldan_geri_birakti = false;
        self.bu_turda_acti = false;
        self.bu_turda_masaya_oynadi = false;
        self.bu_turda_hatali_acti = false;
        self.bu_turda_dizi_isleme.clear();
        Ok(vec![Olay::DestedenCekildi { oyuncu, tas: id }])
    }

    fn soldan_al(&mut self, oyuncu: usize) -> Result<Vec<Olay>, KuralHatasi> {
        if self.tur_asama != TurAsamasi::Cekme {
            return Err(KuralHatasi::ZatenCektin);
        }
        if self.soldan_geri_birakti {
            return Err(KuralHatasi::SoldanTekrarAlinamaz);
        }
        let sol = soldaki(oyuncu);
        let ft = self.atiklar[sol].pop().ok_or(KuralHatasi::SoldaTasYok)?;
        let id = ft.id;
        self.eller[oyuncu].push(ft);
        self.tur_asama = TurAsamasi::Oynama;
        self.soldan_alinan = Some(id);
        self.soldan_alinan_kullanildi = false;
        self.bu_turda_acti = false;
        self.bu_turda_masaya_oynadi = false;
        self.bu_turda_hatali_acti = false;
        self.bu_turda_dizi_isleme.clear();
        Ok(vec![Olay::SoldanAlindi { oyuncu, tas: id }])
    }

    fn soldan_alma(&mut self) -> Result<Vec<Olay>, KuralHatasi> {
        if self.tur_asama != TurAsamasi::Cekme {
            return Err(KuralHatasi::ZatenCektin);
        }
        if !self.deste.is_empty() {
            return Err(KuralHatasi::DesteBosDegil);
        }
        self.durum = ElDurumu::Bitti(Bitis::DesteBitti);
        Ok(vec![Olay::ElBitti {
            bitis: Bitis::DesteBitti,
        }])
    }

    fn soldan_geri_birak(&mut self, oyuncu: usize) -> Result<Vec<Olay>, KuralHatasi> {
        if !self.soldan_geri_birakabilir_mi(oyuncu) {
            return Err(KuralHatasi::SoldanGeriBirakilamaz);
        }
        self.soldan_geri_birak_ic(oyuncu)
    }

    fn soldan_geri_birak_ic(&mut self, oyuncu: usize) -> Result<Vec<Olay>, KuralHatasi> {
        let tas_id = self
            .soldan_alinan
            .ok_or(KuralHatasi::SoldanGeriBirakilamaz)?;
        let ft = self
            .elden_cikar(oyuncu, tas_id)
            .ok_or(KuralHatasi::TasEldeYok(tas_id))?;

        let sol = soldaki(oyuncu);
        self.atiklar[sol].push(ft);
        self.tur_asama = TurAsamasi::Cekme;
        self.soldan_alinan = None;
        self.soldan_alinan_kullanildi = false;
        self.soldan_geri_birakti = true;
        self.bu_turda_acti = false;
        self.bu_turda_masaya_oynadi = false;
        self.bu_turda_hatali_acti = false;
        self.bu_turda_dizi_isleme.clear();

        let ceza = Ceza {
            oyuncu,
            tur: CezaTuru::SoldanAlamadi,
            puan: 101,
        };
        self.cezalar.push(ceza);

        let mut olaylar = vec![
            Olay::SoldanGeriBirakildi {
                oyuncu,
                tas: tas_id,
            },
            Olay::CezaKesildi(ceza),
        ];

        // Deste boşsa oyuncu artık desteden çekemez ve tekrar soldan alamaz: el DesteBitti ile biter.
        if self.deste.is_empty() {
            self.durum = ElDurumu::Bitti(Bitis::DesteBitti);
            olaylar.push(Olay::ElBitti {
                bitis: Bitis::DesteBitti,
            });
        }

        Ok(olaylar)
    }

    fn ac(&mut self, oyuncu: usize, diziler: Vec<Vec<TasId>>) -> Result<Vec<Olay>, KuralHatasi> {
        if self.tur_asama != TurAsamasi::Oynama {
            return Err(KuralHatasi::OnceCekmelisin);
        }
        if self.acilislar[oyuncu] != AcilisTuru::Acilmadi {
            return Err(KuralHatasi::ZatenAcildi);
        }
        if diziler.is_empty() {
            return Err(KuralHatasi::GecersizDizi);
        }

        // Tüm taşları tekil olarak ve oyuncunun elinde olduğunu doğrula.
        let mut kullanilan = HashSet::new();
        let mut gruplar: Vec<Vec<FizikselTas>> = Vec::with_capacity(diziler.len());

        for grup in &diziler {
            if grup.len() < 2 {
                return Err(KuralHatasi::GecersizDizi);
            }
            let mut fiziksel_grup = Vec::with_capacity(grup.len());
            for &tas_id in grup {
                if !kullanilan.insert(tas_id) {
                    return Err(KuralHatasi::TekrarliTas(tas_id));
                }
                let ft = self
                    .elde_bul(oyuncu, tas_id)
                    .ok_or(KuralHatasi::TasEldeYok(tas_id))?;
                fiziksel_grup.push(ft);
            }
            gruplar.push(fiziksel_grup);
        }

        // Tur taş atarak bitmeli: elde en az 1 taş kalmalı.
        if kullanilan.len() >= self.eller[oyuncu].len() {
            return Err(KuralHatasi::AtilacakTasKalmadi);
        }

        // Soldan alınan taş varsa açılışın içinde kullanılmış olmalı.
        if let Some(alinan) = self.soldan_alinan {
            if !kullanilan.contains(&alinan) {
                return Err(KuralHatasi::SoldanAlinanKullanilmadi(alinan));
            }
        }

        let hepsi_iki = gruplar.iter().all(|g| g.len() == 2);
        let hepsi_uc_plus = gruplar.iter().all(|g| g.len() >= 3);

        let (acilis_turu, degerlendirilenler, toplam_deger) = if hepsi_iki {
            let mut ciftler = Vec::with_capacity(gruplar.len());
            let mut toplam = 0u32;
            for g in &gruplar {
                let taslar: Vec<Tas> = g.iter().map(|ft| ft.tas).collect();
                let d = cift_olarak_degerlendir(&taslar, self.okey)?;
                toplam += d.deger;
                ciftler.push(d);
            }
            if ciftler.len() < CIFT_ACILIS_BARAJI {
                return Err(KuralHatasi::YetersizCift {
                    adet: ciftler.len(),
                    gereken: CIFT_ACILIS_BARAJI,
                });
            }
            (AcilisTuru::Cift, ciftler, toplam)
        } else if hepsi_uc_plus {
            let mut seri_perler = Vec::with_capacity(gruplar.len());
            let mut toplam = 0u32;
            for g in &gruplar {
                let taslar: Vec<Tas> = g.iter().map(|ft| ft.tas).collect();
                let d = dizi_degerlendir(&taslar, self.okey)?;
                toplam += d.deger;
                seri_perler.push(d);
            }
            if toplam < ACILIS_BARAJI {
                // v1 davranışı (GDD 6.4): yetersiz açılış reddedilir, ceza yazılmaz.
                return Err(KuralHatasi::YetersizAcilis {
                    toplam,
                    gereken: ACILIS_BARAJI,
                });
            }
            (AcilisTuru::SeriVeyaPer, seri_perler, toplam)
        } else {
            return Err(KuralHatasi::KarisikAcilis);
        };

        // Doğrulama tamam; soldan alınan taşın kullanılma cezasını hesapla (gerçek okey hariç).
        let mut soldan_ceza: Option<Ceza> = None;
        if !self.soldan_alinan_kullanildi {
            if let Some(alinan_id) = self.soldan_alinan {
                for (taslar, dizi) in gruplar.iter().zip(degerlendirilenler.iter()) {
                    if let Some(ft) = taslar.iter().find(|ft| ft.id == alinan_id) {
                        let atan = soldaki(oyuncu);
                        if !ft.tas.okey_mi(self.okey) && !self.takim_arkadasi_mi(oyuncu, atan) {
                            let deger = tasin_dizideki_degeri(ft.tas, taslar, dizi, self.okey);
                            soldan_ceza = Some(Ceza {
                                oyuncu: atan,
                                tur: CezaTuru::SoldanKullanilan,
                                puan: deger * 10,
                            });
                        }
                        break;
                    }
                }
            }
        }

        // Durumu atomik olarak güncelle.
        self.eller[oyuncu].retain(|ft| !kullanilan.contains(&ft.id));

        let mut dizi_indeksleri = Vec::with_capacity(gruplar.len());
        for (taslar, dizi) in gruplar.into_iter().zip(degerlendirilenler.into_iter()) {
            let idx = self.masa_dizileri.len();
            self.masa_dizileri.push(MasaDizisi {
                sahip: oyuncu,
                taslar,
                dizi,
            });
            dizi_indeksleri.push(idx);
        }

        self.acilislar[oyuncu] = acilis_turu;
        self.bu_turda_acti = true;
        self.bu_turda_masaya_oynadi = true;
        if self.soldan_alinan.is_some() {
            self.soldan_alinan_kullanildi = true;
        }

        let mut olaylar = vec![Olay::Acildi {
            oyuncu,
            tur: acilis_turu,
            dizi_indeksleri,
            toplam_deger,
        }];

        if let Some(ceza) = soldan_ceza {
            self.cezalar.push(ceza);
            olaylar.push(Olay::CezaKesildi(ceza));
        }

        // Dört oyuncu da çiftle açtıysa el iptal olur.
        if self.acilislar.iter().all(|&a| a == AcilisTuru::Cift) {
            self.durum = ElDurumu::Bitti(Bitis::DortCiftIptal);
            olaylar.push(Olay::ElBitti {
                bitis: Bitis::DortCiftIptal,
            });
        }

        Ok(olaylar)
    }

    fn otomatik_ac(
        &mut self,
        oyuncu: usize,
        bloklar: Vec<Vec<TasId>>,
    ) -> Result<Vec<Olay>, KuralHatasi> {
        if self.tur_asama != TurAsamasi::Oynama {
            return Err(KuralHatasi::OnceCekmelisin);
        }
        if self.acilislar[oyuncu] != AcilisTuru::Acilmadi {
            return Err(KuralHatasi::ZatenAcildi);
        }

        let mut gorulen = HashSet::new();
        let mut seri_per_bloklari: Vec<(Vec<TasId>, u32)> = Vec::new();
        let mut cift_bloklari: Vec<Vec<TasId>> = Vec::new();

        for blok in bloklar {
            let mut fiziksel = Vec::with_capacity(blok.len());
            for &tas_id in &blok {
                if !gorulen.insert(tas_id) {
                    return Err(KuralHatasi::TekrarliTas(tas_id));
                }
                let ft = self
                    .elde_bul(oyuncu, tas_id)
                    .ok_or(KuralHatasi::TasEldeYok(tas_id))?;
                fiziksel.push(ft);
            }

            if fiziksel.len() == 2 {
                let taslar = [fiziksel[0].tas, fiziksel[1].tas];
                if cift_olarak_degerlendir(&taslar, self.okey).is_ok() {
                    cift_bloklari.push(blok);
                }
            } else if fiziksel.len() >= 3 {
                let taslar: Vec<Tas> = fiziksel.iter().map(|ft| ft.tas).collect();
                if let Ok(dizi) = dizi_degerlendir(&taslar, self.okey) {
                    seri_per_bloklari.push((blok, dizi.deger));
                }
            }
        }

        let seri_per_toplam: u32 = seri_per_bloklari.iter().map(|(_, d)| *d).sum();
        if seri_per_toplam >= ACILIS_BARAJI {
            let diziler = seri_per_bloklari.into_iter().map(|(ids, _)| ids).collect();
            return self.ac(oyuncu, diziler);
        }

        if cift_bloklari.len() >= CIFT_ACILIS_BARAJI {
            return self.ac(oyuncu, cift_bloklari);
        }

        // Ne seri/per eşiğine ne de çift eşiğine ulaşıldı: taşlar elde kalır.
        // El başına en çok bir HataliAcma (+101) cezası yazılır; oyuncu yeniden açmayı deneyebilir.
        let daha_once_hatali_acti = self
            .cezalar
            .iter()
            .any(|c| c.oyuncu == oyuncu && c.tur == CezaTuru::HataliAcma);
        if daha_once_hatali_acti {
            // Ceza bu elde zaten yazıldı: durum değişmez, oyuncuya yalnız hata döner
            // (sunucu tam durum yayını yapmaz; spam yükseltmesi olmaz).
            Err(KuralHatasi::AcilisBarajiTutmadi)
        } else {
            self.bu_turda_hatali_acti = true;
            let ceza = Ceza {
                oyuncu,
                tur: CezaTuru::HataliAcma,
                puan: 101,
            };
            self.cezalar.push(ceza);
            Ok(vec![Olay::CezaKesildi(ceza)])
        }
    }

    fn yeni_dizi(&mut self, oyuncu: usize, taslar: Vec<TasId>) -> Result<Vec<Olay>, KuralHatasi> {
        if self.tur_asama != TurAsamasi::Oynama {
            return Err(KuralHatasi::OnceCekmelisin);
        }
        match self.acilislar[oyuncu] {
            AcilisTuru::Acilmadi => return Err(KuralHatasi::AcilmamisOyuncu),
            AcilisTuru::Cift => return Err(KuralHatasi::CiftAcanDiziAcamaz),
            AcilisTuru::SeriVeyaPer => {}
        }
        if taslar.len() < 3 {
            return Err(KuralHatasi::GecersizDizi);
        }

        let mut kullanilan = HashSet::with_capacity(taslar.len());
        let mut fiziksel = Vec::with_capacity(taslar.len());
        let mut ham_taslar = Vec::with_capacity(taslar.len());

        for &tas_id in &taslar {
            if !kullanilan.insert(tas_id) {
                return Err(KuralHatasi::TekrarliTas(tas_id));
            }
            let ft = self
                .elde_bul(oyuncu, tas_id)
                .ok_or(KuralHatasi::TasEldeYok(tas_id))?;
            fiziksel.push(ft);
            ham_taslar.push(ft.tas);
        }

        if kullanilan.len() >= self.eller[oyuncu].len() {
            return Err(KuralHatasi::AtilacakTasKalmadi);
        }

        let dizi = dizi_degerlendir(&ham_taslar, self.okey)?;

        let mut soldan_ceza: Option<Ceza> = None;
        if !self.soldan_alinan_kullanildi {
            if let Some(alinan_id) = self.soldan_alinan {
                if let Some(ft) = fiziksel.iter().find(|ft| ft.id == alinan_id) {
                    self.soldan_alinan_kullanildi = true;
                    let atan = soldaki(oyuncu);
                    if !ft.tas.okey_mi(self.okey) && !self.takim_arkadasi_mi(oyuncu, atan) {
                        let deger = tasin_dizideki_degeri(ft.tas, &fiziksel, &dizi, self.okey);
                        soldan_ceza = Some(Ceza {
                            oyuncu: atan,
                            tur: CezaTuru::SoldanKullanilan,
                            puan: deger * 10,
                        });
                    }
                }
            }
        }

        self.eller[oyuncu].retain(|ft| !kullanilan.contains(&ft.id));
        let idx = self.masa_dizileri.len();
        self.masa_dizileri.push(MasaDizisi {
            sahip: oyuncu,
            taslar: fiziksel,
            dizi: dizi.clone(),
        });

        self.bu_turda_masaya_oynadi = true;

        let mut olaylar = vec![Olay::YeniDiziAcildi {
            oyuncu,
            masa_dizi: idx,
            dizi,
        }];
        if let Some(ceza) = soldan_ceza {
            self.cezalar.push(ceza);
            olaylar.push(Olay::CezaKesildi(ceza));
        }

        Ok(olaylar)
    }

    fn isle(
        &mut self,
        oyuncu: usize,
        masa_dizi: usize,
        tas_id: TasId,
    ) -> Result<Vec<Olay>, KuralHatasi> {
        if self.tur_asama != TurAsamasi::Oynama {
            return Err(KuralHatasi::OnceCekmelisin);
        }
        if self.acilislar[oyuncu] == AcilisTuru::Acilmadi {
            return Err(KuralHatasi::AcilmamisOyuncu);
        }
        if masa_dizi >= self.masa_dizileri.len() {
            return Err(KuralHatasi::GecersizMasaDizisi(masa_dizi));
        }
        let sahip = self.masa_dizileri[masa_dizi].sahip;
        if self.takim_arkadasi_mi(oyuncu, sahip) {
            return Err(KuralHatasi::TakimArkadasinaIslenemez);
        }

        let ft = self
            .elde_bul(oyuncu, tas_id)
            .ok_or(KuralHatasi::TasEldeYok(tas_id))?;

        let eski_dizi = self.masa_dizileri[masa_dizi].dizi.clone();
        let yeni_dizi = match self.masa_dizileri[masa_dizi].islemeyi_degerlendir(ft.tas, self.okey)
        {
            Ok(dizi) => dizi,
            Err(err) => {
                if self.masa_dizileri[masa_dizi]
                    .okey_almayi_degerlendir(ft.tas, self.okey)
                    .is_ok()
                {
                    return self.okey_al(oyuncu, masa_dizi, tas_id);
                }
                return Err(err);
            }
        };

        let mevcut_isleme = self
            .bu_turda_dizi_isleme
            .iter()
            .find_map(|&(idx, adet)| (idx == masa_dizi).then_some(adet))
            .unwrap_or(0);
        if mevcut_isleme >= TUR_BASINA_ISLEME_SINIRI {
            return Err(KuralHatasi::IslemeSiniriAsildi);
        }

        if self.eller[oyuncu].len() <= 1 {
            return Err(KuralHatasi::AtilacakTasKalmadi);
        }

        let tas_degeri = islenen_tasin_degeri(ft.tas, &eski_dizi, &yeni_dizi, self.okey);

        // Doğrulama geçti, uygula.
        self.elden_cikar(oyuncu, tas_id);
        self.masa_dizileri[masa_dizi].taslar.push(ft);
        self.masa_dizileri[masa_dizi].dizi = yeni_dizi.clone();

        self.bu_turda_masaya_oynadi = true;
        if let Some((_, adet)) = self
            .bu_turda_dizi_isleme
            .iter_mut()
            .find(|(idx, _)| *idx == masa_dizi)
        {
            *adet += 1;
        } else {
            self.bu_turda_dizi_isleme.push((masa_dizi, 1));
        }

        let mut olaylar = vec![Olay::Islendi {
            oyuncu,
            masa_dizi,
            tas: tas_id,
            dizi: yeni_dizi,
        }];

        if !self.soldan_alinan_kullanildi && self.soldan_alinan == Some(tas_id) {
            self.soldan_alinan_kullanildi = true;
            let atan = soldaki(oyuncu);
            if !ft.tas.okey_mi(self.okey) && !self.takim_arkadasi_mi(oyuncu, atan) {
                let ceza = Ceza {
                    oyuncu: atan,
                    tur: CezaTuru::SoldanKullanilan,
                    puan: tas_degeri * 10,
                };
                self.cezalar.push(ceza);
                olaylar.push(Olay::CezaKesildi(ceza));
            }
        }

        if sahip != oyuncu && !self.takim_arkadasi_mi(oyuncu, sahip) {
            let ceza = Ceza {
                oyuncu: sahip,
                tur: CezaTuru::Islenen,
                puan: tas_degeri * 10,
            };
            self.cezalar.push(ceza);
            olaylar.push(Olay::CezaKesildi(ceza));
        }

        Ok(olaylar)
    }

    fn okey_al(
        &mut self,
        oyuncu: usize,
        masa_dizi: usize,
        tas_id: TasId,
    ) -> Result<Vec<Olay>, KuralHatasi> {
        if self.tur_asama != TurAsamasi::Oynama {
            return Err(KuralHatasi::OnceCekmelisin);
        }
        if self.acilislar[oyuncu] == AcilisTuru::Acilmadi {
            return Err(KuralHatasi::AcilmamisOyuncu);
        }
        if masa_dizi >= self.masa_dizileri.len() {
            return Err(KuralHatasi::GecersizMasaDizisi(masa_dizi));
        }
        let sahip = self.masa_dizileri[masa_dizi].sahip;
        if self.takim_arkadasi_mi(oyuncu, sahip) {
            return Err(KuralHatasi::TakimArkadasinaIslenemez);
        }
        // Okey alma da diziye taş koymaktır: tur başına diziye 2 taş sınırına sayılır.
        let mevcut_isleme = self
            .bu_turda_dizi_isleme
            .iter()
            .find_map(|&(idx, adet)| (idx == masa_dizi).then_some(adet))
            .unwrap_or(0);
        if mevcut_isleme >= TUR_BASINA_ISLEME_SINIRI {
            return Err(KuralHatasi::IslemeSiniriAsildi);
        }

        let ft = self
            .elde_bul(oyuncu, tas_id)
            .ok_or(KuralHatasi::TasEldeYok(tas_id))?;
        // Elde tek taş varken okey alınamaz (işlemedeki gibi atacak taş kalmalı): son taşla okeyi
        // alıp okeyle bitirmenin kural dayanağı yok (Miraç, 11-28).
        if self.eller[oyuncu].len() <= 1 {
            return Err(KuralHatasi::AtilacakTasKalmadi);
        }

        let (okey_pos, yeni_dizi, tas_degeri) =
            self.masa_dizileri[masa_dizi].okey_almayi_degerlendir(ft.tas, self.okey)?;

        // Doğrulama geçti: gerçek taşı okeyin yerine koy, okeyi oyuncunun eline al.
        self.elden_cikar(oyuncu, tas_id);
        let alinan_okey =
            std::mem::replace(&mut self.masa_dizileri[masa_dizi].taslar[okey_pos], ft);
        self.masa_dizileri[masa_dizi].dizi = yeni_dizi.clone();
        self.eller[oyuncu].push(alinan_okey);

        self.bu_turda_masaya_oynadi = true;
        if let Some((_, adet)) = self
            .bu_turda_dizi_isleme
            .iter_mut()
            .find(|(idx, _)| *idx == masa_dizi)
        {
            *adet += 1;
        } else {
            self.bu_turda_dizi_isleme.push((masa_dizi, 1));
        }

        let mut olaylar = vec![Olay::OkeyAlindi {
            oyuncu,
            masa_dizi,
            konan_tas: tas_id,
            alinan_okey: alinan_okey.id,
            dizi: yeni_dizi,
        }];

        if !self.soldan_alinan_kullanildi && self.soldan_alinan == Some(tas_id) {
            self.soldan_alinan_kullanildi = true;
            let atan = soldaki(oyuncu);
            if !ft.tas.okey_mi(self.okey) && !self.takim_arkadasi_mi(oyuncu, atan) {
                let ceza = Ceza {
                    oyuncu: atan,
                    tur: CezaTuru::SoldanKullanilan,
                    puan: tas_degeri * 10,
                };
                self.cezalar.push(ceza);
                olaylar.push(Olay::CezaKesildi(ceza));
            }
        }

        if sahip != oyuncu && !self.takim_arkadasi_mi(oyuncu, sahip) {
            let ceza = Ceza {
                oyuncu: sahip,
                tur: CezaTuru::Islenen,
                puan: tas_degeri * 10,
            };
            self.cezalar.push(ceza);
            olaylar.push(Olay::CezaKesildi(ceza));
        }

        Ok(olaylar)
    }

    fn cift_isle(
        &mut self,
        oyuncu: usize,
        hedef_oyuncu: usize,
        taslar: [TasId; 2],
    ) -> Result<Vec<Olay>, KuralHatasi> {
        if self.tur_asama != TurAsamasi::Oynama {
            return Err(KuralHatasi::OnceCekmelisin);
        }
        if self.acilislar[oyuncu] == AcilisTuru::Acilmadi {
            return Err(KuralHatasi::AcilmamisOyuncu);
        }
        if hedef_oyuncu >= OYUNCU_SAYISI {
            return Err(KuralHatasi::GecersizOyuncu(hedef_oyuncu));
        }
        if self.takim_arkadasi_mi(oyuncu, hedef_oyuncu) {
            return Err(KuralHatasi::TakimArkadasinaIslenemez);
        }
        if self.acilislar[hedef_oyuncu] != AcilisTuru::Cift {
            return Err(KuralHatasi::HedefCiftAcmamis(hedef_oyuncu));
        }
        if taslar[0] == taslar[1] {
            return Err(KuralHatasi::TekrarliTas(taslar[0]));
        }

        let ft0 = self
            .elde_bul(oyuncu, taslar[0])
            .ok_or(KuralHatasi::TasEldeYok(taslar[0]))?;
        let ft1 = self
            .elde_bul(oyuncu, taslar[1])
            .ok_or(KuralHatasi::TasEldeYok(taslar[1]))?;

        if self.eller[oyuncu].len() <= 2 {
            return Err(KuralHatasi::AtilacakTasKalmadi);
        }

        let dizi = cift_olarak_degerlendir(&[ft0.tas, ft1.tas], self.okey)?;
        let cift_degeri = dizi.deger as i32;
        let fiziksel = vec![ft0, ft1];

        let mut soldan_ceza: Option<Ceza> = None;
        if !self.soldan_alinan_kullanildi {
            if let Some(alinan_id) = self.soldan_alinan {
                if let Some(ft) = fiziksel.iter().find(|ft| ft.id == alinan_id) {
                    self.soldan_alinan_kullanildi = true;
                    let atan = soldaki(oyuncu);
                    if !ft.tas.okey_mi(self.okey) && !self.takim_arkadasi_mi(oyuncu, atan) {
                        let deger = tasin_dizideki_degeri(ft.tas, &fiziksel, &dizi, self.okey);
                        soldan_ceza = Some(Ceza {
                            oyuncu: atan,
                            tur: CezaTuru::SoldanKullanilan,
                            puan: deger * 10,
                        });
                    }
                }
            }
        }

        self.elden_cikar(oyuncu, taslar[0]);
        self.elden_cikar(oyuncu, taslar[1]);
        let idx = self.masa_dizileri.len();
        self.masa_dizileri.push(MasaDizisi {
            sahip: hedef_oyuncu,
            taslar: fiziksel,
            dizi: dizi.clone(),
        });

        self.bu_turda_masaya_oynadi = true;

        let mut olaylar = vec![Olay::CiftIslendi {
            oyuncu,
            hedef_oyuncu,
            masa_dizi: idx,
            dizi,
        }];

        if let Some(ceza) = soldan_ceza {
            self.cezalar.push(ceza);
            olaylar.push(Olay::CezaKesildi(ceza));
        }

        if hedef_oyuncu != oyuncu && !self.takim_arkadasi_mi(oyuncu, hedef_oyuncu) {
            let ceza = Ceza {
                oyuncu: hedef_oyuncu,
                tur: CezaTuru::Islenen,
                puan: cift_degeri * 10,
            };
            self.cezalar.push(ceza);
            olaylar.push(Olay::CezaKesildi(ceza));
        }

        Ok(olaylar)
    }

    fn zaman_asimi_atilacak_tas(&self, oyuncu: usize) -> Option<TasId> {
        let el = &self.eller[oyuncu];
        if el.is_empty() {
            return None;
        }
        let okey_olmayan = el
            .iter()
            .filter(|ft| !ft.tas.okey_mi(self.okey))
            .max_by_key(|ft| match ft.tas {
                Tas::Normal { sayi, .. } => sayi,
                Tas::SahteOkey => self.okey.sayi,
            });
        if let Some(ft) = okey_olmayan {
            Some(ft.id)
        } else {
            el.first().map(|ft| ft.id)
        }
    }

    fn zaman_asimi(&mut self, oyuncu: usize) -> Result<Vec<Olay>, KuralHatasi> {
        let mut klon = self.clone();
        let mut olaylar = Vec::new();

        // 1) Süre aşımı cezası (+202) sıra sahibine yazılır.
        let sure_cezasi = Ceza {
            oyuncu,
            tur: CezaTuru::SureAsimi,
            puan: 202,
        };
        klon.cezalar.push(sure_cezasi);
        olaylar.push(Olay::CezaKesildi(sure_cezasi));

        // 2) Soldan alınmış ve kullanılmamış taş varsa önce geri bırakılır (+101 SoldanAlamadi).
        if klon.soldan_alinan.is_some() && !klon.soldan_alinan_kullanildi {
            let geri_olaylar = klon.soldan_geri_birak_ic(oyuncu)?;
            olaylar.extend(geri_olaylar);
            if klon.bitti_mi() {
                *self = klon;
                return Ok(olaylar);
            }
        }

        // 3) Cekme aşamasındaysa desteden çekilir (deste boşsa el DesteBitti ile biter, atış yok).
        if klon.tur_asama == TurAsamasi::Cekme {
            if klon.deste.is_empty() {
                klon.durum = ElDurumu::Bitti(Bitis::DesteBitti);
                olaylar.push(Olay::ElBitti {
                    bitis: Bitis::DesteBitti,
                });
                *self = klon;
                return Ok(olaylar);
            }
            let cek_olaylar = klon.desteden_cek(oyuncu)?;
            olaylar.extend(cek_olaylar);
        }

        // 4) Eldeki en büyük değerli taş (gerçek okey hariç; yalnız okey kaldıysa okey) atılır.
        if let Some(tas_id) = klon.zaman_asimi_atilacak_tas(oyuncu) {
            let at_olaylar = klon.at(oyuncu, tas_id)?;
            olaylar.extend(at_olaylar);
        }

        *self = klon;
        Ok(olaylar)
    }

    fn at(&mut self, oyuncu: usize, tas_id: TasId) -> Result<Vec<Olay>, KuralHatasi> {
        if self.tur_asama != TurAsamasi::Oynama {
            return Err(KuralHatasi::OnceCekmelisin);
        }
        if let Some(alinan) = self.soldan_alinan {
            if !self.soldan_alinan_kullanildi {
                return Err(KuralHatasi::SoldanAlinanKullanilmadi(alinan));
            }
        }

        let ft = self
            .elden_cikar(oyuncu, tas_id)
            .ok_or(KuralHatasi::TasEldeYok(tas_id))?;
        self.atiklar[oyuncu].push(ft);

        let mut olaylar = vec![Olay::Atildi {
            oyuncu,
            tas: tas_id,
        }];

        // El bitti mi? (Bitiş taşında ceza kesilmez.)
        if self.eller[oyuncu].is_empty() {
            let okeyle = ft.tas.okey_mi(self.okey);
            let bitis_turu = if self.acilislar[oyuncu] == AcilisTuru::Cift {
                // Tek turda çiftle açıp bitirmek de Elden değil Çiftle (veya Çiftle+Okeyle) sayılır.
                if okeyle {
                    BitisTuru::CiftleOkeyle
                } else {
                    BitisTuru::Ciftle
                }
            } else if self.bu_turda_acti && self.acilislar[oyuncu] == AcilisTuru::SeriVeyaPer {
                if okeyle {
                    BitisTuru::EldenOkeyle
                } else {
                    BitisTuru::Elden
                }
            } else if okeyle {
                BitisTuru::Okeyle
            } else {
                BitisTuru::Normal
            };

            let bitis = Bitis::OyuncuBitti {
                kazanan: oyuncu,
                tur: bitis_turu,
            };
            self.durum = ElDurumu::Bitti(bitis);
            olaylar.push(Olay::ElBitti { bitis });
            return Ok(olaylar);
        }

        // Bitiş değil: okey atma veya işlek taş atma cezası (+101).
        if ft.tas.okey_mi(self.okey) {
            let ceza = Ceza {
                oyuncu,
                tur: CezaTuru::OkeyAtma,
                puan: 101,
            };
            self.cezalar.push(ceza);
            olaylar.push(Olay::CezaKesildi(ceza));
        } else if self.tas_oyuncu_icin_islek_mi(oyuncu, ft.tas) {
            let ceza = Ceza {
                oyuncu,
                tur: CezaTuru::IslekTasAtma,
                puan: 101,
            };
            self.cezalar.push(ceza);
            olaylar.push(Olay::CezaKesildi(ceza));
        }

        // Deste boşsa sıra devredilmeden el otomatik olarak DesteBitti ile biter.
        if self.deste.is_empty() {
            self.durum = ElDurumu::Bitti(Bitis::DesteBitti);
            olaylar.push(Olay::ElBitti {
                bitis: Bitis::DesteBitti,
            });
            return Ok(olaylar);
        }

        // Sırayı sağdaki oyuncuya geçir.
        self.sira = sagdaki(oyuncu);
        self.tur_asama = TurAsamasi::Cekme;
        self.soldan_alinan = None;
        self.soldan_alinan_kullanildi = false;
        self.soldan_geri_birakti = false;
        self.bu_turda_acti = false;
        self.bu_turda_masaya_oynadi = false;
        self.bu_turda_hatali_acti = false;
        self.bu_turda_dizi_isleme.clear();

        Ok(olaylar)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ornek_el() -> El {
        let ft = |id: u8, renk: Renk, sayi: u8| FizikselTas {
            id: TasId(id),
            tas: Tas::Normal { renk, sayi },
        };
        El::kurulumdan(ElKurulum {
            dagitici: 0,
            gosterge: (
                TasId(0),
                TasDegeri {
                    renk: Renk::Sari,
                    sayi: 1,
                },
            ),
            eller: [
                vec![ft(1, Renk::Sari, 3)],
                vec![ft(2, Renk::Sari, 5), ft(3, Renk::Mavi, 12)],
                vec![ft(4, Renk::Siyah, 6)],
                vec![ft(5, Renk::Kirmizi, 7)],
            ],
            deste: vec![ft(6, Renk::Sari, 8)],
        })
        .expect("geçerli el kurulumu")
    }

    #[test]
    fn zaman_asimi_hata_durumunda_el_degismez() {
        let mut el = ornek_el();
        el.soldan_alinan = Some(TasId(99));
        el.soldan_alinan_kullanildi = false;
        let onceki = el.clone();

        let sonuc = el.uygula(1, Hamle::ZamanAsimi);
        assert_eq!(sonuc, Err(KuralHatasi::TasEldeYok(TasId(99))));
        assert_eq!(el, onceki);
        assert!(el.cezalar().is_empty());
    }

    #[test]
    fn zaman_asimi_basarida_olay_sirasi_ve_durum_guncellenir() {
        let mut el = ornek_el();

        let olaylar = el
            .uygula(1, Hamle::ZamanAsimi)
            .expect("zaman aşımı başarılı olmalı");

        assert_eq!(
            olaylar,
            vec![
                Olay::CezaKesildi(Ceza {
                    oyuncu: 1,
                    tur: CezaTuru::SureAsimi,
                    puan: 202,
                }),
                Olay::Atildi {
                    oyuncu: 1,
                    tas: TasId(3),
                },
            ]
        );
        assert_eq!(el.cezalar().len(), 1);
        assert_eq!(el.cezalar()[0].tur, CezaTuru::SureAsimi);
        assert_eq!(el.sira(), 2);
        assert_eq!(el.tur_asamasi(), TurAsamasi::Cekme);
    }
}
