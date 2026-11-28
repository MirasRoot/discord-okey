# SPEC M3 — Okey 3D masa + gerçek taş hissi

Kaynak: tasarım ajanı (Sonnet), 2026-11-24. Miraç geri bildirimi: "UI çok yer kaplıyor, 3D'deysek masa üstünde görelim" ve "okey gibi hissettirmiyor, Minecraft bloğu taşır gibi".

## (a) Mimari
**Sunucu değişikliği GEREKMEZ.** `net.js` dokunulmaz. Mevcut `okey_durum`/`okey_hata`/`okey_bitti`/`okey_iptal` ve hamle JSON'ları aynen.

Modüller (`client/src/`):
- `okey-ui.js` (KALIR, controller): durum + mantık. `createOkeyUI({send, showToast, onStand})` imzası ve main.js'in çağırdığı API korunur: `syncTable, handleOkeyDurum, handleOkeyHata, handleOkeyBitti, handleOkeyIptal, resetOnDisconnect, requestSync, requestStand, setSpectating, isSpectating, hasActiveGame, closeModal`. Saf fonksiyonlar (`evalSeri/evalPer/evalCift/evalDizi`, `isOkeyTile`, `sortRackAsSeri/Cift`, `canMeldTileToTableSet`) ve state (`rackSlots`, `selectedIds`, `draftGroups`, `pendingMeldTimers`, `attemptDiscard`, `attemptMeldToTable`, `evaluateDraftOpening`, `handleCreateDraftGroup`, `handleOpenMelds`, `handleNewMeld`, `openConfirmModal`) aynen kalır. Değişen: `renderGame` DOM üretmek yerine renderer'a `viewModel` verir.
- `okey-table3d.js` (YENİ): `createOkeyTable3D({scene, camera, domElement, onIntent})` → `{group, update(viewModel, dt), setSeatedView(bool), dispose(), pick(clientX, clientY)}`. Yalnız çizim + raycast, kural yok. Kullanıcı niyeti `onIntent({type, ...})` ile controller'a.
- `okey-tiles.js` (YENİ): taş geometri/materyal/doku fabrikası (`getTileGeometry()`, `getTileMaterial(kind)`, `getFaceTexture(renk, sayi)`, `createTileMesh(ft, okey)`), ıstaka mesh'i, tween yardımcıları.
- `okey-hud.js` (YENİ): ince DOM HUD (`#okey-hud`), yalnız `textContent`, `innerHTML` YOK.
- `okey-sound.js` (YENİ): WebAudio sentezi (ses dosyası yok).
- `main.js`: table3d oluşturur, `animate` içinde `update(vm, dt)`. Oturunca kamera pozu (b). Okey nesnesi üstünde başlayan `mousedown` kamera sürüklemesini başlatmaz (`pick()` null değilse). Oturmuşken kamera fareyle dönmez (en fazla hafif parallax).

**Veri akışı:** `okey_durum` → `okeyUI.handleOkeyDurum` (mevcut) → `okeyUI.buildViewModel()` (YENİ, saf) → her karede `table3d.update(vm)`.
`vm`: `seats[4]` `{occupied, isMine, name, handCount, openType, lastDiscard, discardCount, isTurn, away}`; `myRack` (26 yuva, TasId|null); `tilesById` Map; `okey`; `gosterge [id, deger]`; `desteSayisi`; `meldler` (masa_dizileri); `selectedIds`; `draftGroups`; `canDraw`, `canPlay`, `leftPendingId`; `phase: 'lobby'|'game'|'spectate'`.
Renderer taş mesh'lerini `Map<TasId, Mesh>` havuzuyla yönetir, diff yapar; hedef konum değişince tween, ışınlanma yok.

**Eski DOM:** lobi ve puan defteri küçük kart olarak kalır; `#okey-root.okey-game` büyük panel kaldırılır. Defter `#okey-scorebook` katlanır, HUD'da "Defter" düğmesi. `renderScorebook()` aynen.

## (b) Yerleşim
Masa merkezi `(0, -2)`, 2.2 x 2.2, çuha üstü `TABLE_Y = 0.88`, kullanılabilir 1.98 x 1.98 (world.js'ten doğrula).
Koltuklar: S0 `(0,-3.65)` ry 0; S1 `(1.65,-2)` ry -π/2; S2 `(0,-0.35)` ry π; S3 `(-1.65,-2)` ry π/2 (server-rs/src/world.rs SEATS ile doğrula).
Her koltuk için `seatGroup` (merkezde, koltuğa dönük döndürülmüş); yerel +z = merkezden oyuncuya. **Yön işaretini 4 koltukta görsel doğrula** (rotation.y = ry veya ry+π).
Yerel koordinatlar:
- Istaka: 1.10 x 0.05 x 0.17, merkez `(0,0,0.78)`, ~12° geriye yatık; 2 sıra: alt `z=0.84`, üst `z=0.72` (+0.035 y).
- Taş: 0.074 x 0.100 x 0.026; `pitch=0.080`; `slotPos(i)`: `col=i%13, row=floor(i/13)`, `x=(col-6)*0.080`, `z=0.84-row*0.12`, `y=rackTopY+0.05+row*0.035`.
- Rakip ıstakası: aynı ıstaka, `el_sayilari` kadar taş sırtı (InstancedMesh).
- Atık yığını: oyuncunun sağı `(0.62,0,0.55)`, üstte `son_atiklar[seat]` yüzü yukarı, altta en çok 12 görünür taş (+0.004 y, sabit küçük sapma). "Soldan al" için sol komşu indeksi: okey-ui.js'deki mevcut mantığı aynen kullan, tahmin etme.
- Deste: merkez `(0.18,0,0)` yüzü kapalı istif (yükseklik `min(5, ceil(deste/10))`); gösterge yüzü açık `(-0.16,0,0)`.
- Açılmış diziler: her sahibin önünde `x∈[-0.55,0.55], z≈0.34`, ölçek 0.78, aralık 0.062, aynı sahibin sonraki dizisi 0.10 geride; sıra için mevcut `orderTableMeldTiles`. Sığmazsa ölçek 0.65.
- İsim etiketi: Sprite (CanvasTexture) `(0,0.25,0.95)`; sıra kimdeyse parlar; away ise "(uzakta)".
**Kamera (oturunca):** seatGroup yerelinde `pos=(0,1.48,1.62)`, `lookAt=(0,TABLE_Y,0.15)`, FOV 62'ye lerp; S0 için dünya ≈ pos `(0,1.48,-3.62)`, hedef `(0,0.88,-2.15)`. Istaka ekranın alt-ortası (~%35), deste/gösterge ortada. Mevcut `damp = 1-exp(-8dt)` geçişi. Kalkınca eski kamera. İzleyici: masaya ~45° yukarıdan, eller sırt.

## (c) Taş görsel tarifi (Paket B)
- Geometri: paylaşılan `RoundedBoxGeometry(0.074,0.100,0.026,3,0.004)` (`three/examples/jsm/geometries/RoundedBoxGeometry.js`); ön yüze `PlaneGeometry(0.060,0.082)` decal çocuk `z=+0.0132`, `polygonOffset`.
- Gövde: `MeshStandardMaterial({color:0xF3EAD3, roughness:0.38, metalness:0})` (fildişi). Arka: `0xE6DBBE` ince çerçeve.
- Doku atlası: tek CanvasTexture 1024x2048, 53 hücre (4 renk x 13 + sahte okey), hücre 128x160; 53 ayrı UV'li küçük PlaneGeometry cache (tek materyal, tek doku). `anisotropy=4`, `SRGBColorSpace`, mipmap.
- Çizim: zemin `#F3EAD3`; sayı `bold 78px Georgia, serif` ortada, altında aynı renkte küçük daire (r=9). Renkler: Sarı `#E0A800`, Mavi `#1F5FBF`, Siyah `#222222`, Kırmızı `#C62828`. Sahte okey: yeşil `#2E7D32` halka içinde küçük yıldız.
- Kabartma: aynı çizimin gri tonlu bump atlası (zemin `#808080`, sayı `#000000`, 0.6px bulanık), `bumpScale≈1.2`.
- Okey taşı: normal yüz + hafif yeşil emissive (`0x2E7D32`, 0.08) (`isOkeyTile`).
- Istaka (ahşap): `RoundedBoxGeometry(1.14,0.045,0.30,2,0.01)`, `0x7A4B25`, roughness 0.62; arka duvar 0.05, ön dudak 0.02; -12° X; 256x256 gürültü bump ile damar.
- Gölge: kendi taşlarım + atık üstü + diziler cast, çuha receive; rakip sırtları cast etmez; masa etrafı 3x3 m ortho, 1024 map.

## (d) Etkileşim (Paket A)
Raycast `pointerdown/move/up` (dokunmatik uyumlu). Hedefler: kendi taşlarım (`userData.tasId, slot`), 26 görünmez yuva plane'i, deste, sol komşunun atık yığını, kendi atık bırakma bölgesi (0.30x0.30 şeffaf plane), açılmış dizi kutuları (`userData.masaDizi`). Düğmeler HUD'da (DOM).
Durumlar `IDLE→PRESSED→DRAGGING` (6 px veya 150 ms).
- Taşa tıklama: `selectedIds` aç/kapa, seçili taş +0.025 y. Aynı taşa 350 ms içinde çift tık: `attemptDiscard` → `{"At":{"tas":id}}`.
- Istaka içi sürükleme: taş masa düzleminde imleci izler (+0.04 y); bırakınca en yakın yuva, mevcut `rackSlots` takas mantığı (okey-ui.js'deki drop işleyicisinin fonksiyonu); sunucuya gitmez.
- Atık bölgesine sürükleme: `attemptDiscard` (mevcut onay/ceza modalları aynen).
- Dizi kutusuna sürükleme: `attemptMeldToTable` → `Isle` (80 ms çoklu işle sınırı aynen).
- Desteye tık: `DestedenCek`; sol atığa tık: `SoldanAl`; bekleyen soldan taş varsa HUD'da "Geri bırak (+101)" → `SoldanGeriBirak` (onaylı, mevcut).
- HUD: Seri diz / Çift diz / Grup yap / Aç / Yeni dizi / Kalk / Defter / Ses → mevcut işleyiciler (`requestStand` onaylı kalkış dahil). Taslak grup taşları ıstakada ince renkli çerçeve + grup numarası.
- Esc / sağ tık: seçimi temizle, sürüklemeyi iptal, taş yuvasına döner. Esc'in mevcut sırası (modal → izleme → onaylı kalkış) korunur.
- İzleyici: etkileşim kapalı.

## (e) Animasyon ve ses (Paket B)
Mini tween (`tweenTo(obj,target,ms,ease)`, easeOutCubic, kütüphane yok). Süreler: yuvaya kayma 140 ms; seçim 90 ms; desteden ıstakaya 320 ms (yay +0.12 y); atma 280 ms (hafif dönme ≤ π/8); rakip atması 280 ms; dizi açılışı 200 ms, 40 ms kademeli. Tween sürerken yeni hedef → mevcut konumdan yeni tween.
Ses (`okey-sound.js`): tek AudioContext, ilk pointerdown'da `resume()`. "Tık": 25 ms beyaz gürültü → bandpass 1800 Hz Q 1.2, gain 0.35→0 üstel + 80 ms triangle 520→260 Hz gain 0.12. Yerleştirme 0.6x, atma tam, çekme bandpass 2400, açma 3 tık 60 ms arayla, seçim 12 ms çok hafif. HUD'da sessiz düğmesi (`localStorage`, try/catch).

## (f) Performans
Draw call ≤ 120, üçgen ≤ 60k. Ortak geometri/materyal; rakip sırtları, deste, atık yığınları InstancedMesh; tekil mesh yalnız kendi taşlarım + masadaki diziler. RoundedBox segments 3 (mobilde 2). Atlaslar başlangıçta bir kez üretilir. `update()` içinde yeni nesne yok; vm imzası değişmediyse diff atlanır. `setPixelRatio(min(dpr,1.5))`. Ortalama 30 fps altına düşerse gölge kapanır.

## (g) Paketler
**PAKET A — 3D masa + etkileşim (2D panelle işlevsel eşdeğerlik)**
1. `okey-ui.js`: `buildViewModel()` (saf); durum türetmeleri buraya.
2. `okey-tiles.js`: geçici basit taş mesh'i (Box + canvas yüz dokusu, okunur sayı/renk), `slotPos`, koltuk yerel çerçeve yardımcıları.
3. `okey-table3d.js`: seatGroup'lar, ıstakalar, rakip sırtları, deste/gösterge, atık yığınları, diziler, isim etiketleri; `update(vm)`.
4. `main.js`: table3d kurulumu + animate; `world.js`'teki dekoratif ıstaka/taş yığınını oyun aktifken gizle.
5. Kamera: oturunca poz, izleyici pozu, kalkınca geri; kamera sürükleme çakışmasını çöz.
6. `okey-hud.js` + `index.html` CSS: `#okey-hud` (üst orta: sıra kimde, okey; alt: düğmeler). Büyük 2D paneli kaldır; lobi + defter küçük kart.
7. Raycast etkileşimi (d) → `onIntent` → controller.
8. 4 koltuk yönü, izleyici, `requestSync`, `okey_bitti`/`okey_iptal` temizliği, `resetOnDisconnect`. Eski 2D oyun çizim kodunu sil.
**PAKET B — His**
1. RoundedBox + materyal + atlas + bump, geometri cache.
2. Ahşap ıstaka + doku, deste/atık yığın detayı.
3. Tween'ler (e).
4. `okey-sound.js` + sessiz düğmesi.
5. Gölgeler, sıra ışığı, okey vurgusu.
6. Performans: instancing, dinamik kalite düşürme.

## (h) Riskler
- Koltuk yön işaretleri tahmin; görsel test şart.
- okey-ui.js sürükle-bırak, `syncRackWithHand`, `renderGame` kısımları dikkatle okunmalı (`lastHandKey`, `pendingMeldTimers` yarışları).
- Dokunmatik: taş isabet kutusu 1.3x.
- Discord iframe WebAudio: ilk jestte `resume()`.
- Çuha alanı dar; dizi ölçeği 0.65–0.78 ince ayar isteyebilir.
- Lobi DOM kartında kalır.
