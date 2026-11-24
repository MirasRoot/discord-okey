# İstem: yalnız yerel test için "açılışa hazır" dağıtım + açan botlar

Terminal YOK. Kapsam: yeni `server-rs/src/dev_dagitim.rs`, `server-rs/src/world.rs` (yalnız `handle_okey_start` içinde el kurulumu çağrısı), `server-rs/src/main.rs` (mod bildirimi + env okuma), ve `.calisma/botlar.mjs`. `okey-kural/` ve `client/`'a DOKUNMA (başka ajanlar çalışıyor).

## 1. Sunucu (güvenlik kritik: prod'da asla çalışmamalı)
- `KAHVEHANE_DEV_DAGITIM=acilis` ortam değişkeni **ve** `KAHVEHANE_WEB_MODE` açıkken **ve** Discord modu kapalıyken (yani yalnız yerel web testi) etkin. Diğer her durumda yok sayılır; başlangıçta etkinse açık bir uyarı logu yaz ("DEV DAĞITIM AÇIK - yalnız yerel test").
- Etkinken her yeni el (oyun başlangıcı ve `sonraki_el_baslat` yerine) okey_kural'ın public `ElKurulum` + `El::kurulumdan_ayarli(kurulum, takimli)` ile kurulur: 106 taşın tamamı tam bir kez kullanılır (2×4 renk×13 + 2 sahte okey), rastgele gösterge (sahte okey olmayan), dağıtıcı 22, diğerleri 21 taş. Her oyuncunun elinde **toplamı ≥101 olan 3-4 geçerli seri/per** (gösterge/okey değerini hesaba kat: okey taşını dizilere koyma, okeyi bir oyuncuya serbest taş olarak ver) + kalan serbest taşlar; ayrıca en az bir oyuncuya 5+ çift (çiftle açma görmek için). Elden işlenebilecek taşlar kalsın (ör. birinin serisinin devamı başka oyuncunun elinde). Kalan taşlar desteye karıştırılarak gider. `Oyun` toplam/el akışı normal (puan, Hazırım vb. aynı).
- Rust testi: dev kurulumu 106 benzersiz taş, el boyları 22/21/21/21, her oyuncunun dizileri `dizi_degerlendir` ile geçerli ve toplam ≥101; env yoksa / web modu kapalıyken etkin değil.

## 2. Botlar (`.calisma/botlar.mjs`, depo dışı yerel betik)
- Mevcut bot döngüsüne ekle: kendi sırası Oynama aşamasındayken, açmamışsa elindeki taşlardan geçerli seri/per bloklarını bul (aynı renk ardışık ≥3 = seri, aynı sayı farklı renk 3-4 = per; okey/sahte okey için basit tut: kullanma) ve toplam ≥101 ise `{ OtomatikAc: { bloklar } }` gönder; ≥5 çift varsa ve seri yoksa çiftle aç. Açmışsa elindeki her taşı masadaki dizilere `Isle` ile dene (sunucu reddederse geç), bir tur en çok birkaç işleme, sonra okey olmayan taş at. Hamleler arası ~1 sn (Miraç izleyebilsin).

Rapor `RAPOR-dev-dagitim.md` kısa. Commit atma.
