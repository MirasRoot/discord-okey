# RAPOR-M3-A — 3D Okey Masası + Etkileşim (Paket A)

## Değişen / Eklenen Dosyalar
- **Yeni:** `client/src/okey-tiles.js` — taş geometri/materyal/canvas yüz dokusu fabrikası, `slotPos`, 4 koltuk yerel çerçeve ve kamera poz yardımcıları, 2 basamaklı ahşap ıstaka.
- **Yeni:** `client/src/okey-table3d.js` — 3D masa sahnesi (`seatGroup[0..3]`, ıstakalar, rakip sırtları `InstancedMesh`, deste/gösterge, atık yığınları, açılmış diziler, isim etiketleri) + raycast/pointer etkileşimi (`IDLE→PRESSED→DRAGGING`).
- **Yeni:** `client/src/okey-hud.js` — ince DOM HUD (`#okey-hud`), yalnızca `textContent` (sıfır `innerHTML`).
- **Değişen:** `client/src/okey-ui.js` — pure `buildViewModel()`, `handleIntent()`, `hasSelection()`, `clearSelection()`; eski 2D oyun çizim kodu (`createTileElement`, `createGostergeTileElement`, `createPlayerBadge`, `createMeldsStrip`, `renderGame`) silindi; lobi, puan defteri (`renderScorebook`) ve tüm kural/hamle/onay mantığı korundu.
- **Değişen:** `client/src/world.js` — masadaki dekoratif ıstaka/taş yığını `okeyDecorGroup` içine alındı, `setOkeyDecorVisible(bool)` döndürülüyor.
- **Değişen:** `client/src/main.js` — `table3d` kurulumu, `animate` entegrasyonu, oturan/izleyici/ayakta kamera geçişleri (FOV 62↔55, hafif parallax), kamera sürükleme çakışması çözümü, otururken kendi avatarını gizleme, Esc sırası.
- **Değişen:** `client/index.html` — `#okey-hud` kapsayıcısı ve ince HUD CSS'i eklendi; eski büyük 2D oyun paneli/taş/ıstaka CSS'i kaldırıldı; lobi ve puan defteri korundu.
- **Dokunulmayanlar:** `server-rs/`, `okey-kural/`, `client/src/net.js`, `tests-okey.mjs`, `tests-proto.mjs`.

## Görev Maddeleri (SPEC-M3-masa.md Bölüm g, 1–8)
1. **`okey-ui.js` (`buildViewModel`, durum türetmeleri):** `client/src/okey-ui.js:1179-1385` (`computeViewModel`, `buildViewModel`, sürüm önbellekli).
2. **`okey-tiles.js` (basit okunur taş, `slotPos`, koltuk çerçevesi):** `client/src/okey-tiles.js:58-88` (`seatGroupRotationY`, `slotPos`, `seatLocalToWorld`, `getSeatedCameraPose`), `client/src/okey-tiles.js:102-459` (geometri/materyal/yüz dokusu/ıstaka).
3. **`okey-table3d.js` (3D masa + `update(vm)`):** `client/src/okey-table3d.js:242-395` (4 koltuk, ıstakalar, rakip sırtları, atıklar, deste/gösterge, isim etiketleri), `client/src/okey-table3d.js:713-1065` (diff/havuz/diziler), `client/src/okey-table3d.js:1129-1179` (`update`).
4. **`main.js` + `world.js` (kurulum, `animate`, dekor gizleme):** `client/src/world.js:198-219`, `client/src/world.js:429-433`, `client/src/main.js:42`, `client/src/main.js:235-240`, `client/src/main.js:792-797`.
5. **Kamera + sürükleme çakışması:** `client/src/main.js:92-135` (oturmuşken veya `table3d.pick()` doluyken orbit başlamaz; hafif parallax), `client/src/main.js:696-759` (oturma/izleyici ~45°/kalkış kamera geçişleri + FOV 62↔55), `client/src/main.js:785-786` (otururken yerel avatar gizlenir).
6. **`okey-hud.js` + `index.html` CSS:** `client/src/okey-hud.js:4-275`, `client/index.html:201-451`, `client/index.html:743-767`, `client/index.html:807`.
7. **Raycast etkileşimi → `onIntent` → controller:** `client/src/okey-table3d.js:403-699` (`IDLE→PRESSED→DRAGGING`, 6 px / 150 ms, tık/çift tık/sürükle-bırak/sağ tık), `client/src/okey-ui.js:1387-1568` (`handleIntent`).
8. **4 koltuk yönü, izleyici, `requestSync`, temizlik, eski 2D silme:** `client/src/okey-tiles.js:58-88`, `client/src/okey-table3d.js:1094-1127` (`clearBoard`), `client/src/okey-ui.js:1576-1713` (`render`, `handleOkeyBitti`, `handleOkeyIptal`, `resetOnDisconnect`, `setSpectating`), `client/src/main.js:242-250`, `client/src/main.js:474-498`.

## Emin Olmadıklarım / Özellikle Görsel Test Gerekenler
- **Koltuk yönleri ve saat yönü / saat yönü tersi uyuşmazlığı (KRİTİK):**
  - `server-rs/src/world.rs` ve `client/src/constants.js`'teki 4 sandalye haritada **saat yönünde** dizili: `S0=(0,-3.65)` Kuzey, `S1=(+1.65,-2)` Doğu, `S2=(0,-0.35)` Güney, `S3=(-1.65,-2)` Batı. `seatGroupRotationY(s) = SEATS[s].ry + Math.PI` seçildi: böylece yerel `+z` merkezden oyuncuya, yerel `+x` ekran sağına bakıyor (`S0` kamerası `(0,1.48,-3.62)` → `(0,0.88,-2.15)`).
  - Ancak `okey-kural` sırayı `0→1→2→3` ("sağdaki = +1, soldaki = +3") olarak tanımlıyor. Fiziksel 3D sandalyelerde `S0` için `S1` ekran **solunda**, `S3` (`leftSeat`) ekran **sağında** kalıyor.
  - Atık yığını `client/src/okey-tiles.js:23`'te `DISCARD_X = -0.62` (oyuncunun ekran solu, yani atan `s` ile sıradaki alan `(s+1)%4` arasındaki köşe) olarak konumlandırıldı; böylece hem kendi atık bölgen hem de `SoldanAl` yapacağın `leftSeat` yığını ıstakanın hemen iki yanında duruyor. Gerçek hayattaki "sağa at, soldan al" görüntüsünü istersen `DISCARD_X = +0.62` yapılıp ileride `world.rs`/`constants.js`'teki `SEATS` 1↔3 takası değerlendirilebilir.
- **Taş/dizi çuha sığması:** Çok sayıda dizi açıldığında (özellikle 4 oyuncu aynı anda 2+ satır açarsa) 1.98×1.98 çuhada komşu koltukların dizileri köşelerde yaklaşabilir; `layoutSeatMelds` (`0.78` → `0.65`) canlı oyunda gözle kontrol edilmeli.
- **Üst/alt HUD yüksekliği (2×2 bölünmüş pencerede):** Dar pencerelerde alt HUD iki satıra sararsa ıstakanın alt kenarıyla yakınlaşabilir; görsel kontrol önerilir.
- **Derleme / çalışma zamanı testi yapılmadı** (kural gereği komut çalıştırılmadı).

## Miraç'ın Deneme Adımları
1. Sunucuyu ve istemciyi başlat; 4 sekmede/pencerede girip 4 sandalyeye (`S0..S3`) otur. Her koltukta kameranın kendi ıstakasına doğru baktığını ve kendi avatar kafasının görüntüyü kapatmadığını doğrula.
2. `S0` penceresinde **Oyunu Başlat**'a bas: dekoratif ıstaka/taşların gizlendiğini, 3D masada 26 yuvalı ıstaka (sayılar/renkler okunur), ortada deste + gösterge, rakiplerde taş sırtları ve isim etiketlerinin göründüğünü kontrol et.
3. **Etkileşimleri dene:**
   - Desteye tıkla (`DestedenCek`), parlayan komşu atık yığınına tıkla (`SoldanAl`), HUD'dan **Geri Bırak (+101)** onay modalını dene.
   - Istakada tek tıkla seç (+y yükselme), sağ tık / Esc ile seçimi temizle; sürükle-bırak ile ıstaka içi yuva takası yap; çift tık veya atık bölgesine sürükleyerek taş at (okey/işlek taşta +101 onay modalını doğrula).
   - **Seri diz / Çift diz**, **Grup yap** (ıstakada renkli çerçeve + `G1..` etiketi ve HUD chip'ten `×` ile bozma), **Aç**, açtıktan sonra **Yeni dizi** ve masadaki diziye sürükleyerek veya seçip tıklayarak **İşle** dene.
4. HUD'dan **Defter** düğmesiyle puan defterini aç/kapa.
5. 5. bir sekmeden ayakta masaya yaklaşıp **E (İzle)** ile ~45° izleyici kamerasını ve etkileşimin kapalı olduğunu doğrula, **Esc** ile çık.
6. Bir oyuncuda sekmeyi yenile / odak değiştir (`okey_durum` geri yükleme), ardından **Esc** ile onaylı kalkış yapıp `okey_iptal` temizliğini ve dekoratif masaya dönüşü doğrula.
