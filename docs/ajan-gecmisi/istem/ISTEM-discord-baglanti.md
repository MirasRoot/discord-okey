# İstem: Discord bağlantısı bazen kurulamıyor / boş sahne (Neon)
Terminal YOK. Kapsam: `client/src/discord.js`, `client/src/net.js`, `client/src/main.js` (yalnız açılış/sahne kurulum akışı ve WebGL context kaybı), `client/src/ui.js` (giriş/hata ekranı metni). Sunucuya ve Caddy'ye dokunma (index.html zaten no-cache).
Belirti: bazen "Discord bağlantısı kurulamadı" (Tekrar dene ile geçiyor); bazen HUD görünüyor ama 3D sahne boş. Sunucu logunda o anlarda token/giriş isteği yok → hata istemcide.
Yap:
1. SDK `ready()` zaman aşımı 15 sn → 30 sn (`discord.js:28`); başarısız olursa kullanıcıya göstermeden **1 kez otomatik tekrar** (yeni SDK örneği), ikinci başarısızlıkta hata ekranı.
2. Hata ekranında hangi adımda takıldığı kısa ve anlaşılır: "Discord hazır değil" / "Yetki verilmedi" / "Sunucuya bağlanılamadı (token)" / "Oyun sunucusuna bağlanılamadı"; teknik ayrıntı yok (sır/URL gösterme).
3. Boş sahne: sahne kurulumu Discord girişinden bağımsız ve önce başlasın; kurulumdaki bir hata yakalanıp konsola yazılsın ve bir kez yeniden denensin. `webglcontextlost` olayında `preventDefault` + `webglcontextrestored`'da renderer/dokular yeniden kurulsun (ya da sayfa bir kez otomatik yenilensin; hangisi basit ve sağlamsa).
4. Saf fonksiyon testi (tekrar mantığı / adım→mesaj eşlemesi) `tests-istemci-akis.mjs`'e.
Rapor `RAPOR-discord-baglanti.md`. Commit atma.
