# Rapor: Etkileşim Düzeltmeleri

## Yapılan Değişiklikler

1. **Tek ESC (`client/src/main.js`, `client/src/ikram.js`):**
   - `document` üzerinde `pointerlockchange` dinleyicisi eklendi: fare kilidi kullanıcı tarafından (ESC) bırakıldığında, pencere odaklıysa, ayaktaysak ve açık başka bir menü/modal yoksa ayarlar paneli (`settingsPanel.open()`) otomatik açılır.
   - Kod kaynaklı kilit bırakmalarda (oturma/izleme, ikram menüsü veya F9 ile ayarlar açma) `ignoreNextPointerUnlock` bayrağı ve açık UI kontrolü ile yanlış tetikleme engellendi.
   - Aynı ESC tuş basımında hem `pointerlockchange` hem `keydown(Escape)` üreten tarayıcılar için kısa koruma (`POINTER_UNLOCK_ESC_GUARD_MS = 50 ms`) eklendi; panel açıkken sonraki ESC paneli kapatır ve ayaktayken tıklamayla kamera yeniden kilitlenir.
   - `ikram.js` içinde `openForPlayer` önce menü durumunu (`openTargetId` + `onOpenChange(true)`) güncelleyip sonra `exitPointerLock()` çağırır; ayrıca kilitli olmayan tıklamalarda boşluğa tıklayıp kamerayı yeniden kilitlerken yanlışlıkla crosshair'daki oyuncuya ikram menüsü açılması `isAimLocked` kontrolüyle önlendi.

2. **Omuz Kamerası (`client/src/main.js`):**
   - Ayakta takip kamerası sağ omuz üstüne kaydırıldı (`CAM_SHOULDER_RIGHT = 0.45`, `CAM_SHOULDER_UP = 0.25`; pivot Y `1.60`).
   - `clampCameraXZToRoom(desiredLookAt)` ve `constrainCameraToRoom(desiredLookAt, desiredCamPos)` ile mevcut duvar çarpışması, duvara yakın yükseklik kaldırma ve `updateLocalAvatarVisibility` avatar soluklaştırması korundu.

3. **Crosshair Hedefleme ve Vurgu (`client/src/hedef.js`, `client/src/main.js`, `client/src/ikram.js`):**
   - Yeni `client/src/hedef.js` modülüne saf `intersectRayOrientedBox` ve `pickCrosshairTarget` fonksiyonları ile sandalye/yancı/salon koltuğu/aktif masa kenar vurgusu (`createTargetHighlight`) eklendi.
   - `main.js` içinde ayaktayken `E` (otur / yancı otur / izle / çay) ve `F` (yumruk) yakınlık yerine doğrudan ekran ortası ışınının isabet ettiği **ilk** hedefe göre çalışır; hedef menzil dışındaysa veya boşluğa bakılıyorsa en yakına düşülmez.
   - Hedeflenen oyuncunun isim plakası, hedeflenen sandalye/koltuk/tabure/aktif masanın ise kenar çizgisi hafifçe vurgulanır; `animate` döngüsünde kamera güncellemesi etkileşim ışınından önce alınarak 1 karelik gecikme kaldırıldı.
   - `ikram.js` crosshair ışınına da oyuncunun arkasında kalan avatarları yok sayma eklendi.
   - **Sunucu (`server-rs/src/world.rs`):** Değişiklik gerekmedi; protokol ve `world.rs` zaten hedefli `punch { target }`, `sit { masa, seat }`, `sit { salon }`, `yanci_otur { masa, koltuk }` ve `ikram { hedef, tur }` mesajlarını mesafe doğrulamasıyla işliyor.

4. **Masada ve Salonda `E` İptali (`client/src/main.js`):**
   - Okey masasında (oyuncu veya yancı), salon koltuğunda veya izlerken `KeyE` erken çıkış yaparak hiçbir işlem tetiklemez; yancı ve salon alt ipuçlarından `E: Çay ısmarla` kaldırıldı.
   - Diğer oyuncuya tıklayınca yalnızca ikram menüsü açılır.

## Testler ve Doğrulama

- `tests-istemci-akis.mjs` içine `pickCrosshairTarget` ve `intersectRayOrientedBox` için 5 saf fonksiyon testi eklendi (oyuncu çay/yumruk menzili, oturan/uzakta oyuncu, menzil dışı ve boşlukta en yakına düşmeme, ışın sırası, okey koltuğu/yancı/açılı TV kanepesi/aktif masa ve omuz kamerasında arka hedef eleme).
- İstem gereği terminal kullanılmadığından testler komut satırında çalıştırılmadı; elle doğrulandı (`node tests-istemci-akis.mjs` ile çalıştırılabilir).
