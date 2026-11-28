# İstem: M2 review düzeltmeleri (fix1)

Dal: `wip-m1-fix1`. Terminal/komut çalıştırma YOK (derleme ve testi orkestratör yapar). `tests-okey.mjs`, `tests-proto.mjs` ve `okey-kural/` dosyalarına DOKUNMA. Puanlama kurallarını değiştirme.

## Sunucu (`server-rs/`)
1. **`okey_sync` isteği:** `protocol.rs`'ye `ClientMsg::OkeySync` (`{"t":"okey_sync"}`) ekle. `world.rs`'de işleyici: aktif okey oturumu varsa yalnız isteyene güncel görünümünü gönder (masadaysa kendi `OyuncuGorunumu`, değilse `IzleyiciGorunumu`, ikisi de `defter` ile; mevcut `build_okey_state_deliveries` / izleyici gönderim mantığını yeniden kullan). Oturum yoksa hiçbir şey gönderme. Sebep: `try_send` kanal doluyken mesaj düşürüyor, istemci bayat kalıyor.
2. **Yutulan hata:** `handle_okey_hamle` içindeki `let _ = session.oyun.biten_el_kaydet(&session.el);` yerine `match`: `Ok` veya `Err(KuralHatasi::ElZatenKaydedildi)` → mevcut akış; başka `Err` → `eprintln!` ile logla, oturumu kapat (`self.okey = None`) ve herkese `okey_iptal` (neden: "Puan kaydı hatası, oyun iptal edildi.") yayınla, zamanlayıcı başlatma.
3. **Bitmiş oyun sessiz temizleniyor:** `cancel_okey_if_participant` oyun bitmişken (`was_active == false`) oturumu temizlediğinde de herkese `okey_iptal` gönder (neden: "Masa dağıldı."), böylece istemciler eski skorbordu kapatır.

## İstemci (`client/src/`)
4. **Oyun ortasında kalkma onayı:** Oyun sürerken (`okeyUI.hasActiveGame()` ve oyun bitmemiş) `Esc` ve "Kalk (Esc)" düğmesi doğrudan `stand` göndermesin; mevcut `openConfirmModal` ile "Kalkarsan oyun herkes için iptal olur. Emin misin?" sorsun, onaylanırsa kalksın. Esc sırası korunur: açık modal varsa önce onu kapatır. Oyun yoksa/bittiyse mevcut davranış.
5. **Sürükleme sırasında yeniden çizim:** `handleOkeyDurum` ve `clearGameState` içinde `draggedTileId = null`, `dragSourceSlot = -1` sıfırla. Istaka bırakma işleyicisinde `rackSlots[dragSourceSlot] === draggedTileId` değilse işlemi yoksay.
6. **Çoklu taş işleme patlaması:** çok taşlı `Isle` gönderimini en fazla 10 taşla sınırla ve paketler arasına ~80 ms aralık koy (sunucu 30 msg/sn sınırı sessizce düşürüyor).
7. **Senkron:** istemci `okey_hata` aldığında ve pencere `focus`/`visibilitychange` (görünür olunca) olayında, aktif okey oyunu varsa `{"t":"okey_sync"}` göndersin.
8. **Onay penceresi sonrası taş kontrolü:** atma onayı geri çağrısında `At` göndermeden önce taş id'sinin hâlâ `gorunum.el` içinde olduğunu kontrol et; yoksa sessizce vazgeç.

## Rapor
Bitince `RAPOR-M2-fix1.md`: her madde için dosya:satır ve ne yapıldığı, emin olmadıkların. Kısa tut.
