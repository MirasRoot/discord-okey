# İstem: #6 ayrılma fix2 (red-team düşük)

Terminal YOK. YALNIZ `server-rs/src/world.rs` (+ testleri). Mevcut testler geçmeli.

İlk eksik zaman damgalarının (`discord_missing_since` ~381-391, `discord_not_in_instance_since` ~449-465) üst süre sınırı yok: hata yolunda planlı ikinci kontrol düşerse damga oyun boyunca kalıyor, dakikalar sonra tek aksaklık oyuncuyu atıyor.

Düzelt: eksik görülüşte `now - ilk_gorulus > PARTICIPANT_MISSING_CONFIRM + 10 sn` ise bu görülüşü **yeni ilk görülüş** say (damgayı `now` yap, bozma). Böylece "≥2 sn arayla iki ardışık kontrol" kuralı en çok ~12 sn'lik pencere içinde geçerli olur. Oyuncu ve oda (404) damgası için aynı kural.

Test: t0 eksik → t0+60 sn eksik → bozulma YOK (yeni ilk görülüş) → t0+63 sn eksik → bozulma. 404 için aynısı.

Rapor `RAPOR-V1-ayrilma-fix2.md` kısa. Commit atma.
