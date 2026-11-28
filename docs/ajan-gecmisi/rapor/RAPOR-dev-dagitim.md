# Rapor: Yerel Test İçin Açılışa Hazır Dağıtım + Açan Botlar

## Değişiklikler
- **[`server-rs/src/dev_dagitim.rs`](server-rs/src/dev_dagitim.rs)** (yeni):
  - **Güvenlik kapısı**: `etkin_mi` / `from_env` yalnız `KAHVEHANE_DEV_DAGITIM=acilis` **ve** `KAHVEHANE_WEB_MODE` açık **ve** Discord Activity modu kapalıyken `true` döner; diğer her durumda kapalıdır.
  - **Dağıtım (`ElKurulum` + `El::kurulumdan_ayarli`)**: `tam_set()` üzerindeki 106 benzersiz taşın tamamı tek sefer kullanılır. Rastgele normal gösterge seçilir (sahte okey hariç), gösterge/okey rengi dışındaki 3 renk karıştırılarak 4 oyuncunun her birine okey içermeyen toplamı ≥101 olan 3–4 geçerli seri/per verilir (P0: 102, P1: 102, P2: 108, P3: 104). Oyuncu 0'a ayrıca dizilerle çakışmayan 5 ayrık çift + 1 serbest gerçek okey verilir. Başka oyuncuların açacağı dizilere işlenebilecek devam taşları dağıtılır; kalan taşlar karıştırılarak eller 22/21/21/21 (`sagdaki(dagitici)` ilk oynayan olarak 22, `El::yeni_ayarli`/`El::kurulumdan_ayarli` ile uyumlu) ve 20 taşlık desteye tamamlanır.
  - **`Oyun` uyumu**: `oyun_baslat` ve `sonraki_el_baslat` yardımcıları `okey-kural`'a dokunmadan `Oyun::aktif_el` alanını dev dağıtımlı elle değiştirir; puanlama, el sayısı, takımlı mod ve Hazırım akışı normal sürer.
  - **Rust testleri**: 24 tohumda 106 benzersiz taş / `tam_set()` örtüşmesi, 22/21/21/21 el boyları, her oyuncunun dizilerinin `dizi_degerlendir` ile geçerliliği ve toplam ≥101, 5+ çift, serbest okey, işlenebilir devam taşı, `Oyun` + sonraki el akışı ve env/web/Discord güvenlik kapısı testleri eklendi.
- **[`server-rs/src/main.rs`](server-rs/src/main.rs)**:
  - `mod dev_dagitim;` bildirildi.
  - Başlangıçta `dev_dagitim::from_env(web_mode, discord.is_some())` okunur; etkinse `DEV DAĞITIM AÇIK - yalnız yerel test` uyarısı yazılır ve yalnız `web` odasına aktarılır (dinamik Discord odaları her zaman kapalı).
- **[`server-rs/src/world.rs`](server-rs/src/world.rs)**:
  - `World::dev_dagitim` bayrağı ve `World::with_timing_and_dev` eklendi (`new` / `with_timing` varsayılan `false`).
  - `handle_okey_start` ve `handle_okey_hazir` içinde `dev_dagitim` açıkken `dev_dagitim::oyun_baslat` / `dev_dagitim::sonraki_el_baslat` çağrılır.
- **[`.calisma/botlar.mjs`](.calisma/botlar.mjs)**:
  - Oynama aşamasında açmamış bot elindeki normal (okey/sahte okey hariç) taşlardan ≥101 seri/per bloklarını (yoksa ≥5 çifti) bulup `{ OtomatikAc: { bloklar } }` gönderir.
  - Açmış bot masadaki per/serilere uyan taşları `{ Isle: { masa_dizi, tas } }` ile dener (sunucu reddederse geçer, tur başına en çok 3 işleme), ardından okey (tercihen işlek) olmayan bir taş atar. Hamleler arası ~1 sn beklenir.

## Kapsam ve Doğrulama Notu
- `okey-kural/` ve `client/` dosyalarına dokunulmadı.
- İstem gereği terminal / `run_command` kullanılmadı; derleme ve testler çalıştırılmadı (`cargo test -p kahvehane-server` ile doğrulanabilir). Commit atılmadı.
