//! Per, seri ve çift doğrulama ile en yüksek değerli yorum hesabı.

use serde::{Deserialize, Serialize};

use crate::hata::KuralHatasi;
use crate::tas::{Renk, Tas, TasDegeri};

/// Geçerli bir taş dizisinin türü.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum DiziTuru {
    /// Aynı sayı, farklı renk, 3 veya 4 taş.
    Per,
    /// Aynı renk, ardışık 3..=13 taş (1 yalnız başta; 12-13-1 geçersiz).
    Seri,
    /// Aynı renk, aynı sayı, 2 taş.
    Cift,
}

/// Doğrulanmış bir dizi: türü, temsil edilen taş değerleri ve toplam yüz değeri.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Dizi {
    pub tur: DiziTuru,
    /// Okeyler temsil ettikleri gerçek taşlara çözümlenmiş halde taş değerleri.
    pub temsil_edilen: Vec<TasDegeri>,
    /// Temsil edilen taşların yüz değeri toplamı.
    pub deger: u32,
}

fn ayristir(taslar: &[Tas], okey: TasDegeri) -> Result<(Vec<TasDegeri>, usize), KuralHatasi> {
    if !(1..=13).contains(&okey.sayi) {
        return Err(KuralHatasi::GecersizSayi(okey.sayi));
    }
    let mut gercekler = Vec::with_capacity(taslar.len());
    let mut joker_sayisi = 0usize;
    for tas in taslar {
        match tas.etkin_deger(okey)? {
            Some(deger) => gercekler.push(deger),
            None => joker_sayisi += 1,
        }
    }
    Ok((gercekler, joker_sayisi))
}

fn seri_ic(gercekler: &[TasDegeri], joker_sayisi: usize) -> Option<Dizi> {
    let n = gercekler.len() + joker_sayisi;
    if !(3..=13).contains(&n) {
        return None;
    }

    if gercekler.is_empty() {
        let bas = (14 - n) as u8;
        let temsil_edilen: Vec<TasDegeri> = (bas..=13)
            .map(|sayi| TasDegeri {
                renk: Renk::Sari,
                sayi,
            })
            .collect();
        let deger: u32 = temsil_edilen.iter().map(|t| t.sayi as u32).sum();
        return Some(Dizi {
            tur: DiziTuru::Seri,
            temsil_edilen,
            deger,
        });
    }

    let renk = gercekler[0].renk;
    let mut goruldu = [false; 14];
    let mut min_s = 13u8;
    let mut max_s = 1u8;

    for t in gercekler {
        if t.renk != renk {
            return None;
        }
        let s = t.sayi as usize;
        if goruldu[s] {
            return None;
        }
        goruldu[s] = true;
        if t.sayi < min_s {
            min_s = t.sayi;
        }
        if t.sayi > max_s {
            max_s = t.sayi;
        }
    }

    // Ardışık n taş [bas, bas + n - 1] aralığında ve 1..=13 sınırlarında olmalı.
    // Değer `bas` arttıkça kesin arttığı için en yüksek değer `max_bas` konumundadır.
    let n_i = n as i32;
    let min_bas = 1_i32.max(max_s as i32 - n_i + 1);
    let max_bas = (min_s as i32).min(14 - n_i);
    if min_bas > max_bas {
        return None;
    }

    let bas = max_bas as u8;
    let bitis = (max_bas + n_i - 1) as u8;
    let temsil_edilen: Vec<TasDegeri> = (bas..=bitis)
        .map(|sayi| TasDegeri { renk, sayi })
        .collect();
    let deger: u32 = temsil_edilen.iter().map(|t| t.sayi as u32).sum();

    Some(Dizi {
        tur: DiziTuru::Seri,
        temsil_edilen,
        deger,
    })
}

fn per_ic(gercekler: &[TasDegeri], joker_sayisi: usize) -> Option<Dizi> {
    let n = gercekler.len() + joker_sayisi;
    if n != 3 && n != 4 {
        return None;
    }

    if gercekler.is_empty() {
        let temsil_edilen: Vec<TasDegeri> = Renk::HEPSI
            .iter()
            .take(n)
            .map(|&renk| TasDegeri { renk, sayi: 13 })
            .collect();
        return Some(Dizi {
            tur: DiziTuru::Per,
            temsil_edilen,
            deger: 13 * n as u32,
        });
    }

    let sayi = gercekler[0].sayi;
    let mut renk_var = [false; 4];

    for t in gercekler {
        if t.sayi != sayi {
            return None;
        }
        let idx = t.renk.indeks();
        if renk_var[idx] {
            return None;
        }
        renk_var[idx] = true;
    }

    let mut kalan_joker = joker_sayisi;
    for var in &mut renk_var {
        if !*var && kalan_joker > 0 {
            *var = true;
            kalan_joker -= 1;
        }
    }
    if kalan_joker > 0 {
        return None;
    }

    let temsil_edilen: Vec<TasDegeri> = Renk::HEPSI
        .iter()
        .enumerate()
        .filter(|(i, _)| renk_var[*i])
        .map(|(_, &renk)| TasDegeri { renk, sayi })
        .collect();

    Some(Dizi {
        tur: DiziTuru::Per,
        temsil_edilen,
        deger: (sayi as u32) * (n as u32),
    })
}

fn cift_ic(gercekler: &[TasDegeri], joker_sayisi: usize) -> Option<Dizi> {
    if gercekler.len() + joker_sayisi != 2 {
        return None;
    }
    match gercekler.len() {
        2 => {
            if gercekler[0] == gercekler[1] {
                let t = gercekler[0];
                Some(Dizi {
                    tur: DiziTuru::Cift,
                    temsil_edilen: vec![t, t],
                    deger: 2 * t.sayi as u32,
                })
            } else {
                None
            }
        }
        1 => {
            let t = gercekler[0];
            Some(Dizi {
                tur: DiziTuru::Cift,
                temsil_edilen: vec![t, t],
                deger: 2 * t.sayi as u32,
            })
        }
        0 => {
            let t = TasDegeri {
                renk: Renk::Sari,
                sayi: 13,
            };
            Some(Dizi {
                tur: DiziTuru::Cift,
                temsil_edilen: vec![t, t],
                deger: 26,
            })
        }
        _ => None,
    }
}

/// Taş grubunu yalnızca **seri** olarak doğrular ve en yüksek değerli yorumu döndürür.
pub fn seri_olarak_degerlendir(taslar: &[Tas], okey: TasDegeri) -> Result<Dizi, KuralHatasi> {
    let (gercekler, joker_sayisi) = ayristir(taslar, okey)?;
    seri_ic(&gercekler, joker_sayisi).ok_or(KuralHatasi::GecersizDizi)
}

/// Taş grubunu yalnızca **per** olarak doğrular.
pub fn per_olarak_degerlendir(taslar: &[Tas], okey: TasDegeri) -> Result<Dizi, KuralHatasi> {
    let (gercekler, joker_sayisi) = ayristir(taslar, okey)?;
    per_ic(&gercekler, joker_sayisi).ok_or(KuralHatasi::GecersizDizi)
}

/// Taş grubunu yalnızca **çift** olarak doğrular.
pub fn cift_olarak_degerlendir(taslar: &[Tas], okey: TasDegeri) -> Result<Dizi, KuralHatasi> {
    let (gercekler, joker_sayisi) = ayristir(taslar, okey)?;
    cift_ic(&gercekler, joker_sayisi).ok_or(KuralHatasi::GecersizDizi)
}

/// Taş grubunun geçerli bir per, seri veya çift olup olmadığını doğrular.
///
/// Okey taşları herhangi bir taşın yerine geçer, sahte okey ise okey olan taşın
/// kendisi sayılır. Birden fazla geçerli yorum varsa en yüksek toplam yüz değerini
/// veren yorum seçilir.
pub fn dizi_degerlendir(taslar: &[Tas], okey: TasDegeri) -> Result<Dizi, KuralHatasi> {
    let (gercekler, joker_sayisi) = ayristir(taslar, okey)?;
    let n = taslar.len();

    if n == 2 {
        return cift_ic(&gercekler, joker_sayisi).ok_or(KuralHatasi::GecersizDizi);
    }
    if n < 3 {
        return Err(KuralHatasi::GecersizDizi);
    }

    let seri = seri_ic(&gercekler, joker_sayisi);
    let per = per_ic(&gercekler, joker_sayisi);

    match (seri, per) {
        (Some(s), Some(p)) => {
            if p.deger > s.deger {
                Ok(p)
            } else {
                Ok(s)
            }
        }
        (Some(s), None) => Ok(s),
        (None, Some(p)) => Ok(p),
        (None, None) => Err(KuralHatasi::GecersizDizi),
    }
}
