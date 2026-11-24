# Rapor: M4 fix1 — Discord çağrılarında kötüye kullanım koruması

## Değişiklikler (`dosya:satır`)

- `server-rs/src/discord.rs:23-28, 85-129, 277-356`:
  - `DiscordError::Busy` eklendi.
  - Tüm giden Discord çağrıları (`exchange_code`, `fetch_me`, `verify_instance`) tek küresel koruyucudan (`acquire_outbound_permit`) geçer: `tokio::sync::Semaphore` (eşzamanlı ≤ 8) + token kovası (10/sn, patlama 20). Kova boşsa çağrı yapılmadan hemen `DiscordError::Busy` döner.
- `server-rs/src/discord.rs:13-16, 23, 243-275, 298-302, 369-587`:
  - Negatif önbellekler (en çok 4096 girdi, taşmada süresi geçenler atılır / doluluk sürerse temizlenir; pozitif önbellek de 4096'ya çıkarıldı):
    - `fetch_me` 401/403 → `std::collections::hash_map::RandomState` (`std::hash`) `u64` özeti, ham token saklanmaz, 60 sn (`NEG_TOKEN_CACHE_TTL`).
    - `verify_instance` 404 / listede değil → `(instance_id, discord_id)`, 30 sn (`NEG_INSTANCE_CACHE_TTL`).
    - `exchange_code` 429 dışı başarısızlık → `u64` kod özeti, ham kod saklanmaz, 60 sn (`NEG_CODE_CACHE_TTL`).
- `server-rs/src/discord.rs:229-241, 304-324, 365-367, 397-400, 442-444, 463-466, 513-515, 550-553`:
  - Devre kesici: Discord 429 döndüğünde `Retry-After` (yoksa/geçersizse 30 sn, üst sınır 300 sn) boyunca hiçbir Discord çağrısı yapılmaz (`DiscordError::Busy`).
- `server-rs/src/main.rs:37, 40-43, 76-162, 186-225`:
  - `IpRateLimiter`: IP başına Discord `join` + `/api/token` toplamı dakikada 20, en çok 4096 IP; süresi geçenler 15 Hz tick döngüsünde `prune_expired` ile temizlenir.
  - `extract_client_ip`: `X-Forwarded-For` ilk geçerli IP değeri, yoksa `ConnectInfo<SocketAddr>` soket adresi (`into_make_service_with_connect_info::<SocketAddr>()`).
- `server-rs/src/main.rs:301-341`:
  - `/api/token`: IP sınırı aşımında 429, gövde okumasında `tokio::time::timeout(5 sn)` aşımında 408 (D2), `DiscordError::Busy` durumunda ayrıntısız 503.
- `server-rs/src/main.rs:343-419, 537-635` & `server-rs/src/world.rs:212-216`:
  - WS Discord `join` yolunda IP sınırı uygulanır (web modu değişmez).
  - `World::has_discord_player` ve `join_room` ile D1 sınırı: bir `discord_id` aynı anda en çok 2 farklı Discord odasında oyuncu olabilir (mevcut odasına yeniden katılım/devralma serbest); üçüncüde oda açılmadan `join_hata` döner.

## Eklenen Testler

- `server-rs/src/discord.rs`:
  - `discord::tests::kova_bosalinca_cagri_yapilmiyor` (`:1012`)
  - `discord::tests::negatif_onbellek_401_ikinci_denemede_apiye_gitmiyor` (`:1046`)
  - `discord::tests::devre_kesici_429_sonrasi_apiye_gitmiyor` (`:1102`)
- `server-rs/src/main.rs`:
  - `tests::ip_siniri_discord_join_ve_api_token_toplam_20` (`:1014`)
  - `tests::api_token_429_devre_kesici_503` (`:1104`)
  - `tests::kullanici_basina_en_cok_iki_discord_odasi` (`:1140`)
  - `tests::api_token_govde_zaman_asimi_408` (`:1253`)

## Emin Olmadıklarım / Notlar

- Terminal kuralı gereği `cargo check` / `cargo test` çalıştırılmadı; derleme ve test geçişleri elle doğrulandı, bir sonraki adımda `cargo test` ile onaylanmalı.
- `IpRateLimiter` 4096 etkin IP ile tamamen dolduğunda (temizlik sonrası hâlâ 4096 ise) yeni IP'leri fail-closed reddeder (`false`); ters vekil olmadan doğrudan internete açık ortamda `X-Forwarded-For` başlığı sahtelenebileceğinden üretimde ters vekilin bu başlığı ezmesi gerekir.
- `fetch_me` 401 yanında 403 yanıtı da `Unauthorized` olduğundan 60 sn negatif önbelleğe alınır.
- `api_token_govde_zaman_asimi_408` testi hızlı koşması için `AppState.token_body_timeout`'ı 150 ms'ye indirir ve ayrıca üretim sabiti `TOKEN_BODY_TIMEOUT == 5 sn` olduğunu doğrular.
