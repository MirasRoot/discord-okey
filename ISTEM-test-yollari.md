# İstem: node testlerini yeni mekâna uyarla

Terminal YOK. YALNIZ `tests-okey.mjs` ve `tests-proto.mjs`. Mekân yeniden kuruldu (`client/src/constants.js` `OKEY_TABLES`, statik engeller; sunucu `server-rs/src/world.rs` `TABLE_DEFS` = (-3.6,-2.5) ve (3.6,-2.5), yeni çarpışma kutuları, `MAP_LIMIT` 17, `pick_spawn_position`). Testler oyuncuları eski masa (0,-2) etrafındaki elle yazılmış yol noktalarıyla (`YOL`, `YOL_M0`, `YOL_M1`, `walk(0, 0.7)` vb.) yürütüp `sit` gönderiyor; artık koltuğa varamıyorlar ("oturma" KALDI, `okey` null).

Yap: yol noktalarını yeni koordinatlardan **hesapla** (sabit sayı yazma): `world.rs`'teki `SeatDef`/koltuk ofsetleri ve engel kutularını oku, her koltuğa engellere çarpmadan giden kısa yol noktaları üret (ör. masa kutusunun dışından koltuğun önündeki noktaya). Koltuğa oturma mesafesi ve hız sınırı (`MAX_SPEED`) sunucudaki gibi; `walk` yardımcısı aynen kalabilir. `tests-proto.mjs`'deki sınır testleri (`x:13,z:13`, `-14`, `99`) yeni `MAP_LIMIT` 17'ye göre anlamını korusun (clamp beklentilerini güncelle). Test beklentilerini gevşetme/silme; yalnız konumları uyarla.

Rapor `RAPOR-test-yollari.md` (kısa). Commit atma.
