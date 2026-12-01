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
// onArrive(x, z): bardak alıcının eline vardığında (şıngırtı sesi için)
export function createTeaFlightManager(scene, onArrive) {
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
        if (typeof onArrive === 'function') onArrive(f.lastX, f.lastZ);
        if (avatar) {
          avatar.holdTea(HOLD_DURATION);
        }
      }
    }
  }

  return { spawn, update };
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

// Menü ikonu için basit inline SVG ince belli çay bardağı (dış dosya yok, innerHTML yok)
export function createTeaIconSvg({ size = 18 } = {}) {
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    fill: 'none',
    'aria-hidden': 'true',
  });

  // Buhar kıvrımları
  svg.appendChild(
    svgEl('path', {
      d: 'M10 4.6C9.5 3.6 10.6 2.9 10.2 1.8',
      stroke: '#ffe4b5',
      'stroke-width': 1.2,
      'stroke-linecap': 'round',
      opacity: 0.78,
    })
  );
  svg.appendChild(
    svgEl('path', {
      d: 'M14 4.8C13.6 3.7 14.7 3.0 14.2 1.9',
      stroke: '#ffe4b5',
      'stroke-width': 1.2,
      'stroke-linecap': 'round',
      opacity: 0.78,
    })
  );

  // Çay tabağı
  svg.appendChild(
    svgEl('ellipse', {
      cx: 12,
      cy: 20.4,
      rx: 7.4,
      ry: 1.9,
      fill: '#d93829',
      stroke: '#ff9e8a',
      'stroke-width': 0.8,
    })
  );

  // Demli çay sıvısı (ince belli profil)
  svg.appendChild(
    svgEl('path', {
      d: 'M8.5 9.8C8.9 11.4 9.5 12.6 9.1 14.3C8.5 16.4 8.3 18.0 9.4 19.3H14.6C15.7 18.0 15.5 16.4 14.9 14.3C14.5 12.6 15.1 11.4 15.5 9.8Z',
      fill: '#b83214',
    })
  );

  // İnce belli cam bardak dış çizgisi
  svg.appendChild(
    svgEl('path', {
      d: 'M7.4 6.6C7.8 9.2 9.1 11.4 8.7 13.8C8.1 16.3 7.9 18.3 9.2 19.8H14.8C16.1 18.3 15.9 16.3 15.3 13.8C14.9 11.4 16.2 9.2 16.6 6.6Z',
      fill: 'rgba(238, 248, 255, 0.16)',
      stroke: '#ffe7c2',
      'stroke-width': 1.35,
      'stroke-linejoin': 'round',
    })
  );

  // Bardak üst ağzı ve sıvı parıltısı
  svg.appendChild(
    svgEl('ellipse', {
      cx: 12,
      cy: 6.6,
      rx: 4.6,
      ry: 1.0,
      fill: 'rgba(255, 245, 230, 0.14)',
      stroke: '#ffe7c2',
      'stroke-width': 1.1,
    })
  );
  svg.appendChild(
    svgEl('path', {
      d: 'M10.1 15.2C10.0 16.4 10.1 17.4 10.6 18.2',
      stroke: '#ffd59e',
      'stroke-width': 1.0,
      'stroke-linecap': 'round',
      opacity: 0.72,
    })
  );

  return svg;
}

// Çay ikram türü tanımı (ikram.js kayıt defterinde kullanılır)
export const CAY_IKRAM = {
  id: 'cay',
  label: 'Çay ikram et',
  createIcon: createTeaIconSvg,
  formatToast(fromName, toName) {
    return `${fromName}, ${toName}'ye çay ısmarladı 🍵`;
  },
};
