# İstem: M4 fix3 — Opus review (f4af1a9) orta bulguları

Dal `m3-masa`. Terminal YOK. YALNIZ `server-rs/src/`. Mevcut tüm Rust testleri geçmeye devam etmeli; `KAHVEHANE_WEB_MODE` davranışına dokunma.

1. **429 devre kesici kapsamı** (`discord.rs` `handle_rate_limit` / `is_global_rate_limit`): `exchange_code` (client secret) ve `verify_instance` (bot token) uygulamanın kendi kimliğiyle çağrılıyor; bunlarda **her 429** (başlık ne derse desin, Cloudflare kenarının başlıksız 429'u dahil) devreyi `Retry-After` kadar (yoksa mevcut varsayılan) açsın. "Yalnız global/shared başlığında aç" ayrımı yalnız `fetch_me` (kullanıcı bearer token'ı) için kalsın. Testleri buna göre güncelle/ekle.
2. **IPv6 anahtarı** (`main.rs` IP sınırlayıcı anahtarı): IPv6 adresleri /64 önekine indirgenerek anahtar yapılsın (IPv4 aynen; IPv4-mapped IPv6 → IPv4). Ayrıca tablo dolunca düşürülecek kayıt seçilirken **şu an sınırı aşmış (limitli) kayıtlar düşürülmesin**; yalnız limitli kayıtlar kaldıysa yeni IP reddedilsin. Test: aynı /64'ten farklı adresler tek kovada; limitli kayıt LRU ile silinmiyor.
3. **Başlık yapılandırılmış ama yok/geçersiz** (`main.rs` istemci IP çıkarımı): `KAHVEHANE_CLIENT_IP_HEADER` tanımlıyken başlık yok, boş veya ayrıştırılamıyorsa soket adresine DÜŞME; isteği reddet (`/api/token` → 400; WebSocket yükseltme → 400, bağlantı kurulmaz). Env tanımsızken bugünkü davranış (soket adresi) aynen. Testleri güncelle.
4. (düşük, ucuzsa) LRU düşürmede O(n) tarama: değiştirmek karmaşıksa olduğu gibi bırak, raporda belirt.

Rapor `RAPOR-M4-fix3.md`, kısa, dosya:satır.
