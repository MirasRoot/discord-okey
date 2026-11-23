//! Gösterge seçimi, okey taşı ve sahte okey değeri.

use rand::Rng;

use crate::hata::KuralHatasi;
use crate::tas::{Tas, TasDegeri, TasId};

/// Gösterge taşından o elin okey (joker) taşını hesaplar.
///
/// Aynı renkte bir üst sayı okeydir; gösterge 13 ise okey aynı rengin 1'idir.
pub fn okey_bul(gosterge: TasDegeri) -> Result<TasDegeri, KuralHatasi> {
    if !(1..=13).contains(&gosterge.sayi) {
        return Err(KuralHatasi::GecersizSayi(gosterge.sayi));
    }
    let okey_sayi = if gosterge.sayi == 13 {
        1
    } else {
        gosterge.sayi + 1
    };
    Ok(TasDegeri {
        renk: gosterge.renk,
        sayi: okey_sayi,
    })
}

/// Sahte okeyin temsil ettiği taş değeri: okey olan taşın kendisi.
pub const fn sahte_okey_degeri(okey: TasDegeri) -> TasDegeri {
    okey
}

/// Desteden rastgele bir gösterge taşı seçer ve desteden çıkarır.
///
/// Sahte okey seçilirse desteye geri bırakılıp normal bir taş gelene kadar yeniden seçilir.
pub fn gosterge_sec<R: Rng + ?Sized>(
    deste: &mut Vec<(TasId, Tas)>,
    rng: &mut R,
) -> Result<(TasId, TasDegeri), KuralHatasi> {
    let normal_var = deste
        .iter()
        .any(|(_, t)| matches!(t, Tas::Normal { sayi, .. } if (1..=13).contains(sayi)));
    if !normal_var {
        return Err(KuralHatasi::GostergeSecilemedi);
    }

    loop {
        let idx = rng.gen_range(0..deste.len());
        match deste[idx].1 {
            Tas::Normal { renk, sayi } if (1..=13).contains(&sayi) => {
                let (id, _) = deste.remove(idx);
                return Ok((id, TasDegeri { renk, sayi }));
            }
            // Sahte okey (veya geçersiz sayı) çıkarsa yeniden seç.
            _ => continue,
        }
    }
}
