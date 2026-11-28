# Rapor: Ayarlar / Yönetici Paneli İki Sütun Ayrımı

## Özet
ESC ayarlar paneli, yönetici (`ben_admin === true`) kullanıcılar için iki sütunlu (**solda Ayarlar, sağda Yönetici Paneli**) kahvehane düzenine geçirildi; yönetici olmayan kullanıcılar için mevcut tek sütun genişliği (`min(440px, 92vw)`) korundu. `F9` kısayolu doğrudan paneli açıp yönetici sütununa odaklanacak şekilde güncellendi.

## Değiştirilen Dosyalar

1. **`client/src/settings.js`**
   - `.settings-card` içine `.settings-columns` kapsayıcısı eklendi: solda `.settings-col-main` (`Ayarlar` başlığı + ayar listesi), arada `.settings-col-divider` (ince dikey pirinç ayraç), sağda `extraSectionEl` (`Yönetici Paneli`). Alt tarafta sabit `.okey-modal-actions.settings-footer` (`Kapat (Esc)`) bırakıldı.
   - Yönetici durumu `extraSectionEl` üzerindeki `.hidden` sınıfından hem `sync()` sırasında hem de `MutationObserver` ile izlenerek `.settings-card.has-admin` sınıfı ve `aria-label` otomatik senkronlandı.
   - Genişlik ve yükseklik bütçesi:
     - Yönetici değilken: `width: min(440px, 92vw)` (mevcut tek sütun genişliği).
     - Yönetici iken (`>= 900px`): `width: min(860px, 94vw)`, sütunlar eşit genişlik (`flex: 1 1 0`) ve aralarında ince dikey pirinç ayraç (`linear-gradient(180deg, transparent, rgba(201,162,74,0.65), ...)`).
     - Yükseklik: `max-height: min(92vh, 680px)` + `overflow: hidden`. Sol ayarlar sütunu ~542 px toplam kart yüksekliğiyle 1280×720 (`92vh ≈ 662px`) ve 1920×1080 (`680px`) çözünürlüklerinde dış kaydırma çıkarmadan sığar.
   - Dar ekran (`@media (max-width: 899px)`): kart tek sütun genişliğine (`min(440px, 92vw)`) döner, `.settings-columns` dikey (`flex-direction: column`) dizilir, pirinç ayraç yatay çizgiye dönüşür ve kart bütün olarak kayar.
   - `open({ focusAdmin })`, `openAdmin()` ve `toggleAdmin()` eklendi; sol sütuna tıklama/odaklanmada yönetici odak vurgusu temizlenir.

2. **`client/src/admin.js`**
   - Görsel dil `settings.js` ve `client/index.html` kahvehane belirteçleriyle (`--kh-serif`, `--kh-brass`, `--kh-brass-hi`, `--kh-brass-lo`, `--kh-cream`, `--kh-muted`, `--kh-cini-hi`) eşitlendi:
     - Başlık (`.okey-modal-title.admin-title`), sol sütundaki `Ayarlar` başlığıyla aynı yatay hizada sabitlenir.
     - Alt başlıklar (`.admin-subtitle`: `Masalar`, `Oyuncular`, `Engelli Hesaplar`), `.settings-group` ile aynı serif pirinç başlık ve yatay pirinç çizgi dilini kullanır.
     - Satırlar (`.admin-row`) `.settings-row` ile aynı yüzey/kenarlık tonlarına uyarlandı.
   - Kabuk (`.admin-title` + `.admin-body`) ayrı tutuldu; `sync()` yalnızca `.admin-body` içeriğini yeniler, kaydırma konumunu (`scrollTop`) ve klavye odağını korur. Yönetici yetkisi kapanınca (`setAdmin(false)`) kök tamamen temizlenir (`replaceChildren()`).
   - Yalnız sağ sütun içi kaydırma: `.admin-body` (`flex: 1 1 auto; min-height: 0; overflow-y: auto`) ince pirinç kaydırma çubuğuyla yalnızca yönetici listesi uzadığında kendi içinde kayar. `< 900px` altında `overflow: visible` ile alt alta akışa geçer.
   - `focus()` ve `clearFocus()` eklendi: `F9` ile yönetici sütununa `.admin-focused` pirinç vurgu uygulanır, ilk etkin denetime (yoksa bölge köküne `tabIndex = -1`) klavye odağı verilir ve dar ekranda görünür alana kaydırılır (`scrollIntoView`).
   - Güvenlik kuralı korundu: hiçbir yerde `innerHTML` kullanılmadı.

3. **`client/src/main.js`** (en az değişiklik — 3 satır)
   - `createSettingsPanel` çağrısına `onFocusExtra: () => adminPanel.focus()` ve `onClearExtraFocus: () => adminPanel.clearFocus()` eklendi.
   - `F9` tuşu `settingsPanel.toggle()` yerine `settingsPanel.toggleAdmin()` çağıracak şekilde güncellendi:
     - Panel kapalıysa doğrudan açar ve yönetici sütununa odaklar.
     - Panel açık ama odak yönetici sütununda değilse (ör. `ESC` ile açıldıysa) yönetici sütununa odaklar.
     - Odak zaten yönetici sütunundaysa paneli kapatır.

4. **`client/index.html`** ve sunucu dosyaları
   - Ayarlar ve yönetici panelinin tüm CSS kuralları kendi modüllerinde (`ensurePanelStyles`, `ensureAdminStyles`) tanımlı olduğu ve `client/index.html`'deki `:root` kahvehane değişkenleri ile `.okey-modal-card` / `.okey-modal-title` kurallarıyla tam uyumlu çalıştığı için `client/index.html`'de ve sunucu tarafında değişiklik yapılmadı.

## Doğrulama Notu
- Terminal kullanımı istem gereği kapalı olduğundan derleme/test komutu çalıştırılmadı.
- Tüm değiştirilen dosyalar satır satır gözden geçirildi: sözdizimi, `innerHTML` yasağı, 1280×720 / 1920×1080 yükseklik bütçesi, `<900px` medya sorgusu, `F9` odak akışı ve `MutationObserver` ile yönetici yetkisi geçişleri doğrulandı.
