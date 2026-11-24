# İstem: V1 Faz 1 — ikinci okey masası + takımlı/takımsız seçimi

Dal `master`. Terminal YOK (run_command kullanma; derleme/test orkestratörde). Dosya kapsamı: `server-rs/src/` ve `client/src/` (+ `tests-okey.mjs`). `okey-kural/`'a DOKUNMA: aynı anda başka bir ajan onu değiştiriyor. Kural motorundan yalnız şu YENİ API'ye güvenebilirsin (o ajan ekliyor): `okey_kural::OyunAyarlari { el_sayisi: usize, takimli: bool }`, `Oyun::ayarlarla(rng, ayarlar) -> Result<Oyun, KuralHatasi>`, `El::takimli() -> bool`, `okey_kural::takim_arkadasi(usize) -> usize`. Başka yeni kural API'si varsayma. `KAHVEHANE_WEB_MODE` ve Discord giriş/güvenlik kodu (`discord.rs`, IP sınırlayıcı, başlık kontrolü, devam jetonu doğrulaması) davranışına dokunma. Mevcut Rust testleri geçmeye devam etmeli.

## 1. Masa soyutlaması (sunucu: `world.rs`, `okey.rs`, `protocol.rs`, `main.rs`)
- Bugün tek masa: `SEATS: [SeatDef; 4]`, `seats: [Option<String>; SEAT_COUNT]`, `okey: Option<OkeySession>`. Bunu **masa = 4 koltuk + kendi okey oturumu** yapısına çevir: ör. `struct OkeyTable { id, x, z, seats: [SeatDef;4], occupants: [Option<String>;4], okey: Option<OkeySession> }`, `tables: Vec<OkeyTable>`; masalar tek bir sabit tanım dizisinden gelsin (3. masa eklemek tek satır olsun). Şimdilik 2 masa.
- Koltuk protokolde `{ masa, koltuk }`: `sit` mesajı `masa` alanı alır (yoksa 0, geriye uyum). Oyuncunun koltuğu `Option<(masa, koltuk)>`. Okey mesajlarına (durum, hata, bitti, iptal) `masa` alanı eklenir ve yalnız o masanın oyuncularına + izleyicilere gider (izleyici mantığı bugün nasılsa masa başına uygula; basit tut).
- `okey_start` mesajı `masa` ve `takimli: bool` alır (yoksa 0 / false). Başlatma koşulu bugünkü gibi o masanın 1. sandalyesindeki oyuncu. Oyun `Oyun::ayarlarla(rng, OyunAyarlari { el_sayisi: <bugünkü varsayılan>, takimli })` ile kurulur; durum mesajında `takimli` alanı istemciye gider.
- Kopma/devam/iptal mantığı (`cancel_okey_if_participant`, `handle_okey_sync`, kopma toleransı) her masa için aynen çalışmalı.
- İkinci masa için statik çarpışma kutusu eklenir. Konum: mevcut masadan yeterince uzak, kahvehane içinde boş bir yer (semaver tezgâhı, yan masalar, ağaçlarla çakışmasın; `constants.js` `SIDE_TABLES`, çarpışma listeleri ve `world.rs` kutularına bak). Sunucu ve istemci aynı koordinatı kullanır; iki yerde yorumla "constants.js ile eşleşir".
- Rust testleri: iki masada aynı anda iki ayrı oyun; bir masadaki hamle diğerini etkilemiyor; masasız `sit` geriye uyumlu; takimli bayrağı oturuma geçiyor.

## 2. İstemci (`constants.js`, `world.js`, `main.js`, `okey-table3d.js`, `okey-tiles.js`, `okey-ui.js`, `okey-hud.js`, `net.js`)
- `OKEY_TABLE` + `SEATS` → `OKEY_TABLES = [{ id, x, z, seats: [...] }]` (eski adlar masa 0'ın takma adı olarak kalabilir). İkinci masa birincinin birebir kopyası (mesh, malzeme, sandalyeler), ofsetle. Çarpışma, oturma (en yakın boş koltuk, hangi masa olursa; `sit` mesajına `masa`), kamera masaya iniş, taş/ıstaka/atık/deste çizimi oturulan masaya göre.
- Masa başlatma arayüzünde (`okey_start` gönderen düğmeler) **Takımlı / Takımsız** seçimi (varsayılan takımsız); mesaja `masa` + `takimli`.
- Defter/HUD: takımlı oyunda adların yanında takım etiketi (A: koltuk 0+2, B: koltuk 1+3), sütunlar takım sırasıyla; puan bireysel (ortak toplam YOK).
- Gelen okey mesajlarını `masa` alanına göre doğru masaya yönlendir.
- `tests-okey.mjs`: iki masa senaryosu (8 istemci, iki ayrı oyun) + takimli başlatma; mevcut senaryolar masa 0 ile çalışmaya devam eder.

## Rapor
`RAPOR-V1-masa.md`: kısa; dosya:satır, protokol değişiklikleri (eski/yeni alanlar), ikinci masa koordinatı, varsayımlar. Commit atma.
