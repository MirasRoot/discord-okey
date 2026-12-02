use rand::{Rng, SeedableRng};
use rand_chacha::ChaCha8Rng;
use tavla_kural::{
    acilis_zari, gorunum, hamle_yasal_mi, yasal_diziler, AcilisSonucu, Ayarlar, Bitis, BitisTuru,
    Gorunum, Hamle, HamleSonucu, Hedef, Kaynak, Mac, Oyun, Renk, Tahta, TavlaHata, Zar,
    ZarAtmaSonucu, PUL_SAYISI, VARSAYILAN_HEDEF_PUAN,
};

fn assert_serde<T: serde::Serialize + for<'de> serde::Deserialize<'de>>() {}

fn pul_butunlugu_dogrula(tahta: &Tahta) {
    assert_eq!(tahta.toplam_pul(Renk::Beyaz), PUL_SAYISI as u16);
    assert_eq!(tahta.toplam_pul(Renk::Siyah), PUL_SAYISI as u16);
    tahta
        .butunluk_dogrula()
        .expect("tahta bütünlüğü her adımda geçerli olmalı");
}

fn h(kaynak: u8, hedef: u8, zar: u8) -> Hamle {
    Hamle {
        kaynak: Kaynak::Hane(kaynak),
        hedef: Hedef::Hane(hedef),
        zar,
    }
}

fn topla(kaynak: u8, zar: u8) -> Hamle {
    Hamle {
        kaynak: Kaynak::Hane(kaynak),
        hedef: Hedef::Topla,
        zar,
    }
}

fn bardan(hedef: u8, zar: u8) -> Hamle {
    Hamle {
        kaynak: Kaynak::Bar,
        hedef: Hedef::Hane(hedef),
        zar,
    }
}

// ---------------------------------------------------------------------------
// 1. Başlangıç dizilişi + pip 167 + zar adları
// ---------------------------------------------------------------------------

#[test]
fn test_01_baslangic_dizilisi_ve_pip_167() {
    let tahta = Tahta::baslangic();
    pul_butunlugu_dogrula(&tahta);

    // Beyaz: 24'te 2, 13'te 5, 8'de 3, 6'da 5
    assert_eq!(tahta.pul_sayisi(Renk::Beyaz, 24), 2);
    assert_eq!(tahta.pul_sayisi(Renk::Beyaz, 13), 5);
    assert_eq!(tahta.pul_sayisi(Renk::Beyaz, 8), 3);
    assert_eq!(tahta.pul_sayisi(Renk::Beyaz, 6), 5);

    // Siyah (ayna): kendi perspektifinde aynı diziliş
    assert_eq!(tahta.pul_sayisi(Renk::Siyah, 24), 2);
    assert_eq!(tahta.pul_sayisi(Renk::Siyah, 13), 5);
    assert_eq!(tahta.pul_sayisi(Renk::Siyah, 8), 3);
    assert_eq!(tahta.pul_sayisi(Renk::Siyah, 6), 5);

    // Mutlak indeks doğrulaması (Beyaz pozitif, Siyah negatif)
    assert_eq!(tahta.haneler[23], 2);
    assert_eq!(tahta.haneler[12], 5);
    assert_eq!(tahta.haneler[7], 3);
    assert_eq!(tahta.haneler[5], 5);
    assert_eq!(tahta.haneler[0], -2);
    assert_eq!(tahta.haneler[11], -5);
    assert_eq!(tahta.haneler[16], -3);
    assert_eq!(tahta.haneler[18], -5);

    // Pip toplamı her iki taraf için 167
    assert_eq!(tahta.pip(Renk::Beyaz), 167);
    assert_eq!(tahta.pip(Renk::Siyah), 167);
    assert_eq!(tahta.bar, [0, 0]);
    assert_eq!(tahta.toplanan, [0, 0]);

    // Perspektif dönüşümleri
    for renk in Renk::HEPSI {
        for p in 1..=24u8 {
            let idx = Tahta::perspektif_to_indeks(renk, p).unwrap();
            assert_eq!(Tahta::indeks_to_perspektif(renk, idx), Some(p));
        }
        assert_eq!(Tahta::perspektif_to_indeks(renk, 0), None);
        assert_eq!(Tahta::perspektif_to_indeks(renk, 25), None);
        assert_eq!(Tahta::indeks_to_perspektif(renk, 24), None);
    }

    // Eksik pullu tahta reddedilir
    let bozuk = Tahta::bos();
    assert!(matches!(
        Oyun::kurulumdan(bozuk, Renk::Beyaz, Ayarlar::default()),
        Err(TavlaHata::GecersizTahta(_))
    ));

    // Geleneksel zar adları
    assert_eq!(Zar(1, 1).ad(), "Hep Yek");
    assert_eq!(Zar(6, 6).ad(), "Düşeş");
    assert_eq!(Zar(6, 5).ad(), "Şeş Beş");
    assert_eq!(Zar(5, 6).ad(), "Şeş Beş");
    assert_eq!(Zar(4, 3).ad(), "Cihar-ü Se");
}

// ---------------------------------------------------------------------------
// 2. Açılış zarı (eşit tekrar + iki zarı yeniden atma)
// ---------------------------------------------------------------------------

#[test]
fn test_02_acilis_esit_tekrar_ve_yeniden_atma() {
    for z in 1..=6 {
        assert_eq!(acilis_zari(z, z), Ok(AcilisSonucu::Tekrar));
    }
    assert_eq!(acilis_zari(6, 2), Ok(AcilisSonucu::Baslayan(Renk::Beyaz)));
    assert_eq!(acilis_zari(2, 5), Ok(AcilisSonucu::Baslayan(Renk::Siyah)));
    assert_eq!(acilis_zari(0, 3), Err(TavlaHata::GecersizZar(0, 3)));
    assert_eq!(acilis_zari(3, 7), Err(TavlaHata::GecersizZar(3, 7)));

    // Açılışta büyük atan başlar ve iki zarı yeniden atar (çift gelebilir).
    let mut rng = ChaCha8Rng::seed_from_u64(42);
    let (mut oyun, beyaz_acilis, siyah_acilis) = Oyun::acilisla(&mut rng, Ayarlar::default());
    assert_ne!(beyaz_acilis, siyah_acilis);
    let beklenen = if beyaz_acilis > siyah_acilis {
        Renk::Beyaz
    } else {
        Renk::Siyah
    };
    assert_eq!(oyun.sira(), beklenen);
    assert_eq!(oyun.zar(), None);

    // Başlayan iki zarı yeniden atar ve çift gelebilir.
    let z = oyun.zar_ver(Zar(3, 3)).unwrap();
    assert!(!z.gele);
    assert_eq!(oyun.kalan_zarlar(), &[3, 3, 3, 3]);
}

// ---------------------------------------------------------------------------
// 3. Çift 4 hamle ve temel sıra/zar hataları
// ---------------------------------------------------------------------------

#[test]
fn test_03_cift_dort_hamle_ve_hatalar() {
    let mut oyun = Oyun::varsayilan(Renk::Beyaz);

    // Zar atmadan hamle yapılamaz
    assert_eq!(
        oyun.hamle_yap(Renk::Beyaz, h(8, 5, 3)),
        Err(TavlaHata::ZarYok)
    );
    // Geçersiz zar reddedilir
    assert_eq!(oyun.zar_ver(Zar(0, 3)), Err(TavlaHata::GecersizZar(0, 3)));
    assert_eq!(oyun.zar_ver(Zar(6, 7)), Err(TavlaHata::GecersizZar(6, 7)));

    oyun.zar_ver(Zar(3, 3)).unwrap();
    assert_eq!(oyun.kalan_zarlar(), &[3, 3, 3, 3]);

    // Zar zaten atılmışken tekrar atılamaz
    assert_eq!(oyun.zar_ver(Zar(1, 2)), Err(TavlaHata::ZarZatenAtildi));

    // Rakip hamle yapamaz
    assert_eq!(
        oyun.hamle_yap(Renk::Siyah, h(8, 5, 3)),
        Err(TavlaHata::SiraSendeDegil {
            sira: Renk::Beyaz,
            istenen: Renk::Siyah,
        })
    );

    // 4 hamle: ilk 3'te sıra geçmez, 4. hamlede geçer
    for adim in 0..4 {
        let hamle = if adim < 2 { h(8, 5, 3) } else { h(6, 3, 3) };
        let sonuc = oyun.hamle_yap(Renk::Beyaz, hamle).unwrap();
        assert!(!sonuc.kirilan);
        assert_eq!(sonuc.oyun_bitti, None);
        assert_eq!(sonuc.sira_gecti, adim == 3);
        pul_butunlugu_dogrula(oyun.tahta());
    }

    assert_eq!(oyun.sira(), Renk::Siyah);
    assert_eq!(oyun.zar(), None);
    assert!(oyun.kalan_zarlar().is_empty());
    assert_eq!(oyun.tahta().pul_sayisi(Renk::Beyaz, 5), 2);
    assert_eq!(oyun.tahta().pul_sayisi(Renk::Beyaz, 3), 2);
}

// ---------------------------------------------------------------------------
// 4. Kapıya inememe
// ---------------------------------------------------------------------------

#[test]
fn test_04_kapiya_inememe() {
    let mut oyun = Oyun::varsayilan(Renk::Beyaz);
    oyun.zar_ver(Zar(1, 2)).unwrap();

    // Beyaz'ın 12. hanesinde Siyah'ın 5 pulu (kapı) var -> 13 -> 12 yasak!
    assert!(oyun.tahta().rakip_kapisi_mi(Renk::Beyaz, 12));
    assert_eq!(
        oyun.hamle_yap(Renk::Beyaz, h(13, 12, 1)),
        Err(TavlaHata::GecersizHamle)
    );

    // Siyah için de aynı kural: 13 -> 12 (Beyaz'ın 13. hanesi = 5 pul) yasak!
    let mut oyun_s = Oyun::varsayilan(Renk::Siyah);
    oyun_s.zar_ver(Zar(1, 2)).unwrap();
    assert!(oyun_s.tahta().rakip_kapisi_mi(Renk::Siyah, 12));
    assert_eq!(
        oyun_s.hamle_yap(Renk::Siyah, h(13, 12, 1)),
        Err(TavlaHata::GecersizHamle)
    );
}

// ---------------------------------------------------------------------------
// 5. Kırma ve bar
// ---------------------------------------------------------------------------

#[test]
fn test_05_kirma_ve_bar() {
    let mut t = Tahta::bos();
    t.pul_koy(Renk::Beyaz, 10, 1).unwrap();
    t.pul_koy(Renk::Beyaz, 6, 14).unwrap();
    // Siyah tek pulu Beyaz'ın 7. hanesinde (= Siyah'ın 18. hanesi)
    t.pul_koy(Renk::Siyah, 18, 1).unwrap();
    t.pul_koy(Renk::Siyah, 1, 14).unwrap();

    let mut oyun = Oyun::kurulumdan(t, Renk::Beyaz, Ayarlar::default()).unwrap();
    oyun.zar_ver(Zar(3, 1)).unwrap();

    let sonuc = oyun.hamle_yap(Renk::Beyaz, h(10, 7, 3)).unwrap();
    assert!(sonuc.kirilan);
    assert!(!sonuc.sira_gecti);
    assert_eq!(oyun.tahta().bar_sayisi(Renk::Siyah), 1);
    assert_eq!(oyun.tahta().pul_sayisi(Renk::Beyaz, 7), 1);
    assert_eq!(oyun.tahta().pul_sayisi(Renk::Siyah, 18), 0);
    pul_butunlugu_dogrula(oyun.tahta());
}

// ---------------------------------------------------------------------------
// 6. Barda pul varken başka hamle reddi
// ---------------------------------------------------------------------------

#[test]
fn test_06_barda_pul_varken_baska_hamle_reddi() {
    let mut t = Tahta::bos();
    t.bar[Renk::Beyaz.indeks()] = 1;
    t.pul_koy(Renk::Beyaz, 13, 5).unwrap();
    t.pul_koy(Renk::Beyaz, 6, 9).unwrap();
    t.pul_koy(Renk::Siyah, 1, 15).unwrap(); // Beyaz'ın 24'ünde Siyah kapısı

    let mut oyun = Oyun::kurulumdan(t, Renk::Beyaz, Ayarlar::default()).unwrap();
    oyun.zar_ver(Zar(4, 2)).unwrap();

    // Barda pul varken 13 -> 9 reddedilmeli
    assert_eq!(
        oyun.hamle_yap(Renk::Beyaz, h(13, 9, 4)),
        Err(TavlaHata::GecersizHamle)
    );

    // Önce bardan 25 - 4 = 21'e giriş yapılmalı
    let s1 = oyun.hamle_yap(Renk::Beyaz, bardan(21, 4)).unwrap();
    assert!(!s1.sira_gecti);
    assert_eq!(oyun.tahta().bar_sayisi(Renk::Beyaz), 0);

    // Artık bar boş olduğundan 13 -> 11 oynanabilir
    let s2 = oyun.hamle_yap(Renk::Beyaz, h(13, 11, 2)).unwrap();
    assert!(s2.sira_gecti);
    pul_butunlugu_dogrula(oyun.tahta());
}

// ---------------------------------------------------------------------------
// 7. Giriş kapalı -> zar yanar; 6 hane kapalı -> sıra yanar ("gele")
// ---------------------------------------------------------------------------

#[test]
fn test_07_giris_kapali_zar_yanar_ve_gele() {
    // 7a: Barda 2 pul, zar (5, 3); 22 kapalı (3), 20 açık (5) -> 5 girer, 3 yanar ve sıra geçer.
    let mut t = Tahta::bos();
    t.bar[Renk::Beyaz.indeks()] = 2;
    t.pul_koy(Renk::Beyaz, 6, 13).unwrap();
    // Siyah'ın 3. hanesi = Beyaz'ın 22. hanesi (kapı)
    t.pul_koy(Renk::Siyah, 3, 2).unwrap();
    t.pul_koy(Renk::Siyah, 1, 13).unwrap();

    let mut oyun = Oyun::kurulumdan(t, Renk::Beyaz, Ayarlar::default()).unwrap();
    let z = oyun.zar_ver(Zar(5, 3)).unwrap();
    assert!(!z.gele);

    let s = oyun.hamle_yap(Renk::Beyaz, bardan(20, 5)).unwrap();
    assert!(s.sira_gecti);
    assert_eq!(oyun.sira(), Renk::Siyah);
    assert_eq!(oyun.tahta().bar_sayisi(Renk::Beyaz), 1);
    assert!(oyun.kalan_zarlar().is_empty());

    // 7b: Rakip evindeki 6 hanenin tamamı kapalı -> zar atınca "gele" ve sıra doğrudan geçer.
    let mut t2 = Tahta::bos();
    t2.bar[Renk::Beyaz.indeks()] = 1;
    t2.pul_koy(Renk::Beyaz, 6, 14).unwrap();
    for p in 1..=6 {
        t2.pul_koy(Renk::Siyah, p, if p == 1 { 5 } else { 2 }).unwrap();
    }
    let mut oyun2 = Oyun::kurulumdan(t2, Renk::Beyaz, Ayarlar::default()).unwrap();
    let z2 = oyun2.zar_ver(Zar(6, 1)).unwrap();
    assert_eq!(
        z2,
        ZarAtmaSonucu {
            zar: Zar(6, 1),
            gele: true,
            sira: Renk::Siyah,
        }
    );
    assert_eq!(oyun2.sira(), Renk::Siyah);
    assert_eq!(oyun2.zar(), None);
    assert_eq!(oyun2.son_zar(), Some(Zar(6, 1)));
}

// ---------------------------------------------------------------------------
// 8. Çiftte barda 2 pul
// ---------------------------------------------------------------------------

#[test]
fn test_08_ciftte_barda_iki_pul() {
    let mut t = Tahta::bos();
    t.bar[Renk::Beyaz.indeks()] = 2;
    t.pul_koy(Renk::Beyaz, 6, 13).unwrap();
    t.pul_koy(Renk::Siyah, 1, 15).unwrap(); // Beyaz'ın 24'ü kapalı, 20 ve 15 açık

    let mut oyun = Oyun::kurulumdan(t, Renk::Beyaz, Ayarlar::default()).unwrap();
    oyun.zar_ver(Zar(5, 5)).unwrap();

    // 1. pul bardan 20'ye girer
    let s1 = oyun.hamle_yap(Renk::Beyaz, bardan(20, 5)).unwrap();
    assert!(!s1.sira_gecti);
    assert_eq!(oyun.tahta().bar_sayisi(Renk::Beyaz), 1);

    // Barda hâlâ 1 pul varken 20 -> 15 reddedilmeli
    assert_eq!(
        oyun.hamle_yap(Renk::Beyaz, h(20, 15, 5)),
        Err(TavlaHata::GecersizHamle)
    );

    // 2. pul bardan 20'ye girer
    let s2 = oyun.hamle_yap(Renk::Beyaz, bardan(20, 5)).unwrap();
    assert!(!s2.sira_gecti);
    assert_eq!(oyun.tahta().bar_sayisi(Renk::Beyaz), 0);

    // Kalan 2 adet 5 ile tahtadan oynanır
    let s3 = oyun.hamle_yap(Renk::Beyaz, h(20, 15, 5)).unwrap();
    assert!(!s3.sira_gecti);
    let s4 = oyun.hamle_yap(Renk::Beyaz, h(20, 15, 5)).unwrap();
    assert!(s4.sira_gecti);
    assert_eq!(oyun.tahta().pul_sayisi(Renk::Beyaz, 15), 2);
    pul_butunlugu_dogrula(oyun.tahta());
}

// ---------------------------------------------------------------------------
// 9. Tek zar oynanabiliyorsa büyük zar zorunlu
// ---------------------------------------------------------------------------

#[test]
fn test_09_tek_zar_oynanabiliyorsa_buyuk_zorunlu() {
    // Beyaz: 12'de 1, 1'de 14 pul. Siyah: Beyaz'ın 3. hanesinde (Siyah 22) kapı.
    // Zar (6, 3): 12->6 (6) sonrası 6->3 kapalı; 12->9 (3) sonrası 9->3 kapalı.
    // İkisi birden oynanamıyor -> yalnız büyük zar (6) yasal!
    let mut t = Tahta::bos();
    t.pul_koy(Renk::Beyaz, 12, 1).unwrap();
    t.pul_koy(Renk::Beyaz, 1, 14).unwrap();
    t.pul_koy(Renk::Siyah, 22, 2).unwrap(); // Beyaz'ın 3. hanesi
    t.pul_koy(Renk::Siyah, 1, 13).unwrap(); // Beyaz'ın 24. hanesi

    for zar in [Zar(6, 3), Zar(3, 6)] {
        let diziler = yasal_diziler(&t, Renk::Beyaz, zar);
        assert_eq!(diziler, vec![vec![h(12, 6, 6)]]);

        let mut oyun = Oyun::kurulumdan(t, Renk::Beyaz, Ayarlar::default()).unwrap();
        oyun.zar_ver(zar).unwrap();

        // Küçük zar reddedilmeli
        assert_eq!(
            oyun.hamle_yap(Renk::Beyaz, h(12, 9, 3)),
            Err(TavlaHata::GecersizHamle)
        );
        // Büyük zar kabul edilmeli ve 3 oynanamadığı için sıra geçmeli
        let s = oyun.hamle_yap(Renk::Beyaz, h(12, 6, 6)).unwrap();
        assert!(s.sira_gecti);
        assert_eq!(oyun.sira(), Renk::Siyah);
    }
}

// ---------------------------------------------------------------------------
// 10. Yalnız biri sonrası diğeri açılıyorsa iki zarı oynatan sıra zorunlu
// ---------------------------------------------------------------------------

#[test]
fn test_10_iki_zari_oynatan_sira_zorunlu() {
    // Beyaz: 8'de 1, 7'de 1, 1'de 13 pul.
    // Siyah kapıları: Beyaz'ın 3 (Siyah 22) ve 2 (Siyah 23) hanelerinde.
    // Zar (5, 2):
    // - 7 -> 5 (2) oynanırsa 8 -> 3 kapalı, 5 toplanamaz (8 dışarıda) -> yalnız 1 zar!
    // - 8 -> 6 (2) oynanırsa 6 -> 1 (5) açılır -> 2 zar!
    let mut t = Tahta::bos();
    t.pul_koy(Renk::Beyaz, 8, 1).unwrap();
    t.pul_koy(Renk::Beyaz, 7, 1).unwrap();
    t.pul_koy(Renk::Beyaz, 1, 13).unwrap();
    t.pul_koy(Renk::Siyah, 22, 2).unwrap(); // Beyaz 3
    t.pul_koy(Renk::Siyah, 23, 2).unwrap(); // Beyaz 2
    t.pul_koy(Renk::Siyah, 1, 11).unwrap(); // Beyaz 24

    let mut oyun = Oyun::kurulumdan(t, Renk::Beyaz, Ayarlar::default()).unwrap();
    oyun.zar_ver(Zar(5, 2)).unwrap();

    // 1 zar oynatan 7 -> 5 (2) reddedilmeli
    assert_eq!(
        oyun.hamle_yap(Renk::Beyaz, h(7, 5, 2)),
        Err(TavlaHata::GecersizHamle)
    );

    // 2 zar oynatan 8 -> 6 (2) ve ardından 6 -> 1 (5) kabul edilmeli
    let s1 = oyun.hamle_yap(Renk::Beyaz, h(8, 6, 2)).unwrap();
    assert!(!s1.sira_gecti);
    let s2 = oyun.hamle_yap(Renk::Beyaz, h(6, 1, 5)).unwrap();
    assert!(s2.sira_gecti);
    pul_butunlugu_dogrula(oyun.tahta());
}

// ---------------------------------------------------------------------------
// 11. Çiftte 4'ten az mümkün -> en çok zar oynatan dizi zorunlu
// ---------------------------------------------------------------------------

#[test]
fn test_11_ciftte_dortten_az_en_cok() {
    // Beyaz: 24'te 1, 12'de 1, 1'de 13 pul.
    // Siyah kapıları: Beyaz'ın 18 (Siyah 7) ve 8 (Siyah 17) hanelerinde.
    // Zar (2, 2): 24->22->20 (2 hamle) ve 12->10 (1 hamle) => en çok 3 hamle.
    let mut t = Tahta::bos();
    t.pul_koy(Renk::Beyaz, 24, 1).unwrap();
    t.pul_koy(Renk::Beyaz, 12, 1).unwrap();
    t.pul_koy(Renk::Beyaz, 1, 13).unwrap();
    t.pul_koy(Renk::Siyah, 7, 2).unwrap(); // Beyaz 18
    t.pul_koy(Renk::Siyah, 17, 2).unwrap(); // Beyaz 8
    t.pul_koy(Renk::Siyah, 2, 11).unwrap(); // Beyaz 23

    let diziler = yasal_diziler(&t, Renk::Beyaz, Zar(2, 2));
    assert!(!diziler.is_empty());
    assert!(diziler.iter().all(|d| d.len() == 3));

    let mut oyun = Oyun::kurulumdan(t, Renk::Beyaz, Ayarlar::default()).unwrap();
    oyun.zar_ver(Zar(2, 2)).unwrap();
    assert!(!oyun.hamle_yap(Renk::Beyaz, h(24, 22, 2)).unwrap().sira_gecti);
    assert!(!oyun.hamle_yap(Renk::Beyaz, h(22, 20, 2)).unwrap().sira_gecti);
    let s3 = oyun.hamle_yap(Renk::Beyaz, h(12, 10, 2)).unwrap();
    assert!(s3.sira_gecti);
    assert_eq!(oyun.sira(), Renk::Siyah);
    assert!(oyun.kalan_zarlar().is_empty());
}

// ---------------------------------------------------------------------------
// 12. Ara hane kapalıyken aynı pul iki zarla atlayamaz
// ---------------------------------------------------------------------------

#[test]
fn test_12_ara_hane_kapali_atlayamaz() {
    // Beyaz: 20'de 1, 1'de 14. Siyah: Beyaz'ın 17 (Siyah 8) ve 15 (Siyah 10) hanelerinde kapı.
    // Zar (5, 3): 20 - 3 = 17 kapalı, 20 - 5 = 15 kapalı; 20 - 8 = 12 açık olsa bile atlanamaz!
    let mut t = Tahta::bos();
    t.pul_koy(Renk::Beyaz, 20, 1).unwrap();
    t.pul_koy(Renk::Beyaz, 1, 14).unwrap();
    t.pul_koy(Renk::Siyah, 8, 2).unwrap(); // Beyaz 17
    t.pul_koy(Renk::Siyah, 10, 2).unwrap(); // Beyaz 15
    t.pul_koy(Renk::Siyah, 1, 11).unwrap(); // Beyaz 24

    assert!(yasal_diziler(&t, Renk::Beyaz, Zar(5, 3)).is_empty());
    assert!(!hamle_yasal_mi(&t, Renk::Beyaz, &[5, 3], h(20, 12, 5)));

    let mut oyun = Oyun::kurulumdan(t, Renk::Beyaz, Ayarlar::default()).unwrap();
    let z = oyun.zar_ver(Zar(5, 3)).unwrap();
    assert!(z.gele);
    assert_eq!(oyun.sira(), Renk::Siyah);
}

// ---------------------------------------------------------------------------
// 13. Prime (6'lı kapı bloğu)
// ---------------------------------------------------------------------------

#[test]
fn test_13_prime_alti_kapi_blogu() {
    let mut t = Tahta::bos();
    // Beyaz: 19'da 2 pul (prime arkasında sıkışmış), 1'de 13 pul (hepsi evde değil)
    t.pul_koy(Renk::Beyaz, 19, 2).unwrap();
    t.pul_koy(Renk::Beyaz, 1, 13).unwrap();
    // Siyah 6'lı prime: Beyaz'ın 18..=13 (= Siyah'ın 7..=12) hanelerinde 2'şer pul (12 pul) + 3 pul 1'de
    for s_p in 7..=12 {
        t.pul_koy(Renk::Siyah, s_p, 2).unwrap();
    }
    t.pul_koy(Renk::Siyah, 1, 3).unwrap();
    pul_butunlugu_dogrula(&t);

    for a in 1..=6 {
        for b in 1..=6 {
            assert!(
                yasal_diziler(&t, Renk::Beyaz, Zar(a, b)).is_empty(),
                "prime arkasında ({}, {}) için hamle olmamalı",
                a,
                b
            );
        }
    }
}

// ---------------------------------------------------------------------------
// 14. Toplama kuralları (tam zar, en geriden, iç hamle zorunluluğu ve seçimi)
// ---------------------------------------------------------------------------

#[test]
fn test_14_toplama_kurallari() {
    // 14a: Tam zarla toplama
    let mut t1 = Tahta::bos();
    t1.toplanan[Renk::Beyaz.indeks()] = 13;
    t1.pul_koy(Renk::Beyaz, 5, 1).unwrap();
    t1.pul_koy(Renk::Beyaz, 3, 1).unwrap();
    t1.pul_koy(Renk::Siyah, 1, 15).unwrap();

    let mut o1 = Oyun::kurulumdan(t1, Renk::Beyaz, Ayarlar::default()).unwrap();
    o1.zar_ver(Zar(5, 3)).unwrap();
    o1.hamle_yap(Renk::Beyaz, topla(5, 5)).unwrap();
    let bitis = o1.hamle_yap(Renk::Beyaz, topla(3, 3)).unwrap();
    assert_eq!(bitis.oyun_bitti.unwrap().kazanan, Renk::Beyaz);

    // 14b: Büyük zarla daha geride pul yokken en gerideki pul toplanır; daha öndeki toplanamaz!
    let mut t2 = Tahta::bos();
    t2.toplanan[Renk::Beyaz.indeks()] = 12;
    t2.pul_koy(Renk::Beyaz, 4, 1).unwrap();
    t2.pul_koy(Renk::Beyaz, 2, 2).unwrap();
    t2.pul_koy(Renk::Siyah, 1, 15).unwrap();

    let mut o2 = Oyun::kurulumdan(t2, Renk::Beyaz, Ayarlar::default()).unwrap();
    o2.zar_ver(Zar(6, 5)).unwrap();

    // 4'te pul varken 2'den toplama reddedilmeli
    assert_eq!(
        o2.hamle_yap(Renk::Beyaz, topla(2, 6)),
        Err(TavlaHata::GecersizHamle)
    );
    // Önce en gerideki 4 toplanır
    assert!(!o2.hamle_yap(Renk::Beyaz, topla(4, 6)).unwrap().sira_gecti);
    // Artık en gerideki 2 olduğundan 5 ile toplanabilir
    assert!(o2.hamle_yap(Renk::Beyaz, topla(2, 5)).unwrap().sira_gecti);

    // 14c: N hanesinde pul yok ama daha geride pul varsa ev içi hamle zorunlu!
    let mut t3 = Tahta::bos();
    t3.toplanan[Renk::Beyaz.indeks()] = 12;
    t3.pul_koy(Renk::Beyaz, 6, 1).unwrap();
    t3.pul_koy(Renk::Beyaz, 3, 2).unwrap();
    t3.pul_koy(Renk::Siyah, 1, 15).unwrap();

    let mut o3 = Oyun::kurulumdan(t3, Renk::Beyaz, Ayarlar::default()).unwrap();
    o3.zar_ver(Zar(5, 2)).unwrap();

    // 6'da pul varken 5 zarıyla 3'ten toplama yasak!
    assert_eq!(
        o3.hamle_yap(Renk::Beyaz, topla(3, 5)),
        Err(TavlaHata::GecersizHamle)
    );
    // 6 -> 1 (5) iç hamlesi yasal
    o3.hamle_yap(Renk::Beyaz, h(6, 1, 5)).unwrap();
    o3.hamle_yap(Renk::Beyaz, h(3, 1, 2)).unwrap();
    pul_butunlugu_dogrula(o3.tahta());

    // 14d: Toplama ile ev içi hamle birlikte yasaldır (standart backgammon kümesi).
    let mut t4 = Tahta::bos();
    t4.toplanan[Renk::Beyaz.indeks()] = 11;
    t4.pul_koy(Renk::Beyaz, 6, 2).unwrap();
    t4.pul_koy(Renk::Beyaz, 4, 2).unwrap();
    t4.pul_koy(Renk::Siyah, 1, 15).unwrap();

    let mut o4 = Oyun::kurulumdan(t4, Renk::Beyaz, Ayarlar::default()).unwrap();
    o4.zar_ver(Zar(4, 1)).unwrap();
    let ilkler = o4.yasal_ilk_hamleler();
    assert!(ilkler.contains(&topla(4, 4)));
    assert!(ilkler.contains(&h(6, 2, 4)));
}

// ---------------------------------------------------------------------------
// 15. Toplamada kırılma -> toplama durur
// ---------------------------------------------------------------------------

#[test]
fn test_15_toplamada_kirilma_toplama_durur() {
    let mut t = Tahta::bos();
    // Beyaz 1 pul toplamış, 13 pul 6'da, 1 açık pul 2'de (= Siyah'ın 23'ü)
    t.toplanan[Renk::Beyaz.indeks()] = 1;
    t.pul_koy(Renk::Beyaz, 6, 13).unwrap();
    t.pul_koy(Renk::Beyaz, 2, 1).unwrap();
    // Siyah: 24'te 1 pul (= Beyaz'ın 1'i), 7'de 14 pul (Beyaz'ın 19'u açık kalsın)
    t.pul_koy(Renk::Siyah, 24, 1).unwrap();
    t.pul_koy(Renk::Siyah, 7, 14).unwrap();

    let mut oyun = Oyun::kurulumdan(t, Renk::Siyah, Ayarlar::default()).unwrap();
    oyun.zar_ver(Zar(1, 2)).unwrap();

    // Siyah 24 -> 23 (1) ile Beyaz'ı kırar
    let k = oyun.hamle_yap(Renk::Siyah, h(24, 23, 1)).unwrap();
    assert!(k.kirilan);
    assert_eq!(oyun.tahta().bar_sayisi(Renk::Beyaz), 1);
    oyun.hamle_yap(Renk::Siyah, h(7, 5, 2)).unwrap();
    assert_eq!(oyun.sira(), Renk::Beyaz);

    // Beyaz bardan 19'a girer (6), sonra 6 zarıyla değil 5 zarıyla toplama deneyemez (evde değil!)
    oyun.zar_ver(Zar(6, 5)).unwrap();
    oyun.hamle_yap(Renk::Beyaz, bardan(19, 6)).unwrap();
    assert!(!oyun.tahta().tum_pullar_evde_mi(Renk::Beyaz));
    assert_eq!(
        oyun.hamle_yap(Renk::Beyaz, topla(6, 5)),
        Err(TavlaHata::GecersizHamle)
    );
    oyun.hamle_yap(Renk::Beyaz, h(19, 14, 5)).unwrap();

    // Sıra tekrar Beyaz'a gelmeden önce Siyah oynasın, sonra Beyaz 6 ile toplama denesin -> red!
    oyun.zar_ver(Zar(1, 1)).unwrap();
    oyun.otomatik_oyna().unwrap();
    assert_eq!(oyun.sira(), Renk::Beyaz);

    oyun.zar_ver(Zar(6, 1)).unwrap();
    assert_eq!(
        oyun.hamle_yap(Renk::Beyaz, topla(6, 6)),
        Err(TavlaHata::GecersizHamle)
    );
}

// ---------------------------------------------------------------------------
// 16. Bitiş türleri: Normal / Mars / Katmerli Mars (ayarla)
// ---------------------------------------------------------------------------

#[test]
fn test_16_normal_mars_ve_katmerli_mars() {
    // Yardımcı: Beyaz 14 toplamış, 1 pulu 3'te; Siyah kurulumunu dışarıdan veririz.
    let bitir = |tahta: Tahta, katmerli_mars: bool| -> Bitis {
        let mut o = Oyun::kurulumdan(tahta, Renk::Beyaz, Ayarlar { katmerli_mars }).unwrap();
        o.zar_ver(Zar(3, 1)).unwrap();
        o.hamle_yap(Renk::Beyaz, topla(3, 3))
            .unwrap()
            .oyun_bitti
            .expect("oyun bitmeli")
    };

    // 1. Normal (rakip en az 1 pul toplamış)
    let mut t_normal = Tahta::bos();
    t_normal.toplanan[Renk::Beyaz.indeks()] = 14;
    t_normal.pul_koy(Renk::Beyaz, 3, 1).unwrap();
    t_normal.toplanan[Renk::Siyah.indeks()] = 1;
    t_normal.bar[Renk::Siyah.indeks()] = 1; // Barda pulu olsa bile 1 topladığı için normal!
    t_normal.pul_koy(Renk::Siyah, 1, 13).unwrap();
    assert_eq!(
        bitir(t_normal, true),
        Bitis {
            kazanan: Renk::Beyaz,
            puan: 1,
            tur: BitisTuru::Normal,
        }
    );

    // 2. Mars (rakip hiç toplamamış, barda veya kazananın evinde pulu yok)
    let mut t_mars = Tahta::bos();
    t_mars.toplanan[Renk::Beyaz.indeks()] = 14;
    t_mars.pul_koy(Renk::Beyaz, 3, 1).unwrap();
    t_mars.pul_koy(Renk::Siyah, 10, 15).unwrap(); // Beyaz'ın 15. hanesi (kazanan evi dışı)
    assert_eq!(
        bitir(t_mars, false),
        Bitis {
            kazanan: Renk::Beyaz,
            puan: 2,
            tur: BitisTuru::Mars,
        }
    );
    assert_eq!(
        bitir(t_mars, true),
        Bitis {
            kazanan: Renk::Beyaz,
            puan: 2,
            tur: BitisTuru::Mars,
        }
    );

    // 3. Katmerli mars koşulu: rakip barda
    let mut t_bar = Tahta::bos();
    t_bar.toplanan[Renk::Beyaz.indeks()] = 14;
    t_bar.pul_koy(Renk::Beyaz, 3, 1).unwrap();
    t_bar.bar[Renk::Siyah.indeks()] = 1;
    t_bar.pul_koy(Renk::Siyah, 10, 14).unwrap();
    // Varsayılan (katmerli_mars = false) -> Mars (2 puan)
    assert_eq!(
        bitir(t_bar, false),
        Bitis {
            kazanan: Renk::Beyaz,
            puan: 2,
            tur: BitisTuru::Mars,
        }
    );
    // katmerli_mars = true -> KatmerliMars (3 puan)
    assert_eq!(
        bitir(t_bar, true),
        Bitis {
            kazanan: Renk::Beyaz,
            puan: 3,
            tur: BitisTuru::KatmerliMars,
        }
    );

    // 4. Katmerli mars koşulu: rakip kazananın evinde (Beyaz 5 = Siyah 20)
    let mut t_ev = Tahta::bos();
    t_ev.toplanan[Renk::Beyaz.indeks()] = 14;
    t_ev.pul_koy(Renk::Beyaz, 3, 1).unwrap();
    t_ev.pul_koy(Renk::Siyah, 20, 1).unwrap(); // Beyaz'ın 5. hanesi
    t_ev.pul_koy(Renk::Siyah, 10, 14).unwrap();
    assert_eq!(
        bitir(t_ev, false),
        Bitis {
            kazanan: Renk::Beyaz,
            puan: 2,
            tur: BitisTuru::Mars,
        }
    );
    assert_eq!(
        bitir(t_ev, true),
        Bitis {
            kazanan: Renk::Beyaz,
            puan: 3,
            tur: BitisTuru::KatmerliMars,
        }
    );
}

// ---------------------------------------------------------------------------
// 17. Son pulda kalan zar yanar
// ---------------------------------------------------------------------------

#[test]
fn test_17_son_pulda_kalan_zar_yanar() {
    let mut t = Tahta::bos();
    t.toplanan[Renk::Beyaz.indeks()] = 14;
    t.pul_koy(Renk::Beyaz, 4, 1).unwrap();
    t.toplanan[Renk::Siyah.indeks()] = 14;
    t.pul_koy(Renk::Siyah, 1, 1).unwrap();

    // 17a: Normal zar (4, 2) -> 4 ile toplar, 2 yanar, oyun biter.
    let mut o1 = Oyun::kurulumdan(t, Renk::Beyaz, Ayarlar::default()).unwrap();
    o1.zar_ver(Zar(4, 2)).unwrap();
    let s = o1.hamle_yap(Renk::Beyaz, topla(4, 4)).unwrap();
    assert_eq!(
        s,
        HamleSonucu {
            sira_gecti: false,
            kirilan: false,
            oyun_bitti: Some(Bitis {
                kazanan: Renk::Beyaz,
                puan: 1,
                tur: BitisTuru::Normal,
            }),
        }
    );
    assert!(o1.bitti_mi());
    assert!(o1.kalan_zarlar().is_empty());
    assert_eq!(o1.zar(), None);
    assert_eq!(o1.zar_ver(Zar(1, 2)), Err(TavlaHata::OyunBitti));
    assert_eq!(
        o1.hamle_yap(Renk::Beyaz, topla(4, 2)),
        Err(TavlaHata::OyunBitti)
    );

    // 17b: Çift zar (6, 6) -> ilk 6 ile son pul toplanır, kalan 3 zar yanar.
    let mut o2 = Oyun::kurulumdan(t, Renk::Beyaz, Ayarlar::default()).unwrap();
    o2.zar_ver(Zar(6, 6)).unwrap();
    let s2 = o2.hamle_yap(Renk::Beyaz, topla(4, 6)).unwrap();
    assert!(s2.oyun_bitti.is_some());
    assert!(o2.kalan_zarlar().is_empty());
}

// ---------------------------------------------------------------------------
// 18. Maç puanı, hedef puan ve sonraki oyun başlatıcısı
// ---------------------------------------------------------------------------

#[test]
fn test_18_mac_puani_ve_hedef() {
    assert_eq!(
        Mac::yeni(4, Renk::Beyaz, Ayarlar::default()),
        Err(TavlaHata::GecersizHedefPuan(4))
    );
    assert_eq!(
        Mac::yeni(1, Renk::Beyaz, Ayarlar::default()),
        Err(TavlaHata::GecersizHedefPuan(1))
    );
    assert_eq!(Mac::varsayilan(Renk::Beyaz).hedef_puan(), VARSAYILAN_HEDEF_PUAN);

    // 3 puanlık maç: 1. oyunu Siyah marsla (2 puan) kazansın.
    let mut t1 = Tahta::bos();
    t1.toplanan[Renk::Siyah.indeks()] = 14;
    t1.pul_koy(Renk::Siyah, 2, 1).unwrap();
    t1.pul_koy(Renk::Beyaz, 10, 15).unwrap(); // Beyaz 0 toplamış -> Mars

    let oyun1 = Oyun::kurulumdan(t1, Renk::Siyah, Ayarlar::default()).unwrap();
    let mut mac = Mac::kurulumdan(3, oyun1).unwrap();

    // Oyun devam ederken yeni oyun açılamaz
    assert_eq!(mac.yeni_oyun(), Err(TavlaHata::OyunDevamEdiyor));

    mac.zar_ver(Zar(2, 1)).unwrap();
    let s1 = mac.hamle_yap(Renk::Siyah, topla(2, 2)).unwrap();
    assert_eq!(
        s1.oyun_bitti,
        Some(Bitis {
            kazanan: Renk::Siyah,
            puan: 2,
            tur: BitisTuru::Mars,
        })
    );
    assert_eq!(mac.puan(), [0, 2]);
    assert!(!mac.bitti_mi());
    assert_eq!(mac.kazanan(), None);

    // Sonraki oyunu önceki kazanan (Siyah) başlatmalı
    mac.yeni_oyun().unwrap();
    assert_eq!(mac.oyun_no(), 2);
    assert_eq!(mac.oyun().sira(), Renk::Siyah);
    assert_eq!(mac.oyun().tahta().pip(Renk::Beyaz), 167);
    assert_eq!(mac.oyun().tahta().pip(Renk::Siyah), 167);

    // 2. oyunu da hızlıca test etmek için Siyah'ın normal kazanacağı son durum kuralım:
    let mut t2 = Tahta::bos();
    t2.toplanan[Renk::Siyah.indeks()] = 14;
    t2.pul_koy(Renk::Siyah, 1, 1).unwrap();
    t2.toplanan[Renk::Beyaz.indeks()] = 1;
    t2.pul_koy(Renk::Beyaz, 1, 14).unwrap();

    // Önce 2. oyuna direkt devam edip sonra yeni bir maçta 3 puana ulaşmayı doğrulayalım
    let oyun2 = Oyun::kurulumdan(t2, Renk::Siyah, Ayarlar::default()).unwrap();
    let mut mac2 = Mac::kurulumdan(3, oyun2).unwrap();
    mac2.zar_ver(Zar(1, 2)).unwrap();
    mac2.hamle_yap(Renk::Siyah, topla(1, 1)).unwrap();
    assert_eq!(mac2.puan(), [0, 1]);

    // 2. oyunda Siyah 2 puan (Mars) alarak 3 puana ulaşır ve maçı kazanır!
    mac2.yeni_oyun_kurulumdan(t1).unwrap();
    assert_eq!(mac2.oyun().sira(), Renk::Siyah);
    mac2.zar_ver(Zar(2, 1)).unwrap();
    mac2.hamle_yap(Renk::Siyah, topla(2, 2)).unwrap();
    assert_eq!(mac2.puan(), [0, 3]);
    assert!(mac2.bitti_mi());
    assert_eq!(mac2.kazanan(), Some(Renk::Siyah));
    assert_eq!(mac2.yeni_oyun(), Err(TavlaHata::MacBitti));
    assert_eq!(mac2.zar_ver(Zar(1, 1)), Err(TavlaHata::MacBitti));
}

// ---------------------------------------------------------------------------
// 19. otomatik_oyna her zaman yasal + Gorunum serde
// ---------------------------------------------------------------------------

#[test]
fn test_19_otomatik_oyna_ve_gorunum() {
    assert_serde::<Gorunum>();

    let mut mac = Mac::varsayilan(Renk::Beyaz);
    assert_eq!(mac.otomatik_oyna(), Err(TavlaHata::ZarYok));

    mac.zar_ver(Zar(6, 1)).unwrap();
    let g = gorunum(&mac);
    assert_eq!(g.sira, Renk::Beyaz);
    assert_eq!(g.zarlar, Some(Zar(6, 1)));
    assert_eq!(g.kalan_zarlar, vec![6, 1]);
    assert_eq!(g.mac_puani, [0, 0]);
    assert_eq!(g.hedef_puan, Some(5));
    assert_eq!(g.bitis, None);

    // Kısmen oynanmış turda otomatik_oyna kalan zarı tamamlar
    let ilk_dizi = mac.oyun().yasal_diziler()[0].clone();
    assert_eq!(ilk_dizi.len(), 2);
    mac.hamle_yap(Renk::Beyaz, ilk_dizi[0]).unwrap();
    assert_eq!(mac.oyun().kalan_zarlar().len(), 1);

    let kalan_hamleler = mac.otomatik_oyna().unwrap();
    assert_eq!(kalan_hamleler.len(), 1);
    assert!(kalan_hamleler[0].1.sira_gecti);
    assert_eq!(mac.oyun().sira(), Renk::Siyah);
    pul_butunlugu_dogrula(mac.oyun().tahta());

    // Tam turda otomatik_oyna ilk maksimal diziyi oynar
    mac.zar_ver(Zar(4, 4)).unwrap();
    let beklenen = mac.oyun().yasal_diziler()[0].clone();
    let oynanan = mac.otomatik_oyna().unwrap();
    let oynanan_hamleler: Vec<Hamle> = oynanan.iter().map(|(hm, _)| *hm).collect();
    assert_eq!(oynanan_hamleler, beklenen);
    assert_eq!(mac.oyun().sira(), Renk::Beyaz);
    pul_butunlugu_dogrula(mac.oyun().tahta());
}

// ---------------------------------------------------------------------------
// 20. ChaCha tohumlu rastgele simülasyon: 500 oyun
// ---------------------------------------------------------------------------

#[test]
fn test_20_chacha_500_oyun_simulasyonu() {
    let mut rng = ChaCha8Rng::seed_from_u64(0x5441_564C_4100_0500);
    let mut beyaz_galibiyet = 0usize;
    let mut siyah_galibiyet = 0usize;

    for oyun_idx in 0..500usize {
        let katmerli = oyun_idx % 2 == 0;
        let (mut oyun, _, _) = Oyun::acilisla(
            &mut rng,
            Ayarlar {
                katmerli_mars: katmerli,
            },
        );

        let mut tur_sayisi = 0usize;
        while !oyun.bitti_mi() {
            tur_sayisi += 1;
            assert!(
                tur_sayisi <= 5000,
                "oyun {} 5000 turda bitmedi (sonsuz döngü riski)",
                oyun_idx
            );

            let sira = oyun.sira();
            let zar_sonucu = oyun
                .oyuncu_zar_at(sira, &mut rng)
                .expect("zar atışı başarılı olmalı");

            if zar_sonucu.gele {
                pul_butunlugu_dogrula(oyun.tahta());
                continue;
            }

            if oyun_idx < 25 {
                // İlk 25 oyunda tüm yasal dizilerden rastgele tam dizi seç
                let diziler = oyun.yasal_diziler();
                assert!(!diziler.is_empty(), "gele değilse yasal dizi olmalı");
                let secilen = &diziler[rng.gen_range(0..diziler.len())];
                for &hm in secilen {
                    oyun.hamle_yap(sira, hm)
                        .expect("yasal dizideki hamle geçerli olmalı");
                    pul_butunlugu_dogrula(oyun.tahta());
                }
            } else if oyun_idx < 75 {
                // 50 oyunda otomatik_oyna ile oyna
                let oynanan = oyun
                    .otomatik_oyna()
                    .expect("otomatik_oyna her zaman yasal olmalı");
                assert!(!oynanan.is_empty());
                pul_butunlugu_dogrula(oyun.tahta());
            } else {
                // Kalan 425 oyunda adım adım rastgele yasal hamle seç
                while oyun.zar().is_some() && !oyun.bitti_mi() {
                    let adaylar = oyun.yasal_ilk_hamleler();
                    assert!(!adaylar.is_empty(), "kalan zar varken yasal hamle olmalı");
                    let hm = adaylar[rng.gen_range(0..adaylar.len())];
                    oyun.hamle_yap(sira, hm)
                        .expect("yasal ilk hamle geçerli olmalı");
                    pul_butunlugu_dogrula(oyun.tahta());
                }
            }
        }

        let bitis = oyun.bitis().expect("oyun bitiş bilgisi olmalı");
        assert!(matches!(bitis.puan, 1..=3));
        if !katmerli {
            assert_ne!(bitis.tur, BitisTuru::KatmerliMars);
            assert!(bitis.puan <= 2);
        }
        match bitis.kazanan {
            Renk::Beyaz => beyaz_galibiyet += 1,
            Renk::Siyah => siyah_galibiyet += 1,
        }
    }

    assert_eq!(beyaz_galibiyet + siyah_galibiyet, 500);
    assert!(beyaz_galibiyet > 150 && siyah_galibiyet > 150);
}
