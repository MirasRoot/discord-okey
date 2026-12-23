// Blackjack istemci saf yardımcıları (DOM / Three.js bağımlılığı yok; Node'da doğrudan test edilir).
// Kurallar: .calisma/blackjack/KURALLAR.md (Miraç onaylı set). Asıl el değeri ve sonuçlar sunucudan gelir;
// buradaki hesaplar yalnız gösterim ve düğme görünürlüğü içindir.
//
// ---------------------------------------------------------------------------------------------
// Sunucu Gorunum TASLAĞI (henüz sunucuda yok; blackjack.rs yazılınca alanlar eşlenecek)
// ---------------------------------------------------------------------------------------------
/**
 * @typedef {{ rutbe: (number|string), renk: string }} BjKartHam
 *   rutbe: 1..13 (1 = As, 11 = Vale, 12 = Kız, 13 = Papaz) ya da 'A','2'..'10','J','Q','K',
 *          'As','Vale','Kiz','Papaz', 'Iki'..'On' gibi enum adları (normalizeRutbe kabul eder).
 *   renk:  'Maca' | 'Kupa' | 'Karo' | 'Sinek' (ya da 'S','H','D','C'; normalizeRenk kabul eder).
 *
 * @typedef {Object} BjElHam
 * @property {BjKartHam[]} kartlar
 * @property {number} toplam      sunucunun hesapladığı en iyi toplam
 * @property {boolean} yumusak    as 11 sayılıyorsa true
 * @property {'Oynuyor'|'Durdu'|'Patladi'|'Blackjack'|'IkiyeKatladi'} durum
 * @property {number} bahis       bu elin bahsi (ikiye katlanınca iki katı)
 *
 * @typedef {Object} BjKoltukHam
 * @property {string} id          oyuncu kimliği
 * @property {string} ad
 * @property {number} fis         masadaki bahisler DÜŞÜLMÜŞ bakiye
 * @property {number} bahis       bu elin ana bahsi (Bahis aşamasında 0 = henüz koymadı)
 * @property {number|null} sigorta null = karar verilmedi, 0 = almadı, >0 = alınan sigorta
 * @property {BjElHam[]} eller    bölünmemişse 1, bölünmüşse 2 el; el dışındaysa []
 * @property {number|null} son_net son elin net sonucu (+/- fiş), Odeme aşamasında dolu
 * @property {boolean} [ayrildi]  el ortasında kalktıysa true (el bitene kadar koltuk dolu tutulur)
 *
 * @typedef {Object} BjGorunumHam
 * @property {'Bahis'|'Dagitim'|'Sigorta'|'OyuncuSirasi'|'Krupiye'|'Odeme'} asama
 * @property {{koltuk:number, el:number}|null} sira
 * @property {{kartlar: Array<BjKartHam|null>, toplam: number|null}} krupiye  null kart = kapalı kart
 * @property {Array<BjKoltukHam|null>} koltuklar  5 koltuk (0 = krupiyenin solu)
 * @property {number} kalan_kart  ayakkabıda kalan kart
 * @property {{min_bahis:number, max_bahis:number}} ayarlar
 * @property {number} [bitis_ms]  TASLAK EKİ: aşama/karar süresinin bittiği sunucu anı (ms)
 * @property {number} [sunucu_ms] TASLAK EKİ: görünüm gönderildiğindeki sunucu saati (ms)
 */
// ---------------------------------------------------------------------------------------------

import { computeRemainingSeconds, createClockAnchor } from './okey-flow.js';

export { computeRemainingSeconds, createClockAnchor };

export const KOLTUK_SAYISI = 5;
export const FIS_DEGERLERI = [10, 25, 100, 500];
// Masada çizilen fişler: bahis fişleri + yalnız sigorta (1/2) ve 3:2 ödemede çıkan küsurat için 5 ve 1.
// Sona eklenir; atlas hücresi bu sıraya bağlıdır.
export const FIS_CIZIM_DEGERLERI = [...FIS_DEGERLERI, 5, 1];
const FIS_AYRISTIRMA = [...FIS_CIZIM_DEGERLERI].sort((a, b) => b - a);
export const BJ_AYAR = Object.freeze({
  minBahis: 10,
  maxBahis: 500,
  baslangicFis: 1000,
  bahisSureSn: 15,
  kararSureSn: 20,
  desteSayisi: 6,
});

export const ASAMALAR = ['Bahis', 'Dagitim', 'Sigorta', 'OyuncuSirasi', 'Krupiye', 'Odeme'];
export const EL_DURUMLARI = ['Oynuyor', 'Durdu', 'Patladi', 'Blackjack', 'IkiyeKatladi'];

export const HAMLE = Object.freeze({
  kartCek: 'KartCek',
  dur: 'Dur',
  ikiyeKatla: 'IkiyeKatla',
  bol: 'Bol',
});

export const ETIKET = Object.freeze({
  kartCek: 'Kart çek',
  dur: 'Dur',
  ikiyeKatla: 'İkiye katla',
  bol: 'Böl',
  sigorta: 'Sigorta',
  patladin: 'Patladın',
  berabere: 'Berabere',
  blackjack: 'Blackjack!',
  kazandin: 'Kazandın',
  kaybettin: 'Kaybettin',
  krupiye: 'Krupiye',
  ayrildi: 'Ayrıldı',
});

// Klavye kısayolları (küçük harf) -> hamle + görünürlük anahtarı
export const KISAYOLLAR = Object.freeze({
  h: { hamle: HAMLE.kartCek, dugme: 'kartCek' },
  s: { hamle: HAMLE.dur, dugme: 'dur' },
  d: { hamle: HAMLE.ikiyeKatla, dugme: 'ikiyeKatla' },
  p: { hamle: HAMLE.bol, dugme: 'bol' },
});

// --- Kart normalizasyonu ---

export const RENKLER = ['Maca', 'Kupa', 'Karo', 'Sinek'];
export const KIRMIZI_RENKLER = new Set(['Kupa', 'Karo']);
export const RUTBE_KISA = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

const RUTBE_ADLARI = {
  a: 1, as: 1, ace: 1, bir: 1,
  iki: 2, uc: 3, 'üç': 3, dort: 4, 'dört': 4, bes: 5, 'beş': 5, alti: 6, 'altı': 6,
  yedi: 7, sekiz: 8, dokuz: 9, on: 10,
  j: 11, vale: 11, jack: 11, bacak: 11,
  q: 12, kiz: 12, 'kız': 12, queen: 12,
  k: 13, papaz: 13, king: 13, rua: 13,
};

const RENK_ADLARI = {
  maca: 'Maca', 'maça': 'Maca', s: 'Maca', spades: 'Maca', '♠': 'Maca',
  kupa: 'Kupa', h: 'Kupa', hearts: 'Kupa', '♥': 'Kupa',
  karo: 'Karo', d: 'Karo', diamonds: 'Karo', '♦': 'Karo',
  sinek: 'Sinek', c: 'Sinek', clubs: 'Sinek', '♣': 'Sinek',
};

/** Rütbeyi 1..13'e çevirir (1 = As); tanınmazsa null. */
export function normalizeRutbe(r) {
  if (Number.isInteger(r)) return r >= 1 && r <= 13 ? r : null;
  if (typeof r !== 'string') return null;
  const t = r.trim().toLocaleLowerCase('tr');
  if (/^\d+$/.test(t)) {
    const n = Number(t);
    return n >= 1 && n <= 13 ? n : null;
  }
  if (Object.hasOwn(RUTBE_ADLARI, t)) return RUTBE_ADLARI[t];
  const t2 = t.replace(/ı/g, 'i');
  return Object.hasOwn(RUTBE_ADLARI, t2) ? RUTBE_ADLARI[t2] : null;
}

/** Rengi 'Maca'|'Kupa'|'Karo'|'Sinek' biçimine çevirir; tanınmazsa null. */
export function normalizeRenk(c) {
  if (typeof c !== 'string') return null;
  const t = c.trim().toLocaleLowerCase('tr');
  if (Object.hasOwn(RENK_ADLARI, t)) return RENK_ADLARI[t];
  const t2 = t.replace(/ç/g, 'c').replace(/ı/g, 'i');
  return Object.hasOwn(RENK_ADLARI, t2) ? RENK_ADLARI[t2] : null;
}

/** Kartı { rutbe: 1..13, renk } biçimine çevirir; kapalı ya da geçersiz kart null. */
export function normalizeKart(k) {
  if (!k || typeof k !== 'object') return null;
  const rutbe = normalizeRutbe(k.rutbe);
  const renk = normalizeRenk(k.renk);
  if (rutbe === null || renk === null) return null;
  return { rutbe, renk };
}

export function renkKirmiziMi(renk) {
  return KIRMIZI_RENKLER.has(normalizeRenk(renk));
}

export function kartMetni(k) {
  const n = normalizeKart(k);
  if (!n) return '?';
  const simge = { Maca: '♠', Kupa: '♥', Karo: '♦', Sinek: '♣' }[n.renk];
  return `${RUTBE_KISA[n.rutbe]}${simge}`;
}

// --- El değeri ---

/** Kartın sayım değeri (as 1; J/Q/K 10). */
export function kartDegeri(rutbe) {
  const r = normalizeRutbe(rutbe);
  if (r === null) return 0;
  return r >= 10 ? 10 : r;
}

/**
 * El değeri (gösterim için). Kapalı (null) kartlar sayılmaz.
 * @param {Array<BjKartHam|null>} kartlar
 * @param {{bolunmus?: boolean}} [opts] bölünmüş elde as+10 blackjack sayılmaz
 * @returns {{toplam:number, yumusak:boolean, blackjack:boolean, patladi:boolean, gizli:number}}
 */
export function elDegeri(kartlar, opts = {}) {
  const list = Array.isArray(kartlar) ? kartlar : [];
  let toplam = 0;
  let asSayisi = 0;
  let gizli = 0;
  let acik = 0;
  for (const k of list) {
    const n = normalizeKart(k);
    if (!n) {
      gizli += 1;
      continue;
    }
    acik += 1;
    toplam += kartDegeri(n.rutbe);
    if (n.rutbe === 1) asSayisi += 1;
  }
  let yumusak = false;
  if (asSayisi > 0 && toplam + 10 <= 21) {
    toplam += 10;
    yumusak = true;
  }
  const blackjack = !opts.bolunmus && gizli === 0 && acik === 2 && toplam === 21;
  return { toplam, yumusak, blackjack, patladi: toplam > 21, gizli };
}

/** "7/17" (yumuşak), "15", "Blackjack!" ya da "24" biçiminde kısa değer metni. */
export function elDegerMetni(deger) {
  if (!deger) return '';
  if (deger.blackjack) return ETIKET.blackjack;
  if (deger.yumusak && deger.toplam < 21) return `${deger.toplam - 10}/${deger.toplam}`;
  return String(deger.toplam);
}

// --- Görünüm normalizasyonu ---

function sayi(v, varsayilan = 0) {
  return Number.isFinite(v) ? v : varsayilan;
}

const MAX_EL_KART = 22;
const MAX_EL_SAYISI = 4;

function normalizeEl(el, bolunmus) {
  const kartlar = Array.isArray(el?.kartlar) ? el.kartlar.slice(0, MAX_EL_KART).map(normalizeKart) : [];
  const hesap = elDegeri(kartlar, { bolunmus });
  const durum = EL_DURUMLARI.includes(el?.durum) ? el.durum : 'Oynuyor';
  return {
    kartlar,
    toplam: Number.isFinite(el?.toplam) ? el.toplam : hesap.toplam,
    yumusak: typeof el?.yumusak === 'boolean' ? el.yumusak : hesap.yumusak,
    durum,
    bahis: sayi(el?.bahis),
  };
}

function normalizeKoltuk(k) {
  if (!k || typeof k !== 'object') return null;
  const ham = Array.isArray(k.eller) ? k.eller.slice(0, MAX_EL_SAYISI) : [];
  const bolunmus = ham.length > 1;
  return {
    id: k.id == null ? '' : String(k.id),
    ad: typeof k.ad === 'string' && k.ad ? k.ad : 'Oyuncu',
    fis: sayi(k.fis),
    bahis: sayi(k.bahis),
    sigorta: Number.isFinite(k.sigorta) ? k.sigorta : null,
    eller: ham.map((e) => normalizeEl(e, bolunmus)),
    son_net: Number.isFinite(k.son_net) ? k.son_net : null,
    ayrildi: Boolean(k.ayrildi),
  };
}

/**
 * Sunucu görünümünü güvenli istemci modeline çevirir (eksik alanlar varsayılanla doldurulur).
 * @param {BjGorunumHam|null|undefined} g
 */
export function gorunumuNormalizeEt(g) {
  const src = g && typeof g === 'object' ? g : {};
  const koltuklar = [];
  for (let i = 0; i < KOLTUK_SAYISI; i++) {
    koltuklar.push(normalizeKoltuk(Array.isArray(src.koltuklar) ? src.koltuklar[i] : null));
  }
  const kk = Array.isArray(src.krupiye?.kartlar) ? src.krupiye.kartlar.slice(0, MAX_EL_KART).map(normalizeKart) : [];
  const kHesap = elDegeri(kk);
  const sira =
    src.sira && Number.isInteger(src.sira.koltuk)
      ? { koltuk: src.sira.koltuk, el: Number.isInteger(src.sira.el) ? src.sira.el : 0 }
      : null;
  const min = sayi(src.ayarlar?.min_bahis, BJ_AYAR.minBahis);
  const max = sayi(src.ayarlar?.max_bahis, BJ_AYAR.maxBahis);
  return {
    asama: ASAMALAR.includes(src.asama) ? src.asama : 'Bahis',
    sira,
    krupiye: {
      kartlar: kk,
      toplam: Number.isFinite(src.krupiye?.toplam) ? src.krupiye.toplam : kk.length ? kHesap.toplam : null,
    },
    koltuklar,
    kalan_kart: sayi(src.kalan_kart, 0),
    ayarlar: { min_bahis: min, max_bahis: max },
    bitis_ms: Number.isFinite(src.bitis_ms) ? src.bitis_ms : null,
    sunucu_ms: Number.isFinite(src.sunucu_ms) ? src.sunucu_ms : null,
  };
}

/** Oyuncunun oturduğu koltuk (0..4) ya da null. */
export function koltukBul(gorunum, oyuncuId) {
  if (!gorunum || oyuncuId == null) return null;
  const list = Array.isArray(gorunum.koltuklar) ? gorunum.koltuklar : [];
  for (let i = 0; i < list.length; i++) {
    if (list[i] && !list[i].ayrildi && String(list[i].id) === String(oyuncuId)) return i;
  }
  return null;
}

/** Koltuğa yeni oyuncu oturabilir mi? Dolu veya el bitene kadar tutulan (`ayrildi`) koltuk false. */
export function koltukOturulabilirMi(gorunum, koltuk) {
  if (!gorunum || !Number.isInteger(koltuk) || koltuk < 0 || koltuk >= KOLTUK_SAYISI) return false;
  return koltukAl(gorunum, koltuk) === null;
}

function koltukAl(g, i) {
  if (!g || !Number.isInteger(i) || i < 0 || i >= KOLTUK_SAYISI) return null;
  return g.koltuklar?.[i] ?? null;
}

/** Sırası gelen el (yalnız OyuncuSirasi aşamasında). */
export function siradakiEl(g) {
  if (!g || g.asama !== 'OyuncuSirasi' || !g.sira) return null;
  const k = koltukAl(g, g.sira.koltuk);
  return k?.eller?.[g.sira.el] ?? null;
}

export function sigortaMiktari(bahis) {
  return Math.floor(sayi(bahis) / 2);
}

/**
 * Hangi düğmelerin görüneceği. `g` normalize edilmiş görünüm olmalı.
 * - bahis: Bahis aşamasında, oturmuş, henüz bahis koymamış ve fişi en az min bahis
 * - kartCek/dur: OyuncuSirasi'nda sıra bende ve el 'Oynuyor'
 * - ikiyeKatla: + elde tam iki kart ve fiş el bahsine yetiyor (bölünmüş elde de serbest)
 * - bol: + iki kart aynı rütbe, henüz bölünmemiş ve fiş yetiyor
 * - sigorta: yalnız Sigorta aşamasında, elde bahsi olan ve karar vermemiş oyuncuda;
 *   sigortaEvet: fiş bahsin yarısına yetiyor
 * - doldur: fiş min bahisten az ve oyuncu o anda elde değil
 */
export function gorunurDugmeler(g, benimKoltugum) {
  const d = {
    bahis: false,
    kartCek: false,
    dur: false,
    ikiyeKatla: false,
    bol: false,
    sigorta: false,
    sigortaEvet: false,
    doldur: false,
  };
  const k = koltukAl(g, benimKoltugum);
  if (!k || k.ayrildi) return d;
  const min = sayi(g.ayarlar?.min_bahis, BJ_AYAR.minBahis);
  const elde = g.asama !== 'Bahis' && g.asama !== 'Odeme' && k.eller.length > 0;

  if (g.asama === 'Bahis' && k.bahis <= 0 && k.fis >= min) d.bahis = true;

  if (g.asama === 'OyuncuSirasi' && g.sira && g.sira.koltuk === benimKoltugum) {
    const el = k.eller[g.sira.el];
    if (el && el.durum === 'Oynuyor') {
      d.kartCek = true;
      d.dur = true;
      const iki = el.kartlar.length === 2;
      const yeter = el.bahis > 0 && k.fis >= el.bahis;
      d.ikiyeKatla = iki && yeter;
      const a = normalizeKart(el.kartlar[0]);
      const b = normalizeKart(el.kartlar[1]);
      d.bol = iki && yeter && k.eller.length === 1 && Boolean(a && b && a.rutbe === b.rutbe);
    }
  }

  if (g.asama === 'Sigorta' && k.eller.length > 0 && k.bahis > 0 && k.sigorta === null) {
    d.sigorta = true;
    d.sigortaEvet = k.fis >= sigortaMiktari(k.bahis) && sigortaMiktari(k.bahis) > 0;
  }

  if (k.fis < min && !elde && !(g.asama === 'Bahis' && k.bahis > 0)) d.doldur = true;
  return d;
}

/** Klavye tuşundan hamle; düğme görünür değilse null. */
export function kisayolHamlesi(key, dugmeler) {
  if (typeof key !== 'string') return null;
  const k = KISAYOLLAR[key.toLowerCase()];
  if (!k || !dugmeler || !dugmeler[k.dugme]) return null;
  return k.hamle;
}

// --- Bahis fişi toplama ---

function bahisLimiti({ fis, min_bahis, max_bahis } = {}) {
  const max = sayi(max_bahis, BJ_AYAR.maxBahis);
  return Math.min(max, Math.max(0, sayi(fis)));
}

/**
 * Seçili bahse fiş ekler; üst sınır min(max_bahis, fis). Fiş min bahse yetmiyorsa 0.
 * Geçersiz fiş değeri yok sayılır.
 */
export function bahisEkle(mevcut, deger, sinir = {}) {
  const cur = Math.max(0, sayi(mevcut));
  if (!FIS_DEGERLERI.includes(deger)) return cur;
  const min = sayi(sinir.min_bahis, BJ_AYAR.minBahis);
  const limit = bahisLimiti(sinir);
  if (limit < min) return 0;
  return Math.min(cur + deger, limit);
}

/** Bahis gönderilebilir mi: tam sayı, min..max arası ve fişe yetiyor. */
export function bahisGecerli(miktar, sinir = {}) {
  const min = sayi(sinir.min_bahis, BJ_AYAR.minBahis);
  const max = sayi(sinir.max_bahis, BJ_AYAR.maxBahis);
  return (
    Number.isInteger(miktar) && miktar >= min && miktar <= max && miktar <= Math.max(0, sayi(sinir.fis))
  );
}

/** Miktarı fiş değerlerine ayırır (büyükten küçüğe, yığının altından üstüne). */
export function fisAyristir(miktar) {
  // Savunmacı üst sınır: bozuk/aşırı sunucu verisinde sonsuz döngü/OOM engeli
  let kalan = Math.min(100_000, Math.max(0, Math.floor(sayi(miktar))));
  const out = [];
  for (const v of FIS_AYRISTIRMA) {
    while (kalan >= v) {
      out.push(v);
      kalan -= v;
    }
  }
  return out;
}

// --- Etiketler ve sonuçlar ---

export function asamaEtiketi(asama) {
  switch (asama) {
    case 'Bahis':
      return 'Bahisler';
    case 'Dagitim':
      return 'Kartlar dağıtılıyor';
    case 'Sigorta':
      return 'Sigorta';
    case 'OyuncuSirasi':
      return 'Oyuncu sırası';
    case 'Krupiye':
      return 'Krupiye oynuyor';
    case 'Odeme':
      return 'Ödeme';
    default:
      return '';
  }
}

export function durumEtiketi(durum, benim = true) {
  switch (durum) {
    case 'Oynuyor':
      return 'Oynuyor';
    case 'Durdu':
      return benim ? 'Durdun' : 'Durdu';
    case 'Patladi':
      return benim ? ETIKET.patladin : 'Patladı';
    case 'Blackjack':
      return ETIKET.blackjack;
    case 'IkiyeKatladi':
      return benim ? 'İkiye katladın' : 'İkiye katladı';
    default:
      return '';
  }
}

/**
 * Elin krupiyeye karşı sonucu (gösterim/animasyon için; asıl ödeme sunucuda).
 * Krupiyenin kapalı kartı açılmadıysa (patlamış el dışında) null.
 * @returns {'Blackjack'|'Kazandi'|'Kaybetti'|'Berabere'|null}
 */
export function elSonucu(el, krupiye) {
  if (!el) return null;
  const elToplam = Number.isFinite(el.toplam) ? el.toplam : elDegeri(el.kartlar).toplam;
  if (el.durum === 'Patladi' || elToplam > 21) return 'Kaybetti';
  const kk = Array.isArray(krupiye?.kartlar) ? krupiye.kartlar : [];
  if (kk.length < 2 || kk.some((k) => !normalizeKart(k))) return null;
  const kHesap = elDegeri(kk);
  const kToplam = Number.isFinite(krupiye.toplam) ? krupiye.toplam : kHesap.toplam;
  const krupiyeBJ = kk.length === 2 && kToplam === 21;
  const oyuncuBJ = el.durum === 'Blackjack';
  if (oyuncuBJ && krupiyeBJ) return 'Berabere';
  if (oyuncuBJ) return 'Blackjack';
  if (krupiyeBJ) return 'Kaybetti';
  if (kToplam > 21) return 'Kazandi';
  if (elToplam > kToplam) return 'Kazandi';
  if (elToplam < kToplam) return 'Kaybetti';
  return 'Berabere';
}

export function sonucEtiketi(sonuc, el = null) {
  if (el && el.durum === 'Patladi') return ETIKET.patladin;
  switch (sonuc) {
    case 'Blackjack':
      return ETIKET.blackjack;
    case 'Kazandi':
      return ETIKET.kazandin;
    case 'Kaybetti':
      return ETIKET.kaybettin;
    case 'Berabere':
      return ETIKET.berabere;
    default:
      return '';
  }
}

/** "+150 fiş", "−50 fiş" (U+2212), "±0 fiş". */
export function netMetni(n) {
  const v = Math.round(sayi(n));
  if (v > 0) return `+${v} fiş`;
  if (v < 0) return `\u2212${Math.abs(v)} fiş`;
  return '±0 fiş';
}

// --- Sayaç ---

/**
 * Geri sayım bilgisi; görünümde bitis_ms yoksa null.
 * @returns {{saniye:number, toplamSn:number, tur:'bahis'|'karar'|'sigorta'}|null}
 */
export function sayacBilgisi(g, anchor, localNowMs) {
  if (!g || !Number.isFinite(g.bitis_ms)) return null;
  let tur;
  let toplamSn;
  if (g.asama === 'Bahis') {
    tur = 'bahis';
    toplamSn = BJ_AYAR.bahisSureSn;
  } else if (g.asama === 'OyuncuSirasi') {
    tur = 'karar';
    toplamSn = BJ_AYAR.kararSureSn;
  } else if (g.asama === 'Sigorta') {
    tur = 'sigorta';
    toplamSn = BJ_AYAR.kararSureSn;
  } else {
    return null;
  }
  const saniye = computeRemainingSeconds(g.bitis_ms, anchor, localNowMs);
  if (saniye === null) return null;
  return { saniye: Math.min(saniye, toplamSn), toplamSn, tur };
}

// --- Kurallar paneli metinleri (KURALLAR.md onaylı set) ---

export const BJ_NASIL_OYNANIR = [
  'Amaç: 21\'i geçmeden eline krupiyeden yüksek toplam yapmak.',
  'Bahis süresinde fişlere tıklayıp bahsini topla, "Bahsi Koy" ile onayla.',
  'Herkese iki açık kart, krupiyeye bir açık bir kapalı kart dağıtılır.',
  'Sıran gelince Kart çek (H), Dur (S), İkiye katla (D) ya da Böl (P) seç.',
  'Krupiye 16 ve altında çeker, 17 ve üstünde durur; sonra ödeme yapılır.',
  'Fişin biterse "Yeniden doldur" ile 1000 fişle devam edersin.',
];

export const BJ_KURAL_MADDELERI = [
  '6 deste; deste azalınca yeniden karıştırılır.',
  'Kart değerleri: 2-9 yüz değeri, 10/J/Q/K 10, as 1 ya da 11.',
  'Krupiye yumuşak 17\'de de durur (S17); ikiye katlamaz, bölmez.',
  'Krupiyenin açık kartı as ya da 10 ise kapalı karta bakar; blackjack varsa el hemen biter.',
  'Blackjack (ilk iki kart as + 10) 3:2 öder; normal kazanç 1:1; beraberlikte bahis iade.',
  'İkiye katla: herhangi iki kartla, bölünmüş elde de; bahis iki katı, tek kart alınır.',
  'Böl: aynı rütbe çift, bir kez (en çok 2 el); bölünmüş aslar birer kart alır; böl sonrası as + 10 düz 21 sayılır.',
  'Sigorta: krupiyede as açıkken bahsin yarısı kadar, 2:1 öder.',
  'Teslim (surrender) yok.',
  'Oturunca 1000 fiş; bahis en az 10, en çok 500 (fişler 10/25/100/500).',
  'Süreler: bahis 15 sn, karar 20 sn; süre dolunca "Dur" sayılır, bahis koymayan o eli oynamaz.',
  'Bağlantı koparsa el otomatik "Dur" ile oynanır; elin ortasında gelen sonraki elde girer.',
];

// --- Sunucu protokol eşleme yardımcıları (`type` → `t`, `bj_durum` / `bj_hata` dağıtımı) ---

/**
 * blackjack-ui.js callback'inin ürettiği `{ type: 'bj_...', ... }` nesnesini
 * sunucu WS zarfına (`{ t: 'bj_...', ... }`, `type` anahtarı olmadan) çevirir.
 * Geçersiz veya türsüz mesajda null döner.
 */
export function toBlackjackWireMsg(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const { type, t, ...rest } = msg;
  const tag = typeof t === 'string' && t ? t : typeof type === 'string' && type ? type : null;
  if (!tag) return null;
  return { t: tag, ...rest };
}

/**
 * UI `send` callback'ini sarar: her giden blackjack mesajında `type` → `t` dönüşümü yapar.
 */
export function wrapBlackjackSend(send) {
  return (msg) => {
    const wire = toBlackjackWireMsg(msg);
    if (wire && typeof send === 'function') send(wire);
  };
}

/**
 * Sunucudan gelen `bj_durum` ve `bj_hata` mesajlarını 3D masa, HUD ve bildirim katmanına dağıtır.
 * Mesaj işlendiyse true, blackjack dışıysa false döner.
 */
export function handleBlackjackServerMsg(
  msg,
  { table3d = null, ui = null, showToast = null, onGorunum = null } = {}
) {
  if (!msg || typeof msg !== 'object') return false;
  if (msg.t === 'bj_durum') {
    const benim = Number.isInteger(msg.benim_koltugum) ? msg.benim_koltugum : null;
    let gorunum = msg.gorunum ?? null;
    if (gorunum && typeof gorunum === 'object') {
      const needBitis = !Number.isFinite(gorunum.bitis_ms) && Number.isFinite(msg.bitis_ms);
      const needSunucu = !Number.isFinite(gorunum.sunucu_ms) && Number.isFinite(msg.sunucu_ms);
      if (needBitis || needSunucu) {
        gorunum = {
          ...gorunum,
          ...(needBitis ? { bitis_ms: msg.bitis_ms } : null),
          ...(needSunucu ? { sunucu_ms: msg.sunucu_ms } : null),
        };
      }
    }
    if (typeof onGorunum === 'function') {
      onGorunum(gorunum, benim);
    }
    if (table3d && typeof table3d.update === 'function') {
      table3d.update(gorunum, benim);
    }
    if (ui && typeof ui.update === 'function') {
      ui.update(gorunum, benim);
    }
    return true;
  }
  if (msg.t === 'bj_hata') {
    const text =
      typeof msg.mesaj === 'string' && msg.mesaj.trim()
        ? msg.mesaj
        : 'Blackjack işlemi yapılamadı.';
    if (typeof showToast === 'function') {
      showToast(text, 'error');
    }
    return true;
  }
  return false;
}

/**
 * `welcome` (`resumed: true`) sonrası sunucudan `bj_durum` gelmezse bayat istemci
 * blackjack durumunu temizlemek için tek seferlik koruyucu zamanlayıcı oluşturur.
 */
export function createBlackjackResumeGuard({
  onClear,
  delayMs = 1500,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  let timerId = null;

  function cancel() {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  }

  function arm() {
    cancel();
    timerId = setTimer(() => {
      timerId = null;
      if (typeof onClear === 'function') onClear();
    }, delayMs);
  }

  return {
    arm,
    cancel,
    isPending: () => timerId !== null,
  };
}
