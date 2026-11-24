# Rapor: Node Test Yolları Yeni Mekâna Uyarlandı

## Yapılan Değişiklikler

- **[tests-okey.mjs](file:///C:/Users/mirac/Desktop/Code/discord-okey/tests-okey.mjs)**
  - `client/src/constants.js` içinden `OKEY_TABLES`, `BOX_COLLIDERS`, `MAP_LIMIT` ve `PLAYER_RADIUS` (`server-rs/src/world.rs` ile birebir eşleşen değerler) dinamik olarak içe aktarıldı.
  - Sabit yazılmış `YOL`, `YOL_M0`, `YOL_M1` ve izleyici koordinatları kaldırıldı.
  - Engel kutularının (`BOX_COLLIDERS`) genişletilmiş köşeleri üzerinden görünürlük grafı + Dijkstra ile en kısa çarpışmasız yol üreten `planPath` / `walkTo` yardımcıları eklendi (`c.walk` korundu).
  - Faz 1 (`P`, `izci`) ve Faz 2 (`M0`, `M1`, `izci2`) oyuncuları güncel `c.me()` konumlarından ilgili `SeatDef` (`standX`, `standZ`) ve masa kenarı izleyici hedeflerine hesaplanan yol noktalarıyla yürütülüyor.

- **[tests-proto.mjs](file:///C:/Users/mirac/Desktop/Code/discord-okey/tests-proto.mjs)**
  - Aynı `constants.js` aktarımı ve `planPath` / `walkTo` yol hesaplaması eklendi (`c.walk` korundu).
  - Oturma/yumruk/çay/dolu sandalye testinde `a` oyuncusu `OKEY_TABLES[0].seats[2]` (`standX`, `standZ`) önüne, `b` oyuncusu ise aynı koltuğun yakınına (`[seat2.standX + 1.4, seat2.standZ + 0.1]`, mesafe ≈ `1.72` ≤ `PUNCH_RANGE` / `SIT_RANGE` / `TEA_RANGE`) yürütülüyor.
  - `oturan hareket edemez` beklentisi eski `x ≈ 0` varsayımı yerine `seat2.x, seat2.z` konumuna göre güncellendi (`Math.hypot(a.me().x - seat2.x, a.me().z - seat2.z) < 0.1`).
  - Sınır testleri yeni `MAP_LIMIT = 17` değerine uyarlandı: ışınlanma testi `(MAP_LIMIT - 1, MAP_LIMIT - 1)`, sınır baskısı `(-MAP_LIMIT, -MAP_LIMIT)` + `(99, 0)`, clamp kontrolü `|x| <= MAP_LIMIT && |z| <= MAP_LIMIT`.

## Notlar

- Terminal / `run_command` kullanılmadı; yalnızca `tests-okey.mjs`, `tests-proto.mjs` ve bu rapor dosyası düzenlendi, commit atılmadı.
- Test çalıştırma doğrulaması yerel ortamda `node tests-proto.mjs <depo-kökü>` ve `node tests-okey.mjs <depo-kökü>` ile yapılabilir.
