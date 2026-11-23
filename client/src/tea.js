import * as THREE from 'three';
import { SEMAVER_ORIGIN } from './constants.js';

// İnce belli çay bardağı profili (paylaşılan LatheGeometry)
const glassPoints = [
  new THREE.Vector2(0.0, 0.0),
  new THREE.Vector2(0.052, 0.0),
  new THREE.Vector2(0.066, 0.048),
  new THREE.Vector2(0.042, 0.125),
  new THREE.Vector2(0.064, 0.215),
  new THREE.Vector2(0.06, 0.225),
];

const teaPoints = [
  new THREE.Vector2(0.0, 0.015),
  new THREE.Vector2(0.046, 0.015),
  new THREE.Vector2(0.058, 0.052),
  new THREE.Vector2(0.037, 0.125),
  new THREE.Vector2(0.053, 0.185),
  new THREE.Vector2(0.0, 0.185),
];

const sharedGlassGeo = new THREE.LatheGeometry(glassPoints, 14);
const sharedTeaGeo = new THREE.LatheGeometry(teaPoints, 12);
const sharedSaucerGeo = new THREE.CylinderGeometry(0.095, 0.068, 0.016, 12);

const sharedGlassMat = new THREE.MeshStandardMaterial({
  color: 0xeef8ff,
  transparent: true,
  opacity: 0.42,
  roughness: 0.15,
  metalness: 0.1,
});

const sharedTeaMat = new THREE.MeshStandardMaterial({
  color: 0x8f240a,
  emissive: 0x2c0900,
  roughness: 0.25,
});

const sharedSaucerMat = new THREE.MeshStandardMaterial({
  color: 0xd93829,
  roughness: 0.45,
});

// Paylaşılan geometrilerle ince belli çay bardağı grubu üretir
export function createTeaGlassMesh() {
  const group = new THREE.Group();

  const saucer = new THREE.Mesh(sharedSaucerGeo, sharedSaucerMat);
  saucer.position.y = 0.008;
  group.add(saucer);

  const liquid = new THREE.Mesh(sharedTeaGeo, sharedTeaMat);
  liquid.position.y = 0.014;
  group.add(liquid);

  const glass = new THREE.Mesh(sharedGlassGeo, sharedGlassMat);
  glass.position.y = 0.014;
  group.add(glass);

  return group;
}

const FLIGHT_DURATION = 1.0; // saniye
const ARC_HEIGHT = 2.6;
const HOLD_DURATION = 3.0; // saniye

// Semaverden hedef oyuncunun eline uçan çay bardaklarını yönetir
export function createTeaFlightManager(scene) {
  const activeFlights = [];
  const pool = [];
  const tmpTargetPos = new THREE.Vector3();

  function acquireMesh() {
    if (pool.length > 0) {
      const m = pool.pop();
      m.visible = true;
      return m;
    }
    const m = createTeaGlassMesh();
    m.scale.setScalar(1.15);
    scene.add(m);
    return m;
  }

  function releaseMesh(mesh) {
    mesh.visible = false;
    pool.push(mesh);
  }

  function spawn(targetId, fallbackPos) {
    const mesh = acquireMesh();
    mesh.position.set(SEMAVER_ORIGIN.x, SEMAVER_ORIGIN.y, SEMAVER_ORIGIN.z);
    mesh.rotation.set(0, 0, 0);

    activeFlights.push({
      mesh,
      targetId,
      elapsed: 0,
      startX: SEMAVER_ORIGIN.x,
      startY: SEMAVER_ORIGIN.y,
      startZ: SEMAVER_ORIGIN.z,
      lastX: fallbackPos ? fallbackPos.x : 0,
      lastY: fallbackPos ? fallbackPos.y : 1.0,
      lastZ: fallbackPos ? fallbackPos.z : 0,
    });
  }

  function update(dt, getTargetAvatar) {
    for (let i = activeFlights.length - 1; i >= 0; i--) {
      const f = activeFlights[i];
      f.elapsed += dt;
      const t = Math.min(1, f.elapsed / FLIGHT_DURATION);

      const avatar = getTargetAvatar(f.targetId);
      if (avatar) {
        avatar.getHandWorldPosition(tmpTargetPos);
        f.lastX = tmpTargetPos.x;
        f.lastY = tmpTargetPos.y;
        f.lastZ = tmpTargetPos.z;
      }

      const x = f.startX + (f.lastX - f.startX) * t;
      const z = f.startZ + (f.lastZ - f.startZ) * t;
      const baseY = f.startY + (f.lastY - f.startY) * t;
      const arcY = Math.sin(t * Math.PI) * ARC_HEIGHT;

      f.mesh.position.set(x, baseY + arcY, z);
      f.mesh.rotation.y = t * Math.PI * 2;
      f.mesh.rotation.z = Math.sin(t * Math.PI) * 0.18;

      if (t >= 1) {
        releaseMesh(f.mesh);
        activeFlights.splice(i, 1);
        if (avatar) {
          avatar.holdTea(HOLD_DURATION);
        }
      }
    }
  }

  return { spawn, update };
}
