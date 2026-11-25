# Rapor: Discord Bağlantısı ve Boş 3D Sahne Düzeltmesi

## Özet
İstemci tarafında zaman zaman görülen "Discord bağlantısı kurulamadı" hatası ile HUD görünürken 3D sahnenin boş kalması sorunları kapsam dahilindeki dosyalarda giderildi. Sunucu ve Caddy yapılandırmasına dokunulmadı.

## Yapılan Değişiklikler

### 1. Discord SDK `ready()` Zaman Aşımı ve Sessiz Otomatik Tekrar (`client/src/discord.js`)
- `DISCORD_READY_TIMEOUT_MS` **15 sn → 30 sn** (`30000`) yapıldı.
- `initDiscordSdkWithRetry()` saf/enjekte edilebilir yardımcı fonksiyonu eklendi:
  - İlk `sdk.ready()` denemesi zaman aşımına uğrar veya hata verirse kullanıcıya hata göstermeden **1 kez otomatik tekrar** eder ve her denemede **yeni `DiscordSDK(clientId)` örneği** oluşturur.
  - Her denemede zamanlayıcı `finally` bloğunda temizlenir.
  - İkinci deneme de başarısız olursa `DiscordStepError('ready', ...)` fırlatır.
- `bootDiscord()` içindeki tüm aşamalar adım bilgisi taşıyan `DiscordStepError` ile sınıflandırıldı:
  - SDK yükleme / istemci kimliği / `ready()` / `instanceId` → `'ready'`
  - `authorize()` / `authenticate()` → `'authorize'`
  - `/api/token` isteği ve yanıt doğrulama → `'token'`
- `import.meta.env` erişimi güvenli okunacak şekilde güncellendi; erişim jetonu loglanmaz veya depolamaya yazılmaz.

### 2. Adım Bazlı Kısa ve Güvenli Hata Mesajları (`client/src/ui.js`)
- `DISCORD_ERROR_MESSAGES` ve `getDiscordErrorMessage(stepOrError)` eklendi:
  - `'ready'` → `"Discord hazır değil"`
  - `'authorize'` → `"Yetki verilmedi"`
  - `'token'` → `"Sunucuya bağlanılamadı (token)"`
  - `'server'` → `"Oyun sunucusuna bağlanılamadı"`
  - Tanımsız/beklenmeyen hatalar → güvenli varsayılan mesaj (`"Discord bağlantısı kurulamadı. Lütfen tekrar deneyin."`)
- `ui.setDiscordError()` yalnızca bu eşleme tablosundaki kısa metni `textContent` ile yazar; teknik ayrıntı, URL, HTTP detayı veya sır ekrana yansıtılmaz.

### 3. İlk Oyun Sunucusu (`/ws`) Bağlantı Tekrarı ve Hata Bildirimi (`client/src/net.js`)
- `DISCORD_CONNECT_RETRY_DELAYS_MS = [1000, 2000]`, `DISCORD_JOIN_RETRY_DELAYS_MS = [2000, 4000]` ve saf `getNextRetryDelay(attempt, delays)` fonksiyonu eklendi.
- Discord modunda ilk `welcome` alınmadan önce WebSocket açılamazsa, kapanırsa veya zaman aşımına uğrarsa `handleSocketFailure()` kısa tekrar denemeleri (`1 sn`, `2 sn`) yapar; denemeler tükenirse sonsuz döngüye girmek yerine `onJoinError('', { retrying: false, fatal: true, step: 'server', attempt })` ile hata ekranına düşer.
- `join_hata` akışında da `step: 'server'` iletilir.
- İlk `welcome` alındıktan sonraki oyun içi kopmalarda mevcut otomatik yeniden bağlanma davranışı korunur.

### 4. Boş 3D Sahne Koruması ve WebGL Bağlam Kurtarma (`client/src/main.js`)
- **Önce ve bağımsız sahne kurulumu + 1 kez yeniden deneme**:
  - `initSceneWithRetry()` fonksiyonu `Scene`, `PerspectiveCamera`, `WebGLRenderer`, `buildWorld`, `createPerfAndQuality`, `createTeaFlightManager` ve `createTargetHighlight` kurulumunu Discord girişinden bağımsız olarak en başta çalıştırır; hata olursa konsola yazar, yarım kalan canvas/renderer'ı temizler ve daha güvenli renderer seçenekleriyle (`antialias: false, powerPreference: 'default'`) 1 kez yeniden dener.
  - `buildTables3DWithRetry()` 3D okey masalarının kurulumunda da hata yakalayıp konsola yazar, yarım eklenen grupları temizler ve 1 kez yeniden dener.
  - `requestAnimationFrame(animate)` çağrısı `startDiscordAuth()` öncesine alındı; böylece 3D sahne ve render döngüsü Discord girişi başlamadan önce çalışır.
  - Discord modunda giriş katmanı `welcome` mesajı gelince kapatılır (`ui.hideLoginOverlay()`); `bootDiscord()` başarıyla tamamlandıktan sonra sunucu bağlantısı sırasında `"Oyun sunucusuna bağlanılıyor…"` durumu gösterilir.
- **0×0 iframe boyut koruması**:
  - `getViewportSize()` ve `syncRendererViewport()` eklendi; Discord iframe açılışında `innerWidth/innerHeight` sıfır gelse bile `camera.aspect` asla `NaN` olmaz ve gerçek boyut geldiğinde renderer/kamera otomatik güncellenir.
- **WebGL Context Kaybı**:
  - `webglcontextlost`: `e.preventDefault()` çağrılır, bağlam kayıpken `renderer.render` duraklatılır ve 5 sn içinde geri yüklenmezse tek seferlik otomatik yenileme için yedek zamanlayıcı kurulur.
  - `webglcontextrestored`: `sessionStorage` tabanlı 60 sn bekleme korumasıyla (`kahvehane_webgl_reload_at`) sayfa **en fazla 1 kez** otomatik yenilenir (yenileme döngüsü oluşmaz; `resumeToken` sayesinde oturum devam eder). Yakın zamanda zaten yenilendiyse veya `sessionStorage` erişilemezse `refreshSceneAfterContextRestore()` ile tüm sahne malzemeleri, dokular, gölge haritası ve renderer durumu yerinde tazelenip çizime devam edilir.

### 5. Saf Fonksiyon Testleri (`tests-istemci-akis.mjs`)
- Tarayıcı/DOM/WebGL bağımlılığı olmadan doğrudan Node.js ile çalıştırılabilecek saf fonksiyon testleri yazıldı:
  - `DISCORD_READY_TIMEOUT_MS` (30000) ve `DISCORD_READY_MAX_ATTEMPTS` (2) kontrolleri
  - `initDiscordSdkWithRetry`: ilk denemede başarı, hata sonrası yeni SDK örneğiyle 1 kez sessiz tekrar, zaman aşımı sonrası 2. denemede kurtarma, senkron kurulum hatasında tekrar, iki başarısızlıkta `DiscordStepError('ready')` fırlatma, `onRetry` hata izolasyonu
  - `getNextRetryDelay`: Discord bağlantı ve katılım gecikme dizileri ile geçersiz giriş sınırları
  - `getDiscordErrorMessage`: tüm adımların beklenen kısa Türkçe mesajlara eşlenmesi, `DiscordStepError` içindeki URL/token/sır bilgilerinin sızdırılmaması ve bilinmeyen hatalarda güvenli varsayılan metin dönmesi

## Doğrulama Notu
İstem gereği terminal / komut çalıştırma aracı kullanılmadı. Değiştirilen tüm dosyalar ve yeni test dosyası statik olarak satır satır gözden geçirildi. Testleri çalıştırmak için:

```bash
node tests-istemci-akis.mjs
```
