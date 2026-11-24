use okey_kural::{
    Ceza, El, ElKaydi, IzleyiciGorunumu, Oyun, OyuncuGorunumu, OYUNCU_SAYISI,
};
use serde::Serialize;

/// Masada devam eden (veya yeni bitmiş) 101 Okey oturumu.
pub struct OkeySession {
    pub id: u64,
    pub el_no: u64,
    pub oyun: Oyun,
    pub el: El,
    pub oyuncu_idleri: [String; OYUNCU_SAYISI],
    pub oyuncu_adlari: [String; OYUNCU_SAYISI],
    pub sonraki_el_bekliyor: bool,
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
    pub defter: &'a DefterSnapshot,
}

#[derive(Serialize)]
pub struct OkeyDurumIzleyiciMsg<'a> {
    pub t: &'static str,
    pub masa: usize,
    pub takimli: bool,
    pub rol: &'static str,
    pub gorunum: IzleyiciGorunumu,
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
