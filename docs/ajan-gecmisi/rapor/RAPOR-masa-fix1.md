# Rapor: masa fix1

## Yapılan Değişiklikler

1. **Dizi isabet kutuları (`client/src/okey-table3d.js`)**:
   - `hitBox` artık dik AABB yerine taş profiline göre `Q_MELD` ile döndürülüyor (`hitBox.position.set(centerX, tileY, z)`, `hitBox.quaternion.copy(Q_MELD)`).
   - Kutu boyutları taş ekseninde `sx = w + min(0.024, gap * 0.9)`, `sy = TILE_H * s + min(0.016, (rowStep - footD) * 0.9)`, `sz = TILE_D * s + min(0.004, 0.01 * s)` olarak hesaplanıyor; hiçbir ölçekte komşu diziler veya ardışık satırlar çakışmıyor ve ~43° kamerada arka satırın görünen yüzüne atılan ışın ön satıra takılmıyor.
   - Altlık (`trayMesh`) payları da küçük/sıkıştırılmış ölçeklerde aralığa göre sınırlandı.

2. **Bölgelerin `TABLE_HALF`'tan türetilmesi ve taşma sıkıştırması (`client/src/okey-table3d.js`)**:
   - `buildMeldZones(tableHalf = TABLE_HALF)` ile 4 bölge (`MELD_ZONES`) masa boyutundan türetildi; 4 bölge birbirinden ayrık ve deste/gösterge, ıstaka ile köşe atık yığınlarının dışında kalır.
   - Saf `computeZoneMeldLayout(zoneOrRel, tileCounts)` fonksiyonu ayrıldı; en küçük ölçekte (`0.52`) hâlâ genişlik veya derinlik taşıyorsa `fit = min(zone.w / widest, zone.d / totalD)` ile bölge içine orantılı sıkıştırılır.

3. **Kalkınca yakınlaştırma sıfırlama (`client/src/main.js`)**:
   - `updateCamera` içinde masa koltuğunda oturulmayan tüm dallarda (`!me`, salon yeri, izleyici, ayakta) `seatZoom`, `seatZoomTarget` ve `seatZoomKey` sıfırlanıyor.

4. **Tekerlek odağı yedekleme (`client/src/main.js`)**:
   - `wheel` dinleyicisinde ışın masa düzlemini (`seatZoomPlane`) kesmezse `seatZoomHit` oturulan masanın merkezine (`tbl.x, TABLE_Y, tbl.z`) ayarlanarak odağın eski masada veya `(0, 0, 0)` değerinde kalması önlendi.

5. **Temizlik (`client/src/okey-tiles.js`)**:
   - Kullanılmayan `MELD_BASE_Z` ve `MELD_MAX_W` sabitleri silindi.

6. **Testler (`tests-istemci-akis.mjs`)**:
   - `buildMeldZones` (`TABLE_HALF` türetimi ve bölge ayrıklığı), tüm ölçeklerde/bölgelerde OBB ve XZ izdüşüm çakışmazlığı, en küçük ölçek taşmasında sıkıştırma ve ~43° oturmuş kameradan `THREE.Raycaster` ile arka satır isabeti testleri eklendi.

## Doğrulama Notu

- İstem gereği terminal/`run_command` kullanılmadı; `node tests-istemci-akis.mjs` yerel terminalde çalıştırılarak doğrulanmalıdır.
