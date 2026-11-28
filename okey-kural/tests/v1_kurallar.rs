use okey_kural::puan::el_ham_puanlari;
use okey_kural::{
    el_puanla, gorunum, sagdaki, takim_arkadasi, tam_set, AcilisTuru, Bitis, BitisTuru, Ceza,
    CezaTuru, DiziTuru, El, ElDurumu, ElKurulum, FizikselTas, Hamle, KuralHatasi, Olay, Oyun,
    OyunAyarlari, Renk, Tas, TasDegeri, TasId, TurAsamasi, TOPLAM_TAS_SAYISI,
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

// ---------------------------------------------------------------------------
// 1. Takım modu ayarları ve takim_arkadasi
// ---------------------------------------------------------------------------

#[test]
fn test_v1_01_takim_modu_ayarlari_ve_takim_arkadasi() {
    assert_eq!(takim_arkadasi(0), 2);
    assert_eq!(takim_arkadasi(1), 3);
    assert_eq!(takim_arkadasi(2), 0);
    assert_eq!(takim_arkadasi(3), 1);

    let mut rng = ChaCha8Rng::seed_from_u64(42);
    let oyun_takimli = Oyun::ayarlarla(
        &mut rng,
        OyunAyarlari {
            el_sayisi: 5,
            takimli: true,
        },
    )
    .unwrap();
    assert!(oyun_takimli.takimli());
    assert_eq!(oyun_takimli.el_sayisi(), 5);
    assert!(oyun_takimli.aktif_el().unwrap().takimli());

    assert_eq!(
        Oyun::ayarlarla(
            &mut rng,
            OyunAyarlari {
                el_sayisi: 4,
                takimli: true,
            },
        ),
        Err(KuralHatasi::GecersizElSayisi(4))
    );

    let oyun_tek = Oyun::yeni(&mut rng, 3).unwrap();
    assert!(!oyun_tek.takimli());
    assert!(!oyun_tek.aktif_el().unwrap().takimli());

    let oyun_vars = Oyun::varsayilan(&mut rng);
    assert!(!oyun_vars.takimli());

    let oyun_bos = Oyun::bos(5, 0).unwrap();
    assert!(!oyun_bos.takimli());
}

// ---------------------------------------------------------------------------
// 2. Takımlı modda eş bitişi: eşin el puanı 0 (normal + elden), cezalar korunur;
//    takımsızda elden 404/808 korunur.
// ---------------------------------------------------------------------------

#[test]
fn test_v1_02_takimli_es_bitisi_normal_ve_cezalar_korunur() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    // Oyuncu 1 (eş: 3) ilk turda açar, 2. turda kendi dizisine işleyip normal biter.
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
    let o1_bitis = h.al_normal(Renk::Siyah, 1);

    // Oyuncu 2 (rakip, açmamış -> 202)
    let o2_kalan = h.al_normal(Renk::Mavi, 3);
    let o2_at = h.al_normal(Renk::Mavi, 4);

    // Oyuncu 3 (oyuncu 1'in eşi, açmamış ama el içinde +101 HataliAcma cezası alacak -> ham 0, toplam 101!)
    let o3_t1 = h.al_normal(Renk::Siyah, 2);
    let o3_t2 = h.al_normal(Renk::Siyah, 9);

    // Oyuncu 0 (rakip, açmamış -> 202)
    let o0_kalan = h.al_normal(Renk::Mavi, 5);
    let o0_at = h.al_normal(Renk::Mavi, 6);

    let d_o1 = h.al_normal(Renk::Kirmizi, 9); // kendi s26'sına işleyecek (ceza yok)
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
    el1.push(o1_bitis);

    let mut el = El::kurulumdan_ayarli(
        ElKurulum {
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
                vec![o3_t1, o3_t2],
            ],
            deste,
        },
        true,
    )
    .unwrap();

    // Tur 1: Oyuncu 1 açar ve atar
    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    // Oyuncu 2 çekip atar
    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(2, Hamle::At { tas: o2_at.id }).unwrap();

    // Oyuncu 3 (eş) çekip hatalı açma yapar (+101 HataliAcma) ve atar
    el.uygula(3, Hamle::DestedenCek).unwrap();
    let hatali_ol = el
        .uygula(
            3,
            Hamle::OtomatikAc {
                bloklar: vec![vec![o3_t1.id, o3_t2.id]],
            },
        )
        .unwrap();
    assert_eq!(
        hatali_ol,
        vec![Olay::CezaKesildi(Ceza {
            oyuncu: 3,
            tur: CezaTuru::HataliAcma,
            puan: 101,
        })]
    );
    el.uygula(3, Hamle::At { tas: d_o3.id }).unwrap();

    // Oyuncu 0 çekip atar
    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: o0_at.id }).unwrap();

    // Oyuncu 1 d_o1'i (Kirmizi 9) çeker, kendi dizisine işler ve normal biter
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

    assert_eq!(
        el.durum(),
        ElDurumu::Bitti(Bitis::OyuncuBitti {
            kazanan: 1,
            tur: BitisTuru::Normal,
        })
    );
    // Ham puan: o0=202, o1=-101, o2=202, o3=0 (eş bitirdiği için açmasa da 0!)
    assert_eq!(el_ham_puanlari(&el), [202, -101, 202, 0]);
    // El içi ceza (+101 HataliAcma) silinmez -> o3 toplam = 101.
    assert_eq!(el_puanla(&el), [202, -101, 202, 101]);
}

#[test]
fn test_v1_02_elden_bitis_takimli_ve_takimsiz() {
    let kur_elden = |takimli: bool, okeyle: bool| -> El {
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
        let bitis = if okeyle {
            h.al_normal(Renk::Sari, 2)
        } else {
            h.al_normal(Renk::Mavi, 1)
        };

        let mut el1 = Vec::new();
        el1.extend_from_slice(&p13);
        el1.extend_from_slice(&p12);
        el1.extend_from_slice(&s26);
        el1.push(bitis);

        let mut el = El::kurulumdan_ayarli(
            ElKurulum {
                dagitici: 0,
                gosterge: (
                    g.id,
                    TasDegeri {
                        renk: Renk::Sari,
                        sayi: 1,
                    },
                ),
                eller: [
                    vec![h.al_normal(Renk::Siyah, 1)],
                    el1,
                    vec![h.al_normal(Renk::Siyah, 2)],
                    vec![h.al_normal(Renk::Siyah, 3)],
                ],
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
        el.uygula(1, Hamle::At { tas: bitis.id }).unwrap();
        el
    };

    // Takımlı elden: eş (3) = 0, rakipler (0, 2) = 404 / 808
    let el_takimli_elden = kur_elden(true, false);
    assert_eq!(el_puanla(&el_takimli_elden), [404, -202, 404, 0]);

    let el_takimli_elden_ok = kur_elden(true, true);
    assert_eq!(el_puanla(&el_takimli_elden_ok), [808, -404, 808, 0]);

    // Takımsız elden: 404 / 808 herkese korunuyor
    let el_tek_elden = kur_elden(false, false);
    assert_eq!(el_puanla(&el_tek_elden), [404, -202, 404, 404]);

    let el_tek_elden_ok = kur_elden(false, true);
    assert_eq!(el_puanla(&el_tek_elden_ok), [808, -404, 808, 808]);
}

// ---------------------------------------------------------------------------
// 3. Soldan alınıp kullanılan taş cezası (#14): Ac, YeniDizi, Isle, okey ve sahte okey
// ---------------------------------------------------------------------------

#[test]
fn test_v1_03_soldan_kullanilan_normal_okey_ve_sahte() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    // Oyuncu 1 gerçek okey (Sari 2) atacak (+101 OkeyAtma).
    let okey_atilan = h.al_normal(Renk::Sari, 2);
    let o1_kalan = h.al_normal(Renk::Siyah, 1);

    // Oyuncu 2 soldan okeyi alıp Mavi 11-12-[okey] (okey = 13!) ile açacak!
    // Toplam: 13x3 (39) + 12x3 (36) + Mavi 11-12-[okey] (36) = 111 >= 101.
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
    let mavi_11_12 = vec![h.al_normal(Renk::Mavi, 11), h.al_normal(Renk::Mavi, 12)];
    let o2_sahte_at = h.al_sahte(); // okey = Sari 2 -> sahte okey değeri = 2
    let o2_kalan = h.al_normal(Renk::Siyah, 2);

    // Oyuncu 3 açacak (ilk turda değil, önce sahte okeyi soldan alıp YeniDizi değil Ac ile kullansın).
    // Kirmizi 13x3(39) + 11x3(33) + Sari 1-[sahte=Sari 2]-3-4-5-6-7 (1+2+3+4+5+6+7 = 28) + ?
    // Daha basit: 13x3 (39) + 11x3 (33) + Kirmizi 9-10-11 (30) = 102, sonraki turda Sari 1 + Sari 3 + [sahte] YeniDizi!
    let o3_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o3_p11 = vec![
        h.al_normal(Renk::Sari, 11),
        h.al_normal(Renk::Mavi, 11),
        h.al_normal(Renk::Siyah, 11),
    ];
    let o3_s30 = vec![
        h.al_normal(Renk::Kirmizi, 9),
        h.al_normal(Renk::Kirmizi, 10),
        h.al_normal(Renk::Kirmizi, 11),
    ];
    let o3_sari_1 = h.al_normal(Renk::Sari, 1);
    let o3_sari_3 = h.al_normal(Renk::Sari, 3);
    let o3_at = h.al_normal(Renk::Mavi, 1);

    // Oyuncu 0: normal
    let o0_at = h.al_normal(Renk::Mavi, 3);
    let o0_kalan = h.al_normal(Renk::Mavi, 4);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&p13);
    el2.extend_from_slice(&p12);
    el2.extend_from_slice(&mavi_11_12);
    el2.push(o2_sahte_at);
    el2.push(o2_kalan);

    let mut el3 = Vec::new();
    el3.extend_from_slice(&o3_p13);
    el3.extend_from_slice(&o3_p11);
    el3.extend_from_slice(&o3_s30);
    el3.push(o3_sari_1);
    el3.push(o3_sari_3);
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
        eller: [vec![o0_at, o0_kalan], vec![okey_atilan, o1_kalan], el2, el3],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // 1) Oyuncu 1 gerçek okey atar -> +101 OkeyAtma
    let ol1 = el.uygula(1, Hamle::At { tas: okey_atilan.id }).unwrap();
    assert!(ol1.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 1,
        tur: CezaTuru::OkeyAtma,
        puan: 101,
    })));

    // 2) Oyuncu 2 soldan gerçek okeyi alır ve Mavi 11-12-[okey] ile açar.
    //    Gerçek okey soldan kullanıldığında SoldanKullanilan (×10) YAZILMAZ; atanda yalnız OkeyAtma +101 kalır.
    el.uygula(2, Hamle::SoldanAl).unwrap();
    let mut seri_okeyli = idleri(&mavi_11_12);
    seri_okeyli.push(okey_atilan.id);
    let ol2 = el
        .uygula(
            2,
            Hamle::Ac {
                diziler: vec![idleri(&p13), idleri(&p12), seri_okeyli],
            },
        )
        .unwrap();
    assert!(ol2.iter().all(|o| !matches!(o, Olay::CezaKesildi(_))));
    assert!(el.soldan_alinan_kullanildi_mi(2));
    assert_eq!(
        el.cezalar(),
        &[Ceza {
            oyuncu: 1,
            tur: CezaTuru::OkeyAtma,
            puan: 101,
        }]
    );

    // Oyuncu 2 sahte okeyi (değer = 2) atar (masaya işlek değil).
    el.uygula(2, Hamle::At { tas: o2_sahte_at.id }).unwrap();

    // 3) Oyuncu 3 soldan sahte okeyi alır, açar (Sari 1-[sahte=2]-3 + 13x3 + 11x3 + 9-10-11) ->
    //    Sahte okey için değer × 10 aynen sürer: değer = 2 -> oyuncu 2'ye +20!
    el.uygula(3, Hamle::SoldanAl).unwrap();
    let ol3 = el
        .uygula(
            3,
            Hamle::Ac {
                diziler: vec![
                    idleri(&o3_p13),
                    idleri(&o3_p11),
                    idleri(&o3_s30),
                    vec![o3_sari_1.id, o2_sahte_at.id, o3_sari_3.id],
                ],
            },
        )
        .unwrap();
    assert!(ol3.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 2,
        tur: CezaTuru::SoldanKullanilan,
        puan: 20,
    })));
    let o1_cezalari: Vec<Ceza> = el
        .cezalar()
        .iter()
        .copied()
        .filter(|c| c.oyuncu == 1)
        .collect();
    assert_eq!(
        o1_cezalari,
        vec![Ceza {
            oyuncu: 1,
            tur: CezaTuru::OkeyAtma,
            puan: 101,
        }]
    );

    tas_korunumu_dogrula(&el);
}

#[test]
fn test_v1_03_okey_soldan_yeni_dizi_ve_isle_cezasiz() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    // Oyuncu 1: seri/per açar, 2. turda gerçek okey (okey_1) atar (+101 OkeyAtma).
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
    let o1_at_1 = h.al_normal(Renk::Mavi, 1);
    let okey_1 = h.al_normal(Renk::Sari, 2);
    let o1_kalan = h.al_normal(Renk::Mavi, 2);

    // Oyuncu 2: seri/per açar; 2. turda okey_1'i soldan alıp YeniDizi'de kullanır, sonra okey_2 atar.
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
    let o2_siyah_4 = h.al_normal(Renk::Siyah, 4);
    let o2_siyah_5 = h.al_normal(Renk::Siyah, 5);
    let o2_at_1 = h.al_normal(Renk::Siyah, 1);
    let okey_2 = h.al_normal(Renk::Sari, 2);
    let o2_kalan = h.al_normal(Renk::Siyah, 2);

    // Oyuncu 3: 5 çift açar; 2. turda okey_2'yi soldan alıp Oyuncu 1'in s26'sına (indeks 2) tek taş işler.
    let o3_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
        vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
        vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
        vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
        vec![h.al_normal(Renk::Siyah, 8), h.al_normal(Renk::Siyah, 8)],
    ];
    let o3_at = h.al_normal(Renk::Siyah, 3);
    let o3_kalan = h.al_normal(Renk::Siyah, 6);

    let o0_at = h.al_normal(Renk::Mavi, 3);
    let o0_kalan = h.al_normal(Renk::Mavi, 4);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&p12);
    el1.extend_from_slice(&s26);
    el1.push(o1_at_1);
    el1.push(okey_1);
    el1.push(o1_kalan);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&o2_p13);
    el2.extend_from_slice(&o2_p11);
    el2.extend_from_slice(&o2_s30);
    el2.push(o2_siyah_4);
    el2.push(o2_siyah_5);
    el2.push(o2_at_1);
    el2.push(okey_2);
    el2.push(o2_kalan);

    let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
    el3.push(o3_at);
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
        eller: [vec![o0_at, o0_kalan], el1, el2, el3],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // Tur 1: 1, 2, 3 açar, 0 geçer.
    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at_1.id }).unwrap();

    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&o2_p13), idleri(&o2_p11), idleri(&o2_s30)],
        },
    )
    .unwrap();
    el.uygula(2, Hamle::At { tas: o2_at_1.id }).unwrap();

    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(
        3,
        Hamle::Ac {
            diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(3, Hamle::At { tas: o3_at.id }).unwrap();

    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: o0_at.id }).unwrap();

    // Tur 2: Oyuncu 1 okey_1 atar (+101 OkeyAtma); Oyuncu 2 soldan alıp YeniDizi'de kullanır -> SoldanKullanilan YOK!
    el.uygula(1, Hamle::DestedenCek).unwrap();
    el.uygula(1, Hamle::At { tas: okey_1.id }).unwrap();

    el.uygula(2, Hamle::SoldanAl).unwrap();
    let ol_yeni = el
        .uygula(
            2,
            Hamle::YeniDizi {
                taslar: vec![o2_siyah_4.id, o2_siyah_5.id, okey_1.id],
            },
        )
        .unwrap();
    assert!(ol_yeni.iter().all(|o| !matches!(o, Olay::CezaKesildi(_))));
    assert!(el.soldan_alinan_kullanildi_mi(2));
    assert_eq!(
        el.cezalar(),
        &[Ceza {
            oyuncu: 1,
            tur: CezaTuru::OkeyAtma,
            puan: 101,
        }]
    );

    // Oyuncu 2 okey_2 atar (+101 OkeyAtma); Oyuncu 3 soldan alıp s26'ya (indeks 2) işler:
    // Oyuncu 2'ye SoldanKullanilan YOK (yalnız OkeyAtma 101); dizi sahibi Oyuncu 1'e Islenen +90 yazılır.
    el.uygula(2, Hamle::At { tas: okey_2.id }).unwrap();
    el.uygula(3, Hamle::SoldanAl).unwrap();
    let ol_isle = el
        .uygula(
            3,
            Hamle::Isle {
                masa_dizi: 2,
                tas: okey_2.id,
            },
        )
        .unwrap();
    assert!(ol_isle.iter().all(|o| !matches!(
        o,
        Olay::CezaKesildi(Ceza {
            tur: CezaTuru::SoldanKullanilan,
            ..
        })
    )));
    assert!(ol_isle.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 1,
        tur: CezaTuru::Islenen,
        puan: 90,
    })));
    let o2_cezalari: Vec<Ceza> = el
        .cezalar()
        .iter()
        .copied()
        .filter(|c| c.oyuncu == 2)
        .collect();
    assert_eq!(
        o2_cezalari,
        vec![Ceza {
            oyuncu: 2,
            tur: CezaTuru::OkeyAtma,
            puan: 101,
        }]
    );

    tas_korunumu_dogrula(&el);
}

#[test]
fn test_v1_03_soldan_kullanilan_yeni_dizi_ve_isle() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    // Oyuncu 1 açar: p13(39) + p12(36) + Kirmizi 5-6-7-8(26) = 101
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
    let o1_at_1 = h.al_normal(Renk::Mavi, 1);
    let o1_at_2 = h.al_normal(Renk::Siyah, 6); // oyuncu 2 YeniDizi için soldan alacak!
    let o1_kalan = h.al_normal(Renk::Mavi, 2);

    // Oyuncu 2 ilk turda açar: 13x3(39) + 11x3(33) + Mavi 6-7-8-9(30) = 102; elinde Siyah 4, 5 var.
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
    let o2_siyah_4 = h.al_normal(Renk::Siyah, 4);
    let o2_siyah_5 = h.al_normal(Renk::Siyah, 5);
    let o2_at_1 = h.al_normal(Renk::Siyah, 1);
    let o2_at_2 = h.al_normal(Renk::Kirmizi, 9); // oyuncu 3 soldan alıp o1'in s26'sına işleyecek!

    // Oyuncu 3 açar: 5 çift
    let o3_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
        vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
        vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
        vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
        vec![h.al_normal(Renk::Siyah, 8), h.al_normal(Renk::Siyah, 8)],
    ];
    let o3_at = h.al_normal(Renk::Siyah, 2);
    let o3_kalan = h.al_normal(Renk::Siyah, 3);

    let o0_at = h.al_normal(Renk::Mavi, 3);
    let o0_kalan = h.al_normal(Renk::Mavi, 4);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&p12);
    el1.extend_from_slice(&s26);
    el1.push(o1_at_1);
    el1.push(o1_at_2);
    el1.push(o1_kalan);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&o2_p13);
    el2.extend_from_slice(&o2_p11);
    el2.extend_from_slice(&o2_s30);
    el2.push(o2_siyah_4);
    el2.push(o2_siyah_5);
    el2.push(o2_at_1);
    el2.push(o2_at_2);

    let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
    el3.push(o3_at);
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
        eller: [vec![o0_at, o0_kalan], el1, el2, el3],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // Tur 1: 1, 2, 3 açar, 0 geçer
    el.uygula(
        1,
        Hamle::Ac {
            diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at_1.id }).unwrap();

    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&o2_p13), idleri(&o2_p11), idleri(&o2_s30)],
        },
    )
    .unwrap();
    el.uygula(2, Hamle::At { tas: o2_at_1.id }).unwrap();

    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(
        3,
        Hamle::Ac {
            diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(3, Hamle::At { tas: o3_at.id }).unwrap();

    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: o0_at.id }).unwrap();

    // Tur 2: Oyuncu 1 Siyah 6 atar; Oyuncu 2 soldan alır ve YeniDizi (Siyah 4-5-6) indirir!
    el.uygula(1, Hamle::DestedenCek).unwrap();
    el.uygula(1, Hamle::At { tas: o1_at_2.id }).unwrap();

    el.uygula(2, Hamle::SoldanAl).unwrap();
    let ol_yeni = el
        .uygula(
            2,
            Hamle::YeniDizi {
                taslar: vec![o2_siyah_4.id, o2_siyah_5.id, o1_at_2.id],
            },
        )
        .unwrap();
    assert!(ol_yeni.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 1,
        tur: CezaTuru::SoldanKullanilan,
        puan: 60,
    })));

    // Oyuncu 2 Kirmizi 9 atar (işlek +101), Oyuncu 3 soldan alır ve Oyuncu 1'in s26'sına (indeks 2) işler!
    el.uygula(2, Hamle::At { tas: o2_at_2.id }).unwrap();
    el.uygula(3, Hamle::SoldanAl).unwrap();
    let ol_isle = el
        .uygula(
            3,
            Hamle::Isle {
                masa_dizi: 2,
                tas: o2_at_2.id,
            },
        )
        .unwrap();
    // Hem oyuncu 2'ye +90 SoldanKullanilan, hem dizi sahibi oyuncu 1'e +90 Islenen yazılmalı!
    assert!(ol_isle.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 2,
        tur: CezaTuru::SoldanKullanilan,
        puan: 90,
    })));
    assert!(ol_isle.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 1,
        tur: CezaTuru::Islenen,
        puan: 90,
    })));

    tas_korunumu_dogrula(&el);
}

// ---------------------------------------------------------------------------
// 4. İşlenen oyuncu cezası (#15) + takımlı modda takım arkadaşına ceza yok
// ---------------------------------------------------------------------------

#[test]
fn test_v1_04_islenen_cezasi_ve_takim_arkadasi_cezasiz() {
    let kur_ve_isle = |takimli: bool| -> (Vec<Olay>, Vec<Olay>, Result<Vec<Olay>, KuralHatasi>) {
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
        let o1_kendi_isle = h.al_normal(Renk::Kirmizi, 9);
        let o1_at = h.al_normal(Renk::Mavi, 1);
        let o1_kalan = h.al_normal(Renk::Siyah, 8);

        // Oyuncu 2 (rakip): 5 çift açıp Oyuncu 1'in p12'sine Kirmizi 12 işleyecek -> +120
        let o2_ciftler = vec![
            vec![h.al_normal(Renk::Mavi, 2), h.al_normal(Renk::Mavi, 2)],
            vec![h.al_normal(Renk::Mavi, 3), h.al_normal(Renk::Mavi, 3)],
            vec![h.al_normal(Renk::Mavi, 4), h.al_normal(Renk::Mavi, 4)],
            vec![h.al_normal(Renk::Mavi, 5), h.al_normal(Renk::Mavi, 5)],
            vec![h.al_normal(Renk::Mavi, 6), h.al_normal(Renk::Mavi, 6)],
        ];
        let o2_kirmizi_12 = h.al_normal(Renk::Kirmizi, 12);
        let o2_at = h.al_normal(Renk::Siyah, 1);

        // Oyuncu 3 (Oyuncu 1'in takım arkadaşı!): 5 çift açıp Oyuncu 1'in p13'üne Kirmizi 13 işleyecek
        let o3_ciftler = vec![
            vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
            vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
            vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
            vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
            vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
        ];
        let o3_kirmizi_13 = h.al_normal(Renk::Kirmizi, 13);
        let o3_at = h.al_normal(Renk::Siyah, 2);

        let mut el1 = Vec::new();
        el1.extend_from_slice(&p13);
        el1.extend_from_slice(&p12);
        el1.extend_from_slice(&s26);
        el1.push(o1_kendi_isle);
        el1.push(o1_at);
        el1.push(o1_kalan);

        let mut el2: Vec<FizikselTas> = o2_ciftler.iter().flatten().copied().collect();
        el2.push(o2_kirmizi_12);
        el2.push(o2_at);

        let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
        el3.push(o3_kirmizi_13);
        el3.push(o3_at);

        let mut el = El::kurulumdan_ayarli(
            ElKurulum {
                dagitici: 0,
                gosterge: (
                    g.id,
                    TasDegeri {
                        renk: Renk::Sari,
                        sayi: 1,
                    },
                ),
                eller: [vec![h.al_normal(Renk::Siyah, 9)], el1, el2, el3],
                deste: h.kalan_hepsi(),
            },
            takimli,
        )
        .unwrap();

        // Oyuncu 1 açar ve kendi dizisine (indeks 2) Kirmizi 9 işler -> cezasız!
        el.uygula(
            1,
            Hamle::Ac {
                diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
            },
        )
        .unwrap();
        let ol_kendi = el
            .uygula(
                1,
                Hamle::Isle {
                    masa_dizi: 2,
                    tas: o1_kendi_isle.id,
                },
            )
            .unwrap();
        el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

        // Oyuncu 2 (rakip) açar ve Oyuncu 1'in p12'sine (indeks 1) Kirmizi 12 işler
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
                    masa_dizi: 1,
                    tas: o2_kirmizi_12.id,
                },
            )
            .unwrap();
        el.uygula(2, Hamle::At { tas: o2_at.id }).unwrap();

        // Oyuncu 3 (eş) açar ve Oyuncu 1'in p13'üne (indeks 0) Kirmizi 13 işler
        el.uygula(3, Hamle::DestedenCek).unwrap();
        el.uygula(
            3,
            Hamle::Ac {
                diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
            },
        )
        .unwrap();
        let ol_es = el.uygula(
            3,
            Hamle::Isle {
                masa_dizi: 0,
                tas: o3_kirmizi_13.id,
            },
        );

        (ol_kendi, ol_rakip, ol_es)
    };

    // Takımsız mod: kendi cezasız, rakip +120, oyuncu 3 +130
    let (kendi_tek, rakip_tek, es_tek) = kur_ve_isle(false);
    assert!(kendi_tek.iter().all(|o| !matches!(o, Olay::CezaKesildi(_))));
    assert!(rakip_tek.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 1,
        tur: CezaTuru::Islenen,
        puan: 120,
    })));
    assert!(es_tek.unwrap().contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 1,
        tur: CezaTuru::Islenen,
        puan: 130,
    })));

    // Takımlı mod: kendi cezasız, rakip +120, takım arkadaşı (3 -> 1) yasak (TakimArkadasinaIslenemez)!
    let (kendi_tak, rakip_tak, es_tak) = kur_ve_isle(true);
    assert!(kendi_tak.iter().all(|o| !matches!(o, Olay::CezaKesildi(_))));
    assert!(rakip_tak.contains(&Olay::CezaKesildi(Ceza {
        oyuncu: 1,
        tur: CezaTuru::Islenen,
        puan: 120,
    })));
    assert_eq!(es_tak, Err(KuralHatasi::TakimArkadasinaIslenemez));
}

// ---------------------------------------------------------------------------
// 5. Çifte işleme (#16): olumlu yol, ceza, takım arkadaşı cezasız, hata kontrolleri
// ---------------------------------------------------------------------------

#[test]
fn test_v1_05_cift_isleme_ve_takimli() {
    let kur = |takimli: bool| -> El {
        let mut h = Havuz::yeni();
        let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

        // Oyuncu 1: 5 çift açacak + kendi önüne işleyeceği [Siyah 5, Siyah 5]
        let o1_ciftler = vec![
            vec![h.al_normal(Renk::Sari, 3), h.al_normal(Renk::Sari, 3)],
            vec![h.al_normal(Renk::Sari, 4), h.al_normal(Renk::Sari, 4)],
            vec![h.al_normal(Renk::Sari, 5), h.al_normal(Renk::Sari, 5)],
            vec![h.al_normal(Renk::Sari, 6), h.al_normal(Renk::Sari, 6)],
            vec![h.al_normal(Renk::Sari, 7), h.al_normal(Renk::Sari, 7)],
        ];
        let o1_kendi_cift = [h.al_normal(Renk::Siyah, 5), h.al_normal(Renk::Siyah, 5)];
        let o1_at = h.al_normal(Renk::Siyah, 1);
        let o1_kalan = h.al_normal(Renk::Siyah, 8);

        // Oyuncu 2 (rakip): seri/per açacak + [Mavi 7, Mavi 7] + [Mavi 11, okey]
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
        let o2_cift_7 = [h.al_normal(Renk::Mavi, 7), h.al_normal(Renk::Mavi, 7)];
        let o2_cift_ok = [h.al_normal(Renk::Mavi, 11), h.al_normal(Renk::Sari, 2)];
        let o2_at = h.al_normal(Renk::Siyah, 2);

        // Oyuncu 3 (Oyuncu 1'in eşi): 5 çift açacak + [Mavi 8, Mavi 8]
        let o3_ciftler = vec![
            vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
            vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
            vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
            vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
            vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
        ];
        let o3_cift_8 = [h.al_normal(Renk::Mavi, 8), h.al_normal(Renk::Mavi, 8)];
        let o3_at = h.al_normal(Renk::Siyah, 3);

        let mut el1: Vec<FizikselTas> = o1_ciftler.iter().flatten().copied().collect();
        el1.extend_from_slice(&o1_kendi_cift);
        el1.push(o1_at);
        el1.push(o1_kalan);

        let mut el2 = Vec::new();
        el2.extend_from_slice(&o2_p13);
        el2.extend_from_slice(&o2_p12);
        el2.extend_from_slice(&o2_s26);
        el2.extend_from_slice(&o2_cift_7);
        el2.extend_from_slice(&o2_cift_ok);
        el2.push(o2_at);

        let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
        el3.extend_from_slice(&o3_cift_8);
        el3.push(o3_at);

        let mut el = El::kurulumdan_ayarli(
            ElKurulum {
                dagitici: 0,
                gosterge: (
                    g.id,
                    TasDegeri {
                        renk: Renk::Sari,
                        sayi: 1,
                    },
                ),
                eller: [vec![h.al_normal(Renk::Siyah, 9)], el1, el2, el3],
                deste: h.kalan_hepsi(),
            },
            takimli,
        )
        .unwrap();

        // Oyuncu 1 çiftle açar, kendi önüne çift işler (cezasız!) ve atar.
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
                    taslar: [o1_kendi_cift[0].id, o1_kendi_cift[1].id],
                },
            )
            .unwrap();
        assert!(matches!(
            ol_kendi[0],
            Olay::CiftIslendi {
                oyuncu: 1,
                hedef_oyuncu: 1,
                ..
            }
        ));
        assert!(ol_kendi.iter().all(|o| !matches!(o, Olay::CezaKesildi(_))));
        el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

        // Oyuncu 2 açmadan CiftIsle yapamaz.
        el.uygula(2, Hamle::DestedenCek).unwrap();
        assert_eq!(
            el.uygula(
                2,
                Hamle::CiftIsle {
                    hedef_oyuncu: 1,
                    taslar: [o2_cift_7[0].id, o2_cift_7[1].id],
                },
            ),
            Err(KuralHatasi::AcilmamisOyuncu)
        );

        // Oyuncu 2 seri/per açar.
        el.uygula(
            2,
            Hamle::Ac {
                diziler: vec![idleri(&o2_p13), idleri(&o2_p12), idleri(&o2_s26)],
            },
        )
        .unwrap();

        // Çiftle açmamış hedefe (oyuncu 2) CiftIsle reddedilir.
        assert_eq!(
            el.uygula(
                2,
                Hamle::CiftIsle {
                    hedef_oyuncu: 2,
                    taslar: [o2_cift_7[0].id, o2_cift_7[1].id],
                },
            ),
            Err(KuralHatasi::HedefCiftAcmamis(2))
        );

        // Tek taşlık Isle çift dizisine (indeks 0) hâlâ CifteIslenemez döner.
        assert_eq!(
            el.uygula(
                2,
                Hamle::Isle {
                    masa_dizi: 0,
                    tas: o2_cift_7[0].id,
                },
            ),
            Err(KuralHatasi::CifteIslenemez)
        );

        // Geçersiz çift (Mavi 7 + Mavi 11) reddedilir.
        assert_eq!(
            el.uygula(
                2,
                Hamle::CiftIsle {
                    hedef_oyuncu: 1,
                    taslar: [o2_cift_7[0].id, o2_cift_ok[0].id],
                },
            ),
            Err(KuralHatasi::GecersizDizi)
        );

        // Geçerli çift işleme [Mavi 7, Mavi 7] -> hedef oyuncu 1'e toplam değer 14 × 10 = +140 Islenen cezası.
        let ol_c7 = el
            .uygula(
                2,
                Hamle::CiftIsle {
                    hedef_oyuncu: 1,
                    taslar: [o2_cift_7[0].id, o2_cift_7[1].id],
                },
            )
            .unwrap();
        assert!(matches!(
            ol_c7[0],
            Olay::CiftIslendi {
                oyuncu: 2,
                hedef_oyuncu: 1,
                ref dizi,
                ..
            } if dizi.tur == DiziTuru::Cift && dizi.deger == 14
        ));
        assert!(ol_c7.contains(&Olay::CezaKesildi(Ceza {
            oyuncu: 1,
            tur: CezaTuru::Islenen,
            puan: 140,
        })));

        // Okeyli çift işleme [Mavi 11, okey] -> hedef oyuncu 1'e toplam değer 22 × 10 = +220 Islenen cezası.
        let ol_cok = el
            .uygula(
                2,
                Hamle::CiftIsle {
                    hedef_oyuncu: 1,
                    taslar: [o2_cift_ok[0].id, o2_cift_ok[1].id],
                },
            )
            .unwrap();
        assert!(ol_cok.contains(&Olay::CezaKesildi(Ceza {
            oyuncu: 1,
            tur: CezaTuru::Islenen,
            puan: 220,
        })));
        let son_dizi = el.masa_dizileri().last().unwrap();
        assert_eq!(son_dizi.sahip, 1);
        assert_eq!(son_dizi.dizi.tur, DiziTuru::Cift);
        assert_eq!(son_dizi.dizi.deger, 22);

        el.uygula(2, Hamle::At { tas: o2_at.id }).unwrap();

        // Oyuncu 3 (takımlı modda oyuncu 1'in eşi) çiftle açar ve oyuncu 1'in önüne [Mavi 8, Mavi 8] işler:
        // takımsızda +160 Islenen, takımlıda TakimArkadasinaIslenemez hatası!
        el.uygula(3, Hamle::DestedenCek).unwrap();
        el.uygula(
            3,
            Hamle::Ac {
                diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
            },
        )
        .unwrap();
        let ol_es = el.uygula(
            3,
            Hamle::CiftIsle {
                hedef_oyuncu: 1,
                taslar: [o3_cift_8[0].id, o3_cift_8[1].id],
            },
        );
        if takimli {
            assert_eq!(ol_es, Err(KuralHatasi::TakimArkadasinaIslenemez));
        } else {
            assert!(ol_es.unwrap().contains(&Olay::CezaKesildi(Ceza {
                oyuncu: 1,
                tur: CezaTuru::Islenen,
                puan: 160,
            })));
        }

        tas_korunumu_dogrula(&el);
        el
    };

    // Takımsız mod: rakip 2 (+140, +220) ve oyuncu 3 (+160) Islenen cezaları oyuncu 1'e yazılır.
    let el_tek = kur(false);
    assert_eq!(
        el_tek.cezalar(),
        &[
            Ceza {
                oyuncu: 1,
                tur: CezaTuru::Islenen,
                puan: 140,
            },
            Ceza {
                oyuncu: 1,
                tur: CezaTuru::Islenen,
                puan: 220,
            },
            Ceza {
                oyuncu: 1,
                tur: CezaTuru::Islenen,
                puan: 160,
            },
        ]
    );

    // Takımlı mod: rakip 2 (+140, +220) yazılır, eşin CiftIsle denemesi reddedildi.
    let el_tak = kur(true);
    assert_eq!(
        el_tak.cezalar(),
        &[
            Ceza {
                oyuncu: 1,
                tur: CezaTuru::Islenen,
                puan: 140,
            },
            Ceza {
                oyuncu: 1,
                tur: CezaTuru::Islenen,
                puan: 220,
            },
        ]
    );
}

#[test]
fn test_v1_05_cift_isleme_soldan_alinan_ve_okey_istisnasi() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    // Oyuncu 1: 5 çift açar; 2. turda Mavi 7 atar (oyuncu 2 soldan alıp CiftIsle'de kullanacak -> +70 SoldanKullanilan).
    let o1_ciftler = vec![
        vec![h.al_normal(Renk::Sari, 3), h.al_normal(Renk::Sari, 3)],
        vec![h.al_normal(Renk::Sari, 4), h.al_normal(Renk::Sari, 4)],
        vec![h.al_normal(Renk::Sari, 5), h.al_normal(Renk::Sari, 5)],
        vec![h.al_normal(Renk::Sari, 6), h.al_normal(Renk::Sari, 6)],
        vec![h.al_normal(Renk::Sari, 7), h.al_normal(Renk::Sari, 7)],
    ];
    let o1_at_1 = h.al_normal(Renk::Mavi, 1);
    let o1_at_2 = h.al_normal(Renk::Mavi, 7);
    let o1_kalan = h.al_normal(Renk::Siyah, 1);

    // Oyuncu 2: seri/per açar; 2. turda Mavi 7'yi soldan alıp oyuncu 1'e CiftIsle yapar, ardından sahte okey atar.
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
    let o2_mavi_7 = h.al_normal(Renk::Mavi, 7);
    let o2_sahte = h.al_sahte();
    let o2_at_1 = h.al_normal(Renk::Siyah, 2);
    let o2_kalan = h.al_normal(Renk::Siyah, 3);

    // Oyuncu 3: 5 çift açar; 2. turda sahte okeyi soldan alıp oyuncu 1'e CiftIsle yapar (+20 SoldanKullanilan),
    //           ardından gerçek okey (Sari 2) atar (+101 OkeyAtma).
    let o3_ciftler = vec![
        vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
        vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
        vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
        vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
        vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
    ];
    let o3_sahte = h.al_sahte();
    let o3_okey = h.al_normal(Renk::Sari, 2);
    let o3_at_1 = h.al_normal(Renk::Mavi, 2);
    let o3_kalan = h.al_normal(Renk::Siyah, 6);

    // Oyuncu 0: seri/per açar; 2. turda gerçek okeyi soldan alıp oyuncu 1'e CiftIsle yapar -> SoldanKullanilan ve Islenen YOK!
    let o0_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o0_p11 = vec![
        h.al_normal(Renk::Sari, 11),
        h.al_normal(Renk::Mavi, 11),
        h.al_normal(Renk::Siyah, 11),
    ];
    let o0_s30 = vec![
        h.al_normal(Renk::Kirmizi, 9),
        h.al_normal(Renk::Kirmizi, 10),
        h.al_normal(Renk::Kirmizi, 11),
    ];
    let o0_mavi_9 = h.al_normal(Renk::Mavi, 9);
    let o0_at_1 = h.al_normal(Renk::Mavi, 3);
    let o0_kalan = h.al_normal(Renk::Siyah, 7);

    let mut el1: Vec<FizikselTas> = o1_ciftler.iter().flatten().copied().collect();
    el1.push(o1_at_1);
    el1.push(o1_at_2);
    el1.push(o1_kalan);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&o2_p13);
    el2.extend_from_slice(&o2_p12);
    el2.extend_from_slice(&o2_s26);
    el2.push(o2_mavi_7);
    el2.push(o2_sahte);
    el2.push(o2_at_1);
    el2.push(o2_kalan);

    let mut el3: Vec<FizikselTas> = o3_ciftler.iter().flatten().copied().collect();
    el3.push(o3_sahte);
    el3.push(o3_okey);
    el3.push(o3_at_1);
    el3.push(o3_kalan);

    let mut el0 = Vec::new();
    el0.extend_from_slice(&o0_p13);
    el0.extend_from_slice(&o0_p11);
    el0.extend_from_slice(&o0_s30);
    el0.push(o0_mavi_9);
    el0.push(o0_at_1);
    el0.push(o0_kalan);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [el0, el1, el2, el3],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // Tur 1: herkes açar ve normal taş atar.
    el.uygula(
        1,
        Hamle::Ac {
            diziler: o1_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(1, Hamle::At { tas: o1_at_1.id }).unwrap();

    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::Ac {
            diziler: vec![idleri(&o2_p13), idleri(&o2_p12), idleri(&o2_s26)],
        },
    )
    .unwrap();
    el.uygula(2, Hamle::At { tas: o2_at_1.id }).unwrap();

    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(
        3,
        Hamle::Ac {
            diziler: o3_ciftler.iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(3, Hamle::At { tas: o3_at_1.id }).unwrap();

    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(
        0,
        Hamle::Ac {
            diziler: vec![idleri(&o0_p13), idleri(&o0_p11), idleri(&o0_s30)],
        },
    )
    .unwrap();
    el.uygula(0, Hamle::At { tas: o0_at_1.id }).unwrap();

    // Tur 2: Oyuncu 1 Mavi 7 atar; Oyuncu 2 soldan alıp oyuncu 1'e CiftIsle yapar.
    // Beklenen: Oyuncu 1'e +70 SoldanKullanilan ve +140 Islenen.
    el.uygula(1, Hamle::DestedenCek).unwrap();
    el.uygula(1, Hamle::At { tas: o1_at_2.id }).unwrap();

    el.uygula(2, Hamle::SoldanAl).unwrap();
    let ol2 = el
        .uygula(
            2,
            Hamle::CiftIsle {
                hedef_oyuncu: 1,
                taslar: [o2_mavi_7.id, o1_at_2.id],
            },
        )
        .unwrap();
    assert_eq!(ol2.len(), 3);
    assert!(matches!(ol2[0], Olay::CiftIslendi { .. }));
    assert_eq!(
        ol2[1],
        Olay::CezaKesildi(Ceza {
            oyuncu: 1,
            tur: CezaTuru::SoldanKullanilan,
            puan: 70,
        })
    );
    assert_eq!(
        ol2[2],
        Olay::CezaKesildi(Ceza {
            oyuncu: 1,
            tur: CezaTuru::Islenen,
            puan: 140,
        })
    );

    // Oyuncu 2 sahte okey atar; Oyuncu 3 soldan alıp oyuncu 1'e CiftIsle yapar.
    // Beklenen: Oyuncu 2'ye +20 SoldanKullanilan ve oyuncu 1'e +40 Islenen.
    el.uygula(2, Hamle::At { tas: o2_sahte.id }).unwrap();
    el.uygula(3, Hamle::SoldanAl).unwrap();
    let ol3 = el
        .uygula(
            3,
            Hamle::CiftIsle {
                hedef_oyuncu: 1,
                taslar: [o3_sahte.id, o2_sahte.id],
            },
        )
        .unwrap();
    assert_eq!(ol3.len(), 3);
    assert!(matches!(ol3[0], Olay::CiftIslendi { .. }));
    assert_eq!(
        ol3[1],
        Olay::CezaKesildi(Ceza {
            oyuncu: 2,
            tur: CezaTuru::SoldanKullanilan,
            puan: 20,
        })
    );
    assert_eq!(
        ol3[2],
        Olay::CezaKesildi(Ceza {
            oyuncu: 1,
            tur: CezaTuru::Islenen,
            puan: 40,
        })
    );

    // Oyuncu 3 gerçek okey atar (+101 OkeyAtma); Oyuncu 0 soldan alıp oyuncu 1'e CiftIsle yapar.
    // Beklenen: Oyuncu 3'e SoldanKullanilan YOK (gerçek okey); oyuncu 1'e +180 Islenen (9+9=18 × 10) yazılır.
    el.uygula(3, Hamle::At { tas: o3_okey.id }).unwrap();
    el.uygula(0, Hamle::SoldanAl).unwrap();
    let ol0 = el
        .uygula(
            0,
            Hamle::CiftIsle {
                hedef_oyuncu: 1,
                taslar: [o0_mavi_9.id, o3_okey.id],
            },
        )
        .unwrap();
    assert_eq!(ol0.len(), 2);
    assert!(matches!(ol0[0], Olay::CiftIslendi { .. }));
    assert_eq!(
        ol0[1],
        Olay::CezaKesildi(Ceza {
            oyuncu: 1,
            tur: CezaTuru::Islenen,
            puan: 180,
        })
    );
    assert!(el.soldan_alinan_kullanildi_mi(0));
    el.uygula(0, Hamle::At { tas: o0_kalan.id }).unwrap();

    assert_eq!(
        el.cezalar(),
        &[
            Ceza {
                oyuncu: 1,
                tur: CezaTuru::SoldanKullanilan,
                puan: 70,
            },
            Ceza {
                oyuncu: 1,
                tur: CezaTuru::Islenen,
                puan: 140,
            },
            Ceza {
                oyuncu: 2,
                tur: CezaTuru::SoldanKullanilan,
                puan: 20,
            },
            Ceza {
                oyuncu: 1,
                tur: CezaTuru::Islenen,
                puan: 40,
            },
            Ceza {
                oyuncu: 3,
                tur: CezaTuru::OkeyAtma,
                puan: 101,
            },
            Ceza {
                oyuncu: 1,
                tur: CezaTuru::Islenen,
                puan: 180,
            },
        ]
    );
    tas_korunumu_dogrula(&el);
}

// ---------------------------------------------------------------------------
// 6. Otomatik açma + hatalı açma (#2)
// ---------------------------------------------------------------------------

#[test]
fn test_v1_06_otomatik_acma_ve_hatali_acma() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    // Oyuncu 1: geçerli 101 (39 + 36 + 26) + geçersiz 3'lü blok + geçerli çift + tek taş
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
    let gecersiz_blok = vec![
        h.al_normal(Renk::Sari, 3),
        h.al_normal(Renk::Mavi, 5),
        h.al_normal(Renk::Siyah, 9),
    ];
    let ekstra_cift = vec![h.al_normal(Renk::Siyah, 1), h.al_normal(Renk::Siyah, 1)];
    let tek_tas = h.al_normal(Renk::Mavi, 1);

    // Oyuncu 2: seri < 101 (30 puan) + 5 geçerli çift + geçersiz blok -> çiftle açmalı!
    let o2_seri = vec![
        h.al_normal(Renk::Kirmizi, 9),
        h.al_normal(Renk::Kirmizi, 10),
        h.al_normal(Renk::Kirmizi, 11),
    ];
    let o2_ciftler = vec![
        vec![h.al_normal(Renk::Mavi, 2), h.al_normal(Renk::Mavi, 2)],
        vec![h.al_normal(Renk::Mavi, 3), h.al_normal(Renk::Mavi, 3)],
        vec![h.al_normal(Renk::Mavi, 4), h.al_normal(Renk::Mavi, 4)],
        vec![h.al_normal(Renk::Mavi, 6), h.al_normal(Renk::Mavi, 6)],
        vec![h.al_normal(Renk::Mavi, 7), h.al_normal(Renk::Mavi, 7)],
    ];
    let o2_gecersiz = vec![h.al_normal(Renk::Siyah, 2), h.al_normal(Renk::Sari, 4)];
    let o2_at = h.al_normal(Renk::Siyah, 3);

    // Oyuncu 3: 39 + 30 = 69 (< 101) ve 2 çift (< 5) -> HataliAcma +101, taşlar elde kalır!
    let o3_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o3_p10 = vec![
        h.al_normal(Renk::Sari, 10),
        h.al_normal(Renk::Mavi, 10),
        h.al_normal(Renk::Siyah, 10),
    ];
    let o3_c1 = vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)];
    let o3_c2 = vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)];
    let o3_at = h.al_normal(Renk::Siyah, 4);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&p13);
    el1.extend_from_slice(&p12);
    el1.extend_from_slice(&s26);
    el1.extend_from_slice(&gecersiz_blok);
    el1.extend_from_slice(&ekstra_cift);
    el1.push(tek_tas);

    let mut el2 = Vec::new();
    el2.extend_from_slice(&o2_seri);
    el2.extend(o2_ciftler.iter().flatten().copied());
    el2.extend_from_slice(&o2_gecersiz);
    el2.push(o2_at);

    let mut el3 = Vec::new();
    el3.extend_from_slice(&o3_p13);
    el3.extend_from_slice(&o3_p10);
    el3.extend_from_slice(&o3_c1);
    el3.extend_from_slice(&o3_c2);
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
        eller: [vec![h.al_normal(Renk::Siyah, 5)], el1, el2, el3],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // 1) Oyuncu 1: OtomatikAc yalnız geçerli 3 seri/per bloğunu masaya indirir; geçersiz/çift/tek elde kalır!
    let ol1 = el
        .uygula(
            1,
            Hamle::OtomatikAc {
                bloklar: vec![
                    idleri(&p13),
                    idleri(&gecersiz_blok),
                    idleri(&p12),
                    idleri(&ekstra_cift),
                    idleri(&s26),
                    vec![tek_tas.id],
                ],
            },
        )
        .unwrap();
    assert!(matches!(
        ol1[0],
        Olay::Acildi {
            oyuncu: 1,
            tur: AcilisTuru::SeriVeyaPer,
            toplam_deger: 101,
            ..
        }
    ));
    assert_eq!(el.masa_dizileri().len(), 3);
    // Elde 3 (gecersiz) + 2 (ekstra_cift) + 1 (tek_tas) = 6 taş kalmalı.
    assert_eq!(el.eller()[1].len(), 6);
    el.uygula(1, Hamle::At { tas: tek_tas.id }).unwrap();

    // 2) Oyuncu 2: seri 30 < 101 ama 5 çift var -> çiftle açar, seri ve geçersiz blok elde kalır!
    el.uygula(2, Hamle::DestedenCek).unwrap();
    let mut o2_bloklar = vec![idleri(&o2_seri), idleri(&o2_gecersiz)];
    o2_bloklar.extend(o2_ciftler.iter().map(|c| idleri(c)));
    let ol2 = el
        .uygula(
            2,
            Hamle::OtomatikAc {
                bloklar: o2_bloklar,
            },
        )
        .unwrap();
    assert!(matches!(
        ol2[0],
        Olay::Acildi {
            oyuncu: 2,
            tur: AcilisTuru::Cift,
            ..
        }
    ));
    assert_eq!(el.acilislar()[2], AcilisTuru::Cift);
    assert_eq!(el.masa_dizileri().len(), 8); // 3 + 5 çift
    el.uygula(2, Hamle::At { tas: o2_at.id }).unwrap();

    // 3) Oyuncu 3: yetersiz -> HataliAcma +101, taşlar elde kalır, tur devam eder (atabilir)!
    el.uygula(3, Hamle::DestedenCek).unwrap();
    let el3_onceki_uzunluk = el.eller()[3].len();

    // Hatalı açma öncesi mevcut Hamle::Ac hâlâ YetersizAcilis hatası döndürür ve ceza yazmaz.
    assert_eq!(
        el.uygula(
            3,
            Hamle::Ac {
                diziler: vec![idleri(&o3_p13), idleri(&o3_p10)],
            },
        ),
        Err(KuralHatasi::YetersizAcilis {
            toplam: 69,
            gereken: 101,
        })
    );
    assert!(el.cezalar().is_empty());
    assert!(!el.bu_turda_hatali_acti());

    let ol3 = el
        .uygula(
            3,
            Hamle::OtomatikAc {
                bloklar: vec![
                    idleri(&o3_p13),
                    idleri(&o3_p10),
                    idleri(&o3_c1),
                    idleri(&o3_c2),
                ],
            },
        )
        .unwrap();
    assert_eq!(
        ol3,
        vec![Olay::CezaKesildi(Ceza {
            oyuncu: 3,
            tur: CezaTuru::HataliAcma,
            puan: 101,
        })]
    );
    assert_eq!(el.acilislar()[3], AcilisTuru::Acilmadi);
    assert_eq!(el.eller()[3].len(), el3_onceki_uzunluk);
    assert_eq!(el.sira(), 3);
    assert_eq!(el.tur_asamasi(), TurAsamasi::Oynama);
    assert!(el.bu_turda_hatali_acti());
    assert!(gorunum(&el, 3).unwrap().bu_turda_hatali_acti);
    assert!(!gorunum(&el, 1).unwrap().bu_turda_hatali_acti);

    // Hatalı açma kilidi yoktur: aynı turda Hamle::Ac yine normal baraj kontrolüne girer, ek ceza yazılmaz.
    assert_eq!(
        el.uygula(
            3,
            Hamle::Ac {
                diziler: vec![idleri(&o3_p13), idleri(&o3_p10)],
            },
        ),
        Err(KuralHatasi::YetersizAcilis {
            toplam: 69,
            gereken: 101,
        })
    );
    assert_eq!(el.cezalar().len(), 1);

    // Tur devam ettiği için oyuncu 3 taş atabilir; sıra geçince bayrak sıfırlanır.
    el.uygula(3, Hamle::At { tas: o3_at.id }).unwrap();
    assert_eq!(el.sira(), 0);
    assert!(!el.bu_turda_hatali_acti());

    tas_korunumu_dogrula(&el);
}

#[test]
fn test_v1_06_hatali_acma_turda_bir_kez_ve_sonraki_turda_tekrar() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

    // Oyuncu 1: ilk turda yetersiz (39 + 30 = 69 < 101), 2. turda Kirmizi 9-10-11 (30) + Kirmizi 12 (toplam 111) ile açacak.
    let o1_p13 = vec![
        h.al_normal(Renk::Sari, 13),
        h.al_normal(Renk::Mavi, 13),
        h.al_normal(Renk::Siyah, 13),
    ];
    let o1_p10 = vec![
        h.al_normal(Renk::Sari, 10),
        h.al_normal(Renk::Mavi, 10),
        h.al_normal(Renk::Siyah, 10),
    ];
    let o1_k9_10 = vec![h.al_normal(Renk::Kirmizi, 9), h.al_normal(Renk::Kirmizi, 10)];
    let o1_k12 = h.al_normal(Renk::Kirmizi, 12);
    let o1_at_1 = h.al_normal(Renk::Mavi, 1);
    let o1_at_2 = h.al_normal(Renk::Mavi, 2);
    let o1_kalan = h.al_normal(Renk::Mavi, 3);

    // Oyuncu 2: her iki turda da yetersiz blokla hatalı açma deneyecek.
    let o2_t1 = h.al_normal(Renk::Siyah, 3);
    let o2_t2 = h.al_normal(Renk::Siyah, 4);
    let o2_at = h.al_normal(Renk::Siyah, 1);

    let o3_at = h.al_normal(Renk::Siyah, 2);
    let o3_kalan = h.al_normal(Renk::Siyah, 5);
    let o0_at = h.al_normal(Renk::Siyah, 6);
    let o0_kalan = h.al_normal(Renk::Siyah, 7);

    // Desteden çekim sırası (sondan pop): o2, o3, o0, o1 (Kirmizi 11 -> 9-10-11-12 = 42, 39+30+42 = 111!), o2 (2. tur)
    let d_o2_t2 = h.al_normal(Renk::Mavi, 7);
    let d_o1_k11 = h.al_normal(Renk::Kirmizi, 11);
    let d_o0 = h.al_normal(Renk::Mavi, 4);
    let d_o3 = h.al_normal(Renk::Mavi, 5);
    let d_o2_t1 = h.al_normal(Renk::Mavi, 6);

    let mut deste = h.kalan_hepsi();
    deste.push(d_o2_t2);
    deste.push(d_o1_k11);
    deste.push(d_o0);
    deste.push(d_o3);
    deste.push(d_o2_t1);

    let mut el1 = Vec::new();
    el1.extend_from_slice(&o1_p13);
    el1.extend_from_slice(&o1_p10);
    el1.extend_from_slice(&o1_k9_10);
    el1.push(o1_k12);
    el1.push(o1_at_1);
    el1.push(o1_at_2);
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
            vec![o2_t1, o2_t2, o2_at],
            vec![o3_at, o3_kalan],
        ],
        deste,
    })
    .unwrap();

    // Tur 1 (Oyuncu 1): hatalı açma -> +101 ve bu_turda_hatali_acti = true.
    assert!(!gorunum(&el, 1).unwrap().bu_turda_hatali_acti);
    let ol1 = el
        .uygula(
            1,
            Hamle::OtomatikAc {
                bloklar: vec![idleri(&o1_p13), idleri(&o1_p10)],
            },
        )
        .unwrap();
    assert_eq!(
        ol1,
        vec![Olay::CezaKesildi(Ceza {
            oyuncu: 1,
            tur: CezaTuru::HataliAcma,
            puan: 101,
        })]
    );
    assert!(el.bu_turda_hatali_acti());
    assert!(gorunum(&el, 1).unwrap().bu_turda_hatali_acti);
    assert!(!gorunum(&el, 2).unwrap().bu_turda_hatali_acti);
    assert_eq!(el.cezalar().len(), 1);

    // Aynı turda 2. hatalı OtomatikAc denemesi kilitlenmez ama ek ceza yazılmaz, durum değişmez.
    let onceki = el.clone();
    let ol1_tekrar = el
        .uygula(
            1,
            Hamle::OtomatikAc {
                bloklar: vec![idleri(&o1_p13)],
            },
        )
        .unwrap();
    assert!(ol1_tekrar.is_empty());
    assert_eq!(el, onceki);
    assert_eq!(el.cezalar().len(), 1);

    // Aynı turda yetersiz Hamle::Ac normal YetersizAcilis hatasını döner ve durum değişmez.
    assert_eq!(
        el.uygula(
            1,
            Hamle::Ac {
                diziler: vec![idleri(&o1_p13), idleri(&o1_p10)],
            },
        ),
        Err(KuralHatasi::YetersizAcilis {
            toplam: 69,
            gereken: 101,
        })
    );
    assert_eq!(el, onceki);
    assert_eq!(el.cezalar().len(), 1);

    // Oyuncu 1 atar -> sıra değişince bayrak sıfırlanır.
    el.uygula(1, Hamle::At { tas: o1_at_1.id }).unwrap();
    assert!(!el.bu_turda_hatali_acti());
    assert!(!gorunum(&el, 1).unwrap().bu_turda_hatali_acti);

    // Oyuncu 2 tur 1'de hatalı açma yapar (+101), aynı turda 2. denemede ek ceza yazılmaz, atar.
    el.uygula(2, Hamle::DestedenCek).unwrap();
    el.uygula(
        2,
        Hamle::OtomatikAc {
            bloklar: vec![vec![o2_t1.id, o2_t2.id]],
        },
    )
    .unwrap();
    assert_eq!(el.cezalar().len(), 2);
    let ol_o2_tekrar = el
        .uygula(
            2,
            Hamle::OtomatikAc {
                bloklar: vec![vec![o2_t1.id, o2_t2.id]],
            },
        )
        .unwrap();
    assert!(ol_o2_tekrar.is_empty());
    assert_eq!(el.cezalar().len(), 2);
    el.uygula(2, Hamle::At { tas: o2_at.id }).unwrap();

    // Oyuncu 3 ve 0 oynar.
    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(3, Hamle::At { tas: o3_at.id }).unwrap();
    el.uygula(0, Hamle::DestedenCek).unwrap();
    el.uygula(0, Hamle::At { tas: o0_at.id }).unwrap();

    // Tur 2 (Oyuncu 1): Kirmizi 11 çeker, tekrar OtomatikAc deneyip başarıyla açabilir!
    el.uygula(1, Hamle::DestedenCek).unwrap();
    assert!(!el.bu_turda_hatali_acti());
    assert!(!gorunum(&el, 1).unwrap().bu_turda_hatali_acti);
    let ol_ac = el
        .uygula(
            1,
            Hamle::OtomatikAc {
                bloklar: vec![
                    idleri(&o1_p13),
                    idleri(&o1_p10),
                    vec![o1_k9_10[0].id, o1_k9_10[1].id, d_o1_k11.id, o1_k12.id],
                ],
            },
        )
        .unwrap();
    assert!(matches!(
        ol_ac[0],
        Olay::Acildi {
            oyuncu: 1,
            tur: AcilisTuru::SeriVeyaPer,
            toplam_deger: 111,
            ..
        }
    ));
    el.uygula(1, Hamle::At { tas: o1_at_2.id }).unwrap();

    // Tur 2 (Oyuncu 2): aynı el içinde sonraki turda tekrar hatalı açma denemesi cezasızdır (el başına en çok 1).
    el.uygula(2, Hamle::DestedenCek).unwrap();
    assert!(!el.bu_turda_hatali_acti());
    let ol_o2_2 = el
        .uygula(
            2,
            Hamle::OtomatikAc {
                bloklar: vec![vec![o2_t1.id, o2_t2.id]],
            },
        )
        .unwrap();
    assert!(ol_o2_2.is_empty());
    assert_eq!(el.cezalar().len(), 2);
    assert!(gorunum(&el, 2).unwrap().bu_turda_hatali_acti);

    tas_korunumu_dogrula(&el);
}

// ---------------------------------------------------------------------------
// 7. Deste boş kuralı, SoldanAlma puanı ve dağıtıcı dönüşü (#3)
// ---------------------------------------------------------------------------

#[test]
fn test_v1_07_deste_bos_soldan_alma_puan_ve_dagitici() {
    let kur_deste_bitisi = |takimli: bool| -> El {
        let mut h = Havuz::yeni();
        let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2

        // Oyuncu 1 seri/per açacak; elde kalan: Siyah 5 (5) + Sari 2 okey (101) = 106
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
        let o1_kalan_5 = h.al_normal(Renk::Siyah, 5);
        let o1_kalan_ok = h.al_normal(Renk::Sari, 2);
        let o1_at = h.al_normal(Renk::Mavi, 1);

        // Oyuncu 2 çift açacak; elde kalan: Siyah 9 (×1 = 9!) + SahteOkey (2) = 11
        let o2_ciftler = vec![
            vec![h.al_normal(Renk::Kirmizi, 1), h.al_normal(Renk::Kirmizi, 1)],
            vec![h.al_normal(Renk::Kirmizi, 2), h.al_normal(Renk::Kirmizi, 2)],
            vec![h.al_normal(Renk::Kirmizi, 3), h.al_normal(Renk::Kirmizi, 3)],
            vec![h.al_normal(Renk::Kirmizi, 4), h.al_normal(Renk::Kirmizi, 4)],
            vec![h.al_normal(Renk::Siyah, 4), h.al_normal(Renk::Siyah, 4)],
        ];
        let o2_kalan_9 = h.al_normal(Renk::Siyah, 9);
        let o2_kalan_sahte = h.al_sahte();

        // Oyuncu 3 ve 0 açmayacak -> 202
        let o3_kalan = h.al_normal(Renk::Siyah, 6);
        let o0_kalan = h.al_normal(Renk::Siyah, 7);

        // Destede 1 taş olsun (oyuncu 2 çekecek, sonra deste boşalacak)
        let tek_deste = h.al_normal(Renk::Mavi, 3);

        let mut el1 = Vec::new();
        el1.extend_from_slice(&p13);
        el1.extend_from_slice(&p12);
        el1.extend_from_slice(&s26);
        el1.push(o1_kalan_5);
        el1.push(o1_kalan_ok);
        el1.push(o1_at);

        let mut el2: Vec<FizikselTas> = o2_ciftler.iter().flatten().copied().collect();
        el2.push(o2_kalan_9);
        el2.push(o2_kalan_sahte);

        let mut el = El::kurulumdan_ayarli(
            ElKurulum {
                dagitici: 0,
                gosterge: (
                    g.id,
                    TasDegeri {
                        renk: Renk::Sari,
                        sayi: 1,
                    },
                ),
                eller: [vec![o0_kalan], el1, el2, vec![o3_kalan]],
                deste: vec![tek_deste],
            },
            takimli,
        )
        .unwrap();

        // Oyuncu 1 açar ve atar.
        el.uygula(
            1,
            Hamle::Ac {
                diziler: vec![idleri(&p13), idleri(&p12), idleri(&s26)],
            },
        )
        .unwrap();
        el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

        // Deste boş değilken SoldanAlma reddedilir!
        assert_eq!(
            el.uygula(2, Hamle::SoldanAlma),
            Err(KuralHatasi::DesteBosDegil)
        );

        // Oyuncu 2 son taşı çeker (deste boşalır), çift açar ve o2_at yerine çektiğini atar.
        el.uygula(2, Hamle::DestedenCek).unwrap();
        assert!(el.deste().is_empty());
        el.uygula(
            2,
            Hamle::Ac {
                diziler: o2_ciftler.iter().map(|c| idleri(c)).collect(),
            },
        )
        .unwrap();
        // Çektiği tek_deste'yi atar; deste boş olduğu için sıra devredilmeden el otomatik DesteBitti ile biter!
        // Elinde o2_kalan_9 (9) + o2_kalan_sahte (2) = 11 kalır; çift açtığı için ×2 = 22.
        let ol = el.uygula(2, Hamle::At { tas: tek_deste.id }).unwrap();
        assert_eq!(
            ol,
            vec![
                Olay::Atildi {
                    oyuncu: 2,
                    tas: tek_deste.id,
                },
                Olay::ElBitti {
                    bitis: Bitis::DesteBitti,
                },
            ]
        );
        assert_eq!(el.durum(), ElDurumu::Bitti(Bitis::DesteBitti));
        assert_eq!(el.sira(), 2);
        assert_eq!(el.uygula(3, Hamle::SoldanAl), Err(KuralHatasi::ElBitti));
        el
    };

    // Takımsız: açmayan 202 (0, 3), seri/per açan kalan×1: o1=106, çift açan kalan×2: o2=22.
    let el_tek = kur_deste_bitisi(false);
    assert_eq!(el_puanla(&el_tek), [202, 106, 22, 202]);

    // Takımlı: DesteBitti'de takım silme YOK!
    let el_tak = kur_deste_bitisi(true);
    assert_eq!(el_puanla(&el_tak), [202, 106, 22, 202]);

    // Dağıtıcı deste bitişinde bir sonraki oyuncuya (sagdaki(0) == 1) geçer!
    let mut oyun = Oyun::bos(5, 0).unwrap();
    oyun.biten_el_kaydet(&el_tek).unwrap();
    assert_eq!(oyun.sonraki_dagitici(), sagdaki(0));
}

#[test]
fn test_v1_07_dort_cift_iptalde_dagitici_doner() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1);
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
        dagitici: 3,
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

    // Dağıtıcı 3 -> ilk oyuncu 0
    el.uygula(
        0,
        Hamle::Ac {
            diziler: gruplar[0].iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    el.uygula(0, Hamle::At { tas: ekler[0][0].id }).unwrap();

    for o in [1usize, 2usize] {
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

    el.uygula(3, Hamle::DestedenCek).unwrap();
    el.uygula(
        3,
        Hamle::Ac {
            diziler: gruplar[3].iter().map(|c| idleri(c)).collect(),
        },
    )
    .unwrap();
    assert_eq!(el.durum(), ElDurumu::Bitti(Bitis::DortCiftIptal));

    let mut oyun = Oyun::bos(5, 3).unwrap();
    oyun.biten_el_kaydet(&el).unwrap();
    assert_eq!(oyun.sonraki_dagitici(), sagdaki(3));
}

// ---------------------------------------------------------------------------
// 8. Zaman aşımı hamlesi (#5)
// ---------------------------------------------------------------------------

#[test]
fn test_v1_08_zaman_asimi_en_buyuk_tas_ve_okey_korunur() {
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 11); // okey = Sari 12!

    let o1_at = h.al_normal(Renk::Mavi, 1);
    let o1_kalan = h.al_normal(Renk::Mavi, 2);

    // Oyuncu 2: gerçek okey (Sari 12), normal 10, sahte okey (= 12!), normal 4.
    // Deste üstü: Mavi 5 -> en büyük gerçek-okey-olmayan taş SahteOkey (12 > 10 > 5 > 4)!
    let o2_okey = h.al_normal(Renk::Sari, 12);
    let o2_on = h.al_normal(Renk::Mavi, 10);
    let o2_sahte = h.al_sahte();
    let o2_dort = h.al_normal(Renk::Siyah, 4);

    // Oyuncu 3: elinde gerçek okey (Sari 12) + Mavi 13 + Siyah 3; deste üstü: Kirmizi 7 -> Mavi 13 atılır!
    let o3_okey = h.al_normal(Renk::Sari, 12);
    let o3_onuc = h.al_normal(Renk::Mavi, 13);
    let o3_uc = h.al_normal(Renk::Siyah, 3);

    // Oyuncu 0: normal
    let o0_tas = h.al_normal(Renk::Siyah, 1);

    let d_o3 = h.al_normal(Renk::Kirmizi, 7);
    let d_o2 = h.al_normal(Renk::Mavi, 5);

    let mut deste = h.kalan_hepsi();
    deste.push(d_o3);
    deste.push(d_o2);

    let mut el = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 11,
            },
        ),
        eller: [
            vec![o0_tas],
            vec![o1_at, o1_kalan],
            vec![o2_okey, o2_on, o2_sahte, o2_dort],
            vec![o3_okey, o3_onuc, o3_uc],
        ],
        deste,
    })
    .unwrap();

    el.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();

    // Oyuncu 2 Cekme aşamasında ZamanAsimi: +202, d_o2 çeker, SahteOkey (değer=12) atar, okey elde kalır!
    let ol2 = el.uygula(2, Hamle::ZamanAsimi).unwrap();
    assert_eq!(
        ol2,
        vec![
            Olay::CezaKesildi(Ceza {
                oyuncu: 2,
                tur: CezaTuru::SureAsimi,
                puan: 202,
            }),
            Olay::DestedenCekildi {
                oyuncu: 2,
                tas: d_o2.id,
            },
            Olay::Atildi {
                oyuncu: 2,
                tas: o2_sahte.id,
            },
        ]
    );
    assert!(el.eller()[2].iter().any(|ft| ft.id == o2_okey.id));
    assert_eq!(el.sira(), 3);

    // Oyuncu 3 soldan alır ama kullanmaz, sonra ZamanAsimi:
    // +202 SureAsimi, soldan geri bırak (+101 SoldanAlamadi), d_o3 çeker, Mavi 13 atar, okey elde kalır!
    el.uygula(3, Hamle::SoldanAl).unwrap();
    let ol3 = el.uygula(3, Hamle::ZamanAsimi).unwrap();
    assert_eq!(
        ol3,
        vec![
            Olay::CezaKesildi(Ceza {
                oyuncu: 3,
                tur: CezaTuru::SureAsimi,
                puan: 202,
            }),
            Olay::SoldanGeriBirakildi {
                oyuncu: 3,
                tas: o2_sahte.id,
            },
            Olay::CezaKesildi(Ceza {
                oyuncu: 3,
                tur: CezaTuru::SoldanAlamadi,
                puan: 101,
            }),
            Olay::DestedenCekildi {
                oyuncu: 3,
                tas: d_o3.id,
            },
            Olay::Atildi {
                oyuncu: 3,
                tas: o3_onuc.id,
            },
        ]
    );
    assert!(el.eller()[3].iter().any(|ft| ft.id == o3_okey.id));
    assert_eq!(el.sira(), 0);
    tas_korunumu_dogrula(&el);
}

#[test]
fn test_v1_08_zaman_asimi_yalniz_okey_ve_deste_bos() {
    // 1) Elde yalnız okey kaldıysa okey atılır (+101 OkeyAtma dahil, bitiş değilse).
    let mut h = Havuz::yeni();
    let g = h.al_normal(Renk::Sari, 1); // okey = Sari 2
    let ok1 = h.al_normal(Renk::Sari, 2);
    let ok2 = h.al_normal(Renk::Sari, 2);

    let mut el_ok = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h.al_normal(Renk::Mavi, 1)],
            vec![ok1, ok2],
            vec![h.al_normal(Renk::Mavi, 2)],
            vec![h.al_normal(Renk::Mavi, 3)],
        ],
        deste: h.kalan_hepsi(),
    })
    .unwrap();

    // İlk oyuncu (1) Oynama aşamasında ve elinde yalnız 2 okey var.
    let ol = el_ok.uygula(1, Hamle::ZamanAsimi).unwrap();
    assert_eq!(
        ol,
        vec![
            Olay::CezaKesildi(Ceza {
                oyuncu: 1,
                tur: CezaTuru::SureAsimi,
                puan: 202,
            }),
            Olay::Atildi {
                oyuncu: 1,
                tas: ok1.id,
            },
            Olay::CezaKesildi(Ceza {
                oyuncu: 1,
                tur: CezaTuru::OkeyAtma,
                puan: 101,
            }),
        ]
    );
    assert_eq!(el_ok.sira(), 2);

    // 2) Destede 1 taş varken Cekme aşamasında ZamanAsimi -> +202 SureAsimi, son taşı çeker, atar ve DesteBitti!
    let mut h2 = Havuz::yeni();
    let g2 = h2.al_normal(Renk::Sari, 1);
    let o1_at = h2.al_normal(Renk::Mavi, 4);
    let o1_kal = h2.al_normal(Renk::Mavi, 5);
    let o2_kal = h2.al_normal(Renk::Mavi, 6);
    let son_deste = h2.al_normal(Renk::Mavi, 9);

    let mut el_bos = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g2.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h2.al_normal(Renk::Mavi, 1)],
            vec![o1_at, o1_kal],
            vec![o2_kal],
            vec![h2.al_normal(Renk::Mavi, 3)],
        ],
        deste: vec![son_deste],
    })
    .unwrap();

    el_bos.uygula(1, Hamle::At { tas: o1_at.id }).unwrap();
    let ol_bos = el_bos.uygula(2, Hamle::ZamanAsimi).unwrap();
    assert_eq!(
        ol_bos,
        vec![
            Olay::CezaKesildi(Ceza {
                oyuncu: 2,
                tur: CezaTuru::SureAsimi,
                puan: 202,
            }),
            Olay::DestedenCekildi {
                oyuncu: 2,
                tas: son_deste.id,
            },
            Olay::Atildi {
                oyuncu: 2,
                tas: son_deste.id,
            },
            Olay::ElBitti {
                bitis: Bitis::DesteBitti,
            },
        ]
    );
    assert_eq!(el_bos.durum(), ElDurumu::Bitti(Bitis::DesteBitti));
    assert_eq!(el_bos.sira(), 2);
    // Açmayan 202 + oyuncu 2'ye +202 SureAsimi = 404.
    assert_eq!(el_puanla(&el_bos), [202, 202, 404, 202]);

    // 3) Deste boşken Oynama aşamasında ZamanAsimi -> +202 SureAsimi, en büyük taşı atar ve DesteBitti!
    let mut h3 = Havuz::yeni();
    let g3 = h3.al_normal(Renk::Sari, 1);
    let o1_at3 = h3.al_normal(Renk::Mavi, 8);
    let o1_kal3 = h3.al_normal(Renk::Mavi, 5);
    let o2_kal3 = h3.al_normal(Renk::Mavi, 6);

    let mut el_bos_oyn = El::kurulumdan(ElKurulum {
        dagitici: 0,
        gosterge: (
            g3.id,
            TasDegeri {
                renk: Renk::Sari,
                sayi: 1,
            },
        ),
        eller: [
            vec![h3.al_normal(Renk::Mavi, 1)],
            vec![o1_at3, o1_kal3],
            vec![o2_kal3],
            vec![h3.al_normal(Renk::Mavi, 3)],
        ],
        deste: Vec::new(),
    })
    .unwrap();

    let ol_bos_oyn = el_bos_oyn.uygula(1, Hamle::ZamanAsimi).unwrap();
    assert_eq!(
        ol_bos_oyn,
        vec![
            Olay::CezaKesildi(Ceza {
                oyuncu: 1,
                tur: CezaTuru::SureAsimi,
                puan: 202,
            }),
            Olay::Atildi {
                oyuncu: 1,
                tas: o1_at3.id,
            },
            Olay::ElBitti {
                bitis: Bitis::DesteBitti,
            },
        ]
    );
    assert_eq!(el_bos_oyn.durum(), ElDurumu::Bitti(Bitis::DesteBitti));
    // Açmayan 202 + oyuncu 1'e +202 SureAsimi = 404.
    assert_eq!(el_puanla(&el_bos_oyn), [202, 404, 202, 202]);
}
