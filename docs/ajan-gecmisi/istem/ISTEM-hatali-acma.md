# İstem: hatalı açma turda bir kez + ceza bildirimi (Miraç, 11-25)

Terminal YOK. Kapsam: `okey-kural/src/oyun.rs`, `okey-kural/src/hata.rs`, `okey-kural/tests/v1_kurallar.rs`; istemci `client/src/okey-ui.js`, `client/src/okey-hud.js` (gerekirse yeni `client/src/okey-bildirim.js`). `okey-table3d.js`, `okey-tiles.js`, `main.js`, `server-rs/`'e DOKUNMA (başka ajan çalışıyor). Mevcut testler geçmeli.

## 1. Kural motoru
- `El`'e `bu_turda_hatali_acti: bool` (her sıra değişiminde/çekmede sıfırlanır; mevcut tur bayraklarının sıfırlandığı yerlerle aynı).
- `otomatik_ac`: hatalı açma yazıldığında bayrak true. Bayrak true iken aynı turda yeniden `OtomatikAc` (ve `Ac`) → yeni hata `KuralHatasi::HataliAcmaBuTurYapildi` (ceza YOK, durum değişmez).
- `OyuncuGorunumu`'na (gorunum.rs) `bu_turda_hatali_acti: bool` ekle ki istemci düğmeyi kilitleyebilsin (sunucu bu struct'ı olduğu gibi serileştiriyor; server-rs'te değişiklik gerekmemeli — gerekiyorsa raporda belirt, yapma).
- Test: hatalı açma → +101; aynı turda ikinci deneme → hata, ceza sayısı 1; sonraki turunda tekrar denenebilir.

## 2. İstemci
- "Aç" düğmesi `gorunum.bu_turda_hatali_acti` true iken pasif.
- **Ceza bildirimi:** yerel oyuncuya yeni bir ceza yazıldığında (gelen `okey_durum`'da `masa.cezalar` listesinde bu oyuncuya ait yeni kayıt; önceki durumla karşılaştır, el değişiminde sıfırla) ekranın üst-ortasında ~3 sn kısa bildirim: Türkçe tür + puan, ör. "Hatalı açma +101", "Okey attın +101", "İşlek taş attın +101", "Soldan alamadın +101", "Süre aşımı +202", "Soldan kullanılan +90", "İşlenen +80". Diğer oyunculara yazılan cezalar için daha küçük/sönük bildirim: "<ad>: Hatalı açma +101". Ses varsa kısa uyarı sesi (okey-sound.js'te mevcut bir ses; yoksa ekleme).
- Saf fonksiyon (önceki/yeni ceza listesi → yeni cezalar) için `tests-istemci-akis.mjs`'e test.

Rapor `RAPOR-hatali-acma.md` kısa. Commit atma.
