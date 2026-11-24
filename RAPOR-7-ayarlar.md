# Rapor: #7 Ayarlar + UI (mekanik kısım)

## Yapılanlar
1. **Ayarlar deposu + ESC paneli** (`client/src/settings.js`):
   - `DEFAULT_SETTINGS`: `{ puanGostergesi: false, sesSeviyesi: 0.8, fareHassasiyeti: 1.0, kalite: 'otomatik', perfKatmani: false }`.
   - `localStorage` (`kahvehane.ayarlar`) okuma/yazma `try/catch` içinde; okunamaz/bozuksa varsayılan döner. `createSettingsStore` ve `onChange(fn)` olayı eklendi.
   - `createSettingsPanel`: mevcut `.okey-modal-card` / `.okey-btn` HUD stilleriyle sade, `innerHTML` kullanmayan ESC paneli (puan göstergesi, ses kaydırıcı, fare hassasiyeti kaydırıcı, kalite seçimi, FPS katmanı).
2. **ESC / Q / F3 tuş bağlamaları** (`client/src/main.js`, `client/src/okey-hud.js`, `client/src/okey-ui.js`):
   - `ESC`: açık modal / sürükleme / taş seçimi yoksa ayarlar panelini açıp kapatır.
   - `Q`: salon koltuğu, okey masası (aktif oyunda onay penceresiyle) ve izleme modundan çıkmak için tek tuş oldu. Düğme metinleri `Kalk (Q)`, `Masadan Kalk (Q)` ve `İzlemeyi Kapat (Q)` olarak güncellendi.
   - `F3`: `?perf=1` olmadan da FPS/perf katmanını açıp kapatır (`e.preventDefault()`) ve `perfKatmani` ayarına kaydeder.
3. **Yazılım çizimi algısı & dinamik perf/kalite** (`client/src/perf.js`):
   - `isSoftwareRendererName` + `detectWebGLRendererName` (`WEBGL_debug_renderer_info` → `UNMASKED_RENDERER_WEBGL`, yedek `gl.RENDERER`) eklendi. SwiftShader / llvmpipe / "Microsoft Basic Render" / "software" eşleşirse kalite `dusuk` ile başlar ve oturum başına bir kez kapatılabilir ipucu gösterilir.
   - `setQuality('otomatik')` mevcut otomatik düşürme akışını yeniden etkinleştirir; `setPerfVisible` / `isPerfVisible` ile perf katmanı çalışma zamanında açılıp kapatılabilir.
4. **Puan göstergesi** (`client/src/okey-ui.js`, `client/src/okey-hud.js`):
   - `evaluateRackBlocks` saf fonksiyonu ıstakada boşlukla/satır sonuyla ayrılan geçerli seri/per bloklarının değerlerini ve toplamını hesaplar.
   - Yalnız `puanGostergesi` açıkken (varsayılan kapalı) ıstaka üstünde her geçerli bloğun değer etiketi ve alt çubukta nötr `Toplam: N` etiketi gösterilir; 101 eşiği veya işlenebilirlik vurgusu/uyarısı yoktur.
5. **Fare hassasiyeti & ses seviyesi** (`client/src/main.js`, `client/src/okey-sound.js`):
   - `fareHassasiyeti` kamera sürükleme dönüşüne (`camYaw` / `camPitch`) uygulandı.
   - `okey-sound.js`'ye `getSoundVolume` / `setSoundVolume` eklendi ve `master.gain` buna bağlandı; ses kaydırıcısı 0 üstüne çekilince sessiz mod açıksa kapatılır ve HUD ses düğmesi senkronlanır.
6. **İsim panelleri** (`client/src/okey-hud.js`, `client/src/main.js`):
   - Yan oyuncuların `"Ad / N taş"` panelleri `okey-table3d.js` içinde 3D `Sprite` (`nameSprite`) olarak oluşturulduğu ve `okey-table3d.js` kapsam dışı olduğu için, `okey-hud.js`'deki `adjustTableNameplates(tableGroup)` yardımcısıyla (`main.js`'den çağrılır) her masadaki koltuk isim sprite'ları `y: 0.30 → 0.44` ve `z: +0.10` kaydırılarak yan ıstaka uçlarından uzaklaştırıldı.
7. **Testler** (`tests-istemci-akis.mjs`):
   - Ayar okuma/varsayılan/bozuk depo/`onChange`, yazılım renderer adı algısı ve `evaluateRackBlocks` blok değer toplamı testleri eklendi.

## Notlar / Çakışma & Kapsam
- **Q tuşu çakışma notu**: Salon koltuğu ve okey masası birbirini dışladığı için işlevsel çakışma yoktur; ancak `Q`, `WASD` tuşlarına komşudur. Aktif okey oyununda yanlışlıkla `Q`'ya basılırsa doğrudan kalkmaz, mevcut `requestStand()` onay penceresi açılır. Ayrıca kapsam dışı `client/src/ui.js` (gizli `#okey-panel`) içinde kullanılmayan eski `"Esc: Kalk"` metni mevcuttur.
- **Doğrulama**: Terminal kısıtı nedeniyle `node tests-istemci-akis.mjs` burada çalıştırılmadı; eklenen tüm testler ve import yolları Node ortamında DOM/WebGL gerektirmeyecek şekilde statik olarak kontrol edildi.
