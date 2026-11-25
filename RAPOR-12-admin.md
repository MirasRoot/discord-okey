# RAPOR-12: Admin Katmanı

## Yapılan Değişiklikler

### Sunucu (`server-rs/src/`)
- **`protocol.rs`**:
  - `is_valid_discord_snowflake` (17-20 ASCII rakam + `u64` aralığı) ve `parse_player_id` (1-32 ASCII alfanümerik/`_`/`-`) doğrulayıcıları eklendi.
  - `ClientMsg` altına `AdminKaldir`, `AdminEngelle`, `AdminOturt`, `AdminBoz` varyantları ve sınırlı/panic'siz JSON ayrıştırması eklendi.
  - `StateMsg`'ye `ben_admin` ve `engellenenler`, `PlayerSnapshot`'a `discord_id` ve `engelli` alanları `skip_serializing_if` ile eklendi (yalnız adminin kendisine giden `state` paketinde serileştirilir).
- **`okey.rs`**:
  - `OkeySession::replace_dropped_seat` eklendi: yalnız devam eden oyunda düşme penceresindeki (`dusmus[seat] && kopma_zamani[seat].is_some()`) koltuğu yeni oyuncuya devreder, `dusmus`/`kopma_zamani`/`ardisik_zaman_asimi`/`kapali_taslar` alanlarını temizler ve sıra o koltuktaysa süreyi tazeler.
- **`world.rs`**:
  - `KAHVEHANE_ADMIN_DISCORD_IDS` env ayrıştırıcısı (`parse_admin_discord_ids`, `admin_discord_ids_from_env`) eklendi; boşluk kırpar, yalnızca geçerli snowflake kimliklerini kabul eder, kimlikleri loglamaz.
  - `World`'e `admin_discord_ids` ve bellek içi `blocked_discord_ids` eklendi; `is_admin` yalnızca sunucu doğrulamalı `discord_id` üzerinden denetlenir (web modunda daima `false`).
  - `build_state_deliveries`: admin olmayanlara `ben_admin`/`engellenenler`/`discord_id`/`engelli` alanları hiç gönderilmez; `ben_admin: true` yalnız adminin kendisine gider.
  - 4 yetki eklendi (admin olmayandan gelen her mesaj sessizce yok sayılır):
    1. `handle_admin_kaldir`: oyuncuyu masadan/yancı koltuğundan anında kaldırır (`handle_stand` + hedefe bildirim; aktif oyunda mevcut iptal yolu).
    2. `handle_admin_engelle`: Discord kimliğini sunucu belleğinde masaya oturmaya karşı engeller/açar; engelli oturma denemesi `handle_sit_deliveries` içinde reddedilip `okey_hata` ile bildirilir.
    3. `handle_admin_oturt`: düşme (dönüş) penceresinde dolu-rezerve koltuğa oturtma istisnası; aktif (düşmemiş) koltukları reddeder.
    4. `handle_admin_boz`: mevcut `okey_bozuldu` (`neden: "admin"`) yoluyla oyunu bozar, herkes kalkar ve masa açılır.
- **`main.rs`**:
  - `RoomStore` admin kimliklerini yalnızca Discord odalarına aktarır; `web` odası ve Discord kapalı modda admin listesi her zaman boştur.
  - `tick_all_rooms`, `Sit`/`SitSalon` ve 4 `Admin*` mesajı ilgili `World` metodlarına bağlandı (mevcut genel `MAX_MSG_PER_SEC` hız sınırı altında).

### İstemci (`client/src/`)
- **`admin.js`** (yeni): yalnızca `ben_admin === true` iken görünür yönetici paneli bölümü; tüm metinler `textContent` ile yazılır (`innerHTML` yok). Masa başına "Oyunu Boz", düşen koltuk için oyuncu seçip "Oturt", oyuncu listesinden "Kaldır" ve "Engelle / Engeli Aç" kontrollerini içerir.
- **`settings.js`**: ESC ayarlar kartına kaydırma ve isteğe bağlı ek bölüm (`extraSectionEl`, `onSync`) desteği eklendi.
- **`okey-ui.js`**: `handleOkeyBozuldu` içinde `neden === 'admin'` mesajı ve yönetici paneli için salt-okunur `getTableAdminInfo` eklendi.
- **`main.js`**: `state` yayınından `ben_admin`/`engellenenler` ve oyuncu `discord_id`/`engelli` takibi, kopma/yenilemede sıfırlama, `okey_el_sonu`/`okey_bozuldu` yönlendirmesi ve admin için `F9` kısayolu bağlandı.

## Eklenen Rust Testleri
- `protocol::tests::admin_mesajlari_ayristirilir_ve_gecersiz_girdiler_reddedilir`
- `world::tests::admin_env_ayristirma_bos_bozuk_bosluklu`
- `world::tests::admin_state_bayragi_yalniz_admine_gider_ve_web_modunda_kapali`
- `world::tests::admin_yetkisiz_mesajlar_sessizce_yok_sayilir`
- `world::tests::admin_kaldir_lobide_yancida_ve_aktif_oyunda_calisir`
- `world::tests::admin_engelle_oturma_reddi_bildirim_ve_engel_acma`
- `world::tests::admin_oturt_dusme_penceresinde_istisna_ve_aktif_koltuk_reddi`
- `world::tests::admin_boz_mevcut_okey_bozuldu_yoluyla_masayi_acar`
- `tests::admin_env_ve_web_modunda_admin_tamamen_kapali` (`main.rs` WS uçtan uca)

## Doğrulama Notu
- İstem gereği `run_command` kullanılmadı ve commit atılmadı; Docker `rust:1-slim` üzerinde `cargo test` ve istemci derleme/test doğrulaması orkestratörde çalıştırılmalıdır.
- Gerçek admin Discord ID'si kod, test, log veya raporda hiçbir yere yazılmadı.
