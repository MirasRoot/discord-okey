import * as THREE from 'three';
import { SEMAVER_COUNTER, WALL_INNER } from './constants.js';
import portreUrl from './assets/ejderha-portre.jpg';

// Çay ocağı duvarında (kuzey) semaver tezgâhının üstünde yaldız çerçeveli absürt portre.
// Önceki sürüme göre bir tık büyük (0.95x1.42 → 1.2x1.8); duvara asılı, ayrı pano yok.
// parent: kuzey duvar grubu (kamera duvarın arkasına geçince duvarla birlikte gizlenir).
export function addCounterPortrait(parent) {
  const group = new THREE.Group();
  group.position.set(SEMAVER_COUNTER.x, 0, -WALL_INNER + 0.02);
  parent.add(group);

  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4a43c, roughness: 0.34, metalness: 0.78 });

  // Portre: 2:3 oranlı tuval; alt kenarı semaverin tepesinin (~2.09) üstünde
  const picW = 1.2;
  const picH = 1.8;
  const picY = 2.3 + picH / 2;
  const picZ = 0.06;

  const tex = new THREE.TextureLoader().load(portreUrl);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  // Hafif emissive: loş duvarda da yüz okunur kalsın
  const canvasMat = new THREE.MeshStandardMaterial({
    map: tex,
    emissive: 0xffffff,
    emissiveMap: tex,
    emissiveIntensity: 0.5,
    roughness: 0.7,
  });
  const canvas = new THREE.Mesh(new THREE.PlaneGeometry(picW, picH), canvasMat);
  canvas.position.set(0, picY, picZ);
  group.add(canvas);

  // Yaldız çerçeve (4 çıta)
  const t = 0.13;
  const frameDepth = 0.09;
  const hBar = new THREE.BoxGeometry(picW + t * 2, t, frameDepth);
  const vBar = new THREE.BoxGeometry(t, picH, frameDepth);
  for (const [geo, x, y] of [
    [hBar, 0, picY + picH / 2 + t / 2],
    [hBar, 0, picY - picH / 2 - t / 2],
    [vBar, -picW / 2 - t / 2, picY],
    [vBar, picW / 2 + t / 2, picY],
  ]) {
    const bar = new THREE.Mesh(geo, goldMat);
    bar.position.set(x, y, picZ);
    group.add(bar);
  }

  // Çerçevenin üstünde pirinç tablo lambası
  const lampY = picY + picH / 2 + t + 0.06;
  const lampArm = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.24, 6), goldMat);
  lampArm.rotation.x = Math.PI / 2;
  lampArm.position.set(0, lampY, picZ + 0.12);
  group.add(lampArm);
  const lampHood = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.6, 10), goldMat);
  lampHood.rotation.z = Math.PI / 2;
  lampHood.position.set(0, lampY, picZ + 0.24);
  group.add(lampHood);

  return group;
}
