// 101 Okey 2D masa arayüzü, 2 sıralı sürükle-bırak ıstaka, açma/işleme ve el yazısı puan defteri.
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent ile yazılır.

const RACK_ROWS = 2;
const RACK_COLS = 13;
const RACK_SIZE = RACK_ROWS * RACK_COLS; // 26 yuva (en fazla 22 taş + düzenleme boşlukları)
const MAX_MULTI_MELD = 10;
const MELD_SEND_INTERVAL_MS = 80;

const RENK_ORDER = { Sari: 0, Mavi: 1, Siyah: 2, Kirmizi: 3 };
const RENK_LABELS = { Sari: 'Sarı', Mavi: 'Mavi', Siyah: 'Siyah', Kirmizi: 'Kırmızı' };

function isOkeyTile(tas, okey) {
  if (!okey || !tas || tas === 'SahteOkey') return false;
  const n = tas.Normal;
  return Boolean(n && n.renk === okey.renk && n.sayi === okey.sayi);
}

function effectiveValue(tas, okey) {
  if (!tas) return null;
  if (tas === 'SahteOkey') {
    return okey ? { renk: okey.renk, sayi: okey.sayi } : null;
  }
  const n = tas.Normal;
  if (!n) return null;
  if (okey && n.renk === okey.renk && n.sayi === okey.sayi) {
    return null; // gerçek okey (joker)
  }
  return { renk: n.renk, sayi: n.sayi };
}

function splitTiles(tasList, okey) {
  const reals = [];
  let jokers = 0;
  for (let i = 0; i < tasList.length; i++) {
    const eff = effectiveValue(tasList[i], okey);
    if (eff === null) jokers += 1;
    else reals.push(eff);
  }
  return { reals, jokers };
}

function evalSeri(tasList, okey) {
  const { reals, jokers } = splitTiles(tasList, okey);
  const n = reals.length + jokers;
  if (n < 3 || n > 13) return null;

  if (reals.length === 0) {
    const start = 14 - n;
    let sum = 0;
    for (let s = start; s <= 13; s++) sum += s;
    return { tur: 'Seri', deger: sum };
  }

  const renk = reals[0].renk;
  const seen = new Set();
  let minS = 13;
  let maxS = 1;
  for (let i = 0; i < reals.length; i++) {
    const t = reals[i];
    if (t.renk !== renk) return null;
    if (seen.has(t.sayi)) return null;
    seen.add(t.sayi);
    if (t.sayi < minS) minS = t.sayi;
    if (t.sayi > maxS) maxS = t.sayi;
  }

  const minBas = Math.max(1, maxS - n + 1);
  const maxBas = Math.min(minS, 14 - n);
  if (minBas > maxBas) return null;

  let sum = 0;
  for (let s = maxBas; s <= maxBas + n - 1; s++) sum += s;
  return { tur: 'Seri', deger: sum };
}

function evalPer(tasList, okey) {
  const { reals, jokers } = splitTiles(tasList, okey);
  const n = reals.length + jokers;
  if (n !== 3 && n !== 4) return null;

  if (reals.length === 0) {
    return { tur: 'Per', deger: 13 * n };
  }

  const sayi = reals[0].sayi;
  const colors = new Set();
  for (let i = 0; i < reals.length; i++) {
    const t = reals[i];
    if (t.sayi !== sayi) return null;
    if (colors.has(t.renk)) return null;
    colors.add(t.renk);
  }
  if (colors.size + jokers > 4) return null;
  return { tur: 'Per', deger: sayi * n };
}

function evalCift(tasList, okey) {
  const { reals, jokers } = splitTiles(tasList, okey);
  if (reals.length + jokers !== 2) return null;
  if (reals.length === 2) {
    if (reals[0].renk === reals[1].renk && reals[0].sayi === reals[1].sayi) {
      return { tur: 'Cift', deger: reals[0].sayi * 2 };
    }
    return null;
  }
  if (reals.length === 1) {
    return { tur: 'Cift', deger: reals[0].sayi * 2 };
  }
  return { tur: 'Cift', deger: 26 };
}

function evalDizi(tasList, okey) {
  if (tasList.length === 2) return evalCift(tasList, okey);
  if (tasList.length < 3) return null;
  const s = evalSeri(tasList, okey);
  const p = evalPer(tasList, okey);
  if (s && p) return p.deger > s.deger ? p : s;
  return s || p || null;
}

function canMeldTileToTableSet(masaDizisi, tas, okey) {
  if (!masaDizisi || !masaDizisi.dizi) return false;
  if (masaDizisi.dizi.tur === 'Cift') return false;
  const combined = masaDizisi.taslar.map((ft) => ft.tas);
  combined.push(tas);
  if (masaDizisi.dizi.tur === 'Per') return evalPer(combined, okey) !== null;
  if (masaDizisi.dizi.tur === 'Seri') return evalSeri(combined, okey) !== null;
  return false;
}

function isTileIslek(masaDizileri, tas, okey) {
  if (!Array.isArray(masaDizileri)) return false;
  for (let i = 0; i < masaDizileri.length; i++) {
    if (canMeldTileToTableSet(masaDizileri[i], tas, okey)) return true;
  }
  return false;
}

function penaltyLabel(ceza) {
  if (!ceza) return '';
  switch (ceza.tur) {
    case 'IslekTasAtma':
      return `+${ceza.puan} işlek`;
    case 'OkeyAtma':
      return `+${ceza.puan} okey attı`;
    case 'SoldanAlamadi':
      return `+${ceza.puan} soldan alamadı`;
    case 'YetersizAcilis':
      return `+${ceza.puan} yetersiz`;
    default:
      return `+${ceza.puan} ceza`;
  }
}

function bitisTag(bitis) {
  if (!bitis) return '';
  if (bitis === 'DesteBitti') return 'Deste';
  if (bitis === 'DortCiftIptal') return '4 Çift';
  if (bitis.OyuncuBitti) {
    switch (bitis.OyuncuBitti.tur) {
      case 'Okeyle':
        return '★';
      case 'Ciftle':
        return 'Çift';
      case 'CiftleOkeyle':
        return 'Çift★';
      case 'Elden':
        return 'Elden';
      case 'EldenOkeyle':
        return 'Elden★';
      default:
        return '';
    }
  }
  return '';
}

function bitisSummaryText(bitis, names) {
  if (!bitis) return 'El bitti';
  if (bitis === 'DesteBitti') return 'Deste bitti — aynı dağıtıcı tekrar dağıtacak';
  if (bitis === 'DortCiftIptal') return '4 oyuncu çift açtı — el iptal';
  if (bitis.OyuncuBitti) {
    const winnerName = (names && names[bitis.OyuncuBitti.kazanan]) || `Oyuncu ${bitis.OyuncuBitti.kazanan + 1}`;
    const turMap = {
      Normal: 'normal',
      Okeyle: 'okeyle',
      Ciftle: 'çiftle',
      CiftleOkeyle: 'çift + okeyle',
      Elden: 'elden',
      EldenOkeyle: 'elden + okeyle',
    };
    const turTxt = turMap[bitis.OyuncuBitti.tur] || '';
    return `${winnerName} eli bitirdi (${turTxt})`;
  }
  return 'El bitti';
}

// Masa dizisindeki taşları seri ise temsil_edilen sırasına göre düzenli gösterir
function orderTableMeldTiles(md, okey) {
  const raw = md.taslar || [];
  if (!md.dizi || md.dizi.tur !== 'Seri' || !Array.isArray(md.dizi.temsil_edilen)) {
    return raw.map((ft) => ({ ft, rep: null }));
  }
  const jokers = [];
  const realMap = new Map();
  for (let i = 0; i < raw.length; i++) {
    const ft = raw[i];
    const eff = effectiveValue(ft.tas, okey);
    if (eff === null) {
      jokers.push(ft);
    } else {
      realMap.set(`${eff.renk}:${eff.sayi}`, ft);
    }
  }

  const ordered = [];
  let jokerIdx = 0;
  for (let i = 0; i < md.dizi.temsil_edilen.length; i++) {
    const rep = md.dizi.temsil_edilen[i];
    const key = `${rep.renk}:${rep.sayi}`;
    if (realMap.has(key)) {
      ordered.push({ ft: realMap.get(key), rep });
      realMap.delete(key);
    } else if (jokerIdx < jokers.length) {
      ordered.push({ ft: jokers[jokerIdx++], rep });
    }
  }
  for (const leftover of realMap.values()) ordered.push({ ft: leftover, rep: null });
  while (jokerIdx < jokers.length) ordered.push({ ft: jokers[jokerIdx++], rep: null });
  return ordered;
}

function createTileElement(ft, okey, options = {}) {
  const { size = 'rack', rep = null, isSelected = false, draftIndex = -1, isLeftPending = false } = options;
  const el = document.createElement('div');
  el.className = 'okey-tile';
  if (size === 'sm') el.classList.add('tile-sm');
  if (size === 'md') el.classList.add('tile-md');

  const isOkey = isOkeyTile(ft.tas, okey);
  const isSahte = ft.tas === 'SahteOkey';

  if (isOkey) {
    el.classList.add('tile-okey');
    const colorClass = okey ? `tile-color-${okey.renk}` : 'tile-color-Siyah';
    el.classList.add(colorClass);

    const star = document.createElement('span');
    star.className = 'okey-tile-badge okey-tile-okey-star';
    star.textContent = '★';
    el.appendChild(star);

    const num = document.createElement('span');
    num.className = 'okey-tile-num';
    num.textContent = rep ? `★${rep.sayi}` : '★';
    el.appendChild(num);

    const sub = document.createElement('span');
    sub.className = 'okey-tile-sub';
    sub.textContent = okey ? `${okey.sayi}` : 'OKEY';
    el.appendChild(sub);
    el.title = okey ? `Okey (Joker) — ${RENK_LABELS[okey.renk]} ${okey.sayi}` : 'Okey (Joker)';
  } else if (isSahte) {
    el.classList.add('tile-sahte');
    const colorClass = okey ? `tile-color-${okey.renk}` : 'tile-color-Siyah';
    el.classList.add(colorClass);

    const num = document.createElement('span');
    num.className = 'okey-tile-num';
    num.textContent = '♣';
    el.appendChild(num);

    const sub = document.createElement('span');
    sub.className = 'okey-tile-sub';
    sub.textContent = okey ? `${okey.sayi}` : 'S';
    el.appendChild(sub);
    el.title = okey
      ? `Sahte Okey (${RENK_LABELS[okey.renk]} ${okey.sayi} yerine geçer)`
      : 'Sahte Okey';
  } else if (ft.tas && ft.tas.Normal) {
    const { renk, sayi } = ft.tas.Normal;
    el.classList.add(`tile-color-${renk}`);

    const num = document.createElement('span');
    num.className = 'okey-tile-num';
    num.textContent = String(sayi);
    el.appendChild(num);

    const dot = document.createElement('span');
    dot.className = 'okey-tile-dot';
    el.appendChild(dot);
    el.title = `${RENK_LABELS[renk] || renk} ${sayi}`;
  }

  if (isSelected) el.classList.add('tile-selected');
  if (draftIndex >= 0) {
    el.classList.add('tile-in-draft');
    const flag = document.createElement('span');
    flag.className = 'okey-tile-flag flag-draft';
    flag.textContent = `G${draftIndex + 1}`;
    el.appendChild(flag);
  } else if (isLeftPending) {
    el.classList.add('tile-left-pending');
    const flag = document.createElement('span');
    flag.className = 'okey-tile-flag';
    flag.textContent = 'SOL';
    el.appendChild(flag);
  }

  return el;
}

function createGostergeTileElement(gostergeDegeri) {
  const ft = {
    id: -1,
    tas: { Normal: { renk: gostergeDegeri.renk, sayi: gostergeDegeri.sayi } },
  };
  return createTileElement(ft, null, { size: 'md' });
}

// Grupları 2x13=26 yuvaya yerleştirir; sığarsa gruplar arasına 1 boşluk koyar
function placeGroupsIntoRack(groups) {
  const slots = new Array(RACK_SIZE).fill(null);
  const flatCount = groups.reduce((acc, g) => acc + g.length, 0);
  if (flatCount === 0) return slots;

  const nonEmpty = groups.filter((g) => g.length > 0);
  // Önce satır sonlarına dikkat ederek 1 boşluklu yerleştirme dene
  const spaced = new Array(RACK_SIZE).fill(null);
  let cursor = 0;
  let fitsSpaced = true;

  for (let gi = 0; gi < nonEmpty.length; gi++) {
    const g = nonEmpty[gi];
    const row = Math.floor(cursor / RACK_COLS);
    const col = cursor % RACK_COLS;
    if (row === 0 && col > 0 && col + g.length > RACK_COLS && g.length <= RACK_COLS) {
      cursor = RACK_COLS; // 2. sıraya temiz geç
    }
    if (cursor + g.length > RACK_SIZE) {
      fitsSpaced = false;
      break;
    }
    for (let i = 0; i < g.length; i++) {
      spaced[cursor++] = g[i];
    }
    if (gi + 1 < nonEmpty.length && cursor % RACK_COLS !== 0 && cursor < RACK_SIZE) {
      cursor += 1;
    }
  }

  if (fitsSpaced) return spaced;

  // Sığmazsa boşluksuz ardışık yerleştir
  let idx = 0;
  for (let gi = 0; gi < nonEmpty.length; gi++) {
    const g = nonEmpty[gi];
    for (let i = 0; i < g.length && idx < RACK_SIZE; i++) {
      slots[idx++] = g[i];
    }
  }
  return slots;
}

function sortRackAsSeri(handTiles, okey) {
  const jokers = [];
  const pool = [];
  for (let i = 0; i < handTiles.length; i++) {
    const ft = handTiles[i];
    const eff = effectiveValue(ft.tas, okey);
    if (eff === null) jokers.push(ft);
    else pool.push({ ft, renk: eff.renk, sayi: eff.sayi });
  }

  const used = new Set();
  const groups = [];

  // 1) Aynı renk ardışık >=3 serileri çıkar
  const colors = ['Sari', 'Mavi', 'Siyah', 'Kirmizi'];
  for (let ci = 0; ci < colors.length; ci++) {
    const renk = colors[ci];
    let found = true;
    while (found) {
      found = false;
      const byNum = new Map();
      for (let i = 0; i < pool.length; i++) {
        const item = pool[i];
        if (used.has(item.ft.id) || item.renk !== renk) continue;
        if (!byNum.has(item.sayi)) byNum.set(item.sayi, item.ft.id);
      }
      let bestRun = [];
      let curRun = [];
      for (let s = 1; s <= 13; s++) {
        if (byNum.has(s)) {
          curRun.push(byNum.get(s));
          if (curRun.length > bestRun.length) bestRun = curRun.slice();
        } else {
          curRun = [];
        }
      }
      if (bestRun.length >= 3) {
        bestRun.forEach((id) => used.add(id));
        groups.push(bestRun);
        found = true;
      }
    }
  }

  // 2) Kalanlardan aynı sayı farklı renk >=3 perleri çıkar
  for (let s = 13; s >= 1; s--) {
    let found = true;
    while (found) {
      found = false;
      const byColor = new Map();
      for (let i = 0; i < pool.length; i++) {
        const item = pool[i];
        if (used.has(item.ft.id) || item.sayi !== s) continue;
        if (!byColor.has(item.renk)) byColor.set(item.renk, item.ft.id);
      }
      if (byColor.size >= 3) {
        const ids = Array.from(byColor.values());
        ids.forEach((id) => used.add(id));
        groups.push(ids);
        found = true;
      }
    }
  }

  // 3) Kalanları renk + sayı sırasıyla diz
  const leftovers = pool
    .filter((item) => !used.has(item.ft.id))
    .sort((a, b) => {
      const c = (RENK_ORDER[a.renk] ?? 9) - (RENK_ORDER[b.renk] ?? 9);
      if (c !== 0) return c;
      if (a.sayi !== b.sayi) return a.sayi - b.sayi;
      return a.ft.id - b.ft.id;
    })
    .map((item) => item.ft.id);

  if (leftovers.length > 0) groups.push(leftovers);
  if (jokers.length > 0) groups.push(jokers.map((ft) => ft.id));

  return placeGroupsIntoRack(groups);
}

function sortRackAsCift(handTiles, okey) {
  const jokers = [];
  const buckets = new Map();
  for (let i = 0; i < handTiles.length; i++) {
    const ft = handTiles[i];
    const eff = effectiveValue(ft.tas, okey);
    if (eff === null) {
      jokers.push(ft);
    } else {
      const key = `${eff.renk}:${eff.sayi}`;
      if (!buckets.has(key)) buckets.set(key, { renk: eff.renk, sayi: eff.sayi, ids: [] });
      buckets.get(key).ids.push(ft.id);
    }
  }

  const pairs = [];
  const singles = [];
  for (const entry of buckets.values()) {
    if (entry.ids.length >= 2) {
      pairs.push(entry);
    } else {
      singles.push(entry);
    }
  }

  pairs.sort((a, b) => {
    const c = (RENK_ORDER[a.renk] ?? 9) - (RENK_ORDER[b.renk] ?? 9);
    return c !== 0 ? c : a.sayi - b.sayi;
  });
  singles.sort((a, b) => {
    if (a.sayi !== b.sayi) return a.sayi - b.sayi;
    return (RENK_ORDER[a.renk] ?? 9) - (RENK_ORDER[b.renk] ?? 9);
  });

  const groups = pairs.map((p) => p.ids.slice(0, 2));
  if (jokers.length > 0) groups.push(jokers.map((ft) => ft.id));
  if (singles.length > 0) groups.push(singles.map((s) => s.ids[0]));

  return placeGroupsIntoRack(groups);
}

export function createOkeyUI({ send, showToast, onStand }) {
  const rootEl = document.getElementById('okey-root');
  const scorebookEl = document.getElementById('okey-scorebook');
  const modalEl = document.getElementById('okey-modal');

  // --- Durum ---
  let myId = null;
  let mySeat = null;
  let lobbySeats = [null, null, null, null];
  let lastTableSyncSig = '';

  let role = null; // 'oyuncu' | 'izleyici' | null
  let gorunum = null; // OyuncuGorunumu | IzleyiciGorunumu | null
  let defter = null; // DefterSnapshot | null
  let gameOverInfo = null; // okey_bitti mesajı | null
  let spectating = false;

  // İstemci tarafı ıstaka ve açma taslağı durumu
  let rackSlots = new Array(RACK_SIZE).fill(null); // TasId | null
  let lastHandKey = '';
  const selectedIds = new Set();
  let draftGroups = []; // TasId[][]

  // Sürükle-bırak ve çift tıkla atma durumu
  let draggedTileId = null;
  let dragSourceSlot = -1;
  let lastClickedTileId = null;
  let lastClickTime = 0;

  // Puan defteri animasyon & katlama durumu
  let scorebookCollapsed = false;
  let animatedRowCount = 0;
  let lastScorebookSig = '';

  // Onay modalı durumu
  let pendingModalConfirm = null;

  // Çoklu işleme zamanlayıcıları
  let pendingMeldTimers = [];

  function clearPendingMeldTimers() {
    for (let i = 0; i < pendingMeldTimers.length; i++) {
      clearTimeout(pendingMeldTimers[i]);
    }
    pendingMeldTimers = [];
  }

  function clearDraftAndSelection() {
    selectedIds.clear();
    draftGroups = [];
  }

  function clearGameState() {
    clearPendingMeldTimers();
    role = null;
    gorunum = null;
    defter = null;
    gameOverInfo = null;
    spectating = false;
    rackSlots = new Array(RACK_SIZE).fill(null);
    lastHandKey = '';
    draggedTileId = null;
    dragSourceSlot = -1;
    animatedRowCount = 0;
    lastScorebookSig = '';
    clearDraftAndSelection();
    closeModal();
  }

  function getHandMap() {
    const map = new Map();
    if (gorunum && Array.isArray(gorunum.el)) {
      for (let i = 0; i < gorunum.el.length; i++) {
        map.set(gorunum.el[i].id, gorunum.el[i]);
      }
    }
    return map;
  }

  function findDraftGroupOf(tasId) {
    for (let gi = 0; gi < draftGroups.length; gi++) {
      if (draftGroups[gi].includes(tasId)) return gi;
    }
    return -1;
  }

  function syncRackWithHand(handTiles, handKey) {
    const idsInHand = new Set(handTiles.map((ft) => ft.id));

    if (handKey !== lastHandKey) {
      lastHandKey = handKey;
      clearDraftAndSelection();
      rackSlots = new Array(RACK_SIZE).fill(null);
      // İlk dağıtımda 2 sıraya dengeli yerleştir (üst sıra en fazla 11, alt sıra kalan)
      const firstRowCount = Math.min(11, Math.ceil(handTiles.length / 2));
      for (let i = 0; i < handTiles.length; i++) {
        const slotIdx = i < firstRowCount ? i : RACK_COLS + (i - firstRowCount);
        if (slotIdx < RACK_SIZE) {
          rackSlots[slotIdx] = handTiles[i].id;
        }
      }
      return;
    }

    // Artık elde olmayan taşları ıstakadan, seçimden ve taslaktan temizle
    const existing = new Set();
    for (let i = 0; i < RACK_SIZE; i++) {
      const id = rackSlots[i];
      if (id !== null) {
        if (!idsInHand.has(id)) {
          rackSlots[i] = null;
        } else {
          existing.add(id);
        }
      }
    }

    for (const id of Array.from(selectedIds)) {
      if (!idsInHand.has(id)) selectedIds.delete(id);
    }
    draftGroups = draftGroups
      .map((g) => g.filter((id) => idsInHand.has(id)))
      .filter((g) => g.length >= 2);

    // Yeni çekilen taşları boş yuvalara ekle (2. sıranın sonundaki boşluktan başla veya ilk boş yuva)
    for (let i = 0; i < handTiles.length; i++) {
      const id = handTiles[i].id;
      if (existing.has(id)) continue;
      let target = rackSlots.indexOf(null, RACK_COLS);
      if (target === -1) target = rackSlots.indexOf(null);
      if (target !== -1) {
        rackSlots[target] = id;
        existing.add(id);
      }
    }
  }

  function isPlayerMode() {
    return mySeat !== null && role === 'oyuncu' && gorunum !== null && defter !== null;
  }

  function isSpectatorMode() {
    return mySeat === null && spectating && gorunum !== null && defter !== null;
  }

  function isMyTurn() {
    if (!isPlayerMode()) return false;
    const masa = gorunum.masa;
    return masa && masa.durum === 'DevamEdiyor' && masa.sira === gorunum.oyuncu;
  }

  function canDrawNow() {
    return isMyTurn() && gorunum.masa.tur_asamasi === 'Cekme';
  }

  function canPlayNow() {
    return isMyTurn() && gorunum.masa.tur_asamasi === 'Oynama';
  }

  function hasActiveGame() {
    return gorunum !== null && defter !== null;
  }

  function isGameOngoing() {
    return hasActiveGame() && !defter.oyun_bitti;
  }

  function requestSync() {
    if (hasActiveGame()) {
      send({ t: 'okey_sync' });
    }
  }

  function requestStand() {
    if (isGameOngoing()) {
      openConfirmModal(
        'Masadan Kalk',
        'Kalkarsan oyun herkes için iptal olur. Emin misin?',
        'Masadan Kalk',
        () => onStand?.()
      );
      return;
    }
    onStand?.();
  }

  function isOpen() {
    return mySeat !== null || isSpectatorMode();
  }

  function openConfirmModal(title, message, confirmLabel, onConfirm) {
    pendingModalConfirm = onConfirm;
    modalEl.replaceChildren();

    const card = document.createElement('div');
    card.className = 'okey-modal-card';

    const titleEl = document.createElement('div');
    titleEl.className = 'okey-modal-title';
    titleEl.textContent = title;
    card.appendChild(titleEl);

    const msgEl = document.createElement('div');
    msgEl.className = 'okey-modal-msg';
    msgEl.textContent = message;
    card.appendChild(msgEl);

    const actions = document.createElement('div');
    actions.className = 'okey-modal-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'okey-btn';
    cancelBtn.textContent = 'İptal';
    cancelBtn.addEventListener('click', () => closeModal());

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'okey-btn okey-btn-danger';
    okBtn.textContent = confirmLabel;
    okBtn.addEventListener('click', () => {
      const fn = pendingModalConfirm;
      closeModal();
      if (fn) fn();
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);
    card.appendChild(actions);

    modalEl.appendChild(card);
    modalEl.classList.remove('hidden');
  }

  function hasOpenModal() {
    return pendingModalConfirm !== null;
  }

  function closeModal() {
    if (pendingModalConfirm === null) return false;
    pendingModalConfirm = null;
    modalEl.classList.add('hidden');
    modalEl.replaceChildren();
    return true;
  }

  // --- Hamle yardımcıları ---
  function sendHamle(hamle) {
    send({ t: 'okey', hamle });
  }

  function attemptDiscard(ft) {
    if (!canPlayNow() || !ft) return;
    if (gorunum.soldan_alinan_bekleyen !== null && gorunum.soldan_alinan_bekleyen !== undefined) {
      showToast('Soldan aldığın taşı önce bir dizide kullanmalı veya Geri Bırakmalısın.', 'error');
      return;
    }

    const masa = gorunum.masa;
    const isLastTile = gorunum.el.length === 1;
    if (!isLastTile) {
      const confirmDiscard = () => {
        if (
          !canPlayNow() ||
          !gorunum ||
          !Array.isArray(gorunum.el) ||
          !gorunum.el.some((t) => t.id === ft.id)
        ) {
          return;
        }
        selectedIds.delete(ft.id);
        sendHamle({ At: { tas: ft.id } });
      };
      if (isOkeyTile(ft.tas, masa.okey)) {
        openConfirmModal(
          'Okey Atma Uyarısı',
          'Bu taş OKEY! Bitiş taşı olmadan atarsan +101 ceza alırsın, emin misin?',
          'At (+101 Ceza)',
          confirmDiscard
        );
        return;
      }
      if (isTileIslek(masa.masa_dizileri, ft.tas, masa.okey)) {
        openConfirmModal(
          'İşlek Taş Uyarısı',
          'Bu taş masadaki bir diziye işlek! Atarsan +101 ceza alırsın, emin misin?',
          'At (+101 Ceza)',
          confirmDiscard
        );
        return;
      }
    }

    selectedIds.delete(ft.id);
    sendHamle({ At: { tas: ft.id } });
  }

  function attemptMeldToTable(masaDiziIdx, primaryTileId) {
    if (!canPlayNow()) return;
    const myAcilis = gorunum.masa.acilislar[gorunum.oyuncu];
    if (myAcilis === 'Acilmadi') {
      showToast('İşleme yapabilmek için önce elini açmalısın.', 'error');
      return;
    }

    const md = gorunum.masa.masa_dizileri[masaDiziIdx];
    if (!md) return;
    if (md.dizi && md.dizi.tur === 'Cift') {
      showToast('Çift dizisine taş işlenemez.', 'error');
      return;
    }

    const handMap = getHandMap();
    const okey = gorunum.masa.okey;

    // Birden çok seçili taş sürükleniyorsa hepsini geçerli sırayla işle
    const candidateIds =
      selectedIds.has(primaryTileId) && selectedIds.size > 1
        ? Array.from(selectedIds)
        : [primaryTileId];

    const simulatedTaslar = md.taslar.map((t) => t.tas);
    const maxPlayable = Math.max(0, gorunum.el.length - 1);
    const maxToMeld = Math.min(maxPlayable, MAX_MULTI_MELD);
    const remaining = candidateIds.filter((id) => handMap.has(id));
    const orderedToSend = [];

    let progress = true;
    while (progress && remaining.length > 0 && orderedToSend.length < maxToMeld) {
      progress = false;
      for (let i = 0; i < remaining.length; i++) {
        const id = remaining[i];
        const ft = handMap.get(id);
        const testSet = { dizi: md.dizi, taslar: simulatedTaslar.map((tas) => ({ tas })) };
        if (canMeldTileToTableSet(testSet, ft.tas, okey)) {
          simulatedTaslar.push(ft.tas);
          orderedToSend.push(id);
          remaining.splice(i, 1);
          progress = true;
          break;
        }
      }
    }

    if (orderedToSend.length === 0) {
      // Yine de tek taşı sunucuya yolla ki kesin kural hatası görünsün (veya erken uyar)
      if (maxPlayable === 0) {
        showToast('Tur taş atarak bitmeli, elde en az 1 taş kalmalıdır.', 'error');
      } else {
        sendHamle({ Isle: { masa_dizi: masaDiziIdx, tas: primaryTileId } });
      }
      return;
    }

    clearPendingMeldTimers();
    const startHandKey = lastHandKey;
    for (let i = 0; i < orderedToSend.length; i++) {
      const id = orderedToSend[i];
      selectedIds.delete(id);
      if (i === 0) {
        sendHamle({ Isle: { masa_dizi: masaDiziIdx, tas: id } });
      } else {
        const timerId = setTimeout(() => {
          pendingMeldTimers = pendingMeldTimers.filter((t) => t !== timerId);
          if (!canPlayNow() || lastHandKey !== startHandKey || !getHandMap().has(id)) {
            return;
          }
          sendHamle({ Isle: { masa_dizi: masaDiziIdx, tas: id } });
        }, i * MELD_SEND_INTERVAL_MS);
        pendingMeldTimers.push(timerId);
      }
    }
  }

  function evaluateDraftOpening() {
    const handMap = getHandMap();
    const okey = gorunum ? gorunum.masa.okey : null;
    if (draftGroups.length === 0) {
      return { mode: 'empty', count: 0, total: 0, valid: false, reason: '' };
    }

    const allPairs = draftGroups.every((g) => g.length === 2);
    const allSets = draftGroups.every((g) => g.length >= 3);
    if (!allPairs && !allSets) {
      return {
        mode: 'mixed',
        count: draftGroups.length,
        total: 0,
        valid: false,
        reason: 'Çift ile seri/per karıştırılamaz',
      };
    }

    let total = 0;
    let totalTiles = 0;
    const usedIds = new Set();

    for (let i = 0; i < draftGroups.length; i++) {
      const g = draftGroups[i];
      const taslar = [];
      for (let j = 0; j < g.length; j++) {
        const ft = handMap.get(g[j]);
        if (!ft) {
          return { mode: 'invalid', count: 0, total: 0, valid: false, reason: 'Eksik taş' };
        }
        usedIds.add(ft.id);
        taslar.push(ft.tas);
      }
      totalTiles += g.length;
      const res = allPairs ? evalCift(taslar, okey) : evalDizi(taslar, okey);
      if (!res) {
        return {
          mode: 'invalid',
          count: draftGroups.length,
          total,
          valid: false,
          reason: `Grup ${i + 1} geçersiz`,
        };
      }
      total += res.deger;
    }

    const leavesOne = gorunum.el.length - totalTiles >= 1;
    const leftPending = gorunum.soldan_alinan_bekleyen;
    const leftIncluded = leftPending === null || leftPending === undefined || usedIds.has(leftPending);

    if (allPairs) {
      const countOk = draftGroups.length >= 5;
      let reason = '';
      if (!leavesOne) reason = 'Atmak için 1 taş kalmalı';
      else if (!leftIncluded) reason = 'Soldan alınan taş eklenmeli';
      return {
        mode: 'cift',
        count: draftGroups.length,
        total,
        valid: countOk && leavesOne && leftIncluded,
        meetsThreshold: countOk,
        reason,
      };
    }

    const sumOk = total >= 101;
    let reason = '';
    if (!leavesOne) reason = 'Atmak için 1 taş kalmalı';
    else if (!leftIncluded) reason = 'Soldan alınan taş eklenmeli';
    return {
      mode: 'seri',
      count: draftGroups.length,
      total,
      valid: sumOk && leavesOne && leftIncluded,
      meetsThreshold: sumOk,
      reason,
    };
  }

  function handleCreateDraftGroup() {
    if (!isPlayerMode()) return;
    const handMap = getHandMap();
    const okey = gorunum.masa.okey;

    const picked = Array.from(selectedIds).filter((id) => handMap.has(id) && findDraftGroupOf(id) === -1);
    if (picked.length < 2) {
      showToast('Grup yapmak için en az 2 taş (çift) veya 3 taş (seri/per) seç.', 'error');
      return;
    }

    const taslar = picked.map((id) => handMap.get(id).tas);
    const evaluated = evalDizi(taslar, okey);
    if (!evaluated) {
      showToast('Seçili taşlar geçerli bir seri, per veya çift oluşturmuyor.', 'error');
      return;
    }

    if (draftGroups.length > 0) {
      const existingIsPair = draftGroups[0].length === 2;
      const newIsPair = picked.length === 2;
      if (existingIsPair !== newIsPair) {
        showToast('Açılışta çiftler ile seri/perler karıştırılamaz.', 'error');
        return;
      }
    }

    draftGroups.push(picked);
    picked.forEach((id) => selectedIds.delete(id));
    render();
  }

  function handleOpenMelds() {
    if (!canPlayNow()) return;
    const ev = evaluateDraftOpening();
    if (!ev.valid) {
      if (ev.reason) showToast(ev.reason, 'error');
      else if (ev.mode === 'cift') showToast('Çiftle açmak için en az 5 çift gerekli.', 'error');
      else showToast('Açmak için toplam en az 101 puan gerekli.', 'error');
      return;
    }
    const payload = draftGroups.map((g) => g.slice());
    clearDraftAndSelection();
    sendHamle({ Ac: { diziler: payload } });
  }

  function handleNewMeld() {
    if (!canPlayNow()) return;
    const handMap = getHandMap();
    const picked = Array.from(selectedIds).filter((id) => handMap.has(id));
    if (picked.length < 3) {
      showToast('Yeni dizi açmak için en az 3 taş seçmelisin.', 'error');
      return;
    }
    if (gorunum.el.length - picked.length < 1) {
      showToast('Tur taş atarak bitmeli, elde en az 1 taş kalmalıdır.', 'error');
      return;
    }
    const evaluated = evalDizi(
      picked.map((id) => handMap.get(id).tas),
      gorunum.masa.okey
    );
    if (!evaluated || evaluated.tur === 'Cift') {
      showToast('Seçili taşlar geçerli bir seri veya per oluşturmuyor.', 'error');
      return;
    }
    selectedIds.clear();
    sendHamle({ YeniDizi: { taslar: picked } });
  }

  function isSeatAway(seatIdx) {
    return Boolean(lobbySeats[seatIdx] && lobbySeats[seatIdx].away);
  }

  // --- Render: Puan Defteri ---
  function renderScorebook() {
    const visible = Boolean(defter && (mySeat !== null || isSpectatorMode()));
    if (!visible) {
      if (lastScorebookSig !== 'hidden') {
        lastScorebookSig = 'hidden';
        scorebookEl.classList.add('hidden');
        scorebookEl.replaceChildren();
      }
      return;
    }

    const awayFlags = [0, 1, 2, 3].map((s) => isSeatAway(s));
    const sig = JSON.stringify({
      collapsed: scorebookCollapsed,
      el_sayisi: defter.el_sayisi,
      aktif_el_no: defter.aktif_el_no,
      oyuncu_adlari: defter.oyuncu_adlari,
      away: awayFlags,
      el_gecmisi: defter.el_gecmisi,
      toplamlar: defter.toplamlar,
      aktif_cezalar: defter.aktif_cezalar,
      siralama: defter.siralama,
      oyun_bitti: defter.oyun_bitti,
    });
    if (sig === lastScorebookSig) return;
    lastScorebookSig = sig;

    if (defter.el_gecmisi.length < animatedRowCount) {
      animatedRowCount = 0;
    }

    scorebookEl.classList.remove('hidden');
    scorebookEl.classList.toggle('collapsed', scorebookCollapsed);
    scorebookEl.replaceChildren();

    const head = document.createElement('div');
    head.className = 'scorebook-head';

    const title = document.createElement('span');
    title.className = 'scorebook-title';
    title.textContent = defter.oyun_bitti
      ? `Puan Defteri (Bitti)`
      : `Puan Defteri (El ${defter.aktif_el_no}/${defter.el_sayisi})`;
    head.appendChild(title);

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'scorebook-toggle';
    toggleBtn.textContent = scorebookCollapsed ? 'Aç' : 'Küçült';
    toggleBtn.addEventListener('click', () => {
      scorebookCollapsed = !scorebookCollapsed;
      renderScorebook();
    });
    head.appendChild(toggleBtn);
    scorebookEl.appendChild(head);

    if (scorebookCollapsed) return;

    const body = document.createElement('div');
    body.className = 'scorebook-body';

    // Sütun başlıkları (oyuncu adları)
    const headerRow = document.createElement('div');
    headerRow.className = 'scorebook-grid-row scorebook-col-head';
    const elColHead = document.createElement('div');
    elColHead.className = 'scorebook-cell scorebook-cell-el';
    elColHead.textContent = 'El';
    headerRow.appendChild(elColHead);

    for (let s = 0; s < 4; s++) {
      const col = document.createElement('div');
      col.className = 'scorebook-cell';
      const base = defter.oyuncu_adlari[s] || `O${s + 1}`;
      col.textContent = awayFlags[s] ? `${base} (uzakta)` : base;
      headerRow.appendChild(col);
    }
    body.appendChild(headerRow);

    // Tamamlanan eller
    for (let idx = 0; idx < defter.el_gecmisi.length; idx++) {
      const rec = defter.el_gecmisi[idx];
      const row = document.createElement('div');
      row.className = 'scorebook-grid-row';
      if (idx >= animatedRowCount) {
        row.classList.add('score-row-new');
      }

      const elCell = document.createElement('div');
      elCell.className = 'scorebook-cell scorebook-cell-el';
      const tag = bitisTag(rec.bitis);
      elCell.textContent = tag ? `${rec.kayit_no}. ${tag}` : `${rec.kayit_no}.`;
      row.appendChild(elCell);

      for (let s = 0; s < 4; s++) {
        const cell = document.createElement('div');
        cell.className = 'scorebook-cell';

        const scoreSpan = document.createElement('span');
        const val = rec.toplam_puanlar[s];
        scoreSpan.textContent = val > 0 ? `+${val}` : String(val);
        if (val < 0) scoreSpan.className = 'scorebook-score-neg';
        cell.appendChild(scoreSpan);

        const seatPens = (rec.cezalar || []).filter((c) => c.oyuncu === s);
        for (let pi = 0; pi < seatPens.length; pi++) {
          const penEl = document.createElement('span');
          penEl.className = 'scorebook-pen';
          penEl.textContent = penaltyLabel(seatPens[pi]);
          cell.appendChild(penEl);
        }

        row.appendChild(cell);
      }

      body.appendChild(row);
    }

    // Devam eden elde kesilen anlık cezalar
    if (!defter.oyun_bitti && Array.isArray(defter.aktif_cezalar) && defter.aktif_cezalar.length > 0) {
      const liveRow = document.createElement('div');
      liveRow.className = 'scorebook-grid-row';

      const elCell = document.createElement('div');
      elCell.className = 'scorebook-cell scorebook-cell-el';
      elCell.textContent = 'Şimdi';
      liveRow.appendChild(elCell);

      for (let s = 0; s < 4; s++) {
        const cell = document.createElement('div');
        cell.className = 'scorebook-cell';
        const seatPens = defter.aktif_cezalar.filter((c) => c.oyuncu === s);
        if (seatPens.length === 0) {
          cell.textContent = '·';
        } else {
          for (let pi = 0; pi < seatPens.length; pi++) {
            const penEl = document.createElement('span');
            penEl.className = 'scorebook-pen';
            penEl.textContent = penaltyLabel(seatPens[pi]);
            cell.appendChild(penEl);
          }
        }
        liveRow.appendChild(cell);
      }
      body.appendChild(liveRow);
    }

    // Alt toplam satırı
    const totalRow = document.createElement('div');
    totalRow.className = 'scorebook-grid-row scorebook-total-row';
    const totLabel = document.createElement('div');
    totLabel.className = 'scorebook-cell scorebook-cell-el';
    totLabel.textContent = 'Toplam';
    totalRow.appendChild(totLabel);

    const leaderSeat = Array.isArray(defter.siralama) ? defter.siralama[0] : -1;
    const hasScores = defter.el_gecmisi.length > 0;
    for (let s = 0; s < 4; s++) {
      const cell = document.createElement('div');
      cell.className = 'scorebook-cell';
      if (hasScores && s === leaderSeat) cell.classList.add('scorebook-leader');
      cell.textContent = String(defter.toplamlar[s] ?? 0);
      totalRow.appendChild(cell);
    }
    body.appendChild(totalRow);

    scorebookEl.appendChild(body);
    animatedRowCount = defter.el_gecmisi.length;
  }

  // --- Render: Lobi (4 sandalye dolmayı bekliyor) ---
  function renderLobby() {
    rootEl.className = 'okey-lobby';
    rootEl.replaceChildren();

    const occupiedCount = lobbySeats.filter(Boolean).length;

    const header = document.createElement('div');
    header.className = 'okey-lobby-header';

    const title = document.createElement('div');
    title.className = 'okey-lobby-title';
    title.textContent = `101 Okey Masası (${occupiedCount}/4)`;
    header.appendChild(title);

    const standBtn = document.createElement('button');
    standBtn.type = 'button';
    standBtn.className = 'okey-btn';
    standBtn.textContent = 'Masadan Kalk (Esc)';
    standBtn.addEventListener('click', () => requestStand());
    header.appendChild(standBtn);

    rootEl.appendChild(header);

    const seatsGrid = document.createElement('div');
    seatsGrid.className = 'okey-lobby-seats';
    for (let s = 0; s < 4; s++) {
      const p = lobbySeats[s];
      const seatCard = document.createElement('div');
      seatCard.className = 'okey-lobby-seat';
      if (!p) seatCard.classList.add('empty');
      if (s === mySeat) seatCard.classList.add('me');
      if (p && p.away) seatCard.classList.add('away');
      seatCard.textContent = p
        ? `${s + 1}. ${p.name}${p.away ? ' (uzakta)' : ''}`
        : `${s + 1}. Boş`;
      seatsGrid.appendChild(seatCard);
    }
    rootEl.appendChild(seatsGrid);

    const footer = document.createElement('div');
    footer.className = 'okey-lobby-footer';

    const note = document.createElement('span');
    note.className = 'okey-lobby-note';
    if (occupiedCount < 4) {
      note.textContent = `Oyunu başlatmak için ${4 - occupiedCount} kişi daha oturmalı · E: Çay ısmarla`;
    } else if (mySeat === 0) {
      note.textContent = 'Masa doldu! 5 ellik 101 Okey oyununu başlatabilirsin.';
    } else {
      const hostName = lobbySeats[0] ? lobbySeats[0].name : '1. sandalye';
      note.textContent = `Masa doldu! ${hostName} oyunu başlatabilir…`;
    }
    footer.appendChild(note);

    if (occupiedCount === 4 && mySeat === 0) {
      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'okey-btn okey-btn-primary';
      startBtn.textContent = 'Oyunu Başlat';
      startBtn.addEventListener('click', () => {
        send({ t: 'okey_start' });
      });
      footer.appendChild(startBtn);
    }

    rootEl.appendChild(footer);
  }

  // --- Render: Oyuncu Rozeti + Açılmış Dizileri ---
  function createPlayerBadge(seatIdx, masa, names, isMine) {
    const away = isSeatAway(seatIdx);
    const badge = document.createElement('div');
    badge.className = 'okey-player-badge';
    if (masa.durum === 'DevamEdiyor' && masa.sira === seatIdx) {
      badge.classList.add('active-turn');
    }
    if (away) {
      badge.classList.add('away');
    }

    const nameEl = document.createElement('span');
    nameEl.className = 'okey-player-name';
    const baseName = (names && names[seatIdx]) || `Oyuncu ${seatIdx + 1}`;
    nameEl.textContent = isMine ? `${baseName} (Sen)` : baseName;
    badge.appendChild(nameEl);

    if (away) {
      const awayTag = document.createElement('span');
      awayTag.className = 'okey-badge-tag away-tag';
      awayTag.textContent = '(uzakta)';
      badge.appendChild(awayTag);
    }

    const countEl = document.createElement('span');
    countEl.className = 'okey-player-count';
    countEl.textContent = `${masa.el_sayilari[seatIdx] ?? 0} taş`;
    badge.appendChild(countEl);

    if (masa.dagitici === seatIdx) {
      const dTag = document.createElement('span');
      dTag.className = 'okey-badge-tag';
      dTag.textContent = 'D';
      dTag.title = 'Dağıtıcı';
      badge.appendChild(dTag);
    }

    const acilis = masa.acilislar[seatIdx];
    if (acilis === 'SeriVeyaPer' || acilis === 'Cift') {
      const aTag = document.createElement('span');
      aTag.className = 'okey-badge-tag';
      aTag.textContent = acilis === 'Cift' ? 'Çift' : 'Açık';
      badge.appendChild(aTag);
    }

    return badge;
  }

  function createMeldsStrip(seatIdx, masa, canMeldNow) {
    const strip = document.createElement('div');
    strip.className = 'okey-melds-strip';

    const list = (masa.masa_dizileri || []).filter((md) => md.sahip === seatIdx);
    for (let i = 0; i < list.length; i++) {
      const md = list[i];
      const groupEl = document.createElement('div');
      groupEl.className = 'okey-meld-group';
      const isCift = md.dizi && md.dizi.tur === 'Cift';
      if (isCift) groupEl.classList.add('okey-meld-cift');

      const acceptMeld = canMeldNow && !isCift;
      if (acceptMeld) {
        groupEl.classList.add('can-meld');
        groupEl.title = 'Taşı buraya sürükle veya 1+ seçili taş varken tıkla (İşle)';

        groupEl.addEventListener('dragover', (e) => {
          if (draggedTileId === null) return;
          e.preventDefault();
          e.stopPropagation();
          groupEl.classList.add('drop-active');
        });
        groupEl.addEventListener('dragleave', () => {
          groupEl.classList.remove('drop-active');
        });
        groupEl.addEventListener('drop', (e) => {
          e.preventDefault();
          e.stopPropagation();
          groupEl.classList.remove('drop-active');
          const id = draggedTileId !== null ? draggedTileId : Number(e.dataTransfer.getData('text/plain'));
          if (Number.isInteger(id)) {
            attemptMeldToTable(md.indeks, id);
          }
        });
        groupEl.addEventListener('click', () => {
          if (selectedIds.size === 0) return;
          const firstId = Array.from(selectedIds)[0];
          attemptMeldToTable(md.indeks, firstId);
        });
      }

      const ordered = orderTableMeldTiles(md, masa.okey);
      for (let ti = 0; ti < ordered.length; ti++) {
        const { ft, rep } = ordered[ti];
        groupEl.appendChild(createTileElement(ft, masa.okey, { size: 'sm', rep }));
      }
      strip.appendChild(groupEl);
    }

    return strip;
  }

  // --- Render: Oyun Masası (Oyuncu veya İzleyici) ---
  function renderGame() {
    const spectator = isSpectatorMode();
    const masa = gorunum.masa;
    const names = defter.oyuncu_adlari;
    const perspectiveSeat = spectator ? 0 : gorunum.oyuncu;
    const rightSeat = (perspectiveSeat + 1) % 4;
    const topSeat = (perspectiveSeat + 2) % 4;
    const leftSeat = (perspectiveSeat + 3) % 4;

    const myTurn = isMyTurn();
    const drawPhase = canDrawNow();
    const playPhase = canPlayNow();
    const myOpened = !spectator && masa.acilislar[gorunum.oyuncu] !== 'Acilmadi';
    const canMeldNow = playPhase && myOpened;

    rootEl.className = spectator ? 'okey-spectator' : 'okey-game';
    rootEl.replaceChildren();

    const felt = document.createElement('div');
    felt.className = 'okey-felt';

    // 1) Üst durum çubuğu
    const topbar = document.createElement('div');
    topbar.className = 'okey-topbar';

    const statusPill = document.createElement('div');
    statusPill.className = 'okey-status-pill';
    const turnAway = masa.durum === 'DevamEdiyor' && isSeatAway(masa.sira);
    const turnName = names[masa.sira] || `Oyuncu ${masa.sira + 1}`;

    if (defter.oyun_bitti && gameOverInfo) {
      statusPill.textContent = `Oyun Bitti · Kazanan: ${gameOverInfo.kazanan_adi}`;
      statusPill.classList.add('my-turn');
    } else if (masa.durum !== 'DevamEdiyor') {
      const bitis = masa.durum && masa.durum.Bitti;
      statusPill.textContent = `${bitisSummaryText(bitis, names)} · Yeni el 3 sn içinde…`;
    } else if (turnAway) {
      statusPill.classList.add('away-wait');
      statusPill.textContent = spectator
        ? `İzleyici Modu · ${turnName}'in bağlantısı koptu, bekleniyor…`
        : `${turnName}'in bağlantısı koptu, bekleniyor…`;
    } else if (spectator) {
      statusPill.textContent = `İzleyici Modu · Sıra: ${turnName}`;
    } else if (myTurn) {
      statusPill.classList.add('my-turn');
      if (drawPhase) {
        statusPill.textContent = gorunum.soldan_geri_birakti
          ? 'Sıra SENDE — Desteden taş çekmelisin'
          : 'Sıra SENDE — Desteden çek veya soldan al';
      } else if (gorunum.soldan_alinan_bekleyen !== null && gorunum.soldan_alinan_bekleyen !== undefined) {
        statusPill.textContent = 'Sıra SENDE — Soldan alınan taşı dizide kullan (veya Geri Bırak)';
      } else {
        statusPill.textContent = 'Sıra SENDE — Aç / İşle ve 1 taş at';
      }
    } else {
      statusPill.textContent = `Sıra: ${turnName} (${masa.tur_asamasi === 'Cekme' ? 'çekiyor' : 'oynuyor'})`;
    }
    topbar.appendChild(statusPill);

    const meta = document.createElement('div');
    meta.className = 'okey-topbar-meta';
    const okeyInfo = document.createElement('span');
    okeyInfo.textContent = `El ${defter.aktif_el_no}/${defter.el_sayisi} · Okey: ★ ${RENK_LABELS[masa.okey.renk]} ${masa.okey.sayi}`;
    meta.appendChild(okeyInfo);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'okey-btn';
    if (spectator) {
      closeBtn.textContent = 'İzlemeyi Kapat (Esc)';
      closeBtn.addEventListener('click', () => {
        spectating = false;
        render();
      });
    } else {
      closeBtn.textContent = 'Kalk (Esc)';
      closeBtn.addEventListener('click', () => requestStand());
    }
    meta.appendChild(closeBtn);
    topbar.appendChild(meta);
    felt.appendChild(topbar);

    // Oyun bitti özeti (5 el tamamlandıysa)
    if (defter.oyun_bitti) {
      const banner = document.createElement('div');
      banner.className = 'okey-gameover-banner';

      const winnerSeat = gameOverInfo ? gameOverInfo.kazanan : defter.siralama[0];
      const winnerName =
        (gameOverInfo && gameOverInfo.kazanan_adi) || names[winnerSeat] || `Oyuncu ${winnerSeat + 1}`;
      const gTitle = document.createElement('div');
      gTitle.className = 'okey-gameover-title';
      gTitle.textContent = `🏆 5 El Tamamlandı — Kazanan: ${winnerName}`;
      banner.appendChild(gTitle);

      const ranks = document.createElement('div');
      ranks.className = 'okey-gameover-ranks';
      const order = defter.siralama || [0, 1, 2, 3];
      for (let i = 0; i < order.length; i++) {
        const s = order[i];
        const pill = document.createElement('span');
        pill.className = i === 0 ? 'okey-rank-pill winner' : 'okey-rank-pill';
        pill.textContent = `${i + 1}. ${names[s] || `O${s + 1}`}: ${defter.toplamlar[s]}`;
        ranks.appendChild(pill);
      }
      banner.appendChild(ranks);

      if (!spectator && mySeat === 0 && lobbySeats.every(Boolean)) {
        const restartBtn = document.createElement('button');
        restartBtn.type = 'button';
        restartBtn.className = 'okey-btn okey-btn-primary';
        restartBtn.textContent = 'Yeni Oyun Başlat';
        restartBtn.addEventListener('click', () => send({ t: 'okey_start' }));
        banner.appendChild(restartBtn);
      }
      felt.appendChild(banner);
    }

    // 2) Masa alanı (karşı + sol/merkez/sağ + benim dizilerim)
    const arena = document.createElement('div');
    arena.className = 'okey-arena';

    // Karşı oyuncu
    const topZone = document.createElement('div');
    topZone.className = 'okey-seat-zone okey-seat-top';
    topZone.appendChild(createPlayerBadge(topSeat, masa, names, false));
    topZone.appendChild(createMeldsStrip(topSeat, masa, canMeldNow));
    arena.appendChild(topZone);

    // Orta satır: Sol oyuncu | Merkez (Soldan Al + Deste + Gösterge + At) | Sağ oyuncu
    const midRow = document.createElement('div');
    midRow.className = 'okey-arena-mid';

    const leftZone = document.createElement('div');
    leftZone.className = 'okey-seat-zone okey-seat-side';
    leftZone.appendChild(createPlayerBadge(leftSeat, masa, names, false));
    leftZone.appendChild(createMeldsStrip(leftSeat, masa, canMeldNow));
    midRow.appendChild(leftZone);

    // Merkez kümesi
    const center = document.createElement('div');
    center.className = 'okey-center-cluster';

    // Sol oyuncunun son atığı (SoldanAl)
    const leftDiscardBox = document.createElement('div');
    leftDiscardBox.className = 'okey-pile-box';
    const leftDiscardSlot = document.createElement('div');
    leftDiscardSlot.className = 'okey-discard-slot';
    const leftTopTile = masa.son_atiklar[leftSeat];
    const canTakeLeft =
      drawPhase && !spectator && Boolean(leftTopTile) && !gorunum.soldan_geri_birakti;

    if (canTakeLeft) {
      leftDiscardSlot.classList.add('clickable');
      leftDiscardSlot.title = 'Soldaki oyuncunun attığı taşı al (bu tur dizide kullanmalısın)';
      leftDiscardSlot.addEventListener('click', () => sendHamle('SoldanAl'));
    }
    if (leftTopTile) {
      leftDiscardSlot.appendChild(createTileElement(leftTopTile, masa.okey, { size: 'md' }));
    } else {
      leftDiscardSlot.textContent = 'Boş';
    }
    leftDiscardBox.appendChild(leftDiscardSlot);
    const leftLbl = document.createElement('span');
    leftLbl.className = 'okey-pile-label';
    leftLbl.textContent = canTakeLeft ? 'Soldan Al' : `${names[leftSeat] || 'Sol'} atığı`;
    leftDiscardBox.appendChild(leftLbl);

    // Geri Bırak düğmesi (yalnız gerektiğinde)
    if (!spectator && gorunum.soldan_geri_birakabilir) {
      const returnBtn = document.createElement('button');
      returnBtn.type = 'button';
      returnBtn.className = 'okey-btn okey-btn-danger';
      returnBtn.textContent = 'Geri Bırak (+101)';
      returnBtn.addEventListener('click', () => {
        openConfirmModal(
          'Taşı Geri Bırak (+101 Ceza)',
          'Soldan aldığın taşı kullanamadığın için geri bırakırsan +101 ceza alırsın ve desteden çekmen gerekir. Emin misin?',
          'Geri Bırak (+101)',
          () => sendHamle('SoldanGeriBirak')
        );
      });
      leftDiscardBox.appendChild(returnBtn);
    }
    center.appendChild(leftDiscardBox);

    // Ortadaki Deste (DestedenCek)
    const deckBox = document.createElement('div');
    deckBox.className = 'okey-pile-box';
    const deckBtn = document.createElement('button');
    deckBtn.type = 'button';
    deckBtn.className = 'okey-deck-btn';
    if (drawPhase && !spectator) {
      deckBtn.classList.add('clickable');
      deckBtn.title = 'Desteden taş çek';
      deckBtn.addEventListener('click', () => sendHamle('DestedenCek'));
    } else {
      deckBtn.disabled = true;
    }
    const deckNum = document.createElement('span');
    deckNum.textContent = String(masa.deste_sayisi ?? 0);
    deckBtn.appendChild(deckNum);
    const deckSub = document.createElement('small');
    deckSub.textContent = 'Deste';
    deckBtn.appendChild(deckSub);
    deckBox.appendChild(deckBtn);
    const deckLbl = document.createElement('span');
    deckLbl.className = 'okey-pile-label';
    deckLbl.textContent = drawPhase && !spectator ? 'Çek (Tıkla)' : 'Deste';
    deckBox.appendChild(deckLbl);
    center.appendChild(deckBox);

    // Gösterge taşı
    const gostBox = document.createElement('div');
    gostBox.className = 'okey-pile-box';
    if (Array.isArray(masa.gosterge) && masa.gosterge[1]) {
      gostBox.appendChild(createGostergeTileElement(masa.gosterge[1]));
    }
    const gostLbl = document.createElement('span');
    gostLbl.className = 'okey-pile-label';
    gostLbl.textContent = 'Gösterge';
    gostBox.appendChild(gostLbl);
    center.appendChild(gostBox);

    // At alanı (benim atığım / sürükle-bırak hedefi)
    const discardBox = document.createElement('div');
    discardBox.className = 'okey-pile-box';
    const discardSlot = document.createElement('div');
    discardSlot.className = 'okey-discard-slot';
    if (playPhase && !spectator) {
      discardSlot.classList.add('drop-ready');
      discardSlot.title = 'Taş atmak için buraya sürükle (veya ıstakadaki taşa çift tıkla)';
      discardSlot.addEventListener('dragover', (e) => {
        if (draggedTileId === null) return;
        e.preventDefault();
        e.stopPropagation();
        discardSlot.classList.add('drop-active');
      });
      discardSlot.addEventListener('dragleave', () => {
        discardSlot.classList.remove('drop-active');
      });
      discardSlot.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        discardSlot.classList.remove('drop-active');
        const id = draggedTileId !== null ? draggedTileId : Number(e.dataTransfer.getData('text/plain'));
        const handMap = getHandMap();
        if (Number.isInteger(id) && handMap.has(id)) {
          attemptDiscard(handMap.get(id));
        }
      });
    }
    const myTopDiscard = masa.son_atiklar[perspectiveSeat];
    if (myTopDiscard) {
      discardSlot.appendChild(createTileElement(myTopDiscard, masa.okey, { size: 'md' }));
    } else {
      discardSlot.textContent = playPhase && !spectator ? 'Buraya At' : 'Atık';
    }
    discardBox.appendChild(discardSlot);
    const discardLbl = document.createElement('span');
    discardLbl.className = 'okey-pile-label';
    discardLbl.textContent = playPhase && !spectator ? 'At (Sürükle)' : `${names[perspectiveSeat] || 'Atık'} atığı`;
    discardBox.appendChild(discardLbl);
    center.appendChild(discardBox);

    midRow.appendChild(center);

    // Sağ oyuncu
    const rightZone = document.createElement('div');
    rightZone.className = 'okey-seat-zone okey-seat-side';
    rightZone.appendChild(createPlayerBadge(rightSeat, masa, names, false));
    rightZone.appendChild(createMeldsStrip(rightSeat, masa, canMeldNow));
    midRow.appendChild(rightZone);

    arena.appendChild(midRow);

    // Alt satır: Benim (veya 1. sandalyenin) rozeti ve açılmış dizileri
    const mineZone = document.createElement('div');
    mineZone.className = 'okey-seat-zone okey-seat-mine';
    mineZone.appendChild(createPlayerBadge(perspectiveSeat, masa, names, !spectator));
    mineZone.appendChild(createMeldsStrip(perspectiveSeat, masa, canMeldNow));
    arena.appendChild(mineZone);

    felt.appendChild(arena);
    rootEl.appendChild(felt);

    // İzleyici modunda araç çubuğu ve ıstaka gösterilmez
    if (spectator) return;

    // 3) Araç çubuğu (Sırala, Grup yap / Aç / Yeni dizi / At)
    const handMap = getHandMap();
    const controls = document.createElement('div');
    controls.className = 'okey-controls-bar';

    const leftBtns = document.createElement('div');
    leftBtns.className = 'okey-btn-group';

    const seriBtn = document.createElement('button');
    seriBtn.type = 'button';
    seriBtn.className = 'okey-btn';
    seriBtn.textContent = 'Seri diz';
    seriBtn.addEventListener('click', () => {
      rackSlots = sortRackAsSeri(gorunum.el, masa.okey);
      render();
    });
    leftBtns.appendChild(seriBtn);

    const ciftBtn = document.createElement('button');
    ciftBtn.type = 'button';
    ciftBtn.className = 'okey-btn';
    ciftBtn.textContent = 'Çift diz';
    ciftBtn.addEventListener('click', () => {
      rackSlots = sortRackAsCift(gorunum.el, masa.okey);
      render();
    });
    leftBtns.appendChild(ciftBtn);

    if (selectedIds.size > 0) {
      const clearSelBtn = document.createElement('button');
      clearSelBtn.type = 'button';
      clearSelBtn.className = 'okey-btn';
      clearSelBtn.textContent = `Seçimi temizle (${selectedIds.size})`;
      clearSelBtn.addEventListener('click', () => {
        selectedIds.clear();
        render();
      });
      leftBtns.appendChild(clearSelBtn);
    }
    controls.appendChild(leftBtns);

    // Orta: Açma taslağı veya İşleme / Yeni dizi
    const midBtns = document.createElement('div');
    midBtns.className = 'okey-btn-group';

    if (!myOpened) {
      const groupBtn = document.createElement('button');
      groupBtn.type = 'button';
      groupBtn.className = 'okey-btn okey-btn-gold';
      groupBtn.textContent = 'Grup yap';
      groupBtn.disabled = selectedIds.size < 2;
      groupBtn.addEventListener('click', handleCreateDraftGroup);
      midBtns.appendChild(groupBtn);

      // Taslak gruplarını chip olarak göster
      if (draftGroups.length > 0) {
        const tray = document.createElement('div');
        tray.className = 'okey-draft-tray';
        for (let gi = 0; gi < draftGroups.length; gi++) {
          const g = draftGroups[gi];
          const chip = document.createElement('span');
          chip.className = 'okey-draft-chip';
          const taslar = g.map((id) => handMap.get(id)?.tas).filter(Boolean);
          const ev = evalDizi(taslar, masa.okey);
          const txt = document.createElement('span');
          txt.textContent =
            ev && ev.tur === 'Cift'
              ? `G${gi + 1}: Çift`
              : `G${gi + 1}: ${ev ? ev.deger : '?'}`;
          chip.appendChild(txt);

          const rem = document.createElement('button');
          rem.type = 'button';
          rem.className = 'okey-draft-remove';
          rem.textContent = '×';
          rem.title = 'Grubu boz';
          rem.addEventListener('click', () => {
            draftGroups.splice(gi, 1);
            render();
          });
          chip.appendChild(rem);
          tray.appendChild(chip);
        }
        midBtns.appendChild(tray);
      }

      const ev = evaluateDraftOpening();
      if (ev.mode !== 'empty') {
        const meter = document.createElement('span');
        meter.className = 'okey-live-meter';
        if (ev.mode === 'cift') {
          meter.textContent = ev.reason
            ? `Çift: ${ev.count}/5 · ${ev.reason}`
            : `Çift: ${ev.count}/5${ev.meetsThreshold ? ' ✓' : ''}`;
          if (ev.valid) meter.classList.add('ready');
          else if (ev.reason) meter.classList.add('warn');
        } else if (ev.mode === 'seri') {
          meter.textContent = ev.reason
            ? `Toplam: ${ev.total}/101 · ${ev.reason}`
            : `Toplam: ${ev.total}/101${ev.meetsThreshold ? ' ✓' : ''}`;
          if (ev.valid) meter.classList.add('ready');
          else if (ev.reason) meter.classList.add('warn');
        } else {
          meter.textContent = ev.reason || 'Geçersiz taslak';
          meter.classList.add('warn');
        }
        midBtns.appendChild(meter);
      } else if (selectedIds.size >= 2) {
        const selTaslar = Array.from(selectedIds)
          .map((id) => handMap.get(id)?.tas)
          .filter(Boolean);
        const selEv = evalDizi(selTaslar, masa.okey);
        if (selEv) {
          const preview = document.createElement('span');
          preview.className = 'okey-live-meter';
          preview.textContent =
            selEv.tur === 'Cift' ? 'Seçili: Çift' : `Seçili: ${selEv.tur} (${selEv.deger})`;
          midBtns.appendChild(preview);
        }
      }

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'okey-btn okey-btn-primary';
      openBtn.textContent = 'Aç';
      openBtn.disabled = !(playPhase && ev.valid);
      openBtn.addEventListener('click', handleOpenMelds);
      midBtns.appendChild(openBtn);
    } else {
      if (masa.acilislar[gorunum.oyuncu] === 'SeriVeyaPer') {
        const newSetBtn = document.createElement('button');
        newSetBtn.type = 'button';
        newSetBtn.className = 'okey-btn okey-btn-primary';
        newSetBtn.textContent = 'Yeni dizi';
        newSetBtn.disabled = !(playPhase && selectedIds.size >= 3);
        newSetBtn.addEventListener('click', handleNewMeld);
        midBtns.appendChild(newSetBtn);
      }
      const meldTip = document.createElement('span');
      meldTip.className = 'okey-lobby-note';
      meldTip.textContent = playPhase
        ? 'İşlemek için taşı masadaki diziye sürükle (veya seçip diziye tıkla)'
        : 'Sıra sende değil';
      midBtns.appendChild(meldTip);
    }
    controls.appendChild(midBtns);

    // Sağ: Tek seçili taş varsa hızlı At düğmesi
    const rightBtns = document.createElement('div');
    rightBtns.className = 'okey-btn-group';
    const singleSelectedId = selectedIds.size === 1 ? Array.from(selectedIds)[0] : null;
    const discardBtn = document.createElement('button');
    discardBtn.type = 'button';
    discardBtn.className = 'okey-btn okey-btn-gold';
    discardBtn.textContent = 'Seçili Taşı At';
    discardBtn.disabled = !(playPhase && singleSelectedId !== null && handMap.has(singleSelectedId));
    discardBtn.addEventListener('click', () => {
      if (singleSelectedId !== null && handMap.has(singleSelectedId)) {
        attemptDiscard(handMap.get(singleSelectedId));
      }
    });
    rightBtns.appendChild(discardBtn);
    controls.appendChild(rightBtns);

    rootEl.appendChild(controls);

    // 4) İki sıralı ahşap ıstaka (sürükle-bırak sıralama, seçim, çift tık atma)
    const rack = document.createElement('div');
    rack.className = 'okey-rack';

    for (let r = 0; r < RACK_ROWS; r++) {
      const rowEl = document.createElement('div');
      rowEl.className = 'okey-rack-row';

      for (let c = 0; c < RACK_COLS; c++) {
        const slotIdx = r * RACK_COLS + c;
        const slotEl = document.createElement('div');
        slotEl.className = 'okey-rack-slot';

        slotEl.addEventListener('dragover', (e) => {
          if (draggedTileId === null) return;
          e.preventDefault();
          e.stopPropagation();
          slotEl.classList.add('drop-active');
        });
        slotEl.addEventListener('dragleave', () => {
          slotEl.classList.remove('drop-active');
        });
        slotEl.addEventListener('drop', (e) => {
          e.preventDefault();
          e.stopPropagation();
          slotEl.classList.remove('drop-active');
          if (
            draggedTileId === null ||
            dragSourceSlot < 0 ||
            dragSourceSlot === slotIdx ||
            rackSlots[dragSourceSlot] !== draggedTileId
          ) {
            return;
          }
          const tmp = rackSlots[slotIdx];
          rackSlots[slotIdx] = rackSlots[dragSourceSlot];
          rackSlots[dragSourceSlot] = tmp;
          draggedTileId = null;
          dragSourceSlot = -1;
          render();
        });

        const tasId = rackSlots[slotIdx];
        if (tasId !== null && handMap.has(tasId)) {
          const ft = handMap.get(tasId);
          const draftIdx = findDraftGroupOf(tasId);
          const isLeftPending =
            gorunum.soldan_alinan_bekleyen !== null &&
            gorunum.soldan_alinan_bekleyen !== undefined &&
            gorunum.soldan_alinan_bekleyen === tasId;

          const tileEl = createTileElement(ft, masa.okey, {
            size: 'rack',
            isSelected: selectedIds.has(tasId),
            draftIndex: draftIdx,
            isLeftPending,
          });
          tileEl.draggable = true;

          tileEl.addEventListener('dragstart', (e) => {
            draggedTileId = tasId;
            dragSourceSlot = slotIdx;
            tileEl.classList.add('tile-dragging');
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(tasId));
          });
          tileEl.addEventListener('dragend', () => {
            draggedTileId = null;
            dragSourceSlot = -1;
            tileEl.classList.remove('tile-dragging');
          });
          tileEl.addEventListener('click', () => {
            if (draftIdx >= 0) {
              showToast(`Bu taş G${draftIdx + 1} taslağında; çıkarmak için × simgesine tıkla.`);
              return;
            }
            const now = performance.now();
            if (lastClickedTileId === tasId && now - lastClickTime < 360) {
              lastClickedTileId = null;
              lastClickTime = 0;
              selectedIds.delete(tasId);
              if (canPlayNow()) {
                attemptDiscard(ft);
              } else {
                render();
              }
              return;
            }
            lastClickedTileId = tasId;
            lastClickTime = now;
            if (selectedIds.has(tasId)) selectedIds.delete(tasId);
            else selectedIds.add(tasId);
            render();
          });

          slotEl.appendChild(tileEl);
        }

        rowEl.appendChild(slotEl);
      }

      rack.appendChild(rowEl);
    }

    rootEl.appendChild(rack);
  }

  function render() {
    renderScorebook();

    if (isPlayerMode() || isSpectatorMode()) {
      renderGame();
      return;
    }

    if (mySeat !== null) {
      renderLobby();
      return;
    }

    rootEl.className = 'hidden';
    rootEl.replaceChildren();
  }

  // --- Dış API ---
  function syncTable({ myId: nextId, mySeat: nextSeat, seats }) {
    const normalizedSeat = Number.isInteger(nextSeat) ? nextSeat : null;
    const seatSig = seats
      .map((s) => (s ? `${s.id}:${s.name}:${s.away ? 1 : 0}` : '-'))
      .join('|');
    const sig = `${nextId ?? ''}|${normalizedSeat ?? 'none'}|${seatSig}`;
    if (sig === lastTableSyncSig) return;
    lastTableSyncSig = sig;

    const prevSeat = mySeat;
    myId = nextId;
    mySeat = normalizedSeat;
    lobbySeats = seats.slice(0, 4);

    if (mySeat !== null) {
      spectating = false;
    } else if (prevSeat !== null && mySeat === null) {
      // Masadan kalkıldı: yerel taslak ve seçimi temizle
      clearPendingMeldTimers();
      clearDraftAndSelection();
      closeModal();
      if (role === 'oyuncu') {
        role = null;
        gorunum = null;
        defter = null;
        gameOverInfo = null;
      }
    }

    render();
  }

  function handleOkeyDurum(msg) {
    if (!msg || !msg.gorunum || !msg.defter) return;
    draggedTileId = null;
    dragSourceSlot = -1;
    role = msg.rol || (Array.isArray(msg.gorunum.el) ? 'oyuncu' : 'izleyici');
    gorunum = msg.gorunum;
    defter = msg.defter;
    if (!defter.oyun_bitti) {
      gameOverInfo = null;
    }

    if (role === 'oyuncu' && Array.isArray(gorunum.el)) {
      const masa = gorunum.masa;
      const gId = Array.isArray(masa.gosterge) ? masa.gosterge[0] : -1;
      const statusFlag = masa.durum === 'DevamEdiyor' ? 'A' : 'B';
      const handKey = `${defter.el_gecmisi.length}:${statusFlag}:${gId}`;
      syncRackWithHand(gorunum.el, handKey);
    }

    render();
  }

  function handleOkeyHata(msg) {
    clearPendingMeldTimers();
    const text = (msg && msg.mesaj) || 'Geçersiz hamle.';
    showToast(text, 'error');
    requestSync();
  }

  function handleOkeyBitti(msg) {
    if (!msg) return;
    gameOverInfo = msg;
    if (msg.defter) defter = msg.defter;
    if (mySeat !== null || spectating) {
      showToast(`Oyun bitti! Kazanan: ${msg.kazanan_adi || 'Oyuncu'}`);
    }
    render();
  }

  function handleOkeyIptal(msg) {
    const reason = (msg && msg.neden) || 'Bir oyuncu masadan ayrıldığı için oyun iptal edildi.';
    const hadGame = hasActiveGame();
    const wasWatchingOrSeated = mySeat !== null || spectating;
    clearGameState();
    if (hadGame && wasWatchingOrSeated) {
      showToast(reason, 'error');
    }
    render();
  }

  function resetOnDisconnect() {
    myId = null;
    mySeat = null;
    lobbySeats = [null, null, null, null];
    lastTableSyncSig = '';
    clearGameState();
    render();
  }

  function setSpectating(next) {
    const desired = Boolean(next) && mySeat === null && hasActiveGame();
    if (desired === spectating) return;
    spectating = desired;
    render();
  }

  return {
    syncTable,
    handleOkeyDurum,
    handleOkeyHata,
    handleOkeyBitti,
    handleOkeyIptal,
    resetOnDisconnect,
    hasActiveGame,
    isSpectating: () => spectating,
    setSpectating,
    isOpen,
    hasOpenModal,
    closeModal,
    requestStand,
    requestSync,
  };
}
