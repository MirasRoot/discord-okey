//! Blackjack kart, deste, ayakkabı ve el değeri hesaplama modelleri.

use rand::seq::SliceRandom;
use rand::Rng;
use serde::{Deserialize, Serialize};

/// Tek bir standart iskambil destesindeki kart sayısı.
pub const DESTE_KART_SAYISI: usize = 52;

/// Varsayılan ayakkabı kesme kartı penetrasyon yüzdesi (%75).
pub const VARSAYILAN_PENETRASYON_YUZDE: u8 = 75;

/// İskambil kartı renkleri (4 renk).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum Renk {
    Maca,
    Kupa,
    Karo,
    Sinek,
}

impl Renk {
    /// Dört rengin sabit sıralı listesi.
    pub const HEPSI: [Renk; 4] = [Renk::Maca, Renk::Kupa, Renk::Karo, Renk::Sinek];
}

/// İskambil kartı rütbeleri (As, 2..10, Vale, Kız, Papaz).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum Rutbe {
    As,
    Iki,
    Uc,
    Dort,
    Bes,
    Alti,
    Yedi,
    Sekiz,
    Dokuz,
    On,
    Vale,
    Kiz,
    Papaz,
}

impl Rutbe {
    /// On üç rütbenin sabit sıralı listesi.
    pub const HEPSI: [Rutbe; 13] = [
        Rutbe::As,
        Rutbe::Iki,
        Rutbe::Uc,
        Rutbe::Dort,
        Rutbe::Bes,
        Rutbe::Alti,
        Rutbe::Yedi,
        Rutbe::Sekiz,
        Rutbe::Dokuz,
        Rutbe::On,
        Rutbe::Vale,
        Rutbe::Kiz,
        Rutbe::Papaz,
    ];

    /// Kartın Blackjack temel değeri (2-9 yüz değeri, 10/J/Q/K -> 10, As -> 11).
    ///
    /// El toplamı hesabında As patlamayı önlemek için gerektiğinde 1'e düşürülür.
    pub const fn deger(self) -> u8 {
        match self {
            Rutbe::As => 11,
            Rutbe::Iki => 2,
            Rutbe::Uc => 3,
            Rutbe::Dort => 4,
            Rutbe::Bes => 5,
            Rutbe::Alti => 6,
            Rutbe::Yedi => 7,
            Rutbe::Sekiz => 8,
            Rutbe::Dokuz => 9,
            Rutbe::On | Rutbe::Vale | Rutbe::Kiz | Rutbe::Papaz => 10,
        }
    }

    /// Rütbe As mı?
    pub const fn as_mi(self) -> bool {
        matches!(self, Rutbe::As)
    }

    /// Rütbe 10 değerli (10, J, Q, K) mi?
    pub const fn on_degerli_mi(self) -> bool {
        matches!(self, Rutbe::On | Rutbe::Vale | Rutbe::Kiz | Rutbe::Papaz)
    }
}

/// Bir iskambil kartı (renk × rütbe).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct Kart {
    pub renk: Renk,
    pub rutbe: Rutbe,
}

impl Kart {
    /// Yeni kart oluşturur.
    pub const fn yeni(renk: Renk, rutbe: Rutbe) -> Self {
        Self { renk, rutbe }
    }

    /// Kartın temel Blackjack değeri (As = 11, 10/J/Q/K = 10, 2..9 = yüz değeri).
    pub const fn deger(self) -> u8 {
        self.rutbe.deger()
    }

    /// Kart As mı?
    pub const fn as_mi(self) -> bool {
        self.rutbe.as_mi()
    }

    /// Kart 10 değerli (10, J, Q, K) mi?
    pub const fn on_degerli_mi(self) -> bool {
        self.rutbe.on_degerli_mi()
    }
}

/// Değerlendirilmiş bir elin toplamı ve nitelikleri.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ElDegeri {
    /// En iyi (patlatmayan en yüksek) el toplamı.
    pub toplam: u8,
    /// En az bir As 11 olarak sayılıyorsa `true` (yumuşak el).
    pub yumusak: bool,
    /// Yalnızca ilk iki kartla 21 ve bölünmemiş elde `true`.
    pub blackjack: bool,
    /// Toplam 21'i aştıysa `true`.
    pub patladi: bool,
}

/// Verilen kartların Blackjack el değerini hesaplar.
///
/// Birden çok As doğru şekilde değerlendirilir: her As başlangıçta 11 sayılır ve
/// toplam 21'i aştığı sürece As'lar tek tek 1'e indirilir.
/// `bolunmus` ise 2 kartlı 21 blackjack sayılmaz (düz 21 sayılır).
pub fn el_degeri(kartlar: &[Kart], bolunmus: bool) -> ElDegeri {
    let mut toplam: u16 = 0;
    let mut yumusak_as: u16 = 0;

    for kart in kartlar {
        if kart.as_mi() {
            toplam += 11;
            yumusak_as += 1;
        } else {
            toplam += kart.deger() as u16;
        }
    }

    while toplam > 21 && yumusak_as > 0 {
        toplam -= 10;
        yumusak_as -= 1;
    }

    let toplam_u8 = if toplam > u8::MAX as u16 {
        u8::MAX
    } else {
        toplam as u8
    };
    let yumusak = yumusak_as > 0;
    let patladi = toplam > 21;
    let blackjack = !bolunmus && kartlar.len() == 2 && toplam == 21;

    ElDegeri {
        toplam: toplam_u8,
        yumusak,
        blackjack,
        patladi,
    }
}

/// Verilen deste sayısında sıralı tam kart listesi üretir (`deste_sayisi * 52`).
pub fn desteleri_olustur(deste_sayisi: u8) -> Vec<Kart> {
    let deste = (deste_sayisi as usize).max(1);
    let mut kartlar = Vec::with_capacity(deste * DESTE_KART_SAYISI);
    for _ in 0..deste {
        for &renk in &Renk::HEPSI {
            for &rutbe in &Rutbe::HEPSI {
                kartlar.push(Kart::yeni(renk, rutbe));
            }
        }
    }
    kartlar
}

/// Çoklu desteli Blackjack ayakkabısı (varsayılan 6 deste = 312 kart, %75 penetrasyon).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ayakkabi {
    deste_sayisi: u8,
    penetrasyon_yuzde: u8,
    toplam_kart: usize,
    dagitilan: usize,
    karistirma_sayisi: u64,
    kartlar: Vec<Kart>,
}

impl Ayakkabi {
    /// Varsayılan %75 kesme kartı penetrasyonu ile yeni ve karıştırılmış ayakkabı oluşturur.
    pub fn yeni<R: Rng + ?Sized>(deste_sayisi: u8, rng: &mut R) -> Self {
        Self::yeni_penetrasyonlu(deste_sayisi, VARSAYILAN_PENETRASYON_YUZDE, rng)
    }

    /// Özel penetrasyon yüzdesiyle (1..=100) yeni ve karıştırılmış ayakkabı oluşturur.
    pub fn yeni_penetrasyonlu<R: Rng + ?Sized>(
        deste_sayisi: u8,
        penetrasyon_yuzde: u8,
        rng: &mut R,
    ) -> Self {
        let deste = deste_sayisi.max(1);
        let pen = penetrasyon_yuzde.clamp(1, 100);
        let toplam_kart = (deste as usize) * DESTE_KART_SAYISI;
        let mut ayakkabi = Self {
            deste_sayisi: deste,
            penetrasyon_yuzde: pen,
            toplam_kart,
            dagitilan: 0,
            karistirma_sayisi: 0,
            kartlar: Vec::new(),
        };
        ayakkabi.karistir(rng);
        ayakkabi
    }

    /// Belirli bir kart dizilimiyle deterministik ayakkabı oluşturur (testler için).
    ///
    /// `kartlar[0]` ilk çekilen kart, `kartlar[1]` ikinci çekilen kart olacak şekilde dizilir.
    pub fn kartlarla(mut kartlar: Vec<Kart>, deste_sayisi: u8) -> Self {
        let deste = deste_sayisi.max(1);
        let toplam_kart = (deste as usize) * DESTE_KART_SAYISI;
        kartlar.reverse();
        Self {
            deste_sayisi: deste,
            penetrasyon_yuzde: VARSAYILAN_PENETRASYON_YUZDE,
            toplam_kart,
            dagitilan: 0,
            karistirma_sayisi: 0,
            kartlar,
        }
    }

    /// Ayakkabıyı baştan oluşturur ve Fisher–Yates (`SliceRandom::shuffle`) ile karıştırır.
    pub fn karistir<R: Rng + ?Sized>(&mut self, rng: &mut R) {
        let mut kartlar = desteleri_olustur(self.deste_sayisi);
        kartlar.shuffle(rng);
        self.toplam_kart = kartlar.len();
        self.kartlar = kartlar;
        self.dagitilan = 0;
        self.karistirma_sayisi += 1;
    }

    /// Önceden karıştırılmış kart listesini ayakkabıya yükler (iç kullanım).
    pub(crate) fn hazir_kartlarla_yenile(&mut self, kartlar: Vec<Kart>) {
        self.toplam_kart = kartlar.len().max(1);
        self.kartlar = kartlar;
        self.dagitilan = 0;
        self.karistirma_sayisi += 1;
    }

    /// Ayakkabıdan bir kart çeker; ayakkabı bittiyse yeni ayakkabıyı karıştırarak devam eder.
    pub fn cek<R: Rng + ?Sized>(&mut self, rng: &mut R) -> Kart {
        if self.kartlar.is_empty() {
            self.karistir(rng);
        }
        // `karistir` en az 52 kart oluşturduğu için `pop` her zaman `Some` döner.
        match self.kartlar.pop() {
            Some(kart) => {
                self.dagitilan += 1;
                kart
            }
            None => {
                // Savunmacı geri dönüş; pratikte erişilemez.
                let mut taze = desteleri_olustur(self.deste_sayisi);
                taze.shuffle(rng);
                self.toplam_kart = taze.len();
                let kart = taze.pop().unwrap_or(Kart::yeni(Renk::Maca, Rutbe::As));
                self.kartlar = taze;
                self.dagitilan = 1;
                self.karistirma_sayisi += 1;
                kart
            }
        }
    }

    /// Mevcut ayakkabıdan karıştırmadan bir kart çekmeyi dener; boşsa `None` döner.
    pub fn cek_mevcut(&mut self) -> Option<Kart> {
        let kart = self.kartlar.pop()?;
        self.dagitilan += 1;
        Some(kart)
    }

    /// Ayakkabıdaki deste sayısı.
    pub const fn deste_sayisi(&self) -> u8 {
        self.deste_sayisi
    }

    /// Kesme kartı penetrasyon yüzdesi.
    pub const fn penetrasyon_yuzde(&self) -> u8 {
        self.penetrasyon_yuzde
    }

    /// Ayakkabıda kalan kart sayısı.
    pub fn kalan(&self) -> usize {
        self.kartlar.len()
    }

    /// Ayakkabının toplam kart kapasitesi.
    pub const fn toplam(&self) -> usize {
        self.toplam_kart
    }

    /// Son karıştırmadan bu yana dağıtılan kart sayısı.
    pub const fn dagitilan(&self) -> usize {
        self.dagitilan
    }

    /// Kesme kartı eşiği aşıldıysa `true` döner (el bitiminde yeniden karıştırma gerekir).
    pub const fn kesme_asildi_mi(&self) -> bool {
        self.dagitilan * 100 >= self.toplam_kart * (self.penetrasyon_yuzde as usize)
    }

    /// Ayakkabının toplam kaç kez karıştırıldığı.
    pub const fn karistirma_sayisi(&self) -> u64 {
        self.karistirma_sayisi
    }
}
