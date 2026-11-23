# Kahvehane demo

3D kahvehane: gez, zararsız yumruk (F), çay ısmarla (E, masada da), masaya otur (E) / kalk (Esc).

## Çalıştırma (Windows)
Smart App Control yerel Rust derlemesini engellediği için sunucu Docker'da derlenir/çalışır.

```powershell
cd server-rs
docker run --rm -v "${PWD}:/app" -v cargo-cache:/usr/local/cargo/registry -w /app rust:1-slim cargo build --release
docker run --rm --name kahvehane-rs -p 127.0.0.1:3001:3001 -e KAHVEHANE_ADDR=0.0.0.0:3001 -v "${PWD}/target/release:/srv:ro" rust:1-slim /srv/kahvehane-server
```
İstemci (ayrı terminal, depo kökünde): `npx vite --config client/vite.config.js` → http://localhost:5173

Protokol testi: `node tests-proto.mjs .` (sunucu açıkken). `server/` eski Node sunucusu, yalnız referans.
