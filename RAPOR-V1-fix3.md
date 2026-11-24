# Rapor: V1 fix3

Yalnız `server-rs/src/world.rs` güncellendi (terminal/derleme çalıştırılmadı, commit atılmadı).

## Değişiklikler

1. **`tick_okey_table` (`Hamle::ZamanAsimi` hata yolu)** — `server-rs/src/world.rs:1286-1320`
   - `session.oyun.hamle_uygula(seat, Hamle::ZamanAsimi)` hata döndürdüğünde artık `sira_bitis = None` ile masa sessizce kilitlenmiyor; hata `eprintln!` ile loglanıp mevcut `TickAction::Abort { neden: "sure_asimi", seat, remove_player: false }` (`abort_okey_table` -> `okey_bozuldu`) yoluna yönlendiriliyor.

2. **`handle_okey_hazir` (`sonraki_el_baslat` hata yolu)** — `server-rs/src/world.rs:1133-1207`
   - `HazirOutcome::StartFailed` eklendi. `sonraki_el_baslat` hata döndürdüğünde `session.hazir = [false; OYUNCU_SAYISI]` ile sıfırlanıyor, hata `eprintln!` ile loglanıyor; masaya sıfırlanmış durum (`okey_el_sonu` + `okey_durum`) ve `okey_hata` (`"Yeni el başlatılamadı."`) yayınlanarak oyuncuların tekrar Hazırım diyebilmesi sağlanıyor.

3. **Rust birim testleri** — `server-rs/src/world.rs:3066-3203`
   - `zaman_asimi_hamle_hatasinda_oyun_bozulur`: `hamle_uygula(Hamle::ZamanAsimi)` hata verdiğinde masanın `okey_bozuldu { neden: "sure_asimi" }` ile bozulduğunu ve koltukların boşaldığını doğrular.
   - `sonraki_el_baslat_hatasinda_hazir_sifirlanir_ve_hata_yayinlanir`: `sonraki_el_baslat` hata verdiğinde `hazir` dizisinin sıfırlandığını, masaya `okey_hata` ve güncel `okey_durum` yayınlandığını ve oyuncuların tekrar Hazırım diyerek yeni eli başlatabildiğini doğrular.

## Doğrulama

- Terminal kullanılmadığı için `cargo test` çalıştırılmadı; tüm tip, sahiplik/ödünç alma (borrow) ve mesaj şemaları statik olarak kontrol edildi.
