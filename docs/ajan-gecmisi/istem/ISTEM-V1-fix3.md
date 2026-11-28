# İstem: V1 fix3 (Opus review düşükleri)

Terminal YOK. YALNIZ `server-rs/src/world.rs` (+ testleri). Mevcut testler geçmeli; minimal değişiklik (bu dosyada başka bir dalda mekân/oturma işi sürüyor, okey akışı dışındaki kısımlara dokunma).

1. Tick'te sunucu `Hamle::ZamanAsimi` uygularken `hamle_uygula` hata dönerse (bugün `sira_bitis = None` olup masa sessizce kilitleniyor, ~1265-1268): `eprintln!` ile logla ve oyunu `okey_bozuldu { neden: "sure_asimi" }` ile boz (mevcut bozulma yolu).
2. `handle_okey_hazir` içinde `sonraki_el_baslat` hata dönerse (bugün NoOp, hazır bayrakları true kalıyor): `hazir` dizisini sıfırla, `eprintln!` logla, masaya `okey_hata` yayınla ("yeni el başlatılamadı") ki oyuncular tekrar Hazırım diyebilsin.
3. Rust testi: en az 2. madde için (hata yolunu tetiklemek zorsa yardımcı fonksiyona ayırıp onu test et).

Rapor `RAPOR-V1-fix3.md`, kısa. Commit atma.
