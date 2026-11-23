# Görev: 101 Okey kural motoru (Rust crate `okey-kural`)

**run_command / terminal HİÇ kullanma.** Yalnız dosya oluştur/düzenle. Derleme ve testleri orkestratör Docker'da koşacak (`cargo test`). Bu yüzden kodu ilk seferde derlenecek kadar dikkatli yaz: tipler, ödünç alma, trait derive'ları.

Kurallar: **`docs/KURALLAR-101.md`'yi baştan sona oku, tek doğruluk kaynağı o.** Orada **kalın** yazılan varsayılanlar geçerli. Varyantlar (bölüm 6.9) YOK.

## Kapsam
Yeni klasör `okey-kural/` (bağımsız crate, `server-rs`'e henüz bağlama). `Cargo.toml`: paket `okey-kural`, edition 2021, `[lib]`. Bağımlılıklar yalnız: `rand = "0.8"`, `serde = { version = "1", features = ["derive"] }`. Dev: `rand_chacha = "0.3"` (deterministik testler için). I/O yok, ağ yok, async yok, `unsafe` yok. Ağdan/istemciden gelebilecek hiçbir girdi `panic` üretmez: hatalar `Result<_, KuralHatasi>` (thiserror kullanma, elle enum + Display).

## Modüller (öneri)
- `tas.rs`: `Renk {Sari, Mavi, Siyah, Kirmizi}`, `Tas { Normal{renk, sayi:1..=13}, SahteOkey }`, her fiziksel taşa benzersiz `TasId(u8)` (0..106). `tam_set() -> Vec<(TasId, Tas)>` = 106 taş.
- `gosterge.rs`: göstergeden okey taşını bul (13→1), sahte okeyin temsil ettiği taş = okey taşının kendisi. Gösterge sahte okey çıkarsa yeniden seç.
- `dizi.rs`: bir taş grubunun **per** mi **seri** mi **çift** mi olduğunu doğrula; okeyler (joker) herhangi bir taşın yerine geçer, sahte okey okey olan taş olarak sayılır. Seri: aynı renk ardışık ≥3, 1 yalnız başta (12-13-1 geçersiz), en fazla 13 taş. Per: aynı sayı farklı renk 3–4. Çift: aynı renk aynı sayı 2 taş (okey çifti tamamlar). **Değer hesabı:** dizinin değeri = temsil edilen taşların yüz değeri toplamı; okeyin temsil ettiği taş belirsizse (ör. seri ucunda) dizinin **geçerli yorumları arasında en yüksek değeri** veren yorum seçilir. Fonksiyon `dizi_degerlendir(&[Tas], okey: TasDegeri) -> Result<Dizi, KuralHatasi>`; `Dizi` türü, temsil edilen taşları ve değeri tutar.
- `oyun.rs`: el durumu makinesi.
  - `El::yeni(rng, dagitici: usize) -> El`: karıştır, gösterge seç, dağıtıcının sağına 22, diğerlerine 21 dağıt (oyuncu indeksleri 0..4, sıra saat yönü tersine = indeks +1 mod 4; "sağ" = sıradaki oyuncu; bunu kodda tek yerde tanımla ve belgele). Kalan = deste.
  - Hamleler (enum `Hamle`), her biri `El::uygula(oyuncu, hamle) -> Result<Vec<Olay>, KuralHatasi>`:
    - `DestedenCek`, `SoldanAl` (soldaki oyuncunun son atığı),
    - `Ac { diziler: Vec<Vec<TasId>> }` (seri/per ile ≥101 veya ≥5 çift; soldan alınan taş varsa açılışta kullanılmış olmalı; yetersizse **reddet**, ceza işlemeyen v1 davranışı: GDD 6.4),
    - `YeniDizi { tasar: Vec<TasId> }` (açmış, çiftle açmamış oyuncu),
    - `Isle { masa_dizi: usize, tas: TasId }` (açmış oyuncu, kendi turunda, herkesin dizisine; dizi geçerliliğini yeniden doğrula),
    - `At { tas: TasId }` (turu bitirir; **işlek taş** atma ve **okey atma** cezası +101 kayda geçer, el bitiren son taş hariç; atılan taş bir sonraki oyuncunun "soldan" alabileceği taş olur),
  - Sıra kuralları: çekmeden açma/işleme/atma yok (ilk oyuncu hariç: 22 taşla doğrudan açabilir/atabilir), turda bir kez çek, tur atmayla biter, sırası olmayan oyuncu hamle yapamaz. Soldan alınan taş o tur içinde bir dizide kullanılmadıysa `At` reddedilir.
  - Masadaki okey alınamaz/değiştirilemez.
  - **Bitiş tespiti:** oyuncu son taşını atınca eli biter → bitiş türü: Normal / Okeyle / Çiftle / Çiftle+Okeyle / Elden / Elden+Okeyle (GDD 6.7). Elden bitme = daha önce açmamış oyuncunun tek turda tüm elini açıp son taşı atması.
  - Deste bitince (çekecek taş yok ve sıradaki oyuncu soldan almıyor/alamıyor) el puansız biter; elinde okey tutan okey başına +101 (GDD 6.7).
  - Dört oyuncu da çiftle açarsa el iptal.
- `puan.rs`: GDD 6.8 tablosu birebir. `el_puanla(&El) -> [i32; 4]` (cezalar dahil). Eldeki her okey 101 sayılır. `Oyun` yapısı: el sayısı (varsayılan 5), toplamlar, el geçmişi (puan defteri için her el: oyuncu başı el puanı + ceza listesi `Ceza { oyuncu, tur: CezaTuru, puan }`), kazanan = en düşük toplam, beraberlikte son eli bitiren üstün.
- `gorunum.rs`: sunucunun istemciye yollayacağı **oyuncu başına görünüm**: `gorunum(&El, oyuncu) -> OyuncuGorunumu` (kendi eli tam, diğerlerinin yalnız taş sayısı, masadaki diziler, son atıklar, gösterge, deste sayısı, sıra). Ayrıca `yanci_gorunumu(&El, izlenen)`= izlenen oyuncunun eli + açık bilgi. `serde::Serialize` derive.

## Testler (`okey-kural/tests/` veya modül içi)
En az şunlar, deterministik RNG (`ChaCha8Rng::seed_from_u64`):
1. Tam set 106 taş, her (renk,sayı) 2 kez, 2 sahte okey.
2. Gösterge→okey: 7 sarı→8 sarı; 13 mavi→1 mavi; sahte okey gösterge çıkarsa yeniden seçim.
3. Dağıtım: dağıtıcının sağı 22, diğerleri 21, deste 106−85−1(gösterge)=20; hiç taş kaybolmuyor/çoğalmıyor.
4. Dizi: geçerli/geçersiz per, seri (1-2-3 geçerli, 12-13-1 geçersiz, 11-12-13 geçerli), okeyle tamamlanan seri/per, sahte okeyin okey taşı olarak sayılması, çift.
5. Değer: 10-11-12 = 33; okeyli 11-12-[okey] = 36 (13 olarak; 10 olarak değil); per 13×3 = 39.
6. Açma: 101 altı reddedilir; tam 101 kabul; 5 çift kabul, 4 çift reddedilir; soldan alınan taş açılışta kullanılmamışsa reddedilir.
7. Sıra: sırası olmayan hamle reddi; çekmeden atma reddi (ilk oyuncu hariç); iki kez çekme reddi.
8. İşleme: açmamış oyuncu işleyemez; geçerli işleme; diziyi bozan işleme reddi.
9. Cezalar: işlek taş atma +101; okey atma +101; bitiş taşında ceza yok.
10. Puanlama: GDD 6.8 tablosundaki her satır için en az bir senaryo (normal, okeyle, çiftle, elden), açmamış 202/404/808, çift açmış çarpanlar.
11. Deste bitişi: puansız, okey tutan +101.
12. **Simülasyon:** 2.000 el boyunca basit rastgele bot (her turda geçerli hamlelerden birini seçen: çek, varsa rastgele geçerli işleme, rastgele at) → her adımda taş korunumu (106 taş: eller + masa + atıklar + deste + gösterge), hiçbir panic yok, her el bir bitiş durumuna ulaşıyor (bitiş veya deste bitimi).

Kod okunur, kısa Türkçe yorumlar, `pub` API sade. `okey-kural/README.md` kısa API özeti. `.gitignore` zaten `target/` içeriyor.

Bitince kısa rapor: dosyalar, kurallarda yaptığın yorumlar (belirsiz bulduğun yerler), emin olmadığın noktalar.
