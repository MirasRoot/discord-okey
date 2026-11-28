# RAPOR-13-fix3 — İnceleme Bulguları Düzeltmeleri

## Kapsam ve Değişiklikler

1. **Birikimli 25 Hz hareket gönderimi ve ardışık tekrar koruması**
   - `client/src/main.js`: `MOVE_SEND_INTERVAL_MS = 40` ve `MOVE_CATCHUP_MAX_MS = 120` ile birikimli zamanlamaya (`lastMoveSentAt += 40`, fark `> 120 ms` ise `lastMoveSentAt = now`) geçildi; 60 Hz rAF'ta 20 Hz'e düşme engellendi, 30 msg/sn sınırı korunarak ortalama 25 Hz sağlandı. `~24-25 Hz` yorumları güncellendi.
   - `client/src/interp.js`: Sunucu zamanı gerektirmeden, yürüyüş (`walk`) sırasında 40 ms tikte konum ve yön değişmeden gelen tek ardışık özdeş örnekleri (`<= 65 ms`) tampona eklemeyip atlama koruması eklendi; 2. ardışık tikte (örn. duvara dayanma) örnek normal kabul edilir.

2. **Durma onayı ve hareketsizken periyodik konum tazeleme**
   - `client/src/main.js`: Hareket durduktan sonra (`walk -> idle`) son konum ~250 ms sonra (`MOVE_STOP_CONFIRM_MS`) bir kez daha, duruyorken ~1 sn'de bir (`MOVE_IDLE_HEARTBEAT_MS`) tekrar gönderilir. Gönderimler aynı 40 ms zamanlama kapısından geçer ve 30 msg/sn sınırını aşmaz.

3. **`admin_kaldir` aktif okey katılımcısında bozulma akışı**
   - `server-rs/src/world.rs`: `handle_admin_kaldir` hedef oyuncu aktif (bitmemiş) bir okey oturumunda katılımcıysa `handle_stand` iptal yolu yerine `abort_okey_table_inner(masa, "admin", seat, false, Some("Yönetici"), now)` çağırır (`okey_bozuldu`, defter özeti, masadaki herkes ve yancı kalkar). Lobi ve yancı koltuğunda mevcut davranış korunur.

4. **`admin_engelle` kendini engelleme reddi**
   - `server-rs/src/world.rs`: `handle_admin_engelle` içinde `engelle == true` iken `hedef_discord_id` adminin kendi `discord_id`'si ile eşleşiyorsa işlem reddedilir (`Vec::new()`).

5. **Yancı koltuğu engel kontrolü**
   - `server-rs/src/world.rs`: `handle_yanci_otur` içinde `self.is_player_blocked(player_id)` denetimi eklendi; engelli oyuncu yancı koltuğuna oturamaz ve `ERR_TABLE_BLOCKED` ile `okey_hata` bildirimi alır.

6. **Yönetici paneli `<select>` seçiminin korunması**
   - `client/src/admin.js`: Panel yeniden kurulurken düşmüş koltuk satırlarındaki `<select>` aday seçimleri (`selectedCandidates`, `data-seat-key`) okunup aday hâlâ uygunsa korunur; aktif olmayan koltuk anahtarları temizlenir. Tüm metinler `textContent` ile yazılmaya devam eder.

## Rust Testleri (`server-rs/src/world.rs`)

- `admin_kaldir_lobide_yancida_ve_aktif_oyunda_calisir` güncellendi (lobi, yancı ve aktif oyunda `okey_bozuldu` + `defter` + herkesin kalkması).
- `admin_kendini_engelleyemez` eklendi.
- `admin_engelle_yanci_koltugunu_da_kapsar` eklendi.

> Not: Kısıt gereği terminal/komut çalıştırılmadı ve commit atılmadı; değişiklikler ve testler kaynak düzeyinde doğrulandı.
