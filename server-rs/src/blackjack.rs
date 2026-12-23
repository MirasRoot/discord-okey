use std::collections::HashMap;
use std::f64::consts::{FRAC_PI_2, FRAC_PI_3, FRAC_PI_6};
use std::time::{Duration, Instant};

use blackjack_kural::{
    Asama, Ayarlar, BjHata, ElDurumu, ElSonucTuru, ElSonucu, Hamle, Kart, Masa, Sira, SonElOzeti,
    KOLTUK_SAYISI,
};
use rand::Rng;
use serde::Serialize;

use crate::okey::instant_to_epoch_ms;

/// Bahis aşaması geri sayım süresi (en az bir bahis gelince başlar): 15 sn.
pub const BJ_BAHIS_SURESI: Duration = Duration::from_secs(15);
/// Oyuncu hamle kararı geri sayım süresi: 20 sn.
pub const BJ_KARAR_SURESI: Duration = Duration::from_secs(20);
/// Sigorta kararı geri sayım süresi: 20 sn.
pub const BJ_SIGORTA_SURESI: Duration = Duration::from_secs(20);
/// Ödeme sonrası yeni bahis aşamasına geçmeden önceki gösterim beklemesi: 4 sn.
pub const BJ_ODEME_BEKLEME: Duration = Duration::from_secs(4);

/// Blackjack masa düz kenar merkezi ve tabure yay sabitleri (`client/src/constants.js` BLACKJACK_SEAT_SPOTS ile birebir).
pub const BJ_FLAT_X: f64 = -19.5;
pub const BJ_CENTER_Z: f64 = 1.5;
pub const BJ_STOOL_RADIUS: f64 = 1.85;
pub const BJ_STAND_RADIUS: f64 = 2.65;

// cos(30°) = sin(60°) = sqrt(3)/2
const SQRT_3_OVER_2: f64 = 0.866_025_403_784_438_6;

#[derive(Clone, Copy, Debug)]
pub struct BjSeatDef {
    pub x: f64,
    pub z: f64,
    pub ry: f64,
    pub stand_x: f64,
    pub stand_z: f64,
}

/// Blackjack masası önündeki 5 tabure: a = -60°, -30°, 0°, +30°, +60°.
/// Formül: `(-19.5 + 1.85 * cos(a), 1.5 + 1.85 * sin(a))`, yüz masaya (`-FRAC_PI_2 - a`).
pub const BLACKJACK_SEATS: [BjSeatDef; KOLTUK_SAYISI] = [
    // Koltuk 0: -60°
    BjSeatDef {
        x: BJ_FLAT_X + BJ_STOOL_RADIUS * 0.5,
        z: BJ_CENTER_Z - BJ_STOOL_RADIUS * SQRT_3_OVER_2,
        ry: -FRAC_PI_6,
        stand_x: BJ_FLAT_X + BJ_STAND_RADIUS * 0.5,
        stand_z: BJ_CENTER_Z - BJ_STAND_RADIUS * SQRT_3_OVER_2,
    },
    // Koltuk 1: -30°
    BjSeatDef {
        x: BJ_FLAT_X + BJ_STOOL_RADIUS * SQRT_3_OVER_2,
        z: BJ_CENTER_Z - BJ_STOOL_RADIUS * 0.5,
        ry: -FRAC_PI_3,
        stand_x: BJ_FLAT_X + BJ_STAND_RADIUS * SQRT_3_OVER_2,
        stand_z: BJ_CENTER_Z - BJ_STAND_RADIUS * 0.5,
    },
    // Koltuk 2: 0°
    BjSeatDef {
        x: BJ_FLAT_X + BJ_STOOL_RADIUS,
        z: BJ_CENTER_Z,
        ry: -FRAC_PI_2,
        stand_x: BJ_FLAT_X + BJ_STAND_RADIUS,
        stand_z: BJ_CENTER_Z,
    },
    // Koltuk 3: +30°
    BjSeatDef {
        x: BJ_FLAT_X + BJ_STOOL_RADIUS * SQRT_3_OVER_2,
        z: BJ_CENTER_Z + BJ_STOOL_RADIUS * 0.5,
        ry: -2.0 * FRAC_PI_3,
        stand_x: BJ_FLAT_X + BJ_STAND_RADIUS * SQRT_3_OVER_2,
        stand_z: BJ_CENTER_Z + BJ_STAND_RADIUS * 0.5,
    },
    // Koltuk 4: +60°
    BjSeatDef {
        x: BJ_FLAT_X + BJ_STOOL_RADIUS * 0.5,
        z: BJ_CENTER_Z + BJ_STOOL_RADIUS * SQRT_3_OVER_2,
        ry: -5.0 * FRAC_PI_6,
        stand_x: BJ_FLAT_X + BJ_STAND_RADIUS * 0.5,
        stand_z: BJ_CENTER_Z + BJ_STAND_RADIUS * SQRT_3_OVER_2,
    },
];

/// Blackjack aşama zamanlayıcı yapılandırması.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BlackjackTiming {
    pub bahis_suresi: Duration,
    pub karar_suresi: Duration,
    pub sigorta_suresi: Duration,
    pub odeme_bekleme: Duration,
}

impl Default for BlackjackTiming {
    fn default() -> Self {
        Self {
            bahis_suresi: BJ_BAHIS_SURESI,
            karar_suresi: BJ_KARAR_SURESI,
            sigorta_suresi: BJ_SIGORTA_SURESI,
            odeme_bekleme: BJ_ODEME_BEKLEME,
        }
    }
}

/// `BlackjackSession::tick` çağrısının sonucu.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BjTickOutcome {
    pub durum_degisti: bool,
    /// Kopma/düşme penceresi (15+30 sn) dolduğu için koltuktan kaldırılan `(koltuk, oyuncu_id)` çiftleri.
    pub kaldirilanlar: Vec<(usize, String)>,
}

/// El ortasında kalkan koltuğun el bitene kadar korunan kimlik ve ad bilgisi.
#[derive(Debug, Clone)]
struct AyrilanKoltuk {
    id: String,
    ad: String,
    sunucudan_ayrildi: bool,
}

/// Tek masa, 5 koltuklu sunucu Blackjack oturumu.
pub struct BlackjackSession {
    pub masa: Masa,
    pub timing: BlackjackTiming,
    pub oyuncu_idleri: [Option<String>; KOLTUK_SAYISI],
    pub oyuncu_adlari: [Option<String>; KOLTUK_SAYISI],
    pub kopma_zamani: [Option<Instant>; KOLTUK_SAYISI],
    pub dusmus: [bool; KOLTUK_SAYISI],
    /// Bahis aşamasında ilk bahis geldiğinde başlayan 15 sn'lik dağıtım son tarihi.
    pub bahis_bitis: Option<Instant>,
    /// Sigorta veya OyuncuSirasi aşamasındaki 20 sn'lik karar son tarihi.
    pub sira_bitis: Option<Instant>,
    /// Ödeme sonrası ~4 sn'lik gösterim beklemesinin son tarihi (`Some` iken görünüm `Odeme` aşamasındadır).
    pub odeme_bitis: Option<Instant>,
    /// Ödeme gösterimi süresince gösterilen el özeti.
    odeme_ozeti: Option<SonElOzeti>,
    /// Ödeme gösterimindeki sonuçların hangi oyuncuya ait olduğunu eşler.
    odeme_oyuncu_idleri: [Option<String>; KOLTUK_SAYISI],
    /// El ortasında kalkan (`kalkacak`) koltukların el bitene kadar korunan bilgileri.
    ayrilan_koltuklar: [Option<AyrilanKoltuk>; KOLTUK_SAYISI],
    /// Ödeme gösterimi süresince el ortasında kalkmış koltukların bilgileri.
    odeme_ayrilan_koltuklar: [Option<AyrilanKoltuk>; KOLTUK_SAYISI],
    /// Oyuncunun bağlantı oturumu boyunca korunan fiş bakiyesi (`player_id -> fiş`).
    /// Oyuncu sunucudan tamamen ayrılınca (`oyuncu_ayrildi`) silinir.
    oyuncu_fisleri: HashMap<String, u64>,
}

impl BlackjackSession {
    /// Varsayılan kurallarla ve sunucu CSPRNG ile yeni masa oturumu oluşturur.
    pub fn yeni<R: Rng + ?Sized>(rng: &mut R) -> Self {
        Self::ayarlarla(Ayarlar::default(), BlackjackTiming::default(), rng)
    }

    pub fn ayarlarla<R: Rng + ?Sized>(
        ayarlar: Ayarlar,
        timing: BlackjackTiming,
        rng: &mut R,
    ) -> Self {
        Self {
            masa: Masa::yeni(ayarlar, rng),
            timing,
            oyuncu_idleri: std::array::from_fn(|_| None),
            oyuncu_adlari: std::array::from_fn(|_| None),
            kopma_zamani: [None; KOLTUK_SAYISI],
            dusmus: [false; KOLTUK_SAYISI],
            bahis_bitis: None,
            sira_bitis: None,
            odeme_bitis: None,
            odeme_ozeti: None,
            odeme_oyuncu_idleri: std::array::from_fn(|_| None),
            ayrilan_koltuklar: std::array::from_fn(|_| None),
            odeme_ayrilan_koltuklar: std::array::from_fn(|_| None),
            oyuncu_fisleri: HashMap::new(),
        }
    }

    /// Deterministik testler için sabit ayakkabıyla masa oturumu oluşturur.
    #[cfg(test)]
    pub fn yeni_ayakkabiyla(
        ayarlar: Ayarlar,
        ayakkabi: blackjack_kural::Ayakkabi,
        timing: BlackjackTiming,
    ) -> Self {
        Self {
            masa: Masa::yeni_ayakkabiyla(ayarlar, ayakkabi),
            timing,
            oyuncu_idleri: std::array::from_fn(|_| None),
            oyuncu_adlari: std::array::from_fn(|_| None),
            kopma_zamani: [None; KOLTUK_SAYISI],
            dusmus: [false; KOLTUK_SAYISI],
            bahis_bitis: None,
            sira_bitis: None,
            odeme_bitis: None,
            odeme_ozeti: None,
            odeme_oyuncu_idleri: std::array::from_fn(|_| None),
            ayrilan_koltuklar: std::array::from_fn(|_| None),
            odeme_ayrilan_koltuklar: std::array::from_fn(|_| None),
            oyuncu_fisleri: HashMap::new(),
        }
    }

    pub fn seat_of(&self, player_id: &str) -> Option<usize> {
        self.oyuncu_idleri
            .iter()
            .position(|slot| slot.as_deref() == Some(player_id))
    }

    pub fn has_seated_players(&self) -> bool {
        self.oyuncu_idleri.iter().any(Option::is_some)
    }

    pub fn is_odeme_beklemede(&self) -> bool {
        self.odeme_bitis.is_some()
    }

    #[allow(dead_code)]
    pub fn etkin_asama(&self) -> Asama {
        if self.odeme_bitis.is_some() {
            Asama::Odeme
        } else {
            self.masa.asama()
        }
    }

    pub fn aktif_bitis(&self) -> Option<Instant> {
        if self.odeme_bitis.is_some() {
            return self.odeme_bitis;
        }
        match self.masa.asama() {
            Asama::Bahis => self.bahis_bitis,
            Asama::Sigorta | Asama::OyuncuSirasi => self.sira_bitis,
            Asama::Dagitim | Asama::Krupiye | Asama::Odeme => None,
        }
    }

    pub fn bitis_ms(&self, now: Instant, sunucu_ms: u64) -> Option<u64> {
        self.aktif_bitis()
            .map(|deadline| instant_to_epoch_ms(deadline, now, sunucu_ms))
    }

    /// Oyuncuyu belirtilen koltuğa oturtur. El ortasında oturursa bir sonraki bahis aşamasında katılır.
    /// Oyuncunun bu bağlantı oturumunda kayıtlı fişi varsa onunla, yoksa başlangıç fişiyle (1000) oturur.
    pub fn otur(
        &mut self,
        koltuk: usize,
        player_id: String,
        player_name: String,
    ) -> Result<(), BjHata> {
        if koltuk >= KOLTUK_SAYISI {
            return Err(BjHata::GecersizKoltuk(koltuk));
        }
        if self.oyuncu_idleri[koltuk].is_some() {
            return Err(BjHata::KoltukDolu(koltuk));
        }
        let fis = self
            .oyuncu_fisleri
            .get(&player_id)
            .copied()
            .unwrap_or_else(|| self.masa.ayarlar().baslangic_fis);
        self.masa.otur_fisle(koltuk, fis)?;
        self.oyuncu_fisleri.insert(player_id.clone(), fis);
        self.oyuncu_idleri[koltuk] = Some(player_id);
        self.oyuncu_adlari[koltuk] = Some(player_name);
        self.ayrilan_koltuklar[koltuk] = None;
        self.odeme_ayrilan_koltuklar[koltuk] = None;
        self.kopma_zamani[koltuk] = None;
        self.dusmus[koltuk] = false;
        Ok(())
    }

    /// Belirtilen koltuktaki oyuncuyu kaldırır; aktif eldeyse kural motoru eli otomatik `Dur` yapar.
    pub fn kalk<R: Rng + ?Sized>(
        &mut self,
        koltuk: usize,
        rng: &mut R,
        now: Instant,
    ) -> Result<(), BjHata> {
        if koltuk >= KOLTUK_SAYISI {
            return Err(BjHata::GecersizKoltuk(koltuk));
        }
        if self.oyuncu_idleri[koltuk].is_none() {
            return Err(BjHata::KoltukBos(koltuk));
        }
        let prev_asama = self.masa.asama();
        let prev_sira = self.masa.sira();

        // Bahis aşamasında (dağıtım öncesi) konulan bahis kalkınca iade edilir; aktif elde bahis oyunda kalır.
        let (kayit_fisi, aktif_elde) = match self.masa.gorunum(None).koltuklar[koltuk].as_ref() {
            Some(k) => {
                let fis = if prev_asama == Asama::Bahis && k.eller.is_empty() {
                    k.fis.saturating_add(k.bahis)
                } else {
                    k.fis
                };
                (Some(fis), !k.eller.is_empty())
            }
            None => (None, false),
        };

        self.masa.kalk(koltuk)?;
        let pid = self.oyuncu_idleri[koltuk].take();
        let ad = self.oyuncu_adlari[koltuk].take();
        self.kopma_zamani[koltuk] = None;
        self.dusmus[koltuk] = false;

        if let (Some(pid_ref), Some(fis)) = (pid.as_ref(), kayit_fisi) {
            self.oyuncu_fisleri.insert(pid_ref.clone(), fis);
        }

        if aktif_elde {
            if let (Some(id), Some(ad)) = (pid, ad) {
                self.ayrilan_koltuklar[koltuk] = Some(AyrilanKoltuk {
                    id,
                    ad,
                    sunucudan_ayrildi: false,
                });
            }
        } else {
            self.ayrilan_koltuklar[koltuk] = None;
        }

        if self.odeme_bitis.is_none() {
            if prev_asama == Asama::Bahis && !self.herhangi_bahis_var() {
                self.bahis_bitis = None;
            }
            self.kopuk_siralari_ilerlet(prev_asama, prev_sira, false, rng, now);
        }
        Ok(())
    }

    /// Oyuncu sunucudan tamamen ayrıldığında (`World::remove_player`) fiş kaydını siler.
    pub fn oyuncu_ayrildi(&mut self, player_id: &str) {
        self.oyuncu_fisleri.remove(player_id);
        for slot in &mut self.ayrilan_koltuklar {
            if let Some(ak) = slot.as_mut() {
                if ak.id == player_id {
                    ak.sunucudan_ayrildi = true;
                }
            }
        }
    }

    /// Oyuncunun kayıtlı oturum fişini döndürür (henüz oturmadıysa veya ayrıldıysa `None`).
    #[allow(dead_code)]
    pub fn kayitli_fis(&self, player_id: &str) -> Option<u64> {
        self.oyuncu_fisleri.get(player_id).copied()
    }

    /// Oyuncu kimliğine göre masadan kaldırır; koltukta değilse `None` döner.
    pub fn kalk_oyuncu<R: Rng + ?Sized>(
        &mut self,
        player_id: &str,
        rng: &mut R,
        now: Instant,
    ) -> Option<usize> {
        let koltuk = self.seat_of(player_id)?;
        let _ = self.kalk(koltuk, rng, now);
        Some(koltuk)
    }

    /// Bahis aşamasında bahis koyar. İlk bahis geldiğinde 15 sn'lik bahis geri sayımını başlatır.
    pub fn bahis_koy(&mut self, koltuk: usize, miktar: u64, now: Instant) -> Result<(), BjHata> {
        if self.odeme_bitis.is_some() {
            return Err(BjHata::YanlisAsama {
                beklenen: Asama::Bahis,
                mevcut: Asama::Odeme,
            });
        }
        self.masa.bahis_koy(koltuk, miktar)?;
        if self.bahis_bitis.is_none() {
            self.bahis_bitis = Some(now + self.timing.bahis_suresi);
        }
        Ok(())
    }

    /// Koltuğun masadaki bahsi (oturan yoksa 0).
    pub fn mevcut_bahis(&self, koltuk: usize) -> u64 {
        self.masa
            .gorunum(None)
            .koltuklar
            .get(koltuk)
            .and_then(|k| k.as_ref())
            .map_or(0, |k| k.bahis)
    }

    /// İstemcinin hamleyi gönderirken gördüğü el (`el` indeksi, `kart` sayısı) hâlâ sıradaki el mi?
    /// Çift basış ya da süre dolarken yolda kalan hamle başka ele uygulanmasın diye denetlenir.
    pub fn hamle_guncel_mi(&self, koltuk: usize, el: usize, kart: usize) -> bool {
        let Some(sira) = self.masa.sira() else {
            return false;
        };
        sira.koltuk == koltuk
            && sira.el_indeksi == el
            && self
                .masa
                .gorunum(None)
                .koltuklar
                .get(koltuk)
                .and_then(|k| k.as_ref())
                .and_then(|k| k.eller.get(el))
                .is_some_and(|e| e.kartlar.len() == kart)
    }

    /// Sıradaki oyuncunun hamlesini uygular; krupiye sırası gelirse krupiye otomatik oynar.
    pub fn hamle<R: Rng + ?Sized>(
        &mut self,
        koltuk: usize,
        hamle: Hamle,
        rng: &mut R,
        now: Instant,
    ) -> Result<(), BjHata> {
        if self.odeme_bitis.is_some() {
            return Err(BjHata::YanlisAsama {
                beklenen: Asama::OyuncuSirasi,
                mevcut: Asama::Odeme,
            });
        }
        let prev_asama = self.masa.asama();
        let prev_sira = self.masa.sira();
        let _sonuc = self.masa.hamle(koltuk, hamle)?;
        self.kopuk_siralari_ilerlet(prev_asama, prev_sira, true, rng, now);
        Ok(())
    }

    /// Sigorta aşamasında oyuncunun kararını uygular; herkes karar verince peek / sıraya geçiş yapılır.
    pub fn sigorta<R: Rng + ?Sized>(
        &mut self,
        koltuk: usize,
        al: bool,
        rng: &mut R,
        now: Instant,
    ) -> Result<(), BjHata> {
        if self.odeme_bitis.is_some() {
            return Err(BjHata::YanlisAsama {
                beklenen: Asama::Sigorta,
                mevcut: Asama::Odeme,
            });
        }
        let prev_asama = self.masa.asama();
        let prev_sira = self.masa.sira();
        let _asama = self.masa.sigorta(koltuk, al)?;
        self.kopuk_siralari_ilerlet(prev_asama, prev_sira, false, rng, now);
        Ok(())
    }

    /// Fişi `min_bahis` altına düşmüş ve aktif eli/bahsi olmayan oyuncunun fişini 1000'e doldurur.
    pub fn yeniden_doldur(&mut self, koltuk: usize) -> Result<u64, BjHata> {
        if let Some(pid) = self.oyuncu_idleri.get(koltuk).and_then(|s| s.as_ref()) {
            if self
                .ayrilan_koltuklar
                .iter()
                .flatten()
                .any(|ak| ak.id == *pid)
            {
                return Err(BjHata::AktifBahisVar);
            }
        }
        let yeni_fis = self.masa.yeniden_doldur(koltuk)?;
        if let Some(pid) = self.oyuncu_idleri.get(koltuk).and_then(|s| s.as_ref()) {
            self.oyuncu_fisleri.insert(pid.clone(), yeni_fis);
        }
        Ok(yeni_fis)
    }

    /// Oyuncu koptuğunda koltuğunu korur; sırası kendisindeyse otomatik "dur" / sigorta=false uygular.
    pub fn kopma_isaretle<R: Rng + ?Sized>(
        &mut self,
        koltuk: usize,
        rng: &mut R,
        now: Instant,
    ) -> bool {
        if koltuk >= KOLTUK_SAYISI || self.oyuncu_idleri[koltuk].is_none() {
            return false;
        }
        self.kopma_zamani[koltuk] = Some(now);
        if self.odeme_bitis.is_some() {
            return false;
        }
        let prev_asama = self.masa.asama();
        let prev_sira = self.masa.sira();
        self.kopuk_siralari_ilerlet(prev_asama, prev_sira, false, rng, now)
    }

    /// Kopmuş oyuncu dönüş penceresinde geri bağlanınca kopma/düşme durumunu temizler.
    /// Önceden `dusmus == true` ise `true` döner (masaya güncel `bj_durum` yayını için).
    pub fn yeniden_baglandi(&mut self, koltuk: usize) -> bool {
        if koltuk >= KOLTUK_SAYISI {
            return false;
        }
        self.kopma_zamani[koltuk] = None;
        std::mem::replace(&mut self.dusmus[koltuk], false)
    }

    /// Aşama zamanlayıcılarını (bahis 15 sn, sigorta/karar 20 sn, ödeme bekleme ~4 sn) ve
    /// kopma/düşme pencerelerini (15 sn düşmüş, +30 sn koltuktan kalkış) ilerletir.
    pub fn tick<R: Rng + ?Sized>(
        &mut self,
        rng: &mut R,
        now: Instant,
        disconnect_drop: Duration,
        drop_grace: Duration,
    ) -> BjTickOutcome {
        let mut durum_degisti = false;
        let mut kaldirilanlar = Vec::new();
        let abort_after = disconnect_drop.saturating_add(drop_grace);

        // 1) Kopma / düşme kontrolü (15 sn -> dusmus=true, 15+30 sn -> kalk)
        let mut to_remove: Vec<(usize, String)> = Vec::new();
        for seat in 0..KOLTUK_SAYISI {
            let Some(disc_at) = self.kopma_zamani[seat] else {
                continue;
            };
            let elapsed = now.saturating_duration_since(disc_at);
            if elapsed >= abort_after {
                if let Some(pid) = self.oyuncu_idleri[seat].clone() {
                    to_remove.push((seat, pid));
                } else {
                    self.kopma_zamani[seat] = None;
                    self.dusmus[seat] = false;
                }
            } else if elapsed >= disconnect_drop && !self.dusmus[seat] {
                self.dusmus[seat] = true;
                durum_degisti = true;
            }
        }
        for (seat, pid) in to_remove {
            if self.kalk(seat, rng, now).is_ok() {
                kaldirilanlar.push((seat, pid));
                durum_degisti = true;
            }
        }

        // 2) Ödeme sonrası bekleme (~4 sn)
        if let Some(dl) = self.odeme_bitis {
            if now >= dl {
                self.odeme_bitis = None;
                self.odeme_ozeti = None;
                self.odeme_oyuncu_idleri = std::array::from_fn(|_| None);
                self.odeme_ayrilan_koltuklar = std::array::from_fn(|_| None);
                durum_degisti = true;
            }
            return BjTickOutcome {
                durum_degisti,
                kaldirilanlar,
            };
        }

        // 3) Bahis / Sigorta / OyuncuSirasi zamanlayıcıları
        match self.masa.asama() {
            Asama::Bahis => {
                if let Some(dl) = self.bahis_bitis {
                    if now >= dl {
                        self.bahis_bitis = None;
                        if self.masa.dagit(rng).is_ok() {
                            self.kopuk_siralari_ilerlet(Asama::Dagitim, None, false, rng, now);
                        }
                        durum_degisti = true;
                    }
                }
            }
            Asama::Sigorta => {
                if let Some(dl) = self.sira_bitis {
                    if now >= dl {
                        let prev_sira = self.masa.sira();
                        for _ in 0..KOLTUK_SAYISI {
                            if self.masa.asama() != Asama::Sigorta {
                                break;
                            }
                            if self.masa.zaman_asimi().is_err() {
                                break;
                            }
                        }
                        self.kopuk_siralari_ilerlet(Asama::Sigorta, prev_sira, false, rng, now);
                        durum_degisti = true;
                    }
                }
            }
            Asama::OyuncuSirasi => {
                if let Some(dl) = self.sira_bitis {
                    if now >= dl {
                        let prev_sira = self.masa.sira();
                        if self.masa.zaman_asimi().is_ok() {
                            self.kopuk_siralari_ilerlet(
                                Asama::OyuncuSirasi,
                                prev_sira,
                                true,
                                rng,
                                now,
                            );
                            durum_degisti = true;
                        }
                    }
                }
            }
            Asama::Krupiye => {
                if let Ok(ozet) = self.masa.krupiye_oyna(rng) {
                    self.odeme_baslat(ozet, now);
                    durum_degisti = true;
                }
            }
            Asama::Dagitim | Asama::Odeme => {}
        }

        BjTickOutcome {
            durum_degisti,
            kaldirilanlar,
        }
    }

    fn herhangi_bahis_var(&self) -> bool {
        let g = self.masa.gorunum(None);
        g.koltuklar
            .iter()
            .flatten()
            .any(|k| !k.ayrildi && k.bahis > 0)
    }

    fn odeme_baslat(&mut self, ozet: SonElOzeti, now: Instant) {
        // El ödemesi sonrası güncel fiş bakiyelerini oturum haritasına yansıt (sunucudan ayrılmış olanlar hariç).
        for ks in &ozet.sonuclar {
            if let Some(pid) = self.oyuncu_idleri[ks.koltuk].clone() {
                self.oyuncu_fisleri.insert(pid, ks.son_fis);
            } else if let Some((ak_id, sunucudan_ayrildi)) = self.ayrilan_koltuklar[ks.koltuk]
                .as_ref()
                .map(|ak| (ak.id.clone(), ak.sunucudan_ayrildi))
            {
                if !sunucudan_ayrildi {
                    if let Some(yeni_koltuk) = self.seat_of(&ak_id) {
                        let yeni_fis = self
                            .masa
                            .fis_ekle(yeni_koltuk, ks.toplam_odeme)
                            .unwrap_or(ks.son_fis);
                        self.oyuncu_fisleri.insert(ak_id, yeni_fis);
                    } else {
                        self.oyuncu_fisleri.insert(ak_id, ks.son_fis);
                    }
                }
            }
        }

        self.bahis_bitis = None;
        self.sira_bitis = None;
        self.odeme_bitis = Some(now + self.timing.odeme_bekleme);
        self.odeme_oyuncu_idleri = std::array::from_fn(|i| {
            self.oyuncu_idleri[i]
                .clone()
                .or_else(|| self.ayrilan_koltuklar[i].as_ref().map(|a| a.id.clone()))
        });
        self.odeme_ayrilan_koltuklar =
            std::mem::replace(&mut self.ayrilan_koltuklar, std::array::from_fn(|_| None));
        self.odeme_ozeti = Some(ozet);
    }

    /// Kopmuş oyuncuların sırasını otomatik ilerletir (`Sigorta` -> `false`, `OyuncuSirasi` -> `Dur`),
    /// ardından krupiye/ödeme geçişlerini ve karar zamanlayıcısını günceller.
    fn kopuk_siralari_ilerlet<R: Rng + ?Sized>(
        &mut self,
        prev_asama: Asama,
        prev_sira: Option<Sira>,
        force_reset_turn_timer: bool,
        rng: &mut R,
        now: Instant,
    ) -> bool {
        let mut degisti = false;
        // Güvenlik üst sınırı: en fazla 5 koltuk × 2 el + 5 sigorta
        for _ in 0..(KOLTUK_SAYISI * 3 + 2) {
            match self.masa.asama() {
                Asama::Sigorta => {
                    let g = self.masa.gorunum(None);
                    let mut adim = false;
                    for seat in 0..KOLTUK_SAYISI {
                        if self.kopma_zamani[seat].is_none() {
                            continue;
                        }
                        if let Some(kg) = g.koltuklar[seat].as_ref() {
                            if !kg.eller.is_empty() && kg.sigorta_karari.is_none() {
                                if self.masa.sigorta(seat, false).is_ok() {
                                    degisti = true;
                                    adim = true;
                                    break;
                                }
                            }
                        }
                    }
                    if !adim {
                        break;
                    }
                }
                Asama::OyuncuSirasi => {
                    let Some(sira) = self.masa.sira() else {
                        break;
                    };
                    if self.kopma_zamani[sira.koltuk].is_some() {
                        if self.masa.zaman_asimi().is_ok() {
                            degisti = true;
                            continue;
                        }
                    }
                    break;
                }
                _ => break,
            }
        }

        if self.masa.asama() == Asama::Krupiye {
            if let Ok(ozet) = self.masa.krupiye_oyna(rng) {
                self.odeme_baslat(ozet, now);
                return true;
            }
        }

        if prev_asama != Asama::Bahis && self.masa.asama() == Asama::Bahis {
            if let Some(ozet) = self.masa.son_el_sonuclari().cloned() {
                self.odeme_baslat(ozet, now);
                return true;
            }
        }

        match self.masa.asama() {
            Asama::Sigorta => {
                if prev_asama != Asama::Sigorta || self.sira_bitis.is_none() {
                    self.sira_bitis = Some(now + self.timing.sigorta_suresi);
                }
            }
            Asama::OyuncuSirasi => {
                if force_reset_turn_timer
                    || degisti
                    || prev_asama != Asama::OyuncuSirasi
                    || self.masa.sira() != prev_sira
                    || self.sira_bitis.is_none()
                {
                    self.sira_bitis = Some(now + self.timing.karar_suresi);
                }
            }
            Asama::Bahis => {
                self.sira_bitis = None;
            }
            Asama::Dagitim | Asama::Krupiye | Asama::Odeme => {}
        }

        degisti
    }

    pub fn oyuncu_bilgileri(&self) -> [Option<BjOyuncuBilgi<'_>>; KOLTUK_SAYISI] {
        std::array::from_fn(|i| {
            let id = self.oyuncu_idleri[i].as_deref()?;
            let ad = self.oyuncu_adlari[i].as_deref()?;
            Some(BjOyuncuBilgi { id, ad })
        })
    }

    /// İstemci `RAPOR-ISTEMCI-2` / `blackjack-flow.js` taslağıyla birebir uyumlu görünüm ve izinli hamleleri üretir.
    /// Krupiyenin kapalı kartı ödeme aşamasına kadar asla serileştirilmez (`null`).
    pub fn build_gorunum(
        &self,
        izleyen: Option<usize>,
        now: Instant,
        sunucu_ms: u64,
    ) -> (BjGorunumDto, Vec<Hamle>) {
        let bitis_ms = self.bitis_ms(now, sunucu_ms);
        let g = self.masa.gorunum(izleyen);
        let ayarlar = BjAyarlarDto {
            min_bahis: g.ayarlar.min_bahis,
            max_bahis: g.ayarlar.max_bahis,
        };

        if let Some(ref ozet) = self.odeme_ozeti {
            let krupiye = BjKrupiyeDto {
                kartlar: ozet.krupiye_kartlari.iter().copied().map(Some).collect(),
                toplam: Some(ozet.krupiye_deger.toplam),
            };
            let koltuklar = std::array::from_fn(|i| {
                if let (Some(id), Some(ad)) =
                    (self.oyuncu_idleri[i].as_ref(), self.oyuncu_adlari[i].as_ref())
                {
                    let fis = g.koltuklar[i].as_ref().map(|k| k.fis).unwrap_or(0);
                    let eslesen_sonuc = if self.odeme_oyuncu_idleri[i].as_deref() == Some(id.as_str()) {
                        ozet.sonuclar.iter().find(|s| s.koltuk == i)
                    } else {
                        None
                    };

                    if let Some(ks) = eslesen_sonuc {
                        let eller = ks
                            .eller
                            .iter()
                            .map(|el_s| BjElDto {
                                kartlar: el_s.kartlar.clone(),
                                toplam: el_s.deger.toplam,
                                yumusak: el_s.deger.yumusak,
                                durum: el_sonuc_durumu_str(el_s),
                                bahis: el_s.bahis,
                            })
                            .collect();
                        let bahis = ks.taban_bahis;
                        let sigorta = if ks.sigorta_bahsi > 0 {
                            Some(ks.sigorta_bahsi)
                        } else {
                            None
                        };
                        Some(BjKoltukDto {
                            id: id.clone(),
                            ad: ad.clone(),
                            fis,
                            bahis,
                            sigorta,
                            eller,
                            son_net: Some(ks.net_kazanc),
                            ayrildi: false,
                        })
                    } else {
                        Some(BjKoltukDto {
                            id: id.clone(),
                            ad: ad.clone(),
                            fis,
                            bahis: 0,
                            sigorta: None,
                            eller: Vec::new(),
                            son_net: None,
                            ayrildi: false,
                        })
                    }
                } else if let Some(ak) = self.odeme_ayrilan_koltuklar[i].as_ref() {
                    let ks = ozet.sonuclar.iter().find(|s| s.koltuk == i)?;
                    let eller = ks
                        .eller
                        .iter()
                        .map(|el_s| BjElDto {
                            kartlar: el_s.kartlar.clone(),
                            toplam: el_s.deger.toplam,
                            yumusak: el_s.deger.yumusak,
                            durum: el_sonuc_durumu_str(el_s),
                            bahis: el_s.bahis,
                        })
                        .collect();
                    let sigorta = if ks.sigorta_bahsi > 0 {
                        Some(ks.sigorta_bahsi)
                    } else {
                        None
                    };
                    Some(BjKoltukDto {
                        id: ak.id.clone(),
                        ad: ak.ad.clone(),
                        fis: ks.son_fis,
                        bahis: ks.taban_bahis,
                        sigorta,
                        eller,
                        son_net: Some(ks.net_kazanc),
                        ayrildi: true,
                    })
                } else {
                    None
                }
            });

            return (
                BjGorunumDto {
                    asama: Asama::Odeme,
                    sira: None,
                    krupiye,
                    koltuklar,
                    kalan_kart: g.kalan_kart_sayisi,
                    ayarlar,
                    bitis_ms,
                    sunucu_ms,
                },
                Vec::new(),
            );
        }

        let asama = g.asama;
        let sira = g.sira.map(|s| BjSiraDto {
            koltuk: s.koltuk,
            el: s.el_indeksi,
        });

        // Savunmacı gizlilik: ödeme aşamasına kadar kapalı kart kesinlikle `None` (`null`).
        let mut krupiye_kartlar = Vec::new();
        if let Some(acik) = g.krupiye.acik_kart {
            krupiye_kartlar.push(Some(acik));
        }
        if g.krupiye.kapali_kart_var {
            let kapali = if matches!(asama, Asama::Krupiye | Asama::Odeme) {
                g.krupiye.kapali_kart
            } else {
                None
            };
            krupiye_kartlar.push(kapali);
        }
        if matches!(asama, Asama::Krupiye | Asama::Odeme) {
            for &ek in &g.krupiye.ek_kartlar {
                krupiye_kartlar.push(Some(ek));
            }
        }
        let krupiye_toplam = if krupiye_kartlar.is_empty() {
            None
        } else {
            Some(g.krupiye.gorunen_deger.toplam)
        };
        let krupiye = BjKrupiyeDto {
            kartlar: krupiye_kartlar,
            toplam: krupiye_toplam,
        };

        let koltuklar = std::array::from_fn(|i| {
            let kg = g.koltuklar[i].as_ref()?;
            let (id, ad, ayrildi) = if let (Some(id), Some(ad)) =
                (self.oyuncu_idleri[i].as_ref(), self.oyuncu_adlari[i].as_ref())
            {
                (id, ad, kg.ayrildi)
            } else if kg.ayrildi {
                let ak = self.ayrilan_koltuklar[i].as_ref()?;
                (&ak.id, &ak.ad, true)
            } else {
                return None;
            };
            let sigorta = match kg.sigorta_karari {
                None => None,
                Some(false) => Some(0),
                Some(true) => Some(kg.sigorta_bahsi),
            };
            let eller = kg
                .eller
                .iter()
                .map(|el| BjElDto {
                    kartlar: el.kartlar.clone(),
                    toplam: el.deger.toplam,
                    yumusak: el.deger.yumusak,
                    durum: el_durumu_str(el.durum, el.ikiye_katlandi),
                    bahis: el.bahis,
                })
                .collect();
            Some(BjKoltukDto {
                id: id.clone(),
                ad: ad.clone(),
                fis: kg.fis,
                bahis: kg.bahis,
                sigorta,
                eller,
                son_net: None,
                ayrildi,
            })
        });

        let gorunum = BjGorunumDto {
            asama,
            sira,
            krupiye,
            koltuklar,
            kalan_kart: g.kalan_kart_sayisi,
            ayarlar,
            bitis_ms,
            sunucu_ms,
        };
        (gorunum, g.izinli_hamleler)
    }

    pub fn durum_mesaji(
        &self,
        izleyen: Option<usize>,
        now: Instant,
        sunucu_ms: u64,
    ) -> BjDurumMsg<'_> {
        let (gorunum, izinli_hamleler) = self.build_gorunum(izleyen, now, sunucu_ms);
        let bitis_ms = gorunum.bitis_ms;
        BjDurumMsg {
            t: "bj_durum",
            gorunum,
            oyuncular: self.oyuncu_bilgileri(),
            dusmus: self.dusmus,
            izinli_hamleler,
            benim_koltugum: izleyen,
            bitis_ms,
            sunucu_ms,
        }
    }
}

fn el_durumu_str(durum: ElDurumu, ikiye_katlandi: bool) -> &'static str {
    match durum {
        ElDurumu::Aktif => "Oynuyor",
        ElDurumu::Patladi => "Patladi",
        ElDurumu::Blackjack => "Blackjack",
        ElDurumu::Durdu => {
            if ikiye_katlandi {
                "IkiyeKatladi"
            } else {
                "Durdu"
            }
        }
    }
}

fn el_sonuc_durumu_str(el: &ElSonucu) -> &'static str {
    // Krupiyeyle berabere kalan blackjack de "Blackjack" gider; istemci sonucu bu durumdan çıkarır.
    if el.deger.blackjack {
        return "Blackjack";
    }
    match el.sonuc {
        ElSonucTuru::Patladi => "Patladi",
        ElSonucTuru::Blackjack => "Blackjack",
        ElSonucTuru::Kazandi | ElSonucTuru::Berabere | ElSonucTuru::Kaybetti => {
            if el.ikiye_katlandi {
                "IkiyeKatladi"
            } else {
                "Durdu"
            }
        }
    }
}

pub fn bj_hata_kodu_ve_mesaji(err: &BjHata) -> (&'static str, String) {
    match err {
        BjHata::GecersizKoltuk(_) => ("gecersiz_koltuk", "Geçersiz koltuk numarası.".to_owned()),
        BjHata::KoltukDolu(_) => ("koltuk_dolu", "Bu koltuk dolu.".to_owned()),
        BjHata::KoltukBosaliyor(_) => ("koltuk_bosaliyor", "El bitince boşalır.".to_owned()),
        BjHata::KoltukBos(_) => ("koltuk_bos", "Bu koltukta oturmuyorsun.".to_owned()),
        BjHata::SiraSendeDegil { .. } => ("sira_sende_degil", "Sıra sende değil.".to_owned()),
        BjHata::YanlisAsama { .. } => (
            "yanlis_asama",
            "Bu işlem şu anki aşamada yapılamaz.".to_owned(),
        ),
        BjHata::GecersizBahis { min, max, .. } => (
            "gecersiz_bahis",
            format!("Bahis {min} ile {max} fiş arasında olmalıdır."),
        ),
        BjHata::YetersizFis { mevcut, gereken } => (
            "yetersiz_fis",
            format!("Yetersiz fiş (mevcut: {mevcut}, gereken: {gereken})."),
        ),
        BjHata::BahisYok => (
            "bahis_yok",
            "Dağıtım için en az bir bahis gerekli.".to_owned(),
        ),
        BjHata::ElAktifDegil(_) => ("el_aktif_degil", "Bu elde aktif değilsin.".to_owned()),
        BjHata::BolmeYok => ("bolme_yok", "Bu el bölünemez.".to_owned()),
        BjHata::IkiyeKatlamaYok => (
            "ikiye_katlama_yok",
            "Bu elde ikiye katlama yapılamaz.".to_owned(),
        ),
        BjHata::SigortaYok => ("sigorta_yok", "Bu bahis için sigorta alınamaz.".to_owned()),
        BjHata::SigortaZatenKararVerildi(_) => (
            "sigorta_karar_verildi",
            "Sigorta kararını zaten verdin.".to_owned(),
        ),
        BjHata::AktifBahisVar => (
            "aktif_bahis_var",
            "Aktif bahis veya el varken yeniden dolum yapılamaz.".to_owned(),
        ),
        BjHata::YenidenDolumGereksiz => (
            "yeniden_dolum_gereksiz",
            "Fişin yeterli olduğu için yeniden dolum gerekmez.".to_owned(),
        ),
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct BjSiraDto {
    pub koltuk: usize,
    pub el: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct BjKrupiyeDto {
    pub kartlar: Vec<Option<Kart>>,
    pub toplam: Option<u8>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BjElDto {
    pub kartlar: Vec<Kart>,
    pub toplam: u8,
    pub yumusak: bool,
    pub durum: &'static str,
    pub bahis: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BjKoltukDto {
    pub id: String,
    pub ad: String,
    pub fis: u64,
    pub bahis: u64,
    pub sigorta: Option<u64>,
    pub eller: Vec<BjElDto>,
    pub son_net: Option<i64>,
    pub ayrildi: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct BjAyarlarDto {
    pub min_bahis: u64,
    pub max_bahis: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BjGorunumDto {
    pub asama: Asama,
    pub sira: Option<BjSiraDto>,
    pub krupiye: BjKrupiyeDto,
    pub koltuklar: [Option<BjKoltukDto>; KOLTUK_SAYISI],
    pub kalan_kart: usize,
    pub ayarlar: BjAyarlarDto,
    pub bitis_ms: Option<u64>,
    pub sunucu_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BjOyuncuBilgi<'a> {
    pub id: &'a str,
    pub ad: &'a str,
}

#[derive(Serialize)]
pub struct BjDurumMsg<'a> {
    pub t: &'static str,
    pub gorunum: BjGorunumDto,
    pub oyuncular: [Option<BjOyuncuBilgi<'a>>; KOLTUK_SAYISI],
    pub dusmus: [bool; KOLTUK_SAYISI],
    pub izinli_hamleler: Vec<Hamle>,
    pub benim_koltugum: Option<usize>,
    pub bitis_ms: Option<u64>,
    pub sunucu_ms: u64,
}

#[derive(Serialize)]
pub struct BjHataMsg<'a> {
    pub t: &'static str,
    pub kod: &'static str,
    pub mesaj: &'a str,
}

#[cfg(test)]
mod tests {
    use super::*;
    use blackjack_kural::{Ayakkabi, Renk, Rutbe};
    use rand::rngs::mock::StepRng;

    fn k(renk: Renk, rutbe: Rutbe) -> Kart {
        Kart::yeni(renk, rutbe)
    }

    #[test]
    fn tabure_sabitleri_istemci_formuluyle_birebir_eslesir() {
        let acilar_deg = [-60.0_f64, -30.0, 0.0, 30.0, 60.0];
        for (i, deg) in acilar_deg.into_iter().enumerate() {
            let a = deg.to_radians();
            let beklenen_x = -19.5 + 1.85 * a.cos();
            let beklenen_z = 1.5 + 1.85 * a.sin();
            let beklenen_ry = -FRAC_PI_2 - a;
            let s = BLACKJACK_SEATS[i];
            assert!(
                (s.x - beklenen_x).abs() < 1e-12,
                "koltuk {i} x sapması: {} vs {beklenen_x}",
                s.x
            );
            assert!(
                (s.z - beklenen_z).abs() < 1e-12,
                "koltuk {i} z sapması: {} vs {beklenen_z}",
                s.z
            );
            assert!(
                (s.ry - beklenen_ry).abs() < 1e-12,
                "koltuk {i} ry sapması: {} vs {beklenen_ry}",
                s.ry
            );
            // Yüz gerçekten masa düz kenar merkezine (-19.5, 1.5) bakar:
            let look_ry = (-19.5 - s.x).atan2(1.5 - s.z);
            assert!(
                (s.ry - look_ry).abs() < 1e-12,
                "koltuk {i} bakış yönü uyuşmuyor: {} vs {look_ry}",
                s.ry
            );
        }
    }

    #[test]
    fn otur_kalk_ve_el_ortasi_katilim_sonraki_elde_girer() {
        let now = Instant::now();
        let mut rng = StepRng::new(1, 7);
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                k(Renk::Maca, Rutbe::Dokuz), // k0 kart 1
                k(Renk::Kupa, Rutbe::Yedi),  // krupiye açık (7)
                k(Renk::Karo, Rutbe::Dokuz), // k0 kart 2 -> 18
                k(Renk::Sinek, Rutbe::On),   // krupiye kapalı (10 -> 17)
            ],
            6,
        );
        let mut session =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());

        session.otur(0, "p1".to_owned(), "Ali".to_owned()).expect("k0 otur");
        assert!(matches!(
            session.otur(0, "p2".to_owned(), "Veli".to_owned()),
            Err(BjHata::KoltukDolu(0))
        ));
        assert!(matches!(
            session.otur(5, "p2".to_owned(), "Veli".to_owned()),
            Err(BjHata::GecersizKoltuk(5))
        ));

        // Bahis koyup kalkınca bahis zamanlayıcısı sıfırlanır ve koltuk boşalır
        session.bahis_koy(0, 100, now).expect("bahis");
        assert!(session.bahis_bitis.is_some());
        session.kalk(0, &mut rng, now).expect("kalk");
        assert!(session.bahis_bitis.is_none());
        assert_eq!(session.seat_of("p1"), None);

        // Tekrar otur, bahis koy, 15 sn sonra dağıt
        session.otur(0, "p1".to_owned(), "Ali".to_owned()).expect("k0 tekrar");
        session.bahis_koy(0, 100, now).expect("bahis2");
        let t_deal = now + BJ_BAHIS_SURESI;
        let tick = session.tick(
            &mut rng,
            t_deal,
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert!(tick.durum_degisti);
        assert_eq!(session.etkin_asama(), Asama::OyuncuSirasi);

        // El ortasında oturan oyuncu bu elde oynamaz (elleri boş)
        session.otur(2, "p2".to_owned(), "Veli".to_owned()).expect("el ortası otur");
        let (g, _) = session.build_gorunum(Some(2), t_deal, 1000);
        let k2 = g.koltuklar[2].as_ref().expect("koltuk 2 görünmeli");
        assert!(k2.eller.is_empty());
        assert_eq!(k2.fis, 1000);

        // p1 Dur -> krupiye 17'de durur -> p1 18 ile kazanır (+100 net) -> Odeme aşaması (4 sn)
        session.hamle(0, Hamle::Dur, &mut rng, t_deal).expect("p1 dur");
        assert_eq!(session.etkin_asama(), Asama::Odeme);
        let (g_odeme, _) = session.build_gorunum(Some(0), t_deal, 1000);
        assert_eq!(g_odeme.koltuklar[0].as_ref().unwrap().son_net, Some(100));
        assert_eq!(g_odeme.koltuklar[0].as_ref().unwrap().fis, 1100);
        assert_eq!(g_odeme.koltuklar[2].as_ref().unwrap().son_net, None);

        // 4 sn sonra yeni Bahis aşaması: artık p2 de bahis koyabilir
        let t_next = t_deal + BJ_ODEME_BEKLEME;
        let tick2 = session.tick(
            &mut rng,
            t_next,
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert!(tick2.durum_degisti);
        assert_eq!(session.etkin_asama(), Asama::Bahis);
        session.bahis_koy(2, 50, t_next).expect("p2 sonraki elde bahis koyar");
    }

    #[test]
    fn iki_oyuncu_tam_el_sabit_ayakkabi() {
        let t0 = Instant::now();
        let mut rng = StepRng::new(42, 13);
        // Dağıtım sırası: p1(1), p2(1), krupiye açık, p1(2), p2(2), krupiye kapalı, ardından çekilenler
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                k(Renk::Maca, Rutbe::Alti),   // p1 kart 1 (6)
                k(Renk::Kupa, Rutbe::On),     // p2 kart 1 (10)
                k(Renk::Karo, Rutbe::Alti),   // krupiye açık (6)
                k(Renk::Sinek, Rutbe::Bes),   // p1 kart 2 (5 -> 11)
                k(Renk::Maca, Rutbe::Dokuz),  // p2 kart 2 (9 -> 19)
                k(Renk::Kupa, Rutbe::Dokuz),  // krupiye kapalı (9 -> 15)
                k(Renk::Karo, Rutbe::Papaz),  // p1 KartCek (10 -> 21, otomatik Dur!)
                k(Renk::Sinek, Rutbe::Uc),    // krupiye çeker (3 -> 18, S17 durur)
            ],
            6,
        );
        let mut session =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());

        session.otur(0, "p1".to_owned(), "Ali".to_owned()).unwrap();
        session.otur(1, "p2".to_owned(), "Veli".to_owned()).unwrap();
        session.otur(2, "p3".to_owned(), "Bahissiz".to_owned()).unwrap();

        session.bahis_koy(0, 100, t0).unwrap();
        session.bahis_koy(1, 200, t0 + Duration::from_secs(2)).unwrap();

        // 14. sn'de henüz dağıtılmaz
        let early = session.tick(
            &mut rng,
            t0 + Duration::from_secs(14),
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert!(!early.durum_degisti);
        assert_eq!(session.etkin_asama(), Asama::Bahis);

        // 15. sn'de dağıtım yapılır; bahis koymayan p3 o eli oynamaz
        let t_deal = t0 + BJ_BAHIS_SURESI;
        let deal_tick = session.tick(
            &mut rng,
            t_deal,
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert!(deal_tick.durum_degisti);
        assert_eq!(session.etkin_asama(), Asama::OyuncuSirasi);
        assert_eq!(session.masa.sira(), Some(Sira { koltuk: 0, el_indeksi: 0 }));

        // p2 kendi sırası değilken hamle yapamaz
        assert!(matches!(
            session.hamle(1, Hamle::Dur, &mut rng, t_deal),
            Err(BjHata::SiraSendeDegil { .. })
        ));

        // p1 KartCek -> 11 + 10 = 21 -> sıra otomatik p2'ye geçer
        session.hamle(0, Hamle::KartCek, &mut rng, t_deal + Duration::from_secs(1)).unwrap();
        assert_eq!(session.masa.sira(), Some(Sira { koltuk: 1, el_indeksi: 0 }));

        // p2 Dur (19) -> krupiye 15'ten 3 çeker = 18 -> her iki oyuncu da kazanır!
        let t_p2 = t_deal + Duration::from_secs(3);
        session.hamle(1, Hamle::Dur, &mut rng, t_p2).unwrap();
        assert_eq!(session.etkin_asama(), Asama::Odeme);

        let (g, _) = session.build_gorunum(Some(0), t_p2, 5000);
        assert_eq!(g.asama, Asama::Odeme);
        assert_eq!(g.krupiye.toplam, Some(18));
        assert_eq!(g.krupiye.kartlar.len(), 3);
        assert!(g.krupiye.kartlar.iter().all(Option::is_some));
        assert_eq!(g.koltuklar[0].as_ref().unwrap().fis, 1100);
        assert_eq!(g.koltuklar[0].as_ref().unwrap().son_net, Some(100));
        assert_eq!(g.koltuklar[1].as_ref().unwrap().fis, 1200);
        assert_eq!(g.koltuklar[1].as_ref().unwrap().son_net, Some(200));
        assert!(g.koltuklar[2].as_ref().unwrap().eller.is_empty());
        assert_eq!(g.koltuklar[2].as_ref().unwrap().fis, 1000);
        assert_eq!(g.koltuklar[2].as_ref().unwrap().son_net, None);
    }

    #[test]
    fn karar_zaman_asimi_dur_yapar_ve_kapali_kart_asla_sizmaz() {
        let t0 = Instant::now();
        let mut rng = StepRng::new(11, 3);
        // Kapalı kart benzersiz: Sinek Kiz (başka hiçbir yerde yok)
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                k(Renk::Maca, Rutbe::Sekiz), // p1 kart 1
                k(Renk::Kupa, Rutbe::Yedi),  // krupiye açık (7)
                k(Renk::Karo, Rutbe::Dokuz), // p1 kart 2 -> 17
                k(Renk::Sinek, Rutbe::Kiz),  // krupiye kapalı (Sinek Kiz -> 17)
            ],
            6,
        );
        let mut session =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());
        session.otur(0, "p1".to_owned(), "Ali".to_owned()).unwrap();
        session.bahis_koy(0, 100, t0).unwrap();

        let t_deal = t0 + BJ_BAHIS_SURESI;
        session.tick(
            &mut rng,
            t_deal,
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert_eq!(session.etkin_asama(), Asama::OyuncuSirasi);

        // Oyuncu ve izleyici görünümlerinde kapalı kart asla serileştirilmez
        for izleyen in [Some(0), None] {
            let msg = session.durum_mesaji(izleyen, t_deal, 10_000);
            let raw = serde_json::to_string(&msg).expect("bj_durum JSON");
            assert!(
                !raw.contains("Kiz"),
                "kapalı kart (Kiz) ödeme öncesi JSON'a sızdı: {raw}"
            );
            let val: serde_json::Value = serde_json::from_str(&raw).unwrap();
            assert_eq!(val["gorunum"]["krupiye"]["kartlar"].as_array().unwrap().len(), 2);
            assert!(val["gorunum"]["krupiye"]["kartlar"][0].is_object());
            assert!(val["gorunum"]["krupiye"]["kartlar"][1].is_null());
            assert_eq!(val["gorunum"]["krupiye"]["toplam"], 7);
        }

        // 19 sn'de zaman aşımı olmaz
        assert!(
            !session
                .tick(
                    &mut rng,
                    t_deal + Duration::from_secs(19),
                    Duration::from_secs(15),
                    Duration::from_secs(30),
                )
                .durum_degisti
        );

        // 20 sn'de zaman aşımı -> otomatik Dur -> krupiye 17 ile berabere -> Odeme aşamasında kapalı kart açılır
        let t_timeout = t_deal + BJ_KARAR_SURESI;
        let out = session.tick(
            &mut rng,
            t_timeout,
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert!(out.durum_degisti);
        assert_eq!(session.etkin_asama(), Asama::Odeme);

        let msg_odeme = session.durum_mesaji(Some(0), t_timeout, 30_000);
        let raw_odeme = serde_json::to_string(&msg_odeme).unwrap();
        assert!(raw_odeme.contains("Kiz"), "ödeme aşamasında kapalı kart görünmeli");
        let val_odeme: serde_json::Value = serde_json::from_str(&raw_odeme).unwrap();
        assert_eq!(val_odeme["gorunum"]["krupiye"]["kartlar"][1]["rutbe"], "Kiz");
        assert_eq!(val_odeme["gorunum"]["krupiye"]["toplam"], 17);
        assert_eq!(val_odeme["gorunum"]["koltuklar"][0]["son_net"], 0);
        assert_eq!(val_odeme["gorunum"]["koltuklar"][0]["fis"], 1000);
    }

    #[test]
    fn iki_blackjack_berabere_kalinca_el_durumu_blackjack_gider() {
        let now = Instant::now();
        let mut rng = StepRng::new(1, 7);
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                k(Renk::Maca, Rutbe::As),   // k0 kart 1
                k(Renk::Kupa, Rutbe::On),   // krupiye açık
                k(Renk::Karo, Rutbe::Papaz), // k0 kart 2 -> blackjack
                k(Renk::Sinek, Rutbe::As),  // krupiye kapalı -> blackjack
            ],
            6,
        );
        let mut session =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());
        session.otur(0, "p1".to_owned(), "Ali".to_owned()).expect("otur");
        session.bahis_koy(0, 100, now).expect("bahis");
        let t = now + BJ_BAHIS_SURESI;
        session.tick(&mut rng, t, Duration::from_secs(15), Duration::from_secs(30));
        assert_eq!(session.etkin_asama(), Asama::Odeme);
        let (g, _) = session.build_gorunum(Some(0), t, 0);
        let k0 = g.koltuklar[0].as_ref().expect("k0");
        assert_eq!(k0.son_net, Some(0));
        assert_eq!(k0.fis, 1000);
        assert_eq!(k0.eller[0].durum, "Blackjack");
    }

    #[test]
    fn kopma_otomatik_dur_ve_15_30_pencere_sonrasi_kalk() {
        let t0 = Instant::now();
        let mut rng = StepRng::new(9, 5);
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                k(Renk::Maca, Rutbe::On),    // p1 kart 1
                k(Renk::Kupa, Rutbe::Dokuz), // p2 kart 1
                k(Renk::Karo, Rutbe::Sekiz), // krupiye açık (8)
                k(Renk::Sinek, Rutbe::On),   // p1 kart 2 -> 20
                k(Renk::Maca, Rutbe::Dokuz), // p2 kart 2 -> 18
                k(Renk::Kupa, Rutbe::Dokuz), // krupiye kapalı (9 -> 17)
            ],
            6,
        );
        let mut session =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());
        session.otur(0, "p1".to_owned(), "Ali".to_owned()).unwrap();
        session.otur(1, "p2".to_owned(), "Veli".to_owned()).unwrap();
        session.bahis_koy(0, 100, t0).unwrap();
        session.bahis_koy(1, 100, t0).unwrap();

        let t_deal = t0 + BJ_BAHIS_SURESI;
        session.tick(
            &mut rng,
            t_deal,
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert_eq!(session.masa.sira(), Some(Sira { koltuk: 0, el_indeksi: 0 }));

        // p1 kendi sırasındayken kopar -> otomatik Dur, sıra p2'ye geçer, ama p1'in koltuğu korunur
        let t_disc = t_deal + Duration::from_secs(2);
        assert!(session.kopma_isaretle(0, &mut rng, t_disc));
        assert_eq!(session.masa.sira(), Some(Sira { koltuk: 1, el_indeksi: 0 }));
        assert_eq!(session.seat_of("p1"), Some(0));
        assert!(!session.dusmus[0]);

        // p2 Dur -> el biter, p1 20 ile kazanıp +100 fiş alır ve koltuğu hâlâ korunur
        session.hamle(1, Hamle::Dur, &mut rng, t_disc + Duration::from_secs(1)).unwrap();
        assert_eq!(session.etkin_asama(), Asama::Odeme);
        assert_eq!(session.masa.koltuk_fisi(0), Some(1100));

        // 15 sn sonra p1 dusmus=true olur, hâlâ koltuktadır
        let o15 = session.tick(
            &mut rng,
            t_disc + Duration::from_secs(15),
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert!(o15.durum_degisti);
        assert!(o15.kaldirilanlar.is_empty());
        assert!(session.dusmus[0]);
        assert_eq!(session.seat_of("p1"), Some(0));

        // 15+30 = 45 sn dolunca p1 koltuktan kaldırılır
        let o45 = session.tick(
            &mut rng,
            t_disc + Duration::from_secs(45),
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert!(o45.durum_degisti);
        assert_eq!(o45.kaldirilanlar, vec![(0, "p1".to_owned())]);
        assert_eq!(session.seat_of("p1"), None);
    }

    #[test]
    fn sigorta_zaman_asimi_20sn_ve_kapali_kart_sizmaz() {
        let t0 = Instant::now();
        let mut rng = StepRng::new(7, 11);
        // Krupiye açık kartı As, kapalı kartı benzersiz Karo Yedi (krupiye blackjack değil)
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                k(Renk::Maca, Rutbe::On),    // p1 kart 1
                k(Renk::Kupa, Rutbe::As),    // krupiye açık (As -> Sigorta aşaması!)
                k(Renk::Sinek, Rutbe::Dokuz), // p1 kart 2 (19)
                k(Renk::Karo, Rutbe::Yedi),  // krupiye kapalı (7 -> 18, benzersiz: Yedi)
            ],
            6,
        );
        let mut session =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());
        session.otur(0, "p1".to_owned(), "Ali".to_owned()).unwrap();
        session.bahis_koy(0, 100, t0).unwrap();

        let t_deal = t0 + BJ_BAHIS_SURESI;
        session.tick(
            &mut rng,
            t_deal,
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert_eq!(session.etkin_asama(), Asama::Sigorta);

        // Sigorta aşamasında kapalı kart (Yedi) JSON'a sızmamalı
        let msg = session.durum_mesaji(Some(0), t_deal, 10_000);
        let raw = serde_json::to_string(&msg).unwrap();
        assert!(!raw.contains("Yedi"), "sigorta aşamasında kapalı kart sızdı: {raw}");
        let val: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert!(val["gorunum"]["krupiye"]["kartlar"][1].is_null());
        assert_eq!(val["gorunum"]["krupiye"]["toplam"], 11);
        assert!(val["gorunum"]["koltuklar"][0]["sigorta"].is_null());

        // 19 sn'de sigorta süresi dolmaz
        assert!(
            !session
                .tick(
                    &mut rng,
                    t_deal + Duration::from_secs(19),
                    Duration::from_secs(15),
                    Duration::from_secs(30),
                )
                .durum_degisti
        );

        // 20 sn'de sigorta zaman aşımı -> al=false, OyuncuSirasi'na geçer
        let t_sig_timeout = t_deal + BJ_SIGORTA_SURESI;
        let out = session.tick(
            &mut rng,
            t_sig_timeout,
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert!(out.durum_degisti);
        assert_eq!(session.etkin_asama(), Asama::OyuncuSirasi);
        let (g, _) = session.build_gorunum(Some(0), t_sig_timeout, 30_000);
        assert_eq!(g.koltuklar[0].as_ref().unwrap().sigorta, Some(0));
    }

    #[test]
    fn el_ortasinda_kalkan_koltuk_ayrildi_gorunur_ve_oturma_reddedilir() {
        let t0 = Instant::now();
        let mut rng = StepRng::new(17, 5);
        // P0: 10 + 9 = 19, P1: 8 + 8 = 16, D: 7 + 10 = 17
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                k(Renk::Maca, Rutbe::On),
                k(Renk::Kupa, Rutbe::Sekiz),
                k(Renk::Karo, Rutbe::Yedi),
                k(Renk::Sinek, Rutbe::Dokuz),
                k(Renk::Maca, Rutbe::Sekiz),
                k(Renk::Kupa, Rutbe::On),
            ],
            6,
        );
        let mut session =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());
        session.otur(0, "p1".to_owned(), "Ali".to_owned()).unwrap();
        session.otur(1, "p2".to_owned(), "Veli".to_owned()).unwrap();
        session.bahis_koy(0, 100, t0).unwrap();
        session.bahis_koy(1, 100, t0).unwrap();

        let t_deal = t0 + BJ_BAHIS_SURESI;
        session.tick(
            &mut rng,
            t_deal,
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        assert_eq!(session.etkin_asama(), Asama::OyuncuSirasi);
        assert_eq!(session.masa.sira(), Some(Sira { koltuk: 0, el_indeksi: 0 }));

        // p1 el ortasında kalkar -> koltuk 0 ayrildi=true olarak adı ve eliyle görünür; oturma reddedilir
        session.kalk(0, &mut rng, t_deal).unwrap();
        assert_eq!(session.seat_of("p1"), None);
        assert_eq!(session.masa.sira(), Some(Sira { koltuk: 1, el_indeksi: 0 }));

        let (g, _) = session.build_gorunum(Some(1), t_deal, 1000);
        let k0 = g.koltuklar[0].as_ref().expect("ayrılan koltuk görünümde olmalı");
        assert!(k0.ayrildi);
        assert_eq!(k0.id, "p1");
        assert_eq!(k0.ad, "Ali");
        assert_eq!(k0.eller.len(), 1);
        assert_eq!(k0.eller[0].toplam, 19);
        assert_eq!(k0.eller[0].durum, "Durdu");
        assert!(!g.koltuklar[1].as_ref().unwrap().ayrildi);

        let raw = serde_json::to_string(&session.durum_mesaji(Some(1), t_deal, 1000)).unwrap();
        let val: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(val["gorunum"]["koltuklar"][0]["ayrildi"], true);
        assert_eq!(val["gorunum"]["koltuklar"][0]["ad"], "Ali");

        let err = session
            .otur(0, "p3".to_owned(), "Can".to_owned())
            .expect_err("kalkacak koltuğa oturma reddedilmeli");
        assert_eq!(err, BjHata::KoltukBosaliyor(0));
        assert_eq!(
            bj_hata_kodu_ve_mesaji(&err),
            ("koltuk_bosaliyor", "El bitince boşalır.".to_owned())
        );

        // p2 Dur -> el biter, p1 kazancı oturum fişine yansır ve ödeme görünümünde ayrildi=true görünür
        let t_end = t_deal + Duration::from_secs(1);
        session.hamle(1, Hamle::Dur, &mut rng, t_end).unwrap();
        assert_eq!(session.etkin_asama(), Asama::Odeme);
        assert_eq!(session.kayitli_fis("p1"), Some(1100));

        let (g_odeme, _) = session.build_gorunum(Some(1), t_end, 2000);
        let k0_odeme = g_odeme.koltuklar[0]
            .as_ref()
            .expect("ödeme ekranında ayrılan koltuk görünmeli");
        assert!(k0_odeme.ayrildi);
        assert_eq!(k0_odeme.ad, "Ali");
        assert_eq!(k0_odeme.son_net, Some(100));
        assert_eq!(k0_odeme.fis, 1100);

        // Ödeme beklemesi bitince koltuk 0 tamamen boşalır ve yeni oyuncu oturabilir
        let t_next = t_end + BJ_ODEME_BEKLEME;
        session.tick(
            &mut rng,
            t_next,
            Duration::from_secs(15),
            Duration::from_secs(30),
        );
        let (g_next, _) = session.build_gorunum(Some(1), t_next, 6000);
        assert!(g_next.koltuklar[0].is_none());
        session.otur(0, "p3".to_owned(), "Can".to_owned()).unwrap();
    }

    #[test]
    fn kalk_otur_fis_korunur_ve_oyuncu_ayrilinca_kayit_silinir() {
        let t0 = Instant::now();
        let mut rng = StepRng::new(23, 7);
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                // El 1 (p1 kazanır +100 -> 1100): P1=10+9=19, D=7+10=17
                k(Renk::Maca, Rutbe::On),
                k(Renk::Kupa, Rutbe::Yedi),
                k(Renk::Karo, Rutbe::Dokuz),
                k(Renk::Sinek, Rutbe::On),
                // El 2 (p1 kaybeder -200 -> 900): P1=6+9=15, D=10+9=19
                k(Renk::Maca, Rutbe::Alti),
                k(Renk::Kupa, Rutbe::On),
                k(Renk::Karo, Rutbe::Dokuz),
                k(Renk::Sinek, Rutbe::Dokuz),
                // El 3 (el ortasında sunucudan ayrılma): P1=10+9=19, P2=10+8=18, D=7+10=17
                k(Renk::Maca, Rutbe::On),
                k(Renk::Kupa, Rutbe::On),
                k(Renk::Karo, Rutbe::Yedi),
                k(Renk::Sinek, Rutbe::Dokuz),
                k(Renk::Maca, Rutbe::Sekiz),
                k(Renk::Kupa, Rutbe::On),
            ],
            6,
        );
        let mut session =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());

        // El 1: 1000 -> 1100
        session.otur(0, "p1".to_owned(), "Ali".to_owned()).unwrap();
        session.bahis_koy(0, 100, t0).unwrap();
        let t1 = t0 + BJ_BAHIS_SURESI;
        session.tick(&mut rng, t1, Duration::from_secs(15), Duration::from_secs(30));
        session.hamle(0, Hamle::Dur, &mut rng, t1).unwrap();
        let t2 = t1 + BJ_ODEME_BEKLEME;
        session.tick(&mut rng, t2, Duration::from_secs(15), Duration::from_secs(30));
        assert_eq!(session.masa.koltuk_fisi(0), Some(1100));

        // Kalkıp başka koltuğa oturunca 1100 fiş korunur
        session.kalk(0, &mut rng, t2).unwrap();
        assert_eq!(session.kayitli_fis("p1"), Some(1100));
        session.otur(2, "p1".to_owned(), "Ali".to_owned()).unwrap();
        assert_eq!(session.masa.koltuk_fisi(2), Some(1100));

        // El 2: 1100 -> 900; kalk-otur ile 1000'e sıfırlanamaz
        session.bahis_koy(2, 200, t2).unwrap();
        let t3 = t2 + BJ_BAHIS_SURESI;
        session.tick(&mut rng, t3, Duration::from_secs(15), Duration::from_secs(30));
        session.hamle(2, Hamle::Dur, &mut rng, t3).unwrap();
        let t4 = t3 + BJ_ODEME_BEKLEME;
        session.tick(&mut rng, t4, Duration::from_secs(15), Duration::from_secs(30));
        assert_eq!(session.masa.koltuk_fisi(2), Some(900));

        session.kalk(2, &mut rng, t4).unwrap();
        session.otur(0, "p1".to_owned(), "Ali".to_owned()).unwrap();
        assert_eq!(session.masa.koltuk_fisi(0), Some(900));

        // Oyuncu sunucudan tamamen ayrılınca kayıt silinir
        session.kalk(0, &mut rng, t4).unwrap();
        assert_eq!(session.kayitli_fis("p1"), Some(900));
        session.oyuncu_ayrildi("p1");
        assert_eq!(session.kayitli_fis("p1"), None);

        // Yeni bağlantıyla oturan oyuncu başlangıç fişiyle (1000) başlar
        session.otur(0, "p1".to_owned(), "Ali".to_owned()).unwrap();
        assert_eq!(session.masa.koltuk_fisi(0), Some(1000));

        // El ortasında sunucudan ayrılan oyuncunun kaydı el bitince geri eklenmez
        session.otur(1, "p2".to_owned(), "Veli".to_owned()).unwrap();
        session.bahis_koy(0, 100, t4).unwrap();
        session.bahis_koy(1, 100, t4).unwrap();
        let t5 = t4 + BJ_BAHIS_SURESI;
        session.tick(&mut rng, t5, Duration::from_secs(15), Duration::from_secs(30));

        session.kalk_oyuncu("p1", &mut rng, t5);
        session.oyuncu_ayrildi("p1");
        assert_eq!(session.kayitli_fis("p1"), None);

        session.hamle(1, Hamle::Dur, &mut rng, t5).unwrap();
        assert_eq!(session.kayitli_fis("p1"), None);
        assert_eq!(session.kayitli_fis("p2"), Some(1100));
    }

    #[test]
    fn bolunmus_ve_ikiye_katlanmis_elde_odeme_ozeti_bahsi_taban_bahis() {
        let t0 = Instant::now();
        let mut rng = StepRng::new(31, 9);
        // P0: 8 + 8 (bölünür), D: 9 + 8 (17)
        // Bölme çekişleri: el0 -> 3 (11), el1 -> 10 (18)
        // el0 ikiye katla -> 10 (21, bahis 200); el1 dur (18, bahis 100)
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                k(Renk::Maca, Rutbe::Sekiz),
                k(Renk::Kupa, Rutbe::Dokuz),
                k(Renk::Karo, Rutbe::Sekiz),
                k(Renk::Sinek, Rutbe::Sekiz),
                k(Renk::Maca, Rutbe::Uc),
                k(Renk::Kupa, Rutbe::On),
                k(Renk::Karo, Rutbe::On),
            ],
            6,
        );
        let mut session =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());
        session.otur(0, "p1".to_owned(), "Ali".to_owned()).unwrap();
        session.bahis_koy(0, 100, t0).unwrap();

        let t_deal = t0 + BJ_BAHIS_SURESI;
        session.tick(&mut rng, t_deal, Duration::from_secs(15), Duration::from_secs(30));
        assert_eq!(session.etkin_asama(), Asama::OyuncuSirasi);

        session.hamle(0, Hamle::Bol, &mut rng, t_deal).unwrap();
        session.hamle(0, Hamle::IkiyeKatla, &mut rng, t_deal).unwrap();
        session.hamle(0, Hamle::Dur, &mut rng, t_deal).unwrap();
        assert_eq!(session.etkin_asama(), Asama::Odeme);

        let (g, _) = session.build_gorunum(Some(0), t_deal, 5000);
        let k0 = g.koltuklar[0].as_ref().expect("koltuk 0 ödeme özetinde olmalı");
        assert_eq!(k0.bahis, 100, "koltuk bahsi taban bahis (100) olmalı");
        assert_eq!(k0.eller.len(), 2);
        assert_eq!(k0.eller[0].bahis, 200);
        assert_eq!(k0.eller[1].bahis, 100);
        assert_eq!(k0.son_net, Some(300));
        assert_eq!(k0.fis, 1300);
    }

    #[test]
    fn el_ortasinda_kalkan_oyuncu_yeni_koltukta_dolduramaz_el_bitince_doldurur_ve_odeme_eklenir() {
        let t0 = Instant::now();
        let mut rng = StepRng::new(41, 13);
        // p2 koltuk 4'te; p1 önce koltuk 0 -> 2, ardından koltuk 2 -> 3'e geçer.
        let ayakkabi = Ayakkabi::kartlarla(
            vec![
                // El 1 (kayıp senaryosu): P1=6+5=11 (double->5=16), P2=10+8=18, D=10+9=19
                k(Renk::Maca, Rutbe::Alti),
                k(Renk::Kupa, Rutbe::On),
                k(Renk::Karo, Rutbe::On),
                k(Renk::Sinek, Rutbe::Bes),
                k(Renk::Maca, Rutbe::Sekiz),
                k(Renk::Kupa, Rutbe::Dokuz),
                k(Renk::Karo, Rutbe::Bes), // p1 IkiyeKatla -> 16
                // El 2 (kazanç senaryosu): P1=5+6=11 (double->10=21), P2=10+8=18, D=8+9=17
                k(Renk::Sinek, Rutbe::Bes),
                k(Renk::Maca, Rutbe::On),
                k(Renk::Kupa, Rutbe::Sekiz),
                k(Renk::Karo, Rutbe::Alti),
                k(Renk::Sinek, Rutbe::Sekiz),
                k(Renk::Maca, Rutbe::Dokuz),
                k(Renk::Kupa, Rutbe::On), // p1 IkiyeKatla -> 21
            ],
            6,
        );
        let mut session =
            BlackjackSession::yeni_ayakkabiyla(Ayarlar::default(), ayakkabi, BlackjackTiming::default());

        session.otur(0, "p1".to_owned(), "Ali".to_owned()).unwrap();
        session.otur(4, "p2".to_owned(), "Veli".to_owned()).unwrap();
        session.bahis_koy(0, 500, t0).unwrap();
        session.bahis_koy(4, 100, t0).unwrap();

        let t_deal1 = t0 + BJ_BAHIS_SURESI;
        session.tick(&mut rng, t_deal1, Duration::from_secs(15), Duration::from_secs(30));
        assert_eq!(session.etkin_asama(), Asama::OyuncuSirasi);

        // El 1: p1 500 bahis üstüne ikiye katlar (fiş 0), kalkar ve boş koltuk 2'ye oturur
        session.hamle(0, Hamle::IkiyeKatla, &mut rng, t_deal1).unwrap();
        assert_eq!(session.masa.koltuk_fisi(0), Some(0));
        session.kalk(0, &mut rng, t_deal1).unwrap();
        session.otur(2, "p1".to_owned(), "Ali".to_owned()).unwrap();
        assert_eq!(session.masa.koltuk_fisi(2), Some(0));

        // El bitmeden yeniden doldurma AktifBahisVar ile reddedilmeli
        let err = session
            .yeniden_doldur(2)
            .expect_err("ayrılan koltukta aktif bahis varken yeniden doldurulamaz");
        assert_eq!(err, BjHata::AktifBahisVar);

        // p2 Dur -> el biter (p1 kaybeder, fiş hâlâ 0); ödeme sonrası yeniden doldur başarılı olmalı
        session.hamle(4, Hamle::Dur, &mut rng, t_deal1).unwrap();
        assert_eq!(session.etkin_asama(), Asama::Odeme);
        assert_eq!(session.masa.koltuk_fisi(2), Some(0));
        assert_eq!(session.yeniden_doldur(2), Ok(1000));
        assert_eq!(session.masa.koltuk_fisi(2), Some(1000));
        assert_eq!(session.kayitli_fis("p1"), Some(1000));

        // El 2: Yeni bahis aşamasına geçilir; p1 kazanırsa ödeme yeni koltuğa (3) eklenmeli
        let t_bahis2 = t_deal1 + BJ_ODEME_BEKLEME;
        session.tick(&mut rng, t_bahis2, Duration::from_secs(15), Duration::from_secs(30));
        assert_eq!(session.etkin_asama(), Asama::Bahis);

        session.bahis_koy(2, 500, t_bahis2).unwrap();
        session.bahis_koy(4, 100, t_bahis2).unwrap();
        let t_deal2 = t_bahis2 + BJ_BAHIS_SURESI;
        session.tick(&mut rng, t_deal2, Duration::from_secs(15), Duration::from_secs(30));

        session.hamle(2, Hamle::IkiyeKatla, &mut rng, t_deal2).unwrap();
        assert_eq!(session.masa.koltuk_fisi(2), Some(0));
        session.kalk(2, &mut rng, t_deal2).unwrap();
        session.otur(3, "p1".to_owned(), "Ali".to_owned()).unwrap();
        assert_eq!(
            session.yeniden_doldur(3),
            Err(BjHata::AktifBahisVar),
            "2. elde de el bitmeden doldurma engellenmeli"
        );

        session.hamle(4, Hamle::Dur, &mut rng, t_deal2).unwrap();
        assert_eq!(session.etkin_asama(), Asama::Odeme);
        assert_eq!(
            session.masa.koltuk_fisi(3),
            Some(2000),
            "kazanılan ödeme yeni koltuğa (3) eklenmiş olmalı"
        );
        assert_eq!(session.kayitli_fis("p1"), Some(2000));
        assert_eq!(
            session.yeniden_doldur(3),
            Err(BjHata::YenidenDolumGereksiz)
        );
    }
}
