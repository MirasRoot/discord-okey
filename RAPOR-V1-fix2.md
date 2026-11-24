# Rapor: V1 fix2

Terminal kullanılmadı (testler çalıştırılmadı, statik doğrulama yapıldı). Commit atılmadı.

## Değişiklikler

1. **İstemcinin `ZamanAsimi` göndermesi engellendi**
   - `server-rs/src/protocol.rs:219-226`: `parse_client_msg` içinde `"okey"` dalında `Ok(Hamle::ZamanAsimi)` durumu `ClientMsg::OkeyInvalid` dönecek şekilde `Err(_)` ile birleştirildi.
   - `server-rs/src/protocol.rs:246-306`: Birim testleri eklendi (`istemci_zaman_asimi_gonderemez`, `diger_okey_hamleleri_ayristirilir` — `SoldanAlma`, `OtomatikAc`, `CiftIsle`).

2. **`El::zaman_asimi` atomik hale getirildi**
   - `okey-kural/src/oyun.rs:1176-1221`: Tüm adımlar `self.clone()` üzerinde yürütülüp yalnız başarı dönüş yollarında (`1194`, `1206`, `1219`) `*self = klon` atanıyor; hata dönerse `El` durumu değişmiyor ve olay sırası (`CezaKesildi(SureAsimi)` ilk sırada) korunuyor.
   - `okey-kural/src/oyun.rs:1306-1375`: Birim testleri eklendi (`zaman_asimi_hata_durumunda_el_degismez`, `zaman_asimi_basarida_olay_sirasi_ve_durum_guncellenir`).
