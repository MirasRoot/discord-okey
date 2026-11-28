# Rapor: agy Argon Review Bulgularının Düzeltilmesi

Kaynak inceleme: `.calisma/REVIEW-agy-dogruluk.md`  
Not: İstem gereği terminal/komut çalıştırılmadı ve commit atılmadı; mevcut testler silinmedi/yeniden yazılmadı, yalnızca yeni testler eklendi.

---

## Bulgu 1 [Yüksek] — Başarısız Discord SDK `ready()` denemesinde dinleyici ve olay yayıcısı temizliği
- **Dosya:Satır**: `client/src/discord.js:27-101`
- **Ne yapıldı**:
  - `cleanupFailedSdk(sdk)` yardımcısı eklendi (`client/src/discord.js:27-55`).
  - `initDiscordSdkWithRetry` içinde `sdk` değişkeni `try` dışına alındı; herhangi bir deneme hata/zaman aşımı ile `catch` bloğuna düştüğünde `sdk.close()` **çağrılmadan** `window.removeEventListener('message', sdk.handleMessage)`, `sdk.eventBus?.removeAllListeners?.()` ve `sdk.pendingCommands?.clear?.()` ayrı `try/catch` bloklarıyla çalıştırılarak ilk örneğin çift `message` dinleyicisi, çift `overrideConsoleLogging()` kancası ve bellek sızıntısı önlendi (`client/src/discord.js:69-85`).
- **Eklenen test**: `tests-discord-baglanti.mjs:278-335` (`initDiscordSdkWithRetry: başarısız denemede önceki SDK message dinleyicisi ve olay yayıcısı sökülür, close() çağrılmaz`).

---

## Bulgu 2 [Yüksek] — `webglcontextrestored` akışı ve oturum başına tek seferlik otomatik yenileme
- **Dosya:Satır**: `client/src/main.js:32-33`, `client/src/main.js:177-258`
- **Ne yapıldı**:
  - Süre tabanlı `WEBGL_RELOAD_COOLDOWN_MS` (60 sn) döngüsü kaldırıldı; `WEBGL_RELOAD_STORAGE_KEY = 'kahvehane_webgl_reloaded'` üzerinde oturum başına tek seferlik `'1'` bayrağı kullanıldı (`client/src/main.js:32-33`, `client/src/main.js:177-189`).
  - `webglcontextrestored` dinleyicisinden `tryAutoReloadForWebGL()` çağrısı tamamen kaldırıldı; bağlam başarıyla geri yüklendiğinde sayfa yenilenmeden doğrudan `refreshSceneAfterContextRestore()` çalıştırılıp `webglContextLost = false` yapılıyor (`client/src/main.js:250-258`).
  - `webglcontextlost` içinde `webglRestoreTimer` yalnızca aktif zamanlayıcı yoksa başlatılıyor; otomatik yenileme yalnız `WEBGL_RESTORE_WAIT_MS` (5 sn) içinde geri yükleme hiç gelmezse ve oturumda daha önce yenilenmediyse tetikleniyor (`client/src/main.js:236-248`).
  - `refreshSceneAfterContextRestore()` içinde sahne `background`/`environment` dokuları ile `clearcoat*` doku kanalları da `needsUpdate = true` listesine eklendi (`client/src/main.js:191-234`).

---

## Bulgu 3 [Yüksek] — Sahne ve 3D okey masası yeniden denemesinde yarım kurulumun tamamen sökülmesi
- **Dosya:Satır**: `client/src/main.js:44-152`, `client/src/main.js:833-877`
- **Ne yapıldı**:
  - `initSceneWithRetry()` içinde oluşturulan `scene`, `renderer`, `perf`, `targetHighlight` ve `createPerfAndQuality` sırasında `document.body`'ye eklenen FPS katmanı DOM düğümleri (`#perf-sw-tip` hariç) izleniyor; hata anında `createdTargetHighlight?.dispose?.()`, `createdPerf?.setPerfVisible?.(false)`, eklenen FPS paneli düğümlerinin DOM'dan kaldırılması, `createdScene?.clear?.()`, `renderer.domElement` kaldırma ve `renderer.dispose()` eksiksiz uygulanıyor (`client/src/main.js:44-152`).
  - `buildTables3DWithRetry()` içinde `createOkeyTable3D` döner dönmez `built.push(t3d)` çağrısı `adjustTableNameplates(t3d.group)` öncesine alındı (`client/src/main.js:840-848`).
  - `catch` bloğunda yalnız `scene.remove(group)` yerine `t3d.dispose()` (tüm `tileRender` `InstancedMesh`'leri, `SpotLight`/`lampTarget`, pointer/contextmenu dinleyicileri ve geometri/materyal/dokuları söker) ile yedek olarak ebeveynden `group` çıkarma çalıştırılıyor (`client/src/main.js:851-870`).

---

## Bulgu 4 [Yüksek] — Yumruk itmesinde yuvarlatılmış köşe bölgesi kesişimi ve hedef kırpmasının kesişim sonrasına alınması
- **Dosya:Satır**: `server-rs/src/world.rs:3218-3386`, `server-rs/src/world.rs:3445-3472`
- **Ne yapıldı**:
  - `segment_aabb_hit_t` ve `segment_disk_hit_t` yardımcıları eklendi; `segment_expanded_box_hit_t` dik köşeli AABB yerine yürüyüş çarpışmasıyla birebir uyumlu yuvarlatılmış kutu (`B ⊕ D(PLAYER_RADIUS)` = yatay şerit ∪ dikey şerit ∪ 4 köşe dairesi) üzerinde en küçük `t ∈ [0, 1)` kesişimini hesaplayacak biçimde güncellendi (`server-rs/src/world.rs:3218-3386`).
  - Başlangıç noktası yuvarlatılmış kutunun içinde veya sınırında (`±EPS`) olduğunda, kutudan dışa doğru uzaklaşan itmeler serbest bırakılırken kutuya/içeri yönelen itmeler `Some(0.0)` ile girişte kesilerek ince korkuluktan tünel geçişi ve masa/semaver köşesinden kutu içine dalma engellendi (`server-rs/src/world.rs:3325-3343`).
  - `resolve_punch_push` içinde `ex = raw_end_x; ez = raw_end_z;` olarak kırpılmamış hedef üzerinde segment-kutu kesişimi hesaplanıp `clamp(-MAP_LIMIT, MAP_LIMIT)` kesişim sonrasına alındı (`server-rs/src/world.rs:3452-3472`).
- **Eklenen Rust testi**: `server-rs/src/world.rs:6565-6615` (`yumruk_yuvarlatilmis_kose_ve_sinir_kirpma_sonrasi`: ince korkuluk yuvarlatılmış köşesi, Masa 0 köşesi, köşeden dışa itme ve harita sınırını aşan çapraz itme).

---

## Bulgu 5 [Orta] — Oyun içi yeniden bağlanmada geçici `join_hata` tekrarlarında giriş ekranına düşülmemesi
- **Dosya:Satır**: `client/src/net.js:11-25`, `client/src/net.js:258-315`, `client/src/main.js:741-753`
- **Ne yapıldı**:
  - `isPermanentJoinError(mesaj, msg)` eklendi: `'Oda dolu.'`, `'Bu sunucu yalnız Discord üzerinden açılır.'`, `'Discord etkinliğinden ayrıldığın için bağlantın kapatıldı.'` ile `fatal: true` / `kalici: true` bayraklarını kalıcı hata olarak ayırır (`client/src/net.js:11-25`).
  - `client/src/net.js` Discord `join_hata` akışında:
    - Kalıcı hata ise doğrudan `started = false` ve `fatal: true` bildirilir (`client/src/net.js:269-278`).
    - `hasWelcomed === true` (oyun içi yeniden bağlanma) iken gelen geçici `join_hata` yanıtlarında `started` kapatılmaz ve oyuncu giriş ekranına atılmaz; `onDisconnected()` + `onJoinError(mesaj, { retrying: true, fatal: false, ... })` + `scheduleReconnect()` ile yeniden bağlanma sürdürülür (`client/src/net.js:279-291`).
  - `client/src/main.js:749-752` içinde `if (!joined && info?.retrying)` koşulu `if (info?.retrying)` yapılarak hem ilk katılımda hem oyun içi yeniden bağlanmada geçici `join_hata` tekrarlarında hata toast'u basılması engellendi.
- **Eklenen testler**: `tests-discord-baglanti.mjs:337-476` (`isPermanentJoinError` ve `createNetClient (Discord)` oyun içi geçici/kalıcı `join_hata` senaryosu).

---

## Bulgu 6 [Düşük] — Yönetici olmayan kullanıcıda `settingsPanel.openAdmin()` / `toggleAdmin()` erken çıkışı
- **Dosya:Satır**: `client/src/settings.js:800-812`, `client/src/settings.js:827-843`
- **Ne yapıldı**:
  - `openAdmin()` ve `toggleAdmin()` başlangıcına `onSync?.(); syncLayout(); if (!isExtraActive()) return;` koruması eklendi. Yönetici olmayan kullanıcıda bu çağrılar paneli açmadan ve mevcut açık panel durumunu bozmadan erken çıkıyor.
- **Eklenen test**: `tests-istemci-akis.mjs:1147-1300` (`yönetici olmayan kullanıcıda settingsPanel.openAdmin() ve toggleAdmin() erken çıkar`).
