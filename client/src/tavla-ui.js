// Tavla HUD: 2D DOM katmanı (sıra, zarlar, Zar At, kalan zarlar, maç puanı, süre, gele, oyun/maç sonu).
// Güvenlik: innerHTML kullanılmaz; bütün kullanıcı metinleri textContent ile yazılır.
// Mesajlar enjekte edilen send(msg) ile gider. Tipler taslaktır; sunucu entegrasyonunda eşlenecek.
import { computeRemainingSeconds, createClockAnchor } from './okey-flow.js';
import { BEYAZ, SIYAH, gorunumuCevir, rakipRenk, zarAdi } from './tavla-flow.js';
import {
  TAVLA_RULES_SHORTCUT_CODE,
  TAVLA_RULES_SHORTCUT_LABEL,
  createTavlaRulesPanel,
} from './tavla-kurallar.js';

export const TAVLA_MSG = Object.freeze({
  OTUR: 'tavla_otur', // { t, masa, koltuk }
  KALK: 'tavla_kalk', // { t }
  ZAR: 'tavla_zar', // { t }
  HAMLE: 'tavla_hamle', // { t, hamle: { kaynak, hedef, zar } }
  HAZIR: 'tavla_hazir', // { t }
  START: 'tavla_start', // { t, hedef: 3 | 5 | 7 }
});

export const TAVLA_HEDEFLER = Object.freeze([3, 5, 7]);
export const TAVLA_VARSAYILAN_HEDEF = 5;
const GELE_SURE_MS = 2600;
const OYUN_SONU_SURE_MS = 6000;
const ACIL_SANIYE = 10;

export function bitisTuruEtiketi(tur) {
  if (tur === 'Mars') return 'Mars';
  if (tur === 'KatmerliMars') return 'Katmerli Mars';
  return 'Normal';
}

/** Kullanılmış ve kalan zarlar: [{ deger, kullanildi }] (çiftte 4 adet). */
export function zarCipleri(zarlar, kalanZarlar) {
  if (!Array.isArray(zarlar) || zarlar.length !== 2) return [];
  const hepsi = zarlar[0] === zarlar[1] ? [zarlar[0], zarlar[0], zarlar[0], zarlar[0]] : [...zarlar];
  const kalan = [...(kalanZarlar || [])];
  // Kalanları sondan eşle: kullanılanlar başta görünür
  const sonuc = hepsi.map((d) => ({ deger: d, kullanildi: true }));
  for (let i = sonuc.length - 1; i >= 0; i--) {
    const j = kalan.indexOf(sonuc[i].deger);
    if (j >= 0) {
      sonuc[i].kullanildi = false;
      kalan.splice(j, 1);
    }
  }
  return sonuc;
}

/** Zar At düğmesi gösterilsin mi. */
export function zarAtilabilir(model) {
  return !!model && model.benimSiram && !model.zarlar && !model.bitis && !model.macKazanani;
}

/** Açılış zarı aşamasında yerel oyuncu kendi tek zarını atabilir mi. */
export function acilisZarAtilabilir(model, acilis) {
  if (!model || !model.benimRengim || !acilis || typeof acilis !== 'object') return false;
  if (model.bitis || model.macKazanani) return false;
  const benimZar = model.benimRengim === BEYAZ ? acilis.beyaz : acilis.siyah;
  return benimZar == null;
}

const STYLE_ID = 'tavla-hud-styles';

function stilleriEkle() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = `
    .tavla-hud { position: fixed; inset: 0; pointer-events: none; z-index: 22;
      font-family: system-ui, 'Segoe UI', sans-serif; color: var(--kh-cream, #fbf1dc); }
    .tavla-panel {
      background-color: var(--kh-wood-2, #24150c);
      background-image: linear-gradient(180deg, rgba(255, 226, 170, 0.08), rgba(0, 0, 0, 0.22)),
        linear-gradient(180deg, var(--kh-wood-1, #3a2416), var(--kh-wood-2, #24150c));
      border: 1px solid var(--kh-brass, #c9a24a);
      box-shadow: inset 0 0 0 1px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,236,190,0.28), 0 8px 22px rgba(0,0,0,0.5);
    }
    .tavla-top { position: fixed; top: 10px; left: 50%; transform: translateX(-50%);
      display: flex; align-items: center; gap: 10px; padding: 5px 10px 5px 12px; border-radius: 12px;
      max-width: calc(100vw - 24px); pointer-events: auto; }
    .tavla-top.my-turn { border-color: var(--kh-brass-hi, #f0d78c);
      box-shadow: inset 0 0 0 1px rgba(0,0,0,0.55), 0 0 0 2px rgba(95,179,230,0.55), 0 8px 22px rgba(0,0,0,0.5); }
    .tavla-dot { width: 8px; height: 8px; border-radius: 50%; flex: 0 0 auto; border: 1px solid #c9a24a; }
    .tavla-dot.Beyaz { background: #e2c294; } .tavla-dot.Siyah { background: #3d2214; }
    .tavla-turn { font-family: var(--kh-serif, Georgia, serif); font-weight: 700; font-size: 1.02rem;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 240px; }
    .tavla-sep { width: 1px; align-self: stretch; margin: 3px 0;
      background: linear-gradient(180deg, transparent, var(--kh-brass-lo, #7a5a22), transparent); }
    .tavla-dice { display: flex; align-items: center; gap: 4px; }
    .tavla-die { width: 22px; height: 22px; border-radius: 5px; display: inline-flex; align-items: center;
      justify-content: center; background: #f4ecdc; color: #1c120a; font-weight: 800; font-size: 0.85rem;
      box-shadow: inset 0 -2px 0 rgba(0,0,0,0.2); font-variant-numeric: tabular-nums; }
    .tavla-die.used { opacity: 0.32; }
    .tavla-zar-adi { font-family: var(--kh-serif, Georgia, serif); font-style: italic; font-size: 0.86rem;
      color: var(--kh-brass-hi, #f0d78c); white-space: nowrap; }
    .tavla-score { font-family: var(--kh-serif, Georgia, serif); font-size: 0.82rem; color: var(--kh-muted, #d8c4a0);
      white-space: nowrap; font-variant-numeric: tabular-nums; }
    .tavla-timer { width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center;
      border-radius: 50%; background: radial-gradient(circle at 35% 30%, #2f7d52, #173f29 72%);
      border: 2px solid var(--kh-brass, #c9a24a); font-weight: 800; font-size: 0.95rem; font-variant-numeric: tabular-nums; }
    .tavla-timer.urgent { background: radial-gradient(circle at 35% 30%, #c2402f, #7a1d16 72%); }
    .tavla-timer.paused { background: radial-gradient(circle at 35% 30%, #6b6b6b, #3a3a3a 72%); opacity: 0.85; }
    .tavla-bottom { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%);
      display: flex; gap: 8px; padding: 6px; border-radius: 12px; pointer-events: auto; }
    .tavla-btn { font: inherit; font-weight: 700; font-size: 0.9rem; padding: 7px 14px; border-radius: 8px;
      cursor: pointer; color: #2a1a08; border: 1px solid #7a5a22;
      background: linear-gradient(180deg, var(--kh-brass-hi, #f0d78c), var(--kh-brass, #c9a24a)); }
    .tavla-btn:disabled { opacity: 0.5; cursor: default; }
    .tavla-btn:focus-visible { outline: 2px solid var(--kh-cini-hi, #5fb3e6); outline-offset: 2px; }
    .tavla-btn.secondary { background: rgba(255,255,255,0.08); color: var(--kh-cream, #fbf1dc); border-color: #7a5a22; }
    .tavla-btn.secili { box-shadow: 0 0 0 2px var(--kh-cini-hi, #5fb3e6); }
    .tavla-kbd { margin-left: 6px; font-size: 0.72rem; padding: 0 4px; border-radius: 3px;
      border: 1px solid rgba(42,26,8,0.5); }
    .tavla-btn.secondary .tavla-kbd { border-color: rgba(201,162,74,0.45); color: var(--kh-muted, #d8c4a0); }
    .tavla-rules-btn[aria-pressed='true'] { color: var(--kh-brass-hi, #f0d78c);
      border-color: var(--kh-brass-hi, #f0d78c); filter: brightness(1.2); }
    .tavla-toast { position: fixed; top: 64px; left: 50%; transform: translateX(-50%); padding: 8px 18px;
      border-radius: 10px; font-family: var(--kh-serif, Georgia, serif); font-weight: 700; font-size: 1.05rem;
      color: var(--kh-brass-hi, #f0d78c); }
    .tavla-card { position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%);
      width: min(420px, calc(100vw - 24px)); padding: 16px; border-radius: 14px; display: flex;
      flex-direction: column; gap: 10px; align-items: center; text-align: center; pointer-events: auto; }
    .tavla-card-title { font-family: var(--kh-serif, Georgia, serif); font-size: 1.2rem; font-weight: 700;
      color: var(--kh-brass-hi, #f0d78c); }
    .tavla-card-sub { font-size: 0.9rem; color: var(--kh-muted, #d8c4a0); }
    .tavla-card-score { font-family: var(--kh-serif, Georgia, serif); font-size: 1.05rem; font-variant-numeric: tabular-nums; }
    .tavla-row { display: flex; gap: 6px; flex-wrap: wrap; justify-content: center; }
    .tavla-hidden { display: none !important; }
  `;
  document.head.appendChild(s);
}

function el(tag, cls, metin) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (metin != null) e.textContent = metin;
  return e;
}

/**
 * @param {{ send: (msg: object) => void, onStand?: () => void, isBlocked?: () => boolean,
 *           root?: HTMLElement, now?: () => number }} opts
 */
export function createTavlaUI({
  send,
  onStand = null,
  isBlocked = null,
  root = null,
  now = () => performance.now(),
} = {}) {
  if (typeof send !== 'function') throw new Error('createTavlaUI: send gerekli');
  stilleriEkle();
  const kok = el('div', 'tavla-hud');
  (root || document.body).appendChild(kok);

  let model = null;
  let ekstra = {};
  let saatCapasi = null;
  let zarIstendi = false;
  let hazirGonderildi = false;
  let secilenHedef = TAVLA_VARSAYILAN_HEDEF;
  let sonImza = null;
  let geleZaman = null;
  let geleMetin = '';
  let geleSure = GELE_SURE_MS;
  let zarSecim = null; // { adaylar, resolve }
  let sayacEl = null;
  let currentRulesBtn = null;

  const rulesPanel = createTavlaRulesPanel();
  rulesPanel.onChange((open) => {
    if (currentRulesBtn) {
      currentRulesBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
      currentRulesBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  });

  const adi = (renk) => {
    const a = ekstra.adlar && ekstra.adlar[renk];
    return a ? `${a} (${renk})` : renk;
  };

  function gonder(msg) {
    try {
      send(msg);
    } catch (err) {
      console.warn('[tavla-ui] gönderim hatası', err);
    }
  }

  function hudGizli() {
    return ekstra.oturuyor === false;
  }

  function zarButonuAktif() {
    if (hudGizli() || !model) return false;
    if (ekstra.acilis) return acilisZarAtilabilir(model, ekstra.acilis);
    return zarAtilabilir(model);
  }

  function zarAt() {
    if (!zarButonuAktif() || zarIstendi) return;
    zarIstendi = true;
    gonder({ t: TAVLA_MSG.ZAR });
    ciz();
  }

  function onKey(e) {
    if (e.code !== 'Space' || e.repeat) return;
    if (rulesPanel.isOpen()) return;
    if (typeof isBlocked === 'function' && isBlocked()) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (!zarButonuAktif() || zarIstendi) return;
    e.preventDefault();
    zarAt();
  }
  window.addEventListener('keydown', onKey);

  function isEditableFocused() {
    if (typeof document === 'undefined') return false;
    const t = document.activeElement;
    if (!t) return false;
    const tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(t.isContentEditable);
  }

  function handleShortcut(code) {
    if (hudGizli() || isEditableFocused()) return false;
    if (typeof isBlocked === 'function' && isBlocked()) return false;
    if (code === TAVLA_RULES_SHORTCUT_CODE) {
      rulesPanel.toggle();
      return true;
    }
    return false;
  }

  function zarKutusu(d, kullanildi) {
    return el('span', `tavla-die${kullanildi ? ' used' : ''}`, String(d));
  }

  function kurallarDugmesi(kucuk = false) {
    const b = el('button', 'tavla-btn secondary tavla-rules-btn', 'Kurallar');
    b.type = 'button';
    b.title = `Nasıl oynanır ve kurallar (${TAVLA_RULES_SHORTCUT_LABEL})`;
    b.setAttribute('aria-label', `Tavla nasıl oynanır ve kurallar (${TAVLA_RULES_SHORTCUT_LABEL})`);
    b.setAttribute('aria-controls', 'tavla-rules-panel');
    const acik = rulesPanel.isOpen();
    b.setAttribute('aria-pressed', acik ? 'true' : 'false');
    b.setAttribute('aria-expanded', acik ? 'true' : 'false');
    if (kucuk) {
      b.style.padding = '4px 10px';
      b.style.fontSize = '0.8rem';
    }
    b.appendChild(el('span', 'tavla-kbd', TAVLA_RULES_SHORTCUT_LABEL));
    b.addEventListener('click', () => rulesPanel.toggle());
    currentRulesBtn = b;
    return b;
  }

  function kalkDugmesi(kucuk = false) {
    if (typeof onStand !== 'function') return null;
    const b = el('button', 'tavla-btn secondary', 'Kalk');
    b.type = 'button';
    if (kucuk) {
      b.style.padding = '4px 10px';
      b.style.fontSize = '0.8rem';
    }
    b.appendChild(el('span', 'tavla-kbd', 'Q'));
    b.addEventListener('click', () => onStand());
    return b;
  }

  function baslatKontrolleri(kap) {
    const satir = el('div', 'tavla-row');
    for (const h of TAVLA_HEDEFLER) {
      const b = el('button', `tavla-btn secondary${h === secilenHedef ? ' secili' : ''}`, `${h} puan`);
      b.type = 'button';
      b.addEventListener('click', () => {
        secilenHedef = h;
        ciz();
      });
      satir.appendChild(b);
    }
    kap.appendChild(satir);
    const bas = el('button', 'tavla-btn', 'Maçı başlat');
    bas.type = 'button';
    bas.addEventListener('click', () => gonder({ t: TAVLA_MSG.START, hedef: secilenHedef }));
    kap.appendChild(bas);
  }

  /** Kalan hamle süresi (sn). Süre duruyorsa (sırası gelen oyuncu kopuk) sunucunun verdiği değerde sabit kalır. */
  function kalanSaniye() {
    if (ekstra.sureDurdu && Number.isFinite(ekstra.siraBitisMs) && Number.isFinite(ekstra.sunucuMs)) {
      return Math.ceil(Math.max(0, ekstra.siraBitisMs - ekstra.sunucuMs) / 1000);
    }
    return computeRemainingSeconds(ekstra.siraBitisMs, saatCapasi, now());
  }

  function sayaciYaz() {
    if (!sayacEl) return;
    const kalan = kalanSaniye();
    if (kalan === null) return;
    sayacEl.textContent = String(Math.max(0, kalan));
    sayacEl.classList.toggle('urgent', kalan <= ACIL_SANIYE);
  }

  function ciz() {
    kok.replaceChildren();
    sayacEl = null;
    currentRulesBtn = null;
    if (hudGizli()) {
      rulesPanel.close();
      return;
    }
    rulesPanel.setMatch({ hedefPuan: model?.hedefPuan ?? secilenHedef });
    if (!model) {
      if (ekstra.oturuyor) {
        const kart = el('div', 'tavla-card tavla-panel');
        const baslik = Number.isInteger(ekstra.masa) ? `Tavla · Masa ${ekstra.masa + 1}` : 'Tavla';
        kart.appendChild(el('div', 'tavla-card-title', baslik));
        if (Array.isArray(ekstra.koltuklar)) {
          const bAd = ekstra.koltuklar[0] ? ekstra.koltuklar[0].ad : 'Boş';
          const sAd = ekstra.koltuklar[1] ? ekstra.koltuklar[1].ad : 'Boş';
          kart.appendChild(el('div', 'tavla-card-sub', `Beyaz: ${bAd}  ·  Siyah: ${sAd}`));
        }
        if (ekstra.ikiKoltukDolu === false) {
          kart.appendChild(el('div', 'tavla-card-sub', 'Rakip bekleniyor…'));
        } else {
          kart.appendChild(el('div', 'tavla-card-sub', 'Maç kaç puana oynansın?'));
          baslatKontrolleri(kart);
        }
        const altSatir = el('div', 'tavla-row');
        altSatir.appendChild(kurallarDugmesi(false));
        const kb = kalkDugmesi(false);
        if (kb) altSatir.appendChild(kb);
        kart.appendChild(altSatir);
        kok.appendChild(kart);
      }
      return;
    }

    const acilis = ekstra.acilis && typeof ekstra.acilis === 'object' ? ekstra.acilis : null;
    const acilisSiram = acilisZarAtilabilir(model, acilis);

    // Üst levha
    const ust = el('div', 'tavla-top tavla-panel');
    if (acilis ? acilisSiram : model.benimSiram) ust.classList.add('my-turn');
    ust.appendChild(el('span', `tavla-dot ${acilis && model.benimRengim ? model.benimRengim : model.sira}`));
    let siraMetni;
    if (model.bitis || model.macKazanani) {
      siraMetni = model.macKazanani ? 'Maç bitti' : 'Oyun bitti';
    } else if (acilis) {
      siraMetni = acilisSiram ? 'Açılış zarı at' : 'Açılış zarı bekleniyor';
    } else {
      siraMetni = model.benimSiram ? 'Sıra sende' : `Sıra: ${adi(model.sira)}`;
    }
    ust.appendChild(el('span', 'tavla-turn', siraMetni));

    const kalan = kalanSaniye();
    if (kalan !== null && !model.bitis && !model.macKazanani) {
      sayacEl = el('span', `tavla-timer${ekstra.sureDurdu ? ' paused' : ''}`);
      sayacEl.title = ekstra.sureDurdu ? 'Hamle süresi durdu: oyuncunun bağlantısı koptu' : 'Hamle süresi';
      ust.appendChild(sayacEl);
      sayaciYaz();
    }

    if (acilis) {
      ust.appendChild(el('span', 'tavla-sep'));
      const bVal = acilis.beyaz != null ? String(acilis.beyaz) : '…';
      const sVal = acilis.siyah != null ? String(acilis.siyah) : '…';
      ust.appendChild(el('span', 'tavla-score', `Açılış · Beyaz: ${bVal} · Siyah: ${sVal}`));
    } else if (model.zarlar) {
      ust.appendChild(el('span', 'tavla-sep'));
      const zk = el('span', 'tavla-dice');
      for (const c of zarCipleri(model.zarlar, model.kalanZarlar)) zk.appendChild(zarKutusu(c.deger, c.kullanildi));
      ust.appendChild(zk);
      ust.appendChild(el('span', 'tavla-zar-adi', zarAdi(model.zarlar[0], model.zarlar[1])));
    }

    if (model.hedefPuan) {
      ust.appendChild(el('span', 'tavla-sep'));
      ust.appendChild(
        el(
          'span',
          'tavla-score',
          `${BEYAZ} ${model.macPuani[BEYAZ]} – ${model.macPuani[SIYAH]} ${SIYAH} · ${model.hedefPuan} puana`,
        ),
      );
    }

    if (ekstra.dusmus && (ekstra.dusmus[BEYAZ] || ekstra.dusmus[SIYAH])) {
      ust.appendChild(el('span', 'tavla-sep'));
      ust.appendChild(el('span', 'tavla-zar-adi', 'Bağlantı bekleniyor'));
    }

    ust.appendChild(el('span', 'tavla-sep'));
    ust.appendChild(kurallarDugmesi(true));

    const ustKalk = kalkDugmesi(true);
    if (ustKalk) {
      ust.appendChild(ustKalk);
    }
    kok.appendChild(ust);

    // Alt: Zar At ya da zar seçimi
    if (zarSecim) {
      const alt = el('div', 'tavla-bottom tavla-panel');
      alt.appendChild(el('span', 'tavla-card-sub', 'Hangi zar?'));
      for (const z of zarSecim.adaylar) {
        const b = el('button', 'tavla-btn', String(z));
        b.type = 'button';
        b.addEventListener('click', () => zarSecimBitir(z));
        alt.appendChild(b);
      }
      const v = el('button', 'tavla-btn secondary', 'Vazgeç');
      v.type = 'button';
      v.addEventListener('click', () => zarSecimBitir(null));
      alt.appendChild(v);
      kok.appendChild(alt);
    } else if (zarButonuAktif()) {
      const alt = el('div', 'tavla-bottom tavla-panel');
      const b = el('button', 'tavla-btn', acilis ? 'Açılış Zarı At' : 'Zar At');
      b.type = 'button';
      b.disabled = zarIstendi;
      b.appendChild(el('span', 'tavla-kbd', 'Space'));
      b.addEventListener('click', zarAt);
      alt.appendChild(b);
      kok.appendChild(alt);
    }

    // Gele bildirimi
    if (geleZaman !== null && now() - geleZaman < geleSure) {
      kok.appendChild(el('div', 'tavla-toast tavla-panel', geleMetin));
    }

    // Oyun / maç sonu kartı
    if (model.bitis || model.macKazanani) {
      const b = model.bitis;
      const kazanan = model.macKazanani || (b && b.kazanan) || BEYAZ;
      const kart = el('div', 'tavla-card tavla-panel');
      const kazandim = model.benimRengim && kazanan === model.benimRengim;
      kart.appendChild(
        el(
          'div',
          'tavla-card-title',
          model.benimRengim ? (kazandim ? 'Kazandın!' : 'Kaybettin') : `${adi(kazanan)} kazandı`,
        ),
      );
      if (b) {
        kart.appendChild(el('div', 'tavla-card-sub', `${bitisTuruEtiketi(b.tur)} · ${b.puan} puan`));
      }
      if (model.hedefPuan) {
        kart.appendChild(
          el('div', 'tavla-card-score', `${BEYAZ} ${model.macPuani[BEYAZ]} – ${model.macPuani[SIYAH]} ${SIYAH}`),
        );
      }
      if (model.macKazanani) {
        kart.appendChild(el('div', 'tavla-card-sub', `Maç bitti: ${adi(model.macKazanani)} kazandı`));
        if (model.benimRengim) {
          const benHazir = hazirGonderildi || !!(ekstra.hazirlar && ekstra.hazirlar[model.benimRengim]);
          const rakipHazir = !!(ekstra.hazirlar && ekstra.hazirlar[rakipRenk(model.benimRengim)]);
          const hb = el('button', 'tavla-btn', benHazir ? 'Hazırsın' : 'Hazırım (Yeni Maç)');
          hb.type = 'button';
          hb.disabled = benHazir;
          hb.addEventListener('click', () => {
            hazirGonderildi = true;
            gonder({ t: TAVLA_MSG.HAZIR });
            ciz();
          });
          kart.appendChild(hb);
          if (benHazir && !rakipHazir) kart.appendChild(el('div', 'tavla-card-sub', 'Rakip bekleniyor…'));
          baslatKontrolleri(kart);
        }
      } else if (model.benimRengim) {
        const benHazir = hazirGonderildi || !!(ekstra.hazirlar && ekstra.hazirlar[model.benimRengim]);
        const rakipHazir = !!(ekstra.hazirlar && ekstra.hazirlar[rakipRenk(model.benimRengim)]);
        const hb = el('button', 'tavla-btn', benHazir ? 'Hazırsın' : 'Hazırım');
        hb.type = 'button';
        hb.disabled = benHazir;
        hb.addEventListener('click', () => {
          hazirGonderildi = true;
          gonder({ t: TAVLA_MSG.HAZIR });
          ciz();
        });
        kart.appendChild(hb);
        if (benHazir && !rakipHazir) kart.appendChild(el('div', 'tavla-card-sub', 'Rakip bekleniyor…'));
      }
      const kartKalk = kalkDugmesi(false);
      if (kartKalk) kart.appendChild(kartKalk);
      kok.appendChild(kart);
    }
  }

  function zarSecimBitir(z) {
    const s = zarSecim;
    zarSecim = null;
    ciz();
    if (s) s.resolve(z);
  }

  function acilisImza(ac) {
    if (!ac || typeof ac !== 'object') return '';
    return `${ac.beyaz ?? '-'}:${ac.siyah ?? '-'}`;
  }

  /**
   * @param {object|null} gorunum sunucu Gorunum JSON'u (null: masada oyun yok)
   * @param {'Beyaz'|'Siyah'|null} benimRengim
   * @param {{ siraBitisMs?: number, sunucuMs?: number, adlar?: {Beyaz?: string, Siyah?: string},
   *           sureDurdu?: boolean, hazirlar?: {Beyaz?: boolean, Siyah?: boolean}, dusmus?: {Beyaz?: boolean, Siyah?: boolean},
   *           acilis?: {beyaz?: number|null, siyah?: number|null}|null, oturuyor?: boolean,
   *           masa?: number, koltuklar?: Array<{id: string, ad: string}|null>, ikiKoltukDolu?: boolean }} [ek]
   */
  function update(gorunum, benimRengim, ek = {}) {
    // `state` yayını 25 Hz gelir: içerik aynıysa DOM yeniden kurulmaz (basılı düğme silinip tıklama kaybolmasın)
    const imza = JSON.stringify([gorunum ?? null, benimRengim ?? null, ek || {}]);
    if (imza === sonImza) return;
    sonImza = imza;
    const onceki = model;
    const oncekiAcilis = acilisImza(ekstra.acilis);
    const oncekiSunucuMs = ekstra.sunucuMs;
    model = gorunum ? gorunumuCevir(gorunum, benimRengim ?? null) : null;
    ekstra = ek || {};
    const yeniAcilis = acilisImza(ekstra.acilis);
    // Saat çapası yalnız yeni sunucu zamanı gelince kurulur; aksi halde sayaç her güncellemede başa sarar
    const yeniSunucuDurumu = ekstra.sunucuMs !== oncekiSunucuMs;
    if (!Number.isFinite(ekstra.sunucuMs)) saatCapasi = null;
    else if (yeniSunucuDurumu || !saatCapasi) saatCapasi = createClockAnchor(ekstra.sunucuMs, now());
    if (
      yeniSunucuDurumu ||
      !model ||
      model.zarlar ||
      !onceki ||
      onceki.sira !== model.sira ||
      oncekiAcilis !== yeniAcilis
    ) {
      zarIstendi = false;
    }
    if (yeniSunucuDurumu || !model || (!model.bitis && !model.macKazanani)) hazirGonderildi = false;
    if (zarSecim && (!model || !model.benimSiram)) zarSecimBitir(null);
    ciz();
  }

  /** Sunucu isteği reddetti: bekleyen zar/hazır istekleri yeniden gönderilebilir olur. */
  function istekReddedildi() {
    if (!zarIstendi && !hazirGonderildi) return;
    zarIstendi = false;
    hazirGonderildi = false;
    ciz();
  }

  function bildir(metin, sureMs) {
    geleZaman = now();
    geleSure = sureMs;
    geleMetin = metin;
    ciz();
    setTimeout(() => {
      if (geleZaman !== null && now() - geleZaman >= geleSure - 50) {
        geleZaman = null;
        ciz();
      }
    }, sureMs);
  }

  /** Gele bildirimi (sunucu ZarAtmaSonucu.gele = true olduğunda çağrılır). */
  function gele(renk) {
    bildir(
      model && renk === model.benimRengim ? 'Gele! Oynayacak hamlen yok' : `Gele! ${adi(renk)} oynayamadı`,
      GELE_SURE_MS,
    );
  }

  /** Maç sürerken biten oyunun sonucu (`tavla_oyun_bitti`); yeni oyun sunucuda hemen başlar. */
  function oyunBitti(bitis) {
    if (!bitis || !bitis.kazanan) return;
    const kim = model && bitis.kazanan === model.benimRengim ? 'Oyunu kazandın' : `Oyunu ${adi(bitis.kazanan)} kazandı`;
    bildir(`${kim} · ${bitisTuruEtiketi(bitis.tur)} · ${bitis.puan} puan`, OYUN_SONU_SURE_MS);
  }

  /** Belirsiz niyette zar seçtirir; seçilen zar ya da null (vazgeç). */
  function zarSec(adaylar) {
    if (zarSecim) zarSecim.resolve(null);
    return new Promise((resolve) => {
      zarSecim = { adaylar: [...adaylar], resolve };
      ciz();
    });
  }

  function hamleGonder(hamle) {
    if (!hamle) return false;
    gonder({ t: TAVLA_MSG.HAMLE, hamle });
    return true;
  }

  // Süre sayacı: yalnız sayaç metnini günceller (düğmeler yeniden kurulmaz)
  const sayac = setInterval(sayaciYaz, 250);

  function dispose() {
    clearInterval(sayac);
    window.removeEventListener('keydown', onKey);
    if (zarSecim) zarSecim.resolve(null);
    zarSecim = null;
    currentRulesBtn = null;
    rulesPanel.dispose();
    kok.remove();
  }

  ciz();
  return {
    root: kok,
    update,
    gele,
    oyunBitti,
    istekReddedildi,
    zarSec,
    hamleGonder,
    handleShortcut,
    toggleRulesPanel: () => (hudGizli() ? false : (rulesPanel.toggle(), true)),
    closeRulesPanel: () => rulesPanel.close(),
    isRulesPanelOpen: () => rulesPanel.isOpen(),
    dispose,
  };
}
