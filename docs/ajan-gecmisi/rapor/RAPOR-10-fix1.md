# RAPOR-10-fix1: `tas_cevir` hedef alıcılar ve test düzeltmesi

## Kök Neden

1. **Testteki hata (`world.rs`):** `tas_ters_cevirme_sadece_kendi_tasi_ve_yanciya_yansir` içinde `dispatch_deliveries(world.handle_yanci_otur(...))` çağrısı tüm oyunculara `state` yayını yapmasına karşın yalnızca `yanci_rx` boşaltılmış, `rxs` kanalları boşaltılmamıştı. Bu nedenle `flip_on` sonrası `for rx in &mut rxs` kontrolü önceki `state` mesajına takılarak `"diğer oyunculara bilgi gitmemeli"` ile patlıyordu.
2. **Koddaki eksik (`handle_tas_cevir` ve `OkeyDurumOyuncuMsg`):**
   - `handle_tas_cevir`, kapalı taş güncellemesini yalnızca o koltuğu izleyen yancıya iletiyor, taşı çeviren oyuncunun kendisine onay (`okey_durum` / `kapali_taslar`) göndermiyordu (yancı yoksa boş vektör dönüyordu).
   - `OkeyDurumOyuncuMsg::kapali_taslar` alanındaki `#[serde(skip_serializing_if = "Vec::is_empty")]`, son kapalı taş geri açıldığında `kapali_taslar: []` bilgisinin JSON'dan düşmesine yol açıyordu.

## Yapılan Değişiklikler

- `server-rs/src/world.rs` (`handle_tas_cevir`): Kapalı taş durumu değiştiğinde (a) çeviren oyuncuya `build_player_okey_delivery` ile onay ve (b) varsa yalnız o koltuğu izleyen yancıya `build_yanci_okey_delivery` gönderilir; masadaki diğer oyuncular, izleyiciler ve başka koltuğu izleyen yancı hiçbir mesaj almaz.
- `server-rs/src/okey.rs` (`OkeyDurumOyuncuMsg`): `kapali_taslar` alanından `skip_serializing_if = "Vec::is_empty"` kaldırıldı; kapalı taş geri açıldığında oyuncuya da açıkça `[]` gider (`YanciGorunumPayload` ile tutarlı).
- `server-rs/src/world.rs` (`tas_ters_cevirme_sadece_kendi_tasi_ve_yanciya_yansir`):
  - `handle_yanci_otur` sonrasında tüm `rxs`, `yanci_rx` ve yeni eklenen `izleyici_rx` kanalları temizlenir.
  - Çeviren oyuncuya onay (`rol: "oyuncu"`, `kapali_taslar`), onu izleyen yancıya yansıma (`rol: "yanci"`, `gorunum.kapali_taslar`), diğer 3 oyuncu ve izleyiciye sıfır mesaj gittiği doğrulanır.
  - Yancısı olmayan başka bir oyuncunun taş çevirmesinde yalnız kendisine onay gittiği (diğer koltuğun yancısına bilgi sızmadığı) test edilir.

## Not

İstem gereği terminal/`run_command` kullanılmadı; derleme ve test mantığı statik inceleme ile doğrulandı.
