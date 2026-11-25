# Rapor: Yumrukla Çarpışma Kutusuna Sıkışma (Semaver Tezgâhı)

## Kök Neden
- Semaver tezgâhı çarpışma kutusu `OTHER_STATIC_BOXES[0]` (`x = 0.0`, `z = -16.8`, `half_w = 2.4`, `half_d = 0.75`) `PLAYER_RADIUS = 0.42` ile genişletildiğinde kuzey kenarı `z = -17.97` konumuna, yani harita sınırının (`-MAP_LIMIT = -17.0`) arkasına düşüyordu; ön (güney) yüzü ise `z = -15.63` konumundaydı.
- Önceki `World::handle_punch` doğrudan hedef konumu (`tx + nx * PUNCH_PUSH_DIST`, `tz + nz * PUNCH_PUSH_DIST`) hesaplayıp `resolve_boxes_and_clamp` çağırıyordu. Tezgâh önündeki oyuncuya kuzeye doğru vurulduğunda hedef nokta `z ≈ -17.0` ile tezgâh merkezinin (`-16.8`) kuzeyine düşüyordu.
- Eski `resolve_box` bu durumda oyuncuyu kuzey kenara (`-17.97`) itiyor, ardından `resolve_boxes_and_clamp` sonundaki `clamp(-MAP_LIMIT, MAP_LIMIT)` oyuncuyu tekrar `-17.0` noktasına — yani tezgâh kutusunun içine — geri çekiyordu. Aynı durum kuzey/güney duvarlarına bitişik korkuluk kutularında da geçerliydi; ayrıca yol kesimi olmadığından ince korkulukların içinden geçme riski vardı.

## Yapılan Değişiklikler

### `server-rs/src/world.rs`
- **`for_each_static_box` & `expanded_box_bounds`**: Okey masaları (`tables`) ve `OTHER_STATIC_BOXES` kutularını `PLAYER_RADIUS` ile genişletilmiş AABB sınırlarıyla tek noktadan dolaşan yardımcılar eklendi.
- **`segment_expanded_box_hit_t`**: İtme doğru parçasının (`(x0, z0) -> (x1, z1)`) genişletilmiş statik kutulara ilk giriş parametresini (`t ∈ [0, 1)`) slab yöntemiyle hesaplar; itme yolunu herhangi bir kutuya girmeden keser.
- **`eject_from_expanded_box` & `eject_from_all_expanded_boxes`**: Konum genişletilmiş herhangi bir statik kutunun içindeyse, 4 dış kenar adayından harita sınırları (`[-MAP_LIMIT, MAP_LIMIT]`) içinde kalan **en küçük nüfuz eksenindeki** dış kenara çıkarır (duvar arkasında kalan kenarlar elenir, böylece `clamp` oyuncuyu tekrar kutu içine sokamaz).
- **`resolve_punch_push`**: `World::handle_punch` içinde `resolve_boxes_and_clamp` yerine bağlandı:
  1. Başlangıç ve ham hedef konumu `[-MAP_LIMIT, MAP_LIMIT]` içine kırpar,
  2. İtme doğru parçasını tüm genişletilmiş statik kutulara karşı en erken giriş `t` noktasında keser,
  3. Ardından `eject_from_all_expanded_boxes` ile olası kayan nokta taşması veya örtüşmelerde konumu en yakın geçerli dış kenara çıkarır.
- **`resolve_box` & `resolve_boxes_and_clamp`**: Harita sınırı kırpmasının konumu duvar dibindeki kutunun içine geri sokması ihtimaline karşı `eject_from_expanded_box` geri dönüşüyle sertleştirildi; normal açık alan ve masa köşesi yürüyüş davranışı korundu.
- **Harita sınırı ve diğer oyuncular**: `handle_punch` yalnızca hedef oyuncunun konumunu ve vuran oyuncunun bekleme süresini günceller; tüm sonuçlar `[-MAP_LIMIT, MAP_LIMIT]` içinde kalır ve diğer oyuncular etkilenmez.

### `client/src/main.js` (İnceleme)
- `KeyF` (yumruk gönderimi, satır 1228-1242) ve `msg.t === 'punched'` (satır 1081-1106) blokları incelendi.
- İstemcide yumruk için yerel itme tahmini (client-side knockback prediction) bulunmuyor; istemci yalnızca sunucunun otoriter `msg.x, msg.z` konumunu uygulayıp `resolvePlayerCollisions(victim)` çağırıyor. Bu nedenle `client/src/main.js` üzerinde değişiklik yapılmadı.

## Eklenen Rust Testleri (`server-rs/src/world.rs`)
- `yumruk_semaver_tezgahi_onunde_kutu_disinda_kalir`: Semaver tezgâhının önünde dik itme, tezgâh yüzüne dayalıyken tekrar itme, çapraz itme ve tezgâh içinden tahliye senaryolarında konumun kutu dışında ve sınır içinde kaldığını; saldırgan ile üçüncü oyuncunun etkilenmediğini doğrular.
- `yumruk_duvar_dibi_ve_kosede_sinir_icinde_ve_kutu_disinda`: Açık duvar dibi, harita kuzey-batı köşesi, kuzey duvarı + semaver köşesi, kuzey duvarı + korkuluk köşesi ve ince korkuluktan tünel geçmeme (segment-kutu kesişimi) senaryolarını doğrular.
- `yumruk_acik_alanda_itme_mesafesi_degismez`: Açık alanda eksen boyunca ve çapraz itmelerde itme mesafesinin tam `PUNCH_PUSH_DIST` (`1.5`) olarak korunduğunu doğrular.

## Doğrulama Notu
- İstem gereği terminal / `run_command` kullanılmadı; `cargo test` çalıştırılmadı. Değiştirilen tüm fonksiyonlar ve testler sözdizimi, tip, ödünç alma (borrow) ve sınır koşulları açısından statik olarak gözden geçirildi.
