# İstem: M4 — Discord iskeleti, YALNIZ SUNUCU tarafı

Dal: `m3-masa`. `SPEC-M4-discord.md`'yi oku; bu pakette yalnız **sunucu** maddeleri (§2 sunucu kısmı, §3, §4, §8 madde 1-3 ve 6'nın sunucu testleri).

Kesin kurallar:
- Terminal/komut YOK (derleme/test orkestratörde).
- YALNIZ `server-rs/` altında çalış. `client/`, `okey-kural/`, `tests-*.mjs`, `docs/` DOKUNMA (başka bir ajan şu an `client/` üzerinde çalışıyor).
- **Web modu birebir aynı kalmalı:** `{t:'join', name, resume?}` mesajı, `welcome` şekli, oyun akışı, devam jetonu, away/replaced davranışı değişmez. Mevcut `tests-okey.mjs` (42 kontrol) ve `tests-proto.mjs` hiç değişmeden geçmeli. Web oyuncuları sabit `"web"` odasında.
- Discord env değişkenleri (`DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`, isteğe bağlı `DISCORD_API_BASE`) yoksa Discord modu kapalı: `/api/token` 503 döner, `mode:'discord'` join reddedilir; web etkilenmez.
- Sırlar asla loglanmaz, istemciye dönmez, hata mesajına girmez.
- Yeni bağımlılık yalnız `reqwest` (default-features=false, features: rustls-tls, json) — sürümü Cargo.toml'a sabit yaz (ör. "0.12"). Başka bağımlılık ekleme.

Yapılacaklar:
1. `server-rs/src/discord.rs`: `DiscordConfig::from_env()`, `exchange_code(code) -> access_token` (POST {base}/oauth2/token, form: client_id, client_secret, grant_type=authorization_code, code), `fetch_me(access_token) -> {id, global_name|username, avatar}` (GET {base}/users/@me, Bearer), `verify_instance(instance_id, discord_id)` (GET {base}/applications/{app_id}/activity-instances/{instance_id}, `Bot` token; `users[]` içinde mi) + (instance, discord_id) için 60 sn önbellek. `base` varsayılan `https://discord.com/api`. Zaman aşımı 5 sn. Girdi doğrulama: `code` ≤ 512, `access_token` ≤ 512, `instance_id` ≤ 128 ve yalnız `[A-Za-z0-9_-:]`.
2. `main.rs`: `POST /api/token` (JSON `{code}`, gövde ≤ 4 KB) → `{access_token}` ya da 400/502/503 (ayrıntısız). Odalar: `HashMap<String, Arc<Mutex<World>>>`; web → `"web"`, Discord → `"d:<instance_id>"`; oda sayısı sınırı 64; tick tüm odaları gezer; içinde hiç oyuncu (away dahil) kalmayan Discord odası 5 dk sonra silinir. Join'den önce oda seçilemez: ilk mesaj `join` olmalı (mevcut davranış).
3. `protocol.rs`: Join'a opsiyonel `mode`, `access_token`, `instance_id`. `mode:'discord'` ise sunucu `fetch_me` + `verify_instance` yapar; isim Discord adından (mevcut isim temizliğiyle), istemci `name` yok sayılır. Başarısızsa `{"t":"join_hata","mesaj":"Discord doğrulaması başarısız."}` ve bağlantı kapanır.
4. `world.rs`: oyuncuya `discord_id: Option<String>`; aynı odada aynı `discord_id` tekrar katılırsa mevcut "replaced" mekanizmasıyla eski bağlantı devredilir (aynı oyuncu, aynı koltuk). Devam jetonu Discord modunda `discord_id` ile eşleşmezse yok sayılır. `welcome`'a ve `state` oyuncusuna `avatar: Option<String>` (yalnız Discord avatar hash'i, URL değil) ekle; web'de null/eksik.
5. Testler (Rust, `server-rs/tests/` ya da modül içi `#[cfg(test)]`): sahte Discord API'yi axum ile rastgele portta kur, `DISCORD_API_BASE` ile bağla: `exchange_code` başarı/hata, `fetch_me` başarı/401, `verify_instance` kullanıcı listede/listede değil/404, önbellek ikinci çağrıda API'ye gitmiyor, girdi doğrulama reddi. Oda izolasyonu birim testi: iki farklı instance aynı dünyayı görmüyor.

Bitince `RAPOR-M4-sunucu.md`: dosya:satır, eklenen bağımlılık, testlerin adı, emin olmadıkların. Kısa.
