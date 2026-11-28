# İstem: M2 fix2 — kopmada oyundan düşmeme (oturum sürdürme)

Dal: `wip-m1-fix1`. Terminal/komut çalıştırma YOK. `tests-okey.mjs`, `tests-proto.mjs`, `okey-kural/` dosyalarına DOKUNMA.

## Sorun (Miraç, 11-24)
Oyuncu alt-tab yapınca / ekran görüntüsü alınca / pencere 2 sn arka plana geçince oyundan düşüyor ve okey oyunu herkes için iptal oluyor. Discord Activity'de (Electron, arka planda yoğun kısma) bu çok sık olur. Arka plana geçmek veya kısa kopma oyundan atmamalı.

Kök neden: (a) `client/src/net.js` 6 sn mesaj gelmezse (`RECV_TIMEOUT_MS`) soketi kendisi kapatıyor; arka planda zamanlayıcılar/mesajlar gecikince tetikleniyor. (b) Yeniden bağlanan istemci yeni `id` alıyor, sunucu eski oyuncuyu siliyor → `cancel_okey_if_participant` → `okey_iptal`.

## Sunucu (`server-rs/`)
1. **Devam jetonu:** `welcome` mesajına `resume` alanı ekle: oyuncuya özel, kriptografik rastgele 128 bit (hex) jeton (`rand` ile, `thread_rng().gen::<[u8;16]>()`). Jetonu loglama.
2. **`join` ile devam:** `join` mesajı isteğe bağlı `resume: string` alabilsin (en fazla 64 karakter, yalnız hex; değilse yok say). Jeton bekleme durumundaki bir oyuncuyla eşleşirse: aynı `id`, isim, renk, konum, `seat` ve okey koltuğu geri verilir, yeni `tx` bağlanır, `welcome` (aynı id ve aynı jeton) gönderilir, okey oturumu varsa hemen kendi görünümü (`okey_durum`) gönderilir, herkese normal `state` akışı devam eder. Eşleşmezse normal yeni oyuncu.
3. **Bekleme süresi:** bağlantı kapanınca/zaman aşımında oyuncu hemen silinmez; `disconnected_at` işaretlenir, `RESUME_GRACE = 120 sn`. Bu sürede oyuncu dünyada kalır (state'te `away: true` alanıyla), koltuğu korunur, okey oyunu iptal edilmez. Süre dolunca mevcut silme akışı çalışır (koltuk boşalır, oyundaysa `okey_iptal`). Kontrolü mevcut tick döngüsünde yap. Bekleyen oyuncuya mesaj gönderme (tx yok/kapalı).
4. **Okey sırası beklerken:** oyun durmaz ama sırası gelen oyuncu `away` ise diğerleri bekler (otomatik hamle bu turda YOK). Masa görünümünde/defterde hangi oyuncunun `away` olduğunu istemci `state`'ten bilir.
5. Aynı jetonla ikinci eşzamanlı bağlantı gelirse eski bağlantıyı kapat, yenisini bağla (tek aktif bağlantı).

## İstemci (`client/src/`)
6. `net.js`: `welcome.resume` değerini `sessionStorage`'a kaydet (try/catch ile), her yeniden bağlanmada `join`'e `resume` olarak ekle. Sayfa yenilense de aynı sekmede devam eder.
7. `net.js` watchdog: `document.visibilityState === 'hidden'` iken `RECV_TIMEOUT_MS` kontrolünü atla; görünür olunca `lastRecvAt = Date.now()` yap. `RECV_TIMEOUT_MS`'i 15000'e çıkar. Gerçek kopmada yeniden bağlanma 2 sn yerine 1 sn → 2 → 4 (en çok 5 sn) geri çekilmeli.
8. Yeniden bağlanınca okey arayüzü kapanmasın; yeni `okey_durum` gelince kaldığı yerden devam etsin. Bağlantı yokken ekranda küçük "Bağlantı koptu, yeniden bağlanılıyor…" şeridi (mevcut UI'da varsa onu kullan).
9. `state`'teki `away: true` oyuncular: 3D isim etiketinde ve okey masasındaki oyuncu rozetinde "(uzakta)" gösterilsin; sırası away oyuncudaysa durum satırı "X'in bağlantısı koptu, bekleniyor…".

## Rapor
`RAPOR-M2-fix2.md`: madde başına dosya:satır, emin olmadıkların. Kısa.
