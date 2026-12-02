//! Tavla hamle türleri ve zorunluluk kurallarına uygun yasal hamle üretimi.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::tahta::{Renk, Tahta, PUL_SAYISI};
use crate::zar::Zar;

/// Bir hamlenin başlangıç noktası (oyuncunun kendi perspektifinde).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Kaynak {
    /// Barda (kırık) bekleyen pulun oyuna girişi.
    Bar,
    /// Tahtadaki hane (`1..=24`, oyuncunun kendi numaralandırması; ev `1..=6`).
    Hane(u8),
}

/// Bir hamlenin varış noktası (oyuncunun kendi perspektifinde).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Hedef {
    /// Tahtadaki hane (`1..=24`, oyuncunun kendi numaralandırması).
    Hane(u8),
    /// Pulun tahtadan toplanması (dışarı alınması).
    Topla,
}

/// Tek bir zar değerini harcayan tek pul hamlesi.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Hamle {
    /// Pulun kalktığı kaynak.
    pub kaynak: Kaynak,
    /// Pulun indiği hedef.
    pub hedef: Hedef,
    /// Bu hamlede kullanılan zar değeri (`1..=6`).
    pub zar: u8,
}

/// Verilen zar listesinden belirtilen zar değerinin ilk kopyasını çıkarır.
pub(crate) fn bir_zar_cikar(kalan: &[u8], zar: u8) -> Vec<u8> {
    let mut sonuc = Vec::with_capacity(kalan.len().saturating_sub(1));
    let mut cikarildi = false;
    for &z in kalan {
        if !cikarildi && z == zar {
            cikarildi = true;
            continue;
        }
        sonuc.push(z);
    }
    sonuc
}

/// Zar listesindeki tekrarsız değerleri ilk görülme sırasıyla döndürür.
fn farkli_zarlar(kalan: &[u8]) -> Vec<u8> {
    let mut sonuc = Vec::with_capacity(2);
    for &z in kalan {
        if !sonuc.contains(&z) {
            sonuc.push(z);
        }
    }
    sonuc
}

/// Tek bir zar değeri için mevcut tahtada yapılabilecek tüm tekil hamleleri üretir.
///
/// Bar önceliği, kapı engeli ve toplama kuralları burada uygulanır.
pub fn tek_zar_hamleleri(tahta: &Tahta, renk: Renk, zar: u8) -> Vec<Hamle> {
    if !(1..=6).contains(&zar) || tahta.toplanan_sayisi(renk) == PUL_SAYISI {
        return Vec::new();
    }

    // Barda pul varken yalnız bardan giriş yapılabilir.
    if tahta.bar_sayisi(renk) > 0 {
        let hedef = 25 - zar;
        if tahta.inilebilir_mi(renk, hedef) {
            return vec![Hamle {
                kaynak: Kaynak::Bar,
                hedef: Hedef::Hane(hedef),
                zar,
            }];
        }
        return Vec::new();
    }

    let evde = tahta.tum_pullar_evde_mi(renk);
    let evde_en_geri = if evde {
        tahta.evde_en_geri_hane(renk)
    } else {
        None
    };

    let mut hamleler = Vec::new();
    for p in (1..=24u8).rev() {
        if tahta.pul_sayisi(renk, p) == 0 {
            continue;
        }
        if p > zar {
            let hedef = p - zar;
            if tahta.inilebilir_mi(renk, hedef) {
                hamleler.push(Hamle {
                    kaynak: Kaynak::Hane(p),
                    hedef: Hedef::Hane(hedef),
                    zar,
                });
            }
        } else if evde && (p == zar || evde_en_geri == Some(p)) {
            hamleler.push(Hamle {
                kaynak: Kaynak::Hane(p),
                hedef: Hedef::Topla,
                zar,
            });
        }
    }

    hamleler
}

/// Tek bir yasal hamleyi tahta kopyasına uygular; `(yeni_tahta, kirilan)` döndürür.
pub(crate) fn tahta_hamle_uygula(tahta: &Tahta, renk: Renk, hamle: Hamle) -> (Tahta, bool) {
    let mut yeni = *tahta;
    let isaret = renk.isaret();

    match hamle.kaynak {
        Kaynak::Bar => {
            debug_assert!(yeni.bar[renk.indeks()] > 0);
            yeni.bar[renk.indeks()] -= 1;
        }
        Kaynak::Hane(p) => {
            let idx = Tahta::perspektif_to_indeks(renk, p).expect("geçerli kaynak hane");
            debug_assert!(yeni.haneler[idx] * isaret > 0);
            yeni.haneler[idx] -= isaret;
        }
    }

    let mut kirilan = false;
    match hamle.hedef {
        Hedef::Topla => {
            yeni.toplanan[renk.indeks()] += 1;
        }
        Hedef::Hane(p) => {
            let idx = Tahta::perspektif_to_indeks(renk, p).expect("geçerli hedef hane");
            let rakip_isaret = renk.rakip().isaret();
            if yeni.haneler[idx] == rakip_isaret {
                yeni.haneler[idx] = 0;
                yeni.bar[renk.rakip().indeks()] += 1;
                kirilan = true;
            }
            debug_assert!(yeni.haneler[idx] * isaret >= 0);
            yeni.haneler[idx] += isaret;
        }
    }

    debug_assert_eq!(yeni.toplam_pul(Renk::Beyaz), tahta.toplam_pul(Renk::Beyaz));
    debug_assert_eq!(yeni.toplam_pul(Renk::Siyah), tahta.toplam_pul(Renk::Siyah));

    (yeni, kirilan)
}

/// Kalan zarlarla en az bir yasal tekil hamle olup olmadığını hızlıca kontrol eder.
pub(crate) fn hamle_var_mi(tahta: &Tahta, renk: Renk, kalan_zarlar: &[u8]) -> bool {
    if kalan_zarlar.is_empty() || tahta.toplanan_sayisi(renk) == PUL_SAYISI {
        return false;
    }
    for zar in farkli_zarlar(kalan_zarlar) {
        if !tek_zar_hamleleri(tahta, renk, zar).is_empty() {
            return true;
        }
    }
    false
}

fn max_oynanabilir_cift(
    tahta: &Tahta,
    renk: Renk,
    zar: u8,
    adet: usize,
    onbellek: &mut HashMap<(Tahta, usize), usize>,
) -> usize {
    if adet == 0 || tahta.toplanan_sayisi(renk) == PUL_SAYISI {
        return 0;
    }
    if let Some(&sonuc) = onbellek.get(&(*tahta, adet)) {
        return sonuc;
    }
    let mut en_iyi = 0usize;
    for hamle in tek_zar_hamleleri(tahta, renk, zar) {
        let (yeni_tahta, _) = tahta_hamle_uygula(tahta, renk, hamle);
        let skor = 1 + max_oynanabilir_cift(&yeni_tahta, renk, zar, adet - 1, onbellek);
        if skor > en_iyi {
            en_iyi = skor;
            if en_iyi == adet {
                break;
            }
        }
    }
    onbellek.insert((*tahta, adet), en_iyi);
    en_iyi
}

fn max_oynanabilir_genel(tahta: &Tahta, renk: Renk, kalan: &[u8]) -> usize {
    if kalan.is_empty() || tahta.toplanan_sayisi(renk) == PUL_SAYISI {
        return 0;
    }
    let hedef_max = kalan.len();
    let mut en_iyi = 0usize;

    for zar in farkli_zarlar(kalan) {
        let sonraki_kalan = bir_zar_cikar(kalan, zar);
        for hamle in tek_zar_hamleleri(tahta, renk, zar) {
            let (yeni_tahta, _) = tahta_hamle_uygula(tahta, renk, hamle);
            let skor = 1 + max_oynanabilir_genel(&yeni_tahta, renk, &sonraki_kalan);
            if skor > en_iyi {
                en_iyi = skor;
                if en_iyi == hedef_max {
                    return hedef_max;
                }
            }
        }
    }
    en_iyi
}

/// Kalan zarlarla oynanabilecek en fazla zar sayısını hesaplar.
fn max_oynanabilir(tahta: &Tahta, renk: Renk, kalan: &[u8]) -> usize {
    if kalan.is_empty() || tahta.toplanan_sayisi(renk) == PUL_SAYISI {
        return 0;
    }
    let hepsi_ayni = kalan.iter().all(|&z| z == kalan[0]);
    if hepsi_ayni && kalan.len() >= 3 {
        let mut onbellek = HashMap::new();
        max_oynanabilir_cift(tahta, renk, kalan[0], kalan.len(), &mut onbellek)
    } else {
        max_oynanabilir_genel(tahta, renk, kalan)
    }
}

/// Belirtilen tekil hamlenin, kalan zarlarla en az bir maksimal yasal dizinin öneki olup olmadığını denetler.
pub fn hamle_yasal_mi(tahta: &Tahta, renk: Renk, kalan_zarlar: &[u8], hamle: Hamle) -> bool {
    if kalan_zarlar.is_empty() || tahta.toplanan_sayisi(renk) == PUL_SAYISI {
        return false;
    }
    if !kalan_zarlar.contains(&hamle.zar) {
        return false;
    }
    if !tek_zar_hamleleri(tahta, renk, hamle.zar).contains(&hamle) {
        return false;
    }

    let (yeni_tahta, _) = tahta_hamle_uygula(tahta, renk, hamle);
    // Son 15. pulu toplayan hamle oyunu derhal bitirir ve her zaman yasaldır.
    if yeni_tahta.toplanan_sayisi(renk) == PUL_SAYISI {
        return true;
    }

    let sonraki_kalan = bir_zar_cikar(kalan_zarlar, hamle.zar);
    let bu_max = 1 + max_oynanabilir(&yeni_tahta, renk, &sonraki_kalan);
    let tum_max = max_oynanabilir(tahta, renk, kalan_zarlar);
    if bu_max < tum_max {
        return false;
    }

    // Yalnız tek zar oynanabiliyorsa ve iki farklı zar varsa büyük zar zorunludur.
    if tum_max == 1 && kalan_zarlar.len() == 2 && kalan_zarlar[0] != kalan_zarlar[1] {
        let buyuk = kalan_zarlar[0].max(kalan_zarlar[1]);
        if hamle.zar != buyuk && !tek_zar_hamleleri(tahta, renk, buyuk).is_empty() {
            return false;
        }
    }

    true
}

/// Kalan zarlarla şu an oynanabilecek (en az bir maksimal yasal diziyi başlatan) tüm ilk hamleleri döndürür.
pub fn yasal_ilk_hamleler(tahta: &Tahta, renk: Renk, kalan_zarlar: &[u8]) -> Vec<Hamle> {
    if kalan_zarlar.is_empty() || tahta.toplanan_sayisi(renk) == PUL_SAYISI {
        return Vec::new();
    }
    let mut sonuc = Vec::new();
    for zar in farkli_zarlar(kalan_zarlar) {
        for hamle in tek_zar_hamleleri(tahta, renk, zar) {
            if hamle_yasal_mi(tahta, renk, kalan_zarlar, hamle) {
                sonuc.push(hamle);
            }
        }
    }
    sonuc
}

/// Kalan zarlarla deterministik ilk maksimal yasal diziyi üretir.
pub fn ilk_maksimal_dizi(tahta: &Tahta, renk: Renk, kalan_zarlar: &[u8]) -> Vec<Hamle> {
    let mut t = *tahta;
    let mut kalan = kalan_zarlar.to_vec();
    let mut dizi = Vec::new();

    while !kalan.is_empty() && t.toplanan_sayisi(renk) < PUL_SAYISI {
        let mut secilen = None;
        'dis: for zar in farkli_zarlar(&kalan) {
            for hamle in tek_zar_hamleleri(&t, renk, zar) {
                if hamle_yasal_mi(&t, renk, &kalan, hamle) {
                    secilen = Some(hamle);
                    break 'dis;
                }
            }
        }

        let Some(hamle) = secilen else {
            break;
        };
        dizi.push(hamle);
        let (yeni_t, _) = tahta_hamle_uygula(&t, renk, hamle);
        t = yeni_t;
        kalan = bir_zar_cikar(&kalan, hamle.zar);
    }

    dizi
}

fn dfs_diziler(
    tahta: &Tahta,
    renk: Renk,
    kalan: &[u8],
    yol: &mut Vec<Hamle>,
    sonuc: &mut Vec<(Vec<Hamle>, bool)>,
) {
    if tahta.toplanan_sayisi(renk) == PUL_SAYISI {
        if !yol.is_empty() {
            sonuc.push((yol.clone(), true));
        }
        return;
    }
    if kalan.is_empty() {
        if !yol.is_empty() {
            sonuc.push((yol.clone(), false));
        }
        return;
    }

    let mut devam_etti = false;
    for zar in farkli_zarlar(kalan) {
        let sonraki_kalan = bir_zar_cikar(kalan, zar);
        for hamle in tek_zar_hamleleri(tahta, renk, zar) {
            devam_etti = true;
            let (yeni_tahta, _) = tahta_hamle_uygula(tahta, renk, hamle);
            yol.push(hamle);
            dfs_diziler(&yeni_tahta, renk, &sonraki_kalan, yol, sonuc);
            yol.pop();
        }
    }

    if !devam_etti && !yol.is_empty() {
        sonuc.push((yol.clone(), false));
    }
}

/// Kalan zarlar için tüm tam maksimal yasal hamle dizilerini üretir.
///
/// Zorunluluk kuralları uygulanır: en çok zar oynatan diziler seçilir; iki farklı zardan
/// yalnız biri oynanabiliyorsa büyük zar zorunludur. Hiç yasal hamle yoksa ("gele") boş vektör döner.
pub fn kalan_zarlarla_yasal_diziler(
    tahta: &Tahta,
    renk: Renk,
    kalan_zarlar: &[u8],
) -> Vec<Vec<Hamle>> {
    if kalan_zarlar.is_empty() || tahta.toplanan_sayisi(renk) == PUL_SAYISI {
        return Vec::new();
    }

    let mut ham = Vec::new();
    let mut yol = Vec::with_capacity(kalan_zarlar.len());
    dfs_diziler(tahta, renk, kalan_zarlar, &mut yol, &mut ham);

    if ham.is_empty() {
        return Vec::new();
    }

    let max_uzunluk = ham.iter().map(|(d, _)| d.len()).max().unwrap_or(0);
    let mut secilenler: Vec<(Vec<Hamle>, bool)> = ham
        .into_iter()
        .filter(|(d, kazandi)| *kazandi || d.len() == max_uzunluk)
        .collect();

    if max_uzunluk == 1
        && kalan_zarlar.len() == 2
        && kalan_zarlar[0] != kalan_zarlar[1]
        && !secilenler.iter().any(|(_, kazandi)| *kazandi)
    {
        let buyuk = kalan_zarlar[0].max(kalan_zarlar[1]);
        if secilenler.iter().any(|(d, _)| d[0].zar == buyuk) {
            secilenler.retain(|(d, _)| d[0].zar == buyuk);
        }
    }

    secilenler.into_iter().map(|(d, _)| d).collect()
}

/// Verilen tahta ve iki zar için tüm tam maksimal yasal hamle dizilerini üretir.
pub fn yasal_diziler(tahta: &Tahta, renk: Renk, zar: Zar) -> Vec<Vec<Hamle>> {
    if zar.dogrula().is_err() {
        return Vec::new();
    }
    let kalan = zar.kalan_zarlar();
    kalan_zarlarla_yasal_diziler(tahta, renk, &kalan)
}
