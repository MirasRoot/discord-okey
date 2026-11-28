use std::collections::BTreeSet;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use okey_kural::{
    Bitis, Ceza, El, ElKaydi, IzleyiciGorunumu, Oyun, OyuncuGorunumu, TasId, YanciGorunumu,
    OYUNCU_SAYISI,
};
use serde::Serialize;

pub const TURN_BASE_MS_DEFAULT: u64 = 45_000;
pub const TURN_DRAW_BONUS_MS: u64 = 5_000;
pub const TURN_MELD_BONUS_MS: u64 = 10_000;
pub const DISCONNECT_DROP_MS_DEFAULT: u64 = 15_000;
pub const DROP_GRACE_MS_DEFAULT: u64 = 30_000;
pub const TEST_SURE_MS_ENV: &str = "KAHVEHANE_TEST_SURE_MS";

/// 101 Okey hamle süresi ve bağlantı/düşme pencereleri yapılandırması.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OkeyTiming {
    pub turn_base: Duration,
    pub draw_bonus: Duration,
    pub meld_bonus: Duration,
    pub disconnect_drop: Duration,
    pub drop_grace: Duration,
}

impl Default for OkeyTiming {
    fn default() -> Self {
        Self {
            turn_base: Duration::from_millis(TURN_BASE_MS_DEFAULT),
            draw_bonus: Duration::from_millis(TURN_DRAW_BONUS_MS),
            meld_bonus: Duration::from_millis(TURN_MELD_BONUS_MS),
            disconnect_drop: Duration::from_millis(DISCONNECT_DROP_MS_DEFAULT),
            drop_grace: Duration::from_millis(DROP_GRACE_MS_DEFAULT),
        }
    }
}

impl OkeyTiming {
    /// Prod'da varsayılan kurallar geçerlidir; yalnız `KAHVEHANE_TEST_SURE_MS` verilirse taban hamle süresi kısalır.
    pub fn from_env() -> Self {
        let mut timing = Self::default();
        if let Ok(raw) = std::env::var(TEST_SURE_MS_ENV) {
            if let Ok(ms) = raw.trim().parse::<u64>() {
                if ms > 0 {
                    timing.turn_base = Duration::from_millis(ms);
                }
            }
        }
        timing
    }
}

pub fn current_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn instant_to_epoch_ms(target: Instant, now: Instant, now_ms: u64) -> u64 {
    if target >= now {
        now_ms.saturating_add(target.saturating_duration_since(now).as_millis() as u64)
    } else {
        now_ms.saturating_sub(now.saturating_duration_since(target).as_millis() as u64)
    }
}

/// Masada devam eden (veya yeni bitmiş) 101 Okey oturumu.
pub struct OkeySession {
    pub el_no: u64,
    pub oyun: Oyun,
    pub el: El,
    pub oyuncu_idleri: [String; OYUNCU_SAYISI],
    pub oyuncu_adlari: [String; OYUNCU_SAYISI],
    pub sonraki_el_bekliyor: bool,
    pub hazir: [bool; OYUNCU_SAYISI],
    pub sira_bitis: Option<Instant>,
    pub ardisik_zaman_asimi: [u8; OYUNCU_SAYISI],
    pub dusmus: [bool; OYUNCU_SAYISI],
    pub kopma_zamani: [Option<Instant>; OYUNCU_SAYISI],
    /// Yönetici tarafından eli korunarak boşaltılmış (süresiz rezerve) koltuklar.
    pub admin_kaldirdi: [bool; OYUNCU_SAYISI],
    /// Yönetici tarafından kaldırılan oyuncunun dönüş eşleştirmesi için Discord kimliği (varsa).
    pub admin_kaldirilan_discord_id: [Option<String>; OYUNCU_SAYISI],
    /// Sıra admin tarafından kaldırılmış bir koltuktayken dondurulmuş kalan hamle süresi.
    pub donmus_sira_kalan: Option<Duration>,
    /// Oyuncuların kendi ıstakasında ters çevirdiği (yüzü kapalı) taş kimlikleri; kural etkisi yok.
    pub kapali_taslar: [BTreeSet<TasId>; OYUNCU_SAYISI],
    /// Oyuncuların kendi ıstaka yuva dizilimi (en çok 30 yuva); kural etkisi yok, yalnız o koltuğun yancısına gider.
    pub istaka_dizilimleri: [Option<Vec<Option<TasId>>>; OYUNCU_SAYISI],
}

impl OkeySession {
    pub fn takimli(&self) -> bool {
        self.el.takimli()
    }

    pub fn build_defter(&self) -> DefterSnapshot {
        let el_gecmisi = self.oyun.el_gecmisi().to_vec();
        let aktif_cezalar = if self.el.bitti_mi() {
            Vec::new()
        } else {
            self.el.cezalar().to_vec()
        };
        let tamamlanan_el = self.oyun.tamamlanan_el_sayisi();
        let el_sayisi = self.oyun.el_sayisi();
        let aktif_el_no = if self.oyun.bitti_mi() {
            el_sayisi
        } else {
            (tamamlanan_el + 1).min(el_sayisi)
        };

        DefterSnapshot {
            el_sayisi,
            tamamlanan_el,
            aktif_el_no,
            takimli: self.takimli(),
            oyuncu_adlari: self.oyuncu_adlari.clone(),
            el_gecmisi,
            toplamlar: *self.oyun.toplamlar(),
            aktif_cezalar,
            siralama: self.oyun.siralama(),
            oyun_bitti: self.oyun.bitti_mi(),
            sonraki_el_bekliyor: self.sonraki_el_bekliyor,
        }
    }

    pub fn seat_of(&self, player_id: &str) -> Option<usize> {
        self.oyuncu_idleri.iter().position(|id| id == player_id)
    }

    pub fn hazir_durumu(&self) -> Option<[bool; OYUNCU_SAYISI]> {
        if self.sonraki_el_bekliyor && !self.oyun.bitti_mi() {
            Some(self.hazir)
        } else {
            None
        }
    }

    pub fn sira_bitis_ms(&self, now: Instant, sunucu_ms: u64) -> Option<u64> {
        if self.sonraki_el_bekliyor || self.oyun.bitti_mi() || self.el.bitti_mi() {
            return None;
        }
        self.sira_bitis
            .map(|deadline| instant_to_epoch_ms(deadline, now, sunucu_ms))
    }

    pub fn kapali_taslari_temizle(&mut self) {
        let eller = self.el.eller();
        for seat in 0..OYUNCU_SAYISI {
            if self.kapali_taslar[seat].is_empty() {
                continue;
            }
            self.kapali_taslar[seat]
                .retain(|tas_id| eller[seat].iter().any(|ft| ft.id == *tas_id));
        }
    }

    pub fn kapali_taslar_vec(&self, seat: usize) -> Vec<TasId> {
        self.kapali_taslar
            .get(seat)
            .map(|set| set.iter().copied().collect())
            .unwrap_or_default()
    }

    /// Saklı ıstaka dizilimlerinden artık eldeki taşlarda bulunmayan kimlikleri düşürür.
    pub fn istaka_dizilimlerini_temizle(&mut self) {
        let eller = self.el.eller();
        for seat in 0..OYUNCU_SAYISI {
            let Some(yuvalar) = self.istaka_dizilimleri[seat].as_mut() else {
                continue;
            };
            for slot in yuvalar.iter_mut() {
                if let Some(tas_id) = *slot {
                    if !eller[seat].iter().any(|ft| ft.id == tas_id) {
                        *slot = None;
                    }
                }
            }
        }
    }

    pub fn istaka_dizilimi_clone(&self, seat: usize) -> Option<Vec<Option<TasId>>> {
        self.istaka_dizilimleri.get(seat).and_then(|d| d.clone())
    }

    /// Düşme (dönüş) penceresindeki veya admin tarafından boşaltılmış dolu-rezerve koltuğu
    /// başka bir oyuncuya (veya admin_kaldirdi durumunda aynı oyuncuya) devreder.
    /// Yalnız devam eden oyunda ve `dusmus[seat]` etkin + (kopma kaydı veya admin_kaldirdi) varken çalışır;
    /// önceki oyuncu id'sini döner.
    pub fn replace_dropped_seat(
        &mut self,
        seat: usize,
        new_id: String,
        new_name: String,
        now: Instant,
        turn_base: Duration,
    ) -> Option<String> {
        if seat >= OYUNCU_SAYISI
            || self.oyun.bitti_mi()
            || !self.dusmus[seat]
            || (self.kopma_zamani[seat].is_none() && !self.admin_kaldirdi[seat])
        {
            return None;
        }
        let existing_seat = self.seat_of(&new_id);
        let same_admin_removed = self.admin_kaldirdi[seat] && existing_seat == Some(seat);
        if existing_seat.is_some() && !same_admin_removed {
            return None;
        }
        let was_admin_removed = self.admin_kaldirdi[seat];
        let old_id = std::mem::replace(&mut self.oyuncu_idleri[seat], new_id);
        self.oyuncu_adlari[seat] = new_name;
        self.dusmus[seat] = false;
        self.kopma_zamani[seat] = None;
        self.admin_kaldirdi[seat] = false;
        self.admin_kaldirilan_discord_id[seat] = None;
        self.ardisik_zaman_asimi[seat] = 0;
        if !same_admin_removed {
            self.kapali_taslar[seat].clear();
            self.istaka_dizilimleri[seat] = None;
        }
        if self.sonraki_el_bekliyor {
            if !same_admin_removed {
                self.hazir[seat] = false;
            }
        } else if !self.el.bitti_mi() && self.el.sira() == seat {
            let remaining = if was_admin_removed {
                self.donmus_sira_kalan.take().unwrap_or(turn_base)
            } else {
                turn_base
            };
            self.sira_bitis = Some(now + remaining);
        }
        Some(old_id)
    }
}

fn is_all_false(flags: &[bool; OYUNCU_SAYISI]) -> bool {
    flags.iter().all(|&b| !b)
}

#[derive(Serialize)]
pub struct DefterSnapshot {
    pub el_sayisi: usize,
    pub tamamlanan_el: usize,
    pub aktif_el_no: usize,
    pub takimli: bool,
    pub oyuncu_adlari: [String; OYUNCU_SAYISI],
    pub el_gecmisi: Vec<ElKaydi>,
    pub toplamlar: [i32; OYUNCU_SAYISI],
    pub aktif_cezalar: Vec<Ceza>,
    pub siralama: [usize; OYUNCU_SAYISI],
    pub oyun_bitti: bool,
    pub sonraki_el_bekliyor: bool,
}

#[derive(Serialize)]
pub struct OkeyDurumOyuncuMsg<'a> {
    pub t: &'static str,
    pub masa: usize,
    pub takimli: bool,
    pub rol: &'static str,
    pub gorunum: OyuncuGorunumu,
    pub kapali_taslar: Vec<TasId>,
    pub defter: &'a DefterSnapshot,
    pub sira_bitis_ms: Option<u64>,
    pub sunucu_ms: u64,
    pub dusmus: [bool; OYUNCU_SAYISI],
    #[serde(skip_serializing_if = "is_all_false")]
    pub admin_kaldirdi: [bool; OYUNCU_SAYISI],
    pub hazir: Option<[bool; OYUNCU_SAYISI]>,
}

#[derive(Serialize)]
pub struct YanciGorunumPayload {
    #[serde(flatten)]
    pub temel: YanciGorunumu,
    pub kapali_taslar: Vec<TasId>,
}

#[derive(Serialize)]
pub struct OkeyDurumYanciMsg<'a> {
    pub t: &'static str,
    pub masa: usize,
    pub takimli: bool,
    pub rol: &'static str,
    pub izlenen: usize,
    pub gorunum: YanciGorunumPayload,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub yuvalar: Option<Vec<Option<TasId>>>,
    pub defter: &'a DefterSnapshot,
    pub sira_bitis_ms: Option<u64>,
    pub sunucu_ms: u64,
    pub dusmus: [bool; OYUNCU_SAYISI],
    #[serde(skip_serializing_if = "is_all_false")]
    pub admin_kaldirdi: [bool; OYUNCU_SAYISI],
    pub hazir: Option<[bool; OYUNCU_SAYISI]>,
}

#[derive(Serialize)]
pub struct OkeyDurumIzleyiciMsg<'a> {
    pub t: &'static str,
    pub masa: usize,
    pub takimli: bool,
    pub rol: &'static str,
    pub gorunum: IzleyiciGorunumu,
    pub defter: &'a DefterSnapshot,
    pub sira_bitis_ms: Option<u64>,
    pub sunucu_ms: u64,
    pub dusmus: [bool; OYUNCU_SAYISI],
    #[serde(skip_serializing_if = "is_all_false")]
    pub admin_kaldirdi: [bool; OYUNCU_SAYISI],
    pub hazir: Option<[bool; OYUNCU_SAYISI]>,
}

#[derive(Serialize)]
pub struct OkeyElSonuMsg<'a> {
    pub t: &'static str,
    pub masa: usize,
    pub bitis: Bitis,
    pub el_puanlari: [i32; OYUNCU_SAYISI],
    pub cezalar: &'a [Ceza],
    pub toplamlar: [i32; OYUNCU_SAYISI],
    pub oyuncu_adlari: &'a [String; OYUNCU_SAYISI],
    pub hazir: [bool; OYUNCU_SAYISI],
    pub oyun_bitti: bool,
}

#[derive(Serialize)]
pub struct OkeyBozulduMsg<'a> {
    pub t: &'static str,
    pub masa: usize,
    pub neden: &'static str,
    pub oyuncu_adi: &'a str,
    pub defter: &'a DefterSnapshot,
}

#[derive(Serialize)]
pub struct OkeyHataMsg<'a> {
    pub t: &'static str,
    pub masa: usize,
    pub mesaj: &'a str,
}

#[derive(Serialize)]
pub struct OkeyBittiMsg<'a> {
    pub t: &'static str,
    pub masa: usize,
    pub takimli: bool,
    pub kazanan: usize,
    pub kazanan_adi: &'a str,
    pub siralama: [usize; OYUNCU_SAYISI],
    pub toplamlar: [i32; OYUNCU_SAYISI],
    pub oyuncu_adlari: &'a [String; OYUNCU_SAYISI],
    pub defter: &'a DefterSnapshot,
}

#[derive(Serialize)]
pub struct OkeyIptalMsg<'a> {
    pub t: &'static str,
    pub masa: usize,
    pub neden: &'a str,
}
