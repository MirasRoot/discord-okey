# İstem: M4 fix2 — güvenlik tur 2 bulguları

Dal `m3-masa` (HEAD d26877b). Terminal YOK. YALNIZ `server-rs/` (client/ DOKUNMA, başka ajan orada). Web modu değişmez; mevcut 18 Rust testi geçmeye devam etmeli.

1. **M1 (orta) — X-Forwarded-For'a koşulsuz güven** (`main.rs:131-138 extract_client_ip`): istemci başlığı sahteleyip IP sınırını aşabiliyor, kurban IP'yi kilitleyebiliyor, 4096'lık tabloyu doldurup herkesi reddettirebiliyor.
   - Yeni env `KAHVEHANE_CLIENT_IP_HEADER` (ör. `cf-connecting-ip` ya da `x-forwarded-for`). Tanımlı değilse başlıklar YOK sayılır, yalnız soket adresi kullanılır. Tanımlıysa yalnız o başlık okunur; `x-forwarded-for` ise SON (proxy'nin eklediği, en sağdaki) değer alınır, ilk değer değil. Geçersiz IP → soket adresi.
   - Tablo dolunca yeni IP'yi reddetme; en eski kaydı at (LRU/en eski zaman damgası).
   - IP sayacı `/api/token` gövdesi başarıyla okunduktan sonra artsın (boş/gövdesiz istekler sayacı şişirmesin) — ama yine de gövde okunamayanlar ayrı, ucuz bir sayaçla sınırlansın ya da 408 ile kapansın.
2. **L1 — Kullanıcıya özel 429 devreyi küresel açıyor** (`discord.rs:305-307`): devre yalnız yanıtta `X-RateLimit-Global: true` ya da `X-RateLimit-Scope: global|shared` varsa açılsın; aksi hâlde yalnız o istek başarısız sayılır (devre kapalı kalır).
3. **L2 — Meşru kullanıcı 30 sn kilitlenmesin** (`discord.rs:371-378`): `verify_instance` "listede değil/404" negatif önbelleği 5 sn olsun (Activity yeni açılınca katılımcı listesi gecikebilir).
4. Testler: başlık env'i yokken XFF yok sayılıyor; `x-forwarded-for` modunda en sağdaki değer; tablo dolunca en eski düşüyor; kullanıcıya özel 429 devreyi açmıyor, global 429 açıyor; 404 negatif önbellek 5 sn.
5. `.env.example` (server-rs altında ya da kökte yoksa server-rs/.env.example) sırsız şablon: DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_BOT_TOKEN, KAHVEHANE_CLIENT_IP_HEADER açıklamalarıyla (değerler boş).

Rapor `RAPOR-M4-fix2.md`, kısa, dosya:satır.
