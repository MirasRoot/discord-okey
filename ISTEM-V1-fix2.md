# İstem: V1 fix2 (Opus review bulguları)

Terminal YOK. Kapsam: `server-rs/src/protocol.rs` ve `okey-kural/src/oyun.rs` (+ ilgili testler). Mevcut testler geçmeye devam etmeli.

1. **(orta) İstemci `ZamanAsimi` gönderememeli.** `server-rs/src/protocol.rs` `parse_client_msg` içinde ayrıştırılan `Hamle::ZamanAsimi` ise `ClientMsg::OkeyInvalid` (ya da mevcut geçersiz mesaj yolu) dön. `ZamanAsimi` yalnız sunucunun iç API'si (zamanlayıcı ileride eklenecek). Rust testi: `{"t":"okey","hamle":"ZamanAsimi"}` geçersiz sayılır; diğer hamleler (`SoldanAlma`, `OtomatikAc`, `CiftIsle`) ayrıştırılmaya devam eder.
2. **(düşük) `El::zaman_asimi` atomik olsun** (`okey-kural/src/oyun.rs` ~1176-1215): hata dönerse El durumu hiç değişmemeli. Çalışmayı `self`'in klonu üzerinde yap, başarıda `*self = klon`; ya da cezayı alt adımlar başarıyla bittikten sonra yaz ama olay sırası (CezaKesildi önce) korunsun. Mevcut ZamanAsimi testleri geçmeli.

Rapor `RAPOR-V1-fix2.md`, kısa, dosya:satır. Commit atma.
