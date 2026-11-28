//! 2.000 ellik deterministik rastgele bot simülasyonu.
//!
//! Her tekil hamleden sonra 106 taş korunumu doğrulanır; hiçbir panic üretilmez ve
//! her el geçerli bir bitiş durumuna ulaşır.

use std::collections::{HashMap, HashSet};

use okey_kural::{
    cift_olarak_degerlendir, dizi_degerlendir, el_puanla, gorunum, izleyici_gorunumu, soldaki,
    yanci_gorunumu, AcilisTuru, Bitis, El, ElDurumu, FizikselTas, Hamle, Renk, Tas, TasDegeri,
    TasId, TurAsamasi, ACILIS_BARAJI, CIFT_ACILIS_BARAJI, OYUNCU_SAYISI, TOPLAM_TAS_SAYISI,
};
use rand::{Rng, SeedableRng};
use rand_chacha::ChaCha8Rng;

fn assert_tas_korunumu(el: &El) {
    let mut goruldu = [false; TOPLAM_TAS_SAYISI];
    let mut toplam = 0usize;

    let mut isaretle = |id: TasId| {
        let idx = id.0 as usize;
        assert!(idx < TOPLAM_TAS_SAYISI, "geçersiz TasId: {:?}", id);
        assert!(!goruldu[idx], "tekrarlı TasId: {:?}", id);
        goruldu[idx] = true;
        toplam += 1;
    };

    isaretle(el.gosterge().0);
    for el_taslari in el.eller() {
        for ft in el_taslari {
            isaretle(ft.id);
        }
    }
    for md in el.masa_dizileri() {
        for ft in &md.taslar {
            isaretle(ft.id);
        }
    }
    for atik in el.atiklar() {
        for ft in atik {
            isaretle(ft.id);
        }
    }
    for ft in el.deste() {
        isaretle(ft.id);
    }

    assert_eq!(toplam, TOPLAM_TAS_SAYISI, "106 taş korunumu bozuldu");
}

/// Eldeki normal (joker olmayan) taşlardan açgözlü şekilde geçerli seri ve perler çıkarır.
fn greedy_seri_per_bul(
    el_taslari: &[FizikselTas],
    okey: TasDegeri,
) -> Vec<(Vec<TasId>, u32)> {
    let mut kullanildi = HashSet::new();
    let mut bulunan: Vec<(Vec<TasId>, u32)> = Vec::new();

    // 1) Aynı renkte ardışık seriler (en az 3 taş, elde en az 1 taş kalacak şekilde).
    for &renk in &Renk::HEPSI {
        let mut sayiya_gore: [Vec<FizikselTas>; 14] = Default::default();
        for &ft in el_taslari {
            if kullanildi.contains(&ft.id) {
                continue;
            }
            if let Ok(Some(d)) = ft.tas.etkin_deger(okey) {
                if d.renk == renk {
                    sayiya_gore[d.sayi as usize].push(ft);
                }
            }
        }

        // Aynı renkten birden fazla ardışık seri çıkarabilmek için döngü.
        loop {
            let mut bas = 1usize;
            let mut ilerledi = false;
            while bas <= 11 {
                if sayiya_gore[bas].is_empty() {
                    bas += 1;
                    continue;
                }
                let mut bitis = bas;
                while bitis + 1 <= 13 && !sayiya_gore[bitis + 1].is_empty() {
                    bitis += 1;
                }
                let uzunluk = bitis - bas + 1;
                if uzunluk >= 3 {
                    // Elde en az 1 taş kalmasını garanti et.
                    let kalan_el = el_taslari.len().saturating_sub(kullanildi.len());
                    let max_alinabilir = kalan_el.saturating_sub(1);
                    if max_alinabilir >= 3 {
                        let gercek_uzunluk = uzunluk.min(max_alinabilir);
                        // En yüksek değeri almak için aralığın üst kısmından al.
                        let sec_bas = bitis + 1 - gercek_uzunluk;
                        let mut grup_id = Vec::with_capacity(gercek_uzunluk);
                        let mut grup_tas = Vec::with_capacity(gercek_uzunluk);
                        for slot in &mut sayiya_gore[sec_bas..=bitis] {
                            if let Some(ft) = slot.pop() {
                                grup_id.push(ft.id);
                                grup_tas.push(ft.tas);
                            }
                        }
                        if let Ok(d) = dizi_degerlendir(&grup_tas, okey) {
                            for &id in &grup_id {
                                kullanildi.insert(id);
                            }
                            bulunan.push((grup_id, d.deger));
                            ilerledi = true;
                        }
                    }
                }
                bas = bitis + 1;
            }
            if !ilerledi {
                break;
            }
        }
    }

    // 2) Kalan taşlardan aynı sayılı 3'lü/4'lü perler (büyük sayılardan başla).
    for sayi in (1..=13u8).rev() {
        loop {
            let kalan_el = el_taslari.len().saturating_sub(kullanildi.len());
            if kalan_el <= 3 {
                break;
            }
            let mut renk_slots: [Option<FizikselTas>; 4] = [None; 4];
            for &ft in el_taslari {
                if kullanildi.contains(&ft.id) {
                    continue;
                }
                if let Ok(Some(d)) = ft.tas.etkin_deger(okey) {
                    if d.sayi == sayi && renk_slots[d.renk.indeks()].is_none() {
                        renk_slots[d.renk.indeks()] = Some(ft);
                    }
                }
            }
            let mut grup: Vec<FizikselTas> = renk_slots.iter().flatten().copied().collect();
            let max_alinabilir = kalan_el - 1;
            if grup.len() > max_alinabilir {
                grup.truncate(max_alinabilir);
            }
            if grup.len() >= 3 {
                let grup_tas: Vec<Tas> = grup.iter().map(|ft| ft.tas).collect();
                if let Ok(d) = dizi_degerlendir(&grup_tas, okey) {
                    let grup_id: Vec<TasId> = grup.iter().map(|ft| ft.id).collect();
                    for &id in &grup_id {
                        kullanildi.insert(id);
                    }
                    bulunan.push((grup_id, d.deger));
                    continue;
                }
            }
            break;
        }
    }

    bulunan
}

/// Eldeki taşlardan ≥5 geçerli çift bulmaya çalışır (elde en az 1 taş bırakır).
fn greedy_cift_bul(el_taslari: &[FizikselTas], okey: TasDegeri) -> Option<Vec<Vec<TasId>>> {
    let mut gruplar: HashMap<TasDegeri, Vec<FizikselTas>> = HashMap::new();
    let mut okeyler = Vec::new();

    for &ft in el_taslari {
        match ft.tas.etkin_deger(okey) {
            Ok(Some(d)) => gruplar.entry(d).or_default().push(ft),
            Ok(None) => okeyler.push(ft),
            Err(_) => {}
        }
    }

    let mut ciftler: Vec<Vec<TasId>> = Vec::new();
    let mut tekler: Vec<FizikselTas> = Vec::new();

    for mut liste in gruplar.into_values() {
        while liste.len() >= 2 {
            if let (Some(a), Some(b)) = (liste.pop(), liste.pop()) {
                if cift_olarak_degerlendir(&[a.tas, b.tas], okey).is_ok() {
                    ciftler.push(vec![a.id, b.id]);
                }
            }
        }
        if let Some(t) = liste.pop() {
            tekler.push(t);
        }
    }

    while let (Some(ok), Some(t)) = (okeyler.pop(), tekler.pop()) {
        if cift_olarak_degerlendir(&[t.tas, ok.tas], okey).is_ok() {
            ciftler.push(vec![t.id, ok.id]);
        }
    }

    // Elde en az 1 taş kalmalı.
    while ciftler.len() * 2 >= el_taslari.len() && !ciftler.is_empty() {
        ciftler.pop();
    }

    if ciftler.len() >= CIFT_ACILIS_BARAJI {
        Some(ciftler)
    } else {
        None
    }
}

/// Masadaki bir diziye işlenebilecek (masa_dizi, tas_id) adaylarını döndürür.
fn isleme_adaylari(el: &El, oyuncu: usize) -> Vec<(usize, TasId)> {
    let mut adaylar = Vec::new();
    if el.eller()[oyuncu].len() <= 1 {
        return adaylar;
    }
    let okey = el.okey();
    for (dizi_idx, md) in el.masa_dizileri().iter().enumerate() {
        for ft in &el.eller()[oyuncu] {
            if md.tas_islenebilir_mi(ft.tas, okey) {
                adaylar.push((dizi_idx, ft.id));
            }
        }
    }
    adaylar
}

#[test]
fn test_12_iki_bin_el_rastgele_bot_simulasyonu() {
    let mut rng = ChaCha8Rng::seed_from_u64(0x101_0000_2026);

    let mut oyuncu_bitis_sayisi = 0usize;
    let mut deste_bitis_sayisi = 0usize;
    let mut dort_cift_iptal_sayisi = 0usize;
    let mut toplam_acilis = 0usize;
    let mut toplam_isleme = 0usize;

    for el_no in 0..2_000usize {
        let mut el = El::yeni(&mut rng, el_no % OYUNCU_SAYISI);
        assert_tas_korunumu(&el);

        let gorunum_kontrol = el_no % 200 == 0;
        let mut adim = 0usize;

        while !el.bitti_mi() {
            adim += 1;
            assert!(adim < 500, "el {} 500 adımda bitmedi", el_no);
            // K1 #14: aynı turda aynı diziye en çok 2 taş işlenir.
            let mut dizi_isleme_sayisi: std::collections::HashMap<usize, usize> =
                std::collections::HashMap::new();

            let o = el.sira();

            // 1) Çekme aşaması
            if el.tur_asamasi() == TurAsamasi::Cekme {
                let soldan_islenebilir = el.acilislar()[o] != AcilisTuru::Acilmadi
                    && !el.eller()[o].is_empty()
                    && el.atiklar()[soldaki(o)]
                        .last()
                        .map(|ft| el.tas_masaya_islek_mi(ft.tas))
                        .unwrap_or(false);

                let hamle = if soldan_islenebilir && rng.gen_bool(0.5) {
                    Hamle::SoldanAl
                } else if el.deste().is_empty() {
                    Hamle::SoldanAlma
                } else {
                    Hamle::DestedenCek
                };

                el.uygula(o, hamle).expect("çekme hamlesi geçerli olmalı");
                assert_tas_korunumu(&el);

                if el.bitti_mi() {
                    break;
                }
            }

            // 2) Soldan alınan taş varsa önce onu masaya işle
            if let Some(alinan_id) = el.soldan_alinan_bekleyen() {
                let ft = el.eller()[o]
                    .iter()
                    .copied()
                    .find(|x| x.id == alinan_id)
                    .expect("soldan alınan taş elde olmalı");
                let hedef = el
                    .masa_dizileri()
                    .iter()
                    .position(|md| md.tas_islenebilir_mi(ft.tas, el.okey()))
                    .expect("soldan alınan taş işlenebilir olmalı");
                el.uygula(
                    o,
                    Hamle::Isle {
                        masa_dizi: hedef,
                        tas: alinan_id,
                    },
                )
                .expect("soldan alınan işleme geçerli olmalı");
                *dizi_isleme_sayisi.entry(hedef).or_insert(0) += 1;
                toplam_isleme += 1;
                assert_tas_korunumu(&el);
            }

            // 3) Açmamışsa açmayı dene
            if !el.bitti_mi() && el.acilislar()[o] == AcilisTuru::Acilmadi {
                let seri_per = greedy_seri_per_bul(&el.eller()[o], el.okey());
                let toplam_deger: u32 = seri_per.iter().map(|(_, d)| *d).sum();
                if toplam_deger >= ACILIS_BARAJI {
                    let diziler = seri_per.into_iter().map(|(ids, _)| ids).collect();
                    el.uygula(o, Hamle::Ac { diziler })
                        .expect("seri/per açılışı geçerli olmalı");
                    toplam_acilis += 1;
                    assert_tas_korunumu(&el);
                } else if let Some(ciftler) = greedy_cift_bul(&el.eller()[o], el.okey()) {
                    el.uygula(o, Hamle::Ac { diziler: ciftler })
                        .expect("çift açılışı geçerli olmalı");
                    toplam_acilis += 1;
                    assert_tas_korunumu(&el);
                }
            }

            if el.bitti_mi() {
                break;
            }

            // 4) Açmışsa rastgele geçerli işlemeler ve yeni diziler
            if el.acilislar()[o] != AcilisTuru::Acilmadi {
                loop {
                    let adaylar: Vec<_> = isleme_adaylari(&el, o)
                        .into_iter()
                        .filter(|a| dizi_isleme_sayisi.get(&a.0).copied().unwrap_or(0) < 2)
                        .collect();
                    if adaylar.is_empty() {
                        break;
                    }
                    let sec = adaylar[rng.gen_range(0..adaylar.len())];
                    el.uygula(
                        o,
                        Hamle::Isle {
                            masa_dizi: sec.0,
                            tas: sec.1,
                        },
                    )
                    .expect("geçerli işleme başarısız olmamalı");
                    *dizi_isleme_sayisi.entry(sec.0).or_insert(0) += 1;
                    toplam_isleme += 1;
                    assert_tas_korunumu(&el);
                }

                if el.acilislar()[o] == AcilisTuru::SeriVeyaPer && el.eller()[o].len() >= 4 {
                    let yeni_diziler = greedy_seri_per_bul(&el.eller()[o], el.okey());
                    if let Some((ilk_ids, _)) = yeni_diziler.into_iter().next() {
                        if ilk_ids.len() < el.eller()[o].len() {
                            el.uygula(o, Hamle::YeniDizi { taslar: ilk_ids })
                                .expect("yeni dizi geçerli olmalı");
                            assert_tas_korunumu(&el);
                        }
                    }
                }
            }

            // 5) Rastgele bir taş atarak turu bitir (açmamışsa olası seri/per taşlarını korumayı dene)
            let el_uzunluk = el.eller()[o].len();
            assert!(el_uzunluk >= 1, "atılacak taş kalmalı");
            let at_tas = if el.acilislar()[o] == AcilisTuru::Acilmadi && el_uzunluk > 1 {
                let korunan: HashSet<TasId> = greedy_seri_per_bul(&el.eller()[o], el.okey())
                    .into_iter()
                    .flat_map(|(ids, _)| ids)
                    .collect();
                let adaylar: Vec<TasId> = el.eller()[o]
                    .iter()
                    .map(|ft| ft.id)
                    .filter(|id| !korunan.contains(id))
                    .collect();
                if adaylar.is_empty() {
                    el.eller()[o][rng.gen_range(0..el_uzunluk)].id
                } else {
                    adaylar[rng.gen_range(0..adaylar.len())]
                }
            } else {
                el.eller()[o][rng.gen_range(0..el_uzunluk)].id
            };
            el.uygula(o, Hamle::At { tas: at_tas })
                .expect("at hamlesi geçerli olmalı");
            assert_tas_korunumu(&el);

            if gorunum_kontrol {
                let g = gorunum(&el, o).unwrap();
                assert_eq!(g.el, el.eller()[o]);
                let y = yanci_gorunumu(&el, o).unwrap();
                assert_eq!(y.izlenen_el, el.eller()[o]);
                let iz = izleyici_gorunumu(&el);
                assert_eq!(iz.masa.deste_sayisi, el.deste().len());
            }
        }

        assert!(el.bitti_mi());
        match el.durum() {
            ElDurumu::Bitti(Bitis::OyuncuBitti { .. }) => oyuncu_bitis_sayisi += 1,
            ElDurumu::Bitti(Bitis::DesteBitti) => deste_bitis_sayisi += 1,
            ElDurumu::Bitti(Bitis::DortCiftIptal) => dort_cift_iptal_sayisi += 1,
            ElDurumu::DevamEdiyor => panic!("el bitmiş olmalıydı"),
        }

        // Puanlama hiçbir elde panic üretmemeli
        let _puanlar = el_puanla(&el);
    }

    assert_eq!(
        oyuncu_bitis_sayisi + deste_bitis_sayisi + dort_cift_iptal_sayisi,
        2_000
    );
    assert!(toplam_acilis > 0, "simülasyonda açılışlar gerçekleşmeli");
    assert!(toplam_isleme > 0, "simülasyonda işlemeler gerçekleşmeli");
    assert!(
        deste_bitis_sayisi > 0,
        "simülasyonda deste bitişi gerçekleşmeli"
    );
}
