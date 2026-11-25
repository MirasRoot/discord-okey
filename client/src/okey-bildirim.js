// 101 Okey ceza bildirimi saf yardımcıları (DOM bağımlılığı yok; Node testlerinde doğrudan kullanılır).

function samePenalty(a, b) {
  if (!a || !b) return false;
  return a.oyuncu === b.oyuncu && a.tur === b.tur && a.puan === b.puan;
}

/**
 * Önceki ve yeni `masa.cezalar` listelerini karşılaştırıp yeni eklenen cezaları döndürür.
 * El değişiminde `prevCezalar` boş dizi (`[]`) verilerek sıfırlanır.
 * @param {Array<{ oyuncu: number, tur: string, puan: number }> | null | undefined} prevCezalar
 * @param {Array<{ oyuncu: number, tur: string, puan: number }> | null | undefined} nextCezalar
 * @returns {Array<{ oyuncu: number, tur: string, puan: number }>}
 */
export function diffPenalties(prevCezalar, nextCezalar) {
  if (!Array.isArray(nextCezalar) || nextCezalar.length === 0) {
    return [];
  }
  if (!Array.isArray(prevCezalar) || prevCezalar.length === 0) {
    return nextCezalar.slice();
  }

  const minLen = Math.min(prevCezalar.length, nextCezalar.length);
  let prefixMatches = true;
  for (let i = 0; i < minLen; i++) {
    if (!samePenalty(prevCezalar[i], nextCezalar[i])) {
      prefixMatches = false;
      break;
    }
  }

  if (prefixMatches) {
    if (nextCezalar.length <= prevCezalar.length) {
      return [];
    }
    return nextCezalar.slice(prevCezalar.length);
  }

  return nextCezalar.slice();
}

/**
 * Ceza türü için Türkçe bildirim başlığını döndürür.
 * @param {string} tur
 * @param {boolean} [isMine=true]
 * @returns {string}
 */
export function penaltyNoticeTypeLabel(tur, isMine = true) {
  switch (tur) {
    case 'HataliAcma':
      return 'Hatalı açma';
    case 'OkeyAtma':
      return isMine ? 'Okey attın' : 'Okey attı';
    case 'IslekTasAtma':
      return isMine ? 'İşlek taş attın' : 'İşlek taş attı';
    case 'SoldanAlamadi':
      return isMine ? 'Soldan alamadın' : 'Soldan alamadı';
    case 'SureAsimi':
      return 'Süre aşımı';
    case 'SoldanKullanilan':
      return 'Soldan kullanılan';
    case 'Islenen':
      return 'İşlenen';
    case 'YetersizAcilis':
      return 'Yetersiz açılış';
    default:
      return 'Ceza';
  }
}

/**
 * Ceza kaydını üst-orta kısa bildirim metnine dönüştürür.
 * @param {{ oyuncu?: number, tur: string, puan: number } | null | undefined} ceza
 * @param {{ isMine?: boolean, playerName?: string }} [options]
 * @returns {string}
 */
export function formatPenaltyNotice(ceza, { isMine = true, playerName = '' } = {}) {
  if (!ceza) return '';
  const label = penaltyNoticeTypeLabel(ceza.tur, isMine);
  const puan = Number.isFinite(ceza.puan) ? ceza.puan : 0;
  const sign = puan > 0 ? '+' : '';
  const core = `${label} ${sign}${puan}`;
  if (isMine) return core;
  const name =
    playerName || (Number.isInteger(ceza.oyuncu) ? `Oyuncu ${ceza.oyuncu + 1}` : 'Oyuncu');
  return `${name}: ${core}`;
}
