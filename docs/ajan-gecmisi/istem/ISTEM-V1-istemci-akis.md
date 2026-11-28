# İstem: V1 Faz 2 istemci akışı (B2) — otomatik açma, pas, çift işleme, geri sayım, el sonu kartı

Terminal YOK. Kapsam YALNIZ `client/src/okey-ui.js`, `client/src/okey-hud.js`, `client/src/okey-table3d.js`, `client/src/okey-tiles.js`, `client/src/okey-sound.js` (gerekirse yeni `client/src/okey-*.js`). `server-rs/`, `okey-kural/`, `client/src/world.js`, `constants.js`, `main.js`'e DOKUNMA (başka ajanlar çalışıyor; main.js'e zorunlu tek satırlık bağlama gerekirse raporda belirt, yapma). Oyun felsefesi: **el tutma yok** — "Okey: X" yazısı, işlenebilir vurgu, işlek uyarısı, "emin misin?" onayı EKLEME.

Sunucuya giden hamle mesajı bugünkü gibi `{ t:"okey", hamle: <Hamle JSON> }` (serde dış etiketli enum). Yeni hamleler:
- `"SoldanAlma"` (string) — yalnız deste 0 ve çekme aşamasında: "Pas / Alma" düğmesi (deste boşken desteden çekme denemesi zaten `DesteBos` hatası döner).
- `{ "OtomatikAc": { "bloklar": [[tasId,...], ...] } }` — ıstaka 2x15 yuvada **boş yuvayla ayrılan ardışık taş grupları** = bloklar (satır sonu da ayırıcı). "Grup yap" ve grup seçme akışını KALDIR; tek "Aç" düğmesi tüm blokları gönderir. Hatalı açma sunucuda +101 olur, taşlar elde kalır (istemci ekstra uyarı vermez; gelen ceza olayı defterde görünür).
- `{ "CiftIsle": { "hedef_oyuncu": koltuk, "taslar": [id1, id2] } }` — açmış oyuncu, ıstakadan bir taşı çiftle açmış bir oyuncunun masadaki çift alanına sürükleyip bırakınca ve ikinci taşı da aynı yere bırakınca (ya da iki taşı birlikte seçip bırakınca; en basit sağlam etkileşimi seç) gönderilir.

Sunucudan gelecek yeni alanlar/mesajlar (sunucu ajanı yazıyor; sözleşme):
- `okey_durum`: `sira_bitis_ms` (epoch ms | null), `sunucu_ms`, `dusmus: [bool;4]`, `hazir: [bool;4] | null`.
- `okey_el_sonu`: `{ masa, bitis, el_puanlari[4], cezalar[], toplamlar[4], oyuncu_adlari[4], hazir[4], oyun_bitti }`.
- `okey_bozuldu`: `{ masa, neden: "sure_asimi"|"baglanti", oyuncu_adi, defter }`.
- Gönderilecek: `{ t:"okey_hazir", masa }`.
Mesajlar `masa` alanına göre mevcut masa yönlendirmesiyle (TableState) işlenir.

## İşler
1. **Geri sayım:** sıradaki oyuncu için HUD'da kalan saniye (`sira_bitis_ms - (sunucu_ms + yerel geçen süre)`, saat farkını `sunucu_ms` ile düzelt). Son 10 sn belirgin; kendi sıranda hafif tık sesi (okey-sound.js, varsa mevcut sesler).
2. **Düşmüş koltuk:** isim plakasında "bağlantı koptu" durumu.
3. **El sonu kartı:** `okey_el_sonu` gelince ortada özet kartı: bitiş türü (Türkçe), el puanları, el içi cezalar (tür Türkçe: SoldanKullanilan "soldan kullanılan", Islenen "işlenen", HataliAcma "hatalı açma", SureAsimi "süre aşımı", mevcutlar), toplamlar, **Hazırım** düğmesi (yalnız oturanlarda; basınca `okey_hazir`, kendi hazırsa pasif), kimin hazır olduğu. Takımlı oyunda (A)/(B) etiketi mevcut defterdeki gibi. `oyun_bitti` ise mevcut oyun sonu kartı akışı.
4. **Oyun bozuldu:** `okey_bozuldu` gelince kısa bildirim ("<ad> süreyi iki kez doldurdu, oyun bozuldu" / "<ad> bağlantısı koptu, oyun bozuldu") + defter özeti; sonra normal (kalkma sunucudan gelir).
5. Yeni ceza türleri defter etiketlerinde Türkçe görünsün.

Test: `client/` içinde saf fonksiyon (blok çıkarma: ıstaka yuvaları → bloklar; saat farkı hesabı) için küçük node testi `tests-istemci-akis.mjs` (depo kökü), `node tests-istemci-akis.mjs` ile koşacak şekilde.

Rapor `RAPOR-V1-istemci-akis.md`: kısa, dosya:satır, etkileşim kararları. Commit atma.
