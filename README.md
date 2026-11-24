# Kahvehane 3D & 101 Okey

3D kahvehane ve oynanabilir 4 kişilik **101 Okey** (standart, varyantsız; kurallar: [docs/KURALLAR-101.md](docs/KURALLAR-101.md)).
Gez (`WASD` / `Shift`), zararsız yumruk (`F`), çay ısmarla (`E`, masada da), masaya otur (`E`), kalk (`Esc`), oyun sürerken masaya yaklaşıp izle (`E`).

## Çalıştırma (Windows, depo kökünden)

Smart App Control yerel Rust derlemesini engellediği için sunucu ve `okey-kural` testleri Docker içinde çalıştırılır. `server-rs` içindeki `../okey-kural` yol bağımlılığının görünmesi için tüm komutlar **depo kökünden** çalıştırılır:

```powershell
# 1) Kural motoru testleri (isteğe bağlı doğrulama)
docker run --rm -v "${PWD}:/app" -v cargo-cache:/usr/local/cargo/registry -w /app/okey-kural rust:1-slim cargo test

# 2) Rust sunucusunu derle
docker run --rm -v "${PWD}:/app" -v cargo-cache:/usr/local/cargo/registry -w /app/server-rs rust:1-slim cargo build --release

# 3) Sunucuyu başlat (127.0.0.1:3001)
docker run --rm --name kahvehane-rs -p 127.0.0.1:3001:3001 -e KAHVEHANE_ADDR=0.0.0.0:3001 -v "${PWD}/server-rs/target/release:/srv:ro" rust:1-slim /srv/kahvehane-server
```

Ayrı bir terminalde, yine depo kökünden istemciyi başlat:

```powershell
npx vite --config client/vite.config.js
```

Tarayıcıda **http://localhost:5173** adresini aç.

## 4 Sekmeyle 101 Okey Nasıl Denenir?

1. Tarayıcıda 4 ayrı sekmede `http://localhost:5173` aç ve farklı isimlerle (ör. Ali, Veli, Can, Ece) gir.
2. Her sekmede `WASD` ile ortadaki yeşil çuhalı okey masasına yürü ve boş bir sandalyenin yanında `E` tuşuna basıp otur (4 sandalyenin hepsi dolsun).
3. **1. sandalyedeki (indeks 0)** oyuncunun ekranında **"Oyunu Başlat"** düğmesi görünür; tıkla → 5 ellik 101 Okey başlar, dağıtıcı rastgele seçilir.
4. Sırası gelen oyuncu (ilk turda 22 taşlı oyuncu çekmeden atar; sonraki turlarda):
   - Ortadaki **Deste**'ye tıklayarak taş çeker veya **Soldan Al** ile soldaki atığı alır (soldan alınan taş o tur kullanılmazsa **"Geri Bırak (+101)"** ile geri konup desteden çekilir).
   - Istakada taşları sürükleyip düzenleyebilir, **"Seri diz"** / **"Çift diz"** ile sıralayabilir.
   - Açmak için taşları seç → **"Grup yap"** → toplam `≥101` veya `≥5 çift` yeşil olunca **"Aç"**.
   - Açtıktan sonra masadaki dizilere taş sürükleyerek (veya seçip diziye tıklayarak) **İşle**, 3+ taş seçip **"Yeni dizi"** indir.
   - Taşı orta **At** alanına sürükleyerek, taşa çift tıklayarak veya **"Seçili Taşı At"** ile turu bitir (işlek taş / okey atmadan önce `+101` onay penceresi çıkar).
5. Sağ üstteki **el yazısı kareli puan defteri** her el sonunda yeni satırı soldan sağa yazarak günceller; 3 sn sonra yeni el otomatik başlar, 5 el sonunda kazanan yayınlanır.
6. İsteğe bağlı olarak **5. sekme** açıp masanın yanına yürü; `E` (**"İzle"**) ile elleri görmeden masayı ve puan defterini canlı izleyebilirsin.

Protokol testi: `node tests-proto.mjs .` (sunucu açıkken). `server/` eski Node sunucusu, yalnız referans.
