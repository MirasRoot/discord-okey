// Yönetici paneli (yalnız sunucu state yayınında `ben_admin === true` gelirse görünür).
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent ile yazılır.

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
      gap: 8px;
      margin-top: 4px;
      padding-top: 10px;
      border-top: 1px solid rgba(255, 200, 120, 0.3);
    }
    .admin-section.hidden {
      display: none;
    }
    .admin-title {
      font-size: 0.88rem;
      font-weight: 800;
      color: #ffd58a;
      letter-spacing: 0.2px;
      text-align: center;
    }
    .admin-subtitle {
      font-size: 0.74rem;
      font-weight: 700;
      color: #e6c69c;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      margin-top: 2px;
    }
    .admin-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .admin-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 8px;
      border-radius: 8px;
      background: rgba(20, 12, 8, 0.56);
      border: 1px solid rgba(255, 214, 155, 0.18);
    }
    .admin-row-col {
      flex-direction: column;
      align-items: stretch;
      gap: 6px;
    }
    .admin-info {
      display: flex;
      flex-direction: column;
      min-width: 0;
      flex: 1 1 auto;
    }
    .admin-name {
      font-size: 0.82rem;
      font-weight: 700;
      color: #fff3e6;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .admin-meta {
      font-size: 0.72rem;
      color: #d9c7b3;
    }
    .admin-actions {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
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
      border: 1px solid rgba(255, 214, 155, 0.35);
      background: rgba(24, 14, 10, 0.88);
      color: #fff3e6;
      font-size: 0.76rem;
    }
    .admin-empty {
      font-size: 0.76rem;
      color: #bfa994;
      font-style: italic;
      padding: 2px 4px;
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
} = {}) {
  if (typeof document === 'undefined' || !document.body) {
    return {
      element: null,
      setAdmin() {},
      isAdmin: () => false,
      sync() {},
    };
  }

  ensureAdminStyles();

  const root = document.createElement('div');
  root.className = 'admin-section hidden';

  let adminEnabled = false;
  let lastSig = '';
  const selectedCandidates = new Map();

  function setAdmin(next) {
    const enabled = Boolean(next);
    if (enabled === adminEnabled) return;
    adminEnabled = enabled;
    if (!adminEnabled) {
      lastSig = '';
      selectedCandidates.clear();
      root.classList.add('hidden');
      root.replaceChildren();
    } else {
      root.classList.remove('hidden');
    }
  }

  function sync() {
    if (!adminEnabled) {
      if (root.childNodes.length > 0) root.replaceChildren();
      root.classList.add('hidden');
      lastSig = '';
      selectedCandidates.clear();
      return;
    }
    root.classList.remove('hidden');

    const myId = typeof getMyId === 'function' ? getMyId() : null;
    const rawPlayers = typeof getPlayers === 'function' ? Array.from(getPlayers()) : [];
    const players = rawPlayers.slice().sort((a, b) => {
      const aScore = a.seat !== null ? 0 : a.yanci !== null ? 1 : a.away ? 3 : 2;
      const bScore = b.seat !== null ? 0 : b.yanci !== null ? 1 : b.away ? 3 : 2;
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
      players
        .map(
          (p) =>
            `${p.id}:${p.name}:${p.tableId ?? '-'}:${p.seat ?? '-'}:${p.yanciTableId ?? '-'}:${p.yanci ?? '-'}:${p.salon ?? '-'}:${p.away ? 1 : 0}:${p.discordId || ''}:${p.engelli ? 1 : 0}`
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
    const activeSeatKeys = new Set();

    const frag = document.createDocumentFragment();

    const title = document.createElement('div');
    title.className = 'admin-title';
    title.textContent = 'Yönetici Paneli (F9)';
    frag.appendChild(title);

    // 1) Masalar
    const tablesHeading = document.createElement('div');
    tablesHeading.className = 'admin-subtitle';
    tablesHeading.textContent = 'Masalar';
    frag.appendChild(tablesHeading);

    const tablesList = document.createElement('div');
    tablesList.className = 'admin-list';

    const eligibleForSeat = players.filter((p) => !p.away && p.seat === null && !p.engelli);

    for (let i = 0; i < tables.length; i++) {
      const tbl = tables[i];
      const row = document.createElement('div');
      row.className = 'admin-row';

      const info = document.createElement('div');
      info.className = 'admin-info';
      const nameEl = document.createElement('span');
      nameEl.className = 'admin-name';
      nameEl.textContent = `Masa ${tbl.id + 1}`;
      const metaEl = document.createElement('span');
      metaEl.className = 'admin-meta';
      metaEl.textContent = tbl.ongoing ? 'Aktif oyun' : tbl.hasSession ? 'Oyun bitti' : 'Açık';
      info.appendChild(nameEl);
      info.appendChild(metaEl);

      const actions = document.createElement('div');
      actions.className = 'admin-actions';
      const bozBtn = document.createElement('button');
      bozBtn.type = 'button';
      bozBtn.className = 'okey-btn okey-btn-danger';
      bozBtn.textContent = 'Oyunu Boz';
      bozBtn.disabled = !tbl.hasSession;
      bozBtn.addEventListener('click', () => {
        send?.({ t: 'admin_boz', masa: tbl.id });
      });
      actions.appendChild(bozBtn);

      row.appendChild(info);
      row.appendChild(actions);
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
        const nameEl = document.createElement('span');
        nameEl.className = 'admin-name';
        nameEl.textContent = p.id === myId ? `${p.name} (sen)` : p.name;
        const metaEl = document.createElement('span');
        metaEl.className = 'admin-meta';
        metaEl.textContent = formatPlayerLocation(p);
        info.appendChild(nameEl);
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

        if (typeof p.discordId === 'string' && p.discordId && p.id !== myId) {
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

    root.replaceChildren(frag);
  }

  return {
    element: root,
    setAdmin,
    isAdmin: () => adminEnabled,
    sync,
  };
}
