# Rapor: M4 İstemci — Discord Activity Girişi ve `KAHVEHANE_WEB_MODE`

Terminal/komut çalıştırılmadan yalnız kod ve yapılandırma değişiklikleri yapıldı (kurulum, derleme ve testler orkestratörde koşulacak). Web modu (`http://localhost:5173`) akışı ve 3D sahne / Okey UI dosyaları korunmuştur.

## Değişen ve Eklenen Dosyalar

- `package.json`
- `client/src/discord.js` (yeni)
- `client/src/net.js`
- `client/src/main.js`
- `client/src/ui.js`
- `client/index.html`
- `client/vite.config.js`
- `client/.env.example` (yeni)
- `server-rs/src/main.rs`
- `server-rs/.env.example`

## Değişiklik Özeti (`dosya:satır`)

1. **Discord SDK ve OAuth2 modülü**
   - `package.json:10`: `@discord/embedded-app-sdk` sabit sürüm `"2.5.0"` eklendi.
   - `client/src/discord.js:4-6`: `isInDiscord()` (`frame_id` sorgu parametresi algılaması).
   - `client/src/discord.js:8-78`: `bootDiscord()` — web modunda `null` döner; Discord içinde SDK'yı dinamik `import('@discord/embedded-app-sdk')` ile yükler, `VITE_DISCORD_CLIENT_ID` kontrolü yapar, `ready` → `authorize` (`identify`) → `POST /api/token` (gövde sızdırmadan hata) → `authenticate` akışıyla `{ accessToken, instanceId, user, sdk }` döner (jeton yalnız bellekte).
   - `client/src/discord.js:80-120`: `onParticipants(sdk, cb)` — ilk katılımcı listesi + `ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE` aboneliği, hatalar sessizce yutulur (şimdilik çağrılmıyor).

2. **Ağ istemcisi (`client/src/net.js`)**
   - `client/src/net.js:7-38`: Ayrı devam jetonu anahtarı öneki `kahvehane_resume_token_d:` ve parametreli `sessionStorage` (`try/catch`) yardımcıları.
   - `client/src/net.js:151-167`: Discord modunda `{ t: 'join', mode: 'discord', access_token, instance_id, resume? }` (`name` gönderilmez), yeniden bağlanmada bellekten aynı yük tekrarlanır; web yükü değişmedi.
   - `client/src/net.js:199-226`: `join_hata` işleme — `handlers.onJoinError?.(mesaj, ...)` çağrılır; Discord modunda ilk iki hatada 2 sn ve 4 sn sonra otomatik yeniden denenir, üçüncüde yeniden bağlanma döngüsü durdurulur (`started = false`); web modunda mevcut davranış korunur.
   - `client/src/net.js:277-288,306`: `connectDiscord({ accessToken, instanceId })` eklendi ve dışa aktarıldı.

3. **Giriş akışı ve arayüz**
   - `client/index.html:120-162,871-876`: Giriş kartı içine varsayılanı gizli `#discord-status-box`, `#discord-status-text` ve `#discord-retry-btn` eklendi.
   - `client/src/ui.js:7-76,148-158`: `discordMode` desteği (`loginForm` gizlenir, `"Discord'a bağlanılıyor…"` gösterilir), `setDiscordStatus`, `setDiscordError`, `hideLoginOverlay` ve sayfayı yenileyen "Tekrar dene" düğmesi eklendi (tüm metinler `textContent`). Web modu (`discordMode: false`) birebir aynı.
   - `client/src/main.js:4,206-265`: Açılışta `isInDiscord()` kontrolü ile `bootDiscord()` → `joined = true`, katman gizleme, `net.connectDiscord(...)`; hata durumunda `console.warn` (jetonsuz) + Türkçe ayrıntısız katman mesajı ve "Tekrar dene"; `onJoinError` ile toast/katman bildirimi.

4. **Vite proxy ve istemci ortam örneği**
   - `client/vite.config.js:18-21`: `/api` → `http://127.0.0.1:3001` (`changeOrigin: true`) proxy'si eklendi (`/ws` korundu).
   - `client/.env.example:1-2`: Açıklamalı `VITE_DISCORD_CLIENT_ID=` eklendi (sırsız).

5. **Sunucu `KAHVEHANE_WEB_MODE`**
   - `server-rs/src/main.rs:47,49,177-187,221,236,270`: `KAHVEHANE_WEB_MODE` açılışta bir kez okunup `AppState.web_mode` alanına yazılır (tanımsız/`1`/`on` → açık; `0`/`off` → kapalı).
   - `server-rs/src/main.rs:708-720`: `web_mode == false` iken `mode` `None` veya `"web"` olan katılımlara `join_hata` (`"Bu sunucu yalnız Discord üzerinden açılır."`) gönderilip soket kapatılır; Discord yolu etkilenmez.
   - `server-rs/src/main.rs:1670-1889`: `web_modu_env_ve_join_kabul_red` testi (env ayrıştırma, kapalıyken web join reddi + Discord join kabulü, açıkken web join kabulü).
   - `server-rs/.env.example:17-18`: Açıklamalı `KAHVEHANE_WEB_MODE=` satırı eklendi.
