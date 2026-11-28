# İstem: Kahvehane mekânının yeniden tasarımı (Opus, şerit A)

Çalışma kopyası: `C:\Users\mirac\Desktop\Code\discord-okey\.worktrees\mekan` (dal `mekan`). YALNIZ bu kopyada çalış. Commit'lerini bu dala at (push yok).

## Amaç (Miraç, 11-25)
Mevcut tek alanlı kahvehane ileride eklenecek **poker, blackjack, rulet, bilardo** için uygun değil; 3D kalitesi de artırılacaktı. Mekânı sıfırdan ele al ve kur:
- **Bölgeler:** okey salonu (şimdi 2 masa, en az 3-4 masaya yer), ve şimdilik boş ama yeri/zemini/aydınlatması hazır **poker, blackjack, rulet, bilardo** alanları (masa yuvası olarak; oyunları yazma, yalnız mekân ve gerekirse sade yer tutucu masa modeli). Tek büyük mekân içinde alanlar ya da kapı/kemerle bağlı bölümler: sen karar ver, gerekçesini yaz ("man cave" + kahvehane havası).
- **Çay ocağı:** semaver tezgâhı toptan bir **duvara yaslanır**; tezgâhın arkasındaki ejderha portresi (mevcut doku/çerçeve) **bir tık büyür** ve o duvarda durur.
- **TV yeri:** ileride ortak YouTube TV'si gelecek; görünür bir duvarda yeri ayrılsın (şimdilik çerçeve/boş ekran yeter).
- **Kalite (low-poly+):** daha iyi ışık (sıcak, katmanlı), malzemeler, duvar/zemin detayı, dekor. Discord Activity içinde çalışıyor: düşük donanımda akıcı kalmalı (çizim çağrısı sayısına dikkat, instancing/birleştirme, gölge maliyeti ölçülü, mobilde de açılabilir). Harici büyük asset indirme yok; prosedürel/three.js geometri + mevcut `client/src/assets`.

## Teknik sınırlar
- Dosyalar: `client/src/world.js`, `client/src/constants.js`, gerekirse yeni `client/src/world-*.js` modülleri, `client/src/assets/`; sunucuda yalnız `server-rs/src/world.rs` içindeki **mekân sabitleri** (`TABLE_DEFS`, statik çarpışma kutuları, harita sınırı `MAP_LIMIT`, spawn noktası) — sunucu ile istemci koordinatları birebir eşleşmeli. Okey oyun mantığına (`okey-*.js`, `okey-kural/`, sunucudaki okey akışı) DOKUNMA; başka ajanlar o dosyalarda çalışıyor.
- Masa sistemi hazır: sunucuda `TABLE_DEFS` → `OkeyTable`, istemcide `OKEY_TABLES` (her masa x,z + 4 koltuk). Okey masalarını yeni yerleşime bu dizilerle taşı; 3. masa eklemek tek satır kalmalı. Masa sayısını şimdilik 2'de tut (ama yer 3-4 için hazır).
- Oturma, kamera masaya iniş, çay ikramı, yumruk, isim plakaları çalışmaya devam etmeli.

## Süreç (limit dar, verimli çalış)
1. Önce mevcut `world.js` ve `constants.js`'i oku; `.worktrees/mekan/.calisma/MEKAN-PLAN.md`'ye kısa plan yaz (yerleşim krokisi ASCII, bölgeler, koordinatlar, performans bütçesi).
2. Uygula. Doğrula: `npx vite build --config client/vite.config.js` (kopyanın kökünde; node_modules yoksa ana depodaki `..\..\node_modules`'u kullanacak şekilde `npm ci --ignore-scripts` çalıştır ya da build'i ana depodan `--root` ile al), Rust: `docker run --rm -v "<kopya>:/app" -v cargo-cache:/usr/local/cargo/registry -w /app/server-rs rust:1-slim cargo test` (Windows'ta Git Bash'te `MSYS_NO_PATHCONV=1` ve `$(pwd -W)`).
3. Mümkünse ekran görüntüsüyle bak (kopyada vite dev'i farklı portta çalıştırıp tarayıcı aracın varsa); yoksa build + test yeter.
4. Commit (`feat(mekan): ...`), sonra `.worktrees/mekan/.calisma/MEKAN-RAPOR.md`: ne yapıldı, koordinat tablosu, performans notları, bilinen eksikler.

Son mesajın: 10 satırı geçmeyen özet (dal, commit, build/test sonucu, yapılmayanlar).
