//! Sunucu içi 101 Okey bot stratejisi.
//!
//! Saf karar fonksiyonları (açılış bloğu arama, işleme adayı seçimi, atılacak taş seçimi)
//! `okey_kural` tipleri üzerinde çalışır; testler için dışarıdan tohumlanmış `Rng` alabilir.

use std::collections::HashSet;

use okey_kural::{
    AcilisTuru, El, FizikselTas, Hamle, MasaDizisi, Renk, Tas, TasDegeri, TasId, TurAsamasi,
    ACILIS_BARAJI, CIFT_ACILIS_BARAJI, OYUNCU_SAYISI, TUR_BASINA_ISLEME_SINIRI,
};
use rand::Rng;

/// Bir botun tek bir turda masadaki dizilere yapacağı en fazla işleme sayısı.
pub const MAX_TUR_ISLEME: u8 = 3;

const SLOT_SAYISI: usize = 52; // 4 renk × 13 sayı
const MAX_SERI_UZUNLUK: u8 = 6;
const DFS_ERKEN_DUR_ADIM: usize = 600;
const DFS_MAX_ADIM: usize = 4000;

/// Botun bir sonraki tekil hamle kararı.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BotHamleKarari {
    /// Çekme aşaması (`DestedenCek` veya deste boşsa `SoldanAlma`).
    Cek(Hamle),
    /// İlk açılış (`OtomatikAc`).
    Ac(Hamle),
    /// Açılmış elden masadaki bir diziye tek taş işleme (`Isle`).
    Isle {
        masa_dizi: usize,
        tas: TasId,
        hamle: Hamle,
    },
    /// Tur sonu taş atma (`At`).
    At(Hamle),
}

#[inline]
fn slot_indeks(renk: Renk, sayi: u8) -> usize {
    renk.indeks() * 13 + (sayi as usize - 1)
}

struct Aday {
    slots: Vec<usize>,
    val: u32,
}

struct DfsDurumu<'a> {
    adaylar: &'a [Aday],
    max_tas: usize,
    counts: [u8; SLOT_SAYISI],
    chosen: Vec<usize>,
    best_sum: u32,
    best_chosen: Option<Vec<usize>>,
    steps: usize,
}

impl<'a> DfsDurumu<'a> {
    fn ara(&mut self, idx: usize, sum: u32, used: usize) {
        if sum > self.best_sum {
            self.best_sum = sum;
            self.best_chosen = Some(self.chosen.clone());
        }
        if self.best_sum >= ACILIS_BARAJI && self.steps > DFS_ERKEN_DUR_ADIM {
            return;
        }
        self.steps += 1;
        if self.steps > DFS_MAX_ADIM || idx >= self.adaylar.len() {
            return;
        }
        let rem = self.max_tas.saturating_sub(used);
        if rem < 3 {
            return;
        }
        let hedef = ACILIS_BARAJI.max(self.best_sum + 1);
        if sum + (rem as u32) * 13 < hedef {
            return;
        }

        let adaylar = self.adaylar;
        let aday = &adaylar[idx];
        if used + aday.slots.len() <= self.max_tas
            && aday.slots.iter().all(|&k| self.counts[k] > 0)
        {
            for &k in &aday.slots {
                self.counts[k] -= 1;
            }
            self.chosen.push(idx);
            self.ara(idx, sum + aday.val, used + aday.slots.len());
            self.chosen.pop();
            for &k in &aday.slots {
                self.counts[k] += 1;
            }
            if self.best_sum >= ACILIS_BARAJI && self.steps > DFS_ERKEN_DUR_ADIM {
                return;
            }
        }

        self.ara(idx + 1, sum, used);
    }
}

/// Eldeki okey/sahte-okey dışı normal taşlardan toplamı ≥ 101 olan seri/per bloklarını DFS ile bulur.
/// Tur sonunda atılacak en az 1 taş bırakır (`used <= el.len() - 1`).
pub fn seri_per_bloklari_bul(el: &[FizikselTas], okey: TasDegeri) -> Option<Vec<Vec<TasId>>> {
    let max_tas = el.len().saturating_sub(1);
    if max_tas < 3 {
        return None;
    }

    let mut by_slot: [Vec<TasId>; SLOT_SAYISI] = std::array::from_fn(|_| Vec::new());
    for ft in el {
        if let Tas::Normal { renk, sayi } = ft.tas {
            if (1..=13).contains(&sayi) && !ft.tas.okey_mi(okey) {
                by_slot[slot_indeks(renk, sayi)].push(ft.id);
            }
        }
    }

    let mut counts = [0u8; SLOT_SAYISI];
    for (i, ids) in by_slot.iter().enumerate() {
        counts[i] = ids.len().min(u8::MAX as usize) as u8;
    }

    let mut adaylar = Vec::new();

    // Aynı renk ardışık >= 3 seri (uzunluk 3..=6; >= 6 zaten 3+3 olarak bölünebilir)
    for &renk in &Renk::HEPSI {
        for bas in 1u8..=11 {
            let mut val = 0u32;
            let mut slots = Vec::with_capacity(MAX_SERI_UZUNLUK as usize);
            for len in 1u8..=MAX_SERI_UZUNLUK {
                let s = bas + len - 1;
                if s > 13 {
                    break;
                }
                let k = slot_indeks(renk, s);
                if counts[k] == 0 {
                    break;
                }
                slots.push(k);
                val += s as u32;
                if len >= 3 {
                    adaylar.push(Aday {
                        slots: slots.clone(),
                        val,
                    });
                }
            }
        }
    }

    // Aynı sayı farklı renk 3-4 per
    for s in (1u8..=13).rev() {
        let mut var_renk = Vec::with_capacity(4);
        for &r in &Renk::HEPSI {
            if counts[slot_indeks(r, s)] > 0 {
                var_renk.push(r);
            }
        }
        if var_renk.len() == 4 {
            adaylar.push(Aday {
                slots: var_renk.iter().map(|&r| slot_indeks(r, s)).collect(),
                val: (s as u32) * 4,
            });
            for skip in 0..4 {
                let sub = var_renk
                    .iter()
                    .enumerate()
                    .filter(|&(idx, _)| idx != skip)
                    .map(|(_, &r)| slot_indeks(r, s))
                    .collect();
                adaylar.push(Aday {
                    slots: sub,
                    val: (s as u32) * 3,
                });
            }
        } else if var_renk.len() == 3 {
            adaylar.push(Aday {
                slots: var_renk.iter().map(|&r| slot_indeks(r, s)).collect(),
                val: (s as u32) * 3,
            });
        }
    }

    if adaylar.is_empty() {
        return None;
    }

    adaylar.sort_by(|a, b| {
        b.val
            .cmp(&a.val)
            .then_with(|| a.slots.len().cmp(&b.slots.len()))
    });

    let mut state = DfsDurumu {
        adaylar: &adaylar,
        max_tas,
        counts,
        chosen: Vec::new(),
        best_sum: 0,
        best_chosen: None,
        steps: 0,
    };
    state.ara(0, 0, 0);

    if state.best_sum < ACILIS_BARAJI {
        return None;
    }
    let best_chosen = state.best_chosen?;

    let mut pool = by_slot;
    let mut bloklar = Vec::with_capacity(best_chosen.len());
    for aday_idx in best_chosen {
        let aday = &adaylar[aday_idx];
        let mut grup = Vec::with_capacity(aday.slots.len());
        for &k in &aday.slots {
            grup.push(pool[k].pop()?);
        }
        bloklar.push(grup);
    }
    Some(bloklar)
}

/// Eldeki okey/sahte-okey dışı normal taşlardan en az 5 geçerli çift bulur.
/// Tur sonunda atılacak en az 1 taş bırakır (`2 * ciftler.len() <= el.len() - 1`).
pub fn cift_bloklari_bul(el: &[FizikselTas], okey: TasDegeri) -> Option<Vec<Vec<TasId>>> {
    let max_cift = el.len().saturating_sub(1) / 2;
    if max_cift < CIFT_ACILIS_BARAJI {
        return None;
    }

    let mut by_slot: [Vec<TasId>; SLOT_SAYISI] = std::array::from_fn(|_| Vec::new());
    for ft in el {
        if let Tas::Normal { renk, sayi } = ft.tas {
            if (1..=13).contains(&sayi) && !ft.tas.okey_mi(okey) {
                by_slot[slot_indeks(renk, sayi)].push(ft.id);
            }
        }
    }

    let mut ciftler = Vec::new();
    for ids in &by_slot {
        if ids.len() >= 2 {
            ciftler.push(vec![ids[0], ids[1]]);
            if ciftler.len() >= max_cift {
                break;
            }
        }
    }

    (ciftler.len() >= CIFT_ACILIS_BARAJI).then_some(ciftler)
}

/// Önce ≥ 101 seri/per açılışı, yoksa ≥ 5 çift açılışı arar.
pub fn acilis_bloklari_bul(el: &[FizikselTas], okey: TasDegeri) -> Option<Vec<Vec<TasId>>> {
    seri_per_bloklari_bul(el, okey).or_else(|| cift_bloklari_bul(el, okey))
}

/// Açmış oyuncunun elinden masadaki dizilere işlenebilecek ilk uygun `(masa_dizi, tas_id)` çiftini bulur.
/// Gerçek okeyleri harcamaz, aynı turda daha önce denenmiş çiftleri ve `TUR_BASINA_ISLEME_SINIRI`'na
/// ulaşmış dizileri atlar.
pub fn isleme_hamlesi_bul(
    el: &[FizikselTas],
    masa_dizileri: &[MasaDizisi],
    okey: TasDegeri,
    denenen: &HashSet<(usize, TasId)>,
) -> Option<(usize, TasId)> {
    if el.len() <= 1 || masa_dizileri.is_empty() {
        return None;
    }
    for ft in el {
        if ft.tas.okey_mi(okey) {
            continue;
        }
        for (indeks, md) in masa_dizileri.iter().enumerate() {
            let bu_diziye_denenen = denenen.iter().filter(|&&(idx, _)| idx == indeks).count();
            if bu_diziye_denenen >= TUR_BASINA_ISLEME_SINIRI {
                continue;
            }
            if denenen.contains(&(indeks, ft.id)) {
                continue;
            }
            if md.islemeyi_degerlendir(ft.tas, okey).is_ok() {
                return Some((indeks, ft.id));
            }
        }
    }
    None
}

/// Atılacak taşı seçer: öncelik sırası
/// 1) Gerçek okey ve sahte okey olmayan ve masadaki hiçbir diziye işlenemeyen taşlar
/// 2) Gerçek okey ve sahte okey olmayan herhangi bir taş
/// 3) Eldeki herhangi bir taş (ör. elde yalnız okey/sahte okey kalmışsa)
pub fn atilacak_tas_sec<R: Rng + ?Sized>(
    el: &[FizikselTas],
    masa_dizileri: &[MasaDizisi],
    okey: TasDegeri,
    rng: &mut R,
) -> Option<TasId> {
    if el.is_empty() {
        return None;
    }
    let adaylar: Vec<&FizikselTas> = el
        .iter()
        .filter(|ft| !ft.tas.okey_mi(okey) && !matches!(ft.tas, Tas::SahteOkey))
        .collect();
    let guvenli: Vec<&FizikselTas> = adaylar
        .iter()
        .copied()
        .filter(|ft| {
            !masa_dizileri
                .iter()
                .any(|md| md.tas_islenebilir_mi(ft.tas, okey))
        })
        .collect();

    if !guvenli.is_empty() {
        Some(guvenli[rng.gen_range(0..guvenli.len())].id)
    } else if !adaylar.is_empty() {
        Some(adaylar[rng.gen_range(0..adaylar.len())].id)
    } else {
        Some(el[rng.gen_range(0..el.len())].id)
    }
}

/// Geçersiz hamle sonrası güvenli geri dönüş: eldeki rastgele geçerli bir taşı atar.
pub fn guvenli_at_hamlesi<R: Rng + ?Sized>(
    el: &El,
    koltuk: usize,
    rng: &mut R,
) -> Option<Hamle> {
    if koltuk >= OYUNCU_SAYISI {
        return None;
    }
    let el_taslari = &el.eller()[koltuk];
    if el_taslari.is_empty() {
        return None;
    }
    let idx = rng.gen_range(0..el_taslari.len());
    Some(Hamle::At {
        tas: el_taslari[idx].id,
    })
}

/// Mevcut el durumuna göre botun yapacağı tek bir sonraki hamleyi seçer.
pub fn sonraki_hamle_sec<R: Rng + ?Sized>(
    el: &El,
    koltuk: usize,
    acma_denendi: bool,
    tur_isleme_sayisi: u8,
    denenen_islemeler: &HashSet<(usize, TasId)>,
    rng: &mut R,
) -> Option<BotHamleKarari> {
    if koltuk >= OYUNCU_SAYISI || el.bitti_mi() || el.sira() != koltuk {
        return None;
    }

    match el.tur_asamasi() {
        TurAsamasi::Cekme => {
            if el.deste().is_empty() {
                Some(BotHamleKarari::Cek(Hamle::SoldanAlma))
            } else {
                Some(BotHamleKarari::Cek(Hamle::DestedenCek))
            }
        }
        TurAsamasi::Oynama => {
            let el_taslari = &el.eller()[koltuk];
            if el_taslari.is_empty() {
                return None;
            }
            let okey = el.okey();
            let acilis = el.acilislar()[koltuk];

            if acilis == AcilisTuru::Acilmadi && !acma_denendi {
                if let Some(bloklar) = acilis_bloklari_bul(el_taslari, okey) {
                    return Some(BotHamleKarari::Ac(Hamle::OtomatikAc { bloklar }));
                }
            }

            if acilis != AcilisTuru::Acilmadi
                && tur_isleme_sayisi < MAX_TUR_ISLEME
                && el_taslari.len() > 1
            {
                if let Some((masa_dizi, tas)) =
                    isleme_hamlesi_bul(el_taslari, el.masa_dizileri(), okey, denenen_islemeler)
                {
                    return Some(BotHamleKarari::Isle {
                        masa_dizi,
                        tas,
                        hamle: Hamle::Isle { masa_dizi, tas },
                    });
                }
            }

            let tas = atilacak_tas_sec(el_taslari, el.masa_dizileri(), okey, rng)?;
            Some(BotHamleKarari::At(Hamle::At { tas }))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use okey_kural::{cift_olarak_degerlendir, dizi_degerlendir};
    use rand::rngs::StdRng;
    use rand::SeedableRng;

    fn ft(id: u8, renk: Renk, sayi: u8) -> FizikselTas {
        FizikselTas {
            id: TasId(id),
            tas: Tas::Normal { renk, sayi },
        }
    }

    fn sahte(id: u8) -> FizikselTas {
        FizikselTas {
            id: TasId(id),
            tas: Tas::SahteOkey,
        }
    }

    fn masa_dizisi(sahip: usize, taslar: Vec<FizikselTas>, okey: TasDegeri) -> MasaDizisi {
        let ham: Vec<Tas> = taslar.iter().map(|t| t.tas).collect();
        let dizi = dizi_degerlendir(&ham, okey).expect("geçerli masa dizisi");
        MasaDizisi {
            sahip,
            taslar,
            dizi,
        }
    }

    #[test]
    fn seri_per_bloklari_yuzbir_esigini_bulur_ve_en_az_bir_tas_birakir() {
        let okey = TasDegeri {
            renk: Renk::Sari,
            sayi: 1,
        };

        // 13-12-11 Mavi (36) + 13-12-11 Siyah (36) + 10-10-10 (Sari,Mavi,Kirmizi = 30) = 102 >= 101
        // + 1 fazladan taş (atılmak üzere)
        let el = vec![
            ft(1, Renk::Mavi, 13),
            ft(2, Renk::Mavi, 12),
            ft(3, Renk::Mavi, 11),
            ft(4, Renk::Siyah, 13),
            ft(5, Renk::Siyah, 12),
            ft(6, Renk::Siyah, 11),
            ft(7, Renk::Sari, 10),
            ft(8, Renk::Mavi, 10),
            ft(9, Renk::Kirmizi, 10),
            ft(10, Renk::Kirmizi, 2),
        ];
        let bloklar = seri_per_bloklari_bul(&el, okey).expect("102 puanlık açılış bulunmalı");
        let mut kullanilan = HashSet::new();
        let mut toplam = 0u32;
        for b in &bloklar {
            let mut ham = Vec::new();
            for &tid in b {
                assert!(kullanilan.insert(tid), "tekrarlı taş olmamalı");
                let bul = el.iter().find(|x| x.id == tid).expect("taş elde olmalı");
                assert!(!bul.tas.okey_mi(okey));
                ham.push(bul.tas);
            }
            let d = dizi_degerlendir(&ham, okey).expect("geçerli dizi");
            toplam += d.deger;
        }
        assert!(toplam >= ACILIS_BARAJI);
        assert!(kullanilan.len() <= el.len() - 1);

        // Fazladan taş yoksa (tüm taşları harcamak gerekiyorsa) açmamalı
        let tam_el = el[..9].to_vec();
        assert!(seri_per_bloklari_bul(&tam_el, okey).is_none());

        // Toplam < 101 ise None dönmeli
        let dusuk_el = vec![
            ft(1, Renk::Mavi, 1),
            ft(2, Renk::Mavi, 2),
            ft(3, Renk::Mavi, 3),
            ft(4, Renk::Kirmizi, 4),
            ft(5, Renk::Kirmizi, 5),
            ft(6, Renk::Kirmizi, 6),
            ft(7, Renk::Siyah, 9),
        ];
        assert!(seri_per_bloklari_bul(&dusuk_el, okey).is_none());
    }

    #[test]
    fn cift_bloklari_bes_cift_bulur_ve_sinira_uyar() {
        let okey = TasDegeri {
            renk: Renk::Kirmizi,
            sayi: 7,
        };

        let mut el = vec![
            ft(1, Renk::Sari, 2),
            ft(2, Renk::Sari, 2),
            ft(3, Renk::Mavi, 4),
            ft(4, Renk::Mavi, 4),
            ft(5, Renk::Siyah, 6),
            ft(6, Renk::Siyah, 6),
            ft(7, Renk::Kirmizi, 8),
            ft(8, Renk::Kirmizi, 8),
            ft(9, Renk::Sari, 11),
            ft(10, Renk::Sari, 11),
        ];
        // 10 taş = tam 5 çift, atacak taş kalmaz -> None
        assert!(cift_bloklari_bul(&el, okey).is_none());

        // 11. taş eklenince 5 çift açılabilir
        el.push(ft(11, Renk::Mavi, 9));
        let ciftler = cift_bloklari_bul(&el, okey).expect("5 çift bulunmalı");
        assert_eq!(ciftler.len(), 5);
        for c in &ciftler {
            assert_eq!(c.len(), 2);
            let t0 = el.iter().find(|x| x.id == c[0]).unwrap().tas;
            let t1 = el.iter().find(|x| x.id == c[1]).unwrap().tas;
            cift_olarak_degerlendir(&[t0, t1], okey).expect("geçerli çift");
        }

        // Gerçek okey çifti sayılmaz: 4 normal çift + 1 okey çifti + 1 fazla taş -> None
        let okeyli_el = vec![
            ft(1, Renk::Sari, 2),
            ft(2, Renk::Sari, 2),
            ft(3, Renk::Mavi, 4),
            ft(4, Renk::Mavi, 4),
            ft(5, Renk::Siyah, 6),
            ft(6, Renk::Siyah, 6),
            ft(7, Renk::Kirmizi, 8),
            ft(8, Renk::Kirmizi, 8),
            ft(9, Renk::Kirmizi, 7),  // okey
            ft(10, Renk::Kirmizi, 7), // okey
            ft(11, Renk::Sari, 12),
        ];
        assert!(cift_bloklari_bul(&okeyli_el, okey).is_none());
    }

    #[test]
    fn atilacak_tas_sec_okey_sahte_okey_ve_islek_tastan_kacinir() {
        let okey = TasDegeri {
            renk: Renk::Sari,
            sayi: 5,
        };
        let md = masa_dizisi(
            0,
            vec![
                ft(1, Renk::Sari, 6),
                ft(2, Renk::Sari, 7),
                ft(3, Renk::Sari, 8),
            ],
            okey,
        );
        let masa = vec![md];

        let el = vec![
            ft(10, Renk::Sari, 5), // gerçek okey
            sahte(11),             // sahte okey
            ft(12, Renk::Sari, 9), // işlek taş (Sari 6-7-8'e uzar)
            ft(13, Renk::Mavi, 3), // güvenli taş
        ];
        let mut rng = StdRng::seed_from_u64(42);
        for _ in 0..10 {
            assert_eq!(atilacak_tas_sec(&el, &masa, okey, &mut rng), Some(TasId(13)));
        }

        // Güvenli taş yoksa işlek normal taş seçilir (okey/sahte okey yine korunur)
        let el_sadece_islek = vec![
            ft(10, Renk::Sari, 5),
            sahte(11),
            ft(12, Renk::Sari, 9),
        ];
        assert_eq!(
            atilacak_tas_sec(&el_sadece_islek, &masa, okey, &mut rng),
            Some(TasId(12))
        );

        // Yalnız okey kaldıysa mecbur okey seçilir
        let el_tek_okey = vec![ft(10, Renk::Sari, 5)];
        assert_eq!(
            atilacak_tas_sec(&el_tek_okey, &masa, okey, &mut rng),
            Some(TasId(10))
        );

        // Boş elde None
        assert_eq!(atilacak_tas_sec(&[], &masa, okey, &mut rng), None);

        // Aynı tohum deterministik seçim yapar
        let el_coklu = vec![
            ft(20, Renk::Mavi, 2),
            ft(21, Renk::Siyah, 4),
            ft(22, Renk::Kirmizi, 11),
            ft(23, Renk::Mavi, 13),
        ];
        let mut r1 = StdRng::seed_from_u64(99);
        let mut r2 = StdRng::seed_from_u64(99);
        assert_eq!(
            atilacak_tas_sec(&el_coklu, &masa, okey, &mut r1),
            atilacak_tas_sec(&el_coklu, &masa, okey, &mut r2)
        );
    }

    #[test]
    fn isleme_hamlesi_bul_uygun_tasi_secer_ve_sinirlara_uyar() {
        let okey = TasDegeri {
            renk: Renk::Kirmizi,
            sayi: 1,
        };
        let md0 = masa_dizisi(
            0,
            vec![
                ft(1, Renk::Sari, 10),
                ft(2, Renk::Mavi, 10),
                ft(3, Renk::Siyah, 10),
            ],
            okey,
        );
        let md1 = masa_dizisi(
            1,
            vec![
                ft(4, Renk::Mavi, 4),
                ft(5, Renk::Mavi, 5),
                ft(6, Renk::Mavi, 6),
            ],
            okey,
        );
        let masa = vec![md0, md1];

        let el = vec![
            ft(20, Renk::Kirmizi, 1), // gerçek okey: işlenmemeli
            ft(21, Renk::Sari, 2),   // hiçbir yere uymaz
            ft(22, Renk::Mavi, 7),   // md1'e uyar
        ];
        let mut denenen = HashSet::new();
        assert_eq!(
            isleme_hamlesi_bul(&el, &masa, okey, &denenen),
            Some((1, TasId(22)))
        );

        // Denenmiş çift tekrar seçilmez
        denenen.insert((1, TasId(22)));
        assert_eq!(isleme_hamlesi_bul(&el, &masa, okey, &denenen), None);

        // Elde tek taş kalmışsa işleme yapılmaz (atılacak taş kalmalı)
        let tek_tas = vec![ft(22, Renk::Mavi, 7)];
        assert_eq!(
            isleme_hamlesi_bul(&tek_tas, &masa, okey, &HashSet::new()),
            None
        );
    }
}
