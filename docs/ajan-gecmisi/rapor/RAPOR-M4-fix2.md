# Rapor: M4 fix2 — Güvenlik Tur 2 Bulguları

Yalnız `server-rs/` altında değişiklik yapıldı (`client/` dokunulmadı, terminal komutu çalıştırılmadı, web modu değiştirilmedi).

## Yapılan Değişiklikler

1. **M1 — İstemci IP çıkarımı, LRU tablo düşürme ve `/api/token` sayaç sırası**
   - `server-rs/src/main.rs:45-46`, `162-197`, `199-223`, `251-253`: Yeni `KAHVEHANE_CLIENT_IP_HEADER` ortam değişkeni eklendi. Tanımlı/boş değilse yalnız belirtilen başlık okunur; `x-forwarded-for` modunda son başlığın en sağdaki (proxy tarafından eklenen) IP değeri alınır. Tanımlı değilse tüm yönlendirme başlıkları yok sayılır, geçersiz IP değerinde soket adresine (`peer_addr.ip()`) düşülür.
   - `server-rs/src/main.rs:79-150`: `IpRateLimiter` 4096 kapasite dolduğunda önce süresi dolan kayıtları temizler, hâlâ doluysa en eski son etkinlik zaman damgasına (`times.back()`) sahip kaydı düşürüp yeni IP'yi kabul eder; ayrıca okuma-amaçlı `is_limited` eklendi.
   - `server-rs/src/main.rs:256-271`, `372-440`, `442-452`: `/api/token` gövdesi `TOKEN_BODY_TIMEOUT` içinde boş olmadan okunduktan sonra ana `ip_limiter` artırılır. Boş/okunamayan/zaman aşımına uğrayan istekler ayrı `token_bad_body_limiter` (dakikada 20, arka plan tick'inde temizlenir) ile sınırlanır (400/408; limit aşımında 429), ana IP sayacını şişirmez.

2. **L1 — 429 devre kesicisi yalnız küresel/paylaşımlı hız sınırında açılır**
   - `server-rs/src/discord.rs:243-260`, `345-349`: `is_global_rate_limit` ve `handle_rate_limit` eklendi; devre yalnız `X-RateLimit-Global: true` veya `X-RateLimit-Scope: global|shared` başlığı varsa açılır.
   - `server-rs/src/discord.rs:422-425`, `488-491`, `575-578`: `exchange_code`, `fetch_me` ve `verify_instance` 429 yolları `handle_rate_limit` kullanacak şekilde güncellendi; kullanıcıya özel/başlıksız 429 yalnızca o isteği başarısız (`DiscordError::Busy`) kılar, devreyi kapalı bırakır.

3. **L2 — `verify_instance` negatif önbelleği 5 sn**
   - `server-rs/src/discord.rs:15`, `526-605`: `NEG_INSTANCE_CACHE_TTL` 30 sn'den 5 sn'ye düşürüldü (404 ve katılımcı listesinde yok durumları).

4. **Testler**
   - `server-rs/src/main.rs:1112-1211`: Mevcut `ip_siniri_discord_join_ve_api_token_toplam_20` testi açık `x-forwarded-for` başlığı ve en sağdaki IP kuralına uyarlandı.
   - `server-rs/src/main.rs:1213-1280`: `client_ip_baslik_env_yokken_xff_yok_sayilir` (env yokken XFF yok sayılıyor, uçtan uca soket IP'si sayılıyor).
   - `server-rs/src/main.rs:1282-1346`: `client_ip_xff_en_sagdaki_ve_ozel_baslik` (`x-forwarded-for` en sağdaki değer, çoklu başlık, geçersizde sokete dönüş, `cf-connecting-ip`).
   - `server-rs/src/main.rs:1348-1394`: `ip_tablosu_dolunca_en_eski_kayit_duser` (küçük tablo LRU + 4096'da 4097. IP kabul edilip en eskinin düşmesi).
   - `server-rs/src/main.rs:1396-1443`: `api_token_bos_govde_ana_sayaci_sisirmiyor` (boş gövde ayrı sayaçla 400→429 sınırlanır, ana sayacı şişirmez).
   - `server-rs/src/discord.rs:676-820`, `1201-1258`: `kullanici_429_devreyi_acmiyor_global_ve_shared_aciyor` (user/başlıksız 429 devreyi açmaz; `X-RateLimit-Global: true` ve `X-RateLimit-Scope: global|shared` açar; mevcut global 429 testleri için mock yanıtları güncellendi).
   - `server-rs/src/discord.rs:1260-1307`: `verify_instance_404_negatif_onbellek_5_sn` (4 sn'de önbellekte, 5 sn'de süre dolup tekrar API'ye gider).

5. **Ortam şablonu**
   - `server-rs/.env.example:1-15`: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`, `KAHVEHANE_CLIENT_IP_HEADER` için boş değerli, açıklamalı şablon oluşturuldu.

## Doğrulama Notu
- Kurallar gereği terminal komutu (`cargo test`) çalıştırılmadı; mevcut 18 + yeni 6 Rust testi kullanıcı/CI ortamında `cargo test` ile doğrulanmalıdır.
