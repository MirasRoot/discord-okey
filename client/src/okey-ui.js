// 101 Okey durum denetleyicisi (controller): kural yardımcıları, ıstaka/taslak yönetimi,
// lobi, el yazısı puan defteri ve 3D masa / ince HUD için viewModel + niyet işleyici.
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent ile yazılır.

import { createOkeyHUD } from './okey-hud.js';

// Istaka boyutu tek kaynaktan (2x15 = 30 yuva; en fazla 22 taş + düzenleme boşlukları)
import { RACK_COLS, RACK_SIZE } from './okey-tiles.js';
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

// Grupları 2xRACK_COLS yuvaya yerleştirir; sığarsa gruplar arasına 1 boşluk koyar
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
  let activeHandKey = '';
  // Desteden/soldan sürükle-bırak ile çekilen taşın hedef yuvası.
  // { slot, tasId (soldan alınırken bilinir, desteden null), handIds (çekme anındaki el), at }
  let pendingDrawTarget = null;
  const DRAW_TARGET_TTL_MS = 8000;
  const selectedIds = new Set();
  let draftGroups = []; // TasId[][]

  // Çift tıkla atma durumu
  let lastClickedTileId = null;
  let lastClickTime = 0;

  // Puan defteri animasyon & katlama durumu (3D masada varsayılan katlı)
  let scorebookCollapsed = true;
  let animatedRowCount = 0;
  let lastScorebookSig = '';

  // ViewModel sürüm önbelleği (table3d her karede gereksiz diff yapmasın)
  let vmVersion = 0;
  let cachedVm = null;
  let cachedVmVersion = -1;

  // İnce DOM HUD
  const hud = createOkeyHUD({
    onIntent: (intent) => handleIntent(intent),
  });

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
    activeHandKey = '';
    pendingDrawTarget = null;
    lastClickedTileId = null;
    lastClickTime = 0;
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

  // Bekleyen hedefi alır. Yalnız elde yeni bir taş göründüğünde tüketilir (aradaki ilgisiz
  // okey_durum güncellemeleri hedefi düşürmesin); süresi geçmişse yok sayılır.
  function takeDrawTarget(idsInHand) {
    const t = pendingDrawTarget;
    if (!t) return null;
    if (performance.now() - t.at > DRAW_TARGET_TTL_MS) {
      pendingDrawTarget = null;
      return null;
    }
    let hasNew = false;
    for (const id of idsInHand) {
      if (!t.handIds.has(id)) {
        hasNew = true;
        break;
      }
    }
    if (!hasNew) return null;
    pendingDrawTarget = null;
    return t;
  }

  // Taşı verilen yuvaya koyar. Yuva doluysa aynı sıradaki taşları en yakın boşluğa doğru
  // birer kaydırarak yer açar (gerçek ıstakada araya sokma gibi); sırada boşluk yoksa
  // en yakın boş yuvaya koyar. Başarıda true döner.
  function insertIntoRackSlot(tasId, slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= RACK_SIZE) return false;
    if (rackSlots[slot] === null) {
      rackSlots[slot] = tasId;
      return true;
    }
    const rowStart = Math.floor(slot / RACK_COLS) * RACK_COLS;
    const rowEnd = rowStart + RACK_COLS - 1;
    let right = -1;
    for (let j = slot + 1; j <= rowEnd; j++) {
      if (rackSlots[j] === null) {
        right = j;
        break;
      }
    }
    let left = -1;
    for (let j = slot - 1; j >= rowStart; j--) {
      if (rackSlots[j] === null) {
        left = j;
        break;
      }
    }
    if (right !== -1 && (left === -1 || right - slot <= slot - left)) {
      for (let j = right; j > slot; j--) rackSlots[j] = rackSlots[j - 1];
      rackSlots[slot] = tasId;
      return true;
    }
    if (left !== -1) {
      // Sola kaydırınca bırakılan yuvadaki taş sola geçer; yeni taş bırakılan yuvaya girer
      for (let j = left; j < slot; j++) rackSlots[j] = rackSlots[j + 1];
      rackSlots[slot] = tasId;
      return true;
    }
    let best = -1;
    let bestD = Infinity;
    for (let j = 0; j < RACK_SIZE; j++) {
      if (rackSlots[j] !== null) continue;
      const d =
        Math.abs((j % RACK_COLS) - (slot % RACK_COLS)) +
        Math.abs(Math.floor(j / RACK_COLS) - Math.floor(slot / RACK_COLS)) * 2;
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    if (best === -1) return false;
    rackSlots[best] = tasId;
    return true;
  }

  function setDrawTarget(toSlot, tasId) {
    if (!Number.isInteger(toSlot) || toSlot < 0 || toSlot >= RACK_SIZE) {
      pendingDrawTarget = null;
      return;
    }
    pendingDrawTarget = {
      slot: toSlot,
      tasId: tasId === undefined ? null : tasId,
      handIds: new Set(getHandMap().keys()),
      at: performance.now(),
    };
  }

  function syncRackWithHand(handTiles, handKey) {
    const idsInHand = new Set(handTiles.map((ft) => ft.id));

    if (handKey !== lastHandKey) {
      lastHandKey = handKey;
      pendingDrawTarget = null;
      clearDraftAndSelection();
      rackSlots = new Array(RACK_SIZE).fill(null);
      // İlk dağıtımda 2 sıraya dengeli yerleştir (üst sıra en fazla 11, alt sıra kalan)
      const firstRowCount = Math.min(11, Math.ceil(handTiles.length / 2));
      const secondRowCount = handTiles.length - firstRowCount;
      // Rakip ıstakaları gibi ortalı: sağda/solda eşit boş yuva kalır
      const row0Start = Math.max(0, Math.floor((RACK_COLS - firstRowCount) / 2));
      const row1Start = Math.max(0, Math.floor((RACK_COLS - secondRowCount) / 2));
      for (let i = 0; i < handTiles.length; i++) {
        const slotIdx = i < firstRowCount ? row0Start + i : RACK_COLS + row1Start + (i - firstRowCount);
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

    // Sürükle-bırak ile çekilen taş: bırakıldığı yuvaya yerleştir (tek yeni taş beklenir)
    const drawTarget = takeDrawTarget(idsInHand);
    if (drawTarget) {
      const newIds = handTiles.map((ft) => ft.id).filter((id) => !existing.has(id));
      let placeId = null;
      if (drawTarget.tasId !== null && newIds.includes(drawTarget.tasId)) {
        placeId = drawTarget.tasId;
      } else if (drawTarget.tasId === null && newIds.length === 1 && !drawTarget.handIds.has(newIds[0])) {
        placeId = newIds[0];
      }
      if (placeId !== null && insertIntoRackSlot(placeId, drawTarget.slot)) {
        existing.add(placeId);
      }
    }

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

    // Okey / işlek taş atınca ceza onayı sorulmaz (Miraç kararı): hamle doğrudan gider,
    // cezayı sunucu uygular.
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
      render();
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

  // --- Saf ViewModel (3D masa + ince HUD ortak kaynağı) ---
  function computeViewModel() {
    const active = hasActiveGame();
    const playerMode = isPlayerMode();
    const spectatorMode = isSpectatorMode();
    const phase = playerMode
      ? 'game'
      : spectatorMode
        ? 'spectate'
        : mySeat !== null
          ? 'lobby'
          : 'idle';

    const masa = active ? gorunum.masa : null;
    const names = active && defter ? defter.oyuncu_adlari : null;
    const perspectiveSeat = playerMode ? gorunum.oyuncu : 0;
    const rightSeat = (perspectiveSeat + 1) % 4;
    const leftSeat = (perspectiveSeat + 3) % 4;

    const seats = [0, 1, 2, 3].map((s) => {
      const lobbyP = lobbySeats[s];
      const name = (names && names[s]) || (lobbyP && lobbyP.name) || `Oyuncu ${s + 1}`;
      const occupied = Boolean(active || lobbyP);
      return {
        index: s,
        occupied,
        isMine: mySeat === s,
        name,
        handCount: masa ? (masa.el_sayilari[s] ?? 0) : 0,
        openType: masa ? (masa.acilislar[s] || 'Acilmadi') : 'Acilmadi',
        lastDiscard: masa ? (masa.son_atiklar[s] || null) : null,
        discardCount: masa && Array.isArray(masa.atik_sayilari) ? (masa.atik_sayilari[s] ?? 0) : 0,
        isTurn: Boolean(masa && masa.durum === 'DevamEdiyor' && masa.sira === s),
        isDealer: Boolean(masa && masa.dagitici === s),
        away: isSeatAway(s),
      };
    });

    const tilesById = getHandMap();
    const myTurn = isMyTurn();
    const canDraw = canDrawNow();
    const canPlay = canPlayNow();
    const myOpened = Boolean(playerMode && masa && masa.acilislar[gorunum.oyuncu] !== 'Acilmadi');
    const myOpenType = playerMode && masa ? masa.acilislar[gorunum.oyuncu] : 'Acilmadi';
    const canMeld = Boolean(canPlay && myOpened);
    const leftTopTile = masa ? masa.son_atiklar[leftSeat] : null;
    const canTakeLeft = Boolean(
      playerMode && canDraw && leftTopTile && !gorunum.soldan_geri_birakti
    );
    const canReturnLeft = Boolean(playerMode && gorunum.soldan_geri_birakabilir);
    const leftPendingId =
      playerMode && gorunum.soldan_alinan_bekleyen !== null && gorunum.soldan_alinan_bekleyen !== undefined
        ? gorunum.soldan_alinan_bekleyen
        : null;

    const meldler = masa && Array.isArray(masa.masa_dizileri)
      ? masa.masa_dizileri.map((md) => ({
          indeks: md.indeks,
          sahip: md.sahip,
          taslar: md.taslar,
          dizi: md.dizi,
          ordered: orderTableMeldTiles(md, masa.okey),
        }))
      : [];

    // Üst durum çubuğu metni ve rengi
    let statusText = '';
    let statusVariant = 'normal';
    let roundText = '';
    let okeyText = '';
    let gameOver = null;

    if (active && masa && defter) {
      roundText = `El ${defter.aktif_el_no}/${defter.el_sayisi}`;
      okeyText = masa.okey
        ? `★ ${RENK_LABELS[masa.okey.renk] || masa.okey.renk} ${masa.okey.sayi}`
        : '';

      const turnAway = masa.durum === 'DevamEdiyor' && isSeatAway(masa.sira);
      const turnName = (names && names[masa.sira]) || `Oyuncu ${masa.sira + 1}`;

      if (defter.oyun_bitti) {
        const wSeat = gameOverInfo ? gameOverInfo.kazanan : defter.siralama[0];
        const wName =
          (gameOverInfo && gameOverInfo.kazanan_adi) ||
          (names && names[wSeat]) ||
          `Oyuncu ${wSeat + 1}`;
        statusText = `Oyun Bitti · Kazanan: ${wName}`;
        statusVariant = 'my-turn';
      } else if (masa.durum !== 'DevamEdiyor') {
        const bitis = masa.durum && masa.durum.Bitti;
        statusText = `${bitisSummaryText(bitis, names)} · Yeni el 3 sn içinde…`;
      } else if (turnAway) {
        statusVariant = 'away-wait';
        statusText = spectatorMode
          ? `İzleyici Modu · ${turnName}'in bağlantısı koptu, bekleniyor…`
          : `${turnName}'in bağlantısı koptu, bekleniyor…`;
      } else if (spectatorMode) {
        statusText = `İzleyici Modu · Sıra: ${turnName}`;
      } else if (myTurn) {
        statusVariant = 'my-turn';
        if (canDraw) {
          statusText = gorunum.soldan_geri_birakti
            ? 'Sıra SENDE — Desteden taş çekmelisin'
            : 'Sıra SENDE — Desteden çek veya soldan al';
        } else if (leftPendingId !== null) {
          statusText = 'Sıra SENDE — Soldan alınan taşı dizide kullan (veya Geri Bırak)';
        } else {
          statusText = 'Sıra SENDE — Aç / İşle ve 1 taş at';
        }
      } else {
        statusText = `Sıra: ${turnName} (${masa.tur_asamasi === 'Cekme' ? 'çekiyor' : 'oynuyor'})`;
      }

      if (defter.oyun_bitti) {
        const winnerSeat = gameOverInfo ? gameOverInfo.kazanan : defter.siralama[0];
        const winnerName =
          (gameOverInfo && gameOverInfo.kazanan_adi) ||
          (names && names[winnerSeat]) ||
          `Oyuncu ${winnerSeat + 1}`;
        const order = defter.siralama || [0, 1, 2, 3];
        const ranks = order.map((s, idx) => ({
          place: idx + 1,
          name: (names && names[s]) || `O${s + 1}`,
          total: defter.toplamlar[s] ?? 0,
          isWinner: idx === 0,
        }));
        gameOver = {
          winnerName,
          ranks,
          canRestart: Boolean(!spectatorMode && mySeat === 0 && lobbySeats.every(Boolean)),
        };
      }
    }

    // Taslak açma özeti ve seçili taş önizlemesi
    const draftEval = playerMode && !myOpened ? evaluateDraftOpening() : null;
    const draftSummaries =
      playerMode && !myOpened && masa
        ? draftGroups.map((g, gi) => {
            const taslar = g.map((id) => tilesById.get(id)?.tas).filter(Boolean);
            const ev = evalDizi(taslar, masa.okey);
            const label =
              ev && ev.tur === 'Cift'
                ? `G${gi + 1}: Çift`
                : `G${gi + 1}: ${ev ? ev.deger : '?'}`;
            return { index: gi, label };
          })
        : [];

    let selectedPreview = null;
    if (playerMode && !myOpened && draftGroups.length === 0 && selectedIds.size >= 2 && masa) {
      const selTaslar = Array.from(selectedIds)
        .map((id) => tilesById.get(id)?.tas)
        .filter(Boolean);
      const selEv = evalDizi(selTaslar, masa.okey);
      if (selEv) {
        selectedPreview =
          selEv.tur === 'Cift' ? 'Seçili: Çift' : `Seçili: ${selEv.tur} (${selEv.deger})`;
      }
    }

    return {
      version: vmVersion,
      handKey: active ? activeHandKey : '',
      phase,
      hasActiveGame: active,
      mySeat,
      perspectiveSeat,
      leftSeat,
      rightSeat,
      seats,
      myRack: rackSlots.slice(),
      tilesById,
      okey: masa ? masa.okey : null,
      gosterge: masa ? masa.gosterge : null,
      desteSayisi: masa ? (masa.deste_sayisi ?? 0) : 0,
      meldler,
      selectedIds: new Set(selectedIds),
      draftGroups: draftGroups.map((g) => g.slice()),
      draftEval,
      draftSummaries,
      selectedPreview,
      canDraw,
      canPlay,
      canTakeLeft,
      canReturnLeft,
      canMeld,
      myOpened,
      myOpenType,
      leftPendingId,
      statusText,
      statusVariant,
      roundText,
      okeyText,
      gameOver,
      scorebookCollapsed,
      hasScorebook: Boolean(defter && (mySeat !== null || spectatorMode)),
    };
  }

  function buildViewModel() {
    if (cachedVmVersion !== vmVersion || !cachedVm) {
      cachedVm = computeViewModel();
      cachedVmVersion = vmVersion;
    }
    return cachedVm;
  }

  // --- Kullanıcı Niyeti İşleyici (3D Masa + İnce HUD) ---
  function handleIntent(intent) {
    if (!intent || !intent.type) return;

    switch (intent.type) {
      case 'clickTile': {
        if (!isPlayerMode()) return;
        const tasId = intent.tasId;
        const handMap = getHandMap();
        const ft = handMap.get(tasId);
        if (!ft) return;

        const draftIdx = findDraftGroupOf(tasId);
        if (draftIdx >= 0) {
          showToast(`Bu taş G${draftIdx + 1} taslağında; çıkarmak için × simgesine tıkla.`);
          return;
        }

        const now = performance.now();
        if (lastClickedTileId === tasId && now - lastClickTime < 350) {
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
        return;
      }

      case 'moveRackTile': {
        if (!isPlayerMode()) return;
        const { tasId, toSlot } = intent;
        if (
          tasId === null ||
          tasId === undefined ||
          !Number.isInteger(toSlot) ||
          toSlot < 0 ||
          toSlot >= RACK_SIZE
        ) {
          return;
        }
        const fromSlot = rackSlots.indexOf(tasId);
        if (fromSlot === -1 || fromSlot === toSlot) {
          return;
        }
        const tmp = rackSlots[toSlot];
        rackSlots[toSlot] = rackSlots[fromSlot];
        rackSlots[fromSlot] = tmp;
        render();
        return;
      }

      case 'discardTile': {
        if (!isPlayerMode()) return;
        const ft = getHandMap().get(intent.tasId);
        if (ft) attemptDiscard(ft);
        return;
      }

      case 'meldToTable': {
        if (!isPlayerMode()) return;
        const masaDizi = intent.masaDizi;
        if (!Number.isInteger(masaDizi)) return;
        if (intent.tasId !== undefined && intent.tasId !== null) {
          attemptMeldToTable(masaDizi, intent.tasId);
        } else if (selectedIds.size > 0) {
          const firstId = Array.from(selectedIds)[0];
          attemptMeldToTable(masaDizi, firstId);
        }
        return;
      }

      case 'drawDeck': {
        if (!canDrawNow()) return;
        // Sürükle-bırakta hedef yuva hatırlanır; tıklamada (toSlot yok) eski davranış
        setDrawTarget(intent.toSlot, null);
        sendHamle('DestedenCek');
        return;
      }

      case 'takeLeft': {
        if (!canDrawNow() || gorunum.soldan_geri_birakti) return;
        const leftSeat = (gorunum.oyuncu + 3) % 4;
        const leftTop = gorunum.masa.son_atiklar[leftSeat];
        if (!leftTop) return;
        setDrawTarget(intent.toSlot, leftTop.id);
        sendHamle('SoldanAl');
        return;
      }

      case 'returnLeft': {
        if (!isPlayerMode() || !gorunum.soldan_geri_birakabilir) return;
        openConfirmModal(
          'Taşı Geri Bırak (+101 Ceza)',
          'Soldan aldığın taşı kullanamadığın için geri bırakırsan +101 ceza alırsın ve desteden çekmen gerekir. Emin misin?',
          'Geri Bırak (+101)',
          () => sendHamle('SoldanGeriBirak')
        );
        return;
      }

      case 'sortSeri': {
        if (!isPlayerMode()) return;
        rackSlots = sortRackAsSeri(gorunum.el, gorunum.masa.okey);
        render();
        return;
      }

      case 'sortCift': {
        if (!isPlayerMode()) return;
        rackSlots = sortRackAsCift(gorunum.el, gorunum.masa.okey);
        render();
        return;
      }

      case 'clearSelection': {
        clearSelection();
        return;
      }

      case 'createDraftGroup': {
        handleCreateDraftGroup();
        return;
      }

      case 'removeDraftGroup': {
        if (Number.isInteger(intent.index) && intent.index >= 0 && intent.index < draftGroups.length) {
          draftGroups.splice(intent.index, 1);
          render();
        }
        return;
      }

      case 'openMelds': {
        handleOpenMelds();
        return;
      }

      case 'newMeld': {
        handleNewMeld();
        return;
      }

      case 'toggleScorebook': {
        scorebookCollapsed = !scorebookCollapsed;
        render();
        return;
      }

      case 'stand': {
        requestStand();
        return;
      }

      case 'stopSpectating': {
        setSpectating(false);
        return;
      }

      case 'restartGame': {
        if (mySeat === 0 && lobbySeats.every(Boolean)) {
          send({ t: 'okey_start' });
        }
        return;
      }

      default:
        return;
    }
  }

  function hasSelection() {
    return selectedIds.size > 0;
  }

  function clearSelection() {
    if (selectedIds.size === 0) return false;
    selectedIds.clear();
    render();
    return true;
  }

  function render() {
    vmVersion += 1;
    renderScorebook();
    const vm = buildViewModel();
    hud.update(vm);

    if (vm.phase === 'lobby') {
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
        activeHandKey = '';
      }
    }

    render();
  }

  function handleOkeyDurum(msg) {
    if (!msg || !msg.gorunum || !msg.defter) return;
    role = msg.rol || (Array.isArray(msg.gorunum.el) ? 'oyuncu' : 'izleyici');
    gorunum = msg.gorunum;
    defter = msg.defter;
    if (!defter.oyun_bitti) {
      gameOverInfo = null;
    }

    const masa = gorunum.masa;
    if (masa) {
      const gId = Array.isArray(masa.gosterge) ? masa.gosterge[0] : -1;
      const statusFlag = masa.durum === 'DevamEdiyor' ? 'A' : 'B';
      const gecmisLen = Array.isArray(defter.el_gecmisi) ? defter.el_gecmisi.length : 0;
      const aktifEl = defter.aktif_el_no ?? 0;
      const tamamlananEl = defter.tamamlanan_el ?? 0;

      if (masa.durum === 'DevamEdiyor') {
        activeHandKey = `${aktifEl}:${tamamlananEl}:${gecmisLen}:${gId}`;
      } else if (!activeHandKey) {
        activeHandKey = `B:${aktifEl}:${tamamlananEl}:${gecmisLen}:${gId}`;
      }

      if (role === 'oyuncu' && Array.isArray(gorunum.el)) {
        const handKey = `${aktifEl}:${tamamlananEl}:${gecmisLen}:${statusFlag}:${gId}`;
        syncRackWithHand(gorunum.el, handKey);
      }
    }

    render();
  }

  function handleOkeyHata(msg) {
    clearPendingMeldTimers();
    pendingDrawTarget = null;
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
    buildViewModel,
    handleIntent,
    hasSelection,
    clearSelection,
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
