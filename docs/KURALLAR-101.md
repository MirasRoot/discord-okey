## 6. 101 Okey: kurallar (standart, varyantsız)
Kaynak: pagat.com/rummy/okey101.html (birincil), tr.wikipedia "Okey 101" (kaynaksız, ikincil). Çelişkide pagat. Varsayılanlar aşağıda **kalın**.

### 6.1 Taşlar ve hazırlık
- 106 taş: 4 renk (sarı, mavi, siyah, kırmızı) × 1–13 × 2 adet + 2 sahte okey.
- 4 oyuncu, sıra **saat yönünün tersine**. İlk elde dağıtıcı rastgele, sonra sağa geçer.
- Karıştırma: sunucu, kriptografik RNG. Gösterge rastgele seçilir ve açık konur; **sahte okey gösterge çıkarsa yeniden seçilir** (riziko varyantı kapalı).
- Dağıtıcının sağındaki oyuncu 22, diğerleri 21 taş alır; kalan taşlar ortada kapalı deste.
- **Okey:** göstergenin aynı renkte bir üst sayısı. Gösterge 13 → okey aynı rengin 1'i. İki okey taşı vardır.
- **Sahte okey:** okey taşının rengi ve sayısı yerine geçer (yani o elin okey taşı gibi değil, okey olan taşın kendisi olarak oynar). Joker değildir.
- **Okey (joker):** herhangi bir taşın yerine geçer.

### 6.2 Tur
- 22 taşlı oyuncu ilk turda yalnız (isteğe bağlı açıp) taş atar.
- Her tur: (a) desteden çek **veya** soldaki oyuncunun son attığı taşı al → (b) isteğe bağlı aç / işle → (c) sağa tam bir taş at. Tur daima taş atarak biter.
- **Soldan alınan taş** o tur içinde bir dizide kullanılmak zorunda; el açılmamışsa açılışın içinde olmalı. Kullanılamıyorsa istemci hamleyi baştan reddeder (ceza yok).
- Hamle süresi: 30 sn (ayarlanır); süre biterse otomatik desteden çek + en sağdaki taşı at.

### 6.3 Diziler
- **Per:** aynı sayı, farklı renk, 3 veya 4 taş.
- **Seri:** aynı renk, ardışık ≥3 taş. 1 yalnız başta olabilir: 1-2-3 geçerli; **12-13-1 geçersiz**.
- Okey her ikisinde yerine geçer; değeri temsil ettiği taşın değeridir.

### 6.4 Açma (el açma)
- **Seriyle/perle açma:** tek turda elden yere konan dizilerin toplam değeri **≥ 101**. Değer = taşların yüz değeri toplamı (okey temsil ettiği değer).
- **Çiftle açma:** tek turda en az **5 çift** (aynı renk aynı sayı; okey çift tamamlar, ancak **iki okey tek başına çift oluşturamaz**). Değer önemsiz.
- Çiftle açan oyuncu sonra per/seri açamaz; yalnız masadaki dizilere ve çiftlere işleyebilir.
- Hatalı / yetersiz otomatik açma (`OtomatikAc`): ilk hatalı denemede taşlar elde kalır ve **+101 ceza** (`HataliAcma`) yazılır; oyuncu aynı turda veya sonraki turlarda tekrar açmayı deneyebilir (açma kilidi yoktur). Aynı **el** içinde ikinci ve sonraki hatalı denemelerde ek ceza yazılmaz (el başına en çok bir `HataliAcma` cezası).

### 6.5 İşleme
- Açmış oyuncu, kendi turunda masadaki dizilere uyan taşları ekleyebilir; yeni dizi de açabilir (çift açan hariç).
- **İşleme sınırı:** bir turda aynı per/seriye en çok **2 taş** işlenebilir.
- **Takımlı modda eşe işleme:** takımlı modda oyuncu takım arkadaşının açtığı dizi ve çiftlere `Isle` / `CiftIsle` / `OkeyAl` yapabilir; eşe `Islenen` cezası yazılmaz (rakibe yazılır).
- **Çifte işleme (`CiftIsle`):** çiftle açmış oyuncunun önüne geçerli bir çift (iki okey hariç) işlenebilir; çift sahibine işlenen iki taşın toplam değeri × 10 `Islenen` cezası yazılır (okey temsil ettiği değerle; kendi çiftine ve takımlı modda eşinkine cezasız).
- **Masadaki okeyi alma (`OkeyAl`):** açmış oyuncu kendi turunda (`Oynama` aşamasında), masadaki okeyli bir dizide (seri, per veya çift) okeyin temsil ettiği gerçek taşı koyarak okeyi eline alabilir; eski "masadaki okey alınamaz" ve okeyin seride kayarak masada kalması kuralı uygulanmaz. Seri için okeyin temsil ettiği tek değer; per için yalnız 3 farklı gerçek renk + okeyden oluşan 4'lü perde eksik (4.) renk (3'lü perde eksik renk konması normal 3→4 işlemedir, okey alınmaz); çiftte (`okey + X`) gerçek `X` okeyin yerine geçer. Normal `Isle` ile okeyin temsil ettiği taş gönderilir ve dizinin başka geçerli uzantısı yoksa (3'lü per → 4'lü per gibi uzantılar hariç) otomatik `OkeyAl` uygulanır. Başkasının dizisinden okey almak işleme sayılır: dizi sahibine konan taşın değeri × 10 `Islenen` cezası yazılır (kendi dizisinde cezasız; takımlı modda eşin dizisinden alınabilir ve cezasızdır). Soldan alınan taşla `OkeyAl` yapıldığında "soldan alınan taş kullanıldı" kuralı aynen işler. Elde tek taş varken okey alınamaz (son taşla okeyi alıp okeyle bitirmek yok). 2 gerçek renk + 2 okeyden oluşan 4'lü perdeki okeyler alınamaz, masada kalır.
- Bir turda birden çok işlenen taştan yalnız sonuncusu geri alınabilir; diğerini geri almak +101 (arayüz geri al düğmesiyle tur bitene kadar serbest bırakılır, kural motoru taahhüt anında doğrular → **v1: tur "Onayla" ile bitene kadar taslak serbest, ceza yok**).

### 6.6 Cezalar (+ puan, kötü)
- **İşlek taş atma:** masadaki bir diziye eklenebilecek taşı atmak +101 (açmamış oyuncuya da; takımlı modda takım arkadaşının dizileri yalnız bu ceza için hariç tutulur; eşin dizisine işlemek serbesttir). Bitişte atılan son taş hariç.
- **Okey atma:** +101 (bitiş taşı olarak atılması hariç).
- **Hatalı açma:** +101 (el başına en çok bir kez).
- **İşlenen:** başkasının dizisine işlenen tek taşta değer × 10; başkasının çiftine işlenen çiftte iki taşın toplam değeri × 10 (kendi dizi/çiftine cezasız).

### 6.7 Bitiş
- Oyuncu elindeki tüm taşları dizip **son taşı atınca** el biter (taş atmadan bitemez).
- **Okeyle bitme:** son atılan taş okeyse.
- **Elden bitme:** önceden açmadan, tek turda bütün eli **seri/perle** dizip bitirmek. **Çiftle** tek turda açıp bitirmek elden değil **çiftle bitiş** sayılır (Miraç, 2026-11-24).
- **Deste biterse:** son taş desteden çekilip oyuncu taşını attığı anda deste boşsa (zaman aşımı otomatik atışı dahil) sıra devredilmeden el otomatik olarak `DesteBitti` ile biter (oyuncu o atışla kendi elini bitiriyorsa `OyuncuBitti` önceliklidir). Puanlama: açmayanlar `202 + 101×n` (eldeki gerçek okey başına +101), seri/per açanlar kalan × 1, çift açanlar kalan × 2; el içi cezalar korunur; dağıtıcı sıradaki oyuncuya geçer.
- Dört oyuncu da çiftle açarsa el iptal, puan yok.

### 6.8 Puanlama (düşük iyi)
Kalan taş toplamı = eldeki taşların yüz değerleri; eldeki her okey 101 sayılır. Hiç açmamış oyuncunun elinde kalan her gerçek okey için açamama cezasına **+101** eklenir (`taban + 101×n`, tüm bitiş türlerinde; takımlı modda eş bitirdiyse eşin cezası önce silinerek 0 olur, ek yazılmaz). Çift açmış oyuncunun ıstakada kalan puanı her bitiş türünde (DesteBitti dahil) seri/per açanın **2 katıdır**.
| Bitiş türü | Biten | Perle/seriyle açmış | Çiftle açmış | Açmamış (+101×n gerçek okey) |
| --- | --- | --- | --- | --- |
| Deste bitti | — | kalan × 1 | kalan × 2 | 202 |
| Normal | −101 | kalan × 1 | kalan × 2 | 202 |
| Okeyle | −202 | kalan × 2 | kalan × 4 | 404 |
| Çiftle bitiş (normal taş) | −202 | kalan × 2 | kalan × 4 | 404 |
| Çiftle + okeyle | −404 | kalan × 4 | kalan × 8 | 404 |
| Elden (normal taş) | −202 | 404 | 404 | 404 |
| Elden + okeyle | −404 | 808 | 808 | 808 |
- Cezalar eldeki puana eklenir.
- **Oyun:** masa açılırken el sayısı seçilir (**varsayılan 5**; 3/5/7/9/11). Kazanan en düşük toplam. Beraberlikte son elin bitireni üstün.

### 6.9 Kapsam dışı varyantlar (v1)
Eşli 101, riziko (sahte okey gösterge), göstergeyle bitme, gösterge çifti, katlamalı baraj, 12-13-1 serisi. Sonra ayar olarak eklenebilir.

### 6.10 Okey arayüzü (oturunca)
- Kamera masaya iner (üstten eğik). Istaka iki sıra, sürükle-bırak; "Seri diz" / "Çift diz" otomatik sıralama düğmeleri.
- Orta deste, gösterge açık, her oyuncunun sağında son atığı.
- "Aç" taslağı: seçilen dizilerin değeri canlı gösterilir (≥101 yeşil).
- İşlek taş atmaya kalkınca uyarı ("Bu taş işlek, +101 ceza. Emin misin?").
- **Puan defteri (Miraç, 11-24):** masanın köşesinde 3D kareli/çizgili bir not defteri; üstünde **el yazısıyla** anlık güncellenen puan çizelgesi (kahvehanede kalemle tutulan defter gibi). İçerik: oyuncu adları sütun başlığı, her el için satır (el puanı), cezalar ayrı işaretli ("+101 işlek", "+101 okey attı", "202 açamadı"), alt satırda güncel toplam ve sıralama. Yeni yazılan satır kalemle yazılıyormuş gibi soldan sağa belirir. Ekranda 2D büyütülmüş görünüm (tıklayınca). Yazı tipi: el yazısı OFL font (ör. Caveat / Kalam benzeri, Türkçe karakter destekli), projeye gömülü, dış CDN yok.
- **Yancı (Miraç, 11-24):** masa başına **1 yancı yeri** (5. kişi). Yancı bir oyuncunun yanına oturur ve **o oyuncunun ıstakasını canlı izler** (taşları görür, dokunamaz). Masadaki oyuncu yancısını kabul/kaldırabilir. Yancı başka oyuncuların elini göremez. Sunucu yancıya yalnız izlediği oyuncunun elini yollar.
- Diğer izleyiciler (yancı olmayan, masaya yakın duranlar) yalnız açık bilgiyi görür (masadaki diziler, atılan taşlar, defter), elleri göremez.


