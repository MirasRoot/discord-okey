// TV CSP / YouTube gömme smoke testi (yalnız yönetici panelinden çalıştırılır).
// Saf yardımcılar DOM'a ve ağa dokunmaz (Node birim testlerinde doğrudan çalıştırılabilir).
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; bütün metinler textContent / value ile yazılır.

export const DEFAULT_SMOKE_VIDEO_ID = 'M7lc1UVf-VE';
export const SMOKE_TIMEOUT_MS = 8000;
export const PROXY_IFRAME_WINDOW_MS = 12000;
export const PROXY_SCRIPT_SETTLE_MS = 1500;
export const PROXY_CSP_VIOLATION_LIMIT = 15;
export const SMOKE_CSP_NOTE =
  'A/B engelliyse sonraki adım Developer Portal URL Mapping denemesi';
export const SMOKE_API_PRELOADED_NOTE =
  'Test B: API önceden yüklüydü (betik yükleme denenmedi)';
export const PROXY_MAPPING_404_NOTE = 'Mapping eksikse 404 görülebilir';

export const SMOKE_STATUS = Object.freeze({
  PASS: 'GEÇTİ',
  PARTIAL: 'KISMEN',
  BLOCKED: 'ENGELLENDİ',
  TIMEOUT: 'ZAMAN AŞIMI',
});

const YOUTUBE_IFRAME_API_URL = 'https://www.youtube.com/iframe_api';
export const PROXY_IFRAME_API_URL = '/.proxy/ytw/iframe_api';
const PROXY_EMBED_PATH_PREFIX = '/.proxy/yt/embed/';
const PROXY_WIDGET_API_RE = /(?:youtube(?:-nocookie)?\.com|\/\.proxy\/ytw?)\/s\/player\/|www-widgetapi/i;
const MAX_RAW_VIOLATIONS = 200;
const IGNORED_TEXT_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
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
 * Discord URL Mapping (/yt) üzerinden göreli embed adresini üretir.
 */
export function buildProxyEmbedUrl(videoId = DEFAULT_SMOKE_VIDEO_ID) {
  const safeId =
    typeof videoId === 'string' && videoId.trim() ? videoId.trim() : DEFAULT_SMOKE_VIDEO_ID;
  return `${PROXY_EMBED_PATH_PREFIX}${encodeURIComponent(safeId)}?playsinline=1&autoplay=0&enablejsapi=0`;
}

/**
 * CSP blockedURI değerini tekilleştirme için host (veya inline/data/blob gibi belirteç) biçimine indirger.
 */
export function extractViolationHost(blockedURI) {
  const raw = String(blockedURI || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (NON_URI_CSP_TOKENS.has(lower)) return lower;
  if (/^(?:data|blob|javascript|about|filesystem):/i.test(raw)) {
    return raw.slice(0, raw.indexOf(':')).toLowerCase();
  }
  let candidate = raw;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    if (/\s/.test(candidate)) return raw.slice(0, 64);
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.host) return parsed.host.toLowerCase();
  } catch {
    // Ayrıştırılamazsa ham değeri kırparak dön
  }
  return raw.slice(0, 64);
}

/**
 * Filtresiz CSP ihlallerini (direktif + blockedURI host) anahtarıyla tekilleştirip en çok maxItems kadar döner.
 */
export function dedupeViolationsByHost(violations, maxItems = PROXY_CSP_VIOLATION_LIMIT) {
  const limit =
    typeof maxItems === 'number' && Number.isFinite(maxItems) && maxItems > 0
      ? Math.floor(maxItems)
      : PROXY_CSP_VIOLATION_LIMIT;
  if (!Array.isArray(violations) || violations.length === 0) {
    return { items: [], totalUnique: 0, truncated: 0 };
  }
  const seen = new Set();
  const allEntries = [];
  for (let i = 0; i < violations.length; i++) {
    const v = violations[i];
    if (!v || typeof v !== 'object') continue;
    const directive = String(v.directive || v.effectiveDirective || v.violatedDirective || '').trim();
    const host = extractViolationHost(v.blockedURI);
    const entry =
      directive && host
        ? `${directive} (${host})`
        : directive || host || 'bilinmeyen CSP ihlali';
    const key = entry.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      allEntries.push(entry);
    }
  }
  const items = allEntries.slice(0, limit);
  const totalUnique = allEntries.length;
  const truncated = Math.max(0, totalUnique - items.length);
  return { items, totalUnique, truncated };
}

/**
 * Tekilleştirilmiş host + direktif CSP listesini okunur tek satır özete çevirir.
 */
export function formatHostViolationSummary(violations, maxItems = PROXY_CSP_VIOLATION_LIMIT) {
  const { items, truncated } = dedupeViolationsByHost(violations, maxItems);
  if (items.length === 0) return '';
  const joined = items.join('; ');
  return truncated > 0 ? `${joined} (+${truncated} daha)` : joined;
}

function normalizeSnippet(text, maxLen = 120) {
  if (typeof text !== 'string') return '';
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

function isElementHidden(el, defaultView) {
  if (!el || typeof el !== 'object') return true;
  if (el.hidden === true) return true;
  if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) {
    return true;
  }
  if (defaultView && typeof defaultView.getComputedStyle === 'function') {
    try {
      const cs = defaultView.getComputedStyle(el);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) {
        return true;
      }
    } catch {
      // Hesaplanan stil erişilemezse mevcut kontrollerle devam et
    }
  }
  return false;
}

function readVisibleTextContent(node, defaultView, maxChars = 400) {
  if (!node || typeof node !== 'object') return '';
  const childNodes = node.childNodes;
  if (childNodes && typeof childNodes.length === 'number' && childNodes.length > 0) {
    const chunks = [];
    let totalLen = 0;
    const walk = (cur) => {
      if (!cur || totalLen >= maxChars) return;
      const nt = cur.nodeType;
      if (nt === 3) {
        const t =
          typeof cur.textContent === 'string' ? cur.textContent.replace(/\s+/g, ' ').trim() : '';
        if (t) {
          chunks.push(t);
          totalLen += t.length + 1;
        }
        return;
      }
      if (nt === 1) {
        const tag = typeof cur.tagName === 'string' ? cur.tagName.toUpperCase() : '';
        if (IGNORED_TEXT_TAGS.has(tag)) return;
        if (isElementHidden(cur, defaultView)) return;
        const children = cur.childNodes;
        if (children && typeof children.length === 'number') {
          for (let i = 0; i < children.length; i++) {
            walk(children[i]);
            if (totalLen >= maxChars) return;
          }
        }
      }
    };
    for (let i = 0; i < childNodes.length; i++) {
      walk(childNodes[i]);
      if (totalLen >= maxChars) break;
    }
    return chunks.join(' ');
  }
  if (typeof node.textContent === 'string') return node.textContent;
  if (typeof node.innerText === 'string') return node.innerText;
  return '';
}

/**
 * Same-origin iframe iç belgesinden (yalnız textContent ile, DOM yazmadan) tanılama özetini okur.
 */
export function extractInnerDocSnapshot(innerDoc) {
  if (!innerDoc || typeof innerDoc !== 'object') {
    return {
      accessible: false,
      hasVideo: false,
      docTitle: '',
      errorText: '',
      hasYtpError: false,
    };
  }

  try {
    const defaultView = innerDoc.defaultView || null;
    const docTitle = normalizeSnippet(String(innerDoc.title || ''), 120);
    const hasVideo =
      typeof innerDoc.querySelector === 'function' ? Boolean(innerDoc.querySelector('video')) : false;

    let errorText = '';
    let hasYtpError = false;
    const ytpErrEl =
      typeof innerDoc.querySelector === 'function' ? innerDoc.querySelector('.ytp-error') : null;

    if (ytpErrEl && !isElementHidden(ytpErrEl, defaultView)) {
      const ytpText = normalizeSnippet(readVisibleTextContent(ytpErrEl, defaultView), 120);
      if (ytpText) {
        errorText = ytpText;
        hasYtpError = true;
      }
    }

    if (!errorText && innerDoc.body) {
      errorText = normalizeSnippet(readVisibleTextContent(innerDoc.body, defaultView), 120);
    }

    return {
      accessible: true,
      hasVideo,
      docTitle,
      errorText,
      hasYtpError,
    };
  } catch {
    return {
      accessible: false,
      hasVideo: false,
      docTitle: '',
      errorText: '',
      hasYtpError: false,
    };
  }
}

function hasFrameSrcViolation(violations) {
  if (!Array.isArray(violations)) return false;
  for (let i = 0; i < violations.length; i++) {
    const v = violations[i];
    if (!v || typeof v !== 'object') continue;
    const directive = String(v.directive || v.effectiveDirective || v.violatedDirective || '')
      .trim()
      .toLowerCase();
    if (directive === 'frame-src' || directive.startsWith('frame-src ')) {
      return true;
    }
  }
  return false;
}

/**
 * Test C1 (proxy iframe) sonucunu GEÇTİ / KISMEN / ENGELLENDİ / ZAMAN AŞIMI olarak sınıflandırır.
 */
export function classifyProxyIframeOutcome({
  loadFired = false,
  timedOut = false,
  error = null,
  innerDocAccessible = false,
  hasVideo = false,
  hasYtpError = false,
  parentViolations = [],
  innerViolations = [],
} = {}) {
  const hasParentViolations = Array.isArray(parentViolations) && parentViolations.length > 0;
  const hasInnerViolations = Array.isArray(innerViolations) && innerViolations.length > 0;
  const hasAnyViolations = hasParentViolations || hasInnerViolations;

  if (error) return SMOKE_STATUS.BLOCKED;
  if (hasFrameSrcViolation(parentViolations)) return SMOKE_STATUS.BLOCKED;
  if (!loadFired) {
    if (hasAnyViolations) return SMOKE_STATUS.BLOCKED;
    if (timedOut) return SMOKE_STATUS.TIMEOUT;
    return SMOKE_STATUS.BLOCKED;
  }
  if (!innerDocAccessible && hasParentViolations) {
    return SMOKE_STATUS.BLOCKED;
  }
  if (innerDocAccessible && hasVideo && !hasYtpError && !hasAnyViolations) {
    return SMOKE_STATUS.PASS;
  }
  return SMOKE_STATUS.PARTIAL;
}

/**
 * Test C2 (proxy betik) sonucunu GEÇTİ / KISMEN / ENGELLENDİ / ZAMAN AŞIMI olarak sınıflandırır.
 */
export function classifyProxyScriptOutcome({
  scriptLoaded = false,
  scriptError = false,
  timedOut = false,
  error = null,
  hasYT = false,
  violations = [],
} = {}) {
  const hasViolations = Array.isArray(violations) && violations.length > 0;
  if (error || scriptError) return SMOKE_STATUS.BLOCKED;
  if (!scriptLoaded) {
    if (hasViolations) return SMOKE_STATUS.BLOCKED;
    if (timedOut) return SMOKE_STATUS.TIMEOUT;
    return SMOKE_STATUS.BLOCKED;
  }
  if (hasYT && !hasViolations) {
    return SMOKE_STATUS.PASS;
  }
  return SMOKE_STATUS.PARTIAL;
}

/**
 * Test C1 (proxy iframe) sonuç satırını biçimlendirir.
 */
export function formatProxyIframeLine(res) {
  const safe = res && typeof res === 'object' ? res : {};
  const status = safe.status || classifyProxyIframeOutcome(safe);
  const meta = [];
  if (typeof safe.durationMs === 'number' && Number.isFinite(safe.durationMs) && safe.durationMs >= 0) {
    meta.push(`${Math.round(safe.durationMs)} ms`);
  }
  if (typeof safe.loadFired === 'boolean') {
    if (
      safe.loadFired &&
      typeof safe.loadDurationMs === 'number' &&
      Number.isFinite(safe.loadDurationMs) &&
      safe.loadDurationMs >= 0
    ) {
      meta.push(`load: evet (${Math.round(safe.loadDurationMs)} ms)`);
    } else {
      meta.push(`load: ${safe.loadFired ? 'evet' : 'hayır'}`);
    }
  }
  const parentCsp = formatHostViolationSummary(safe.parentViolations, PROXY_CSP_VIOLATION_LIMIT);
  meta.push(`parent CSP: ${parentCsp || 'yok'}`);

  if (safe.innerDocAccessible === false) {
    meta.push('iç belge erişilemedi');
  } else if (safe.innerDocAccessible === true) {
    const innerCsp = formatHostViolationSummary(safe.innerViolations, PROXY_CSP_VIOLATION_LIMIT);
    meta.push(`iç CSP: ${innerCsp || 'yok'}`);
    meta.push(`video: ${safe.hasVideo ? 'var' : 'yok'}`);
    const title =
      typeof safe.docTitle === 'string' && safe.docTitle.trim() ? safe.docTitle.trim() : '(boş)';
    meta.push(`başlık: ${title}`);
    if (typeof safe.errorText === 'string' && safe.errorText.trim()) {
      const prefix = safe.hasYtpError ? 'hata(.ytp-error)' : 'metin';
      meta.push(`${prefix}: ${safe.errorText.trim()}`);
    }
  }

  if (safe.detail && typeof safe.detail === 'string') {
    meta.push(safe.detail);
  }
  return meta.length > 0
    ? `Test C1 (proxy iframe): ${status} [${meta.join(' | ')}]`
    : `Test C1 (proxy iframe): ${status}`;
}

/**
 * Test C2 (proxy betik) sonuç satırını biçimlendirir.
 */
export function formatProxyScriptLine(res) {
  const safe = res && typeof res === 'object' ? res : {};
  const status = safe.status || classifyProxyScriptOutcome(safe);
  const meta = [];
  if (typeof safe.durationMs === 'number' && Number.isFinite(safe.durationMs) && safe.durationMs >= 0) {
    meta.push(`${Math.round(safe.durationMs)} ms`);
  }
  if (typeof safe.scriptLoaded === 'boolean') {
    const loadLabel = safe.scriptLoaded ? 'evet' : safe.scriptError ? 'hayır (error)' : 'hayır';
    meta.push(`load: ${loadLabel}`);
  }
  if (typeof safe.hasYT === 'boolean') {
    const ytLabel = safe.hasYT ? (safe.hadYtBefore ? 'var (önceden mevcut)' : 'var') : 'yok';
    meta.push(`window.YT: ${ytLabel}`);
  }
  const cspText = formatHostViolationSummary(safe.violations, PROXY_CSP_VIOLATION_LIMIT);
  meta.push(`CSP: ${cspText || 'yok'}`);
  if (safe.detail && typeof safe.detail === 'string') {
    meta.push(safe.detail);
  }
  return meta.length > 0
    ? `Test C2 (proxy betik): ${status} [${meta.join(' | ')}]`
    : `Test C2 (proxy betik): ${status}`;
}

/**
 * Test A, Test B, Test C1 ve Test C2 sonuçlarından panelde gösterilecek ve kopyalanacak raporu üretir.
 */
export function formatSmokeReport({
  testA,
  testB,
  testC1,
  testC2,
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
  if (testC1) {
    lines.push(formatProxyIframeLine(testC1));
  }
  if (testC2) {
    lines.push(formatProxyScriptLine(testC2));
  }
  lines.push(
    `Origin: ${safeOrigin}`,
    `UA: ${shortUa}`,
    `Not: ${SMOKE_CSP_NOTE}`,
    `Proxy notu: ${PROXY_MAPPING_404_NOTE}`
  );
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

function createVisibleTestHost(idPrefix, { width = 480, height = 270 } = {}) {
  const host = document.createElement('div');
  host.dataset.tvSmokeTest = idPrefix;
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText =
    `position:fixed;right:12px;bottom:12px;width:${width}px;height:${height}px;` +
    'z-index:2147483000;opacity:1;pointer-events:none;overflow:hidden;' +
    'background:#000;border:1px solid rgba(201,162,74,0.6);border-radius:6px;';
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

function runTestC1({ videoId, windowMs = PROXY_IFRAME_WINDOW_MS }) {
  return new Promise((resolve) => {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const parentViolations = [];
    const innerViolations = [];
    let loadFired = false;
    let loadDurationMs = null;
    let settled = false;
    let windowTimer = null;
    let settleTimer = null;
    let host = null;
    let iframe = null;
    let attachedInnerDoc = null;

    function detachInnerListener() {
      if (!attachedInnerDoc) return;
      try {
        attachedInnerDoc.removeEventListener('securitypolicyviolation', onInnerViolation, true);
      } catch {
        // İç belge dinleyicisi sökülemezse yok say
      }
      attachedInnerDoc = null;
    }

    function onParentViolation(e) {
      if (parentViolations.length < MAX_RAW_VIOLATIONS) {
        parentViolations.push(collectCspViolation(e));
      }
    }

    function onInnerViolation(e) {
      if (innerViolations.length < MAX_RAW_VIOLATIONS) {
        innerViolations.push(collectCspViolation(e));
      }
    }

    function onIframeLoad() {
      if (settled) return;
      loadFired = true;
      if (loadDurationMs === null) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        loadDurationMs = Math.max(0, Math.round(now - startedAt));
      }
      detachInnerListener();
      try {
        const doc = iframe ? iframe.contentDocument : null;
        if (doc && typeof doc.addEventListener === 'function') {
          attachedInnerDoc = doc;
          doc.addEventListener('securitypolicyviolation', onInnerViolation, true);
        }
      } catch {
        // Cross-origin iç belgeye erişilemedi; pencere sonunda da doğrulanacak
      }
    }

    function onIframeError() {
      if (settled) return;
      if (settleTimer === null) {
        settleTimer = setTimeout(() => {
          finish({ error: 'proxy iframe yükleme hatası' });
        }, 200);
      }
    }

    function finish({ timedOut = false, error = null, detail = '' }) {
      if (settled) return;
      settled = true;
      if (windowTimer !== null) clearTimeout(windowTimer);
      if (settleTimer !== null) clearTimeout(settleTimer);

      let snapshot = {
        accessible: false,
        hasVideo: false,
        docTitle: '',
        errorText: '',
        hasYtpError: false,
      };
      if (iframe) {
        try {
          const doc = iframe.contentDocument;
          if (doc) {
            snapshot = extractInnerDocSnapshot(doc);
          }
        } catch {
          snapshot = {
            accessible: false,
            hasVideo: false,
            docTitle: '',
            errorText: '',
            hasYtpError: false,
          };
        }
      }

      detachInnerListener();
      document.removeEventListener('securitypolicyviolation', onParentViolation, true);
      if (iframe) {
        iframe.removeEventListener('load', onIframeLoad);
        iframe.removeEventListener('error', onIframeError);
      }
      if (host && host.parentNode) {
        host.parentNode.removeChild(host);
      }

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const durationMs = Math.max(0, Math.round(now - startedAt));
      const status = classifyProxyIframeOutcome({
        loadFired,
        timedOut,
        error,
        innerDocAccessible: snapshot.accessible,
        hasVideo: snapshot.hasVideo,
        hasYtpError: snapshot.hasYtpError,
        parentViolations,
        innerViolations,
      });

      resolve({
        status,
        passed: status === SMOKE_STATUS.PASS,
        loadFired,
        loadDurationMs,
        timedOut,
        error,
        detail: detail || (error ? String(error) : ''),
        innerDocAccessible: snapshot.accessible,
        hasVideo: snapshot.hasVideo,
        docTitle: snapshot.docTitle,
        errorText: snapshot.errorText,
        hasYtpError: snapshot.hasYtpError,
        parentViolations,
        innerViolations,
        durationMs,
      });
    }

    document.addEventListener('securitypolicyviolation', onParentViolation, true);

    try {
      host = createVisibleTestHost('test-c1', { width: 480, height: 270 });
      iframe = document.createElement('iframe');
      iframe.width = '480';
      iframe.height = '270';
      iframe.style.cssText = 'display:block;width:480px;height:270px;border:0;';
      iframe.allow = 'autoplay; encrypted-media; picture-in-picture';
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      iframe.addEventListener('load', onIframeLoad);
      iframe.addEventListener('error', onIframeError);
      iframe.src = buildProxyEmbedUrl(videoId);
      host.appendChild(iframe);

      windowTimer = setTimeout(() => {
        finish({ timedOut: !loadFired });
      }, windowMs);
    } catch (err) {
      finish({ error: err instanceof Error ? err.message : 'proxy iframe oluşturulamadı' });
    }
  });
}

function runTestC2({ timeoutMs = SMOKE_TIMEOUT_MS, settleMs = PROXY_SCRIPT_SETTLE_MS }) {
  return new Promise((resolve) => {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const violations = [];
    const hadYtBefore = Boolean(typeof window !== 'undefined' && window.YT);
    const preExistingScripts = new Set(
      typeof document.querySelectorAll === 'function'
        ? Array.from(document.querySelectorAll('script'))
        : []
    );
    let scriptLoaded = false;
    let scriptError = false;
    let settled = false;
    let mainTimer = null;
    let settleTimer = null;
    let scriptEl = null;

    function onViolation(e) {
      if (violations.length < MAX_RAW_VIOLATIONS) {
        violations.push(collectCspViolation(e));
      }
    }

    function onScriptLoad() {
      if (settled) return;
      scriptLoaded = true;
      if (mainTimer !== null) {
        clearTimeout(mainTimer);
        mainTimer = null;
      }
      if (settleTimer !== null) clearTimeout(settleTimer);
      // iframe_api içten www.youtube.com/s/player/... yükler; CSP ihlalini yakalamak için bekle
      settleTimer = setTimeout(() => {
        finish({});
      }, settleMs);
    }

    function onScriptError() {
      if (settled) return;
      scriptError = true;
      if (mainTimer !== null) {
        clearTimeout(mainTimer);
        mainTimer = null;
      }
      if (settleTimer !== null) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        finish({ error: 'proxy iframe_api betiği yüklenemedi' });
      }, 250);
    }

    function finish({ timedOut = false, error = null, detail = '' }) {
      if (settled) return;
      settled = true;
      if (mainTimer !== null) clearTimeout(mainTimer);
      if (settleTimer !== null) clearTimeout(settleTimer);
      document.removeEventListener('securitypolicyviolation', onViolation, true);

      if (scriptEl) {
        scriptEl.removeEventListener('load', onScriptLoad);
        scriptEl.removeEventListener('error', onScriptError);
        if (scriptEl.parentNode) {
          scriptEl.parentNode.removeChild(scriptEl);
        }
        scriptEl = null;
      }

      try {
        if (typeof document.querySelectorAll === 'function') {
          const currentScripts = document.querySelectorAll('script');
          for (let i = 0; i < currentScripts.length; i++) {
            const candidate = currentScripts[i];
            if (preExistingScripts.has(candidate)) continue;
            const src = String(candidate.getAttribute('src') || candidate.src || '');
            if (PROXY_WIDGET_API_RE.test(src) && candidate.parentNode) {
              candidate.parentNode.removeChild(candidate);
            }
          }
        }
      } catch {
        // Geçici betik temizleme hatasını yok say
      }

      const hasYT = Boolean(typeof window !== 'undefined' && window.YT);
      const hasYTPlayer = Boolean(
        typeof window !== 'undefined' && window.YT && typeof window.YT.Player === 'function'
      );
      if (!hadYtBefore && hasYT && !hasYTPlayer && typeof window !== 'undefined') {
        try {
          delete window.YT;
        } catch {
          window.YT = undefined;
        }
      }

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const durationMs = Math.max(0, Math.round(now - startedAt));
      const status = classifyProxyScriptOutcome({
        scriptLoaded,
        scriptError,
        timedOut,
        error,
        hasYT,
        violations,
      });

      resolve({
        status,
        passed: status === SMOKE_STATUS.PASS,
        scriptLoaded,
        scriptError,
        hasYT,
        hasYTPlayer,
        hadYtBefore,
        timedOut,
        error,
        detail: detail || (error ? String(error) : ''),
        violations,
        durationMs,
      });
    }

    document.addEventListener('securitypolicyviolation', onViolation, true);

    try {
      scriptEl = document.createElement('script');
      scriptEl.src = PROXY_IFRAME_API_URL;
      scriptEl.async = true;
      if (scriptEl.dataset) {
        scriptEl.dataset.tvSmokeTest = 'proxy-iframe-api';
      }
      scriptEl.addEventListener('load', onScriptLoad);
      scriptEl.addEventListener('error', onScriptError);
      const parent = document.head || document.body;
      if (!parent) {
        finish({ error: 'betik eklenecek DOM yok' });
        return;
      }
      parent.appendChild(scriptEl);
      mainTimer = setTimeout(() => {
        finish({ timedOut: true });
      }, timeoutMs);
    } catch (err) {
      finish({ error: err instanceof Error ? err.message : 'Test C2 başlatılamadı' });
    }
  });
}

/**
 * Sırayla Test A, Test B, Test C1 (proxy iframe) ve Test C2 (proxy betik) çalıştırır.
 * Test C, A/B sonucundan bağımsız çalışır; iş bitince tüm geçici DOM elemanları ve dinleyiciler temizlenir.
 */
export async function runTvSmokeTest({
  videoId = DEFAULT_SMOKE_VIDEO_ID,
  timeoutMs = SMOKE_TIMEOUT_MS,
  proxyWindowMs = PROXY_IFRAME_WINDOW_MS,
  proxyScriptSettleMs = PROXY_SCRIPT_SETTLE_MS,
  onProgress = null,
} = {}) {
  const origin =
    typeof window !== 'undefined' && window.location ? window.location.origin : '';
  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';

  if (typeof document === 'undefined' || !document.body) {
    const empty = { status: SMOKE_STATUS.BLOCKED, detail: 'DOM yok', violations: [] };
    const emptyC1 = {
      status: SMOKE_STATUS.BLOCKED,
      detail: 'DOM yok',
      loadFired: false,
      innerDocAccessible: false,
      parentViolations: [],
      innerViolations: [],
    };
    const emptyC2 = {
      status: SMOKE_STATUS.BLOCKED,
      detail: 'DOM yok',
      scriptLoaded: false,
      scriptError: false,
      hasYT: false,
      violations: [],
    };
    return {
      testA: empty,
      testB: empty,
      testC1: emptyC1,
      testC2: emptyC2,
      reportText: formatSmokeReport({
        testA: empty,
        testB: empty,
        testC1: emptyC1,
        testC2: emptyC2,
        origin,
        userAgent,
        videoId,
      }),
    };
  }

  const reportStage = (msg) => {
    if (typeof onProgress === 'function') {
      try {
        onProgress(msg);
      } catch {
        // İlerleme geri çağırımı hatasını yok say
      }
    }
  };

  reportStage('Test A (youtube-nocookie iframe) çalışıyor…');
  const testA = await runTestA({ videoId, timeoutMs });
  reportStage('Test B (iframe_api + YT.Player) çalışıyor…');
  const testB = await runTestB({ videoId, timeoutMs });
  reportStage('Test C1 (proxy iframe, 12 sn) çalışıyor…');
  const testC1 = await runTestC1({ videoId, windowMs: proxyWindowMs });
  reportStage('Test C2 (proxy betik) çalışıyor…');
  const testC2 = await runTestC2({ timeoutMs, settleMs: proxyScriptSettleMs });
  const reportText = formatSmokeReport({
    testA,
    testB,
    testC1,
    testC2,
    origin,
    userAgent,
    videoId,
  });

  return { testA, testB, testC1, testC2, reportText };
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
  metaEl.textContent =
    'Test A/B (doğrudan, 8 sn) ve Test C1/C2 (proxy, C1 12 sn) sırayla denenir.';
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
  fallbackArea.rows = 9;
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
    outputEl.textContent = 'Test A/B (doğrudan) ve Test C1/C2 (proxy) çalıştırılıyor…';

    try {
      const result = await runTvSmokeTest({
        onProgress(stageText) {
          if (!disposed) {
            outputEl.textContent = stageText;
          }
        },
      });
      if (disposed) return;
      lastReport = result.reportText;
      outputEl.textContent = lastReport;
      copyBtn.disabled = false;
    } catch (err) {
      if (disposed) return;
      const msg = err instanceof Error ? err.message : 'Bilinmeyen test hatası';
      lastReport = `TV Smoke Testi hata verdi: ${msg}\nNot: ${SMOKE_CSP_NOTE}\nProxy notu: ${PROXY_MAPPING_404_NOTE}`;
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
