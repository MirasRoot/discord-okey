// 3D kahvehane tavlası: ceviz kasa, kakma haneler, orta bar, menteşeli iki yarım,
// 30 pul (InstancedMesh), 2 zar, atış / pul hareket animasyonları.
//
// Kurallar:
// - Zar sonucu sunucudan gelir; atış animasyonu verilen sonuçla biter (rastgelelik yalnız görsel).
// - Gidilebilecek haneler VURGULANMAZ (el tutma yok). Sürüklemede yalnız tutulan pul taşınır.
// - Işık eklenmez; dokular canvas ile üretilir (canvas yoksa düz renge düşer).
//
// API: createTavlaBoard3D({ THREE, scene, position, rotationY }) →
//   { group, update(gorunum, benimRengim), tick(nowMs?), pickAt(raycaster, opts?),
//     beginDrag(pick), updateDrag(raycaster), endDrag(birakildi?), rollDice([a,b], opts?),
//     durum(), dispose() }
import {
  BEYAZ,
  SIYAH,
  PUL_SAYISI,
  TAVLA_OLCU as O,
  gorunumuCevir,
  noktadakiYer,
  haneMerkezi,
  rozetGerekli,
  rozetKonumu,
  tahtaDisOlcu,
  tepsiMerkezi,
  yerKonumu,
  yerSayilari,
} from './tavla-flow.js';

const HAREKET_SURE = 0.42; // sn
const KIRIK_GECIKME = 0.3;
const ZAR_SURE = 0.95;
const ZAR_BEKLE = 1.4; // gele vb. durumda zarlar park edilmeden önce görünür kalma süresi
const BIRAKMA_BEKLE = 1.5; // bırakılan pul sunucu yanıtı gelmezse geri döner
const ZAR_BOYU = 0.022;
const SURUKLE_Y = O.cerceveY + 0.03;

// BoxGeometry yüz sırası: +x, -x, +y, -y, +z, -z. Karşılıklı yüzler toplamı 7.
const ZAR_YUZ_DEGER = [3, 4, 1, 6, 2, 5];

function canvasVarMi() {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

function canvasOlustur(w, h) {
  if (!canvasVarMi()) return null;
  try {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    return ctx ? { c, ctx } : null;
  } catch {
    return null;
  }
}

function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createTavlaBoard3D({ THREE, scene, position = { x: 0, y: 0, z: 0 }, rotationY = 0 }) {
  if (!THREE || !scene) throw new Error('createTavlaBoard3D: THREE ve scene gerekli');

  const kaynaklar = []; // dispose edilecek geometri / malzeme / dokular
  const izle = (o) => {
    kaynaklar.push(o);
    return o;
  };

  const group = new THREE.Group();
  group.name = 'tavla-board';
  group.position.set(position.x || 0, position.y || 0, position.z || 0);
  group.rotation.y = rotationY || 0;
  scene.add(group);

  // ---------------------------------------------------------------------------
  // Dokular
  // ---------------------------------------------------------------------------
  function dokuBitir(c, { srgb = true, tekrar = false } = {}) {
    const t = izle(new THREE.CanvasTexture(c));
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (tekrar) {
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
    }
    t.anisotropy = 4;
    return t;
  }

  function ahsapDokusu({ taban, koyu, acik, seed, damar = 70, w = 512, h = 512 }) {
    const cv = canvasOlustur(w, h);
    if (!cv) return null;
    const { c, ctx } = cv;
    const r = prng(seed);
    ctx.fillStyle = taban;
    ctx.fillRect(0, 0, w, h);
    // Damarlar: yatay (u yönünde) dalgalı çizgiler
    for (let i = 0; i < damar; i++) {
      const y0 = r() * h;
      const genlik = 2 + r() * 7;
      const frekans = (0.5 + r() * 2) * ((Math.PI * 2) / w);
      const faz = r() * Math.PI * 2;
      ctx.strokeStyle = r() < 0.6 ? koyu : acik;
      ctx.globalAlpha = 0.08 + r() * 0.22;
      ctx.lineWidth = 0.6 + r() * 2.4;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 8) {
        const y = y0 + Math.sin(x * frekans + faz) * genlik + Math.sin(x * frekans * 3.1) * 1.2;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // Gözenek
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = koyu;
    for (let i = 0; i < 1800; i++) ctx.fillRect(r() * w, r() * h, 1 + r() * 3, 1);
    ctx.globalAlpha = 1;
    return dokuBitir(c, { tekrar: true });
  }

  function sedefDokusu() {
    const w = 256;
    const h = 32;
    const cv = canvasOlustur(w, h);
    if (!cv) return null;
    const { c, ctx } = cv;
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, '#efe9dc');
    g.addColorStop(0.3, '#e3eef0');
    g.addColorStop(0.55, '#f3e6ea');
    g.addColorStop(0.8, '#e6efe2');
    g.addColorStop(1, '#efe9dc');
    ctx.fillStyle = '#2a170c';
    ctx.fillRect(0, 0, w, h);
    // Kakma motifi: baklava dizisi
    ctx.fillStyle = g;
    const adim = 32;
    for (let x = 0; x < w; x += adim) {
      ctx.beginPath();
      ctx.moveTo(x + adim / 2, 3);
      ctx.lineTo(x + adim - 3, h / 2);
      ctx.lineTo(x + adim / 2, h - 3);
      ctx.lineTo(x + 3, h / 2);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, h / 2, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillRect(0, 0, w, 2);
    ctx.fillRect(0, h - 2, w, 2);
    return dokuBitir(c, { tekrar: true });
  }

  function pulUstDokusu() {
    const s = 128;
    const cv = canvasOlustur(s, s);
    if (!cv) return null;
    const { c, ctx } = cv;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    const m = s / 2;
    // Tornada oyulmuş halkalar (gri ton: instanceColor ile çarpılır)
    const halkalar = [
      [0.98, '#d8d8d8', 3],
      [0.62, '#9a9a9a', 2.5],
      [0.56, '#e2e2e2', 1.5],
      [0.3, '#a8a8a8', 2],
    ];
    for (const [r, renk, lw] of halkalar) {
      ctx.strokeStyle = renk;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(m, m, r * m - lw, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#c4c4c4';
    ctx.beginPath();
    ctx.arc(m, m, 0.1 * m, 0, Math.PI * 2);
    ctx.fill();
    return dokuBitir(c);
  }

  function zarYuzDokusu(deger) {
    const s = 128;
    const cv = canvasOlustur(s, s);
    if (!cv) return null;
    const { c, ctx } = cv;
    ctx.fillStyle = '#f4ecdc';
    ctx.fillRect(0, 0, s, s);
    const noktalar = {
      1: [[0.5, 0.5]],
      2: [[0.27, 0.27], [0.73, 0.73]],
      3: [[0.25, 0.25], [0.5, 0.5], [0.75, 0.75]],
      4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
      5: [[0.25, 0.25], [0.75, 0.25], [0.5, 0.5], [0.25, 0.75], [0.75, 0.75]],
      6: [[0.27, 0.22], [0.73, 0.22], [0.27, 0.5], [0.73, 0.5], [0.27, 0.78], [0.73, 0.78]],
    }[deger];
    const r = deger === 1 ? s * 0.12 : s * 0.085;
    for (const [x, y] of noktalar) {
      const g = ctx.createRadialGradient(x * s - r * 0.3, y * s - r * 0.3, r * 0.1, x * s, y * s, r);
      g.addColorStop(0, deger === 1 ? '#c0392b' : '#3a2a20');
      g.addColorStop(1, deger === 1 ? '#7a1d16' : '#0d0805');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x * s, y * s, r, 0, Math.PI * 2);
      ctx.fill();
    }
    return dokuBitir(c);
  }

  function rozetDokusu(n) {
    const cv = canvasOlustur(64, 64);
    if (!cv) return null;
    const { c, ctx } = cv;
    ctx.fillStyle = 'rgba(28, 16, 8, 0.88)';
    ctx.beginPath();
    ctx.arc(32, 32, 29, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#c9a24a';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#fbf1dc';
    ctx.font = 'bold 30px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), 32, 34);
    return dokuBitir(c);
  }

  // ---------------------------------------------------------------------------
  // Malzemeler
  // ---------------------------------------------------------------------------
  const cevizDoku = ahsapDokusu({ taban: '#3b2214', koyu: '#160a04', acik: '#6a4128', seed: 11 });
  const zeminDoku = ahsapDokusu({
    taban: '#c9a271',
    koyu: '#8a6238',
    acik: '#e6c79a',
    seed: 23,
    damar: 55,
  });
  const sedefDoku = sedefDokusu();

  const cevizMat = izle(
    new THREE.MeshStandardMaterial({
      color: cevizDoku ? 0xffffff : 0x3b2214,
      map: cevizDoku,
      roughness: 0.48,
      metalness: 0.02,
    }),
  );
  const zeminMat = izle(
    new THREE.MeshStandardMaterial({
      color: zeminDoku ? 0xffffff : 0xc9a271,
      map: zeminDoku,
      roughness: 0.72,
    }),
  );
  const kakmaMat = izle(
    new THREE.MeshStandardMaterial({
      color: sedefDoku ? 0xffffff : 0xe9e4d6,
      map: sedefDoku,
      roughness: 0.28,
      metalness: 0.08,
    }),
  );
  const ucgenKoyuMat = izle(new THREE.MeshStandardMaterial({ color: 0x4a1d12, roughness: 0.55 }));
  const ucgenAcikMat = izle(new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.32, metalness: 0.05 }));
  const ucgenKenarMat = izle(new THREE.MeshStandardMaterial({ color: 0xf2ecdf, roughness: 0.25, metalness: 0.1 }));
  const pirincMat = izle(new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: 0.32, metalness: 0.85 }));

  // ---------------------------------------------------------------------------
  // Geometri yardımcıları
  // ---------------------------------------------------------------------------
  /** Kutuları tek geometride birleştirir; UV dünya ölçüsüyle ölçeklenir (doku gerilmez). */
  function kutulariBirlestir(kutular, uvOlcek = 0.25) {
    const pos = [];
    const nor = [];
    const uv = [];
    for (const k of kutular) {
      const g = new THREE.BoxGeometry(k.sx, k.sy, k.sz).toNonIndexed();
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      const u = g.getAttribute('uv');
      for (let i = 0; i < p.count; i++) {
        const yuz = Math.floor(i / 6);
        let su;
        let sv;
        if (yuz < 2) {
          su = k.sz;
          sv = k.sy;
        } else if (yuz < 4) {
          su = k.sx;
          sv = k.sz;
        } else {
          su = k.sx;
          sv = k.sy;
        }
        pos.push(p.getX(i) + k.x, p.getY(i) + k.y, p.getZ(i) + k.z);
        nor.push(n.getX(i), n.getY(i), n.getZ(i));
        const uu = (u.getX(i) * su) / uvOlcek;
        const vv = (u.getY(i) * sv) / uvOlcek;
        // Uzun kenar her zaman u yönünde olsun (ahşap damarı boyuna)
        if (k.damarZ && yuz >= 2 && yuz < 4) uv.push(vv, uu);
        else uv.push(uu, vv);
      }
      g.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.computeBoundingSphere();
    return izle(geo);
  }

  function ucgenGeometrisi(ucgenler, y) {
    const pos = [];
    for (const [ax, az, bx, bz, cx, cz] of ucgenler) {
      // Üstten görünür (normal +y) olacak sarım
      const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      if (cross > 0) pos.push(ax, y, az, cx, y, cz, bx, y, bz);
      else pos.push(ax, y, az, bx, y, bz, cx, y, cz);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return izle(geo);
  }

  function mesh(geo, mat, { golgeAt = false, golgeAl = true } = {}) {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = golgeAt;
    m.receiveShadow = golgeAl;
    group.add(m);
    return m;
  }

  // ---------------------------------------------------------------------------
  // Tahta gövdesi
  // ---------------------------------------------------------------------------
  const { genislik: W, derinlik: D } = tahtaDisOlcu();
  const hw = O.yarimGenislik;
  const bw = O.barGenislik;
  const cf = O.cerceve;
  const id = O.icDerinlik;
  const cy = O.cerceveY;

  {
    // Zemin (iki yarım, aradaki bar çerçevenin altında)
    const zemin = kutulariBirlestir(
      [
        { x: -(bw / 2 + hw / 2), y: O.tabanY / 2, z: 0, sx: hw, sy: O.tabanY, sz: id },
        { x: bw / 2 + hw / 2, y: O.tabanY / 2, z: 0, sx: hw, sy: O.tabanY, sz: id },
      ],
      0.3,
    );
    mesh(zemin, zeminMat);

    // Ceviz kasa: her yarımın dış, iç (bar) ve uzun kenarları + alt taban
    const kutular = [];
    const yarimGen = hw + cf + bw / 2;
    for (const s of [-1, 1]) {
      const merkezX = s * (bw / 2 + hw / 2);
      // uzun kenarlar (üst/alt)
      kutular.push({ x: s * (yarimGen / 2), y: cy / 2, z: id / 2 + cf / 2, sx: yarimGen - 0.001, sy: cy, sz: cf });
      kutular.push({ x: s * (yarimGen / 2), y: cy / 2, z: -(id / 2 + cf / 2), sx: yarimGen - 0.001, sy: cy, sz: cf });
      // dış kısa kenar
      kutular.push({ x: s * (bw / 2 + hw + cf / 2), y: cy / 2, z: 0, sx: cf, sy: cy, sz: id, damarZ: true });
      // iç (bar) kenarı: iki yarım birleşince bar olur; aralarında ince menteşe boşluğu
      kutular.push({ x: s * (bw / 4 + 0.0006), y: cy / 2, z: 0, sx: bw / 2 - 0.0012, sy: cy, sz: id, damarZ: true });
      // alt taban plakası (masa üstüne oturur)
      kutular.push({ x: merkezX, y: -0.002, z: 0, sx: hw + 0.002, sy: 0.004, sz: id + 0.002 });
    }
    mesh(kutulariBirlestir(kutular, 0.25), cevizMat, { golgeAt: true });

    // Sedef kakma şeritler: uzun kenarların ve dış kenarların üstünde
    const seritler = [];
    const sy = 0.0012;
    for (const s of [-1, 1]) {
      const cx = s * (bw / 2 + hw / 2);
      seritler.push({ x: cx, y: cy + sy / 2, z: id / 2 + cf / 2, sx: hw, sy, sz: 0.009 });
      seritler.push({ x: cx, y: cy + sy / 2, z: -(id / 2 + cf / 2), sx: hw, sy, sz: 0.009 });
      seritler.push({ x: s * (bw / 2 + hw + cf / 2), y: cy + sy / 2, z: 0, sx: 0.009, sy, sz: id, damarZ: true });
      // bar üstünde ince şerit
      seritler.push({ x: s * (bw / 4), y: cy + sy / 2, z: 0, sx: 0.006, sy, sz: id * 0.86, damarZ: true });
    }
    mesh(kutulariBirlestir(seritler, 0.036), kakmaMat);

    // Menteşeler (bar üstünde iki pirinç)
    const mentese = kutulariBirlestir(
      [
        { x: 0, y: cy + 0.002, z: id * 0.36, sx: 0.016, sy: 0.004, sz: 0.04 },
        { x: 0, y: cy + 0.002, z: -id * 0.36, sx: 0.016, sy: 0.004, sz: 0.04 },
      ],
      0.05,
    );
    mesh(mentese, pirincMat, { golgeAl: false });

    // Haneler: iki renk kakma üçgen + sedef kenar
    const koyu = [];
    const acik = [];
    const kenar = [];
    const hgen = O.haneGenislik;
    for (let p = 1; p <= 24; p++) {
      const m = haneMerkezi(p);
      const tabanZ = m.kenarZ;
      const tepeZ = m.kenarZ + m.yon * O.ucgenBoy;
      const yarim = hgen / 2 - 0.002;
      const tri = [m.x - yarim, tabanZ, m.x + yarim, tabanZ, m.x, tepeZ];
      ((m.sutun + (m.satir === 'alt' ? 0 : 1)) % 2 === 0 ? koyu : acik).push(tri);
      const e = 0.0028;
      kenar.push([m.x - yarim - e, tabanZ, m.x + yarim + e, tabanZ, m.x, tepeZ + m.yon * e * 2.2]);
    }
    mesh(ucgenGeometrisi(kenar, O.tabanY + 0.0004), ucgenKenarMat);
    mesh(ucgenGeometrisi(koyu, O.tabanY + 0.0009), ucgenKoyuMat);
    mesh(ucgenGeometrisi(acik, O.tabanY + 0.0009), ucgenAcikMat);

    // Toplama yuvası (sağda, iki bölmeli ceviz oluk)
    const t1 = tepsiMerkezi(true);
    const tw = O.tepsiGenislik;
    const td = id + cf * 2;
    const ty = 0.018;
    mesh(
      kutulariBirlestir(
        [
          { x: t1.x, y: 0.002, z: 0, sx: tw, sy: 0.004, sz: td },
          { x: t1.x + tw / 2 - 0.004, y: ty / 2, z: 0, sx: 0.008, sy: ty, sz: td, damarZ: true },
          { x: t1.x - tw / 2 + 0.004, y: ty / 2, z: 0, sx: 0.008, sy: ty, sz: td, damarZ: true },
          { x: t1.x, y: ty / 2, z: td / 2 - 0.004, sx: tw, sy: ty, sz: 0.008 },
          { x: t1.x, y: ty / 2, z: -td / 2 + 0.004, sx: tw, sy: ty, sz: 0.008 },
          { x: t1.x, y: ty / 2, z: 0, sx: tw, sy: ty, sz: 0.008 },
        ],
        0.25,
      ),
      cevizMat,
      { golgeAt: true },
    );
  }

  // ---------------------------------------------------------------------------
  // Pullar (InstancedMesh: gövde + sedef halka)
  // ---------------------------------------------------------------------------
  const pulUst = pulUstDokusu();
  const pulGeo = izle(new THREE.CylinderGeometry(O.pulYaricap, O.pulYaricap * 0.97, O.pulKalinlik, 36));
  const pulYanMat = izle(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
  const pulUstMat = izle(new THREE.MeshStandardMaterial({ color: 0xffffff, map: pulUst, roughness: 0.36 }));
  const pulMesh = new THREE.InstancedMesh(pulGeo, [pulYanMat, pulUstMat, pulYanMat], PUL_SAYISI * 2);
  pulMesh.name = 'tavla-pullar';
  pulMesh.castShadow = true;
  pulMesh.receiveShadow = true;
  pulMesh.frustumCulled = false;
  group.add(pulMesh);

  const halkaGeo = izle(new THREE.TorusGeometry(O.pulYaricap * 0.86, 0.0011, 5, 36));
  const halkaMat = izle(new THREE.MeshStandardMaterial({ color: 0xf1ede6, roughness: 0.22, metalness: 0.15 }));
  const halkaMesh = new THREE.InstancedMesh(halkaGeo, halkaMat, PUL_SAYISI * 2);
  halkaMesh.frustumCulled = false;
  group.add(halkaMesh);

  const PUL_RENK = { [BEYAZ]: new THREE.Color(0xe2c294), [SIYAH]: new THREE.Color(0x3d2214) };
  const pulRengi = (i) => (i < PUL_SAYISI ? BEYAZ : SIYAH);
  for (let i = 0; i < PUL_SAYISI * 2; i++) pulMesh.setColorAt(i, PUL_RENK[pulRengi(i)]);
  if (pulMesh.instanceColor) pulMesh.instanceColor.needsUpdate = true;

  // Her pulun anlık ve hedef pozu: { x, y, z, dik (0..1) }, yer: { anahtar, k } | null
  const pullar = [];
  for (let i = 0; i < PUL_SAYISI * 2; i++) {
    pullar.push({
      renk: pulRengi(i),
      yer: null,
      poz: { x: 0, y: -1, z: 0, dik: 0 },
      anim: null,
      gizli: true,
    });
  }

  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _v = new THREE.Vector3();
  const _s = new THREE.Vector3(1, 1, 1);
  const _sifir = new THREE.Vector3(0, 0, 0);
  const _halkaYerel = new THREE.Matrix4()
    .makeRotationX(Math.PI / 2)
    .setPosition(0, O.pulKalinlik / 2 + 0.0002, 0);
  const _m2 = new THREE.Matrix4();

  function pulMatrisiYaz(i) {
    const p = pullar[i];
    if (p.gizli) {
      _m.compose(_v.set(0, -10, 0), _q.identity(), _sifir);
    } else {
      _e.set(p.poz.dik * (Math.PI / 2), 0, 0);
      _q.setFromEuler(_e);
      _m.compose(_v.set(p.poz.x, p.poz.y, p.poz.z), _q, _s);
    }
    pulMesh.setMatrixAt(i, _m);
    _m2.multiplyMatrices(_m, _halkaYerel);
    halkaMesh.setMatrixAt(i, _m2);
  }

  function matrisleriBildir() {
    pulMesh.instanceMatrix.needsUpdate = true;
    // InstancedMesh.raycast sınır küresini önbelleğe alır; pullar yer değiştirince sıfırla.
    pulMesh.boundingSphere = null;
    pulMesh.boundingBox = null;
    halkaMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Rozetler (5'ten fazla pul olan haneler)
  // ---------------------------------------------------------------------------
  const rozetDokulari = new Map();
  const rozetler = [];
  function rozetMalzemesi(n) {
    if (!rozetDokulari.has(n)) {
      const map = rozetDokusu(n);
      rozetDokulari.set(n, izle(new THREE.SpriteMaterial({ map, color: map ? 0xffffff : 0x2a170c, depthWrite: false })));
    }
    return rozetDokulari.get(n);
  }
  function rozetleriGuncelle(model) {
    let n = 0;
    const liste = [];
    if (model) {
      for (let p = 1; p <= 24; p++) {
        const h = model.haneler[p];
        if (!h || !rozetGerekli(h.sayi)) continue;
        if (!rozetler[n]) {
          const s = new THREE.Sprite(rozetMalzemesi(h.sayi));
          s.scale.set(0.024, 0.024, 1);
          s.renderOrder = 2;
          group.add(s);
          rozetler[n] = s;
        }
        const s = rozetler[n];
        s.material = rozetMalzemesi(h.sayi);
        const k = rozetKonumu(p, h.sayi);
        s.position.set(k.x, k.y, k.z);
        s.visible = true;
        liste.push({ hane: p, sayi: h.sayi });
        n += 1;
      }
    }
    for (let i = n; i < rozetler.length; i++) rozetler[i].visible = false;
    return liste;
  }

  // ---------------------------------------------------------------------------
  // Zarlar
  // ---------------------------------------------------------------------------
  function yuvarlakKupGeometrisi(boy, r, seg = 5) {
    const g = new THREE.BoxGeometry(boy, boy, boy, seg, seg, seg);
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const ic = boy / 2 - r;
    const v = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      c.set(
        Math.max(-ic, Math.min(ic, v.x)),
        Math.max(-ic, Math.min(ic, v.y)),
        Math.max(-ic, Math.min(ic, v.z)),
      );
      const d = v.clone().sub(c);
      if (d.lengthSq() > 1e-12) {
        d.normalize();
        v.copy(c).addScaledVector(d, r);
        n.setXYZ(i, d.x, d.y, d.z);
      }
      p.setXYZ(i, v.x, v.y, v.z);
    }
    p.needsUpdate = true;
    n.needsUpdate = true;
    return izle(g);
  }

  const zarGeo = yuvarlakKupGeometrisi(ZAR_BOYU, ZAR_BOYU * 0.18);
  const zarMatlari = ZAR_YUZ_DEGER.map((d) => {
    const map = zarYuzDokusu(d);
    return izle(new THREE.MeshStandardMaterial({ color: map ? 0xffffff : 0xf4ecdc, map, roughness: 0.3 }));
  });
  const zarlar = [0, 1].map(() => {
    const m = new THREE.Mesh(zarGeo, zarMatlari);
    m.castShadow = true;
    m.receiveShadow = false;
    group.add(m);
    return { mesh: m, deger: null, anim: null };
  });
  const YUKARI = new THREE.Vector3(0, 1, 0);
  const YUZ_NORMAL = [
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, -1, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 0, -1),
  ];
  /** Verilen değer üstte kalacak şekilde zar dönüşü (yaw serbest). */
  function zarDonusu(deger, yaw) {
    const yuz = ZAR_YUZ_DEGER.indexOf(deger);
    const q = new THREE.Quaternion().setFromUnitVectors(YUZ_NORMAL[yuz], YUKARI);
    const qy = new THREE.Quaternion().setFromAxisAngle(YUKARI, yaw);
    return qy.multiply(q);
  }

  const zarDurum = { gosterilen: null, parkSonra: 0, atan: null };
  function zarParkPozu(i) {
    // Kasanın sol dış kenarının yanında masa üstünde dinlenir
    return { x: -W / 2 - 0.022, y: ZAR_BOYU / 2, z: (i === 0 ? -1 : 1) * 0.016 };
  }
  function zarParkEt() {
    zarlar.forEach((z, i) => {
      const p = zarParkPozu(i);
      z.anim = null;
      z.mesh.position.set(p.x, p.y, p.z);
      z.mesh.quaternion.copy(zarDonusu(i === 0 ? 6 : 5, 0.2 + i * 0.5));
      z.deger = null;
    });
    zarDurum.gosterilen = null;
  }
  function zarAlani(benimAtis) {
    // Atan oyuncunun sağ yarısı: bakan için sağ yarı, rakip için sol yarı.
    const s = benimAtis ? 1 : -1;
    return { x: s * (bw / 2 + hw / 2), z: 0 };
  }
  function zarSabitle(degerler, benimAtis) {
    const a = zarAlani(benimAtis);
    zarlar.forEach((z, i) => {
      z.anim = null;
      z.deger = degerler[i];
      z.mesh.position.set(a.x + (i === 0 ? -0.024 : 0.024), O.tabanY + ZAR_BOYU / 2, a.z + (i === 0 ? 0.006 : -0.006));
      z.mesh.quaternion.copy(zarDonusu(degerler[i], (i ? 0.35 : -0.25)));
    });
    zarDurum.gosterilen = [degerler[0], degerler[1]];
  }
  zarParkEt();

  // ---------------------------------------------------------------------------
  // Durum, yerleşim ve animasyon
  // ---------------------------------------------------------------------------
  let model = null;
  let simdi = 0; // sn, tick ile ilerler
  let surukle = null; // { i, kaynak, yer, son: {x,z} }
  let bekleyen = null; // { i, bitis } bırakılmış, sunucu yanıtı bekleyen pul

  const yerAnahtari = (p) => (p.yer ? p.yer.anahtar : null);
  function hedefPoz(renk, anahtar, k) {
    const benimMi = model ? renk === model.perspektif : renk === BEYAZ;
    const k3 = yerKonumu(anahtar, k, benimMi);
    if (!k3) return null;
    return { x: k3.x, y: k3.y, z: k3.z, dik: anahtar === 'top' ? 1 : 0 };
  }

  function animBaslat(i, hedef, gecikme = 0, yay = true) {
    const p = pullar[i];
    p.anim = {
      bas: { ...p.poz },
      hedef,
      t0: simdi + gecikme,
      sure: HAREKET_SURE,
      yay: yay ? 0.035 + Math.hypot(hedef.x - p.poz.x, hedef.z - p.poz.z) * 0.12 : 0,
    };
  }

  function yerlestir(yeniModel, animasyonlu) {
    const sayilar = yerSayilari(yeniModel);
    for (const renk of [BEYAZ, SIYAH]) {
      const ids = [];
      for (let i = 0; i < pullar.length; i++) if (pullar[i].renk === renk) ids.push(i);
      // eski yer → pul listesi (k sırasıyla)
      const eski = new Map();
      for (const i of ids) {
        const a = yerAnahtari(pullar[i]);
        if (!a) continue;
        if (!eski.has(a)) eski.set(a, []);
        eski.get(a).push(i);
      }
      for (const l of eski.values()) l.sort((x, y) => pullar[x].yer.k - pullar[y].yer.k);
      const tasinan = [];
      const hedefler = [];
      const yeni = sayilar[renk];
      const anahtarlar = new Set([...eski.keys(), ...Object.keys(yeni)]);
      for (const a of anahtarlar) {
        const liste = eski.get(a) || [];
        const n = yeni[a] || 0;
        for (let k = n; k < liste.length; k++) tasinan.push(liste[k]);
        for (let k = liste.length; k < n; k++) hedefler.push({ anahtar: a, k });
      }
      for (const i of ids) if (!pullar[i].yer) tasinan.unshift(i);
      // Bırakılmış pul varsa ilk ona hedef ver
      if (bekleyen && tasinan.includes(bekleyen.i)) {
        tasinan.splice(tasinan.indexOf(bekleyen.i), 1);
        tasinan.unshift(bekleyen.i);
      }
      for (let j = 0; j < tasinan.length; j++) {
        const i = tasinan[j];
        const p = pullar[i];
        const h = hedefler[j];
        if (!h) {
          p.yer = null;
          p.gizli = true;
          p.anim = null;
          continue;
        }
        const ilk = p.gizli || !animasyonlu;
        p.yer = { anahtar: h.anahtar, k: h.k };
        p.gizli = false;
        const hp = hedefPoz(renk, h.anahtar, h.k);
        if (ilk) {
          p.poz = hp;
          p.anim = null;
        } else {
          animBaslat(i, hp, h.anahtar === 'bar' ? KIRIK_GECIKME : 0);
        }
      }
      // Yerinde kalanlar: poz güncel olsun (perspektif değişimi vb.)
      for (const i of ids) {
        const p = pullar[i];
        if (!p.yer || p.anim) continue;
        if (surukle && surukle.i === i) continue;
        if (bekleyen && bekleyen.i === i) continue;
        p.poz = hedefPoz(renk, p.yer.anahtar, p.yer.k);
      }
    }
    if (bekleyen) {
      const p = pullar[bekleyen.i];
      // Pul aynı yerde kaldıysa (ret) geri dönüş animasyonu
      if (!p.anim && p.yer) animBaslat(bekleyen.i, hedefPoz(p.renk, p.yer.anahtar, p.yer.k), 0, false);
      bekleyen = null;
    }
    for (let i = 0; i < pullar.length; i++) pulMatrisiYaz(i);
    matrisleriBildir();
  }

  let sonRozetler = [];
  function update(gorunum, benimRengim) {
    const yeni = gorunumuCevir(gorunum, benimRengim ?? null);
    if (!yeni) return false;
    const perspektifDegisti = !model || model.perspektif !== yeni.perspektif;
    // Sıra bendeyken gelen güncelleme (ör. önceki hamlenin onayı) eldeki pulu düşürmez
    if (surukle && (perspektifDegisti || !yeni.benimSiram || !pullar[surukle.i].yer)) endDrag(false);
    const eldekiAnahtar = surukle ? pullar[surukle.i].yer.anahtar : null;
    model = yeni;
    yerlestir(yeni, !perspektifDegisti);
    if (surukle && yerAnahtari(pullar[surukle.i]) !== eldekiAnahtar) surukle = null;
    sonRozetler = rozetleriGuncelle(yeni);

    // Zarlar
    const zarAnim = zarlar.some((z) => z.anim);
    if (yeni.zarlar) {
      const g = zarDurum.gosterilen;
      if (!zarAnim && (!g || g[0] !== yeni.zarlar[0] || g[1] !== yeni.zarlar[1])) {
        zarSabitle(yeni.zarlar, yeni.sira === yeni.perspektif);
      }
      zarDurum.parkSonra = 0;
    } else if (zarDurum.gosterilen) {
      // Gele vb.: zarlar kısa süre görünür kalsın, sonra park
      zarDurum.parkSonra = Math.max(simdi, zarDurum.animBitis || 0) + ZAR_BEKLE;
    }
    return true;
  }

  function easeInOut(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  function tick(nowMs) {
    const t = (Number.isFinite(nowMs) ? nowMs : (typeof performance !== 'undefined' ? performance.now() : Date.now())) / 1000;
    simdi = t;
    let degisti = false;
    for (let i = 0; i < pullar.length; i++) {
      const p = pullar[i];
      const a = p.anim;
      if (!a) continue;
      const u = Math.max(0, Math.min(1, (t - a.t0) / a.sure));
      if (u <= 0) continue;
      const e = easeInOut(u);
      p.poz = {
        x: a.bas.x + (a.hedef.x - a.bas.x) * e,
        y: a.bas.y + (a.hedef.y - a.bas.y) * e + Math.sin(Math.PI * e) * a.yay,
        z: a.bas.z + (a.hedef.z - a.bas.z) * e,
        dik: a.bas.dik + (a.hedef.dik - a.bas.dik) * e,
      };
      if (u >= 1) {
        p.poz = { ...a.hedef };
        p.anim = null;
      }
      pulMatrisiYaz(i);
      degisti = true;
    }
    if (bekleyen && t >= bekleyen.bitis) {
      const p = pullar[bekleyen.i];
      if (p.yer) animBaslat(bekleyen.i, hedefPoz(p.renk, p.yer.anahtar, p.yer.k), 0, false);
      bekleyen = null;
    }
    if (degisti) matrisleriBildir();

    // Zar animasyonu
    for (const z of zarlar) {
      const a = z.anim;
      if (!a) continue;
      const u = Math.max(0, Math.min(1, (t - a.t0) / ZAR_SURE));
      const e = 1 - Math.pow(1 - u, 3);
      const zipla = Math.abs(Math.sin(u * Math.PI * 2.5)) * (1 - u) * (1 - u) * 0.07;
      z.mesh.position.set(
        a.bas.x + (a.hedef.x - a.bas.x) * e,
        a.hedef.y + (a.bas.y - a.hedef.y) * (1 - e) * 0.3 + zipla,
        a.bas.z + (a.hedef.z - a.bas.z) * e,
      );
      const aci = (1 - e) * (1 - e) * a.donus;
      _q.setFromAxisAngle(a.eksen, aci);
      z.mesh.quaternion.copy(a.son).multiply(_q);
      if (u >= 1) {
        z.mesh.position.copy(a.hedef);
        z.mesh.quaternion.copy(a.son);
        z.anim = null;
      }
    }
    if (zarDurum.parkSonra && t >= zarDurum.parkSonra && !zarlar.some((z) => z.anim)) {
      zarDurum.parkSonra = 0;
      if (!model || !model.zarlar) zarParkEt();
    }
  }

  /**
   * Zar atış animasyonu; sonuç `degerler` ile biter.
   * @param {[number, number]} degerler sunucunun attığı zarlar
   * @param {{ benimAtis?: boolean }} [opts] atan bakan oyuncu mu (varsayılan: son görünümde sıra bakandaysa)
   */
  function rollDice(degerler, opts = {}) {
    if (!Array.isArray(degerler) || degerler.length !== 2) return false;
    const [a, b] = degerler.map(Number);
    if (![a, b].every((v) => Number.isInteger(v) && v >= 1 && v <= 6)) return false;
    const benimAtis = opts.benimAtis ?? (model ? model.sira === model.perspektif : true);
    const alan = zarAlani(benimAtis);
    const yon = benimAtis ? 1 : -1;
    [a, b].forEach((d, i) => {
      const z = zarlar[i];
      const hedef = new THREE.Vector3(
        alan.x + (i === 0 ? -0.024 : 0.024) + (Math.random() - 0.5) * 0.02,
        O.tabanY + ZAR_BOYU / 2,
        alan.z + (i === 0 ? 0.008 : -0.008) + (Math.random() - 0.5) * 0.03,
      );
      z.anim = {
        t0: simdi,
        bas: new THREE.Vector3(alan.x + (Math.random() - 0.5) * 0.08, 0.14, yon * (id / 2 + 0.05)),
        hedef,
        son: zarDonusu(d, (Math.random() - 0.5) * 1.2),
        eksen: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
        donus: Math.PI * (5 + Math.random() * 3),
      };
      z.deger = d;
    });
    zarDurum.gosterilen = [a, b];
    zarDurum.animBitis = simdi + ZAR_SURE;
    zarDurum.parkSonra = 0;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Seçme ve sürükleme
  // ---------------------------------------------------------------------------
  const _ters = new THREE.Matrix4();
  const _ray = new THREE.Ray();
  const _duzlem = new THREE.Plane();
  const _nokta = new THREE.Vector3();

  /** Işını tahta yerel uzayına çevirip y = yukseklik düzlemiyle keser; yerel nokta ya da null. */
  function yerelKesisim(raycaster, yukseklik) {
    group.updateMatrixWorld(true);
    _ters.copy(group.matrixWorld).invert();
    _ray.copy(raycaster.ray).applyMatrix4(_ters);
    _duzlem.set(YUKARI, -yukseklik);
    return _ray.intersectPlane(_duzlem, _nokta) ? _nokta.clone() : null;
  }

  function pulunYeri(p) {
    if (!p.yer) return null;
    const a = p.yer.anahtar;
    if (a === 'bar') return { tip: 'bar' };
    if (a === 'top') return { tip: 'toplama' };
    return { tip: 'hane', hane: Number(a.slice(1)) };
  }

  /**
   * Işının altındaki öğe.
   * @returns {{ tip: 'pul', renk, yer, ust: boolean, indeks } | { tip: 'hane', hane } | { tip: 'bar' } | { tip: 'toplama' } | null}
   * Hane numaraları bakan oyuncunun perspektifindedir (oyuncu için kendi hamle numaralandırması).
   */
  function pickAt(raycaster, { pullar: pulDahil = true } = {}) {
    if (!raycaster) return null;
    if (pulDahil) {
      group.updateMatrixWorld(true);
      const hits = raycaster.intersectObject(pulMesh, false);
      for (const h of hits) {
        const i = h.instanceId;
        if (i == null) continue;
        const p = pullar[i];
        if (p.gizli || (surukle && surukle.i === i)) continue;
        const ayni = pullar.filter((q) => q.renk === p.renk && yerAnahtari(q) === yerAnahtari(p)).length;
        return { tip: 'pul', renk: p.renk, yer: pulunYeri(p), ust: p.yer.k === ayni - 1, indeks: i };
      }
    }
    const n = yerelKesisim(raycaster, O.tabanY);
    if (!n) return null;
    return noktadakiYer(n.x, n.z);
  }

  function pickYeri(pick) {
    if (!pick) return null;
    return pick.tip === 'pul' ? pick.yer : pick;
  }

  /**
   * Sürüklemeyi başlatır: seçilen yerdeki bakanın en üst pulunu kaldırır.
   * @returns {{ kaynak: 'bar' | number } | null}
   */
  function beginDrag(pick) {
    if (!model || !model.benimRengim) return null;
    const yer = pickYeri(pick);
    if (!yer || yer.tip === 'toplama') return null;
    const anahtar = yer.tip === 'bar' ? 'bar' : `h${yer.hane}`;
    let ust = -1;
    for (let i = 0; i < pullar.length; i++) {
      const p = pullar[i];
      if (p.renk !== model.benimRengim || yerAnahtari(p) !== anahtar || p.anim) continue;
      // Bırakılıp sunucu yanıtı bekleyen pul yeniden alınmaz; altındaki pul seçilir
      if (bekleyen && bekleyen.i === i) continue;
      if (ust < 0 || p.yer.k > pullar[ust].yer.k) ust = i;
    }
    if (ust < 0) return null;
    const kaynak = yer.tip === 'bar' ? 'bar' : yer.hane;
    surukle = { i: ust, kaynak, son: null };
    const p = pullar[ust];
    p.poz = { ...p.poz, y: SURUKLE_Y };
    pulMatrisiYaz(ust);
    matrisleriBildir();
    return { kaynak };
  }

  function updateDrag(raycaster) {
    if (!surukle) return null;
    // Hedef, imlecin tahta yüzeyinde gösterdiği yerdir. Pul ise yukarıda taşınır; eğik kamerada
    // yukarıdaki düzlemden hesaplanırsa kenar haneler bir yana kayar.
    const yuzey = yerelKesisim(raycaster, O.tabanY);
    const n = yerelKesisim(raycaster, SURUKLE_Y);
    if (!yuzey || !n) return null;
    const sinirX = W / 2 + O.tepsiGenislik + 0.04;
    const sinirZ = D / 2 + 0.02;
    const sinirla = (v, sinir) => Math.max(-sinir, Math.min(sinir, v));
    const son = { x: sinirla(yuzey.x, sinirX), z: sinirla(yuzey.z, sinirZ) };
    const x = sinirla(n.x, sinirX);
    const z = sinirla(n.z, sinirZ);
    surukle.son = son;
    const p = pullar[surukle.i];
    p.poz = { x, y: SURUKLE_Y, z, dik: 0 };
    pulMatrisiYaz(surukle.i);
    matrisleriBildir();
    return noktadakiYer(son.x, son.z);
  }

  /**
   * Sürüklemeyi bitirir. birakildi=true: pul bırakıldığı yerde sunucu yanıtını bekler (gelmezse geri döner).
   * @returns {{ kaynak, yer } | null} yer: bırakılan noktanın altındaki yer
   */
  function endDrag(birakildi = true) {
    if (!surukle) return null;
    const { i, kaynak, son } = surukle;
    surukle = null;
    const p = pullar[i];
    const yer = son ? noktadakiYer(son.x, son.z) : null;
    if (birakildi && yer && son) {
      p.poz = { x: son.x, y: O.cerceveY + O.pulKalinlik, z: son.z, dik: 0 };
      bekleyen = { i, bitis: simdi + BIRAKMA_BEKLE };
      pulMatrisiYaz(i);
      matrisleriBildir();
    } else if (p.yer) {
      animBaslat(i, hedefPoz(p.renk, p.yer.anahtar, p.yer.k), 0, false);
    }
    return { kaynak, yer };
  }

  /** Test / hata ayıklama için anlık durum. */
  function durum() {
    return {
      pullar: pullar.map((p) => ({
        renk: p.renk,
        anahtar: yerAnahtari(p),
        k: p.yer ? p.yer.k : null,
        gizli: p.gizli,
        poz: { ...p.poz },
        animasyonda: !!p.anim,
      })),
      zarlar: zarDurum.gosterilen ? [...zarDurum.gosterilen] : null,
      rozetler: sonRozetler.map((r) => ({ ...r })),
      perspektif: model ? model.perspektif : null,
      surukleniyor: !!surukle,
    };
  }

  function dispose() {
    scene.remove(group);
    pulMesh.dispose();
    halkaMesh.dispose();
    for (const k of kaynaklar) {
      try {
        k.dispose();
      } catch {
        /* yoksay */
      }
    }
    kaynaklar.length = 0;
  }

  for (let i = 0; i < pullar.length; i++) pulMatrisiYaz(i);
  matrisleriBildir();

  return { group, update, tick, pickAt, beginDrag, updateDrag, endDrag, rollDice, durum, dispose };
}
