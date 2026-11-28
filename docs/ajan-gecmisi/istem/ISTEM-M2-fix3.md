# İstem: M2 fix3 — oturum sürdürme review düzeltmeleri

Dal: `wip-m1-fix1` (fix2 değişiklikleri çalışma ağacında, commit'lenmedi; üstüne yaz). Terminal/komut YOK. `tests-okey.mjs`, `tests-proto.mjs`, `okey-kural/` DOKUNMA.

1. **Away oyuncular sunucuyu/koltukları kilitlemesin (`world.rs`):** yeni `join` geldiğinde oyuncu sınırı doluysa en eski `disconnected_at`'li away oyuncuyu normal silme akışıyla çıkar (koltuğu boşalır, oyundaysa `okey_iptal`) ve yeni oyuncuyu al. Ayrıca aynı anda en çok `MAX_AWAY = 16` away oyuncu; aşılırsa en eskisi aynı şekilde çıkarılır.
2. **`welcome.resumed`:** `WelcomeMsg`'ye `resumed: bool` ekle (jetonla devam ettiyse true). İstemci (`client/src/main.js` ~230) devam kararını `msg.id === myId` yerine `msg.resumed === true` ile versin; false ise mevcut tam sıfırlama (`clearAllPlayers`, `okeyUI.resetOnDisconnect`) çalışsın.
3. **Away iken iptal edilen oyun:** jetonla devam eden oyuncu için aktif okey oturumu yoksa ya da oturumda değilse, ona yalnız `{"t":"okey_iptal","neden":"Sen yokken oyun sona erdi."}` gönder (istemci zaten `okey_iptal`'i sıfırlama olarak işliyor; işlemiyorsa işlet). Oturum varsa mevcut davranış.
4. **Aynı jetonla iki canlı sekme çekişmesi:** bağlantı jetonla devralınınca eski bağlantıya önce `{"t":"replaced"}` gönder, sonra kapat. İstemci `replaced` alınca `sessionStorage`'daki jetonu silsin, yeniden bağlanmayı durdursun ve küçük bir şerit göstersin: "Bu oturum başka bir sekmede açıldı." (sayfa yenilenirse yeni oyuncu olarak girer).
5. **Away hedef:** `handle_punch` ve `handle_tea` away oyuncuyu hedef almasın (sessizce yoksay).

Rapor: `RAPOR-M2-fix3.md`, madde başına dosya:satır, kısa.
