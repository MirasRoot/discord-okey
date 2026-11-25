import * as THREE from 'three';

// Performans katmanı (?perf=1) + kalite profilleri (dusuk / orta / yuksek).
// ?perf=1: FPS, kare ms, render ms (renderer.render CPU süresi), çizim çağrısı/üçgen, bellek, DPR.
// ?perf=2: render ms ölçümünde GPU'yu bekler (1 piksel readPixels) — gerçek kare maliyeti, FPS düşer.
// ?kalite=dusuk|orta|yuksek: profili sabitler (otomatik düşürme kapanır). Konsol: window.setQuality('dusuk').

export const QUALITY_LEVELS = ['dusuk', 'orta', 'yuksek'];
export const QUALITY_MODES = ['otomatik', 'dusuk', 'orta', 'yuksek'];

const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|microsoft basic render|software/i;
const SOFTWARE_TIP_TEXT =
  "Ekran kartı kullanılmıyor. Discord: Ayarlar → Gelişmiş → Donanım Hızlandırma'yı aç.";
const SOFTWARE_TIP_SESSION_KEY = 'kahvehane.swRendererTipShown';
let softwareTipShownInMemory = false;

export function isSoftwareRendererName(name) {
  if (typeof name !== 'string' || !name) return false;
  return SOFTWARE_RENDERER_RE.test(name);
}

export function detectWebGLRendererName(renderer) {
  try {
    const gl =
      renderer && typeof renderer.getContext === 'function' ? renderer.getContext() : null;
    if (!gl) return '';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const unmasked = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
      if (typeof unmasked === 'string' && unmasked) return unmasked;
    }
    const fallback = gl.getParameter(gl.RENDERER);
    return typeof fallback === 'string' ? fallback : '';
  } catch {
    return '';
  }
}

function hasShownSoftwareTip() {
  if (softwareTipShownInMemory) return true;
  try {
    return window.sessionStorage.getItem(SOFTWARE_TIP_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function markSoftwareTipShown() {
  softwareTipShownInMemory = true;
  try {
    window.sessionStorage.setItem(SOFTWARE_TIP_SESSION_KEY, '1');
  } catch {
    /* sessionStorage kapalı olabilir */
  }
}

function showSoftwareRendererTipOnce() {
  if (typeof document === 'undefined' || !document.body) return;
  if (hasShownSoftwareTip()) return;
  markSoftwareTipShown();

  const bar = document.createElement('div');
  bar.id = 'perf-sw-tip';
  bar.setAttribute('role', 'status');
  bar.style.cssText =
    'position:fixed;bottom:14px;left:14px;z-index:35;max-width:min(420px,calc(100vw - 28px));' +
    'display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:10px;' +
    'background:rgba(44,26,17,0.94);border:1px solid rgba(255,198,120,0.62);' +
    'color:#fff3e6;font:600 12.5px/1.35 "Segoe UI",system-ui,sans-serif;' +
    'box-shadow:0 8px 24px rgba(0,0,0,0.45);pointer-events:auto';

  const msg = document.createElement('span');
  msg.textContent = SOFTWARE_TIP_TEXT;
  bar.appendChild(msg);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Kapat');
  closeBtn.style.cssText =
    'flex:0 0 auto;border:1px solid rgba(255,214,155,0.4);background:rgba(88,54,29,0.9);' +
    'color:#fff3e6;border-radius:6px;width:24px;height:24px;line-height:20px;' +
    'font-size:15px;font-weight:700;cursor:pointer';
  closeBtn.addEventListener('click', () => {
    if (bar.parentNode) bar.parentNode.removeChild(bar);
  });
  bar.appendChild(closeBtn);

  document.body.appendChild(bar);
}

const PROFILES = {
  yuksek: { dpr: 1.5, shadows: true, shadowType: THREE.PCFSoftShadowMap, pointLights: 4, maxAniso: 4, texMaxSize: 0 },
  orta: { dpr: 1.25, shadows: true, shadowType: THREE.PCFShadowMap, pointLights: 4, maxAniso: 4, texMaxSize: 1024 },
  dusuk: { dpr: 1, shadows: false, shadowType: THREE.PCFShadowMap, pointLights: 2, maxAniso: 1, texMaxSize: 512 },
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
    if (v === null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, v);
  } catch {
    /* depolama kapalı olabilir */
  }
}

export function createPerfAndQuality({
  renderer,
  scene,
  camera,
  world,
  isLowEnd,
  initialQuality = null,
  initialPerfVisible = false,
}) {
  const params = new URLSearchParams(window.location.search);
  const urlPerfMode = Number(params.get('perf')) || 0;
  const urlQuality = QUALITY_LEVELS.includes(params.get('kalite')) ? params.get('kalite') : null;
  const rendererName = detectWebGLRendererName(renderer);
  const softwareRenderer = isSoftwareRendererName(rendererName);

  const requestedMode =
    urlQuality ||
    (QUALITY_MODES.includes(initialQuality) ? initialQuality : null) ||
    readStored() ||
    'otomatik';

  let level;
  let autoEnabled;
  if (softwareRenderer && !urlQuality) {
    level = 'dusuk';
    autoEnabled = false;
  } else if (requestedMode === 'otomatik') {
    level = isLowEnd ? 'dusuk' : 'yuksek';
    autoEnabled = level !== 'dusuk';
  } else {
    level = requestedMode;
    autoEnabled = false;
  }
  let autoSteps = 0;

  if (softwareRenderer) {
    showSoftwareRendererTipOnce();
  }

  function applyQuality(next) {
    const prof = PROFILES[next];
    if (!prof) return;
    const prevProf = PROFILES[level];
    level = next;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, prof.dpr));
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (world.setPointLightCount) world.setPointLightCount(prof.pointLights);
    if (world.setTextureQuality) {
      const hwAniso =
        renderer && renderer.capabilities && typeof renderer.capabilities.getMaxAnisotropy === 'function'
          ? renderer.capabilities.getMaxAnisotropy()
          : 1;
      world.setTextureQuality({
        anisotropy: Math.min(prof.maxAniso, Math.max(1, hwAniso)),
        maxSize: prof.texMaxSize,
      });
    }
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

  let perfVisible = Boolean(urlPerfMode || initialPerfVisible);
  let panel = null;

  function ensurePanel() {
    if (panel || typeof document === 'undefined' || !document.body) return panel;
    panel = document.createElement('div');
    panel.style.cssText =
      'position:fixed;top:6px;left:6px;z-index:9999;padding:6px 8px;background:rgba(0,0,0,0.72);' +
      'color:#bfffbf;font:11px/1.35 monospace;white-space:pre;pointer-events:none;border-radius:4px';
    document.body.appendChild(panel);
    return panel;
  }

  function setPerfVisible(next) {
    perfVisible = Boolean(next);
    if (perfVisible) {
      const p = ensurePanel();
      if (p) p.style.display = '';
      frames = 0;
      accFrame = 0;
      accRender = 0;
      maxFrame = 0;
      lastReport = performance.now();
    } else if (panel) {
      panel.style.display = 'none';
    }
    return perfVisible;
  }

  if (perfVisible) {
    ensurePanel();
  }

  const stats = { fps: 0, frameMs: 0, maxFrameMs: 0, renderMs: 0, calls: 0, triangles: 0 };
  window.__perf = stats;

  function beginRender() {
    renderStart = performance.now();
  }

  function endRender() {
    const now = performance.now();
    if (urlPerfMode >= 2) {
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
            if (perfVisible) console.info(`[perf] otomatik kalite: ${level} (ort. ${(avg * 1000).toFixed(1)} ms)`);
          } else if (avg <= AUTO_BAD_DT) {
            autoEnabled = false; // yeterince akıcı: profil sabitlenir
          }
        }
      }
    }

    if (!perfVisible) return;
    frames += 1;
    accFrame += dt * 1000;
    accRender += renderMs;
    maxFrame = Math.max(maxFrame, dt * 1000);
    if (now - lastReport >= 500) {
      const p = ensurePanel();
      if (!p) return;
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
      p.textContent =
        `FPS ${stats.fps.toFixed(0)}  kare ${stats.frameMs.toFixed(1)} ms (max ${maxFrame.toFixed(0)})\n` +
        `render ${stats.renderMs.toFixed(2)} ms${urlPerfMode >= 2 ? ' (GPU dahil)' : ' (CPU)'}\n` +
        `çağrı ${info.render.calls}  üçgen ${(info.render.triangles / 1000).toFixed(1)}k\n` +
        `geo ${info.memory.geometries}  doku ${info.memory.textures}  prog ${info.programs ? info.programs.length : '?'}\n` +
        `ışık ${lights} (gölgeli ${shadowLights})  DPR ${renderer.getPixelRatio().toFixed(2)}\n` +
        `kalite ${level}${autoEnabled ? ' (oto)' : ''}${softwareRenderer ? ' · yazılım' : ''}`;
      frames = 0;
      accFrame = 0;
      accRender = 0;
      maxFrame = 0;
      lastReport = now;
    }
  }

  function setQuality(next) {
    if (next === 'otomatik') {
      autoSteps = 0;
      autoAcc = 0;
      autoCount = 0;
      sinceStart = 0;
      writeStored(null);
      const target = softwareRenderer || isLowEnd ? 'dusuk' : 'yuksek';
      autoEnabled = target !== 'dusuk';
      if (target !== level) applyQuality(target);
      return true;
    }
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
  if (urlPerfMode) {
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
    isSoftwareRenderer: () => softwareRenderer,
    getRendererName: () => rendererName,
    setPerfVisible,
    isPerfVisible: () => perfVisible,
    getPixelRatioCap,
  };
}
