# İstem: M3 Paket A — 3D okey masası + etkileşim

Dal: `m3-masa`. `SPEC-M3-masa.md`'yi baştan sona oku ve **Paket A**'yı (g bölümü, 1–8) uygula. Taş görünümü bu pakette basit olabilir (Paket B sonra), ama sayılar/renkler okunur olmalı.

Kesin kurallar:
- Terminal/komut çalıştırma YOK (derleme/test orkestratörde).
- DOKUNMA: `server-rs/`, `okey-kural/`, `client/src/net.js`, `tests-okey.mjs`, `tests-proto.mjs`.
- Mevcut oyun mantığını yeniden yazma; `okey-ui.js`'deki fonksiyonları yeniden kullan. Hamle JSON şekilleri aynen.
- DOM'a kullanıcı metni yalnız `textContent` ile (innerHTML yok).
- Bot, yeni oyun kuralı, yeni özellik ekleme.
- three@0.170 ve `three/examples/jsm/...` dışında yeni bağımlılık yok.
- İşlevsel eşdeğerlik: çekme, soldan alma, geri bırakma, grup yapma, açma, yeni dizi, işleme, atma (onay pencereleri dahil), sıralama düğmeleri, defter, izleme (E), onaylı kalkma (Esc), yeniden bağlanınca `okey_durum` ile geri yükleme — hepsi 3D masada çalışmalı.

Bitince `RAPOR-M3-A.md`: değişen dosyalar, her görev maddesi için dosya:satır, emin olmadıkların (özellikle koltuk yönleri), Miraç'ın deneme adımları. Kısa.
