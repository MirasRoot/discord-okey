# Rapor: V1 Faz 2 İstemci Akışı (B2)

## Değişen / Eklenen Dosyalar

- `client/src/okey-flow.js:1-190` (yeni, DOM/Three.js bağımsız saf modül)
  - `extractRackBlocks` (`:11-38`): 2×15 ıstakada boş yuva ve satır sonu ile ayrılan ardışık blokları çıkarır (`TasId(0)` güvenli).
  - `createClockAnchor`, `computeClockOffsetMs`, `computeRemainingMs`, `computeRemainingSeconds` (`:46-95`): `sira_bitis_ms - (sunucu_ms + yerel geçen süre)` hesabı (monotonic geçen süre, 0 kırpma).
  - `penaltyTypeLabel` / `penaltyLabel` (`:105-132`): `SoldanKullanilan` (`"soldan kullanılan"`), `Islenen` (`"işlenen"`), `HataliAcma` (`"hatalı açma"`), `SureAsimi` (`"süre aşımı"`) ve mevcut ceza türleri.
  - `bitisTypeLabel` / `bitisSummaryText` (`:134-179`) ve `brokenGameMessage` (`:181-190`).
- `client/src/okey-ui.js`
  - `TableState` yeni alanları (`:338-365`): `roundEndInfo`, `siraBitisMs`, `clockAnchor`, `dusmus`, `pendingCiftMeld`; `draftGroups` kaldırıldı.
  - `openBrokenSummaryModal` & `modalKind` (`:713-844`): `okey_bozuldu` sonrası defter özetini gösterir; sunucudan kalkma (`syncTables`) gelince yalnızca `'confirm'` modalı kapatılır, bozuldu özeti okunabilir kalır.
  - `attemptCiftMeldDrop` / `attemptCiftMeldClick` (`:867-932`): `{ CiftIsle: { hedef_oyuncu, taslar: [id1, id2] } }`.
  - `handleOpenMelds` (`:1008-1018`): `{ OtomatikAc: { bloklar } }` doğrudan gönderilir; istemci doğrulaması / taslak grubu / ek onay yok.
  - Defter sütun başlıklarında `dusmus` için `(bağlantı koptu)` (`:1054,1120-1124`) ve yeni Türkçe ceza etiketleri (`penaltyLabel`).
  - `computeViewModel` (`:1352-1580`): `canPassEmptyDeck`, `pendingCiftMeld`, `turnTimer`, `roundEnd`, `seats[].dusmus/disconnected`; `okeyText` ve taslak metre alanları kaldırıldı.
  - Yeni niyetler (`:1678-1765`): `ciftMeldDrop`, `ciftMeldClick`, `cancelCiftMeld`, `passEmptyDeck` (`"SoldanAlma"`), `readyNextHand` (`{ t: "okey_hazir", masa }`); `returnLeft` doğrudan `SoldanGeriBirak` gönderir.
  - `handleOkeyDurum` (`:1914-2003`): `sira_bitis_ms`, `sunucu_ms`, `dusmus`, `hazir` işler (el arası yeniden bağlanmada son el kaydından ara kartı kurar).
  - `handleOkeyElSonu` (`:2005-2032`) ve `handleOkeyBozuldu` (`:2034-2054`) eklendi ve dış API'ye açıldı (`:2145-2168`).
- `client/src/okey-hud.js`
  - Enjekte edilen kapsamlı stiller (`:6-203`, `textContent` ile; `innerHTML` yok).
  - Üst çubuk (`:311-373`): `"Okey: X"` yazısı kaldırıldı (`:338`), geri sayım rozeti (`.okey-timer-pill`, son 10 sn `.urgent`, kendi sıranda saniyede bir `'tick'` sesi `:238-281`).
  - El sonu ara kartı (`:426-533`): Türkçe bitiş türü, el puanları, el içi cezalar, toplamlar, takımlı `(A)/(B)`, kimin hazır olduğu ve yalnız oturanlarda `"Hazırım"` düğmesi (kendi hazırsa pasif); `oyun_bitti` ise mevcut `vm.gameOver` kartı çalışır (`:376-425`).
  - Alt çubuk (`:538-642`): `"Grup yap"`, taslak çekmecesi ve canlı metre kaldırıldı; tek `"Aç"` düğmesi, deste 0 + çekmede `"Pas / Alma"` düğmesi (`:564-568`), çift işleme 1. taş bekleme etiketi + `İptal` (`:599-607`).
- `client/src/okey-table3d.js`
  - `drawSeatNameplate` (`:95-162`) ve `nameSig` (`:1985`): `seat.dusmus` iken kırmızı tonlu plaka ve `"bağlantı koptu"` metni.
  - İşlenebilir vurgu (`meldTrayAcceptMat`) kaldırıldı (`:366,628,1524-1527`): masadaki diziler beklemede nötr kalır, yalnızca sürükleme üstüne gelince bırakma hedefi vurgulanır.
  - Çift işleme etkileşimi (`:849-872,938-941,992-1042,1499-1630,1813-1825`): çiftle açmış oyuncunun çift dizileri ve tamamını saran görünmez `ciftArea` isabet kutusu bırakma/tıklama hedefi olarak eklendi; 1. taş bırakılınca ıstakada kalkar ve `'ÇİFT'` rozeti alır.
  - Boş destede (`desteSayisi === 0`) sürükleme hayaleti başlatılmaz (`:744`).
- `client/src/okey-tiles.js:524-564`
  - `updateTileVisual`: taslak `G1..G6` kaldırıldı; çift işleme 1. taşı için `isCiftPending` (`ÇİFT` rozeti + turkuaz çerçeve) eklendi.
- `client/src/okey-sound.js:139-172`
  - Geri sayım son 10 sn için hafif `'tick'` sesi eklendi (`:163-165`).
- `tests-istemci-akis.mjs:1-196`
  - `node tests-istemci-akis.mjs` ile koşan saf birim testleri (blok çıkarma, saat farkı/geri sayım, Türkçe ceza/bitiş/bozuldu etiketleri). Terminal kısıtı nedeniyle yerel çalıştırılmadı; statik olarak doğrulandı.

## Etkileşim Kararları

- **Otomatik açma (`OtomatikAc`):** Istakada boş yuvayla veya satır sonuyla ayrılan tüm ardışık gruplar tek `"Aç"` düğmesiyle sunucuya gider. İstemci ön kontrol, puan sayacı veya onay penceresi göstermez.
- **Çift işleme (`CiftIsle`):** İki akış birlikte desteklenir: (1) 1. taşı çift alanına sürükle-bırak → taş ıstakada `'ÇİFT'` rozetiyle kalkar ve HUD'da kısa durum görünür → 2. taşı aynı alana sürükle-bırakınca `CiftIsle` gider (Esc / sağ tık / İptal / aynı taşa tıklama iptal eder); (2) 2 taşı seçip birini çift alanına sürükle-bırak veya çift alanına tıkla → tek adımda `CiftIsle` gider.
- **El tutma yok:** Üst çubuktaki `"Okey: X"` kaldırıldı; açılmış dizilerdeki yeşil "işlenebilir" parlama kaldırıldı; hiçbir oyun içi hamleye `"emin misin?"` onayı eklenmedi.

## `client/src/main.js` İçin Gerekli Bağlama (Dokunulmadı)

`client/src/main.js` kapsam dışı olduğundan değiştirilmedi. Sunucudan gelen iki yeni mesajı yönlendirmek için `client/src/main.js:501` (`okey_iptal` bloğunun hemen arkasına) şu iki satır eklenmelidir:

```js
  if (msg.t === 'okey_el_sonu') { okeyUI.handleOkeyElSonu(msg); return; }
  if (msg.t === 'okey_bozuldu') { okeyUI.handleOkeyBozuldu(msg); return; }
```
