# İstem: etkileşim düzeltmeleri (Miraç denemesi, 11-25 15:12) — Neon

Terminal YOK. Kapsam: `client/src/main.js`, `client/src/ikram.js`, `client/src/settings.js`, gerekirse yeni `client/src/hedef.js`; sunucu `server-rs/src/world.rs` yalnız 3. madde için (hedefli sit/punch alanları). Okey oyun mantığına dokunma. Mevcut testler geçmeli.

1. **Tek ESC:** pointer lock açıkken ESC tarayıcı tarafından yalnız kilidi bırakıyor, ayarlar için ikinci ESC gerekiyor. Düzelt: `pointerlockchange` ile kilit kullanıcı tarafından (ESC) bırakıldığında ayarlar panelini otomatik aç (kodun kendisi kilidi bıraktığında — oturma, menü açma — açma). Panel açıkken ESC paneli kapatır ve (ayaktaysa) tıklamayla yeniden kilitlenir.
2. **Omuz kamerası:** ayaktayken kamera tam arkadan değil sağ omuz üstünden (ör. yana +0.45 m, yukarı +0.25 m) bakar ki crosshair kendi kafanın üstüne düşmesin; mevcut duvar çarpışması ve yakın mesafede avatar soluklaştırma korunur.
3. **Crosshair hedefleme:** ayaktayken E (otur/izle/çay) ve F (yumruk) en yakına göre değil **crosshair'ın baktığı hedefe** göre çalışır: ekran ortasından raycast; isabet eden ilk oyuncu (yumruk/ikram) ya da sandalye/salon koltuğu (oturma) seçilir; menzil dışındaysa hiçbir şey yapmaz (en yakına düşme yok). Hedeflenen nesneyi hafifçe vurgula (oyuncu adı plakası/koltuk kenarı). Sunucuya hedef zaten gidiyorsa (`punch {target}`, `sit {masa,seat}`/`{salon}`) yalnız istemci; gitmiyorsa protokole ekle ve sunucuda mevcut mesafe kontrolü kalsın.
4. **Masada E yok:** okey masasında otururken (ve salon koltuğunda) E hiçbir şey yapmaz; diğer oyuncuya tıklayınca yalnız ikram menüsü açılır.

Test: hedef seçimi (ray → hedef) için saf fonksiyon testi `tests-istemci-akis.mjs`'e. Rapor `RAPOR-etkilesim-fix.md` kısa. Commit atma.
