// Tavla istemci akışı: saf yardımcılar (DOM / three yok).
//
// Sunucu görünümü Rust `tavla-kural/src/gorunum.rs` `Gorunum` yapısının serde JSON biçimidir:
//   {
//     tahta: [i8; 24],            // mutlak, Beyaz perspektifi indeks 0..23 = Beyaz hane 1..24; + Beyaz, - Siyah
//     bar: [beyaz, siyah],
//     toplanan: [beyaz, siyah],
//     sira: "Beyaz" | "Siyah",
//     zarlar: [a, b] | null,       // Zar(u8, u8) tuple struct
//     kalan_zarlar: [u8, ...],
//     mac_puani: [beyaz, siyah],
//     hedef_puan: u8 | null,
//     mac_kazanani: "Beyaz" | "Siyah" | null,
//     bitis: { kazanan: Renk, puan: u8, tur: "Normal" | "Mars" | "KatmerliMars" } | null,
//   }
// Hamle (hamle.rs) serde biçimi: { kaynak: "Bar" | {Hane: p}, hedef: {Hane: p} | "Topla", zar }.
// Hane numaraları hamlede OYNAYAN oyuncunun kendi perspektifindedir (ev 1..6).
//
// İstemci hamle DOĞRULAMAZ; yalnız niyet üretir. Kural denetimi sunucudadır.

export const BEYAZ = 'Beyaz';
export const SIYAH = 'Siyah';
export const HANE_SAYISI = 24;
export const PUL_SAYISI = 15;

export function renkIndeks(renk) {
  return renk === SIYAH ? 1 : 0;
}

export function rakipRenk(renk) {
  return renk === SIYAH ? BEYAZ : SIYAH;
}

function gecerliRenk(r) {
  return r === BEYAZ || r === SIYAH ? r : null;
}

/** Görüntülenecek perspektif: oyuncunun kendi rengi; izleyici (null) Beyaz perspektifinden bakar. */
export function perspektifRengi(benimRengim) {
  return gecerliRenk(benimRengim) || BEYAZ;
}

/** Mutlak indeks (0..23) → renk perspektifindeki hane (1..24). tahta.rs indeks_to_perspektif ile aynı. */
export function mutlakToPerspektif(renk, indeks) {
  if (!Number.isInteger(indeks) || indeks < 0 || indeks >= HANE_SAYISI) return null;
  return renk === SIYAH ? 24 - indeks : indeks + 1;
}

/** Renk perspektifindeki hane (1..24) → mutlak indeks (0..23). tahta.rs perspektif_to_indeks ile aynı. */
export function perspektifToMutlak(renk, hane) {
  if (!Number.isInteger(hane) || hane < 1 || hane > 24) return null;
  return renk === SIYAH ? 24 - hane : hane - 1;
}

function sayi(v, min, max, varsayilan = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return varsayilan;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function zarDegeri(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 6 ? n : null;
}

/**
 * Sunucu görünümünü istemci modeline çevirir. Haneler bakan oyuncunun perspektifindedir:
 * `haneler[p]` (p = 1..24, indeks 0 kullanılmaz) → { renk, sayi }.
 * @param {object | null | undefined} g Gorunum JSON
 * @param {'Beyaz'|'Siyah'|null} benimRengim
 */
export function gorunumuCevir(g, benimRengim) {
  if (!g || typeof g !== 'object' || !Array.isArray(g.tahta) || g.tahta.length !== HANE_SAYISI) {
    return null;
  }
  const benim = gecerliRenk(benimRengim);
  const persp = perspektifRengi(benim);
  const haneler = new Array(HANE_SAYISI + 1).fill(null);
  haneler[0] = { renk: null, sayi: 0 };
  for (let i = 0; i < HANE_SAYISI; i++) {
    const v = sayi(g.tahta[i], -PUL_SAYISI, PUL_SAYISI);
    const p = mutlakToPerspektif(persp, i);
    haneler[p] = { renk: v > 0 ? BEYAZ : v < 0 ? SIYAH : null, sayi: Math.abs(v) };
  }
  const ikili = (arr) => {
    const a = Array.isArray(arr) ? arr : [];
    return { [BEYAZ]: sayi(a[0], 0, 255), [SIYAH]: sayi(a[1], 0, 255) };
  };
  let zarlar = null;
  if (Array.isArray(g.zarlar) && g.zarlar.length === 2) {
    const a = zarDegeri(g.zarlar[0]);
    const b = zarDegeri(g.zarlar[1]);
    if (a && b) zarlar = [a, b];
  }
  const kalanZarlar = Array.isArray(g.kalan_zarlar)
    ? g.kalan_zarlar.map(zarDegeri).filter((z) => z !== null)
    : [];
  const sira = gecerliRenk(g.sira) || BEYAZ;
  let bitis = null;
  if (g.bitis && typeof g.bitis === 'object' && gecerliRenk(g.bitis.kazanan)) {
    const tur = ['Normal', 'Mars', 'KatmerliMars'].includes(g.bitis.tur) ? g.bitis.tur : 'Normal';
    bitis = { kazanan: g.bitis.kazanan, puan: sayi(g.bitis.puan, 0, 3), tur };
  }
  return {
    perspektif: persp,
    benimRengim: benim,
    haneler,
    bar: ikili(g.bar),
    toplanan: ikili(g.toplanan),
    sira,
    benimSiram: benim !== null && sira === benim && !bitis,
    zarlar,
    kalanZarlar,
    macPuani: ikili(g.mac_puani),
    hedefPuan: g.hedef_puan == null ? null : sayi(g.hedef_puan, 0, 255),
    macKazanani: gecerliRenk(g.mac_kazanani),
    bitis,
  };
}

// ---------------------------------------------------------------------------
// Zar adları
// ---------------------------------------------------------------------------

const CIFT_ADLARI = ['', 'Hep Yek', 'Dubara', 'Dü Se', 'Dört Cihar', 'Dü Beş', 'Düşeş'];
// [büyük][küçük]
const KARMA_ADLARI = {
  2: { 1: 'Yek-i Dü' },
  3: { 1: 'Se Yek', 2: 'Seba-i Dü' },
  4: { 1: 'Cihar-ı Yek', 2: 'Cihar-i Dü', 3: 'Cihar-ü Se' },
  5: { 1: 'Penc-i Yek', 2: 'Penc-i Dü', 3: 'Penc-ü Se', 4: 'Cihar-ü Penc' },
  6: { 1: 'Şeş-i Yek', 2: 'Şeş-i Dü', 3: 'Şeş-ü Se', 4: 'Şeş Cihar', 5: 'Şeş Beş' },
};

/** İki zarın geleneksel Türkçe adı; geçersizse null. Sıra önemsizdir. */
export function zarAdi(a, b) {
  const x = zarDegeri(a);
  const y = zarDegeri(b);
  if (!x || !y) return null;
  if (x === y) return CIFT_ADLARI[x];
  const buyuk = Math.max(x, y);
  const kucuk = Math.min(x, y);
  return KARMA_ADLARI[buyuk][kucuk];
}

// ---------------------------------------------------------------------------
// Hamle niyeti (sürükle-bırak → {kaynak, hedef, zar})
// ---------------------------------------------------------------------------

/** İstemci yeri ('bar' | 1..24) → serde Kaynak. */
export function kaynakJson(kaynak) {
  if (kaynak === 'bar') return 'Bar';
  if (Number.isInteger(kaynak) && kaynak >= 1 && kaynak <= 24) return { Hane: kaynak };
  return null;
}

/** İstemci yeri (1..24 | 'topla') → serde Hedef. */
export function hedefJson(hedef) {
  if (hedef === 'topla') return 'Topla';
  if (Number.isInteger(hedef) && hedef >= 1 && hedef <= 24) return { Hane: hedef };
  return null;
}

function tekrarsiz(zarlar) {
  const out = [];
  for (const z of zarlar || []) {
    const v = zarDegeri(z);
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

/**
 * Sürükle-bırak için kullanılabilecek zar adayları (küçükten büyüğe).
 * Kaynak/hedef oynayan oyuncunun kendi perspektifindedir: kaynak 'bar' | 1..24, hedef 1..24 | 'topla'.
 * - Normal hamle: yalnız tam mesafe eşleşmesi (bar girişi: 25 - hedef).
 * - Toplama: hane p için tam zar p varsa yalnız o; yoksa p'den büyük zarlar, ancak `model`
 *   verilmişse ve p'den daha geride (p+1..6) kendi pulu varsa büyük zar aday değildir.
 * Kural denetimi yapmaz (kapı, bar önceliği, hepsi evde mi): sunucu reddeder.
 * @param {{ kaynak: 'bar'|number, hedef: number|'topla', kalanZarlar: number[], model?: object }} p
 * @returns {number[]}
 */
export function niyetZarAdaylari({ kaynak, hedef, kalanZarlar, model = null }) {
  const zarlar = tekrarsiz(kalanZarlar).sort((a, b) => a - b);
  if (!zarlar.length || kaynakJson(kaynak) === null || hedefJson(hedef) === null) return [];
  if (hedef === 'topla') {
    if (kaynak === 'bar' || kaynak > 6) return [];
    if (zarlar.includes(kaynak)) return [kaynak];
    let buyukler = zarlar.filter((z) => z > kaynak);
    if (buyukler.length && model && model.haneler && model.benimRengim) {
      for (let q = kaynak + 1; q <= 6; q++) {
        const h = model.haneler[q];
        if (h && h.renk === model.benimRengim && h.sayi > 0) {
          buyukler = [];
          break;
        }
      }
    }
    return buyukler;
  }
  const mesafe = kaynak === 'bar' ? 25 - hedef : kaynak - hedef;
  if (mesafe < 1 || mesafe > 6) return [];
  return zarlar.includes(mesafe) ? [mesafe] : [];
}

/**
 * Hamle niyeti üretir: tek aday zar varsa serde Hamle nesnesi, yoksa ya da belirsizse null.
 * Belirsizlikte (ör. toplamada iki büyük zar) UI `niyetZarAdaylari` ile zar seçtirir,
 * sonra `hamleOlustur` çağırır.
 */
export function hamleNiyeti(args) {
  const adaylar = niyetZarAdaylari(args);
  if (adaylar.length !== 1) return null;
  return hamleOlustur(args.kaynak, args.hedef, adaylar[0]);
}

/** Açık zarla serde Hamle oluşturur; geçersiz girdide null. */
export function hamleOlustur(kaynak, hedef, zar) {
  const k = kaynakJson(kaynak);
  const h = hedefJson(hedef);
  const z = zarDegeri(zar);
  if (!k || !h || !z) return null;
  return { kaynak: k, hedef: h, zar: z };
}

// ---------------------------------------------------------------------------
// Tahta yerleşimi (tahta yerel koordinatları, metre). x sağa, z bakana doğru, y yukarı.
// Bakan oyuncunun evi (hane 1..6) sağ altta: alt sıra sağdan sola 1..12, üst sıra soldan sağa 13..24.
// ---------------------------------------------------------------------------

export const TAVLA_OLCU = Object.freeze({
  yarimGenislik: 0.3, // bir yarının iç oyun alanı genişliği
  barGenislik: 0.05,
  icDerinlik: 0.46,
  cerceve: 0.03,
  tabanY: 0.012, // oyun alanı yüzeyi yüksekliği
  cerceveY: 0.038, // çerçeve üst yüksekliği
  haneGenislik: 0.05,
  ucgenBoy: 0.2,
  pulYaricap: 0.0225,
  pulKalinlik: 0.009,
  sira: 5, // bir sırada en çok bu kadar pul yan yana; fazlası üst kata çıkar
  tepsiGenislik: 0.06, // sağdaki toplama yuvası
});

const O = TAVLA_OLCU;

/** Toplam dış ölçü (tepsi hariç). */
export function tahtaDisOlcu() {
  return {
    genislik: O.yarimGenislik * 2 + O.barGenislik + O.cerceve * 2,
    derinlik: O.icDerinlik + O.cerceve * 2,
  };
}

/** Hane sütunu (soldan 0..11) ve satırı ('alt' | 'ust'). */
export function haneSutunu(hane) {
  if (!Number.isInteger(hane) || hane < 1 || hane > 24) return null;
  if (hane <= 12) return { sutun: 12 - hane, satir: 'alt' };
  return { sutun: hane - 13, satir: 'ust' };
}

function sutunX(sutun) {
  const w = O.haneGenislik;
  if (sutun < 6) return -O.barGenislik / 2 - O.yarimGenislik + (sutun + 0.5) * w;
  return O.barGenislik / 2 + (sutun - 6 + 0.5) * w;
}

/**
 * Hane geometrisi: taban merkezi (kenardaki), üçgen tepe yönü (yon: -1 alt satır, +1 üst satır).
 */
export function haneMerkezi(hane) {
  const s = haneSutunu(hane);
  if (!s) return null;
  const x = sutunX(s.sutun);
  const kenarZ = s.satir === 'alt' ? O.icDerinlik / 2 : -O.icDerinlik / 2;
  const yon = s.satir === 'alt' ? -1 : 1;
  return { x, kenarZ, yon, satir: s.satir, sutun: s.sutun };
}

/** Bir hanede k. (0 tabanlı) pulun merkez konumu. 5'ten fazlası yarım adım kaydırılarak üst kata çıkar. */
export function pulKonumu(hane, k) {
  const m = haneMerkezi(hane);
  if (!m || !Number.isInteger(k) || k < 0) return null;
  const cap = O.pulYaricap * 2;
  const kat = Math.floor(k / O.sira);
  const sirada = k % O.sira;
  const kayma = kat % 2 === 1 ? 0.5 : 0;
  const z = m.kenarZ + m.yon * (O.pulYaricap + 0.002 + (sirada + kayma) * cap);
  const y = O.tabanY + O.pulKalinlik / 2 + kat * O.pulKalinlik;
  return { x: m.x, y, z };
}

/** Hanede sayı rozeti gerekir mi (5'ten fazla pul). */
export function rozetGerekli(sayi) {
  return Number.isInteger(sayi) && sayi > O.sira;
}

/** Rozetin konumu: yığının en üstteki pulunun hemen üstünde. */
export function rozetKonumu(hane, sayi) {
  if (!haneMerkezi(hane) || !Number.isInteger(sayi) || sayi < 1) return null;
  const ust = pulKonumu(hane, Math.min(sayi, PUL_SAYISI) - 1);
  return { x: ust.x, y: ust.y + 0.016, z: ust.z };
}

/** Bardaki k. pul: bakanın pulları barın alt yarısında (z>0), rakibinkiler üst yarısında. */
export function barKonumu(benim, k) {
  const cap = O.pulYaricap * 2;
  const kat = Math.floor(k / 4);
  const s = k % 4;
  const z = (benim ? 1 : -1) * (0.035 + O.pulYaricap + s * cap);
  return { x: 0, y: O.cerceveY + O.pulKalinlik / 2 + kat * O.pulKalinlik, z };
}

/** Toplama yuvası merkezi: sağ kenarın dışında; bakanınki alt (z>0), rakibinki üst. */
export function tepsiMerkezi(benim) {
  const { genislik } = tahtaDisOlcu();
  return {
    x: genislik / 2 + O.tepsiGenislik / 2 + 0.006,
    z: (benim ? 1 : -1) * (O.icDerinlik / 4 + 0.005),
    derinlik: O.icDerinlik / 2 - 0.02,
  };
}

/** Toplanan k. pul: tepside dikine (kenarı üstte) dizilir. Döndürme board3d'de. */
export function toplamaKonumu(benim, k) {
  const t = tepsiMerkezi(benim);
  const adim = O.pulKalinlik + 0.0015;
  const bas = t.z - (benim ? -1 : 1) * (t.derinlik / 2 - 0.006);
  const z = bas + (benim ? -1 : 1) * (k * adim);
  return { x: t.x, y: 0.004 + O.pulYaricap, z };
}

/**
 * Modelden yer → pul sayısı listesi üretir (board3d yerleşim ve animasyon farkı için).
 * Anahtar: 'h<p>' | 'bar' | 'top'. Her renk için { anahtar: sayı }.
 */
export function yerSayilari(model) {
  const out = { [BEYAZ]: {}, [SIYAH]: {} };
  if (!model) return out;
  for (let p = 1; p <= 24; p++) {
    const h = model.haneler[p];
    if (h && h.renk && h.sayi > 0) out[h.renk][`h${p}`] = Math.min(h.sayi, PUL_SAYISI);
  }
  for (const r of [BEYAZ, SIYAH]) {
    if (model.bar[r] > 0) out[r].bar = Math.min(model.bar[r], PUL_SAYISI);
    if (model.toplanan[r] > 0) out[r].top = Math.min(model.toplanan[r], PUL_SAYISI);
  }
  return out;
}

/** Yer anahtarı + sıra → konum (bakan renge göre). */
export function yerKonumu(anahtar, k, benimMi) {
  if (anahtar === 'bar') return barKonumu(benimMi, k);
  if (anahtar === 'top') return toplamaKonumu(benimMi, k);
  if (typeof anahtar === 'string' && anahtar[0] === 'h') return pulKonumu(Number(anahtar.slice(1)), k);
  return null;
}

/** Tahta yerel (x, z) noktasının üstündeki yer: { tip: 'hane', hane } | { tip: 'bar' } | { tip: 'toplama' } | null. */
export function noktadakiYer(x, z) {
  const { genislik, derinlik } = tahtaDisOlcu();
  const t = tepsiMerkezi(true);
  if (x > genislik / 2 && x < t.x + O.tepsiGenislik / 2 + 0.03 && Math.abs(z) < derinlik / 2) {
    return { tip: 'toplama' };
  }
  if (Math.abs(x) <= O.barGenislik / 2 && Math.abs(z) < O.icDerinlik / 2) return { tip: 'bar' };
  if (Math.abs(z) > O.icDerinlik / 2) return null;
  const solKenar = -O.barGenislik / 2 - O.yarimGenislik;
  let sutun;
  if (x >= solKenar && x < -O.barGenislik / 2) sutun = Math.floor((x - solKenar) / O.haneGenislik);
  else if (x > O.barGenislik / 2 && x <= O.barGenislik / 2 + O.yarimGenislik) {
    sutun = 6 + Math.floor((x - O.barGenislik / 2) / O.haneGenislik);
  } else return null;
  sutun = Math.max(0, Math.min(11, sutun));
  const hane = z >= 0 ? 12 - sutun : 13 + sutun;
  return { tip: 'hane', hane };
}

/**
 * Sürüklemede bırakılan yer → hamle hedefi: hane numarası | 'topla' | null (bar hedef olamaz).
 * @param {{ tip: string, hane?: number } | null} yer
 */
export function yerdenHedef(yer) {
  if (!yer) return null;
  if (yer.tip === 'toplama') return 'topla';
  if (yer.tip === 'hane' && Number.isInteger(yer.hane)) return yer.hane;
  return null;
}
