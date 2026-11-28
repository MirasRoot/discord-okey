# İstem: ikram menüsü bekleme sayacı canlı aksın (Neon)
Terminal YOK. YALNIZ `client/src/ikram.js` (+ gerekirse `tests-istemci-akis.mjs`).
İkram menüsü açıkken bekleme süresi (cooldown saniyesi) güncellenmiyor; görmek için menüyü kapatıp açmak gerekiyor. Düzelt: menü açıkken ~250 ms aralıkla kalan süreyi yeniden çiz; süre bitince düğme kendiliğinden etkin olsun; menü kapanınca zamanlayıcı temizlensin (sızıntı yok). Rapor `RAPOR-ikram-sayac.md` kısa. Commit atma.
