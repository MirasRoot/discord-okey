# Görev: Kahvehane 3D çok oyunculu mini demo

Sen bu depoda uygulayıcısın. **run_command / terminal komutu HİÇ kullanma** (headless oturumda reddedilir). Yalnız dosya oluştur/düzenle. Paketler zaten kurulu: `three@0.170.0`, `ws@8.18.0`, `vite@6.0.7` (devDependency). `package.json`'ı değiştirme. Yeni paket ekleme. Dış CDN, dış asset, dış font yok: her şey prosedürel Three.js geometrisi.

## Bağlam
İleride Discord Activity olacak (iframe, yalnız WebSocket). Şimdilik yerel tarayıcıda, birkaç sekmeyle test edilecek bir demo. Discord entegrasyonu YOK.

## Dosyalar
- `client/vite.config.js`: root `client`, port 5173, `/ws` yolunu `ws://localhost:3001`'e proxy'le (ws: true). Böylece istemci her zaman göreli `/ws` adresine bağlanır (ileride Discord proxy uyumu).
- `client/index.html`, `client/src/main.js` (+ gerekirse `client/src/*.js` modüller, toplam sade tut).
- `server/index.js`: Node `ws` sunucusu, port 3001, yalnız 127.0.0.1'e bağlan.

## Sunucu (otoriter, basit)
- Bağlanan istemciye id ver. İlk mesaj `{"t":"join","name":"..."}`: isim 1–20 karakter, trim, kontrol karakterleri temizlenir; boşsa "Misafir-N". Renk sunucu atar (sabit paletten).
- İstemci ~15 Hz `{"t":"move","x","z","ry","anim"}` yollar. Sunucu: sayı mı kontrol et, harita sınırına clamp et (−14..14), anim yalnız izinli değerler (`idle`,`walk`,`sit`). Saniyede >30 mesaj gelen istemcinin fazlası düşürülür. Mesaj boyutu > 1 KB ise yok say. JSON parse hatası bağlantıyı düşürmez.
- Sunucu 15 Hz'de herkese `{"t":"state","players":[{id,name,color,x,z,ry,anim}]}` yayar.
- `{"t":"punch","target":id}`: hedef 2.0 birimden yakınsa ve vuranın 1 sn cooldown'u dolmuşsa; hedef oturmuyorsa, hedefi vurandan uzağa 1.5 birim it (clamp), herkese `{"t":"punched","from","to","x","z"}` yayınla. Hedefin konumunu sunucu günceller; hedef istemci bu olayda kendi konumunu sunucununkine eşitler.
- `{"t":"tea","target":id}`: hedef 3.0 birim içinde, 3 sn cooldown. Herkese `{"t":"tea","from","to"}` yay. Sunucu oyuncu başına `teaGiven` sayacı tutar, state'e ekle.
- `{"t":"sit","seat":k}` / `{"t":"stand"}`: haritada 1 okey masası, 4 sandalye (seat 0–3). Sandalye boşsa ve oyuncu 2.5 birim içindeyse oturt; oyuncunun konumu sandalyeye kilitlenir, anim `sit`. Oturan move mesajlarıyla yer değiştiremez. Çıkışta sandalye boşalır.
- Ayrılan oyuncu silinir, `{"t":"left","id"}` yayılır.

## İstemci
- Açılışta basit bir isim kutusu (localStorage'da hatırla, try/catch) + "Gir" düğmesi. Arayüz Türkçe.
- Sahne: sıcak gün batımı ışığı, 30×30 zemin (yarısı ahşap salon zemini rengi, yarısı çay bahçesi çimen/taş rengi), salon kısmında alçak duvarlar, ortada yeşil çuhalı okey masası + 4 sandalye, köşede semaver tezgâhı (silindir + üstte küçük silindir), birkaç tabure/ağaç (koni+silindir), ip üzerinde küçük renkli ışık küreleri. Low-poly, `MeshStandardMaterial`, tek directional ışık + hemisphere, gölge açık ama küçük shadow map (1024).
- Avatar: prosedürel low-poly karakter (gövde kapsül/silindir, kafa küre, iki kol kutu, iki bacak kutu) oyuncu rengiyle; üstünde isim etiketi (CanvasTexture sprite) ve çay sayacı varsa "🍵×N".
- Animasyon prosedürel: yürürken kol/bacak sallanır, idle hafif nefes, sit pozu (bacaklar öne), yumruk atınca sağ kol hızla öne uzanıp döner (0.25 sn), yumruk yiyen 0.5 sn geriye eğilip sendeler + küçük "POF!" sprite'ı.
- Kontrol: WASD/oklar kameraya göre hareket, Shift koşu, fare sürükle (sol tuş basılıyken) kamera yörüngesi, tekerlek zoom. Üçüncü şahıs kamera yumuşak takip. Duvar/masa için basit çarpışma (AABB / daire itme).
- Etkileşim: en yakın oyuncu (≤3 birim) vurgulanır (ismi sarı). `F` = yumruk, `E` = çay ısmarla. Sandalyeye ≤2.5 birim yakınken `E` önceliği "Otur" olur (hangisi daha yakınsa); oturuyorken `E` veya `Esc` = kalk. Ekranın altında bağlama göre ipucu ("F: Yumruk  E: Çay ısmarla" / "E: Otur" / "E: Kalk").
- Çay: `tea` olayında vurana yakın semaverden hedefe doğru uçan küçük ince belli çay bardağı (lathe geometri, kırmızı-kahve sıvı) 1 sn yay çizerek gider, hedefin elinde 3 sn kalır; ekranda toast: "Ali, Veli'ye çay ısmarladı 🍵".
- Oturunca: kamera masaya yaklaşır ve ekranın ortasında yarı saydam panel: "101 Okey masası: {oturan}/4. Oyun yakında." (henüz oyun yok).
- Uzak oyuncuların konumunu state'ler arasında interpolasyonla yumuşat. Kendi karakteri istemcide anında hareket eder.
- Bağlantı koparsa ekranda "Bağlantı koptu, yeniden bağlanılıyor…" ve 2 sn'de bir yeniden dene.
- Güvenlik temeli: `innerHTML` ile kullanıcı verisi basma (textContent kullan), sunucudan gelen isim yalnız canvas'a çizilir.
- Kod okunur, modüler, yorumlar Türkçe kısa. Performans: geometri/malzemeleri paylaş, her karede nesne üretme.

## Bitti ölçütü
`npm run server` + `npm run dev` ile http://localhost:5173 iki sekmede açılınca iki avatar birbirini görür, yürür, yumruk itmesi, çay animasyonu ve masaya oturma çalışır. Konsolda hata yok.

Bitince kısa rapor: oluşturduğun dosyalar ve emin olmadığın noktalar.
