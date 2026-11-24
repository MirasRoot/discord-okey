# Rapor: V1 Kural Motoru (Faz 1 Takım + Faz 2 Kural Maddeleri)

Terminal kullanılmadı (`cargo test` çalıştırılmadı; orkestratörde doğrulanacak), `server-rs/` ve `docs/` dosyalarına dokunulmadı, mevcut public API imzaları korundu.

## Değişen / Eklenen Dosyalar (`dosya:satır`)
- `okey-kural/src/hata.rs:73-79`, `okey-kural/src/hata.rs:138-145`: `KuralHatasi::{DesteBos, DesteBosDegil, HedefCiftAcmamis}` varyantları ve `Display` çıktıları.
- `okey-kural/src/oyun.rs:53-56`: `takim_arkadasi`.
- `okey-kural/src/oyun.rs:101-120`: `CezaTuru::{SoldanKullanilan, Islenen, HataliAcma, SureAsimi}`.
- `okey-kural/src/oyun.rs:170-249`: `Hamle::{SoldanAlma, OtomatikAc, CiftIsle, ZamanAsimi}` ve `Olay::CiftIslendi`.
- `okey-kural/src/oyun.rs:260-483`: `El.takimli`, `El::yeni_ayarli`, `El::kurulumdan_ayarli`, `El::takimli()`, `tasin_dizideki_degeri`, `islenen_tasin_degeri`.
- `okey-kural/src/oyun.rs:604-720`: `uygula` dağıtımı, `desteden_cek` (`DesteBos`), `soldan_alma`, `soldan_geri_birak` / `soldan_geri_birak_ic` (deste boşken `DesteBitti`).
- `okey-kural/src/oyun.rs:806-1227`: `ac` (`SoldanKullanilan`), `otomatik_ac` (`HataliAcma`), `yeni_dizi` (`SoldanKullanilan`), `isle` (`SoldanKullanilan` + `Islenen`), `cift_isle`, `zaman_asimi` + `zaman_asimi_atilacak_tas`.
- `okey-kural/src/puan.rs:35-88`: `DesteBitti` puanı (açmayan 202, açan `el_kalan_puani` ×1) ve takımlı modda eş bitişi ham puanı 0.
- `okey-kural/src/puan.rs:125-232`, `okey-kural/src/puan.rs:286`, `okey-kural/src/puan.rs:330-338`: `OyunAyarlari`, `Oyun::ayarlarla`, `Oyun::takimli()`, sonraki elde takım ayarının aktarılması, her bitiş türünde (`DesteBitti`, `DortCiftIptal` dahil) dağıtıcı dönüşü (`sagdaki`).
- `okey-kural/src/lib.rs:26-34`: `takim_arkadasi` ve `OyunAyarlari` dışa aktarımları.
- `okey-kural/tests/kurallar.rs`: davranışı bilerek değişen testlerin güncellenmesi.
- `okey-kural/tests/simulasyon.rs:257-263`: deste boşken `Hamle::SoldanAlma` kullanımı.
- `okey-kural/tests/v1_kurallar.rs:1-1827`: 7 maddenin tamamı için deterministik `ElKurulum` test paketi (11 test fonksiyonu).

## Yeni Public API Listesi
- `okey_kural::takim_arkadasi(oyuncu: usize) -> usize` (`const fn`)
- `okey_kural::OyunAyarlari { pub el_sayisi: usize, pub takimli: bool }` (+ `Default`)
- `Oyun::ayarlarla<R: Rng + ?Sized>(rng: &mut R, ayarlar: OyunAyarlari) -> Result<Oyun, KuralHatasi>`
- `Oyun::takimli(&self) -> bool`
- `El::yeni_ayarli<R: Rng + ?Sized>(rng: &mut R, dagitici: usize, takimli: bool) -> El`
- `El::kurulumdan_ayarli(kurulum: ElKurulum, takimli: bool) -> Result<El, KuralHatasi>`
- `El::takimli(&self) -> bool`
- `CezaTuru::{SoldanKullanilan, Islenen, HataliAcma, SureAsimi}`
- `Hamle::{SoldanAlma, OtomatikAc { bloklar: Vec<Vec<TasId>> }, CiftIsle { hedef_oyuncu: usize, taslar: [TasId; 2] }, ZamanAsimi}`
- `Olay::CiftIslendi { oyuncu: usize, hedef_oyuncu: usize, masa_dizi: usize, dizi: Dizi }`
- `KuralHatasi::{DesteBos, DesteBosDegil, HedefCiftAcmamis(usize)}`

## `server-rs/` Uyumluluk Notu
- `server-rs/src/protocol.rs`, `server-rs/src/okey.rs` ve `server-rs/src/world.rs` incelendi: `Hamle`, `Olay`, `CezaTuru` veya `KuralHatasi` üzerinde kapsamlı (`exhaustive`) `match` bulunmuyor (`world.rs:818-832` yalnız `Err(KuralHatasi::ElZatenKaydedildi) | Err(err)` eşliyor). Yeni enum varyantları `server-rs/` derlemesini bozmaz.

## Varsayımlar
- `DesteBitti` ve `DortCiftIptal` durumlarında dağıtıcı `sagdaki(biten_el.dagitici())` ile döner; `tamamlanan_el_sayisi` sayacı önceki gibi yalnız `OyuncuBitti` ile artar.
- `CiftIsle` için hedef oyuncunun çiftle açmamış olması `KuralHatasi::HedefCiftAcmamis(usize)` ile, `SoldanAlma` hamlesinin deste boş değilken çağrılması `KuralHatasi::DesteBosDegil` ile reddedilir.
- `Ac` / `YeniDizi` içinde aynı seride iki gerçek okey (joker) birlikte yer alırsa ve biri soldan alınmışsa, `SoldanKullanilan` değeri `dizi.rs` en yüksek değer kuralıyla uyumlu olarak en yüksek joker konumu seçilir.
- `OtomatikAc` hamlesinde bloklardaki tüm `TasId` değerlerinin oyuncunun elinde ve tekrarsız olması doğrulanır; geçersiz bloklar (0/1 taşlı veya geçersiz per/seri/çift) yok sayılır; eşiğe ulaşan bloklar doğrudan `ac()` üzerinden açılır.
- `ZamanAsimi` sırasında soldan alınıp kullanılmamış taş varsa (oyuncu tur içinde başka bir işleme yapmış olsa dahi kilitlenmemesi için) önce iç geri bırakma (`+101 SoldanAlamadi`) uygulanır; deste boşsa el `DesteBitti` ile biter ve atış yapılmaz.

## Davranışı Değiştiği İçin Güncellenen Eski Testler
- `okey-kural/tests/kurallar.rs:1294-1301` (`kur_ve_oyna_normal_veya_okeyle`) ve `1440-1447` (`kur_ve_oyna_ciftle`) ile `1594-1643` (`test_10_puanlama_tablosu_tum_satirlar`): oyuncu 1'in oyuncu 2'nin masa dizisine `Mavi 10` işlemesi artık oyuncu 2'ye `+100 CezaTuru::Islenen` yazıyor; hem ham tablo puanı (`el_ham_puanlari`) hem ceza dahil `el_puanla` doğrulandı.
- `okey-kural/tests/kurallar.rs:1816-1840` (`test_11_deste_bitisi`): boş destede `DestedenCek` -> `Err(KuralHatasi::DesteBos)`, `SoldanAlma` -> `DesteBitti`, açmayanlara `202` puan (`[202, 202, 202, 202]`), dağıtıcı dönüşü (`2 -> 3`).
- `okey-kural/tests/kurallar.rs:2020-2047` (`test_12_soldan_geri_birakma_deste_bos_ve_isleme_engeli`): deste boşken `SoldanGeriBirak` doğrudan `DesteBitti` üretir ve puanlar `[202, 202, 303, 202]` olur.
- `okey-kural/tests/simulasyon.rs:257-263` (`test_12_iki_bin_el_rastgele_bot_simulasyonu`): deste boşken bot `DestedenCek` yerine `SoldanAlma` oynar.
