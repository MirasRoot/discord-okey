# `okey-kural`

Standart, varyantsız **101 Okey** kural motoru (`docs/KURALLAR-101.md` tabanlı).

- Saf Rust (edition 2021), `#![forbid(unsafe_code)]`, I/O yok, ağ yok, async yok.
- Tüm geçersiz girdiler `panic` yerine `Result<_, KuralHatasi>` döndürür.
- Yalnızca `rand` ve `serde` bağımlılıklarını kullanır (`dev-dependencies`: `rand_chacha`).

## Modüller ve API Özeti

| Modül | Temel Türler ve Fonksiyonlar |
| --- | --- |
| `tas` | `Renk`, `Tas`, `TasDegeri`, `TasId(u8)`, `FizikselTas`, `tam_set()` (106 taş) |
| `gosterge` | `okey_bul(gosterge)`, `sahte_okey_degeri(okey)`, `gosterge_sec(&mut deste, rng)` |
| `dizi` | `Dizi`, `DiziTuru`, `dizi_degerlendir(&[Tas], okey)`, `seri_olarak_degerlendir`, `per_olarak_degerlendir`, `cift_olarak_degerlendir` |
| `oyun` | `El::yeni(rng, dagitici)`, `El::kurulumdan(...)`, `El::uygula(oyuncu, Hamle) -> Result<Vec<Olay>, KuralHatasi>`, `sagdaki`, `soldaki`, `MasaDizisi`, `Ceza`, `Bitis`, `BitisTuru` |
| `puan` | `el_puanla(&El) -> [i32; 4]`, `el_kalan_puani`, `Oyun`, `ElKaydi`, `VARSAYILAN_EL_SAYISI` (5) |
| `gorunum` | `gorunum(&El, oyuncu) -> Result<OyuncuGorunumu, _>`, `yanci_gorunumu(&El, izlenen)`, `izleyici_gorunumu(&El)` (`Serialize` / `Deserialize`) |
| `hata` | `KuralHatasi` (`Display` + `Error`) |

## Yön Konvansiyonu

Oyuncular `0..4` olarak numaralandırılır. Sıra saat yönünün tersine `0 -> 1 -> 2 -> 3 -> 0` ilerler:
- **Sağ (sıradaki):** `sagdaki(o) = (o + 1) % 4`
- **Sol (önceki):** `soldaki(o) = (o + 3) % 4`

Dağıtıcının sağı ilk oyuncudur (22 taş alır ve ilk turda çekmeden oynar).

## Hızlı Örnek

```rust
use okey_kural::{el_puanla, gorunum, El, Hamle};
use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;

let mut rng = ChaCha8Rng::seed_from_u64(42);
let mut el = El::yeni(&mut rng, 0); // İlk oyuncu: 1 (22 taş)

let ilk = el.sira();
let g = gorunum(&el, ilk).unwrap();
let ilk_tas = g.el[0].id;
let _olaylar = el.uygula(ilk, Hamle::At { tas: ilk_tas }).unwrap();

if el.bitti_mi() {
    let _puanlar = el_puanla(&el);
}
```
