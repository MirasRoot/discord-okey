# Rapor: M2 fix3 — Oturum Sürdürme Review Düzeltmeleri

1. **Away oyuncu tahliyesi ve `MAX_AWAY = 16`:**
   - `server-rs/src/world.rs:26`, `server-rs/src/world.rs:197-203`: `MAX_AWAY = 16` ve en eski `disconnected_at` kaydını seçen `oldest_away_id` eklendi.
   - `server-rs/src/world.rs:288-295`: Yeni `join` geldiğinde `MAX_PLAYERS` doluysa en eski away oyuncu `remove_player` ile (koltuk boşaltma + `left` + oyundaysa `okey_iptal`) çıkarılıp yeni oyuncu alınır; away yoksa reddedilir.
   - `server-rs/src/world.rs:583-620`, `server-rs/src/main.rs:304-312`: `mark_disconnected` away sayısı `MAX_AWAY`'i aşarsa en eski away oyuncuyu aynı `remove_player` akışıyla çıkarıp tüm iletileri (`Vec<Delivery>`) döner.

2. **`welcome.resumed`:**
   - `server-rs/src/protocol.rs:35-46`, `server-rs/src/world.rs:231-241`, `server-rs/src/world.rs:308-318`: `WelcomeMsg`'ye `resumed: bool` eklendi (jetonla devamda `true`, yeni girişte `false`).
   - `client/src/main.js:232-265`: Devam kararı `msg.resumed === true` ile verilir (`myId = msg.id` korunur/atanır); `false` ise mevcut tam sıfırlama (`clearAllPlayers`, `okeyUI.resetOnDisconnect`) çalışır.

3. **Away iken iptal edilen oyun:**
   - `server-rs/src/world.rs:267-283`: Jetonla devam eden oyuncu aktif okey oturumunda değilse (veya oturum yoksa) ona yalnız `{"t":"okey_iptal","neden":"Sen yokken oyun sona erdi."}` gönderilir; oturumdaysa mevcut `handle_okey_sync` akışı çalışır.
   - `client/src/okey-ui.js:2010-2019`: `handleOkeyIptal` oyun durumunu sıfırlar ve yalnızca önceden aktif oyun görünümü varken bildirim gösterir.

4. **Aynı jetonla iki canlı sekme çekişmesi (`replaced`):**
   - `server-rs/src/protocol.rs:48-51`, `server-rs/src/world.rs:223-255`: Oturum devralınırken eski bağlantının kanalına önce `{"t":"replaced"}` gönderilir, ardından `kick_tx` tetiklenir.
   - `server-rs/src/main.rs:92-115`, `server-rs/src/main.rs:126`, `server-rs/src/main.rs:141-150`, `server-rs/src/main.rs:271-274`, `server-rs/src/main.rs:314-325`: Devralınan (`kicked`) bağlantıda `writer_task` iptal edilmeden önce kuyruklanan `replaced` ve `Close` çerçevesinin gönderilmesi (en çok 2 sn) beklenir.
   - `client/src/net.js:30-36`, `client/src/net.js:42`, `client/src/net.js:85`, `client/src/net.js:111`, `client/src/net.js:122`, `client/src/net.js:163-178`, `client/src/net.js:203`: `replaced` alınınca `sessionStorage` jetonu silinir, yeniden bağlanma/watchdog durdurulur ve `onReplaced` çağrılır.
   - `client/src/ui.js:4-5`, `client/src/ui.js:16`, `client/src/ui.js:41-56`, `client/src/ui.js:113`, `client/src/main.js:186-188`: Üst şeritte `"Bu oturum başka bir sekmede açıldı."` gösterilir.

5. **Away hedef engeli:**
   - `server-rs/src/world.rs:433-439`, `server-rs/src/world.rs:498-504`: `handle_punch` ve `handle_tea` hedef oyuncu away (`disconnected_at.is_some()`) ise sessizce yok sayar.
   - `client/src/main.js:579-587`: İstemci etkileşim hedefi seçiminde away oyuncular atlanır.

## Not
- İstem gereği terminal komutu çalıştırılmadı (`cargo check` / testler manuel kontrolle gözden geçirildi); `tests-okey.mjs`, `tests-proto.mjs` ve `okey-kural/` değiştirilmedi.
