//! 101 Okey el puanlama (GDD 6.8) ve çoklu el `Oyun` yönetimi.

use std::cmp::Ordering;

use rand::Rng;
use serde::{Deserialize, Serialize};

use crate::hata::KuralHatasi;
use crate::oyun::{
    sagdaki, takim_arkadasi, AcilisTuru, Bitis, BitisTuru, Ceza, El, ElDurumu, Hamle, Olay,
    OYUNCU_SAYISI,
};
use crate::tas::{FizikselTas, TasDegeri};

/// Varsayılan oyun uzunluğu (el sayısı).
pub const VARSAYILAN_EL_SAYISI: usize = 5;

/// `Oyun::yeni` tarafından kabul edilen standart oyun uzunlukları (el sayıları).
pub const GECERLI_EL_SAYILARI: [usize; 5] = [3, 5, 7, 9, 11];

/// Bir oyuncunun elinde kalan taşların yüz değerleri toplamını hesaplar.
///
/// Eldeki her gerçek okey 101, sahte okey ise okey taşının kendi sayısı olarak sayılır.
pub fn el_kalan_puani(el_taslari: &[FizikselTas], okey: TasDegeri) -> i32 {
    el_taslari.iter().map(|ft| ft.tas.elde_puani(okey)).sum()
}

/// Bir oyuncunun elindeki gerçek okey (joker) sayısını döndürür (sahte okey sayılmaz).
fn eldeki_gercek_okey_sayisi(el_taslari: &[FizikselTas], okey: TasDegeri) -> i32 {
    el_taslari
        .iter()
        .filter(|ft| ft.tas.okey_mi(okey))
        .count() as i32
}

/// Cezalar hariç salt el bitiş puanlarını hesaplar (GDD 6.8).
pub fn el_ham_puanlari(el: &El) -> [i32; OYUNCU_SAYISI] {
    let mut puanlar = [0i32; OYUNCU_SAYISI];
    let okey = el.okey();

    match el.durum() {
        ElDurumu::DevamEdiyor | ElDurumu::Bitti(Bitis::DortCiftIptal) => puanlar,
        ElDurumu::Bitti(Bitis::DesteBitti) => {
            for o in 0..OYUNCU_SAYISI {
                let el_taslari = &el.eller()[o];
                puanlar[o] = match el.acilislar()[o] {
                    AcilisTuru::Acilmadi => {
                        202 + eldeki_gercek_okey_sayisi(el_taslari, okey) * 101
                    }
                    AcilisTuru::SeriVeyaPer => el_kalan_puani(el_taslari, okey),
                    AcilisTuru::Cift => el_kalan_puani(el_taslari, okey) * 2,
                };
            }
            puanlar
        }
        ElDurumu::Bitti(Bitis::OyuncuBitti { kazanan, tur }) => {
            let es = if el.takimli() {
                Some(takim_arkadasi(kazanan))
            } else {
                None
            };
            for o in 0..OYUNCU_SAYISI {
                if o == kazanan {
                    puanlar[o] = match tur {
                        BitisTuru::Normal => -101,
                        BitisTuru::Okeyle | BitisTuru::Ciftle | BitisTuru::Elden => -202,
                        BitisTuru::CiftleOkeyle | BitisTuru::EldenOkeyle => -404,
                    };
                } else if es == Some(o) {
                    puanlar[o] = 0;
                } else {
                    let el_taslari = &el.eller()[o];
                    let kalan = el_kalan_puani(el_taslari, okey);
                    let acilis = el.acilislar()[o];
                    let taban = match (tur, acilis) {
                        (BitisTuru::Normal, AcilisTuru::SeriVeyaPer) => kalan,
                        (BitisTuru::Normal, AcilisTuru::Cift) => kalan * 2,
                        (BitisTuru::Normal, AcilisTuru::Acilmadi) => 202,

                        (BitisTuru::Okeyle, AcilisTuru::SeriVeyaPer) => kalan * 2,
                        (BitisTuru::Okeyle, AcilisTuru::Cift) => kalan * 4,
                        (BitisTuru::Okeyle, AcilisTuru::Acilmadi) => 404,

                        (BitisTuru::Ciftle, AcilisTuru::SeriVeyaPer) => kalan * 2,
                        (BitisTuru::Ciftle, AcilisTuru::Cift) => kalan * 4,
                        (BitisTuru::Ciftle, AcilisTuru::Acilmadi) => 404,

                        (BitisTuru::CiftleOkeyle, AcilisTuru::SeriVeyaPer) => kalan * 4,
                        (BitisTuru::CiftleOkeyle, AcilisTuru::Cift) => kalan * 8,
                        (BitisTuru::CiftleOkeyle, AcilisTuru::Acilmadi) => 404,

                        (BitisTuru::Elden, _) => 404,
                        (BitisTuru::EldenOkeyle, _) => 808,
                    };
                    let acilmayan_okey_ek = if acilis == AcilisTuru::Acilmadi {
                        eldeki_gercek_okey_sayisi(el_taslari, okey) * 101
                    } else {
                        0
                    };
                    puanlar[o] = taban + acilmayan_okey_ek;
                }
            }
            puanlar
        }
    }
}

/// Bir elin nihai puanlarını (cezalar dahil) hesaplar.
///
/// Dört oyuncu çiftle açarak el iptal olmuşsa tüm puanlar 0'dır.
pub fn el_puanla(el: &El) -> [i32; OYUNCU_SAYISI] {
    if matches!(el.durum(), ElDurumu::Bitti(Bitis::DortCiftIptal)) {
        return [0; OYUNCU_SAYISI];
    }

    let mut puanlar = el_ham_puanlari(el);
    for ceza in el.cezalar() {
        if ceza.oyuncu < OYUNCU_SAYISI {
            puanlar[ceza.oyuncu] += ceza.puan;
        }
    }
    puanlar
}

/// Puan defteri için tek bir elin özet kaydı.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ElKaydi {
    /// Kayıt sıra numarası (1'den başlar).
    pub kayit_no: usize,
    /// Kaydedilen elin benzersiz kimliği.
    pub el_kimligi: u64,
    pub dagitici: usize,
    pub bitis: Bitis,
    /// Cezalar hariç el puanları.
    pub ham_puanlar: [i32; OYUNCU_SAYISI],
    /// El içinde kesilen cezalar (iptal edilen elde boştur).
    pub cezalar: Vec<Ceza>,
    /// Cezalar dahil toplam el puanları.
    pub toplam_puanlar: [i32; OYUNCU_SAYISI],
}

/// Oyun kurulum ayarları.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct OyunAyarlari {
    pub el_sayisi: usize,
    pub takimli: bool,
}

impl Default for OyunAyarlari {
    fn default() -> Self {
        Self {
            el_sayisi: VARSAYILAN_EL_SAYISI,
            takimli: false,
        }
    }
}

/// Birden fazla elden oluşan tam 101 Okey oyunu ve puan defteri.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Oyun {
    el_sayisi: usize,
    #[serde(default)]
    takimli: bool,
    tamamlanan_el_sayisi: usize,
    toplamlar: [i32; OYUNCU_SAYISI],
    el_gecmisi: Vec<ElKaydi>,
    sonraki_dagitici: usize,
    son_bitiren: Option<usize>,
    aktif_el: Option<El>,
}

impl Oyun {
    /// Belirtilen ayarlarla (el sayısı 3, 5, 7, 9 veya 11; takımlı/takımsız) yeni bir oyun başlatır.
    pub fn ayarlarla<R: Rng + ?Sized>(
        rng: &mut R,
        ayarlar: OyunAyarlari,
    ) -> Result<Self, KuralHatasi> {
        if !GECERLI_EL_SAYILARI.contains(&ayarlar.el_sayisi) {
            return Err(KuralHatasi::GecersizElSayisi(ayarlar.el_sayisi));
        }
        let ilk_dagitici = rng.gen_range(0..OYUNCU_SAYISI);
        let ilk_el = El::yeni_ayarli(rng, ilk_dagitici, ayarlar.takimli);
        Ok(Self {
            el_sayisi: ayarlar.el_sayisi,
            takimli: ayarlar.takimli,
            tamamlanan_el_sayisi: 0,
            toplamlar: [0; OYUNCU_SAYISI],
            el_gecmisi: Vec::new(),
            sonraki_dagitici: ilk_dagitici,
            son_bitiren: None,
            aktif_el: Some(ilk_el),
        })
    }

    /// Belirtilen el sayısıyla (yalnız 3, 5, 7, 9 veya 11) yeni bir oyun başlatır; ilk dağıtıcı rastgele seçilir.
    pub fn yeni<R: Rng + ?Sized>(rng: &mut R, el_sayisi: usize) -> Result<Self, KuralHatasi> {
        Self::ayarlarla(
            rng,
            OyunAyarlari {
                el_sayisi,
                takimli: false,
            },
        )
    }

    /// Varsayılan el sayısıyla (5) yeni bir oyun başlatır.
    pub fn varsayilan<R: Rng + ?Sized>(rng: &mut R) -> Self {
        let ilk_dagitici = rng.gen_range(0..OYUNCU_SAYISI);
        let ilk_el = El::yeni(rng, ilk_dagitici);
        Self {
            el_sayisi: VARSAYILAN_EL_SAYISI,
            takimli: false,
            tamamlanan_el_sayisi: 0,
            toplamlar: [0; OYUNCU_SAYISI],
            el_gecmisi: Vec::new(),
            sonraki_dagitici: ilk_dagitici,
            son_bitiren: None,
            aktif_el: Some(ilk_el),
        }
    }

    /// Aktif eli olmayan boş bir oyun oluşturur (dışarıdan el kaydı eklemek veya sonra başlatmak için).
    pub fn bos(el_sayisi: usize, ilk_dagitici: usize) -> Result<Self, KuralHatasi> {
        if el_sayisi == 0 {
            return Err(KuralHatasi::GecersizElSayisi(0));
        }
        if ilk_dagitici >= OYUNCU_SAYISI {
            return Err(KuralHatasi::GecersizOyuncu(ilk_dagitici));
        }
        Ok(Self {
            el_sayisi,
            takimli: false,
            tamamlanan_el_sayisi: 0,
            toplamlar: [0; OYUNCU_SAYISI],
            el_gecmisi: Vec::new(),
            sonraki_dagitici: ilk_dagitici,
            son_bitiren: None,
            aktif_el: None,
        })
    }

    pub fn el_sayisi(&self) -> usize {
        self.el_sayisi
    }

    pub fn takimli(&self) -> bool {
        self.takimli
    }

    pub fn tamamlanan_el_sayisi(&self) -> usize {
        self.tamamlanan_el_sayisi
    }

    pub fn toplamlar(&self) -> &[i32; OYUNCU_SAYISI] {
        &self.toplamlar
    }

    pub fn el_gecmisi(&self) -> &[ElKaydi] {
        &self.el_gecmisi
    }

    pub fn aktif_el(&self) -> Option<&El> {
        self.aktif_el.as_ref()
    }

    pub fn sonraki_dagitici(&self) -> usize {
        self.sonraki_dagitici
    }

    pub fn son_bitiren(&self) -> Option<usize> {
        self.son_bitiren
    }

    pub fn bitti_mi(&self) -> bool {
        self.tamamlanan_el_sayisi >= self.el_sayisi
    }

    /// Aktif ele hamle uygular; el bu hamleyle biterse puan defterine otomatik işler.
    pub fn hamle_uygula(
        &mut self,
        oyuncu: usize,
        hamle: Hamle,
    ) -> Result<Vec<Olay>, KuralHatasi> {
        let el = self.aktif_el.as_mut().ok_or(KuralHatasi::AktifElYok)?;
        let olaylar = el.uygula(oyuncu, hamle)?;

        if matches!(self.aktif_el.as_ref(), Some(e) if e.bitti_mi()) {
            if let Some(biten) = self.aktif_el.take() {
                self.el_sonucunu_isle(&biten);
            }
        }
        Ok(olaylar)
    }

    /// Aktif el yoksa ve oyun bitmediyse uygun dağıtıcıyla sonraki eli başlatır.
    pub fn sonraki_el_baslat<R: Rng + ?Sized>(&mut self, rng: &mut R) -> Result<&El, KuralHatasi> {
        if self.bitti_mi() {
            return Err(KuralHatasi::OyunBitti);
        }
        if self.aktif_el.is_some() {
            return Err(KuralHatasi::ElDevamEdiyor);
        }
        let yeni_el = El::yeni_ayarli(rng, self.sonraki_dagitici, self.takimli);
        self.aktif_el = Some(yeni_el);
        self.aktif_el.as_ref().ok_or(KuralHatasi::AktifElYok)
    }

    /// Dışarıda tamamlanmış bir eli puan defterine kaydeder.
    ///
    /// Aynı el ikinci kez kaydedilmeye çalışılırsa [`KuralHatasi::ElZatenKaydedildi`] döner.
    pub fn biten_el_kaydet(&mut self, biten_el: &El) -> Result<ElKaydi, KuralHatasi> {
        if self
            .el_gecmisi
            .iter()
            .any(|k| k.el_kimligi == biten_el.kimlik())
        {
            return Err(KuralHatasi::ElZatenKaydedildi);
        }
        if self.bitti_mi() {
            return Err(KuralHatasi::OyunBitti);
        }
        if !biten_el.bitti_mi() {
            return Err(KuralHatasi::ElDevamEdiyor);
        }
        Ok(self.el_sonucunu_isle(biten_el))
    }

    fn el_sonucunu_isle(&mut self, biten_el: &El) -> ElKaydi {
        let bitis = match biten_el.durum() {
            ElDurumu::Bitti(b) => b,
            ElDurumu::DevamEdiyor => Bitis::DortCiftIptal,
        };

        let (ham_puanlar, cezalar, toplam_puanlar) = match bitis {
            Bitis::DortCiftIptal => ([0; OYUNCU_SAYISI], Vec::new(), [0; OYUNCU_SAYISI]),
            Bitis::DesteBitti | Bitis::OyuncuBitti { .. } => (
                el_ham_puanlari(biten_el),
                biten_el.cezalar().to_vec(),
                el_puanla(biten_el),
            ),
        };

        for (i, &p) in toplam_puanlar.iter().enumerate() {
            self.toplamlar[i] += p;
        }

        // Her el sonunda (DesteBitti ve DortCiftIptal dahil) dağıtıcı bir sonraki oyuncuya geçer.
        self.sonraki_dagitici = sagdaki(biten_el.dagitici());
        match bitis {
            Bitis::OyuncuBitti { kazanan, .. } => {
                self.tamamlanan_el_sayisi += 1;
                self.son_bitiren = Some(kazanan);
            }
            Bitis::DesteBitti | Bitis::DortCiftIptal => {}
        }

        let kayit = ElKaydi {
            kayit_no: self.el_gecmisi.len() + 1,
            el_kimligi: biten_el.kimlik(),
            dagitici: biten_el.dagitici(),
            bitis,
            ham_puanlar,
            cezalar,
            toplam_puanlar,
        };
        self.el_gecmisi.push(kayit.clone());
        kayit
    }

    /// Oyuncuları en iyiden (en düşük toplam puandan) en kötüye sıralar.
    ///
    /// Beraberlikte son eli bitiren oyuncu üstündür.
    pub fn siralama(&self) -> [usize; OYUNCU_SAYISI] {
        let mut sirali = [0, 1, 2, 3];
        let toplamlar = self.toplamlar;
        let son_bitiren = self.son_bitiren;

        sirali.sort_by(|&a, &b| {
            match toplamlar[a].cmp(&toplamlar[b]) {
                Ordering::Equal => {
                    let a_son = son_bitiren == Some(a);
                    let b_son = son_bitiren == Some(b);
                    match (a_son, b_son) {
                        (true, false) => Ordering::Less,
                        (false, true) => Ordering::Greater,
                        _ => a.cmp(&b),
                    }
                }
                diger => diger,
            }
        });
        sirali
    }

    /// Oyun tamamlandıysa kazanan oyuncuyu döndürür; devam ediyorsa `None`.
    pub fn kazanan(&self) -> Option<usize> {
        if self.bitti_mi() {
            Some(self.siralama()[0])
        } else {
            None
        }
    }
}
