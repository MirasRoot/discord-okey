# Rapor: V1 Kural Fix1

Terminal kullanılmadı (`cargo test` orkestratörde doğrulanacak), yalnız `okey-kural/` değiştirildi, commit atılmadı.

## Değişen Dosyalar (`dosya:satır`)
- `okey-kural/src/oyun.rs:112-115`: `CezaTuru::{SoldanKullanilan, Islenen}` belge yorumları güncellendi.
- `okey-kural/src/oyun.rs:806-825`: `El::ac` içinde gerçek okey (`ft.tas.okey_mi(self.okey)`) soldan alınıp kullanıldığında `SoldanKullanilan` cezası yazılmaması eklendi (`OtomatikAc` de `ac()` üzerinden kapsanır).
- `okey-kural/src/oyun.rs:966-982`: `El::yeni_dizi` içinde gerçek okey için `SoldanKullanilan` istisnası eklendi.
- `okey-kural/src/oyun.rs:1050-1062`: `El::isle` içinde gerçek okey için `SoldanKullanilan` istisnası eklendi; tek taşlık `Isle` için `Islenen` cezası (`1064-1072`) korundu.
- `okey-kural/src/oyun.rs:1113-1155`: `El::cift_isle` içinde gerçek okey için `SoldanKullanilan` istisnası eklendi (normal ve sahte okey için ×10 korundu) ve çift işlemede `Islenen` cezası bloğu tamamen kaldırıldı.
- `okey-kural/tests/v1_kurallar.rs:451-515`: `test_v1_03_soldan_kullanilan_normal_okey_ve_sahte` güncellendi (gerçek okey atılıp soldan kullanılınca atanın cezaları yalnız `[OkeyAtma 101]`; sahte okey için ×10 sürer).
- `okey-kural/tests/v1_kurallar.rs:517-714`: `test_v1_03_okey_soldan_yeni_dizi_ve_isle_cezasiz` eklendi (`YeniDizi` ve `Isle` yollarında gerçek okey soldan kullanılınca `SoldanKullanilan` yazılmadığı, tek taşlık `Isle`'de `Islenen` cezasının sürdüğü doğrulandı).
- `okey-kural/tests/v1_kurallar.rs:1237-1306`: `test_v1_05_cift_isleme_ve_takimli` güncellendi (takımsız ve takımlı modda `CiftIsle` hiçbir oyuncuya `Islenen` cezası yazmaz).
- `okey-kural/tests/v1_kurallar.rs:1308-1552`: `test_v1_05_cift_isleme_soldan_alinan_ve_okey_istisnasi` eklendi (`CiftIsle` ile soldan alınan normal taş ve sahte okey için `SoldanKullanilan` ×10 yazılır, gerçek okey için yazılmaz, `Islenen` hiç yazılmaz).
