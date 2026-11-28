# Rapor: V1 Faz 2 Sunucu Akışı (B1)

Terminal erişimi kısıtı gereği derleme/test komutları çalıştırılmadı; tüm değişiklikler `server-rs/src/` ve `tests-okey.mjs` kapsamı içinde statik olarak doğrulandı.

## Değişen Dosyalar (`dosya:satır`)
- `server-rs/src/protocol.rs:38-40`, `server-rs/src/protocol.rs:222-228`, `server-rs/src/protocol.rs:317-332` — `ClientMsg::OkeyHazir { masa: Option<usize> }` eklendi (`masa` isteğe bağlı, aralık doğrulamalı); `ZamanAsimi` reddi korundu; `okey_hazir` ayrıştırma birim testi eklendi.
- `server-rs/src/okey.rs:8-50`, `server-rs/src/okey.rs:52-65` — `OkeyTiming` (varsayılan 45 sn / +5 sn / +10 sn / 15 sn / 30 sn ve yalnız testte kısalan `KAHVEHANE_TEST_SURE_MS`), `current_unix_ms`, `instant_to_epoch_ms` eklendi.
- `server-rs/src/okey.rs:68-136` — `OkeySession`'a `hazir`, `sira_bitis`, `ardisik_zaman_asimi`, `dusmus`, `kopma_zamani` alanları ile `hazir_durumu` ve `sira_bitis_ms` yardımcıları eklendi.
- `server-rs/src/okey.rs:153-201` — `OkeyDurumOyuncuMsg` / `OkeyDurumIzleyiciMsg` ek alanları, `OkeyElSonuMsg` ve `OkeyBozulduMsg` tanımlandı.
- `server-rs/src/world.rs:172-206`, `server-rs/src/world.rs:236-261` — `World::with_timing`, `is_active_okey_participant`, `oldest_away_id` (aktif okey dışı away önceliği) eklendi.
- `server-rs/src/world.rs:357-385`, `server-rs/src/world.rs:762-805` — Bağlantı kopma/dönüş akışı: aktif okey oyuncusunda `kopma_zamani` takibi, dönüşte `dusmus=false` yayını ve el arasındaysa `okey_el_sonu` senkronu; `expire_disconnected` aktif okey oyuncularını 120 sn yerine `tick_okey` 15+30 kuralına bırakır (masada olmayan oyuncu 120 sn korunur).
- `server-rs/src/world.rs:854-1377` — `handle_okey_start` (ilk 45 sn), `handle_okey_hamle` (manuel hamlede ardışık zaman aşımı sıfırlama, +5/+10 uzatma, el bitiminde `okey_el_sonu`, 3 sn otomatik zamanlayıcı kaldırıldı), `handle_okey_hazir` (hazır sayımı, 4/4 ile yeni el), `tick_okey` / `tick_okey_table` (15 sn `dusmus`, 15+30 sn `baglanti` bozulması, 45 sn `Hamle::ZamanAsimi`, ikinci ardışık zaman aşımında `sure_asimi` bozulması), `abort_okey_table` (`okey_bozuldu` + otomatik kalkma + masa sıfırlama).
- `server-rs/src/world.rs:1379-1710`, `server-rs/src/world.rs:1809-1827` — `handle_okey_sync`, `okey_durum` / `okey_el_sonu` yayın yardımcıları ve `hamle_sure_bonusu`.
- `server-rs/src/world.rs:2327-2984` — Enjekte edilen `now: Instant` ile 5 yeni Rust birim testi (`sure_uzatma_cekme_ve_acma_isleme_hesabi`, `zaman_asiminda_hamle_ve_ikinci_ardisik_bozulma`, `zaman_asimi_sayaci_manuel_hamlede_sifirlanir`, `el_sonu_ve_hazir_sayimi_ile_yeni_el`, `baglanti_kopma_dusme_ve_bozulma_gecisleri`).
- `server-rs/src/main.rs:54-92`, `server-rs/src/main.rs:298`, `server-rs/src/main.rs:372-382`, `server-rs/src/main.rs:817-877` — `RoomStore::with_timing(OkeyTiming::from_env())`, `tick_all_rooms` içinde `world.tick_okey(now)`, `ClientMsg::OkeyHazir` yönlendirmesi ve eski 3 sn `next_hand_timer` `tokio::spawn` bloğunun kaldırılması. (`discord.rs`, IP sınırlayıcı, başlık kontrolü ve `KAHVEHANE_WEB_MODE` dokunulmadı.)
- `tests-okey.mjs:72-87`, `tests-okey.mjs:148-206` — `okey_durum` yeni alanları, el bitiminde `okey_el_sonu`, izleyicinin `okey_hazir` reddi, 3/4 hazır yayını ve 4/4 `okey_hazir` ile yeni el başlangıcı doğrulamaları.

## Protokol Alanları
- `okey_durum` (S→C, oyuncu ve izleyici): mevcut alanlar + `sira_bitis_ms: u64 | null`, `sunucu_ms: u64`, `dusmus: [bool; 4]`, `hazir: [bool; 4] | null` (el oynanırken/oyun bitince `null`, el arasında `[bool; 4]`).
- `okey_el_sonu` (S→C, masa oyuncuları + izleyiciler): `{ t: "okey_el_sonu", masa, bitis, el_puanlari: [i32; 4], cezalar: [Ceza], toplamlar: [i32; 4], oyuncu_adlari: [String; 4], hazir: [bool; 4], oyun_bitti: bool }`.
- `okey_hazir` (C→S): `{ t: "okey_hazir", masa }` (yalnız o masada oturan oyuncu; `masa` verilmezse oturduğu aktif masa çözülür).
- `okey_bozuldu` (S→C, masa oyuncuları + izleyiciler): `{ t: "okey_bozuldu", masa, neden: "sure_asimi" | "baglanti", oyuncu_adi, defter }`.

## Varsayımlar ve Notlar
- `okey_el_sonu.el_puanlari`: `okey_kural::ElKaydi::toplam_puanlar` (cezalar dahil elin nihai puanı, `el_puanla` çıktısı) olarak dolduruldu; ceza kırılımı ayrıca `cezalar` alanında verilir.
- `OtomatikAc` süre bonusu: yalnız kural motoru `Olay::Acildi` ürettiyse (+10 sn) eklenir; `HataliAcma` (+101) ile sonuçlanan çağrıda süre eklenmez.
- Ardışık zaman aşımı sayacı: oyuncunun herhangi bir başarılı kendi hamlesinde (`handle_okey_hamle`) sıfırlanır; yeni el 4 oyuncunun da aktif `okey_hazir` onayıyla başladığı için yeni elde de `[0; 4]` olarak sıfırlanır.
- `okey_bozuldu` sonrası: masadaki herkes mevcut kalkma akışıyla ayağa kaldırılır ve `okey_iptal` ayrıca gönderilmez; `neden: "baglanti"` durumunda 15+30 sn penceresini aşan kopmuş oyuncunun devam oturumu `remove_player` (`left`) ile sonlandırılır, `neden: "sure_asimi"` durumunda oyuncular salonda ayakta kalır.
- 4. oyuncu `okey_hazir` gönderdiğinde ara bir `okey_el_sonu` yerine doğrudan yeni el başlatılıp `okey_durum` (`hazir: null`, yeni `sira_bitis_ms`) yayınlanır; 1–3. hazır çağrılarında hem güncel `okey_el_sonu` hem `okey_durum` yayınlanır.
- Doğrulama için sonraki adımda çalıştırılabilecek komutlar: `cargo test` (`server-rs/` altında) ve sunucu çalışırken `node tests-okey.mjs <depo-kökü>`.
