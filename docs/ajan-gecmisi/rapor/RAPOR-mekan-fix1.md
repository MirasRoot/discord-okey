# Rapor: mekân fix1

Yalnızca `client/src/main.js`, `client/src/perf.js` ve `client/src/world.js` düzenlendi (terminal/commit yok, Okey dosyalarına dokunulmadı).

## Yapılan Değişiklikler

1. **Divan kamerası (`client/src/main.js:899-908`)**
   - `constrainCameraToRoom` sonrasında koltuktan kalan yatay mesafe (`remDist`) `< 1.6 m` olduğunda (batı duvarına bitişik LOUNGE 0-2 yerleri, `0.45 m`) kamera `y = 2.6` yüksekliğine ve koltuk yönünde `0.35 m` öne alınarak tekrar `constrainCameraToRoom` ile sınırlandı. Böylece hem avatarın başı hem de `y = 2.2`'deki isim etiketi (kendi ve yan divan komşularının) görüş alanının gerisinde/altında kalıyor.
   - TV kanepelerinde (LOUNGE 3-6) `remDist = 2.4 m >= 1.6 m` olduğundan mevcut davranış aynen korundu.

2. **Düşük donanım başlangıcı (`client/src/perf.js:44-45`, `client/src/world.js:198-205`)**
   - `perf.js`: `isLowEnd` iken başlangıç profili `'orta'` yerine `'dusuk'` (`dpr: 1`, `shadows: false`, `pointLights: 2`) yapıldı; `level === 'dusuk'` başlangıcında gereksiz otomatik düşürme döngüsü kapatıldı (`autoEnabled = !manual && level !== 'dusuk'`). Diğer cihazlarda `'yuksek'` başlangıcı ve otomatik düşürme aynen kaldı.
   - `world.js`: `lowEnd` iken ilk 2 nokta ışık dışındakiler oluşturulurken de `visible = false` başlatıldı (manuel profil seçiminde `setPointLightCount` yine tamamını yönetir).

3. **Salonda otururken etkileşim bayrakları (`client/src/main.js:632`, `client/src/main.js:788-795`)**
   - `updateInteractions` içinde `me.salon !== null` erken dönüşünden önce `ePrefersSit`, `ePrefersWatch`, `nearestEmptySeat` ve `nearestWatchTableId` açıkça sıfırlandı.
   - `keydown` (`KeyE`) izleme dalına `me.salon === null` şartı eklendi.
