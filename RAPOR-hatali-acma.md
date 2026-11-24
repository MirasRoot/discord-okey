# Rapor: Hatalı Açma Turda Bir Kez + Ceza Bildirimi

## 1. Kural Motoru (`okey-kural`)
- `okey-kural/src/hata.rs`: `KuralHatasi::HataliAcmaBuTurYapildi` varyantı ve `Display` metni eklendi.
- `okey-kural/src/oyun.rs`:
  - `El`'e `#[serde(default)] bu_turda_hatali_acti: bool` alanı ve `bu_turda_hatali_acti(&self) -> bool` erişimcisi eklendi.
  - Başlangıçta (`yeni_ayarli`, `kurulumdan_ayarli`) `false` atanır; mevcut tur bayraklarıyla aynı noktalarda (`desteden_cek`, `soldan_al`, `soldan_geri_birak_ic`, `at`) sıfırlanır.
  - `otomatik_ac`: hatalı açma (`HataliAcma` +101) yazıldığında `bu_turda_hatali_acti = true` yapılır. Bayrak `true` iken aynı turda tekrar `OtomatikAc` veya `Ac` çağrılırsa durum değişmeden ve ceza yazılmadan `Err(KuralHatasi::HataliAcmaBuTurYapildi)` döner.
- `okey-kural/src/gorunum.rs`: `OyuncuGorunumu`'na `pub bu_turda_hatali_acti: bool` eklendi (`el.sira() == oyuncu && el.bu_turda_hatali_acti()`).
- `okey-kural/tests/v1_kurallar.rs`:
  - `test_v1_06_otomatik_acma_ve_hatali_acma` yeni kurala göre güncellendi (`Hamle::Ac` yetersiz açılış kontrolü hatalı açma öncesinde, ardından aynı turda `HataliAcmaBuTurYapildi` doğrulaması).
  - `test_v1_06_hatali_acma_turda_bir_kez_ve_sonraki_turda_tekrar` eklendi (ilk hatalı açma +101, aynı turda 2. `OtomatikAc`/`Ac` reddi ve ceza sayısının 1 kalması, sonraki turda tekrar denenip hem açabilme hem yeniden hatalı açma).
- `server-rs/`: Değişiklik gerekmedi — sunucu `gorunum(&session.el, seat)` sonucunu doğrudan serileştiriyor ve `KuralHatasi`'nı `to_string()` ile metne çeviriyor.

## 2. İstemci
- `client/src/okey-bildirim.js` (yeni): DOM bağımsız saf yardımcılar eklendi — `diffPenalties(prevCezalar, nextCezalar)`, `penaltyNoticeTypeLabel(tur, isMine)`, `formatPenaltyNotice(ceza, { isMine, playerName })`.
- `client/src/okey-ui.js`:
  - `handleOpenMelds` içinde `gorunum.bu_turda_hatali_acti` kilidi ve ViewModel'de `failedOpenThisTurn` alanı eklendi.
  - Masa başına `lastPenalties` / `penaltyHandKey` takibi eklendi; `okey_durum`'da `masa.cezalar` önceki listeyle karşılaştırılır, el değişiminde sıfırlanır, ilk bağlantıda/yeniden yüklemede geçmiş cezalar tekrar gösterilmez.
  - Odaklanılan masadaki yeni cezalar için `hud.showPenaltyNotice` çağrılır; yerel oyuncuya ceza yazıldığında `okey-sound.js`'teki mevcut `'tick'` sesi çalınır.
- `client/src/okey-hud.js`:
  - "Aç" düğmesi `vm.failedOpenThisTurn` true iken pasif yapılır.
  - `#okey-hud` yeniden çizimlerinden etkilenmeyen üst-orta ceza bildirim akışı (`#okey-penalty-feed`, ~3 sn, `textContent` ile) eklendi; yerel oyuncu için belirgin, diğer oyuncular için daha küçük/sönük biçim (`<ad>: ...`).
- `tests-istemci-akis.mjs`: `diffPenalties`, `formatPenaltyNotice` ve `penaltyNoticeTypeLabel` için birim testleri eklendi.

## 3. Notlar
- İstem doğrultusunda terminal / test komutu çalıştırılmadı; tüm değişiklikler statik inceleme ile doğrulandı.
- `okey-table3d.js`, `okey-tiles.js`, `main.js`, `server-rs/` dosyalarına dokunulmadı; commit atılmadı.
