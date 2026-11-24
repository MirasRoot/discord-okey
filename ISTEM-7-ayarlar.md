# İstem: #7 Ayarlar + UI (mekanik kısım, Neon)

Terminal YOK. Kapsam: yeni `client/src/settings.js`, `client/src/perf.js`, `client/src/main.js` (yalnız tuş bağlama/kalkma/ESC kısımları), `client/src/okey-hud.js` (puan göstergesi bağlama + isim panelini biraz yukarı alma), `client/src/okey-ui.js` (puan göstergesi bayrağı), `client/src/okey-sound.js` (ses seviyesi). Sunucu/kural motoruna DOKUNMA. Görsel menü tasarımı sonra ayrı yapılacak: şimdilik sade, işlevsel bir panel yeter (mevcut HUD stillerini kullan).

## İşler
1. **Ayarlar deposu** (`settings.js`): `{ puanGostergesi: false, sesSeviyesi: 0.8, fareHassasiyeti: 1.0, kalite: 'otomatik'|'dusuk'|'orta'|'yuksek', perfKatmani: false }`, localStorage (try/catch; okunamazsa varsayılan), değişim olayı (`onChange`).
2. **ESC → ayarlar paneli** aç/kapa. Panelde: puan göstergesi aç/kapa, ses kaydırıcı, fare hassasiyeti kaydırıcı, kalite seçimi (perf.js `setQuality`; 'otomatik' mevcut otomatik düşürme), FPS katmanı aç/kapa. **Masadan kalkma ESC'den ayrılır**: mevcut "Kalk (Esc)" düğmesi ve tuşu **Q** olur (salon koltuğuyla aynı; çakışma varsa raporda belirt), düğme metni güncellenir.
3. **F3** FPS/perf katmanını aç/kapa (`?perf=1` olmadan da; ayara kaydedilir).
4. **Yazılım çizimi algısı** (`perf.js`): WebGL `WEBGL_debug_renderer_info` ile renderer adı SwiftShader / llvmpipe / "Microsoft Basic Render" / "software" içeriyorsa: kalite `dusuk` ile başla ve oturum başına bir kez kısa ipucu göster: "Ekran kartı kullanılmıyor. Discord: Ayarlar → Gelişmiş → Donanım Hızlandırma'yı aç." (kapatılabilir).
5. **Puan göstergesi** ayarı: ıstakadaki blok değeri/toplam gösterimi (mevcutsa bu ayara bağla; yoksa ıstakada boşlukla ayrılan her geçerli seri/per bloğunun üstünde değerini ve toplamı gösteren küçük etiket — yalnız ayar açıkken; varsayılan kapalı). Not: el tutma yasağı — işlenebilirlik vurgusu/uyarı YOK, yalnız kendi blok toplamın.
6. **Fare hassasiyeti** kamera dönüşüne uygulanır; **ses seviyesi** okey-sound.js'e.
7. **İsim panelleri** (yan oyuncuların "Ad / N taş" panelleri) yan ıstakaların ucunu örtüyor: biraz yukarı/dışarı al.

Test: `tests-istemci-akis.mjs`'e saf fonksiyonlar (ayar okuma/varsayılan, renderer adı → yazılım mı, blok değer toplamı) için test. `node tests-istemci-akis.mjs` geçmeli.

Rapor `RAPOR-7-ayarlar.md` kısa. Commit atma.
