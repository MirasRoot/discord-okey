# İstem: masa fix1 (Opus review, fb42478)

Terminal YOK. YALNIZ `client/src/okey-table3d.js`, `client/src/okey-tiles.js`, `client/src/main.js` (yalnız oturmuş kamera/tekerlek kısmı). Sunucu/kural/mekân dosyalarına dokunma.

1. **(orta) Yanlış diziye işleme** (`okey-table3d.js` ~1571-1575 `hitH`, `hitBox`): dizinin isabet kutusu eğik taşın izdüşümü boyunca dik ~0.10 m yüksek; ~43° yukarıdan bakan kamerada arka satırın görünen kısmına bırakınca ışın önce kameraya yakın satırın kutusuna çarpıyor. Ölçek ≤0.68'de komşu kutular, 0.52'de ardışık satırlar çakışıyor. Düzelt: isabet kutusunu taş profiline göre `Q_MELD` ile döndür (derinlik `MELD_FOOT_D` yerine `TILE_H·s`, yükseklik `TILE_D·s` + birkaç mm), genişlik payı `min(0.024, gap)`, derinlik payı `min(0.016, rowStep − footD)`. Kutular hiçbir ölçekte çakışmasın.
2. **(düşük) Kalkınca yakınlaştırma sıfırlanmıyor** (`main.js` ~957-962): oturulmayan dallarda (`me.seat === null`) `seatZoom`, `seatZoomTarget`, `seatZoomKey` sıfırlansın.
3. **(düşük) Odak eski değerde kalıyor** (`main.js` ~166-172): ışın masa düzlemini kesmezse yakınlaştırma hedefini artırma ya da odağı oturulan masanın merkezine ayarla.
4. **(düşük) Bölgeler masa boyutundan türemiyor** (`okey-table3d.js` ~1504-1518): `MELD_ZONES` boyutlarını `TABLE_HALF`'tan türet; en küçük ölçekte de sığmazsa bölge içine sıkıştır.
5. **(temizlik)** `okey-tiles.js` ~44-45 kullanılmayan `MELD_BASE_Z`, `MELD_MAX_W` sil.

Mümkünse isabet kutularının çakışmadığını saf fonksiyonla doğrulayan küçük test ekle (`tests-istemci-akis.mjs` içine; `node tests-istemci-akis.mjs` geçmeli).

Rapor `RAPOR-masa-fix1.md` kısa. Commit atma.
