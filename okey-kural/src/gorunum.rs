//! Oyuncu, yancı ve izleyici için filtrelenmiş oyun görünümleri.

use serde::{Deserialize, Serialize};

use crate::dizi::Dizi;
use crate::hata::KuralHatasi;
use crate::oyun::{AcilisTuru, Ceza, El, ElDurumu, TurAsamasi, OYUNCU_SAYISI};
use crate::tas::{FizikselTas, TasDegeri, TasId};

/// Masaya açılmış bir dizinin istemciye gönderilecek görünümü.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MasaDizisiGorunumu {
    pub indeks: usize,
    pub sahip: usize,
    pub taslar: Vec<FizikselTas>,
    pub dizi: Dizi,
}

/// Masadaki herkesin (oyuncu, yancı ve izleyicilerin) görebileceği açık bilgiler.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AcikMasaBilgisi {
    pub dagitici: usize,
    pub sira: usize,
    pub tur_asamasi: TurAsamasi,
    pub durum: ElDurumu,
    pub gosterge: (TasId, TasDegeri),
    pub okey: TasDegeri,
    pub deste_sayisi: usize,
    pub el_sayilari: [usize; OYUNCU_SAYISI],
    pub acilislar: [AcilisTuru; OYUNCU_SAYISI],
    pub masa_dizileri: Vec<MasaDizisiGorunumu>,
    /// Her oyuncunun sağındaki atık yığınının en üstündeki taş.
    pub son_atiklar: [Option<FizikselTas>; OYUNCU_SAYISI],
    /// Her oyuncunun atık yığınındaki toplam taş sayısı.
    pub atik_sayilari: [usize; OYUNCU_SAYISI],
    pub cezalar: Vec<Ceza>,
}

/// Sunucunun bir oyuncuya göndereceği el görünümü.
///
/// Yalnızca oyuncunun kendi eli tam olarak içerilir; diğer oyuncuların yalnız taş sayısı vardır.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OyuncuGorunumu {
    pub oyuncu: usize,
    pub el: Vec<FizikselTas>,
    /// Oyuncunun sırasıysa ve bu turda soldan aldığı taş henüz kullanılmadıysa taş kimliği.
    pub soldan_alinan_bekleyen: Option<TasId>,
    /// Oyuncu bu turda soldan aldığı taşı şu an geri bırakabilir mi?
    pub soldan_geri_birakabilir: bool,
    /// Oyuncu bu turda soldan aldığı taşı geri bıraktı mı (tekrar soldan alamaz, desteden çekmelidir)?
    pub soldan_geri_birakti: bool,
    /// Oyuncu bu turda hatalı açma yaptı mı (bilgi amaçlı; tekrar açma kilidi uygulanmaz)?
    pub bu_turda_hatali_acti: bool,
    pub masa: AcikMasaBilgisi,
}

/// Yancıya gönderilecek görünüm: yalnızca izlediği oyuncunun eli ve açık masa bilgisi.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct YanciGorunumu {
    pub izlenen: usize,
    pub izlenen_el: Vec<FizikselTas>,
    pub masa: AcikMasaBilgisi,
}

/// Yancı olmayan izleyicilere gönderilecek görünüm: yalnızca açık masa bilgisi.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IzleyiciGorunumu {
    pub masa: AcikMasaBilgisi,
}

fn acik_masa_bilgisi(el: &El) -> AcikMasaBilgisi {
    let eller = el.eller();
    let el_sayilari = [
        eller[0].len(),
        eller[1].len(),
        eller[2].len(),
        eller[3].len(),
    ];

    let atiklar = el.atiklar();
    let son_atiklar = [
        atiklar[0].last().copied(),
        atiklar[1].last().copied(),
        atiklar[2].last().copied(),
        atiklar[3].last().copied(),
    ];
    let atik_sayilari = [
        atiklar[0].len(),
        atiklar[1].len(),
        atiklar[2].len(),
        atiklar[3].len(),
    ];

    let masa_dizileri = el
        .masa_dizileri()
        .iter()
        .enumerate()
        .map(|(indeks, md)| MasaDizisiGorunumu {
            indeks,
            sahip: md.sahip,
            taslar: md.taslar.clone(),
            dizi: md.dizi.clone(),
        })
        .collect();

    AcikMasaBilgisi {
        dagitici: el.dagitici(),
        sira: el.sira(),
        tur_asamasi: el.tur_asamasi(),
        durum: el.durum(),
        gosterge: el.gosterge(),
        okey: el.okey(),
        deste_sayisi: el.deste().len(),
        el_sayilari,
        acilislar: *el.acilislar(),
        masa_dizileri,
        son_atiklar,
        atik_sayilari,
        cezalar: el.cezalar().to_vec(),
    }
}

/// Belirtilen oyuncu için gizli bilgi sızdırmayan görünümü üretir.
pub fn gorunum(el: &El, oyuncu: usize) -> Result<OyuncuGorunumu, KuralHatasi> {
    if oyuncu >= OYUNCU_SAYISI {
        return Err(KuralHatasi::GecersizOyuncu(oyuncu));
    }

    let soldan_alinan_bekleyen = if el.sira() == oyuncu {
        el.soldan_alinan_bekleyen()
    } else {
        None
    };
    let soldan_geri_birakabilir = el.soldan_geri_birakabilir_mi(oyuncu);
    let soldan_geri_birakti = el.sira() == oyuncu && el.soldan_geri_birakti();
    let bu_turda_hatali_acti = el.sira() == oyuncu && el.bu_turda_hatali_acti();

    Ok(OyuncuGorunumu {
        oyuncu,
        el: el.eller()[oyuncu].clone(),
        soldan_alinan_bekleyen,
        soldan_geri_birakabilir,
        soldan_geri_birakti,
        bu_turda_hatali_acti,
        masa: acik_masa_bilgisi(el),
    })
}

/// Belirtilen oyuncunun yanına oturan yancı için görünümü üretir.
pub fn yanci_gorunumu(el: &El, izlenen: usize) -> Result<YanciGorunumu, KuralHatasi> {
    if izlenen >= OYUNCU_SAYISI {
        return Err(KuralHatasi::GecersizOyuncu(izlenen));
    }

    Ok(YanciGorunumu {
        izlenen,
        izlenen_el: el.eller()[izlenen].clone(),
        masa: acik_masa_bilgisi(el),
    })
}

/// Yalnız açık masa bilgisini içeren izleyici görünümünü üretir.
pub fn izleyici_gorunumu(el: &El) -> IzleyiciGorunumu {
    IzleyiciGorunumu {
        masa: acik_masa_bilgisi(el),
    }
}
