// Tavla "Nasıl oynanır" ve "Kurallar" paneli (okey-kurallar.js kalıbında).
// Kaynak: .calisma/tavla/KURALLAR.md, tavla-kural, server-rs/src/{tavla,world}.rs.
// El tutma değildir: oyunun sabit kurallarını ve kontrollerini gösterir; hamle önerisi içermez.
// Güvenlik kuralı: innerHTML yok; bütün metinler textContent ile yazılır.

export const TAVLA_RULES_SHORTCUT_CODE = 'KeyK';
export const TAVLA_RULES_SHORTCUT_LABEL = 'K';
export const TAVLA_RULES_TABS = Object.freeze(['nasil', 'kurallar']);

const VALID_TARGETS = [3, 5, 7];
const DEFAULT_TARGET = 5;

const HOW_TO_PLAY_SECTIONS = [
  {
    baslik: 'Adım adım',
    maddeler: [
      'Sıran gelince zar at; açılışta iki oyuncu tek zar atar, büyük atan oyuna başlar.',
      'Pulu fareyle sürükleyip hedef haneye bırak; pullar yalnız kendi evine (sağ alt, 1–6) doğru ilerler.',
      'Her zar ayrı bir hamledir; çift gelirse 4 hamle oynanır. Aynı pul iki zarı arka arkaya kullanabilir.',
      'Rakibin tek pulunun bulunduğu haneye inersen o pul kırılıp bara gider; barda pulun varsa önce bardan girmelisin.',
      '15 pulunun hepsi evindeyken (1–6) pulları sağdaki toplama tepsisine sürükleyerek topla.',
      '15 pulu ilk toplayan oyunu kazanır; beraberlik yoktur.',
    ],
  },
  {
    baslik: 'Kontroller',
    maddeler: [
      'Zar At düğmesi veya Space: zar atar.',
      'Sol tık + sürükle-bırak: pulu hedef haneye ya da toplama tepsisine taşır (ESC sürüklemeyi iptal eder).',
      'Q tuşu veya Kalk düğmesi: tavla masasından kalkar.',
      `${TAVLA_RULES_SHORTCUT_LABEL} tuşu veya Kurallar düğmesi: bu paneli açar/kapatır (ESC kapatır).`,
    ],
  },
];

const RULE_SECTIONS = [
  {
    baslik: 'Açılış ve diziliş',
    maddeler: [
      '24 hane, 15’er pul ve 2 zar; her oyuncunun başlangıç dizilişi kendi numaralandırmasıyla 24’te 2, 13’te 5, 8’de 3 ve 6’da 5 puldur.',
      'Açılışta iki oyuncu tek zar atar; büyük atan başlar, eşitse tekrar atılır. Başlayan iki zarı yeniden atar (çift gelebilir); sonraki oyunları önceki kazanan başlatır.',
    ],
  },
  {
    baslik: 'Hareket ve zorunlu oynama',
    maddeler: [
      'Pullar yalnız ileri gider; her zar ayrı hamledir, aynı pul iki zarı arka arkaya kullanabilir (aradaki hane açık olmalı). Çift gelirse 4 hamle oynanır.',
      'Zorunlu oynama: mümkünse oynanabilecek en çok zar oynanır. Yalnız tek zar oynanabiliyorsa büyük olan oynanır; hiç hamle yoksa ("gele") sıra otomatik geçer.',
      'Her pul hamlesi sunucuda tek tek kesinleşir, geri alma yoktur; gidilebilecek haneler vurgulanmaz.',
    ],
  },
  {
    baslik: 'Kapı, kırma ve bar',
    maddeler: [
      'İçinde 2 ya da daha fazla pul bulunan hane kapalıdır (kapı); rakip buraya inemez. Rakibin tek pulunun olduğu haneye inilirse o pul kırılır ve bara gider.',
      'Barda pulu olan oyuncu başka pul oynayamaz; zar N ile kendi numaralandırmasında 25−N hanesinden girer. Kapalı hanenin zarı yanar; rakip evdeki 6 hane de kapalıysa bütün sıra yanar.',
    ],
  },
  {
    baslik: 'Toplama',
    maddeler: [
      'Yalnız 15 pulun tamamı evdeyken (1–6) toplama yapılır; zar N, N hanesindeki pulu toplar.',
      'N hanesinde pul yoksa ama daha geride pul varsa zar ev içinde normal hamle olarak oynanır; daha geride de pul yoksa en gerideki pul toplanır. Toplarken pul kırılırsa önce eve dönmeden toplamaya devam edilemez.',
    ],
  },
  {
    baslik: 'Puanlama ve maç',
    maddeler: [
      'Normal galibiyet 1 puan; rakip hiç pul toplayamamışsa mars 2 puandır (katmerli mars ve katlama küpü kapalıdır).',
      'Maç varsayılan 5 puana oynanır; başlangıçta 3, 5 veya 7 puan seçilebilir.',
    ],
  },
  {
    baslik: 'Süre ve bağlantı',
    maddeler: [
      'Hamle süresi sıra başına 45 sn’dir. Süre dolarsa sunucu kalan zarları ilk yasal sırayla oynar ve bu bir süre dolumu sayılır.',
      'Kendi sıralarında üst üste ikinci süre dolumu maçı kaybettirir; aradaki rakip sırası bunu etkilemez. Zar atmak sayacı sıfırlamaz, yalnız sırayı süresinde kendi hamleleriyle bitirmek sıfırlar.',
      'Yasal hamle olmadığında (gele) sıranın otomatik geçmesi süre dolumu sayılmaz.',
      'Bağlantı kopmasında 15 sn dönüş + 30 sn düşme penceresi vardır; süre dolarsa veya bir oyuncu masadan kalkarsa maç bozulur.',
      'Sırası gelen oyuncunun bağlantısı koparsa hamle süresi durur, dönünce kaldığı yerden işler; rakibin kopması süreyi durdurmaz. Bir sırada süre toplam en çok 45 sn durabilir, sonra kopukken de işler; sıra değişince hak yenilenir. Açılış zarında süre durmaz.',
    ],
  },
];

function cloneSections(list) {
  return list.map((s) => ({ baslik: s.baslik, maddeler: s.maddeler.slice() }));
}

// Saf: tavla panel içeriği (DOM'suz test edilebilir)
export function buildTavlaRules({ hedefPuan = null } = {}) {
  const n = VALID_TARGETS.includes(hedefPuan) ? hedefPuan : DEFAULT_TARGET;
  const modLine = `${n} puanlık maç · Katmerli mars kapalı`;
  return {
    modLine,
    tabs: [
      {
        id: 'nasil',
        etiket: 'Nasıl oynanır',
        sections: cloneSections(HOW_TO_PLAY_SECTIONS),
      },
      {
        id: 'kurallar',
        etiket: 'Kurallar',
        sections: cloneSections(RULE_SECTIONS),
      },
    ],
  };
}

const STYLE_ID = 'tavla-rules-styles';

function ensureRulesStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .tavla-rules-backdrop {
      position: fixed;
      inset: 0;
      z-index: 25;
      background: transparent;
      pointer-events: auto;
    }
    .tavla-rules-backdrop.hidden { display: none; }
    .tavla-rules-panel {
      position: fixed;
      top: 56px;
      left: 50%;
      transform: translateX(-50%);
      width: min(460px, calc(100vw - 28px));
      max-height: clamp(200px, calc(100vh - 200px), 500px);
      max-height: clamp(200px, calc(100dvh - 200px), 500px);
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
    .tavla-rules-panel::-webkit-scrollbar { width: 6px; }
    .tavla-rules-panel::-webkit-scrollbar-track {
      background: rgba(10, 5, 2, 0.25);
      border-radius: 3px;
    }
    .tavla-rules-panel::-webkit-scrollbar-thumb {
      background: rgba(201, 162, 74, 0.45);
      border-radius: 3px;
    }
    .tavla-rules-panel.hidden { display: none; }
    .tavla-rules-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 6px;
      border-bottom: 1px solid rgba(201, 162, 74, 0.4);
      margin-bottom: 8px;
    }
    .tavla-rules-title {
      font-family: var(--kh-serif, Georgia, serif);
      font-size: 1.02rem;
      font-weight: 700;
      color: var(--kh-brass-hi, #f0d78c);
    }
    .tavla-rules-mode {
      font-size: 0.8rem;
      color: var(--kh-muted, #d8c4a0);
      white-space: nowrap;
    }
    .tavla-rules-close {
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
    .tavla-rules-close:focus-visible { outline: 2px solid var(--kh-cini-hi, #5fb3e6); outline-offset: 2px; }
    .tavla-rules-tabs {
      display: flex;
      gap: 6px;
      margin-bottom: 6px;
    }
    .tavla-rules-tab {
      flex: 1 1 0;
      padding: 5px 10px;
      border-radius: 7px;
      border: 1px solid var(--kh-brass-lo, #7a5a22);
      background: rgba(255, 255, 255, 0.05);
      color: var(--kh-muted, #d8c4a0);
      font-family: var(--kh-serif, Georgia, serif);
      font-size: 0.84rem;
      font-weight: 700;
      cursor: pointer;
      transition: filter 0.12s ease, border-color 0.12s ease, color 0.12s ease;
    }
    .tavla-rules-tab:hover { filter: brightness(1.15); border-color: var(--kh-brass, #c9a24a); }
    .tavla-rules-tab[aria-selected='true'] {
      background: linear-gradient(180deg, rgba(201, 162, 74, 0.28), rgba(122, 90, 34, 0.24));
      border-color: var(--kh-brass-hi, #f0d78c);
      color: var(--kh-brass-hi, #f0d78c);
    }
    .tavla-rules-tab:focus-visible { outline: 2px solid var(--kh-cini-hi, #5fb3e6); outline-offset: 2px; }
    .tavla-rules-sec { margin-top: 6px; }
    .tavla-rules-sec-title {
      font-family: var(--kh-serif, Georgia, serif);
      font-size: 0.84rem;
      font-weight: 700;
      color: var(--kh-brass-hi, #f0d78c);
      margin-bottom: 2px;
    }
    .tavla-rules-list {
      margin: 0;
      padding-left: 18px;
      font-size: 0.8rem;
      line-height: 1.38;
      color: #fff3e2;
    }
    .tavla-rules-list li { margin: 2px 0; }
  `;
  document.head.appendChild(style);
}

// Kapanabilir panel (tavla-hud dışında; HUD yeniden çizilse de açık kalır)
export function createTavlaRulesPanel() {
  ensureRulesStyles();
  let backdrop = null;
  let el = null;
  let modeEl = null;
  let tabsEl = null;
  let bodyEl = null;
  let lastSig = '';
  let open = false;
  let activeTab = TAVLA_RULES_TABS[0];
  let suppressNextContextMenu = false;
  let suppressTimer = null;
  let current = { hedefPuan: null };
  let winContextMenuHandler = null;
  const listeners = new Set();

  function ensureEl() {
    if (el || typeof document === 'undefined' || !document.body) return el;

    // Şeffaf dışarı-tıklama katmanı: açıkken 3D tahtaya tıklama/sağ tık geçmez, dışarı tık paneli kapatır
    backdrop = document.createElement('div');
    backdrop.id = 'tavla-rules-backdrop';
    backdrop.className = 'tavla-rules-backdrop hidden';
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.button === 2) {
        suppressNextContextMenu = true;
        clearTimeout(suppressTimer);
        suppressTimer = setTimeout(() => {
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

    if (typeof window !== 'undefined' && !winContextMenuHandler) {
      winContextMenuHandler = (e) => {
        if (!suppressNextContextMenu) return;
        suppressNextContextMenu = false;
        e.preventDefault();
        e.stopPropagation();
      };
      window.addEventListener('contextmenu', winContextMenuHandler, true);
    }

    el = document.createElement('div');
    el.id = 'tavla-rules-panel';
    el.className = 'tavla-rules-panel kh-panel hidden';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Tavla nasıl oynanır ve kurallar');
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('contextmenu', (e) => e.stopPropagation());

    const head = document.createElement('div');
    head.className = 'tavla-rules-head';
    const titleWrap = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'tavla-rules-title';
    title.textContent = 'Tavla';
    modeEl = document.createElement('div');
    modeEl.className = 'tavla-rules-mode';
    titleWrap.appendChild(title);
    titleWrap.appendChild(modeEl);
    head.appendChild(titleWrap);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tavla-rules-close';
    closeBtn.textContent = '×';
    closeBtn.title = 'Kapat (ESC)';
    closeBtn.setAttribute('aria-label', 'Kuralları kapat');
    closeBtn.addEventListener('click', () => setOpen(false));
    head.appendChild(closeBtn);
    el.appendChild(head);

    tabsEl = document.createElement('div');
    tabsEl.className = 'tavla-rules-tabs';
    tabsEl.setAttribute('role', 'tablist');
    tabsEl.setAttribute('aria-label', 'Tavla yardım sekmeleri');
    el.appendChild(tabsEl);

    bodyEl = document.createElement('div');
    bodyEl.setAttribute('role', 'tabpanel');
    el.appendChild(bodyEl);
    document.body.appendChild(el);
    return el;
  }

  function paint() {
    if (!ensureEl()) return;
    const data = buildTavlaRules(current);
    const sig = `${activeTab}|${JSON.stringify(data)}`;
    if (sig === lastSig) return;
    lastSig = sig;
    modeEl.textContent = data.modLine;

    const tabFrag = document.createDocumentFragment();
    for (const tab of data.tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tavla-rules-tab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', tab.id === activeTab ? 'true' : 'false');
      btn.textContent = tab.etiket;
      btn.addEventListener('click', () => {
        if (activeTab !== tab.id) {
          activeTab = tab.id;
          paint();
        }
      });
      tabFrag.appendChild(btn);
    }
    tabsEl.replaceChildren(tabFrag);

    const selected = data.tabs.find((t) => t.id === activeTab) || data.tabs[0];
    bodyEl.setAttribute('aria-label', selected.etiket);
    const bodyFrag = document.createDocumentFragment();
    for (const sec of selected.sections) {
      const secEl = document.createElement('div');
      secEl.className = 'tavla-rules-sec';
      const t = document.createElement('div');
      t.className = 'tavla-rules-sec-title';
      t.textContent = sec.baslik;
      secEl.appendChild(t);
      const ul = document.createElement('ul');
      ul.className = 'tavla-rules-list';
      for (const m of sec.maddeler) {
        const li = document.createElement('li');
        li.textContent = m;
        ul.appendChild(li);
      }
      secEl.appendChild(ul);
      bodyFrag.appendChild(secEl);
    }
    bodyEl.replaceChildren(bodyFrag);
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
    setMatch({ hedefPuan } = {}) {
      current = {
        hedefPuan: VALID_TARGETS.includes(hedefPuan) ? hedefPuan : null,
      };
      if (open) paint();
    },
    setTab(tabId) {
      if (!TAVLA_RULES_TABS.includes(tabId)) return false;
      activeTab = tabId;
      if (open) paint();
      return true;
    },
    getTab: () => activeTab,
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
    dispose() {
      clearTimeout(suppressTimer);
      suppressNextContextMenu = false;
      if (winContextMenuHandler && typeof window !== 'undefined') {
        window.removeEventListener('contextmenu', winContextMenuHandler, true);
        winContextMenuHandler = null;
      }
      if (open) {
        open = false;
        for (const fn of listeners) fn(false);
      }
      if (el) el.remove();
      if (backdrop) backdrop.remove();
      el = null;
      backdrop = null;
      modeEl = null;
      tabsEl = null;
      bodyEl = null;
      lastSig = '';
      listeners.clear();
    },
  };
}
