use okey_kural::puan::el_ham_puanlari;
use okey_kural::{
    cift_olarak_degerlendir, dizi_degerlendir, el_puanla, tam_set, AcilisTuru, Bitis, BitisTuru,
    Ceza, CezaTuru, DiziTuru, El, ElDurumu, ElKurulum, FizikselTas, Hamle, KuralHatasi, Olay,
    Renk, Tas, TasDegeri, TasId, TUR_BASINA_ISLEME_SINIRI,
};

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

fn gosterge_sari_1(h: &mut Havuz) -> (TasId, TasDegeri) {
    let g = h.al_normal(Renk::Sari, 1);
    (
        g.id,
        TasDegeri {
            renk: Renk::Sari,
            sayi: 1,
        },
    )
}

// ---------------------------------------------------------------------------
// Madde 1: Deste 0 otomatik bitiş (normal atış, zaman aşımı, OyuncuBitti önceliği)
// ---------------------------------------------------------------------------

#[test]
fn k1_m01_deste_sifir_otomatik_bitis_ve_zaman_asimi() {
    // A) Son deste taşı çekilip atıldığı anda sıra devredilmeden DesteBitti olur.
    let mut h = Havuz::yeni();
    let gosterge = gosterge_sari_1(&mut h); // okey = Sari 2
    let o0_t = h.al_normal(Renk::Mavi, 3);
    let o1_at = h.al_normal(Renk::Mavi, 4);
    let o1_kal = h.al_normal(Renk::Mavi, 5);
    let o2_kal = h.al_normal(Renk::Mavi, 6);
    let o3_kal = h.al_normal(Renk::Mavi, 7);
    let son_tas = h.al_normal(Renk::Mavi, 8);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge,
        eller: [
            vec![o0_t],
            vec![o1_at, o1_kal],
            vec![o2_kal],
            vec![o3_kal],
        ],
        deste: vec![son_tas],
    })
    .unwrap();

    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();
    assert!(!el.bitti_mi());
    assert_eq!(el.sira(), 2);

    el.uygula(2, Hamle::DestedenCek).unwrap();
    assert!(el.deste().is_empty());
    let olaylar = el.uygula(2, Hamle::At { tas: son_tas.id }).unwrap();
    assert_eq!(
        olaylar,
        vec![
            Olay::Atildi {
                oyuncu: 2,
                tas: son_tas.id,
            },
            Olay::ElBitti {
                bitis: Bitis::DesteBitti,
            },
        ]
    );
    assert_eq!(el.durum(), ElDurumu::Bitti(Bitis::DesteBitti));
    assert_eq!(el.sira(), 2);
    assert_eq!(el.uygula(3, Hamle::SoldanAl), Err(KuralHatasi::ElBitti));
    assert_eq!(el.uygula(3, Hamle::SoldanAlma), Err(KuralHatasi::ElBitti));
    assert_eq!(el_puanla(&el), [202, 202, 202, 202]);

    // B) Zaman aşımı otomatik çek+at yolunda da deste boşalınca DesteBitti olur.
    let mut h2 = Havuz::yeni();
    let g2 = gosterge_sari_1(&mut h2);
    let b_o1_at = h2.al_normal(Renk::Mavi, 4);
    let b_o1_kal = h2.al_normal(Renk::Mavi, 5);
    let b_o2_kal = h2.al_normal(Renk::Mavi, 6);
    let b_son = h2.al_normal(Renk::Mavi, 10);

    let mut el_za = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: g2,
        eller: [
            vec![h2.al_normal(Renk::Mavi, 3)],
            vec![b_o1_at, b_o1_kal],
            vec![b_o2_kal],
            vec![h2.al_normal(Renk::Mavi, 7)],
        ],
        deste: vec![b_son],
    })
    .unwrap();

    el_za.uygula(1, Hamle::At { tas: b_o1_at.id }).unwrap();
    let ol_za = el_za.uygula(2, Hamle::ZamanAsimi).unwrap();
    assert_eq!(
        ol_za,
        vec![
            Olay::CezaKesildi(Ceza {
                oyuncu: 2,
                tur: CezaTuru::SureAsimi,
                puan: 202,
            }),
            Olay::DestedenCekildi {
                oyuncu: 2,
                tas: b_son.id,
            },
            Olay::Atildi {
                oyuncu: 2,
                tas: b_son.id,
            },
            Olay::ElBitti {
                bitis: Bitis::DesteBitti,
            },
        ]
    );
    assert_eq!(el_za.durum(), ElDurumu::Bitti(Bitis::DesteBitti));
    assert_eq!(el_za.sira(), 2);
    assert_eq!(el_puanla(&el_za), [202, 202, 404, 202]);

    // C) Son taşı çeken oyuncu elini bitiriyorsa DesteBitti değil OyuncuBitti önceliklidir.
    let mut h3 = Havuz::yeni();
    let g3 = gosterge_sari_1(&mut h3);
    let c_o1_at = h3.al_normal(Renk::Mavi, 1);
    let c_o1_kal = h3.al_normal(Renk::Mavi, 2);
    let c_p13 = vec![
        h3.al_normal(Renk::Sari, 13),
        h3.al_normal(Renk::Mavi, 13),
        h3.al_normal(Renk::Siyah, 13),
    ];
    let c_p12 = vec![
        h3.al_normal(Renk::Sari, 12),
        h3.al_normal(Renk::Mavi, 12),
        h3.al_normal(Renk::Siyah, 12),
    ];
    let c_s26 = vec![
        h3.al_normal(Renk::Kirmizi, 5),
        h3.al_normal(Renk::Kirmizi, 6),
        h3.al_normal(Renk::Kirmizi, 7),
        h3.al_normal(Renk::Kirmizi, 8),
    ];
    let c_son = h3.al_normal(Renk::Kirmizi, 9);

    let mut c_el2 = Vec::new();
    c_el2.extend_from_slice(&c_p13);
    c_el2.extend_from_slice(&c_p12);
    c_el2.extend_from_slice(&c_s26);

    let mut el_bit = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: g3,
        eller: [
            vec![h3.al_normal(Renk::Mavi, 4)],
            vec![c_o1_at, c_o1_kal],
            c_el2,
            vec![h3.al_normal(Renk::Mavi, 3)],
        ],
        deste: vec![c_son],
    })
    .unwrap();

    el_bit.uygula(1, Hamle::At { tas: c_o1_at.id }).unwrap();
    el_bit.uygula(2, Hamle::DestedenCek).unwrap();
    assert!(el_bit.deste().is_empty());
    el_bit
        .uygula(
            2,
            Hamle::Ac {
                diziler: vec![idleri(&c_p13), idleri(&c_p12), idleri(&c_s26)],
            },
        )
        .unwrap();
    el_bit.uygula(2, Hamle::At { tas: c_son.id }).unwrap();
    assert_eq!(
        el_bit.durum(),
        ElDurumu::Bitti(Bitis::OyuncuBitti {
            kazanan: 2,
            tur: BitisTuru::Elden,
        })
    );
}

// ---------------------------------------------------------------------------
// Madde 2: Hatalı açma kilidi kalkar ve el başına en çok bir HataliAcma cezası
// ---------------------------------------------------------------------------

#[test]
fn k1_m02_hatali_acma_kilidi_kalkar_ve_el_basina_tek_ceza() {
    let mut h = Havuz::yeni();
    let gosterge = gosterge_sari_1(&mut h); // okey = Sari 2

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

    let o2_t1 = h.al_normal(Renk::Siyah, 3);
    let o2_t2 = h.al_normal(Renk::Siyah, 4);
    let o2_at1 = h.al_normal(Renk::Siyah, 5);
    let o2_at2 = h.al_normal(Renk::Siyah, 6);

    let o3_at = h.al_normal(Renk::Mavi, 3);
    let o3_kal = h.al_normal(Renk::Mavi, 4);
    let o0_at = h.al_normal(Renk::Mavi, 5);
    let o0_kal = h.al_normal(Renk::Mavi, 6);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&p12);
    el1.extend_from_slice(&s26);
    el1.push(o1_at);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge,
        eller: [
            vec![o0_at, o0_kal],
            el1,
            vec![o2_t1, o2_t2, o2_at1, o2_at2],
            vec![o3_at, o3_kal],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // 1) Oyuncu 1: ilk hatalı OtomatikAc -> +101 HataliAcma
    let ol_ilk = el
        .uygula(
            1,
            Hamle::OtomatikAc {
                bloklar: vec![idleri(&p13), idleri(&p12)],
            },
        )
        .unwrap();
    assert_eq!(
        ol_ilk,
        vec![Olay::CezaKesildi(Ceza {
            oyuncu: 1,
            tur: CezaTuru::HataliAcma,
            puan: 101,
        })]
    );

    // 2) Aynı turda ikinci hatalı OtomatikAc -> kilit yok, ek ceza yok; hata döner, durum değişmez
    let ikinci = el.uygula(
        1,
        Hamle::OtomatikAc {
            bloklar: vec![idleri(&p13)],
        },
    );
    assert_eq!(ikinci, Err(KuralHatasi::AcilisBarajiTutmadi));
    assert_eq!(el.cezalar().len(), 1);

    // 3) Aynı turda geçerli OtomatikAc -> başarıyla açar!
    let ol_gecerli = el
        .uygula(
            1,
            Hamle::OtomatikAc {
                bloklar: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
            },
        )
        .unwrap();
    assert!(matches!(
        ol_gecerli[0],
        Olay::Acildi {
            oyuncu: 1,
            tur: AcilisTuru::SeriVeyaPer,
            toplam_deger: 101,
            ..
        }
    ));
    assert_eq!(el.acilislar()[1], AcilisTuru::SeriVeyaPer);
    // Oyuncu 1 elindeki son taşı atarsa biter; el devam etsin diye önce bir taş daha çekmesini değil
    // burada 2. oyuncuyu ayrı kurulumda test edelim.
    let mut h2 = Havuz::yeni();
    let g2 = gosterge_sari_1(&mut h2);
    let t1_at = h2.al_normal(Renk::Mavi, 1);
    let t1_at2 = h2.al_normal(Renk::Mavi, 7);
    let t1_kal = h2.al_normal(Renk::Mavi, 2);
    let t2_a = h2.al_normal(Renk::Siyah, 3);
    let t2_b = h2.al_normal(Renk::Siyah, 4);
    let t2_at = h2.al_normal(Renk::Siyah, 5);
    let t3_at = h2.al_normal(Renk::Mavi, 3);
    let t3_kal = h2.al_normal(Renk::Mavi, 4);
    let t0_at = h2.al_normal(Renk::Mavi, 5);
    let t0_kal = h2.al_normal(Renk::Mavi, 6);

    let mut el2 = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: g2,
        eller: [
            vec![t0_at, t0_kal],
            vec![t1_at, t1_at2, t1_kal],
            vec![t2_a, t2_b, t2_at],
            vec![t3_at, t3_kal],
        ],
        deste: h2.kalan_hepsi(),
    })
    .unwrap();

    // Tur 1: Oyuncu 1 atar; Oyuncu 2 ilk hatalı açma (+101), sonra atar.
    el2.uygula(1, Hamle::At { tas: t1_at.id }).unwrap();
    el2.uygula(2, Hamle::DestedenCek).unwrap();
    let o2_ilk = el2
        .uygula(
            2,
            Hamle::OtomatikAc {
                bloklar: vec![vec![t2_a.id, t2_b.id]],
            },
        )
        .unwrap();
    assert_eq!(o2_ilk.len(), 1);
    el2.uygula(2, Hamle::At { tas: t2_at.id }).unwrap();

    // Oyuncu 3, 0, 1 normal oynar.
    el2.uygula(3, Hamle::DestedenCek).unwrap();
    el2.uygula(3, Hamle::At { tas: t3_at.id }).unwrap();
    el2.uygula(0, Hamle::DestedenCek).unwrap();
    el2.uygula(0, Hamle::At { tas: t0_at.id }).unwrap();
    el2.uygula(1, Hamle::DestedenCek).unwrap();
    el2.uygula(1, Hamle::At { tas: t1_at2.id }).unwrap();

    // Tur 2: Oyuncu 2 aynı elde ikinci kez hatalı açma dener -> ceza yazılmaz!
    el2.uygula(2, Hamle::DestedenCek).unwrap();
    let o2_tur2 = el2.uygula(
        2,
        Hamle::OtomatikAc {
            bloklar: vec![vec![t2_a.id, t2_b.id]],
        },
    );
    assert_eq!(o2_tur2, Err(KuralHatasi::AcilisBarajiTutmadi));
    assert_eq!(
        el2.cezalar(),
        &[Ceza {
            oyuncu: 2,
            tur: CezaTuru::HataliAcma,
            puan: 101,
        }]
    );
}

// ---------------------------------------------------------------------------
// Madde 3: Takımlı modda eş sınırı (Isle, CiftIsle, tas_masaya_islek_mi)
// ---------------------------------------------------------------------------

#[test]
fn k1_m03_takimli_es_siniri_isle_cift_isle_ve_islek() {
    let mut h = Havuz::yeni();
    let gosterge = gosterge_sari_1(&mut h); // okey = Sari 2

    // Takım B = {1, 3}, Takım A = {0, 2}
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
    let o1_kal = h.al_normal(Renk::Siyah, 1);

    let o2_ciftler = vec![
        vec![h.al_normal(Renk::Mavi, 2), h.al_normal(Renk::Mavi, 2)],
        vec![h.al_normal(Renk::Mavi, 3), h.al_normal(Renk::Mavi, 3)],
        vec![h.al_normal(Renk::Mavi, 4), h.al_normal(Renk::Mavi, 4)],
        vec![h.al_normal(Renk::Mavi, 5), h.al_normal(Renk::Mavi, 5)],
        vec![h.al_normal(Renk::Mavi, 6), h.al_normal(Renk::Mavi, 6)],
    ];
    let o2_k13 = h.al_normal(Renk::Kirmizi, 13);
    let o2_at = h.al_normal(Renk::Siyah, 2);
    let o2_kal = h.al_normal(Renk::Siyah, 3);

    let o3_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
        vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
        vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
        vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
        vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
    ];
    let o3_k12 = h.al_normal(Renk::Kirmizi, 12); // eş O1'in p12'sine uyar
    let o3_k9 = h.al_normal(Renk::Kirmizi, 9); // eş O1'in s26'sına uyar -> işlek sayılmamalı!
    let o3_kal = h.al_normal(Renk::Siyah, 8);

    let o0_p11 = vec![
        h.al_normal(Renk::Sari, 11),
        h.al_normal(Renk::Mavi, 11),
        h.al_normal(Renk::Siyah, 11),
    ];
    let o0_p10 = vec![
        h.al_normal(Renk::Sari, 10),
        h.al_normal(Renk::Mavi, 10),
        h.al_normal(Renk::Siyah, 10),
    ];
    let o0_s45 = vec![
        h.al_normal(Renk::Mavi, 7),
        h.al_normal(Renk::Mavi, 8),
        h.al_normal(Renk::Mavi, 9),
        h.al_normal(Renk::Mavi, 10),
        h.al_normal(Renk::Mavi, 11),
    ];
    let o0_cift = [h.al_normal(Renk::Siyah, 9), h.al_normal(Renk::Siyah, 9)];
    let o0_k12 = h.al_normal(Renk::Kirmizi, 12); // rakip O1'in p12'sine işlek!
    let o0_kal = h.al_normal(Renk::Siyah, 10);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&o1_p13);
    el1.extend_from_slice(&o1_p12);
    el1.extend_from_slice(&o1_s26);
    el1.push(o1_at);
    el1.push(o1_kal);

    let mut el2: Vec<FizikselTas> = o2_ciftler.iter().flatten().copied().collect();
    el2.push(o2_k13);
    el2.push(o2_at);
    el2.push(o2_kal);

    let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
    el3.push(o3_k12);
    el3.push(o3_k9);
    el3.push(o3_kal);

    let mut el0 = Vec::new();
    el0.extend_from_slice(&o0_p11);
    el0.extend_from_slice(&o0_p10);
    el0.extend_from_slice(&o0_s45);
    el0.extend_from_slice(&o0_cift);
    el0.push(o0_k12);
    el0.push(o0_kal);

    let mut el = El::kurulumdan_ayarli(
        ElKurulum {
            dagitici: 0,
            gosterge,
            eller: [el0, el1, el2, el3],
            deste: h.kalan_hepsi(),
        },
        true,
    )
    .unwrap();

    // Oyuncu 1 (B) açar (masa 0=p13, 1=p12, 2=s26) ve atar.
    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&o1_p13), idleri(&o1_p12), idleri(&o1_s26)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    // Oyuncu 2 (A) 5 çift açar, rakip O1'in p13'üne işler -> kabul (+130 Islenen), atar.
    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: o2_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    let ol_rakip = el
        .uygula(
            2,
            Hamle::Isle {
                masa_dizi: 0,
                tas: o2_k13.id,
            },
        )
        .unwrap();
    assert!(ol_rakip.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 1,
        tur: CezaTuru::Islenen,
        puan: 130,
    })));
    el.uygula(2, Hamle::At { tas: o2_at.id }).unwrap();

    // Oyuncu 3 (B — O1'in eşi) açar; eş O1'in p12'sine Isle serbest ve cezasız!
    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(
        3,
        Hamle::Ac {
            diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    // Kopyada denenir: ana akış eşin p12 dizisinin rakibe işlek kaldığını sınar.
    let hata_isle = el.clone().uygula(
        3,
        Hamle::Isle {
            masa_dizi: 1,
            tas: o3_k12.id,
        },
    );
    // Eşe işleme serbest ve eşe Islenen cezası yazılmaz.
    let ol_es = hata_isle.unwrap();
    assert!(ol_es.iter().all(|o| !matches!(o, Olay::CezaKesildi(_))));

    // O3 için Kirmizi 9 yalnız eş O1'in s26'sına uyuyor -> tas_masaya_islek_mi false ve atınca ceza yok!
    assert!(!el.tas_masaya_islek_mi(o3_k9.tas));
    let ol_o3_at = el.uygula(3, Hamle::At { tas: o3_k9.id }).unwrap();
    assert!(ol_o3_at.iter().all(|o| !matches!(o, Olay::CezaKesildi(_))));

    // Oyuncu 0 (A — O2'nin eşi) seri/per açar:
    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(
        0,
        Hamle::Ac {
            diziler: vec![idleri(&o0_p11), idleri(&o0_p10), idleri(&o0_s45)],
        },
    )
    .unwrap();

    // Eş O2'nin çiftine CiftIsle serbest ve cezasız (aynı çift bir kopyada denenir, ana akış rakibe devam eder).
    let ol_cift_es = el
        .clone()
        .uygula(
            0,
            Hamle::CiftIsle {
                hedef_oyuncu: 2,
                taslar: [o0_cift[0].id, o0_cift[1].id],
            },
        )
        .unwrap();
    assert!(ol_cift_es.iter().all(|o| !matches!(o, Olay::CezaKesildi(_))));

    // Rakip O3'ün çiftine CiftIsle kabul ve +180 Islenen!
    let ol_cift_rakip = el
        .uygula(
            0,
            Hamle::CiftIsle {
                hedef_oyuncu: 3,
                taslar: [o0_cift[0].id, o0_cift[1].id],
            },
        )
        .unwrap();
    assert!(ol_cift_rakip.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 3,
        tur: CezaTuru::Islenen,
        puan: 180,
    })));

    // O0 için Kirmizi 12 rakip O1'in p12'sine işlek -> tas_masaya_islek_mi true ve atınca +101 IslekTasAtma!
    assert!(el.tas_masaya_islek_mi(o0_k12.tas));
    let ol_o0_at = el.uygula(0, Hamle::At { tas: o0_k12.id }).unwrap();
    assert!(ol_o0_at.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 0,
        tur: CezaTuru::IslekTasAtma,
        puan: 101,
    })));
}

// ---------------------------------------------------------------------------
// Madde 4: Çifte işleme cezası (iki taşın toplam değeri × 10)
// ---------------------------------------------------------------------------

#[test]
fn k1_m04_cifte_isleme_cezasi_normal_ve_okeyli() {
    let mut h = Havuz::yeni();
    let gosterge = gosterge_sari_1(&mut h); // okey = Sari 2

    let o1_ciftler = vec![
        vec![h.al_normal(Renk::Sari, 3), h.al_normal(Renk::Sari, 3)],
        vec![h.al_normal(Renk::Sari, 4), h.al_normal(Renk::Sari, 4)],
        vec![h.al_normal(Renk::Sari, 5), h.al_normal(Renk::Sari, 5)],
        vec![h.al_normal(Renk::Sari, 6), h.al_normal(Renk::Sari, 6)],
        vec![h.al_normal(Renk::Sari, 7), h.al_normal(Renk::Sari, 7)],
    ];
    let o1_kendi = [h.al_normal(Renk::Siyah, 5), h.al_normal(Renk::Siyah, 5)];
    let o1_at = h.al_normal(Renk::Siyah, 1);
    let o1_kal = h.al_normal(Renk::Siyah, 2);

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
        h.al_normal(Renk::Kirmizi, 5),
        h.al_normal(Renk::Kirmizi, 6),
        h.al_normal(Renk::Kirmizi, 7),
        h.al_normal(Renk::Kirmizi, 8),
    ];
    let o2_c7 = [h.al_normal(Renk::Mavi, 7), h.al_normal(Renk::Mavi, 7)];
    let o2_cok = [h.al_normal(Renk::Mavi, 11), h.al_normal(Renk::Sari, 2)]; // 11+11=22 -> 220
    let o2_csahte = [h.al_sahte(), h.al_sahte()]; // 2+2=4 -> 40
    let o2_at = h.al_normal(Renk::Siyah, 3);

    let mut el1: Vec<FizikselTas> = o1_ciftler.iter().flatten().copied().collect();
    el1.extend_from_slice(&o1_kendi);
    el1.push(o1_at);
    el1.push(o1_kal);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&o2_p13);
    el2.extend_from_slice(&o2_p12);
    el2.extend_from_slice(&o2_s26);
    el2.extend_from_slice(&o2_c7);
    el2.extend_from_slice(&o2_cok);
    el2.extend_from_slice(&o2_csahte);
    el2.push(o2_at);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge,
        eller: [
            vec![h.al_normal(Renk::Mavi, 1)],
            el1,
            el2,
            vec![h.al_normal(Renk::Mavi, 2)],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // Kendi çiftine işleme cezasız
    el.uygula(
        1,
        Hamle::Ac {
            diziler: o1_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    let ol_kendi = el
        .uygula(
            1,
            Hamle::CiftIsle {
                hedef_oyuncu: 1,
                taslar: [o1_kendi[0].id, o1_kendi[1].id],
            },
        )
        .unwrap();
    assert!(ol_kendi.iter().all(|o| !matches!(o, Olay::CezaKesildi(_))));
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    // Rakip O2 -> O1'e üç ayrı çift işler: 140, 220, 40
    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&o2_p13), idleri(&o2_p12), idleri(&o2_s26)],
        },
    )
    .unwrap();

    let ol_7 = el
        .uygula(
            2,
            Hamle::CiftIsle {
                hedef_oyuncu: 1,
                taslar: [o2_c7[0].id, o2_c7[1].id],
            },
        )
        .unwrap();
    assert!(ol_7.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 1,
        tur: CezaTuru::Islenen,
        puan: 140,
    })));

    let ol_ok = el
        .uygula(
            2,
            Hamle::CiftIsle {
                hedef_oyuncu: 1,
                taslar: [o2_cok[0].id, o2_cok[1].id],
            },
        )
        .unwrap();
    assert!(ol_ok.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 1,
        tur: CezaTuru::Islenen,
        puan: 220,
    })));

    let ol_sahte = el
        .uygula(
            2,
            Hamle::CiftIsle {
                hedef_oyuncu: 1,
                taslar: [o2_csahte[0].id, o2_csahte[1].id],
            },
        )
        .unwrap();
    assert!(ol_sahte.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 1,
        tur: CezaTuru::Islenen,
        puan: 40,
    })));
}

// ---------------------------------------------------------------------------
// Madde 5: Çift açan elde kalan ×2 (DesteBitti dahil)
// ---------------------------------------------------------------------------

#[test]
fn k1_m05_cift_acan_elde_kalan_2x_deste_bitti() {
    let mut h = Havuz::yeni();
    let gosterge = gosterge_sari_1(&mut h); // okey = Sari 2

    // O1: seri/per açar, elde Siyah 10 (10) kalır -> DesteBitti'de ×1 = 10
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
    let o1_kal = h.al_normal(Renk::Siyah, 10);
    let o1_at = h.al_normal(Renk::Mavi, 1);

    // O2: çift açar, elde gerçek okey (101) + Siyah 5 (5) = 106 kalır -> DesteBitti'de ×2 = 212
    let o2_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
        vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
        vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
        vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
        vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
    ];
    let o2_kal_ok = h.al_normal(Renk::Sari, 2);
    let o2_kal_5 = h.al_normal(Renk::Siyah, 5);
    let son_tas = h.al_normal(Renk::Mavi, 3);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&o1_p13);
    el1.extend_from_slice(&o1_p12);
    el1.extend_from_slice(&o1_s26);
    el1.push(o1_kal);
    el1.push(o1_at);

    let mut el2: Vec<FizikselTas> = o2_ciftler.iter().flatten().copied().collect();
    el2.push(o2_kal_ok);
    el2.push(o2_kal_5);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge,
        eller: [
            vec![h.al_normal(Renk::Mavi, 4)],
            el1,
            el2,
            vec![h.al_normal(Renk::Mavi, 5)],
        ],
        deste: vec![son_tas],
    })
    .unwrap();

    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&o1_p13), idleri(&o1_p12), idleri(&o1_s26)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: o2_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(2, Hamle::At { tas: son_tas.id }).unwrap();

    assert_eq!(el.durum(), ElDurumu::Bitti(Bitis::DesteBitti));
    assert_eq!(el_ham_puanlari(&el), [202, 10, 212, 202]);
}

// ---------------------------------------------------------------------------
// Madde 11: Açamadan elde okey (+101×n tüm bitiş türlerinde, takımlı eş önce gelir)
// ---------------------------------------------------------------------------

#[test]
fn k1_m11_acamadan_elde_okey_tum_bitis_turleri_ve_takimli_es() {
    // 1) DesteBitti: 2 gerçek okey (404), 1 gerçek okey (303), 2 sahte okey (202), 0 okey (202)
    {
        let mut h = Havuz::yeni();
        let g = gosterge_sari_1(&mut h); // okey = Sari 2
        let ok1 = h.al_normal(Renk::Sari, 2);
        let ok2 = h.al_normal(Renk::Sari, 2);
        let sh1 = h.al_sahte();
        let sh2 = h.al_sahte();
        let o1_at = h.al_normal(Renk::Mavi, 3);
        let o1_kal = h.al_normal(Renk::Mavi, 4);

        let mut el = El::kurulumdan(ElKurulum {
            dagitici: 0,
            gosterge: g,
            eller: [
                vec![ok1, ok2],
                vec![o1_at, o1_kal],
                vec![sh1, sh2],
                vec![h.al_normal(Renk::Mavi, 5)],
            ],
            deste: Vec::new(),
        })
        .unwrap();
        el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();
        assert_eq!(el.durum(), ElDurumu::Bitti(Bitis::DesteBitti));
        assert_eq!(el_ham_puanlari(&el), [404, 202, 202, 202]);
    }

    // Yardımcı: O1 bitirir (Normal / Okeyle / Elden / EldenOkeyle / Ciftle / CiftleOkeyle),
    // açmamış O2 ve O3'te gerçek okey dağılımını test eder.
    let kur_bitis = |tur: BitisTuru, takimli: bool, o2_okey: usize, o3_okey: usize| -> El {
        let mut h = Havuz::yeni();
        let g = gosterge_sari_1(&mut h); // okey = Sari 2

        let ciftle = matches!(tur, BitisTuru::Ciftle | BitisTuru::CiftleOkeyle);
        let elden = matches!(tur, BitisTuru::Elden | BitisTuru::EldenOkeyle);
        let okeyle = matches!(
            tur,
            BitisTuru::Okeyle | BitisTuru::CiftleOkeyle | BitisTuru::EldenOkeyle
        );

        let o1_bitis = if okeyle {
            h.al_normal(Renk::Sari, 2)
        } else {
            h.al_normal(Renk::Siyah, 1)
        };

        let mut o2_el = vec![h.al_sahte()]; // sahte okey ek ceza yazmamalı
        for _ in 0..o2_okey {
            o2_el.push(h.al_normal(Renk::Sari, 2));
        }
        let mut o3_el = vec![h.al_normal(Renk::Mavi, 4)];
        for _ in 0..o3_okey {
            o3_el.push(h.al_normal(Renk::Sari, 2));
        }
        let o0_el = vec![h.al_normal(Renk::Mavi, 5)];

        let o1_ilk_at = h.al_normal(Renk::Mavi, 1);

        if elden {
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
            let mut el1 = Vec::new();
            el1.extend_from_slice(&p13);
            el1.extend_from_slice(&p12);
            el1.extend_from_slice(&s26);
            el1.push(o1_bitis);

            let mut el = El::kurulumdan_ayarli(
                ElKurulum {
                    dagitici: 0,
                    gosterge: g,
                    eller: [o0_el, el1, o2_el, o3_el],
                    deste: h.kalan_hepsi(),
                },
                takimli,
            )
            .unwrap();
            el.uygula(
                1,
                Hamle::Ac {
                    diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
                },
            )
            .unwrap();
            el.uygula(1, Hamle::At { tas: o1_bitis.id }).unwrap();
            return el;
        }

        if ciftle {
            let ciftler = vec![
                vec![h.al_normal(Renk::Sari, 3), h.al_normal(Renk::Sari, 3)],
                vec![h.al_normal(Renk::Sari, 4), h.al_normal(Renk::Sari, 4)],
                vec![h.al_normal(Renk::Sari, 5), h.al_normal(Renk::Sari, 5)],
                vec![h.al_normal(Renk::Sari, 6), h.al_normal(Renk::Sari, 6)],
                vec![h.al_normal(Renk::Sari, 7), h.al_normal(Renk::Sari, 7)],
            ];
            let mut el1: Vec<FizikselTas> = ciftler.iter().flatten().copied().collect();
            el1.push(o1_bitis);

            let mut el = El::kurulumdan_ayarli(
                ElKurulum {
                    dagitici: 0,
                    gosterge: g,
                    eller: [o0_el, el1, o2_el, o3_el],
                    deste: h.kalan_hepsi(),
                },
                takimli,
            )
            .unwrap();
            el.uygula(
                1,
                Hamle::Ac {
                    diziler: ciftler.iter().map(|c| idleri(c)).collect(),
                },
            )
            .unwrap();
            el.uygula(1, Hamle::At { tas: o1_bitis.id }).unwrap();
            return el;
        }

        // Normal / Okeyle (önceden açılmış -> 2. turda kendi dizisine işleyip biter)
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
        let d_o1 = h.al_normal(Renk::Kirmizi, 9);
        let d_o0 = h.al_normal(Renk::Siyah, 6);
        let d_o3 = h.al_normal(Renk::Siyah, 7);
        let d_o2 = h.al_normal(Renk::Siyah, 8);

        let mut deste = h.kalan_hepsi();
        deste.push(d_o1);
        deste.push(d_o0);
        deste.push(d_o3);
        deste.push(d_o2);

        let mut el1 = Vec::new();
        el1.extend_from_slice(&p13);
        el1.extend_from_slice(&p12);
        el1.extend_from_slice(&s26);
        el1.push(o1_ilk_at);
        el1.push(o1_bitis);

        let mut el = El::kurulumdan_ayarli(
            ElKurulum {
                dagitici: 0,
                gosterge: g,
                eller: [o0_el, el1, o2_el, o3_el],
                deste,
            },
            takimli,
        )
        .unwrap();

        el.uygula(
            1,
            Hamle::Ac {
                diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
            },
        )
        .unwrap();
        el.uygula(1, Hamle::At { tas: o1_ilk_at.id }).unwrap();

        el.uygula(2, Hamle::DestedenCek).unwrap();
        el.uygula(2, Hamle::At { tas: d_o2.id }).unwrap();
        el.uygula(3, Hamle::DestedenCek).unwrap();
        el.uygula(3, Hamle::At { tas: d_o3.id }).unwrap();
        el.uygula(0, Hamle::DestedenCek).unwrap();
        el.uygula(0, Hamle::At { tas: d_o0.id }).unwrap();

        el.uygula(1, Hamle::DestedenCek).unwrap();
        el.uygula(
            1,
            Hamle::Isle {
                masa_dizi: 2,
                tas: d_o1.id,
            },
        )
        .unwrap();
        el.uygula(1, Hamle::At { tas: o1_bitis.id }).unwrap();
        el
    };

    // Normal: O2'de 2 okey (404), O3'te 0 okey (202)
    assert_eq!(
        el_ham_puanlari(&kur_bitis(BitisTuru::Normal, false, 2, 0)),
        [202, -101, 404, 202]
    );
    // Okeyle: O2'de 1 okey (404 + 101 = 505), O3'te 0 okey (404)
    assert_eq!(
        el_ham_puanlari(&kur_bitis(BitisTuru::Okeyle, false, 1, 0)),
        [404, -202, 505, 404]
    );
    // Ciftle: O2'de 2 okey (404 + 202 = 606)
    assert_eq!(
        el_ham_puanlari(&kur_bitis(BitisTuru::Ciftle, false, 2, 0)),
        [404, -202, 606, 404]
    );
    // CiftleOkeyle: O2'de 1 okey (404 + 101 = 505)
    assert_eq!(
        el_ham_puanlari(&kur_bitis(BitisTuru::CiftleOkeyle, false, 1, 0)),
        [404, -404, 505, 404]
    );
    // Elden: O2'de 2 okey (404 + 202 = 606)
    assert_eq!(
        el_ham_puanlari(&kur_bitis(BitisTuru::Elden, false, 2, 0)),
        [404, -202, 606, 404]
    );
    // EldenOkeyle: O2'de 1 okey (808 + 101 = 909)
    assert_eq!(
        el_ham_puanlari(&kur_bitis(BitisTuru::EldenOkeyle, false, 1, 0)),
        [808, -404, 909, 808]
    );

    // Takımlı mod: eş (O3) açmamış ve elinde gerçek okey olsa bile cezası silinir (0)!
    // Rakip (O2) açmamış ve elinde gerçek okey var -> ek +101 yazılır.
    assert_eq!(
        el_ham_puanlari(&kur_bitis(BitisTuru::Normal, true, 1, 1)),
        [202, -101, 303, 0]
    );
    assert_eq!(
        el_ham_puanlari(&kur_bitis(BitisTuru::Okeyle, true, 0, 1)),
        [404, -202, 404, 0]
    );
    assert_eq!(
        el_ham_puanlari(&kur_bitis(BitisTuru::Elden, true, 1, 1)),
        [404, -202, 505, 0]
    );
}

// ---------------------------------------------------------------------------
// Madde 13: İki okey çift olamaz (dizi doğrulama, açma, otomatik açma, çift işleme)
// ---------------------------------------------------------------------------

#[test]
fn k1_m13_iki_okey_cift_olamaz() {
    let okey = TasDegeri {
        renk: Renk::Sari,
        sayi: 2,
    };
    let okey_tas = Tas::Normal {
        renk: Renk::Sari,
        sayi: 2,
    };

    // 1) Dizi doğrulaması: iki gerçek okey çift olamaz
    assert_eq!(
        cift_olarak_degerlendir(&[okey_tas, okey_tas], okey),
        Err(KuralHatasi::GecersizDizi)
    );
    assert_eq!(
        dizi_degerlendir(&[okey_tas, okey_tas], okey),
        Err(KuralHatasi::GecersizDizi)
    );

    // 1 gerçek taş + 1 okey, 1 sahte + 1 okey, 2 sahte hâlâ geçerli çifttir
    let c_norm_ok =
        cift_olarak_degerlendir(&[Tas::Normal { renk: Renk::Mavi, sayi: 9 }, okey_tas], okey)
            .unwrap();
    assert_eq!(c_norm_ok.tur, DiziTuru::Cift);
    assert_eq!(c_norm_ok.deger, 18);

    let c_sahte_ok = cift_olarak_degerlendir(&[Tas::SahteOkey, okey_tas], okey).unwrap();
    assert_eq!(c_sahte_ok.tur, DiziTuru::Cift);
    assert_eq!(c_sahte_ok.deger, 4);

    let c_iki_sahte = cift_olarak_degerlendir(&[Tas::SahteOkey, Tas::SahteOkey], okey).unwrap();
    assert_eq!(c_iki_sahte.tur, DiziTuru::Cift);
    assert_eq!(c_iki_sahte.deger, 4);

    // 2) Hamle::Ac, OtomatikAc ve CiftIsle reddetmeli
    let mut h = Havuz::yeni();
    let g = gosterge_sari_1(&mut h);
    let o1_dort_cift = vec![
        vec![h.al_normal(Renk::Sari, 3), h.al_normal(Renk::Sari, 3)],
        vec![h.al_normal(Renk::Sari, 4), h.al_normal(Renk::Sari, 4)],
        vec![h.al_normal(Renk::Sari, 5), h.al_normal(Renk::Sari, 5)],
        vec![h.al_normal(Renk::Sari, 6), h.al_normal(Renk::Sari, 6)],
    ];
    let o1_besinci_cift = vec![h.al_normal(Renk::Sari, 7), h.al_normal(Renk::Sari, 7)];
    let ok1 = h.al_normal(Renk::Sari, 2);
    let ok2 = h.al_normal(Renk::Sari, 2);
    let o1_at = h.al_normal(Renk::Mavi, 1);

    let mut el1: Vec<FizikselTas> = o1_dort_cift.iter().flatten().copied().collect();
    el1.extend_from_slice(&o1_besinci_cift);
    el1.push(ok1);
    el1.push(ok2);
    el1.push(o1_at);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: g,
        eller: [
            vec![h.al_normal(Renk::Mavi, 2)],
            el1,
            vec![h.al_normal(Renk::Mavi, 3)],
            vec![h.al_normal(Renk::Mavi, 4)],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // 4 çift + [ok1, ok2] ile Hamle::Ac reddedilir
    let mut gecersiz_bes = o1_dort_cift.iter().map(|c| idleri(c)).collect::<Vec<_>>();
    gecersiz_bes.push(vec![ok1.id, ok2.id]);
    assert_eq!(
        el.uygula(
            1,
            Hamle::Ac {
                diziler: gecersiz_bes.clone(),
            },
        ),
        Err(KuralHatasi::GecersizDizi)
    );

    // OtomatikAc'da [ok1, ok2] çift sayılmaz -> yalnız 4 çift (< 5) -> HataliAcma!
    let ol_oto = el
        .uygula(
            1,
            Hamle::OtomatikAc {
                bloklar: gecersiz_bes,
            },
        )
        .unwrap();
    assert_eq!(
        ol_oto,
        vec![Olay::CezaKesildi(Ceza {
            oyuncu: 1,
            tur: CezaTuru::HataliAcma,
            puan: 101,
        })]
    );
    assert_eq!(el.acilislar()[1], AcilisTuru::Acilmadi);

    // 5 gerçek çiftle açıp sonra [ok1, ok2] ile CiftIsle denemesi -> GecersizDizi!
    let mut gecerli_bes = o1_dort_cift.iter().map(|c| idleri(c)).collect::<Vec<_>>();
    gecerli_bes.push(idleri(&o1_besinci_cift));
    el.uygula(1, Hamle::Ac { diziler: gecerli_bes }).unwrap();

    assert_eq!(
        el.uygula(
            1,
            Hamle::CiftIsle {
                hedef_oyuncu: 1,
                taslar: [ok1.id, ok2.id],
            },
        ),
        Err(KuralHatasi::GecersizDizi)
    );
}

// ---------------------------------------------------------------------------
// Madde 14: İşleme sınırı (aynı turda bir pere/seriye en çok 2 taş)
// ---------------------------------------------------------------------------

#[test]
fn k1_m14_isleme_siniri_en_cok_iki_tas() {
    assert_eq!(TUR_BASINA_ISLEME_SINIRI, 2);

    let mut h = Havuz::yeni();
    let g = gosterge_sari_1(&mut h); // okey = Sari 2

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
    let o1_kal = h.al_normal(Renk::Siyah, 1);

    let o2_ciftler = vec![
        vec![h.al_normal(Renk::Mavi, 2), h.al_normal(Renk::Mavi, 2)],
        vec![h.al_normal(Renk::Mavi, 3), h.al_normal(Renk::Mavi, 3)],
        vec![h.al_normal(Renk::Mavi, 4), h.al_normal(Renk::Mavi, 4)],
        vec![h.al_normal(Renk::Mavi, 5), h.al_normal(Renk::Mavi, 5)],
        vec![h.al_normal(Renk::Mavi, 6), h.al_normal(Renk::Mavi, 6)],
    ];
    let o2_k9 = h.al_normal(Renk::Kirmizi, 9);
    let o2_k10 = h.al_normal(Renk::Kirmizi, 10);
    let o2_k11 = h.al_normal(Renk::Kirmizi, 11);
    let o2_k12 = h.al_normal(Renk::Kirmizi, 12); // farklı diziye (p12) işlenebilir
    let o2_at = h.al_normal(Renk::Siyah, 2);

    let o3_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
        vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
        vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
        vec![h.al_normal(Renk::Siyah, 3), h.al_normal(Renk::Siyah, 3)],
        vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
    ];
    let o3_k11 = h.al_normal(Renk::Kirmizi, 11);
    let o3_k4 = h.al_normal(Renk::Kirmizi, 4);
    let o3_at = h.al_normal(Renk::Siyah, 5);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&o1_p13);
    el1.extend_from_slice(&o1_p12);
    el1.extend_from_slice(&o1_s26);
    el1.push(o1_at);
    el1.push(o1_kal);

    let mut el2: Vec<FizikselTas> = o2_ciftler.iter().flatten().copied().collect();
    el2.push(o2_k9);
    el2.push(o2_k10);
    el2.push(o2_k11);
    el2.push(o2_k12);
    el2.push(o2_at);

    let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
    el3.push(o3_k11);
    el3.push(o3_k4);
    el3.push(o3_at);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: g,
        eller: [vec![h.al_normal(Renk::Siyah, 6)], el1, el2, el3],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&o1_p13), idleri(&o1_p12), idleri(&o1_s26)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    // Oyuncu 2: masa_dizi 2'ye (Kirmizi 5-6-7-8) 2 taş işleyebilir, 3. taş reddedilir!
    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: o2_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(
        2,
        Hamle::Isle {
            masa_dizi: 2,
            tas: o2_k9.id,
        },
    )
    .unwrap();
    el.uygula(
        2,
        Hamle::Isle {
            masa_dizi: 2,
            tas: o2_k10.id,
        },
    )
    .unwrap();

    let onceki = el.clone();
    assert_eq!(
        el.uygula(
            2,
            Hamle::Isle {
                masa_dizi: 2,
                tas: o2_k11.id,
            },
        ),
        Err(KuralHatasi::IslemeSiniriAsildi)
    );
    assert_eq!(el, onceki);
    assert!(format!("{}", KuralHatasi::IslemeSiniriAsildi).contains("en çok 2 taş"));

    // Aynı turda farklı bir diziye (masa_dizi 1 = p12) işleme serbesttir.
    el.uygula(
        2,
        Hamle::Isle {
            masa_dizi: 1,
            tas: o2_k12.id,
        },
    )
    .unwrap();
    el.uygula(2, Hamle::At { tas: o2_at.id }).unwrap();

    // Sonraki turda (Oyuncu 3) aynı masa_dizi 2'ye tekrar 2 taş işlenebilir!
    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(
        3,
        Hamle::Ac {
            diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(
        3,
        Hamle::Isle {
            masa_dizi: 2,
            tas: o3_k11.id,
        },
    )
    .unwrap();
    el.uygula(
        3,
        Hamle::Isle {
            masa_dizi: 2,
            tas: o3_k4.id,
        },
    )
    .unwrap();
    assert_eq!(el.masa_dizileri()[2].taslar.len(), 8); // 4..=11
}

// ---------------------------------------------------------------------------
// Madde 15: Okeyle bitiş katı ve tam puanlama tablosu testi
// ---------------------------------------------------------------------------

#[test]
fn k1_m15_okeyle_bitis_ve_tam_puanlama_tablosu() {
    // Yardımcı:
    // Oyuncu 1 = biten
    // Oyuncu 2 = SeriVeyaPer açmış, elinde kalan puan = 15 (Siyah 7 + Siyah 8)
    // Oyuncu 3 = Cift açmış, elinde kalan puan = 15 (Siyah 7 + Siyah 8)
    // Oyuncu 0 = Acilmadi (elinde okey yok)
    let puan_tablosu_satiri = |bitis_turu: BitisTuru| -> [i32; 4] {
        let mut h = Havuz::yeni();
        let g = gosterge_sari_1(&mut h); // okey = Sari 2

        let ciftle = matches!(bitis_turu, BitisTuru::Ciftle | BitisTuru::CiftleOkeyle);
        let elden = matches!(bitis_turu, BitisTuru::Elden | BitisTuru::EldenOkeyle);
        let okeyle = matches!(
            bitis_turu,
            BitisTuru::Okeyle | BitisTuru::CiftleOkeyle | BitisTuru::EldenOkeyle
        );

        let o1_bitis = if okeyle {
            h.al_normal(Renk::Sari, 2)
        } else {
            h.al_normal(Renk::Siyah, 1)
        };
        let o1_ilk_at = h.al_normal(Renk::Mavi, 1);

        // O2: seri/per açacak (13x3 + 11x3 + Mavi 6-7-8-9 = 102) + kalan 15 (Siyah 7 + Siyah 8)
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
        let o2_k7 = h.al_normal(Renk::Siyah, 7);
        let o2_k8 = h.al_normal(Renk::Siyah, 8);

        // O3: 5 çift açacak + kalan 15 (Siyah 7 + Siyah 8)
        let o3_ciftler = vec![
            vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
            vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
            vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
            vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
            vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
        ];
        let o3_k7 = h.al_normal(Renk::Siyah, 7);
        let o3_k8 = h.al_normal(Renk::Siyah, 8);

        let o0_kal = h.al_normal(Renk::Siyah, 9);

        let d_o1_k9 = h.al_normal(Renk::Kirmizi, 9);
        let d_o0 = h.al_normal(Renk::Siyah, 6);
        let d_o3 = h.al_normal(Renk::Siyah, 5);
        let d_o2 = h.al_normal(Renk::Siyah, 3);

        let mut el2 = Vec::new();
        el2.extend_from_slice(&o2_p13);
        el2.extend_from_slice(&o2_p11);
        el2.extend_from_slice(&o2_s30);
        el2.push(o2_k7);
        el2.push(o2_k8);

        let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
        el3.push(o3_k7);
        el3.push(o3_k8);

        let o1_ac_diziler: Vec<Vec<FizikselTas>> = if ciftle {
            vec![
                vec![h.al_normal(Renk::Sari, 3), h.al_normal(Renk::Sari, 3)],
                vec![h.al_normal(Renk::Sari, 4), h.al_normal(Renk::Sari, 4)],
                vec![h.al_normal(Renk::Sari, 5), h.al_normal(Renk::Sari, 5)],
                vec![h.al_normal(Renk::Sari, 6), h.al_normal(Renk::Sari, 6)],
                vec![h.al_normal(Renk::Sari, 7), h.al_normal(Renk::Sari, 7)],
            ]
        } else {
            vec![
                vec![
                    h.al_normal(Renk::Sari, 13),
                    h.al_normal(Renk::Mavi, 13),
                    h.al_normal(Renk::Siyah, 13),
                ],
                vec![
                    h.al_normal(Renk::Sari, 12),
                    h.al_normal(Renk::Mavi, 12),
                    h.al_normal(Renk::Siyah, 12),
                ],
                vec![
                    h.al_normal(Renk::Kirmizi, 5),
                    h.al_normal(Renk::Kirmizi, 6),
                    h.al_normal(Renk::Kirmizi, 7),
                    h.al_normal(Renk::Kirmizi, 8),
                ],
            ]
        };

        let mut el1: Vec<FizikselTas> = o1_ac_diziler.iter().flatten().copied().collect();
        el1.push(o1_ilk_at);
        if !elden && !ciftle {
            el1.push(o1_bitis);
        }

        let mut deste = h.kalan_hepsi();
        if elden || ciftle {
            deste.push(o1_bitis);
        } else {
            deste.push(d_o1_k9);
        }
        deste.push(d_o0);
        deste.push(d_o3);
        deste.push(d_o2);

        let mut el = El::kurulumdan(ElKurulum {
            dagitici: 0,
            gosterge: g,
            eller: [vec![o0_kal], el1, el2, el3],
            deste,
        })
        .unwrap();

        // Tur 1: O1 (elden veya çiftle değilse açar; elden/çiftlede 2. turda tek seferde açıp biter)
        if !elden && !ciftle {
            el.uygula(
                1,
                Hamle::Ac {
                    diziler: o1_ac_diziler.iter().map(|d| idleri(d)).collect(),
                },
            )
            .unwrap();
        }
        el.uygula(1, Hamle::At { tas: o1_ilk_at.id }).unwrap();

        // O2 seri/per açar
        el.uygula(2, Hamle::DestedenCek).unwrap();
        el.uygula(
            2,
            Hamle::Ac {
                diziler: vec![idleri(&o2_p13), idleri(&o2_p11), idleri(&o2_s30)],
            },
        )
        .unwrap();
        el.uygula(2, Hamle::At { tas: d_o2.id }).unwrap();

        // O3 çift açar
        el.uygula(3, Hamle::DestedenCek).unwrap();
        el.uygula(
            3,
            Hamle::Ac {
                diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
            },
        )
        .unwrap();
        el.uygula(3, Hamle::At { tas: d_o3.id }).unwrap();

        // O0 açmaz
        el.uygula(0, Hamle::DestedenCek).unwrap();
        el.uygula(0, Hamle::At { tas: d_o0.id }).unwrap();

        // Tur 2: O1 bitirir
        el.uygula(1, Hamle::DestedenCek).unwrap();
        if elden || ciftle {
            el.uygula(
                1,
                Hamle::Ac {
                    diziler: o1_ac_diziler.iter().map(|d| idleri(d)).collect(),
                },
            )
            .unwrap();
        } else {
            el.uygula(
                1,
                Hamle::Isle {
                    masa_dizi: 2,
                    tas: d_o1_k9.id,
                },
            )
            .unwrap();
        }
        el.uygula(1, Hamle::At { tas: o1_bitis.id }).unwrap();

        assert_eq!(
            el.durum(),
            ElDurumu::Bitti(Bitis::OyuncuBitti {
                kazanan: 1,
                tur: bitis_turu,
            })
        );
        el_ham_puanlari(&el)
    };

    // [O0(Acilmadi), O1(Biten), O2(SeriVeyaPer, kalan=15), O3(Cift, kalan=15)]
    let beklenen_tablo = [
        (BitisTuru::Normal, [202, -101, 15, 30]),
        (BitisTuru::Okeyle, [404, -202, 30, 60]),
        (BitisTuru::Ciftle, [404, -202, 30, 60]),
        (BitisTuru::CiftleOkeyle, [404, -404, 60, 120]),
        (BitisTuru::Elden, [404, -202, 404, 404]),
        (BitisTuru::EldenOkeyle, [808, -404, 808, 808]),
    ];

    for (tur, beklenen) in beklenen_tablo {
        assert_eq!(
            puan_tablosu_satiri(tur),
            beklenen,
            "BitisTuru::{:?} puanlama tablosu uyuşmadı",
            tur
        );
    }
}
