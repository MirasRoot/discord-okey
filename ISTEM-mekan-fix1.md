# İstem: mekân fix1 (Opus review)

Terminal YOK. YALNIZ `client/src/main.js`, `client/src/perf.js`, `client/src/world.js`. Okey dosyalarına dokunma.

1. **(orta) Divan kamerası** (`main.js` ~887-897): batı duvarına bitişik divan yerlerinde (LOUNGE 0-2) kamera duvar sınırına çekilip avatarın başının 0.45 m arkasına düşüyor, görüş kapanıyor. Düzelt: salon kamerası için, `constrainCameraToRoom` mesafeyi kısalttığında (kalan mesafe ör. < 1.6 m) kamerayı yükselt (ör. y≈2.6) ve hedefe biraz yukarıdan bak; ya da duvara bitişik yerlere yerleşim başına kamera ofseti ekle (yan/omuz). Hangisi daha basit ve sağlamsa. TV kanepeleri (3-6) davranışı değişmesin.
2. **(düşük) Düşük donanım başlangıcı** (`perf.js:44`, `world.js:198`): `isLowEnd` iken başlangıç profili `dusuk` olsun (eskiden 2 nokta ışık). Diğer cihazlarda otomatik düşürme aynen.
3. **(düşük) Salonda otururken etkileşim bayrakları** (`main.js` ~785-788): erken dönüşten önce `ePrefersSit`, `ePrefersWatch`, `nearestEmptySeat` sıfırlansın; keydown'daki E-izle dalı `me.salon === null` şartını da arasın.

Rapor `RAPOR-mekan-fix1.md` kısa. Commit atma.
