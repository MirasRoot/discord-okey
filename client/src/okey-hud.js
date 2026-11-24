// 3D Okey masası için ince DOM HUD (#okey-hud).
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent ile yazılır.
import { computeRemainingSeconds } from './okey-flow.js';
import { isSoundMuted, onSoundMuteChange, playOkeySound, toggleSoundMuted } from './okey-sound.js';

const STYLE_ID = 'okey-v1-flow-styles';

function ensureHudStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .okey-timer-pill {
      padding: 3px 10px;
      border-radius: 999px;
      background: rgba(18, 40, 26, 0.9);
      border: 1px solid rgba(210, 236, 214, 0.42);
      color: #f4fff4;
      font-size: 0.82rem;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      min-width: 56px;
      text-align: center;
    }
    .okey-timer-pill.hidden {
      display: none;
    }
    .okey-timer-pill.urgent {
      background: rgba(168, 28, 24, 0.96);
      border-color: #ffd166;
      color: #fff8eb;
      box-shadow: 0 0 14px rgba(255, 92, 72, 0.65);
      transform: scale(1.06);
    }
    .okey-roundend-card {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      width: min(560px, calc(100vw - 24px));
      max-height: calc(100vh - 130px);
      overflow-y: auto;
      padding: 16px 18px;
      border-radius: 14px;
      background: rgba(24, 42, 30, 0.96);
      border: 2px solid rgba(226, 176, 112, 0.72);
      box-shadow: 0 18px 46px rgba(0, 0, 0, 0.62);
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
      font-size: 1.06rem;
      font-weight: 800;
      color: #ffe285;
    }
    .okey-roundend-sub {
      font-size: 0.86rem;
      color: #d9edd9;
    }
    .okey-roundend-table {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .okey-roundend-row {
      display: grid;
      grid-template-columns: minmax(0, 1.4fr) minmax(0, 0.7fr) minmax(0, 0.7fr) minmax(0, 0.85fr);
      gap: 8px;
      align-items: start;
      padding: 6px 8px;
      border-radius: 8px;
      background: rgba(14, 28, 19, 0.72);
      border: 1px solid rgba(190, 232, 200, 0.16);
      font-size: 0.84rem;
    }
    .okey-roundend-row.head {
      background: transparent;
      border: none;
      border-bottom: 1px solid rgba(255, 224, 150, 0.28);
      border-radius: 0;
      padding: 2px 8px 5px;
      font-size: 0.76rem;
      font-weight: 700;
      color: #e6d4b5;
    }
    .okey-roundend-row.me {
      border-color: rgba(246, 196, 83, 0.65);
      background: rgba(74, 62, 18, 0.45);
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
      color: #7ae582;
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
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(154, 34, 28, 0.78);
      border: 1px solid rgba(255, 165, 155, 0.45);
      color: #ffecea;
    }
    .okey-roundend-ready {
      text-align: right;
      font-size: 0.78rem;
      font-weight: 700;
      color: #c8d8cc;
    }
    .okey-roundend-ready.ok {
      color: #7ae582;
    }
    .okey-roundend-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      padding-top: 4px;
      border-top: 1px solid rgba(255, 224, 150, 0.22);
    }
    .okey-roundend-progress {
      font-size: 0.82rem;
      color: #d9edd9;
      font-weight: 600;
    }
    .okey-cift-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(20, 108, 92, 0.9);
      border: 1px solid rgba(110, 236, 212, 0.65);
      color: #eafffa;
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
      padding: 8px 18px;
      background: rgba(156, 26, 22, 0.94);
      border: 1.5px solid rgba(255, 204, 128, 0.85);
      color: #fff8f0;
      font-size: 0.94rem;
      font-weight: 800;
      letter-spacing: 0.2px;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.48), 0 0 14px rgba(255, 92, 72, 0.35);
    }
    .okey-penalty-banner.other {
      padding: 4px 12px;
      background: rgba(34, 22, 18, 0.78);
      border: 1px solid rgba(255, 175, 155, 0.34);
      color: rgba(255, 232, 220, 0.84);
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
      padding: 1px 7px;
      border-radius: 999px;
      background: rgba(28, 17, 11, 0.86);
      border: 1px solid rgba(226, 176, 112, 0.52);
      color: #fff3e0;
      font-size: 0.74rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      box-shadow: 0 3px 10px rgba(0, 0, 0, 0.36);
    }
    .okey-rack-score-total {
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(28, 17, 11, 0.84);
      border: 1px solid rgba(226, 176, 112, 0.45);
      color: #ffe2b3;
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

// Yan oyuncuların 3D isim panellerini ("Ad / N taş") yan ıstaka uçlarını örtmeyecek şekilde biraz yukarı/dışarı alır.
export function adjustTableNameplates(tableGroup) {
  if (!tableGroup || !Array.isArray(tableGroup.children)) return;
  for (let i = 0; i < tableGroup.children.length; i++) {
    const child = tableGroup.children[i];
    if (!child || !Array.isArray(child.children)) continue;
    for (let j = 0; j < child.children.length; j++) {
      const node = child.children[j];
      if (
        node &&
        node.isSprite &&
        node.position &&
        node.scale &&
        Math.abs(node.position.y - 0.3) < 0.05 &&
        node.scale.x >= 0.75
      ) {
        node.position.y = 0.44;
        node.position.z += 0.1;
      }
    }
  }
}

function soundLabel() {
  return isSoundMuted() ? 'Ses: Kapalı' : 'Ses: Açık';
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

  onSoundMuteChange(() => {
    if (!currentSoundBtn) return;
    currentSoundBtn.textContent = soundLabel();
    currentSoundBtn.setAttribute('aria-pressed', isSoundMuted() ? 'true' : 'false');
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
    timerEl.textContent = `${sec} sn`;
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
      hudEl.className = 'hidden';
      hudEl.replaceChildren();
      return;
    }

    const spectator = vm.phase === 'spectate';
    hudEl.className = spectator ? 'hud-spectate' : 'hud-game';
    hudEl.replaceChildren();

    // --- 1) Üst orta durum çubuğu ---
    const topBar = document.createElement('div');
    topBar.className = 'okey-hud-top';

    const statusPill = document.createElement('div');
    statusPill.className = 'okey-status-pill';
    if (vm.statusVariant === 'my-turn') statusPill.classList.add('my-turn');
    else if (vm.statusVariant === 'away-wait') statusPill.classList.add('away-wait');
    statusPill.textContent = vm.statusText;
    topBar.appendChild(statusPill);

    if (vm.turnTimer) {
      timerEl = document.createElement('span');
      timerEl.className = 'okey-timer-pill';
      topBar.appendChild(timerEl);
      syncTimerLoop(vm.turnTimer);
    } else {
      stopTimerLoop();
    }

    const meta = document.createElement('div');
    meta.className = 'okey-hud-meta';

    const infoSpan = document.createElement('span');
    infoSpan.className = 'okey-hud-info';
    const tableTag = `Masa ${(vm.tableId ?? 0) + 1}`;
    const teamTag = vm.takimli ? ' · Takımlı' : '';
    infoSpan.textContent = `${tableTag}${teamTag} · ${vm.roundText}`;
    meta.appendChild(infoSpan);

    if (vm.hasScorebook) {
      meta.appendChild(
        makeBtn(
          vm.scorebookCollapsed ? 'Defter' : 'Defteri Gizle',
          'okey-btn okey-hud-btn',
          () => emit({ type: 'toggleScorebook' })
        )
      );
    }

    // Taş sesleri aç/kapa (tercih localStorage'da; HUD yeniden çizilse de korunur)
    const soundBtn = makeBtn(soundLabel(), 'okey-btn okey-hud-btn', () => {
      toggleSoundMuted();
      soundBtn.textContent = soundLabel();
      soundBtn.setAttribute('aria-pressed', isSoundMuted() ? 'true' : 'false');
    });
    soundBtn.setAttribute('aria-pressed', isSoundMuted() ? 'true' : 'false');
    currentSoundBtn = soundBtn;
    meta.appendChild(soundBtn);

    if (spectator) {
      meta.appendChild(
        makeBtn('İzlemeyi Kapat (Q)', 'okey-btn okey-hud-btn', () =>
          emit({ type: 'stopSpectating' })
        )
      );
    } else {
      meta.appendChild(
        makeBtn('Kalk (Q)', 'okey-btn okey-hud-btn', () => emit({ type: 'stand' }))
      );
    }

    topBar.appendChild(meta);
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
      } else {
        const tip = document.createElement('span');
        tip.className = 'okey-hud-tip';
        tip.textContent = vm.canPlay
          ? 'İşle: taşı diziye veya 2 taşı çift alanına sürükle'
          : 'Sıra sende değil';
        midGroup.appendChild(tip);
      }
    }

    bottomBar.appendChild(midGroup);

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
      hint.textContent = 'Atmak için taşı sağdaki AT alanına sürükle (çift tık da olur)';
    } else {
      hint.textContent = '';
    }
    if (hint.textContent) {
      rightGroup.appendChild(hint);
      bottomBar.appendChild(rightGroup);
    }

    hudEl.appendChild(bottomBar);
  }

  return { update, showPenaltyNotice, clearPenaltyNotices };
}
