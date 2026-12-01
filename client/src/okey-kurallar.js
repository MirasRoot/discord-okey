// "Bu masanın kuralları" paneli: masanın modu (takımlı/takımsız, el sayısı) + kısa ev kuralları.
// Kaynak: docs/KURALLAR-101.md, okey-kural/src/{puan,oyun,dizi,tas}.rs, server-rs/src/{okey,world}.rs.
// El tutma değildir: oyunun sabit kurallarını listeler; eldeki taşlara, okeye veya hamle önerisine
// dair hiçbir şey göstermez.
// Güvenlik kuralı: innerHTML yok; bütün metinler textContent ile yazılır.

const RULE_SECTIONS = [
  {
    baslik: 'Açma',
    maddeler: [
      'Seri/per toplamı en az 101 ya da en az 5 çift (12-13-1 geçersiz).',
      'Hatalı açma +101 (el başına bir kez).',
      'İki okey tek başına çift olamaz; dört oyuncu da çift açarsa el iptal olur.',
    ],
  },
  {
    baslik: 'İşleme',
    maddeler: [
      'Rakibin dizisine işlenen taş: dizi sahibine değer ×10.',
      'Çifte işleme: iki taşın toplam değeri ×10.',
      'Bir turda bir diziye en çok 2 taş işlenir.',
      "Yerdeki okey, temsil ettiği gerçek taş konarak alınır; perde yalnız 3 farklı renk + okeyden oluşan 4'lü perden eksik renkle; elde tek taş varken alınamaz.",
    ],
  },
  {
    baslik: 'Atma ve soldan alma',
    maddeler: [
      'Soldan alınan taş kullanılırsa atana değer ×10 (okeyse yalnız +101); geri bırakma +101.',
      'Okey ya da işlek taş atma +101 (bitiş taşı hariç).',
    ],
  },
  {
    baslik: 'Bitiş (düşük puan iyi)',
    maddeler: [
      'Normal bitiş: biten −101; açmayan 202, açan elinde kalan, çift açan kalan ×2.',
      'Deste biterse: açmayan 202, açan kalan, çift açan kalan ×2.',
      'Okeyle ya da çiftle bitiş: biten −202; açmayan 404, açan kalan ×2, çift açan kalan ×4.',
      'Çiftle + okeyle bitiş: biten −404; açmayan 404, açan kalan ×4, çift açan kalan ×8.',
      'Elden bitiş: biten −202, diğerleri 404; elden + okeyle biten −404, diğerleri 808.',
      'Elde kalan her gerçek okey 101 sayılır (açmayanda tabana +101 eklenir).',
    ],
  },
  {
    baslik: 'Süre',
    maddeler: [
      'Hamle süresi 45 sn; çekince +5 sn, açma/işlemede +10 sn.',
      'Süre aşımı +202; ikinci ardışık süre aşımında düşer (oyun bozulur).',
    ],
  },
];

const TEAM_RULE =
  'Takımlı: karşındaki eşindir; eşin dizisine ve çiftine işleyebilirsin, eşe ceza yazılmaz, eşlerden biri bitirince diğerinin el cezası silinir.';

// Saf: masa ayarlarından panel içeriği (test edilebilir)
export function buildTableRules({ takimli = false, elSayisi = null } = {}) {
  const n = Number.isInteger(elSayisi) && elSayisi > 0 ? elSayisi : null;
  const modLine = `${takimli ? 'Takımlı' : 'Takımsız'}${n ? ` · ${n} el` : ''}`;
  const sections = RULE_SECTIONS.map((s) => ({ baslik: s.baslik, maddeler: s.maddeler.slice() }));
  if (takimli) {
    sections.push({ baslik: 'Takım', maddeler: [TEAM_RULE] });
  }
  return { modLine, sections };
}

const STYLE_ID = 'okey-rules-styles';

function ensureRulesStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .okey-rules-backdrop {
      position: fixed;
      inset: 0;
      z-index: 25;
      background: transparent;
      pointer-events: auto;
    }
    .okey-rules-backdrop.hidden { display: none; }
    .okey-rules-panel {
      position: fixed;
      top: 56px;
      left: 50%;
      transform: translateX(-50%);
      width: min(460px, calc(100vw - 28px));
      max-height: clamp(200px, calc(100vh - 250px), 480px);
      max-height: clamp(200px, calc(100dvh - 250px), 480px);
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: rgba(201, 162, 74, 0.45) rgba(10, 5, 2, 0.25);
      z-index: 26;
      padding: 10px 14px 12px;
      border-radius: 12px;
      color: var(--kh-cream, #fbf1dc);
      background-color: var(--kh-wood-2, #24150c);
      background-image:
        linear-gradient(180deg, rgba(255, 226, 170, 0.08), rgba(0, 0, 0, 0.22)),
        var(--kh-wood-tex, none),
        linear-gradient(180deg, var(--kh-wood-1, #3a2416), var(--kh-wood-2, #24150c));
      background-size: auto, 256px 256px, auto;
      border: 1px solid var(--kh-brass, #c9a24a);
      box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.55), 0 12px 30px rgba(0, 0, 0, 0.55);
      pointer-events: auto;
    }
    .okey-rules-panel::-webkit-scrollbar { width: 6px; }
    .okey-rules-panel::-webkit-scrollbar-track {
      background: rgba(10, 5, 2, 0.25);
      border-radius: 3px;
    }
    .okey-rules-panel::-webkit-scrollbar-thumb {
      background: rgba(201, 162, 74, 0.45);
      border-radius: 3px;
    }
    .okey-rules-panel.hidden { display: none; }
    .okey-rules-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 6px;
      border-bottom: 1px solid rgba(201, 162, 74, 0.4);
      margin-bottom: 6px;
    }
    .okey-rules-title {
      font-family: var(--kh-serif, Georgia, serif);
      font-size: 1.02rem;
      font-weight: 700;
      color: var(--kh-brass-hi, #f0d78c);
    }
    .okey-rules-mode {
      font-size: 0.8rem;
      color: var(--kh-muted, #d8c4a0);
      white-space: nowrap;
    }
    .okey-rules-close {
      flex: 0 0 auto;
      width: 28px;
      height: 28px;
      border-radius: 50%;
      border: 1px solid var(--kh-brass-lo, #7a5a22);
      background: radial-gradient(circle at 35% 30%, #5a3a22, #2a180d 70%);
      color: var(--kh-brass-hi, #f0d78c);
      font-size: 1rem;
      line-height: 1;
      cursor: pointer;
    }
    .okey-rules-close:focus-visible { outline: 2px solid var(--kh-cini-hi, #5fb3e6); outline-offset: 2px; }
    .okey-rules-sec { margin-top: 6px; }
    .okey-rules-sec-title {
      font-family: var(--kh-serif, Georgia, serif);
      font-size: 0.84rem;
      font-weight: 700;
      color: var(--kh-brass-hi, #f0d78c);
      margin-bottom: 2px;
    }
    .okey-rules-list {
      margin: 0;
      padding-left: 18px;
      font-size: 0.8rem;
      line-height: 1.38;
      color: #fff3e2;
    }
    .okey-rules-list li { margin: 1px 0; }
    .okey-icon-btn.okey-rules-btn[aria-pressed='true'] {
      color: var(--kh-brass-hi, #f0d78c);
      border-color: var(--kh-brass-hi, #f0d78c);
      filter: brightness(1.2);
    }
  `;
  document.head.appendChild(style);
}

// Kapanabilir panel (#okey-hud dışında; HUD yeniden çizilse de açık kalır)
export function createRulesPanel() {
  ensureRulesStyles();
  let backdrop = null;
  let el = null;
  let modeEl = null;
  let bodyEl = null;
  let lastSig = '';
  let open = false;
  let suppressNextContextMenu = false;
  let current = { takimli: false, elSayisi: null };
  const listeners = new Set();

  function ensureEl() {
    if (el || typeof document === 'undefined' || !document.body) return el;

    // Şeffaf dışarı-tıklama katmanı: açıkken 3D tuvale tıklama/sağ tık geçmez, dışarı tık paneli kapatır
    backdrop = document.createElement('div');
    backdrop.id = 'okey-rules-backdrop';
    backdrop.className = 'okey-rules-backdrop hidden';
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.button === 2) {
        suppressNextContextMenu = true;
        setTimeout(() => {
          suppressNextContextMenu = false;
        }, 350);
      }
      setOpen(false);
    });
    backdrop.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    document.body.appendChild(backdrop);

    if (typeof window !== 'undefined') {
      window.addEventListener(
        'contextmenu',
        (e) => {
          if (!suppressNextContextMenu) return;
          suppressNextContextMenu = false;
          e.preventDefault();
          e.stopPropagation();
        },
        true
      );
    }

    el = document.createElement('div');
    el.id = 'okey-rules-panel';
    el.className = 'okey-rules-panel kh-panel hidden';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Bu masanın kuralları');
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('contextmenu', (e) => e.stopPropagation());

    const head = document.createElement('div');
    head.className = 'okey-rules-head';
    const titleWrap = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'okey-rules-title';
    title.textContent = 'Bu masanın kuralları';
    modeEl = document.createElement('div');
    modeEl.className = 'okey-rules-mode';
    titleWrap.appendChild(title);
    titleWrap.appendChild(modeEl);
    head.appendChild(titleWrap);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'okey-rules-close';
    closeBtn.textContent = '×';
    closeBtn.title = 'Kapat';
    closeBtn.setAttribute('aria-label', 'Kuralları kapat');
    closeBtn.addEventListener('click', () => setOpen(false));
    head.appendChild(closeBtn);
    el.appendChild(head);

    bodyEl = document.createElement('div');
    el.appendChild(bodyEl);
    document.body.appendChild(el);
    return el;
  }

  function paint() {
    if (!ensureEl()) return;
    const data = buildTableRules(current);
    const sig = JSON.stringify(data);
    if (sig === lastSig) return;
    lastSig = sig;
    modeEl.textContent = `Masa: ${data.modLine}`;
    const frag = document.createDocumentFragment();
    for (const sec of data.sections) {
      const secEl = document.createElement('div');
      secEl.className = 'okey-rules-sec';
      const t = document.createElement('div');
      t.className = 'okey-rules-sec-title';
      t.textContent = sec.baslik;
      secEl.appendChild(t);
      const ul = document.createElement('ul');
      ul.className = 'okey-rules-list';
      for (const m of sec.maddeler) {
        const li = document.createElement('li');
        li.textContent = m;
        ul.appendChild(li);
      }
      secEl.appendChild(ul);
      frag.appendChild(secEl);
    }
    bodyEl.replaceChildren(frag);
  }

  function setOpen(next) {
    const v = Boolean(next);
    if (v) paint();
    if (!el) return;
    open = v;
    el.classList.toggle('hidden', !open);
    if (backdrop) backdrop.classList.toggle('hidden', !open);
    for (const fn of listeners) fn(open);
  }

  return {
    setTable({ takimli, elSayisi } = {}) {
      current = {
        takimli: Boolean(takimli),
        elSayisi: Number.isInteger(elSayisi) && elSayisi > 0 ? elSayisi : null,
      };
      if (open) paint();
    },
    toggle() {
      setOpen(!open);
    },
    close() {
      if (!open) return false;
      setOpen(false);
      return true;
    },
    isOpen: () => open,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
