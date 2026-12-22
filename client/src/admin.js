// Yönetici paneli (yalnız sunucu state yayınında `ben_admin === true` gelirse görünür).
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent ile yazılır.

import { createAdminTvTestSection } from './tv-test.js';

const ADMIN_STYLE_ID = 'kahvehane-admin-styles';

function ensureAdminStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(ADMIN_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = ADMIN_STYLE_ID;
  style.textContent = `
    .admin-section {
      display: flex;
      flex-direction: column;
      gap: 6px;
      flex: 1 1 0;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
      padding: 2px 6px 4px;
      border: 1px solid transparent;
      border-radius: 8px;
      outline: none;
      transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
    }
    .admin-section.hidden {
      display: none;
    }
    .admin-section.admin-focused {
      border-color: rgba(240, 215, 140, 0.42);
      background: rgba(201, 162, 74, 0.05);
      box-shadow: inset 0 0 0 1px rgba(201, 162, 74, 0.14);
    }
    .admin-section:focus-visible {
      outline: 2px solid var(--kh-cini-hi, #5fb3e6);
      outline-offset: -2px;
    }
    .admin-title {
      text-align: center;
      padding-bottom: 7px;
      border-bottom: 1px solid rgba(201, 162, 74, 0.4);
      flex-shrink: 0;
      transition: color 0.16s ease, border-color 0.16s ease;
    }
    .admin-section.admin-focused .admin-title {
      color: #fff6d8;
      border-bottom-color: var(--kh-brass-hi, #f0d78c);
    }
    .admin-body {
      display: flex;
      flex-direction: column;
      gap: 4px;
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      padding-right: 4px;
      scrollbar-width: thin;
      scrollbar-color: rgba(201, 162, 74, 0.5) rgba(10, 5, 2, 0.25);
    }
    .admin-body::-webkit-scrollbar {
      width: 6px;
    }
    .admin-body::-webkit-scrollbar-track {
      background: rgba(10, 5, 2, 0.25);
      border-radius: 3px;
    }
    .admin-body::-webkit-scrollbar-thumb {
      background: rgba(201, 162, 74, 0.52);
      border-radius: 3px;
    }
    .admin-body::-webkit-scrollbar-thumb:hover {
      background: rgba(240, 215, 140, 0.72);
    }
    .admin-subtitle {
      margin: 5px 2px 1px;
      font-family: var(--kh-serif, Georgia, serif);
      font-size: 0.74rem;
      font-weight: 700;
      letter-spacing: 1.4px;
      text-transform: uppercase;
      color: var(--kh-brass, #c9a24a);
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .admin-subtitle::after {
      content: '';
      flex: 1 1 auto;
      height: 1px;
      background: linear-gradient(90deg, rgba(201, 162, 74, 0.45), transparent);
    }
    .admin-subtitle:first-child {
      margin-top: 0;
    }
    .admin-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .admin-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 10px;
      border-radius: 7px;
      background: rgba(10, 5, 2, 0.32);
      border: 1px solid rgba(201, 162, 74, 0.16);
    }
    .admin-row-col {
      flex-direction: column;
      align-items: stretch;
      gap: 6px;
    }
    .admin-table-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-width: 0;
    }
    .admin-info {
      display: flex;
      flex-direction: column;
      min-width: 0;
      flex: 1 1 auto;
    }
    .admin-name-row {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .admin-name {
      font-size: 0.82rem;
      font-weight: 700;
      color: var(--kh-cream, #fbf1dc);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .admin-bot-tag {
      flex-shrink: 0;
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 0.66rem;
      font-weight: 700;
      letter-spacing: 0.4px;
      text-transform: uppercase;
      color: var(--kh-cream, #fbf1dc);
      background: rgba(95, 179, 230, 0.2);
      border: 1px solid rgba(95, 179, 230, 0.45);
    }
    .admin-meta {
      font-size: 0.72rem;
      color: var(--kh-muted, #d8c4a0);
    }
    .admin-actions {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
      flex-wrap: wrap;
    }
    .admin-actions .okey-btn {
      padding: 4px 8px;
      font-size: 0.74rem;
    }
    .admin-select {
      flex: 1 1 auto;
      min-width: 0;
      padding: 4px 6px;
      border-radius: 6px;
      border: 1px solid var(--kh-brass-lo, #7a5a22);
      background: rgba(18, 10, 6, 0.88);
      color: var(--kh-cream, #fbf1dc);
      font-size: 0.76rem;
    }
    .admin-select-compact {
      flex: 0 0 auto;
      width: auto;
      min-width: 44px;
    }
    .admin-select:focus-visible {
      outline: 2px solid var(--kh-cini-hi, #5fb3e6);
      outline-offset: 1px;
      border-color: var(--kh-brass, #c9a24a);
    }
    .admin-empty {
      font-size: 0.76rem;
      color: var(--kh-muted, #d8c4a0);
      font-style: italic;
      padding: 2px 4px;
    }
    .admin-dynamic-body,
    .admin-tv-section {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .admin-tv-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .admin-tv-output {
      margin: 2px 0 0;
      padding: 8px 9px;
      border-radius: 6px;
      background: rgba(14, 8, 5, 0.85);
      border: 1px solid rgba(201, 162, 74, 0.28);
      color: var(--kh-cream, #fbf1dc);
      font-family: Consolas, 'Cascadia Mono', monospace;
      font-size: 0.72rem;
      line-height: 1.45;
      white-space: pre-wrap;
      word-break: break-word;
      user-select: text;
    }
    .admin-tv-output.hidden,
    .admin-tv-fallback-wrap.hidden {
      display: none;
    }
    .admin-tv-fallback-wrap {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-top: 2px;
    }
    .admin-tv-fallback {
      width: 100%;
      padding: 7px 8px;
      border-radius: 6px;
      border: 1px solid var(--kh-brass, #c9a24a);
      background: rgba(12, 7, 4, 0.94);
      color: var(--kh-brass-hi, #f0d78c);
      font-family: Consolas, 'Cascadia Mono', monospace;
      font-size: 0.72rem;
      line-height: 1.4;
      resize: vertical;
      user-select: text;
    }
    .admin-tv-fallback:focus-visible {
      outline: 2px solid var(--kh-cini-hi, #5fb3e6);
      outline-offset: 1px;
    }
    @media (max-width: 899px) {
      .admin-section {
        flex: 0 0 auto;
        overflow: visible;
      }
      .admin-body {
        flex: 0 0 auto;
        overflow-y: visible;
        padding-right: 0;
      }
    }
  `;
  document.head.appendChild(style);
}

function formatPlayerLocation(p) {
  const parts = [];
  if (p.seat !== null && p.tableId !== null) {
    parts.push(`Masa ${p.tableId + 1} · K${p.seat + 1}`);
  } else if (p.yanci !== null && p.yanciTableId !== null) {
    parts.push(`Yancı · M${p.yanciTableId + 1}`);
  } else if (p.blackjack !== null && p.blackjack !== undefined) {
    parts.push(`Blackjack · K${p.blackjack + 1}`);
  } else if (
    p.tavlaSeat !== null &&
    p.tavlaSeat !== undefined &&
    p.tavlaTableId !== null &&
    p.tavlaTableId !== undefined
  ) {
    parts.push(`Tavla M${p.tavlaTableId + 1} · ${p.tavlaSeat === 0 ? 'Beyaz' : 'Siyah'}`);
  } else if (p.salon !== null) {
    parts.push('Salon');
  } else {
    parts.push('Ayakta');
  }
  if (p.away) parts.push('Uzakta');
  if (p.engelli) parts.push('Engelli');
  return parts.join(' · ');
}

export function createAdminPanel({
  send,
  getPlayers,
  getMyId,
  getBlockedIds,
  getTableInfo,
  tableCount = 2,
  getTavlaTableInfo,
  tavlaTableCount = 2,
} = {}) {
  if (typeof document === 'undefined' || !document.body) {
    return {
      element: null,
      setAdmin() {},
      isAdmin: () => false,
      sync() {},
      focus() {
        return false;
      },
      clearFocus() {},
    };
  }

  ensureAdminStyles();

  const root = document.createElement('div');
  root.className = 'admin-section hidden';
  root.tabIndex = -1;
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Yönetici Paneli');

  let adminEnabled = false;
  let lastSig = '';
  let headerEl = null;
  let bodyEl = null;
  let dynamicBodyEl = null;
  let tvTestWidget = null;
  const selectedCandidates = new Map();
  const selectedBotCounts = new Map();

  function disposeTvTestWidget() {
    if (tvTestWidget) {
      tvTestWidget.dispose();
      tvTestWidget = null;
    }
  }

  function ensureShell() {
    if (
      headerEl &&
      bodyEl &&
      dynamicBodyEl &&
      tvTestWidget &&
      root.contains(headerEl) &&
      root.contains(bodyEl)
    ) {
      return;
    }
    disposeTvTestWidget();
    headerEl = document.createElement('div');
    headerEl.className = 'okey-modal-title admin-title';
    headerEl.textContent = 'Yönetici Paneli (F9)';
    bodyEl = document.createElement('div');
    bodyEl.className = 'admin-body';
    dynamicBodyEl = document.createElement('div');
    dynamicBodyEl.className = 'admin-dynamic-body';
    tvTestWidget = createAdminTvTestSection();
    bodyEl.appendChild(dynamicBodyEl);
    bodyEl.appendChild(tvTestWidget.element);
    root.replaceChildren(headerEl, bodyEl);
  }

  function clearFocus() {
    root.classList.remove('admin-focused');
  }

  function setAdmin(next) {
    const enabled = Boolean(next);
    if (enabled === adminEnabled) return;
    adminEnabled = enabled;
    if (!adminEnabled) {
      lastSig = '';
      disposeTvTestWidget();
      headerEl = null;
      bodyEl = null;
      dynamicBodyEl = null;
      selectedCandidates.clear();
      selectedBotCounts.clear();
      clearFocus();
      root.classList.add('hidden');
      root.replaceChildren();
    } else {
      root.classList.remove('hidden');
    }
  }

  function sync() {
    if (!adminEnabled) {
      clearFocus();
      disposeTvTestWidget();
      if (root.childNodes.length > 0) root.replaceChildren();
      headerEl = null;
      bodyEl = null;
      dynamicBodyEl = null;
      root.classList.add('hidden');
      lastSig = '';
      selectedCandidates.clear();
      selectedBotCounts.clear();
      return;
    }
    root.classList.remove('hidden');
    ensureShell();

    const myId = typeof getMyId === 'function' ? getMyId() : null;
    const rawPlayers = typeof getPlayers === 'function' ? Array.from(getPlayers()) : [];
    const players = rawPlayers.slice().sort((a, b) => {
      const aScore =
        a.seat !== null
          ? 0
          : a.yanci !== null || a.blackjack != null || a.tavlaSeat != null
            ? 1
            : a.away
              ? 3
              : 2;
      const bScore =
        b.seat !== null
          ? 0
          : b.yanci !== null || b.blackjack != null || b.tavlaSeat != null
            ? 1
            : b.away
              ? 3
              : 2;
      if (aScore !== bScore) return aScore - bScore;
      return String(a.name || '').localeCompare(String(b.name || ''), 'tr');
    });

    const tables = [];
    for (let m = 0; m < tableCount; m++) {
      const info =
        typeof getTableInfo === 'function'
          ? getTableInfo(m)
          : { hasSession: false, ongoing: false, dusmus: [false, false, false, false] };
      tables.push({
        id: m,
        hasSession: Boolean(info && info.hasSession),
        ongoing: Boolean(info && info.ongoing),
        dusmus: Array.isArray(info && info.dusmus)
          ? [0, 1, 2, 3].map((i) => Boolean(info.dusmus[i]))
          : [false, false, false, false],
      });
    }

    const tavlaTables = [];
    for (let m = 0; m < tavlaTableCount; m++) {
      const info =
        typeof getTavlaTableInfo === 'function'
          ? getTavlaTableInfo(m)
          : { hasSession: false, ongoing: false };
      tavlaTables.push({
        id: m,
        hasSession: Boolean(info && info.hasSession),
        ongoing: Boolean(info && info.ongoing),
      });
    }

    const blockedIds =
      typeof getBlockedIds === 'function'
        ? Array.from(getBlockedIds()).filter((id) => typeof id === 'string' && id.length > 0)
        : [];
    const onlineDiscordIds = new Set();
    for (let i = 0; i < players.length; i++) {
      if (players[i].discordId) onlineDiscordIds.add(players[i].discordId);
    }
    const offlineBlocked = blockedIds.filter((did) => !onlineDiscordIds.has(did));

    const sig = [
      myId || '',
      tables
        .map((t) => `${t.id}:${t.hasSession ? 1 : 0}:${t.ongoing ? 1 : 0}:${t.dusmus.map((d) => (d ? 1 : 0)).join('')}`)
        .join('|'),
      tavlaTables
        .map((t) => `${t.id}:${t.hasSession ? 1 : 0}:${t.ongoing ? 1 : 0}`)
        .join('|'),
      players
        .map(
          (p) =>
            `${p.id}:${p.name}:${p.tableId ?? '-'}:${p.seat ?? '-'}:${p.yanciTableId ?? '-'}:${p.yanci ?? '-'}:${p.blackjack ?? '-'}:${p.tavlaTableId ?? '-'}:${p.tavlaSeat ?? '-'}:${p.salon ?? '-'}:${p.away ? 1 : 0}:${p.bot ? 1 : 0}:${p.discordId || ''}:${p.engelli ? 1 : 0}`
        )
        .join('|'),
      offlineBlocked.join(','),
    ].join('##');

    if (sig === lastSig) return;
    lastSig = sig;

    const existingSelects = root.querySelectorAll('select[data-seat-key]');
    for (let i = 0; i < existingSelects.length; i++) {
      const sel = existingSelects[i];
      const key = sel.dataset.seatKey;
      if (key && !sel.disabled && sel.value) {
        selectedCandidates.set(key, sel.value);
      }
    }
    const existingBotSelects = root.querySelectorAll('select[data-bot-masa]');
    for (let i = 0; i < existingBotSelects.length; i++) {
      const sel = existingBotSelects[i];
      const masaKey = sel.dataset.botMasa;
      if (masaKey !== undefined && sel.value) {
        selectedBotCounts.set(masaKey, sel.value);
      }
    }
    const activeSeatKeys = new Set();

    const frag = document.createDocumentFragment();

    // 1) Masalar
    const tablesHeading = document.createElement('div');
    tablesHeading.className = 'admin-subtitle';
    tablesHeading.textContent = 'Masalar';
    frag.appendChild(tablesHeading);

    const tablesList = document.createElement('div');
    tablesList.className = 'admin-list';

    const eligibleForSeat = players.filter(
      (p) =>
        !p.away &&
        !p.bot &&
        p.seat === null &&
        p.blackjack == null &&
        p.tavlaSeat == null &&
        !p.engelli
    );

    for (let i = 0; i < tables.length; i++) {
      const tbl = tables[i];
      const seatedAtTable = players.filter((p) => p.tableId === tbl.id && p.seat !== null);
      const emptyBotSeats = Math.max(
        0,
        3 - seatedAtTable.filter((p) => p.seat !== 0).length
      );
      const tableBotCount = seatedAtTable.filter((p) => p.bot).length;

      const row = document.createElement('div');
      row.className = 'admin-row admin-row-col';

      const head = document.createElement('div');
      head.className = 'admin-table-head';

      const info = document.createElement('div');
      info.className = 'admin-info';
      const nameEl = document.createElement('span');
      nameEl.className = 'admin-name';
      nameEl.textContent = `Masa ${tbl.id + 1}`;
      const metaEl = document.createElement('span');
      metaEl.className = 'admin-meta';
      metaEl.textContent = tbl.ongoing
        ? 'Aktif oyun'
        : tbl.hasSession
          ? 'Oyun bitti'
          : `Açık · ${seatedAtTable.length}/4`;
      info.appendChild(nameEl);
      info.appendChild(metaEl);

      const headActions = document.createElement('div');
      headActions.className = 'admin-actions';
      const bozBtn = document.createElement('button');
      bozBtn.type = 'button';
      bozBtn.className = 'okey-btn okey-btn-danger';
      bozBtn.textContent = 'Oyunu Boz';
      bozBtn.disabled = !tbl.hasSession;
      bozBtn.addEventListener('click', () => {
        send?.({ t: 'admin_boz', masa: tbl.id });
      });
      headActions.appendChild(bozBtn);

      head.appendChild(info);
      head.appendChild(headActions);

      const botActions = document.createElement('div');
      botActions.className = 'admin-actions';

      const botMasaKey = String(tbl.id);
      const botSelect = document.createElement('select');
      botSelect.className = 'admin-select admin-select-compact';
      botSelect.dataset.botMasa = botMasaKey;
      botSelect.setAttribute('aria-label', `Masa ${tbl.id + 1} bot adedi`);
      for (let count = 1; count <= 3; count++) {
        const opt = document.createElement('option');
        opt.value = String(count);
        opt.textContent = String(count);
        botSelect.appendChild(opt);
      }
      const prevBotCount = selectedBotCounts.get(botMasaKey);
      if (prevBotCount === '1' || prevBotCount === '2' || prevBotCount === '3') {
        botSelect.value = prevBotCount;
      } else {
        botSelect.value = '1';
        selectedBotCounts.set(botMasaKey, '1');
      }
      botSelect.disabled = tbl.ongoing || emptyBotSeats === 0;
      botSelect.addEventListener('change', () => {
        selectedBotCounts.set(botMasaKey, botSelect.value);
      });

      const addBotBtn = document.createElement('button');
      addBotBtn.type = 'button';
      addBotBtn.className = 'okey-btn okey-btn-gold';
      addBotBtn.textContent = 'Bot Ekle';
      addBotBtn.disabled = tbl.ongoing || emptyBotSeats === 0;
      addBotBtn.addEventListener('click', () => {
        const adet = Number.parseInt(botSelect.value, 10);
        if (!Number.isInteger(adet) || adet < 1 || adet > 3) return;
        send?.({ t: 'admin_bot_ekle', masa: tbl.id, adet });
      });

      const removeBotsBtn = document.createElement('button');
      removeBotsBtn.type = 'button';
      removeBotsBtn.className = 'okey-btn';
      removeBotsBtn.textContent = 'Botları Kaldır';
      removeBotsBtn.disabled = tbl.ongoing || tableBotCount === 0;
      removeBotsBtn.addEventListener('click', () => {
        send?.({ t: 'admin_bot_kaldir', masa: tbl.id });
      });

      botActions.appendChild(botSelect);
      botActions.appendChild(addBotBtn);
      botActions.appendChild(removeBotsBtn);

      row.appendChild(head);
      row.appendChild(botActions);
      tablesList.appendChild(row);

      if (tbl.ongoing) {
        for (let s = 0; s < 4; s++) {
          if (!tbl.dusmus[s]) continue;
          const dropRow = document.createElement('div');
          dropRow.className = 'admin-row';

          const dropLabel = document.createElement('span');
          dropLabel.className = 'admin-meta';
          dropLabel.textContent = `M${tbl.id + 1} K${s + 1} düştü:`;

          const seatKey = `${tbl.id}:${s}`;
          activeSeatKeys.add(seatKey);

          const select = document.createElement('select');
          select.className = 'admin-select';
          select.dataset.seatKey = seatKey;
          if (eligibleForSeat.length === 0) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = 'Uygun oyuncu yok';
            select.appendChild(opt);
            select.disabled = true;
          } else {
            for (let pi = 0; pi < eligibleForSeat.length; pi++) {
              const cand = eligibleForSeat[pi];
              const opt = document.createElement('option');
              opt.value = cand.id;
              opt.textContent = cand.name || cand.id;
              select.appendChild(opt);
            }
            const prevSelected = selectedCandidates.get(seatKey);
            if (prevSelected && eligibleForSeat.some((cand) => cand.id === prevSelected)) {
              select.value = prevSelected;
            } else {
              selectedCandidates.set(seatKey, select.value);
            }
          }
          select.addEventListener('change', () => {
            if (select.value) {
              selectedCandidates.set(seatKey, select.value);
            } else {
              selectedCandidates.delete(seatKey);
            }
          });

          const seatBtn = document.createElement('button');
          seatBtn.type = 'button';
          seatBtn.className = 'okey-btn okey-btn-gold';
          seatBtn.textContent = 'Oturt';
          seatBtn.disabled = eligibleForSeat.length === 0;
          const masaId = tbl.id;
          const koltukId = s;
          seatBtn.addEventListener('click', () => {
            if (!select.value) return;
            send?.({ t: 'admin_oturt', masa: masaId, koltuk: koltukId, hedef: select.value });
          });

          dropRow.appendChild(dropLabel);
          dropRow.appendChild(select);
          dropRow.appendChild(seatBtn);
          tablesList.appendChild(dropRow);
        }
      }
    }
    frag.appendChild(tablesList);

    // 1b) Tavla Masaları
    if (tavlaTables.length > 0) {
      const tavlaHeading = document.createElement('div');
      tavlaHeading.className = 'admin-subtitle';
      tavlaHeading.textContent = 'Tavla Masaları';
      frag.appendChild(tavlaHeading);

      const tavlaList = document.createElement('div');
      tavlaList.className = 'admin-list';

      for (let i = 0; i < tavlaTables.length; i++) {
        const tbl = tavlaTables[i];
        const seatedAtTavla = players.filter(
          (p) => p.tavlaTableId === tbl.id && p.tavlaSeat !== null && p.tavlaSeat !== undefined
        );

        const row = document.createElement('div');
        row.className = 'admin-row';

        const info = document.createElement('div');
        info.className = 'admin-info';
        const nameEl = document.createElement('span');
        nameEl.className = 'admin-name';
        nameEl.textContent = `Tavla Masa ${tbl.id + 1}`;
        const metaEl = document.createElement('span');
        metaEl.className = 'admin-meta';
        metaEl.textContent = tbl.ongoing
          ? 'Aktif maç'
          : tbl.hasSession
            ? 'Maç bitti'
            : `Açık · ${seatedAtTavla.length}/2`;
        info.appendChild(nameEl);
        info.appendChild(metaEl);

        const actions = document.createElement('div');
        actions.className = 'admin-actions';
        const bozBtn = document.createElement('button');
        bozBtn.type = 'button';
        bozBtn.className = 'okey-btn okey-btn-danger';
        bozBtn.textContent = 'Tavla masasını boz';
        bozBtn.disabled = !tbl.hasSession;
        const masaId = tbl.id;
        bozBtn.addEventListener('click', () => {
          send?.({ t: 'admin_tavla_boz', masa: masaId });
        });
        actions.appendChild(bozBtn);

        row.appendChild(info);
        row.appendChild(actions);
        tavlaList.appendChild(row);
      }
      frag.appendChild(tavlaList);
    }

    // 2) Oyuncular
    const playersHeading = document.createElement('div');
    playersHeading.className = 'admin-subtitle';
    playersHeading.textContent = 'Oyuncular';
    frag.appendChild(playersHeading);

    const playersList = document.createElement('div');
    playersList.className = 'admin-list';

    if (players.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'admin-empty';
      empty.textContent = 'Oyuncu yok.';
      playersList.appendChild(empty);
    } else {
      for (let i = 0; i < players.length; i++) {
        const p = players[i];
        const row = document.createElement('div');
        row.className = 'admin-row';

        const info = document.createElement('div');
        info.className = 'admin-info';
        const nameRow = document.createElement('div');
        nameRow.className = 'admin-name-row';
        const nameEl = document.createElement('span');
        nameEl.className = 'admin-name';
        nameEl.textContent = p.id === myId ? `${p.name} (sen)` : p.name;
        nameRow.appendChild(nameEl);
        if (p.bot) {
          const botTag = document.createElement('span');
          botTag.className = 'admin-bot-tag';
          botTag.textContent = 'Bot';
          nameRow.appendChild(botTag);
        }
        const metaEl = document.createElement('span');
        metaEl.className = 'admin-meta';
        metaEl.textContent = formatPlayerLocation(p);
        info.appendChild(nameRow);
        info.appendChild(metaEl);

        const actions = document.createElement('div');
        actions.className = 'admin-actions';

        if (p.seat !== null || p.yanci !== null) {
          const kickBtn = document.createElement('button');
          kickBtn.type = 'button';
          kickBtn.className = 'okey-btn okey-btn-danger';
          kickBtn.textContent = 'Kaldır';
          const targetId = p.id;
          kickBtn.addEventListener('click', () => {
            send?.({ t: 'admin_kaldir', hedef: targetId });
          });
          actions.appendChild(kickBtn);
        }

        if (p.blackjack !== null && p.blackjack !== undefined) {
          const bjKickBtn = document.createElement('button');
          bjKickBtn.type = 'button';
          bjKickBtn.className = 'okey-btn okey-btn-danger';
          bjKickBtn.textContent = "Blackjack'ten kaldır";
          const targetId = p.id;
          bjKickBtn.addEventListener('click', () => {
            send?.({ t: 'admin_bj_kaldir', oyuncu: targetId });
          });
          actions.appendChild(bjKickBtn);
        }

        if (!p.bot && typeof p.discordId === 'string' && p.discordId && p.id !== myId) {
          const blockBtn = document.createElement('button');
          blockBtn.type = 'button';
          blockBtn.className = p.engelli ? 'okey-btn okey-btn-primary' : 'okey-btn';
          blockBtn.textContent = p.engelli ? 'Engeli Aç' : 'Engelle';
          const targetDid = p.discordId;
          const nextBlock = !p.engelli;
          blockBtn.addEventListener('click', () => {
            send?.({ t: 'admin_engelle', hedef_discord_id: targetDid, engelle: nextBlock });
          });
          actions.appendChild(blockBtn);
        }

        row.appendChild(info);
        row.appendChild(actions);
        playersList.appendChild(row);
      }
    }
    frag.appendChild(playersList);

    // 3) Odada olmayan engelli hesaplar
    if (offlineBlocked.length > 0) {
      const blockedHeading = document.createElement('div');
      blockedHeading.className = 'admin-subtitle';
      blockedHeading.textContent = 'Engelli Hesaplar';
      frag.appendChild(blockedHeading);

      const blockedList = document.createElement('div');
      blockedList.className = 'admin-list';
      for (let i = 0; i < offlineBlocked.length; i++) {
        const did = offlineBlocked[i];
        const row = document.createElement('div');
        row.className = 'admin-row';

        const info = document.createElement('span');
        info.className = 'admin-meta';
        info.textContent = `Discord ID: ${did}`;

        const unblockBtn = document.createElement('button');
        unblockBtn.type = 'button';
        unblockBtn.className = 'okey-btn okey-btn-primary';
        unblockBtn.textContent = 'Engeli Aç';
        unblockBtn.addEventListener('click', () => {
          send?.({ t: 'admin_engelle', hedef_discord_id: did, engelle: false });
        });

        row.appendChild(info);
        row.appendChild(unblockBtn);
        blockedList.appendChild(row);
      }
      frag.appendChild(blockedList);
    }

    for (const key of Array.from(selectedCandidates.keys())) {
      if (!activeSeatKeys.has(key)) {
        selectedCandidates.delete(key);
      }
    }

    const prevScrollTop = bodyEl ? bodyEl.scrollTop : 0;
    const hadFocus =
      typeof document !== 'undefined' &&
      document.activeElement &&
      dynamicBodyEl &&
      dynamicBodyEl.contains(document.activeElement);

    dynamicBodyEl.replaceChildren(frag);
    bodyEl.scrollTop = prevScrollTop;

    if (hadFocus && typeof document !== 'undefined' && !root.contains(document.activeElement)) {
      if (typeof root.focus === 'function') {
        root.focus({ preventScroll: true });
      }
    }
  }

  function focus() {
    if (!adminEnabled) return false;
    sync();
    root.classList.add('admin-focused');
    const firstControl =
      bodyEl && bodyEl.querySelector('button:not(:disabled), select:not(:disabled)');
    const target = firstControl || root;
    if (typeof target.focus === 'function') {
      target.focus();
    }
    if (typeof root.scrollIntoView === 'function') {
      root.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    return true;
  }

  return {
    element: root,
    setAdmin,
    isAdmin: () => adminEnabled,
    sync,
    focus,
    clearFocus,
  };
}
