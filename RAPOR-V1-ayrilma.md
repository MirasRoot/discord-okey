# Rapor: V1 — Discord'dan / Sesten Çıkınca Anında Düşme (#6 kalan)

Terminal kullanılmadı (derleme/test çalıştırılmadı; mevcut test düzeniyle uyumlu birim ve bütünleşik Rust testleri eklendi). Yalnızca istem kapsamındaki dosyalar değiştirildi; okey kural motoruna, istemci okey dosyalarına ve `KAHVEHANE_WEB_MODE` davranışına dokunulmadı.

## Değişiklikler (dosya:satır)

- `server-rs/src/protocol.rs:49-50`, `server-rs/src/protocol.rs:249`: İçeriksiz `{ t: "katilimci_degisti" }` istemci ipucu için `ClientMsg::KatilimciDegisti` eklendi (ek alanlar yok sayılır). Test: `server-rs/src/protocol.rs:357-368`.
- `server-rs/src/discord.rs:127`, `server-rs/src/discord.rs:314`, `server-rs/src/discord.rs:621-698`: `DiscordClient::fetch_instance_participants` eklendi. Pozitif `instance_cache`'i atlayıp Bot token ile güncel katılımcı listesini çeker; mevcut küresel hız sınırı/semafor (`acquire_outbound_permit`), 429 devre kesici (`handle_rate_limit(..., true)`) ve 404 için 5 sn negatif önbellek (`neg_instance_missing_cache`, `NEG_INSTANCE_CACHE_TTL`) kurallarına uyar; listeden çıkan kullanıcıların eski pozitif `instance_cache` kayıtlarını temizler. Sahte Discord test yardımcıları ve birim testi: `server-rs/src/discord.rs:752-779`, `server-rs/src/discord.rs:890-992`, `server-rs/src/discord.rs:1556-1626`.
- `server-rs/src/world.rs:295-342`: `is_active_okey_participant` dışa açıldı, `has_active_okey_game` ve `reconcile_discord_participants` eklendi. Aktif (bitmemiş) okey masasında oturan ve Discord katılımcı listesinde olmayan oyuncu için mevcut `abort_okey_table(masa, "ayrildi", seat, true, now)` yolu çalıştırılır (`okey_bozuldu { masa, neden: "ayrildi", oyuncu_adi, defter }`, herkes kalkar, ayrılan oyuncu silinir, masa yeni oyuna açılır). Salon koltuğu, ayakta veya oyunsuz masadaki oyunculara dokunulmaz. Birim testi: `server-rs/src/world.rs:3422-3533`.
- `server-rs/src/main.rs:43`, `server-rs/src/main.rs:245-283`, `server-rs/src/main.rs:322-339`, `server-rs/src/main.rs:629`, `server-rs/src/main.rs:826`, `server-rs/src/main.rs:899-946`, `server-rs/src/main.rs:978-1148`:
  - Oda başına debounce (`PARTICIPANT_CHECK_INTERVAL = 2 sn`): `trigger_participant_check` ve `spawn_participant_check` oda başına en sık 2 sn'de bir Discord API çağrısı yapar; arada gelen ipuçları tek bir izleyen çağrıda birleştirilir, fazla ipuçları sessizce yutulur.
  - Hem `ClientMsg::KatilimciDegisti` geldiğinde (odada aktif okey oyunu varsa) hem de aktif okey oyuncusunun WebSocket bağlantısı koptuğunda (kopma anında bir kez kontrol) tetiklenir.
  - Web odasında (`"web"`) veya `discord` yapılandırılmamışken ipucu ve kopma kontrolü tamamen yok sayılır (`room_key.strip_prefix("d:")`).
  - API hatası / 429 / devre açık durumlarında oyun bozulmaz, `eprintln!` ile loglanır ve mevcut 15+30 sn kopma kuralı devrede kalır; 404 (`NotInInstance`) boş katılımcı listesi olarak işlenir.
  - Bütünleşik testler: `server-rs/src/main.rs:2366-2784` (listede olmayan oturan oyuncu → `okey_bozuldu { neden: "ayrildi" }`, listede olan → değişiklik yok, kopma anında kontrol, 500/429/devre açık → değişiklik yok, 2 sn içinde 5 ipucu → 1 çağrı + birleştirme, okey dışı/salon oyuncusu → bozulma yok, web modu → yok sayılır).
- `client/src/discord.js:129-165`: `onParticipantsUpdate(sdk, cb)` eklendi (`ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE` olayına abone olur, olay verisi iletmez).
- `client/src/net.js:316-322`: `notifyParticipantsChanged()` eklendi (yalnız Discord modunda ve `welcome` alındıktan sonra içeriksiz `{ t: 'katilimci_degisti' }` gönderir).
- `client/src/main.js:4`, `client/src/main.js:310`: Discord oturumu açılınca `onParticipantsUpdate(session.sdk, () => net.notifyParticipantsChanged())` bağlandı.

## Güvenlik Varsayımları

- **İstemciye güvenmeme**: İstemciden gelen `katilimci_degisti` paketi hiçbir kimlik/liste alanı taşımaz; eklenen alanlar ayrıştırıcıda yok sayılır. Sunucu kararını yalnızca Bot token ile Discord `/applications/{app}/activity-instances/{instance_id}` yanıtına göre verir.
- **DoS ve Discord API koruması**: İpucu mesajı mevcut soket hız sınırı (`MAX_MSG_PER_SEC = 30`, `MAX_MSG_BYTES = 1024`) ve `join` sonrası oturum doğrulamasına tabidir. Oda başına 2 sn debounce + birleştirme (oda başına en çok 1 görev), aktif okey oyunu olmayan odalarda çağrının atlanması, küresel token kovası/semafor, 429 devre kesici ve 404 5 sn negatif önbelleği API taşmasını engeller.
- **Önbellek tutarlılığı**: Katılımcı kontrolü 60 sn'lik pozitif `instance_cache`'i atlar ve listeden çıkmış kullanıcıların eski pozitif önbellek kayıtlarını temizleyerek ayrılan kullanıcının eski önbellekle hemen yeniden katılmasını önler.
- **Fail-safe bozulma**: Discord API hatası, zaman aşımı veya açık devre kesici durumunda hiçbir oyun haksız yere bozulmaz; mevcut 15+30 sn bağlantı kopma kuralı yedek olarak çalışmayı sürdürür.
- **Web modu izolasyonu**: `"web"` odasında `katilimci_degisti` ve kopma tetiği hiç çalışmaz; `KAHVEHANE_WEB_MODE` davranışı değişmeden korunur.
