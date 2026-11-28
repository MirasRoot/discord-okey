# RAPOR-10-fix2

## Yapılan Değişiklikler

### A) YÜKSEK — Yancı + Taş Ters Çevirme İstemci Bağlantısı
1. **`client/src/main.js`**: `state` ayrıştırmasında `sp.yanci` (`{ masa, koltuk }`) okunup oyuncularda `yanci` (izlenen koltuk) ve `yanciTableId`, masa bazında `tableYanciOccupied` saklandı; `syncOkeySeats` ile `okeyUI.syncTables`'a aktarıldı.
2. **`client/src/main.js`**: `updateInteractions` ve `KeyE` akışına yancı taburesi (`tbl.yanciSeats`) eklendi (masa başına 1 yancı, dolu koltuk, bitmemiş oyun); etkileşimle `{ t: "yanci_otur", masa, koltuk }`, kalkmada mevcut `KeyQ` yoluyla `{ t: "stand" }` gönderiliyor.
3. **`client/src/main.js`**: `isStanding` (`animate` ve `ikram`), `updateLocalMovement`, `KeyF` ve `updateLocalAvatarVisibility` yancıyı ayakta saymayacak şekilde güncellendi (nişangâh/fare kilidi kapalı, `move` yollanmaz).
4. **`client/src/okey-ui.js`, `client/src/okey-table3d.js`, `client/src/main.js`**:
   - `okey_durum` `rol: "yanci"` dalı eklendi (`izlenen`, `gorunum.izlenen_el`, `gorunum.kapali_taslar`).
   - Yancı için `perspectiveSeat` ve `rackSeat` izlenen koltuğa bağlandı: izlenen oyuncunun ıstakası canlı ve dokunulamaz (sürükleme/hamle/seçim kapalı) gösteriliyor, açılmış diziler ve merkez izlenen oyuncunun açısından yönleniyor.
   - `main.js` `updateCamera` yancı kamerası için `getYanciCameraPose` (`okey-tiles.js`) kullanıyor (tekerlek yakınlaştırması destekli).
5. **`client/src/okey-table3d.js`, `client/src/okey-ui.js`**:
   - Kendi ıstakasındaki taşa sağ tık (`pointerdown` button 2) → `flipTile` → `{ t: "tas_cevir", masa, tas, kapali }` gönderiyor.
   - `kapali_taslar` (`oyuncu` üst düzey, `yanci` `gorunum.kapali_taslar`) `updateTileVisual(..., { isFaceDown })` ve 180° Y dönüşü (`Q_Y_PI`) ile hem oyuncuda hem yancıda yansıtılıyor.

### B) GÜVENLİK (Orta) — İzlenen Oyuncunun Yancıyı Kaldırması
- **`server-rs/src/protocol.rs`**: `ClientMsg::YanciKaldir` (`{ t: "yanci_kaldir" }`) eklendi.
- **`server-rs/src/world.rs`**: `handle_yanci_kaldir` eklendi — yalnız masada oturan ve o masanın yancısı tarafından izlenen koltuktaki oyuncudan kabul edilir; yancıyı ayağa kaldırır, `state` yayını ve aktif masalar için izleyici (`rol: "izleyici"`) teslimatı yollar.
- **`server-rs/src/main.rs`**: `ClientMsg::YanciKaldir` → `world.handle_yanci_kaldir(pid, now)` bağlandı.
- **`client/src/okey-ui.js`**: İzlenen oyuncunun HUD üst çubuğunda (ve lobi başlığında) yalnızca `textContent` + `createElement` ile oluşturulan küçük **"Yancıyı kaldır"** düğmesi eklendi (`{ t: "yanci_kaldir" }`).

### C) ORTA — Fare Kilidi, Escape Çift İş, Askıya Alma
- **`client/src/ikram.js`**: Menü açılırken (`openForPlayer`) `document.exitPointerLock()` çağrılıyor; fare kilitliyken (`document.pointerLockElement === domElement`) `pickPlayerAtClient` (donmuş `clientX/Y`) atlanıp yalnız nişangâh seçimi (`pickCrosshairPlayer`) kullanılıyor.
- **`client/src/camera-controls.js` & `client/src/main.js`**: `cameraControls.consumeEscape(e)` eklendi; serbest bakış `Escape` ile kapatıldıysa aynı basışta `main.js` ayarlar panelini açmıyor.
- **`client/src/camera-controls.js` & `client/src/main.js` & `client/src/ikram.js`**: `cameraControls.setSuspended(bool)` eklendi; ayarlar paneli veya ikram menüsü açıkken serbest bakış/fare dönüşü ve nişangâh askıya alınıyor, kapanınca önceki serbest bakış durumu geri geliyor.

### D) DÜŞÜK — Temizlik ve Tutarlılık
- **Tek nişangâh (`client/src/ikram.js`)**: İkram nişangâh noktası/kapsayıcı DOM'u kaldırıldı; yalnız `camera-controls` nişangâhı ve ikram hedef etiketi (`#ikram-crosshair-tag`) kaldı.
- **`ClientMsg::Ikram` (`server-rs/src/protocol.rs`, `server-rs/src/main.rs`)**: `ClientMsg::Ikram { hedef, tur }` ayrı varyant oldu; `main.rs` doğrudan `world.handle_ikram` çağırıyor (`ClientMsg::Tea` geriye uyumlu `"cay"` ile `handle_ikram`'a yönlenir).
- **Aynı masa ikramı (`server-rs/src/world.rs`, `client/src/main.js`)**: `handle_ikram` ve istemci `isSameTable` `seat.or(yanci)` masasını kapsıyor.
- **Bitmiş oturum & `will_cancel` (`server-rs/src/world.rs`)**: `is_active_okey_participant_at` ile `!session.oyun.bitti_mi()` kontrolü `handle_stand` ve `remove_player` içindeki `will_cancel` hesabına eklendi; `handle_yanci_otur` bitmiş oturumda (`oyun.bitti_mi()`) oturmayı reddediyor.
- **`remove_player` izleyici teslimatı (`server-rs/src/world.rs`)**: `remove_player` yancıyı kaldırdığında `handle_stand` gibi aktif masalar için izleyici (`build_spectator_okey_delivery`) teslimatı gönderiyor.
- **Ölü reconnect dalı (`server-rs/src/world.rs`)**: `handle_join` devam yolundaki ölü `yanci` dalı kaldırıldı (`mark_disconnected` yancıyı kopmada bırakır).
- **Yancı tabure çarpışma kutusu**: Sunucuda (`world.rs`) ve istemcide (`constants.js`) normal okey sandalyeleri veya tabureler için çarpışma kutusu tanımı bulunmadığından (yalnız masa gövdeleri, tezgâh, oyun bölgeleri ve korkuluklar kutulu) yancı taburelerine ek çarpışma kutusu eklenmedi.

## Eklenen Rust Testleri
- `server-rs/src/protocol.rs`:
  - `ikram_mesaji_ayristirilir_ve_bilinmeyen_tur_reddedilir` (`ClientMsg::Ikram { hedef, tur }` doğrulaması)
  - `yanci_kaldir_ayristirilir` (`ClientMsg::YanciKaldir`)
- `server-rs/src/world.rs`:
  - `yanci_kaldir_yalniz_izlenen_oyuncudan_kabul_ve_izleyici_teslimati`
  - `ikram_ayni_masa_yanci_menzilsiz`
  - `bitmis_oturumda_yanci_oturamaz_ve_will_cancel_sadece_aktifte`
  - `remove_player_yanciyi_kaldirinca_izleyici_teslimati_gonderir`

## Not
- İstem gereği terminal/derleme komutu çalıştırılmadı ve commit atılmadı; Rust derleme/test (`cargo test`) ve istemci build doğrulaması orkestratörde çalıştırılmalıdır.
