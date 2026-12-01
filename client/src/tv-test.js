// TV CSP / YouTube gömme smoke testi (yalnız yönetici panelinden çalıştırılır).
// Saf yardımcılar DOM'a ve ağa dokunmaz (Node birim testlerinde doğrudan çalıştırılabilir).
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent / value ile yazılır.

export const DEFAULT_SMOKE_VIDEO_ID = 'M7lc1UVf-VE';
export const SMOKE_TIMEOUT_MS = 8000;
export const SMOKE_CSP_NOTE =
  'A/B engelliyse sonraki adım Developer Portal URL Mapping denemesi';
export const SMOKE_API_PRELOADED_NOTE =
  'Test B: API önceden yüklüydü (betik yükleme denenmedi)';

export const SMOKE_STATUS = Object.freeze({
  PASS: 'GEÇTİ',
  BLOCKED: 'ENGELLENDİ',
  TIMEOUT: 'ZAMAN AŞIMI',
});

const YOUTUBE_IFRAME_API_URL = 'https://www.youtube.com/iframe_api';
const YOUTUBE_CSP_HOST_RE =
  /(?:^|\.)(?:youtube(?:-nocookie)?\.com|youtu\.be|ytimg\.com|googlevideo\.com|gstatic\.com)$/i;
const NON_URI_CSP_TOKENS = new Set([
  'inline',
  'eval',
  'wasm-eval',
  'wasm-unsafe-eval',
  'data',
  'blob',
  'filesystem',
  'self',
  'about',
  'trusted-types-sink',
  'trusted-types-policy',
]);

/**
 * Yakalanan CSP ihlalinin YouTube gömme/API kaynaklarına ait olup olmadığını belirler.
 * Boş, inline/eval veya ilgisiz kaynaklardan gelen ihlalleri eler.
 */
export function isYouTubeCspViolation(eventOrViolation) {
  if (!eventOrViolation || typeof eventOrViolation !== 'object') return false;
  const rawUri = String(eventOrViolation.blockedURI || '').trim();
  if (!rawUri) return false;
  if (NON_URI_CSP_TOKENS.has(rawUri.toLowerCase())) return false;

  let candidate = rawUri;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    if (/\s/.test(candidate)) return false;
    candidate = `https://${candidate}`;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  return YOUTUBE_CSP_HOST_RE.test(parsed.hostname.toLowerCase());
}

/**
 * Mevcut iframe_api betik etiketi varsa yenisini eklemeden mevcut olana dinleyici bağlar;
 * yoksa geçici test etiketi oluşturur. Dönen cleanup() eklenen dinleyicileri ve yalnız
 * testin oluşturduğu etiketi temizler.
 */
export function attachOrCreateIframeApiScript(
  doc,
  { url = YOUTUBE_IFRAME_API_URL, onLoad = null, onError = null } = {}
) {
  const existing =
    typeof doc?.querySelector === 'function' ? doc.querySelector(`script[src="${url}"]`) : null;

  let scriptEl = existing;
  let created = false;

  if (!scriptEl) {
    scriptEl = doc.createElement('script');
    scriptEl.src = url;
    scriptEl.async = true;
    if (scriptEl.dataset) {
      scriptEl.dataset.tvSmokeTest = 'iframe-api';
    }
    created = true;
  }

  if (typeof onLoad === 'function' && typeof scriptEl.addEventListener === 'function') {
    scriptEl.addEventListener('load', onLoad);
  }
  if (typeof onError === 'function' && typeof scriptEl.addEventListener === 'function') {
    scriptEl.addEventListener('error', onError);
  }

  if (created) {
    const parent = doc.head || doc.body;
    if (parent && typeof parent.appendChild === 'function') {
      parent.appendChild(scriptEl);
    }
  }

  function cleanup() {
    if (typeof onLoad === 'function' && typeof scriptEl.removeEventListener === 'function') {
      scriptEl.removeEventListener('load', onLoad);
    }
    if (typeof onError === 'function' && typeof scriptEl.removeEventListener === 'function') {
      scriptEl.removeEventListener('error', onError);
    }
    if (created && scriptEl.parentNode) {
      scriptEl.parentNode.removeChild(scriptEl);
    }
  }

  return { scriptEl, reused: !created, cleanup };
}

/**
 * Kullanıcı aracısını (userAgent) tanılama raporu için kısa, okunur biçime indirger.
 */
export function summarizeUserAgent(ua) {
  if (typeof ua !== 'string') return 'bilinmiyor';
  const clean = ua.replace(/\s+/g, ' ').trim();
  if (!clean) return 'bilinmiyor';

  const tokens = [];
  const patterns = [
    /Discord\/[\w.-]+/i,
    /Electron\/[\d.]+/i,
    /Edg\/[\d.]+/i,
    /OPR\/[\d.]+/i,
    /Chrome\/[\d.]+/i,
    /Firefox\/[\d.]+/i,
    /Version\/[\d.]+/i,
    /Safari\/[\d.]+/i,
  ];
  for (let i = 0; i < patterns.length; i++) {
    const match = clean.match(patterns[i]);
    if (match) tokens.push(match[0]);
  }

  let osHint = '';
  if (/Windows/i.test(clean)) osHint = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(clean)) osHint = 'macOS';
  else if (/Android/i.test(clean)) osHint = 'Android';
  else if (/iPhone|iPad|iOS/i.test(clean)) osHint = 'iOS';
  else if (/Linux/i.test(clean)) osHint = 'Linux';

  if (tokens.length > 0) {
    const summary = osHint ? `${osHint} · ${tokens.join(' ')}` : tokens.join(' ');
    return summary.length > 96 ? `${summary.slice(0, 93)}...` : summary;
  }
  return clean.length > 96 ? `${clean.slice(0, 93)}...` : clean;
}

/**
 * Tek bir test sonucunu GEÇTİ / ENGELLENDİ / ZAMAN AŞIMI olarak sınıflandırır.
 * CSP ihlali yakalandıysa (tarayıcı sahte load olayı fırlatsa veya süre dolsa bile) ENGELLENDİ döner.
 */
export function classifySmokeOutcome({
  passed = false,
  timedOut = false,
  error = null,
  violations = [],
} = {}) {
  const hasViolations = Array.isArray(violations) && violations.length > 0;
  if (hasViolations) return SMOKE_STATUS.BLOCKED;
  if (error) return SMOKE_STATUS.BLOCKED;
  if (passed) return SMOKE_STATUS.PASS;
  if (timedOut) return SMOKE_STATUS.TIMEOUT;
  return SMOKE_STATUS.BLOCKED;
}

/**
 * Yakalanan CSP ihlallerini tekilleştirip okunur metne çevirir.
 */
export function formatViolationSummary(violations) {
  if (!Array.isArray(violations) || violations.length === 0) return '';
  const seen = new Set();
  const parts = [];
  for (let i = 0; i < violations.length; i++) {
    const v = violations[i];
    if (!v || typeof v !== 'object') continue;
    const directive = String(v.directive || v.effectiveDirective || v.violatedDirective || '').trim();
    const blockedURI = String(v.blockedURI || '').trim();
    const entry =
      directive && blockedURI
        ? `${directive} (${blockedURI})`
        : directive || blockedURI || 'bilinmeyen CSP ihlali';
    if (!seen.has(entry)) {
      seen.add(entry);
      parts.push(entry);
    }
  }
  return parts.join('; ');
}

function formatSingleTestLine(label, res) {
  const safe = res && typeof res === 'object' ? res : {};
  const status = safe.status || classifySmokeOutcome(safe);
  const meta = [];
  if (typeof safe.durationMs === 'number' && Number.isFinite(safe.durationMs) && safe.durationMs >= 0) {
    meta.push(`${Math.round(safe.durationMs)} ms`);
  }
  const violationText = formatViolationSummary(safe.violations);
  if (violationText) {
    meta.push(`direktif: ${violationText}`);
  }
  if (safe.detail && typeof safe.detail === 'string') {
    meta.push(safe.detail);
  }
  return meta.length > 0 ? `${label}: ${status} [${meta.join(' | ')}]` : `${label}: ${status}`;
}

/**
 * Test A ve Test B sonuçlarından panelde gösterilecek ve kopyalanacak raporu üretir.
 */
export function formatSmokeReport({
  testA,
  testB,
  origin = '',
  userAgent = '',
  videoId = DEFAULT_SMOKE_VIDEO_ID,
} = {}) {
  const safeOrigin = typeof origin === 'string' && origin.trim() ? origin.trim() : 'bilinmiyor';
  const shortUa = summarizeUserAgent(userAgent);
  const safeId = typeof videoId === 'string' && videoId.trim() ? videoId.trim() : DEFAULT_SMOKE_VIDEO_ID;

  const lines = [
    `TV Smoke Testi (video: ${safeId})`,
    formatSingleTestLine('Test A (youtube-nocookie iframe)', testA),
    formatSingleTestLine('Test B (iframe_api + YT.Player)', testB),
  ];
  if (testB && testB.apiPreloaded) {
    lines.push(SMOKE_API_PRELOADED_NOTE);
  }
  lines.push(`Origin: ${safeOrigin}`, `UA: ${shortUa}`, `Not: ${SMOKE_CSP_NOTE}`);
  return lines.join('\n');
}

function createHiddenTestHost(idPrefix) {
  const host = document.createElement('div');
  host.dataset.tvSmokeTest = idPrefix;
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText =
    'position:fixed;left:-9999px;top:-9999px;width:320px;height:180px;' +
    'opacity:0;pointer-events:none;overflow:hidden;';
  document.body.appendChild(host);
  return host;
}

function collectCspViolation(event) {
  const directive = String(event?.effectiveDirective || event?.violatedDirective || '').trim();
  const blockedURI = String(event?.blockedURI || '').trim();
  return { directive, blockedURI };
}

function runTestA({ videoId, timeoutMs }) {
  return new Promise((resolve) => {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const violations = [];
    let settled = false;
    let mainTimer = null;
    let settleTimer = null;
    let host = null;

    function finish({ passed = false, timedOut = false, error = null, detail = '' }) {
      if (settled) return;
      settled = true;
      if (mainTimer !== null) clearTimeout(mainTimer);
      if (settleTimer !== null) clearTimeout(settleTimer);
      document.removeEventListener('securitypolicyviolation', onViolation, true);
      if (host && host.parentNode) {
        host.parentNode.removeChild(host);
      }
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const durationMs = Math.max(0, Math.round(now - startedAt));
      const status = classifySmokeOutcome({ passed, timedOut, error, violations });
      resolve({
        status,
        passed: status === SMOKE_STATUS.PASS,
        timedOut,
        error,
        detail: detail || (error ? String(error) : ''),
        violations,
        durationMs,
      });
    }

    function onViolation(e) {
      const violation = collectCspViolation(e);
      if (!isYouTubeCspViolation(violation)) return;
      violations.push(violation);
      if (settleTimer === null) {
        settleTimer = setTimeout(() => {
          finish({ passed: false, detail: 'CSP ihlali yakalandı' });
        }, 120);
      }
    }

    document.addEventListener('securitypolicyviolation', onViolation, true);

    try {
      host = createHiddenTestHost('test-a');
      const iframe = document.createElement('iframe');
      iframe.width = '320';
      iframe.height = '180';
      iframe.allow = 'autoplay; encrypted-media; picture-in-picture';
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      iframe.src = `https://www.youtube-nocookie.com/embed/${videoId}?playsinline=1&enablejsapi=1`;

      iframe.addEventListener('load', () => {
        if (settled) return;
        if (settleTimer !== null) clearTimeout(settleTimer);
        // Chromium CSP ile engellenen çerçevelerde de load olayı fırlatabildiği için kısa bekleme yap
        settleTimer = setTimeout(() => {
          finish({ passed: violations.length === 0 });
        }, 180);
      });

      iframe.addEventListener('error', () => {
        finish({ error: 'iframe yükleme hatası' });
      });

      host.appendChild(iframe);
      mainTimer = setTimeout(() => {
        finish({ timedOut: true });
      }, timeoutMs);
    } catch (err) {
      finish({ error: err instanceof Error ? err.message : 'iframe oluşturulamadı' });
    }
  });
}

function runTestB({ videoId, timeoutMs }) {
  return new Promise((resolve) => {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const violations = [];
    const apiPreloaded = Boolean(window.YT && typeof window.YT.Player === 'function');
    let settled = false;
    let mainTimer = null;
    let settleTimer = null;
    let host = null;
    let scriptHandle = null;
    let player = null;
    let installedReadyHook = false;
    let prevReadyCallback = null;
    let readyWrapper = null;

    function finish({ passed = false, timedOut = false, error = null, detail = '' }) {
      if (settled) return;
      settled = true;
      if (mainTimer !== null) clearTimeout(mainTimer);
      if (settleTimer !== null) clearTimeout(settleTimer);
      document.removeEventListener('securitypolicyviolation', onViolation, true);

      if (installedReadyHook && window.onYouTubeIframeAPIReady === readyWrapper) {
        if (prevReadyCallback === undefined) {
          try {
            delete window.onYouTubeIframeAPIReady;
          } catch {
            window.onYouTubeIframeAPIReady = undefined;
          }
        } else {
          window.onYouTubeIframeAPIReady = prevReadyCallback;
        }
      }

      if (player) {
        try {
          if (typeof player.destroy === 'function') player.destroy();
        } catch {
          // Oynatıcı temizleme hatasını yok say
        }
        player = null;
      }

      if (host && host.parentNode) {
        host.parentNode.removeChild(host);
      }
      if (scriptHandle) {
        scriptHandle.cleanup();
        scriptHandle = null;
      }

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const durationMs = Math.max(0, Math.round(now - startedAt));
      const status = classifySmokeOutcome({ passed, timedOut, error, violations });
      resolve({
        status,
        passed: status === SMOKE_STATUS.PASS,
        timedOut,
        error,
        detail: detail || (error ? String(error) : ''),
        violations,
        durationMs,
        apiPreloaded,
      });
    }

    function onViolation(e) {
      const violation = collectCspViolation(e);
      if (!isYouTubeCspViolation(violation)) return;
      violations.push(violation);
      if (settleTimer === null) {
        settleTimer = setTimeout(() => {
          finish({ passed: false, detail: 'CSP ihlali yakalandı' });
        }, 120);
      }
    }

    function mountPlayer() {
      if (settled) return;
      if (!window.YT || typeof window.YT.Player !== 'function') {
        finish({ error: 'YT.Player hazır değil' });
        return;
      }
      try {
        const targetEl = document.createElement('div');
        host.appendChild(targetEl);
        player = new window.YT.Player(targetEl, {
          width: '320',
          height: '180',
          videoId,
          playerVars: {
            playsinline: 1,
            enablejsapi: 1,
            origin: window.location.origin,
            autoplay: 0,
            controls: 1,
          },
          events: {
            onReady() {
              if (settled) return;
              if (settleTimer !== null) clearTimeout(settleTimer);
              settleTimer = setTimeout(() => {
                finish({ passed: violations.length === 0 });
              }, 150);
            },
            onError(ev) {
              if (settled) return;
              const code = ev && ev.data !== undefined ? ev.data : 'bilinmiyor';
              finish({ error: `YT.Player hata kodu: ${code}` });
            },
          },
        });
      } catch (err) {
        finish({ error: err instanceof Error ? err.message : 'YT.Player başlatılamadı' });
      }
    }

    document.addEventListener('securitypolicyviolation', onViolation, true);

    try {
      host = createHiddenTestHost('test-b');
      mainTimer = setTimeout(() => {
        finish({ timedOut: true });
      }, timeoutMs);

      if (apiPreloaded) {
        mountPlayer();
        return;
      }

      prevReadyCallback = window.onYouTubeIframeAPIReady;
      installedReadyHook = true;
      readyWrapper = () => {
        if (typeof prevReadyCallback === 'function') {
          try {
            prevReadyCallback();
          } catch {
            // Önceki hazır geri çağırım hatasını yok say
          }
        }
        mountPlayer();
      };
      window.onYouTubeIframeAPIReady = readyWrapper;

      scriptHandle = attachOrCreateIframeApiScript(document, {
        url: YOUTUBE_IFRAME_API_URL,
        onLoad: () => {
          if (settled) return;
          if (window.YT && typeof window.YT.Player === 'function') {
            mountPlayer();
          }
        },
        onError: () => {
          finish({ error: 'iframe_api betiği yüklenemedi' });
        },
      });
    } catch (err) {
      finish({ error: err instanceof Error ? err.message : 'Test B başlatılamadı' });
    }
  });
}

/**
 * Sırayla Test A (youtube-nocookie iframe) ve Test B (iframe_api + YT.Player) çalıştırır.
 * İş bitince tüm geçici DOM elemanlarını temizler.
 */
export async function runTvSmokeTest({
  videoId = DEFAULT_SMOKE_VIDEO_ID,
  timeoutMs = SMOKE_TIMEOUT_MS,
} = {}) {
  const origin =
    typeof window !== 'undefined' && window.location ? window.location.origin : '';
  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';

  if (typeof document === 'undefined' || !document.body) {
    const empty = { status: SMOKE_STATUS.BLOCKED, detail: 'DOM yok', violations: [] };
    return {
      testA: empty,
      testB: empty,
      reportText: formatSmokeReport({
        testA: empty,
        testB: empty,
        origin,
        userAgent,
        videoId,
      }),
    };
  }

  const testA = await runTestA({ videoId, timeoutMs });
  const testB = await runTestB({ videoId, timeoutMs });
  const reportText = formatSmokeReport({
    testA,
    testB,
    origin,
    userAgent,
    videoId,
  });

  return { testA, testB, reportText };
}

/**
 * F9 Yönetici Paneli içindeki "TV Testi" bölümünü oluşturur (yalnız admin için bağlanır).
 */
export function createAdminTvTestSection() {
  const section = document.createElement('div');
  section.className = 'admin-tv-section';

  const heading = document.createElement('div');
  heading.className = 'admin-subtitle';
  heading.textContent = 'TV Testi';
  section.appendChild(heading);

  const list = document.createElement('div');
  list.className = 'admin-list';

  const row = document.createElement('div');
  row.className = 'admin-row admin-row-col';

  const topBar = document.createElement('div');
  topBar.className = 'admin-tv-head';

  const info = document.createElement('div');
  info.className = 'admin-info';
  const titleEl = document.createElement('span');
  titleEl.className = 'admin-name';
  titleEl.textContent = 'YouTube CSP / Gömme Testi';
  const metaEl = document.createElement('span');
  metaEl.className = 'admin-meta';
  metaEl.textContent = 'Test A (iframe) ve Test B (YT.Player) sırayla 8 sn sınırla denenir.';
  info.appendChild(titleEl);
  info.appendChild(metaEl);

  const actions = document.createElement('div');
  actions.className = 'admin-actions';

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'okey-btn okey-btn-gold';
  runBtn.textContent = 'TV Testi Çalıştır';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'okey-btn';
  copyBtn.textContent = 'Kopyala';
  copyBtn.disabled = true;

  actions.appendChild(runBtn);
  actions.appendChild(copyBtn);
  topBar.appendChild(info);
  topBar.appendChild(actions);
  row.appendChild(topBar);

  const outputEl = document.createElement('pre');
  outputEl.className = 'admin-tv-output hidden';
  row.appendChild(outputEl);

  const fallbackWrap = document.createElement('div');
  fallbackWrap.className = 'admin-tv-fallback-wrap hidden';

  const fallbackNote = document.createElement('span');
  fallbackNote.className = 'admin-meta';
  fallbackNote.textContent = 'Pano izni yok — metin seçildi, Ctrl+C ile kopyalayın:';

  const fallbackArea = document.createElement('textarea');
  fallbackArea.className = 'admin-tv-fallback';
  fallbackArea.readOnly = true;
  fallbackArea.rows = 6;
  fallbackArea.setAttribute('aria-label', 'TV smoke test raporu');

  fallbackWrap.appendChild(fallbackNote);
  fallbackWrap.appendChild(fallbackArea);
  row.appendChild(fallbackWrap);

  list.appendChild(row);
  section.appendChild(list);

  let running = false;
  let disposed = false;
  let lastReport = '';
  let copyResetTimer = null;

  function showFallbackTextarea(text) {
    fallbackArea.value = text;
    fallbackWrap.classList.remove('hidden');
    try {
      fallbackArea.focus();
      fallbackArea.select();
      fallbackArea.setSelectionRange(0, text.length);
    } catch {
      // Odaklama/seçim engelliyse sessizce geç
    }
  }

  runBtn.addEventListener('click', async () => {
    if (running || disposed) return;
    running = true;
    runBtn.disabled = true;
    runBtn.textContent = 'Test çalışıyor…';
    copyBtn.disabled = true;
    fallbackWrap.classList.add('hidden');
    outputEl.classList.remove('hidden');
    outputEl.textContent = 'Test A (youtube-nocookie iframe) ve Test B (YT.Player) çalıştırılıyor…';

    try {
      const result = await runTvSmokeTest();
      if (disposed) return;
      lastReport = result.reportText;
      outputEl.textContent = lastReport;
      copyBtn.disabled = false;
    } catch (err) {
      if (disposed) return;
      const msg = err instanceof Error ? err.message : 'Bilinmeyen test hatası';
      lastReport = `TV Smoke Testi hata verdi: ${msg}\nNot: ${SMOKE_CSP_NOTE}`;
      outputEl.textContent = lastReport;
      copyBtn.disabled = false;
    } finally {
      if (!disposed) {
        running = false;
        runBtn.disabled = false;
        runBtn.textContent = 'TV Testi Çalıştır';
      }
    }
  });

  copyBtn.addEventListener('click', async () => {
    if (!lastReport || disposed) return;
    if (copyResetTimer !== null) {
      clearTimeout(copyResetTimer);
      copyResetTimer = null;
    }
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        await navigator.clipboard.writeText(lastReport);
        if (disposed) return;
        fallbackWrap.classList.add('hidden');
        copyBtn.textContent = 'Kopyalandı';
        copyResetTimer = setTimeout(() => {
          copyResetTimer = null;
          if (!disposed) copyBtn.textContent = 'Kopyala';
        }, 1800);
        return;
      }
    } catch {
      // Pano erişimi reddedildi; yedek seçili textarea'ya geç
    }
    showFallbackTextarea(lastReport);
  });

  function dispose() {
    disposed = true;
    if (copyResetTimer !== null) {
      clearTimeout(copyResetTimer);
      copyResetTimer = null;
    }
  }

  return {
    element: section,
    dispose,
  };
}
