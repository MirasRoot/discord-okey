# İstem: #13 hareket gecikmesi (Neon)
Terminal/run_command YOK, commit atma. Kapsam: client/src/main.js (+gerekirse yeni client/src/interp.js), client/src/settings.js (ping göstergesi), server-rs/src/main.rs (TICK_MS ve yayın sıklığı; mesaj sınırı MAX_MSG_PER_SEC'i aşma, ikram/okey mesajlarına yer bırak). Plan: C:\Users\mirac\Documents\MiracOS\🏰 300-Projects\Discord-Okey\Plan-Discord-Test-1.md "Lag bulgusu (#13)".
Sorun: hareket istemciden 15 Hz gönderiliyor (main.js ~1010), sunucu 15 Hz yayınlıyor (TICK_MS 67), uzak oyuncu son hedefe üstel yumuşatmayla kovalanıyor → ~300-400 ms gecikme + titreme.
Yapılacak:
1. Konum bildirimi ve sunucu yayını ~25 Hz (TICK_MS ~40; yayın yükü/limit kontrolü yap, move mesajı limiti aşılmasın; değiştirdiğin sabitlerin testlerini güncelle).
2. İstemcide uzak oyuncular için zaman damgalı anlık görüntü tamponu: ~100 ms geriden doğrusal ara değerleme (konum + yön), tampon boşalırsa son hıza göre kısa (≤150 ms) ekstrapolasyon sonra dur. Yerel oyuncu etkilenmez. Kare döngüsü arka planda durup geri gelince tamponu temizle/snap et (sıçrama kabul).
3. Kendi eylemlerin (yumruk, çay) yerel animasyonu sunucu yanıtını beklemeden anında başlasın; sunucu yanıtı gelince çift animasyon olmasın.
4. Ayarlar panelinde ping (ms) göstergesi: mevcut ping/pong varsa kullan, yoksa hafif ping mesajı; textContent, innerHTML yok. Yeni sunucu mesajı eklersen protokolde sınırla + Rust testi.
Her Rust değişikliğine test. Sonunda kısa `RAPOR-13-hareket.md`.
