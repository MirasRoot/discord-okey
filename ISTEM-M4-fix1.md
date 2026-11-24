# İstem: M4 fix1 — Discord çağrılarında kötüye kullanım koruması (güvenlik review)

Dal `m3-masa`. Terminal YOK. YALNIZ `server-rs/` (client/, okey-kural/, tests-*.mjs DOKUNMA). Web modu ve mevcut davranış değişmez; mevcut Rust testleri geçmeye devam etmeli. Yeni bağımlılık ekleme (tokio/axum içindekiler yeter).

Bulgular (Opus red-team, kanıtlı):
- **O1 (orta):** kimliksiz istemci her yeni WS bağlantısında `{"t":"join","mode":"discord","access_token":"x","instance_id":"a"}` ile Discord `/users/@me`'ye istek attırabiliyor; `/api/token` sahte `code` ile `oauth2/token`'a; geçerli tek token + rastgele `instance_id` ile bot ucu. Başarısızlar önbelleğe alınmıyor, global sınır yok → Discord'un geçersiz istek limiti (10 dk'da 10.000) aşılır, sunucu IP'si Discord'dan banlanır.
- **D1 (düşük):** oda kotası 64 global; tek doğrulanmış kullanıcı 63 instance açıp kilitleyebilir.
- **D2 (düşük):** `/api/token` gövde okumasında zaman aşımı yok (slowloris).

Yapılacaklar:
1. `discord.rs`: tüm giden Discord çağrıları tek bir global koruyucudan geçsin: `tokio::sync::Semaphore` (eşzamanlı ≤ 8) + token-bucket (saniyede 10, patlama 20). Kova boşsa çağrı yapılmaz, hemen "meşgul" hatası (istemciye ayrıntısız `join_hata` / 503).
2. Negatif önbellek: `fetch_me` 401 → token'ın SHA-256 değil basit `std::hash` özeti yeterli, ama ham token saklanmaz; 60 sn. `verify_instance` "listede değil"/404 → `(instance_id, discord_id)` 30 sn. `exchange_code` başarısız → code özeti 60 sn. Önbellekler en çok 4096 girdi, taşarsa en eskiler/temizle (mevcut pozitif önbellek mantığıyla aynı).
3. Devre kesici: Discord 429 dönerse `Retry-After` (yoksa 30 sn, en çok 300 sn) boyunca hiçbir Discord çağrısı yapılmaz; bu sürede Discord join'leri ve `/api/token` 503/`join_hata`.
4. İstemci başına sınır: kaynak IP'yi `X-Forwarded-For` ilk değerinden (yoksa soket adresinden) al; IP başına Discord join + `/api/token` toplamı dakikada 20. Aşılırsa reddet. Harita en çok 4096 IP, süresi geçenler tick'te temizlenir.
5. D1: bir `discord_id` aynı anda en çok 2 Discord odasında oyuncu olabilir; üçüncüde `join_hata`.
6. D2: `/api/token` gövde okuması `tokio::time::timeout(5 sn)`; aşılırsa 408.
7. Testler (sahte API ile): kova boşalınca çağrı yapılmıyor; 401 negatif önbellek ikinci denemede API'ye gitmiyor; 429 sonrası devre açık (API'ye gitmiyor); IP sınırı; kullanıcı başına 2 oda; gövde zaman aşımı.

Rapor: `RAPOR-M4-fix1.md` (dosya:satır, test adları, emin olmadıkların), kısa.
