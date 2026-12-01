// S5 giriş (intro) yuvası: oyun açılırken kısa, atlanabilir, günde en fazla bir kez gösterilen video.
// Video dosyası yoksa ya da oynatılamazsa sessizce atlanır; oyun açılışını asla engellemez.
import { connectMediaToMusic, resume } from './audio-engine.js';
import { INTRO_MAX_PLAY_MS, INTRO_START_TIMEOUT_MS, INTRO_STORAGE_KEY, INTRO_VIDEO_URL } from './constants.js';

const ISO_GUN = /^\d{4}-\d{2}-\d{2}$/;

// Yerel takvim gününü YYYY-MM-DD olarak döndürür
export function todayISO(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

// İlk girişte ya da kayıtlı gün bugünden farklı/geçersizse göster; aynı gün ise gösterme
export function shouldShowIntro(lastShownISO, today) {
  if (typeof lastShownISO !== 'string' || !ISO_GUN.test(lastShownISO)) return true;
  return lastShownISO !== today;
}

function readLastShown(storage) {
  try {
    return (storage || localStorage).getItem(INTRO_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeLastShown(today, storage) {
  try {
    (storage || localStorage).setItem(INTRO_STORAGE_KEY, today);
  } catch {
    // depolama engelli (Discord iframe); sorun değil
  }
}

// Depolamayı okuyarak bugün için gösterim kararı verir; depolama patlarsa göster
export function shouldShowIntroNow({ storage, now = new Date() } = {}) {
  return shouldShowIntro(readLastShown(storage), todayISO(now));
}

const CSS = `
.intro-overlay{position:fixed;inset:0;z-index:90;background:#000;display:flex;align-items:center;justify-content:center;cursor:pointer;opacity:1}
.intro-overlay[hidden]{display:none}
.intro-overlay video{width:100%;height:100%;object-fit:contain}
.intro-gec{position:absolute;right:20px;bottom:20px;padding:8px 18px;font:600 14px 'Segoe UI',system-ui,sans-serif;color:#fbf1dc;background:rgba(36,21,12,.75);border:1px solid #c9a24a;border-radius:6px;cursor:pointer}
.intro-gec:hover,.intro-gec:focus-visible{background:rgba(58,36,22,.95);color:#f0d78c;outline:none}
`;

// Intro'yu oynatır. Video gerçekten başlarsa gösterim günü kaydedilir. Hiçbir koşulda hata fırlatmaz.
// onKapandi: intro kapandığında ya da hiç gösterilmediğinde tam bir kez çağrılır (ör. ambiyansı başlatmak için).
export function playIntro({ storage, now = new Date(), url = INTRO_VIDEO_URL, onKapandi } = {}) {
  let bildirildi = false;
  const bildir = () => {
    if (bildirildi || typeof onKapandi !== 'function') return;
    bildirildi = true;
    try {
      onKapandi();
    } catch {
      // geri çağrı hatası intro'yu etkilemez
    }
  };
  try {
    if (typeof document === 'undefined') return bildir();
    const today = todayISO(now);
    if (!shouldShowIntro(readLastShown(storage), today)) return bildir();

    const overlay = document.createElement('div');
    overlay.className = 'intro-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Giriş videosu');
    overlay.hidden = true; // video başlayana kadar görünmez; dosya yoksa hiç parlamaz

    const style = document.createElement('style');
    style.textContent = CSS;
    const video = document.createElement('video');
    video.playsInline = true;
    video.preload = 'auto';
    video.disablePictureInPicture = true;
    const gec = document.createElement('button');
    gec.type = 'button';
    gec.className = 'intro-gec';
    gec.textContent = 'Geç';
    overlay.append(video, gec);

    let bitti = false;
    let zamanAsimi = null;
    let sesKes = null;
    let bekcim = null; // oynatma başladıktan sonra takılma emniyeti

    const kapat = () => {
      if (bitti) return;
      bitti = true;
      clearTimeout(zamanAsimi);
      clearTimeout(bekcim);
      window.removeEventListener('keydown', onKey, true);
      overlay.removeEventListener('click', kapat);
      video.removeEventListener('ended', kapat);
      video.removeEventListener('error', kapat);
      video.removeEventListener('playing', basladi);
      try {
        if (sesKes) sesKes();
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // temizlik en iyi çabayla
      }
      overlay.remove();
      style.remove();
      bildir();
    };
    function onKey(e) {
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
        // Oyunun kendi keydown dinleyicisine (Esc = ayarlar vb.) ulaşmasın
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        kapat();
      }
    }
    function basladi() {
      if (bitti) return;
      clearTimeout(zamanAsimi);
      overlay.hidden = false;
      writeLastShown(today, storage);
      // Klavye yalnızca intro gerçekten görünürken yakalanır
      window.addEventListener('keydown', onKey, true);
      // Akış sonsuza dek takılırsa (ended/error gelmezse) kendiliğinden kapat
      if (!bekcim) bekcim = setTimeout(kapat, INTRO_MAX_PLAY_MS); // yalnız ilk başlayışta kurulur
    }

    document.head.appendChild(style);
    document.body.appendChild(overlay);
    overlay.addEventListener('click', kapat);
    video.addEventListener('ended', kapat);
    video.addEventListener('error', kapat);
    video.addEventListener('playing', basladi);
    zamanAsimi = setTimeout(kapat, INTRO_START_TIMEOUT_MS);

    (async () => {
      // Ses bağlamı açılabiliyorsa ses müzik kanalından geçer; açılamazsa video sessiz oynar
      const bekle = new Promise((r) => setTimeout(r, 300));
      await Promise.race([resume(), bekle]).catch(() => {});
      if (bitti) return;
      sesKes = connectMediaToMusic(video);
      video.muted = !sesKes;
      video.src = url;
      try {
        await video.play();
      } catch {
        if (bitti) return;
        video.muted = true;
        await video.play();
      }
    })().catch(() => {
      kapat();
    });
  } catch (err) {
    console.debug('intro atlandı', err && err.name);
    bildir();
  }
}
