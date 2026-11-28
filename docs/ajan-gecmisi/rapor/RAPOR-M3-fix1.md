# Rapor: M3 fix1 — Opus review düzeltmeleri (istemci)

Yalnız `client/` altında değişiklik yapıldı (`server-rs/` dokunulmadı; terminal komutu çalıştırılmadı).

## Orta

1. **Dokunmatik sürükleme**:
   - `client/index.html:34` — `canvas` CSS kuralına `touch-action: none` eklendi.
   - `client/src/okey-table3d.js:594,604-615,689,897-904` — sürüklenebilir hedefe basıldığında `setPointerCapture(e.pointerId)` çağrılıyor; bitiş/iptalde (`resetDragState`) `try/catch` ile `releasePointerCapture` yapılıyor.
2. **İkinci işaretçi**:
   - `client/src/okey-table3d.js:874` — `onPointerDown` başına `if (drag.mode !== 'IDLE' || !e.isPrimary) return;` eklendi.
   - `client/src/okey-table3d.js:909,926,941,1018` — `onPointerMove`, `onPointerUp` ve `onPointerCancel` yalnız aktif `drag.pointerId` (boştayken yalnız birincil işaretçi) işler.
3. **Lamba takılması**:
   - `client/src/okey-table3d.js:57,281-293,1789,1944,1950,2019-2021` — masa `SpotLight` ve hedefi `group` yerine kalıcı olarak `scene`'e dünya koordinatıyla eklendi; oyun yokken `intensity = 0`, aktifken `2.4`, `castShadow` oyun başında/sonunda sabit tutuluyor (tek yönlü otomatik gölge kapatma `1927` korundu).
4. **Bayat yuva**:
   - `client/src/okey-table3d.js:1008-1013` — ıstaka içi taşıma niyeti `{ type: 'moveRackTile', tasId, toSlot }` olarak gönderiliyor (`drag.fromSlot` kaldırıldı).
   - `client/src/okey-ui.js:1495-1516` — `moveRackTile` kaynak yuvayı `rackSlots.indexOf(tasId)` ile çözüyor; bulunamazsa veya aynı yuvaysa yoksayıyor.
5. **Uzun basış**:
   - `client/src/okey-table3d.js:56,590-602,887-905,928-933` — `DRAG_HOLD_MS` (150 ms) ve `holdTimer` kaldırıldı; sürükleme yalnız 6 px hareket eşiğiyle başlar, hareketsiz bırakış her zaman tıklama sayılır.

## Düşük

6. **Yeni el / yeni oyun**:
   - `client/src/okey-ui.js:415,469,1412,1690,1714-1718` — viewModel'e `handKey` eklendi.
   - `client/src/okey-table3d.js:269,1733-1787,1846-1859` — `vm.handKey` değişince `resetHandState()` ile `prev`, `departed` ve taş havuzları geçersiz sayılıyor; `updateCenter(vm)` `updateMyRack(vm)` öncesine alınarak dağıtım animasyonu desteden başlatılıyor.
7. **`handKey` kapsamı**:
   - `client/src/okey-ui.js:1710-1722` — `handKey` tanımına defterdeki `aktif_el_no` ve `tamamlanan_el` eklendi.
8. **`updateMelds` önbelleği**:
   - `client/src/okey-table3d.js:580-582,1049,1486,1551-1584` — dizi imzası (`lastMeldSig`) değişmediyse tepsi/isabet geometrileri yeniden kurulmadan yalnız `canAccept` ve altlık materyali güncelleniyor.
9. **Ceviz dokusu**:
   - `client/src/okey-tiles.js:215-220,850,900-916` — `createWoodTextures()` aynı `canvas` üzerinden `bumpMap` için ayrı `THREE.NoColorSpace` kopya üretiyor.
