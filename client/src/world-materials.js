import * as THREE from 'three';
import { sceneTexture } from './world-textures.js';

// Ortak renk paleti (Mekân 4: Üsküdar mahalle kahvesi + eski İstanbul kulübü oyun salonu)
export const C = {
  // Ahşap ve kahvehane lambri / kiriş tonları
  woodDeep: 0x2a1a12,
  woodDark: 0x4a2d1a,
  woodMed: 0x7a4d2e,
  woodLight: 0xb07a4b,
  woodRed: 0x6e2f1f,
  lambriBg: 0x2a1a12,
  lambriSlat1: 0x33200f,
  lambriSlat2: 0x3b2516,
  cornice: 0x2a1a12,
  parkeTint: 0xc9a27e,
  ceilingWood: 0x3a2a1e,
  beamWood: 0x2b1b11,
  wicker: 0xc7a368,

  // Kahvehane tütün sarısı sıva
  plaster: 0xc9ae82,
  plasterTutun: 0xc9ae82,

  // Oyun salonu: koyu şişe yeşili duvar, maun, bordo kadife, halı
  mahogany: 0x4a1d17,
  mahoganyDark: 0x2f120e,
  mahoganyLight: 0x642a20,
  salonWall: 0x18342a,
  salonCarpet: 0x4d151d,
  velvet: 0x5c141d,
  velvetDark: 0x3f0d14,

  // Kumaş, çuha, deri
  leather: 0x7a2b22,
  felt: 0x1f6e3c,
  feltTeal: 0x1d5a4f,

  // "Henüz yok" görsel dili (krem keten toz örtüsü + sönük ışık)
  linen: 0xe6dac1,
  linenShade: 0xd5c5a5,
  lampDim: 0x4a3d28,
  glassDark: 0x101418,
  mirrorDark: 0x1b2226,

  // Metal, ışık ve aksesuarlar
  brass: 0xd8a94a,
  brassDark: 0x9b7428,
  copper: 0xc9833b,
  iron: 0x2a2522,
  gunMetal: 0x2c3035,
  silver: 0xc8ccd0,
  black: 0x141110,
  cream: 0xf1e4c8,
  enamel: 0x1d4a37,
  amberGlass: 0xffcf7a,
  lampGlow: 0xffe6b0,
  marble: 0xe6dccb,
  terracotta: 0xa8553a,
  leaf: 0x3f6e38,
  leaf2: 0x55883f,
  cork: 0xb68a58,
  chalkboard: 0x1b221e,
};

// Paylaşılan malzemeler ve StaticBatch malzeme haritaları (buildWorld çağrısında kurulur)
export function createWorldMaterials() {
  const matte = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 });
  const gloss = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42 });
  const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.75 });
  const velvet = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.04 });
  const linen = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 });
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true });
  const glowDim = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.65,
    emissive: 0x241c10,
    emissiveIntensity: 0.22,
  });
  const mirror = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.14, metalness: 0.88 });

  // Zemin ve tavan malzemeleri
  const parkeFloor = new THREE.MeshStandardMaterial({
    map: sceneTexture('parke', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeatX: 9,
      repeatY: 8,
      fallbackColor: '#7c5334',
    }),
    color: C.parkeTint,
    roughness: 0.72,
  });

  const salonFloor = new THREE.MeshStandardMaterial({
    map: sceneTexture('salon_hali', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeatX: 6,
      repeatY: 9,
      fallbackColor: '#4d151d',
    }),
    roughness: 0.95,
  });

  const ceiling = new THREE.MeshStandardMaterial({
    map: sceneTexture('parke', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeatX: 14,
      repeatY: 8,
      fallbackColor: '#7c5334',
    }),
    color: C.ceilingWood,
    roughness: 0.85,
  });

  // Duvar yüzey dokuları (UV tekrarı StaticBatch planeUV / boxUV ile metrik ölçeklenir)
  const sivaTutun = new THREE.MeshStandardMaterial({
    map: sceneTexture('siva_tutun', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      fallbackColor: '#c9ae82',
    }),
    roughness: 0.9,
  });

  // Salon duvarı (yalnız oyun salonu): iç duvarın salon yüzü (-X) anahtar ışığı hiç almaz, kuzey/batı
  // yüzleri de nokta ışık menzilinin kıyısında kalır. Yeni ışık eklemeden okunur olsun diye dokunun
  // kendisinden hafif öz ışıma (tablo malzemelerindeki yöntem); kahvehane malzemelerine dokunmaz.
  const salonDuvarTex = sceneTexture('salon_duvar', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    fallbackColor: '#18342a',
  });
  const salonDuvar = new THREE.MeshStandardMaterial({
    map: salonDuvarTex,
    emissive: 0xffffff,
    emissiveMap: salonDuvarTex,
    emissiveIntensity: 0.45,
    roughness: 0.82,
  });

  // Mobilya ve dekor dokuları
  const tableWood = new THREE.MeshStandardMaterial({
    map: sceneTexture('masa_ahsap', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      fallbackColor: C.woodDark,
    }),
    vertexColors: true,
    roughness: 0.52,
  });

  const feltGreen = new THREE.MeshStandardMaterial({
    map: sceneTexture('kece_yesil', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      fallbackColor: C.felt,
    }),
    roughness: 0.92,
  });

  const sedir = new THREE.MeshStandardMaterial({
    map: sceneTexture('sedir_cicek', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      fallbackColor: '#a3161c',
    }),
    vertexColors: true,
    roughness: 0.9,
  });

  const duvarKilim = new THREE.MeshStandardMaterial({
    map: sceneTexture('duvar_kilimi', {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      fallbackColor: '#7e2a1c',
    }),
    roughness: 0.96,
  });

  // Kahvehane yer halıları: uçlardaki beyaz saçak UV ile kırpılır, kenarlıklar tam oturur
  function createFloorRugMaterial(assetName, fallbackColor) {
    return new THREE.MeshStandardMaterial({
      map: sceneTexture(assetName, {
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        repeatX: 0.95,
        repeatY: 0.99,
        offsetX: 0.025,
        offsetY: 0.005,
        fallbackColor,
      }),
      roughness: 0.95,
    });
  }
  const kilimKirmizi = createFloorRugMaterial('kilim_kirmizi', '#9e2f25');
  const kilimLacivert = createFloorRugMaterial('kilim_lacivert', '#1f2f4a');

  const hat = new THREE.MeshStandardMaterial({
    map: sceneTexture('hat_levha', {
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      fallbackColor: '#141210',
    }),
    roughness: 0.55,
  });

  const bogazTex = sceneTexture('tablo_bogaz', {
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    fallbackColor: '#6d7b5a',
  });
  const tabloBogaz = new THREE.MeshStandardMaterial({
    map: bogazTex,
    emissive: 0xffffff,
    emissiveMap: bogazTex,
    emissiveIntensity: 0.2,
    roughness: 0.65,
  });

  const galataTex = sceneTexture('tablo_galata', {
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    fallbackColor: '#45607a',
  });
  const tabloGalata = new THREE.MeshStandardMaterial({
    map: galataTex,
    emissive: 0xffffff,
    emissiveMap: galataTex,
    emissiveIntensity: 0.2,
    roughness: 0.65,
  });

  const haritaTex = sceneTexture('tablo_harita', {
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    fallbackColor: '#bfa87e',
  });
  const tabloHarita = new THREE.MeshStandardMaterial({
    map: haritaTex,
    emissive: 0xffffff,
    emissiveMap: haritaTex,
    emissiveIntensity: 0.18,
    roughness: 0.68,
  });

  // Statik zemin/mobilya toplu çizim belirtimleri (gölge verir ve alır)
  const batch = {
    matte: { material: matte, cast: true, receive: true },
    gloss: { material: gloss, cast: true, receive: true },
    metal: { material: metal, cast: true, receive: false },
    velvet: { material: velvet, cast: true, receive: true },
    linen: { material: linen, cast: true, receive: true },
    glow: { material: glow },
    glowDim: { material: glowDim },
    mirror: { material: mirror, receive: true },
    tableWood: { material: tableWood, cast: true, receive: true },
    feltGreen: { material: feltGreen, cast: true, receive: true },
    sedir: { material: sedir, cast: true, receive: true },
    kilimKirmizi: { material: kilimKirmizi, receive: true },
    kilimLacivert: { material: kilimLacivert, receive: true },
  };

  // Duvar toplu çizim belirtimleri (gölge vermez — dış ve iç duvar oda içine geniş gölge düşürmez)
  const wall = {
    matte: { material: matte, receive: true },
    gloss: { material: gloss, receive: true },
    metal: { material: metal },
    velvet: { material: velvet, receive: true },
    linen: { material: linen, receive: true },
    glow: { material: glow },
    glowDim: { material: glowDim },
    mirror: { material: mirror, receive: true },
    sivaTutun: { material: sivaTutun, receive: true },
    salonDuvar: { material: salonDuvar, receive: true },
    tableWood: { material: tableWood, receive: true },
    duvarKilim: { material: duvarKilim, receive: true },
    hat: { material: hat },
    tabloBogaz: { material: tabloBogaz },
    tabloGalata: { material: tabloGalata },
    tabloHarita: { material: tabloHarita },
  };

  // Tavan ve sarkan öğeler belirtimleri (gölge vermez)
  const ceilingBatch = {
    matte: { material: matte },
    gloss: { material: gloss },
    metal: { material: metal },
    glow: { material: glow },
    glowDim: { material: glowDim },
  };

  return {
    matte,
    gloss,
    metal,
    velvet,
    linen,
    glow,
    glowDim,
    mirror,
    parkeFloor,
    salonFloor,
    ceiling,
    sivaTutun,
    salonDuvar,
    tableWood,
    feltGreen,
    sedir,
    duvarKilim,
    kilimKirmizi,
    kilimLacivert,
    hat,
    tabloBogaz,
    tabloGalata,
    tabloHarita,
    batch,
    wall,
    ceilingBatch,
  };
}
