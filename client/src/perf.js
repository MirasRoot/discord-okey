import * as THREE from 'three';

// Performans katmanı (?perf=1) + kalite profilleri (dusuk / orta / yuksek).
// ?perf=1: FPS, kare ms, render ms (renderer.render CPU süresi), çizim çağrısı/üçgen, bellek, DPR.
// ?perf=2: render ms ölçümünde GPU'yu bekler (1 piksel readPixels) — gerçek kare maliyeti, FPS düşer.
// ?kalite=dusuk|orta|yuksek: profili sabitler (otomatik düşürme kapanır). Konsol: window.setQuality('dusuk').

export const QUALITY_LEVELS = ['dusuk', 'orta', 'yuksek'];

const PROFILES = {
  yuksek: { dpr: 1.5, shadows: true, shadowType: THREE.PCFSoftShadowMap, pointLights: 4 },
  orta: { dpr: 1.25, shadows: true, shadowType: THREE.PCFShadowMap, pointLights: 4 },
  dusuk: { dpr: 1, shadows: false, shadowType: THREE.PCFShadowMap, pointLights: 2 },
};

const STORAGE_KEY = 'kahvehane.kalite';
const AUTO_WARMUP_S = 2.5; // açılış derlemeleri/yüklemeler ölçüme girmesin
const AUTO_WINDOW_S = 3.0;
const AUTO_BAD_DT = 1 / 42; // ortalama kare bundan uzunsa bir alt profile in
const AUTO_MAX_STEPS = 2;

function readStored() {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return QUALITY_LEVELS.includes(v) ? v : null;
  } catch {
    return null;
  }
}

function writeStored(v) {
  try {
    window.localStorage.setItem(STORAGE_KEY, v);
  } catch {
    /* depolama kapalı olabilir */
  }
}

export function createPerfAndQuality({ renderer, scene, camera, world, isLowEnd }) {
  const params = new URLSearchParams(window.location.search);
  const perfMode = Number(params.get('perf')) || 0;
  const urlQuality = QUALITY_LEVELS.includes(params.get('kalite')) ? params.get('kalite') : null;
  const manual = urlQuality || readStored();
  let level = manual || (isLowEnd ? 'dusuk' : 'yuksek');
  let autoEnabled = !manual && level !== 'dusuk';
  let autoSteps = 0;

  function applyQuality(next) {
    const prof = PROFILES[next];
    if (!prof) return;
    const prevProf = PROFILES[level];
    level = next;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, prof.dpr));
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (world.setPointLightCount) world.setPointLightCount(prof.pointLights);
    const shaderChange =
      renderer.shadowMap.enabled !== prof.shadows || renderer.shadowMap.type !== prof.shadowType;
    renderer.shadowMap.enabled = prof.shadows;
    renderer.shadowMap.type = prof.shadowType;
    if (shaderChange && prevProf) {
      // Gölge türü/açıklığı shader'a gömülü: malzemeler yeniden derlenmeli
      scene.traverse((o) => {
        const m = o.material;
        if (!m) return;
        if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true));
        else m.needsUpdate = true;
      });
    }
  }

  // İlk uygulama (önceki profil yok sayılır; renderer ayarları buradan gelir)
  {
    const initial = level;
    level = null;
    applyQuality(initial);
  }

  // --- Ölçüm ---
  let frames = 0;
  let accFrame = 0;
  let accRender = 0;
  let maxFrame = 0;
  let lastReport = performance.now();
  let lastFrameAt = 0;
  let renderStart = 0;
  let sinceStart = 0;
  let autoAcc = 0;
  let autoCount = 0;
  const pixel = new Uint8Array(4);

  let panel = null;
  if (perfMode) {
    panel = document.createElement('div');
    panel.style.cssText =
      'position:fixed;top:6px;left:6px;z-index:9999;padding:6px 8px;background:rgba(0,0,0,0.72);' +
      'color:#bfffbf;font:11px/1.35 monospace;white-space:pre;pointer-events:none;border-radius:4px';
    document.body.appendChild(panel);
  }

  const stats = { fps: 0, frameMs: 0, maxFrameMs: 0, renderMs: 0, calls: 0, triangles: 0 };
  window.__perf = stats;

  function beginRender() {
    renderStart = performance.now();
  }

  function endRender() {
    const now = performance.now();
    if (perfMode >= 2) {
      const gl = renderer.getContext();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    }
    const renderMs = performance.now() - renderStart;
    const dt = lastFrameAt ? (now - lastFrameAt) / 1000 : 0;
    lastFrameAt = now;

    // Otomatik kalite: gizli sekme / uzun duraklamalar ölçüme girmez
    if (dt > 0 && dt < 0.25 && document.visibilityState === 'visible') {
      sinceStart += dt;
      if (autoEnabled && sinceStart > AUTO_WARMUP_S && autoSteps < AUTO_MAX_STEPS) {
        autoAcc += dt;
        autoCount += 1;
        if (autoAcc >= AUTO_WINDOW_S) {
          const avg = autoAcc / autoCount;
          autoAcc = 0;
          autoCount = 0;
          const idx = QUALITY_LEVELS.indexOf(level);
          if (avg > AUTO_BAD_DT && idx > 0) {
            autoSteps += 1;
            applyQuality(QUALITY_LEVELS[idx - 1]);
            sinceStart = AUTO_WARMUP_S - 1.0; // derleme takılması ölçülmesin
            if (perfMode) console.info(`[perf] otomatik kalite: ${level} (ort. ${(avg * 1000).toFixed(1)} ms)`);
          } else if (avg <= AUTO_BAD_DT) {
            autoEnabled = false; // yeterince akıcı: profil sabitlenir
          }
        }
      }
    }

    if (!perfMode) return;
    frames += 1;
    accFrame += dt * 1000;
    accRender += renderMs;
    maxFrame = Math.max(maxFrame, dt * 1000);
    if (now - lastReport >= 500) {
      const info = renderer.info;
      stats.fps = (frames * 1000) / (now - lastReport);
      stats.frameMs = accFrame / frames;
      stats.maxFrameMs = maxFrame;
      stats.renderMs = accRender / frames;
      stats.calls = info.render.calls;
      stats.triangles = info.render.triangles;
      let lights = 0;
      let shadowLights = 0;
      scene.traverseVisible((o) => {
        if (o.isLight && !o.isAmbientLight) {
          lights += 1;
          if (o.castShadow && renderer.shadowMap.enabled) shadowLights += 1;
        }
      });
      panel.textContent =
        `FPS ${stats.fps.toFixed(0)}  kare ${stats.frameMs.toFixed(1)} ms (max ${maxFrame.toFixed(0)})\n` +
        `render ${stats.renderMs.toFixed(2)} ms${perfMode >= 2 ? ' (GPU dahil)' : ' (CPU)'}\n` +
        `çağrı ${info.render.calls}  üçgen ${(info.render.triangles / 1000).toFixed(1)}k\n` +
        `geo ${info.memory.geometries}  doku ${info.memory.textures}  prog ${info.programs ? info.programs.length : '?'}\n` +
        `ışık ${lights} (gölgeli ${shadowLights})  DPR ${renderer.getPixelRatio().toFixed(2)}\n` +
        `kalite ${level}${autoEnabled ? ' (oto)' : ''}`;
      frames = 0;
      accFrame = 0;
      accRender = 0;
      maxFrame = 0;
      lastReport = now;
    }
  }

  function setQuality(next) {
    if (!QUALITY_LEVELS.includes(next)) return false;
    autoEnabled = false;
    writeStored(next);
    if (next !== level) applyQuality(next);
    return true;
  }

  function getPixelRatioCap() {
    return PROFILES[level].dpr;
  }

  window.setQuality = setQuality;
  if (perfMode) {
    // Panel gizliyken rAF kısılır: render süresini doğrudan ölç (GPU'yu bekleyerek)
    window.__benchRender = (n = 40, w = 0, h = 0, dpr = 0) => {
      const gl = renderer.getContext();
      const prevDpr = renderer.getPixelRatio();
      if (w && h) {
        renderer.setPixelRatio(dpr || prevDpr);
        renderer.setSize(w, h, false);
      }
      for (let i = 0; i < 10; i++) {
        renderer.render(scene, camera); // ısınma: yeniden boyut/derleme ölçüme girmesin
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      }
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        renderer.render(scene, camera);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      }
      const ms = (performance.now() - t0) / n;
      const size = [renderer.domElement.width, renderer.domElement.height];
      if (w && h) {
        renderer.setPixelRatio(prevDpr);
        renderer.setSize(window.innerWidth, window.innerHeight);
      }
      return {
        ms: Number(ms.toFixed(2)),
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        dpr: dpr || prevDpr,
        size,
        quality: level,
      };
    };
  }

  return {
    beginRender,
    endRender,
    setQuality,
    getQuality: () => level,
    getPixelRatioCap,
  };
}
