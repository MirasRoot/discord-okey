import * as THREE from 'three';
import { SEMAVER_COUNTER } from './constants.js';
import portreUrl from './assets/ejderha-portre.jpg';

// Semaver tezgâhının arkasında ahşap pano + yaldız çerçeveli absürt portre.
// Pano, tezgâhın mevcut AABB çarpışma kutusunun içinde kalır (z: -10.25 sınırı).
export function addCounterPortrait(scene) {
  const group = new THREE.Group();
  group.position.set(SEMAVER_COUNTER.x, 0, SEMAVER_COUNTER.z - SEMAVER_COUNTER.depth / 2 - 0.06);
  scene.add(group);

  const boardMat = new THREE.MeshStandardMaterial({ color: 0x4a2e1a, roughness: 0.86 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4a43c, roughness: 0.34, metalness: 0.78 });

  // Arka pano (tezgâh genişliğinde)
  const boardH = 3.85;
  const board = new THREE.Mesh(new THREE.BoxGeometry(SEMAVER_COUNTER.width, boardH, 0.08), boardMat);
  board.position.y = boardH / 2;
  board.castShadow = true;
  board.receiveShadow = true;
  group.add(board);

  // Portre: 2:3 oranlı tuval; alt kenarı semaverin tepesinin (~2.09) üstünde
  const picW = 0.95;
  const picH = 1.42;
  const picY = 2.2 + picH / 2;
  const picZ = 0.07;

  const tex = new THREE.TextureLoader().load(portreUrl);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  // Hafif emissive: gölgede kalsa da yüz okunur kalsın
  const canvasMat = new THREE.MeshStandardMaterial({
    map: tex,
    emissive: 0xffffff,
    emissiveMap: tex,
    emissiveIntensity: 0.55,
    roughness: 0.7,
  });
  const canvas = new THREE.Mesh(new THREE.PlaneGeometry(picW, picH), canvasMat);
  canvas.position.set(0, picY, picZ);
  group.add(canvas);

  // Yaldız çerçeve (4 çıta)
  const t = 0.11;
  const frameDepth = 0.08;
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
    bar.castShadow = true;
    group.add(bar);
  }

  // Çerçevenin üstünde küçük pirinç tablo lambası
  const lampArm = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 6), goldMat);
  lampArm.rotation.x = Math.PI / 2;
  lampArm.position.set(0, picY + picH / 2 + t + 0.08, picZ + 0.11);
  group.add(lampArm);
  const lampHood = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.5, 10), goldMat);
  lampHood.rotation.z = Math.PI / 2;
  lampHood.position.set(0, picY + picH / 2 + t + 0.08, picZ + 0.22);
  group.add(lampHood);

  return group;
}
