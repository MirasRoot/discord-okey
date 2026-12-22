// 101 Okey durum denetleyicisi (controller): kural yardımcıları, ıstaka/taslak yönetimi,
// lobi, el yazısı puan defteri ve 3D masa / ince HUD için viewModel + niyet işleyici.
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent ile yazılır.

import { OKEY_TABLES } from './constants.js';
import { diffPenalties, formatPenaltyNotice } from './okey-bildirim.js';
import {
  bitisSummaryText,
  bitisTypeLabel,
  brokenGameMessage,
  createClockAnchor,
  extractRackBlocks,
  formatPlayerName,
  penaltyLabel,
  teamOfSeat,
} from './okey-flow.js';
import { createOkeyHUD } from './okey-hud.js';
import { playOkeySound } from './okey-sound.js';
import { attachTeamScorebookDrag } from './scorebook-drag.js';

// Istaka boyutu tek kaynaktan (2x15 = 30 yuva; en fazla 22 taş + düzenleme boşlukları)
import { RACK_COLS, RACK_SIZE } from './okey-tiles.js';
const MAX_MULTI_MELD = 10;
const MELD_SEND_INTERVAL_MS = 80;
const RACK_LAYOUT_DEBOUNCE_MS = 150;

const RENK_ORDER = { Sari: 0, Mavi: 1, Siyah: 2, Kirmizi: 3 };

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

/**
 * Istakada boşlukla (ve satır sonuyla) ayrılan her geçerli seri/per bloğunu ve toplam değerini hesaplar.
 * El tutma / işlenebilirlik veya 101 eşik uyarısı içermez; yalnız geçerli blok değerleri ve toplam döner.
 */
export function evaluateRackBlocks(rackSlots, tilesById, okey, cols = RACK_COLS) {
  if (!Array.isArray(rackSlots) || rackSlots.length === 0 || !tilesById) {
    return { blocks: [], total: 0 };
  }
  const rowWidth = Number.isInteger(cols) && cols > 0 ? cols : RACK_COLS;
  const getTile =
    tilesById instanceof Map ? (id) => tilesById.get(id) : (id) => tilesById[id];
  const totalRows = Math.ceil(rackSlots.length / rowWidth);
  const blocks = [];
  let total = 0;

  for (let row = 0; row < totalRows; row++) {
    const rowStart = row * rowWidth;
    const rowEnd = Math.min(rackSlots.length, rowStart + rowWidth);
    let col = 0;

    while (rowStart + col < rowEnd) {
      const id = rackSlots[rowStart + col];
      if (id === null || id === undefined) {
        col += 1;
        continue;
      }

      const startCol = col;
      const tasList = [];
      let allKnown = true;
      while (rowStart + col < rowEnd) {
        const curId = rackSlots[rowStart + col];
        if (curId === null || curId === undefined) break;
        const ft = getTile(curId);
        if (!ft || !ft.tas) allKnown = false;
        else tasList.push(ft.tas);
        col += 1;
      }
      const endCol = col - 1;

      if (allKnown && tasList.length >= 3) {
        const seri = evalSeri(tasList, okey);
        const per = evalPer(tasList, okey);
        let best = null;
        if (seri && per) best = per.deger > seri.deger ? per : seri;
        else best = seri || per;

        if (best) {
          blocks.push({
            row,
            startCol,
            endCol,
            midCol: (startCol + endCol) / 2,
            count: tasList.length,
            tur: best.tur,
            deger: best.deger,
          });
          total += best.deger;
        }
      }
    }
  }

  return { blocks, total };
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

// Bölünmez grupları (seri/per/çift) bir yerleşim stratejisiyle sıralara koyar.
// sequential: sıra indeksi yalnız ileri gider (grup sırası korunur); değilse ilk sığan sıra.
// allowNoGap: boşluklu sığmayan grup, boşluksuz (yan bloğa yapışık) konabilir.
// Dönüş: her sıra için { segs: [{ ids, gap }], used } ya da sığmazsa null. Grup asla iki sıraya bölünmez.
function packAtomicGroups(atomics, rowCount, sequential, allowNoGap, tailSet) {
  const rows = [];
  for (let r = 0; r < rowCount; r++) rows.push({ segs: [], used: 0 });
  let minRow = 0;
  for (let gi = 0; gi < atomics.length; gi++) {
    const g = atomics[gi];
    let placed = false;
    for (let pass = 0; pass < (allowNoGap ? 2 : 1) && !placed; pass++) {
      for (let r = sequential ? minRow : 0; r < rowCount; r++) {
        const row = rows[r];
        const gap = row.used > 0 && pass === 0 ? 1 : 0;
        if (row.used + gap + g.length > RACK_COLS) continue;
        row.segs.push({ ids: g, gap, rank: tailSet && tailSet.has(g) ? 2 : 0 });
        row.used += gap + g.length;
        if (sequential) minRow = r;
        placed = true;
        break;
      }
    }
    if (!placed) return null;
  }
  return rows;
}

// Gevşek taşları (hiçbir gruba girmeyen) sıraların kalan yerine dağıtır; gerekirse sıralar
// arasında bölünür. Önce her sırada gruplardan 1 boşlukla ayırmayı dener; sığmazsa
// (allowNoGap) en az sayıda sırada boşluğu kaldırır ve o sıraya yalnız artanı koyar,
// böylece en az blok bozulur. Sığmazsa false.
function fillLooseTiles(rows, loose, allowNoGap) {
  if (loose.length === 0) return true;
  const masks = [];
  for (let m = 0; m < 1 << rows.length; m++) masks.push(m); // bit r = 1 → r. sırada boşluk yok
  const bitCount = (m) => m.toString(2).replace(/0/g, '').length;
  masks.sort((a, b) => bitCount(a) - bitCount(b) || a - b);
  for (const mask of masks) {
    if (mask !== 0 && !allowNoGap) break;
    const caps = rows.map((row, r) => {
      const gap = row.used > 0 && !(mask & (1 << r)) ? 1 : 0;
      return { gap, cap: Math.max(0, RACK_COLS - row.used - gap) };
    });
    const total = caps.reduce((acc, c) => acc + c.cap, 0);
    if (total < loose.length) continue;
    // Boşluklu sıralar önce dolar; boşluksuz sıra yalnız artanı alır
    const order = rows
      .map((_, r) => r)
      .sort((a, b) => (caps[a].gap === 0 && rows[a].used > 0) - (caps[b].gap === 0 && rows[b].used > 0) || a - b);
    const takes = new Array(rows.length).fill(0);
    // Tek sıraya sığıyorsa bölme: gevşek taşlar tek blok halinde, en sondaki uygun sırada
    // Sona kalacak blok (okey) hangi sıradaysa gevşek taşlar onun önünde dursun
    let whole = rows.findIndex((row) => row.segs.some((sg) => sg.rank === 2));
    if (whole >= 0 && caps[whole].cap < loose.length) whole = -1;
    for (let r = rows.length - 1; whole < 0 && r >= 0; r--) {
      if (caps[r].cap >= loose.length) {
        whole = r;
        break;
      }
    }
    if (whole >= 0) {
      takes[whole] = loose.length;
    } else {
      let left = loose.length;
      for (const r of order) {
        takes[r] = Math.min(caps[r].cap, left);
        left -= takes[r];
      }
    }
    let idx = 0;
    for (let r = 0; r < rows.length; r++) {
      if (takes[r] <= 0) continue;
      rows[r].segs.push({ ids: loose.slice(idx, idx + takes[r]), gap: caps[r].gap, rank: 1 });
      rows[r].used += caps[r].gap + takes[r];
      idx += takes[r];
    }
    return true;
  }
  return false;
}

/**
 * Grupları 2xRACK_COLS yuvaya yerleştirir.
 * - `atomics`: bölünmez bloklar (seri, per, çift, tek kalan okey). Asla iki sıraya bölünmez;
 *   aralarına 1 boşluk konur ki ıstakada ayrı blok sayılsınlar.
 * - `loose`: hiçbir gruba girmeyen taşlar; sıralar arasında bölünebilir, gruplardan boşlukla ayrılır.
 * Strateji sırası: grup sırasını koruyan yerleşim → ilk sığan sıra → büyükten küçüğe →
 * (sığmıyorsa) en az yapışıklıkla boşluksuz → son çare ardışık doldurma. Hiçbir taş kaybolmaz.
 */
function placeGroupsIntoRack(atomicsIn, looseIn = [], tailIn = []) {
  const slots = new Array(RACK_SIZE).fill(null);
  const tails = tailIn.filter((g) => g.length > 0);
  const tailSet = new Set(tails);
  const atomics = atomicsIn.filter((g) => g.length > 0).concat(tails);
  const loose = looseIn.slice();
  const rowCount = Math.floor(RACK_SIZE / RACK_COLS);
  const flatCount = atomics.reduce((acc, g) => acc + g.length, 0) + loose.length;
  if (flatCount === 0) return slots;

  const bySizeDesc = atomics
    .map((g, i) => ({ g, i }))
    .sort((a, b) => b.g.length - a.g.length || a.i - b.i)
    .map((x) => x.g);
  const strategies = [
    [atomics, true, false],
    [atomics, false, false],
    [bySizeDesc, false, false],
    [atomics, false, true],
    [bySizeDesc, false, true],
  ];

  for (let si = 0; si < strategies.length; si++) {
    const [order, sequential, allowNoGap] = strategies[si];
    const rows = packAtomicGroups(order, rowCount, sequential, allowNoGap, tailSet);
    if (!rows) continue;
    if (!fillLooseTiles(rows, loose, allowNoGap)) continue;
    for (let r = 0; r < rowCount; r++) {
      let cursor = r * RACK_COLS;
      // Görsel sıra: gruplar → gevşek taşlar → sona kalacak bloklar (ör. katkısız okey).
      // Her segment kendi boşluğunu taşır; yer değişince yalnız ilk segmentin boşluğu takas edilir.
      const orig = rows[r].segs;
      const segs = orig.slice().sort((a, b) => a.rank - b.rank);
      const gapOf = new Map(orig.map((sg) => [sg, sg.gap]));
      if (segs.length > 0 && segs[0] !== orig[0]) {
        gapOf.set(orig[0], gapOf.get(segs[0]));
        gapOf.set(segs[0], 0);
      }
      for (let si = 0; si < segs.length; si++) {
        const seg = segs[si];
        cursor += gapOf.get(seg);
        for (let i = 0; i < seg.ids.length; i++) slots[cursor++] = seg.ids[i];
      }
    }
    return slots;
  }

  // Sıkışık el (ör. 11 çift): grupları boşluksuz sıralara dağıt, kalan yuvaları soldan
  // başlayarak bloklar arasına boşluk olarak koy. Grup yine iki sıraya bölünmez.
  const compact = [];
  const tileCount = [];
  for (let r = 0; r < rowCount; r++) {
    compact.push([]);
    tileCount.push(0);
  }
  let compactOk = true;
  for (const g of atomics) {
    // En boş sıraya koy: sıralar dengelenir, her sırada boşluğa daha çok yer kalır
    let r = -1;
    for (let k = 0; k < rowCount; k++) {
      if (tileCount[k] + g.length > RACK_COLS) continue;
      if (r < 0 || tileCount[k] < tileCount[r]) r = k;
    }
    if (r < 0) {
      compactOk = false;
      break;
    }
    compact[r].push(g);
    tileCount[r] += g.length;
  }
  if (compactOk) {
    let li = 0;
    for (let r = 0; r < rowCount && li < loose.length; r++) {
      const take = Math.min(RACK_COLS - tileCount[r], loose.length - li);
      if (take > 0) {
        compact[r].push(loose.slice(li, li + take));
        tileCount[r] += take;
        li += take;
      }
    }
    if (li >= loose.length) {
      for (let r = 0; r < rowCount; r++) {
        let free = RACK_COLS - tileCount[r];
        let cursor = r * RACK_COLS;
        compact[r].forEach((seg, si) => {
          if (si > 0 && free > 0) {
            cursor += 1;
            free -= 1;
          }
          for (let i = 0; i < seg.length; i++) slots[cursor++] = seg[i];
        });
      }
      return slots;
    }
  }

  // Son çare (2x15'e 22 taşta pratikte ulaşılmaz): ardışık doldur, taş kaybetme
  let idx = 0;
  for (const g of atomics.concat([loose])) {
    for (let i = 0; i < g.length && idx < RACK_SIZE; i++) slots[idx++] = g[i];
  }
  return slots;
}

function orderSeriGroup(items, jokerFts) {
  const n = items.length + jokerFts.length;
  let minS = 13;
  const byNum = new Map();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    byNum.set(it.sayi, it.ft.id);
    if (it.sayi < minS) minS = it.sayi;
  }
  const maxBas = Math.min(minS, 14 - n);
  const ids = [];
  let ji = 0;
  for (let s = maxBas; s < maxBas + n; s++) {
    if (byNum.has(s)) {
      ids.push(byNum.get(s));
    } else if (ji < jokerFts.length) {
      ids.push(jokerFts[ji++].id);
    }
  }
  while (ji < jokerFts.length) ids.push(jokerFts[ji++].id);
  return ids;
}

function findBestJokerSeriMove(seriGroups, pool, used, availJokers, okey, exactK) {
  if (exactK <= 0 || availJokers.length < exactK) return null;
  const colors = ['Sari', 'Mavi', 'Siyah', 'Kirmizi'];
  const chosenJokers = availJokers.slice(0, exactK);
  let best = null;

  for (let ci = 0; ci < colors.length; ci++) {
    const renk = colors[ci];
    const freeByNum = new Map();
    for (let i = 0; i < pool.length; i++) {
      const item = pool[i];
      if (used.has(item.ft.id) || item.renk !== renk) continue;
      if (!freeByNum.has(item.sayi)) freeByNum.set(item.sayi, item);
    }

    // A) Kullanılmamış taşlar + exactK okey ile yeni seri oluşturma
    for (let start = 1; start <= 11; start++) {
      for (let end = start + 2; end <= 13; end++) {
        const len = end - start + 1;
        const reals = [];
        for (let s = start; s <= end; s++) {
          if (freeByNum.has(s)) reals.push(freeByNum.get(s));
        }
        const need = len - reals.length;
        if (reals.length === 0 || need !== exactK) continue;

        const tasList = reals
          .map((it) => it.ft.tas)
          .concat(chosenJokers.map((ft) => ft.tas));
        const ev = evalSeri(tasList, okey);
        if (!ev) continue;
        const gain = ev.deger;
        if (!best || gain > best.gain || (gain === best.gain && ev.deger > best.deger)) {
          best = {
            kind: 'new',
            renk,
            items: reals,
            jokers: chosenJokers,
            deger: ev.deger,
            gain,
          };
        }
      }
    }

    // B) Mevcut aynı renkli bir seriyi exactK okey (ve varsa köprü taşları) ile uzatma
    for (let gi = 0; gi < seriGroups.length; gi++) {
      const g = seriGroups[gi];
      if (g.renk !== renk) continue;
      const gByNum = new Map();
      let gMinS = 13;
      let gMaxS = 1;
      for (let i = 0; i < g.items.length; i++) {
        const it = g.items[i];
        gByNum.set(it.sayi, it);
        if (it.sayi < gMinS) gMinS = it.sayi;
        if (it.sayi > gMaxS) gMaxS = it.sayi;
      }

      for (let start = 1; start <= gMinS; start++) {
        const minEnd = Math.max(gMaxS, start + 2);
        for (let end = minEnd; end <= 13; end++) {
          const len = end - start + 1;
          if (len > 13) continue;
          const extraItems = [];
          let missing = 0;
          for (let s = start; s <= end; s++) {
            if (gByNum.has(s)) continue;
            if (freeByNum.has(s)) extraItems.push(freeByNum.get(s));
            else missing += 1;
          }
          const need = missing - g.jokers.length;
          if (need !== exactK) continue;

          const allItems = g.items.concat(extraItems);
          const allJokers = g.jokers.concat(chosenJokers);
          const tasList = allItems
            .map((it) => it.ft.tas)
            .concat(allJokers.map((ft) => ft.tas));
          const ev = evalSeri(tasList, okey);
          if (!ev) continue;
          const gain = ev.deger - g.deger;
          if (gain <= 0) continue;
          if (!best || gain > best.gain || (gain === best.gain && ev.deger > best.deger)) {
            best = {
              kind: 'extend',
              groupIdx: gi,
              extraItems,
              allItems,
              allJokers,
              deger: ev.deger,
              gain,
            };
          }
        }
      }
    }
  }

  return best;
}

function applyJokerSeriMove(seriGroups, used, move) {
  if (move.kind === 'new') {
    for (let i = 0; i < move.items.length; i++) {
      used.add(move.items[i].ft.id);
    }
    seriGroups.push({
      renk: move.renk,
      items: move.items.slice(),
      jokers: move.jokers.slice(),
      deger: move.deger,
    });
  } else {
    for (let i = 0; i < move.extraItems.length; i++) {
      used.add(move.extraItems[i].ft.id);
    }
    const target = seriGroups[move.groupIdx];
    seriGroups[move.groupIdx] = {
      renk: target.renk,
      items: move.allItems.slice(),
      jokers: move.allJokers.slice(),
      deger: move.deger,
    };
  }
}

const SERI_COLORS = ['Sari', 'Mavi', 'Siyah', 'Kirmizi'];
const OPT_NODE_LIMIT = 100000;

/**
 * Seri/per bölüşümünü toplam değeri en yüksek olacak şekilde tam aramayla seçer
 * (açgözlü "önce en uzun seri" yerine: ör. K11-12-13 + iki 13 → 13'lü per 39 > seri 36).
 * Okeyler de aramaya katılır (seri boşluğu/ucu ya da per eksiği). Eşitlikte daha çok taş
 * kullanan, o da eşitse daha az (uzun) dizili bölüşüm seçilir. Arama bütçesi aşılırsa null döner (çağıran açgözlü yola düşer).
 * Dönüş: { melds: [{ tur, keys: [renkIdx*13+sayi-1], jokers }], jokersLeft } | null
 */
function optimalSeriPerMelds(counts, jokerCount) {
  const memo = new Map();
  let nodes = 0;
  const realTas = (k) => ({ Normal: { renk: SERI_COLORS[Math.floor(k / 13)], sayi: (k % 13) + 1 } });
  // Öncelik: elin toplam değeri → dizide kullanılan taş sayısı → daha az (uzun) dizi
  const better = (a, b) =>
    !b ||
    a.value > b.value ||
    (a.value === b.value && (a.tiles > b.tiles || (a.tiles === b.tiles && a.count < b.count)));

  function solve(j) {
    let first = -1;
    for (let k = 0; k < 52; k++) {
      if (counts[k] > 0) {
        first = k;
        break;
      }
    }
    if (first < 0) return { value: 0, tiles: 0, count: 0, melds: [], jokersLeft: j };
    const key = counts.join('') + '|' + j;
    if (memo.has(key)) return memo.get(key);
    if (++nodes > OPT_NODE_LIMIT) throw new Error('budget');

    // a) En küçük taş hiçbir dizide yer almaz
    counts[first] -= 1;
    let best = solve(j);
    counts[first] += 1;

    const tryMeld = (tur, keys, useJ, tasList) => {
      const ev = tur === 'Seri' ? evalSeri(tasList, null) : evalPer(tasList, null);
      if (!ev) return;
      for (const k of keys) counts[k] -= 1;
      const sub = solve(j - useJ);
      for (const k of keys) counts[k] += 1;
      const cand = {
        value: sub.value + ev.deger,
        tiles: sub.tiles + keys.length + useJ,
        count: sub.count + 1,
        melds: null,
        jokersLeft: sub.jokersLeft,
        _sub: sub,
        _meld: { tur, keys, jokers: useJ },
      };
      if (better(cand, best)) best = cand;
    };
    const jokerTas = (n) => new Array(n).fill(null);

    // b) En küçük taş = serinin en küçük gerçek taşı (aynı renk, ardışık; boşluk okeyle)
    const c = Math.floor(first / 13);
    const s0 = first % 13;
    const runKeys = [first];
    let gaps = 0;
    for (let s = s0 + 1; s <= 12; s++) {
      const k = c * 13 + s;
      if (counts[k] > 0) {
        runKeys.push(k);
      } else {
        gaps += 1;
        if (gaps > j) break;
        continue; // boşluk: okey dolduracak (bu uçta biten seri boşlukla bitmez)
      }
      for (let ext = 0; gaps + ext <= j; ext++) {
        const n = runKeys.length + gaps + ext;
        if (n < 3 || n > 13) continue;
        const list = runKeys.map(realTas).concat(jokerTas(gaps + ext));
        tryMeld('Seri', runKeys.slice(), gaps + ext, list);
      }
    }
    // Tek gerçek taşlı seri (yalnız okeylerle): 1 taş + 2 okey
    if (j >= 2) tryMeld('Seri', [first], 2, [realTas(first), null, null]);

    // c) En küçük taş = per'in bir taşı (aynı sayı, farklı renkler; eksik okeyle)
    const others = [];
    for (let oc = c + 1; oc < 4; oc++) if (counts[oc * 13 + s0] > 0) others.push(oc * 13 + s0);
    for (let mask = 0; mask < 1 << others.length; mask++) {
      const keys = [first];
      for (let b = 0; b < others.length; b++) if (mask & (1 << b)) keys.push(others[b]);
      for (let useJ = 0; useJ <= j && keys.length + useJ <= 4; useJ++) {
        if (keys.length + useJ < 3) continue;
        tryMeld('Per', keys, useJ, keys.map(realTas).concat(jokerTas(useJ)));
      }
    }

    memo.set(key, best);
    return best;
  }

  let root;
  try {
    root = solve(jokerCount);
  } catch (e) {
    // Yalnız düğüm bütçesi aşımı açgözlü yola düşer; başka hata görünür kalsın
    if (e?.message !== 'budget') throw e;
    return null;
  }
  const all = [];
  (function walk(n) {
    if (!n) return;
    if (n._meld) all.push(n._meld);
    walk(n._sub);
  })(root);
  return { melds: all, jokersLeft: root.jokersLeft };
}

// Tam aramanın seçtiği dizileri ıstaka yuvalarına çevirir; arama bütçeyi aşarsa null.
function sortRackAsSeriOptimal(pool, jokers) {
  const counts = new Array(52).fill(0);
  const byKey = new Map();
  for (const item of pool) {
    const ci = SERI_COLORS.indexOf(item.renk);
    if (ci < 0 || item.sayi < 1 || item.sayi > 13) return null;
    const k = ci * 13 + item.sayi - 1;
    counts[k] += 1;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(item);
  }
  for (const list of byKey.values()) list.sort((a, b) => a.ft.id - b.ft.id);
  const res = optimalSeriPerMelds(counts, jokers.length);
  if (!res) return null;

  let ji = 0;
  const seri = [];
  const per = [];
  for (const m of res.melds) {
    const items = m.keys.map((k) => byKey.get(k).shift());
    const js = jokers.slice(ji, ji + m.jokers);
    ji += m.jokers;
    if (m.tur === 'Seri') {
      seri.push({ ci: Math.floor(m.keys[0] / 13), min: items[0].sayi, ids: orderSeriGroup(items, js) });
    } else {
      // Per: renk sırasıyla, okey(ler) sonda
      items.sort((a, b) => (RENK_ORDER[a.renk] ?? 9) - (RENK_ORDER[b.renk] ?? 9));
      per.push({ sayi: items[0].sayi, ids: items.map((it) => it.ft.id).concat(js.map((ft) => ft.id)) });
    }
  }
  seri.sort((a, b) => a.ci - b.ci || a.min - b.min);
  per.sort((a, b) => b.sayi - a.sayi);
  const groups = seri.map((g) => g.ids).concat(per.map((g) => g.ids));

  const leftovers = [];
  for (const list of byKey.values()) for (const it of list) leftovers.push(it);
  leftovers.sort((a, b) => {
    const c = (RENK_ORDER[a.renk] ?? 9) - (RENK_ORDER[b.renk] ?? 9);
    if (c !== 0) return c;
    if (a.sayi !== b.sayi) return a.sayi - b.sayi;
    return a.ft.id - b.ft.id;
  });
  const restJokers = jokers.slice(ji);
  const tail = restJokers.length > 0 ? [restJokers.map((ft) => ft.id)] : [];
  return placeGroupsIntoRack(groups, leftovers.map((it) => it.ft.id), tail);
}

export function sortRackAsSeri(handTiles, okey) {
  const jokers = [];
  const pool = [];
  for (let i = 0; i < handTiles.length; i++) {
    const ft = handTiles[i];
    const eff = effectiveValue(ft.tas, okey);
    if (eff === null) jokers.push(ft);
    else pool.push({ ft, renk: eff.renk, sayi: eff.sayi });
  }

  const optimal = sortRackAsSeriOptimal(pool, jokers);
  if (optimal) return optimal;

  const used = new Set();
  const seriGroups = [];

  // 1a) Aynı renk ardışık >=3 doğal serileri çıkar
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
        if (!byNum.has(item.sayi)) byNum.set(item.sayi, item);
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
        bestRun.forEach((it) => used.add(it.ft.id));
        const ev = evalSeri(
          bestRun.map((it) => it.ft.tas),
          okey
        );
        seriGroups.push({
          renk,
          items: bestRun,
          jokers: [],
          deger: ev ? ev.deger : 0,
        });
        found = true;
      }
    }
  }

  // 1b) Eldeki okey(ler)i toplam seri değerini en çok artıracak şekilde serilere kat
  let availJokers = jokers.slice();
  while (availJokers.length > 0) {
    const move1 = findBestJokerSeriMove(seriGroups, pool, used, availJokers, okey, 1);
    if (availJokers.length >= 2) {
      let onePlusOneGain = move1 ? move1.gain : 0;
      if (move1) {
        const simGroups = seriGroups.map((g) => ({
          renk: g.renk,
          items: g.items.slice(),
          jokers: g.jokers.slice(),
          deger: g.deger,
        }));
        const simUsed = new Set(used);
        applyJokerSeriMove(simGroups, simUsed, move1);
        const move1b = findBestJokerSeriMove(
          simGroups,
          pool,
          simUsed,
          availJokers.slice(1),
          okey,
          1
        );
        if (move1b) onePlusOneGain += move1b.gain;
      }
      const move2 = findBestJokerSeriMove(seriGroups, pool, used, availJokers, okey, 2);
      const twoGain = move2 ? move2.gain : 0;
      if (twoGain > onePlusOneGain && twoGain > 0) {
        applyJokerSeriMove(seriGroups, used, move2);
        availJokers = availJokers.slice(2);
        continue;
      }
    }
    if (move1 && move1.gain > 0) {
      applyJokerSeriMove(seriGroups, used, move1);
      availJokers = availJokers.slice(1);
    } else {
      break;
    }
  }

  const groups = seriGroups.map((g) => orderSeriGroup(g.items, g.jokers));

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

  // 3) Kalanları renk + sayı sırasıyla diz; hiçbir seriye katılmayan okey(ler) dışarıda kalır
  const leftovers = pool
    .filter((item) => !used.has(item.ft.id))
    .sort((a, b) => {
      const c = (RENK_ORDER[a.renk] ?? 9) - (RENK_ORDER[b.renk] ?? 9);
      if (c !== 0) return c;
      if (a.sayi !== b.sayi) return a.sayi - b.sayi;
      return a.ft.id - b.ft.id;
    })
    .map((item) => item.ft.id);

  // Hiçbir seriye katılmayan okey(ler) kendi bloğunda (gevşek taşlarla yan yana gelip
  // istemeden geçerli bir blok oluşturmasın)
  const tail = availJokers.length > 0 ? [availJokers.map((ft) => ft.id)] : [];

  return placeGroupsIntoRack(groups, leftovers, tail);
}

export function sortRackAsCift(handTiles, okey) {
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
  // İki okey tek başına çift olamaz (kural motoru reddeder): her okey en yüksek
  // değerli tek taşla çift olur; eşleşmeyen okey(ler) tek taşlar arasında kalır.
  const singlesByValue = singles.slice().sort((a, b) => b.sayi - a.sayi);
  const usedSingles = new Set();
  const leftoverJokers = [];
  for (const ft of jokers) {
    const partner = singlesByValue.find((s) => !usedSingles.has(s));
    if (partner) {
      usedSingles.add(partner);
      groups.push([partner.ids[0], ft.id]);
    } else {
      leftoverJokers.push(ft.id);
    }
  }
  const restSingles = singles.filter((s) => !usedSingles.has(s)).map((s) => s.ids[0]);
  // Eşleşmeyen okeyler tekli bloklar: iki okey yan yana 2'li blok (geçersiz çift) olmasın
  for (const id of leftoverJokers) groups.push([id]);

  return placeGroupsIntoRack(groups, restSingles);
}

/**
 * Yancı görünümünde sunucudan gelen `yuvalar` dizilimini izlenen oyuncunun güncel eliyle birleştirir.
 * - Uzunluğu tam `rackSize` (varsayılan 30) olan yeni yuva dizisi döner.
 * - `serverSlots` içindeki taşlardan yalnız `handTiles`'ta bulunan ve henüz yerleştirilmemiş
 *   kimlikler kendi yuva indekslerinde korunur (boşluklar dahil).
 * - `handTiles`'ta olup `serverSlots`'ta yer almayan taşlar (yarış durumu) boş ilk yuvalara eklenir.
 */
export function mergeYanciRackSlots(serverSlots, handTiles, rackSize = RACK_SIZE) {
  const size = Number.isInteger(rackSize) && rackSize > 0 ? rackSize : RACK_SIZE;
  const result = new Array(size).fill(null);

  const handIds = [];
  const handSet = new Set();
  if (Array.isArray(handTiles)) {
    for (let i = 0; i < handTiles.length; i++) {
      const item = handTiles[i];
      const id = item !== null && typeof item === 'object' ? item.id : item;
      if (Number.isInteger(id) && !handSet.has(id)) {
        handSet.add(id);
        handIds.push(id);
      }
    }
  }

  const placed = new Set();
  if (Array.isArray(serverSlots)) {
    const limit = Math.min(serverSlots.length, size);
    for (let i = 0; i < limit; i++) {
      const id = serverSlots[i];
      if (Number.isInteger(id) && handSet.has(id) && !placed.has(id)) {
        result[i] = id;
        placed.add(id);
      }
    }
  }

  // Eksik taşlar (ör. yeni çekilen, dizilim henüz gelmedi) oyuncunun istemcisindeki gibi önce
  // 2. sıranın ilk boş yuvasına, yoksa 1. sıraya konur; dizilim gelince yancıda sıçrama olmaz.
  const secondRow = size > RACK_COLS ? RACK_COLS : 0;
  const findEmpty = () => {
    for (let k = 0; k < size; k++) {
      const idx = (secondRow + k) % size;
      if (result[idx] === null) return idx;
    }
    return -1;
  };
  for (let i = 0; i < handIds.length; i++) {
    const id = handIds[i];
    if (placed.has(id)) continue;
    const slot = findEmpty();
    if (slot < 0) break;
    result[slot] = id;
    placed.add(id);
  }

  return result;
}

function createTableState(tableId) {
  return {
    id: tableId,
    lobbySeats: [null, null, null, null],
    yanci: null, // { id, seat, name } | null
    role: null, // 'oyuncu' | 'yanci' | 'izleyici' | null
    watchedSeat: null, // yancı rolünde izlenen koltuk (0..3) | null
    gorunum: null, // OyuncuGorunumu | YanciGorunumPayload | IzleyiciGorunumu | null
    kapaliTaslar: new Set(), // yüzü kapalı (ters çevrilmiş) TasId kümesi
    defter: null, // DefterSnapshot | null
    takimli: false,
    gameOverInfo: null, // okey_bitti mesajı | null
    roundEndInfo: null, // okey_el_sonu mesajı (ara kart) | null
    siraBitisMs: null, // epoch ms | null
    clockAnchor: null, // { serverMs, localMs } | null
    dusmus: [false, false, false, false],
    adminKaldirdi: [false, false, false, false],
    selectedTakimli: false, // Başlatma arayüzünde Takımlı/Takımsız (varsayılan: Takımsız)
    rackSlots: new Array(RACK_SIZE).fill(null), // TasId | null
    rackLayoutTimer: null,
    lastSentRackSig: '',
    lastHandKey: '',
    activeHandKey: '',
    lastPenalties: null, // Ceza[] | null (ilk snapshot öncesi null)
    penaltyHandKey: '',
    pendingDrawTarget: null,
    selectedIds: new Set(),
    pendingCiftMeld: null, // { targetSeat, tileId } | null
    lastClickedTileId: null,
    lastClickTime: 0,
    animatedRowCount: 0,
    vmVersion: 0,
    cachedVm: null,
    cachedVmVersion: -1,
  };
}

export function createOkeyUI({ send, showToast, onStand, showScoreIndicator: initialScoreIndicator = false }) {
  const rootEl = document.getElementById('okey-root');
  const hudEl = document.getElementById('okey-hud');
  const scorebookEl = document.getElementById('okey-scorebook');
  const modalEl = document.getElementById('okey-modal');

  const DRAW_TARGET_TTL_MS = 8000;

  // --- Durum (masa başına bağımsız durumlar) ---
  const tables = OKEY_TABLES.map((t) => createTableState(t.id));
  let myId = null;
  let myTableId = null;
  let mySeat = null;
  let myYanciTableId = null;
  let myYanciSeat = null;
  let spectatingTableId = null;
  let lastTableSyncSig = '';
  let showScoreIndicator = Boolean(initialScoreIndicator);

  // Puan defteri katlama durumu (3D masada varsayılan katlı)
  let scorebookCollapsed = true;
  let lastScorebookSig = '';
  const scorebookDrag = attachTeamScorebookDrag(scorebookEl);

  // İnce DOM HUD
  const hud = createOkeyHUD({
    onIntent: (intent) => handleIntent(intent),
  });

  // Modal durumu ('confirm' | 'broken' | null)
  let modalKind = null;
  let pendingModalConfirm = null;

  // Çoklu işleme zamanlayıcıları
  let pendingMeldTimers = [];

  function getTable(tableId) {
    return Number.isInteger(tableId) && tableId >= 0 && tableId < tables.length
      ? tables[tableId]
      : null;
  }

  function resolveMessageTableId(msg, fallback = 0) {
    const raw = msg && Number.isInteger(msg.masa) ? msg.masa : fallback;
    return raw >= 0 && raw < tables.length ? raw : null;
  }

  function getFocusedTable() {
    if (myTableId !== null) return tables[myTableId] || null;
    if (myYanciTableId !== null) return tables[myYanciTableId] || null;
    if (spectatingTableId !== null) return tables[spectatingTableId] || null;
    return null;
  }

  function clearPendingMeldTimers() {
    for (let i = 0; i < pendingMeldTimers.length; i++) {
      clearTimeout(pendingMeldTimers[i]);
    }
    pendingMeldTimers = [];
  }

  function clearSelectionState(ts) {
    if (!ts) return;
    ts.selectedIds.clear();
    ts.pendingCiftMeld = null;
  }

  function clearRackLayoutSync(ts) {
    if (!ts) return;
    if (ts.rackLayoutTimer !== null) {
      clearTimeout(ts.rackLayoutTimer);
      ts.rackLayoutTimer = null;
    }
    ts.lastSentRackSig = '';
  }

  function buildPlayerRackPayload(ts) {
    if (!isTablePlayerMode(ts) || !ts.gorunum || !ts.gorunum.masa) return null;
    if (ts.gorunum.masa.durum !== 'DevamEdiyor') return null;
    if (ts.defter && ts.defter.oyun_bitti) return null;
    const handMap = getHandMap(ts);
    const seen = new Set();
    const yuvalar = new Array(RACK_SIZE).fill(null);
    for (let i = 0; i < RACK_SIZE; i++) {
      const id = ts.rackSlots[i];
      if (Number.isInteger(id) && handMap.has(id) && !seen.has(id)) {
        yuvalar[i] = id;
        seen.add(id);
      }
    }
    return yuvalar;
  }

  function rackLayoutSig(handKey, yuvalar) {
    return `${handKey}|${yuvalar.map((id) => (id === null ? '' : id)).join(',')}`;
  }

  function scheduleRackLayoutSend(ts) {
    if (!ts) return;
    const preview = buildPlayerRackPayload(ts);
    if (!preview) {
      if (ts.rackLayoutTimer !== null) {
        clearTimeout(ts.rackLayoutTimer);
        ts.rackLayoutTimer = null;
      }
      return;
    }
    const previewSig = rackLayoutSig(ts.activeHandKey, preview);
    if (previewSig === ts.lastSentRackSig) {
      if (ts.rackLayoutTimer !== null) {
        clearTimeout(ts.rackLayoutTimer);
        ts.rackLayoutTimer = null;
      }
      return;
    }
    if (ts.rackLayoutTimer !== null) {
      clearTimeout(ts.rackLayoutTimer);
    }
    ts.rackLayoutTimer = setTimeout(() => {
      ts.rackLayoutTimer = null;
      const yuvalar = buildPlayerRackPayload(ts);
      if (!yuvalar) return;
      const sig = rackLayoutSig(ts.activeHandKey, yuvalar);
      if (sig === ts.lastSentRackSig) return;
      ts.lastSentRackSig = sig;
      send({ t: 'istaka_dizilim', masa: ts.id, yuvalar });
    }, RACK_LAYOUT_DEBOUNCE_MS);
  }

  function clearTableGameState(ts) {
    if (!ts) return;
    if (myTableId === ts.id) {
      clearPendingMeldTimers();
      closeModal('confirm');
    }
    clearRackLayoutSync(ts);
    ts.role = null;
    ts.watchedSeat = null;
    ts.gorunum = null;
    ts.kapaliTaslar = new Set();
    ts.defter = null;
    ts.takimli = false;
    ts.gameOverInfo = null;
    ts.roundEndInfo = null;
    ts.siraBitisMs = null;
    ts.clockAnchor = null;
    ts.dusmus = [false, false, false, false];
    ts.adminKaldirdi = [false, false, false, false];
    ts.rackSlots = new Array(RACK_SIZE).fill(null);
    ts.lastHandKey = '';
    ts.activeHandKey = '';
    ts.lastPenalties = null;
    ts.penaltyHandKey = '';
    ts.pendingDrawTarget = null;
    ts.lastClickedTileId = null;
    ts.lastClickTime = 0;
    ts.animatedRowCount = 0;
    clearSelectionState(ts);
    ts.vmVersion += 1;
  }

  function getHandMap(ts) {
    const map = new Map();
    const hand =
      ts && ts.gorunum
        ? Array.isArray(ts.gorunum.el)
          ? ts.gorunum.el
          : Array.isArray(ts.gorunum.izlenen_el)
            ? ts.gorunum.izlenen_el
            : null
        : null;
    if (hand) {
      for (let i = 0; i < hand.length; i++) {
        map.set(hand[i].id, hand[i]);
      }
    }
    return map;
  }

  // Bekleyen hedefi alır. Yalnız elde yeni bir taş göründüğünde tüketilir (aradaki ilgisiz
  // okey_durum güncellemeleri hedefi düşürmesin); süresi geçmişse yok sayılır.
  function takeDrawTarget(ts, idsInHand) {
    const t = ts.pendingDrawTarget;
    if (!t) return null;
    if (performance.now() - t.at > DRAW_TARGET_TTL_MS) {
      ts.pendingDrawTarget = null;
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
    ts.pendingDrawTarget = null;
    return t;
  }

  // Taşı verilen yuvaya koyar. Yuva doluysa aynı sıradaki taşları en yakın boşluğa doğru
  // birer kaydırarak yer açar (gerçek ıstakada araya sokma gibi); sırada boşluk yoksa
  // en yakın boş yuvaya koyar. Başarıda true döner.
  function insertIntoRackSlot(ts, tasId, slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= RACK_SIZE) return false;
    if (ts.rackSlots[slot] === null) {
      ts.rackSlots[slot] = tasId;
      return true;
    }
    const rowStart = Math.floor(slot / RACK_COLS) * RACK_COLS;
    const rowEnd = rowStart + RACK_COLS - 1;
    let right = -1;
    for (let j = slot + 1; j <= rowEnd; j++) {
      if (ts.rackSlots[j] === null) {
        right = j;
        break;
      }
    }
    let left = -1;
    for (let j = slot - 1; j >= rowStart; j--) {
      if (ts.rackSlots[j] === null) {
        left = j;
        break;
      }
    }
    if (right !== -1 && (left === -1 || right - slot <= slot - left)) {
      for (let j = right; j > slot; j--) ts.rackSlots[j] = ts.rackSlots[j - 1];
      ts.rackSlots[slot] = tasId;
      return true;
    }
    if (left !== -1) {
      // Sola kaydırınca bırakılan yuvadaki taş sola geçer; yeni taş bırakılan yuvaya girer
      for (let j = left; j < slot; j++) ts.rackSlots[j] = ts.rackSlots[j + 1];
      ts.rackSlots[slot] = tasId;
      return true;
    }
    let best = -1;
    let bestD = Infinity;
    for (let j = 0; j < RACK_SIZE; j++) {
      if (ts.rackSlots[j] !== null) continue;
      const d =
        Math.abs((j % RACK_COLS) - (slot % RACK_COLS)) +
        Math.abs(Math.floor(j / RACK_COLS) - Math.floor(slot / RACK_COLS)) * 2;
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    if (best === -1) return false;
    ts.rackSlots[best] = tasId;
    return true;
  }

  function setDrawTarget(ts, toSlot, tasId) {
    if (!Number.isInteger(toSlot) || toSlot < 0 || toSlot >= RACK_SIZE) {
      ts.pendingDrawTarget = null;
      return;
    }
    ts.pendingDrawTarget = {
      slot: toSlot,
      tasId: tasId === undefined ? null : tasId,
      handIds: new Set(getHandMap(ts).keys()),
      at: performance.now(),
    };
  }

  function syncRackWithHand(ts, handTiles, handKey) {
    const idsInHand = new Set(handTiles.map((ft) => ft.id));

    if (handKey !== ts.lastHandKey) {
      ts.lastHandKey = handKey;
      ts.pendingDrawTarget = null;
      clearSelectionState(ts);
      ts.rackSlots = new Array(RACK_SIZE).fill(null);
      // İlk dağıtımda 2 sıraya dengeli yerleştir (üst sıra en fazla 11, alt sıra kalan)
      const firstRowCount = Math.min(11, Math.ceil(handTiles.length / 2));
      const secondRowCount = handTiles.length - firstRowCount;
      // Rakip ıstakaları gibi ortalı: sağda/solda eşit boş yuva kalır
      const row0Start = Math.max(0, Math.floor((RACK_COLS - firstRowCount) / 2));
      const row1Start = Math.max(0, Math.floor((RACK_COLS - secondRowCount) / 2));
      for (let i = 0; i < handTiles.length; i++) {
        const slotIdx =
          i < firstRowCount ? row0Start + i : RACK_COLS + row1Start + (i - firstRowCount);
        if (slotIdx < RACK_SIZE) {
          ts.rackSlots[slotIdx] = handTiles[i].id;
        }
      }
      return;
    }

    // Artık elde olmayan taşları ıstakadan, seçimden ve bekleyen çift işlemeden temizle
    const existing = new Set();
    for (let i = 0; i < RACK_SIZE; i++) {
      const id = ts.rackSlots[i];
      if (id !== null) {
        if (!idsInHand.has(id)) {
          ts.rackSlots[i] = null;
        } else {
          existing.add(id);
        }
      }
    }

    for (const id of Array.from(ts.selectedIds)) {
      if (!idsInHand.has(id)) ts.selectedIds.delete(id);
    }
    if (ts.pendingCiftMeld && !idsInHand.has(ts.pendingCiftMeld.tileId)) {
      ts.pendingCiftMeld = null;
    }

    // Sürükle-bırak ile çekilen taş: bırakıldığı yuvaya yerleştir (tek yeni taş beklenir)
    const drawTarget = takeDrawTarget(ts, idsInHand);
    if (drawTarget) {
      const newIds = handTiles.map((ft) => ft.id).filter((id) => !existing.has(id));
      let placeId = null;
      if (drawTarget.tasId !== null && newIds.includes(drawTarget.tasId)) {
        placeId = drawTarget.tasId;
      } else if (
        drawTarget.tasId === null &&
        newIds.length === 1 &&
        !drawTarget.handIds.has(newIds[0])
      ) {
        placeId = newIds[0];
      }
      if (placeId !== null && insertIntoRackSlot(ts, placeId, drawTarget.slot)) {
        existing.add(placeId);
      }
    }

    // Yeni çekilen taşları boş yuvalara ekle (2. sıranın sonundaki boşluktan başla veya ilk boş yuva)
    for (let i = 0; i < handTiles.length; i++) {
      const id = handTiles[i].id;
      if (existing.has(id)) continue;
      let target = ts.rackSlots.indexOf(null, RACK_COLS);
      if (target === -1) target = ts.rackSlots.indexOf(null);
      if (target !== -1) {
        ts.rackSlots[target] = id;
        existing.add(id);
      }
    }
  }

  function tableHasActiveGame(ts) {
    return Boolean(ts && ts.gorunum !== null && ts.defter !== null);
  }

  function isTablePlayerMode(ts) {
    return Boolean(
      ts &&
        myTableId === ts.id &&
        mySeat !== null &&
        ts.role === 'oyuncu' &&
        ts.gorunum !== null &&
        ts.defter !== null
    );
  }

  function isTableYanciMode(ts) {
    return Boolean(
      ts &&
        myYanciTableId === ts.id &&
        myYanciSeat !== null &&
        ts.role === 'yanci' &&
        ts.gorunum !== null &&
        ts.defter !== null
    );
  }

  function isTableSpectatorMode(ts) {
    return Boolean(
      ts &&
        myTableId === null &&
        myYanciTableId === null &&
        spectatingTableId === ts.id &&
        ts.gorunum !== null &&
        ts.defter !== null
    );
  }

  function isTableMyTurn(ts) {
    if (!isTablePlayerMode(ts)) return false;
    const masa = ts.gorunum.masa;
    return masa && masa.durum === 'DevamEdiyor' && masa.sira === ts.gorunum.oyuncu;
  }

  function canTableDrawNow(ts) {
    return isTableMyTurn(ts) && ts.gorunum.masa.tur_asamasi === 'Cekme';
  }

  function canTablePlayNow(ts) {
    return isTableMyTurn(ts) && ts.gorunum.masa.tur_asamasi === 'Oynama';
  }

  function hasActiveGame(tableId) {
    if (Number.isInteger(tableId)) {
      return tableHasActiveGame(getTable(tableId));
    }
    const focused = getFocusedTable();
    if (focused) return tableHasActiveGame(focused);
    return tables.some((t) => tableHasActiveGame(t));
  }

  function isGameOngoing(ts) {
    return tableHasActiveGame(ts) && !ts.defter.oyun_bitti;
  }

  function isGameFinished(tableId) {
    const ts = getTable(tableId);
    return Boolean(ts && ts.defter && ts.defter.oyun_bitti);
  }

  function requestSync(tableId) {
    if (Number.isInteger(tableId)) {
      send({ t: 'okey_sync', masa: tableId });
      return;
    }
    if (myTableId !== null) {
      if (tableHasActiveGame(tables[myTableId])) {
        send({ t: 'okey_sync', masa: myTableId });
      }
      return;
    }
    if (myYanciTableId !== null) {
      if (tableHasActiveGame(tables[myYanciTableId])) {
        send({ t: 'okey_sync', masa: myYanciTableId });
      }
      return;
    }
    if (tables.some((t) => tableHasActiveGame(t))) {
      send({ t: 'okey_sync' });
    }
  }

  function requestStand() {
    const ts = myTableId !== null ? tables[myTableId] : null;
    if (isGameOngoing(ts)) {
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
    return mySeat !== null || myYanciSeat !== null || spectatingTableId !== null;
  }

  function openConfirmModal(title, message, confirmLabel, onConfirm) {
    hud.closeRulesPanel();
    modalKind = 'confirm';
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

  function openBrokenSummaryModal(message, defter, isTakimli) {
    hud.closeRulesPanel();
    modalKind = 'broken';
    pendingModalConfirm = null;
    modalEl.replaceChildren();

    const card = document.createElement('div');
    card.className = 'okey-modal-card okey-broken-card';

    const titleEl = document.createElement('div');
    titleEl.className = 'okey-modal-title';
    titleEl.textContent = 'Oyun Bozuldu';
    card.appendChild(titleEl);

    const msgEl = document.createElement('div');
    msgEl.className = 'okey-modal-msg';
    msgEl.textContent = message;
    card.appendChild(msgEl);

    if (defter) {
      const summaryBox = document.createElement('div');
      summaryBox.className = 'okey-broken-summary';

      const sub = document.createElement('div');
      sub.className = 'okey-broken-subtitle';
      const elInfo = defter.el_sayisi
        ? `El ${defter.aktif_el_no ?? 1}/${defter.el_sayisi}`
        : 'Puan Özeti';
      sub.textContent = isTakimli ? `${elInfo} · Takımlı` : elInfo;
      summaryBox.appendChild(sub);

      const colOrder = isTakimli ? [0, 2, 1, 3] : [0, 1, 2, 3];
      const names = Array.isArray(defter.oyuncu_adlari) ? defter.oyuncu_adlari : [];
      const totals = Array.isArray(defter.toplamlar) ? defter.toplamlar : [0, 0, 0, 0];
      const activePens = Array.isArray(defter.aktif_cezalar) ? defter.aktif_cezalar : [];

      for (let ci = 0; ci < colOrder.length; ci++) {
        const s = colOrder[ci];
        const row = document.createElement('div');
        row.className = 'okey-broken-row';

        const nameEl = document.createElement('span');
        nameEl.className = 'okey-broken-name';
        nameEl.textContent = formatPlayerName(names[s] || `Oyuncu ${s + 1}`, s, isTakimli);
        row.appendChild(nameEl);

        const rightWrap = document.createElement('span');
        rightWrap.className = 'okey-broken-score';
        const seatPens = activePens.filter((c) => c.oyuncu === s);
        const penTxt =
          seatPens.length > 0 ? ` (${seatPens.map((c) => penaltyLabel(c)).join(', ')})` : '';
        rightWrap.textContent = `${totals[s] ?? 0}${penTxt}`;
        row.appendChild(rightWrap);

        summaryBox.appendChild(row);
      }

      card.appendChild(summaryBox);
    }

    const actions = document.createElement('div');
    actions.className = 'okey-modal-actions';

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'okey-btn okey-btn-primary';
    okBtn.textContent = 'Tamam';
    okBtn.addEventListener('click', () => closeModal());
    actions.appendChild(okBtn);

    card.appendChild(actions);
    modalEl.appendChild(card);
    modalEl.classList.remove('hidden');
  }

  function hasOpenModal() {
    return modalKind !== null;
  }

  function closeModal(onlyKind = null) {
    if (modalKind === null) return false;
    if (onlyKind && modalKind !== onlyKind) return false;
    modalKind = null;
    pendingModalConfirm = null;
    modalEl.classList.add('hidden');
    modalEl.replaceChildren();
    return true;
  }

  // --- Hamle yardımcıları ---
  function sendHamle(hamle) {
    send({ t: 'okey', hamle });
  }

  function attemptDiscard(ts, ft) {
    if (!canTablePlayNow(ts) || !ft) return;
    if (
      ts.gorunum.soldan_alinan_bekleyen !== null &&
      ts.gorunum.soldan_alinan_bekleyen !== undefined
    ) {
      showToast('Soldan aldığın taşı önce bir dizide kullanmalı veya Geri Bırakmalısın.', 'error');
      return;
    }

    // Okey / işlek taş atınca ceza onayı sorulmaz: hamle doğrudan gider, cezayı sunucu uygular.
    ts.selectedIds.delete(ft.id);
    ts.pendingCiftMeld = null;
    sendHamle({ At: { tas: ft.id } });
  }

  function attemptCiftMeldDrop(ts, targetSeat, tasId) {
    if (!canTablePlayNow(ts)) return;
    const masa = ts.gorunum.masa;
    if (masa.acilislar[ts.gorunum.oyuncu] === 'Acilmadi') return;
    if (!Number.isInteger(targetSeat) || targetSeat < 0 || targetSeat >= 4) return;
    if (masa.acilislar[targetSeat] !== 'Cift') return;

    const handMap = getHandMap(ts);
    if (!handMap.has(tasId)) return;

    // İki taş seçiliyken biri çift alanına bırakıldıysa ikisini birlikte gönder
    const selectedInHand = Array.from(ts.selectedIds).filter((id) => handMap.has(id));
    if (selectedInHand.length === 2 && selectedInHand.includes(tasId)) {
      clearSelectionState(ts);
      sendHamle({ CiftIsle: { hedef_oyuncu: targetSeat, taslar: [selectedInHand[0], selectedInHand[1]] } });
      markTableDirtyAndRender(ts);
      return;
    }

    // İlk taş zaten bu çift alanı için bekliyorsa ikinci taşla CiftIsle gönder
    if (ts.pendingCiftMeld && ts.pendingCiftMeld.targetSeat === targetSeat) {
      if (ts.pendingCiftMeld.tileId === tasId) return;
      if (handMap.has(ts.pendingCiftMeld.tileId)) {
        const firstId = ts.pendingCiftMeld.tileId;
        clearSelectionState(ts);
        sendHamle({ CiftIsle: { hedef_oyuncu: targetSeat, taslar: [firstId, tasId] } });
        markTableDirtyAndRender(ts);
        return;
      }
    }

    // İlk taşı bu çift alanı için sıraya al
    ts.selectedIds.delete(tasId);
    ts.pendingCiftMeld = { targetSeat, tileId: tasId };
    markTableDirtyAndRender(ts);
  }

  function attemptCiftMeldClick(ts, targetSeat) {
    if (!canTablePlayNow(ts)) return;
    const masa = ts.gorunum.masa;
    if (masa.acilislar[ts.gorunum.oyuncu] === 'Acilmadi') return;
    if (!Number.isInteger(targetSeat) || targetSeat < 0 || targetSeat >= 4) return;
    if (masa.acilislar[targetSeat] !== 'Cift') return;

    const handMap = getHandMap(ts);
    const selectedInHand = Array.from(ts.selectedIds).filter((id) => handMap.has(id));
    if (selectedInHand.length === 2) {
      clearSelectionState(ts);
      sendHamle({ CiftIsle: { hedef_oyuncu: targetSeat, taslar: [selectedInHand[0], selectedInHand[1]] } });
      markTableDirtyAndRender(ts);
      return;
    }

    if (
      ts.pendingCiftMeld &&
      ts.pendingCiftMeld.targetSeat === targetSeat &&
      selectedInHand.length === 1 &&
      selectedInHand[0] !== ts.pendingCiftMeld.tileId &&
      handMap.has(ts.pendingCiftMeld.tileId)
    ) {
      const firstId = ts.pendingCiftMeld.tileId;
      clearSelectionState(ts);
      sendHamle({ CiftIsle: { hedef_oyuncu: targetSeat, taslar: [firstId, selectedInHand[0]] } });
      markTableDirtyAndRender(ts);
    }
  }

  function attemptMeldToTable(ts, masaDiziIdx, primaryTileId) {
    if (!canTablePlayNow(ts)) return;
    const myAcilis = ts.gorunum.masa.acilislar[ts.gorunum.oyuncu];
    if (myAcilis === 'Acilmadi') {
      showToast('İşleme yapabilmek için önce elini açmalısın.', 'error');
      return;
    }

    const md = ts.gorunum.masa.masa_dizileri[masaDiziIdx];
    if (!md) return;
    if (md.dizi && md.dizi.tur === 'Cift') {
      attemptCiftMeldDrop(ts, md.sahip, primaryTileId);
      return;
    }

    ts.pendingCiftMeld = null;
    const handMap = getHandMap(ts);
    const okey = ts.gorunum.masa.okey;

    // Birden çok seçili taş sürükleniyorsa hepsini geçerli sırayla işle
    const candidateIds =
      ts.selectedIds.has(primaryTileId) && ts.selectedIds.size > 1
        ? Array.from(ts.selectedIds)
        : [primaryTileId];

    const simulatedTaslar = md.taslar.map((t) => t.tas);
    const maxPlayable = Math.max(0, ts.gorunum.el.length - 1);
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
      // Kural kararını sunucu versin
      sendHamle({ Isle: { masa_dizi: masaDiziIdx, tas: primaryTileId } });
      return;
    }

    clearPendingMeldTimers();
    const startHandKey = ts.lastHandKey;
    for (let i = 0; i < orderedToSend.length; i++) {
      const id = orderedToSend[i];
      ts.selectedIds.delete(id);
      if (i === 0) {
        sendHamle({ Isle: { masa_dizi: masaDiziIdx, tas: id } });
      } else {
        const timerId = setTimeout(() => {
          pendingMeldTimers = pendingMeldTimers.filter((t) => t !== timerId);
          if (!canTablePlayNow(ts) || ts.lastHandKey !== startHandKey || !getHandMap(ts).has(id)) {
            return;
          }
          sendHamle({ Isle: { masa_dizi: masaDiziIdx, tas: id } });
        }, i * MELD_SEND_INTERVAL_MS);
        pendingMeldTimers.push(timerId);
      }
    }
  }

  function attemptTakeTableOkey(ts, masaDiziIdx, tasId) {
    if (!canTablePlayNow(ts)) return;
    const myAcilis = ts.gorunum.masa.acilislar[ts.gorunum.oyuncu];
    if (myAcilis === 'Acilmadi') {
      showToast('Okey alabilmek için önce elini açmalısın.', 'error');
      return;
    }
    const md = ts.gorunum.masa.masa_dizileri[masaDiziIdx];
    if (!md) return;
    const handMap = getHandMap(ts);
    if (!handMap.has(tasId)) return;

    ts.pendingCiftMeld = null;
    ts.selectedIds.delete(tasId);
    sendHamle({ OkeyAl: { masa_dizi: masaDiziIdx, tas: tasId } });
  }

  function handleOpenMelds(ts) {
    if (!canTablePlayNow(ts)) return;
    if (ts.gorunum.masa.acilislar[ts.gorunum.oyuncu] !== 'Acilmadi') return;
    const handMap = getHandMap(ts);
    const sanitizedSlots = ts.rackSlots.map((id) =>
      id !== null && id !== undefined && handMap.has(id) ? id : null
    );
    const bloklar = extractRackBlocks(sanitizedSlots, RACK_COLS);
    clearSelectionState(ts);
    sendHamle({ OtomatikAc: { bloklar } });
  }

  function handleNewMeld(ts) {
    if (!canTablePlayNow(ts)) return;
    const handMap = getHandMap(ts);
    const picked = Array.from(ts.selectedIds).filter((id) => handMap.has(id));
    if (picked.length < 3) return;
    clearSelectionState(ts);
    sendHamle({ YeniDizi: { taslar: picked } });
  }

  function isSeatAway(ts, seatIdx) {
    return Boolean(ts && ts.lobbySeats[seatIdx] && ts.lobbySeats[seatIdx].away);
  }

  function isSeatDisconnected(ts, seatIdx) {
    return Boolean((ts && ts.dusmus && ts.dusmus[seatIdx]) || isSeatAway(ts, seatIdx));
  }

  // --- Render: Puan Defteri ---
  function renderScorebook() {
    const ts = getFocusedTable();
    const defter = ts ? ts.defter : null;
    const visible = Boolean(
      ts && defter && (myTableId === ts.id || isTableYanciMode(ts) || isTableSpectatorMode(ts))
    );
    if (!visible) {
      if (lastScorebookSig !== 'hidden') {
        lastScorebookSig = 'hidden';
        scorebookDrag.setEnabled(false);
        scorebookEl.classList.add('hidden');
        scorebookEl.replaceChildren();
      }
      return;
    }

    const isTakimli = Boolean(ts.takimli || defter.takimli);
    const colOrder = isTakimli ? [0, 2, 1, 3] : [0, 1, 2, 3];
    const awayFlags = [0, 1, 2, 3].map((s) => isSeatAway(ts, s));
    const dusmusFlags = [0, 1, 2, 3].map((s) => Boolean(ts.dusmus && ts.dusmus[s]));
    const adminRemovedFlags = [0, 1, 2, 3].map((s) => Boolean(ts.adminKaldirdi && ts.adminKaldirdi[s]));
    const sig = JSON.stringify({
      tableId: ts.id,
      takimli: isTakimli,
      collapsed: scorebookCollapsed,
      el_sayisi: defter.el_sayisi,
      aktif_el_no: defter.aktif_el_no,
      oyuncu_adlari: defter.oyuncu_adlari,
      away: awayFlags,
      dusmus: dusmusFlags,
      adminKaldirdi: adminRemovedFlags,
      el_gecmisi: defter.el_gecmisi,
      toplamlar: defter.toplamlar,
      aktif_cezalar: defter.aktif_cezalar,
      siralama: defter.siralama,
      oyun_bitti: defter.oyun_bitti,
    });
    if (sig === lastScorebookSig) return;
    lastScorebookSig = sig;

    if (defter.el_gecmisi.length < ts.animatedRowCount) {
      ts.animatedRowCount = 0;
    }

    scorebookEl.classList.remove('hidden');
    scorebookEl.classList.toggle('collapsed', scorebookCollapsed);
    scorebookEl.replaceChildren();

    const head = document.createElement('div');
    head.className = 'scorebook-head';

    const title = document.createElement('span');
    title.className = 'scorebook-title';
    const modeTag = isTakimli ? ' · Takımlı' : '';
    // Küçültülmüş defter tek satırlık sekme: yalnız "Defter" ve el
    title.textContent = scorebookCollapsed
      ? defter.oyun_bitti
        ? 'Defter · Bitti'
        : `Defter · ${defter.aktif_el_no}/${defter.el_sayisi}`
      : defter.oyun_bitti
        ? `Puan Defteri${modeTag} (Bitti)`
        : `Puan Defteri${modeTag} (El ${defter.aktif_el_no}/${defter.el_sayisi})`;
    head.appendChild(title);

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'scorebook-toggle';
    toggleBtn.textContent = scorebookCollapsed ? 'Aç' : 'Küçült';
    toggleBtn.setAttribute('aria-expanded', scorebookCollapsed ? 'false' : 'true');
    toggleBtn.addEventListener('click', () => {
      scorebookCollapsed = !scorebookCollapsed;
      markTableDirtyAndRender(ts);
    });
    head.appendChild(toggleBtn);
    scorebookEl.appendChild(head);

    if (scorebookCollapsed) {
      scorebookDrag.setEnabled(isTakimli);
      scorebookDrag.syncBounds();
      return;
    }

    const body = document.createElement('div');
    body.className = 'scorebook-body';

    // Sütun başlıkları (takımlı oyunda takım sırası A: 0,2 ardından B: 1,3; ad yanında takım etiketi)
    const headerRow = document.createElement('div');
    headerRow.className = 'scorebook-grid-row scorebook-col-head';
    const elColHead = document.createElement('div');
    elColHead.className = 'scorebook-cell scorebook-cell-el';
    elColHead.textContent = 'El';
    headerRow.appendChild(elColHead);

    for (let ci = 0; ci < colOrder.length; ci++) {
      const s = colOrder[ci];
      const col = document.createElement('div');
      col.className = 'scorebook-cell';
      const base = formatPlayerName(defter.oyuncu_adlari[s] || `O${s + 1}`, s, isTakimli);
      col.textContent = adminRemovedFlags[s]
        ? `${base} (Yönetici kaldırdı — bekleniyor)`
        : dusmusFlags[s]
          ? `${base} (bağlantı koptu)`
          : awayFlags[s]
            ? `${base} (uzakta)`
            : base;
      headerRow.appendChild(col);
    }
    body.appendChild(headerRow);

    // Tamamlanan eller
    for (let idx = 0; idx < defter.el_gecmisi.length; idx++) {
      const rec = defter.el_gecmisi[idx];
      const row = document.createElement('div');
      row.className = 'scorebook-grid-row';
      if (idx >= ts.animatedRowCount) {
        row.classList.add('score-row-new');
      }

      const elCell = document.createElement('div');
      elCell.className = 'scorebook-cell scorebook-cell-el';
      const tag = bitisTag(rec.bitis);
      elCell.textContent = tag ? `${rec.kayit_no}. ${tag}` : `${rec.kayit_no}.`;
      row.appendChild(elCell);

      for (let ci = 0; ci < colOrder.length; ci++) {
        const s = colOrder[ci];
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
    if (
      !defter.oyun_bitti &&
      Array.isArray(defter.aktif_cezalar) &&
      defter.aktif_cezalar.length > 0
    ) {
      const liveRow = document.createElement('div');
      liveRow.className = 'scorebook-grid-row';

      const elCell = document.createElement('div');
      elCell.className = 'scorebook-cell scorebook-cell-el';
      elCell.textContent = 'Şimdi';
      liveRow.appendChild(elCell);

      for (let ci = 0; ci < colOrder.length; ci++) {
        const s = colOrder[ci];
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

    // Alt toplam satırı (puan bireysel; ortak takım toplamı yok)
    const totalRow = document.createElement('div');
    totalRow.className = 'scorebook-grid-row scorebook-total-row';
    const totLabel = document.createElement('div');
    totLabel.className = 'scorebook-cell scorebook-cell-el';
    totLabel.textContent = 'Toplam';
    totalRow.appendChild(totLabel);

    const leaderSeat = Array.isArray(defter.siralama) ? defter.siralama[0] : -1;
    const hasScores = defter.el_gecmisi.length > 0;
    for (let ci = 0; ci < colOrder.length; ci++) {
      const s = colOrder[ci];
      const cell = document.createElement('div');
      cell.className = 'scorebook-cell';
      if (hasScores && s === leaderSeat) cell.classList.add('scorebook-leader');
      cell.textContent = String(defter.toplamlar[s] ?? 0);
      totalRow.appendChild(cell);
    }
    body.appendChild(totalRow);

    scorebookEl.appendChild(body);
    ts.animatedRowCount = defter.el_gecmisi.length;
    scorebookDrag.setEnabled(isTakimli);
    scorebookDrag.syncBounds();
  }

  // --- Render: Lobi (4 sandalye dolmayı bekliyor) ---
  function renderLobby(ts) {
    rootEl.className = 'okey-lobby';
    rootEl.replaceChildren();

    const occupiedCount = ts.lobbySeats.filter(Boolean).length;

    const header = document.createElement('div');
    header.className = 'okey-lobby-header';

    const title = document.createElement('div');
    title.className = 'okey-lobby-title';
    title.textContent = `Masa ${ts.id + 1} · 101 Okey (${occupiedCount}/4)`;
    header.appendChild(title);

    const headerActions = document.createElement('div');
    headerActions.className = 'okey-btn-group';

    if (mySeat !== null && ts.yanci && ts.yanci.seat === mySeat) {
      const kickYanciBtn = document.createElement('button');
      kickYanciBtn.type = 'button';
      kickYanciBtn.className = 'okey-btn okey-btn-danger';
      kickYanciBtn.textContent = 'Yancıyı kaldır';
      if (ts.yanci.name) {
        kickYanciBtn.title = `${ts.yanci.name} yancılıktan kaldır`;
      }
      kickYanciBtn.addEventListener('click', () => handleIntent({ type: 'kickYanci' }, ts.id));
      headerActions.appendChild(kickYanciBtn);
    }

    const standBtn = document.createElement('button');
    standBtn.type = 'button';
    standBtn.className = 'okey-btn';
    standBtn.textContent = 'Masadan Kalk (Q)';
    standBtn.addEventListener('click', () => requestStand());
    headerActions.appendChild(standBtn);

    header.appendChild(headerActions);

    rootEl.appendChild(header);

    const seatsGrid = document.createElement('div');
    seatsGrid.className = 'okey-lobby-seats';
    for (let s = 0; s < 4; s++) {
      const p = ts.lobbySeats[s];
      const seatCard = document.createElement('div');
      seatCard.className = 'okey-lobby-seat';
      if (!p) seatCard.classList.add('empty');
      if (s === mySeat) seatCard.classList.add('me');
      if (p && p.away) seatCard.classList.add('away');
      const teamPrefix = ts.selectedTakimli ? `(${teamOfSeat(s)}) ` : '';
      seatCard.textContent = p
        ? `${s + 1}. ${teamPrefix}${p.name}${p.away ? ' (uzakta)' : ''}`
        : `${s + 1}. ${teamPrefix}Boş`;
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
      note.textContent = ts.selectedTakimli
        ? 'Masa doldu! Takımlı (A: 1+3, B: 2+4) 5 ellik oyunu başlatabilirsin.'
        : 'Masa doldu! 5 ellik 101 Okey oyununu başlatabilirsin.';
    } else {
      const hostName = ts.lobbySeats[0] ? ts.lobbySeats[0].name : '1. sandalye';
      note.textContent = `Masa doldu! ${hostName} oyunu başlatabilir…`;
    }
    footer.appendChild(note);

    if (occupiedCount === 4 && mySeat === 0) {
      const controls = document.createElement('div');
      controls.className = 'okey-btn-group';

      const soloBtn = document.createElement('button');
      soloBtn.type = 'button';
      soloBtn.className = ts.selectedTakimli ? 'okey-btn' : 'okey-btn okey-btn-gold';
      soloBtn.textContent = 'Takımsız';
      soloBtn.setAttribute('aria-pressed', ts.selectedTakimli ? 'false' : 'true');
      soloBtn.addEventListener('click', () => {
        if (!ts.selectedTakimli) return;
        ts.selectedTakimli = false;
        markTableDirtyAndRender(ts);
      });
      controls.appendChild(soloBtn);

      const teamBtn = document.createElement('button');
      teamBtn.type = 'button';
      teamBtn.className = ts.selectedTakimli ? 'okey-btn okey-btn-gold' : 'okey-btn';
      teamBtn.textContent = 'Takımlı';
      teamBtn.setAttribute('aria-pressed', ts.selectedTakimli ? 'true' : 'false');
      teamBtn.addEventListener('click', () => {
        if (ts.selectedTakimli) return;
        ts.selectedTakimli = true;
        markTableDirtyAndRender(ts);
      });
      controls.appendChild(teamBtn);

      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'okey-btn okey-btn-primary';
      startBtn.textContent = 'Oyunu Başlat';
      startBtn.addEventListener('click', () => {
        send({ t: 'okey_start', masa: ts.id, takimli: Boolean(ts.selectedTakimli) });
      });
      controls.appendChild(startBtn);

      footer.appendChild(controls);
    }

    rootEl.appendChild(footer);
  }

  // --- Saf ViewModel (3D masa + ince HUD ortak kaynağı) ---
  function computeViewModel(ts) {
    const active = tableHasActiveGame(ts);
    const playerMode = isTablePlayerMode(ts);
    const yanciMode = isTableYanciMode(ts);
    const spectatorMode = isTableSpectatorMode(ts);
    const seatedHere = myTableId === ts.id && mySeat !== null;
    const phase = playerMode
      ? 'game'
      : yanciMode || spectatorMode
        ? 'spectate'
        : seatedHere
          ? 'lobby'
          : 'idle';

    const masa = active ? ts.gorunum.masa : null;
    const defter = ts.defter;
    const isTakimli = Boolean(ts.takimli || (defter && defter.takimli));
    const names = active && defter ? defter.oyuncu_adlari : null;
    const watchedSeat = yanciMode
      ? Number.isInteger(ts.watchedSeat)
        ? ts.watchedSeat
        : myYanciSeat
      : null;
    const perspectiveSeat = playerMode
      ? ts.gorunum.oyuncu
      : yanciMode && watchedSeat !== null
        ? watchedSeat
        : 0;
    const rightSeat = (perspectiveSeat + 1) % 4;
    const leftSeat = (perspectiveSeat + 3) % 4;
    const seatHere = seatedHere ? mySeat : null;
    const rackSeat = playerMode ? seatHere : yanciMode ? watchedSeat : null;
    const hasMyYanci = Boolean(seatedHere && ts.yanci && ts.yanci.seat === mySeat);
    const myYanciName = hasMyYanci && ts.yanci ? ts.yanci.name : null;

    const seats = [0, 1, 2, 3].map((s) => {
      const lobbyP = ts.lobbySeats[s];
      const name = (names && names[s]) || (lobbyP && lobbyP.name) || `Oyuncu ${s + 1}`;
      const occupied = Boolean(active || lobbyP);
      const dusmus = Boolean(ts.dusmus && ts.dusmus[s]);
      const adminKaldirdi = Boolean(ts.adminKaldirdi && ts.adminKaldirdi[s]);
      return {
        index: s,
        occupied,
        isMine: seatHere === s,
        name,
        team: isTakimli ? teamOfSeat(s) : null,
        handCount: masa ? (masa.el_sayilari[s] ?? 0) : 0,
        openType: masa ? (masa.acilislar[s] || 'Acilmadi') : 'Acilmadi',
        lastDiscard: masa ? (masa.son_atiklar[s] || null) : null,
        discardCount:
          masa && Array.isArray(masa.atik_sayilari) ? (masa.atik_sayilari[s] ?? 0) : 0,
        isTurn: Boolean(masa && masa.durum === 'DevamEdiyor' && masa.sira === s),
        isDealer: Boolean(masa && masa.dagitici === s),
        away: isSeatAway(ts, s),
        dusmus,
        adminKaldirdi,
        disconnected: dusmus || isSeatAway(ts, s),
      };
    });

    const tilesById = getHandMap(ts);
    const myTurn = isTableMyTurn(ts);
    const canDraw = canTableDrawNow(ts);
    const canPlay = canTablePlayNow(ts);
    const myOpened = Boolean(
      playerMode && masa && masa.acilislar[ts.gorunum.oyuncu] !== 'Acilmadi'
    );
    const myOpenType = playerMode && masa ? masa.acilislar[ts.gorunum.oyuncu] : 'Acilmadi';
    const canMeld = Boolean(canPlay && myOpened);
    const leftTopTile = masa ? masa.son_atiklar[leftSeat] : null;
    const canTakeLeft = Boolean(
      playerMode && canDraw && leftTopTile && !ts.gorunum.soldan_geri_birakti
    );
    const canPassEmptyDeck = Boolean(playerMode && canDraw && masa && masa.deste_sayisi === 0);
    const canReturnLeft = Boolean(playerMode && ts.gorunum.soldan_geri_birakabilir);
    const failedOpenThisTurn = false;
    const leftPendingId =
      playerMode &&
      ts.gorunum.soldan_alinan_bekleyen !== null &&
      ts.gorunum.soldan_alinan_bekleyen !== undefined
        ? ts.gorunum.soldan_alinan_bekleyen
        : null;

    const meldler =
      masa && Array.isArray(masa.masa_dizileri)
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
    let gameOver = null;
    let roundEnd = null;
    let turnTimer = null;

    if (active && masa && defter) {
      roundText = `El ${defter.aktif_el_no}/${defter.el_sayisi}`;

      const turnAdminRemoved = Boolean(
        masa.durum === 'DevamEdiyor' && ts.adminKaldirdi && ts.adminKaldirdi[masa.sira]
      );
      const turnDisconnected = masa.durum === 'DevamEdiyor' && isSeatDisconnected(ts, masa.sira);
      const rawTurnName = (names && names[masa.sira]) || `Oyuncu ${masa.sira + 1}`;
      const turnName = formatPlayerName(rawTurnName, masa.sira, isTakimli);

      const rawWatchedName =
        watchedSeat !== null
          ? (names && names[watchedSeat]) || `Oyuncu ${watchedSeat + 1}`
          : 'Oyuncu';
      const watchedName =
        watchedSeat !== null
          ? formatPlayerName(rawWatchedName, watchedSeat, isTakimli)
          : rawWatchedName;

      if (defter.oyun_bitti) {
        const wSeat = ts.gameOverInfo ? ts.gameOverInfo.kazanan : defter.siralama[0];
        const rawWName =
          (ts.gameOverInfo && ts.gameOverInfo.kazanan_adi) ||
          (names && names[wSeat]) ||
          `Oyuncu ${wSeat + 1}`;
        const wName = formatPlayerName(rawWName, wSeat, isTakimli);
        statusText = `Oyun Bitti · Kazanan: ${wName}`;
        statusVariant = 'my-turn';
      } else if (masa.durum !== 'DevamEdiyor') {
        const bitis = masa.durum && masa.durum.Bitti;
        statusText = `${bitisSummaryText(bitis, names, isTakimli)} · Sonraki el bekleniyor`;
      } else if (turnAdminRemoved) {
        statusVariant = 'away-wait';
        statusText = yanciMode
          ? `Yancı (${watchedName}) · ${turnName}: Yönetici kaldırdı — bekleniyor`
          : spectatorMode
            ? `İzleyici Modu · ${turnName}: Yönetici kaldırdı — bekleniyor`
            : `${turnName}: Yönetici kaldırdı — bekleniyor`;
      } else if (turnDisconnected) {
        statusVariant = 'away-wait';
        statusText = yanciMode
          ? `Yancı (${watchedName}) · ${turnName}'in bağlantısı koptu, bekleniyor…`
          : spectatorMode
            ? `İzleyici Modu · ${turnName}'in bağlantısı koptu, bekleniyor…`
            : `${turnName}'in bağlantısı koptu, bekleniyor…`;
      } else if (yanciMode) {
        statusText = `Yancı (${watchedName}) · Sıra: ${turnName}`;
      } else if (spectatorMode) {
        statusText = `İzleyici Modu · Sıra: ${turnName}`;
      } else if (myTurn) {
        statusVariant = 'my-turn';
        if (canDraw) {
          if (masa.deste_sayisi === 0) {
            statusText = 'Sıra sende — Deste boş: soldan al veya Pas / Alma';
          } else {
            statusText = ts.gorunum.soldan_geri_birakti
              ? 'Sıra sende — Desteden taş çekmelisin'
              : 'Sıra sende — Desteden çek veya soldan al';
          }
        } else if (leftPendingId !== null) {
          statusText = 'Sıra sende — Soldan alınan taşı dizide kullan (veya Geri Bırak)';
        } else {
          statusText = 'Sıra sende — Aç / İşle ve 1 taş at';
        }
      } else {
        statusText = `Sıra: ${turnName} — ${masa.tur_asamasi === 'Cekme' ? 'çekiyor' : 'oynuyor'}`;
      }

      if (
        masa.durum === 'DevamEdiyor' &&
        !defter.oyun_bitti &&
        Number.isFinite(ts.siraBitisMs)
      ) {
        turnTimer = {
          siraBitisMs: ts.siraBitisMs,
          clockAnchor: ts.clockAnchor,
          myTurn,
          turnSeat: masa.sira,
        };
      }

      if (defter.oyun_bitti) {
        const winnerSeat = ts.gameOverInfo ? ts.gameOverInfo.kazanan : defter.siralama[0];
        const rawWinnerName =
          (ts.gameOverInfo && ts.gameOverInfo.kazanan_adi) ||
          (names && names[winnerSeat]) ||
          `Oyuncu ${winnerSeat + 1}`;
        const winnerName = formatPlayerName(rawWinnerName, winnerSeat, isTakimli);
        const order = defter.siralama || [0, 1, 2, 3];
        const ranks = order.map((s, idx) => ({
          place: idx + 1,
          name: formatPlayerName((names && names[s]) || `O${s + 1}`, s, isTakimli),
          team: isTakimli ? teamOfSeat(s) : null,
          total: defter.toplamlar[s] ?? 0,
          isWinner: idx === 0,
        }));
        gameOver = {
          elSayisi: defter.el_sayisi,
          winnerName,
          ranks,
          canRestart: Boolean(
            !spectatorMode && !yanciMode && seatedHere && mySeat === 0 && ts.lobbySeats.every(Boolean)
          ),
        };
      } else if (ts.roundEndInfo && !ts.roundEndInfo.oyun_bitti) {
        const re = ts.roundEndInfo;
        const reNames = re.oyuncu_adlari || names || seats.map((st) => st.name);
        const colOrder = isTakimli ? [0, 2, 1, 3] : [0, 1, 2, 3];
        const hazirArr = Array.isArray(re.hazir) ? re.hazir : [false, false, false, false];
        const rows = colOrder.map((s) => {
          const seatPens = (re.cezalar || []).filter((c) => c.oyuncu === s);
          return {
            seat: s,
            name: formatPlayerName(reNames[s] || `Oyuncu ${s + 1}`, s, isTakimli),
            isMine: seatHere === s,
            elPuani: re.el_puanlari ? (re.el_puanlari[s] ?? 0) : 0,
            toplam: re.toplamlar ? (re.toplamlar[s] ?? 0) : 0,
            hazir: Boolean(hazirArr[s]),
            cezalar: seatPens.map((c) => penaltyLabel(c)),
          };
        });
        roundEnd = {
          bitisTypeText: bitisTypeLabel(re.bitis),
          bitisSummary: bitisSummaryText(re.bitis, reNames, isTakimli),
          rows,
          canReady: Boolean(playerMode && seatHere !== null),
          myReady: Boolean(seatHere !== null && hazirArr[seatHere]),
          readyCount: hazirArr.filter(Boolean).length,
        };
      }
    }

    const pendingCiftMeld =
      playerMode && canMeld && ts.pendingCiftMeld
        ? {
            targetSeat: ts.pendingCiftMeld.targetSeat,
            tileId: ts.pendingCiftMeld.tileId,
            targetName: formatPlayerName(
              (names && names[ts.pendingCiftMeld.targetSeat]) ||
                `Oyuncu ${ts.pendingCiftMeld.targetSeat + 1}`,
              ts.pendingCiftMeld.targetSeat,
              isTakimli
            ),
          }
        : null;

    const rackScore =
      playerMode && showScoreIndicator && masa
        ? evaluateRackBlocks(ts.rackSlots, tilesById, masa.okey, RACK_COLS)
        : null;

    return {
      tableId: ts.id,
      takimli: isTakimli,
      elSayisi: defter && Number.isInteger(defter.el_sayisi) ? defter.el_sayisi : null,
      selectedTakimli: Boolean(ts.selectedTakimli),
      version: ts.vmVersion,
      handKey: active ? ts.activeHandKey : '',
      phase,
      hasActiveGame: active,
      mySeat: seatHere,
      isYanci: yanciMode,
      watchedSeat,
      rackSeat,
      hasMyYanci,
      myYanciName,
      perspectiveSeat,
      leftSeat,
      rightSeat,
      seats,
      myRack: ts.rackSlots.slice(),
      tilesById,
      kapaliTaslar: new Set(ts.kapaliTaslar),
      showScoreIndicator,
      rackScore,
      okey: masa ? masa.okey : null,
      gosterge: masa ? masa.gosterge : null,
      desteSayisi: masa ? (masa.deste_sayisi ?? 0) : 0,
      meldler,
      selectedIds: new Set(ts.selectedIds),
      pendingCiftMeld,
      myTurn,
      turnTimer,
      canDraw,
      canPlay,
      canTakeLeft,
      canPassEmptyDeck,
      canReturnLeft,
      failedOpenThisTurn,
      canMeld,
      myOpened,
      myOpenType,
      leftPendingId,
      statusText,
      statusVariant,
      roundText,
      roundEnd,
      gameOver,
      scorebookCollapsed,
      hasScorebook: Boolean(defter && (seatedHere || yanciMode || spectatorMode)),
    };
  }

  function buildViewModel(tableId) {
    const ts = Number.isInteger(tableId)
      ? getTable(tableId)
      : getFocusedTable() || tables[0];
    if (!ts) return null;
    if (ts.cachedVmVersion !== ts.vmVersion || !ts.cachedVm) {
      ts.cachedVm = computeViewModel(ts);
      ts.cachedVmVersion = ts.vmVersion;
    }
    return ts.cachedVm;
  }

  // --- Kullanıcı Niyeti İşleyici (3D Masa + İnce HUD) ---
  function handleIntent(intent, explicitTableId) {
    if (!intent || !intent.type) return;
    const ts =
      explicitTableId !== undefined ? getTable(explicitTableId) : getFocusedTable();

    switch (intent.type) {
      case 'clickTile': {
        if (!ts || !isTablePlayerMode(ts)) return;
        const tasId = intent.tasId;
        const handMap = getHandMap(ts);
        const ft = handMap.get(tasId);
        if (!ft) return;

        // Çift işleme için bekleyen ilk taşa tekrar tıklanırsa beklemeyi iptal et
        if (ts.pendingCiftMeld && ts.pendingCiftMeld.tileId === tasId) {
          ts.pendingCiftMeld = null;
          markTableDirtyAndRender(ts);
          return;
        }

        const now = performance.now();
        if (ts.lastClickedTileId === tasId && now - ts.lastClickTime < 350) {
          ts.lastClickedTileId = null;
          ts.lastClickTime = 0;
          ts.selectedIds.delete(tasId);
          if (canTablePlayNow(ts)) {
            attemptDiscard(ts, ft);
          } else {
            markTableDirtyAndRender(ts);
          }
          return;
        }
        ts.lastClickedTileId = tasId;
        ts.lastClickTime = now;
        if (ts.selectedIds.has(tasId)) ts.selectedIds.delete(tasId);
        else ts.selectedIds.add(tasId);
        markTableDirtyAndRender(ts);
        return;
      }

      case 'moveRackTile': {
        if (!ts || !isTablePlayerMode(ts)) return;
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
        const fromSlot = ts.rackSlots.indexOf(tasId);
        if (fromSlot === -1 || fromSlot === toSlot) {
          return;
        }
        const tmp = ts.rackSlots[toSlot];
        ts.rackSlots[toSlot] = ts.rackSlots[fromSlot];
        ts.rackSlots[fromSlot] = tmp;
        scheduleRackLayoutSend(ts);
        markTableDirtyAndRender(ts);
        return;
      }

      case 'discardTile': {
        if (!ts || !isTablePlayerMode(ts)) return;
        const ft = getHandMap(ts).get(intent.tasId);
        if (ft) attemptDiscard(ts, ft);
        return;
      }

      case 'discardSelected': {
        if (!ts || !canTablePlayNow(ts)) return;
        const handMap = getHandMap(ts);
        const selectedInHand = Array.from(ts.selectedIds).filter((id) => handMap.has(id));
        if (selectedInHand.length !== 1) return;
        const ft = handMap.get(selectedInHand[0]);
        if (ft) attemptDiscard(ts, ft);
        return;
      }

      case 'meldToTable': {
        if (!ts || !isTablePlayerMode(ts)) return;
        const masaDizi = intent.masaDizi;
        if (!Number.isInteger(masaDizi)) return;
        if (intent.tasId !== undefined && intent.tasId !== null) {
          attemptMeldToTable(ts, masaDizi, intent.tasId);
        } else if (ts.selectedIds.size > 0) {
          const firstId = Array.from(ts.selectedIds)[0];
          attemptMeldToTable(ts, masaDizi, firstId);
        }
        return;
      }

      case 'takeTableOkey': {
        if (!ts || !isTablePlayerMode(ts)) return;
        const masaDizi = intent.masaDizi;
        if (!Number.isInteger(masaDizi)) return;
        if (intent.tasId !== undefined && intent.tasId !== null) {
          attemptTakeTableOkey(ts, masaDizi, intent.tasId);
        }
        return;
      }

      case 'ciftMeldDrop': {
        if (!ts || !isTablePlayerMode(ts)) return;
        if (intent.tasId !== undefined && intent.tasId !== null) {
          attemptCiftMeldDrop(ts, intent.targetSeat, intent.tasId);
        }
        return;
      }

      case 'ciftMeldClick': {
        if (!ts || !isTablePlayerMode(ts)) return;
        attemptCiftMeldClick(ts, intent.targetSeat);
        return;
      }

      case 'cancelCiftMeld': {
        if (!ts || !ts.pendingCiftMeld) return;
        ts.pendingCiftMeld = null;
        markTableDirtyAndRender(ts);
        return;
      }

      case 'drawDeck': {
        if (!ts || !canTableDrawNow(ts)) return;
        // Sürükle-bırakta hedef yuva hatırlanır; tıklamada (toSlot yok) eski davranış
        setDrawTarget(ts, intent.toSlot, null);
        sendHamle('DestedenCek');
        return;
      }

      case 'takeLeft': {
        if (!ts || !canTableDrawNow(ts) || ts.gorunum.soldan_geri_birakti) return;
        const leftSeat = (ts.gorunum.oyuncu + 3) % 4;
        const leftTop = ts.gorunum.masa.son_atiklar[leftSeat];
        if (!leftTop) return;
        setDrawTarget(ts, intent.toSlot, leftTop.id);
        sendHamle('SoldanAl');
        return;
      }

      case 'passEmptyDeck': {
        if (!ts || !canTableDrawNow(ts) || ts.gorunum.masa.deste_sayisi !== 0) return;
        sendHamle('SoldanAlma');
        return;
      }

      case 'returnLeft': {
        if (!ts || !isTablePlayerMode(ts) || !ts.gorunum.soldan_geri_birakabilir) return;
        sendHamle('SoldanGeriBirak');
        return;
      }

      case 'sortSeri': {
        if (!ts || !isTablePlayerMode(ts)) return;
        ts.rackSlots = sortRackAsSeri(ts.gorunum.el, ts.gorunum.masa.okey);
        scheduleRackLayoutSend(ts);
        markTableDirtyAndRender(ts);
        return;
      }

      case 'sortCift': {
        if (!ts || !isTablePlayerMode(ts)) return;
        ts.rackSlots = sortRackAsCift(ts.gorunum.el, ts.gorunum.masa.okey);
        scheduleRackLayoutSend(ts);
        markTableDirtyAndRender(ts);
        return;
      }

      case 'clearSelection': {
        clearSelection();
        return;
      }

      case 'openMelds': {
        if (ts) handleOpenMelds(ts);
        return;
      }

      case 'newMeld': {
        if (ts) handleNewMeld(ts);
        return;
      }

      case 'readyNextHand': {
        if (!ts || myTableId !== ts.id || mySeat === null || !ts.roundEndInfo) return;
        if (ts.roundEndInfo.hazir[mySeat]) return;
        ts.roundEndInfo.hazir[mySeat] = true;
        send({ t: 'okey_hazir', masa: ts.id });
        markTableDirtyAndRender(ts);
        return;
      }

      case 'toggleScorebook': {
        scorebookCollapsed = !scorebookCollapsed;
        if (ts) markTableDirtyAndRender(ts);
        else render();
        return;
      }

      case 'flipTile': {
        if (!ts || !isTablePlayerMode(ts)) return;
        const tasId = intent.tasId;
        if (!getHandMap(ts).has(tasId)) return;
        if (!ts.gorunum || !ts.gorunum.masa || ts.gorunum.masa.durum !== 'DevamEdiyor') return;
        if (ts.defter && ts.defter.oyun_bitti) return;
        const nextKapali = !ts.kapaliTaslar.has(tasId);
        if (nextKapali) ts.kapaliTaslar.add(tasId);
        else ts.kapaliTaslar.delete(tasId);
        send({ t: 'tas_cevir', masa: ts.id, tas: tasId, kapali: nextKapali });
        markTableDirtyAndRender(ts);
        return;
      }

      case 'kickYanci': {
        if (!ts || myTableId !== ts.id || mySeat === null) return;
        if (!ts.yanci || ts.yanci.seat !== mySeat) return;
        send({ t: 'yanci_kaldir' });
        return;
      }

      case 'stand': {
        requestStand();
        return;
      }

      case 'stopSpectating': {
        if (myYanciSeat !== null) {
          onStand?.();
          return;
        }
        setSpectating(false);
        return;
      }

      case 'setTakimli': {
        if (!ts) return;
        ts.selectedTakimli = Boolean(intent.takimli);
        markTableDirtyAndRender(ts);
        return;
      }

      case 'restartGame': {
        if (ts && myTableId === ts.id && mySeat === 0 && ts.lobbySeats.every(Boolean)) {
          send({ t: 'okey_start', masa: ts.id, takimli: Boolean(ts.selectedTakimli) });
        }
        return;
      }

      default:
        return;
    }
  }

  function isEditableElementFocused() {
    if (typeof document === 'undefined') return false;
    const el = document.activeElement;
    if (!el) return false;
    const tag = el.tagName;
    return (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      Boolean(el.isContentEditable)
    );
  }

  function handleShortcut(code) {
    if (hasOpenModal() || hud.isRulesPanelOpen() || isEditableElementFocused()) return false;
    // Enter odaktaki düğmenin kendi tıklamasını ezmesin
    if (
      (code === 'Enter' || code === 'NumpadEnter') &&
      typeof document !== 'undefined' &&
      document.activeElement &&
      document.activeElement.tagName === 'BUTTON'
    ) {
      return false;
    }
    const ts = myTableId !== null ? tables[myTableId] : null;
    if (!ts || !isTablePlayerMode(ts)) return false;

    if (code === 'KeyD') {
      if (!canTableDrawNow(ts)) return false;
      handleIntent({ type: 'drawDeck' }, ts.id);
      return true;
    }

    if (code === 'KeyA') {
      if (!canTableDrawNow(ts) || ts.gorunum.soldan_geri_birakti) return false;
      const leftSeat = (ts.gorunum.oyuncu + 3) % 4;
      if (!ts.gorunum.masa.son_atiklar[leftSeat]) return false;
      handleIntent({ type: 'takeLeft' }, ts.id);
      return true;
    }

    if (code === 'Enter' || code === 'NumpadEnter') {
      if (!canTablePlayNow(ts)) return false;
      const handMap = getHandMap(ts);
      const selectedInHand = Array.from(ts.selectedIds).filter((id) => handMap.has(id));
      if (selectedInHand.length !== 1) return false;
      handleIntent({ type: 'discardSelected' }, ts.id);
      return true;
    }

    return false;
  }

  function hasSelection() {
    const ts = myTableId !== null ? tables[myTableId] : null;
    return Boolean(ts && (ts.selectedIds.size > 0 || ts.pendingCiftMeld !== null));
  }

  function clearSelection() {
    const ts = myTableId !== null ? tables[myTableId] : null;
    if (!ts || (ts.selectedIds.size === 0 && ts.pendingCiftMeld === null)) return false;
    clearSelectionState(ts);
    markTableDirtyAndRender(ts);
    return true;
  }

  function markTableDirtyAndRender(ts) {
    if (ts) ts.vmVersion += 1;
    render();
  }

  function syncHudYanciControls(vm) {
    if (!hudEl) return;
    const meta = hudEl.querySelector('.okey-hud-icons');
    if (!meta) return;

    const existingKick = meta.querySelector('[data-yanci-kaldir]');
    if (existingKick) existingKick.remove();

    if (vm && vm.isYanci) {
      const btns = meta.querySelectorAll('button');
      const lastBtn = btns.length > 0 ? btns[btns.length - 1] : null;
      if (lastBtn && lastBtn.getAttribute('aria-label') === 'İzlemeyi kapat (Q)') {
        lastBtn.title = 'Kalk (Q)';
        lastBtn.setAttribute('aria-label', 'Kalk (Q)');
      }
    }

    if (vm && vm.hasMyYanci) {
      const kickBtn = document.createElement('button');
      kickBtn.type = 'button';
      kickBtn.className = 'okey-btn okey-hud-btn okey-btn-danger';
      kickBtn.style.padding = '3px 8px';
      kickBtn.style.fontSize = '0.72rem';
      kickBtn.setAttribute('data-yanci-kaldir', '1');
      kickBtn.textContent = 'Yancıyı kaldır';
      if (vm.myYanciName) {
        kickBtn.title = `${vm.myYanciName} yancılıktan kaldır`;
      }
      kickBtn.addEventListener('click', () => handleIntent({ type: 'kickYanci' }, vm.tableId));
      const btns = meta.querySelectorAll('button');
      const lastBtn = btns.length > 0 ? btns[btns.length - 1] : null;
      if (lastBtn) meta.insertBefore(kickBtn, lastBtn);
      else meta.appendChild(kickBtn);
    }
  }

  function render() {
    renderScorebook();
    const focused = getFocusedTable();
    if (!focused) {
      hud.update(null);
      rootEl.className = 'hidden';
      rootEl.replaceChildren();
      return;
    }

    const vm = buildViewModel(focused.id);
    hud.update(vm);
    syncHudYanciControls(vm);

    if (vm.phase === 'lobby') {
      renderLobby(focused);
      return;
    }

    rootEl.className = 'hidden';
    rootEl.replaceChildren();
  }

  // --- Dış API ---
  function syncTables({
    myId: nextId,
    myTableId: nextTableId,
    mySeat: nextSeat,
    myYanciTableId: nextYanciTableId = null,
    myYanciSeat: nextYanciSeat = null,
    tableSeats,
    tableYanci = null,
  }) {
    const normalizedTableId =
      Number.isInteger(nextTableId) && nextTableId >= 0 && nextTableId < tables.length
        ? nextTableId
        : null;
    const normalizedSeat =
      normalizedTableId !== null && Number.isInteger(nextSeat) ? nextSeat : null;
    const normalizedYanciTableId =
      Number.isInteger(nextYanciTableId) && nextYanciTableId >= 0 && nextYanciTableId < tables.length
        ? nextYanciTableId
        : null;
    const normalizedYanciSeat =
      normalizedYanciTableId !== null && Number.isInteger(nextYanciSeat) ? nextYanciSeat : null;

    const allSeatsSig = tables
      .map((_, ti) => {
        const seats = (tableSeats && tableSeats[ti]) || [null, null, null, null];
        return seats
          .map((s) => (s ? `${s.id}:${s.name}:${s.away ? 1 : 0}` : '-'))
          .join(',');
      })
      .join('|');
    const allYanciSig = tables
      .map((_, ti) => {
        const y = tableYanci && tableYanci[ti];
        return y ? `${y.id}:${y.seat}:${y.name || ''}` : '-';
      })
      .join('|');
    const sig = `${nextId ?? ''}|${normalizedTableId ?? 'none'}:${normalizedSeat ?? 'none'}|Y:${normalizedYanciTableId ?? 'none'}:${normalizedYanciSeat ?? 'none'}|${allSeatsSig}|${allYanciSig}`;
    if (sig === lastTableSyncSig) return;
    lastTableSyncSig = sig;

    const prevTableId = myTableId;
    const prevSeat = mySeat;
    const prevYanciTableId = myYanciTableId;
    const prevYanciSeat = myYanciSeat;
    myId = nextId;
    myTableId = normalizedTableId;
    mySeat = normalizedSeat;
    myYanciTableId = normalizedYanciTableId;
    myYanciSeat = normalizedYanciSeat;

    for (let ti = 0; ti < tables.length; ti++) {
      const ts = tables[ti];
      const nextSeats = (tableSeats && tableSeats[ti]) || [null, null, null, null];
      ts.lobbySeats = nextSeats.slice(0, 4);
      const nextY = tableYanci && tableYanci[ti] ? { ...tableYanci[ti] } : null;
      ts.yanci = nextY;
      ts.vmVersion += 1;
    }

    if (mySeat !== null || myYanciSeat !== null) {
      spectatingTableId = null;
    }

    if (prevSeat !== null && prevTableId !== null && mySeat === null) {
      // Masadan kalkıldı: yerel seçimi temizle (bozuldu özeti açıksa kullanıcı kapatana dek kalsın)
      const prevTs = tables[prevTableId];
      clearPendingMeldTimers();
      clearRackLayoutSync(prevTs);
      clearSelectionState(prevTs);
      closeModal('confirm');
      if (prevTs && prevTs.role === 'oyuncu') {
        prevTs.role = null;
        prevTs.watchedSeat = null;
        prevTs.gorunum = null;
        prevTs.kapaliTaslar = new Set();
        prevTs.defter = null;
        prevTs.takimli = false;
        prevTs.gameOverInfo = null;
        prevTs.roundEndInfo = null;
        prevTs.siraBitisMs = null;
        prevTs.clockAnchor = null;
        prevTs.dusmus = [false, false, false, false];
        prevTs.adminKaldirdi = [false, false, false, false];
        prevTs.activeHandKey = '';
        prevTs.lastPenalties = null;
        prevTs.penaltyHandKey = '';
        prevTs.vmVersion += 1;
      }
    }

    if (prevYanciSeat !== null && prevYanciTableId !== null && myYanciSeat === null) {
      const prevYTs = tables[prevYanciTableId];
      if (prevYTs && prevYTs.role === 'yanci') {
        prevYTs.role = null;
        prevYTs.watchedSeat = null;
        prevYTs.gorunum = null;
        prevYTs.kapaliTaslar = new Set();
        prevYTs.defter = null;
        prevYTs.takimli = false;
        prevYTs.gameOverInfo = null;
        prevYTs.roundEndInfo = null;
        prevYTs.siraBitisMs = null;
        prevYTs.clockAnchor = null;
        prevYTs.dusmus = [false, false, false, false];
        prevYTs.adminKaldirdi = [false, false, false, false];
        prevYTs.rackSlots = new Array(RACK_SIZE).fill(null);
        prevYTs.lastHandKey = '';
        prevYTs.activeHandKey = '';
        prevYTs.lastPenalties = null;
        prevYTs.penaltyHandKey = '';
        prevYTs.vmVersion += 1;
      }
    }

    if (
      myTableId !== null &&
      mySeat !== null &&
      (prevTableId !== myTableId || prevSeat !== mySeat)
    ) {
      scheduleRackLayoutSend(tables[myTableId]);
    }

    render();
  }

  // Geriye uyum (tek masa imzası)
  function syncTable({ myId: nextId, mySeat: nextSeat, seats }) {
    const tableSeats = tables.map((_, ti) => (ti === 0 ? seats : [null, null, null, null]));
    syncTables({
      myId: nextId,
      myTableId: Number.isInteger(nextSeat) ? 0 : null,
      mySeat: nextSeat,
      tableSeats,
    });
  }

  function handleOkeyDurum(msg) {
    if (!msg || !msg.gorunum || !msg.defter) return;
    const tableId = resolveMessageTableId(msg, 0);
    if (tableId === null) return;
    const ts = tables[tableId];

    if ((myTableId === tableId || myYanciTableId === tableId) && modalKind === 'broken') {
      closeModal('broken');
    }

    ts.role =
      msg.rol ||
      (Array.isArray(msg.gorunum.el)
        ? 'oyuncu'
        : Array.isArray(msg.gorunum.izlenen_el)
          ? 'yanci'
          : 'izleyici');
    ts.watchedSeat =
      ts.role === 'yanci'
        ? Number.isInteger(msg.izlenen)
          ? msg.izlenen
          : Number.isInteger(msg.gorunum.izlenen)
            ? msg.gorunum.izlenen
            : null
        : null;
    ts.gorunum = msg.gorunum;
    const rawKapali = Array.isArray(msg.kapali_taslar)
      ? msg.kapali_taslar
      : Array.isArray(msg.gorunum.kapali_taslar)
        ? msg.gorunum.kapali_taslar
        : [];
    ts.kapaliTaslar = new Set(rawKapali);
    ts.defter = msg.defter;
    ts.takimli = Boolean(
      typeof msg.takimli === 'boolean' ? msg.takimli : msg.defter.takimli
    );
    if (!ts.defter.oyun_bitti) {
      ts.gameOverInfo = null;
    }

    // Geri sayım saat farkı çıpası + düşmüş koltuklar
    if (Number.isFinite(msg.sunucu_ms)) {
      ts.clockAnchor = createClockAnchor(msg.sunucu_ms, performance.now());
    }
    ts.siraBitisMs = Number.isFinite(msg.sira_bitis_ms) ? msg.sira_bitis_ms : null;
    ts.dusmus = Array.isArray(msg.dusmus)
      ? [0, 1, 2, 3].map((i) => Boolean(msg.dusmus[i]))
      : [false, false, false, false];
    ts.adminKaldirdi = Array.isArray(msg.admin_kaldirdi)
      ? [0, 1, 2, 3].map((i) => Boolean(msg.admin_kaldirdi[i]))
      : [false, false, false, false];

    const masa = ts.gorunum.masa;
    if (masa) {
      const gId = Array.isArray(masa.gosterge) ? masa.gosterge[0] : -1;
      const statusFlag = masa.durum === 'DevamEdiyor' ? 'A' : 'B';
      const gecmisLen = Array.isArray(ts.defter.el_gecmisi) ? ts.defter.el_gecmisi.length : 0;
      const aktifEl = ts.defter.aktif_el_no ?? 0;
      const tamamlananEl = ts.defter.tamamlanan_el ?? 0;

      if (masa.durum === 'DevamEdiyor') {
        ts.activeHandKey = `${aktifEl}:${tamamlananEl}:${gecmisLen}:${gId}`;
        ts.roundEndInfo = null;
      } else {
        if (!ts.activeHandKey) {
          ts.activeHandKey = `B:${aktifEl}:${tamamlananEl}:${gecmisLen}:${gId}`;
        }
        ts.siraBitisMs = null;
        ts.pendingCiftMeld = null;
        if (ts.defter.oyun_bitti) {
          ts.roundEndInfo = null;
        } else if (Array.isArray(msg.hazir)) {
          const nextHazir = [0, 1, 2, 3].map((i) => Boolean(msg.hazir[i]));
          if (ts.roundEndInfo) {
            ts.roundEndInfo.hazir = nextHazir;
          } else {
            // El arası yeniden bağlanma: son el kaydından ara kartı oluştur
            const lastRec =
              Array.isArray(ts.defter.el_gecmisi) && ts.defter.el_gecmisi.length > 0
                ? ts.defter.el_gecmisi[ts.defter.el_gecmisi.length - 1]
                : null;
            ts.roundEndInfo = {
              bitis: (lastRec && lastRec.bitis) || (masa.durum && masa.durum.Bitti) || null,
              el_puanlari: lastRec
                ? (lastRec.toplam_puanlar || lastRec.ham_puanlar || [0, 0, 0, 0]).slice(0, 4)
                : [0, 0, 0, 0],
              cezalar: lastRec && Array.isArray(lastRec.cezalar) ? lastRec.cezalar.slice() : [],
              toplamlar: Array.isArray(ts.defter.toplamlar)
                ? ts.defter.toplamlar.slice(0, 4)
                : [0, 0, 0, 0],
              oyuncu_adlari: Array.isArray(ts.defter.oyuncu_adlari)
                ? ts.defter.oyuncu_adlari.slice(0, 4)
                : null,
              hazir: nextHazir,
              oyun_bitti: false,
            };
          }
        }
      }

      if (ts.role === 'oyuncu' && Array.isArray(ts.gorunum.el)) {
        const handKey = `${aktifEl}:${tamamlananEl}:${gecmisLen}:${statusFlag}:${gId}`;
        syncRackWithHand(ts, ts.gorunum.el, handKey);
        scheduleRackLayoutSend(ts);
      } else if (ts.role === 'yanci' && Array.isArray(ts.gorunum.izlenen_el)) {
        const wSeat = ts.watchedSeat ?? 0;
        const handKey = `Y:${wSeat}:${aktifEl}:${tamamlananEl}:${gecmisLen}:${statusFlag}:${gId}`;
        const rawYuvalar = Array.isArray(msg.yuvalar)
          ? msg.yuvalar
          : Array.isArray(ts.gorunum.yuvalar)
            ? ts.gorunum.yuvalar
            : null;
        if (rawYuvalar !== null) {
          ts.yanciServerSlots = true;
          ts.lastHandKey = handKey;
          ts.pendingDrawTarget = null;
          clearSelectionState(ts);
          ts.rackSlots = mergeYanciRackSlots(rawYuvalar, ts.gorunum.izlenen_el, RACK_SIZE);
        } else {
          // Sunucu dizilimi kalktıysa (ör. koltuğa başkası oturdu) varsayılan dizilim yeniden kurulsun
          if (ts.yanciServerSlots) {
            ts.yanciServerSlots = false;
            ts.lastHandKey = '';
          }
          syncRackWithHand(ts, ts.gorunum.izlenen_el, handKey);
        }
      }

      const nextPenalties = Array.isArray(masa.cezalar) ? masa.cezalar : [];
      let newPenalties = [];
      if (ts.lastPenalties === null) {
        ts.penaltyHandKey = ts.activeHandKey;
        ts.lastPenalties = nextPenalties.slice();
      } else if (ts.penaltyHandKey !== ts.activeHandKey) {
        ts.penaltyHandKey = ts.activeHandKey;
        newPenalties = diffPenalties([], nextPenalties);
        ts.lastPenalties = nextPenalties.slice();
      } else {
        newPenalties = diffPenalties(ts.lastPenalties, nextPenalties);
        ts.lastPenalties = nextPenalties.slice();
      }

      const focused = getFocusedTable();
      if (newPenalties.length > 0 && focused && focused.id === ts.id) {
        const localSeat = isTablePlayerMode(ts) ? ts.gorunum.oyuncu : null;
        const names = Array.isArray(ts.defter.oyuncu_adlari) ? ts.defter.oyuncu_adlari : [];
        let hasLocalPenalty = false;
        for (let i = 0; i < newPenalties.length; i++) {
          const ceza = newPenalties[i];
          const isMine = localSeat !== null && ceza.oyuncu === localSeat;
          if (isMine) hasLocalPenalty = true;
          const playerName =
            names[ceza.oyuncu] ||
            (ts.lobbySeats[ceza.oyuncu] && ts.lobbySeats[ceza.oyuncu].name) ||
            `Oyuncu ${ceza.oyuncu + 1}`;
          hud.showPenaltyNotice({
            text: formatPenaltyNotice(ceza, { isMine, playerName }),
            isMine,
          });
        }
        if (hasLocalPenalty) {
          playOkeySound('tick', { volume: 0.85 });
        }
      }
    }

    if (!canTablePlayNow(ts)) {
      ts.pendingCiftMeld = null;
    }

    ts.vmVersion += 1;
    render();
  }

  function handleOkeyElSonu(msg) {
    if (!msg) return;
    const tableId = resolveMessageTableId(msg, myTableId ?? 0);
    if (tableId === null) return;
    const ts = tables[tableId];

    ts.siraBitisMs = null;
    ts.pendingCiftMeld = null;

    if (msg.oyun_bitti) {
      ts.roundEndInfo = null;
    } else {
      ts.roundEndInfo = {
        bitis: msg.bitis || null,
        el_puanlari: Array.isArray(msg.el_puanlari) ? msg.el_puanlari.slice(0, 4) : [0, 0, 0, 0],
        cezalar: Array.isArray(msg.cezalar) ? msg.cezalar.slice() : [],
        toplamlar: Array.isArray(msg.toplamlar) ? msg.toplamlar.slice(0, 4) : [0, 0, 0, 0],
        oyuncu_adlari: Array.isArray(msg.oyuncu_adlari) ? msg.oyuncu_adlari.slice(0, 4) : null,
        hazir: Array.isArray(msg.hazir)
          ? [0, 1, 2, 3].map((i) => Boolean(msg.hazir[i]))
          : [false, false, false, false],
        oyun_bitti: false,
      };
    }

    ts.vmVersion += 1;
    render();
  }

  function handleOkeyBozuldu(msg) {
    if (!msg) return;
    const tableId = resolveMessageTableId(msg, myTableId ?? 0);
    if (tableId === null) return;
    const ts = tables[tableId];

    const message =
      msg.neden === 'admin' ? 'Yönetici oyunu bozdu.' : brokenGameMessage(msg);
    const defter = msg.defter || ts.defter || null;
    const isTakimli = Boolean(ts.takimli || (defter && defter.takimli));
    const wasWatchingOrSeated =
      myTableId === tableId || myYanciTableId === tableId || spectatingTableId === tableId;

    clearTableGameState(ts);
    if (spectatingTableId === tableId) {
      spectatingTableId = null;
    }
    if (wasWatchingOrSeated) {
      showToast(message, 'error');
      openBrokenSummaryModal(message, defter, isTakimli);
    }
    render();
  }

  function handleOkeyHata(msg) {
    const tableId = resolveMessageTableId(msg, myTableId ?? 0);
    const ts = tableId !== null ? tables[tableId] : null;
    clearPendingMeldTimers();
    if (ts) {
      ts.pendingDrawTarget = null;
      ts.pendingCiftMeld = null;
    }
    const text = (msg && msg.mesaj) || 'Geçersiz hamle.';
    showToast(text, 'error');
    if (tableId !== null && tableHasActiveGame(ts)) {
      requestSync(tableId);
    }
  }

  function handleOkeyBitti(msg) {
    if (!msg) return;
    const tableId = resolveMessageTableId(msg, myTableId ?? 0);
    if (tableId === null) return;
    const ts = tables[tableId];
    ts.gameOverInfo = msg;
    ts.roundEndInfo = null;
    ts.siraBitisMs = null;
    if (msg.defter) ts.defter = msg.defter;
    if (typeof msg.takimli === 'boolean') ts.takimli = msg.takimli;
    ts.vmVersion += 1;
    if (myTableId === tableId || myYanciTableId === tableId || spectatingTableId === tableId) {
      const isTakimli = Boolean(ts.takimli || (ts.defter && ts.defter.takimli));
      const wSeat = Number.isInteger(msg.kazanan) ? msg.kazanan : 0;
      const wName = formatPlayerName(msg.kazanan_adi || 'Oyuncu', wSeat, isTakimli);
      showToast(`Oyun bitti! Kazanan: ${wName}`);
    }
    render();
  }

  function handleOkeyIptal(msg) {
    const tableId = resolveMessageTableId(msg, myTableId ?? 0);
    if (tableId === null) return;
    const ts = tables[tableId];
    const reason = (msg && msg.neden) || 'Bir oyuncu masadan ayrıldığı için oyun iptal edildi.';
    const hadGame = tableHasActiveGame(ts);
    const wasWatchingOrSeated =
      myTableId === tableId || myYanciTableId === tableId || spectatingTableId === tableId;
    clearTableGameState(ts);
    if (spectatingTableId === tableId) {
      spectatingTableId = null;
    }
    if (hadGame && wasWatchingOrSeated) {
      showToast(reason, 'error');
    }
    render();
  }

  function resetOnDisconnect() {
    myId = null;
    myTableId = null;
    mySeat = null;
    myYanciTableId = null;
    myYanciSeat = null;
    spectatingTableId = null;
    lastTableSyncSig = '';
    lastScorebookSig = '';
    clearPendingMeldTimers();
    closeModal();
    hud.closeRulesPanel();
    for (let ti = 0; ti < tables.length; ti++) {
      tables[ti].lobbySeats = [null, null, null, null];
      tables[ti].yanci = null;
      tables[ti].selectedTakimli = false;
      clearTableGameState(tables[ti]);
    }
    render();
  }

  function setSpectating(next, tableId) {
    if (!next || mySeat !== null || myYanciSeat !== null) {
      if (spectatingTableId === null) return;
      const prev = tables[spectatingTableId];
      spectatingTableId = null;
      if (prev) prev.vmVersion += 1;
      render();
      return;
    }
    const targetId = Number.isInteger(tableId) ? tableId : 0;
    const ts = getTable(targetId);
    if (!ts || !tableHasActiveGame(ts)) return;
    if (spectatingTableId === targetId) return;
    const prev = spectatingTableId !== null ? tables[spectatingTableId] : null;
    spectatingTableId = targetId;
    if (prev) prev.vmVersion += 1;
    ts.vmVersion += 1;
    render();
  }

  function setScoreIndicator(next) {
    const enabled = Boolean(next);
    if (showScoreIndicator === enabled) return;
    showScoreIndicator = enabled;
    for (let ti = 0; ti < tables.length; ti++) {
      tables[ti].vmVersion += 1;
    }
    render();
  }

  function getTableAdminInfo(tableId) {
    const ts = getTable(tableId);
    if (!ts) {
      return { hasSession: false, ongoing: false, dusmus: [false, false, false, false] };
    }
    return {
      hasSession: tableHasActiveGame(ts),
      ongoing: isGameOngoing(ts),
      dusmus: ts.dusmus.slice(0, 4),
    };
  }

  return {
    syncTables,
    syncTable,
    handleOkeyDurum,
    handleOkeyElSonu,
    handleOkeyBozuldu,
    handleOkeyHata,
    handleOkeyBitti,
    handleOkeyIptal,
    resetOnDisconnect,
    buildViewModel,
    handleIntent,
    handleShortcut,
    hasSelection,
    clearSelection,
    hasActiveGame,
    isGameFinished,
    getTableAdminInfo,
    isYanci: () => myYanciSeat !== null,
    isSpectating: () => spectatingTableId !== null,
    getSpectatingTableId: () => spectatingTableId,
    setSpectating,
    setScoreIndicator,
    resetTeamScorebookPosition: () => scorebookDrag.resetPosition(),
    isOpen,
    hasOpenModal,
    closeModal,
    isRulesPanelOpen: () => hud.isRulesPanelOpen(),
    closeRulesPanel: () => hud.closeRulesPanel(),
    requestStand,
    requestSync,
  };
}
