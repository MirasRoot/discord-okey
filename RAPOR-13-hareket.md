# Rapor: #13 Hareket Gecikmesi

## Yapılan Değişiklikler

1. **~25 Hz konum bildirimi ve sunucu yayını**
   - `server-rs/src/world.rs`: `TICK_MS` `67` ms (~15 Hz) → `40` ms (25 Hz) yapıldı. `MAX_MSG_PER_SEC` (`30`) korundu; 25 Hz hareket üstüne ikram/yumruk/okey/ping için en az 5 mesaj/sn pay bırakıldı.
   - `server-rs/src/main.rs`: 25 Hz yayın döngüsünde IP/katılımcı temizlik kilitleri her 25 tick'te (~1 sn) çalışacak şekilde seyrekleştirildi.
   - `client/src/main.js`: `move` gönderim aralığı `MOVE_SEND_INTERVAL_MS = 41` ms (~24–25 Hz, 30/sn sınırını aşmaz) yapıldı; konum/yön/animasyon değişmediğinde tekrarlı boş `move` paketleri gönderilmez (`net.js` canlı tutma mekanizması korunur).

2. **Uzak oyuncular için zaman damgalı anlık görüntü tamponu**
   - `client/src/interp.js` (yeni): `createRemoteInterp` ve `lerpAngle` eklendi.
     - ~100 ms geriden (`DEFAULT_INTERP_DELAY_MS = 100`) konum + en kısa açı yönü doğrusal ara değerlenir.
     - Tampon boşalırsa son geçerli yürüyüş hızına göre en fazla `150` ms (`DEFAULT_MAX_EXTRAP_MS = 150`, hız tavanı `7.5`, harita sınırı `MAP_LIMIT`) ekstrapolasyon yapılıp durulur (`idle` / `speed = 0`); oturan veya durmuş oyuncular ekstrapole edilmez.
     - Büyük sıçramalarda (`> 6.0` birim) doğrudan snap edilir.
   - `client/src/main.js`: Eski üstel yumuşatma (`remoteAlpha`) kaldırıldı. Yerel oyuncu tamponu kullanmaz. Sekme gizlenip geri geldiğinde (`visibilitychange`) veya kare döngüsü duraklayıp döndüğünde (`rawDtMs > 300` ms) uzak oyuncu tamponları temizlenip en güncel konuma snap edilir.

3. **Kendi eylemlerinin anında yerel animasyonu**
   - **Yumruk:** `KeyF` anında `me.avatar.triggerPunch()` çalışır; sunucudan `punched` döndüğünde yakın yerel yumruk varsa (`<= 1500` ms) tekrar tetiklenmez. Uzak hedef yumruk yiyince itme konumu ara değerleme tamponuna eklenir.
   - **Çay ikramı:** `createIkram` `send` kancasında `cay` gönderildiği anda `teaFlights.spawn(...)` yerel olarak başlatılır ve kısa süreli bekleyen kayıt tutulur (`LOCAL_TEA_DEDUP_MS = 2500` ms). Sunucudan kendi `tea`/`ikram` onayı gelince eşleşen kayıt tüketilerek ikinci bardak uçuşu engellenir (bildirim toast'u tek kez gösterilir).

4. **Ayarlar panelinde Ping (ms) göstergesi ve hafif ping/pong protokolü**
   - `server-rs/src/protocol.rs`: `ClientMsg::Ping { id: u32 }` ve `PongMsg { t: "pong", id: u32 }` eklendi; `id` alanı negatif olmayan 32-bit tam sayı ile sınırlandı (geçersiz tür/aralık reddedilir).
   - `server-rs/src/main.rs`: `ClientMsg::Ping` yalnız `join` sonrası kabul edilir, `World` kilidi almadan anında yanıtlar ve bağlantı başına `CLIENT_PING_MIN_INTERVAL = 500` ms + genel `MAX_MSG_PER_SEC = 30` ile sınırlanır.
   - `client/src/main.js` + `client/src/settings.js`: Panel kapalıyken 5 sn'de bir, açıkken 2 sn'de bir (ve panel açılışında anında) `ping` ölçülür; `settings.js` içinde yalnız `textContent` kullanılarak (`innerHTML` yok) `Bağlantı gecikmesi (Ping)` satırında `XX ms` / `—` olarak gösterilir.

## Eklenen Rust Testleri
- `server-rs/src/world.rs`: `tick_ve_mesaj_siniri_tutarli` (`TICK_MS == 40`, 25 Hz ve `MAX_MSG_PER_SEC` pay kontrolü).
- `server-rs/src/protocol.rs`: `ping_mesaji_ayristirilir_ve_sinirlanir` (geçerli/eksik/sınır `id`, negatif/ondalık/taşma/tür reddi, `PongMsg` serileştirme).
- `server-rs/src/main.rs`:
  - `ws_ping_pong_hiz_siniri_ve_join_sarti` (`join` öncesi red, `pong` kimlik eşleşmesi, `CLIENT_PING_MIN_INTERVAL` kısıtı).
  - `ws_25hz_move_ve_eylem_mesajlari_limiti_asmaz` (25 `move` + eylem/ping `MAX_MSG_PER_SEC = 30` içinde geçer, sınır aşımında ek paket düşer).

## Doğrulama Notu
- Kısıt gereği terminal/komut çalıştırılmadı ve commit atılmadı; değişiklikler sonrası `cargo test` (sunucu) ve istemci derlemesi/çoklu sekme hareket testi dışarıdan çalıştırılmalıdır.
