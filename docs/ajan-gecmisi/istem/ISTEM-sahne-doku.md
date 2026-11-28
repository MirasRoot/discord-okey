# İstem: Gemini dokularını 3D sahneye bağla (Neon, mekanik)

Terminal YOK. Kapsam: `client/src/world.js`, `client/src/world-textures.js`, `client/src/world-batch.js`, `client/src/okey-table3d.js` (yalnız masa keçesi/ahşap malzemesi), `client/src/perf.js` (kalite profiline göre doku boyutu, gerekirse). Oyun mantığı, sunucu, HUD DOKUNMA.

Dokular `client/src/assets/sahne/*.webp` (Vite `new URL('./assets/sahne/x.webp', import.meta.url)` ya da import ile):
- `parke.webp` → salon zemini (tekrarlı, `RepeatWrapping`, uygun repeat; mevcut zemin rengi/doku yerine).
- `kilim_kirmizi.webp`, `kilim_lacivert.webp` → masa altı halılar (okey masaları sırayla, tek parça, tekrarsız; kenarlıklar halı boyutuna otursun, oran 16:9'a yakın — halı geometrisi oranına uydur, gerekirse UV ile kırp).
- `cini_duvar.webp` → çay ocağının arkasındaki duvar paneli (tek parça ya da 2x tekrar).
- `cini_kusak.webp` → duvarların ahşap lambri üstü yatay kuşak (tekrarlı yatay).
- `masa_ahsap.webp` → okey masası ahşap kenarları/ayakları ve çay tezgâhı (tekrarlı).
- `kece_yesil.webp` → okey + bilardo masası yeşil yüzeyi (tekrarlı, ince).
- `tablo_bogaz.webp`, `tablo_galata.webp` → duvarlardaki çerçeveli tablolara (mevcut tablo/çerçeve yerleri; yoksa okey salonu duvarına 2 çerçeve).
- `afis_cay.webp` → çay ocağı yanında dikey poster (oran ~2:3).
- `tv_bekleme.webp` → TV ekranının bekleme görüntüsü (`tvScreen` malzemesi).
- `tabela_zemin.webp` → bölge tabelaları (Okey/Bilardo/Poker/Blackjack/Rulet levhaları) zemini; mevcut yazıyı üstüne CanvasTexture ile koru (yazı okunur kalsın).

Kurallar: `colorSpace = SRGBColorSpace`, `anisotropy` = renderer max'in en çok 4'ü (düşük kalitede 1), mipmap açık; aynı doku tek kez yüklensin (paylaşılan önbellek); birleştirilmiş (batch) geometrilerde UV'ler korunmalı — gerekirse dokulu parçaları batch dışında tut. Çizim çağrısı artışı ≤10. Dokular yüklenmeden önce mevcut renkler görünsün (yükleme hatasında sahne bozulmasın).

Rapor `RAPOR-sahne-doku.md`: hangi doku nereye, çizim çağrısı etkisi. Commit atma.
