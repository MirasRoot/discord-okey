use std::f64::consts::FRAC_PI_2;
use std::time::{Duration, Instant};

use rand::Rng;
use serde::Serialize;
use tavla_kural::{
    acilis_yap, acilis_zari, tek_zar_at, AcilisSonucu, Ayarlar, Bitis, BitisTuru, Gorunum, Hamle,
    Mac, Renk, TavlaHata, ZarAtmaSonucu, GECERLI_HEDEF_PUANLAR,
};

use crate::okey::instant_to_epoch_ms;

/// Masa merkezine göre tavla koltuğu (±X) ve kalkış noktası uzaklıkları.
pub const TAVLA_SEAT_OFFSET_X: f64 = 1.05;
pub const TAVLA_STAND_OFFSET_X: f64 = 1.65;
pub const TAVLA_SEATS_PER_TABLE: usize = 2;

#[derive(Clone, Copy, Debug)]
pub struct TavlaKoltukDef {
    pub x: f64,
    pub z: f64,
    pub ry: f64,
    pub stand_x: f64,
    pub stand_z: f64,
}

/// Bir tavla masasının kimliği, iki oyuncu koltuğu ve aktif oturumu.
pub struct TavlaMasasi {
    pub id: usize,
    pub koltuk_tanimlari: [TavlaKoltukDef; TAVLA_SEATS_PER_TABLE],
    pub koltuklar: [Option<String>; TAVLA_SEATS_PER_TABLE],
    pub oturum: Option<TavlaSession>,
}

impl TavlaMasasi {
    pub fn yeni(id: usize, x: f64, z: f64) -> Self {
        Self {
            id,
            // Koltuk 0 (Beyaz): -x taburesi, masaya (+x) bakar; Koltuk 1 (Siyah): +x taburesi, masaya (-x) bakar.
            koltuk_tanimlari: [
                TavlaKoltukDef {
                    x: x - TAVLA_SEAT_OFFSET_X,
                    z,
                    ry: FRAC_PI_2,
                    stand_x: x - TAVLA_STAND_OFFSET_X,
                    stand_z: z,
                },
                TavlaKoltukDef {
                    x: x + TAVLA_SEAT_OFFSET_X,
                    z,
                    ry: -FRAC_PI_2,
                    stand_x: x + TAVLA_STAND_OFFSET_X,
                    stand_z: z,
                },
            ],
            koltuklar: [None, None],
            oturum: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct TavlaAcilisDurumu {
    pub beyaz: Option<u8>,
    pub siyah: Option<u8>,
}

/// Açılış tek zar atışı sonrası durum geçişi.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AcilisZarAdimi {
    Bekliyor {
        renk: Renk,
        zar: u8,
    },
    Tekrar {
        zar: [u8; 2],
    },
    Basladi {
        baslayan: Renk,
        ilk_zar: ZarAtmaSonucu,
    },
}

/// Hamle uygulaması sonrası durum özeti.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TavlaHamleAdimi {
    pub oyun_bitti: Option<Bitis>,
    pub yeni_oyun_basladi: bool,
    pub mac_bitti: bool,
}

/// Süre aşımı tick sonucu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TavlaZamanAsimiSonucu {
    OtomatikOynandi {
        zar_olayi: Option<(Renk, ZarAtmaSonucu)>,
        /// Maç sürerken biten oyun (yeni oyun başlatıldı).
        oyun_bitti: Option<Bitis>,
    },
    HukmenKayip {
        kaybeden: Renk,
        kazanan: Renk,
    },
}

/// Masada devam eden (veya yeni bitmiş) tavla maçı oturumu.
/// Koltuk 0 = Beyaz, Koltuk 1 = Siyah.
pub struct TavlaSession {
    pub mac: Mac,
    pub oyuncu_idleri: [String; 2],
    pub oyuncu_adlari: [String; 2],
    pub acilis: Option<TavlaAcilisDurumu>,
    pub sira_bitis: Option<Instant>,
    pub ardisik_asim: [u8; 2],
    pub kopma_zamani: [Option<Instant>; 2],
    pub dusmus: [bool; 2],
    pub hazir: [bool; 2],
    pub hukmen_kazanan: Option<Renk>,
    pub hukmen_neden: Option<&'static str>,
    /// Sırası gelen oyuncu kopukken hamle süresi durur (Tavla-Kurallar madde 7-8).
    /// `Some(t)`: süre `t` anından beri duruyor; `sira_bitis` henüz uzatılmadı.
    pub duraklama_basi: Option<Instant>,
    /// Bu sırada şimdiye kadar kullanılan (kapanmış) duraklama süresi.
    pub sira_duraklama: Duration,
}

/// Bir sırada hamle süresinin toplamda en çok ne kadar durabileceği.
/// Kopup dönerek süre uzatılamaz; sınır dolunca süre kopukken de işler, sıra değişince hak yenilenir.
pub const TAVLA_DURAKLAMA_SINIRI: Duration = Duration::from_secs(45);

impl TavlaSession {
    pub fn yeni(
        hedef_puan: u8,
        oyuncu_idleri: [String; 2],
        oyuncu_adlari: [String; 2],
        kopma_zamani: [Option<Instant>; 2],
        now: Instant,
        turn_base: Duration,
    ) -> Result<Self, TavlaHata> {
        if !GECERLI_HEDEF_PUANLAR.contains(&hedef_puan) {
            return Err(TavlaHata::GecersizHedefPuan(hedef_puan));
        }
        let mac = Mac::yeni(hedef_puan, Renk::Beyaz, Ayarlar::default())?;
        Ok(Self {
            mac,
            oyuncu_idleri,
            oyuncu_adlari,
            acilis: Some(TavlaAcilisDurumu {
                beyaz: None,
                siyah: None,
            }),
            sira_bitis: Some(now + turn_base),
            ardisik_asim: [0, 0],
            kopma_zamani,
            dusmus: [false, false],
            hazir: [false, false],
            hukmen_kazanan: None,
            hukmen_neden: None,
            duraklama_basi: None,
            sira_duraklama: Duration::ZERO,
        })
    }

    pub fn seat_of(&self, player_id: &str) -> Option<usize> {
        self.oyuncu_idleri.iter().position(|id| id == player_id)
    }

    pub fn renk_of(&self, player_id: &str) -> Option<Renk> {
        match self.seat_of(player_id) {
            Some(0) => Some(Renk::Beyaz),
            Some(1) => Some(Renk::Siyah),
            _ => None,
        }
    }

    pub fn mac_kazanani(&self) -> Option<Renk> {
        self.hukmen_kazanan.or_else(|| self.mac.kazanan())
    }

    pub fn mac_bitti_mi(&self) -> bool {
        self.mac_kazanani().is_some()
    }

    pub fn gorunum(&self) -> Gorunum {
        let mut g = self.mac.gorunum();
        if let Some(kazanan) = self.hukmen_kazanan {
            g.mac_kazanani = Some(kazanan);
            g.zarlar = None;
            g.kalan_zarlar.clear();
            let hedef = self.mac.hedef_puan();
            if g.bitis.is_none() {
                g.bitis = Some(Bitis {
                    kazanan,
                    puan: 1,
                    tur: BitisTuru::Normal,
                });
            }
            g.mac_puani[kazanan.indeks()] = hedef;
        }
        g
    }

    pub fn sira_bitis_ms(&self, now: Instant, sunucu_ms: u64) -> Option<u64> {
        if self.mac_bitti_mi() {
            return None;
        }
        self.etkin_sira_bitis(now)
            .map(|deadline| instant_to_epoch_ms(deadline, now, sunucu_ms))
    }

    /// Hamle süresi şu an duruyor mu (istemci sayacı geri saymaz).
    pub fn sure_durdu(&self) -> bool {
        self.duraklama_basi.is_some() && !self.mac_bitti_mi()
    }

    fn kalan_duraklama_hakki(&self) -> Duration {
        TAVLA_DURAKLAMA_SINIRI.saturating_sub(self.sira_duraklama)
    }

    /// Duraklama hesaba katılmış bitiş anı: süre duruyorsa bitiş, geçen duraklama kadar ileri kayar
    /// (en çok kalan hak kadar).
    pub fn etkin_sira_bitis(&self, now: Instant) -> Option<Instant> {
        let dl = self.sira_bitis?;
        match self.duraklama_basi {
            Some(bas) => {
                let gecen = now.saturating_duration_since(bas).min(self.kalan_duraklama_hakki());
                Some(dl + gecen)
            }
            None => Some(dl),
        }
    }

    /// Yeni sıra için süreyi başlatır; duraklama hakkı yenilenir.
    fn yeni_sira_suresi(&mut self, now: Instant, turn_base: Duration) {
        self.sira_bitis = Some(now + turn_base);
        self.duraklama_basi = None;
        self.sira_duraklama = Duration::ZERO;
        self.sure_guncelle(now);
    }

    fn sureyi_kapat(&mut self) {
        self.sira_bitis = None;
        self.duraklama_basi = None;
        self.sira_duraklama = Duration::ZERO;
    }

    /// Sırası gelen oyuncunun koltuğu (açılışta yok: açılış zarı şanstır, sunucu atınca kimse
    /// süre dolumu cezası almaz, durdurmak yalnız rakibi bekletir).
    fn sure_sahibi_koltuk(&self) -> Option<usize> {
        if self.acilis.is_some() || self.mac_bitti_mi() || self.mac.oyun().bitti_mi() {
            return None;
        }
        Some(self.mac.oyun().sira().indeks())
    }

    /// Duraklama durumunu `now` anına göre günceller. Kopma/dönüş anında ve her tick'te çağrılır.
    /// Durum değiştiyse `true` döner (istemcilere yeni süre yayınlanmalı).
    pub fn sure_guncelle(&mut self, now: Instant) -> bool {
        let Some(dl) = self.sira_bitis else {
            let degisti = self.duraklama_basi.is_some();
            self.duraklama_basi = None;
            return degisti;
        };
        let kopuk = self
            .sure_sahibi_koltuk()
            .is_some_and(|seat| self.kopma_zamani[seat].is_some());
        let mut degisti = false;
        if let Some(bas) = self.duraklama_basi {
            let hak = self.kalan_duraklama_hakki();
            let gecen = now.saturating_duration_since(bas);
            if !kopuk || gecen >= hak {
                // Dönüş ya da hak bitti: geçen (en çok hak kadar) duraklama bitişe eklenir, süre kaldığı yerden işler.
                let kullanilan = gecen.min(hak);
                self.sira_bitis = Some(dl + kullanilan);
                self.sira_duraklama += kullanilan;
                self.duraklama_basi = None;
                degisti = true;
            }
        } else if kopuk && now < dl && !self.kalan_duraklama_hakki().is_zero() {
            self.duraklama_basi = Some(now);
            degisti = true;
        }
        degisti
    }

    /// Açılış tek zarını atar. İki oyuncu da atınca başlatıcı belirlenir ve başlatıcının iki zarı otomatik atılır.
    pub fn acilis_zari_at<R: Rng + ?Sized>(
        &mut self,
        renk: Renk,
        rng: &mut R,
        now: Instant,
        turn_base: Duration,
    ) -> Result<AcilisZarAdimi, TavlaHata> {
        if self.mac_bitti_mi() {
            return Err(TavlaHata::MacBitti);
        }
        let Some(acilis) = self.acilis.as_mut() else {
            return Err(TavlaHata::ZarZatenAtildi);
        };
        let slot = match renk {
            Renk::Beyaz => &mut acilis.beyaz,
            Renk::Siyah => &mut acilis.siyah,
        };
        if slot.is_some() {
            return Err(TavlaHata::ZarZatenAtildi);
        }
        let z = tek_zar_at(rng);
        *slot = Some(z);

        let (Some(b), Some(s)) = (acilis.beyaz, acilis.siyah) else {
            self.yeni_sira_suresi(now, turn_base);
            return Ok(AcilisZarAdimi::Bekliyor { renk, zar: z });
        };

        match acilis_zari(b, s)? {
            AcilisSonucu::Tekrar => {
                self.acilis = Some(TavlaAcilisDurumu {
                    beyaz: None,
                    siyah: None,
                });
                self.yeni_sira_suresi(now, turn_base);
                Ok(AcilisZarAdimi::Tekrar { zar: [b, s] })
            }
            AcilisSonucu::Baslayan(baslayan) => {
                let hedef = self.mac.hedef_puan();
                let ayarlar = self.mac.ayarlar();
                self.mac = Mac::yeni(hedef, baslayan, ayarlar)?;
                self.acilis = None;
                let ilk_zar = self.mac.zar_at(rng)?;
                self.yeni_sira_suresi(now, turn_base);
                Ok(AcilisZarAdimi::Basladi { baslayan, ilk_zar })
            }
        }
    }

    /// Normal turda oyuncunun zarını atar.
    pub fn zar_at_oyuncu<R: Rng + ?Sized>(
        &mut self,
        renk: Renk,
        rng: &mut R,
        now: Instant,
        turn_base: Duration,
    ) -> Result<ZarAtmaSonucu, TavlaHata> {
        if self.mac_bitti_mi() {
            return Err(TavlaHata::MacBitti);
        }
        // Zar atmak süre sayacını sıfırlamaz; "gele" geçişi sayacı değiştirmez.
        let res = self.mac.oyuncu_zar_at(renk, rng)?;
        if res.gele {
            self.yeni_sira_suresi(now, turn_base);
        }
        Ok(res)
    }

    /// Normal turda tek bir pul hamlesi uygular; oyun biter ve maç sürerse yeni oyunu otomatik başlatır.
    pub fn hamle_uygula(
        &mut self,
        renk: Renk,
        hamle: Hamle,
        now: Instant,
        turn_base: Duration,
    ) -> Result<TavlaHamleAdimi, TavlaHata> {
        if self.mac_bitti_mi() {
            return Err(TavlaHata::MacBitti);
        }
        if self.acilis.is_some() {
            return Err(TavlaHata::ZarYok);
        }
        let sonuc = self.mac.hamle_yap(renk, hamle)?;
        // Sırasını süresinde kendi hamleleriyle bitiren oyuncunun sayacı sıfırlanır;
        // yarım bırakılan sıra (kalan zarları sunucu oynarsa) sayacı sıfırlamaz.
        if sonuc.sira_gecti || sonuc.oyun_bitti.is_some() {
            self.ardisik_asim[renk.indeks()] = 0;
        }

        if let Some(bitis) = sonuc.oyun_bitti {
            if self.mac.bitti_mi() {
                self.sureyi_kapat();
                self.hazir = [false, false];
                return Ok(TavlaHamleAdimi {
                    oyun_bitti: Some(bitis),
                    yeni_oyun_basladi: false,
                    mac_bitti: true,
                });
            }
            // Oyun arası yeni oyun otomatik başlar, önceki kazanan zar atar.
            self.mac.yeni_oyun()?;
            self.yeni_sira_suresi(now, turn_base);
            return Ok(TavlaHamleAdimi {
                oyun_bitti: Some(bitis),
                yeni_oyun_basladi: true,
                mac_bitti: false,
            });
        }

        if sonuc.sira_gecti {
            self.yeni_sira_suresi(now, turn_base);
        }

        Ok(TavlaHamleAdimi {
            oyun_bitti: None,
            yeni_oyun_basladi: false,
            mac_bitti: false,
        })
    }

    /// Süre aşımı işler (Tavla-Kurallar madde 7):
    /// - Zar atılmamışsa sunucu atar; "gele" çıkarsa sıra geçer, sayaç değişmez.
    /// - Kalan zarları sunucu oynayacaksa bu bir dolumdur: sayaç artar.
    /// - Oyuncunun kendi sıralarında üst üste ikinci dolum maç kaybıdır
    ///   (araya giren rakip sırası sayacı etkilemez).
    pub fn zaman_asimi_isle<R: Rng + ?Sized>(
        &mut self,
        rng: &mut R,
        now: Instant,
        turn_base: Duration,
    ) -> Option<TavlaZamanAsimiSonucu> {
        if self.mac_bitti_mi() {
            return None;
        }
        self.sure_guncelle(now);
        if self.etkin_sira_bitis(now).map_or(true, |dl| now < dl) {
            return None;
        }

        // Açılış aşamasında süre dolduysa açılışı tamamlayıp başlatıcının ilk zarını at.
        // Açılış oyuncunun kendi sırası değildir: süre dolumu sayılmaz, sayaç değişmez.
        if let Some(ac) = self.acilis {
            let baslayan = match (ac.beyaz, ac.siyah) {
                (Some(b), None) => {
                    let s = tek_zar_at(rng);
                    match acilis_zari(b, s) {
                        Ok(AcilisSonucu::Baslayan(r)) => r,
                        _ => acilis_yap(rng).0,
                    }
                }
                (None, Some(s)) => {
                    let b = tek_zar_at(rng);
                    match acilis_zari(b, s) {
                        Ok(AcilisSonucu::Baslayan(r)) => r,
                        _ => acilis_yap(rng).0,
                    }
                }
                _ => acilis_yap(rng).0,
            };
            let hedef = self.mac.hedef_puan();
            let ayarlar = self.mac.ayarlar();
            if let Ok(yeni_mac) = Mac::yeni(hedef, baslayan, ayarlar) {
                self.mac = yeni_mac;
            }
            self.acilis = None;
            let zar_olayi = self.mac.zar_at(rng).ok().map(|z| (baslayan, z));
            self.yeni_sira_suresi(now, turn_base);
            return Some(TavlaZamanAsimiSonucu::OtomatikOynandi {
                zar_olayi,
                oyun_bitti: None,
            });
        }

        let renk = self.mac.oyun().sira();
        let seat = renk.indeks();

        let mut zar_olayi = None;
        if self.mac.oyun().zar().is_none() {
            if let Ok(zres) = self.mac.zar_at(rng) {
                zar_olayi = Some((renk, zres));
                if zres.gele {
                    // "Gele" otomatik geçişi dolum sayılmaz, sayaç değişmez.
                    self.yeni_sira_suresi(now, turn_base);
                    return Some(TavlaZamanAsimiSonucu::OtomatikOynandi {
                        zar_olayi,
                        oyun_bitti: None,
                    });
                }
            }
        }

        // Kendi sıralarında üst üste ikinci dolum: maçı hükmen kaybeder.
        if self.ardisik_asim[seat] >= 1 {
            let kazanan = renk.rakip();
            self.hukmen_kazanan = Some(kazanan);
            self.hukmen_neden = Some("sure_asimi");
            self.sureyi_kapat();
            self.hazir = [false, false];
            return Some(TavlaZamanAsimiSonucu::HukmenKayip {
                kaybeden: renk,
                kazanan,
            });
        }

        // İlk dolum: kalan zarları sunucu oynar, sayaç artar.
        self.ardisik_asim[seat] = 1;
        if self.mac.oyun().zar().is_some() {
            let _ = self.mac.otomatik_oyna();
        }

        let mut oyun_bitti = None;
        if self.mac.oyun().bitti_mi() {
            if self.mac.bitti_mi() {
                self.sureyi_kapat();
                self.hazir = [false, false];
            } else {
                oyun_bitti = self.mac.oyun().bitis();
                let _ = self.mac.yeni_oyun();
                self.yeni_sira_suresi(now, turn_base);
            }
        } else {
            self.yeni_sira_suresi(now, turn_base);
        }

        Some(TavlaZamanAsimiSonucu::OtomatikOynandi {
            zar_olayi,
            oyun_bitti,
        })
    }
}

pub fn hata_kodu_ve_mesaji(err: &TavlaHata) -> (&'static str, String) {
    match err {
        TavlaHata::OyunBitti => ("oyun_bitti", "Oyun zaten bitti.".to_owned()),
        TavlaHata::MacBitti => ("mac_bitti", "Maç zaten tamamlandı.".to_owned()),
        TavlaHata::OyunDevamEdiyor => ("oyun_devam_ediyor", "Oyun hâlâ devam ediyor.".to_owned()),
        TavlaHata::SiraSendeDegil { .. } => ("sira_sende_degil", "Sıra sende değil.".to_owned()),
        TavlaHata::ZarYok => ("zar_yok", "Hamle yapmadan önce zar atmalısın.".to_owned()),
        TavlaHata::ZarZatenAtildi => ("zar_zaten_atildi", "Bu turda zar zaten atıldı.".to_owned()),
        TavlaHata::GecersizZar(_, _) => ("gecersiz_zar", "Geçersiz zar değeri.".to_owned()),
        TavlaHata::GecersizHamle => ("gecersiz_hamle", "Geçersiz hamle.".to_owned()),
        TavlaHata::GecersizTahta(_) => ("gecersiz_tahta", "Geçersiz tahta durumu.".to_owned()),
        TavlaHata::GecersizHedefPuan(_) => (
            "gecersiz_hedef",
            "Hedef puan 3, 5 veya 7 olmalıdır.".to_owned(),
        ),
    }
}

#[derive(Serialize)]
pub struct TavlaOyuncuBilgi<'a> {
    pub id: &'a str,
    pub ad: &'a str,
}

#[derive(Serialize)]
pub struct TavlaDurumMsg<'a> {
    pub t: &'static str,
    pub masa: usize,
    pub gorunum: Gorunum,
    pub acilis: Option<TavlaAcilisDurumu>,
    pub benim_rengim: Option<Renk>,
    pub oyuncular: [Option<TavlaOyuncuBilgi<'a>>; 2],
    pub hazir: [bool; 2],
    pub dusmus: [bool; 2],
    pub sira_bitis_ms: Option<u64>,
    /// Sırası gelen oyuncu kopuk: süre duruyor, istemci `sira_bitis_ms - sunucu_ms` değerini sabit gösterir.
    pub sure_durdu: bool,
    pub sunucu_ms: u64,
}

#[derive(Serialize)]
pub struct TavlaZarOlayiMsg {
    pub t: &'static str,
    pub masa: usize,
    pub zar: [u8; 2],
    pub gele: bool,
    pub renk: Option<Renk>,
}

#[derive(Serialize)]
pub struct TavlaHataMsg<'a> {
    pub t: &'static str,
    pub kod: &'static str,
    pub mesaj: &'a str,
}

/// Maç sürerken biten oyunun sonucu; ardından gelen `tavla_durum` yeni oyunun dizilişini taşır.
#[derive(Serialize)]
pub struct TavlaOyunBittiMsg {
    pub t: &'static str,
    pub masa: usize,
    pub bitis: Bitis,
}

#[derive(Serialize)]
pub struct TavlaBozulduMsg<'a> {
    pub t: &'static str,
    pub masa: usize,
    pub neden: &'static str,
    pub oyuncu_adi: &'a str,
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::rngs::mock::StepRng;

    #[test]
    fn acilis_iki_tek_zar_ve_baslatan_otomatik_iki_zar() {
        let now = Instant::now();
        let turn = Duration::from_secs(45);
        let mut session = TavlaSession::yeni(
            5,
            ["p1".to_owned(), "p2".to_owned()],
            ["Ali".to_owned(), "Veli".to_owned()],
            [None, None],
            now,
            turn,
        )
        .expect("oturum kurulmalı");

        assert!(session.acilis.is_some());

        // StepRng deterministik: beyaz ve siyah farklı açılış zarları atsın
        let mut rng_b = StepRng::new(1, 715_827_883);
        let adim1 = session
            .acilis_zari_at(Renk::Beyaz, &mut rng_b, now, turn)
            .expect("beyaz açılış zarı");
        assert!(matches!(adim1, AcilisZarAdimi::Bekliyor { renk: Renk::Beyaz, .. }));
        // Aynı oyuncu ikinci kez açılış zarı atamaz
        assert!(matches!(
            session.acilis_zari_at(Renk::Beyaz, &mut rng_b, now, turn),
            Err(TavlaHata::ZarZatenAtildi)
        ));

        let beyaz_zar = session.acilis.unwrap().beyaz.unwrap();
        let mut rng_s = StepRng::new(3_000_000_000, 715_827_883);
        let adim2 = session
            .acilis_zari_at(Renk::Siyah, &mut rng_s, now, turn)
            .expect("siyah açılış zarı");
        match adim2 {
            AcilisZarAdimi::Basladi { baslayan, ilk_zar } => {
                assert!(session.acilis.is_none());
                assert_eq!(session.mac.oyun().sira(), baslayan);
                assert_eq!(session.mac.oyun().zar(), Some(ilk_zar.zar));
                assert!((1..=6).contains(&beyaz_zar));
            }
            other => panic!("farklı zarlarla maç başlamalıydı: {other:?}"),
        }
    }

    #[test]
    fn acilis_esit_zarda_tekrar_istenir() {
        let now = Instant::now();
        let turn = Duration::from_secs(45);
        let mut session = TavlaSession::yeni(
            5,
            ["p1".to_owned(), "p2".to_owned()],
            ["Ali".to_owned(), "Veli".to_owned()],
            [None, None],
            now,
            turn,
        )
        .expect("oturum kurulmalı");

        let mut rng1 = StepRng::new(1, 715_827_883);
        let mut rng2 = StepRng::new(1, 715_827_883);
        let _ = session
            .acilis_zari_at(Renk::Beyaz, &mut rng1, now, turn)
            .expect("beyaz");
        let adim = session
            .acilis_zari_at(Renk::Siyah, &mut rng2, now, turn)
            .expect("siyah");
        assert!(matches!(adim, AcilisZarAdimi::Tekrar { zar: [a, b] } if a == b));
        assert_eq!(
            session.acilis,
            Some(TavlaAcilisDurumu {
                beyaz: None,
                siyah: None
            })
        );
    }

    #[test]
    fn zaman_asimi_otomatik_oynar_ve_ikinci_asimda_mac_kaybi() {
        let now = Instant::now();
        let turn = Duration::from_secs(45);
        let mut session = TavlaSession::yeni(
            3,
            ["p1".to_owned(), "p2".to_owned()],
            ["Ali".to_owned(), "Veli".to_owned()],
            [None, None],
            now,
            turn,
        )
        .expect("oturum kurulmalı");
        // Açılışı atla: Beyaz başlasın, zar henüz atılmamış
        session.acilis = None;
        session.mac = Mac::yeni(3, Renk::Beyaz, Ayarlar::default()).unwrap();
        session.sira_bitis = Some(now + turn);

        let mut rng = StepRng::new(12345, 987654321);
        // Süre dolmadan işlem olmaz
        assert!(session.zaman_asimi_isle(&mut rng, now + Duration::from_secs(44), turn).is_none());

        // 1. süre aşımı (Beyaz): sunucu zar atar ve otomatik oynar, sıra Siyah'a geçer
        let t1 = now + Duration::from_secs(45);
        let r1 = session
            .zaman_asimi_isle(&mut rng, t1, turn)
            .expect("ilk zaman aşımı işlenmeli");
        assert!(matches!(r1, TavlaZamanAsimiSonucu::OtomatikOynandi { zar_olayi: Some((Renk::Beyaz, _)), .. }));
        assert_eq!(session.ardisik_asim, [1, 0]);
        assert_eq!(session.mac.oyun().sira(), Renk::Siyah);
        assert!(!session.mac_bitti_mi());

        // Siyah kendi sırasını normal oynasın (zar + otomatik_oyna ile hızlı ilerlet)
        let _ = session.zar_at_oyuncu(Renk::Siyah, &mut rng, t1 + Duration::from_secs(2), turn);
        if session.mac.oyun().sira() == Renk::Siyah && session.mac.oyun().zar().is_some() {
            let _ = session.mac.otomatik_oyna();
        }
        assert_eq!(session.mac.oyun().sira(), Renk::Beyaz);
        let t2 = t1 + Duration::from_secs(10);
        session.sira_bitis = Some(t2 + turn);

        // 2. ardışık süre aşımı (Beyaz): Beyaz maçı kaybeder, Siyah kazanır
        let r2 = session
            .zaman_asimi_isle(&mut rng, t2 + turn, turn)
            .expect("ikinci zaman aşımı hükmen bitirmeli");
        assert_eq!(
            r2,
            TavlaZamanAsimiSonucu::HukmenKayip {
                kaybeden: Renk::Beyaz,
                kazanan: Renk::Siyah
            }
        );
        assert!(session.mac_bitti_mi());
        assert_eq!(session.mac_kazanani(), Some(Renk::Siyah));
        let g = session.gorunum();
        assert_eq!(g.mac_kazanani, Some(Renk::Siyah));
        assert_eq!(g.mac_puani[Renk::Siyah.indeks()], 3);
        assert!(g.bitis.is_some());
    }

    // --- Süre kuralı (Tavla-Kurallar madde 7) ---

    const TUR: Duration = Duration::from_secs(45);

    /// Açılışı geçilmiş, Beyaz'ın başladığı (zar atılmamış) oturum.
    fn kurulu_oturum(now: Instant) -> TavlaSession {
        let mut session = TavlaSession::yeni(
            5,
            ["p1".to_owned(), "p2".to_owned()],
            ["Ali".to_owned(), "Veli".to_owned()],
            [None, None],
            now,
            TUR,
        )
        .expect("oturum kurulmalı");
        session.acilis = None;
        session.mac = Mac::yeni(5, Renk::Beyaz, Ayarlar::default()).unwrap();
        session.sira_bitis = Some(now + TUR);
        session
    }

    /// Sıradaki oyuncu zarı atar ve sırasını kendi hamleleriyle bitirir.
    fn sirayi_kendisi_bitirir(session: &mut TavlaSession, rng: &mut StepRng, now: Instant) {
        let renk = session.mac.oyun().sira();
        let z = session.zar_at_oyuncu(renk, rng, now, TUR).expect("zar");
        if z.gele {
            return;
        }
        while session.mac.oyun().sira() == renk && session.mac.oyun().zar().is_some() {
            let h = session.mac.oyun().yasal_ilk_hamleler()[0];
            session.hamle_uygula(renk, h, now, TUR).expect("hamle");
        }
        assert_ne!(session.mac.oyun().sira(), renk, "sıra geçmeliydi");
    }

    /// Sıradaki oyuncu süreyi doldurur; sunucu kalan zarları oynar.
    fn sure_dolar(session: &mut TavlaSession, rng: &mut StepRng, t: Instant) -> TavlaZamanAsimiSonucu {
        session.sira_bitis = Some(t);
        session.zaman_asimi_isle(rng, t, TUR).expect("süre aşımı işlenmeli")
    }

    #[test]
    fn sure_zar_atip_beklemek_sayaci_sifirlamaz_ikinci_dolum_kayip() {
        let now = Instant::now();
        let mut s = kurulu_oturum(now);
        let mut rng = StepRng::new(12345, 987_654_321);

        // 1. dolum (Beyaz, zar bile atmadı)
        let t1 = now + TUR;
        assert!(matches!(sure_dolar(&mut s, &mut rng, t1), TavlaZamanAsimiSonucu::OtomatikOynandi { .. }));
        assert_eq!(s.ardisik_asim, [1, 0]);

        // Araya giren rakip sırası (normal)
        sirayi_kendisi_bitirir(&mut s, &mut rng, t1);
        assert_eq!(s.mac.oyun().sira(), Renk::Beyaz);

        // Beyaz zar atar ama oynamadan bekler: zar atmak sayacı sıfırlamaz
        let t2 = t1 + Duration::from_secs(5);
        let z = s.zar_at_oyuncu(Renk::Beyaz, &mut rng, t2, TUR).expect("zar");
        assert!(!z.gele);
        assert_eq!(s.ardisik_asim, [1, 0]);

        // 2. dolum: maç kaybı
        let r = sure_dolar(&mut s, &mut rng, t2 + TUR);
        assert_eq!(
            r,
            TavlaZamanAsimiSonucu::HukmenKayip { kaybeden: Renk::Beyaz, kazanan: Renk::Siyah }
        );
        assert_eq!(s.mac_kazanani(), Some(Renk::Siyah));
        assert_eq!(s.hukmen_neden, Some("sure_asimi"));
    }

    #[test]
    fn sure_yarim_birakilan_sira_sayaci_sifirlamaz() {
        let now = Instant::now();
        let mut s = kurulu_oturum(now);
        let mut rng = StepRng::new(777, 123_456_789);

        sure_dolar(&mut s, &mut rng, now + TUR);
        assert_eq!(s.ardisik_asim, [1, 0]);
        sirayi_kendisi_bitirir(&mut s, &mut rng, now + TUR);

        // Beyaz zar atıp tek pul oynar, sırayı bitirmeden bekler
        let t2 = now + TUR + Duration::from_secs(3);
        s.zar_at_oyuncu(Renk::Beyaz, &mut rng, t2, TUR).expect("zar");
        let h = s.mac.oyun().yasal_ilk_hamleler()[0];
        let adim = s.hamle_uygula(Renk::Beyaz, h, t2, TUR).expect("hamle");
        assert!(adim.oyun_bitti.is_none());
        assert_eq!(s.mac.oyun().sira(), Renk::Beyaz, "sıra hâlâ Beyaz'da olmalı");
        assert_eq!(s.ardisik_asim, [1, 0], "yarım sıra sayacı sıfırlamaz");

        let r = sure_dolar(&mut s, &mut rng, t2 + TUR);
        assert!(matches!(r, TavlaZamanAsimiSonucu::HukmenKayip { kaybeden: Renk::Beyaz, .. }));
    }

    #[test]
    fn sure_sirayi_suresinde_bitiren_sayaci_sifirlar() {
        let now = Instant::now();
        let mut s = kurulu_oturum(now);
        let mut rng = StepRng::new(4242, 555_555_555);

        let mut t = now + TUR;
        sure_dolar(&mut s, &mut rng, t);
        assert_eq!(s.ardisik_asim, [1, 0]);
        sirayi_kendisi_bitirir(&mut s, &mut rng, t); // Siyah

        // Beyaz sırasını kendi hamleleriyle bitirir: sayaç sıfırlanır
        t += Duration::from_secs(10);
        sirayi_kendisi_bitirir(&mut s, &mut rng, t);
        assert_eq!(s.ardisik_asim, [0, 0]);
        sirayi_kendisi_bitirir(&mut s, &mut rng, t); // Siyah

        // Yeni dolum yine ilk dolum sayılır, maç sürer
        t += Duration::from_secs(10);
        let r = sure_dolar(&mut s, &mut rng, t + TUR);
        assert!(matches!(r, TavlaZamanAsimiSonucu::OtomatikOynandi { .. }));
        assert_eq!(s.ardisik_asim, [1, 0]);
        assert!(!s.mac_bitti_mi());
    }

    #[test]
    fn sure_araya_giren_rakip_dolumu_sayaci_etkilemez() {
        let now = Instant::now();
        let mut s = kurulu_oturum(now);
        let mut rng = StepRng::new(99, 314_159_265);

        let t1 = now + TUR;
        sure_dolar(&mut s, &mut rng, t1); // Beyaz 1. dolum
        assert_eq!(s.mac.oyun().sira(), Renk::Siyah);
        let t2 = t1 + TUR;
        let r = sure_dolar(&mut s, &mut rng, t2); // Siyah 1. dolum
        assert!(matches!(r, TavlaZamanAsimiSonucu::OtomatikOynandi { .. }));
        assert_eq!(s.ardisik_asim, [1, 1]);
        assert_eq!(s.mac.oyun().sira(), Renk::Beyaz);

        // Beyaz'ın kendi sıralarında üst üste ikinci dolumu
        let r = sure_dolar(&mut s, &mut rng, t2 + TUR);
        assert_eq!(
            r,
            TavlaZamanAsimiSonucu::HukmenKayip { kaybeden: Renk::Beyaz, kazanan: Renk::Siyah }
        );
    }

    #[test]
    fn sure_acilista_dolum_sayilmaz() {
        let now = Instant::now();
        let mut s = TavlaSession::yeni(
            5,
            ["p1".to_owned(), "p2".to_owned()],
            ["Ali".to_owned(), "Veli".to_owned()],
            [None, None],
            now,
            TUR,
        )
        .expect("oturum kurulmalı");
        let mut rng = StepRng::new(7, 715_827_883);
        let r = s.zaman_asimi_isle(&mut rng, now + TUR, TUR).expect("açılış çözülmeli");
        assert!(matches!(r, TavlaZamanAsimiSonucu::OtomatikOynandi { .. }));
        assert!(s.acilis.is_none());
        assert_eq!(s.ardisik_asim, [0, 0]);
        // Başlatıcının ilk gerçek sırasındaki dolum ilk dolumdur, maç sürer
        if s.mac.oyun().zar().is_some() {
            let r = sure_dolar(&mut s, &mut rng, now + TUR + TUR);
            assert!(matches!(r, TavlaZamanAsimiSonucu::OtomatikOynandi { .. }));
            assert!(!s.mac_bitti_mi());
        }
    }

    /// Beyaz barda, Siyah'ın evindeki altı hane kapalı: her zar "gele".
    fn gele_oturumu(now: Instant) -> TavlaSession {
        use tavla_kural::{Mac, Oyun, Tahta};
        let mut haneler = [0i8; 24];
        for h in haneler.iter_mut().skip(18) {
            *h = -2;
        }
        haneler[12] = -3;
        haneler[5] = 14;
        let tahta = Tahta { haneler, bar: [1, 0], toplanan: [0, 0] };
        let oyun = Oyun::kurulumdan(tahta, Renk::Beyaz, Ayarlar::default()).unwrap();
        let mut s = kurulu_oturum(now);
        s.mac = Mac::kurulumdan(5, oyun).unwrap();
        s
    }

    #[test]
    fn sure_gele_dolum_sayilmaz_sayaci_degistirmez() {
        let now = Instant::now();
        let mut rng = StepRng::new(1, 715_827_883);

        // Oyuncunun kendi attığı zarla gele: sayaç değişmez (1 kalır, sıfırlanmaz)
        let mut s = gele_oturumu(now);
        s.ardisik_asim = [1, 0];
        let z = s.zar_at_oyuncu(Renk::Beyaz, &mut rng, now, TUR).expect("zar");
        assert!(z.gele);
        assert_eq!(s.mac.oyun().sira(), Renk::Siyah);
        assert_eq!(s.ardisik_asim, [1, 0]);

        // Süre dolunca sunucunun attığı zarla gele: dolum sayılmaz, maç kaybı yok
        let mut s = gele_oturumu(now);
        s.ardisik_asim = [1, 0];
        let r = sure_dolar(&mut s, &mut rng, now + TUR);
        assert!(matches!(
            r,
            TavlaZamanAsimiSonucu::OtomatikOynandi { zar_olayi: Some((Renk::Beyaz, z)), oyun_bitti: None } if z.gele
        ));
        assert!(!s.mac_bitti_mi());
        assert_eq!(s.mac.oyun().sira(), Renk::Siyah);
        assert_eq!(s.ardisik_asim, [1, 0]);

        // Sayacı 0 olan oyuncuda da gele dolum sayılmaz
        let mut s = gele_oturumu(now);
        sure_dolar(&mut s, &mut rng, now + TUR);
        assert_eq!(s.ardisik_asim, [0, 0]);
    }
}
