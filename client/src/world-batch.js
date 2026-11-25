import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Statik dekor birleştirici: her parça köşe rengiyle boyanır, malzeme anahtarı başına
// TEK mesh üretilir (onlarca mobilya → birkaç çizim çağrısı).
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

const geoCache = new Map();
function cached(key, make) {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

export function boxGeo(w, h, d) {
  return cached(`b${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d));
}
export function planeGeo(w, h) {
  return cached(`p${w}|${h}`, () => new THREE.PlaneGeometry(w, h));
}
export function cylGeo(rt, rb, h, seg = 10) {
  return cached(`c${rt}|${rb}|${h}|${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
}
export function sphereGeo(r, ws = 8, hs = 6) {
  return cached(`s${r}|${ws}|${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
}
export function coneGeo(r, h, seg = 8) {
  return cached(`k${r}|${h}|${seg}`, () => new THREE.ConeGeometry(r, h, seg));
}
export function torusGeo(r, t, rs = 6, ts = 16) {
  return cached(`t${r}|${t}|${rs}|${ts}`, () => new THREE.TorusGeometry(r, t, rs, ts));
}

export class StaticBatch {
  constructor() {
    this.parts = new Map(); // anahtar -> BufferGeometry[]
    this.stack = [new THREE.Matrix4()];
  }

  // Ebeveyn dönüşümü (konum + y ekseninde dönüş + ölçek)
  push(x, y, z, ry = 0, s = 1) {
    _e.set(0, ry, 0);
    _q.setFromEuler(_e);
    _m.compose(_p.set(x, y, z), _q, _s.set(s, s, s));
    this.stack.push(this.stack[this.stack.length - 1].clone().multiply(_m));
    return this;
  }

  pop() {
    if (this.stack.length > 1) this.stack.pop();
    return this;
  }

  add(key, geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const g = geo.clone();
    _e.set(rx, ry, rz);
    _q.setFromEuler(_e);
    _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
    g.applyMatrix4(this.stack[this.stack.length - 1].clone().multiply(_m));
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    _c.set(color);
    for (let i = 0; i < n; i++) {
      col[i * 3] = _c.r;
      col[i * 3 + 1] = _c.g;
      col[i * 3 + 2] = _c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.clearGroups();
    let list = this.parts.get(key);
    if (!list) {
      list = [];
      this.parts.set(key, list);
    }
    list.push(g);
    return this;
  }

  box(key, w, h, d, x, y, z, color, ry = 0) {
    return this.add(key, boxGeo(w, h, d), color, x, y, z, 0, ry, 0);
  }

  // Dokulu kutu: her yüzün UV'sini metrik boyuta göre ölçekler (doku uzamasın, birleştirmede korunur)
  boxUV(key, w, h, d, x, y, z, color = 0xffffff, tileU = 1, tileV = 1, ry = 0) {
    const g = boxGeo(w, h, d).clone();
    const uv = g.attributes.uv;
    const norm = g.attributes.normal;
    if (uv && norm) {
      const invU = tileU > 0 ? 1 / tileU : 1;
      const invV = tileV > 0 ? 1 / tileV : 1;
      for (let i = 0; i < uv.count; i++) {
        const ax = Math.abs(norm.getX(i));
        const ay = Math.abs(norm.getY(i));
        let su;
        let sv;
        if (ax > 0.5) {
          su = d * invU;
          sv = h * invV;
        } else if (ay > 0.5) {
          su = w * invU;
          sv = d * invV;
        } else {
          su = w * invU;
          sv = h * invV;
        }
        uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
      }
      uv.needsUpdate = true;
    }
    this.add(key, g, color, x, y, z, 0, ry, 0);
    g.dispose();
    return this;
  }

  // Dokulu düzlem: UV tekrarı birleştirmede korunur (4 duvar çini kuşağı tek çağrı)
  planeUV(key, w, h, x, y, z, color = 0xffffff, rx = 0, ry = 0, rz = 0, repeatU = 1, repeatV = 1) {
    const g = planeGeo(w, h).clone();
    const uv = g.attributes.uv;
    if (uv && (repeatU !== 1 || repeatV !== 1)) {
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * repeatU, uv.getY(i) * repeatV);
      }
      uv.needsUpdate = true;
    }
    this.add(key, g, color, x, y, z, rx, ry, rz);
    g.dispose();
    return this;
  }

  cyl(key, rt, rb, h, seg, x, y, z, color, rx = 0, rz = 0) {
    return this.add(key, cylGeo(rt, rb, h, seg), color, x, y, z, rx, 0, rz);
  }

  // Malzeme anahtarı başına tek mesh; matSpec: { anahtar: { material, cast, receive } }
  build(parent, matSpec) {
    const meshes = [];
    for (const [key, list] of this.parts) {
      const spec = matSpec[key];
      if (!spec || list.length === 0) continue;
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, spec.material);
      mesh.castShadow = Boolean(spec.cast);
      mesh.receiveShadow = Boolean(spec.receive);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      parent.add(mesh);
      meshes.push(mesh);
    }
    this.parts.clear();
    return meshes;
  }
}
