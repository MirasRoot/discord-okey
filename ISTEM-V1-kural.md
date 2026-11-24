# İstem: V1 kural motoru (Faz 1 takım + Faz 2 kural maddeleri)

Dal `master`. Terminal YOK (run_command kullanma; derleme/test orkestratörde). YALNIZ `okey-kural/` (src + tests + `docs/KURALLAR-101.md` güncellemesi serbest). `server-rs/` dosyalarına DOKUNMA; bunun için mevcut public API'yi KIRMA: var olan fonksiyon/enum varyantlarının imzaları aynı kalsın, yenilikler EK olarak gelsin (yeni enum varyantı eklemek serbest; sunucudaki bir `match`'i bozacaksa raporda belirt). Mevcut tüm testler (kurallar.rs, simulasyon.rs, birim testleri) geçmeye devam etmeli; davranışı bilerek değişen testleri güncelle ve raporda say.

Bağlam: `okey-kural/src/oyun.rs` (El, Hamle, CezaTuru, uygula), `puan.rs` (el_puanla, Oyun, biten_el_kaydet), `dizi.rs`. Oyuncu indeksleri 0..4, `soldaki()` var. Takım arkadaşı = karşıdaki `(i + 2) % 4`.

## 1. Takım modu (ayar)
- `pub struct OyunAyarlari { pub el_sayisi: usize, pub takimli: bool }` + `Oyun::ayarlarla(rng, ayarlar) -> Result<Oyun, KuralHatasi>`. Mevcut `Oyun::yeni/varsayilan/bos` takımsız olarak aynen çalışır. Ayar `El`'e de taşınır (`El::takimli()` okuyucu). `ElKurulum` struct'ına alan ekleme (sunucu onu kuruyor olabilir); bunun yerine ek kurucu `El::kurulumdan_ayarli(kurulum, takimli)` — mevcut `kurulumdan` takımsız.
- `pub fn takim_arkadasi(oyuncu: usize) -> usize` (lib.rs'ten dışa aktar).
- Takımlı modda **takım arkadaşına hiçbir ceza yazılmaz**: aşağıdaki 2. ve 3. maddedeki cezalar, ceza alacak kişi hamleyi yapanın takım arkadaşıysa yazılmaz.
- Takımlı modda **eşlerden biri eli bitirirse (her bitiş türü, elden dahil) diğer eşin el puanı 0** olur (açmamış olsa da). El içinde yazılmış cezalar (Ceza kayıtları) silinmez; yalnız el sonu el puanı 0. Puan **bireysel** kalır (4 ayrı toplam).

## 2. Soldan alınıp kullanılan taş cezası (#14)
- Yeni `CezaTuru::SoldanKullanilan`. Bir oyuncu soldan aldığı taşı aynı turda kullandığı anda (açma / yeni dizi / işleme / çift işleme), **taşı atan oyuncuya** (soldaki) `taşın dizide temsil ettiği değer × 10` ceza yazılır (okey joker olarak kullanıldıysa temsil ettiği değer; sahte okey okeyin değeri). Tüm taşlar için geçerli. Atandaki okey atma cezası (+101) ayrıca kalır. `Olay::CezaKesildi` üretilir.

## 3. İşlenen oyuncu cezası (#15)
- Yeni `CezaTuru::Islenen`. Bir oyuncu **başka bir oyuncunun** masa dizisine taş işlerse (Isle ya da aşağıdaki çift işleme), dizinin sahibine `işlenen taşın temsil ettiği değer × 10` ceza (çift işlemede iki taşın her biri için, yani iki taşın değerleri toplamı × 10). Kendi dizisine işlemek cezasız; takımlı modda takım arkadaşının dizisine cezasız.

## 4. Çifte işleme (#16)
- Yeni `Hamle::CiftIsle { hedef_oyuncu: usize, taslar: [TasId; 2] }`. Koşullar: hamleyi yapan bu el açmış olmalı (seri/per ya da çift fark etmez), Oynama aşamasında; `hedef_oyuncu` çiftle açmış olmalı; iki taş geçerli bir çift oluşturmalı (iki aynı taş ya da okeyli çift, `dizi.rs` çift kuralı). Sonuç: hedef oyuncunun sahipliğinde yeni bir çift `MasaDizisi`, yeni `Olay::CiftIslendi { oyuncu, hedef_oyuncu, masa_dizi, dizi }`. `CifteIslenemez` tek taşlık Isle için kalır. 3. maddedeki ceza uygulanır (kendisi/takım arkadaşı hariç). Bitiş kontrolü diğer masaya oynama hamleleriyle aynı.

## 5. Otomatik açma + hatalı açma (#2 kural tarafı)
- Yeni `Hamle::OtomatikAc { bloklar: Vec<Vec<TasId>> }` (ıstakada boşlukla ayrılan bloklar). Henüz açmamış oyuncu, Oynama aşamasında. Her blok ayrı değerlendirilir: geçerli per/seri blokları ve geçerli çift blokları ayrılır, geçersizler yok sayılır. Geçerli per/seri toplamı açılış eşiğine (mevcut `ac()` ile aynı eşik) ulaşıyorsa seri/per ile açılır (yalnız geçerli per/seri blokları masaya iner); değilse geçerli çift sayısı ≥5 ise çiftle açılır (yalnız çiftler iner); ikisi de değilse **hatalı açma**: yeni `CezaTuru::HataliAcma` +101 (mevcut `YetersizAcilis`'e dokunma), taşlar elde kalır, tur devam eder (oyuncu atabilir). Açma mantığını tekrar yazma, mümkünse `ac()`'yi yeniden kullan. Mevcut `Hamle::Ac` aynen kalır.

## 6. Deste kuralı + deste bitişi puanı (#3)
- Deste boşken `DestedenCek` artık eli BİTİRMEZ: yeni hata `KuralHatasi::DesteBos`. Bu durumda sıradaki oyuncu yalnız `SoldanAl` yapabilir ya da yeni `Hamle::SoldanAlma` (pas; yalnız deste boşken ve Cekme aşamasında geçerli) ile el `Bitis::DesteBitti` ile biter. Soldan alıp kullanamayıp `SoldanGeriBirak` yaptıysa ve deste boşsa el aynı şekilde biter (geri bırakma cezası yazılır).
- `DesteBitti` puanı: **açmayan 202, açan elinde kalan taş toplamı (×1, `el_kalan_puani`)**; el içi cezalar geçerli. Takım silme kuralı burada yok (kimse bitirmedi).
- `Oyun`: her el sonunda (DesteBitti ve DortCiftIptal dahil) dağıtıcı bir sonraki oyuncuya geçer (mevcut dönüş yönünü koru).

## 7. Zaman aşımı hamlesi (#5 kural tarafı)
- Yeni `Hamle::ZamanAsimi` (sunucu sıra sahibinin adına uygular). Sırasıyla: yeni `CezaTuru::SureAsimi` +202 sıra sahibine; soldan alınmış ve kullanılmamış taş varsa önce geri bırakılır (normal +101 SoldanAlamadi); Cekme aşamasındaysa (ya da geri bırakma sonrası) desteden çekilir (deste boşsa 6. maddeye göre el biter, atış yok); ardından eldeki **en büyük değerli taş** atılır (gerçek okeyler atılmaz; sahte okey okeyin değeriyle sayılır; eşitlikte herhangi biri; elde yalnız okey kaldıysa okey atılır). Atış normal `at()` kurallarından geçer (işlek/okey cezaları, bitiş). Tüm olaylar döndürülür.

## Testler (zorunlu; `okey-kural/tests/` altında, `ElKurulum` ile deterministik)
Her madde için en az: olumlu yol + ceza tutarı + takımlı modda takım arkadaşı cezasız. Ayrıca: eş bitirince eşin el puanı 0 (normal + elden), elden bitiş takımsızda 404/808 korunuyor, deste boş → DesteBos, SoldanAlma → 202/kalan puanı, dağıtıcı deste bitişinde dönüyor, hatalı açma +101 ve taşlar elde, otomatik açmada geçersiz blok dışarıda, ZamanAsimi en büyük taşı atıyor ve okeyi atmıyor. simulasyon.rs (2000 el) bozulmamalı (gerekirse deste boşken SoldanAlma kullanacak şekilde güncelle).

## Rapor
`RAPOR-V1-kural.md`: kısa; değişen dosyalar dosya:satır, yeni API listesi, varsayımlar, değişen eski testler. Commit atma.
