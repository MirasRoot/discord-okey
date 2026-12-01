// S2 kahvehane ambiyansı: tamamen kodla (Web Audio) üretilen, dosyasız ve dış kaynaksız arka plan sesi.
// Katmanlar: alçak oda uğultusu (filtreli pembe gürültü), uzak mırıltı (formant benzeri bant geçiren gürültü),
// ara sıra çok kısık bir dem (D + A) ve seyrek, yavaş makam (Hicaz / Uşşak) tınlamaları.
// Ses müzik kanalından geçer: müzik açık/kapalı ve seviye ayarları motorda zaten uygulanır, burada tekrarlanmaz.
// Müzik kapalıyken, seviye 0'ken ya da sekme gizliyken zamanlayıcı durur ve kaynaklar kapatılır (CPU tasarrufu).
// Hiçbir koşulda oyun açılışına hata fırlatmaz.
import { getAudioContext, getChannel, getVolume, isEnabled } from './audio-engine.js';

// --- Seviye ve zamanlama sabitleri ---
// Ambiyans veriyolunun tepe seviyesi (müzik kanalından önce). Katman kazançları bunun altında kalır.
export const AMBIYANS_IC_SEVIYE = 0.9;
export const ILK_GIRIS_SN = 8; // ilk başlangıçta yumuşak açılış
export const DONUS_GIRIS_SN = 3; // sekme dönüşü / müzik yeniden açılınca açılış
export const CIKIS_SN = 0.6; // durdururken kısma süresi
export const TIK_MS = 500; // zamanlayıcı aralığı
export const ILERI_BAKIS_SN = 1.5; // olayları bu kadar ileriye planla

const KATMAN = Object.freeze({
  uguldu: 0.32, // oda uğultusu (pembe gürültü, 380 Hz alçak geçiren)
  mirilti: 0.14, // her mırıltı sesi için tepe
  dem: 0.022, // dem osilatörlerinin her biri
  tini: 0.2, // tınlama (pluck) tepe genliği
  yanki: 0.3, // tınlamaların gecikme hattına gönderimi
});

// --- Makamlar (sent cinsinden, bir oktav) ---
// Hicaz: D Eb F# G A Bb C D (artık ikili 2-3 arası). Uşşak: D E(koma bemol) F G A Bb C D.
export const MAKAMLAR = Object.freeze({
  hicaz: Object.freeze([0, 112, 386, 498, 702, 792, 996]),
  ussak: Object.freeze([0, 150, 294, 498, 702, 792, 996]),
});
export const TONIK_HZ = 146.83; // D3
// Durak (0), güçlü (4) ve üst durak (7) dereceleri cümle sonlarında çekim merkezi
const DURAKLAR = [0, 4, 7];
const MIN_DERECE = -3; // A2
const MAX_DERECE = 11; // A4

// [0,1) rastgele kaynağı; testlerde tohumlu üreteç verilebilir
export function tohumluRastgele(tohum = 1) {
  let s = tohum >>> 0 || 1;
  return () => {
    // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function aralik(rnd, min, max) {
  return min + (max - min) * rnd();
}

// Makam derecesini (negatif ve oktav üstü dahil) frekansa çevirir
export function dereceFrekansi(makam, derece, tonikHz = TONIK_HZ) {
  const dizi = MAKAMLAR[makam] || MAKAMLAR.hicaz;
  const n = dizi.length;
  const d = Math.round(Number(derece) || 0);
  const oktav = Math.floor(d / n);
  const idx = ((d % n) + n) % n;
  const sent = oktav * 1200 + dizi[idx];
  return tonikHz * Math.pow(2, sent / 1200);
}

// Bir sonraki dereceyi seçer: çoğunlukla adım adım, ara sıra üçlü sıçrama; aralık dışına çıkmaz
export function sonrakiDerece(onceki, rnd) {
  const r = rnd();
  let adim;
  if (r < 0.36) adim = -1;
  else if (r < 0.72) adim = 1;
  else if (r < 0.82) adim = 0;
  else if (r < 0.91) adim = -2;
  else adim = 2;
  let d = onceki + adim;
  if (d < MIN_DERECE) d = MIN_DERECE + 1;
  if (d > MAX_DERECE) d = MAX_DERECE - 1;
  return d;
}

// Kısa bir taksim cümlesi üretir: 2-5 nota, son nota bir durağa çekilir.
// Dönen notalar: { derece, ofset (sn), hiz (0..1), tremolo (bool) }
export function cumleUret(rnd, { baslangic = 4 } = {}) {
  const adet = 2 + Math.floor(rnd() * 4);
  const notalar = [];
  let d = Math.max(MIN_DERECE, Math.min(MAX_DERECE, Math.round(baslangic)));
  let t = 0;
  for (let i = 0; i < adet; i += 1) {
    if (i > 0) d = sonrakiDerece(d, rnd);
    if (i === adet - 1) {
      // en yakın durağa in
      let enYakin = DURAKLAR[0];
      for (const s of DURAKLAR) if (Math.abs(s - d) < Math.abs(enYakin - d)) enYakin = s;
      d = enYakin;
    }
    notalar.push({
      derece: d,
      ofset: Math.round(t * 1000) / 1000,
      hiz: Math.round(aralik(rnd, 0.55, 1) * 100) / 100,
      tremolo: rnd() < 0.12,
    });
    t += aralik(rnd, 0.38, 0.95) * (i === adet - 2 ? 1.4 : 1); // sondan önceki notada hafif bekleme
  }
  return notalar;
}

// Bölüm (birkaç dakikalık doku) parametreleri: makam, dem var/yok, cümle sıklığı, mırıltı yoğunluğu
export function bolumSec(rnd, oncekiMakam = null) {
  let makam = rnd() < 0.5 ? 'hicaz' : 'ussak';
  if (oncekiMakam && rnd() < 0.6) makam = oncekiMakam; // makam sık değişmesin
  return {
    makam,
    sureSn: aralik(rnd, 90, 180),
    dem: rnd() < 0.55,
    cumleAraligi: [aralik(rnd, 6, 10), aralik(rnd, 14, 24)], // cümleler arası sessizlik [min, max]
    mirildanma: aralik(rnd, 0.55, 1),
  };
}

// Çalma kararı: bağlam açık, intro bitmiş, müzik açık, seviye > 0 ve sekme görünür olmalı
export function ambiyansCalmali({ kilitAcik, introBitti, muzikAcik, seviye, gorunur } = {}) {
  return Boolean(
    kilitAcik && introBitti && muzikAcik && gorunur && typeof seviye === 'number' && seviye > 0
  );
}

// Döngülenebilir pembe gürültü (Paul Kellet). Son `fade` örnek başa harmanlanır: döngü ekleminde tık olmaz.
export function donguluGurultu(uzunluk, fade, rnd) {
  const n = Math.max(1, Math.floor(uzunluk));
  const f = Math.max(0, Math.min(Math.floor(fade), n));
  const ham = new Float32Array(n + f);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let tepe = 0;
  for (let i = 0; i < ham.length; i += 1) {
    const w = rnd() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    const v = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    ham[i] = v;
    const a = Math.abs(v);
    if (a > tepe) tepe = a;
  }
  const out = new Float32Array(n);
  const olcek = tepe > 0 ? 0.9 / tepe : 0;
  for (let i = 0; i < n; i += 1) out[i] = ham[i] * olcek;
  // Başlangıcı, döngü sonunun devamıyla eşit güçte harmanla: out[n-1] -> out[0] geçişi süreklidir
  for (let i = 0; i < f; i += 1) {
    const x = (i + 0.5) / f;
    const gir = Math.sin((x * Math.PI) / 2);
    const cik = Math.cos((x * Math.PI) / 2);
    out[i] = out[i] * gir + ham[n + i] * olcek * cik;
  }
  return out;
}

// --- Ses grafiği yardımcıları (en iyi çabayla; hata dışarı sızmaz) ---
function rampaHedef(param, hedef, t, sn) {
  try {
    // Chromium'da .value o anki otomasyon değerini verir: rampa bulunduğu yerden, sıçramadan başlar
    const simdiki = param.value;
    param.cancelScheduledValues(t);
    param.setValueAtTime(simdiki, t);
    param.linearRampToValueAtTime(hedef, t + Math.max(0.01, sn));
  } catch {
    try {
      param.value = hedef;
    } catch {
      // yoksay
    }
  }
}

function dur(kaynak, t) {
  try {
    kaynak.stop(t);
  } catch {
    // zaten durmuş
  }
}

function kopar(dugum) {
  try {
    dugum.disconnect();
  } catch {
    // zaten kopuk
  }
}

// Ana denetleyici. Bağımlılıklar testte sahte bağlam/zamanlayıcı ile değiştirilebilir.
export function createAmbiyans(deps = {}) {
  const getCtx = deps.getContext || getAudioContext;
  const getCikis = deps.getOutput || (() => getChannel('music'));
  const muzikAcikMi = deps.isMusicOn || (() => isEnabled('music'));
  // Ana ses veya müzik seviyesi 0 ise çalmanın anlamı yok: zamanlayıcı durur
  const muzikSeviyesi = deps.getMusicLevel || (() => getVolume('music') * getVolume('master'));
  const gizliMi =
    deps.isHidden ||
    (() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
  const rnd = deps.random || Math.random;
  const zamanla = deps.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const zamanlayiciSil = deps.clearTimer || ((id) => clearTimeout(id));

  let introBittiMi = false;
  let calisiyor = false;
  let ilkKezCaldi = false;
  let tikId = null;
  let grafik = null; // { bus, kaynaklar[], dugumler[], mirilti[], dem, yanki }
  let bolum = null;
  let bolumBitis = 0;
  let sonrakiCumle = 0;
  let sonDerece = 4;
  let gurultuTampon = null;
  let dinlenenCtx = null;
  let jestKurulu = false;
  let gorunurlukKurulu = false;

  function kilitAcikMi() {
    const c = getCtx();
    return Boolean(c && c.state === 'running');
  }

  function gurultuTamponu(c) {
    if (gurultuTampon && gurultuTampon.sampleRate === c.sampleRate) return gurultuTampon;
    const sr = c.sampleRate || 48000;
    const uzunluk = Math.floor(sr * 5);
    const veri = donguluGurultu(uzunluk, Math.floor(sr * 0.25), rnd);
    const buf = c.createBuffer(1, uzunluk, sr);
    if (typeof buf.copyToChannel === 'function') buf.copyToChannel(veri, 0);
    else buf.getChannelData(0).set(veri);
    gurultuTampon = buf;
    return buf;
  }

  function gurultuKaynagi(c, buf, hiz) {
    const s = c.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.playbackRate.value = hiz;
    return s;
  }

  function grafikKur(c, cikis) {
    const t = c.currentTime;
    const dugumler = [];
    const kaynaklar = [];
    const yeni = (d) => {
      dugumler.push(d);
      return d;
    };

    const bus = yeni(c.createGain());
    bus.gain.value = 0;
    bus.connect(cikis);

    const buf = gurultuTamponu(c);

    // 1) Oda uğultusu: çok alçak geçiren pembe gürültü, sabit ve sıcak
    const ugSrc = gurultuKaynagi(c, buf, 1);
    const ugLp = yeni(c.createBiquadFilter());
    ugLp.type = 'lowpass';
    ugLp.frequency.value = 380;
    ugLp.Q.value = 0.5;
    const ugG = yeni(c.createGain());
    ugG.gain.value = KATMAN.uguldu;
    ugSrc.connect(ugLp);
    ugLp.connect(ugG);
    ugG.connect(bus);
    kaynaklar.push(ugSrc);

    // 2) Uzak mırıltı: iki bant geçiren gürültü sesi, formant ve şiddet yavaşça gezinir
    const mirilti = [];
    for (let i = 0; i < 2; i += 1) {
      const src = gurultuKaynagi(c, buf, i === 0 ? 0.93 : 1.07);
      const bp = yeni(c.createBiquadFilter());
      bp.type = 'bandpass';
      bp.frequency.value = i === 0 ? 420 : 640;
      bp.Q.value = 1.4;
      const g = yeni(c.createGain());
      g.gain.value = 0;
      src.connect(bp);
      bp.connect(g);
      g.connect(bus);
      kaynaklar.push(src);
      mirilti.push({ bp, g, sonraki: t + i * 0.9 });
    }

    // 3) Dem: D2 + A2, alçak geçiren, ancak bölüm isterse duyulur
    const demLp = yeni(c.createBiquadFilter());
    demLp.type = 'lowpass';
    demLp.frequency.value = 320;
    const demG = yeni(c.createGain());
    demG.gain.value = 0;
    demLp.connect(demG);
    demG.connect(bus);
    for (const [hz, detune] of [
      [TONIK_HZ * 0.5, -4],
      [TONIK_HZ * 0.5 * 1.5, 3],
    ]) {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = hz;
      o.detune.value = detune;
      const og = yeni(c.createGain());
      og.gain.value = KATMAN.dem;
      o.connect(og);
      og.connect(demLp);
      kaynaklar.push(o);
    }

    // 4) Tınlamalar için yankı: kısa geri beslemeli gecikme + yumuşatıcı süzgeç (konvolüsyondan ucuz)
    const yankiGiris = yeni(c.createGain());
    yankiGiris.gain.value = KATMAN.yanki;
    const gecikme = yeni(c.createDelay(1));
    gecikme.delayTime.value = 0.34;
    const geriBesleme = yeni(c.createGain());
    geriBesleme.gain.value = 0.3;
    const yankiLp = yeni(c.createBiquadFilter());
    yankiLp.type = 'lowpass';
    yankiLp.frequency.value = 1600;
    yankiGiris.connect(gecikme);
    gecikme.connect(yankiLp);
    yankiLp.connect(geriBesleme);
    geriBesleme.connect(gecikme);
    yankiLp.connect(bus);

    for (const s of kaynaklar) {
      try {
        s.start(t);
      } catch {
        // yoksay
      }
    }

    return { bus, kaynaklar, dugumler, mirilti, dem: demG, yankiGiris };
  }

  function grafikYik(g, t) {
    if (!g) return;
    for (const s of g.kaynaklar) dur(s, t);
    // Kaynaklar durduktan sonra düğümleri kopar (yankı kuyruğu da kesilsin)
    zamanla(() => {
      for (const s of g.kaynaklar) kopar(s);
      for (const d of g.dugumler) kopar(d);
    }, Math.ceil((CIKIS_SN + 0.2) * 1000));
  }

  function tini(c, g, hz, t, hiz) {
    const tepe = KATMAN.tini * hiz;
    const sure = 1.6 + 1.2 * hiz;
    const o1 = c.createOscillator();
    o1.type = 'triangle';
    o1.frequency.value = hz;
    const o2 = c.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = hz * 2.003; // hafif uyumsuz ikinci kısmi: tel parlaklığı
    const o2g = c.createGain();
    o2g.gain.value = 0.25;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(2600 + 1400 * hiz, t);
    lp.frequency.exponentialRampToValueAtTime(520, t + 0.45);
    const env = c.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(tepe, t + 0.006);
    env.gain.exponentialRampToValueAtTime(tepe * 0.25, t + 0.25);
    env.gain.exponentialRampToValueAtTime(0.0001, t + sure);
    o1.connect(lp);
    o2.connect(o2g);
    o2g.connect(lp);
    lp.connect(env);
    env.connect(g.bus);
    env.connect(g.yankiGiris);
    o1.start(t);
    o2.start(t);
    o1.stop(t + sure + 0.05);
    o2.stop(t + sure + 0.05);
    o1.onended = () => {
      kopar(o1);
      kopar(o2);
      kopar(o2g);
      kopar(lp);
      kopar(env);
    };
  }

  function yeniBolum(t) {
    bolum = bolumSec(rnd, bolum ? bolum.makam : null);
    bolumBitis = t + bolum.sureSn;
    if (grafik) rampaHedef(grafik.dem.gain, bolum.dem ? 1 : 0, t, 12);
  }

  function planla() {
    const c = getCtx();
    if (!c || !grafik) return;
    const simdi = c.currentTime;
    const ufuk = simdi + ILERI_BAKIS_SN;

    if (!bolum || simdi >= bolumBitis) yeniBolum(simdi);

    // Mırıltı: her 1.5-4 sn'de yeni şiddet ve formant hedefi (setTargetAtTime ile yumuşak)
    for (const m of grafik.mirilti) {
      while (m.sonraki < ufuk) {
        const at = Math.max(m.sonraki, simdi);
        const hedef = KATMAN.mirilti * bolum.mirildanma * aralik(rnd, 0.15, 1);
        try {
          m.g.gain.setTargetAtTime(hedef, at, aralik(rnd, 0.5, 1.4));
          m.bp.frequency.setTargetAtTime(aralik(rnd, 300, 900), at, 1.2);
        } catch {
          // yoksay
        }
        m.sonraki = at + aralik(rnd, 1.5, 4);
      }
    }

    // Taksim cümleleri
    if (sonrakiCumle < simdi) sonrakiCumle = simdi + aralik(rnd, 3, 7);
    if (sonrakiCumle < ufuk) {
      const notalar = cumleUret(rnd, { baslangic: sonDerece });
      for (const n of notalar) {
        const hz = dereceFrekansi(bolum.makam, n.derece);
        const at = sonrakiCumle + n.ofset;
        tini(c, grafik, hz, at, n.hiz);
        if (n.tremolo) tini(c, grafik, hz, at + 0.11, n.hiz * 0.6);
        sonDerece = n.derece;
      }
      const son = notalar[notalar.length - 1];
      const [mn, mx] = bolum.cumleAraligi;
      sonrakiCumle += (son ? son.ofset : 0) + aralik(rnd, mn, mx);
    }
  }

  function tik() {
    tikId = null;
    if (!calisiyor) return;
    try {
      planla();
    } catch (err) {
      console.debug('ambiyans planlama hatası', err && err.name);
    }
    if (calisiyor) tikId = zamanla(tik, TIK_MS);
  }

  function baslat() {
    const c = getCtx();
    const cikis = getCikis();
    if (!c || !cikis) return false;
    grafik = grafikKur(c, cikis);
    const t = c.currentTime;
    rampaHedef(grafik.bus.gain, AMBIYANS_IC_SEVIYE, t, ilkKezCaldi ? DONUS_GIRIS_SN : ILK_GIRIS_SN);
    ilkKezCaldi = true;
    bolum = null;
    sonrakiCumle = t + aralik(rnd, 4, 8);
    calisiyor = true;
    yeniBolum(t);
    tik();
    return true;
  }

  function durdur() {
    calisiyor = false;
    if (tikId !== null) {
      zamanlayiciSil(tikId);
      tikId = null;
    }
    const c = getCtx();
    const g = grafik;
    grafik = null;
    if (!g) return;
    const t = c ? c.currentTime : 0;
    rampaHedef(g.bus.gain, 0, t, CIKIS_SN);
    grafikYik(g, t + CIKIS_SN + 0.05);
  }

  function baglamiDinle() {
    const c = getCtx();
    if (!c || c === dinlenenCtx || typeof c.addEventListener !== 'function') return;
    dinlenenCtx = c;
    c.addEventListener('statechange', guncelle);
  }

  function guncelle() {
    try {
      baglamiDinle();
      const calmali = ambiyansCalmali({
        kilitAcik: kilitAcikMi(),
        introBitti: introBittiMi,
        muzikAcik: muzikAcikMi(),
        seviye: muzikSeviyesi(),
        gorunur: !gizliMi(),
      });
      if (calmali && !calisiyor) baslat();
      else if (!calmali && calisiyor) durdur();
      if (dinlenenCtx && jestKurulu && kilitAcikMi()) jestKaldir();
    } catch (err) {
      console.debug('ambiyans güncellenemedi', err && err.name);
    }
    return calisiyor;
  }

  // Bağlam ilk jestte motor tarafından açılır; resume asenkron olduğundan kısa gecikmeyle tekrar bak
  function onJest() {
    zamanla(guncelle, 50);
    zamanla(guncelle, 400);
  }

  function jestKaldir() {
    if (!jestKurulu || typeof window === 'undefined') return;
    jestKurulu = false;
    window.removeEventListener('pointerdown', onJest, true);
    window.removeEventListener('keydown', onJest, true);
  }

  // Tarayıcı olaylarını bağlar (jest, görünürlük). Testlerde çağrılmadan da çalışır.
  function kur() {
    try {
      if (typeof window !== 'undefined' && !jestKurulu) {
        jestKurulu = true;
        window.addEventListener('pointerdown', onJest, { capture: true, passive: true });
        window.addEventListener('keydown', onJest, { capture: true, passive: true });
      }
      if (typeof document !== 'undefined' && !gorunurlukKurulu) {
        gorunurlukKurulu = true;
        document.addEventListener('visibilitychange', guncelle);
      }
      guncelle();
    } catch (err) {
      console.debug('ambiyans kurulamadı', err && err.name);
    }
  }

  function introBitti() {
    introBittiMi = true;
    return guncelle();
  }

  return {
    kur,
    guncelle,
    introBitti,
    calisiyorMu: () => calisiyor,
    durum: () => ({ calisiyor, introBitti: introBittiMi, bolum, planliTik: tikId !== null }),
  };
}
