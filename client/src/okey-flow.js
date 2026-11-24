// 101 Okey V1 Faz 2 saf yardımcı fonksiyonlar (DOM / Three.js bağımlılığı yok; Node'da doğrudan test edilir).

export const DEFAULT_RACK_COLS = 15;

/**
 * 2x15 ıstaka yuvalarından boş yuvayla (ve satır sonuyla) ayrılan ardışık taş bloklarını çıkarır.
 * @param {Array<number | null | undefined>} rackSlots
 * @param {number} [cols=15]
 * @returns {number[][]}
 */
export function extractRackBlocks(rackSlots, cols = DEFAULT_RACK_COLS) {
  if (!Array.isArray(rackSlots) || rackSlots.length === 0) return [];
  const rowWidth = Number.isInteger(cols) && cols > 0 ? cols : DEFAULT_RACK_COLS;
  const blocks = [];
  const totalRows = Math.ceil(rackSlots.length / rowWidth);

  for (let row = 0; row < totalRows; row++) {
    const start = row * rowWidth;
    const end = Math.min(rackSlots.length, start + rowWidth);
    let current = [];

    for (let i = start; i < end; i++) {
      const id = rackSlots[i];
      if (id !== null && id !== undefined) {
        current.push(id);
      } else if (current.length > 0) {
        blocks.push(current);
        current = [];
      }
    }

    if (current.length > 0) {
      blocks.push(current);
    }
  }

  return blocks;
}

/**
 * Sunucu zamanı ile yerel saat (monotonic veya epoch) arasındaki çıpayı oluşturur.
 * @param {number} sunucuMs
 * @param {number} localNowMs
 * @returns {{ serverMs: number, localMs: number } | null}
 */
export function createClockAnchor(sunucuMs, localNowMs) {
  if (!Number.isFinite(sunucuMs) || !Number.isFinite(localNowMs)) return null;
  return { serverMs: sunucuMs, localMs: localNowMs };
}

/**
 * Sunucu ile yerel saat arasındaki farkı (sunucuMs - localNowMs) döndürür.
 * @param {number} sunucuMs
 * @param {number} localNowMs
 * @returns {number}
 */
export function computeClockOffsetMs(sunucuMs, localNowMs) {
  if (!Number.isFinite(sunucuMs) || !Number.isFinite(localNowMs)) return 0;
  return sunucuMs - localNowMs;
}

/**
 * Sıradaki oyuncunun kalan süresini (ms) hesaplar:
 * sira_bitis_ms - (sunucu_ms + yerel geçen süre).
 * @param {number | null | undefined} siraBitisMs
 * @param {{ serverMs: number, localMs: number } | null | undefined} anchor
 * @param {number} localNowMs
 * @returns {number | null}
 */
export function computeRemainingMs(siraBitisMs, anchor, localNowMs) {
  if (!Number.isFinite(siraBitisMs)) return null;
  let estimatedServerNow;
  if (anchor && Number.isFinite(anchor.serverMs) && Number.isFinite(anchor.localMs)) {
    const elapsed = Number.isFinite(localNowMs) ? Math.max(0, localNowMs - anchor.localMs) : 0;
    estimatedServerNow = anchor.serverMs + elapsed;
  } else if (Number.isFinite(localNowMs)) {
    estimatedServerNow = localNowMs;
  } else {
    return null;
  }
  return Math.max(0, siraBitisMs - estimatedServerNow);
}

/**
 * Kalan süreyi tam saniye (yukarı yuvarlanmış) olarak döndürür; süre yoksa null.
 * @param {number | null | undefined} siraBitisMs
 * @param {{ serverMs: number, localMs: number } | null | undefined} anchor
 * @param {number} localNowMs
 * @returns {number | null}
 */
export function computeRemainingSeconds(siraBitisMs, anchor, localNowMs) {
  const ms = computeRemainingMs(siraBitisMs, anchor, localNowMs);
  if (ms === null) return null;
  return Math.ceil(ms / 1000);
}

export function teamOfSeat(seatIdx) {
  return seatIdx % 2 === 0 ? 'A' : 'B';
}

export function formatPlayerName(name, seatIdx, takimli = false) {
  return takimli ? `${name} (${teamOfSeat(seatIdx)})` : name;
}

export function penaltyTypeLabel(tur) {
  switch (tur) {
    case 'IslekTasAtma':
      return 'işlek';
    case 'OkeyAtma':
      return 'okey attı';
    case 'SoldanAlamadi':
      return 'soldan alamadı';
    case 'YetersizAcilis':
      return 'yetersiz';
    case 'SoldanKullanilan':
      return 'soldan kullanılan';
    case 'Islenen':
      return 'işlenen';
    case 'HataliAcma':
      return 'hatalı açma';
    case 'SureAsimi':
      return 'süre aşımı';
    default:
      return 'ceza';
  }
}

export function penaltyLabel(ceza) {
  if (!ceza) return '';
  const sign = ceza.puan > 0 ? '+' : '';
  return `${sign}${ceza.puan} ${penaltyTypeLabel(ceza.tur)}`;
}

export function bitisTypeLabel(bitis) {
  if (!bitis) return 'El bitti';
  if (bitis === 'DesteBitti') return 'Deste bitti';
  if (bitis === 'DortCiftIptal') return '4 oyuncu çift açtı — el iptal';
  if (bitis.OyuncuBitti) {
    switch (bitis.OyuncuBitti.tur) {
      case 'Normal':
        return 'Normal bitiş';
      case 'Okeyle':
        return 'Okeyle bitiş';
      case 'Ciftle':
        return 'Çiftle bitiş';
      case 'CiftleOkeyle':
        return 'Çift + okeyle bitiş';
      case 'Elden':
        return 'Elden bitiş';
      case 'EldenOkeyle':
        return 'Elden + okeyle bitiş';
      default:
        return 'El bitti';
    }
  }
  return 'El bitti';
}

export function bitisSummaryText(bitis, names, takimli = false) {
  if (!bitis) return 'El bitti';
  if (bitis === 'DesteBitti') return 'Deste bitti';
  if (bitis === 'DortCiftIptal') return '4 oyuncu çift açtı — el iptal';
  if (bitis.OyuncuBitti) {
    const k = bitis.OyuncuBitti.kazanan;
    const rawName = (names && names[k]) || `Oyuncu ${k + 1}`;
    const winnerName = formatPlayerName(rawName, k, takimli);
    const turMap = {
      Normal: 'normal',
      Okeyle: 'okeyle',
      Ciftle: 'çiftle',
      CiftleOkeyle: 'çift + okeyle',
      Elden: 'elden',
      EldenOkeyle: 'elden + okeyle',
    };
    const turTxt = turMap[bitis.OyuncuBitti.tur] || '';
    return turTxt ? `${winnerName} eli bitirdi (${turTxt})` : `${winnerName} eli bitirdi`;
  }
  return 'El bitti';
}

export function brokenGameMessage(msg) {
  const name = (msg && msg.oyuncu_adi) || 'Bir oyuncu';
  if (msg && msg.neden === 'sure_asimi') {
    return `${name} süreyi iki kez doldurdu, oyun bozuldu`;
  }
  if (msg && msg.neden === 'baglanti') {
    return `${name} bağlantısı koptu, oyun bozuldu`;
  }
  return `${name} nedeniyle oyun bozuldu`;
}
