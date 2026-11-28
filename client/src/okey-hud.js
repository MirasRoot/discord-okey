// 3D Okey masası için ince DOM HUD (#okey-hud).
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent ile yazılır.
import { computeRemainingSeconds } from './okey-flow.js';
import { isSoundMuted, onSoundMuteChange, playOkeySound, toggleSoundMuted } from './okey-sound.js';
import { createRulesPanel } from './okey-kurallar.js';

const STYLE_ID = 'okey-v1-flow-styles';

function ensureHudStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .okey-timer-pill {
      flex: 0 0 auto;
      width: 34px;
      height: 34px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      background: radial-gradient(circle at 35% 30%, #2f7d52, #173f29 72%);
      border: 2px solid var(--kh-brass, #c9a24a);
      box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.5), 0 2px 6px rgba(0, 0, 0, 0.5);
      color: #fff8e6;
      font-size: 0.95rem;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      line-height: 1;
    }
    .okey-timer-pill.hidden {
      display: none;
    }
    .okey-timer-pill.urgent {
      background: radial-gradient(circle at 35% 30%, #c2402f, #7a1d16 72%);
      border-color: #f0d78c;
      animation: okeyTimerPulse 1s ease-in-out infinite;
    }
    @keyframes okeyTimerPulse {
      0%, 100% { box-shadow: 0 0 0 0 rgba(255, 110, 80, 0.55); }
      50% { box-shadow: 0 0 0 5px rgba(255, 110, 80, 0); }
    }
    @media (prefers-reduced-motion: reduce) {
      .okey-timer-pill.urgent { animation: none; }
    }
    .okey-roundend-card {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      width: min(560px, calc(100vw - 24px));
      max-height: calc(100vh - 130px);
      overflow-y: auto;
      padding: 14px 16px;
      border-radius: 14px;
      color: #fff6ea;
      display: flex;
      flex-direction: column;
      gap: 12px;
      pointer-events: auto;
      z-index: 24;
    }
    .okey-roundend-head {
      text-align: center;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .okey-roundend-title {
      font-family: var(--kh-serif, Georgia, serif);
      font-size: 1.12rem;
      font-weight: 700;
      color: var(--kh-brass-hi, #f0d78c);
      letter-spacing: 0.3px;
    }
    .okey-roundend-sub {
      font-size: 0.84rem;
      color: var(--kh-muted, #d8c4a0);
    }
    .okey-roundend-table {
      display: flex;
      flex-direction: column;
      gap: 0;
      padding: 6px 8px 8px 22px;
      border-radius: 4px;
      background-color: var(--kh-paper, #f6ecd2);
      background-image:
        linear-gradient(to right, transparent 14px, rgba(208, 76, 76, 0.34) 14px, rgba(208, 76, 76, 0.34) 15.5px, transparent 15.5px),
        linear-gradient(to bottom, rgba(78, 128, 184, 0.16) 1px, transparent 1px);
      background-size: 100% 100%, 100% 26px;
      color: var(--kh-ink, #1c2f5c);
      font-family: 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive;
      box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.18);
    }
    .okey-roundend-row {
      display: grid;
      grid-template-columns: minmax(0, 1.4fr) minmax(0, 0.7fr) minmax(0, 0.7fr) minmax(0, 0.85fr);
      gap: 8px;
      align-items: start;
      padding: 4px 4px;
      border-bottom: 1px dashed rgba(28, 47, 92, 0.18);
      font-size: 0.84rem;
    }
    .okey-roundend-row.head {
      border-bottom: 1.5px solid rgba(28, 47, 92, 0.42);
      font-size: 0.76rem;
      font-weight: 700;
      color: #152548;
    }
    .okey-roundend-row.me {
      background: rgba(95, 179, 230, 0.16);
    }
    .okey-roundend-name {
      font-weight: 700;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .okey-roundend-col-num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      font-weight: 700;
    }
    .okey-roundend-col-num.neg {
      color: #17733a;
    }
    .okey-roundend-pens {
      grid-column: 1 / -1;
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      margin-top: 2px;
    }
    .okey-roundend-pen {
      font-size: 0.72rem;
      font-weight: 700;
      padding: 0 4px;
      color: #c62828;
    }
    .okey-roundend-ready {
      text-align: right;
      font-size: 0.76rem;
      font-weight: 700;
      color: #6b7896;
    }
    .okey-roundend-ready.ok {
      color: #17733a;
    }
    .okey-roundend-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      padding-top: 4px;
    }
    .okey-roundend-progress {
      font-size: 0.82rem;
      color: var(--kh-muted, #d8c4a0);
      font-weight: 600;
    }
    .okey-cift-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(31, 95, 168, 0.85);
      border: 1px solid var(--kh-cini-hi, #5fb3e6);
      color: #eef7ff;
      font-size: 0.78rem;
      font-weight: 700;
    }
    .okey-broken-card {
      width: min(440px, 92vw);
    }
    .okey-broken-summary {
      display: flex;
      flex-direction: column;
      gap: 5px;
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(20, 12, 8, 0.56);
      border: 1px solid rgba(255, 214, 155, 0.24);
      text-align: left;
    }
    .okey-broken-subtitle {
      font-size: 0.78rem;
      font-weight: 700;
      color: #ffd58a;
      margin-bottom: 2px;
    }
    .okey-broken-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 0.84rem;
      color: #fff3e6;
    }
    .okey-broken-name {
      font-weight: 600;
    }
    .okey-broken-score {
      font-variant-numeric: tabular-nums;
      color: #ffe2b3;
    }
    .okey-penalty-feed {
      position: fixed;
      top: 64px;
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      max-width: min(460px, calc(100vw - 24px));
      z-index: 28;
      pointer-events: none;
    }
    .okey-penalty-banner {
      border-radius: 999px;
      text-align: center;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
      opacity: 0;
      transform: translateY(-6px);
      transition: opacity 0.2s ease, transform 0.2s ease;
    }
    .okey-penalty-banner.show {
      opacity: 1;
      transform: translateY(0);
    }
    .okey-penalty-banner.mine {
      padding: 6px 18px;
      border-radius: 8px;
      background: linear-gradient(180deg, #b23a2e, #7a1d16);
      border: 1px solid var(--kh-brass, #c9a24a);
      box-shadow: inset 0 1px 0 rgba(255, 220, 190, 0.3), 0 8px 22px rgba(0, 0, 0, 0.5);
      color: #fff6ee;
      font-family: var(--kh-serif, Georgia, serif);
      font-size: 0.95rem;
      font-weight: 700;
      letter-spacing: 0.2px;
    }
    .okey-penalty-banner.other {
      padding: 3px 12px;
      border-radius: 6px;
      background: rgba(36, 21, 12, 0.88);
      border: 1px solid rgba(201, 162, 74, 0.45);
      border-left: 3px solid #b23a2e;
      color: rgba(251, 241, 220, 0.88);
      font-size: 0.76rem;
      font-weight: 600;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.32);
    }
    .okey-rack-scores {
      position: fixed;
      left: 50%;
      bottom: clamp(118px, 23vh, 215px);
      transform: translateX(-50%);
      width: min(820px, 78vw);
      display: flex;
      flex-direction: column;
      gap: 4px;
      pointer-events: none;
      z-index: 19;
    }
    .okey-rack-score-row {
      position: relative;
      height: 20px;
      width: 100%;
    }
    .okey-rack-score-badge {
      position: absolute;
      top: 0;
      transform: translateX(-50%);
      padding: 0 7px;
      border-radius: 3px;
      background: var(--kh-paper, #f6ecd2);
      border: 1px solid rgba(28, 47, 92, 0.25);
      color: var(--kh-ink, #1c2f5c);
      font-family: 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive;
      font-size: 0.74rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      box-shadow: 0 3px 10px rgba(0, 0, 0, 0.36);
    }
    .okey-rack-score-total {
      padding: 3px 9px;
      border-radius: 4px;
      background: var(--kh-paper, #f6ecd2);
      border: 1px solid rgba(28, 47, 92, 0.25);
      color: var(--kh-ink, #1c2f5c);
      font-family: 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive;
      font-size: 0.78rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    @media (max-width: 960px), (max-height: 700px) {
      .okey-penalty-feed {
        top: 56px;
      }
      .okey-rack-scores {
        bottom: clamp(92px, 21vh, 170px);
        width: min(700px, 86vw);
      }
    }
  `;
  document.head.appendChild(style);
}

// İsim plakaları artık okey-table3d.js'de doğrudan oyuncunun başı üstüne yerleşir; çağrı uyumu için boş kalır.
export function adjustTableNameplates() {}

const SVG_NS = 'http://www.w3.org/2000/svg';

// Küçük çizgi ikon (innerHTML yok; path'ler sabit dizeler)
function makeIcon(paths) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

const ICON_SOUND_ON = ['M4 9.5v5h3.5L12 18V6L7.5 9.5H4z', 'M15.5 9a4 4 0 0 1 0 6', 'M18 6.5a7.5 7.5 0 0 1 0 11'];
const ICON_SOUND_OFF = ['M4 9.5v5h3.5L12 18V6L7.5 9.5H4z', 'M16 9.5l5 5', 'M21 9.5l-5 5'];
const ICON_LEAVE = ['M13 4h6v16h-6', 'M10 8l-4 4 4 4', 'M6 12h10'];
const ICON_RULES = ['M6 4h9a3 3 0 0 1 3 3v13H9a3 3 0 0 1-3-3V4z', 'M6 17a3 3 0 0 1 3-3h9', 'M9.5 8h5', 'M9.5 11h3'];

function soundLabel() {
  return isSoundMuted() ? 'Taş sesleri kapalı (aç)' : 'Taş sesleri açık (kapat)';
}

function paintSoundBtn(btn) {
  btn.replaceChildren(makeIcon(isSoundMuted() ? ICON_SOUND_OFF : ICON_SOUND_ON));
  btn.title = soundLabel();
  btn.setAttribute('aria-label', soundLabel());
  btn.setAttribute('aria-pressed', isSoundMuted() ? 'true' : 'false');
}

function makeIconBtn(paths, label, onClick, kbd = '') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'okey-icon-btn';
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.appendChild(makeIcon(paths));
  if (kbd) {
    const k = document.createElement('span');
    k.className = 'okey-kbd';
    k.textContent = kbd;
    btn.appendChild(k);
  }
  btn.addEventListener('click', onClick);
  return btn;
}

function formatScore(val) {
  const n = Number.isFinite(val) ? val : 0;
  return n > 0 ? `+${n}` : String(n);
}

export function createOkeyHUD({ onIntent }) {
  ensureHudStyles();
  const hudEl = document.getElementById('okey-hud');
  let lastHudKey = '';
  let currentSoundBtn = null;
  let currentRulesBtn = null;

  // "Bu masanın kuralları" paneli (#okey-hud dışında; HUD yeniden çizilse de açık kalır)
  const rulesPanel = createRulesPanel();
  rulesPanel.onChange((open) => {
    if (currentRulesBtn) {
      currentRulesBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
      currentRulesBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  });

  onSoundMuteChange(() => {
    if (!currentSoundBtn) return;
    paintSoundBtn(currentSoundBtn);
  });

  // Geri sayım durumu (DOM'u her saniye sıfırdan kurmadan yalnız zamanlayıcı rozetini günceller)
  let timerEl = null;
  let activeTimer = null;
  let timerIntervalId = null;
  let lastTickDeadline = null;
  let lastTickSec = null;

  // Üst-orta kısa ceza bildirimleri (#okey-hud dışındadır; HUD yeniden çizilse de ~3 sn korunur)
  const PENALTY_DURATION_MS = 3000;
  const PENALTY_FADEOUT_MS = 240;
  const MAX_PENALTY_BANNERS = 4;
  let penaltyFeedEl = null;
  const penaltyEntries = new Set();

  function ensurePenaltyFeed() {
    if (penaltyFeedEl) return penaltyFeedEl;
    if (typeof document === 'undefined' || !document.body) return null;
    const existing = document.getElementById('okey-penalty-feed');
    if (existing) {
      penaltyFeedEl = existing;
      return penaltyFeedEl;
    }
    const el = document.createElement('div');
    el.id = 'okey-penalty-feed';
    el.className = 'okey-penalty-feed';
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
    penaltyFeedEl = el;
    return penaltyFeedEl;
  }

  function removePenaltyEntry(entry) {
    if (!entry || entry.removed) return;
    entry.removed = true;
    clearTimeout(entry.hideTimer);
    clearTimeout(entry.removeTimer);
    penaltyEntries.delete(entry);
    if (entry.el && entry.el.parentNode) {
      entry.el.parentNode.removeChild(entry.el);
    }
  }

  function clearPenaltyNotices() {
    for (const entry of Array.from(penaltyEntries)) {
      removePenaltyEntry(entry);
    }
  }

  function showPenaltyNotice({ text, isMine = false, durationMs = PENALTY_DURATION_MS }) {
    if (!text) return;
    const feed = ensurePenaltyFeed();
    if (!feed) return;

    while (penaltyEntries.size >= MAX_PENALTY_BANNERS) {
      const oldest = penaltyEntries.values().next().value;
      removePenaltyEntry(oldest);
    }

    const banner = document.createElement('div');
    banner.className = isMine ? 'okey-penalty-banner mine' : 'okey-penalty-banner other';
    banner.textContent = text;
    feed.appendChild(banner);

    const entry = { el: banner, hideTimer: null, removeTimer: null, removed: false };
    penaltyEntries.add(entry);

    const reveal = () => {
      if (!entry.removed) banner.classList.add('show');
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(reveal);
    } else {
      reveal();
    }

    entry.hideTimer = setTimeout(() => {
      banner.classList.remove('show');
      entry.removeTimer = setTimeout(() => removePenaltyEntry(entry), PENALTY_FADEOUT_MS);
    }, durationMs);
  }

  function emit(intent) {
    onIntent?.(intent);
  }

  function makeBtn(label, className, onClick, disabled = false, title = '') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.disabled = disabled;
    if (title) btn.title = title;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function stopTimerLoop() {
    if (timerIntervalId !== null) {
      clearInterval(timerIntervalId);
      timerIntervalId = null;
    }
    activeTimer = null;
    timerEl = null;
  }

  function refreshTimerBadge() {
    if (!timerEl || !activeTimer) return;
    const sec = computeRemainingSeconds(
      activeTimer.siraBitisMs,
      activeTimer.clockAnchor,
      performance.now()
    );
    if (sec === null) {
      timerEl.classList.add('hidden');
      return;
    }
    timerEl.classList.remove('hidden');
    timerEl.textContent = String(sec);
    timerEl.title = `${sec} sn`;
    timerEl.classList.toggle('urgent', sec <= 10);

    if (activeTimer.myTurn && sec > 0 && sec <= 10) {
      if (sec !== lastTickSec || activeTimer.siraBitisMs !== lastTickDeadline) {
        lastTickSec = sec;
        lastTickDeadline = activeTimer.siraBitisMs;
        playOkeySound('tick', { volume: sec <= 3 ? 0.85 : 0.45 });
      }
    }
  }

  function syncTimerLoop(turnTimer) {
    if (!turnTimer) {
      stopTimerLoop();
      return;
    }
    activeTimer = turnTimer;
    refreshTimerBadge();
    if (timerIntervalId === null) {
      timerIntervalId = setInterval(refreshTimerBadge, 200);
    }
  }

  function update(vm) {
    if (!hudEl) return;
    if (!vm) {
      stopTimerLoop();
      clearPenaltyNotices();
      currentSoundBtn = null;
      currentRulesBtn = null;
      rulesPanel.close();
      if (lastHudKey !== 'empty') {
        lastHudKey = 'empty';
        hudEl.className = 'hidden';
        hudEl.replaceChildren();
      }
      return;
    }

    const hudKey = `${vm.tableId ?? 0}:${vm.version}`;
    if (hudKey === lastHudKey) return;
    lastHudKey = hudKey;

    const visible = vm.phase === 'game' || vm.phase === 'spectate';
    if (!visible) {
      stopTimerLoop();
      clearPenaltyNotices();
      currentSoundBtn = null;
      currentRulesBtn = null;
      rulesPanel.close();
      hudEl.className = 'hidden';
      hudEl.replaceChildren();
      return;
    }

    const spectator = vm.phase === 'spectate';
    hudEl.className = spectator ? 'hud-spectate' : 'hud-game';
    hudEl.replaceChildren();

    // --- 1) Üst orta durum levhası: sıra + geri sayım + el; eylemler küçük ikon ---
    const topBar = document.createElement('div');
    topBar.className = 'okey-hud-top';
    if (vm.statusVariant === 'my-turn') topBar.classList.add('my-turn');
    else if (vm.statusVariant === 'away-wait') topBar.classList.add('away-wait');
    topBar.title = `Masa ${(vm.tableId ?? 0) + 1}`;

    if (vm.statusVariant !== 'normal') {
      const dot = document.createElement('span');
      dot.className = 'okey-turn-dot';
      topBar.appendChild(dot);
    }

    // "Ana — açıklama" biçimindeki durum metni iki kademeye ayrılır
    const rawStatus = String(vm.statusText || '');
    const cut = rawStatus.indexOf(' — ');
    const turnWrap = document.createElement('div');
    turnWrap.className = 'okey-turn';
    turnWrap.title = rawStatus;
    const turnMain = document.createElement('span');
    turnMain.className = 'okey-turn-main';
    turnMain.textContent = cut >= 0 ? rawStatus.slice(0, cut) : rawStatus;
    turnWrap.appendChild(turnMain);
    if (cut >= 0) {
      const turnSub = document.createElement('span');
      turnSub.className = 'okey-turn-sub';
      turnSub.textContent = rawStatus.slice(cut + 3);
      turnWrap.appendChild(turnSub);
    }
    topBar.appendChild(turnWrap);

    if (vm.turnTimer) {
      timerEl = document.createElement('span');
      timerEl.className = 'okey-timer-pill';
      timerEl.setAttribute('role', 'timer');
      topBar.appendChild(timerEl);
      syncTimerLoop(vm.turnTimer);
    } else {
      stopTimerLoop();
    }

    if (vm.roundText) {
      const sep = document.createElement('span');
      sep.className = 'okey-hud-sep';
      topBar.appendChild(sep);
      const round = document.createElement('span');
      round.className = 'okey-hud-round';
      round.textContent = vm.takimli ? `${vm.roundText} · Takımlı` : vm.roundText;
      topBar.appendChild(round);
    }

    const sep2 = document.createElement('span');
    sep2.className = 'okey-hud-sep';
    topBar.appendChild(sep2);

    const icons = document.createElement('div');
    icons.className = 'okey-hud-icons';

    // Bu masanın kuralları (oyuncu/yancı/izleyici üst durum levhasında)
    rulesPanel.setTable({ takimli: vm.takimli, elSayisi: vm.elSayisi });
    const rulesBtn = makeIconBtn(ICON_RULES, 'Bu masanın kuralları', () => rulesPanel.toggle());
    rulesBtn.classList.add('okey-rules-btn');
    rulesBtn.setAttribute('aria-controls', 'okey-rules-panel');
    rulesBtn.setAttribute('aria-pressed', rulesPanel.isOpen() ? 'true' : 'false');
    rulesBtn.setAttribute('aria-expanded', rulesPanel.isOpen() ? 'true' : 'false');
    currentRulesBtn = rulesBtn;
    icons.appendChild(rulesBtn);

    // Taş sesleri aç/kapa (tercih localStorage'da; HUD yeniden çizilse de korunur)
    const soundBtn = makeIconBtn(ICON_SOUND_ON, soundLabel(), () => {
      toggleSoundMuted();
      paintSoundBtn(soundBtn);
    });
    paintSoundBtn(soundBtn);
    currentSoundBtn = soundBtn;
    icons.appendChild(soundBtn);

    if (spectator) {
      icons.appendChild(
        makeIconBtn(ICON_LEAVE, 'İzlemeyi kapat (Q)', () => emit({ type: 'stopSpectating' }), 'Q')
      );
    } else {
      icons.appendChild(
        makeIconBtn(ICON_LEAVE, 'Masadan kalk (Q)', () => emit({ type: 'stand' }), 'Q')
      );
    }

    topBar.appendChild(icons);
    hudEl.appendChild(topBar);

    // --- 2) Oyun Bitti (tüm eller tamamlandı) kartı ---
    if (vm.gameOver) {
      const card = document.createElement('div');
      card.className = 'okey-hud-gameover okey-gameover-banner';

      const gTitle = document.createElement('div');
      gTitle.className = 'okey-gameover-title';
      const elCount = vm.gameOver.elSayisi || 5;
      gTitle.textContent = `🏆 ${elCount} El Tamamlandı — Kazanan: ${vm.gameOver.winnerName}`;
      card.appendChild(gTitle);

      const ranks = document.createElement('div');
      ranks.className = 'okey-gameover-ranks';
      for (let i = 0; i < vm.gameOver.ranks.length; i++) {
        const r = vm.gameOver.ranks[i];
        const pill = document.createElement('span');
        pill.className = r.isWinner ? 'okey-rank-pill winner' : 'okey-rank-pill';
        pill.textContent = `${r.place}. ${r.name}: ${r.total}`;
        ranks.appendChild(pill);
      }
      card.appendChild(ranks);

      if (vm.gameOver.canRestart) {
        const restartControls = document.createElement('div');
        restartControls.className = 'okey-btn-group';

        const soloBtn = makeBtn(
          'Takımsız',
          vm.selectedTakimli ? 'okey-btn' : 'okey-btn okey-btn-gold',
          () => emit({ type: 'setTakimli', takimli: false })
        );
        soloBtn.setAttribute('aria-pressed', vm.selectedTakimli ? 'false' : 'true');
        restartControls.appendChild(soloBtn);

        const teamBtn = makeBtn(
          'Takımlı',
          vm.selectedTakimli ? 'okey-btn okey-btn-gold' : 'okey-btn',
          () => emit({ type: 'setTakimli', takimli: true })
        );
        teamBtn.setAttribute('aria-pressed', vm.selectedTakimli ? 'true' : 'false');
        restartControls.appendChild(teamBtn);

        restartControls.appendChild(
          makeBtn('Yeni Oyun Başlat', 'okey-btn okey-btn-primary', () =>
            emit({ type: 'restartGame' })
          )
        );
        card.appendChild(restartControls);
      }

      hudEl.appendChild(card);
    } else if (vm.roundEnd) {
      // --- 2b) El Sonu Ara Kartı ---
      const re = vm.roundEnd;
      const card = document.createElement('div');
      card.className = 'okey-roundend-card';

      const head = document.createElement('div');
      head.className = 'okey-roundend-head';

      const title = document.createElement('div');
      title.className = 'okey-roundend-title';
      title.textContent = `El Sonu · ${re.bitisTypeText}`;
      head.appendChild(title);

      if (re.bitisSummary && re.bitisSummary !== re.bitisTypeText) {
        const sub = document.createElement('div');
        sub.className = 'okey-roundend-sub';
        sub.textContent = re.bitisSummary;
        head.appendChild(sub);
      }
      card.appendChild(head);

      const table = document.createElement('div');
      table.className = 'okey-roundend-table';

      const headRow = document.createElement('div');
      headRow.className = 'okey-roundend-row head';
      const h1 = document.createElement('span');
      h1.textContent = 'Oyuncu';
      const h2 = document.createElement('span');
      h2.className = 'okey-roundend-col-num';
      h2.textContent = 'El';
      const h3 = document.createElement('span');
      h3.className = 'okey-roundend-col-num';
      h3.textContent = 'Toplam';
      const h4 = document.createElement('span');
      h4.className = 'okey-roundend-ready';
      h4.textContent = 'Hazır';
      headRow.appendChild(h1);
      headRow.appendChild(h2);
      headRow.appendChild(h3);
      headRow.appendChild(h4);
      table.appendChild(headRow);

      for (let i = 0; i < re.rows.length; i++) {
        const r = re.rows[i];
        const row = document.createElement('div');
        row.className = r.isMine ? 'okey-roundend-row me' : 'okey-roundend-row';

        const nameEl = document.createElement('span');
        nameEl.className = 'okey-roundend-name';
        nameEl.textContent = r.name;
        row.appendChild(nameEl);

        const elScore = document.createElement('span');
        elScore.className =
          r.elPuani < 0 ? 'okey-roundend-col-num neg' : 'okey-roundend-col-num';
        elScore.textContent = formatScore(r.elPuani);
        row.appendChild(elScore);

        const totScore = document.createElement('span');
        totScore.className = 'okey-roundend-col-num';
        totScore.textContent = String(r.toplam);
        row.appendChild(totScore);

        const readyEl = document.createElement('span');
        readyEl.className = r.hazir ? 'okey-roundend-ready ok' : 'okey-roundend-ready';
        readyEl.textContent = r.hazir ? '✓ Hazır' : 'Bekliyor';
        row.appendChild(readyEl);

        if (r.cezalar.length > 0) {
          const pensWrap = document.createElement('div');
          pensWrap.className = 'okey-roundend-pens';
          for (let pi = 0; pi < r.cezalar.length; pi++) {
            const pen = document.createElement('span');
            pen.className = 'okey-roundend-pen';
            pen.textContent = r.cezalar[pi];
            pensWrap.appendChild(pen);
          }
          row.appendChild(pensWrap);
        }

        table.appendChild(row);
      }
      card.appendChild(table);

      const footer = document.createElement('div');
      footer.className = 'okey-roundend-footer';

      const prog = document.createElement('span');
      prog.className = 'okey-roundend-progress';
      prog.textContent = `Hazır: ${re.readyCount}/4`;
      footer.appendChild(prog);

      if (re.canReady) {
        footer.appendChild(
          makeBtn(
            re.myReady ? 'Hazırsın ✓' : 'Hazırım',
            'okey-btn okey-btn-primary',
            () => emit({ type: 'readyNextHand' }),
            re.myReady
          )
        );
      }

      card.appendChild(footer);
      hudEl.appendChild(card);
    }

    // İzleyici modunda alt araç çubuğu yok
    if (spectator) return;

    // --- 2c) Istaka blok puan etiketleri (yalnız puan göstergesi ayarı açıkken; el tutma/eşik vurgusu yok) ---
    if (vm.showScoreIndicator && vm.rackScore && Array.isArray(vm.rackScore.blocks)) {
      const blocks = vm.rackScore.blocks;
      if (blocks.length > 0) {
        const rackScoresEl = document.createElement('div');
        rackScoresEl.className = 'okey-rack-scores';

        // row 1 ıstakanın üst sırası, row 0 ön (alt) sırasıdır
        for (const rowIdx of [1, 0]) {
          const rowBlocks = blocks.filter((b) => b.row === rowIdx);
          if (rowBlocks.length === 0) continue;
          const rowEl = document.createElement('div');
          rowEl.className = 'okey-rack-score-row';
          for (let i = 0; i < rowBlocks.length; i++) {
            const b = rowBlocks[i];
            const badge = document.createElement('span');
            badge.className = 'okey-rack-score-badge';
            badge.style.left = `${((b.midCol + 0.5) / 15) * 100}%`;
            badge.textContent = String(b.deger);
            rowEl.appendChild(badge);
          }
          rackScoresEl.appendChild(rowEl);
        }

        if (rackScoresEl.childNodes.length > 0) {
          hudEl.appendChild(rackScoresEl);
        }
      }
    }

    // --- 3) Alt araç çubuğu ---
    const bottomBar = document.createElement('div');
    bottomBar.className = 'okey-hud-bottom';

    // Sol: sıralama, puan toplamı (ayar açıksa) ve seçim temizleme
    const leftGroup = document.createElement('div');
    leftGroup.className = 'okey-btn-group';
    leftGroup.appendChild(
      makeBtn('Seri diz', 'okey-btn', () => emit({ type: 'sortSeri' }))
    );
    leftGroup.appendChild(
      makeBtn('Çift diz', 'okey-btn', () => emit({ type: 'sortCift' }))
    );
    if (vm.showScoreIndicator && vm.rackScore) {
      const totalPill = document.createElement('span');
      totalPill.className = 'okey-rack-score-total';
      totalPill.textContent = `Toplam: ${vm.rackScore.total}`;
      leftGroup.appendChild(totalPill);
    }
    if (vm.selectedIds.size > 0) {
      leftGroup.appendChild(
        makeBtn(`Seçimi temizle (${vm.selectedIds.size})`, 'okey-btn', () =>
          emit({ type: 'clearSelection' })
        )
      );
    }
    bottomBar.appendChild(leftGroup);

    // Orta: Pas / Alma, Geri Bırak, Aç (OtomatikAc), Yeni dizi / Çift işleme durumu
    const midGroup = document.createElement('div');
    midGroup.className = 'okey-btn-group';

    if (vm.canPassEmptyDeck) {
      midGroup.appendChild(
        makeBtn('Pas / Alma', 'okey-btn okey-btn-gold', () => emit({ type: 'passEmptyDeck' }))
      );
    }

    if (vm.canReturnLeft) {
      midGroup.appendChild(
        makeBtn('Geri Bırak (+101)', 'okey-btn okey-btn-danger', () =>
          emit({ type: 'returnLeft' })
        )
      );
    }

    if (vm.canPlay && vm.selectedIds.size === 1) {
      midGroup.appendChild(
        makeBtn('At', 'okey-btn okey-btn-gold', () => emit({ type: 'discardSelected' }))
      );
    }

    if (!vm.myOpened) {
      midGroup.appendChild(
        makeBtn(
          'Aç',
          'okey-btn okey-btn-primary',
          () => emit({ type: 'openMelds' }),
          !vm.canPlay || Boolean(vm.failedOpenThisTurn),
          vm.failedOpenThisTurn
            ? 'Bu turda hatalı açma yaptın, sonraki turda tekrar deneyebilirsin'
            : ''
        )
      );
    } else {
      if (vm.myOpenType === 'SeriVeyaPer') {
        midGroup.appendChild(
          makeBtn(
            'Yeni dizi',
            'okey-btn okey-btn-primary',
            () => emit({ type: 'newMeld' }),
            !(vm.canPlay && vm.selectedIds.size >= 3)
          )
        );
      }

      if (vm.pendingCiftMeld) {
        const chip = document.createElement('span');
        chip.className = 'okey-cift-chip';
        chip.textContent = `Çift işleme (${vm.pendingCiftMeld.targetName}): 2. taşı da bırak`;
        midGroup.appendChild(chip);
        midGroup.appendChild(
          makeBtn('İptal', 'okey-btn', () => emit({ type: 'cancelCiftMeld' }))
        );
      } else if (vm.canPlay) {
        const tip = document.createElement('span');
        tip.className = 'okey-hud-tip';
        tip.textContent = 'İşle: taşı diziye ya da 2 taşı çift alanına sürükle';
        midGroup.appendChild(tip);
      }
    }

    if (midGroup.childNodes.length > 0) bottomBar.appendChild(midGroup);

    // Sağ: hamle ipucu
    const rightGroup = document.createElement('div');
    rightGroup.className = 'okey-btn-group';
    const hint = document.createElement('span');
    hint.className = 'okey-hud-tip';
    if (vm.canDraw) {
      if (vm.canPassEmptyDeck) {
        hint.textContent = 'Deste boş — soldan al ya da Pas / Alma';
      } else {
        hint.textContent = vm.canTakeLeft
          ? 'Desteden ya da soldaki yığından taşı ıstakana sürükle'
          : 'Desteden taşı ıstakana sürükle';
      }
    } else if (vm.canPlay) {
      hint.textContent = 'At: taşı sağdaki AT alanına sürükle ya da çift tıkla';
    } else {
      hint.textContent = '';
    }
    if (hint.textContent) {
      rightGroup.appendChild(hint);
      bottomBar.appendChild(rightGroup);
    }

    hudEl.appendChild(bottomBar);
  }

  return {
    update,
    showPenaltyNotice,
    clearPenaltyNotices,
    closeRulesPanel: () => rulesPanel.close(),
    isRulesPanelOpen: () => rulesPanel.isOpen(),
  };
}
