# SPEC M4 — Discord Activity iskeleti

Kaynak: tasarım ajanı (Sonnet), 2026-11-24; kaynak: docs.discord.com (building-an-activity, multiplayer-experience, networking, resources/user, resources/application) ve github.com/discord/embedded-app-sdk. Web sürümü aynen çalışmaya devam eder. Portal uygulamasını Miraç açacak; kod CLIENT_ID / SECRET / BOT token yapıştırılınca çalışır hâlde hazırlanır.

## 1. Algılama
- SDK `frame_id`, `instance_id`, `platform` sorgu parametrelerini okur. `const inDiscord = new URLSearchParams(location.search).has('frame_id')`.
- `inDiscord` false ise SDK hiç yüklenmez (dinamik `import()`); web yolu aynen.
- Yeni `client/src/discord.js`: `bootDiscord(): Promise<null | {user, accessToken, instanceId}>`.

## 2. SDK boot + OAuth
- `npm i @discord/embedded-app-sdk@2.5.0` (sürüm sabit).
- Akış: `new DiscordSDK(import.meta.env.VITE_DISCORD_CLIENT_ID)` → `await ready()` → `commands.authorize({client_id, response_type:'code', state:'', prompt:'none', scope:['identify']})` → `POST /api/token {code}` → `{access_token}` → `commands.authenticate({access_token})` (null ise hata).
- Kapsam yalnız `identify`.
- Sunucu `POST /api/token`: `POST https://discord.com/api/oauth2/token`, `application/x-www-form-urlencoded`: `client_id, client_secret, grant_type=authorization_code, code`. Gövde boyutu ve `code` uzunluğu sınırlı; hata ayrıntısı istemciye sızdırılmaz.
- `DISCORD_CLIENT_SECRET` ve `DISCORD_BOT_TOKEN` yalnız sunucu env'inde; istemciye yalnız `VITE_DISCORD_CLIENT_ID` (public). Sırlar loglanmaz.

## 3. Sunucu kimlik doğrulaması
- Discord modu join: `{t:'join', mode:'discord', access_token, instance_id, resume?}`; `name` yok sayılır.
- Sunucu `GET https://discord.com/api/users/@me` (`Bearer`) → `id`, `global_name` (yoksa `username`), `avatar`. İsim mevcut temizleme kurallarıyla.
- `discord_id: Option<String>` oyuncu kaydında. Aynı odada aynı `discord_id` yeniden gelirse eski bağlantı devredilir (mevcut `replaced` mekanizması). Devam jetonu `discord_id`'ye bağlı.
- Web modu `name` kabul etmeye devam eder.

## 4. Odalar
- `HashMap<String, Arc<Mutex<World>>>`: web `"web"`, Discord `"d:<instance_id>"`. Tick tüm odaları gezer; boş Discord odaları bir süre sonra silinir. Oda sayısı/kimlik uzunluğu sınırlı.
- `instanceId`: `discordSdk.instanceId`.
- Güven: `GET https://discord.com/api/applications/{app_id}/activity-instances/{instance_id}` (`Bot <token>`) → `users[]` içinde `discord_id` yoksa reddet; (instance, discord_id) için ~60 sn önbellek.

## 5. URL mapping / proxy
- Trafik `https://<client_id>.discordsays.com` üzerinden. Portal'da tek mapping: PREFIX `/` → TARGET sunucu/tünel host'u. İstemci göreli `/ws` ve `/api/token` kullanır (net.js zaten göreli).
- `patchUrlMappings` gerekmiyor.
- CSP: tüm asset/font/doku kendi origin'inden (dış CDN yok). YouTube ileride ayrı mapping.
- Dev: tünel hedefi Vite 5173; Vite'a `/api` proxy'si eklenir.

## 6. Miraç'ın Portal adımları
1. Discord Ayarlar → Gelişmiş → Geliştirici Modu açık.
2. discord.com/developers/applications → New Application.
3. Activities → Settings → "Enable Activities".
4. OAuth2: Client ID + Client Secret (secret yalnız sunucu env'i).
5. Bot: token (instance doğrulaması).
6. Env: sunucu `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`; istemci `VITE_DISCORD_CLIENT_ID`.
7. Sunucu + `npx vite` çalışırken `cloudflared tunnel --url http://localhost:5173` → `xxx.trycloudflare.com`.
8. Activities → URL Mappings: PREFIX `/`, TARGET `xxx.trycloudflare.com`.
9. "Launch" entry point komutu var mı kontrol.
10. Ses kanalı → App Launcher → uygulama.
- Başlatma yalnız sahip + developer team; arkadaşlar Team'e eklenir. Tünel yeniden başlayınca mapping güncellenir.

## 7. Katılımcı kancaları (sonra)
- `commands.getActivityInstanceConnectedParticipants()`, `subscribe(Events.ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE, cb)`; `discord.js` içinde `onParticipants(cb)` sarmalayıcı, şimdilik oyunda kullanılmaz. Koltuk devralma (Discord'dan gerçekten çıkınca) bu kancayla + sunucu doğrulamasıyla sonra.

## 8. Görevler
1. Sunucu: `reqwest` (rustls, json, form). `discord.rs`: `exchange_code`, `fetch_me`, `verify_instance` (önbellekli); taban URL `DISCORD_API_BASE` env (test için).
2. `main.rs`: `POST /api/token`, oda map'i, join `mode` dalı, boş oda temizliği. Env yoksa Discord modu kapalı, web çalışır.
3. `protocol.rs`: Join'a opsiyonel `mode`, `access_token`, `instance_id`. `world.rs`: `discord_id`.
4. İstemci: `discord.js`; `main.js` Discord'daysa giriş ekranını atlar; `net.js` join'e token + instanceId ekler (sessionStorage try/catch).
5. Vite `/api` proxy, `.env.example` (sırsız).
6. Yerel testler: sahte Discord API (axum) ile `exchange_code`/`fetch_me` testleri; oda izolasyonu; aynı `discord_id` devralma; web join regresyonu. Gerçek `ready/authorize/authenticate` yalnız Discord içinde.
