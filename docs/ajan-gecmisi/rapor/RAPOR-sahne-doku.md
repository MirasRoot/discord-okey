# Rapor: Sahne Dokularının 3D Sahneye Bağlanması

## Değiştirilen Dosyalar
- `client/src/world-textures.js` — 12 `.webp` sahne dokusu için paylaşılan görsel/doku önbelleği (`imageCache`, `textureCache`), yedek renk/tuval başlatma, `SRGBColorSpace`, mipmap (`LinearMipmapLinearFilter`) ve kalite profiline göre `anisotropy` / azami boyut yönetimi (`setSceneTextureQuality`).
- `client/src/world-batch.js` — Birleştirilmiş geometrilerde UV'leri koruyan ve metrik ölçekleyen `planeGeo`, `StaticBatch.boxUV` ve `StaticBatch.planeUV` yardımcıları.
- `client/src/world.js` — 12 dokunun sahne öğelerine bağlanması ve `world.setTextureQuality(opts)` arayüzü.
- `client/src/perf.js` — Kalite profillerine (`yuksek`, `orta`, `dusuk`) doku `maxAniso` ve `texMaxSize` değerlerinin eklenmesi (`dusuk`: anisotropy `1`, max `512px`; `orta`: `min(4, hwMax)`, max `1024px`; `yuksek`: `min(4, hwMax)`, orijinal boyut) ve `applyQuality` içinde `world.setTextureQuality` çağrısı.
- `client/src/okey-table3d.js` — Değiştirilmedi (okey masası ahşap ve yeşil keçe geometrileri doğrudan `world.js` içinde oluşturulduğu için ek değişiklik gerekmedi).

---

## Doku Eşlemesi (`client/src/assets/sahne/*.webp`)

| Doku | Bağlandığı Sahne Öğesi | Sarma / Tekrar / Oran Ayarı | Yükleme Öncesi / Hata Yedeği |
|---|---|---|---|
| `parke.webp` | Orta salon zemini (`19×35 m`) ve batı kanat zemini (`8×35 m`) | `RepeatWrapping`; orta `6×19`, batı `2.5×19` (batı kanatta hafif koyu ton `0xcfb29e`) | `#7c5334` yedek renk |
| `kilim_kirmizi.webp` | Okey masası yuvaları (çift dizin: 0, 2) + batı lounge (90° döndürülmüş) + giriş paspası (`InstancedMesh`) | `ClampToEdgeWrapping` (tek parça), `6.4×4.1 m` düzlem, uç saçak kenarı için UV kırpma (`repeat 0.95×0.99`, `offset 0.025, 0.005`) | `#9e2f25` yedek renk |
| `kilim_lacivert.webp` | Okey masası yuvaları (tek dizin: 1, 3) + TV köşesi halısı (`InstancedMesh`) | `ClampToEdgeWrapping` (tek parça), `6.4×4.1 m` düzlem, aynı UV kenarlık hizalaması | `#1f2f4a` yedek renk |
| `cini_duvar.webp` | Çay ocağı arkası duvar paneli (`4.6×1.02 m`, kuzey duvarı) | `wrapS: RepeatWrapping`, `wrapT: ClampToEdgeWrapping`, `repeat 2×1` | `#d9e3e8` yedek renk |
| `cini_kusak.webp` | 4 iç duvarın ahşap lambri üstü yatay kuşağı (`y = 1.14–1.56 m`, `h = 0.42 m`) | `wrapS: RepeatWrapping`, `wrapT: ClampToEdgeWrapping`, `planeUV` ile duvar başına `21×1` tekrar (4 duvar tek batch mesh) | `#dce6eb` yedek renk |
| `masa_ahsap.webp` | Okey masaları ahşap kenar/ayak/kayıtları + semaver çay tezgâhı gövde ve ön panelleri | `RepeatWrapping`, `StaticBatch.boxUV` ile metrik ölçek (`1.6×0.9 m`), `vertexColors: true` | `C.woodDark` (`0x4a2d1a`) yedek renk |
| `kece_yesil.webp` | Okey masaları (`2.58×2.58 m`) + bilardo masası (`1.36×2.56 m`) yeşil yüzeyi | `RepeatWrapping`, `StaticBatch.boxUV` ile ince tekrar (`0.8×0.45 m`) | `C.felt` (`0x1f6e3c`) yedek renk |
| `tablo_bogaz.webp` | Kuzey duvarı duvar saati altı sol çerçeveli tablo (`1.60×0.90 m`, 16:9) | `ClampToEdgeWrapping`, ahşap + pirinç çerçeve `wallBatch.north` içinde, hafif `emissiveIntensity: 0.22` | `0x6d7b5a` yedek renk |
| `tablo_galata.webp` | Kuzey duvarı duvar saati altı sağ çerçeveli tablo (`1.60×0.90 m`, 16:9) | `ClampToEdgeWrapping`, ahşap + pirinç çerçeve `wallBatch.north` içinde, hafif `emissiveIntensity: 0.22` | `0x45607a` yedek renk |
| `afis_cay.webp` | Çay ocağı sol yanında dikey poster (`0.90×1.35 m`, 2:3 oran, `x = -3.45`) | `ClampToEdgeWrapping`, ahşap çerçeve `wallBatch.north` içinde, hafif `emissiveIntensity: 0.22` | `0xd8bd97` yedek renk |
| `tv_bekleme.webp` | Kuzey duvarı TV ekranı (`tvScreen`, `4.2×2.36 m`, 16:9) | `ClampToEdgeWrapping`, mevcut `MeshBasicMaterial` üzerinde bekleme görüntüsü | Mevcut `KAHVEHANE TV` tuvali |
| `tabela_zemin.webp` | Tüm `makeTextSign` tabelaları (`BİLARDO`, `POKER`, `BLACKJACK`, `RULET`, `KAHVEHANE`, `ÇAY OCAĞI`) | Tek kez yüklenen görsel, her tabela `CanvasTexture`'ına oran-koruyarak çizilir + okunurluk perdesi ve koyu konturlu mevcut parlak yazı üstte korunur | Mevcut koyu zeminli tabela tuvali |

---

## Çizim Çağrısı Etkisi

| Bileşen | Önce | Sonra | Fark |
|---|---:|---:|---:|
| Salon zeminleri (`parke.webp` orta/batı + doğu halı) | 3 | 3 | `0` |
| Masa altı & salon kilimleri (`kilim_kirmizi` + `kilim_lacivert`) | 1 (`InstancedMesh`) | 2 (`InstancedMesh`) | `+1` |
| Çay ocağı arkası çini paneli (`cini_duvar.webp`) | 1 | 1 | `0` |
| 4 duvar lambri üstü çini kuşak (`cini_kusak.webp`, tek batch) | 0 | 1 | `+1` |
| Okey masası ahşap + çay tezgâhı (`masa_ahsap.webp`, tek batch) | 0 (eski `matte`/`gloss`) | 1 | `+1` |
| Okey + bilardo masası yeşil keçe (`kece_yesil.webp`, tek batch) | 0 (eski `matte`) | 1 | `+1` |
| Kuzey duvarı tabloları (`tablo_bogaz`, `tablo_galata`; çerçeveler batch) | 0 (eski `wallBatch`) | 2 | `+2` |
| Çay ocağı yanı dikey afiş (`afis_cay`; çerçeve batch) | 0 | 1 | `+1` |
| TV bekleme ekranı (`tv_bekleme.webp`) | 1 | 1 | `0` |
| Bölge & salon tabelaları (`tabela_zemin.webp` + `CanvasTexture`) | 6 | 6 | `0` |
| **Toplam Net Çizim Çağrısı Artışı** | | | **`+7` (≤ 10 sınırının altında)** |

---

## Kurallara Uyum Özeti
- **Renk uzayı & filtreleme:** Tüm sahne dokuları ve tabela `CanvasTexture`'ları `THREE.SRGBColorSpace`, `generateMipmaps = true`, `LinearMipmapLinearFilter` ile yapılandırıldı.
- **Anisotropy & kalite:** `perf.js` üzerinden `renderer.capabilities.getMaxAnisotropy()` en çok `4` ile sınırlandı (`dusuk` kalitede `1`), ayrıca düşük/orta kalitede büyük dokular tek seferlik bellek-içi ölçeklemeyle (`512px` / `1024px`) hafifletilir.
- **Tekil yükleme önbelleği:** Her `.webp` dosyası `imageCache` üzerinden yalnızca 1 kez indirilir; aynı ayarlı doku istekleri `textureCache` üzerinden aynı `THREE.Texture` nesnesini paylaşır.
- **Hata/yükleme dayanıklılığı:** Dokular başlangıçta `2×2` yedek renk (veya mevcut TV/tabela) tuvaliyle bağlanır; görsel yüklenene kadar veya yükleme hatasında sahne mevcut renkleriyle sorunsuz çalışır.
- **Doğrulama notu:** Terminal kullanımı yasak olduğundan derleme/tarayıcı testi çalıştırılmadı; tüm değiştirilen dosyalar statik olarak gözden geçirildi.
