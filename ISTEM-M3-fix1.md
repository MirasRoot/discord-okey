# İstem: M3 fix1 — Opus review düzeltmeleri (istemci)

Dal `m3-masa` (HEAD 01689b3). Terminal YOK. YALNIZ `client/` (index.html, src/okey-table3d.js, src/okey-ui.js, src/okey-tiles.js). `server-rs/` DOKUNMA (başka bir ajan şu an orada çalışıyor). Görsel tasarımı, etkileşim akışını ve hamle JSON'larını DEĞİŞTİRME; yalnız aşağıdaki hataları düzelt. Metin yalnız textContent.

Orta:
1. Dokunmatik sürükleme: `client/index.html` canvas CSS'ine `touch-action: none` ekle; `okey-table3d.js` `onPointerDown` içinde sürükleme başlayabilecekse `domElement.setPointerCapture(e.pointerId)`, bitişte/iptalde `releasePointerCapture` (try/catch).
2. İkinci işaretçi: `onPointerDown` (~:869) başında `if (drag.mode !== 'IDLE' || !e.isPrimary) return;`. move/up'ta yalnız sürüklemeyi başlatan `pointerId` işlenir.
3. Lamba takılması: masa SpotLight'ını (~:279-290) `group` yerine kalıcı olarak `scene`'e ekle (konum masa üstünde sabit); oyun yokken `intensity = 0` ve `castShadow` sabit kalsın (görünürlük/ışık sayısı oyun başında/sonunda değişmesin). Otomatik gölge kapatma (~:1858) tek yönlü kalabilir.
4. Bayat yuva: ıstaka içi taşıma niyeti yuva numarası yerine `tasId` taşısın (`{type:'moveRackTile', tasId, toSlot}`); `okey-ui.js` (~:1492-1511) kaynak yuvayı `rackSlots.indexOf(tasId)` ile çözsün, bulunamazsa yoksay.
5. Uzun basış: sürükleme yalnız hareket eşiğiyle (6 px) başlasın; 150 ms zaman eşiğini kaldır. Hareketsiz bırakış her zaman tıklama sayılsın (seçim / çift tıkla atma çalışsın).

Düşük:
6. Yeni el/yeni oyun: vm'e `handKey` (ya da `aktif_el_no` + el kimliği) ekle; renderer bu değiştiğinde `prev`/`departed`/taş havuzlarını geçersiz saysın, dağıtım animasyonu desteden başlasın.
7. `okey-ui.js` `handKey` (~:1705) tanımına defterdeki `aktif_el_no` ve `tamamlanan_el` eklensin.
8. `updateMelds` dizi imzası değişmediyse tepsi/isabet geometrilerini yeniden kurmasın.
9. Ceviz dokusu: bump için ayrı `NoColorSpace` kopya (aynı canvas) kullan.

Bitince `RAPOR-M3-fix1.md`: madde başına dosya:satır, kısa.
