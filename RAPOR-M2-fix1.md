# Rapor: M2 Review Düzeltmeleri (fix1)

## Sunucu (`server-rs/`)

1. **`okey_sync` isteği**
   - `server-rs/src/protocol.rs:27`, `server-rs/src/protocol.rs:127`: `ClientMsg::OkeySync` varyantı ve `"okey_sync"` ayrıştırması eklendi.
   - `server-rs/src/world.rs:660-669`, `server-rs/src/world.rs:712-730`, `server-rs/src/world.rs:758-762`: `handle_okey_sync` eklendi; aktif oturum varsa masadaki oyuncuya `build_player_okey_delivery` (mevcut `build_okey_state_deliveries` ile ortak yardımcı), izleyiciye `build_spectator_okey_delivery` üzerinden yalnız isteyene `okey_durum` + `defter` döner. Oturum yoksa `None` döner.
   - `server-rs/src/main.rs:265-276`: `ClientMsg::OkeySync` işlenip dönen `Delivery` iletildi.

2. **Yutulan puan kaydı hatası**
   - `server-rs/src/world.rs:5-7`, `server-rs/src/world.rs:577-606`: `handle_okey_hamle` içinde `biten_el_kaydet` sonucu `match` edildi. `Ok(_)` ve `Err(KuralHatasi::ElZatenKaydedildi)` mevcut akışı korur; diğer `Err` durumlarında `eprintln!` ile loglanıp `self.okey = None` yapılır, herkese `okey_iptal` (`neden: "Puan kaydı hatası, oyun iptal edildi."`) yayınlanır ve yeni el zamanlayıcısı başlatılmadan dönülür.

3. **Bitmiş oyunun sessiz temizlenmesi**
   - `server-rs/src/world.rs:699-710`: `cancel_okey_if_participant` içinde `was_active == false` iken erken `return None` kaldırıldı; oturum temizlendikten sonra herkese `neden: "Masa dağıldı."` ile `okey_iptal` yayınlanır.

## İstemci (`client/src/`)

4. **Oyun ortasında kalkma onayı**
   - `client/src/okey-ui.js:651-672`, `client/src/okey-ui.js:1199`, `client/src/okey-ui.js:1408`, `client/src/okey-ui.js:2020`: `isGameOngoing()` (`hasActiveGame() && !defter.oyun_bitti`) ve `requestStand()` eklendi; oyun sürerken `openConfirmModal` ile `"Kalkarsan oyun herkes için iptal olur. Emin misin?"` sorulup onayda `onStand` çağrılır, aksi durumda doğrudan kalkılır. "Kalk (Esc)" ve "Masadan Kalk (Esc)" düğmeleri `requestStand()`'e bağlandı.
   - `client/src/main.js:396-413`: `Escape` önce açık modalı (`okeyUI.closeModal()`) kapatır, sonra izleyici modunu kapatır, oturuyorsa `okeyUI.requestStand()` çağırır.

5. **Sürükleme sırasında yeniden çizim koruması**
   - `client/src/okey-ui.js:549-550`, `client/src/okey-ui.js:1944-1945`: `clearGameState` ve `handleOkeyDurum` içinde `draggedTileId = null` ve `dragSourceSlot = -1` sıfırlandı.
   - `client/src/okey-ui.js:1809-1827`: Istaka `drop` işleyicisinde `draggedTileId === null || dragSourceSlot < 0 || dragSourceSlot === slotIdx || rackSlots[dragSourceSlot] !== draggedTileId` kontrolü eklendi.

6. **Çoklu taş işleme hız sınırı**
   - `client/src/okey-ui.js:7-8`, `client/src/okey-ui.js:526-533`, `client/src/okey-ui.js:810-859`: Çoklu `Isle` gönderimi `MAX_MULTI_MELD = 10` ile sınırlandı; ilk taş hemen, kalanlar `MELD_SEND_INTERVAL_MS = 80` ms aralıkla gönderilir. Zamanlayıcılar `clearGameState` (`:541`), kalkış (`:1928`), `handleOkeyHata` (`:1965`) ve yeni çoklu işleme başlangıcında temizlenir; her zamanlayıcı göndermeden önce `canPlayNow()`, aynı el (`lastHandKey`) ve taşın elde olduğunu doğrular.

7. **İstemci `okey_sync` senkronizasyonu**
   - `client/src/okey-ui.js:655-659`, `client/src/okey-ui.js:1964-1969`, `client/src/okey-ui.js:2021`: `requestSync()` eklendi ve `handleOkeyHata` içinde çağrıldı (aktif okey oyunu varsa `{"t":"okey_sync"}` gönderir).
   - `client/src/main.js:201-209`: `window` `focus` ve `document` `visibilitychange` (`visible`) olaylarında `joined` iken `okeyUI.requestSync()` çağrıldı.

8. **Atma onayı sonrası taş varlık kontrolü**
   - `client/src/okey-ui.js:749-778`: Okey ve işlek taş atma onay geri çağrısında (`confirmDiscard`) `At` göndermeden önce `canPlayNow()` ve `ft.id`'nin hâlâ `gorunum.el` içinde olduğu doğrulandı; yoksa sessizce çıkılır.

## Emin Olmadıklarım / Notlar

- Terminal çalıştırılmadığı için `cargo check` / `cargo test` ve istemci derlemesi bu oturumda doğrulanmadı; derleme/test orkestratör tarafından çalıştırılacak.
- `focus` ve `visibilitychange` tarayıcı sekmesi öne geldiğinde art arda tetiklenebilir (2 paket `okey_sync`); 30 msg/sn sınırının çok altında olduğundan ek debounce eklenmedi.
