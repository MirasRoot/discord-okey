# Görev: okey-kural review düzeltmeleri

**run_command / terminal HİÇ kullanma.** Yalnız `okey-kural/` altındaki dosyaları düzenle. Testleri orkestratör koşacak; ilk seferde derlenecek kadar dikkatli yaz.

1. **Soldan alınan taşı geri bırakma (orta):** Şu an soldan alınan taş kullanılamazsa her `At` reddediliyor ve el kilitleniyor. Yeni hamle ekle: `Hamle::SoldanGeriBirak`. Yalnız: sırası olan oyuncu, bu tur `SoldanAl` yapmış ve o taşı henüz hiçbir diziye koymamış, bu turda başka açma/işleme yapmamışsa geçerli. Etki: taş soldaki oyuncunun son atığı olarak geri konur, oyuncu "henüz çekmemiş" duruma döner ve **yalnız `DestedenCek`** yapabilir (aynı taşı yeniden soldan alamaz). Ceza yok. Deste boşsa geri bırakma `DesteBitti` bitişine yol açan `DestedenCek` ile aynı akışa girer. Uygun `Olay` varyantı ekle. Ayrıca `El::soldan_alinan_kullanildi_mi(oyuncu) -> bool` veya benzeri sorgu ekle (istemci "Geri bırak" düğmesini göstermek için).
2. **`Oyun::biten_el_kaydet` (düşük):** aynı eli iki kez kaydetmeyi engelle (el kimliği/sırası ile) ve `pub(crate)` yapmak yerine hata döndür.
3. **`Oyun::yeni` el sayısı (düşük):** yalnız 3/5/7/9/11 kabul et, diğerleri hata.
4. **Testler** (`tests/kurallar.rs`'e ekle):
   - Açmamış oyuncu soldan kullanamayacağı bir taş alır → `At` reddedilir → `SoldanGeriBirak` kabul → `SoldanAl` tekrar reddedilir → `DestedenCek` kabul → `At` kabul. Taş korunumu kontrolü.
   - İşlek tespiti: masada `10-11-[okey]` seri varken 13 atmak işlek (+101) sayılır; masada okeyli üç renkli per varken dördüncü renk atmak işlek sayılır.
   - `biten_el_kaydet` aynı elle iki kez → hata; `Oyun::yeni` el sayısı 4 → hata, 5 → kabul.

Mevcut 16 test yeşil kalmalı. Bitince kısa rapor.
