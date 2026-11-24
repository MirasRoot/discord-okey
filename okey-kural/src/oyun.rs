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

/// El içi ceza türleri (+101 puan, kötü).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CezaTuru {
    /// Masadaki bir diziye eklenebilecek taşı atmak.
    IslekTasAtma,
    /// Okey taşını bitiş taşı dışında atmak.
    OkeyAtma,
    /// Yetersiz açılış cezası (GDD 6.4 tanımı; v1'de yetersiz açılış reddedilir).
    YetersizAcilis,
    /// Soldan alınan taşı kullanamayıp geri bırakma cezası (+101).
    SoldanAlamadi,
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
    /// Verilen taşın bu masa dizisine yasal olarak eklenip eklenemeyeceğini değerlendirir.
    ///
    /// Çift dizilerine taş işlenemez. Per dizileri per, seri dizileri seri kalmalıdır.
    /// Masadaki okeyler alınamaz/değiştirilemez; yalnızca dizi yasal olarak genişleyebiliyorsa kabul edilir.
    pub fn islemeyi_degerlendir(&self, tas: Tas, okey: TasDegeri) -> Result<Dizi, KuralHatasi> {
        if self.dizi.tur == DiziTuru::Cift {
            return Err(KuralHatasi::CifteIslenemez);
        }
        let mut aday: Vec<Tas> = Vec::with_capacity(self.taslar.len() + 1);
        for ft in &self.taslar {
            aday.push(ft.tas);
        }
        aday.push(tas);

        match self.dizi.tur {
            DiziTuru::Per => {
                per_olarak_degerlendir(&aday, okey).map_err(|_| KuralHatasi::IslemeBasarisiz)
            }
            DiziTuru::Seri => {
                seri_olarak_degerlendir(&aday, okey).map_err(|_| KuralHatasi::IslemeBasarisiz)
            }
            DiziTuru::Cift => Err(KuralHatasi::CifteIslenemez),
        }
    }

    /// Bu taş bu masa dizisine yasal olarak eklenebilir mi?
    pub fn tas_islenebilir_mi(&self, tas: Tas, okey: TasDegeri) -> bool {
        self.islemeyi_degerlendir(tas, okey).is_ok()
    }
}

/// Oyuncunun gönderebileceği hamleler.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum Hamle {
    /// Ortadaki kapalı desteden bir taş çek. Deste boşsa el puansız biter.
    DestedenCek,
    /// Soldaki oyuncunun son attığı taşı al (aynı turda bir dizide kullanılmak zorunda).
    SoldanAl,
    /// Bu turda soldan alınan ve henüz kullanılmamış taşı soldaki atığa geri bırak (+101 ceza).
    ///
    /// Yalnız bu tur başka açma, yeni dizi veya işleme yapılmamışsa geçerlidir;
    /// ardından oyuncu yalnızca `DestedenCek` yapabilir.
    SoldanGeriBirak,
    /// İlk kez el aç (seri/per ile ≥101 veya ≥5 çift).
    Ac { diziler: Vec<Vec<TasId>> },
    /// Seri/per ile açmış oyuncunun yeni bir per veya seri indirmesi.
    YeniDizi { taslar: Vec<TasId> },
    /// Açmış oyuncunun masadaki herhangi bir per veya seriye tek taş işlemesi.
    Isle { masa_dizi: usize, tas: TasId },
    /// Bir taş atarak turu bitir (son taşsa el biter).
    At { tas: TasId },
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
}

impl El {
    /// Yeni bir el oluşturur: 106 taşı karıştırır, sahte okey olmayan gösterge seçer,
    /// dağıtıcının sağına 22, diğer üç oyuncuya 21 taş dağıtır; kalan 20 taş destedir.
    pub fn yeni<R: Rng + ?Sized>(rng: &mut R, dagitici: usize) -> El {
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
        }
    }

    /// Önceden hazırlanmış başlangıç durumuyla el oluşturur ve tutarlılığını doğrular.
    pub fn kurulumdan(kurulum: ElKurulum) -> Result<El, KuralHatasi> {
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
        })
    }

    /// Bu elin benzersiz kimliği.
    pub fn kimlik(&self) -> u64 {
        self.kimlik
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

    /// Verilen taş masadaki mevcut dizilerden en az birine işlenebilir mi?
    pub fn tas_masaya_islek_mi(&self, tas: Tas) -> bool {
        self.masa_dizileri
            .iter()
            .any(|md| md.tas_islenebilir_mi(tas, self.okey))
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
            Hamle::SoldanGeriBirak => self.soldan_geri_birak(oyuncu),
            Hamle::Ac { diziler } => self.ac(oyuncu, diziler),
            Hamle::YeniDizi { taslar } => self.yeni_dizi(oyuncu, taslar),
            Hamle::Isle { masa_dizi, tas } => self.isle(oyuncu, masa_dizi, tas),
            Hamle::At { tas } => self.at(oyuncu, tas),
        }
    }

    fn desteden_cek(&mut self, oyuncu: usize) -> Result<Vec<Olay>, KuralHatasi> {
        if self.tur_asama != TurAsamasi::Cekme {
            return Err(KuralHatasi::ZatenCektin);
        }
        match self.deste.pop() {
            None => {
                // Deste boş ve sıradaki oyuncu soldan almadı: el puansız biter.
                self.durum = ElDurumu::Bitti(Bitis::DesteBitti);
                Ok(vec![Olay::ElBitti {
                    bitis: Bitis::DesteBitti,
                }])
            }
            Some(ft) => {
                let id = ft.id;
                self.eller[oyuncu].push(ft);
                self.tur_asama = TurAsamasi::Oynama;
                self.soldan_alinan = None;
                self.soldan_alinan_kullanildi = false;
                self.soldan_geri_birakti = false;
                self.bu_turda_acti = false;
                self.bu_turda_masaya_oynadi = false;
                Ok(vec![Olay::DestedenCekildi { oyuncu, tas: id }])
            }
        }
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
        Ok(vec![Olay::SoldanAlindi { oyuncu, tas: id }])
    }

    fn soldan_geri_birak(&mut self, oyuncu: usize) -> Result<Vec<Olay>, KuralHatasi> {
        if !self.soldan_geri_birakabilir_mi(oyuncu) {
            return Err(KuralHatasi::SoldanGeriBirakilamaz);
        }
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

        let ceza = Ceza {
            oyuncu,
            tur: CezaTuru::SoldanAlamadi,
            puan: 101,
        };
        self.cezalar.push(ceza);

        Ok(vec![
            Olay::SoldanGeriBirakildi {
                oyuncu,
                tas: tas_id,
            },
            Olay::CezaKesildi(ceza),
        ])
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

        // Doğrulama tamam; durumu atomik olarak güncelle.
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

        // Dört oyuncu da çiftle açtıysa el iptal olur.
        if self.acilislar.iter().all(|&a| a == AcilisTuru::Cift) {
            self.durum = ElDurumu::Bitti(Bitis::DortCiftIptal);
            olaylar.push(Olay::ElBitti {
                bitis: Bitis::DortCiftIptal,
            });
        }

        Ok(olaylar)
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

        self.eller[oyuncu].retain(|ft| !kullanilan.contains(&ft.id));
        let idx = self.masa_dizileri.len();
        self.masa_dizileri.push(MasaDizisi {
            sahip: oyuncu,
            taslar: fiziksel,
            dizi: dizi.clone(),
        });

        self.bu_turda_masaya_oynadi = true;
        if let Some(alinan) = self.soldan_alinan {
            if kullanilan.contains(&alinan) {
                self.soldan_alinan_kullanildi = true;
            }
        }

        Ok(vec![Olay::YeniDiziAcildi {
            oyuncu,
            masa_dizi: idx,
            dizi,
        }])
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

        let ft = self
            .elde_bul(oyuncu, tas_id)
            .ok_or(KuralHatasi::TasEldeYok(tas_id))?;

        if self.eller[oyuncu].len() <= 1 {
            return Err(KuralHatasi::AtilacakTasKalmadi);
        }

        let yeni_dizi = self.masa_dizileri[masa_dizi].islemeyi_degerlendir(ft.tas, self.okey)?;

        // Doğrulama geçti, uygula.
        self.elden_cikar(oyuncu, tas_id);
        self.masa_dizileri[masa_dizi].taslar.push(ft);
        self.masa_dizileri[masa_dizi].dizi = yeni_dizi.clone();

        self.bu_turda_masaya_oynadi = true;
        if self.soldan_alinan == Some(tas_id) {
            self.soldan_alinan_kullanildi = true;
        }

        Ok(vec![Olay::Islendi {
            oyuncu,
            masa_dizi,
            tas: tas_id,
            dizi: yeni_dizi,
        }])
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
        } else if self.tas_masaya_islek_mi(ft.tas) {
            let ceza = Ceza {
                oyuncu,
                tur: CezaTuru::IslekTasAtma,
                puan: 101,
            };
            self.cezalar.push(ceza);
            olaylar.push(Olay::CezaKesildi(ceza));
        }

        // Sırayı sağdaki oyuncuya geçir.
        self.sira = sagdaki(oyuncu);
        self.tur_asama = TurAsamasi::Cekme;
        self.soldan_alinan = None;
        self.soldan_alinan_kullanildi = false;
        self.soldan_geri_birakti = false;
        self.bu_turda_acti = false;
        self.bu_turda_masaya_oynadi = false;

        Ok(olaylar)
    }
}
