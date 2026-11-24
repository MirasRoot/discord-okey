# İstem: #6 kalan — Discord'dan / sesten çıkınca anında düşme

Terminal YOK. Kapsam: `server-rs/src/{discord.rs,world.rs,main.rs,protocol.rs}`, `client/src/discord.js`, `client/src/net.js` (gerekirse `main.js`'te tek bağlama satırı). Okey kural motoruna ve istemci okey dosyalarına dokunma. `KAHVEHANE_WEB_MODE` davranışı aynen kalır (web modunda bu özellik yok). Mevcut testler geçmeli.

## Kural (Kurallar.md "Bağlantı, ayrılma, düşme")
Oyuncu Discord Activity'den ya da ses kanalından çıkarsa **beklenmez, anında düşer**: oturduğu okey masasında oyun varsa `okey_bozuldu { masa, neden: "ayrildi", oyuncu_adi, defter }` (mevcut bozulma yolu: herkes kalkar, masa yeni oyuna açılır). Okey dışı (salon koltuğu, ayakta) oyuncu için yalnız normal kopma/ayrılma akışı.

## Tasarım (istemciye güvenme)
- İstemci zaten `ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE`'e abone (`discord.js` ~95-119). Her güncellemede sunucuya yalnız bir **ipucu** gönderir: `{ t: "katilimci_degisti" }` (alan yok; sunucu içeriğe güvenmez).
- Sunucu ipucu alınca o odanın (instance) **gerçek katılımcı listesini Discord API'den** çeker (mevcut `verify_instance` / bot token ile instance katılımcı çağrısı; pozitif önbelleği bu kontrol için atla ama mevcut 429 devre kesici ve negatif önbellek kurallarına uy). Oda başına debounce: en sık 2 sn'de bir çağrı; arada gelen ipuçları birleştirilir. Bu ayrıca bağlantısı kopan okey oyuncusu için de tetiklenir (kopma anında bir kez kontrol: listede yoksa 15/30 sn beklemeden bozulma).
- Listede olmayan **ve okey masasında oturan** oyuncu → bozulma. API hatası / devre açık → hiçbir şey yapma (mevcut 15+30 sn kopma kuralı devrede kalır), logla.
- DoS: ipucu mesajı mevcut mesaj hız sınırına tabi; debounce dışı fazla ipucu sessizce yutulur.

## Testler
Rust: Discord istemcisini sahteleyerek (mevcut test deseni `discord.rs` ~950+) — listede olmayan oturan oyuncu → `okey_bozuldu{neden:"ayrildi"}`; listede olan → değişiklik yok; API hatası → değişiklik yok; debounce (2 sn içinde 5 ipucu → 1 çağrı); okey dışı oyuncu → bozulma yok; web modunda ipucu yok sayılır.

Rapor `RAPOR-V1-ayrilma.md` kısa, dosya:satır, güvenlik varsayımları. Commit atma.
