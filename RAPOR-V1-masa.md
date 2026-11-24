# Rapor: V1 Faz 1 — İkinci Okey Masası + Takımlı/Takımsız Seçimi

## Değiştirilen Dosyalar (dosya:satır)

### Sunucu (`server-rs/src/`)
- `server-rs/src/okey.rs:18-20, 41, 62, 75-76, 85-86, 95, 102-103, 115`: `OkeySession::takimli()` (`self.el.takimli()`); `DefterSnapshot` içine `takimli`, tüm Okey mesajlarına (`OkeyDurumOyuncuMsg`, `OkeyDurumIzleyiciMsg`, `OkeyHataMsg`, `OkeyBittiMsg`, `OkeyIptalMsg`) `masa`, durum ve bitiş mesajlarına `takimli` eklendi.
- `server-rs/src/protocol.rs:26-41, 74-94, 129, 191-243`: `ClientMsg::Sit { masa, seat }`, `ClientMsg::OkeyStart { masa, takimli }`, `ClientMsg::OkeySync { masa }`; `SeatRef { masa, koltuk }` ve `PlayerSnapshot.koltuk`; `parse_client_msg(raw, seat_count, table_count)` ile geriye uyumlu `masa` (varsayılan `0`), `takimli` (varsayılan `false`) ve `koltuk`/`seat` ayrıştırması.
- `server-rs/src/world.rs:27-140, 163-190, 336-367, 436-445, 490, 543-548, 616-691, 752-1295, 1351-1402, 1444-1810`:
  - `TABLE_DEFS` + `struct OkeyTable { id, x, z, seats, occupants, okey }` + `World.tables: Vec<OkeyTable>` (3. masa eklemek `TABLE_DEFS`'e tek satır).
  - `Player.seat: Option<(usize, usize)>`; çarpışma `resolve_boxes_and_clamp` tüm masaları + semaveri kapsar.
  - `handle_sit`, `handle_stand`, `handle_okey_start` (`Oyun::ayarlarla(&mut rng, OyunAyarlari { el_sayisi: VARSAYILAN_EL_SAYISI, takimli })`), `handle_okey_hamle` (`Oyun::hamle_uygula`), `start_next_okey_hand` (`Oyun::sonraki_el_baslat`), `handle_okey_sync`, `cancel_okey_if_participant` ve masa izleyicisi/oyuncusu izolasyonu (`is_table_audience`, `make_table_broadcast`).
  - Mevcut Rust testleri korundu; yeni testler eklendi: `iki_masada_es_zamanli_oyun_ve_izolasyon`, `masasiz_sit_ve_okey_start_geriye_uyumlu`, `takimli_bayragi_oturuma_ve_duruma_gecer`.
- `server-rs/src/main.rs:27-29, 659, 826-881`: `parse_client_msg` çağrısına `TABLE_COUNT`, yeni `ClientMsg` kollarına ve `next_hand_timer` (`(masa, session_id, el_no)`) bağlantısı. Discord / `KAHVEHANE_WEB_MODE` / IP sınırlayıcı koduna dokunulmadı.

### İstemci (`client/src/`) ve Test (`tests-okey.mjs`)
- `client/src/constants.js:7-41, 74-78`: `OKEY_TABLE_COORDS` → `OKEY_TABLES` (`OKEY_TABLE` ve `SEATS` masa 0 takma adı olarak korundu); `BOX_COLLIDERS` tüm masaları kapsar.
- `client/src/world.js:131-265, 438-446`: `OKEY_TABLES` döngüsüyle aynı geometri/malzemelerle ikinci masa, halı, dekor taşları ve 4 sandalye; `setOkeyDecorVisible(tableId, visible)` masa başına çalışır.
- `client/src/okey-tiles.js:83-122`: `seatLocalToWorld` ve `getSeatedCameraPose` opsiyonel `tableId = 0` parametresi aldı.
- `client/src/okey-table3d.js:101-102, 262-292, 1888`: `createOkeyTable3D` `table` ofsetiyle (grup + lamba) çalışır; isim plakasında takımlı modda `(A)`/`(B)` etiketi gösterilir.
- `client/src/okey-ui.js:5-22, 182-190, 405-2057`: Masa başına bağımsız `TableState`; lobi ve bitiş başlatma arayüzünde **Takımsız / Takımlı** seçimi (varsayılan Takımsız); `okey_start` mesajına `masa` + `takimli`; defterde takımlı modda `(A)`/`(B)` etiketi ve takım sırası `[0, 2, 1, 3]` (puanlar bireysel, ortak toplam yok); gelen tüm `okey_*` mesajları `masa` alanına göre yönlendirilir.
- `client/src/okey-hud.js:9-41, 68-73, 114-157`: Masa/takım başlık bilgisi, `tableId:version` önbellek anahtarı, oyun sonu kartında **Takımsız / Takımlı** seçimi + yeniden başlatma.
- `client/src/main.js:3, 46-66, 92-104, 145-210, 299-330, 393-481, 551-585, 684-900`: `OKEY_TABLES` için `tables3d` dizisi, `extractSeatInfo` (`koltuk` / geriye uyumlu `seat`), tüm masalarda en yakın boş koltuğa oturma (`sit` mesajında `masa`), masa bazlı izleme ve oturma kamerası.
- `client/src/net.js`: Mesajları doğrudan ilettiği için değişiklik gerekmedi.
- `tests-okey.mjs:70-71, 166-292`: Mevcut masa 0 senaryosu korundu; Faz 2 eklendi (8 istemci + 1 izleyici, masa 0 takımsız + masa 1 takımlı eşzamanlı oyun, çapraz başlatma reddi, hamle/iptal izolasyonu).

## Protokol Değişiklikleri

| Mesaj | Eski | Yeni | Geriye Uyum |
|---|---|---|---|
| `sit` (C→S) | `{ t: "sit", seat }` | `{ t: "sit", masa, seat }` (`koltuk` da kabul edilir) | `masa` yoksa `0` |
| `okey_start` (C→S) | `{ t: "okey_start" }` | `{ t: "okey_start", masa, takimli }` | `masa` yoksa `0`, `takimli` yoksa `false` |
| `okey_sync` (C→S) | `{ t: "okey_sync" }` | `{ t: "okey_sync", masa? }` | `masa` yoksa oturulan masa veya tüm aktif masalar (izleyici) |
| `state.players[]` (S→C) | `seat: number \| null` | `seat: number \| null`, `koltuk?: { masa, koltuk }` | `seat` alanı korundu |
| `okey_durum` (S→C) | `{ t, rol, gorunum, defter }` | `{ t, masa, takimli, rol, gorunum, defter }` (`defter.takimli` dahil) | İstemci `masa` yoksa `0` varsayar |
| `okey_hata` (S→C) | `{ t, mesaj }` | `{ t, masa, mesaj }` | — |
| `okey_bitti` (S→C) | `{ t, kazanan, kazanan_adi, siralama, toplamlar, oyuncu_adlari, defter }` | + `masa`, `takimli` | — |
| `okey_iptal` (S→C) | `{ t, neden }` | `{ t, masa, neden }` | — |

## İkinci Masa Koordinatı
- **Masa 0**: `(x: 0.0, z: -2.0)` — çarpışma kutusu `halfW: 1.5, halfD: 1.5`.
- **Masa 1**: `(x: -8.0, z: -2.0)` — çarpışma kutusu `halfW: 1.5, halfD: 1.5` (`server-rs/src/world.rs` ve `client/src/constants.js` eşleşir).
- Çakışma kontrolü: Masa 0 merkezine `8.0` birim (kalkış noktaları arası `2.2` birim), semaver tezgâhına (`-8.5, -9.5`) Z ekseninde `5.25` birim, sol duvar sınırına (`-14.0`) kalkış noktasından `3.1` birim, en yakın yan masa (`-6.5, 6.5`) ve ağaca (`-11.5, 4.0`) `> 6.8` birim mesafe.

## Varsayımlar
- `okey_kural::Oyun::ayarlarla(&mut rng, OyunAyarlari { el_sayisi, takimli })` yöntemi mevcut `Oyun::yeni` ile aynı biçimde ilk eli (`aktif_el: Some(ilk_el)`) `takimli` ayarıyla kurar ve `Oyun::sonraki_el_baslat(&mut rng)` sonraki ellerde `takimli` ayarını korur.
- `Oyun::hamle_uygula` el bittiğinde `aktif_el`'i düşürüp puanı kaydettiği için, sunucu 3 saniyelik ara ve oyun sonu görünümünü koruyabilmek adına `OkeySession.el` kopyasını senkron tutar; el bitiş hamlesinde deterministik `session.el.uygula(seat, hamle)` ile bitmiş el görüntüsü üretilir.
- İzleyici kuralı masa başına uygulandı: bir masadaki Okey mesajları yalnız o masanın oyuncularına ve herhangi bir masada oturmayan (ayaktaki) izleyicilere gönderilir; diğer masada oturan oyuncular almaz.
- Terminal kullanılmadığı için `cargo test` ve `tests-okey.mjs` orkestratör tarafından çalıştırılacaktır.
