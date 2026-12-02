import * as THREE from 'three';
import portreUrl from './assets/ejderha-portre.jpg';

// Emmi köşesindeki portre yuvaları (kuzey duvarı, kilim üstü). Gerçek kişi portresi kullanılmaz:
// sol yuva ejderha portresi, sağ yuva boş krem paspartu (assets/sahne/portre_sag.webp eklenirse dolar).

export function ejderhaPortreTexture() {
  const tex = new THREE.TextureLoader().load(portreUrl);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Boş yuva yedek tuvali: açık krem paspartu, ince iç pah çizgisi, yazısız
export function makePassepartoutCanvas(w = 192, h = 288) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#efe6d2';
    g.fillRect(0, 0, w, h);
    const m = Math.round(w * 0.16);
    g.strokeStyle = 'rgba(150, 128, 96, 0.55)';
    g.lineWidth = 2;
    g.strokeRect(m, m, w - m * 2, h - m * 2);
    g.fillStyle = '#e6dcc5';
    g.fillRect(m + 2, m + 2, w - m * 2 - 4, h - m * 2 - 4);
  }
  return c;
}

// İnce ahşap-yaldız çerçeveli portre. (x, y, z): resmin merkezi; w x h: resim alanı.
// frameBatch verilirse çerçeve çıtaları o StaticBatch'e ('gloss' + 'metal') girer (ek çizim çağrısı yok).
export function addFramedPortrait(parent, { x, y, z, w, h, texture, ry = 0, frameBatch = null }) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.rotation.y = ry;
  parent.add(group);

  const mat = new THREE.MeshStandardMaterial({
    map: texture,
    emissive: 0xffffff,
    emissiveMap: texture,
    emissiveIntensity: 0.25,
    roughness: 0.7,
  });
  const pic = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  pic.position.set(0, 0, 0.02);
  group.add(pic);

  const t = 0.045; // çıta eni
  const bars = [
    [w + t * 2, t, 0, h / 2 + t / 2],
    [w + t * 2, t, 0, -h / 2 - t / 2],
    [t, h, -w / 2 - t / 2, 0],
    [t, h, w / 2 + t / 2, 0],
  ];
  if (frameBatch) {
    frameBatch.push(x, y, z, ry);
    for (const [bw, bh, bx, by] of bars) {
      frameBatch.box('gloss', bw, bh, 0.035, bx, by, 0.012, 0x3a2414);
      // iç kenarda ince yaldız fitil
      const horiz = bw > bh;
      const gw = horiz ? bw - t : t * 0.3;
      const gh = horiz ? t * 0.3 : bh;
      const gx = horiz ? bx : bx + (bx < 0 ? t * 0.35 : -t * 0.35);
      const gy = horiz ? by + (by < 0 ? t * 0.35 : -t * 0.35) : by;
      frameBatch.box('metal', gw, gh, 0.04, gx, gy, 0.014, 0xc99a3c);
    }
    frameBatch.pop();
  } else {
    const wood = new THREE.MeshStandardMaterial({ color: 0x3a2414, roughness: 0.5 });
    for (const [bw, bh, bx, by] of bars) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.035), wood);
      bar.position.set(bx, by, 0.012);
      group.add(bar);
    }
  }
  return group;
}
