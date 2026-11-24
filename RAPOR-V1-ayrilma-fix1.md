# Rapor: #6 ayrılma fix1

Kapsam: `server-rs/src/{world.rs,main.rs,discord.rs}` (terminal kullanılmadı, commit atılmadı).

## Yapılan Değişiklikler

1. **İki ardışık kontrol (≥2 sn) + 404 kuralı + bağlı oyuncuya kick (`world.rs`, `main.rs`, `discord.rs`)**
   - `world.rs`: `Player::discord_missing_since` ve `World::discord_not_in_instance_since` eklendi (`PARTICIPANT_MISSING_CONFIRM = 2 sn`).
   - `reconcile_discord_participants` / `reconcile_discord_participants_with_confirm`: aktif okey masasında oturan oyuncu ilk eksik görülüşte bozulmaz; zaman damgası tutulur ve `ReconcileOutcome::recheck_after` ile izleyen doğrulama planlanır. Arada listede görünürse (veya yeniden katılım / kalkış / yeni oyun) sıfırlanır. Yalnız arada ≥2 sn olan iki ardışık kontrolde eksikse `okey_bozuldu { neden: "ayrildi" }` üretilir.
   - `reconcile_discord_not_in_instance` / `reconcile_discord_not_in_instance_with_confirm`: `404 / NotInInstance` tek seferde masayı bozmaz; aynı iki ardışık (≥2 sn) kuralı oda düzeyinde uygulanır. `discord.rs`'deki `ParticipantsFetch` (`Users` / `NotInInstanceFresh` / `NotInInstanceCached`) sayesinde 5 sn'lik 404 negatif önbelleği sahte ikinci 404 sayılmaz; önbellek süresi dolunca taze kontrol yapılır.
   - `kick_player_socket` (`abort_okey_table` ve `remove_player`): kaldırılacak oyuncu hâlâ bağlıysa (`conn_id.is_some()`) önce mevcut kick yoluyla soketine `join_hata` (`KICK_ERR_DISCORD_LEFT`) + `kick_tx` gönderilip kapatılır, sonra oyuncunun kaydı silinir (hayalet istemci kalmaz).

2. **Katılımcı kontrolü için yalıtılmış kota ve devre kesici (`discord.rs`)**
   - `fetch_instance_participants_detailed` için küresel kovadan ayrı `participant_guard_state` (3 istek/sn, patlama 6) ve `participant_semaphore` (≤2) eklendi.
   - Bu route'tan dönen 429 yanıtları yalnız `participant_guard_state` devresini `Retry-After` kadar açar; küresel devreyi (`exchange_code`, `fetch_me`, `verify_instance`) etkilemez.

3. **Atlanan kontrolün en çok 1 kez tekrarı (`main.rs`)**
   - `spawn_participant_check` içinde `Busy` / `Upstream` (devre açık dahil) nedeniyle atlanan kontroller debounce aralığı sonrası en çok 1 kez otomatik tekrarlanır (`auto_is_error_retry` ile sonsuz döngü engellenir).

## Eklenen / Güncellenen Testler

- `world.rs`:
  - `discord_katilimci_mutabakati_oturan_bozar_disindakine_dokunmaz` (ilk eksik → bozulma yok, <2 sn → bozulma yok, ≥2 sn → bozulma + bağlı oyuncuya `join_hata` ve kick).
  - `discord_katilimci_arada_gorunurse_sifirlanir_ve_404_iki_ardisik_kurali` (arada görünür → sıfırlanır; 404 tek sefer → bozulma yok; 2 sn sonra ardışık 404 → bozulma + kick).
- `discord.rs`:
  - `katilimci_route_429_ve_kovasi_join_yolunu_busy_yapmaz` (katılımcı 429 ve kova tükenmesi join/token/verify_instance yolunu `Busy` yapmaz; taze vs önbellekli 404 ayrımı).
- `main.rs`:
  - `discord_katilimci_ayrildi_aninda_bozulma_ve_listede_olan_degisiklik_yok` ve `discord_katilimci_debounce_bes_ipucu_tek_cagri_ve_birlestirme` iki ardışık doğrulama + bağlı oyuncu WS kick kontrolüyle güncellendi.
  - `discord_404_tek_sefer_bozmaz_ve_iki_ardisik_bozar`
  - `discord_atlanan_kontrol_en_cok_bir_tekrar_ve_429_join_izolasyonu`

## Doğrulama Notu

- Terminal kısıtı nedeniyle `cargo test` çalıştırılmadı; tüm değişiklikler statik kod ve test incelemesiyle doğrulandı.
