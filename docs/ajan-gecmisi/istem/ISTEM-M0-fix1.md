# Görev: review düzeltmeleri (yalnız server-rs/ ve client/src/net.js)

**run_command / terminal HİÇ kullanma.** Yalnız dosya düzenle. Derleme/test orkestratörde. Protokolü (mesaj adları/alanları) DEĞİŞTİRME; yalnız ek kurallar.

1. **Hız kontrolü** (`server-rs/src/world.rs` `handle_move`): oyuncu başına son kabul edilen move zamanını tut. Yeni konum, önceki konumdan en fazla `MAX_SPEED * dt * 1.5 + 0.3` uzakta olabilir (MAX_SPEED = istemcideki koşu hızı; istemci `client/src/main.js`'deki değeri oku, yoksa 6.8). Fazlaysa konumu o yarıçapa kırp. Ardından statik kutulara karşı `resolve_boxes_and_clamp` (varsa) uygula ki masanın içinden geçilmesin. Knockback kilidi süresince move yine yok sayılsın (mevcut davranış).
2. **Sınırlar** (`server-rs/src/main.rs`): en fazla 64 oyuncu; dolu ise `join` reddedilip soket kapatılır. Bağlantıdan sonra 10 sn içinde `join` gelmezse soket kapatılır.
3. **Hayalet oyuncu**: sunucu 30 sn hiç mesaj (move dahil) gelmeyen bağlantıyı kapatır (okuma zaman aşımı). Ayrıca 15 sn'de bir WebSocket Ping gönder. İstemci (`client/src/net.js`): hareketsizken de bağlantı canlı kalsın diye 10 sn'de bir `{"t":"move",...}` mevcut konumla gönderiliyorsa yeterli; değilse 10 sn'de bir son konumla move yolla (protokol aynı). İstemci 6 sn hiç mesaj (state 15 Hz geliyor) almazsa soketi kapatıp mevcut yeniden bağlanma akışını tetiklesin.
4. **Hız sınırlayıcı**: her frame (text, binary, oversize) önce `msg_times` sayacına girsin, sonra boyut kontrolü. Binary frame gelirse soketi kapat.

En küçük değişiklikleri yap, kısa Türkçe yorum. Bitince kısa rapor.
