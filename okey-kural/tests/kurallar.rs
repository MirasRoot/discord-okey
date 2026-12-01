use std::collections::{HashMap, HashSet};

use okey_kural::{
    dizi_degerlendir, el_puanla, gorunum, gosterge_sec, izleyici_gorunumu, okey_bul, sagdaki,
    sahte_okey_degeri, soldaki, tam_set, yanci_gorunumu, AcilisTuru, Bitis, BitisTuru, Ceza,
    CezaTuru, DiziTuru, El, ElDurumu, ElKurulum, FizikselTas, Hamle, IzleyiciGorunumu,
    KuralHatasi, Olay, Oyun, OyuncuGorunumu, Renk, Tas, TasDegeri, TasId, TurAsamasi,
    YanciGorunumu, OYUNCU_SAYISI, TOPLAM_TAS_SAYISI, VARSAYILAN_EL_SAYISI,
};
use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;

/// 106 taşlık tam setten istenen taşları tekrarsız çekmeye yarayan test yardımcısı.
struct Havuz {
    taslar: Vec<(TasId, Tas)>,
}

impl Havuz {
    fn yeni() -> Self {
        Self { taslar: tam_set() }
    }

    fn al_normal(&mut self, renk: Renk, sayi: u8) -> FizikselTas {
        let pos = self
            .taslar
            .iter()
            .position(|(_, t)| *t == Tas::Normal { renk, sayi })
            .expect("havuzda istenen normal taş bulunamadı");
        let (id, tas) = self.taslar.remove(pos);
        FizikselTas { id, tas }
    }

    fn al_sahte(&mut self) -> FizikselTas {
        let pos = self
            .taslar
            .iter()
            .position(|(_, t)| *t == Tas::SahteOkey)
            .expect("havuzda sahte okey bulunamadı");
        let (id, tas) = self.taslar.remove(pos);
        FizikselTas { id, tas }
    }

    fn al_okey_olmayan(&mut self, okey: TasDegeri, adet: usize) -> Vec<FizikselTas> {
        let mut sonuc = Vec::with_capacity(adet);
        while sonuc.len() < adet {
            let pos = self
                .taslar
                .iter()
                .position(|(_, t)| !t.okey_mi(okey))
                .expect("havuzda yeterince okey olmayan taş yok");
            let (id, tas) = self.taslar.remove(pos);
            sonuc.push(FizikselTas { id, tas });
        }
        sonuc
    }

    fn kalan_hepsi(self) -> Vec<FizikselTas> {
        self.taslar
            .into_iter()
            .map(|(id, tas)| FizikselTas { id, tas })
            .collect()
    }
}

fn idleri(taslar: &[FizikselTas]) -> Vec<TasId> {
    taslar.iter().map(|ft| ft.id).collect()
}

fn tas_korunumu_dogrula(el: &El) {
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

    assert_eq!(toplam, TOPLAM_TAS_SAYISI);
}

fn assert_serialize<T: serde::Serialize>() {}

// ---------------------------------------------------------------------------
// 1. Tam set
// ---------------------------------------------------------------------------

#[test]
fn test_01_tam_set_106_tas() {
    let set = tam_set();
    assert_eq!(set.len(), 106);

    let mut idler = HashSet::new();
    let mut normal_sayac: HashMap<(Renk, u8), usize> = HashMap::new();
    let mut sahte_sayac = 0usize;

    for (id, tas) in set {
        assert!(id.0 < 106);
        assert!(idler.insert(id), "tekrarlı TasId: {:?}", id);
        match tas {
            Tas::Normal { renk, sayi } => {
                assert!((1..=13).contains(&sayi));
                *normal_sayac.entry((renk, sayi)).or_insert(0) += 1;
            }
            Tas::SahteOkey => sahte_sayac += 1,
        }
    }

    assert_eq!(idler.len(), 106);
    assert_eq!(sahte_sayac, 2);
    assert_eq!(normal_sayac.len(), 4 * 13);
    for &renk in &Renk::HEPSI {
        for sayi in 1..=13 {
            assert_eq!(normal_sayac.get(&(renk, sayi)), Some(&2));
        }
    }
}

// ---------------------------------------------------------------------------
// 2. Gösterge -> Okey ve Sahte Okey yeniden seçimi
// ---------------------------------------------------------------------------

#[test]
fn test_02_gosterge_okey_ve_sahte_yeniden_secim() {
    let o1 = okey_bul(TasDegeri::yeni(Renk::Sari, 7).unwrap()).unwrap();
    assert_eq!(
        o1,
        TasDegeri {
            renk: Renk::Sari,
            sayi: 8
        }
    );
    assert_eq!(sahte_okey_degeri(o1), o1);

    let o2 = okey_bul(TasDegeri::yeni(Renk::Mavi, 13).unwrap()).unwrap();
    assert_eq!(
        o2,
        TasDegeri {
            renk: Renk::Mavi,
            sayi: 1
        }
    );

    assert_eq!(
        okey_bul(TasDegeri {
            renk: Renk::Siyah,
            sayi: 0
        }),
        Err(KuralHatasi::GecersizSayi(0))
    );
    assert_eq!(
        okey_bul(TasDegeri {
            renk: Renk::Kirmizi,
            sayi: 14
        }),
        Err(KuralHatasi::GecersizSayi(14))
    );

    // 2 sahte okey + 1 normal taş: sahte okey çıkarsa yeniden seçip normal taşı bulmalı.
    for seed in 0..32u64 {
        let mut rng = ChaCha8Rng::seed_from_u64(seed);
        let mut deste = vec![
            (TasId(104), Tas::SahteOkey),
            (TasId(105), Tas::SahteOkey),
            (
                TasId(10),
                Tas::Normal {
                    renk: Renk::Sari,
                    sayi: 7,
                },
            ),
        ];
        let (id, deger) = gosterge_sec(&mut deste, &mut rng).unwrap();
        assert_eq!(id, TasId(10));
        assert_eq!(
            deger,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 7
            }
        );
        assert_eq!(deste.len(), 2);
        assert!(deste.iter().all(|(_, t)| *t == Tas::SahteOkey));
    }

    // Yalnız sahte okey bulunan destede panic yerine hata dönmeli.
    let mut rng = ChaCha8Rng::seed_from_u64(1);
    let mut sadece_sahte = vec![(TasId(104), Tas::SahteOkey), (TasId(105), Tas::SahteOkey)];
    assert_eq!(
        gosterge_sec(&mut sadece_sahte, &mut rng),
        Err(KuralHatasi::GostergeSecilemedi)
    );
}

// ---------------------------------------------------------------------------
// 3. Dağıtım ve taş korunumu
// ---------------------------------------------------------------------------

#[test]
fn test_03_dagitim_ve_tas_korunumu() {
    let mut rng = ChaCha8Rng::seed_from_u64(2026);
    for dagitici in 0..OYUNCU_SAYISI {
        let el = El::yeni(&mut rng, dagitici);
        let ilk = sagdaki(dagitici);
        assert_eq!(el.dagitici(), dagitici);
        assert_eq!(el.sira(), ilk);
        assert_eq!(el.tur_asamasi(), TurAsamasi::Oynama);
        assert_eq!(soldaki(ilk), dagitici);

        for o in 0..OYUNCU_SAYISI {
            let beklenen = if o == ilk { 22 } else { 21 };
            assert_eq!(el.eller()[o].len(), beklenen);
        }
        assert_eq!(el.deste().len(), 20);
        assert_eq!(el.okey(), okey_bul(el.gosterge().1).unwrap());
        tas_korunumu_dogrula(&el);
    }

    // Dagitici >= 4 verilse bile panic yok.
    let el_mod = El::yeni(&mut rng, 99);
    assert_eq!(el_mod.dagitici(), 99 % OYUNCU_SAYISI);
    tas_korunumu_dogrula(&el_mod);
}

// ---------------------------------------------------------------------------
// 4. Dizi doğrulama (per, seri, okey, sahte okey, çift)
// ---------------------------------------------------------------------------

#[test]
fn test_04_dizi_dogrulama() {
    // Gösterge 7 Sarı -> Okey 8 Sarı
    let okey = TasDegeri {
        renk: Renk::Sari,
        sayi: 8,
    };
    let n = |renk, sayi| Tas::Normal { renk, sayi };
    let okey_tasi = n(Renk::Sari, 8);

    // Geçerli 3'lü ve 4'lü per
    let p3 = dizi_degerlendir(&[n(Renk::Sari, 5), n(Renk::Mavi, 5), n(Renk::Siyah, 5)], okey)
        .unwrap();
    assert_eq!(p3.tur, DiziTuru::Per);
    assert_eq!(p3.deger, 15);

    let p4 = dizi_degerlendir(
        &[
            n(Renk::Sari, 9),
            n(Renk::Mavi, 9),
            n(Renk::Siyah, 9),
            n(Renk::Kirmizi, 9),
        ],
        okey,
    )
    .unwrap();
    assert_eq!(p4.tur, DiziTuru::Per);
    assert_eq!(p4.deger, 36);

    // Geçersiz per (aynı renk tekrar)
    assert_eq!(
        dizi_degerlendir(&[n(Renk::Sari, 5), n(Renk::Sari, 5), n(Renk::Mavi, 5)], okey),
        Err(KuralHatasi::GecersizDizi)
    );

    // Geçerli seriler: 1-2-3 ve 11-12-13 (sırasız giriş dahil)
    let s1 = dizi_degerlendir(&[n(Renk::Mavi, 3), n(Renk::Mavi, 1), n(Renk::Mavi, 2)], okey)
        .unwrap();
    assert_eq!(s1.tur, DiziTuru::Seri);
    assert_eq!(s1.deger, 6);

    let s2 = dizi_degerlendir(
        &[n(Renk::Kirmizi, 11), n(Renk::Kirmizi, 12), n(Renk::Kirmizi, 13)],
        okey,
    )
    .unwrap();
    assert_eq!(s2.tur, DiziTuru::Seri);
    assert_eq!(s2.deger, 36);

    // Geçersiz seri: 12-13-1
    assert_eq!(
        dizi_degerlendir(
            &[n(Renk::Kirmizi, 12), n(Renk::Kirmizi, 13), n(Renk::Kirmizi, 1)],
            okey
        ),
        Err(KuralHatasi::GecersizDizi)
    );

    // Okeyle tamamlanan seri ve per
    let s_ok = dizi_degerlendir(&[n(Renk::Siyah, 5), okey_tasi, n(Renk::Siyah, 7)], okey).unwrap();
    assert_eq!(s_ok.tur, DiziTuru::Seri);
    assert_eq!(s_ok.deger, 18);

    let p_ok = dizi_degerlendir(&[n(Renk::Mavi, 10), n(Renk::Siyah, 10), okey_tasi], okey).unwrap();
    assert_eq!(p_ok.tur, DiziTuru::Per);
    assert_eq!(p_ok.deger, 30);

    // Sahte okey: 8 Sarı olarak oynar, joker DEĞİLDİR!
    let s_sahte =
        dizi_degerlendir(&[n(Renk::Sari, 7), Tas::SahteOkey, n(Renk::Sari, 9)], okey).unwrap();
    assert_eq!(s_sahte.tur, DiziTuru::Seri);
    assert_eq!(s_sahte.deger, 24);

    // Sahte okey 8 Mavi yerine geçemez
    assert_eq!(
        dizi_degerlendir(&[n(Renk::Mavi, 7), Tas::SahteOkey, n(Renk::Mavi, 9)], okey),
        Err(KuralHatasi::GecersizDizi)
    );

    // Sahte okey + gerçek okey + Mavi 8 -> geçerli 8 peri (Sarı 8 + Mavi 8 + Joker)
    let p_sahte_okey = dizi_degerlendir(&[Tas::SahteOkey, okey_tasi, n(Renk::Mavi, 8)], okey)
        .unwrap();
    assert_eq!(p_sahte_okey.tur, DiziTuru::Per);
    assert_eq!(p_sahte_okey.deger, 24);

    // Çiftler
    let c1 = dizi_degerlendir(&[n(Renk::Mavi, 6), n(Renk::Mavi, 6)], okey).unwrap();
    assert_eq!(c1.tur, DiziTuru::Cift);
    assert_eq!(c1.deger, 12);

    let c_ok = dizi_degerlendir(&[n(Renk::Kirmizi, 11), okey_tasi], okey).unwrap();
    assert_eq!(c_ok.tur, DiziTuru::Cift);
    assert_eq!(c_ok.deger, 22);

    let c_sahte = dizi_degerlendir(&[Tas::SahteOkey, Tas::SahteOkey], okey).unwrap();
    assert_eq!(c_sahte.tur, DiziTuru::Cift);
    assert_eq!(c_sahte.deger, 16);

    assert_eq!(
        dizi_degerlendir(&[n(Renk::Mavi, 6), n(Renk::Siyah, 6)], okey),
        Err(KuralHatasi::GecersizDizi)
    );

    // Geçersiz sayı panic üretmez
    assert_eq!(
        dizi_degerlendir(&[n(Renk::Mavi, 0), n(Renk::Mavi, 1), n(Renk::Mavi, 2)], okey),
        Err(KuralHatasi::GecersizSayi(0))
    );
}

// ---------------------------------------------------------------------------
// 5. Değer hesabı (en yüksek geçerli yorum)
// ---------------------------------------------------------------------------

#[test]
fn test_05_dizi_deger_hesabi() {
    let okey = TasDegeri {
        renk: Renk::Sari,
        sayi: 2,
    };
    let n = |renk, sayi| Tas::Normal { renk, sayi };
    let ok = n(Renk::Sari, 2);

    // 10-11-12 = 33
    let d1 = dizi_degerlendir(
        &[n(Renk::Mavi, 10), n(Renk::Mavi, 11), n(Renk::Mavi, 12)],
        okey,
    )
    .unwrap();
    assert_eq!(d1.deger, 33);

    // 11-12-[okey] = 36 (13 olarak, 10 olarak değil!)
    let d2 = dizi_degerlendir(&[n(Renk::Mavi, 11), n(Renk::Mavi, 12), ok], okey).unwrap();
    assert_eq!(d2.tur, DiziTuru::Seri);
    assert_eq!(d2.deger, 36);
    assert_eq!(
        d2.temsil_edilen,
        vec![
            TasDegeri {
                renk: Renk::Mavi,
                sayi: 11
            },
            TasDegeri {
                renk: Renk::Mavi,
                sayi: 12
            },
            TasDegeri {
                renk: Renk::Mavi,
                sayi: 13
            },
        ]
    );

    // 12-13-[okey] = 36 (11-12-13; 12-13-1 olamaz)
    let d3 = dizi_degerlendir(&[n(Renk::Mavi, 12), n(Renk::Mavi, 13), ok], okey).unwrap();
    assert_eq!(d3.tur, DiziTuru::Seri);
    assert_eq!(d3.deger, 36);

    // Per 13x3 = 39
    let d4 = dizi_degerlendir(
        &[n(Renk::Sari, 13), n(Renk::Mavi, 13), n(Renk::Siyah, 13)],
        okey,
    )
    .unwrap();
    assert_eq!(d4.tur, DiziTuru::Per);
    assert_eq!(d4.deger, 39);

    // [Sari 13, okey, okey]: per = 39 > seri 11-12-13 = 36
    let d5 = dizi_degerlendir(&[n(Renk::Sari, 13), ok, ok], okey).unwrap();
    assert_eq!(d5.tur, DiziTuru::Per);
    assert_eq!(d5.deger, 39);

    // [Mavi 5, okey, okey]: seri 5-6-7 = 18 > per 5x3 = 15
    let d6 = dizi_degerlendir(&[n(Renk::Mavi, 5), ok, ok], okey).unwrap();
    assert_eq!(d6.tur, DiziTuru::Seri);
    assert_eq!(d6.deger, 18);
}

// ---------------------------------------------------------------------------
// 6. Açma kuralları (101 barajı, 5 çift, soldan alınan, 4 çift iptal)
// ---------------------------------------------------------------------------

#[test]
fn test_06_acma_101_ve_yuz_red() {
    let mut h = Havuz::yeni();
    let gosterge_ft = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let gosterge = (
        gosterge_ft.id,
        TasDegeri {
            renk: Renk::Sari,
            sayi: 1,
        },
    );

    // 100 puan: 12x3 (36) + 10x3 (30) + Kirmizi 7-8-9-10 (34) = 100
    let p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let p10 = vec![
        h.al_normal(Renk::Sari, 10),
        h.al_normal(Renk::Mavi, 10),
        h.al_normal(Renk::Siyah, 10),
    ];
    let s34 = vec![
        h.al_normal(Renk::Kirmizi, 7),
        h.al_normal(Renk::Kirmizi, 8),
        h.al_normal(Renk::Kirmizi, 9),
        h.al_normal(Renk::Kirmizi, 10),
    ];

    // Tam 101 puan için: 13x3 (39) + 12x3 (36) + Kirmizi 5-6-7-8 (26) -> p12'yi yeniden kullanırız
    let p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let s26 = vec![
        h.al_normal(Renk::Kirmizi, 5),
        h.al_normal(Renk::Kirmizi, 6),
        h.al_normal(Renk::Kirmizi, 7),
        h.al_normal(Renk::Kirmizi, 8),
    ];
    let atilacak = h.al_normal(Renk::Mavi, 1);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p12);
    el1.extend_from_slice(&p10);
    el1.extend_from_slice(&s34);
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&s26);
    el1.push(atilacak);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge,
        eller: [
            vec![h.al_normal(Renk::Mavi, 3)],
            el1,
            vec![h.al_normal(Renk::Mavi, 4)],
            vec![h.al_normal(Renk::Mavi, 5)],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // 100 puan reddedilmeli ve ceza kesilmemeli!
    let sonuc = el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p12), idleri(&p10), idleri(&s34)],
        },
    );
    assert_eq!(
        sonuc,
        Err(KuralHatasi::YetersizAcilis {
            toplam: 100,
            gereken: 101
        })
    );
    assert!(el.cezalar().is_empty());
    assert_eq!(el.acilislar()[1], AcilisTuru::Acilmadi);

    // Tam 101 (39 + 36 + 26) kabul edilmeli!
    let olaylar = el
        .uygula(
            1,
            Hamle::Ac {
                diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
            },
        )
        .unwrap();
    assert!(matches!(
        olaylar[0],
        Olay::Acildi {
            oyuncu: 1,
            tur: AcilisTuru::SeriVeyaPer,
            toplam_deger: 101,
            ..
        }
    ));
    assert_eq!(el.acilislar()[1], AcilisTuru::SeriVeyaPer);
    assert_eq!(el.masa_dizileri().len(), 3);
}

#[test]
fn test_06_cift_acma_ve_dort_cift_iptal() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let mut cift_al = |renk, sayi| vec![h.al_normal(renk, sayi), h.al_normal(renk, sayi)];

    let gruplar: Vec<Vec<Vec<FizikselTas>>> = vec![
        vec![
            cift_al(Renk::Kirmizi, 6),
            cift_al(Renk::Kirmizi, 7),
            cift_al(Renk::Kirmizi, 8),
            cift_al(Renk::Kirmizi, 9),
            cift_al(Renk::Kirmizi, 10),
        ],
        vec![
            cift_al(Renk::Mavi, 1),
            cift_al(Renk::Mavi, 2),
            cift_al(Renk::Mavi, 3),
            cift_al(Renk::Mavi, 4),
            cift_al(Renk::Mavi, 5),
        ],
        vec![
            cift_al(Renk::Mavi, 6),
            cift_al(Renk::Mavi, 7),
            cift_al(Renk::Mavi, 8),
            cift_al(Renk::Mavi, 9),
            cift_al(Renk::Mavi, 10),
        ],
        vec![
            cift_al(Renk::Kirmizi, 1),
            cift_al(Renk::Kirmizi, 2),
            cift_al(Renk::Kirmizi, 3),
            cift_al(Renk::Kirmizi, 4),
            cift_al(Renk::Kirmizi, 5),
        ],
    ];
    let ekler = [
        [h.al_normal(Renk::Siyah, 1), h.al_normal(Renk::Siyah, 2)],
        [h.al_normal(Renk::Siyah, 3), h.al_normal(Renk::Siyah, 4)],
        [h.al_normal(Renk::Siyah, 5), h.al_normal(Renk::Siyah, 6)],
        [h.al_normal(Renk::Siyah, 7), h.al_normal(Renk::Siyah, 8)],
    ];

    let mut eller: [Vec<FizikselTas>; 4] = [Vec::new(), Vec::new(), Vec::new(), Vec::new()];
    for o in 0..4 {
        eller[o].extend(gruplar[o].iter().flatten().copied());
        eller[o].extend_from_slice(&ekler[o]);
    }

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller,
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // 4 çift reddedilmeli
    assert_eq!(
        el.uygula(
            1,
            Hamle::Ac {
                diziler: gruplar[1][..4].iter().map(|c| idleri(c)).collect()
            }
        ),
        Err(KuralHatasi::YetersizCift {
            adet: 4,
            gereken: 5
        })
    );

    // Oyuncu 1: 5 çift kabul, sonra YeniDizi yasak
    el.uygula(
        1,
        Hamle::Ac {
            diziler: gruplar[1].iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    assert_eq!(el.acilislar()[1], AcilisTuru::Cift);
    assert_eq!(
        el.uygula(
            1,
            Hamle::YeniDizi {
                taslar: vec![ekler[1][0].id, ekler[1][1].id, ekler[1][0].id]
            }
        ),
        Err(KuralHatasi::CiftAcanDiziAcamaz)
    );
    el.uygula(1, Hamle::At { tas: ekler[1][0].id }).unwrap();

    // Oyuncu 2 ve 3 çiftle açar ve atar
    for o in [2usize, 3usize] {
        el.uygula(o, Hamle::DestedenCek).unwrap();
        el.uygula(
            o,
            Hamle::Ac {
                diziler: gruplar[o].iter().map(|c| idleri(c)).collect(),
            },
        )
        .unwrap();
        el.uygula(o, Hamle::At { tas: ekler[o][0].id }).unwrap();
    }

    // 4. oyuncu (0) çiftle açınca el derhal iptal!
    el.uygula(0, Hamle::DestedenCek).unwrap();
    let olaylar = el
        .uygula(
            0,
            Hamle::Ac {
                diziler: gruplar[0].iter().map(|c| idleri(c)).collect(),
            },
        )
        .unwrap();
    assert_eq!(el.durum(), ElDurumu::Bitti(Bitis::DortCiftIptal));
    assert!(olaylar.contains(&Olay::ElBitti {
        bitis: Bitis::DortCiftIptal
    }));
    assert_eq!(el_puanla(&el), [0, 0, 0, 0]);
}

#[test]
fn test_06_soldan_alinan_acilista_kullanilmali() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1);
    let kirmizi_8 = h.al_normal(Renk::Kirmizi, 8);
    let o1_kalan = h.al_normal(Renk::Siyah, 1);

    let p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let mavi_26 = vec![
        h.al_normal(Renk::Mavi, 5),
        h.al_normal(Renk::Mavi, 6),
        h.al_normal(Renk::Mavi, 7),
        h.al_normal(Renk::Mavi, 8),
    ];
    let kirmizi_567 = vec![
        h.al_normal(Renk::Kirmizi, 5),
        h.al_normal(Renk::Kirmizi, 6),
        h.al_normal(Renk::Kirmizi, 7),
    ];
    let o2_at = h.al_normal(Renk::Siyah, 2);

    let mut el2_tas = Vec::new();
    el2_tas.extend_from_slice(&p13);
    el2_tas.extend_from_slice(&p12);
    el2_tas.extend_from_slice(&mavi_26);
    el2_tas.extend_from_slice(&kirmizi_567);
    el2_tas.push(o2_at);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h.al_normal(Renk::Siyah, 3)],
            vec![kirmizi_8, o1_kalan],
            el2_tas,
            vec![h.al_normal(Renk::Siyah, 4)],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // Oyuncu 1 Kirmizi 8 atar.
    el.uygula(1, Hamle::At { tas: kirmizi_8.id }).unwrap();

    // Oyuncu 2 soldan Kirmizi 8'i alır.
    el.uygula(2, Hamle::SoldanAl).unwrap();

    // Soldan alınan kullanılmadan At reddedilir.
    assert_eq!(
        el.uygula(2, Hamle::At { tas: o2_at.id }),
        Err(KuralHatasi::SoldanAlinanKullanilmadi(kirmizi_8.id))
    );

    // Soldan alınan kullanılmadan Ac reddedilir (toplam 101 olsa bile!).
    assert_eq!(
        el.uygula(
            2,
            Hamle::Ac {
                diziler: vec![idleri(&p13), idleri(&p12), idleri(&mavi_26)],
            }
        ),
        Err(KuralHatasi::SoldanAlinanKullanilmadi(kirmizi_8.id))
    );

    // Soldan alınan Kirmizi 8 açılışın içinde kullanılınca kabul edilir (39+36+26=101).
    let mut kirmizi_5678 = idleri(&kirmizi_567);
    kirmizi_5678.push(kirmizi_8.id);
    el.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&p13), idleri(&p12), kirmizi_5678],
        },
    )
    .unwrap();
    el.uygula(2, Hamle::At { tas: o2_at.id }).unwrap();
    assert_eq!(el.sira(), 3);
}

// ---------------------------------------------------------------------------
// 7. Sıra kuralları
// ---------------------------------------------------------------------------

#[test]
fn test_07_sira_kurallari() {
    let mut rng = ChaCha8Rng::seed_from_u64(77);
    let mut el = El::yeni(&mut rng, 0);
    // Dağıtıcı 0 -> ilk oyuncu 1, çekmeden oynayabilir.
    assert_eq!(el.sira(), 1);

    // Geçersiz oyuncu
    assert_eq!(
        el.uygula(4, Hamle::DestedenCek),
        Err(KuralHatasi::GecersizOyuncu(4))
    );

    // Sırası olmayan oyuncu
    assert_eq!(
        el.uygula(2, Hamle::DestedenCek),
        Err(KuralHatasi::SiraSendeDegil {
            sira: 1,
            istenen: 2
        })
    );

    // İlk oyuncu 22 taşla zaten çekmiş sayılır; tekrar çekemez.
    assert_eq!(
        el.uygula(1, Hamle::DestedenCek),
        Err(KuralHatasi::ZatenCektin)
    );
    assert_eq!(el.uygula(1, Hamle::SoldanAl), Err(KuralHatasi::ZatenCektin));

    // İlk oyuncu çekmeden doğrudan taş atabilir.
    let o1_tas = el.eller()[1][0].id;
    el.uygula(1, Hamle::At { tas: o1_tas }).unwrap();
    assert_eq!(el.sira(), 2);
    assert_eq!(el.tur_asamasi(), TurAsamasi::Cekme);

    // Oyuncu 2 çekmeden atamaz.
    let o2_tas = el.eller()[2][0].id;
    assert_eq!(
        el.uygula(2, Hamle::At { tas: o2_tas }),
        Err(KuralHatasi::OnceCekmelisin)
    );

    // Oyuncu 2 bir kez çeker, ikinci kez çekemez.
    el.uygula(2, Hamle::DestedenCek).unwrap();
    assert_eq!(
        el.uygula(2, Hamle::DestedenCek),
        Err(KuralHatasi::ZatenCektin)
    );
    assert_eq!(el.uygula(2, Hamle::SoldanAl), Err(KuralHatasi::ZatenCektin));
}

// ---------------------------------------------------------------------------
// 8. İşleme kuralları
// ---------------------------------------------------------------------------

#[test]
fn test_08_isleme_kurallari() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let okey_ft = h.al_normal(Renk::Sari, 2);

    // Oyuncu 1 açılış dizileri: 13x3 (39) + 12x3 (36) + Mavi 10-11-[okey] (36) = 111
    let p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let s_okeyli = vec![
        h.al_normal(Renk::Mavi, 10),
        h.al_normal(Renk::Mavi, 11),
        okey_ft,
    ];
    let o1_at = h.al_normal(Renk::Siyah, 1);
    let o1_kalan = h.al_normal(Renk::Siyah, 2);

    // Oyuncu 2 (açmamış): Kirmizi 13 (p13'e uyan) taşı var
    let kirmizi_13 = h.al_normal(Renk::Kirmizi, 13);
    let o2_at = h.al_normal(Renk::Siyah, 3);

    // Oyuncu 3 (çiftle açacak): Mavi 12 (okeyli seriye uyacak) + Siyah 5 (uymayacak) + Kirmizi 12 (p12'ye uyacak) + Kirmizi 13 (2. kopya)
    let o3_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
        vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
        vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
        vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
        vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
    ];
    let mavi_12_isle = h.al_normal(Renk::Mavi, 12);
    let kirmizi_12_isle = h.al_normal(Renk::Kirmizi, 12);
    let kirmizi_13_isle = h.al_normal(Renk::Kirmizi, 13);
    let uymayan_tas = h.al_normal(Renk::Siyah, 7);
    let o3_at = h.al_normal(Renk::Siyah, 6);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&p12);
    el1.extend_from_slice(&s_okeyli);
    el1.push(o1_at);
    el1.push(o1_kalan);

    let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
    el3.push(mavi_12_isle);
    el3.push(kirmizi_12_isle);
    el3.push(kirmizi_13_isle);
    el3.push(uymayan_tas);
    el3.push(o3_at);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h.al_normal(Renk::Siyah, 8), h.al_normal(Renk::Siyah, 9)],
            el1,
            vec![kirmizi_13, o2_at],
            el3,
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // Oyuncu 1 açar (masa indeksleri: 0=p13, 1=p12, 2=s_okeyli) ve atar.
    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p13), idleri(&p12), idleri(&s_okeyli)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    // Oyuncu 2 açmamış -> işleyemez!
    el.uygula(2, Hamle::DestedenCek).unwrap();
    assert_eq!(
        el.uygula(
            2,
            Hamle::Isle {
                masa_dizi: 0,
                tas: kirmizi_13.id
            }
        ),
        Err(KuralHatasi::AcilmamisOyuncu)
    );
    el.uygula(2, Hamle::At { tas: o2_at.id }).unwrap();

    // Oyuncu 3 çiftle açar; masadaki başkasının dizilerine işleyebilir.
    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(
        3,
        Hamle::Ac {
            diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();

    // Çift dizisine (indeks 3) işleme reddedilir.
    assert_eq!(
        el.uygula(
            3,
            Hamle::Isle {
                masa_dizi: 3,
                tas: uymayan_tas.id
            }
        ),
        Err(KuralHatasi::CifteIslenemez)
    );

    // Diziyi bozan taş reddedilir.
    assert_eq!(
        el.uygula(
            3,
            Hamle::Isle {
                masa_dizi: 0,
                tas: uymayan_tas.id
            }
        ),
        Err(KuralHatasi::IslemeBasarisiz)
    );

    // Geçerli işleme: Kirmizi 13 -> 13 perine (4'lü per olur).
    el.uygula(
        3,
        Hamle::Isle {
            masa_dizi: 0,
            tas: kirmizi_13_isle.id,
        },
    )
    .unwrap();
    assert_eq!(el.masa_dizileri()[0].dizi.deger, 52);

    // Yeni kural: Mavi 12 -> Mavi 10-11-[okey(12)] serisine Isle ile gönderilince okey 13'e kaymaz;
    // otomatik OkeyAl uygulanır: dizi 10-11-12 (değer 33, 3 taş) olur ve okey oyuncu 3'ün eline geçer.
    let okey_al_olaylar = el
        .uygula(
            3,
            Hamle::Isle {
                masa_dizi: 2,
                tas: mavi_12_isle.id,
            },
        )
        .unwrap();
    assert_eq!(el.masa_dizileri()[2].dizi.deger, 33);
    assert_eq!(el.masa_dizileri()[2].taslar.len(), 3);
    assert!(el.eller()[3].iter().any(|ft| ft.id == okey_ft.id));
    assert!(okey_al_olaylar.iter().any(|o| matches!(
        o,
        Olay::OkeyAlindi {
            oyuncu: 3,
            masa_dizi: 2,
            konan_tas,
            alinan_okey,
            ..
        } if *konan_tas == mavi_12_isle.id && *alinan_okey == okey_ft.id
    )));

    // Kirmizi 12 -> 12 perine.
    el.uygula(
        3,
        Hamle::Isle {
            masa_dizi: 1,
            tas: kirmizi_12_isle.id,
        },
    )
    .unwrap();
    assert_eq!(el.masa_dizileri()[1].dizi.deger, 48);

    tas_korunumu_dogrula(&el);
}

// ---------------------------------------------------------------------------
// 9. Cezalar: işlek taş atma +101, okey atma +101, bitiş taşında ceza yok
// ---------------------------------------------------------------------------

#[test]
fn test_09_cezalar() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let okey_1 = h.al_normal(Renk::Sari, 2);
    let okey_2 = h.al_normal(Renk::Sari, 2);

    // Oyuncu 1 açacak: 13x3 (39) + 12x3 (36) + Kirmizi 5-6-7-8 (26) = 101
    let p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let s26 = vec![
        h.al_normal(Renk::Kirmizi, 5),
        h.al_normal(Renk::Kirmizi, 6),
        h.al_normal(Renk::Kirmizi, 7),
        h.al_normal(Renk::Kirmizi, 8),
    ];
    let o1_normal_at = h.al_normal(Renk::Mavi, 1);
    let o1_bitis_okey = okey_2; // Son taş olarak atılacak -> ceza yok!

    // Oyuncu 2 (açmamış): Kirmizi 13 (işlek taş!) atacak -> +101 IslekTasAtma
    let islek_tas = h.al_normal(Renk::Kirmizi, 13);
    let o2_kalan = h.al_normal(Renk::Mavi, 3);

    // Oyuncu 3 (açmamış): okey_1 atacak -> yalnız tek +101 OkeyAtma (hem okey hem işlek değil!)
    let o3_kalan = h.al_normal(Renk::Mavi, 4);

    // Oyuncu 0: normal taş atar
    let o0_at = h.al_normal(Renk::Mavi, 5);
    let o0_kalan = h.al_normal(Renk::Mavi, 6);

    // Destenin üstünden çekilecekler (pop sırası: sondaki ilk çekilir):
    // 1. çekim (oyuncu 2), 2. çekim (oyuncu 3), 3. çekim (oyuncu 0), 4. çekim (oyuncu 1 -> Kirmizi 9, s26'ya işleyecek!)
    let kirmizi_9 = h.al_normal(Renk::Kirmizi, 9);
    let d_o0 = h.al_normal(Renk::Siyah, 1);
    let d_o3 = h.al_normal(Renk::Siyah, 2);
    let d_o2 = h.al_normal(Renk::Siyah, 3);

    let mut deste = h.kalan_hepsi();
    deste.push(kirmizi_9);
    deste.push(d_o0);
    deste.push(d_o3);
    deste.push(d_o2);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&p12);
    el1.extend_from_slice(&s26);
    el1.push(o1_normal_at);
    el1.push(o1_bitis_okey);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![o0_at, o0_kalan],
            el1,
            vec![islek_tas, o2_kalan],
            vec![okey_1, o3_kalan],
        ],
        deste,
    })
    .unwrap();

    // Oyuncu 1 açar ve normal taş atar (ceza yok)
    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_normal_at.id }).unwrap();
    assert!(el.cezalar().is_empty());

    // Oyuncu 2 işlek taş (Kirmizi 13) atar -> +101 IslekTasAtma
    el.uygula(2, Hamle::DestedenCek).unwrap();
    let ol2 = el.uygula(2, Hamle::At { tas: islek_tas.id }).unwrap();
    assert!(ol2.iter().any(|o| matches!(
        o,
        Olay::CezaKesildi(c) if c.oyuncu == 2 && c.tur == CezaTuru::IslekTasAtma && c.puan == 101
    )));

    // Oyuncu 3 okey atar -> yalnız tek +101 OkeyAtma
    el.uygula(3, Hamle::DestedenCek).unwrap();
    let ol3 = el.uygula(3, Hamle::At { tas: okey_1.id }).unwrap();
    let o3_ceza_sayisi = ol3
        .iter()
        .filter(|o| matches!(o, Olay::CezaKesildi(_)))
        .count();
    assert_eq!(o3_ceza_sayisi, 1);
    assert!(ol3.iter().any(|o| matches!(
        o,
        Olay::CezaKesildi(c) if c.oyuncu == 3 && c.tur == CezaTuru::OkeyAtma && c.puan == 101
    )));

    // Oyuncu 0 normal taş atar
    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: o0_at.id }).unwrap();

    // Oyuncu 1 Kirmizi 9'u çeker, s26'ya işler ve son taş olarak OKEY atıp biter -> bitiş taşında ceza YOK!
    el.uygula(1, Hamle::DestedenCek).unwrap();
    el.uygula(
        1,
        Hamle::Isle {
            masa_dizi: 2,
            tas: kirmizi_9.id,
        },
    )
    .unwrap();
    let ol_bit = el
        .uygula(
            1,
            Hamle::At {
                tas: o1_bitis_okey.id,
            },
        )
        .unwrap();
    assert!(ol_bit
        .iter()
        .all(|o| !matches!(o, Olay::CezaKesildi(_))));
    assert_eq!(
        el.durum(),
        ElDurumu::Bitti(Bitis::OyuncuBitti {
            kazanan: 1,
            tur: BitisTuru::Okeyle
        })
    );
    // Toplamda yalnız 2 ceza (oyuncu 2 ve 3) olmalı; oyuncu 1'de ceza yok.
    assert_eq!(el.cezalar().len(), 2);
}

// ---------------------------------------------------------------------------
// 10. Puanlama (GDD 6.8 her satırı + Oyun çoklu el ve beraberlik)
// ---------------------------------------------------------------------------

fn kur_ve_oyna_normal_veya_okeyle(okeyle_bitir: bool) -> El {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    // Oyuncu 1 (biten, seri/per açmış)
    let o1_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o1_p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let o1_s26 = vec![
        h.al_normal(Renk::Kirmizi, 5),
        h.al_normal(Renk::Kirmizi, 6),
        h.al_normal(Renk::Kirmizi, 7),
        h.al_normal(Renk::Kirmizi, 8),
    ];
    let o1_at = h.al_normal(Renk::Mavi, 1);
    let o1_bitis = if okeyle_bitir {
        h.al_normal(Renk::Sari, 2) // gerçek okey
    } else {
        h.al_normal(Renk::Siyah, 1)
    };

    // Oyuncu 2 (seri/per açmış; kalan = okey(101) + sahte_okey(2) + Siyah 5(5) = 108)
    let o2_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o2_p11 = vec![
        h.al_normal(Renk::Sari, 11),
        h.al_normal(Renk::Mavi, 11),
        h.al_normal(Renk::Siyah, 11),
    ];
    let o2_s30 = vec![
        h.al_normal(Renk::Mavi, 6),
        h.al_normal(Renk::Mavi, 7),
        h.al_normal(Renk::Mavi, 8),
        h.al_normal(Renk::Mavi, 9),
    ];
    let o2_kalan_okey = h.al_normal(Renk::Sari, 2); // 101
    let o2_kalan_sahte = h.al_sahte(); // 2 (okey sayısı)
    let o2_kalan_5 = h.al_normal(Renk::Siyah, 5); // 5

    // Oyuncu 3 (çift açmış; kalan = Siyah 9 = 9)
    let o3_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
        vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
        vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
        vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
        vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
    ];
    let o3_kalan_9 = h.al_normal(Renk::Siyah, 9);

    // Oyuncu 0 (açmamış)
    let o0_kalan = h.al_normal(Renk::Siyah, 8);

    // Desteden çekilecekler (sondan pop):
    // o2 -> Siyah 3 (geri atacak), o3 -> Siyah 7 (geri atacak), o0 -> Siyah 6 (geri atacak), o1 -> Mavi 10 (işleyecek)
    let d_o1 = h.al_normal(Renk::Mavi, 10);
    let d_o0 = h.al_normal(Renk::Siyah, 6);
    let d_o3 = h.al_normal(Renk::Siyah, 7);
    let d_o2 = h.al_normal(Renk::Siyah, 3);

    let mut deste = h.kalan_hepsi();
    deste.push(d_o1);
    deste.push(d_o0);
    deste.push(d_o3);
    deste.push(d_o2);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&o1_p13);
    el1.extend_from_slice(&o1_p12);
    el1.extend_from_slice(&o1_s26);
    el1.push(o1_at);
    el1.push(o1_bitis);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&o2_p13);
    el2.extend_from_slice(&o2_p11);
    el2.extend_from_slice(&o2_s30);
    el2.push(o2_kalan_okey);
    el2.push(o2_kalan_sahte);
    el2.push(o2_kalan_5);

    let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
    el3.push(o3_kalan_9);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [vec![o0_kalan], el1, el2, el3],
        deste,
    })
    .unwrap();

    // Tur 1: Oyuncu 1 açar ve atar
    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&o1_p13), idleri(&o1_p12), idleri(&o1_s26)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    // Oyuncu 2 çeker (d_o2), açar (indeks 3,4,5; 5 = Mavi 6-7-8-9) ve d_o2'yi atar
    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&o2_p13), idleri(&o2_p11), idleri(&o2_s30)],
        },
    )
    .unwrap();
    el.uygula(2, Hamle::At { tas: d_o2.id }).unwrap();

    // Oyuncu 3 çeker (d_o3), çiftle açar, d_o3'ü atar
    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(
        3,
        Hamle::Ac {
            diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(3, Hamle::At { tas: d_o3.id }).unwrap();

    // Oyuncu 0 açmaz, d_o0'ı çeker ve geri atar
    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: d_o0.id }).unwrap();

    // Oyuncu 1 d_o1'i (Mavi 10) çeker, masa dizisi 5'e (Mavi 6-7-8-9) işler ve son taşı atar!
    el.uygula(1, Hamle::DestedenCek).unwrap();
    el.uygula(
        1,
        Hamle::Isle {
            masa_dizi: 5,
            tas: d_o1.id,
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_bitis.id }).unwrap();
    assert_eq!(
        el.cezalar(),
        &[Ceza {
            oyuncu: 2,
            tur: CezaTuru::Islenen,
            puan: 100,
        }]
    );
    el
}

fn kur_ve_oyna_ciftle(okeyle_bitir: bool) -> El {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    let o1_ciftler = vec![
        vec![h.al_normal(Renk::Sari, 3), h.al_normal(Renk::Sari, 3)],
        vec![h.al_normal(Renk::Sari, 4), h.al_normal(Renk::Sari, 4)],
        vec![h.al_normal(Renk::Sari, 5), h.al_normal(Renk::Sari, 5)],
        vec![h.al_normal(Renk::Sari, 6), h.al_normal(Renk::Sari, 6)],
        vec![h.al_normal(Renk::Sari, 7), h.al_normal(Renk::Sari, 7)],
    ];
    let o1_at = h.al_normal(Renk::Mavi, 1);
    let o1_bitis = if okeyle_bitir {
        h.al_normal(Renk::Sari, 2)
    } else {
        h.al_normal(Renk::Siyah, 1)
    };

    // Oyuncu 2 (seri/per açmış; kalan = Siyah 10 = 10)
    let o2_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o2_p11 = vec![
        h.al_normal(Renk::Sari, 11),
        h.al_normal(Renk::Mavi, 11),
        h.al_normal(Renk::Siyah, 11),
    ];
    let o2_s30 = vec![
        h.al_normal(Renk::Mavi, 6),
        h.al_normal(Renk::Mavi, 7),
        h.al_normal(Renk::Mavi, 8),
        h.al_normal(Renk::Mavi, 9),
    ];
    let o2_kalan = h.al_normal(Renk::Siyah, 10);

    // Oyuncu 3 (çift açmış; kalan = Siyah 8 = 8)
    let o3_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
        vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
        vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
        vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
        vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
    ];
    let o3_kalan = h.al_normal(Renk::Siyah, 8);

    // Oyuncu 0 (açmamış)
    let o0_kalan = h.al_normal(Renk::Siyah, 9);

    let d_o1 = h.al_normal(Renk::Mavi, 10);
    let d_o0 = h.al_normal(Renk::Siyah, 6);
    let d_o3 = h.al_normal(Renk::Siyah, 7);
    let d_o2 = h.al_normal(Renk::Siyah, 3);

    let mut deste = h.kalan_hepsi();
    deste.push(d_o1);
    deste.push(d_o0);
    deste.push(d_o3);
    deste.push(d_o2);

    let mut el1: Vec<FizikselTas> = o1_ciftler.iter().flatten().copied().collect();
    el1.push(o1_at);
    el1.push(o1_bitis);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&o2_p13);
    el2.extend_from_slice(&o2_p11);
    el2.extend_from_slice(&o2_s30);
    el2.push(o2_kalan);

    let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
    el3.push(o3_kalan);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [vec![o0_kalan], el1, el2, el3],
        deste,
    })
    .unwrap();

    // Oyuncu 1 çiftle açar (masa indeks 0..5) ve atar
    el.uygula(
        1,
        Hamle::Ac {
            diziler: o1_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    // Oyuncu 2 seri/per açar (masa indeks 5, 6, 7; 7 = Mavi 6-7-8-9)
    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&o2_p13), idleri(&o2_p11), idleri(&o2_s30)],
        },
    )
    .unwrap();
    el.uygula(2, Hamle::At { tas: d_o2.id }).unwrap();

    // Oyuncu 3 çiftle açar
    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(
        3,
        Hamle::Ac {
            diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(3, Hamle::At { tas: d_o3.id }).unwrap();

    // Oyuncu 0 açmaz
    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: d_o0.id }).unwrap();

    // Oyuncu 1 d_o1'i (Mavi 10) çeker, masa dizisi 7'ye işler ve bitirir
    el.uygula(1, Hamle::DestedenCek).unwrap();
    el.uygula(
        1,
        Hamle::Isle {
            masa_dizi: 7,
            tas: d_o1.id,
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_bitis.id }).unwrap();
    assert_eq!(
        el.cezalar(),
        &[Ceza {
            oyuncu: 2,
            tur: CezaTuru::Islenen,
            puan: 100,
        }]
    );
    el
}

fn kur_ve_oyna_elden(okeyle_bitir: bool) -> El {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    // Oyuncu 1 ilk turda açmaz; 2. turda tek seferde tüm elini indirip biter!
    let o1_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o1_p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let o1_s26 = vec![
        h.al_normal(Renk::Kirmizi, 5),
        h.al_normal(Renk::Kirmizi, 6),
        h.al_normal(Renk::Kirmizi, 7),
        h.al_normal(Renk::Kirmizi, 8),
    ];
    let o1_ilk_at = h.al_normal(Renk::Mavi, 1);

    // Oyuncu 2 (seri/per açmış)
    let o2_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o2_p11 = vec![
        h.al_normal(Renk::Sari, 11),
        h.al_normal(Renk::Mavi, 11),
        h.al_normal(Renk::Siyah, 11),
    ];
    let o2_s30 = vec![
        h.al_normal(Renk::Mavi, 6),
        h.al_normal(Renk::Mavi, 7),
        h.al_normal(Renk::Mavi, 8),
        h.al_normal(Renk::Mavi, 9),
    ];
    let o2_kalan = h.al_normal(Renk::Siyah, 10);

    // Oyuncu 3 (çift açmış)
    let o3_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
        vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
        vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
        vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
        vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
    ];
    let o3_kalan = h.al_normal(Renk::Siyah, 8);

    // Oyuncu 0 (açmamış)
    let o0_kalan = h.al_normal(Renk::Siyah, 9);

    let d_o1_bitis = if okeyle_bitir {
        h.al_normal(Renk::Sari, 2)
    } else {
        h.al_normal(Renk::Siyah, 1)
    };
    let d_o0 = h.al_normal(Renk::Siyah, 6);
    let d_o3 = h.al_normal(Renk::Siyah, 7);
    let d_o2 = h.al_normal(Renk::Siyah, 3);

    let mut deste = h.kalan_hepsi();
    deste.push(d_o1_bitis);
    deste.push(d_o0);
    deste.push(d_o3);
    deste.push(d_o2);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&o1_p13);
    el1.extend_from_slice(&o1_p12);
    el1.extend_from_slice(&o1_s26);
    el1.push(o1_ilk_at);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&o2_p13);
    el2.extend_from_slice(&o2_p11);
    el2.extend_from_slice(&o2_s30);
    el2.push(o2_kalan);

    let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
    el3.push(o3_kalan);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [vec![o0_kalan], el1, el2, el3],
        deste,
    })
    .unwrap();

    // Oyuncu 1 ilk turda açmadan taş atar
    el.uygula(1, Hamle::At { tas: o1_ilk_at.id }).unwrap();

    // Oyuncu 2 seri/per açar
    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&o2_p13), idleri(&o2_p11), idleri(&o2_s30)],
        },
    )
    .unwrap();
    el.uygula(2, Hamle::At { tas: d_o2.id }).unwrap();

    // Oyuncu 3 çift açar
    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(
        3,
        Hamle::Ac {
            diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(3, Hamle::At { tas: d_o3.id }).unwrap();

    // Oyuncu 0 açmaz
    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: d_o0.id }).unwrap();

    // Oyuncu 1 d_o1_bitis'i çeker, ilk kez bu turda açıp tüm elini indirir ve son taşı atar -> Elden!
    el.uygula(1, Hamle::DestedenCek).unwrap();
    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&o1_p13), idleri(&o1_p12), idleri(&o1_s26)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: d_o1_bitis.id }).unwrap();
    assert!(el.cezalar().is_empty());
    el
}

#[test]
fn test_10_puanlama_tablosu_tum_satirlar() {
    use okey_kural::puan::el_ham_puanlari;

    // 1) Normal bitiş: ham [202, -101, 108, 18] + oyuncu 2'ye +100 Islenen (Mavi 10)
    let el_norm = kur_ve_oyna_normal_veya_okeyle(false);
    assert_eq!(
        el_norm.durum(),
        ElDurumu::Bitti(Bitis::OyuncuBitti {
            kazanan: 1,
            tur: BitisTuru::Normal
        })
    );
    assert_eq!(el_ham_puanlari(&el_norm), [202, -101, 108, 18]);
    assert_eq!(el_puanla(&el_norm), [202, -101, 208, 18]);

    // 2) Okeyle bitiş: ham [404, -202, 216, 36] + oyuncu 2'ye +100 Islenen
    let el_ok = kur_ve_oyna_normal_veya_okeyle(true);
    assert_eq!(
        el_ok.durum(),
        ElDurumu::Bitti(Bitis::OyuncuBitti {
            kazanan: 1,
            tur: BitisTuru::Okeyle
        })
    );
    assert_eq!(el_ham_puanlari(&el_ok), [404, -202, 216, 36]);
    assert_eq!(el_puanla(&el_ok), [404, -202, 316, 36]);

    // 3) Çiftle bitiş (normal taş): ham [404, -202, 20, 32] + oyuncu 2'ye +100 Islenen
    let el_cift = kur_ve_oyna_ciftle(false);
    assert_eq!(
        el_cift.durum(),
        ElDurumu::Bitti(Bitis::OyuncuBitti {
            kazanan: 1,
            tur: BitisTuru::Ciftle
        })
    );
    assert_eq!(el_ham_puanlari(&el_cift), [404, -202, 20, 32]);
    assert_eq!(el_puanla(&el_cift), [404, -202, 120, 32]);

    // 4) Çiftle + okeyle: ham [404, -404, 40, 64] + oyuncu 2'ye +100 Islenen
    let el_cift_ok = kur_ve_oyna_ciftle(true);
    assert_eq!(
        el_cift_ok.durum(),
        ElDurumu::Bitti(Bitis::OyuncuBitti {
            kazanan: 1,
            tur: BitisTuru::CiftleOkeyle
        })
    );
    assert_eq!(el_ham_puanlari(&el_cift_ok), [404, -404, 40, 64]);
    assert_eq!(el_puanla(&el_cift_ok), [404, -404, 140, 64]);

    // 5) Elden (normal taş): biten -202, herkes 404
    let el_elden = kur_ve_oyna_elden(false);
    assert_eq!(
        el_elden.durum(),
        ElDurumu::Bitti(Bitis::OyuncuBitti {
            kazanan: 1,
            tur: BitisTuru::Elden
        })
    );
    assert_eq!(el_puanla(&el_elden), [404, -202, 404, 404]);

    // 6) Elden + okeyle: biten -404, herkes 808
    let el_elden_ok = kur_ve_oyna_elden(true);
    assert_eq!(
        el_elden_ok.durum(),
        ElDurumu::Bitti(Bitis::OyuncuBitti {
            kazanan: 1,
            tur: BitisTuru::EldenOkeyle
        })
    );
    assert_eq!(el_puanla(&el_elden_ok), [808, -404, 808, 808]);
}

#[test]
fn test_10_oyun_puan_defteri_ve_beraberlik() {
    let mut rng = ChaCha8Rng::seed_from_u64(101);
    let vars = Oyun::varsayilan(&mut rng);
    assert_eq!(vars.el_sayisi(), VARSAYILAN_EL_SAYISI);
    assert!(!vars.bitti_mi());
    assert_eq!(vars.kazanan(), None);

    // 2 ellik oyunda beraberlik testi:
    // El 1'de oyuncu 1 elden biter -> [-202, 404] yerine oyuncular: o0=404, o1=-202, o2=404, o3=404
    // El 2'de oyuncu 2 elden biter -> o0=404, o1=404, o2=-202, o3=404
    // Toplamlar: o0=808, o1=202, o2=202, o3=808 -> o1 ve o2 berabere (202), son eli bitiren o2 üstün!
    let mut oyun = Oyun::bos(2, 0).unwrap();

    // El 1: oyuncu 1 elden biter (dağıtıcı 0)
    let el1 = kur_ve_oyna_elden(false);
    let k1 = oyun.biten_el_kaydet(&el1).unwrap();
    assert_eq!(k1.toplam_puanlar, [404, -202, 404, 404]);
    assert_eq!(oyun.sonraki_dagitici(), 1);
    assert!(!oyun.bitti_mi());

    // El 2: dağıtıcı 1 -> ilk oyuncu 2 hemen tek turda elden biter!
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1);
    let p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let s26 = vec![
        h.al_normal(Renk::Kirmizi, 5),
        h.al_normal(Renk::Kirmizi, 6),
        h.al_normal(Renk::Kirmizi, 7),
        h.al_normal(Renk::Kirmizi, 8),
    ];
    let bitis_tas = h.al_normal(Renk::Siyah, 1);

    let mut el2_taslari = Vec::new();
    el2_taslari.extend_from_slice(&p13);
    el2_taslari.extend_from_slice(&p12);
    el2_taslari.extend_from_slice(&s26);
    el2_taslari.push(bitis_tas);

    let mut el2 = El::kurulumdan(ElKurulum {
        dagitici: 1,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h.al_normal(Renk::Mavi, 3)],
            vec![h.al_normal(Renk::Mavi, 4)],
            el2_taslari,
            vec![h.al_normal(Renk::Mavi, 5)],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();
    el2.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
        },
    )
    .unwrap();
    el2.uygula(2, Hamle::At { tas: bitis_tas.id }).unwrap();

    let k2 = oyun.biten_el_kaydet(&el2).unwrap();
    assert_eq!(k2.toplam_puanlar, [404, 404, -202, 404]);
    assert!(oyun.bitti_mi());
    assert_eq!(oyun.toplamlar(), &[808, 202, 202, 808]);
    assert_eq!(oyun.son_bitiren(), Some(2));
    assert_eq!(oyun.kazanan(), Some(2));
    assert_eq!(oyun.el_gecmisi().len(), 2);
}

// ---------------------------------------------------------------------------
// 11. Deste bitişi: puansız, okey tutan +101, aynı dağıtıcı yeniden dağıtır
// ---------------------------------------------------------------------------

#[test]
fn test_11_deste_bitisi() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let okey = TasDegeri {
        renk: Renk::Sari,
        sayi: 2,
    };

    // Oyuncu 0: 1 okey + 1 normal
    let o0_okey = h.al_normal(Renk::Sari, 2);
    let o0_norm = h.al_okey_olmayan(okey, 1);

    // Oyuncu 1: okey yok (1 sahte okey + 1 normal) -> 0 puan almalı!
    let o1_sahte = h.al_sahte();
    let o1_norm = h.al_okey_olmayan(okey, 1);

    // Oyuncu 2: 1 okey + 1 normal
    let o2_okey = h.al_normal(Renk::Sari, 2);
    let o2_norm = h.al_okey_olmayan(okey, 1);

    // Oyuncu 3: okey yok
    let o3_norm = h.al_okey_olmayan(okey, 2);

    // Destede yalnız 1 taş olsun (okey değil)
    let son_deste_tasi = h.al_okey_olmayan(okey, 1);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 2,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![o0_okey, o0_norm[0]],
            vec![o1_sahte, o1_norm[0]],
            vec![o2_okey, o2_norm[0]],
            o3_norm.clone(),
        ],
        deste: son_deste_tasi.clone(),
    })
    .unwrap();

    // Dağıtıcı 2 -> ilk oyuncu 3 atar.
    el.uygula(3, Hamle::At { tas: o3_norm[0].id }).unwrap();
    // Oyuncu 0 son deste taşını çeker ve geri atar (okey elinde kalır).
    // Deste boşaldığı için atış anında sıra devredilmeden el otomatik DesteBitti ile biter.
    el.uygula(0, Hamle::DestedenCek).unwrap();
    assert!(el.deste().is_empty());
    let olaylar = el
        .uygula(
            0,
            Hamle::At {
                tas: son_deste_tasi[0].id,
            },
        )
        .unwrap();
    assert_eq!(el.durum(), ElDurumu::Bitti(Bitis::DesteBitti));
    assert_eq!(el.sira(), 0);
    assert_eq!(
        olaylar,
        vec![
            Olay::Atildi {
                oyuncu: 0,
                tas: son_deste_tasi[0].id,
            },
            Olay::ElBitti {
                bitis: Bitis::DesteBitti,
            },
        ]
    );
    assert_eq!(el.uygula(1, Hamle::SoldanAl), Err(KuralHatasi::ElBitti));
    assert_eq!(el.uygula(1, Hamle::SoldanAlma), Err(KuralHatasi::ElBitti));

    // Hiçbir oyuncu açmadı: 202 taban + elinde gerçek okey tutan açmamış oyunculara (0 ve 2) +101.
    // Oyuncu 1'deki sahte okey gerçek okey sayılmaz -> 202.
    assert_eq!(el_puanla(&el), [303, 202, 303, 202]);

    // Oyun içinde kaydedilince dağıtıcı bir sonraki oyuncuya (sagdaki(2) == 3) geçer; el sayacı artmaz.
    let mut oyun = Oyun::bos(5, 2).unwrap();
    oyun.biten_el_kaydet(&el).unwrap();
    assert_eq!(oyun.toplamlar(), &[303, 202, 303, 202]);
    assert_eq!(oyun.sonraki_dagitici(), 3);
    assert_eq!(oyun.tamamlanan_el_sayisi(), 0);
}

// ---------------------------------------------------------------------------
// Görünüm, yancı görünümü, izleyici görünümü ve Serialize doğrulaması
// ---------------------------------------------------------------------------

#[test]
fn test_gorunum_ve_serialize() {
    assert_serialize::<OyuncuGorunumu>();
    assert_serialize::<YanciGorunumu>();
    assert_serialize::<IzleyiciGorunumu>();

    let mut rng = ChaCha8Rng::seed_from_u64(55);
    let el = El::yeni(&mut rng, 0);

    for o in 0..OYUNCU_SAYISI {
        let g = gorunum(&el, o).unwrap();
        assert_eq!(g.oyuncu, o);
        assert_eq!(g.el, el.eller()[o]);
        assert_eq!(g.masa.deste_sayisi, 20);
        assert_eq!(g.masa.sira, 1);
        assert_eq!(g.masa.el_sayilari, [21, 22, 21, 21]);

        let y = yanci_gorunumu(&el, o).unwrap();
        assert_eq!(y.izlenen, o);
        assert_eq!(y.izlenen_el, el.eller()[o]);
        assert_eq!(y.masa, g.masa);
    }

    let iz = izleyici_gorunumu(&el);
    assert_eq!(iz.masa.deste_sayisi, 20);

    assert_eq!(gorunum(&el, 4), Err(KuralHatasi::GecersizOyuncu(4)));
    assert_eq!(yanci_gorunumu(&el, 4), Err(KuralHatasi::GecersizOyuncu(4)));
}

// ---------------------------------------------------------------------------
// 12. Soldan alınan taşı geri bırakma
// ---------------------------------------------------------------------------

#[test]
fn test_12_soldan_geri_birakma() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let o1_at = h.al_normal(Renk::Kirmizi, 5);
    let o1_kalan = h.al_normal(Renk::Siyah, 1);
    let o2_tas1 = h.al_normal(Renk::Mavi, 3);
    let o2_tas2 = h.al_normal(Renk::Siyah, 9);
    let o0_tas = h.al_normal(Renk::Mavi, 4);
    let o3_tas = h.al_normal(Renk::Mavi, 5);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![o0_tas],
            vec![o1_at, o1_kalan],
            vec![o2_tas1, o2_tas2],
            vec![o3_tas],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // Oyuncu 1 açmadan Kirmizi 5 atar.
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();
    assert_eq!(el.sira(), 2);

    // Açmamış oyuncu 2 kullanamayacağı taşı soldan alır.
    let al_olaylar = el.uygula(2, Hamle::SoldanAl).unwrap();
    assert_eq!(
        al_olaylar,
        vec![Olay::SoldanAlindi {
            oyuncu: 2,
            tas: o1_at.id
        }]
    );
    assert!(!el.soldan_alinan_kullanildi_mi(2));
    assert!(el.soldan_geri_birakabilir_mi(2));
    assert!(gorunum(&el, 2).unwrap().soldan_geri_birakabilir);

    // Soldan alınan kullanılmadan At reddedilir.
    assert_eq!(
        el.uygula(2, Hamle::At { tas: o2_tas1.id }),
        Err(KuralHatasi::SoldanAlinanKullanilmadi(o1_at.id))
    );
    assert_eq!(
        el.uygula(2, Hamle::At { tas: o1_at.id }),
        Err(KuralHatasi::SoldanAlinanKullanilmadi(o1_at.id))
    );

    // SoldanGeriBirak kabul edilir; taş soldaki oyuncunun son atığına geri döner ve +101 SoldanAlamadi cezası kesilir.
    let beklenen_ceza = Ceza {
        oyuncu: 2,
        tur: CezaTuru::SoldanAlamadi,
        puan: 101,
    };
    let geri_olaylar = el.uygula(2, Hamle::SoldanGeriBirak).unwrap();
    assert_eq!(
        geri_olaylar,
        vec![
            Olay::SoldanGeriBirakildi {
                oyuncu: 2,
                tas: o1_at.id
            },
            Olay::CezaKesildi(beklenen_ceza),
        ]
    );
    assert_eq!(el.tur_asamasi(), TurAsamasi::Cekme);
    assert_eq!(el.atiklar()[1].last().map(|ft| ft.id), Some(o1_at.id));
    assert_eq!(el.soldan_alinan_bekleyen(), None);
    assert!(!el.soldan_geri_birakabilir_mi(2));
    assert!(!gorunum(&el, 2).unwrap().soldan_geri_birakabilir);
    assert!(gorunum(&el, 2).unwrap().soldan_geri_birakti);
    assert_eq!(el.cezalar(), &[beklenen_ceza]);
    tas_korunumu_dogrula(&el);

    // Aynı turda tekrar SoldanAl ve At reddedilir.
    assert_eq!(
        el.uygula(2, Hamle::SoldanAl),
        Err(KuralHatasi::SoldanTekrarAlinamaz)
    );
    assert_eq!(
        el.uygula(2, Hamle::SoldanGeriBirak),
        Err(KuralHatasi::SoldanGeriBirakilamaz)
    );
    assert_eq!(
        el.uygula(2, Hamle::At { tas: o2_tas1.id }),
        Err(KuralHatasi::OnceCekmelisin)
    );

    // DestedenCek ve ardından At kabul edilir; SoldanAlamadi cezası korunur.
    let cek_olaylar = el.uygula(2, Hamle::DestedenCek).unwrap();
    assert!(matches!(
        cek_olaylar[0],
        Olay::DestedenCekildi { oyuncu: 2, .. }
    ));
    el.uygula(2, Hamle::At { tas: o2_tas1.id }).unwrap();
    assert_eq!(el.sira(), 3);
    assert_eq!(el.cezalar(), &[beklenen_ceza]);
    tas_korunumu_dogrula(&el);
}

#[test]
fn test_12_soldan_geri_birakma_deste_bos_ve_isleme_engeli() {
    // 1) Deste boşken geri bırakma -> +101 ceza + yalnız DestedenCek yapılabilir ve o DesteBitti üretir.
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1);
    let o1_at = h.al_normal(Renk::Kirmizi, 5);
    let o1_kalan = h.al_normal(Renk::Siyah, 1);
    let o2_kalan = h.al_normal(Renk::Mavi, 3);
    let o3_kalan = h.al_normal(Renk::Mavi, 4);
    let o0_kalan = h.al_normal(Renk::Mavi, 5);

    let mut el_bos = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![o0_kalan],
            vec![o1_at, o1_kalan],
            vec![o2_kalan],
            vec![o3_kalan],
        ],
        deste: Vec::new(),
    })
    .unwrap();

    let at_ol = el_bos.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();
    assert_eq!(
        at_ol,
        vec![
            Olay::Atildi {
                oyuncu: 1,
                tas: o1_at.id,
            },
            Olay::ElBitti {
                bitis: Bitis::DesteBitti,
            },
        ]
    );
    assert_eq!(el_bos.durum(), ElDurumu::Bitti(Bitis::DesteBitti));
    assert_eq!(el_bos.uygula(2, Hamle::SoldanAl), Err(KuralHatasi::ElBitti));
    assert_eq!(
        el_bos.uygula(2, Hamle::DestedenCek),
        Err(KuralHatasi::ElBitti)
    );
    // Herkes açmadı, elde okey yok -> 202.
    assert_eq!(el_puanla(&el_bos), [202, 202, 202, 202]);

    // 2) Bu turda başka bir işleme yapıldıysa SoldanGeriBirak reddedilir.
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1);
    let p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let s26 = vec![
        h.al_normal(Renk::Kirmizi, 5),
        h.al_normal(Renk::Kirmizi, 6),
        h.al_normal(Renk::Kirmizi, 7),
        h.al_normal(Renk::Kirmizi, 8),
    ];
    let o1_at = h.al_normal(Renk::Mavi, 1);
    let o1_islek = h.al_normal(Renk::Kirmizi, 13);
    let o1_kalan = h.al_normal(Renk::Siyah, 1);

    let o2_at = h.al_normal(Renk::Mavi, 3);
    let o2_kalan = h.al_normal(Renk::Mavi, 4);
    let o3_at = h.al_normal(Renk::Mavi, 5);
    let o3_kalan = h.al_normal(Renk::Mavi, 6);
    let o0_at = h.al_normal(Renk::Kirmizi, 1);
    let o0_kalan = h.al_normal(Renk::Mavi, 7);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&p12);
    el1.extend_from_slice(&s26);
    el1.push(o1_at);
    el1.push(o1_islek);
    el1.push(o1_kalan);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![o0_at, o0_kalan],
            el1,
            vec![o2_at, o2_kalan],
            vec![o3_at, o3_kalan],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(2, Hamle::At { tas: o2_at.id }).unwrap();

    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(3, Hamle::At { tas: o3_at.id }).unwrap();

    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: o0_at.id }).unwrap();

    // Oyuncu 1 soldan Kirmizi 1 alır, sonra başka bir taşı (Kirmizi 13) p13'e işler.
    el.uygula(1, Hamle::SoldanAl).unwrap();
    assert!(el.soldan_geri_birakabilir_mi(1));
    el.uygula(
        1,
        Hamle::Isle {
            masa_dizi: 0,
            tas: o1_islek.id,
        },
    )
    .unwrap();
    assert!(!el.soldan_alinan_kullanildi_mi(1));
    assert!(!el.soldan_geri_birakabilir_mi(1));
    assert_eq!(
        el.uygula(1, Hamle::SoldanGeriBirak),
        Err(KuralHatasi::SoldanGeriBirakilamaz)
    );
}

// ---------------------------------------------------------------------------
// 13. Okeyli dizilerde işlek taş tespiti
// ---------------------------------------------------------------------------

#[test]
fn test_13_islek_tespiti_okeyli_diziler() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let okey_1 = h.al_normal(Renk::Sari, 2);
    let okey_2 = h.al_normal(Renk::Sari, 2);

    // 13x3 (39) + Mavi 10-11-[okey] (33) + Sari 10-Mavi 10-[okey] (30) = 102
    let p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let s_okeyli = vec![
        h.al_normal(Renk::Mavi, 10),
        h.al_normal(Renk::Mavi, 11),
        okey_1,
    ];
    let p10_okeyli = vec![
        h.al_normal(Renk::Sari, 10),
        h.al_normal(Renk::Mavi, 10),
        okey_2,
    ];
    let o1_at = h.al_normal(Renk::Kirmizi, 1);
    let o1_kalan = h.al_normal(Renk::Kirmizi, 2);

    // Mavi 13: p13'te Mavi 13 zaten var, yalnız Mavi 10-11-[okey] serisine işlek!
    let mavi_13 = h.al_normal(Renk::Mavi, 13);
    let o2_kalan = h.al_normal(Renk::Kirmizi, 3);

    // Kirmizi 10 ve Siyah 10: Sari 10-Mavi 10-[okey] üç renkli perine dördüncü renk olarak işlek!
    let kirmizi_10 = h.al_normal(Renk::Kirmizi, 10);
    let o3_kalan = h.al_normal(Renk::Kirmizi, 4);
    let siyah_10 = h.al_normal(Renk::Siyah, 10);
    let o0_kalan = h.al_normal(Renk::Kirmizi, 5);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&s_okeyli);
    el1.extend_from_slice(&p10_okeyli);
    el1.push(o1_at);
    el1.push(o1_kalan);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![siyah_10, o0_kalan],
            el1,
            vec![mavi_13, o2_kalan],
            vec![kirmizi_10, o3_kalan],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // Oyuncu 1 açar ve işlek olmayan Kirmizi 1 atar.
    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p13), idleri(&s_okeyli), idleri(&p10_okeyli)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();
    assert!(el.cezalar().is_empty());

    // Masada 10-11-[okey] seri varken 13 atmak işlek (+101) sayılır.
    el.uygula(2, Hamle::DestedenCek).unwrap();
    let ol2 = el.uygula(2, Hamle::At { tas: mavi_13.id }).unwrap();
    assert!(ol2.iter().any(|o| matches!(
        o,
        Olay::CezaKesildi(c) if c.oyuncu == 2 && c.tur == CezaTuru::IslekTasAtma && c.puan == 101
    )));

    // Masada okeyli üç renkli per (Sari 10, Mavi 10, [okey]) varken dördüncü renk (Kirmizi 10) işlek (+101) sayılır.
    el.uygula(3, Hamle::DestedenCek).unwrap();
    let ol3 = el.uygula(3, Hamle::At { tas: kirmizi_10.id }).unwrap();
    assert!(ol3.iter().any(|o| matches!(
        o,
        Olay::CezaKesildi(c) if c.oyuncu == 3 && c.tur == CezaTuru::IslekTasAtma && c.puan == 101
    )));

    // Okeyin ilk temsil ettiği renk (Siyah 10) de işlek (+101) sayılır.
    el.uygula(0, Hamle::DestedenCek).unwrap();
    let ol0 = el.uygula(0, Hamle::At { tas: siyah_10.id }).unwrap();
    assert!(ol0.iter().any(|o| matches!(
        o,
        Olay::CezaKesildi(c) if c.oyuncu == 0 && c.tur == CezaTuru::IslekTasAtma && c.puan == 101
    )));

    assert_eq!(el.cezalar().len(), 3);
    tas_korunumu_dogrula(&el);
}

// ---------------------------------------------------------------------------
// 14. biten_el_kaydet tekrar kaydı reddi ve Oyun::yeni el sayısı doğrulaması
// ---------------------------------------------------------------------------

#[test]
fn test_14_biten_el_tekrar_ve_oyun_el_sayisi() {
    let mut rng = ChaCha8Rng::seed_from_u64(1414);

    // Oyun::yeni yalnız 3, 5, 7, 9, 11 kabul eder.
    for gecersiz in [0, 1, 2, 4, 6, 8, 10, 12, 13] {
        assert_eq!(
            Oyun::yeni(&mut rng, gecersiz),
            Err(KuralHatasi::GecersizElSayisi(gecersiz))
        );
    }
    for gecerli in [3, 5, 7, 9, 11] {
        let oyun = Oyun::yeni(&mut rng, gecerli).unwrap();
        assert_eq!(oyun.el_sayisi(), gecerli);
    }

    // biten_el_kaydet aynı elle iki kez çağrılınca hata döndürür.
    let mut oyun = Oyun::bos(5, 0).unwrap();
    let el1 = kur_ve_oyna_elden(false);
    let kayit = oyun.biten_el_kaydet(&el1).unwrap();
    assert_eq!(kayit.el_kimligi, el1.kimlik());

    assert_eq!(
        oyun.biten_el_kaydet(&el1),
        Err(KuralHatasi::ElZatenKaydedildi)
    );
    let el1_klon = el1.clone();
    assert_eq!(
        oyun.biten_el_kaydet(&el1_klon),
        Err(KuralHatasi::ElZatenKaydedildi)
    );
    assert_eq!(oyun.el_gecmisi().len(), 1);
    assert_eq!(oyun.tamamlanan_el_sayisi(), 1);
    assert_eq!(oyun.toplamlar(), &[404, -202, 404, 404]);
}

// ---------------------------------------------------------------------------
// 15. SoldanGeriBirak +101 cezası ve puan defterine işlenmesi
// ---------------------------------------------------------------------------

#[test]
fn test_15_soldan_geri_birakma_ceza_ve_defter() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    let p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let s26 = vec![
        h.al_normal(Renk::Kirmizi, 5),
        h.al_normal(Renk::Kirmizi, 6),
        h.al_normal(Renk::Kirmizi, 7),
        h.al_normal(Renk::Kirmizi, 8),
    ];
    let o1_at = h.al_normal(Renk::Mavi, 1);

    let o2_kalan = h.al_normal(Renk::Mavi, 3);
    let o2_at = h.al_normal(Renk::Mavi, 4);
    let o3_kalan = h.al_normal(Renk::Mavi, 5);
    let o3_at = h.al_normal(Renk::Mavi, 6);
    let o0_kalan = h.al_normal(Renk::Mavi, 7);
    let o0_at = h.al_normal(Renk::Mavi, 8);

    let d_o1 = h.al_normal(Renk::Siyah, 1);
    let d_o0 = h.al_normal(Renk::Siyah, 3);
    let d_o3 = h.al_normal(Renk::Siyah, 4);
    let d_o2 = h.al_normal(Renk::Siyah, 5);

    let mut deste = h.kalan_hepsi();
    deste.push(d_o1);
    deste.push(d_o0);
    deste.push(d_o3);
    deste.push(d_o2);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&p12);
    el1.extend_from_slice(&s26);
    el1.push(o1_at);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![o0_kalan, o0_at],
            el1,
            vec![o2_kalan, o2_at],
            vec![o3_kalan, o3_at],
        ],
        deste,
    })
    .unwrap();

    // Oyuncu 1 ilk turda Mavi 1 atar.
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    // Oyuncu 2 soldan alır, kullanamayınca geri bırakır (+101 SoldanAlamadi), sonra desteden çekip atar.
    el.uygula(2, Hamle::SoldanAl).unwrap();
    let geri_ol = el.uygula(2, Hamle::SoldanGeriBirak).unwrap();
    assert!(geri_ol.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 2,
        tur: CezaTuru::SoldanAlamadi,
        puan: 101,
    })));
    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(2, Hamle::At { tas: o2_at.id }).unwrap();

    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(3, Hamle::At { tas: o3_at.id }).unwrap();

    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: o0_at.id }).unwrap();

    // Oyuncu 1 çeker, açar ve Elden bitirir.
    el.uygula(1, Hamle::DestedenCek).unwrap();
    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: d_o1.id }).unwrap();

    // Elden ham puanlar [404, -202, 404, 404] + oyuncu 2'ye +101 SoldanAlamadi = [404, -202, 505, 404].
    assert_eq!(el_puanla(&el), [404, -202, 505, 404]);

    let mut oyun = Oyun::bos(5, 0).unwrap();
    let kayit = oyun.biten_el_kaydet(&el).unwrap();
    assert_eq!(kayit.ham_puanlar, [404, -202, 404, 404]);
    assert_eq!(
        kayit.cezalar,
        vec![Ceza {
            oyuncu: 2,
            tur: CezaTuru::SoldanAlamadi,
            puan: 101,
        }]
    );
    assert_eq!(kayit.toplam_puanlar, [404, -202, 505, 404]);
    assert_eq!(oyun.toplamlar(), &[404, -202, 505, 404]);
}

// ---------------------------------------------------------------------------
// 16. Tek turda çiftle açıp bitirmek Elden değil Çiftle / ÇiftleOkeyle sayılır
// ---------------------------------------------------------------------------

fn kur_tek_turda_ciftle_bitis(okeyle_bitir: bool) -> El {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    // Oyuncu 1 ilk turda açmaz; 2. turda tek seferde 5 çift indirip son taşı atar.
    let o1_ciftler = vec![
        vec![h.al_normal(Renk::Sari, 3), h.al_normal(Renk::Sari, 3)],
        vec![h.al_normal(Renk::Sari, 4), h.al_normal(Renk::Sari, 4)],
        vec![h.al_normal(Renk::Sari, 5), h.al_normal(Renk::Sari, 5)],
        vec![h.al_normal(Renk::Sari, 6), h.al_normal(Renk::Sari, 6)],
        vec![h.al_normal(Renk::Sari, 7), h.al_normal(Renk::Sari, 7)],
    ];
    let o1_ilk_at = h.al_normal(Renk::Mavi, 1);

    // Oyuncu 2 (seri/per açmış; kalan = Siyah 10 = 10)
    let o2_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o2_p11 = vec![
        h.al_normal(Renk::Sari, 11),
        h.al_normal(Renk::Mavi, 11),
        h.al_normal(Renk::Siyah, 11),
    ];
    let o2_s30 = vec![
        h.al_normal(Renk::Mavi, 6),
        h.al_normal(Renk::Mavi, 7),
        h.al_normal(Renk::Mavi, 8),
        h.al_normal(Renk::Mavi, 9),
    ];
    let o2_kalan = h.al_normal(Renk::Siyah, 10);

    // Oyuncu 3 (çift açmış; kalan = Siyah 8 = 8)
    let o3_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
        vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
        vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
        vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
        vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
    ];
    let o3_kalan = h.al_normal(Renk::Siyah, 8);

    // Oyuncu 0 (açmamış)
    let o0_kalan = h.al_normal(Renk::Siyah, 9);

    let d_o1_bitis = if okeyle_bitir {
        h.al_normal(Renk::Sari, 2)
    } else {
        h.al_normal(Renk::Siyah, 1)
    };
    let d_o0 = h.al_normal(Renk::Siyah, 6);
    let d_o3 = h.al_normal(Renk::Siyah, 7);
    let d_o2 = h.al_normal(Renk::Siyah, 3);

    let mut deste = h.kalan_hepsi();
    deste.push(d_o1_bitis);
    deste.push(d_o0);
    deste.push(d_o3);
    deste.push(d_o2);

    let mut el1: Vec<FizikselTas> = o1_ciftler.iter().flatten().copied().collect();
    el1.push(o1_ilk_at);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&o2_p13);
    el2.extend_from_slice(&o2_p11);
    el2.extend_from_slice(&o2_s30);
    el2.push(o2_kalan);

    let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
    el3.push(o3_kalan);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [vec![o0_kalan], el1, el2, el3],
        deste,
    })
    .unwrap();

    // Tur 1: Oyuncu 1 açmadan atar.
    el.uygula(1, Hamle::At { tas: o1_ilk_at.id }).unwrap();

    // Oyuncu 2 seri/per açar.
    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&o2_p13), idleri(&o2_p11), idleri(&o2_s30)],
        },
    )
    .unwrap();
    el.uygula(2, Hamle::At { tas: d_o2.id }).unwrap();

    // Oyuncu 3 çiftle açar.
    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(
        3,
        Hamle::Ac {
            diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(3, Hamle::At { tas: d_o3.id }).unwrap();

    // Oyuncu 0 açmaz.
    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: d_o0.id }).unwrap();

    // Tur 2: Hiç açmamış oyuncu 1, tek turda 5 çift açıp son taşını atarak biter!
    el.uygula(1, Hamle::DestedenCek).unwrap();
    el.uygula(
        1,
        Hamle::Ac {
            diziler: o1_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: d_o1_bitis.id }).unwrap();
    assert!(el.cezalar().is_empty());
    el
}

#[test]
fn test_16_tek_turda_ciftle_bitis_elden_degil() {
    // Normal son taş -> Elden değil, Ciftle!
    let el_cift = kur_tek_turda_ciftle_bitis(false);
    assert_eq!(
        el_cift.durum(),
        ElDurumu::Bitti(Bitis::OyuncuBitti {
            kazanan: 1,
            tur: BitisTuru::Ciftle
        })
    );
    assert_eq!(el_puanla(&el_cift), [404, -202, 20, 32]);

    // Okey son taş -> EldenOkeyle değil, CiftleOkeyle!
    let el_cift_ok = kur_tek_turda_ciftle_bitis(true);
    assert_eq!(
        el_cift_ok.durum(),
        ElDurumu::Bitti(Bitis::OyuncuBitti {
            kazanan: 1,
            tur: BitisTuru::CiftleOkeyle
        })
    );
    assert_eq!(el_puanla(&el_cift_ok), [404, -404, 40, 64]);
}

// ---------------------------------------------------------------------------
// 17. Yerdeki okeyi gerçek taşla alma (OkeyAl ve Isle otomatik dönüşüm)
// ---------------------------------------------------------------------------

#[test]
fn test_17_okey_al_seri_uc_orta_isle_otomatik_ve_kaymaz() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let okey_1 = h.al_normal(Renk::Sari, 2);
    let okey_2 = h.al_normal(Renk::Sari, 2);

    // Oyuncu 1: Mavi 11-12-[okey_1(13)] (36) + Kirmizi 10-[okey_2(11)]-12 (33) + 11x3 (33) = 102
    let s_uc = vec![
        h.al_normal(Renk::Mavi, 11),
        h.al_normal(Renk::Mavi, 12),
        okey_1,
    ];
    let s_orta = vec![
        h.al_normal(Renk::Kirmizi, 10),
        okey_2,
        h.al_normal(Renk::Kirmizi, 12),
    ];
    let p11 = vec![
        h.al_normal(Renk::Sari, 11),
        h.al_normal(Renk::Mavi, 11),
        h.al_normal(Renk::Siyah, 11),
    ];
    let mavi_10 = h.al_normal(Renk::Mavi, 10);
    let mavi_13 = h.al_normal(Renk::Mavi, 13);
    let o1_at = h.al_normal(Renk::Siyah, 1);
    let o1_kalan = h.al_normal(Renk::Siyah, 2);

    // Oyuncu 2: açılış (39 + 36 + 30 = 105) + Kirmizi 11 (s_orta okeyini alacak)
    let o2_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o2_p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let o2_s = vec![
        h.al_normal(Renk::Sari, 6),
        h.al_normal(Renk::Sari, 7),
        h.al_normal(Renk::Sari, 8),
        h.al_normal(Renk::Sari, 9),
    ];
    let kirmizi_11 = h.al_normal(Renk::Kirmizi, 11);
    let o2_at = h.al_normal(Renk::Siyah, 3);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&s_uc);
    el1.extend_from_slice(&s_orta);
    el1.extend_from_slice(&p11);
    el1.push(mavi_10);
    el1.push(mavi_13);
    el1.push(o1_at);
    el1.push(o1_kalan);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&o2_p13);
    el2.extend_from_slice(&o2_p12);
    el2.extend_from_slice(&o2_s);
    el2.push(kirmizi_11);
    el2.push(o2_at);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h.al_normal(Renk::Siyah, 5)],
            el1,
            el2,
            vec![h.al_normal(Renk::Siyah, 4)],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // Oyuncu 1 açar (masa_dizi: 0=s_uc, 1=s_orta, 2=p11)
    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&s_uc), idleri(&s_orta), idleri(&p11)],
        },
    )
    .unwrap();

    // Yanlış taşla OkeyAl reddedilir (Mavi 10 uzantıdır, okeyin temsil ettiği 13 değil)
    assert_eq!(
        el.uygula(
            1,
            Hamle::OkeyAl {
                masa_dizi: 0,
                tas: mavi_10.id,
            }
        ),
        Err(KuralHatasi::IslemeBasarisiz)
    );

    // Kendi dizisindeki uç okeyi (11-12-okey(13)) gerçek 13 ile OkeyAl -> cezasız, okey ele gelir
    let ol_uc = el
        .uygula(
            1,
            Hamle::OkeyAl {
                masa_dizi: 0,
                tas: mavi_13.id,
            },
        )
        .unwrap();
    assert_eq!(
        ol_uc,
        vec![Olay::OkeyAlindi {
            oyuncu: 1,
            masa_dizi: 0,
            konan_tas: mavi_13.id,
            alinan_okey: okey_1.id,
            dizi: el.masa_dizileri()[0].dizi.clone(),
        }]
    );
    assert_eq!(el.masa_dizileri()[0].taslar.len(), 3);
    assert_eq!(el.masa_dizileri()[0].dizi.deger, 36);
    assert!(el.eller()[1].iter().any(|ft| ft.id == okey_1.id));
    assert!(el.cezalar().is_empty());

    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    // Açmamış oyuncu 2 OkeyAl yapamaz
    el.uygula(2, Hamle::DestedenCek).unwrap();
    assert_eq!(
        el.uygula(
            2,
            Hamle::OkeyAl {
                masa_dizi: 1,
                tas: kirmizi_11.id,
            }
        ),
        Err(KuralHatasi::AcilmamisOyuncu)
    );

    // Oyuncu 2 açar, sonra başkasının orta-okeyli serisine (10-okey(11)-12) Isle ile Kirmizi 11 gönderir
    // -> okey 13'e veya 9'a kaymaz; otomatik OkeyAl çalışır ve oyuncu 1'e +110 Islenen cezası yazılır!
    el.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&o2_p13), idleri(&o2_p12), idleri(&o2_s)],
        },
    )
    .unwrap();
    let ol_orta = el
        .uygula(
            2,
            Hamle::Isle {
                masa_dizi: 1,
                tas: kirmizi_11.id,
            },
        )
        .unwrap();
    assert!(ol_orta.iter().any(|o| matches!(
        o,
        Olay::OkeyAlindi {
            oyuncu: 2,
            masa_dizi: 1,
            konan_tas,
            alinan_okey,
            ..
        } if *konan_tas == kirmizi_11.id && *alinan_okey == okey_2.id
    )));
    assert_eq!(el.masa_dizileri()[1].taslar.len(), 3);
    assert_eq!(el.masa_dizileri()[1].dizi.deger, 33);
    assert!(el.eller()[2].iter().any(|ft| ft.id == okey_2.id));
    assert_eq!(
        el.cezalar(),
        &[Ceza {
            oyuncu: 1,
            tur: CezaTuru::Islenen,
            puan: 110,
        }]
    );
    tas_korunumu_dogrula(&el);

    // Ayrıca 11-12-[okey(13)] serisine normal Isle ile gerçek 13 gönderilince okey 10'a KAYMAZ, ele gelir!
    let mut h2 = Havuz::yeni();
    let g2 = h2.al_normal(Renk::Sari, 1);
    let ok = h2.al_normal(Renk::Sari, 2);
    let s11_12_ok = vec![
        h2.al_normal(Renk::Mavi, 11),
        h2.al_normal(Renk::Mavi, 12),
        ok,
    ];
    let p13_b = vec![
        h2.al_normal(Renk::Sari, 13),
        h2.al_normal(Renk::Siyah, 13),
        h2.al_normal(Renk::Kirmizi, 13),
    ];
    let p10_b = vec![
        h2.al_normal(Renk::Sari, 10),
        h2.al_normal(Renk::Mavi, 10),
        h2.al_normal(Renk::Siyah, 10),
    ];
    let gercek_13 = h2.al_normal(Renk::Mavi, 13);
    let son_tas = h2.al_normal(Renk::Siyah, 1);

    let mut el_b_tas = Vec::new();
    el_b_tas.extend_from_slice(&s11_12_ok);
    el_b_tas.extend_from_slice(&p13_b);
    el_b_tas.extend_from_slice(&p10_b);
    el_b_tas.push(gercek_13);
    el_b_tas.push(son_tas);

    let mut el_b = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g2.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h2.al_normal(Renk::Siyah, 2)],
            el_b_tas,
            vec![h2.al_normal(Renk::Siyah, 3)],
            vec![h2.al_normal(Renk::Siyah, 4)],
        ],
        deste: h2.kalan_hepsi(),
    })
    .unwrap();

    el_b.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&s11_12_ok), idleri(&p13_b), idleri(&p10_b)],
        },
    )
    .unwrap();
    let ol_kaymaz = el_b
        .uygula(
            1,
            Hamle::Isle {
                masa_dizi: 0,
                tas: gercek_13.id,
            },
        )
        .unwrap();
    assert!(matches!(
        ol_kaymaz[0],
        Olay::OkeyAlindi {
            oyuncu: 1,
            masa_dizi: 0,
            konan_tas,
            alinan_okey,
            ..
        } if konan_tas == gercek_13.id && alinan_okey == ok.id
    ));
    assert_eq!(el_b.masa_dizileri()[0].taslar.len(), 3);
    assert_eq!(el_b.masa_dizileri()[0].dizi.deger, 36);
    assert!(el_b.eller()[1].iter().any(|ft| ft.id == ok.id));
    tas_korunumu_dogrula(&el_b);
}

#[test]
fn test_17_okey_al_per_3_ve_4_tasli() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let okey_1 = h.al_normal(Renk::Sari, 2);
    let okey_2 = h.al_normal(Renk::Sari, 2);

    // 3'lü per (36) + 4'lü per (52) + 4-5-6 seri (15) = 103
    let p3 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        okey_1,
    ];
    let p4 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
        okey_2,
    ];
    let s_ek = vec![
        h.al_normal(Renk::Siyah, 4),
        h.al_normal(Renk::Siyah, 5),
        h.al_normal(Renk::Siyah, 6),
    ];
    let sari_12_dup = h.al_normal(Renk::Sari, 12);
    let sari_13_dup = h.al_normal(Renk::Sari, 13);
    let siyah_12 = h.al_normal(Renk::Siyah, 12);
    let kirmizi_12 = h.al_normal(Renk::Kirmizi, 12);
    let kirmizi_13 = h.al_normal(Renk::Kirmizi, 13);
    let kalan = h.al_normal(Renk::Mavi, 1);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p3);
    el1.extend_from_slice(&p4);
    el1.extend_from_slice(&s_ek);
    el1.push(sari_12_dup);
    el1.push(sari_13_dup);
    el1.push(siyah_12);
    el1.push(kirmizi_12);
    el1.push(kirmizi_13);
    el1.push(kalan);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h.al_normal(Renk::Mavi, 3)],
            el1,
            vec![h.al_normal(Renk::Mavi, 4)],
            vec![h.al_normal(Renk::Mavi, 5)],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p3), idleri(&p4), idleri(&s_ek)],
        },
    )
    .unwrap();

    // Mevcut renkle OkeyAl reddedilir
    assert_eq!(
        el.uygula(
            1,
            Hamle::OkeyAl {
                masa_dizi: 0,
                tas: sari_12_dup.id,
            }
        ),
        Err(KuralHatasi::IslemeBasarisiz)
    );
    assert_eq!(
        el.uygula(
            1,
            Hamle::OkeyAl {
                masa_dizi: 1,
                tas: sari_13_dup.id,
            }
        ),
        Err(KuralHatasi::IslemeBasarisiz)
    );

    // 3'lü per -> Isle ile Siyah 12 normal işleme (3->4 uzantısı) olarak kalır, okey masada kalır
    let ol_uzat = el
        .uygula(
            1,
            Hamle::Isle {
                masa_dizi: 0,
                tas: siyah_12.id,
            },
        )
        .unwrap();
    assert!(matches!(ol_uzat[0], Olay::Islendi { .. }));
    assert_eq!(el.masa_dizileri()[0].taslar.len(), 4);
    assert!(!el.eller()[1].iter().any(|ft| ft.id == okey_1.id));

    // Artık 4 taşlı olan pere Isle ile son eksik renk (Kirmizi 12) gönderilince otomatik OkeyAl olur
    let ol_auto = el
        .uygula(
            1,
            Hamle::Isle {
                masa_dizi: 0,
                tas: kirmizi_12.id,
            },
        )
        .unwrap();
    assert!(matches!(
        ol_auto[0],
        Olay::OkeyAlindi {
            alinan_okey,
            ..
        } if alinan_okey == okey_1.id
    ));
    assert_eq!(el.masa_dizileri()[0].taslar.len(), 4);
    assert!(el.eller()[1].iter().any(|ft| ft.id == okey_1.id));

    // Gerçek okey ile 4'lü perden okey alınamaz
    assert_eq!(
        el.uygula(
            1,
            Hamle::OkeyAl {
                masa_dizi: 1,
                tas: okey_1.id,
            }
        ),
        Err(KuralHatasi::IslemeBasarisiz)
    );

    // 4'lü perden yalnız eksik tek renk (Kirmizi 13) ile OkeyAl başarılı
    let ol_p4 = el
        .uygula(
            1,
            Hamle::OkeyAl {
                masa_dizi: 1,
                tas: kirmizi_13.id,
            },
        )
        .unwrap();
    assert!(matches!(
        ol_p4[0],
        Olay::OkeyAlindi {
            alinan_okey,
            ..
        } if alinan_okey == okey_2.id
    ));
    assert_eq!(el.masa_dizileri()[1].taslar.len(), 4);
    assert!(el.eller()[1].iter().any(|ft| ft.id == okey_2.id));
    tas_korunumu_dogrula(&el);

    // 3'lü perde (2 gerçek renk + okey) doğrudan OkeyAl reddedilir: okey yalnız 3 renk + okey olan 4'lü perden alınır
    let mut h2 = Havuz::yeni();
    let g2 = h2.al_normal(Renk::Sari, 1);
    let ok = h2.al_normal(Renk::Sari, 2);
    let p3_b = vec![
        h2.al_normal(Renk::Sari, 10),
        h2.al_normal(Renk::Mavi, 10),
        ok,
    ];
    let p13_b = vec![
        h2.al_normal(Renk::Sari, 13),
        h2.al_normal(Renk::Mavi, 13),
        h2.al_normal(Renk::Siyah, 13),
    ];
    let p11_b = vec![
        h2.al_normal(Renk::Sari, 11),
        h2.al_normal(Renk::Mavi, 11),
        h2.al_normal(Renk::Siyah, 11),
    ];
    let kirmizi_10 = h2.al_normal(Renk::Kirmizi, 10);
    let kalan_b = h2.al_normal(Renk::Siyah, 1);

    let mut el_b_tas = Vec::new();
    el_b_tas.extend_from_slice(&p3_b);
    el_b_tas.extend_from_slice(&p13_b);
    el_b_tas.extend_from_slice(&p11_b);
    el_b_tas.push(kirmizi_10);
    el_b_tas.push(kalan_b);

    let mut el_b = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g2.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h2.al_normal(Renk::Siyah, 2)],
            el_b_tas,
            vec![h2.al_normal(Renk::Siyah, 3)],
            vec![h2.al_normal(Renk::Siyah, 4)],
        ],
        deste: h2.kalan_hepsi(),
    })
    .unwrap();

    el_b.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p3_b), idleri(&p13_b), idleri(&p11_b)],
        },
    )
    .unwrap();
    assert_eq!(
        el_b.uygula(
            1,
            Hamle::OkeyAl {
                masa_dizi: 0,
                tas: kirmizi_10.id,
            },
        ),
        Err(KuralHatasi::IslemeBasarisiz)
    );
    assert_eq!(el_b.masa_dizileri()[0].taslar.len(), 3);
    assert!(!el_b.eller()[1].iter().any(|ft| ft.id == ok.id));
    // Aynı taş Isle ile gönderilince normal 3->4 işleme olur, okey masada kalır
    let ol_p3 = el_b
        .uygula(
            1,
            Hamle::Isle {
                masa_dizi: 0,
                tas: kirmizi_10.id,
            },
        )
        .unwrap();
    assert!(matches!(ol_p3[0], Olay::Islendi { .. }));
    assert_eq!(el_b.masa_dizileri()[0].taslar.len(), 4);
    assert!(!el_b.eller()[1].iter().any(|ft| ft.id == ok.id));
    tas_korunumu_dogrula(&el_b);
}

#[test]
fn test_17_okey_al_cift_soldan_alinan_ve_takimli_es_yasagi() {
    // 1) Çiftte OkeyAl + başkasının dizisi (+ceza) + soldan alınan taşla OkeyAl
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let okey_1 = h.al_normal(Renk::Sari, 2);

    let o1_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 8), okey_1],
        vec![h.al_normal(Renk::Sari, 3), h.al_normal(Renk::Sari, 3)],
        vec![h.al_normal(Renk::Sari, 4), h.al_normal(Renk::Sari, 4)],
        vec![h.al_normal(Renk::Sari, 5), h.al_normal(Renk::Sari, 5)],
        vec![h.al_normal(Renk::Sari, 6), h.al_normal(Renk::Sari, 6)],
    ];
    let o1_at1 = h.al_normal(Renk::Mavi, 1);
    let kirmizi_8_2 = h.al_normal(Renk::Kirmizi, 8);
    let o1_kalan = h.al_normal(Renk::Mavi, 2);

    let o2_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o2_p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let o2_s26 = vec![
        h.al_normal(Renk::Mavi, 5),
        h.al_normal(Renk::Mavi, 6),
        h.al_normal(Renk::Mavi, 7),
        h.al_normal(Renk::Mavi, 8),
    ];
    let mavi_9 = h.al_normal(Renk::Mavi, 9);
    let o2_at1 = h.al_normal(Renk::Siyah, 1);
    let o2_kalan = h.al_normal(Renk::Siyah, 2);

    let o3_at = h.al_normal(Renk::Siyah, 3);
    let o3_kalan = h.al_normal(Renk::Siyah, 4);
    let o0_at = h.al_normal(Renk::Siyah, 5);
    let o0_kalan = h.al_normal(Renk::Siyah, 6);

    let mut el1: Vec<FizikselTas> = o1_ciftler.iter().flatten().copied().collect();
    el1.push(o1_at1);
    el1.push(kirmizi_8_2);
    el1.push(o1_kalan);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&o2_p13);
    el2.extend_from_slice(&o2_p12);
    el2.extend_from_slice(&o2_s26);
    el2.push(mavi_9);
    el2.push(o2_at1);
    el2.push(o2_kalan);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![o0_at, o0_kalan],
            el1,
            el2,
            vec![o3_at, o3_kalan],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // Oyuncu 1 çiftle açar (masa_dizi 0 = [Kirmizi 8, okey_1]) ve atar
    el.uygula(
        1,
        Hamle::Ac {
            diziler: o1_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at1.id }).unwrap();

    // Oyuncu 2 açar ve atar
    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&o2_p13), idleri(&o2_p12), idleri(&o2_s26)],
        },
    )
    .unwrap();
    el.uygula(2, Hamle::At { tas: o2_at1.id }).unwrap();

    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(3, Hamle::At { tas: o3_at.id }).unwrap();
    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: o0_at.id }).unwrap();

    // Oyuncu 1 çeker ve Kirmizi 8 atar
    el.uygula(1, Hamle::DestedenCek).unwrap();
    el.uygula(
        1,
        Hamle::At {
            tas: kirmizi_8_2.id,
        },
    )
    .unwrap();

    // Oyuncu 2 soldan Kirmizi 8'i alır
    el.uygula(2, Hamle::SoldanAl).unwrap();
    assert!(!el.soldan_alinan_kullanildi_mi(2));

    // Yanlış taşla çiftten OkeyAl reddedilir
    assert_eq!(
        el.uygula(
            2,
            Hamle::OkeyAl {
                masa_dizi: 0,
                tas: mavi_9.id,
            }
        ),
        Err(KuralHatasi::IslemeBasarisiz)
    );

    // Soldan alınan Kirmizi 8 ile çiftten OkeyAl -> okey ele gelir, soldan alınan kullanıldı sayılır,
    // dizi sahibine +80 Islenen (ve soldan atan oyuncu 1'e +80 SoldanKullanilan) cezası yazılır.
    let ol_cift = el
        .uygula(
            2,
            Hamle::OkeyAl {
                masa_dizi: 0,
                tas: kirmizi_8_2.id,
            },
        )
        .unwrap();
    assert!(ol_cift.iter().any(|o| matches!(
        o,
        Olay::OkeyAlindi {
            oyuncu: 2,
            masa_dizi: 0,
            konan_tas,
            alinan_okey,
            ..
        } if *konan_tas == kirmizi_8_2.id && *alinan_okey == okey_1.id
    )));
    assert!(el.soldan_alinan_kullanildi_mi(2));
    assert_eq!(el.masa_dizileri()[0].dizi.tur, DiziTuru::Cift);
    assert_eq!(el.masa_dizileri()[0].taslar.len(), 2);
    assert!(el.eller()[2].iter().any(|ft| ft.id == okey_1.id));
    assert!(ol_cift.iter().any(|o| matches!(
        o,
        Olay::CezaKesildi(c) if c.oyuncu == 1 && c.tur == CezaTuru::Islenen && c.puan == 80
    )));
    assert!(ol_cift.iter().any(|o| matches!(
        o,
        Olay::CezaKesildi(c) if c.oyuncu == 1 && c.tur == CezaTuru::SoldanKullanilan && c.puan == 80
    )));
    // Soldan alınan kullanıldığı için oyuncu 2 artık taş atabilir
    el.uygula(2, Hamle::At { tas: o2_kalan.id }).unwrap();
    tas_korunumu_dogrula(&el);

    // 2) Takımlı modda eşin dizisinden OkeyAl serbest ve cezasız, rakipten serbest + ceza
    let mut ht = Havuz::yeni();
    let gt = ht.al_normal(Renk::Sari, 1);
    let ok_t = ht.al_normal(Renk::Sari, 2);

    let t1_s = vec![
        ht.al_normal(Renk::Mavi, 11),
        ht.al_normal(Renk::Mavi, 12),
        ok_t,
    ];
    let t1_p13 = vec![
        ht.al_normal(Renk::Sari, 13),
        ht.al_normal(Renk::Siyah, 13),
        ht.al_normal(Renk::Kirmizi, 13),
    ];
    let t1_p10 = vec![
        ht.al_normal(Renk::Sari, 10),
        ht.al_normal(Renk::Mavi, 10),
        ht.al_normal(Renk::Siyah, 10),
    ];
    let t1_at = ht.al_normal(Renk::Siyah, 1);
    let t1_kalan = ht.al_normal(Renk::Siyah, 2);

    let t2_p12 = vec![
        ht.al_normal(Renk::Sari, 12),
        ht.al_normal(Renk::Mavi, 12),
        ht.al_normal(Renk::Siyah, 12),
    ];
    let t2_p11 = vec![
        ht.al_normal(Renk::Sari, 11),
        ht.al_normal(Renk::Siyah, 11),
        ht.al_normal(Renk::Kirmizi, 11),
    ];
    let t2_s = vec![
        ht.al_normal(Renk::Kirmizi, 7),
        ht.al_normal(Renk::Kirmizi, 8),
        ht.al_normal(Renk::Kirmizi, 9),
        ht.al_normal(Renk::Kirmizi, 10),
    ];
    let mavi_13_o2 = ht.al_normal(Renk::Mavi, 13);
    let t2_at = ht.al_normal(Renk::Siyah, 3);

    let t3_ciftler = vec![
        vec![ht.al_normal(Renk::Kirmizi, 1), ht.al_normal(Renk::Kirmizi, 1)],
        vec![ht.al_normal(Renk::Kirmizi, 2), ht.al_normal(Renk::Kirmizi, 2)],
        vec![ht.al_normal(Renk::Kirmizi, 3), ht.al_normal(Renk::Kirmizi, 3)],
        vec![ht.al_normal(Renk::Kirmizi, 4), ht.al_normal(Renk::Kirmizi, 4)],
        vec![ht.al_normal(Renk::Kirmizi, 5), ht.al_normal(Renk::Kirmizi, 5)],
    ];
    let mavi_13_o3 = ht.al_normal(Renk::Mavi, 13);
    let t3_at = ht.al_normal(Renk::Siyah, 4);

    let t0_at = ht.al_normal(Renk::Siyah, 5);
    let t0_kalan = ht.al_normal(Renk::Siyah, 6);

    let mut tel1 = Vec::new();
    tel1.extend_from_slice(&t1_s);
    tel1.extend_from_slice(&t1_p13);
    tel1.extend_from_slice(&t1_p10);
    tel1.push(t1_at);
    tel1.push(t1_kalan);

    let mut tel2 = Vec::new();
    tel2.extend_from_slice(&t2_p12);
    tel2.extend_from_slice(&t2_p11);
    tel2.extend_from_slice(&t2_s);
    tel2.push(mavi_13_o2);
    tel2.push(t2_at);

    let mut tel3: Vec<FizikselTas> = t3_ciftler.iter().flatten().copied().collect();
    tel3.push(mavi_13_o3);
    tel3.push(t3_at);

    let mut tel = El::kurulumdan_ayarli(
        ElKurulum {
            dagitici: 0,
            gosterge: (
                gt.id,
                TasDegeri {
                    renk: Renk::Sari,
                    sayi: 1,
                },
            ),
            eller: [vec![t0_at, t0_kalan], tel1, tel2, tel3],
            deste: ht.kalan_hepsi(),
        },
        true,
    )
    .unwrap();

    // Oyuncu 1 (B takımı) açar
    tel.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&t1_s), idleri(&t1_p13), idleri(&t1_p10)],
        },
    )
    .unwrap();
    tel.uygula(1, Hamle::At { tas: t1_at.id }).unwrap();

    // Oyuncu 2 (A takımı) açar
    tel.uygula(2, Hamle::DestedenCek).unwrap();
    tel.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&t2_p12), idleri(&t2_p11), idleri(&t2_s)],
        },
    )
    .unwrap();
    tel.uygula(2, Hamle::At { tas: t2_at.id }).unwrap();

    // Oyuncu 3 (1'in eşi!) açar, eşinin dizisinden OkeyAl yapabilir, ceza yazılmaz (kopyada denenir)
    tel.uygula(3, Hamle::DestedenCek).unwrap();
    tel.uygula(
        3,
        Hamle::Ac {
            diziler: t3_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    let ol_es = tel
        .clone()
        .uygula(
            3,
            Hamle::OkeyAl {
                masa_dizi: 0,
                tas: mavi_13_o3.id,
            },
        )
        .unwrap();
    assert!(ol_es.iter().any(|o| matches!(
        o,
        Olay::OkeyAlindi {
            oyuncu: 3,
            masa_dizi: 0,
            ..
        }
    )));
    assert!(ol_es.iter().all(|o| !matches!(o, Olay::CezaKesildi(_))));
    let ol_es_isle = tel
        .clone()
        .uygula(
            3,
            Hamle::Isle {
                masa_dizi: 0,
                tas: mavi_13_o3.id,
            },
        )
        .unwrap();
    assert!(ol_es_isle.iter().all(|o| !matches!(o, Olay::CezaKesildi(_))));
    tel.uygula(3, Hamle::At { tas: t3_at.id }).unwrap();

    tel.uygula(0, Hamle::DestedenCek).unwrap();
    tel.uygula(0, Hamle::At { tas: t0_at.id }).unwrap();
    tel.uygula(1, Hamle::DestedenCek).unwrap();
    tel.uygula(1, Hamle::At { tas: t1_kalan.id }).unwrap();

    // Rakip oyuncu 2, oyuncu 1'in dizisinden OkeyAl yapabilir -> oyuncu 1'e +130 Islenen cezası
    tel.uygula(2, Hamle::DestedenCek).unwrap();
    let ol_rakip = tel
        .uygula(
            2,
            Hamle::OkeyAl {
                masa_dizi: 0,
                tas: mavi_13_o2.id,
            },
        )
        .unwrap();
    assert!(ol_rakip.iter().any(|o| matches!(
        o,
        Olay::OkeyAlindi {
            oyuncu: 2,
            masa_dizi: 0,
            alinan_okey,
            ..
        } if *alinan_okey == ok_t.id
    )));
    assert!(ol_rakip.iter().any(|o| matches!(
        o,
        Olay::CezaKesildi(c) if c.oyuncu == 1 && c.tur == CezaTuru::Islenen && c.puan == 130
    )));
    tas_korunumu_dogrula(&tel);
}

#[test]
fn test_17_okey_al_son_tasla_alinamaz() {
    // Elde tek taş varken okey alınamaz (son taşla okeyi alıp okeyle bitirmenin dayanağı yok, Miraç 11-28)
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let okey = h.al_normal(Renk::Sari, 2);
    let kirmizi_8a = h.al_normal(Renk::Kirmizi, 8);
    let kirmizi_8b = h.al_normal(Renk::Kirmizi, 8);
    let ciftler = vec![
        vec![h.al_normal(Renk::Mavi, 3), h.al_normal(Renk::Mavi, 3)],
        vec![h.al_normal(Renk::Mavi, 4), h.al_normal(Renk::Mavi, 4)],
        vec![h.al_normal(Renk::Siyah, 5), h.al_normal(Renk::Siyah, 5)],
        vec![h.al_normal(Renk::Siyah, 6), h.al_normal(Renk::Siyah, 6)],
        vec![okey, kirmizi_8a],
    ];
    let mut el1 = Vec::new();
    for c in &ciftler {
        el1.extend_from_slice(c);
    }
    el1.push(kirmizi_8b);
    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h.al_normal(Renk::Siyah, 2)],
            el1,
            vec![h.al_normal(Renk::Siyah, 3)],
            vec![h.al_normal(Renk::Siyah, 4)],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();
    el.uygula(
        1,
        Hamle::Ac {
            diziler: ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    assert_eq!(el.eller()[1].len(), 1);
    let okeyli = el
        .masa_dizileri()
        .iter()
        .position(|md| md.taslar.iter().any(|ft| ft.id == okey.id))
        .expect("okeyli çift masada");
    // Pozitif kontrol: taş okeyin yerine geçerdi; red yalnız tek taş kuralından gelir
    assert!(el.masa_dizileri()[okeyli]
        .okey_almayi_degerlendir(kirmizi_8b.tas, el.okey())
        .is_ok());
    assert_eq!(
        el.uygula(
            1,
            Hamle::OkeyAl {
                masa_dizi: okeyli,
                tas: kirmizi_8b.id,
            },
        ),
        Err(KuralHatasi::AtilacakTasKalmadi)
    );
    assert_eq!(el.eller()[1].len(), 1);
    assert!(el.masa_dizileri()[okeyli].taslar.iter().any(|ft| ft.id == okey.id));
    tas_korunumu_dogrula(&el);
}

#[test]
fn test_17_okey_al_iki_okeyli_dortlu_perde_reddedilir() {
    // 2 gerçek renk + 2 okeyden oluşan 4'lü perde eksik renkle OkeyAl reddedilir,
    // okeyler masada kalır ve tas_islenebilir_mi false döner.
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let okey_1 = h.al_normal(Renk::Sari, 2);
    let okey_2 = h.al_normal(Renk::Sari, 2);

    // 2 gerçek renk + 2 okey (40) + 13x3 (39) + 12x3 (36) = 115 >= 101
    let p4_iki_okey = vec![
        h.al_normal(Renk::Sari, 10),
        h.al_normal(Renk::Mavi, 10),
        okey_1,
        okey_2,
    ];
    let p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let siyah_10 = h.al_normal(Renk::Siyah, 10);
    let kirmizi_10 = h.al_normal(Renk::Kirmizi, 10);
    let kalan = h.al_normal(Renk::Mavi, 1);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p4_iki_okey);
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&p12);
    el1.push(siyah_10);
    el1.push(kirmizi_10);
    el1.push(kalan);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h.al_normal(Renk::Mavi, 3)],
            el1,
            vec![h.al_normal(Renk::Mavi, 4)],
            vec![h.al_normal(Renk::Mavi, 5)],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p4_iki_okey), idleri(&p13), idleri(&p12)],
        },
    )
    .unwrap();

    assert_eq!(el.masa_dizileri()[0].dizi.tur, DiziTuru::Per);
    assert_eq!(el.masa_dizileri()[0].taslar.len(), 4);

    // Eksik renklerle OkeyAl reddedilir; okeyler masada kalır ve taş işlenebilir sayılmaz.
    for eksik in [siyah_10, kirmizi_10] {
        assert!(!el.masa_dizileri()[0].tas_islenebilir_mi(eksik.tas, el.okey()));
        assert_eq!(
            el.uygula(
                1,
                Hamle::OkeyAl {
                    masa_dizi: 0,
                    tas: eksik.id,
                },
            ),
            Err(KuralHatasi::IslemeBasarisiz)
        );
    }

    assert_eq!(el.masa_dizileri()[0].taslar.len(), 4);
    assert!(el.masa_dizileri()[0]
        .taslar
        .iter()
        .any(|ft| ft.id == okey_1.id));
    assert!(el.masa_dizileri()[0]
        .taslar
        .iter()
        .any(|ft| ft.id == okey_2.id));
    assert!(!el.eller()[1]
        .iter()
        .any(|ft| ft.id == okey_1.id || ft.id == okey_2.id));
    assert!(el.eller()[1].iter().any(|ft| ft.id == siyah_10.id));
    assert!(el.eller()[1].iter().any(|ft| ft.id == kirmizi_10.id));
    tas_korunumu_dogrula(&el);
}

#[test]
fn test_17_okey_al_sahte_okeyli_dortlu_per() {
    // Sahte okey (okeyin değerindeki taş) gerçek renk sayılır:
    // okey = Sari 5 iken [Kirmizi 5, Mavi 5, SahteOkey(Sari 5), okey] 4'lü perinden
    // eksik renk (Siyah 5) ile OkeyAl başarılı olur ve okey ele gelir.
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 4); // okey = Sari 5
    let sahte = h.al_sahte();
    let sahte_2 = h.al_sahte();
    let okey = h.al_normal(Renk::Sari, 5);

    // 4'lü 5 peri (20) + 4'lü 13 peri (52) + 3'lü 12 peri (36) = 108 >= 101
    let p4_sahte = vec![
        h.al_normal(Renk::Kirmizi, 5),
        h.al_normal(Renk::Mavi, 5),
        sahte,
        okey,
    ];
    let p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
        h.al_normal(Renk::Kirmizi, 13),
    ];
    let p12 = vec![
        h.al_normal(Renk::Sari, 12),
        h.al_normal(Renk::Mavi, 12),
        h.al_normal(Renk::Siyah, 12),
    ];
    let siyah_5 = h.al_normal(Renk::Siyah, 5);
    let kalan = h.al_normal(Renk::Mavi, 1);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p4_sahte);
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&p12);
    el1.push(sahte_2);
    el1.push(siyah_5);
    el1.push(kalan);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 4,
            },
        ),
        eller: [
            vec![h.al_normal(Renk::Mavi, 2)],
            el1,
            vec![h.al_normal(Renk::Mavi, 3)],
            vec![h.al_normal(Renk::Mavi, 4)],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    assert_eq!(
        el.okey(),
        TasDegeri {
            renk: Renk::Sari,
            sayi: 5,
        }
    );

    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p4_sahte), idleri(&p13), idleri(&p12)],
        },
    )
    .unwrap();

    assert_eq!(el.masa_dizileri()[0].dizi.tur, DiziTuru::Per);
    assert_eq!(el.masa_dizileri()[0].taslar.len(), 4);

    // Sahte okey zaten Sarı 5 rengini doldurduğu için ikinci sahte okeyle OkeyAl reddedilir.
    assert_eq!(
        el.uygula(
            1,
            Hamle::OkeyAl {
                masa_dizi: 0,
                tas: sahte_2.id,
            },
        ),
        Err(KuralHatasi::IslemeBasarisiz)
    );

    // Eksik 4. renk olan Siyah 5 ile OkeyAl başarılı olur; gerçek okey oyuncunun eline gelir.
    assert!(el.masa_dizileri()[0].tas_islenebilir_mi(siyah_5.tas, el.okey()));
    let ol = el
        .uygula(
            1,
            Hamle::OkeyAl {
                masa_dizi: 0,
                tas: siyah_5.id,
            },
        )
        .unwrap();
    assert_eq!(
        ol,
        vec![Olay::OkeyAlindi {
            oyuncu: 1,
            masa_dizi: 0,
            konan_tas: siyah_5.id,
            alinan_okey: okey.id,
            dizi: el.masa_dizileri()[0].dizi.clone(),
        }]
    );
    assert_eq!(el.masa_dizileri()[0].taslar.len(), 4);
    assert_eq!(el.masa_dizileri()[0].dizi.tur, DiziTuru::Per);
    assert_eq!(el.masa_dizileri()[0].dizi.deger, 20);
    assert!(el.masa_dizileri()[0]
        .taslar
        .iter()
        .any(|ft| ft.id == sahte.id));
    assert!(el.masa_dizileri()[0]
        .taslar
        .iter()
        .any(|ft| ft.id == siyah_5.id));
    assert!(!el.masa_dizileri()[0]
        .taslar
        .iter()
        .any(|ft| ft.id == okey.id));
    assert!(el.eller()[1].iter().any(|ft| ft.id == okey.id));
    assert!(!el.eller()[1].iter().any(|ft| ft.id == siyah_5.id));
    assert!(el.cezalar().is_empty());
    tas_korunumu_dogrula(&el);
}
