use blackjack_kural::{
    el_degeri, Asama, Ayakkabi, Ayarlar, BjHata, ElDurumu, ElSonucTuru, Gorunum, Hamle, Kart,
    Masa, Renk, Rutbe, Sira, DESTE_KART_SAYISI, KOLTUK_SAYISI,
};
use rand::{Rng, SeedableRng};
use rand_chacha::ChaCha8Rng;

fn k(rutbe: Rutbe) -> Kart {
    Kart::yeni(Renk::Maca, rutbe)
}

fn kr(renk: Renk, rutbe: Rutbe) -> Kart {
    Kart::yeni(renk, rutbe)
}

fn rng_sabit(tohum: u64) -> ChaCha8Rng {
    ChaCha8Rng::seed_from_u64(tohum)
}

fn masa_kartlarla(ayarlar: Ayarlar, kartlar: Vec<Kart>) -> Masa {
    let ayakkabi = Ayakkabi::kartlarla(kartlar, ayarlar.deste);
    Masa::yeni_ayakkabiyla(ayarlar, ayakkabi)
}

fn assert_serde<T: serde::Serialize + serde::de::DeserializeOwned>() {}

#[test]
fn kart_degerleri_ve_coklu_as_soft_hard_gecisi() {
    assert_eq!(k(Rutbe::As).deger(), 11);
    assert_eq!(k(Rutbe::Iki).deger(), 2);
    assert_eq!(k(Rutbe::Dokuz).deger(), 9);
    assert_eq!(k(Rutbe::On).deger(), 10);
    assert_eq!(k(Rutbe::Vale).deger(), 10);
    assert_eq!(k(Rutbe::Kiz).deger(), 10);
    assert_eq!(k(Rutbe::Papaz).deger(), 10);

    // İki As: yumuşak 12 (11 + 1)
    let d = el_degeri(&[k(Rutbe::As), k(Rutbe::As)], false);
    assert_eq!(d.toplam, 12);
    assert!(d.yumusak);
    assert!(!d.blackjack);
    assert!(!d.patladi);

    // Üç As: yumuşak 13 (11 + 1 + 1)
    let d = el_degeri(&[k(Rutbe::As), k(Rutbe::As), k(Rutbe::As)], false);
    assert_eq!(d.toplam, 13);
    assert!(d.yumusak);
    assert!(!d.patladi);

    // A + 5 (yumuşak 16) + 10 -> sert 16
    let d = el_degeri(&[k(Rutbe::As), k(Rutbe::Bes), k(Rutbe::On)], false);
    assert_eq!(d.toplam, 16);
    assert!(!d.yumusak);
    assert!(!d.patladi);

    // A + A + 10 -> sert 12 (her iki As da 1 sayılır)
    let d = el_degeri(&[k(Rutbe::As), k(Rutbe::As), k(Rutbe::On)], false);
    assert_eq!(d.toplam, 12);
    assert!(!d.yumusak);
    assert!(!d.patladi);

    // A + A + 9 -> yumuşak 21, ama 3 kart olduğundan blackjack değil
    let d = el_degeri(&[k(Rutbe::As), k(Rutbe::As), k(Rutbe::Dokuz)], false);
    assert_eq!(d.toplam, 21);
    assert!(d.yumusak);
    assert!(!d.blackjack);
    assert!(!d.patladi);

    // İlk iki kart A + K: bölünmemiş elde blackjack, bölünmüş elde düz 21
    let bj = el_degeri(&[k(Rutbe::As), k(Rutbe::Papaz)], false);
    assert_eq!(bj.toplam, 21);
    assert!(bj.yumusak);
    assert!(bj.blackjack);
    assert!(!bj.patladi);

    let bolunmus_21 = el_degeri(&[k(Rutbe::As), k(Rutbe::Papaz)], true);
    assert_eq!(bolunmus_21.toplam, 21);
    assert!(bolunmus_21.yumusak);
    assert!(!bolunmus_21.blackjack);
    assert!(!bolunmus_21.patladi);

    // Patlama
    let patlak = el_degeri(&[k(Rutbe::On), k(Rutbe::Kiz), k(Rutbe::Iki)], false);
    assert_eq!(patlak.toplam, 22);
    assert!(!patlak.yumusak);
    assert!(!patlak.blackjack);
    assert!(patlak.patladi);
}

#[test]
fn krupiye_s17_yumusak_17_durur_ve_h17_ceker() {
    let mut rng = rng_sabit(1);

    // S17 (varsayılan): Krupiye A + 6 (yumuşak 17) ile durur, 3. kartı çekmez.
    // Sıra: P0:10, D:A, P0:8, D:6, sonraki: 4 (çekilmemeli)
    let mut ayarlar = Ayarlar::default();
    ayarlar.sigorta = false;
    let mut masa = masa_kartlarla(
        ayarlar,
        vec![
            k(Rutbe::On),
            k(Rutbe::As),
            k(Rutbe::Sekiz),
            k(Rutbe::Alti),
            k(Rutbe::Dort),
        ],
    );
    masa.otur(0).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    assert_eq!(masa.dagit(&mut rng).unwrap(), Asama::OyuncuSirasi);
    masa.hamle(0, Hamle::Dur).unwrap();
    assert_eq!(masa.asama(), Asama::Krupiye);

    let ozet = masa.krupiye_oyna(&mut rng).unwrap();
    assert_eq!(ozet.krupiye_kartlari.len(), 2);
    assert_eq!(ozet.krupiye_deger.toplam, 17);
    assert!(ozet.krupiye_deger.yumusak);
    // Oyuncu 18 > Krupiye 17 -> kazanır
    assert_eq!(ozet.sonuclar[0].eller[0].sonuc, ElSonucTuru::Kazandi);
    assert_eq!(ozet.sonuclar[0].net_kazanc, 100);
    assert_eq!(masa.koltuk_fisi(0), Some(1100));

    // H17 (s17: false): Krupiye A + 6'da çeker -> 4 gelir -> 21 olur, oyuncu 18 kaybeder.
    let mut h17_ayarlar = ayarlar;
    h17_ayarlar.s17 = false;
    let mut masa_h17 = masa_kartlarla(
        h17_ayarlar,
        vec![
            k(Rutbe::On),
            k(Rutbe::As),
            k(Rutbe::Sekiz),
            k(Rutbe::Alti),
            k(Rutbe::Dort),
        ],
    );
    masa_h17.otur(0).unwrap();
    masa_h17.bahis_koy(0, 100).unwrap();
    masa_h17.dagit(&mut rng).unwrap();
    masa_h17.hamle(0, Hamle::Dur).unwrap();

    let ozet_h17 = masa_h17.krupiye_oyna(&mut rng).unwrap();
    assert_eq!(ozet_h17.krupiye_kartlari.len(), 3);
    assert_eq!(ozet_h17.krupiye_deger.toplam, 21);
    assert_eq!(ozet_h17.sonuclar[0].eller[0].sonuc, ElSonucTuru::Kaybetti);
    assert_eq!(ozet_h17.sonuclar[0].net_kazanc, -100);
}

#[test]
fn bolunmus_aslar_tek_kart_otomatik_dur_ve_21_blackjack_degil() {
    let mut rng = rng_sabit(2);
    // P0: A, D: 9, P0: A, D: 8, bölme el0: 10 (21 ama BJ değil!), bölme el1: 7 (18)
    let mut masa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            kr(Renk::Maca, Rutbe::As),
            k(Rutbe::Dokuz),
            kr(Renk::Kupa, Rutbe::As),
            k(Rutbe::Sekiz),
            k(Rutbe::On),
            k(Rutbe::Yedi),
        ],
    );
    masa.otur(0).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    assert_eq!(masa.dagit(&mut rng).unwrap(), Asama::OyuncuSirasi);

    let sonuc = masa.hamle(0, Hamle::Bol).unwrap();
    // Bölünmüş asların ikisi de tek kart alıp otomatik durur -> doğrudan Krupiye aşaması.
    assert_eq!(sonuc.asama, Asama::Krupiye);
    assert_eq!(sonuc.sonraki_sira, None);
    assert_eq!(sonuc.el_degeri.toplam, 21);
    assert!(!sonuc.el_degeri.blackjack);
    assert_eq!(sonuc.el_durumu, ElDurumu::Durdu);

    // Ek hamle yapılamaz (artık Krupiye aşaması).
    assert!(matches!(
        masa.hamle(0, Hamle::KartCek),
        Err(BjHata::YanlisAsama {
            beklenen: Asama::OyuncuSirasi,
            mevcut: Asama::Krupiye
        })
    ));

    let ozet = masa.krupiye_oyna(&mut rng).unwrap();
    assert_eq!(ozet.krupiye_deger.toplam, 17);
    let ks = &ozet.sonuclar[0];
    assert_eq!(ks.eller.len(), 2);

    // El 0: A + 10 = 21 (bölünmüş -> blackjack değil -> 1:1 öder, 3:2 değil!)
    assert_eq!(ks.eller[0].deger.toplam, 21);
    assert!(!ks.eller[0].deger.blackjack);
    assert_eq!(ks.eller[0].sonuc, ElSonucTuru::Kazandi);
    assert_eq!(ks.eller[0].odeme, 200);
    assert_eq!(ks.eller[0].net_kazanc, 100);

    // El 1: A + 7 = 18 > 17 -> 1:1 öder
    assert_eq!(ks.eller[1].deger.toplam, 18);
    assert_eq!(ks.eller[1].sonuc, ElSonucTuru::Kazandi);
    assert_eq!(ks.eller[1].odeme, 200);

    assert_eq!(ks.toplam_bahis, 200);
    assert_eq!(ks.toplam_odeme, 400);
    assert_eq!(ks.net_kazanc, 200);
    assert_eq!(masa.koltuk_fisi(0), Some(1200));
}

#[test]
fn krupiye_blackjack_ve_oyuncu_blackjack_berabere() {
    let mut rng = rng_sabit(3);
    // P0: A, D: K, P0: Q, D: A -> ikisi de BJ, D açık kartı K olduğundan sigorta yok, peek hemen bitirir.
    let mut masa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::As),
            k(Rutbe::Papaz),
            k(Rutbe::Kiz),
            k(Rutbe::As),
        ],
    );
    masa.otur(0).unwrap();
    masa.bahis_koy(0, 100).unwrap();

    let asama = masa.dagit(&mut rng).unwrap();
    assert_eq!(asama, Asama::Bahis);
    assert_eq!(masa.koltuk_fisi(0), Some(1000));

    let ozet = masa.son_el_sonuclari().unwrap();
    assert!(ozet.krupiye_deger.blackjack);
    assert_eq!(ozet.sonuclar[0].eller[0].sonuc, ElSonucTuru::Berabere);
    assert_eq!(ozet.sonuclar[0].eller[0].odeme, 100);
    assert_eq!(ozet.sonuclar[0].net_kazanc, 0);
}

#[test]
fn krupiye_blackjack_ve_sigorta_2_1_oder() {
    let mut rng = rng_sabit(4);
    // 2 koltuk:
    // Koltuk 0: bahis 100, sigorta alır (50), el 18 (kaybeder) -> ana -100, sigorta +100 -> net 0
    // Koltuk 1: bahis 25, sigorta alır (25/2 = 12 aşağı yuvarlama), el BJ -> ana berabere (0), sigorta +24 -> net +24
    // Dağıtım sırası: P0:10, P1:A, D:A, P0:8, P1:K, D:Q
    let mut masa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::On),
            k(Rutbe::As),
            k(Rutbe::As),
            k(Rutbe::Sekiz),
            k(Rutbe::Papaz),
            k(Rutbe::Kiz),
        ],
    );
    masa.otur(0).unwrap();
    masa.otur(1).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    masa.bahis_koy(1, 25).unwrap();

    assert_eq!(masa.dagit(&mut rng).unwrap(), Asama::Sigorta);
    assert_eq!(
        masa.sira(),
        Some(Sira {
            koltuk: 0,
            el_indeksi: 0
        })
    );

    // Sigorta aşamasında kapalı kart gizli olmalı.
    let g_sigorta = masa.gorunum(Some(0));
    assert!(g_sigorta.krupiye.kapali_kart.is_none());
    assert!(g_sigorta.krupiye.kapali_kart_var);

    assert_eq!(masa.sigorta(0, true).unwrap(), Asama::Sigorta);
    // Aynı oyuncu tekrar sigorta kararı veremez.
    assert_eq!(
        masa.sigorta(0, false),
        Err(BjHata::SigortaZatenKararVerildi(0))
    );

    // Son oyuncu karar verince peek çalışır ve krupiye BJ olduğundan el hemen biter.
    assert_eq!(masa.sigorta(1, true).unwrap(), Asama::Bahis);

    let ozet = masa.son_el_sonuclari().unwrap();
    assert!(ozet.krupiye_deger.blackjack);

    let s0 = &ozet.sonuclar[0];
    assert_eq!(s0.koltuk, 0);
    assert_eq!(s0.sigorta_bahsi, 50);
    assert_eq!(s0.sigorta_odeme, 150);
    assert_eq!(s0.eller[0].sonuc, ElSonucTuru::Kaybetti);
    assert_eq!(s0.net_kazanc, 0);
    assert_eq!(masa.koltuk_fisi(0), Some(1000));

    let s1 = &ozet.sonuclar[1];
    assert_eq!(s1.koltuk, 1);
    assert_eq!(s1.sigorta_bahsi, 12);
    assert_eq!(s1.sigorta_odeme, 36);
    assert_eq!(s1.eller[0].sonuc, ElSonucTuru::Berabere);
    assert_eq!(s1.net_kazanc, 24);
    assert_eq!(masa.koltuk_fisi(1), Some(1024));
}

#[test]
fn sigorta_kaybeder_krupiye_blackjack_degilse() {
    let mut rng = rng_sabit(40);
    // P0: 10, D: A, P0: 9 (19), D: 7 (18, BJ değil)
    let mut masa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::On),
            k(Rutbe::As),
            k(Rutbe::Dokuz),
            k(Rutbe::Yedi),
        ],
    );
    masa.otur(0).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    assert_eq!(masa.dagit(&mut rng).unwrap(), Asama::Sigorta);
    assert_eq!(masa.sigorta(0, true).unwrap(), Asama::OyuncuSirasi);

    masa.hamle(0, Hamle::Dur).unwrap();
    let ozet = masa.krupiye_oyna(&mut rng).unwrap();
    let s0 = &ozet.sonuclar[0];
    assert_eq!(s0.sigorta_bahsi, 50);
    assert_eq!(s0.sigorta_odeme, 0);
    assert_eq!(s0.eller[0].sonuc, ElSonucTuru::Kazandi);
    // Ana el +100, sigorta -50 => net +50
    assert_eq!(s0.net_kazanc, 50);
    assert_eq!(masa.koltuk_fisi(0), Some(1050));
}

#[test]
fn ikiye_katla_sonrasi_tek_kart_otomatik_dur_ve_iki_kat_odeme() {
    let mut rng = rng_sabit(5);
    // P0: 6, D: 10, P0: 5 (11), D: 7 (17), ikiye katla kartı: 9 -> 20
    let mut masa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::Alti),
            k(Rutbe::On),
            k(Rutbe::Bes),
            k(Rutbe::Yedi),
            k(Rutbe::Dokuz),
        ],
    );
    masa.otur(0).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    assert_eq!(masa.dagit(&mut rng).unwrap(), Asama::OyuncuSirasi);

    let h = masa.hamle(0, Hamle::IkiyeKatla).unwrap();
    assert_eq!(h.cekilen_kartlar, vec![k(Rutbe::Dokuz)]);
    assert_eq!(h.el_degeri.toplam, 20);
    assert_eq!(h.el_durumu, ElDurumu::Durdu);
    assert_eq!(h.asama, Asama::Krupiye);
    assert_eq!(masa.koltuk_fisi(0), Some(800));

    let ozet = masa.krupiye_oyna(&mut rng).unwrap();
    assert_eq!(ozet.sonuclar[0].eller[0].bahis, 200);
    assert!(ozet.sonuclar[0].eller[0].ikiye_katlandi);
    assert_eq!(ozet.sonuclar[0].eller[0].odeme, 400);
    assert_eq!(ozet.sonuclar[0].net_kazanc, 200);
    assert_eq!(masa.koltuk_fisi(0), Some(1200));

    // 3 kartlı elde ikiye katlama reddedilir.
    let mut masa2 = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::Uc),
            k(Rutbe::Dokuz),
            k(Rutbe::Dort),
            k(Rutbe::Sekiz),
            k(Rutbe::Iki),
        ],
    );
    masa2.otur(0).unwrap();
    masa2.bahis_koy(0, 50).unwrap();
    masa2.dagit(&mut rng).unwrap();
    masa2.hamle(0, Hamle::KartCek).unwrap();
    assert_eq!(
        masa2.hamle(0, Hamle::IkiyeKatla),
        Err(BjHata::IkiyeKatlamaYok)
    );
}

#[test]
fn das_bolunmus_elde_ikiye_katla_serbest_ve_kapali_reddi() {
    let mut rng = rng_sabit(6);
    // P0: 8, D: 9, P0: 8, D: 8, bölme el0: 3 (11), bölme el1: 2 (10), el0 double: 10 (21), el1 double: 9 (19)
    let kartlar = vec![
        kr(Renk::Maca, Rutbe::Sekiz),
        k(Rutbe::Dokuz),
        kr(Renk::Kupa, Rutbe::Sekiz),
        k(Rutbe::Sekiz),
        k(Rutbe::Uc),
        k(Rutbe::Iki),
        k(Rutbe::On),
        k(Rutbe::Dokuz),
    ];

    // DAS açık (varsayılan)
    let mut masa = masa_kartlarla(Ayarlar::default(), kartlar.clone());
    masa.otur(0).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    masa.dagit(&mut rng).unwrap();

    let bol = masa.hamle(0, Hamle::Bol).unwrap();
    assert_eq!(bol.asama, Asama::OyuncuSirasi);
    assert_eq!(
        bol.sonraki_sira,
        Some(Sira {
            koltuk: 0,
            el_indeksi: 0
        })
    );

    let d0 = masa.hamle(0, Hamle::IkiyeKatla).unwrap();
    assert_eq!(d0.el_degeri.toplam, 21);
    assert_eq!(
        d0.sonraki_sira,
        Some(Sira {
            koltuk: 0,
            el_indeksi: 1
        })
    );

    let d1 = masa.hamle(0, Hamle::IkiyeKatla).unwrap();
    assert_eq!(d1.el_degeri.toplam, 19);
    assert_eq!(d1.asama, Asama::Krupiye);

    let ozet = masa.krupiye_oyna(&mut rng).unwrap();
    assert_eq!(ozet.sonuclar[0].toplam_bahis, 400);
    assert_eq!(ozet.sonuclar[0].toplam_odeme, 800);
    assert_eq!(ozet.sonuclar[0].net_kazanc, 400);
    assert_eq!(masa.koltuk_fisi(0), Some(1400));

    // DAS kapalı iken bölünmüş elde ikiye katlama reddedilir.
    let mut das_kapali = Ayarlar::default();
    das_kapali.das = false;
    let mut masa2 = masa_kartlarla(das_kapali, kartlar);
    masa2.otur(0).unwrap();
    masa2.bahis_koy(0, 100).unwrap();
    masa2.dagit(&mut rng).unwrap();
    masa2.hamle(0, Hamle::Bol).unwrap();
    assert_eq!(
        masa2.hamle(0, Hamle::IkiyeKatla),
        Err(BjHata::IkiyeKatlamaYok)
    );
}

#[test]
fn ikinci_bolme_reddi_ve_farkli_rutbe_onlar_bolunemez() {
    let mut rng = rng_sabit(7);

    // Farklı rütbeli 10'lar (K + Q) bölünemez.
    let mut masa_kq = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::Papaz),
            k(Rutbe::Yedi),
            k(Rutbe::Kiz),
            k(Rutbe::On),
        ],
    );
    masa_kq.otur(0).unwrap();
    masa_kq.bahis_koy(0, 100).unwrap();
    masa_kq.dagit(&mut rng).unwrap();
    assert_eq!(masa_kq.hamle(0, Hamle::Bol), Err(BjHata::BolmeYok));
    assert!(!masa_kq.izinli_hamleler(0).contains(&Hamle::Bol));

    // Aynı rütbeli K + K bölünür, yeni el tekrar K + K gelse bile 2. bölme reddedilir.
    let mut masa_kk = masa_kartlarla(
        Ayarlar::default(),
        vec![
            kr(Renk::Maca, Rutbe::Papaz),
            k(Rutbe::Yedi),
            kr(Renk::Kupa, Rutbe::Papaz),
            k(Rutbe::On),
            kr(Renk::Karo, Rutbe::Papaz),
            kr(Renk::Sinek, Rutbe::Papaz),
        ],
    );
    masa_kk.otur(0).unwrap();
    masa_kk.bahis_koy(0, 100).unwrap();
    masa_kk.dagit(&mut rng).unwrap();
    assert!(masa_kk.izinli_hamleler(0).contains(&Hamle::Bol));
    masa_kk.hamle(0, Hamle::Bol).unwrap();

    // Artık 2 el var (bolme_sayisi = 1 sınırı doldu) -> tekrar bölme reddi.
    assert_eq!(masa_kk.hamle(0, Hamle::Bol), Err(BjHata::BolmeYok));
    assert!(!masa_kk.izinli_hamleler(0).contains(&Hamle::Bol));
}

#[test]
fn tum_oyuncular_patlarsa_veya_hepsi_blackjack_ise_krupiye_cekmez() {
    let mut rng = rng_sabit(8);

    // Senaryo 1: Tüm oyuncular patlarsa krupiye 12'de olsa bile kart çekmez.
    // P0: 10, D: 6, P0: 5, D: 6 (krupiye 12), P0 çekiş: 10 -> 25 patlar. Sıradaki 5 çekilmemeli!
    let mut masa_patlak = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::On),
            k(Rutbe::Alti),
            k(Rutbe::Bes),
            k(Rutbe::Alti),
            k(Rutbe::On),
            k(Rutbe::Bes),
        ],
    );
    masa_patlak.otur(0).unwrap();
    masa_patlak.bahis_koy(0, 100).unwrap();
    masa_patlak.dagit(&mut rng).unwrap();
    let h = masa_patlak.hamle(0, Hamle::KartCek).unwrap();
    assert_eq!(h.el_durumu, ElDurumu::Patladi);
    assert_eq!(h.asama, Asama::Krupiye);

    let kalan_once = masa_patlak.kalan_kart_sayisi();
    let ozet = masa_patlak.krupiye_oyna(&mut rng).unwrap();
    assert_eq!(masa_patlak.kalan_kart_sayisi(), kalan_once);
    assert_eq!(ozet.krupiye_kartlari.len(), 2);
    assert_eq!(ozet.sonuclar[0].eller[0].sonuc, ElSonucTuru::Patladi);
    assert_eq!(ozet.sonuclar[0].net_kazanc, -100);

    // Senaryo 2: Tüm oyuncular blackjack ise krupiye 12'de olsa bile kart çekmez.
    // P0: A, D: 5, P0: K, D: 7 (krupiye 12), sıradaki 9 çekilmemeli!
    let mut masa_bj = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::As),
            k(Rutbe::Bes),
            k(Rutbe::Papaz),
            k(Rutbe::Yedi),
            k(Rutbe::Dokuz),
        ],
    );
    masa_bj.otur(0).unwrap();
    masa_bj.bahis_koy(0, 100).unwrap();
    assert_eq!(masa_bj.dagit(&mut rng).unwrap(), Asama::Krupiye);

    let kalan_once_bj = masa_bj.kalan_kart_sayisi();
    let ozet_bj = masa_bj.krupiye_oyna(&mut rng).unwrap();
    assert_eq!(masa_bj.kalan_kart_sayisi(), kalan_once_bj);
    assert_eq!(ozet_bj.krupiye_kartlari.len(), 2);
    assert_eq!(ozet_bj.sonuclar[0].eller[0].sonuc, ElSonucTuru::Blackjack);
    assert_eq!(ozet_bj.sonuclar[0].net_kazanc, 150);
    assert_eq!(masa_bj.koltuk_fisi(0), Some(1150));
}

#[test]
fn krupiye_patlarsa_patlamayanlar_kazanir_patlayan_kaybeder() {
    let mut rng = rng_sabit(9);
    // 2 koltuk:
    // P0: 7 + 5 = 12 (durur)
    // P1: 10 + 6 = 16 -> çekiş 10 -> 26 (patlar)
    // D: 10 + 6 = 16 -> çekiş 9 -> 25 (patlar)
    // Sıra: P0:7, P1:10, D:10, P0:5, P1:6, D:6, P1_hit:10, D_hit:9
    let mut masa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::Yedi),
            k(Rutbe::On),
            k(Rutbe::On),
            k(Rutbe::Bes),
            k(Rutbe::Alti),
            k(Rutbe::Alti),
            k(Rutbe::On),
            k(Rutbe::Dokuz),
        ],
    );
    masa.otur(0).unwrap();
    masa.otur(1).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    masa.bahis_koy(1, 100).unwrap();
    masa.dagit(&mut rng).unwrap();

    masa.hamle(0, Hamle::Dur).unwrap();
    let h1 = masa.hamle(1, Hamle::KartCek).unwrap();
    assert_eq!(h1.el_durumu, ElDurumu::Patladi);
    assert_eq!(h1.asama, Asama::Krupiye);

    let ozet = masa.krupiye_oyna(&mut rng).unwrap();
    assert!(ozet.krupiye_deger.patladi);
    assert_eq!(ozet.sonuclar[0].eller[0].sonuc, ElSonucTuru::Kazandi);
    assert_eq!(ozet.sonuclar[0].net_kazanc, 100);
    assert_eq!(ozet.sonuclar[1].eller[0].sonuc, ElSonucTuru::Patladi);
    assert_eq!(ozet.sonuclar[1].net_kazanc, -100);
}

#[test]
fn zaman_asimi_dur_ve_sigorta_almaz() {
    let mut rng = rng_sabit(10);
    // P0: 10, D: A, P0: 8 (18), D: 7 (18)
    let mut masa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::On),
            k(Rutbe::As),
            k(Rutbe::Sekiz),
            k(Rutbe::Yedi),
        ],
    );
    masa.otur(0).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    assert_eq!(masa.dagit(&mut rng).unwrap(), Asama::Sigorta);

    // Sigorta aşamasında zaman aşımı -> sigorta almaz ve OyuncuSirasi'na geçer.
    assert_eq!(masa.zaman_asimi().unwrap(), Asama::OyuncuSirasi);
    let g = masa.gorunum(Some(0));
    assert_eq!(g.koltuklar[0].as_ref().unwrap().sigorta_bahsi, 0);
    assert_eq!(g.koltuklar[0].as_ref().unwrap().sigorta_karari, Some(false));

    // OyuncuSirasi aşamasında zaman aşımı -> Dur ve Krupiye'ye geçer.
    assert_eq!(masa.zaman_asimi().unwrap(), Asama::Krupiye);

    let ozet = masa.krupiye_oyna(&mut rng).unwrap();
    assert_eq!(ozet.sonuclar[0].eller[0].sonuc, ElSonucTuru::Berabere);
    assert_eq!(masa.koltuk_fisi(0), Some(1000));
}

#[test]
fn yetersiz_fis_ile_katlama_ve_bolme_reddi() {
    let mut rng = rng_sabit(11);
    let mut ayarlar = Ayarlar::default();
    ayarlar.baslangic_fis = 150;

    // P0: 8, D: 9, P0: 8, D: 8 -> bahis 100, kalan fiş 50 (< 100)
    let mut masa = masa_kartlarla(
        ayarlar,
        vec![
            k(Rutbe::Sekiz),
            k(Rutbe::Dokuz),
            k(Rutbe::Sekiz),
            k(Rutbe::Sekiz),
            k(Rutbe::Bes),
        ],
    );
    masa.otur(0).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    masa.dagit(&mut rng).unwrap();

    let kalan_once = masa.kalan_kart_sayisi();
    assert_eq!(
        masa.hamle(0, Hamle::IkiyeKatla),
        Err(BjHata::YetersizFis {
            mevcut: 50,
            gereken: 100
        })
    );
    assert_eq!(
        masa.hamle(0, Hamle::Bol),
        Err(BjHata::YetersizFis {
            mevcut: 50,
            gereken: 100
        })
    );
    // Hata durumunda kart çekilmemiş ve fiş değişmemiş olmalı.
    assert_eq!(masa.kalan_kart_sayisi(), kalan_once);
    assert_eq!(masa.koltuk_fisi(0), Some(50));
    assert_eq!(masa.asama(), Asama::OyuncuSirasi);
}

#[test]
fn min_max_bahis_ve_bahissiz_dagitim_reddi() {
    let mut rng = rng_sabit(12);
    let mut masa = Masa::yeni(Ayarlar::default(), &mut rng);
    masa.otur(0).unwrap();

    // Bahis yokken dağıtım reddedilir.
    assert_eq!(masa.dagit(&mut rng), Err(BjHata::BahisYok));

    // Min altı (9 < 10)
    assert_eq!(
        masa.bahis_koy(0, 9),
        Err(BjHata::GecersizBahis {
            miktar: 9,
            min: 10,
            max: 500
        })
    );
    // Max üstü (501 > 500)
    assert_eq!(
        masa.bahis_koy(0, 501),
        Err(BjHata::GecersizBahis {
            miktar: 501,
            min: 10,
            max: 500
        })
    );
    // Geçerli sınırlar: 10 ve 500
    masa.bahis_koy(0, 10).unwrap();
    assert_eq!(masa.koltuk_fisi(0), Some(990));
    masa.bahis_koy(0, 500).unwrap();
    assert_eq!(masa.koltuk_fisi(0), Some(500));

    // Geçersiz koltuk / dolu koltuk / boş koltuk kontrolleri
    assert_eq!(masa.otur(KOLTUK_SAYISI), Err(BjHata::GecersizKoltuk(5)));
    assert_eq!(masa.otur(0), Err(BjHata::KoltukDolu(0)));
    assert_eq!(masa.kalk(1), Err(BjHata::KoltukBos(1)));
}

#[test]
fn blackjack_3_2_odeme_ve_asagi_yuvarlama() {
    let mut rng = rng_sabit(13);
    // Tek bahis 25 ile BJ: kazanç = 25 * 3 / 2 = 37 (kesir aşağı), toplam iade = 62
    let mut masa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::As),
            k(Rutbe::Yedi),
            k(Rutbe::On),
            k(Rutbe::Dokuz),
        ],
    );
    masa.otur(0).unwrap();
    masa.bahis_koy(0, 25).unwrap();
    assert_eq!(masa.dagit(&mut rng).unwrap(), Asama::Krupiye);

    let ozet = masa.krupiye_oyna(&mut rng).unwrap();
    assert_eq!(ozet.sonuclar[0].eller[0].sonuc, ElSonucTuru::Blackjack);
    assert_eq!(ozet.sonuclar[0].eller[0].odeme, 62);
    assert_eq!(ozet.sonuclar[0].net_kazanc, 37);
    assert_eq!(masa.koltuk_fisi(0), Some(1037));
}

#[test]
fn kesme_karti_sonrasi_yeniden_karistirma_ve_el_ortasi_bitme() {
    let mut rng = rng_sabit(14);
    let mut masa = Masa::yeni(Ayarlar::default(), &mut rng);
    assert_eq!(masa.kalan_kart_sayisi(), 6 * DESTE_KART_SAYISI);
    assert_eq!(masa.ayakkabi_karistirma_sayisi(), 1);

    for i in 0..KOLTUK_SAYISI {
        masa.otur(i).unwrap();
    }

    // %75 penetrasyon (234/312 kart) aşılana kadar eller oyna; el bitiminde otomatik 312'ye dönmeli.
    let mut yeniden_karistirildi = false;
    for _ in 0..100 {
        for i in 0..KOLTUK_SAYISI {
            if masa.koltuk_fisi(i).unwrap() < 10 {
                masa.yeniden_doldur(i).unwrap();
            }
            masa.bahis_koy(i, 10).unwrap();
        }
        let mut asama = masa.dagit(&mut rng).unwrap();
        while asama == Asama::Sigorta {
            asama = masa.zaman_asimi().unwrap();
        }
        while asama == Asama::OyuncuSirasi {
            asama = masa.zaman_asimi().unwrap();
        }
        if asama == Asama::Krupiye {
            masa.krupiye_oyna(&mut rng).unwrap();
        }
        if masa.ayakkabi_karistirma_sayisi() >= 2 {
            assert_eq!(masa.kalan_kart_sayisi(), 6 * DESTE_KART_SAYISI);
            yeniden_karistirildi = true;
            break;
        }
    }
    assert!(
        yeniden_karistirildi,
        "kesme kartı sonrası ayakkabı yeniden karıştırılmalıydı"
    );

    // El ortasında ayakkabı kartları biterse yeni ayakkabı ile paniksiz devam etmeli.
    let mut masa_kisa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::Iki),
            k(Rutbe::Dokuz),
            k(Rutbe::Uc),
            k(Rutbe::Sekiz),
        ],
    );
    masa_kisa.otur(0).unwrap();
    masa_kisa.bahis_koy(0, 10).unwrap();
    assert_eq!(masa_kisa.dagit(&mut rng).unwrap(), Asama::OyuncuSirasi);
    assert_eq!(masa_kisa.kalan_kart_sayisi(), 0);

    // Kart çekince yeni ayakkabı devreye girer ve 1 kart çekilir.
    let h = masa_kisa.hamle(0, Hamle::KartCek).unwrap();
    assert_eq!(h.cekilen_kartlar.len(), 1);
    assert_eq!(masa_kisa.kalan_kart_sayisi(), 6 * DESTE_KART_SAYISI - 1);
    assert_eq!(masa_kisa.ayakkabi_karistirma_sayisi(), 1);
}

#[test]
fn kapali_kart_gorunumde_gizli_ve_serde_uyumlu() {
    assert_serde::<Gorunum>();

    let mut rng = rng_sabit(15);
    // P0: 9, D: 7 (açık), P0: 8 (17), D: Papaz (kapalı)
    let mut masa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::Dokuz),
            k(Rutbe::Yedi),
            k(Rutbe::Sekiz),
            k(Rutbe::Papaz),
        ],
    );
    masa.otur(0).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    assert_eq!(masa.dagit(&mut rng).unwrap(), Asama::OyuncuSirasi);

    // OyuncuSirasi aşamasında hem oyuncu hem izleyici görünümünde kapalı kart None olmalı.
    for izleyen in [Some(0), Some(2), None] {
        let g = masa.gorunum(izleyen);
        assert_eq!(g.krupiye.acik_kart, Some(k(Rutbe::Yedi)));
        assert_eq!(g.krupiye.kapali_kart, None);
        assert!(g.krupiye.kapali_kart_var);
        assert_eq!(g.krupiye.gorunen_deger.toplam, 7);
    }

    // Oyuncu durunca Krupiye aşamasına geçilir ve kapalı kart açılır.
    masa.hamle(0, Hamle::Dur).unwrap();
    let g_krup = masa.gorunum(None);
    assert_eq!(g_krup.asama, Asama::Krupiye);
    assert_eq!(g_krup.krupiye.kapali_kart, Some(k(Rutbe::Papaz)));
    assert_eq!(g_krup.krupiye.gorunen_deger.toplam, 17);
}

#[test]
fn el_ortasinda_otur_aktif_elde_kalk_ve_yeniden_doldur() {
    let mut rng = rng_sabit(16);
    // Koltuk 0 bahis koyar; Koltuk 1 oturur ama bahis koymaz (bu eli oynamaz).
    // El ortasında Koltuk 2 oturur (sonraki elde girer).
    // Koltuk 0 el ortasında kalkar -> eli Dur sayılıp normal ödenir ve el bitince koltuk boşalır.
    // P0: 10, D: 9, P0: 10 (20), D: 8 (17)
    let mut masa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::On),
            k(Rutbe::Dokuz),
            k(Rutbe::On),
            k(Rutbe::Sekiz),
        ],
    );
    masa.otur(0).unwrap();
    masa.otur(1).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    assert_eq!(masa.dagit(&mut rng).unwrap(), Asama::OyuncuSirasi);

    // El ortasında koltuk 2 oturur -> bu elde eli yok.
    masa.otur(2).unwrap();
    let g = masa.gorunum(None);
    assert!(g.koltuklar[1].as_ref().unwrap().eller.is_empty());
    assert!(g.koltuklar[2].as_ref().unwrap().eller.is_empty());

    // Koltuk 0 aktif elde kalkar -> otomatik Dur ve Krupiye aşamasına geçer.
    masa.kalk(0).unwrap();
    assert_eq!(masa.asama(), Asama::Krupiye);
    assert!(!masa.koltuk_dolu_mu(0));

    let ozet = masa.krupiye_oyna(&mut rng).unwrap();
    assert_eq!(ozet.sonuclar.len(), 1);
    assert_eq!(ozet.sonuclar[0].koltuk, 0);
    assert_eq!(ozet.sonuclar[0].net_kazanc, 100);
    assert_eq!(ozet.sonuclar[0].son_fis, 1100);
    // El bitince koltuk 0 tamamen boşalmıştır, tekrar oturulabilir.
    masa.otur(0).unwrap();
    assert_eq!(masa.koltuk_fisi(0), Some(1000));

    // Yeniden doldur testi: fiş < min_bahis ve aktif bahis yokken çalışır.
    let mut ayar_az = Ayarlar::default();
    ayar_az.baslangic_fis = 10;
    let mut masa_dol = masa_kartlarla(
        ayar_az,
        vec![
            k(Rutbe::On),
            k(Rutbe::On),
            k(Rutbe::Bes),
            k(Rutbe::Dokuz),
        ],
    );
    masa_dol.otur(0).unwrap();
    // Fiş 10 >= min_bahis (10) -> reddedilir.
    assert_eq!(
        masa_dol.yeniden_doldur(0),
        Err(BjHata::YenidenDolumGereksiz)
    );
    masa_dol.bahis_koy(0, 10).unwrap();
    // Fiş 0 ama aktif bahis var -> reddedilir.
    assert_eq!(masa_dol.yeniden_doldur(0), Err(BjHata::AktifBahisVar));
    masa_dol.dagit(&mut rng).unwrap();
    // Aktif el devam ediyor -> reddedilir.
    assert_eq!(masa_dol.yeniden_doldur(0), Err(BjHata::AktifBahisVar));
    masa_dol.hamle(0, Hamle::Dur).unwrap();
    masa_dol.krupiye_oyna(&mut rng).unwrap();
    // Kaybetti, fiş 0, aktif bahis yok -> başlangıç fişine (10) dolar.
    assert_eq!(masa_dol.koltuk_fisi(0), Some(0));
    assert_eq!(masa_dol.yeniden_doldur(0).unwrap(), 10);
    assert_eq!(masa_dol.koltuk_fisi(0), Some(10));
}

#[test]
fn chacha_tohumlu_2000_el_simulasyon_ve_toplam_fis_korunumu() {
    let mut rng = rng_sabit(0xB1AC_4AC4_2026);
    let ayarlar = Ayarlar::default();
    let mut masa = Masa::yeni(ayarlar, &mut rng);

    let bahis_secenekleri: [u64; 6] = [10, 25, 50, 100, 250, 500];
    let mut toplam_el_sayisi = 0u64;
    let mut toplam_oyuncu_elleri = 0u64;

    for el_no in 0..2000 {
        assert_eq!(masa.asama(), Asama::Bahis);

        // Her elde 1..=5 oyuncu olacak şekilde rastgele otur/kalk.
        let hedef_oyuncu = rng.gen_range(1..=KOLTUK_SAYISI);
        for koltuk in 0..KOLTUK_SAYISI {
            let oturmali = koltuk < hedef_oyuncu;
            let dolu = masa.koltuk_dolu_mu(koltuk);
            if oturmali && !dolu {
                masa.otur(koltuk).unwrap();
            } else if !oturmali && dolu {
                masa.kalk(koltuk).unwrap();
            }
        }

        // Fişi min_bahis altına düşenleri yeniden doldur.
        for koltuk in 0..KOLTUK_SAYISI {
            if let Some(fis) = masa.koltuk_fisi(koltuk) {
                if fis < ayarlar.min_bahis {
                    let yeni_fis = masa.yeniden_doldur(koltuk).unwrap();
                    assert_eq!(yeni_fis, ayarlar.baslangic_fis);
                }
            }
        }

        // El öncesi fiş anlık görüntüsünü kaydet (korunum doğrulaması için).
        let mut el_oncesi_fis: [Option<u64>; KOLTUK_SAYISI] = [None; KOLTUK_SAYISI];
        let mut bahis_koyuldu = false;
        for koltuk in 0..KOLTUK_SAYISI {
            if let Some(fis) = masa.koltuk_fisi(koltuk) {
                el_oncesi_fis[koltuk] = Some(fis);
                // Bazen 2+ oyuncu varken bir oyuncu o eli pas geçsin.
                let pas_gec = hedef_oyuncu > 1 && koltuk == hedef_oyuncu - 1 && el_no % 17 == 0;
                if !pas_gec {
                    let idx = rng.gen_range(0..bahis_secenekleri.len());
                    let miktar = bahis_secenekleri[idx].min(fis).max(ayarlar.min_bahis);
                    masa.bahis_koy(koltuk, miktar).unwrap();
                    bahis_koyuldu = true;
                }
            }
        }
        assert!(bahis_koyuldu);

        let mut asama = masa.dagit(&mut rng).unwrap();

        // Sigorta aşaması
        while asama == Asama::Sigorta {
            let g = masa.gorunum(None);
            assert_eq!(
                g.krupiye.kapali_kart, None,
                "sigorta aşamasında kapalı kart gizli olmalı"
            );
            let sira = masa.sira().unwrap();
            let koltuk = sira.koltuk;
            if rng.gen_bool(0.15) {
                asama = masa.zaman_asimi().unwrap();
            } else {
                let al = rng.gen_bool(0.5);
                match masa.sigorta(koltuk, al) {
                    Ok(yeni) => asama = yeni,
                    Err(BjHata::YetersizFis { .. }) => {
                        asama = masa.sigorta(koltuk, false).unwrap();
                    }
                    Err(e) => panic!("beklenmeyen sigorta hatası: {:?}", e),
                }
            }
        }

        // Oyuncu sırası
        let mut adim = 0usize;
        while asama == Asama::OyuncuSirasi {
            adim += 1;
            assert!(adim < 200, "sonsuz döngü tespit edildi");

            let g = masa.gorunum(None);
            assert_eq!(
                g.krupiye.kapali_kart, None,
                "oyuncu sırasında kapalı kart gizli olmalı"
            );

            let sira = masa.sira().unwrap();
            let izinli = masa.izinli_hamleler(sira.koltuk);
            assert!(!izinli.is_empty());

            // Ara sıra zaman aşımı veya aktif elde kalkma senaryosunu da test et.
            if rng.gen_bool(0.05) {
                asama = masa.zaman_asimi().unwrap();
            } else if el_no % 101 == 0 && sira.koltuk == 0 && hedef_oyuncu > 1 {
                masa.kalk(sira.koltuk).unwrap();
                asama = masa.asama();
            } else {
                let secilen = izinli[rng.gen_range(0..izinli.len())];
                let sonuc = masa.hamle(sira.koltuk, secilen).unwrap();
                asama = sonuc.asama;
            }
        }

        // Krupiye aşaması
        if asama == Asama::Krupiye {
            let g_krup = masa.gorunum(None);
            assert!(
                g_krup.krupiye.kapali_kart.is_some(),
                "krupiye aşamasında kapalı kart açılmış olmalı"
            );
            masa.krupiye_oyna(&mut rng).unwrap();
        }

        assert_eq!(masa.asama(), Asama::Bahis);
        let ozet = masa.son_el_sonuclari().unwrap();
        assert!(!ozet.sonuclar.is_empty());

        // Toplam fiş korunumu doğrulaması:
        // Her katılan koltuk için: son_fis - el_oncesi_fis == toplam_odeme - toplam_bahis == net_kazanc.
        let mut masa_fis_degisimi: i64 = 0;
        let mut masa_net_odeme: i64 = 0;

        for ks in &ozet.sonuclar {
            let once = el_oncesi_fis[ks.koltuk].unwrap();
            let sonra = ks.son_fis;
            let degisim = (sonra as i64) - (once as i64);
            let hesaplanan_net = (ks.toplam_odeme as i64) - (ks.toplam_bahis as i64);

            assert_eq!(ks.net_kazanc, hesaplanan_net);
            assert_eq!(degisim, ks.net_kazanc);
            if let Some(guncel_fis) = masa.koltuk_fisi(ks.koltuk) {
                assert_eq!(guncel_fis, sonra);
            }

            // El bazlı tutarlılık
            let el_bahis_toplami: u64 = ks.eller.iter().map(|e| e.bahis).sum();
            let el_odeme_toplami: u64 = ks.eller.iter().map(|e| e.odeme).sum();
            assert_eq!(ks.toplam_bahis, el_bahis_toplami + ks.sigorta_bahsi);
            assert_eq!(ks.toplam_odeme, el_odeme_toplami + ks.sigorta_odeme);

            masa_fis_degisimi += degisim;
            masa_net_odeme += ks.net_kazanc;
            toplam_oyuncu_elleri += ks.eller.len() as u64;
        }

        // Pas geçen oyuncuların fişi hiç değişmemiş olmalı.
        for koltuk in 0..KOLTUK_SAYISI {
            let katildi = ozet.sonuclar.iter().any(|s| s.koltuk == koltuk);
            if !katildi {
                if let (Some(once), Some(sonra)) = (el_oncesi_fis[koltuk], masa.koltuk_fisi(koltuk))
                {
                    assert_eq!(once, sonra);
                }
            }
        }

        assert_eq!(masa_fis_degisimi, masa_net_odeme);
        toplam_el_sayisi += 1;
    }

    assert_eq!(toplam_el_sayisi, 2000);
    assert!(toplam_oyuncu_elleri >= 2000);
    assert!(
        masa.ayakkabi_karistirma_sayisi() > 10,
        "2000 elde ayakkabı defalarca yeniden karıştırılmış olmalı"
    );
}

#[test]
fn kalkacak_koltuga_otur_koltuk_bosaliyor_doner() {
    let mut rng = rng_sabit(21);
    // P0: 9, P1: 8, D: 7, P0: 9 (18), P1: 9 (17), D: 10 (17)
    let mut masa = masa_kartlarla(
        Ayarlar::default(),
        vec![
            k(Rutbe::Dokuz),
            k(Rutbe::Sekiz),
            k(Rutbe::Yedi),
            k(Rutbe::Dokuz),
            k(Rutbe::Dokuz),
            k(Rutbe::On),
        ],
    );
    masa.otur(0).unwrap();
    masa.otur(1).unwrap();
    masa.bahis_koy(0, 100).unwrap();
    masa.bahis_koy(1, 100).unwrap();
    assert_eq!(masa.dagit(&mut rng).unwrap(), Asama::OyuncuSirasi);

    // Koltuk 0 el ortasında kalkar; el sürerken koltuk boşalıyor hatası vermeli.
    masa.kalk(0).unwrap();
    assert_eq!(masa.asama(), Asama::OyuncuSirasi);
    let g = masa.gorunum(None);
    let k0 = g.koltuklar[0].as_ref().expect("ayrılan koltuk görünümde kalmalı");
    assert!(k0.ayrildi);
    assert_eq!(k0.eller.len(), 1);

    assert_eq!(masa.otur(0), Err(BjHata::KoltukBosaliyor(0)));
    assert_eq!(masa.otur_fisle(0, 500), Err(BjHata::KoltukBosaliyor(0)));

    // El bitince koltuk boşalır ve oturulabilir.
    masa.hamle(1, Hamle::Dur).unwrap();
    let ozet = masa.krupiye_oyna(&mut rng).unwrap();
    assert_eq!(ozet.sonuclar[0].koltuk, 0);
    assert_eq!(ozet.sonuclar[0].taban_bahis, 100);
    assert_eq!(ozet.sonuclar[0].son_fis, 1100);
    masa.otur(0).unwrap();
    assert_eq!(masa.koltuk_fisi(0), Some(1000));
}

#[test]
fn otur_fisle_verilen_fisle_oturtur_ve_otur_varsayilan_kalir() {
    let mut rng = rng_sabit(22);
    let mut masa = Masa::yeni(Ayarlar::default(), &mut rng);

    masa.otur(0).unwrap();
    assert_eq!(masa.koltuk_fisi(0), Some(1000));

    masa.otur_fisle(1, 350).unwrap();
    assert_eq!(masa.koltuk_fisi(1), Some(350));

    masa.otur_fisle(2, 0).unwrap();
    assert_eq!(masa.koltuk_fisi(2), Some(0));
    assert_eq!(masa.yeniden_doldur(2).unwrap(), 1000);
    assert_eq!(masa.koltuk_fisi(2), Some(1000));

    assert_eq!(masa.otur_fisle(1, 500), Err(BjHata::KoltukDolu(1)));
    assert_eq!(
        masa.otur_fisle(KOLTUK_SAYISI, 500),
        Err(BjHata::GecersizKoltuk(KOLTUK_SAYISI))
    );
}
