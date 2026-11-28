# İstem: M4 istemci — Discord Activity girişi (+ sunucuda web modu anahtarı)

Dal `m3-masa`. Terminal YOK (run_command yasak; npm kurulumu, build ve test orkestratörde). Spesifikasyon: `SPEC-M4-discord.md` §1, §2, §5, §8.4-8.5. **Web modu (tarayıcıda `http://localhost:5173`, isim girişi) birebir aynı çalışmaya devam etmeli.** 3D sahne/okey UI dosyalarına dokunma.

`@discord/embedded-app-sdk@2.5.0` orkestratör tarafından `package.json` `dependencies`'e eklenecek; sen yalnız kodu yaz (package.json'a da tam sürüm `"2.5.0"` ile ekleyebilirsin).

## 1. `client/src/discord.js` (yeni)
- `export function isInDiscord()`: `new URLSearchParams(location.search).has('frame_id')`.
- `export async function bootDiscord()`: `isInDiscord()` false ise `null` döner. Aksi hâlde SDK'yı **dinamik** `import('@discord/embedded-app-sdk')` ile yükler (web modunda SDK hiç yüklenmez).
  - `const clientId = import.meta.env.VITE_DISCORD_CLIENT_ID`; boşsa anlaşılır `Error` fırlat.
  - `sdk = new DiscordSDK(clientId)` → `await sdk.ready()` → `const { code } = await sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope: ['identify'] })`.
  - `fetch('/api/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })`; `!res.ok` → Error (gövdeyi gösterme). Yanıt `{ access_token }`; string değilse Error.
  - `const auth = await sdk.commands.authenticate({ access_token })`; `auth` null/`auth.user` yoksa Error.
  - Döner: `{ accessToken: access_token, instanceId: sdk.instanceId, user: { id, username, global_name, avatar }, sdk }`.
- `export function onParticipants(sdk, cb)`: `sdk.commands.getInstanceConnectedParticipants()` ile ilk liste + `sdk.subscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', cb)`; şimdilik hiçbir yerde çağrılmaz (SPEC §7). Hata olursa sessizce yut.
- Erişim jetonu loglanmaz, `localStorage`'a yazılmaz; yalnız bellekte tutulur.

## 2. `client/src/net.js`
- `createNetClient` dönen nesneye `connectDiscord({ accessToken, instanceId })` ekle (ya da `connect`'e opsiyonel ikinci parametre). Discord modunda join yükü: `{ t: 'join', mode: 'discord', access_token, instance_id, resume? }` (`name` gönderme). Web modu yükü değişmez.
- Yeniden bağlanmada aynı yük tekrar gönderilir (token bellekte).
- Devam jetonu anahtarı Discord modunda ayrı olsun: `kahvehane_resume_token_d:<instanceId>` (web anahtarı aynen). sessionStorage erişimi try/catch (mevcut kalıp).
- Sunucu `{t:'join_hata', mesaj}` gönderip bağlantıyı kapatırsa: `handlers.onJoinError?.(mesaj)` çağır. Discord modunda ilk iki `join_hata`'da 2 sn ve 4 sn sonra otomatik yeniden dene (Activity yeni açılınca sunucunun katılımcı listesi gecikebilir); üçüncüde dur, yeniden bağlanma döngüsüne girme. Web modunda mevcut davranış korunur.

## 3. `client/src/main.js` + `client/src/ui.js` + `client/index.html` (gerekirse)
- Açılışta `isInDiscord()` true ise giriş formunu gösterme; bunun yerine giriş katmanında kısa durum yazısı ("Discord'a bağlanılıyor…"). `bootDiscord()` başarılıysa `joined = true; net.connectDiscord(...)`, katman gizlenir. Hata olursa katmanda Türkçe, ayrıntısız hata yazısı + "Tekrar dene" düğmesi (sayfayı yeniden yükler). Ham hata yalnız `console.warn`'a, jeton içermeden.
- `onJoinError(mesaj)` → kullanıcıya toast/katman ile mesaj (textContent, innerHTML değil).
- `isInDiscord()` false ise mevcut giriş formu akışı birebir aynı.

## 4. `client/vite.config.js`
- `/api` için proxy: `target: 'http://127.0.0.1:3001'`, `changeOrigin: true` (mevcut `/ws` proxy'sine dokunma).

## 5. `client/.env.example` (yeni, sırsız)
- `VITE_DISCORD_CLIENT_ID=` + tek satır açıklama (public Application ID; secret buraya ASLA yazılmaz).

## 6. Sunucu: `KAHVEHANE_WEB_MODE` (yalnız `server-rs/src/main.rs`, küçük)
- Yeni env `KAHVEHANE_WEB_MODE`: tanımsız veya `1`/`on` → web join'leri kabul (bugünkü davranış). `0`/`off` → `mode` `None` ya da `"web"` olan join'e `join_hata` (`"Bu sunucu yalnız Discord üzerinden açılır."`) gönder ve bağlantıyı kapat (Discord yolu aynen). Değer `AppState`'e açılışta bir kez okunur.
- Test: web modu kapalıyken web join reddedilir, açıkken kabul edilir (mevcut test kalıbıyla, sahte sunucu). `server-rs/.env.example`'a açıklamalı `KAHVEHANE_WEB_MODE=` satırı ekle.
- Mevcut tüm Rust testleri geçmeye devam etmeli; başka sunucu davranışı değiştirme.

## Rapor
`RAPOR-M4-istemci.md`: kısa, dosya:satır, değişen dosyalar listesi.
