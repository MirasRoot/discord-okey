import * as THREE from 'three';
import { createTeaGlassMesh } from './tea.js';
import { ayakTemasSayisi } from './efektler.js';

// Tüm avatarlar arasında paylaşılan düşük poligonlu geometriler
const torsoGeo = new THREE.CapsuleGeometry(0.27, 0.44, 4, 8);
const headGeo = new THREE.SphereGeometry(0.23, 10, 8);
const eyeGeo = new THREE.SphereGeometry(0.03, 6, 6);

// Omuz ve kalça ekleminden dönmesi için geometri merkezlerini yukarı kaydır
const armGeo = new THREE.BoxGeometry(0.14, 0.5, 0.14);
armGeo.translate(0, -0.21, 0);

const legGeo = new THREE.BoxGeometry(0.16, 0.56, 0.16);
legGeo.translate(0, -0.28, 0);

const sharedSkinMat = new THREE.MeshStandardMaterial({ color: 0xf0c79e, roughness: 0.78 });
const sharedPantsMat = new THREE.MeshStandardMaterial({ color: 0x323946, roughness: 0.85 });
const sharedEyeMat = new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.4 });

const shirtMatCache = new Map();

function getShirtMaterial(hexColor) {
  let mat = shirtMatCache.get(hexColor);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color: hexColor,
      roughness: 0.72,
    });
    shirtMatCache.set(hexColor, mat);
  }
  return mat;
}

// Paylaşılan "POF!" vuruş efekti dokusu (bir kez çizilir)
function createPofTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  // Yıldız patlaması arka planı
  ctx.save();
  ctx.translate(96, 64);
  ctx.beginPath();
  const spikes = 10;
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? 58 : 34;
    const angle = (i * Math.PI) / spikes;
    const x = Math.cos(angle) * r * 1.25;
    const y = Math.sin(angle) * r * 0.9;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = '#ffcf33';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#d9481e';
  ctx.stroke();
  ctx.restore();

  ctx.font = '900 38px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#3b1206';
  ctx.strokeText('POF!', 96, 66);
  ctx.fillStyle = '#fff9e6';
  ctx.fillText('POF!', 96, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const sharedPofTexture = createPofTexture();

// İsim + çay sayacı + uzakta etiketini yalnızca veri değiştiğinde canvas'a çizer
function drawNameplate(canvas, ctx, name, teaGiven, highlighted, away) {
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const displayName = away ? `${name} (uzakta)` : name;
  const label = teaGiven > 0 ? `${displayName}  🍵×${teaGiven}` : displayName;

  ctx.font = '700 30px "Segoe UI", system-ui, sans-serif';
  const metrics = ctx.measureText(label);
  const padX = 22;
  const pillW = Math.min(w - 12, Math.max(110, metrics.width + padX * 2));
  const pillH = 54;
  const pillX = (w - pillW) * 0.5;
  const pillY = (h - pillH) * 0.5;
  const radius = 16;

  // Yarı saydam arka plan hapı
  ctx.beginPath();
  ctx.moveTo(pillX + radius, pillY);
  ctx.lineTo(pillX + pillW - radius, pillY);
  ctx.quadraticCurveTo(pillX + pillW, pillY, pillX + pillW, pillY + radius);
  ctx.lineTo(pillX + pillW, pillY + pillH - radius);
  ctx.quadraticCurveTo(pillX + pillW, pillY + pillH, pillX + pillW - radius, pillY + pillH);
  ctx.lineTo(pillX + radius, pillY + pillH);
  ctx.quadraticCurveTo(pillX, pillY + pillH, pillX, pillY + pillH - radius);
  ctx.lineTo(pillX, pillY + radius);
  ctx.quadraticCurveTo(pillX, pillY, pillX + radius, pillY);
  ctx.closePath();

  ctx.fillStyle = highlighted
    ? 'rgba(54, 38, 10, 0.86)'
    : away
      ? 'rgba(42, 24, 20, 0.72)'
      : 'rgba(22, 15, 11, 0.68)';
  ctx.fill();

  ctx.lineWidth = highlighted ? 4 : 2;
  ctx.strokeStyle = highlighted
    ? '#ffe047'
    : away
      ? 'rgba(240, 164, 130, 0.58)'
      : 'rgba(255, 224, 180, 0.35)';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = highlighted ? '#ffe45e' : away ? '#e2c5b5' : '#fff8ef';
  ctx.fillText(label, w * 0.5, h * 0.5 + 1, pillW - 18);
}

export function createAvatar({ name, color, teaGiven = 0, away = false }) {
  const group = new THREE.Group();
  const bodyPivot = new THREE.Group();
  group.add(bodyPivot);

  const shirtMat = getShirtMaterial(color);

  // Gövde
  const torso = new THREE.Mesh(torsoGeo, shirtMat);
  torso.position.y = 0.96;
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  // Kafa + gözler (+Z yönüne bakar)
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.56;
  bodyPivot.add(headGroup);

  const head = new THREE.Mesh(headGeo, sharedSkinMat);
  head.castShadow = true;
  headGroup.add(head);

  const eyeL = new THREE.Mesh(eyeGeo, sharedEyeMat);
  eyeL.position.set(0.08, 0.03, 0.2);
  headGroup.add(eyeL);

  const eyeR = new THREE.Mesh(eyeGeo, sharedEyeMat);
  eyeR.position.set(-0.08, 0.03, 0.2);
  headGroup.add(eyeR);

  // Kollar (sağ kol -X tarafı çünkü karakter +Z'ye bakıyor)
  const armL = new THREE.Mesh(armGeo, shirtMat);
  armL.position.set(0.36, 1.24, 0);
  armL.castShadow = true;
  bodyPivot.add(armL);

  const armR = new THREE.Mesh(armGeo, shirtMat);
  armR.position.set(-0.36, 1.24, 0);
  armR.castShadow = true;
  bodyPivot.add(armR);

  // Sağ elde tutulan çay bardağı noktası
  const handAnchor = new THREE.Group();
  handAnchor.position.set(0, -0.45, 0.14);
  armR.add(handAnchor);

  const heldTeaGlass = createTeaGlassMesh();
  heldTeaGlass.rotation.x = 0.85;
  heldTeaGlass.visible = false;
  handAnchor.add(heldTeaGlass);

  // Bacaklar
  const legL = new THREE.Mesh(legGeo, sharedPantsMat);
  legL.position.set(0.13, 0.56, 0);
  legL.castShadow = true;
  bodyPivot.add(legL);

  const legR = new THREE.Mesh(legGeo, sharedPantsMat);
  legR.position.set(-0.13, 0.56, 0);
  legR.castShadow = true;
  bodyPivot.add(legR);

  // İsim etiketi sprite'ı
  const nameCanvas = document.createElement('canvas');
  nameCanvas.width = 512;
  nameCanvas.height = 96;
  const nameCtx = nameCanvas.getContext('2d');

  const nameTexture = new THREE.CanvasTexture(nameCanvas);
  nameTexture.colorSpace = THREE.SRGBColorSpace;
  const nameMat = new THREE.SpriteMaterial({
    map: nameTexture,
    transparent: true,
    depthWrite: false,
  });
  const nameSprite = new THREE.Sprite(nameMat);
  nameSprite.position.set(0, 2.2, 0);
  nameSprite.scale.set(2.55, 0.48, 1);
  group.add(nameSprite);

  // "POF!" darbe sprite'ı
  const pofMat = new THREE.SpriteMaterial({
    map: sharedPofTexture,
    transparent: true,
    depthWrite: false,
  });
  const pofSprite = new THREE.Sprite(pofMat);
  pofSprite.position.set(0, 2.05, 0);
  pofSprite.scale.set(0.95, 0.64, 1);
  pofSprite.visible = false;
  group.add(pofSprite);

  // Etiket önbelleği
  let cachedName = '';
  let cachedTea = -1;
  let cachedHighlighted = null;
  let cachedAway = null;

  function setLabel(nextName, nextTeaGiven, highlighted, nextAway = false) {
    const isAway = Boolean(nextAway);
    if (
      nextName === cachedName &&
      nextTeaGiven === cachedTea &&
      highlighted === cachedHighlighted &&
      isAway === cachedAway
    ) {
      return;
    }
    cachedName = nextName;
    cachedTea = nextTeaGiven;
    cachedHighlighted = highlighted;
    cachedAway = isAway;
    drawNameplate(nameCanvas, nameCtx, nextName, nextTeaGiven, highlighted, isAway);
    nameTexture.needsUpdate = true;
  }

  setLabel(name, teaGiven, false, away);

  // Prosedürel animasyon durumları
  let walkPhase = 0;
  let footfalls = 0; // yürüme animasyonunda ayağın yere bastığı an sayısı (adım sesi buna bağlı)
  let idlePhase = Math.random() * Math.PI * 2;
  let punchTimer = 0; // 0..0.25
  let staggerTimer = 0; // 0..0.5
  let teaHoldTimer = 0; // 0..3.0

  const PUNCH_DUR = 0.25;
  const STAGGER_DUR = 0.5;

  function triggerPunch() {
    punchTimer = PUNCH_DUR;
  }

  function triggerStagger() {
    staggerTimer = STAGGER_DUR;
  }

  function holdTea(seconds) {
    teaHoldTimer = seconds;
    heldTeaGlass.visible = true;
  }

  function getHandWorldPosition(outVec) {
    return handAnchor.getWorldPosition(outVec);
  }

  function update(dt, anim, speed = 0) {
    idlePhase += dt;

    if (punchTimer > 0) punchTimer = Math.max(0, punchTimer - dt);
    if (staggerTimer > 0) staggerTimer = Math.max(0, staggerTimer - dt);
    if (teaHoldTimer > 0) {
      teaHoldTimer = Math.max(0, teaHoldTimer - dt);
      if (teaHoldTimer === 0) heldTeaGlass.visible = false;
    }

    // Temel poz sıfırlaması
    bodyPivot.position.set(0, 0, 0);
    bodyPivot.rotation.set(0, 0, 0);
    armL.position.set(0.36, 1.24, 0);
    armR.position.set(-0.36, 1.24, 0);
    armL.rotation.set(0, 0, 0.06);
    armR.rotation.set(0, 0, -0.06);
    legL.rotation.set(0, 0, 0);
    legR.rotation.set(0, 0, 0);
    torso.position.y = 0.96;
    headGroup.position.y = 1.56;

    if (anim === 'sit') {
      // Oturma pozu: bacaklar öne uzanır, gövde sandalyeye iner
      bodyPivot.position.y = -0.17;
      legL.rotation.x = -Math.PI * 0.46;
      legR.rotation.x = -Math.PI * 0.46;
      armL.rotation.x = -0.62;
      armR.rotation.x = -0.62;
      const breath = Math.sin(idlePhase * 2.1) * 0.015;
      torso.position.y = 0.96 + breath;
      headGroup.position.y = 1.56 + breath;
    } else if (anim === 'walk') {
      const cadence = speed > 5.0 ? 12.0 : 8.5;
      const oncekiFaz = walkPhase;
      walkPhase += dt * cadence;
      footfalls += ayakTemasSayisi(oncekiFaz, walkPhase);
      const swing = Math.sin(walkPhase);
      legL.rotation.x = swing * 0.65;
      legR.rotation.x = -swing * 0.65;
      armL.rotation.x = -swing * 0.55;
      armR.rotation.x = swing * 0.55;
      bodyPivot.position.y = Math.abs(swing) * 0.045;
    } else {
      // Idle hafif nefes alma
      const breath = Math.sin(idlePhase * 2.3) * 0.022;
      torso.position.y = 0.96 + breath;
      headGroup.position.y = 1.56 + breath;
      armL.position.y = 1.24 + breath * 0.7;
      armR.position.y = 1.24 + breath * 0.7;
    }

    // Elde çay bardağı tutma pozu
    if (teaHoldTimer > 0 && punchTimer === 0) {
      armR.rotation.x = -0.85;
      armR.rotation.z = -0.05;
    }

    // Yumruk animasyonu (0.25 sn): sağ kol hızla öne uzanıp geri döner
    if (punchTimer > 0) {
      const p = 1 - punchTimer / PUNCH_DUR;
      const pulse = Math.sin(p * Math.PI);
      armR.rotation.x = -Math.PI * 0.52 * pulse;
      armR.position.z = 0.26 * pulse;
      bodyPivot.rotation.y = 0.32 * pulse;
    }

    // Yumruk yeme sendelemesi (0.5 sn) + "POF!" sprite'ı
    if (staggerTimer > 0) {
      const s = 1 - staggerTimer / STAGGER_DUR;
      const decay = 1 - s;
      bodyPivot.rotation.x = -0.48 * Math.sin(s * Math.PI);
      bodyPivot.rotation.z = Math.sin(s * 24) * 0.16 * decay;

      pofSprite.visible = true;
      pofSprite.position.y = 1.95 + s * 0.55;
      const pop = s < 0.2 ? s / 0.2 : 1;
      pofSprite.scale.set(0.95 * pop, 0.64 * pop, 1);
      pofMat.opacity = decay > 0.35 ? 1 : decay / 0.35;
    } else if (pofSprite.visible) {
      pofSprite.visible = false;
    }
  }

  // Kamera yaklaşınca kendi avatarını soluklaştırma/gizleme (malzemeler yalnız bir kez klonlanır)
  let fadeEntries = null;
  let currentOpacity = 1;

  function ensureClonedMaterials() {
    if (fadeEntries) return;
    const clonedByOrig = new Map();
    fadeEntries = [];
    bodyPivot.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const orig = obj.material;
      let entry = clonedByOrig.get(orig);
      if (!entry) {
        const cloned = orig.clone();
        entry = {
          mat: cloned,
          baseOpacity: orig.opacity,
          baseTransparent: orig.transparent,
          baseDepthWrite: orig.depthWrite,
        };
        clonedByOrig.set(orig, entry);
        fadeEntries.push(entry);
      }
      obj.material = entry.mat;
    });
  }

  function setVisibility(visible, opacity = 1) {
    group.visible = Boolean(visible);
    if (!visible) return;

    const next = Math.max(0, Math.min(1, opacity));
    if (Math.abs(next - currentOpacity) < 0.001) return;
    currentOpacity = next;

    const isFaded = next < 0.999;
    if (isFaded) {
      ensureClonedMaterials();
    }
    if (fadeEntries) {
      for (let i = 0; i < fadeEntries.length; i++) {
        const e = fadeEntries[i];
        const targetTransparent = isFaded ? true : e.baseTransparent;
        e.mat.opacity = isFaded ? e.baseOpacity * next : e.baseOpacity;
        if (e.mat.transparent !== targetTransparent) {
          e.mat.transparent = targetTransparent;
          e.mat.needsUpdate = true;
        }
        e.mat.depthWrite = isFaded ? false : e.baseDepthWrite;
      }
    }
    nameMat.opacity = next;
  }

  function dispose() {
    nameTexture.dispose();
    nameMat.dispose();
    pofMat.dispose();
    if (fadeEntries) {
      for (let i = 0; i < fadeEntries.length; i++) {
        fadeEntries[i].mat.dispose();
      }
      fadeEntries = null;
    }
  }

  return {
    group,
    setLabel,
    setVisibility,
    triggerPunch,
    triggerStagger,
    holdTea,
    getHandWorldPosition,
    getFootfalls: () => footfalls,
    update,
    dispose,
  };
}
