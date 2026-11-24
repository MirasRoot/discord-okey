import * as THREE from 'three';
import {
  BOX_COLLIDERS,
  CIRCLE_COLLIDERS,
  MAP_LIMIT,
  MAP_SIZE,
  OKEY_TABLES,
  PLAYER_RADIUS,
  SEMAVER_COUNTER,
  SIDE_TABLES,
  TREES,
} from './constants.js';
import { createTeaGlassMesh } from './tea.js';
import { addCounterPortrait } from './portrait.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

// Duvar, okey masası, semaver tezgâhı, yan masalar ve ağaçlar için basit çarpışma çözümü
export function resolvePlayerCollisions(pos) {
  let x = clamp(pos.x, -MAP_LIMIT, MAP_LIMIT);
  let z = clamp(pos.z, -MAP_LIMIT, MAP_LIMIT);

  // AABB itme
  for (let i = 0; i < BOX_COLLIDERS.length; i++) {
    const box = BOX_COLLIDERS[i];
    const cx = clamp(x, box.x - box.halfW, box.x + box.halfW);
    const cz = clamp(z, box.z - box.halfD, box.z + box.halfD);
    const dx = x - cx;
    const dz = z - cz;
    const distSq = dx * dx + dz * dz;

    if (distSq < PLAYER_RADIUS * PLAYER_RADIUS) {
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = PLAYER_RADIUS - dist;
        x += (dx / dist) * push;
        z += (dz / dist) * push;
      } else {
        const penX = box.halfW + PLAYER_RADIUS - Math.abs(x - box.x);
        const penZ = box.halfD + PLAYER_RADIUS - Math.abs(z - box.z);
        if (penX < penZ) x += x >= box.x ? penX : -penX;
        else z += z >= box.z ? penZ : -penZ;
      }
    }
  }

  // Dairesel engellerden itme
  for (let i = 0; i < CIRCLE_COLLIDERS.length; i++) {
    const c = CIRCLE_COLLIDERS[i];
    const dx = x - c.x;
    const dz = z - c.z;
    const minDist = PLAYER_RADIUS + c.r;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDist * minDist) {
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = minDist - dist;
        x += (dx / dist) * push;
        z += (dz / dist) * push;
      } else {
        x += minDist;
      }
    }
  }

  pos.x = clamp(x, -MAP_LIMIT, MAP_LIMIT);
  pos.z = clamp(z, -MAP_LIMIT, MAP_LIMIT);
}

// Low-poly Kahvehane ve Çay Bahçesi sahnesini kurar
export function buildWorld(scene) {
  // Sıcak gün batımı atmosferi
  scene.background = new THREE.Color(0xe59f71);
  scene.fog = new THREE.Fog(0xe59f71, 25, 62);

  // Tek directional ışık + hemisphere ışık, küçük gölge haritası (1024)
  const hemiLight = new THREE.HemisphereLight(0xffe0b8, 0x4b5c48, 0.88);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffcf94, 1.85);
  sunLight.position.set(17, 21, 13);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 62;
  sunLight.shadow.camera.left = -18;
  sunLight.shadow.camera.right = 18;
  sunLight.shadow.camera.top = 18;
  sunLight.shadow.camera.bottom = -18;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);

  // Paylaşılan temel malzemeler
  const woodDarkMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.85 });
  const woodMedMat = new THREE.MeshStandardMaterial({ color: 0x8a5b38, roughness: 0.84 });
  const woodLightMat = new THREE.MeshStandardMaterial({ color: 0xb68152, roughness: 0.82 });
  const feltMat = new THREE.MeshStandardMaterial({ color: 0x1f6e3c, roughness: 0.92 });
  const plasterMat = new THREE.MeshStandardMaterial({ color: 0xe6cfb2, roughness: 0.9 });
  const grassMat = new THREE.MeshStandardMaterial({ color: 0x577e48, roughness: 0.95 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xb3a188, roughness: 0.92 });
  const rugMat = new THREE.MeshStandardMaterial({ color: 0x9e362c, roughness: 0.95 });
  const copperMat = new THREE.MeshStandardMaterial({ color: 0xc9833b, roughness: 0.32, metalness: 0.65 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xe0b254, roughness: 0.28, metalness: 0.72 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x61422a, roughness: 0.92 });
  const leafMat1 = new THREE.MeshStandardMaterial({ color: 0x3f6e38, roughness: 0.88 });
  const leafMat2 = new THREE.MeshStandardMaterial({ color: 0x4f8241, roughness: 0.88 });

  // --- 30x30 Zemin: yarısı ahşap salon, yarısı çay bahçesi ---
  const halfGroundGeo = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE / 2);

  const salonFloor = new THREE.Mesh(halfGroundGeo, woodMedMat);
  salonFloor.rotation.x = -Math.PI / 2;
  salonFloor.position.set(0, 0, -MAP_SIZE / 4);
  salonFloor.receiveShadow = true;
  scene.add(salonFloor);

  const gardenFloor = new THREE.Mesh(halfGroundGeo, grassMat);
  gardenFloor.rotation.x = -Math.PI / 2;
  gardenFloor.position.set(0, 0, MAP_SIZE / 4);
  gardenFloor.receiveShadow = true;
  scene.add(gardenFloor);

  // Çay bahçesi taş avlusu ve salon kilimi
  const patio = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.04, 6.2), stoneMat);
  patio.position.set(0, 0.01, 3.1);
  patio.receiveShadow = true;
  scene.add(patio);

  const rugGeo = new THREE.BoxGeometry(5.6, 0.02, 5.2);
  for (const tbl of OKEY_TABLES) {
    const rug = new THREE.Mesh(rugGeo, rugMat);
    rug.position.set(tbl.x, 0.01, tbl.z - 0.5);
    rug.receiveShadow = true;
    scene.add(rug);
  }

  // --- Salon kısmında alçak duvarlar ---
  const wallHeight = 1.75;
  const wallThick = 0.4;

  const backWall = new THREE.Mesh(new THREE.BoxGeometry(MAP_SIZE, wallHeight, wallThick), plasterMat);
  backWall.position.set(0, wallHeight / 2, -14.8);
  backWall.castShadow = true;
  backWall.receiveShadow = true;
  scene.add(backWall);

  const backTrim = new THREE.Mesh(new THREE.BoxGeometry(MAP_SIZE + 0.1, 0.14, wallThick + 0.1), woodDarkMat);
  backTrim.position.set(0, wallHeight + 0.06, -14.8);
  scene.add(backTrim);

  const sideWallGeo = new THREE.BoxGeometry(wallThick, wallHeight, MAP_SIZE / 2);
  const sideTrimGeo = new THREE.BoxGeometry(wallThick + 0.1, 0.14, MAP_SIZE / 2 + 0.1);

  for (const sideX of [-14.8, 14.8]) {
    const wall = new THREE.Mesh(sideWallGeo, plasterMat);
    wall.position.set(sideX, wallHeight / 2, -MAP_SIZE / 4);
    wall.castShadow = true;
    wall.receiveShadow = true;
    scene.add(wall);

    const trim = new THREE.Mesh(sideTrimGeo, woodDarkMat);
    trim.position.set(sideX, wallHeight + 0.06, -MAP_SIZE / 4);
    scene.add(trim);
  }

  // --- Yeşil Çuhalı Okey Masaları + 4'er Sandalye (paylaşılan geometriler ve malzemeler) ---
  const baseRef = OKEY_TABLES[0];
  const tableBaseGeo = new THREE.BoxGeometry(baseRef.width, 0.14, baseRef.depth);
  const feltTopGeo = new THREE.BoxGeometry(baseRef.width - 0.22, 0.03, baseRef.depth - 0.22);
  const tableLegGeo = new THREE.BoxGeometry(0.14, baseRef.height - 0.12, 0.14);
  const rackGeo = new THREE.BoxGeometry(0.82, 0.06, 0.08);
  const tileStackGeo = new THREE.BoxGeometry(0.08, 0.1, 0.06);
  const tileMat = new THREE.MeshStandardMaterial({ color: 0xf4ecd8, roughness: 0.45 });
  const seatGeo = new THREE.BoxGeometry(0.56, 0.08, 0.56);
  const backGeo = new THREE.BoxGeometry(0.56, 0.52, 0.08);
  const chairLegGeo = new THREE.BoxGeometry(0.07, 0.44, 0.07);

  const okeyDecorGroups = new Map();

  for (const tbl of OKEY_TABLES) {
    const tableGroup = new THREE.Group();
    tableGroup.position.set(tbl.x, 0, tbl.z);
    scene.add(tableGroup);

    const tableBase = new THREE.Mesh(tableBaseGeo, woodDarkMat);
    tableBase.position.y = tbl.height - 0.07;
    tableBase.castShadow = true;
    tableBase.receiveShadow = true;
    tableGroup.add(tableBase);

    const feltTop = new THREE.Mesh(feltTopGeo, feltMat);
    feltTop.position.y = tbl.height + 0.01;
    feltTop.receiveShadow = true;
    tableGroup.add(feltTop);

    const legOffset = tbl.width / 2 - 0.2;
    for (const lx of [-legOffset, legOffset]) {
      for (const lz of [-legOffset, legOffset]) {
        const leg = new THREE.Mesh(tableLegGeo, woodDarkMat);
        leg.position.set(lx, (tbl.height - 0.12) / 2, lz);
        leg.castShadow = true;
        tableGroup.add(leg);
      }
    }

    // Masada dekoratif ıstakalar ve okey taşları (aktif oyunda gizlenir)
    const okeyDecorGroup = new THREE.Group();
    tableGroup.add(okeyDecorGroup);
    okeyDecorGroups.set(tbl.id, okeyDecorGroup);

    for (let i = 0; i < 4; i++) {
      const rack = new THREE.Mesh(rackGeo, woodLightMat);
      const angle = (i * Math.PI) / 2;
      const rackR = tbl.width / 2 - 0.38; // masa boyutundan (2.8 m -> 1.02)
      rack.position.set(Math.sin(angle) * rackR, tbl.height + 0.055, Math.cos(angle) * rackR);
      rack.rotation.y = angle;
      okeyDecorGroup.add(rack);
    }

    for (let i = -1; i <= 1; i++) {
      const stack = new THREE.Mesh(tileStackGeo, tileMat);
      stack.position.set(i * 0.16, tbl.height + 0.07, 0);
      okeyDecorGroup.add(stack);
    }

    // Masanın 4 sandalyesi
    for (const s of tbl.seats) {
      const chair = new THREE.Group();
      chair.position.set(s.x, 0, s.z);
      chair.rotation.y = s.ry;

      const cushion = new THREE.Mesh(seatGeo, woodLightMat);
      cushion.position.y = 0.44;
      cushion.castShadow = true;
      cushion.receiveShadow = true;
      chair.add(cushion);

      // Sırtlık oyuncunun arkasında (-Z) durur
      const back = new THREE.Mesh(backGeo, woodDarkMat);
      back.position.set(0, 0.72, -0.24);
      back.castShadow = true;
      chair.add(back);

      for (const cx of [-0.22, 0.22]) {
        for (const cz of [-0.22, 0.22]) {
          const cLeg = new THREE.Mesh(chairLegGeo, woodDarkMat);
          cLeg.position.set(cx, 0.22, cz);
          cLeg.castShadow = true;
          chair.add(cLeg);
        }
      }

      scene.add(chair);
    }
  }

  // --- Köşede Semaver Tezgâhı (silindir + üstte küçük silindir) ---
  const counterGroup = new THREE.Group();
  counterGroup.position.set(SEMAVER_COUNTER.x, 0, SEMAVER_COUNTER.z);
  scene.add(counterGroup);

  const counterBody = new THREE.Mesh(
    new THREE.BoxGeometry(SEMAVER_COUNTER.width, SEMAVER_COUNTER.height, SEMAVER_COUNTER.depth),
    woodDarkMat
  );
  counterBody.position.y = SEMAVER_COUNTER.height / 2;
  counterBody.castShadow = true;
  counterBody.receiveShadow = true;
  counterGroup.add(counterBody);

  const counterTop = new THREE.Mesh(
    new THREE.BoxGeometry(SEMAVER_COUNTER.width + 0.14, 0.08, SEMAVER_COUNTER.depth + 0.14),
    woodLightMat
  );
  counterTop.position.y = SEMAVER_COUNTER.height + 0.04;
  counterTop.castShadow = true;
  counterTop.receiveShadow = true;
  counterGroup.add(counterTop);

  // Semaver gövdesi (alt büyük silindir + üst küçük demlik silindiri)
  const samovarBase = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.68, 12), copperMat);
  samovarBase.position.set(0, SEMAVER_COUNTER.height + 0.42, 0);
  samovarBase.castShadow = true;
  counterGroup.add(samovarBase);

  const samovarTop = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.34, 12), brassMat);
  samovarTop.position.set(0, SEMAVER_COUNTER.height + 0.92, 0);
  samovarTop.castShadow = true;
  counterGroup.add(samovarTop);

  const samovarSpout = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.24, 6), brassMat);
  samovarSpout.rotation.x = Math.PI / 2;
  samovarSpout.position.set(0, SEMAVER_COUNTER.height + 0.36, 0.38);
  counterGroup.add(samovarSpout);

  // Tezgâh üstünde birkaç hazır çay bardağı
  for (let i = 0; i < 3; i++) {
    const cup = createTeaGlassMesh();
    cup.position.set(0.85 + i * 0.26, SEMAVER_COUNTER.height + 0.08, 0.15);
    counterGroup.add(cup);
  }

  // Tezgâhın arkasında ahşap pano + absürt ejderha portresi
  addCounterPortrait(scene);

  // --- Yan Masalar ve Tabureler ---
  const sideTableTopGeo = new THREE.CylinderGeometry(0.65, 0.65, 0.08, 12);
  const sideTableLegGeo = new THREE.CylinderGeometry(0.08, 0.14, 0.68, 8);
  const stoolTopGeo = new THREE.BoxGeometry(0.38, 0.07, 0.38);
  const stoolLegGeo = new THREE.BoxGeometry(0.06, 0.38, 0.06);

  function addStool(x, z) {
    const stool = new THREE.Group();
    stool.position.set(x, 0, z);
    const top = new THREE.Mesh(stoolTopGeo, woodLightMat);
    top.position.y = 0.4;
    top.castShadow = true;
    stool.add(top);

    for (const sx of [-0.13, 0.13]) {
      for (const sz of [-0.13, 0.13]) {
        const leg = new THREE.Mesh(stoolLegGeo, woodDarkMat);
        leg.position.set(sx, 0.19, sz);
        leg.castShadow = true;
        stool.add(leg);
      }
    }
    scene.add(stool);
  }

  for (const st of SIDE_TABLES) {
    const top = new THREE.Mesh(sideTableTopGeo, woodLightMat);
    top.position.set(st.x, 0.72, st.z);
    top.castShadow = true;
    top.receiveShadow = true;
    scene.add(top);

    const leg = new THREE.Mesh(sideTableLegGeo, woodDarkMat);
    leg.position.set(st.x, 0.34, st.z);
    leg.castShadow = true;
    scene.add(leg);

    addStool(st.x - 1.05, st.z);
    addStool(st.x + 1.05, st.z);
    addStool(st.x, st.z + 1.05);
  }

  // --- Ağaçlar (silindir gövde + koni yapraklar) ---
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.32, 1.9, 7);
  const coneGeo1 = new THREE.ConeGeometry(1.45, 2.3, 7);
  const coneGeo2 = new THREE.ConeGeometry(1.05, 1.9, 7);

  for (const t of TREES) {
    const tree = new THREE.Group();
    tree.position.set(t.x, 0, t.z);
    tree.scale.setScalar(t.scale);

    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.y = 0.95;
    trunk.castShadow = true;
    tree.add(trunk);

    const foliage1 = new THREE.Mesh(coneGeo1, leafMat1);
    foliage1.position.y = 2.6;
    foliage1.castShadow = true;
    tree.add(foliage1);

    const foliage2 = new THREE.Mesh(coneGeo2, leafMat2);
    foliage2.position.y = 3.85;
    foliage2.castShadow = true;
    tree.add(foliage2);

    scene.add(tree);
  }

  // --- İp Üzerinde Renkli Işık Küreleri ---
  const poleGeo = new THREE.CylinderGeometry(0.08, 0.1, 4.4, 7);
  const poleCoords = [
    [-12.2, 0.2],
    [12.2, 0.2],
    [-11.2, 10.2],
    [11.2, 10.2],
  ];

  for (const [px, pz] of poleCoords) {
    const pole = new THREE.Mesh(poleGeo, woodDarkMat);
    pole.position.set(px, 2.2, pz);
    pole.castShadow = true;
    scene.add(pole);
  }

  const bulbGeo = new THREE.SphereGeometry(0.11, 8, 6);
  const bulbColors = [0xffc857, 0xff6b6b, 0x4ecdc4, 0xffe66d, 0xff8fa3];
  const bulbMats = bulbColors.map(
    (c) =>
      new THREE.MeshStandardMaterial({
        color: c,
        emissive: c,
        emissiveIntensity: 0.95,
        roughness: 0.3,
      })
  );
  const wireMat = new THREE.LineBasicMaterial({ color: 0x2c221e });

  function addStringLights(p1, p2, bulbCount, sag) {
    const pts = [];
    const segs = 16;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const x = p1[0] + (p2[0] - p1[0]) * t;
      const z = p1[2] + (p2[2] - p1[2]) * t;
      const y = p1[1] + (p2[1] - p1[1]) * t - Math.sin(t * Math.PI) * sag;
      pts.push(new THREE.Vector3(x, y, z));
    }
    const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
    scene.add(new THREE.Line(lineGeo, wireMat));

    for (let i = 1; i <= bulbCount; i++) {
      const t = i / (bulbCount + 1);
      const x = p1[0] + (p2[0] - p1[0]) * t;
      const z = p1[2] + (p2[2] - p1[2]) * t;
      const y = p1[1] + (p2[1] - p1[1]) * t - Math.sin(t * Math.PI) * sag - 0.1;

      const bulb = new THREE.Mesh(bulbGeo, bulbMats[i % bulbMats.length]);
      bulb.position.set(x, y, z);
      scene.add(bulb);
    }
  }

  // Salon eşiği ve çay bahçesi üstünde çapraz ışık ipleri
  addStringLights([-12.2, 4.2, 0.2], [12.2, 4.2, 0.2], 12, 0.95);
  addStringLights([-12.2, 4.2, 0.2], [11.2, 4.2, 10.2], 11, 1.1);
  addStringLights([12.2, 4.2, 0.2], [-11.2, 4.2, 10.2], 11, 1.1);
  addStringLights([-11.2, 4.2, 10.2], [11.2, 4.2, 10.2], 10, 0.85);

  return {
    setOkeyDecorVisible(tableIdOrVisible, maybeVisible) {
      if (typeof tableIdOrVisible === 'number') {
        const group = okeyDecorGroups.get(tableIdOrVisible);
        if (group) group.visible = Boolean(maybeVisible);
      } else {
        const group = okeyDecorGroups.get(0);
        if (group) group.visible = Boolean(tableIdOrVisible);
      }
    },
  };
}
