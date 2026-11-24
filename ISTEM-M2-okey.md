# Görev: 101 okeyi oynanabilir hâle getir (kural motoru + sunucu + masa arayüzü)

**run_command / terminal HİÇ kullanma.** Yalnız dosya yaz. Derleme ve test YOK; Miraç yerelde deneyecek, bu yüzden kodu ilk seferde derlenecek kadar dikkatli yaz (Rust tipleri/ödünç alma, JS importları). Dal: `wip-m1-fix1` (yarım kalmış önceki düzeltmeler bu dalda; `ISTEM-M1-fix1.md`'yi oku ve yarım kalanları tamamla).

Kurallar: `docs/KURALLAR-101.md` (tek kaynak). Miraç'ın iki kararı (koda işle):
- Soldan alınan taş kullanılamazsa `SoldanGeriBirak`: taş geri konur, oyuncu desteden çeker, **+101 ceza** (`CezaTuru::SoldanAlamadi` gibi, defterde "+101 soldan alamadı").
- Hiç açmamış oyuncu tek turda **çiftle** açıp bitirirse bitiş türü **Çiftle** (veya Çiftle+Okeyle) olur, Elden değil. Elden yalnız seri/per ile.

## 1. Sunucu (`server-rs/`)
- `Cargo.toml`'a `okey-kural = { path = "../okey-kural" }` ekle.
- Masadaki 4 sandalye dolunca sandalye 0'daki oyuncu `{"t":"okey_start"}` gönderebilir → `okey_kural::Oyun` (5 el) + ilk `El` başlar. Dağıtıcı rastgele.
- Yeni istemci mesajı `{"t":"okey","hamle":{...}}` → serde ile `Hamle`'ye çevir, `El::uygula(seat, hamle)`. Hata olursa yalnız o oyuncuya `{"t":"okey_hata","mesaj":"..."}`.
- Her başarılı hamleden sonra masadaki her oyuncuya kendi `gorunum` → `{"t":"okey_durum","gorunum":...,"defter":...}`; masada olmayanlara (yakındaki izleyicilere, tüm oyunculara yeterli) `izleyici_gorunumu`. Defter = `Oyun` el geçmişi + toplamlar + cezalar.
- El bitince puanla, deftere işle, 3 sn sonra yeni el (dağıtıcı kurala göre); 5 el bitince kazanan yayınlanır `{"t":"okey_bitti",...}`.
- Oyun sürerken bir oyuncu kalkarsa/kopar: oyun iptal, herkese bildir (bot yok, v1).
- Docker build komutu README'de; `server-rs` docker içinde `../okey-kural`'ı görmeli: README'deki derleme komutunu depo kökünü bağlayacak şekilde güncelle (`-v "${PWD}:/app" -w /app/server-rs`, kökten çalıştırılır).

## 2. İstemci (`client/src/`), yeni `okey-ui.js` (+ gerekirse `okey-ui.css` index.html'e gömülü stil)
- Oturunca açılan mevcut okey paneli yerine **2D HTML okey masası arayüzü** (ekranın alt yarısı, yarı saydam ahşap/yeşil çuha): 4 kişi oturunca sandalye 0'daki oyuncuda "Oyunu başlat" düğmesi.
- **Istaka:** iki sıra, kendi taşların; taş = renkli sayılı kart (sarı/mavi/siyah/kırmızı; okey taşı işaretli ★, sahte okey ♣ simgesi). Sürükle-bırak ile sıralama (yalnız istemci tarafı sıra). "Seri diz" / "Çift diz" otomatik sıralama düğmeleri.
- Ortada: deste (sayısıyla, tıkla = `DestedenCek`), gösterge taşı, soldaki oyuncunun son atığı (tıkla = `SoldanAl`), "Geri bırak" düğmesi (gerektiğinde).
- **Açma:** taşları seçip "Grup yap" ile gruplar oluştur, canlı toplam değer (≥101 yeşil) veya çift sayısı (≥5); "Aç" = `Ac`. Açtıktan sonra: seçili taşları masadaki bir diziye sürükle = `Isle`, "Yeni dizi" = `YeniDizi`.
- **At:** taşı orta "at" alanına sürükle veya çift tıkla = `At`. İşlek taş / okey atmadan önce onay penceresi ("+101 ceza, emin misin?").
- Masadaki açılmış diziler her oyuncunun önünde; diğer oyuncuların taş sayısı ve adı; sıra kimdeyse vurgulu; sıra sende değilse etkileşim kapalı.
- **El yazısı puan defteri** (sağ üst köşe, kareli kâğıt görünümü): CSS `font-family: "Segoe Print", "Bradley Hand", "Comic Sans MS", cursive` (dış font yok). Sütunlar oyuncu adları, satırlar eller, cezalar küçük kırmızı not ("+101 işlek"), en altta toplam. Yeni satır soldan sağa beliren animasyon.
- Hatalar küçük toast. Bütün kullanıcı metni `textContent` ile (innerHTML'e kullanıcı verisi yok).
- Masadan kalkınca (Esc) arayüz kapanır; masada olmayan ama yakında duran oyuncu E ile "İzle" yaparak izleyici görünümünü açabilir (elleri görmeden).

## 3. Bitiş
- `okey-kural` testleri mevcut + yeni kararlar için birer test (derlenmesi yeterli, koşulmayacak).
- `README.md`: nasıl başlatılır (Docker build/run kökten, `npx vite --config client/vite.config.js`), 4 sekmeyle nasıl denenir.
- Rapor dosyası `RAPOR-M2-NEON.md`: ne yaptın, emin olmadığın noktalar, Miraç'ın deneme adımları. **Raporu en son değil, kod bitince hemen yaz.**
