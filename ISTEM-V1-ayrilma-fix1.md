# İstem: #6 ayrılma fix1 (red-team bulguları)

Terminal YOK. Kapsam: `server-rs/src/{world.rs,main.rs,discord.rs}` (+ testler). Mevcut testler geçmeli.

1. **(orta) Tek eksik yanıtla bozma + bağlı oyuncunun hayalet kalması** (`world.rs` ~309-342 `reconcile_discord_participants`, ~1515 `remove_player`; `main.rs` `spawn_participant_check` `Err(NotInInstance) => reconcile(&[])`):
   - Okey masasında oturan oyuncu yalnız **arada ≥2 sn olan iki ardışık kontrolde de** listede yoksa "ayrıldı" sayılır (ilk eksik görülüşte oyuncu başına zaman damgası tut; ikinci kontrolü otomatik planla; arada listede görünürse sıfırla).
   - `NotInInstance` / 404 tek başına "herkes ayrıldı" sayılmaz: aynı iki-ardışık kuralı oda için uygulanır.
   - Bozulmada oyuncu hâlâ bağlıysa (`conn_id` var) önce mevcut kick yolu ile soketini kapat (istemciye anlaşılır kapanış nedeni, ör. `join_hata`/`kicked` mevcut mesajı), sonra kaldır. Hayalet istemci kalmasın.
2. **(düşük) Paylaşılan kota DoS** (`discord.rs` ~355-382, `fetch_instance_participants`): katılımcı kontrolü için küresel kovadan ayrı küçük pay (ör. en çok 3 istek/sn, ayrı kova) kullan; bu route'un 429'u (`always_trip`) yalnız bu route'u `Retry-After` kadar askıya alsın, küresel devreyi (join/token/verify_instance) açmasın.
3. **(düşük) Atlanan kontrolün tekrarı** (`main.rs` `Err(err) => eprintln`): Busy/Upstream/devre açık ise debounce aralığı sonrası tek bir izleyen deneme planla (sonsuz döngü yok; en çok 1 tekrar).

Testler: ilk eksik → bozulma yok; 2 sn sonra yine eksik → bozulma; arada görünür → sıfırlanır; 404 tek sefer → bozulma yok; bağlı oyuncu bozulunca soketine kick gider; katılımcı route 429'u join yolunu Busy yapmaz.

Rapor `RAPOR-V1-ayrilma-fix1.md` kısa. Commit atma.
