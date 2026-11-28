# Rapor: M4 — Discord İskeleti (Sunucu)

## Değişen / Eklenen Dosyalar
- `server-rs/Cargo.toml:13` — `reqwest` bağımlılığı eklendi.
- `server-rs/src/discord.rs:1-719` — `DiscordConfig::from_env`, `DiscordClient` (`exchange_code`, `fetch_me`, `verify_instance` + 60 sn önbellek), girdi doğrulama (`code` ≤ 512, `access_token` ≤ 512, `instance_id` ≤ 128 `[A-Za-z0-9_-:]`, avatar hash filtresi), sırları maskeleyen `Debug` ve axum sahte Discord API testleri.
- `server-rs/src/protocol.rs:6-13,38-57,68-84,121-153` — `ClientMsg::Join`'a opsiyonel `mode`, `access_token`, `instance_id`; `JoinHataMsg`; `WelcomeMsg` ve `PlayerSnapshot`'a web'de atlanan (`skip_serializing_if`) opsiyonel `avatar`.
- `server-rs/src/world.rs:119-123,208-390,1041,1159-1332` — `Player`'a `discord_id` ve `avatar`; `World::is_empty`; Discord modunda `discord_id` eşleşmeyen devam jetonunu yok sayma ve aynı `discord_id` için mevcut `replaced` mekanizmasıyla koltuk koruyarak devralma; birim testleri.
- `server-rs/src/main.rs:34-68,70-227,239-558,576-797` — `POST /api/token` (≤ 4 KB gövde, ayrıntısız 400/502/503), `RoomStore` (`HashMap<String, Arc<Mutex<World>>>`, `"web"` + `"d:<instance_id>"`, 64 oda sınırı), tüm odaları gezen tick + boş Discord odalarını 5 dk sonra silme, `mode:'discord'` doğrulama dalı (`join_hata` + temiz kapatma) ve testler.

## Eklenen Bağımlılık
- `reqwest = { version = "0.12", default-features = false, features = ["rustls-tls", "json"] }` (`server-rs/Cargo.toml:13`). Başka bağımlılık eklenmedi.

## Eklenen Testler (`#[cfg(test)]`)
- `discord::tests::exchange_code_basari_ve_hata` (`server-rs/src/discord.rs:550`)
- `discord::tests::fetch_me_basari_fallback_ve_401` (`server-rs/src/discord.rs:567`)
- `discord::tests::verify_instance_listede_degil_404_ve_onbellek` (`server-rs/src/discord.rs:604`)
- `discord::tests::girdi_dogrulama_reddi` (`server-rs/src/discord.rs:638`)
- `discord::tests::env_eksikse_discord_kapali_ve_sirlar_gizli` (`server-rs/src/discord.rs:694`)
- `world::tests::ayni_discord_id_devralma_ve_koltuk_koruma` (`server-rs/src/world.rs:1166`)
- `world::tests::discord_devam_jetonu_baska_discord_id_ile_yok_sayilir` (`server-rs/src/world.rs:1240`)
- `world::tests::web_join_regresyon_ve_avatar_yok` (`server-rs/src/world.rs:1287`)
- `tests::oda_izolasyonu_farkli_instance_farkli_dunya` (`server-rs/src/main.rs:584`)
- `tests::oda_sayisi_siniri_ve_bos_discord_odasi_silme` (`server-rs/src/main.rs:676`)
- `tests::api_token_kapali_503_gecersiz_400_ve_basari_200` (`server-rs/src/main.rs:712`)

## Emin Olunmayan Noktalar
- Terminal/derleme çalıştırılmadığı için `cargo test` ve `tests-okey.mjs` / `tests-proto.mjs` orkestratör tarafından doğrulanmalı.
- `reqwest` 0.12'de `form` feature'ı olmadan çalışabilmesi için OAuth2 form gövdesi `discord.rs`'te doğrudan `application/x-www-form-urlencoded` olarak kodlandı; `axum::Form` ile sahte API testinde doğrulanır.
- `MAX_ROOMS = 64` sınırı `"web"` odası dahil toplam oda sayısını sınırlar (1 web + en fazla 63 Discord odası); yalnız Discord odaları için 64 isteniyorsa kontrol `rooms.len() >= MAX_ROOMS + 1` yapılabilir.
- Gerçek Discord API `oauth2/token` yanıtındaki `access_token` biçimi printable ASCII (`0x21..=0x7e`, ≤ 512) olarak doğrulandı; Discord alışılmadık uzunlukta token döndürürse `MAX_TOKEN_LEN` büyütülebilir.
