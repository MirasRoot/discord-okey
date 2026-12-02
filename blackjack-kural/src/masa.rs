//! Blackjack masa durum makinesi, bahis, sigorta, oyuncu hamleleri, krupiye ve ödeme kuralları.

use rand::seq::SliceRandom;
use rand::Rng;
use serde::{Deserialize, Serialize};

use crate::gorunum::{ElGorunumu, Gorunum, KoltukGorunumu, KrupiyeGorunumu};
use crate::hata::BjHata;
use crate::kart::{desteleri_olustur, el_degeri, Ayakkabi, ElDegeri, Kart, Rutbe};

/// Blackjack masasındaki koltuk sayısı (krupiyenin solundan 0..5).
pub const KOLTUK_SAYISI: usize = 5;

/// Masa kural ayarları.
///
/// Varsayılanlar onaylı Discord Kahvehane Blackjack kural setine birebir uyar:
/// 6 deste, S17, peek, 3:2 blackjack, DAS, 1 kez bölme, bölünmüş as tek kart,
/// sigorta açık, bahis 10..=500, başlangıç fişi 1000.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ayarlar {
    pub deste: u8,
    pub s17: bool,
    pub peek: bool,
    pub bj_odeme: (u32, u32),
    pub das: bool,
    pub bolme_sayisi: u8,
    pub bolunmus_as_tek_kart: bool,
    pub sigorta: bool,
    pub min_bahis: u64,
    pub max_bahis: u64,
    pub baslangic_fis: u64,
}

impl Default for Ayarlar {
    fn default() -> Self {
        Self {
            deste: 6,
            s17: true,
            peek: true,
            bj_odeme: (3, 2),
            das: true,
            bolme_sayisi: 1,
            bolunmus_as_tek_kart: true,
            sigorta: true,
            min_bahis: 10,
            max_bahis: 500,
            baslangic_fis: 1000,
        }
    }
}

/// Blackjack elinin aşamaları.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Asama {
    Bahis,
    Dagitim,
    Sigorta,
    OyuncuSirasi,
    Krupiye,
    Odeme,
}

/// Oyuncunun sırası geldiğinde yapabileceği hamleler.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Hamle {
    KartCek,
    Dur,
    IkiyeKatla,
    Bol,
}

/// Masadaki bir oyuncu elinin güncel durumu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ElDurumu {
    Aktif,
    Durdu,
    Patladi,
    Blackjack,
}

/// Bir elin ödeme sonundaki kesin sonucu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ElSonucTuru {
    Blackjack,
    Kazandi,
    Berabere,
    Kaybetti,
    Patladi,
}

/// Sıradaki koltuk ve el indeksi bilgisi.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sira {
    pub koltuk: usize,
    pub el_indeksi: usize,
}

/// Bir oyuncu hamlesinin ardından dönen özet sonuç.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HamleSonucu {
    pub koltuk: usize,
    pub el_indeksi: usize,
    pub hamle: Hamle,
    pub cekilen_kartlar: Vec<Kart>,
    pub el_degeri: ElDegeri,
    pub el_durumu: ElDurumu,
    pub sonraki_sira: Option<Sira>,
    pub asama: Asama,
}

/// Ödeme aşamasında tek bir elin sonucu.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ElSonucu {
    pub el_indeksi: usize,
    pub kartlar: Vec<Kart>,
    pub deger: ElDegeri,
    pub bahis: u64,
    pub odeme: u64,
    pub net_kazanc: i64,
    pub sonuc: ElSonucTuru,
    pub bolunmus: bool,
    pub ikiye_katlandi: bool,
}

/// Ödeme aşamasında bir koltuğun toplam el ve sigorta sonucu.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KoltukSonucu {
    pub koltuk: usize,
    /// Koltuğa başlangıçta konulan taban bahis (bölme veya ikiye katlama öncesi).
    pub taban_bahis: u64,
    pub eller: Vec<ElSonucu>,
    pub sigorta_bahsi: u64,
    pub sigorta_odeme: u64,
    pub toplam_bahis: u64,
    pub toplam_odeme: u64,
    pub net_kazanc: i64,
    pub son_fis: u64,
}

/// Tamamlanan son elin krupiye kartları ve koltuk başı sonuç özeti.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SonElOzeti {
    pub krupiye_kartlari: Vec<Kart>,
    pub krupiye_deger: ElDegeri,
    pub sonuclar: Vec<KoltukSonucu>,
}

#[derive(Debug, Clone)]
struct El {
    kartlar: Vec<Kart>,
    bahis: u64,
    bolunmus: bool,
    ikiye_katlandi: bool,
    durum: ElDurumu,
}

#[derive(Debug, Clone)]
struct Koltuk {
    fis: u64,
    bahis: u64,
    eller: Vec<El>,
    sigorta_bahsi: u64,
    sigorta_karari: Option<bool>,
    kalkacak: bool,
}

/// 5 koltuklu Blackjack masası ve tam oyun durumu.
///
/// ### Tam Sayı Fiş Yuvarlama Kuralları
/// - **Sigorta bedeli:** `bahis / 2` (tam sayı bölme, kesir aşağı yuvarlanır; ör. 25 bahiste 12 fiş).
///   Krupiye blackjack yaptığında 2:1 öder (toplam iade `sigorta_bahsi * 3`).
/// - **Blackjack ödemesi:** `(bahis * pay) / payda` (varsayılan `3:2` için `bahis * 3 / 2`, kesir aşağı yuvarlanır;
///   ör. 25 bahiste kâr 37 fiş, toplam iade `25 + 37 = 62` fiş).
#[derive(Debug, Clone)]
pub struct Masa {
    ayarlar: Ayarlar,
    asama: Asama,
    ayakkabi: Ayakkabi,
    yedek_kartlar: Vec<Kart>,
    koltuklar: [Option<Koltuk>; KOLTUK_SAYISI],
    krupiye_kartlari: Vec<Kart>,
    sira: Option<Sira>,
    son_el: Option<SonElOzeti>,
}

impl Masa {
    /// Verilen ayarlar ve rastgele sayı üreteciyle yeni masa oluşturur.
    pub fn yeni<R: Rng + ?Sized>(ayarlar: Ayarlar, rng: &mut R) -> Self {
        let ayarlar = Self::ayarlari_guvenli_yap(ayarlar);
        let ayakkabi = Ayakkabi::yeni(ayarlar.deste, rng);
        let mut yedek_kartlar = desteleri_olustur(ayarlar.deste);
        yedek_kartlar.shuffle(rng);

        Self {
            ayarlar,
            asama: Asama::Bahis,
            ayakkabi,
            yedek_kartlar,
            koltuklar: [None, None, None, None, None],
            krupiye_kartlari: Vec::new(),
            sira: None,
            son_el: None,
        }
    }

    /// Hazır bir `Ayakkabi` ile masa oluşturur (deterministik testler için).
    pub fn yeni_ayakkabiyla(ayarlar: Ayarlar, ayakkabi: Ayakkabi) -> Self {
        let ayarlar = Self::ayarlari_guvenli_yap(ayarlar);
        Self {
            ayarlar,
            asama: Asama::Bahis,
            ayakkabi,
            yedek_kartlar: Vec::new(),
            koltuklar: [None, None, None, None, None],
            krupiye_kartlari: Vec::new(),
            sira: None,
            son_el: None,
        }
    }

    fn ayarlari_guvenli_yap(mut ayarlar: Ayarlar) -> Ayarlar {
        if ayarlar.deste == 0 {
            ayarlar.deste = 1;
        }
        if ayarlar.bj_odeme.1 == 0 {
            ayarlar.bj_odeme.1 = 1;
        }
        if ayarlar.max_bahis < ayarlar.min_bahis {
            ayarlar.max_bahis = ayarlar.min_bahis;
        }
        ayarlar
    }

    /// Masa ayarlarını döndürür.
    pub const fn ayarlar(&self) -> Ayarlar {
        self.ayarlar
    }

    /// Mevcut oyun aşamasını döndürür.
    pub const fn asama(&self) -> Asama {
        self.asama
    }

    /// Sıradaki koltuk ve el bilgisini döndürür (`Sigorta` veya `OyuncuSirasi` dışındayken `None`).
    pub const fn sira(&self) -> Option<Sira> {
        self.sira
    }

    /// Ayakkabıda kalan kart sayısı.
    pub fn kalan_kart_sayisi(&self) -> usize {
        self.ayakkabi.kalan()
    }

    /// Ayakkabının toplam karıştırılma sayısı.
    pub const fn ayakkabi_karistirma_sayisi(&self) -> u64 {
        self.ayakkabi.karistirma_sayisi()
    }

    /// Tamamlanan son elin sonuç özetini döndürür.
    pub fn son_el_sonuclari(&self) -> Option<&SonElOzeti> {
        self.son_el.as_ref()
    }

    /// Belirtilen koltuktaki oyuncunun fiş miktarını döndürür (koltuk boşsa veya ayrıldıysa `None`).
    pub fn koltuk_fisi(&self, koltuk: usize) -> Option<u64> {
        let k = self.koltuklar.get(koltuk)?.as_ref()?;
        if k.kalkacak {
            None
        } else {
            Some(k.fis)
        }
    }

    /// Belirtilen koltuk dolu mu?
    pub fn koltuk_dolu_mu(&self, koltuk: usize) -> bool {
        match self.koltuklar.get(koltuk) {
            Some(Some(k)) => !k.kalkacak,
            _ => false,
        }
    }

    /// Oyuncuyu belirtilen koltuğa başlangıç fişiyle (`ayarlar.baslangic_fis`) oturtur.
    ///
    /// El ortasında oturursa aktif ele katılmaz, bir sonraki bahis aşamasında oynar.
    pub fn otur(&mut self, koltuk: usize) -> Result<(), BjHata> {
        self.otur_fisle(koltuk, self.ayarlar.baslangic_fis)
    }

    /// Oyuncuyu belirtilen koltuğa verilen fiş miktarıyla oturtur.
    ///
    /// El ortasında oturursa aktif ele katılmaz, bir sonraki bahis aşamasında oynar.
    /// El ortasında kalktığı için el bitene kadar dolu tutulan koltukta [`BjHata::KoltukBosaliyor`] döner.
    pub fn otur_fisle(&mut self, koltuk: usize, fis: u64) -> Result<(), BjHata> {
        if koltuk >= KOLTUK_SAYISI {
            return Err(BjHata::GecersizKoltuk(koltuk));
        }
        if let Some(k) = self.koltuklar[koltuk].as_ref() {
            if k.kalkacak {
                return Err(BjHata::KoltukBosaliyor(koltuk));
            }
            return Err(BjHata::KoltukDolu(koltuk));
        }
        self.koltuklar[koltuk] = Some(Koltuk {
            fis,
            bahis: 0,
            eller: Vec::new(),
            sigorta_bahsi: 0,
            sigorta_karari: None,
            kalkacak: false,
        });
        Ok(())
    }

    /// Belirtilen aktif koltuğun fişine ekleme yapar (koltuk boş veya ayrıldıysa `None`).
    pub fn fis_ekle(&mut self, koltuk: usize, miktar: u64) -> Option<u64> {
        let k = self.koltuklar.get_mut(koltuk)?.as_mut()?;
        if k.kalkacak {
            return None;
        }
        k.fis = k.fis.saturating_add(miktar);
        Some(k.fis)
    }

    /// Oyuncuyu belirtilen koltuktan kaldırır.
    ///
    /// Aktif elde oynuyorsa eli otomatik `Dur` sayılır, sigorta aşamasındaysa sigorta almaz,
    /// bahis kazancı/kaybı normal şekilde hesaplandıktan sonra koltuk boşalır.
    pub fn kalk(&mut self, koltuk: usize) -> Result<(), BjHata> {
        if koltuk >= KOLTUK_SAYISI {
            return Err(BjHata::GecersizKoltuk(koltuk));
        }

        let aktif_elde = match self.koltuklar[koltuk].as_ref() {
            None => return Err(BjHata::KoltukBos(koltuk)),
            Some(k) if k.kalkacak => return Err(BjHata::KoltukBos(koltuk)),
            Some(k) => !k.eller.is_empty(),
        };

        if self.asama == Asama::Bahis || !aktif_elde {
            // Bahis aşamasında konulmuş bahis varsa iade edip koltuğu hemen boşalt.
            self.koltuklar[koltuk] = None;
            return Ok(());
        }

        // Aktif elde ayrılma: kalan tüm aktif elleri Dur yap, sigorta bekleniyorsa alma.
        if let Some(k) = self.koltuklar[koltuk].as_mut() {
            k.kalkacak = true;
            for el in &mut k.eller {
                if el.durum == ElDurumu::Aktif {
                    el.durum = ElDurumu::Durdu;
                }
            }
            if self.asama == Asama::Sigorta && k.sigorta_karari.is_none() {
                k.sigorta_karari = Some(false);
            }
        }

        match self.asama {
            Asama::Sigorta => {
                self.sigorta_ilerlet();
            }
            Asama::OyuncuSirasi => {
                self.sirayi_ilerlet();
            }
            _ => {}
        }

        Ok(())
    }

    /// Fişi `min_bahis` altına düşen ve aktif bahsi bulunmayan oyuncunun fişini başlangıç fişine doldurur.
    pub fn yeniden_doldur(&mut self, koltuk: usize) -> Result<u64, BjHata> {
        if koltuk >= KOLTUK_SAYISI {
            return Err(BjHata::GecersizKoltuk(koltuk));
        }
        let k = match self.koltuklar[koltuk].as_mut() {
            Some(k) if !k.kalkacak => k,
            _ => return Err(BjHata::KoltukBos(koltuk)),
        };

        if k.bahis > 0 || !k.eller.is_empty() || k.sigorta_bahsi > 0 {
            return Err(BjHata::AktifBahisVar);
        }
        if k.fis >= self.ayarlar.min_bahis {
            return Err(BjHata::YenidenDolumGereksiz);
        }

        k.fis = self.ayarlar.baslangic_fis;
        Ok(k.fis)
    }

    /// Bahis aşamasında belirtilen koltuk için bahis koyar (veya dağıtım öncesi günceller).
    pub fn bahis_koy(&mut self, koltuk: usize, miktar: u64) -> Result<(), BjHata> {
        if self.asama != Asama::Bahis {
            return Err(BjHata::YanlisAsama {
                beklenen: Asama::Bahis,
                mevcut: self.asama,
            });
        }
        if koltuk >= KOLTUK_SAYISI {
            return Err(BjHata::GecersizKoltuk(koltuk));
        }
        let k = match self.koltuklar[koltuk].as_mut() {
            Some(k) if !k.kalkacak => k,
            _ => return Err(BjHata::KoltukBos(koltuk)),
        };

        if miktar < self.ayarlar.min_bahis || miktar > self.ayarlar.max_bahis {
            return Err(BjHata::GecersizBahis {
                miktar,
                min: self.ayarlar.min_bahis,
                max: self.ayarlar.max_bahis,
            });
        }

        let musait_fis = k.fis.saturating_add(k.bahis);
        if musait_fis < miktar {
            return Err(BjHata::YetersizFis {
                mevcut: musait_fis,
                gereken: miktar,
            });
        }

        k.fis = musait_fis - miktar;
        k.bahis = miktar;
        Ok(())
    }

    /// Bahis koymuş koltuklara ve krupiyeye ilk kartları dağıtır.
    ///
    /// Dağıtım sırası: krupiyenin solundan (koltuk 0) başlayarak herkese 1. kart + krupiye açık kart,
    /// ardından herkese 2. kart + krupiye kapalı kart.
    /// Sonrasında `Sigorta`, `Peek` (krupiye blackjack ise hemen ödeme ve `Bahis`),
    /// `OyuncuSirasi` veya tüm oyuncular blackjack yaptıysa `Krupiye` aşamasına geçer.
    pub fn dagit<R: Rng + ?Sized>(&mut self, rng: &mut R) -> Result<Asama, BjHata> {
        if self.asama != Asama::Bahis {
            return Err(BjHata::YanlisAsama {
                beklenen: Asama::Bahis,
                mevcut: self.asama,
            });
        }

        let mut aktif_koltuklar = Vec::with_capacity(KOLTUK_SAYISI);
        for i in 0..KOLTUK_SAYISI {
            if let Some(k) = self.koltuklar[i].as_ref() {
                if !k.kalkacak && k.bahis > 0 {
                    aktif_koltuklar.push(i);
                }
            }
        }

        if aktif_koltuklar.is_empty() {
            return Err(BjHata::BahisYok);
        }

        self.yedegi_hazirla(rng);

        self.krupiye_kartlari.clear();
        for i in 0..KOLTUK_SAYISI {
            if let Some(k) = self.koltuklar[i].as_mut() {
                k.eller.clear();
                k.sigorta_bahsi = 0;
                k.sigorta_karari = None;
            }
        }

        self.asama = Asama::Dagitim;

        for &i in &aktif_koltuklar {
            if let Some(k) = self.koltuklar[i].as_mut() {
                k.eller.push(El {
                    kartlar: Vec::with_capacity(2),
                    bahis: k.bahis,
                    bolunmus: false,
                    ikiye_katlandi: false,
                    durum: ElDurumu::Aktif,
                });
            }
        }

        // 1. tur kartları: oyuncular + krupiye açık kart.
        for &i in &aktif_koltuklar {
            let kart = self.ayakkabi.cek(rng);
            if let Some(k) = self.koltuklar[i].as_mut() {
                k.eller[0].kartlar.push(kart);
            }
        }
        let acik_kart = self.ayakkabi.cek(rng);
        self.krupiye_kartlari.push(acik_kart);

        // 2. tur kartları: oyuncular + krupiye kapalı kart.
        for &i in &aktif_koltuklar {
            let kart = self.ayakkabi.cek(rng);
            if let Some(k) = self.koltuklar[i].as_mut() {
                k.eller[0].kartlar.push(kart);
            }
        }
        let kapali_kart = self.ayakkabi.cek(rng);
        self.krupiye_kartlari.push(kapali_kart);

        // İlk 2 kartta Blackjack yapan oyuncuları işaretle.
        for &i in &aktif_koltuklar {
            if let Some(k) = self.koltuklar[i].as_mut() {
                if el_degeri(&k.eller[0].kartlar, false).blackjack {
                    k.eller[0].durum = ElDurumu::Blackjack;
                }
            }
        }

        // Krupiyenin açık kartı As ise ve sigorta açıksa Sigorta aşamasına geç.
        if self.ayarlar.sigorta && acik_kart.as_mi() {
            self.asama = Asama::Sigorta;
            self.sira = Some(Sira {
                koltuk: aktif_koltuklar[0],
                el_indeksi: 0,
            });
            return Ok(self.asama);
        }

        // Peek kontrolü (açık kart As veya 10 değerli).
        if self.ayarlar.peek
            && (acik_kart.as_mi() || acik_kart.on_degerli_mi())
            && el_degeri(&self.krupiye_kartlari, false).blackjack
        {
            self.odeme_yap();
            self.el_sonu_karistir_rng(rng);
            return Ok(self.asama);
        }

        self.oyuncu_sirasina_gec();
        Ok(self.asama)
    }

    /// Sigorta aşamasında bir oyuncunun sigorta kararını işler.
    ///
    /// Sigorta bedeli tam sayı olarak `bahis / 2` (aşağı yuvarlama) şeklinde alınır.
    /// Tüm aktif oyuncular karar verince peek yapılır; krupiye blackjack ise el hemen biter
    /// ve sigorta 2:1 öder.
    pub fn sigorta(&mut self, koltuk: usize, al: bool) -> Result<Asama, BjHata> {
        if self.asama != Asama::Sigorta {
            return Err(BjHata::YanlisAsama {
                beklenen: Asama::Sigorta,
                mevcut: self.asama,
            });
        }
        if koltuk >= KOLTUK_SAYISI {
            return Err(BjHata::GecersizKoltuk(koltuk));
        }

        let k = match self.koltuklar[koltuk].as_mut() {
            Some(k) if !k.kalkacak => k,
            _ => return Err(BjHata::KoltukBos(koltuk)),
        };

        if k.eller.is_empty() {
            return Err(BjHata::ElAktifDegil(koltuk));
        }
        if k.sigorta_karari.is_some() {
            return Err(BjHata::SigortaZatenKararVerildi(koltuk));
        }

        if al {
            let bedel = k.bahis / 2;
            if bedel == 0 {
                return Err(BjHata::SigortaYok);
            }
            if k.fis < bedel {
                return Err(BjHata::YetersizFis {
                    mevcut: k.fis,
                    gereken: bedel,
                });
            }
            k.fis -= bedel;
            k.sigorta_bahsi = bedel;
            k.sigorta_karari = Some(true);
        } else {
            k.sigorta_karari = Some(false);
        }

        self.sigorta_ilerlet();
        Ok(self.asama)
    }

    /// Sıradaki oyuncunun mevcut elinde hamle yapar.
    pub fn hamle(&mut self, koltuk: usize, hamle: Hamle) -> Result<HamleSonucu, BjHata> {
        if self.asama != Asama::OyuncuSirasi {
            return Err(BjHata::YanlisAsama {
                beklenen: Asama::OyuncuSirasi,
                mevcut: self.asama,
            });
        }
        if koltuk >= KOLTUK_SAYISI {
            return Err(BjHata::GecersizKoltuk(koltuk));
        }

        let el_indeksi = match self.sira {
            Some(Sira {
                koltuk: sira_koltuk,
                el_indeksi,
            }) if sira_koltuk == koltuk => el_indeksi,
            _ => {
                return Err(BjHata::SiraSendeDegil {
                    sira: self.sira,
                    istenen: koltuk,
                })
            }
        };

        match hamle {
            Hamle::KartCek => {
                let kart = self.kart_cek_ic();
                let (deger, durum) = {
                    let k = match self.koltuklar[koltuk].as_mut() {
                        Some(k) => k,
                        None => return Err(BjHata::KoltukBos(koltuk)),
                    };
                    let el = &mut k.eller[el_indeksi];
                    el.kartlar.push(kart);
                    let deger = el_degeri(&el.kartlar, el.bolunmus);
                    if deger.patladi {
                        el.durum = ElDurumu::Patladi;
                    } else if deger.toplam == 21 {
                        el.durum = ElDurumu::Durdu;
                    }
                    (deger, el.durum)
                };

                if durum != ElDurumu::Aktif {
                    self.sirayi_ilerlet();
                }

                Ok(HamleSonucu {
                    koltuk,
                    el_indeksi,
                    hamle,
                    cekilen_kartlar: vec![kart],
                    el_degeri: deger,
                    el_durumu: durum,
                    sonraki_sira: self.sira,
                    asama: self.asama,
                })
            }

            Hamle::Dur => {
                let deger = {
                    let k = match self.koltuklar[koltuk].as_mut() {
                        Some(k) => k,
                        None => return Err(BjHata::KoltukBos(koltuk)),
                    };
                    let el = &mut k.eller[el_indeksi];
                    el.durum = ElDurumu::Durdu;
                    el_degeri(&el.kartlar, el.bolunmus)
                };

                self.sirayi_ilerlet();

                Ok(HamleSonucu {
                    koltuk,
                    el_indeksi,
                    hamle,
                    cekilen_kartlar: Vec::new(),
                    el_degeri: deger,
                    el_durumu: ElDurumu::Durdu,
                    sonraki_sira: self.sira,
                    asama: self.asama,
                })
            }

            Hamle::IkiyeKatla => {
                let (kart_sayisi, bolunmus, el_bahis, fis) = {
                    let k = match self.koltuklar[koltuk].as_ref() {
                        Some(k) => k,
                        None => return Err(BjHata::KoltukBos(koltuk)),
                    };
                    let el = &k.eller[el_indeksi];
                    (el.kartlar.len(), el.bolunmus, el.bahis, k.fis)
                };

                if kart_sayisi != 2 || (bolunmus && !self.ayarlar.das) {
                    return Err(BjHata::IkiyeKatlamaYok);
                }
                if fis < el_bahis {
                    return Err(BjHata::YetersizFis {
                        mevcut: fis,
                        gereken: el_bahis,
                    });
                }

                let kart = self.kart_cek_ic();
                let (deger, durum) = {
                    let k = match self.koltuklar[koltuk].as_mut() {
                        Some(k) => k,
                        None => return Err(BjHata::KoltukBos(koltuk)),
                    };
                    k.fis -= el_bahis;
                    let el = &mut k.eller[el_indeksi];
                    el.bahis += el_bahis;
                    el.ikiye_katlandi = true;
                    el.kartlar.push(kart);
                    let deger = el_degeri(&el.kartlar, el.bolunmus);
                    el.durum = if deger.patladi {
                        ElDurumu::Patladi
                    } else {
                        ElDurumu::Durdu
                    };
                    (deger, el.durum)
                };

                self.sirayi_ilerlet();

                Ok(HamleSonucu {
                    koltuk,
                    el_indeksi,
                    hamle,
                    cekilen_kartlar: vec![kart],
                    el_degeri: deger,
                    el_durumu: durum,
                    sonraki_sira: self.sira,
                    asama: self.asama,
                })
            }

            Hamle::Bol => {
                let (el_sayisi, kart_a, kart_b, el_bahis, fis) = {
                    let k = match self.koltuklar[koltuk].as_ref() {
                        Some(k) => k,
                        None => return Err(BjHata::KoltukBos(koltuk)),
                    };
                    let el = &k.eller[el_indeksi];
                    if el.kartlar.len() != 2 {
                        return Err(BjHata::BolmeYok);
                    }
                    (
                        k.eller.len(),
                        el.kartlar[0],
                        el.kartlar[1],
                        el.bahis,
                        k.fis,
                    )
                };

                let azami_el = 1usize + (self.ayarlar.bolme_sayisi as usize);
                if el_sayisi >= azami_el || kart_a.rutbe != kart_b.rutbe {
                    return Err(BjHata::BolmeYok);
                }
                if fis < el_bahis {
                    return Err(BjHata::YetersizFis {
                        mevcut: fis,
                        gereken: el_bahis,
                    });
                }

                let yeni_a = self.kart_cek_ic();
                let yeni_b = self.kart_cek_ic();
                let as_bolme = kart_a.rutbe == Rutbe::As && self.ayarlar.bolunmus_as_tek_kart;

                let kartlar_a = vec![kart_a, yeni_a];
                let kartlar_b = vec![kart_b, yeni_b];
                let deger_a = el_degeri(&kartlar_a, true);
                let deger_b = el_degeri(&kartlar_b, true);

                let durum_a = if as_bolme || deger_a.toplam == 21 {
                    ElDurumu::Durdu
                } else {
                    ElDurumu::Aktif
                };
                let durum_b = if as_bolme || deger_b.toplam == 21 {
                    ElDurumu::Durdu
                } else {
                    ElDurumu::Aktif
                };

                {
                    let k = match self.koltuklar[koltuk].as_mut() {
                        Some(k) => k,
                        None => return Err(BjHata::KoltukBos(koltuk)),
                    };
                    k.fis -= el_bahis;
                    k.eller[el_indeksi] = El {
                        kartlar: kartlar_a,
                        bahis: el_bahis,
                        bolunmus: true,
                        ikiye_katlandi: false,
                        durum: durum_a,
                    };
                    k.eller.insert(
                        el_indeksi + 1,
                        El {
                            kartlar: kartlar_b,
                            bahis: el_bahis,
                            bolunmus: true,
                            ikiye_katlandi: false,
                            durum: durum_b,
                        },
                    );
                }

                self.sirayi_ilerlet();

                Ok(HamleSonucu {
                    koltuk,
                    el_indeksi,
                    hamle,
                    cekilen_kartlar: vec![yeni_a, yeni_b],
                    el_degeri: deger_a,
                    el_durumu: durum_a,
                    sonraki_sira: self.sira,
                    asama: self.asama,
                })
            }
        }
    }

    /// Zaman aşımı uygular: sıradaki elde `Dur`, sigorta aşamasında sigorta almaz (`false`).
    pub fn zaman_asimi(&mut self) -> Result<Asama, BjHata> {
        match self.asama {
            Asama::Sigorta => {
                let koltuk = match self.sira {
                    Some(Sira { koltuk, .. }) => koltuk,
                    None => {
                        return Err(BjHata::YanlisAsama {
                            beklenen: Asama::Sigorta,
                            mevcut: self.asama,
                        })
                    }
                };
                self.sigorta(koltuk, false)
            }
            Asama::OyuncuSirasi => {
                let koltuk = match self.sira {
                    Some(Sira { koltuk, .. }) => koltuk,
                    None => {
                        return Err(BjHata::YanlisAsama {
                            beklenen: Asama::OyuncuSirasi,
                            mevcut: self.asama,
                        })
                    }
                };
                let sonuc = self.hamle(koltuk, Hamle::Dur)?;
                Ok(sonuc.asama)
            }
            _ => Err(BjHata::YanlisAsama {
                beklenen: Asama::OyuncuSirasi,
                mevcut: self.asama,
            }),
        }
    }

    /// Krupiyenin otomatik oyununu çalıştırır, ödemeleri yapar, gerekirse kesme kartı sonrası
    /// ayakkabıyı yeniden karıştırır ve yeni el için `Asama::Bahis` aşamasına döner.
    pub fn krupiye_oyna<R: Rng + ?Sized>(&mut self, rng: &mut R) -> Result<SonElOzeti, BjHata> {
        if self.asama != Asama::Krupiye {
            return Err(BjHata::YanlisAsama {
                beklenen: Asama::Krupiye,
                mevcut: self.asama,
            });
        }

        self.yedegi_hazirla(rng);

        // Tüm oyuncu elleri patladıysa veya hepsi blackjack ise krupiye ek kart çekmez.
        let krupiye_cekmeli = self.koltuklar.iter().flatten().any(|k| {
            k.eller
                .iter()
                .any(|el| el.durum != ElDurumu::Patladi && el.durum != ElDurumu::Blackjack)
        });

        if krupiye_cekmeli {
            loop {
                let deger = el_degeri(&self.krupiye_kartlari, false);
                let cekmeli = if self.ayarlar.s17 {
                    deger.toplam < 17
                } else {
                    deger.toplam < 17 || (deger.toplam == 17 && deger.yumusak)
                };
                if !cekmeli {
                    break;
                }
                let kart = self.ayakkabi.cek(rng);
                self.krupiye_kartlari.push(kart);
            }
        }

        let ozet = self.odeme_yap();
        self.el_sonu_karistir_rng(rng);
        Ok(ozet)
    }

    /// Verilen koltuğun şu an yasal olarak yapabileceği hamleleri döndürür.
    pub fn izinli_hamleler(&self, koltuk: usize) -> Vec<Hamle> {
        if self.asama != Asama::OyuncuSirasi {
            return Vec::new();
        }
        let el_indeksi = match self.sira {
            Some(Sira {
                koltuk: sira_koltuk,
                el_indeksi,
            }) if sira_koltuk == koltuk => el_indeksi,
            _ => return Vec::new(),
        };
        let k = match self.koltuklar.get(koltuk).and_then(|s| s.as_ref()) {
            Some(k) => k,
            None => return Vec::new(),
        };
        let el = match k.eller.get(el_indeksi) {
            Some(el) if el.durum == ElDurumu::Aktif => el,
            _ => return Vec::new(),
        };

        let mut hamleler = vec![Hamle::KartCek, Hamle::Dur];

        if el.kartlar.len() == 2 && (!el.bolunmus || self.ayarlar.das) && k.fis >= el.bahis {
            hamleler.push(Hamle::IkiyeKatla);
        }

        let azami_el = 1usize + (self.ayarlar.bolme_sayisi as usize);
        if el.kartlar.len() == 2
            && k.eller.len() < azami_el
            && el.kartlar[0].rutbe == el.kartlar[1].rutbe
            && k.fis >= el.bahis
        {
            hamleler.push(Hamle::Bol);
        }

        hamleler
    }

    /// İstemciye gönderilecek gizli bilgi sızdırmayan görünümü üretir.
    ///
    /// Krupiyenin kapalı kartı `Asama::Krupiye` aşamasına kadar `None` (`null`) olarak döner.
    pub fn gorunum(&self, izleyen: Option<usize>) -> Gorunum {
        let kapali_acik = matches!(self.asama, Asama::Krupiye | Asama::Odeme);
        let acik_kart = self.krupiye_kartlari.first().copied();
        let kapali_kart_var = self.krupiye_kartlari.len() >= 2;
        let kapali_kart = if kapali_acik {
            self.krupiye_kartlari.get(1).copied()
        } else {
            None
        };
        let ek_kartlar = if kapali_acik && self.krupiye_kartlari.len() > 2 {
            self.krupiye_kartlari[2..].to_vec()
        } else {
            Vec::new()
        };
        let gorunen_deger = if kapali_acik {
            el_degeri(&self.krupiye_kartlari, false)
        } else if let Some(acik) = acik_kart {
            el_degeri(&[acik], false)
        } else {
            el_degeri(&[], false)
        };

        let krupiye = KrupiyeGorunumu {
            acik_kart,
            kapali_kart,
            kapali_kart_var,
            ek_kartlar,
            gorunen_deger,
        };

        let koltuklar = [
            self.koltuk_gorunumu(0),
            self.koltuk_gorunumu(1),
            self.koltuk_gorunumu(2),
            self.koltuk_gorunumu(3),
            self.koltuk_gorunumu(4),
        ];

        let izinli_hamleler = match izleyen {
            Some(k) => self.izinli_hamleler(k),
            None => Vec::new(),
        };

        Gorunum {
            izleyen,
            asama: self.asama,
            ayarlar: self.ayarlar,
            sira: self.sira,
            krupiye,
            koltuklar,
            kalan_kart_sayisi: self.ayakkabi.kalan(),
            toplam_kart_sayisi: self.ayakkabi.toplam(),
            izinli_hamleler,
            son_el: self.son_el.clone(),
        }
    }

    fn koltuk_gorunumu(&self, koltuk: usize) -> Option<KoltukGorunumu> {
        let k = self.koltuklar[koltuk].as_ref()?;
        let eller = k
            .eller
            .iter()
            .map(|el| ElGorunumu {
                kartlar: el.kartlar.clone(),
                deger: el_degeri(&el.kartlar, el.bolunmus),
                bahis: el.bahis,
                bolunmus: el.bolunmus,
                ikiye_katlandi: el.ikiye_katlandi,
                durum: el.durum,
            })
            .collect();

        Some(KoltukGorunumu {
            koltuk,
            fis: k.fis,
            bahis: k.bahis,
            eller,
            sigorta_bahsi: k.sigorta_bahsi,
            sigorta_karari: k.sigorta_karari,
            ayrildi: k.kalkacak,
        })
    }

    fn yedegi_hazirla<R: Rng + ?Sized>(&mut self, rng: &mut R) {
        if self.yedek_kartlar.is_empty() {
            let mut taze = desteleri_olustur(self.ayarlar.deste);
            taze.shuffle(rng);
            self.yedek_kartlar = taze;
        }
    }

    fn kart_cek_ic(&mut self) -> Kart {
        if let Some(kart) = self.ayakkabi.cek_mevcut() {
            return kart;
        }
        // El ortasında ayakkabı bittiyse önceden karıştırılmış yedek ayakkabı ile devam et.
        let taze = if !self.yedek_kartlar.is_empty() {
            std::mem::take(&mut self.yedek_kartlar)
        } else {
            desteleri_olustur(self.ayarlar.deste)
        };
        self.ayakkabi.hazir_kartlarla_yenile(taze);
        self.ayakkabi
            .cek_mevcut()
            .unwrap_or(Kart::yeni(crate::kart::Renk::Maca, Rutbe::As))
    }

    fn el_sonu_karistir_rng<R: Rng + ?Sized>(&mut self, rng: &mut R) {
        if self.ayakkabi.kesme_asildi_mi() {
            self.ayakkabi.karistir(rng);
        }
        self.yedegi_hazirla(rng);
    }

    fn el_sonu_karistir_yedek(&mut self) {
        if self.ayakkabi.kesme_asildi_mi() && !self.yedek_kartlar.is_empty() {
            let taze = std::mem::take(&mut self.yedek_kartlar);
            self.ayakkabi.hazir_kartlarla_yenile(taze);
        }
    }

    fn sigorta_ilerlet(&mut self) {
        for i in 0..KOLTUK_SAYISI {
            if let Some(k) = self.koltuklar[i].as_ref() {
                if !k.eller.is_empty() && k.sigorta_karari.is_none() {
                    self.sira = Some(Sira {
                        koltuk: i,
                        el_indeksi: 0,
                    });
                    return;
                }
            }
        }

        // Tüm aktif oyuncular sigorta kararını verdi; peek kontrolü yap.
        if self.ayarlar.peek && el_degeri(&self.krupiye_kartlari, false).blackjack {
            self.odeme_yap();
            self.el_sonu_karistir_yedek();
            return;
        }

        self.oyuncu_sirasina_gec();
    }

    fn oyuncu_sirasina_gec(&mut self) {
        self.asama = Asama::OyuncuSirasi;
        self.sirayi_ilerlet();
    }

    fn sirayi_ilerlet(&mut self) {
        for i in 0..KOLTUK_SAYISI {
            if let Some(k) = self.koltuklar[i].as_ref() {
                for (el_indeksi, el) in k.eller.iter().enumerate() {
                    if el.durum == ElDurumu::Aktif {
                        self.sira = Some(Sira {
                            koltuk: i,
                            el_indeksi,
                        });
                        return;
                    }
                }
            }
        }
        self.sira = None;
        self.asama = Asama::Krupiye;
    }

    fn odeme_yap(&mut self) -> SonElOzeti {
        self.asama = Asama::Odeme;
        let k_deger = el_degeri(&self.krupiye_kartlari, false);
        let bj_pay = self.ayarlar.bj_odeme.0 as u128;
        let bj_payda = self.ayarlar.bj_odeme.1 as u128;

        let mut sonuclar = Vec::new();

        for i in 0..KOLTUK_SAYISI {
            let mut kaldir = false;
            if let Some(k) = self.koltuklar[i].as_mut() {
                if !k.eller.is_empty() {
                    let mut el_sonuclari = Vec::with_capacity(k.eller.len());
                    let mut toplam_el_bahsi: u64 = 0;
                    let mut toplam_el_odeme: u64 = 0;

                    for (el_indeksi, el) in k.eller.iter().enumerate() {
                        let o_deger = el_degeri(&el.kartlar, el.bolunmus);
                        let (sonuc, odeme) = if o_deger.patladi {
                            (ElSonucTuru::Patladi, 0)
                        } else if o_deger.blackjack && k_deger.blackjack {
                            (ElSonucTuru::Berabere, el.bahis)
                        } else if o_deger.blackjack {
                            let kazanc = ((el.bahis as u128) * bj_pay / bj_payda) as u64;
                            (ElSonucTuru::Blackjack, el.bahis.saturating_add(kazanc))
                        } else if k_deger.blackjack {
                            (ElSonucTuru::Kaybetti, 0)
                        } else if k_deger.patladi || o_deger.toplam > k_deger.toplam {
                            (ElSonucTuru::Kazandi, el.bahis.saturating_mul(2))
                        } else if o_deger.toplam == k_deger.toplam {
                            (ElSonucTuru::Berabere, el.bahis)
                        } else {
                            (ElSonucTuru::Kaybetti, 0)
                        };

                        let net_kazanc = (odeme as i64) - (el.bahis as i64);
                        toplam_el_bahsi = toplam_el_bahsi.saturating_add(el.bahis);
                        toplam_el_odeme = toplam_el_odeme.saturating_add(odeme);

                        el_sonuclari.push(ElSonucu {
                            el_indeksi,
                            kartlar: el.kartlar.clone(),
                            deger: o_deger,
                            bahis: el.bahis,
                            odeme,
                            net_kazanc,
                            sonuc,
                            bolunmus: el.bolunmus,
                            ikiye_katlandi: el.ikiye_katlandi,
                        });
                    }

                    let sigorta_bahsi = k.sigorta_bahsi;
                    let sigorta_odeme = if sigorta_bahsi > 0 && k_deger.blackjack {
                        sigorta_bahsi.saturating_mul(3)
                    } else {
                        0
                    };

                    let toplam_bahis = toplam_el_bahsi.saturating_add(sigorta_bahsi);
                    let toplam_odeme = toplam_el_odeme.saturating_add(sigorta_odeme);
                    let net_kazanc = (toplam_odeme as i64) - (toplam_bahis as i64);

                    k.fis = k.fis.saturating_add(toplam_odeme);
                    let son_fis = k.fis;

                    sonuclar.push(KoltukSonucu {
                        koltuk: i,
                        taban_bahis: k.bahis,
                        eller: el_sonuclari,
                        sigorta_bahsi,
                        sigorta_odeme,
                        toplam_bahis,
                        toplam_odeme,
                        net_kazanc,
                        son_fis,
                    });

                    k.bahis = 0;
                    k.eller.clear();
                    k.sigorta_bahsi = 0;
                    k.sigorta_karari = None;
                }

                if k.kalkacak {
                    kaldir = true;
                }
            }

            if kaldir {
                self.koltuklar[i] = None;
            }
        }

        let ozet = SonElOzeti {
            krupiye_kartlari: self.krupiye_kartlari.clone(),
            krupiye_deger: k_deger,
            sonuclar,
        };

        self.krupiye_kartlari.clear();
        self.sira = None;
        self.asama = Asama::Bahis;
        self.son_el = Some(ozet.clone());
        ozet
    }
}
