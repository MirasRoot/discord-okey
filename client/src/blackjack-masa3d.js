// Blackjack oyun katmanı (3D): mevcut yarım ay masa dekorunun (world.js) ÜSTÜNE konur.
// Keçe üzerinde bahis halkaları, krupiye kart alanı, sigorta yayı, kart ayakkabısı, fiş rafı;
// kart dağıtma / çevirme / toplama ve fiş ödeme animasyonları. Ses yok, yeni ışık yok.
//
// Yerel çerçeve (rotationY = 0 iken world.js ile aynı):
//   orijin = masanın düz kenarının ortası, y = keçe üstü (position.y verilmezse 0.855 varsayılır),
//   krupiye +x tarafında (düz kenar), oyuncular kavisli -x tarafında.
//   Koltuk 0 krupiyenin solunda (+z ucu), koltuk 4 sağında (-z ucu).
//   world.js için önerilen çağrı: position {x: 14.3, y: 0.855, z: 1.0}, rotationY 0.
//
// API: createBlackjackTable3D({THREE, scene, position, rotationY, koltukSayisi}) ->
//   { root, update(gorunum, benimKoltugum), tick(nowMs), dispose(), durum() }

import {
  elSonucu,
  FIS_DEGERLERI,
  fisAyristir,
  gorunumuNormalizeEt,
  KOLTUK_SAYISI,
} from './blackjack-flow.js';
import { arkaUV, FIS_STILI, fisUV, getKartAtlasi, kartUV } from './blackjack-kart.js';

export const KECE_Y = 0.855;
export const KART_W = 0.072;
export const KART_H = 0.1;
export const FIS_R = 0.02;
export const FIS_H = 0.005;
export const HALKA_R = 0.86; // bahis halkası merkezlerinin yarıçapı
export const KART_R = 0.64; // oyuncu kartlarının yarıçapı
export const SIGORTA_R = 0.5;
export const KOLTUK_YAYI = (120 * Math.PI) / 180;

export const KRUPIYE_KART_X = -0.36;
const KRUPIYE_KART_Z0 = -0.12;
const KRUPIYE_KART_ADIM = 0.05;
export const AYAKKABI_POS = { x: -0.2, y: 0, z: -0.55 };
const AYAKKABI_AGZI = { x: -0.295, y: 0.055, z: -0.55 };
const ISKARTA_POS = { x: -0.2, y: 0.03, z: 0.55 };
const RAF_POS = { x: -0.16, y: 0, z: 0 };
const RAF_UST = 0.016;
const RAF_YIGIN_Z = [-0.21, -0.07, 0.07, 0.21];
const RAF_YIGIN_ADET = 10;
const FIS_KAPASITE = 320; // fiş değeri başına en çok örnek

const DAGIT_ARALIK_MS = 220;
const DAGIT_SURE_MS = 420;
const CEVIR_SURE_MS = 450;
const TASI_SURE_MS = 350;
const TOPLA_SURE_MS = 520;
const ODEME_SURE_MS = 600;

function clamp01(t) {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function easeInOut(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAci(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export function koltukAcisi(i, koltukSayisi = KOLTUK_SAYISI) {
  if (koltukSayisi <= 1) return 0;
  return KOLTUK_YAYI / 2 - (i * KOLTUK_YAYI) / (koltukSayisi - 1);
}

/** Koltuk i için r yarıçapında, oyuncunun sağına doğru `yanal` kaydırılmış yerel nokta. */
export function koltukNoktasi(i, r, yanal = 0, koltukSayisi = KOLTUK_SAYISI) {
  const phi = koltukAcisi(i, koltukSayisi);
  const ux = -Math.cos(phi);
  const uz = Math.sin(phi);
  const tx = Math.sin(phi);
  const tz = Math.cos(phi);
  return { x: ux * r + tx * yanal, z: uz * r + tz * yanal, yaw: phi - Math.PI / 2 };
}

function elYanal(h, nEller) {
  if (nEller <= 1) return 0;
  return h === 0 ? 0.06 : -0.06;
}

export function oyuncuKartKonumu(i, h, nEller, j, koltukSayisi = KOLTUK_SAYISI) {
  const p = koltukNoktasi(i, KART_R + j * 0.008, elYanal(h, nEller) - 0.012 + j * 0.024, koltukSayisi);
  return { x: p.x, y: 0.0005 + j * 0.0007, z: p.z, yaw: p.yaw };
}

export function krupiyeKartKonumu(j) {
  return {
    x: KRUPIYE_KART_X,
    y: 0.0005 + j * 0.0007,
    z: KRUPIYE_KART_Z0 + j * KRUPIYE_KART_ADIM,
    yaw: Math.PI / 2,
  };
}

function bahisYiginKonumu(i, h, nEller, koltukSayisi) {
  const p = koltukNoktasi(i, HALKA_R, nEller > 1 ? (h === 0 ? 0.045 : -0.045) : 0, koltukSayisi);
  return { x: p.x, y: 0, z: p.z };
}

function uvAyarla(geo, rect) {
  const uv = geo.attributes.uv;
  if (!geo.userData.baseUv) {
    geo.userData.baseUv = new Float32Array(uv.array);
  }
  const base = geo.userData.baseUv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, lerp(rect.u0, rect.u1, base[i * 2]), lerp(rect.v0, rect.v1, base[i * 2 + 1]));
  }
  uv.needsUpdate = true;
}

export function createBlackjackTable3D({
  THREE,
  scene,
  position = { x: 0, y: KECE_Y, z: 0 },
  rotationY = 0,
  koltukSayisi = KOLTUK_SAYISI,
} = {}) {
  if (!THREE) throw new Error('createBlackjackTable3D: THREE gerekli');
  const N = Number.isInteger(koltukSayisi) && koltukSayisi > 0 ? koltukSayisi : KOLTUK_SAYISI;

  const root = new THREE.Group();
  root.name = 'blackjack-masa3d';
  root.position.set(position.x ?? 0, Number.isFinite(position.y) ? position.y : KECE_Y, position.z ?? 0);
  root.rotation.y = rotationY || 0;
  if (scene) scene.add(root);

  const atlas = getKartAtlasi(THREE);
  const sahipGeo = new Set();
  const sahipMat = new Set();
  const g = (geo) => (sahipGeo.add(geo), geo);
  const m = (mat) => (sahipMat.add(mat), mat);

  // --- Malzemeler ---
  const kartYuzMat = m(
    atlas
      ? new THREE.MeshBasicMaterial({
          map: atlas,
          toneMapped: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -2,
        })
      : new THREE.MeshBasicMaterial({ color: 0xfdfaf2 })
  );
  const kartArkaMat = atlas ? kartYuzMat : m(new THREE.MeshBasicMaterial({ color: 0x8e1f1a }));
  const halkaMat = (renk, opak) =>
    m(new THREE.MeshBasicMaterial({ color: renk, transparent: true, opacity: opak, depthWrite: false }));

  // --- Paylaşılan kart geometrisi (arka yüz) ---
  const arkaGeo = g(new THREE.PlaneGeometry(KART_W, KART_H));
  uvAyarla(arkaGeo, arkaUV());
  arkaGeo.rotateX(Math.PI / 2); // aşağı bakar

  // --- Keçe işaretleri ---
  const isaret = new THREE.Group();
  isaret.name = 'bj-kece-isaretleri';
  root.add(isaret);

  const halkalar = [];
  const halkaGeo = g(new THREE.RingGeometry(0.058, 0.066, 48));
  halkaGeo.rotateX(-Math.PI / 2);
  for (let i = 0; i < N; i++) {
    const p = koltukNoktasi(i, HALKA_R, 0, N);
    const mat = halkaMat(0xf3e6c4, 0.55);
    const mesh = new THREE.Mesh(halkaGeo, mat);
    mesh.position.set(p.x, 0.0008, p.z);
    mesh.name = `bj-halka-${i}`;
    isaret.add(mesh);
    halkalar.push(mesh);
  }

  {
    const yayGeo = g(new THREE.RingGeometry(SIGORTA_R - 0.004, SIGORTA_R + 0.004, 64, 1, Math.PI - (7 * Math.PI) / 18, (7 * Math.PI) / 9));
    yayGeo.rotateX(-Math.PI / 2);
    const yay = new THREE.Mesh(yayGeo, halkaMat(0xc9a24a, 0.45));
    yay.position.y = 0.0007;
    yay.name = 'bj-sigorta-yayi';
    isaret.add(yay);

    // Krupiye kart alanı çerçevesi
    const x0 = KRUPIYE_KART_X - KART_H / 2 - 0.015;
    const x1 = KRUPIYE_KART_X + KART_H / 2 + 0.015;
    const z0 = KRUPIYE_KART_Z0 - KART_W / 2 - 0.015;
    const z1 = KRUPIYE_KART_Z0 + 5 * KRUPIYE_KART_ADIM + KART_W / 2 + 0.015;
    const pts = [
      new THREE.Vector3(x0, 0.0009, z0),
      new THREE.Vector3(x1, 0.0009, z0),
      new THREE.Vector3(x1, 0.0009, z1),
      new THREE.Vector3(x0, 0.0009, z1),
    ];
    const cerceveGeo = g(new THREE.BufferGeometry().setFromPoints(pts));
    const cerceve = new THREE.LineLoop(
      cerceveGeo,
      m(new THREE.LineBasicMaterial({ color: 0xf3e6c4, transparent: true, opacity: 0.5 }))
    );
    cerceve.name = 'bj-krupiye-alani';
    isaret.add(cerceve);
  }

  // --- Kart ayakkabısı ---
  {
    const ayakkabi = new THREE.Group();
    ayakkabi.name = 'bj-ayakkabi';
    ayakkabi.position.set(AYAKKABI_POS.x, AYAKKABI_POS.y, AYAKKABI_POS.z);
    const govdeMat = m(new THREE.MeshStandardMaterial({ color: 0x5a1712, roughness: 0.55, metalness: 0.05 }));
    const govde = new THREE.Mesh(g(new THREE.BoxGeometry(0.14, 0.08, 0.11)), govdeMat);
    govde.position.set(0.01, 0.04, 0);
    govde.name = 'bj-ayakkabi-govde';
    ayakkabi.add(govde);
    const ust = new THREE.Mesh(
      g(new THREE.BoxGeometry(0.144, 0.006, 0.114)),
      m(new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: 0.35, metalness: 0.6 }))
    );
    ust.position.set(0.01, 0.083, 0);
    ust.name = 'bj-ayakkabi-ust';
    ayakkabi.add(ust);
    // Eğik ağız yatağı + alt destek: kart gövdeye yaslı, boşluksuz oturur
    const destek = new THREE.Mesh(g(new THREE.BoxGeometry(0.06, 0.036, 0.106)), govdeMat);
    destek.position.set(-0.082, 0.018, 0);
    destek.name = 'bj-ayakkabi-destek';
    ayakkabi.add(destek);
    const agizYatak = new THREE.Mesh(
      g(new THREE.BoxGeometry(0.102, 0.012, 0.096)),
      m(new THREE.MeshStandardMaterial({ color: 0x1a1412, roughness: 0.65 }))
    );
    agizYatak.position.set(-0.0865, 0.0386, 0);
    agizYatak.rotation.set(0, 0, Math.PI - 2.25);
    agizYatak.name = 'bj-ayakkabi-yatak';
    ayakkabi.add(agizYatak);
    // Ağızda görünen eğik kart arkası: kısa kenar Z boyunca, normal (-0.78, +0.63, 0) oyunculara ve yukarı bakar
    const agiz = new THREE.Mesh(arkaGeo, kartArkaMat);
    agiz.position.set(-0.092, 0.043, 0);
    agiz.rotation.order = 'ZYX';
    agiz.rotation.set(0, Math.PI / 2, -2.25);
    agiz.name = 'bj-ayakkabi-agzi';
    ayakkabi.add(agiz);
    root.add(ayakkabi);
  }

  // --- Fiş rafı ---
  {
    const raf = new THREE.Mesh(
      g(new THREE.BoxGeometry(0.13, RAF_UST, 0.56)),
      m(new THREE.MeshStandardMaterial({ color: 0x1a1412, roughness: 0.6 }))
    );
    raf.position.set(RAF_POS.x, RAF_UST / 2, RAF_POS.z);
    raf.name = 'bj-fis-rafi';
    root.add(raf);
  }

  // --- Fiş InstancedMesh'leri (değer başına bir tane) ---
  const fisMeshleri = new Map();
  {
    const ustMat = atlas ? m(new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.45 })) : null;
    for (const deger of FIS_DEGERLERI) {
      const geo = g(new THREE.CylinderGeometry(FIS_R, FIS_R, FIS_H, 24, 1));
      const uv = fisUV(deger);
      const govdeSayi = (24 + 1) * (1 + 1);
      const uva = geo.attributes.uv;
      for (let i = govdeSayi; i < uva.count; i++) {
        uva.setXY(i, lerp(uv.u0, uv.u1, uva.getX(i)), lerp(uv.v0, uv.v1, uva.getY(i)));
      }
      uva.needsUpdate = true;
      const st = FIS_STILI[deger];
      const yanMat = m(new THREE.MeshStandardMaterial({ color: st.tabanHex, roughness: 0.5 }));
      const kapak = ustMat || m(new THREE.MeshStandardMaterial({ color: st.tabanHex, roughness: 0.45 }));
      const mesh = new THREE.InstancedMesh(geo, [yanMat, kapak, kapak], FIS_KAPASITE);
      mesh.name = `bj-fis-${deger}`;
      mesh.count = 0;
      // Tüm masa ve toplama alanını kapsayan sabit bounding sphere: frustum culling açık kalır, kenarda kaybolmaz
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(-0.5, 0.1, 0), 1.6);
      mesh.boundingBox = new THREE.Box3(new THREE.Vector3(-1.4, -0.05, -1.2), new THREE.Vector3(0.1, 0.35, 1.2));
      mesh.frustumCulled = true;
      root.add(mesh);
      fisMeshleri.set(deger, mesh);
    }
  }

  // --- Durum ---
  let simdi = 0;
  let sonrakiDagitim = 0;
  const kartlar = new Map(); // anahtar -> kart nesnesi
  const yiginlar = new Map(); // anahtar -> fiş yığını
  const oncekiElSayisi = new Array(N).fill(0);
  let oncekiAsama = null;
  let odemeYapildi = false;
  const toplananlar = new Set();
  let fisKirli = true;
  let siraKoltugu = null;
  let benim = null;
  let sonGorunum = null;
  let toplamaSayaci = 0;
  let disposed = false;

  // Raf yığınları (dekor; her zaman durur)
  FIS_DEGERLERI.forEach((deger, idx) => {
    yiginlar.set(`raf:${deger}`, yiginOlustur(`raf:${deger}`, new Array(RAF_YIGIN_ADET).fill(deger), {
      x: RAF_POS.x,
      y: RAF_UST,
      z: RAF_YIGIN_Z[idx],
    }));
  });

  function yiginOlustur(key, fisler, pos) {
    let tohum = 0;
    for (let i = 0; i < key.length; i++) tohum = (tohum * 31 + key.charCodeAt(i)) % 9973;
    return {
      key,
      fisler,
      tohum,
      pos: new THREE.Vector3(pos.x, pos.y, pos.z),
      anim: null,
      durum: 'aktif',
    };
  }

  // --- Kartlar ---
  function kartOlustur(key, kart) {
    const outer = new THREE.Group();
    outer.name = `bj-kart-${key}`;
    const flip = new THREE.Group();
    outer.add(flip);
    const yuzGeo = new THREE.PlaneGeometry(KART_W, KART_H);
    uvAyarla(yuzGeo, (kart && kartUV(kart.rutbe, kart.renk)) || arkaUV());
    yuzGeo.rotateX(-Math.PI / 2);
    const yuz = new THREE.Mesh(yuzGeo, kartYuzMat);
    yuz.name = 'yuz';
    const arka = new THREE.Mesh(arkaGeo, kartArkaMat);
    arka.name = 'arka';
    flip.add(yuz);
    flip.add(arka);
    root.add(outer);
    return { key, outer, flip, yuz, yuzGeo, kart, kuyruk: [], durum: 'aktif', acik: false };
  }

  function kartYuzunuAyarla(k, kart) {
    k.kart = kart;
    uvAyarla(k.yuzGeo, (kart && kartUV(kart.rutbe, kart.renk)) || arkaUV());
  }

  function kartKaldir(k) {
    root.remove(k.outer);
    k.yuzGeo.dispose();
    kartlar.delete(k.key);
  }

  // Kart animasyonları sıraya girer; her adımın başlangıç dönüşümü adım başlarken yakalanır
  // (yarıda kalan animasyonun üstüne yeni hedef gelince kart sıçramaz).
  function kartAnim(k, hedef, { gecikme = 0, sure = TASI_SURE_MS, acik = k.acik, kaldir = 0, gizliBekle = false } = {}) {
    const son = k.kuyruk.length ? k.kuyruk[k.kuyruk.length - 1] : null;
    const bas = Math.max(simdi + gecikme, son ? son.bas + son.sure : -Infinity);
    k.kuyruk.push({
      bas,
      sure,
      from: null,
      to: { x: hedef.x, y: hedef.y, z: hedef.z, yaw: hedef.yaw ?? null, flip: acik ? 0 : Math.PI },
      kaldir,
      gizliBekle,
    });
    k.acik = acik;
    if (gizliBekle && k.kuyruk.length === 1) k.outer.visible = false;
  }

  function kartHedefi(k) {
    if (k.kuyruk.length) return k.kuyruk[k.kuyruk.length - 1].to;
    return {
      x: k.outer.position.x,
      y: k.outer.position.y,
      z: k.outer.position.z,
      yaw: k.outer.rotation.y,
    };
  }

  function kartAnimAdim(k) {
    const o = k.outer;
    while (k.kuyruk.length) {
      const a = k.kuyruk[0];
      if (simdi < a.bas) {
        if (a.gizliBekle) o.visible = false;
        return true;
      }
      if (!a.from) {
        a.from = { x: o.position.x, y: o.position.y, z: o.position.z, yaw: o.rotation.y, flip: k.flip.rotation.z };
        if (a.to.yaw === null) a.to.yaw = a.from.yaw;
      }
      o.visible = true;
      const t = a.sure > 0 ? clamp01((simdi - a.bas) / a.sure) : 1;
      const e = easeInOut(t);
      const lift = a.kaldir * Math.sin(Math.PI * t);
      o.position.set(lerp(a.from.x, a.to.x, e), lerp(a.from.y, a.to.y, e) + lift, lerp(a.from.z, a.to.z, e));
      o.rotation.y = lerpAci(a.from.yaw, a.to.yaw, e);
      k.flip.rotation.z = lerp(a.from.flip, a.to.flip, e);
      if (t < 1) return true;
      k.kuyruk.shift();
    }
    if (k.durum === 'toplaniyor') kartKaldir(k);
    return false;
  }

  function kartlariGuncelle(gv) {
    const hedefler = new Map();
    gv.krupiye.kartlar.forEach((kart, j) => {
      hedefler.set(`k:${j}`, { kart, konum: krupiyeKartKonumu(j), sira: j * 100 + 90 });
    });
    for (let i = 0; i < N; i++) {
      const kol = gv.koltuklar[i];
      const eller = kol ? kol.eller : [];
      // Bölme: tek elin ikinci kartı yeni elin ilk kartı olur (yeni kart gibi uçmaz, kayar)
      if (oncekiElSayisi[i] === 1 && eller.length === 2) {
        const eski = kartlar.get(`s${i}:h0:c1`);
        if (eski && !kartlar.has(`s${i}:h1:c0`)) {
          kartlar.delete(eski.key);
          eski.key = `s${i}:h1:c0`;
          kartlar.set(eski.key, eski);
        }
      }
      oncekiElSayisi[i] = eller.length;
      eller.forEach((el, h) => {
        el.kartlar.forEach((kart, j) => {
          hedefler.set(`s${i}:h${h}:c${j}`, {
            kart,
            konum: oyuncuKartKonumu(i, h, eller.length, j, N),
            sira: j * 100 + i * 10 + h,
          });
        });
      });
    }

    // Kalkanlar: ıskartaya toplanır
    let toplamaSira = 0;
    for (const k of Array.from(kartlar.values())) {
      if (hedefler.has(k.key) || k.durum === 'toplaniyor') continue;
      k.durum = 'toplaniyor';
      // Yeni elde aynı anahtar tekrar kullanılabilsin diye toplanan kart ayrı anahtara taşınır
      kartlar.delete(k.key);
      toplamaSayaci += 1;
      k.key = `topla:${toplamaSayaci}`;
      kartlar.set(k.key, k);
      kartAnim(k, { ...ISKARTA_POS, yaw: 0 }, {
        gecikme: toplamaSira * 35,
        sure: TOPLA_SURE_MS,
        acik: false,
        kaldir: 0.04,
      });
      toplamaSira += 1;
    }

    const yeniler = [];
    for (const [key, h] of hedefler) {
      const k = kartlar.get(key);
      if (!k) {
        yeniler.push([key, h]);
        continue;
      }
      const acik = h.kart !== null;
      const kartDegisti =
        (k.kart === null) !== (h.kart === null) ||
        (k.kart && h.kart && (k.kart.rutbe !== h.kart.rutbe || k.kart.renk !== h.kart.renk));
      const o = kartHedefi(k);
      const yawFark = o.yaw === null || h.konum.yaw == null ? 0 : Math.abs(lerpAci(o.yaw, h.konum.yaw, 1) - o.yaw);
      const yerDegisti =
        Math.hypot(o.x - h.konum.x, o.z - h.konum.z) > 0.001 ||
        Math.abs(o.y - h.konum.y) > 0.0003 ||
        yawFark > 0.005;
      if (kartDegisti) kartYuzunuAyarla(k, h.kart);
      if (kartDegisti || yerDegisti || acik !== k.acik) {
        kartAnim(k, h.konum, {
          sure: acik !== k.acik ? CEVIR_SURE_MS : TASI_SURE_MS,
          acik,
          kaldir: acik !== k.acik ? 0.035 : 0.01,
        });
      }
    }

    yeniler.sort((a, b) => a[1].sira - b[1].sira);
    for (const [key, h] of yeniler) {
      const k = kartOlustur(key, h.kart);
      k.outer.position.set(AYAKKABI_AGZI.x, AYAKKABI_AGZI.y, AYAKKABI_AGZI.z);
      k.outer.rotation.y = Math.PI / 2;
      k.flip.rotation.z = Math.PI;
      k.acik = false;
      kartlar.set(key, k);
      const bas = Math.max(simdi, sonrakiDagitim);
      sonrakiDagitim = bas + DAGIT_ARALIK_MS;
      kartAnim(k, h.konum, {
        gecikme: bas - simdi,
        sure: DAGIT_SURE_MS,
        acik: h.kart !== null,
        kaldir: 0.06,
        gizliBekle: true,
      });
    }
  }

  // --- Fiş yığınları ---
  function yiginAnim(y, hedef, { gecikme = 0, sure = ODEME_SURE_MS, kaldir = 0.05, sonra = null } = {}) {
    y.anim = {
      bas: simdi + gecikme,
      sure,
      from: { x: y.pos.x, y: y.pos.y, z: y.pos.z },
      to: { x: hedef.x, y: hedef.y ?? 0, z: hedef.z },
      kaldir,
      sonra,
    };
    fisKirli = true;
  }

  function yiginAnimAdim(y) {
    const a = y.anim;
    if (!a) return false;
    if (simdi < a.bas) return true;
    const t = a.sure > 0 ? clamp01((simdi - a.bas) / a.sure) : 1;
    const e = easeInOut(t);
    y.pos.set(lerp(a.from.x, a.to.x, e), lerp(a.from.y, a.to.y, e) + a.kaldir * Math.sin(Math.PI * t), lerp(a.from.z, a.to.z, e));
    if (t >= 1) {
      y.anim = null;
      if (a.sonra === 'kaldir') yiginlar.delete(y.key);
      return false;
    }
    return true;
  }

  function ayniDizi(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  // Yığını hedefe kaydırıp kaldırır; anahtar boşalır ki yeni elde aynı anahtar yeniden kurulabilsin
  function yiginTopla(y, hedef, opts) {
    yiginlar.delete(y.key);
    toplamaSayaci += 1;
    y.key = `topla:${toplamaSayaci}`;
    y.durum = 'toplaniyor';
    yiginlar.set(y.key, y);
    yiginAnim(y, hedef, { ...opts, sonra: 'kaldir' });
  }

  function odemeBaslat(gv) {
    const kk = gv.krupiye.kartlar;
    const krupiyeBJ = kk.length === 2 && kk.every(Boolean) && gv.krupiye.toplam === 21;
    let sira = 0;
    const rafUst = { x: RAF_POS.x, y: RAF_UST, z: RAF_POS.z };
    for (let i = 0; i < N; i++) {
      const kol = gv.koltuklar[i];
      if (!kol) continue;
      kol.eller.forEach((el, h) => {
        const sonuc = elSonucu(el, gv.krupiye);
        const bKey = `b${i}:h${h}`;
        if (sonuc === 'Kazandi' || sonuc === 'Blackjack') {
          const miktar = sonuc === 'Blackjack' ? Math.floor(el.bahis * 1.5) : el.bahis;
          const odemeFisler = fisAyristir(miktar);
          if (odemeFisler.length > 0) {
            const pKey = `p${i}:h${h}`;
            const y = yiginOlustur(pKey, odemeFisler, rafUst);
            y.durum = 'odeme';
            yiginlar.set(pKey, y);
            const p = koltukNoktasi(i, HALKA_R - 0.05, (kol.eller.length > 1 ? (h === 0 ? 0.045 : -0.045) : 0) + 0.035, N);
            yiginAnim(y, { x: p.x, y: 0, z: p.z }, { gecikme: sira * 160 });
            sira += 1;
          }
        } else if (sonuc === 'Kaybetti') {
          const y = yiginlar.get(bKey);
          toplananlar.add(bKey);
          if (y) {
            yiginTopla(y, rafUst, { gecikme: sira * 160 });
            sira += 1;
          }
        }
      });
      if (kol.sigorta > 0) {
        const insKey = `b${i}:ins`;
        if (krupiyeBJ) {
          const insOdeme = fisAyristir(kol.sigorta * 2);
          if (insOdeme.length > 0) {
            const p = koltukNoktasi(i, SIGORTA_R, 0.04, N);
            const y = yiginOlustur(`p${i}:ins`, insOdeme, rafUst);
            y.durum = 'odeme';
            yiginlar.set(y.key, y);
            yiginAnim(y, { x: p.x, y: 0, z: p.z }, { gecikme: sira * 160 });
            sira += 1;
          }
        } else {
          const y = yiginlar.get(insKey);
          toplananlar.add(insKey);
          if (y) {
            yiginTopla(y, rafUst, { gecikme: sira * 160 });
            sira += 1;
          }
        }
      }
    }
  }

  function yiginlariGuncelle(gv) {
    if (gv.asama === 'Odeme' && !odemeYapildi) {
      odemeYapildi = true;
      odemeBaslat(gv);
    }
    if (gv.asama !== 'Odeme') {
      odemeYapildi = false;
      toplananlar.clear();
    }

    const hedefler = new Map();
    for (let i = 0; i < N; i++) {
      const kol = gv.koltuklar[i];
      if (!kol) continue;
      if (kol.eller.length > 0) {
        kol.eller.forEach((el, h) => {
          if (el.bahis > 0) hedefler.set(`b${i}:h${h}`, { fisler: fisAyristir(el.bahis), konum: bahisYiginKonumu(i, h, kol.eller.length, N) });
        });
      } else if (kol.bahis > 0) {
        hedefler.set(`b${i}:h0`, { fisler: fisAyristir(kol.bahis), konum: bahisYiginKonumu(i, 0, 1, N) });
      }
      if (kol.sigorta > 0) {
        const p = koltukNoktasi(i, SIGORTA_R, 0, N);
        hedefler.set(`b${i}:ins`, { fisler: fisAyristir(kol.sigorta), konum: { x: p.x, y: 0, z: p.z } });
      }
    }
    for (const key of toplananlar) hedefler.delete(key);

    // Artık istenmeyen bahis / ödeme yığınları: oyuncuya (veya el ortasında kaybedilen sigorta krupiyeye) kayıp kaybolur
    const rafUst = { x: RAF_POS.x, y: RAF_UST, z: RAF_POS.z };
    for (const y of Array.from(yiginlar.values())) {
      if (y.key.startsWith('raf:') || y.durum === 'toplaniyor') continue;
      if (y.durum === 'odeme' && gv.asama === 'Odeme') continue;
      if (hedefler.has(y.key)) continue;
      if (y.key.endsWith(':ins') && gv.asama !== 'Odeme' && gv.asama !== 'Bahis') {
        yiginTopla(y, rafUst, { sure: 450, kaldir: 0.03 });
        continue;
      }
      const colonIdx = y.key.indexOf(':');
      const i = colonIdx > 1 ? Number(y.key.slice(1, colonIdx)) : 0;
      const p = koltukNoktasi(Number.isInteger(i) ? i : 0, 1.2, 0, N);
      yiginTopla(y, { x: p.x, y: 0, z: p.z }, { sure: 450, kaldir: 0.02 });
    }

    for (const [key, h] of hedefler) {
      let y = yiginlar.get(key);
      if (!y) {
        y = yiginOlustur(key, h.fisler, h.konum);
        yiginlar.set(key, y);
        fisKirli = true;
        continue;
      }
      if (!ayniDizi(y.fisler, h.fisler)) {
        y.fisler = h.fisler;
        fisKirli = true;
      }
      const to = y.anim ? y.anim.to : y.pos;
      if (Math.hypot(to.x - h.konum.x, to.z - h.konum.z) > 0.001) {
        yiginAnim(y, h.konum, { sure: TASI_SURE_MS, kaldir: 0.015 });
      }
    }
  }

  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3(1, 1, 1);

  function fisleriCiz() {
    const sayac = new Map(FIS_DEGERLERI.map((d) => [d, 0]));
    for (const y of yiginlar.values()) {
      y.fisler.forEach((deger, idx) => {
        const mesh = fisMeshleri.get(deger);
        const n = sayac.get(deger);
        if (!mesh || n >= FIS_KAPASITE) return;
        // Hafif düzensizlik: yığın + sıra numarasından belirlenimli
        const tohum = (idx * 37 + y.tohum * 11) % 17;
        _e.set(0, tohum * 0.37, 0);
        _q.setFromEuler(_e);
        _p.set(y.pos.x + ((tohum % 3) - 1) * 0.0007, y.pos.y + FIS_H * (idx + 0.5), y.pos.z + ((tohum % 5) - 2) * 0.0004);
        _m.compose(_p, _q, _s);
        mesh.setMatrixAt(n, _m);
        sayac.set(deger, n + 1);
      });
    }
    for (const [deger, mesh] of fisMeshleri) {
      mesh.count = sayac.get(deger);
      mesh.instanceMatrix.needsUpdate = true;
    }
    fisKirli = false;
  }

  function halkalariBoya() {
    for (let i = 0; i < halkalar.length; i++) {
      const mat = halkalar[i].material;
      const kol = sonGorunum ? sonGorunum.koltuklar[i] : null;
      const dolu = Boolean(kol);
      if (kol && kol.ayrildi) {
        mat.color.setHex(0x9c8f7a);
        mat.opacity = 0.25;
      } else if (i === siraKoltugu) {
        mat.color.setHex(0xf0d78c);
        mat.opacity = 0.75;
      } else if (i === benim) {
        mat.color.setHex(0x5fb3e6);
        mat.opacity = 0.75;
      } else {
        mat.color.setHex(0xf3e6c4);
        mat.opacity = dolu ? 0.75 : 0.3;
      }
    }
  }

  function update(gorunum, benimKoltugum = null) {
    if (disposed) return;
    const gv = gorunumuNormalizeEt(gorunum);
    sonGorunum = gv;
    benim = Number.isInteger(benimKoltugum) ? benimKoltugum : null;
    siraKoltugu = gv.asama === 'OyuncuSirasi' && gv.sira ? gv.sira.koltuk : null;
    if (gv.asama === 'Bahis' && oncekiAsama !== 'Bahis') sonrakiDagitim = simdi;
    kartlariGuncelle(gv);
    yiginlariGuncelle(gv);
    if (fisKirli) fisleriCiz();
    halkalariBoya();
    oncekiAsama = gv.asama;
  }

  function tick(nowMs) {
    if (disposed) return;
    if (Number.isFinite(nowMs)) simdi = nowMs;
    for (const k of Array.from(kartlar.values())) kartAnimAdim(k);
    let fisAnim = false;
    for (const y of Array.from(yiginlar.values())) {
      if (y.anim) {
        yiginAnimAdim(y);
        fisAnim = true;
      }
    }
    if (fisAnim || fisKirli) fisleriCiz();
    if (siraKoltugu !== null && halkalar[siraKoltugu]) {
      halkalar[siraKoltugu].material.opacity = 0.55 + 0.4 * (0.5 + 0.5 * Math.sin(simdi / 220));
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (root.parent) root.parent.remove(root);
    for (const k of kartlar.values()) k.yuzGeo.dispose();
    kartlar.clear();
    yiginlar.clear();
    for (const mesh of fisMeshleri.values()) {
      mesh.count = 0;
      if (typeof mesh.dispose === 'function') mesh.dispose();
    }
    for (const geo of sahipGeo) geo.dispose();
    for (const mat of sahipMat) mat.dispose(); // paylaşılan atlas dokusu dispose edilmez
    sahipGeo.clear();
    sahipMat.clear();
  }

  /** Test / hata ayıklama için sayısal özet. */
  function durum() {
    let fis = 0;
    for (const mesh of fisMeshleri.values()) fis += mesh.count;
    const tumKartlar = Array.from(kartlar.values());
    const aktifKartlar = tumKartlar.filter((k) => k.durum === 'aktif');
    const animda =
      tumKartlar.some((k) => k.kuyruk.length > 0) ||
      Array.from(yiginlar.values()).some((y) => Boolean(y.anim));
    return {
      kartSayisi: aktifKartlar.length,
      acikKartSayisi: aktifKartlar.filter((k) => k.acik).length,
      toplananKartSayisi: tumKartlar.length - aktifKartlar.length,
      yiginAnahtarlari: Array.from(yiginlar.keys()),
      fisSayisi: fis,
      halkaSayisi: halkalar.length,
      animda,
      disposed,
    };
  }

  fisleriCiz();
  return { root, update, tick, dispose, durum };
}
