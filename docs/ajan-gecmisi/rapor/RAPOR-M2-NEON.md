# Rapor — M2: Oynanabilir 101 Okey (Kural Motoru + Sunucu + Masa Arayüzü)

## 1. Yapılanlar

### A. Kural Motoru (`okey-kural/`)
- **`wip-m1-fix1` durumu kontrolü:** `ISTEM-M1-fix1.md`'deki `SoldanGeriBirak`, `Oyun::biten_el_kaydet` çift kayıt engeli (`ElZatenKaydedildi`), `Oyun::yeni` el sayısı sınırlaması (`3/5/7/9/11`) ve 12–14 numaralı testler zaten dalda vardı; Miraç'ın iki yeni kural kararı işlendi:
  1. **`SoldanGeriBirak` +101 cezası:** `okey-kural/src/oyun.rs`'ye `CezaTuru::SoldanAlamadi` eklendi. `El::soldan_geri_birak` taşı soldaki oyuncunun atığına geri koyuyor, aşamayı `TurAsamasi::Cekme` + `soldan_geri_birakti = true` yapıyor (yalnız `DestedenCek` açık) ve `Ceza { oyuncu, tur: CezaTuru::SoldanAlamadi, puan: 101 }` keserek `Olay::CezaKesildi` döndürüyor.
  2. **Tek turda çiftle açıp bitirme:** `okey-kural/src/oyun.rs`'de `El::at` bitiş türü kararı güncellendi; `acilislar[oyuncu] == AcilisTuru::Cift` kontrolü `bu_turda_acti` kontrolünden öne alındı. Böylece hiç açmamış oyuncu tek turda çiftle açıp bitirirse bitiş türü **Elden** değil **Çiftle** (son taş okeyse **ÇiftleOkeyle**) oluyor. `Elden` / `EldenOkeyle` yalnız `AcilisTuru::SeriVeyaPer` için geçerli.
- **Görünüm eki:** `okey-kural/src/oyun.rs`'ye `El::soldan_geri_birakti(&self) -> bool` ve `okey-kural/src/gorunum.rs`'deki `OyuncuGorunumu`'ya `soldan_geri_birakti: bool` eklendi (istemci geri bırakma sonrası "Soldan Al" etkileşimini kapalı göstermek için kullanıyor).
- **Testler (`okey-kural/tests/kurallar.rs`):**
  - Mevcut `test_12_soldan_geri_birakma` ve `test_12_soldan_geri_birakma_deste_bos_ve_isleme_engeli` yeni `+101` (`SoldanAlamadi`) kuralına göre güncellendi.
  - Yeni `test_15_soldan_geri_birakma_ceza_ve_defter`: `SoldanAlamadi` cezasının `el_puanla` ve `Oyun` defterine işlenmesini doğrular.
  - Yeni `test_16_tek_turda_ciftle_bitis_elden_degil`: tek turda çiftle açıp normal taşla (`Ciftle`) ve okeyle (`CiftleOkeyle`) bitirmenin `Elden` olmadığını ve puanlama tablosunun doğru satırını kullandığını doğrular.

### B. Sunucu (`server-rs/`)
- `server-rs/Cargo.toml`: `okey-kural = { path = "../okey-kural" }` eklendi.
- Yeni `server-rs/src/okey.rs`: `OkeySession`, `DefterSnapshot` (el geçmişi, toplamlar, aktif cezalar, sıralama, oyuncu adları) ve sunucu mesaj tipleri (`okey_durum` oyuncu/izleyici, `okey_hata`, `okey_bitti`, `okey_iptal`).
- `server-rs/src/protocol.rs`: `ClientMsg::OkeyStart` (`{"t":"okey_start"}`), `ClientMsg::Okey { hamle: Hamle }` (`{"t":"okey","hamle":...}`) ve bozuk hamle için `ClientMsg::OkeyInvalid` eklendi.
- `server-rs/src/world.rs` ve `server-rs/src/main.rs`:
  - 4 sandalye doluyken sandalye 0'daki oyuncu `okey_start` gönderebilir → 5 ellik `Oyun` + rastgele dağıtıcıyla ilk `El` başlar.
  - Her başarılı hamlede masadaki her oyuncuya kendi `OyuncuGorunumu`, masada olmayan herkese `IzleyiciGorunumu` (`okey_durum` + `defter`) gider; gizli el veya çekilen taş bilgisi sızmaz. Hata olursa yalnız hamleyi gönderene `okey_hata` gider.
  - Yeni bağlanan oyuncu devam eden oyun varsa anında izleyici `okey_durum` alır.
  - El bitince puanlanıp `Oyun::biten_el_kaydet` ile deftere işlenir; 5 el dolmadıysa `session_id + el_no` korumalı 3 sn zamanlayıcı ile sonraki el (dağıtıcı kuralına göre) otomatik başlar; 5 el bitince herkese `okey_bitti` yayınlanır.
  - Oyun sürerken masadaki bir oyuncu kalkarsa (`stand`) veya koparsa (`remove_player`), oyun iptal edilip herkese `okey_iptal` bildirilir.

### C. İstemci (`client/`)
- `client/index.html`: Ahşap/yeşil çuhalı 2D masa arayüzü (`#okey-root`), 2 sıralı sürükle-bırak ıstaka, taş stilleri (sarı/mavi/siyah/kırmızı, okey `★`, sahte okey `♣`), onay penceresi (`#okey-modal`) ve sağ üstte kareli el yazısı puan defteri (`#okey-scorebook`, `Segoe Print / Bradley Hand / Comic Sans MS`, yeni satır soldan sağa `writeReveal` animasyonu) stilleri gömüldü.
- Yeni `client/src/okey-ui.js`:
  - Lobi görünümü (4 sandalye durumu + sandalye 0 için **"Oyunu Başlat"**).
  - 2 sıralı 26 yuvalı ıstaka (sürükle-bırak sıralama, **"Seri diz"**, **"Çift diz"**).
  - Ortada deste (`DestedenCek`), gösterge, soldaki oyuncunun son atığı (`SoldanAl`), gerektiğinde **"Geri Bırak (+101)"** (`SoldanGeriBirak`, onaylı).
  - Açma taslağı: taşları seç → **"Grup yap"** → canlı `≥101` veya `≥5 çift` yeşil göstergesi → **"Aç"** (`Ac`).
  - Açtıktan sonra: seçili taş(lar)ı masadaki diziye sürükleme veya tıklama (`Isle`), **"Yeni dizi"** (`YeniDizi`).
  - Atma: orta "At" alanına sürükleme, çift tıklama veya **"Seçili Taşı At"** (`At`); son taş değilken işlek taş veya okey atmadan önce özel HTML onay penceresi (`+101 ceza, emin misin?`).
  - Sağ üst el yazısı kareli defter: oyuncu adları, eller, kırmızı ceza notları (`+101 işlek`, `+101 okey attı`, `+101 soldan alamadı`), alt toplam ve lider vurgusu.
  - Tüm kullanıcı metinleri yalnız `textContent` ile yazılır (`innerHTML` hiç kullanılmadı).
- `client/src/main.js`, `client/src/ui.js`, `client/src/constants.js`:
  - `okey_durum`, `okey_hata`, `okey_bitti`, `okey_iptal` bağlantısı.
  - 15 Hz `state` paketlerinde gereksiz DOM yeniden çizimini engelleyen imza kontrolü (sürükle-bırak bozulmaz).
  - Masaya yakın duran ve oturmayan oyuncu `E` (**"İzle"**) ile izleyici görünümünü açabilir, `Esc` ile kapatır (uzaklaşınca da otomatik kapanır). Otururken `Esc` önce açık onay modalını kapatır, yoksa masadan kalkar.
- `README.md`: Depo kökünden Docker test/build/run komutları ve 4 sekmeli deneme rehberi güncellendi.

## 2. Emin Olmadığım / Dikkat Edilmesi Gereken Noktalar

1. **Derleme ve test koşulmadı:** Talimat gereği terminal hiç kullanılmadı; Rust derlemesi, `cargo test` ve Vite derlemesi yerelde ilk kez senin tarafından çalıştırılacak. Özellikle `server-rs/src/world.rs` içinde `handle_okey_hamle` ve `okey-kural` testlerinin ilk seferde derlenmesine özen gösterildi ama `cargo test` ve `cargo build --release` çıktısını kontrol etmek gerekiyor.
2. **Çok küçük / 2×2 bölünmüş pencereler:** `#okey-root.okey-game` için `@media (max-width: 960px), (max-height: 700px)` kompakt taş ölçeği eklendi; yine de 4 pencereyi tek küçük ekrana sığdırırken açılmış çok sayıda dizi olduğunda `okey-melds-strip` içinde kaydırma gerekebilir.
3. **Çoklu taş `Isle` sürüklemesi:** Açmış oyuncu birden çok taş seçip masadaki bir diziye sürüklerse istemci geçerli sırayı hesaplayıp art arda `Isle` paketleri gönderir. Ağ gecikmesinde kullanıcı 2–3 taş seçip hepsi aynı diziye uymuyorsa yalnız uyanlar gönderilir.
4. **Çift tıkla atma zamanlaması:** Istakadaki taşa tıklamak `render()` ile DOM'u yenilediği için tarayıcının yerleşik `dblclick` olayı yerine `click` içinde 360 ms'lik `lastClickedTileId` kontrolüyle çift tıkla atma yapıldı; ayrıca sürükleyip orta **At** alanına bırakma ve **"Seçili Taşı At"** düğmesi de mevcut.
5. **Geri bırakma sonrası deste çekme:** `SoldanGeriBirak` kural motoru tasarımı gereği taşı geri koyup `+101` ceza yazar ve aşamayı `Cekme`'ye döndürür (`soldan_geri_birakti = true`); ardından oyuncunun ortadaki **Deste**'ye tıklayıp `DestedenCek` yapması gerekir (otomatik çekmez, deste boşsa `DestedenCek` eli `DesteBitti` ile kapatır).
6. **30 sn hamle süresi:** `docs/KURALLAR-101.md` 6.2'de belirtilen 30 sn otomatik hamle zamanlayıcısı bu v1 turunda istenmediği için eklenmedi (v1'de süre sınırı yok; sunucu soket zaman aşımı istemcinin 10 sn'lik keepalive `move` paketiyle canlı kalır).

## 3. Miraç'ın Deneme Adımları

1. **Kural motoru testleri (depo kökünden):**
   ```powershell
   docker run --rm -v "${PWD}:/app" -v cargo-cache:/usr/local/cargo/registry -w /app/okey-kural rust:1-slim cargo test
   ```
   Beklenen: Mevcut testler + güncellenen `test_12_*` + yeni `test_15_soldan_geri_birakma_ceza_ve_defter` ve `test_16_tek_turda_ciftle_bitis_elden_degil` dahil tüm testler yeşil.

2. **Sunucu derle & çalıştır (depo kökünden):**
   ```powershell
   docker run --rm -v "${PWD}:/app" -v cargo-cache:/usr/local/cargo/registry -w /app/server-rs rust:1-slim cargo build --release
   docker run --rm --name kahvehane-rs -p 127.0.0.1:3001:3001 -e KAHVEHANE_ADDR=0.0.0.0:3001 -v "${PWD}/server-rs/target/release:/srv:ro" rust:1-slim /srv/kahvehane-server
   ```

3. **Eski protokol testi (regresyon kontrolü):**
   ```powershell
   node tests-proto.mjs .
   ```
   Beklenen: Tüm satırlar `GEÇTİ`.

4. **İstemciyi başlat (ayrı terminal, depo kökünden):**
   ```powershell
   npx vite --config client/vite.config.js
   ```

5. **4 sekmeli canlı oyun testi (`http://localhost:5173`):**
   - 4 sekmede farklı isimlerle gir, 4 sandalyeye otur (`E`).
   - 1. sandalyede **"Oyunu Başlat"** → 4 oyuncuda farklı eller, 1 oyuncuda 22 taş ve yeşil/altın sıra vurgusu, sağ üstte kareli el yazısı puan defteri açılmalı.
   - Istakada taş sürükle-bırak, **"Seri diz"**, **"Çift diz"** dene.
   - İlk oyuncu taş atsın; 2. oyuncu **Soldan Al** → ardından **"Geri Bırak (+101)"** onayla → defterde kırmızı `+101 soldan alamadı` notu görünmeli ve tekrar Soldan Al kapalı, Deste tıklanabilir olmalı.
   - Bir oyuncu taş seçip **"Grup yap"** ile `≥101` (yeşil) yapıp **"Aç"** desin; sonra açılmış diziye işlek bir taş veya okey atmaya çalış → `+101 ceza, emin misin?` onay penceresi çıkmalı.
   - 5. bir sekme açıp masanın yanına yürü → `E: İzle` ile elleri görmeden masayı ve defteri izle; `Esc` ile kapat.
   - Bir oyuncu oyun sürerken `Esc` ile kalksın → herkese oyun iptal bildirimi gitmeli.
