# İstem: agy Argon review bulgularını düzelt (Neon)
Terminal YOK. `.calisma/REVIEW-agy-dogruluk.md` dosyasını oku; bulgu 1-5'i (yüksek+orta) önerilen yönde düzelt, 6'yı (düşük) ucuzsa düzelt. Kapsam: `client/src/{discord.js,main.js,net.js,settings.js,admin.js}`, `server-rs/src/world.rs`. Özellikle:
- 1: başarısız SDK denemesinde ilk örneğin `message` dinleyicisini/olay yayıcısını sök (`sdk.close()` ÇAĞIRMA).
- 2: `webglcontextrestored` başarılıysa sayfayı YENİLEME, sahneyi yenile; otomatik yenileme yalnız geri yükleme hiç gelmezse ve **oturum başına tek sefer** (sessionStorage bayrağı), süreye dayalı döngü yok.
- 3: sahne/masa kurulumu yeniden denenirken önceki yarım kurulumu tamamen sök (sahneden çıkar, dispose, dinleyicileri kaldır, tek FPS katmanı).
- 4: itmede yuvarlatılmış köşe bölgesi dahil kutu kesişimini doğru hesapla; hedef kırpması kesişimden sonra; ince korkuluktan geçme olmasın. Rust testi: köşede itme.
- 5: oyun içi yeniden bağlanmada geçici `join_hata` tekrarlarında oyuncuyu giriş ekranına atma; yalnız kalıcı hatada.
**Mevcut testleri silme veya yeniden yazma** (tests-istemci-akis.mjs, tests-discord-baglanti.mjs); yalnız yeni test EKLE. Rapor `RAPOR-fix-agy-review.md` (bulgu başına ne yapıldı, dosya:satır). Commit atma.
