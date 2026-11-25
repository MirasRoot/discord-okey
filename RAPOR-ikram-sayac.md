# Rapor: İkram Menüsü Canlı Bekleme Sayacı

## Yapılan Değişiklikler
- **`client/src/ikram.js`**
  - `MENU_REFRESH_INTERVAL_MS = 250` sabiti ve `menuRefreshTimer` / `lastMenuRenderKey` durum alanları eklendi.
  - `openForPlayer()` içinde menü açıldığında `startMenuRefresh()` ile 250 ms aralıklı `setInterval(refreshOpenMenu, 250)` başlatılıyor; açıkken yeniden açılırsa önceki zamanlayıcı önce temizleniyor (sızıntı yok).
  - `refreshOpenMenu()` açık hedefin geçerliliğini doğruluyor (geçersiz/away ise `close()` çağırıyor) ve `computeMenuState()` + `renderMenuContent(target, { force: false })` ile yalnız görünen durum (kalan saniye, menzil, hedef adı veya ikram türleri) değiştiğinde menüyü yeniden çiziyor. Böylece bekleme süresi canlı geri sayıyor, süre bitince düğme kendiliğinden etkinleşiyor ve etkin durumdayken gereksiz DOM yenilemesi/tıklama kaybı yaşanmıyor.
  - `close()` (ve onun üzerinden `dispose()`, `closeIfTarget()`, dışarı tıklama, `blur`, düğme tıklaması) `stopMenuRefresh()` ile `clearInterval` çağırıp zamanlayıcıyı temizliyor.
  - Test edilebilirlik için `createIkram` seçeneklerine varsayılanı `() => performance.now()` olan `getNow` parametresi eklendi.
- **`tests-istemci-akis.mjs`**
  - Menü açıkken 250 ms zamanlayıcıyla geri sayımın güncellenmesi (`3 sn` → `2 sn` → `1 sn` → etkin), etkinleşince tıklamanın çalışması ve `close()`, tekrar açma, hedefin `away` olması ve `dispose()` durumlarında zamanlayıcı sızıntısı olmaması için birim testi eklendi.

## Doğrulama Notu
- Terminal kullanımı yasak olduğundan `node tests-istemci-akis.mjs` çalıştırılmadı; değişiklikler ve test akışı satır satır statik olarak doğrulandı.
