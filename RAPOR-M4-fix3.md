# Rapor: M4 fix3 — Opus review (f4af1a9) orta bulguları

1. **429 devre kesici kapsamı (`server-rs/src/discord.rs`)**
   - `handle_rate_limit` (`server-rs/src/discord.rs:345-349`) `always_trip: bool` parametresi alacak şekilde güncellendi.
   - Uygulama kimliğiyle çalışan `exchange_code` (`server-rs/src/discord.rs:422-425`) ve `verify_instance` (`server-rs/src/discord.rs:575-578`) her 429 yanıtında (başlıksız Cloudflare 429'u dahil) devreyi `Retry-After` veya `DEFAULT_RETRY_AFTER` (30 sn) kadar açıyor.
   - Yalnız `X-RateLimit-Global: true` / `X-RateLimit-Scope: global|shared` başlıklarında devre açma ayrımı yalnızca `fetch_me` (`server-rs/src/discord.rs:488-491`) için korundu.
   - Mock uçları ve testler güncellendi/eklendi: `mock_oauth_token` (`server-rs/src/discord.rs:720-722`), `mock_activity_instance` (`server-rs/src/discord.rs:812-813`), `kullanici_429_devreyi_acmiyor_global_ve_shared_aciyor` (`server-rs/src/discord.rs:1206-1253`), `uygulama_kimlikli_uclar_her_429da_devreyi_acar` (`server-rs/src/discord.rs:1255-1324`).

2. **IPv6 `/64` anahtarı ve limitli kayıtların korunması (`server-rs/src/main.rs`)**
   - `normalize_rate_limit_ip` (`server-rs/src/main.rs:81-93`) eklendi: IPv4 aynen, IPv4-mapped IPv6 (`::ffff:a.b.c.d`) → IPv4, diğer IPv6 adresleri `/64` önekine indirgeniyor.
   - `IpRateLimiter::is_limited` (`server-rs/src/main.rs:114-128`) ve `IpRateLimiter::check_and_record` (`server-rs/src/main.rs:130-164`) normalize edilmiş anahtarı kullanıyor.
   - Tablo doluyken düşürülecek kayıt seçiminde (`server-rs/src/main.rs:144-158`) `prune_expired(now)` sonrası `times.len() < self.limit` filtresi uygulanıyor; şu an sınırı aşmış kayıtlar düşürülmüyor, yalnız limitli kayıtlar kaldıysa yeni IP reddediliyor (`false`).
   - Testler eklendi: `ipv6_64_tek_kova_ve_ipv4_mapped_normalizasyon` (`server-rs/src/main.rs:1446-1490`), `ip_tablosu_limitli_kayit_lru_ile_silinmez` (`server-rs/src/main.rs:1492-1539`).

3. **Yapılandırılmış istemci IP başlığı yok/geçersizse reddetme (`server-rs/src/main.rs`)**
   - `extract_client_ip` (`server-rs/src/main.rs:209-228`) `Option<IpAddr>` döndürecek şekilde değiştirildi: `KAHVEHANE_CLIENT_IP_HEADER` tanımlı değilken `Some(peer_addr.ip())`, tanımlıyken başlık yok/boş/ayrıştırılamazsa `None` dönüyor (soket adresine düşülmüyor).
   - `token_handler` (`server-rs/src/main.rs:415-418`) ve `ws_handler` (`server-rs/src/main.rs:485-494`) `None` durumunda `400 Bad Request` döndürüyor (WebSocket yükseltmesi yapılmıyor).
   - Mevcut testler güncellendi (`server-rs/src/main.rs:1166-1185`, `server-rs/src/main.rs:1280-1283`, `server-rs/src/main.rs:1344-1395`) ve uçtan uca 400 testi eklendi: `client_ip_baslik_tanimli_yok_veya_gecersizse_400` (`server-rs/src/main.rs:1541-1665`).

4. **LRU düşürmede O(n) tarama (`server-rs/src/main.rs:144-158`)**
   - Olduğu gibi bırakıldı. Tablo dolduğunda `prune_expired(now)` zaten O(n) çalışıyor ve kayıtların limitli/limitsiz durumu zaman geçtikçe dinamik değiştiği için ek indeks/LRU yapısı gereksiz karmaşıklık ve durum eşzamanlama riski ekler (`max_entries = 4096` üst sınırı küçük).

- `KAHVEHANE_WEB_MODE` davranışına dokunulmadı. Terminal kullanılmadığı için `cargo test` çalıştırılmadı.
