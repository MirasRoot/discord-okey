# İstem: V1 Faz 2 sunucu akışı (B1) — süre, el sonu/Hazırım, bağlantı/düşme

Terminal YOK. Kapsam YALNIZ `server-rs/src/` (+ `tests-okey.mjs` yeni senaryolar). `client/` ve `okey-kural/`'a DOKUNMA (başka ajanlar çalışıyor). `discord.rs`, IP sınırlayıcı, başlık kontrolü, `KAHVEHANE_WEB_MODE` davranışına dokunma. Mevcut testler geçmeli. Kural motorunun API'si: `Hamle::{SoldanAlma, OtomatikAc{bloklar}, CiftIsle{hedef_oyuncu,taslar}, ZamanAsimi}`, `Olay::CiftIslendi`, `KuralHatasi::DesteBos`. `ZamanAsimi`'yi istemci gönderemez (protocol.rs'te reddediliyor); yalnız sunucu `Oyun::hamle_uygula` ile uygular.

## Protokol sözleşmesi (istemci ajanı buna göre yazıyor; alan adlarını AYNEN kullan)
- `okey_durum` (S→C) ek alanlar: `sira_bitis_ms: u64 | null` (aktif sıranın bittiği an, Unix epoch ms), `sunucu_ms: u64` (mesaj anındaki sunucu saati), `dusmus: [bool;4]` (koltuk düşme penceresinde mi), `hazir: [bool;4] | null` (el arasında Hazırım durumu, el oynanırken null).
- `okey_el_sonu` (S→C, el bitince o masanın oyuncu + izleyicilerine): `{ t:"okey_el_sonu", masa, bitis, el_puanlari:[i32;4], cezalar:[Ceza], toplamlar:[i32;4], oyuncu_adlari:[String;4], hazir:[bool;4], oyun_bitti: bool }` (`bitis` = kural motorundaki Bitis serileştirmesi).
- `okey_hazir` (C→S): `{ t:"okey_hazir", masa }` — yalnız o masada oturan oyuncu; el arasında kendi koltuğunu hazır işaretler, yeni `okey_el_sonu`/`okey_durum` ile `hazir` yayılır. 4'ü hazır olunca yeni el başlar. **Bugünkü 3 sn otomatik yeni el zamanlayıcısı kalkar.**
- `okey_bozuldu` (S→C): `{ t:"okey_bozuldu", masa, neden: "sure_asimi" | "baglanti" , oyuncu_adi, defter }` — oyun biter, o masadaki herkes otomatik kalkar (mevcut kalkma akışı), masa yeni oyuna açılır.

## 1. Hamle süresi (Kurallar: 45 sn, +5, +10)
- Her sıra 45 sn ile başlar (ilk 22 taşlı hamle dahil). Başarılı çekme (`DestedenCek`/`SoldanAl`) +5 sn; başarılı `Ac`/`OtomatikAc` (gerçekten açtıysa)/`YeniDizi`/`Isle`/`CiftIsle` +10 sn. Masa başına zamanlayıcı (mevcut `next_hand_timer` deseni gibi tokio görevi ya da tick içinde kontrol; seçim senin, basit tut).
- Süre dolunca sunucu sıra sahibi adına `Hamle::ZamanAsimi` uygular, olayları normal yayınla. Oyuncu başına ardışık zaman aşımı sayacı: oyuncu kendi bir hamlesini yaparsa sıfırlanır. **Aynı oyuncu bir sonraki sırasında da süreyi doldurursa** ZamanAsimi uygulanmaz; oyun `okey_bozuldu { neden:"sure_asimi" }` ile bozulur.
- El arasında (Hazırım beklerken) süre işlemez.

## 2. Bağlantı / düşme (Kurallar "Bağlantı, ayrılma, düşme")
- Oyuncunun bağlantısı koparsa: 15 sn içinde dönerse hiçbir şey olmamış gibi (hamle süresi işlemeye devam eder). 15 sn'de dönmezse **düşmüş** (`dusmus[koltuk]=true`, yayın). Düşen oyuncu 30 sn içinde (devam jetonuyla, mevcut devam mekanizması) dönerse aynı koltuk ve elle devam (`dusmus=false`). 30 sn dolarsa `okey_bozuldu { neden:"baglanti" }`.
- Düşme penceresinde o koltuğa başka kimse oturamaz (mevcut `sit` reddi).
- Bugünkü "kopmada süresiz bekleme" ve 120 sn devam penceresi okey masasındaki oyuncu için bu 15+30 kurala bağlanır; masada olmayan oyuncunun devam davranışına dokunma.
- (Bu pakette YOK: Discord'dan/sesten çıkma algısı.)

## 3. Testler
- Rust: süre uzatma (+5/+10) hesabı, zaman aşımında ZamanAsimi uygulanması, ikinci ardışık zaman aşımında bozulma, hazır sayımı, düşme penceresi durum geçişleri (zamanı enjekte edilebilir yap: ör. `now` parametresi; gerçek bekleme yazma).
- `tests-okey.mjs`: Hazırım akışı (el bitince `okey_el_sonu`, 4 `okey_hazir` → yeni el). Uzun bekleme gerektiren süre/düşme senaryolarını node testine koyma ya da `KAHVEHANE_TEST_SURE_MS` gibi yalnız testte kısaltan env ekle (varsayılan 45000; prod'da env yoksa kurallar aynen).

Rapor `RAPOR-V1-sunucu-akis.md`: kısa, dosya:satır, protokol alanları, varsayımlar. Commit atma.
