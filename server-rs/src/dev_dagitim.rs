//! Yalnız yerel geliştirme/test için "açılışa hazır" 101 Okey dağıtımı.
//!
//! Güvenlik kapısı: yalnız `KAHVEHANE_DEV_DAGITIM=acilis` **ve** web modu açık
//! **ve** Discord Activity modu kapalıyken etkinleşir. Prod'da asla çalışmaz.

use okey_kural::{
    okey_bul, sagdaki, tam_set, El, ElKurulum, FizikselTas, KuralHatasi, Oyun, OyunAyarlari, Renk,
    Tas, TasDegeri, TasId, OYUNCU_SAYISI,
};
use rand::seq::SliceRandom;
use rand::Rng;

pub const DEV_DAGITIM_ENV: &str = "KAHVEHANE_DEV_DAGITIM";
pub const DEV_DAGITIM_ACILIS: &str = "acilis";

/// Yalnız yerel web testinde (`web_mode == true`, `discord_etkin == false`)
/// ve `KAHVEHANE_DEV_DAGITIM=acilis` iken `true` döner.
pub fn etkin_mi(env_degeri: Option<&str>, web_mode: bool, discord_etkin: bool) -> bool {
    if !web_mode || discord_etkin {
        return false;
    }
    matches!(env_degeri.map(str::trim), Some(DEV_DAGITIM_ACILIS))
}

/// Ortam değişkeni ve sunucu moduna göre dev dağıtımının etkin olup olmadığını okur.
pub fn from_env(web_mode: bool, discord_etkin: bool) -> bool {
    let val = std::env::var(DEV_DAGITIM_ENV).ok();
    etkin_mi(val.as_deref(), web_mode, discord_etkin)
}

/// Yalnız yerel geliştirme için: web modundaki her (bot olmayan) oyuncuyu admin sayar.
pub const DEV_ADMIN_ENV: &str = "KAHVEHANE_DEV_ADMIN";

/// Yalnız `web_mode == true`, `discord_etkin == false` ve env tam `"1"` iken `true` döner.
pub fn dev_admin_etkin_mi(env_degeri: Option<&str>, web_mode: bool, discord_etkin: bool) -> bool {
    if !web_mode || discord_etkin {
        return false;
    }
    env_degeri == Some("1")
}

/// Ortam değişkeni ve sunucu moduna göre yerel dev admin kapısını okur.
pub fn dev_admin_from_env(web_mode: bool, discord_etkin: bool) -> bool {
    let val = std::env::var(DEV_ADMIN_ENV).ok();
    dev_admin_etkin_mi(val.as_deref(), web_mode, discord_etkin)
}

struct Havuz {
    taslar: Vec<FizikselTas>,
}

impl Havuz {
    fn yeni() -> Self {
        let taslar = tam_set()
            .into_iter()
            .map(|(id, tas)| FizikselTas { id, tas })
            .collect();
        Self { taslar }
    }

    fn al_gosterge<R: Rng + ?Sized>(
        &mut self,
        rng: &mut R,
    ) -> Result<(TasId, TasDegeri), KuralHatasi> {
        let normaller: Vec<usize> = self
            .taslar
            .iter()
            .enumerate()
            .filter_map(|(i, ft)| matches!(ft.tas, Tas::Normal { .. }).then_some(i))
            .collect();
        if normaller.is_empty() {
            return Err(KuralHatasi::GostergeSecilemedi);
        }
        let secilen_idx = normaller[rng.gen_range(0..normaller.len())];
        let ft = self.taslar.swap_remove(secilen_idx);
        match ft.tas {
            Tas::Normal { renk, sayi } => Ok((ft.id, TasDegeri { renk, sayi })),
            Tas::SahteOkey => Err(KuralHatasi::GostergeSecilemedi),
        }
    }

    fn al_normal(&mut self, renk: Renk, sayi: u8) -> Result<FizikselTas, KuralHatasi> {
        let pos = self
            .taslar
            .iter()
            .position(|ft| {
                matches!(ft.tas, Tas::Normal { renk: r, sayi: s } if r == renk && s == sayi)
            })
            .ok_or_else(|| {
                KuralHatasi::GecersizKurulum(format!(
                    "dev dağıtım havuzunda taş eksik: {:?} {}",
                    renk, sayi
                ))
            })?;
        Ok(self.taslar.swap_remove(pos))
    }
}

#[allow(dead_code)]
struct DevKurulumPlan {
    kurulum: ElKurulum,
    okey: TasDegeri,
    garanti_diziler: [Vec<Vec<FizikselTas>>; OYUNCU_SAYISI],
    cift_oyuncu: usize,
    garanti_ciftler: Vec<[FizikselTas; 2]>,
}

fn kurulum_planla<R: Rng + ?Sized>(
    rng: &mut R,
    dagitici: usize,
) -> Result<DevKurulumPlan, KuralHatasi> {
    if dagitici >= OYUNCU_SAYISI {
        return Err(KuralHatasi::GecersizOyuncu(dagitici));
    }

    let mut havuz = Havuz::yeni();
    let gosterge = havuz.al_gosterge(rng)?;
    let okey = okey_bul(gosterge.1)?;

    // Gösterge/okey rengi dışındaki 3 rengi karıştır: bu 3 renkte her sayıdan 2'şer adet
    // eksiksiz vardır ve hiçbiri okey değildir.
    let mut diger_renkler: Vec<Renk> = Renk::HEPSI
        .into_iter()
        .filter(|&r| r != gosterge.1.renk)
        .collect();
    diger_renkler.shuffle(rng);
    let [c0, c1, c2] = [diger_renkler[0], diger_renkler[1], diger_renkler[2]];

    let mut eller: [Vec<FizikselTas>; OYUNCU_SAYISI] = [
        Vec::with_capacity(22),
        Vec::with_capacity(22),
        Vec::with_capacity(22),
        Vec::with_capacity(22),
    ];
    let mut garanti_diziler: [Vec<Vec<FizikselTas>>; OYUNCU_SAYISI] =
        [Vec::new(), Vec::new(), Vec::new(), Vec::new()];

    {
        let mut dizi_ekle = |oyuncu: usize,
                             spec: &[(Renk, u8)],
                             havuz: &mut Havuz|
         -> Result<(), KuralHatasi> {
            let mut grup = Vec::with_capacity(spec.len());
            for &(r, s) in spec {
                let ft = havuz.al_normal(r, s)?;
                eller[oyuncu].push(ft);
                grup.push(ft);
            }
            garanti_diziler[oyuncu].push(grup);
            Ok(())
        };

        // Oyuncu 0: 3 dizi (30 + 33 + 39 = 102)
        dizi_ekle(0, &[(c0, 9), (c0, 10), (c0, 11)], &mut havuz)?;
        dizi_ekle(0, &[(c1, 10), (c1, 11), (c1, 12)], &mut havuz)?;
        dizi_ekle(0, &[(c0, 13), (c1, 13), (c2, 13)], &mut havuz)?;

        // Oyuncu 1: 3 dizi (30 + 33 + 39 = 102)
        dizi_ekle(1, &[(c2, 9), (c2, 10), (c2, 11)], &mut havuz)?;
        dizi_ekle(1, &[(c0, 10), (c0, 11), (c0, 12)], &mut havuz)?;
        dizi_ekle(1, &[(c0, 13), (c1, 13), (c2, 13)], &mut havuz)?;

        // Oyuncu 2: 4 dizi (30 + 33 + 24 + 21 = 108)
        dizi_ekle(2, &[(c1, 9), (c1, 10), (c1, 11)], &mut havuz)?;
        dizi_ekle(2, &[(c2, 10), (c2, 11), (c2, 12)], &mut havuz)?;
        dizi_ekle(2, &[(c0, 8), (c1, 8), (c2, 8)], &mut havuz)?;
        dizi_ekle(2, &[(c0, 7), (c1, 7), (c2, 7)], &mut havuz)?;

        // Oyuncu 3: 4 dizi (26 + 21 + 21 + 36 = 104)
        dizi_ekle(3, &[(c0, 5), (c0, 6), (c0, 7), (c0, 8)], &mut havuz)?;
        dizi_ekle(3, &[(c1, 6), (c1, 7), (c1, 8)], &mut havuz)?;
        dizi_ekle(3, &[(c2, 6), (c2, 7), (c2, 8)], &mut havuz)?;
        dizi_ekle(3, &[(c0, 12), (c1, 12), (c2, 12)], &mut havuz)?;
    }

    // Oyuncu 0'a ayrıca 5 ayrık çift (çiftle açma görmek için; dizilerle çakışmaz)
    let cift_oyuncu = 0;
    let cift_hedefleri = [(c0, 1), (c0, 3), (c1, 2), (c1, 4), (c2, 5)];
    let mut garanti_ciftler = Vec::with_capacity(cift_hedefleri.len());
    for (r, s) in cift_hedefleri {
        let a = havuz.al_normal(r, s)?;
        let b = havuz.al_normal(r, s)?;
        eller[cift_oyuncu].push(a);
        eller[cift_oyuncu].push(b);
        garanti_ciftler.push([a, b]);
    }

    // Gerçek okey taşını serbest taş olarak Oyuncu 0'a ver (dizilerde kullanılmadı)
    let serbest_okey = havuz.al_normal(okey.renk, okey.sayi)?;
    eller[0].push(serbest_okey);

    // Başka oyuncuların açacağı serilere/perlerine işlenebilecek devam taşları
    eller[0].push(havuz.al_normal(c2, 9)?); // P2 (c2:10-12) ve P3 (c2:6-8) serisine işler
    eller[1].push(havuz.al_normal(c1, 9)?); // P0 (c1:10-12) ve P3 (c1:6-8) serisine işler
    eller[1].push(havuz.al_normal(c0, 4)?); // P3 (c0:5-8) serisine işler
    eller[2].push(havuz.al_normal(c0, 9)?); // P1 (c0:10-12) ve P3 (c0:5-8) serisine işler
    eller[2].push(havuz.al_normal(c1, 5)?); // P3 (c1:6-8) serisine işler

    // Gösterge renginden P0/P1'in 13 perine (okey/gösterge 13 ise P2'nin 8 perine) işleyen taş
    let g_renk = gosterge.1.renk;
    let p3_per_devam_sayi = if gosterge.1.sayi != 13 && okey.sayi != 13 {
        13
    } else {
        8
    };
    eller[3].push(havuz.al_normal(g_renk, p3_per_devam_sayi)?);

    // Kalan taşları karıştırıp elleri 22/21/21/21'e tamamla; kalan 20 taş desteye gider.
    // `okey_kural::El::kurulumdan_ayarli` ilk sırayı `sagdaki(dagitici)` (Oynama aşaması)
    // yaptığı için 22 taş ilk oynayana verilir.
    havuz.taslar.shuffle(rng);
    let ilk_oyuncu = sagdaki(dagitici);
    for (o, el) in eller.iter_mut().enumerate() {
        let hedef = if o == ilk_oyuncu { 22 } else { 21 };
        while el.len() < hedef {
            let ft = havuz.taslar.pop().ok_or_else(|| {
                KuralHatasi::GecersizKurulum("dev dağıtım havuzu erken tükendi".to_owned())
            })?;
            el.push(ft);
        }
    }

    let deste = havuz.taslar;

    Ok(DevKurulumPlan {
        kurulum: ElKurulum {
            dagitici,
            gosterge,
            eller,
            deste,
        },
        okey,
        garanti_diziler,
        cift_oyuncu,
        garanti_ciftler,
    })
}

/// Dev dağıtımıyla `El::kurulumdan_ayarli` üzerinden tek bir el kurar.
pub fn el_kur<R: Rng + ?Sized>(
    rng: &mut R,
    dagitici: usize,
    takimli: bool,
) -> Result<El, KuralHatasi> {
    let plan = kurulum_planla(rng, dagitici)?;
    El::kurulumdan_ayarli(plan.kurulum, takimli)
}

/// `okey-kural` crate'ine dokunmadan `Oyun::aktif_el` alanını dev dağıtımlı elle değiştirir.
fn aktif_eli_degistir(oyun: &mut Oyun, yeni_el: El) -> Result<(), KuralHatasi> {
    let mut val = serde_json::to_value(&*oyun)
        .map_err(|e| KuralHatasi::GecersizKurulum(format!("oyun serileştirme: {e}")))?;
    let el_val = serde_json::to_value(&yeni_el)
        .map_err(|e| KuralHatasi::GecersizKurulum(format!("el serileştirme: {e}")))?;
    let obj = val
        .as_object_mut()
        .ok_or_else(|| KuralHatasi::GecersizKurulum("oyun JSON nesnesi değil".to_owned()))?;
    obj.insert("aktif_el".to_owned(), el_val);
    let guncel: Oyun = serde_json::from_value(val)
        .map_err(|e| KuralHatasi::GecersizKurulum(format!("oyun ayrıştırma: {e}")))?;
    *oyun = guncel;
    Ok(())
}

/// Dev dağıtımıyla yeni bir `Oyun` başlatır (el sayısı, takımlı ayarı ve puan akışı normal).
pub fn oyun_baslat<R: Rng + ?Sized>(
    rng: &mut R,
    ayarlar: OyunAyarlari,
) -> Result<Oyun, KuralHatasi> {
    let mut oyun = Oyun::ayarlarla(rng, ayarlar)?;
    let dagitici = oyun.sonraki_dagitici();
    let el = el_kur(rng, dagitici, ayarlar.takimli)?;
    aktif_eli_degistir(&mut oyun, el)?;
    Ok(oyun)
}

/// Dev dağıtımıyla mevcut oyunda sonraki eli başlatır (`Oyun::sonraki_el_baslat` yerine).
pub fn sonraki_el_baslat<'a, R: Rng + ?Sized>(
    oyun: &'a mut Oyun,
    rng: &mut R,
) -> Result<&'a El, KuralHatasi> {
    if oyun.bitti_mi() {
        return Err(KuralHatasi::OyunBitti);
    }
    if oyun.aktif_el().is_some() {
        return Err(KuralHatasi::ElDevamEdiyor);
    }
    let dagitici = oyun.sonraki_dagitici();
    let takimli = oyun.takimli();
    let yeni_el = el_kur(rng, dagitici, takimli)?;
    aktif_eli_degistir(oyun, yeni_el)?;
    oyun.aktif_el().ok_or(KuralHatasi::AktifElYok)
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, HashSet};

    use okey_kural::{
        cift_olarak_degerlendir, dizi_degerlendir, Hamle, ACILIS_BARAJI, CIFT_ACILIS_BARAJI,
        TOPLAM_TAS_SAYISI, VARSAYILAN_EL_SAYISI,
    };
    use rand::rngs::StdRng;
    use rand::SeedableRng;

    use super::*;
    use crate::discord::test_helpers::{env_lock, EnvGuard};

    #[test]
    fn dev_kurulum_yuz_alti_benzersiz_tas_el_boylari_ve_acilis_dizileri() {
        let tam: HashMap<TasId, Tas> = tam_set().into_iter().collect();

        for seed in 0u64..24 {
            let mut rng = StdRng::seed_from_u64(seed + 100);
            let dagitici = (seed as usize) % OYUNCU_SAYISI;
            let takimli = seed % 2 == 1;

            let plan = kurulum_planla(&mut rng, dagitici).expect("dev planı kurulmalı");
            let el = El::kurulumdan_ayarli(plan.kurulum.clone(), takimli)
                .expect("El::kurulumdan_ayarli geçerli olmalı");
            assert_eq!(el.takimli(), takimli);
            assert_eq!(el.dagitici(), dagitici);
            assert_eq!(el.okey(), plan.okey);

            // 1) 106 benzersiz taş ve tam_set() ile birebir örtüşme
            let mut gorulen = HashSet::with_capacity(TOPLAM_TAS_SAYISI);
            let (g_id, g_deg) = el.gosterge();
            assert!(gorulen.insert(g_id));
            assert_eq!(
                tam.get(&g_id),
                Some(&Tas::Normal {
                    renk: g_deg.renk,
                    sayi: g_deg.sayi
                })
            );

            for el_taslari in el.eller() {
                for ft in el_taslari {
                    assert!(gorulen.insert(ft.id), "tekrarlı taş id: {:?}", ft.id);
                    assert_eq!(tam.get(&ft.id), Some(&ft.tas));
                }
            }
            for ft in el.deste() {
                assert!(gorulen.insert(ft.id), "destede tekrarlı taş id: {:?}", ft.id);
                assert_eq!(tam.get(&ft.id), Some(&ft.tas));
            }
            assert_eq!(gorulen.len(), TOPLAM_TAS_SAYISI);

            // 2) El boyları 22/21/21/21 ve deste 20
            let ilk_oyuncu = sagdaki(dagitici);
            for o in 0..OYUNCU_SAYISI {
                let beklenen = if o == ilk_oyuncu { 22 } else { 21 };
                assert_eq!(el.eller()[o].len(), beklenen, "oyuncu {o} el boyu");
            }
            assert_eq!(el.deste().len(), 20);

            // 3) Her oyuncunun 3-4 geçerli dizisi ve toplam ≥ 101 (okey kullanılmadan)
            for o in 0..OYUNCU_SAYISI {
                let diziler = &plan.garanti_diziler[o];
                assert!(
                    (3..=4).contains(&diziler.len()),
                    "oyuncu {o} 3-4 diziye sahip olmalı"
                );
                let el_idleri: HashSet<TasId> = el.eller()[o].iter().map(|ft| ft.id).collect();
                let mut kullanilan = HashSet::new();
                let mut toplam = 0u32;

                for grup in diziler {
                    let mut taslar = Vec::with_capacity(grup.len());
                    for ft in grup {
                        assert!(el_idleri.contains(&ft.id));
                        assert!(kullanilan.insert(ft.id));
                        assert!(!ft.tas.okey_mi(el.okey()));
                        assert_ne!(ft.tas, Tas::SahteOkey);
                        taslar.push(ft.tas);
                    }
                    let d = dizi_degerlendir(&taslar, el.okey())
                        .expect("garanti dizi geçerli olmalı");
                    toplam += d.deger;
                }
                assert!(
                    toplam >= ACILIS_BARAJI,
                    "oyuncu {o} toplamı {toplam} < {ACILIS_BARAJI}"
                );
            }

            // 4) En az bir oyuncuda 5+ geçerli çift
            assert!(plan.garanti_ciftler.len() >= CIFT_ACILIS_BARAJI);
            let cift_el_idleri: HashSet<TasId> =
                el.eller()[plan.cift_oyuncu].iter().map(|ft| ft.id).collect();
            let mut cift_kullanilan = HashSet::new();
            for &[a, b] in &plan.garanti_ciftler {
                assert!(cift_el_idleri.contains(&a.id) && cift_el_idleri.contains(&b.id));
                assert!(cift_kullanilan.insert(a.id) && cift_kullanilan.insert(b.id));
                cift_olarak_degerlendir(&[a.tas, b.tas], el.okey())
                    .expect("garanti çift geçerli olmalı");
            }

            // 5) Gerçek okey serbest taş olarak oyuncuda mevcut
            let p0_dizi_idleri: HashSet<TasId> = plan.garanti_diziler[0]
                .iter()
                .flatten()
                .map(|ft| ft.id)
                .collect();
            assert!(el.eller()[0]
                .iter()
                .any(|ft| ft.tas.okey_mi(el.okey()) && !p0_dizi_idleri.contains(&ft.id)));

            // 6) İlk oyuncu açtıktan sonra başka bir oyuncunun elinde işlenebilecek taş bulunur
            let mut sim = el.clone();
            let ac_dizileri: Vec<Vec<TasId>> = plan.garanti_diziler[ilk_oyuncu]
                .iter()
                .map(|g| g.iter().map(|ft| ft.id).collect())
                .collect();
            sim.uygula(
                ilk_oyuncu,
                Hamle::Ac {
                    diziler: ac_dizileri,
                },
            )
            .expect("ilk oyuncu garanti dizileriyle açabilmeli");

            let baskasinda_islek_var = (0..OYUNCU_SAYISI)
                .filter(|&o| o != ilk_oyuncu)
                .any(|o| sim.eller()[o].iter().any(|ft| sim.tas_oyuncu_icin_islek_mi(o, ft.tas)));
            assert!(
                baskasinda_islek_var,
                "açılan dizilere başka oyuncunun elinden işlenebilecek taş kalmalı"
            );
        }
    }

    #[test]
    fn dev_dagitim_oyun_ve_sonraki_el_akisi() {
        let mut rng = StdRng::seed_from_u64(42);
        let mut oyun = oyun_baslat(
            &mut rng,
            OyunAyarlari {
                el_sayisi: VARSAYILAN_EL_SAYISI,
                takimli: true,
            },
        )
        .expect("dev oyun başlamalı");

        assert!(oyun.takimli());
        assert_eq!(oyun.el_sayisi(), VARSAYILAN_EL_SAYISI);
        let ilk_sira = oyun.aktif_el().expect("aktif el").sira();
        let atilacak = oyun.aktif_el().expect("aktif el").eller()[ilk_sira][0].id;
        oyun.hamle_uygula(ilk_sira, Hamle::At { tas: atilacak })
            .expect("dev elde hamle uygulanabilmeli");
        assert_eq!(oyun.aktif_el().expect("aktif el").sira(), sagdaki(ilk_sira));

        // Aktif eli olmayan oyunda sonraki_el_baslat dev el kurar
        let mut bos_oyun = Oyun::bos(VARSAYILAN_EL_SAYISI, 2).expect("boş oyun");
        let yeni_el = sonraki_el_baslat(&mut bos_oyun, &mut rng).expect("sonraki dev el");
        assert_eq!(yeni_el.dagitici(), 2);
        assert_eq!(yeni_el.sira(), 3);
        assert_eq!(yeni_el.eller()[3].len(), 22);
        assert_eq!(yeni_el.eller()[0].len(), 21);
        assert_eq!(yeni_el.deste().len(), 20);
    }

    #[tokio::test]
    async fn dev_admin_kapisi_yalniz_web_modu_discord_kapali_ve_env_tam_1() {
        assert!(dev_admin_etkin_mi(Some("1"), true, false));
        assert!(!dev_admin_etkin_mi(Some("1"), false, false));
        assert!(!dev_admin_etkin_mi(Some("1"), true, true));
        assert!(!dev_admin_etkin_mi(Some("1"), false, true));
        assert!(!dev_admin_etkin_mi(None, true, false));
        assert!(!dev_admin_etkin_mi(Some("0"), true, false));
        assert!(!dev_admin_etkin_mi(Some("true"), true, false));
        assert!(!dev_admin_etkin_mi(Some(" 1 "), true, false));
        assert!(!dev_admin_etkin_mi(Some(""), true, false));

        let _lock = env_lock().lock().await;
        {
            let _g = EnvGuard::set(&[(DEV_ADMIN_ENV, None)]);
            assert!(!dev_admin_from_env(true, false));
        }
        {
            let _g = EnvGuard::set(&[(DEV_ADMIN_ENV, Some("1"))]);
            assert!(dev_admin_from_env(true, false));
            assert!(!dev_admin_from_env(false, false));
            assert!(!dev_admin_from_env(true, true));
        }
    }

    #[tokio::test]
    async fn dev_dagitim_env_yoksa_veya_web_kapali_veya_discord_acikken_etkin_degil() {
        assert!(!etkin_mi(None, true, false));
        assert!(!etkin_mi(Some(""), true, false));
        assert!(!etkin_mi(Some("baska"), true, false));
        assert!(!etkin_mi(Some("1"), true, false));
        assert!(etkin_mi(Some("acilis"), true, false));
        assert!(etkin_mi(Some(" acilis "), true, false));
        assert!(!etkin_mi(Some("acilis"), false, false));
        assert!(!etkin_mi(Some("acilis"), true, true));
        assert!(!etkin_mi(Some("acilis"), false, true));

        let _lock = env_lock().lock().await;
        {
            let _g = EnvGuard::set(&[(DEV_DAGITIM_ENV, None)]);
            assert!(!from_env(true, false));
        }
        {
            let _g = EnvGuard::set(&[(DEV_DAGITIM_ENV, Some("acilis"))]);
            assert!(from_env(true, false));
            assert!(!from_env(false, false));
            assert!(!from_env(true, true));
            assert!(!from_env(false, true));
        }
        {
            let _g = EnvGuard::set(&[(DEV_DAGITIM_ENV, Some("kapali"))]);
            assert!(!from_env(true, false));
        }
    }
}
