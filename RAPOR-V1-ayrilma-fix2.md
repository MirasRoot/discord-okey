# Rapor: #6 ayrılma fix2

## Değişiklikler (`server-rs/src/world.rs`)

- `PARTICIPANT_MISSING_WINDOW_GRACE = Duration::from_secs(10)` eklendi (`max_window = confirm_after.saturating_add(PARTICIPANT_MISSING_WINDOW_GRACE)` → varsayılan 2+10 = 12 sn).
- `reconcile_discord_participants_with_confirm` (`discord_missing_since`): `now.saturating_duration_since(first_seen) > max_window` ise masa bozulmaz; zaman damgası `Some(now)` olarak yenilenir ve izleyen kontrol `recheck_after = Some(confirm_after)` ile planlanır.
- `reconcile_discord_not_in_instance_with_confirm` (`discord_not_in_instance_since`): aynı üst süre sınırı eklendi; `elapsed > max_window` ise masa bozulmaz, damga `Some(now)` yapılır ve `recheck_after = Some(confirm_after)` döner.
- Birim testi `discord_eksik_ve_404_bayat_damga_pencere_asimi_sifirlanir` eklendi:
  - Oyuncu eksik damgası: `t0` → `t0+60 sn` (bozulma yok, yeni ilk görülüş) → `t0+63 sn` (bozulma + kick).
  - Oda 404 damgası: `t0` → `t0+60 sn` (bozulma yok, yeni ilk görülüş) → `t0+63 sn` (bozulma + kick).
  - Sınır doğrulaması: tam 12 sn bozar, 12 sn + 1 ms yeni ilk görülüş sayılır.

## Not

- İstem gereği terminal/komut kullanılmadığı için `cargo test` çalıştırılmadı; değişiklikler ve testler statik olarak doğrulandı. Commit atılmadı.
