# Görev: Demo sunucusunu Rust'a taşı

**run_command / terminal HİÇ kullanma.** Yalnız dosya yaz. Derleme ve testi orkestratör yapacak.

`server/index.js` (Node ws) dosyasını oku. Aynı davranışı ve **birebir aynı JSON mesaj protokolünü** (alan adları, tipler, olay adları, sınırlar, cooldown'lar, hız sınırı, 1 KB boyut sınırı, isim temizleme, 15 Hz state yayını, sandalye mantığı, teaGiven) Rust ile yeniden yaz. İstemci (`client/`) DEĞİŞMEYECEK.

- Yeni klasör: `server-rs/` → `Cargo.toml` + `src/main.rs` (gerekirse `src/` altında birkaç modül). Paket adı `kahvehane-server`, edition 2021.
- Bağımlılıklar (yalnız bunlar): `tokio = { version = "1", features = ["full"] }`, `axum = { version = "0.8", features = ["ws"] }`, `serde = { version = "1", features = ["derive"] }`, `serde_json = "1"`, `futures-util = "0.3"`, `rand = "0.8"`.
- `127.0.0.1:3001` dinle; WebSocket yolu hem `/` hem `/ws` (Vite proxy `/ws`'yi olduğu gibi iletebilir; Node sürümü hangi yolu kabul ediyorsa onu da kapsa).
- Mimari: tek `Arc<Mutex<World>>` (tokio Mutex) yeterli; her bağlantıya mpsc kanalı; 15 Hz yayın görevi `tokio::time::interval`. Kilit tutarken `.await` yapma (gönderimleri kilit dışında yap).
- `unsafe` yok, `unwrap()` yalnız gerçekten imkânsız yerlerde; ağdan gelen hiçbir veri panic'e yol açmasın (NaN/inf sayılar reddedilir, bilinmeyen `t` yok sayılır).
- Kod okunur, kısa Türkçe yorumlar.
- `server-rs/target/` için `.gitignore`'a `target/` satırını ekle.

Bitince kısa rapor: dosyalar, Node'dan bilinçli farklar (olmamalı), emin olmadığın noktalar.

## Ek istek (Miraç): masadan kalkmadan çay ısmarlama
- Sunucu (hem `server/index.js` hem Rust): oturan oyuncu da `tea` gönderebilir; menzil kuralı aynı (3.0). Oturan oyuncuya çay ısmarlanabilir (zaten öyle olmalı, kontrol et).
- İstemci (`client/src/main.js`): oturuyorken `E` = en yakın oyuncuya (≤3) çay ısmarla, yakında kimse yoksa hiçbir şey yapma; kalkma yalnız `Esc` (veya `Q`). Okey panelindeki ve alt çubuktaki ipucu buna göre: "E: Çay ısmarla  Esc: Kalk". Oturan oyuncuya yumruk zaten işlemez; oturan oyuncu da yumruk atamaz.
- Yalnız bu davranış için gereken en küçük değişikliği yap.
