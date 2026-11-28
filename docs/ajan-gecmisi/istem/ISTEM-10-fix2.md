# İstem: #10-11 fix2 (Neon) — review bulguları
Terminal/run_command YOK, commit atma. Kapsam: client/src/{main.js,camera-controls.js,ikram.js,okey-ui.js,okey-table3d.js,okey-tiles.js,world.js,constants.js}, server-rs/src/{world.rs,protocol.rs,main.rs}. Sonunda `RAPOR-10-fix2.md` (kısa). Kurallar: C:\Users\mirac\Documents\MiracOS\🏰 300-Projects\Discord-Okey\Kurallar.md (Yancı, İkram, Nişangâh).

A) YÜKSEK — yancı + taş çevirme istemci bağlantısı yok:
 1. main.js state ayrıştırmada `sp.yanci` oku; oyuncuda `yanci` (izlenen koltuk) sakla.
 2. Yancı sandalyesine yaklaşınca etkileşimle `{t:"yanci_otur",masa,koltuk}` gönder (mevcut koltuk oturma etkileşimi gibi; sunucunun beklediği yapıyı world.rs'den oku). Kalkma mevcut kalk yoluyla (Q).
 3. `isStanding` (main.js ~395) yancıyı "ayakta" saymasın (nişangâh/fare kilidi kapalı, hareket tuşları `move` yollamasın).
 4. okey-ui: `okey_durum` `rol:"yanci"` dalı: izlenen oyuncunun ıstakasını göster (dokunulamaz, sürükleme/hamle yok), açılmış diziler izlenenin açısından; kamera `getYanciCameraPose` (okey-tiles.js) kullanılsın.
 5. Taş ters çevirme: kendi ıstakadaki taşa sağ tık → `{t:"tas_cevir",masa,tas,kapali}`; `kapali_taslar` ile `updateTileVisual` `isFaceDown` bağlansın; yancıda da yansısın.
B) GÜVENLİK (orta): yancı onaysız oturmasın istismarı: izlenen oyuncu yancıyı kaldırabilsin: `{t:"yanci_kaldir"}` (yalnız izlenen koltuktaki oyuncudan kabul; yancıyı kaldırıp ona spectator teslimatı yolla), istemcide izlenen oyuncunun HUD'ında küçük "Yancıyı kaldır" düğmesi (textContent, innerHTML yok). Rust testi ekle.
C) ORTA:
 - ikram menüsü açılırken `document.exitPointerLock()`; kilitliyken `pickPlayerAtClient` (donmuş clientX/Y) kullanma, yalnız nişangâh seçimi.
 - Escape çift iş: camera-controls serbest bakışı kapattıysa main.js aynı basışta ayarlar panelini AÇMASIN (bayrak/dönüş değeri).
 - Ayarlar paneli veya ikram menüsü açıkken serbest bakış/fare dönüşü askıda (setSuspended veya setStanding(false) benzeri), kapanınca geri.
D) DÜŞÜK:
 - İki nişangâh: yalnız camera-controls'ünki kalsın, ikram nişangâhı DOM'u kalksın (hedef etiketi kalsın).
 - protocol.rs: `ClientMsg::Ikram{hedef,tur}` ayrı; main.rs `handle_ikram(tur)` çağır (tea mesajı geriye uyumlu "cay").
 - world.rs `handle_ikram` aynı-masa kontrolü `seat.or(yanci)` masasını da saysın; istemci `isSameTable` (main.js ~453) aynı.
 - `will_cancel` hesabına `!session.oyun.bitti_mi()` ekle (handle_stand ve remove_player); bitmiş oturumda yancı oturamasın.
 - `remove_player` yancıyı kaldırınca ona spectator teslimatı gönder (handle_stand gibi).
 - reconnect'teki ölü yancı dalını sil.
 - Yancı taburelerine sunucuda çarpışma kutusu varsa ekle (yoksa atla, raporda yaz).
Her Rust değişikliğine test ekle.
