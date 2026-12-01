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
  NOT_RUN: 'DENENMEDİ (YT önceden vardı)',
});

export const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
export const PROXY_SANDBOX_ATTR = 'allow-scripts allow-presentation';

const YOUTUBE_IFRAME_API_URL = 'https://www.youtube.com/iframe_api';
export const PROXY_IFRAME_API_URL = '/.proxy/ytw/iframe_api';
const PROXY_EMBED_PATH_PREFIX = '/.proxy/yt/embed/';
const PROXY_CSP_PATH_RE = /^\/\.proxy\/(?:ytw?|ytimg|gstatic|gv)(?:\/|$|\?)/i;
const PROXY_404_RE = /\b404\b|not\s+found/i;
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
 * YouTube videoId değerinin 11 karakterlik geçerli biçime uyup uymadığını doğrular.
 */
export function isValidSmokeVideoId(videoId) {
  return typeof videoId === 'string' && YOUTUBE_VIDEO_ID_RE.test(videoId);
}

/**
 * Test A için doğrudan youtube-nocookie embed adresini doğrulanmış videoId ile üretir.
 */
export function buildDirectEmbedUrl(videoId = DEFAULT_SMOKE_VIDEO_ID) {
  if (!isValidSmokeVideoId(videoId)) {
    throw new Error('Geçersiz videoId (11 karakterlik [A-Za-z0-9_-] beklenir)');
  }
  return `https://www.youtube-nocookie.com/embed/${videoId}?playsinline=1&enablejsapi=1`;
}

/**
 * İzole about:blank iframe içinde kullanılmak üzere proxy iframe_api adresini çözer.
 */
export function resolveProxyIframeApiUrl(origin = '') {
  const safeOrigin = typeof origin === 'string' ? origin.trim().replace(/\/+$/, '') : '';
  if (safeOrigin && /^https?:\/\//i.test(safeOrigin)) {
    return `${safeOrigin}${PROXY_IFRAME_API_URL}`;
  }
  return PROXY_IFRAME_API_URL;
}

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
 * Test C1/C1s/C2 parent CSP ihlallerinin YouTube alan adlarına veya Discord proxy yollarına
 * (/.proxy/yt|ytw|ytimg|gstatic|gv) ait olup olmadığını belirler.
 */
export function isRelevantProxyCspViolation(eventOrViolation) {
  if (isYouTubeCspViolation(eventOrViolation)) return true;
  if (!eventOrViolation || typeof eventOrViolation !== 'object') return false;
  const rawUri = String(eventOrViolation.blockedURI || '').trim();
  if (!rawUri) return false;
  if (NON_URI_CSP_TOKENS.has(rawUri.toLowerCase())) return false;

  if (rawUri.startsWith('/')) {
    return PROXY_CSP_PATH_RE.test(rawUri);
  }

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

  return PROXY_CSP_PATH_RE.test(parsed.pathname);
}

/**
 * CSP ihlal listesini YouTube/proxy ile ilgili olanlar ve diğerleri olarak ikiye ayırır.
 */
export function partitionProxyViolations(violations) {
  const relevant = [];
  const other = [];
  if (!Array.isArray(violations)) return { relevant, other };
  for (let i = 0; i < violations.length; i++) {
    const v = violations[i];
    if (!v || typeof v !== 'object') continue;
    if (isRelevantProxyCspViolation(v)) {
      relevant.push(v);
    } else {
      other.push(v);
    }
  }
  return { relevant, other };
}

/**
 * C1 iç belge başlığı veya gövde/hata metninde 404 / Not Found göstergesi olup olmadığını belirler.
 */
export function isProxy404Snapshot({ docTitle = '', errorText = '' } = {}) {
  const title = typeof docTitle === 'string' ? docTitle : '';
  const body = typeof errorText === 'string' ? errorText : '';
  return PROXY_404_RE.test(title) || PROXY_404_RE.test(body);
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
 * Discord URL Mapping (/yt) üzerinden doğrulanmış videoId ile göreli embed adresini üretir.
 */
export function buildProxyEmbedUrl(videoId = DEFAULT_SMOKE_VIDEO_ID) {
  if (!isValidSmokeVideoId(videoId)) {
    throw new Error('Geçersiz videoId (11 karakterlik [A-Za-z0-9_-] beklenir)');
  }
  return `${PROXY_EMBED_PATH_PREFIX}${videoId}?playsinline=1&autoplay=0&enablejsapi=0`;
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
      isProxy404: false,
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

    const isProxy404 = !hasVideo && isProxy404Snapshot({ docTitle, errorText });

    return {
      accessible: true,
      hasVideo,
      docTitle,
      errorText,
      hasYtpError,
      isProxy404,
    };
  } catch {
    return {
      accessible: false,
      hasVideo: false,
      docTitle: '',
      errorText: '',
      hasYtpError: false,
      isProxy404: false,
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
 * Test C1 (izolasyonsuz teşhis proxy iframe) sonucunu GEÇTİ / KISMEN / ENGELLENDİ / ZAMAN AŞIMI olarak sınıflandırır.
 * İlgisiz parent ihlalleri sonucu etkilemez; iç belgede video yokken 404/Not Found tespit edilirse ENGELLENDİ döner.
 */
export function classifyProxyIframeOutcome({
  loadFired = false,
  timedOut = false,
  error = null,
  innerDocAccessible = false,
  hasVideo = false,
  hasYtpError = false,
  docTitle = '',
  errorText = '',
  isProxy404 = false,
  parentViolations = [],
  innerViolations = [],
} = {}) {
  const { relevant: relevantParentViolations } = partitionProxyViolations(parentViolations);
  const hasParentViolations = relevantParentViolations.length > 0;
  const hasInnerViolations = Array.isArray(innerViolations) && innerViolations.length > 0;
  const hasAnyViolations = hasParentViolations || hasInnerViolations;

  if (error) return SMOKE_STATUS.BLOCKED;
  if (hasFrameSrcViolation(relevantParentViolations)) return SMOKE_STATUS.BLOCKED;
  if (!loadFired) {
    if (hasAnyViolations) return SMOKE_STATUS.BLOCKED;
    if (timedOut) return SMOKE_STATUS.TIMEOUT;
    return SMOKE_STATUS.BLOCKED;
  }
  if (!innerDocAccessible && hasParentViolations) {
    return SMOKE_STATUS.BLOCKED;
  }
  if (innerDocAccessible && !hasVideo && (isProxy404 || isProxy404Snapshot({ docTitle, errorText }))) {
    return SMOKE_STATUS.BLOCKED;
  }
  if (innerDocAccessible && hasVideo && !hasYtpError && !hasAnyViolations) {
    return SMOKE_STATUS.PASS;
  }
  return SMOKE_STATUS.PARTIAL;
}

/**
 * Test C1s (sandbox, allow-same-origin yok) sonucunu sınıflandırır.
 * İç belge tasarım gereği erişilemezdir; yalnız load olayı ve ilgili parent CSP ihlalleri değerlendirilir.
 */
export function classifyProxySandboxOutcome({
  loadFired = false,
  timedOut = false,
  error = null,
  parentViolations = [],
} = {}) {
  const { relevant } = partitionProxyViolations(parentViolations);
  const hasRelevantViolations = relevant.length > 0;
  if (error) return SMOKE_STATUS.BLOCKED;
  if (hasRelevantViolations) return SMOKE_STATUS.BLOCKED;
  if (loadFired) return SMOKE_STATUS.PASS;
  if (timedOut) return SMOKE_STATUS.TIMEOUT;
  return SMOKE_STATUS.BLOCKED;
}

/**
 * Test C2 (proxy betik) sonucunu sınıflandırır.
 * hadYtBefore true iken GEÇTİ vermez; GEÇTİ yalnız YT.Player fonksiyonu (widgetapi) oluştuysa ve ilgili CSP ihlali yoksa döner.
 */
export function classifyProxyScriptOutcome({
  scriptLoaded = false,
  scriptError = false,
  timedOut = false,
  error = null,
  hasYT = false,
  hasYTPlayer = false,
  hadYtBefore = false,
  violations = [],
} = {}) {
  const { relevant } = partitionProxyViolations(violations);
  const hasViolations = relevant.length > 0;
  if (error || scriptError) return SMOKE_STATUS.BLOCKED;
  if (hadYtBefore) return SMOKE_STATUS.NOT_RUN;
  if (!scriptLoaded) {
    if (hasViolations) return SMOKE_STATUS.BLOCKED;
    if (timedOut) return SMOKE_STATUS.TIMEOUT;
    return SMOKE_STATUS.BLOCKED;
  }
  if (hasYT && hasYTPlayer && !hasViolations) {
    return SMOKE_STATUS.PASS;
  }
  return SMOKE_STATUS.PARTIAL;
}

/**
 * Test C1 (izolasyonsuz teşhis proxy iframe) sonuç satırını biçimlendirir.
 */
export function formatProxyIframeLine(res) {
  const safe = res && typeof res === 'object' ? res : {};
  const status = safe.status || classifyProxyIframeOutcome(safe);
  const { relevant: relevantParent, other: otherParent } = partitionProxyViolations(
    safe.parentViolations
  );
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
  const parentCsp = formatHostViolationSummary(relevantParent, PROXY_CSP_VIOLATION_LIMIT);
  meta.push(`parent CSP: ${parentCsp || 'yok'}`);

  const detected404 =
    safe.innerDocAccessible === true &&
    !safe.hasVideo &&
    (Boolean(safe.isProxy404) || isProxy404Snapshot(safe));

  if (safe.innerDocAccessible === false) {
    meta.push('iç belge erişilemedi');
  } else if (safe.innerDocAccessible === true) {
    const innerCsp = formatHostViolationSummary(safe.innerViolations, PROXY_CSP_VIOLATION_LIMIT);
    meta.push(`iç CSP: ${innerCsp || 'yok'} (iç ihlaller yalnız load sonrası)`);
    meta.push(`video: ${safe.hasVideo ? 'var' : 'yok'}`);
    const title =
      typeof safe.docTitle === 'string' && safe.docTitle.trim() ? safe.docTitle.trim() : '(boş)';
    meta.push(`başlık: ${title}`);
    if (typeof safe.errorText === 'string' && safe.errorText.trim()) {
      const prefix = safe.hasYtpError ? 'hata(.ytp-error)' : 'metin';
      meta.push(`${prefix}: ${safe.errorText.trim()}`);
    }
  }

  if (detected404 && !(typeof safe.detail === 'string' && safe.detail.includes('mapping/proxy 404'))) {
    meta.push('mapping/proxy 404');
  }
  if (safe.detail && typeof safe.detail === 'string') {
    meta.push(safe.detail);
  }
  const mainLine =
    meta.length > 0
      ? `Test C1 (izolasyonsuz teşhis): ${status} [${meta.join(' | ')}]`
      : `Test C1 (izolasyonsuz teşhis): ${status}`;
  const otherCsp = formatHostViolationSummary(otherParent, PROXY_CSP_VIOLATION_LIMIT);
  return otherCsp ? `${mainLine}\n  diğer ihlaller (C1): ${otherCsp}` : mainLine;
}

/**
 * Test C1s (sandbox, üretim adayı proxy iframe) sonuç satırını biçimlendirir.
 */
export function formatProxySandboxLine(res) {
  const safe = res && typeof res === 'object' ? res : {};
  const status = safe.status || classifyProxySandboxOutcome(safe);
  const { relevant: relevantParent, other: otherParent } = partitionProxyViolations(
    safe.parentViolations
  );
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
  const parentCsp = formatHostViolationSummary(relevantParent, PROXY_CSP_VIOLATION_LIMIT);
  meta.push(`parent CSP: ${parentCsp || 'yok'}`);
  meta.push('iç belge erişilemez (beklenen)');
  if (safe.detail && typeof safe.detail === 'string') {
    meta.push(safe.detail);
  }
  const mainLine =
    meta.length > 0
      ? `Test C1s (sandbox, üretim adayı): ${status} [${meta.join(' | ')}]`
      : `Test C1s (sandbox, üretim adayı): ${status}`;
  const otherCsp = formatHostViolationSummary(otherParent, PROXY_CSP_VIOLATION_LIMIT);
  return otherCsp ? `${mainLine}\n  diğer ihlaller (C1s): ${otherCsp}` : mainLine;
}

/**
 * Test C2 (proxy betik) sonuç satırını biçimlendirir.
 */
export function formatProxyScriptLine(res) {
  const safe = res && typeof res === 'object' ? res : {};
  const status = safe.status || classifyProxyScriptOutcome(safe);
  const { relevant, other } = partitionProxyViolations(safe.violations);
  const meta = [];
  if (typeof safe.durationMs === 'number' && Number.isFinite(safe.durationMs) && safe.durationMs >= 0) {
    meta.push(`${Math.round(safe.durationMs)} ms`);
  }
  if (typeof safe.scriptLoaded === 'boolean') {
    const loadLabel = safe.scriptLoaded ? 'evet' : safe.scriptError ? 'hayır (error)' : 'hayır';
    meta.push(`load: ${loadLabel}`);
  }
  if (typeof safe.hasYT === 'boolean') {
    const ytLabel = safe.hasYT
      ? safe.hadYtBefore
        ? 'var (önceden mevcut)'
        : safe.hasYTPlayer
          ? 'var (YT.Player hazır)'
          : 'var (yalnız stub)'
      : 'yok';
    meta.push(`YT: ${ytLabel}`);
  }
  const isStubOnly = Boolean(safe.scriptLoaded && safe.hasYT && !safe.hasYTPlayer && !safe.hadYtBefore);
  if (isStubOnly && !(typeof safe.detail === 'string' && safe.detail.includes('widgetapi gelmedi'))) {
    meta.push('widgetapi gelmedi');
  }
  const cspText = formatHostViolationSummary(relevant, PROXY_CSP_VIOLATION_LIMIT);
  meta.push(`CSP: ${cspText || 'yok'}`);
  if (safe.detail && typeof safe.detail === 'string') {
    meta.push(safe.detail);
  }
  const mainLine =
    meta.length > 0
      ? `Test C2 (proxy betik): ${status} [${meta.join(' | ')}]`
      : `Test C2 (proxy betik): ${status}`;
  const otherCsp = formatHostViolationSummary(other, PROXY_CSP_VIOLATION_LIMIT);
  return otherCsp ? `${mainLine}\n  diğer ihlaller (C2): ${otherCsp}` : mainLine;
}

/**
 * Test A, Test B, Test C1, Test C1s ve Test C2 sonuçlarından panelde gösterilecek ve kopyalanacak raporu üretir.
 */
export function formatSmokeReport({
  testA,
  testB,
  testC1,
  testC1s,
  testC2,
  origin = '',
  userAgent = '',
  videoId = DEFAULT_SMOKE_VIDEO_ID,
} = {}) {
  const safeOrigin = typeof origin === 'string' && origin.trim() ? origin.trim() : 'bilinmiyor';
  const shortUa = summarizeUserAgent(userAgent);
  const safeId = isValidSmokeVideoId(videoId) ? videoId : 'geçersiz';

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
  if (testC1s) {
    lines.push(formatProxySandboxLine(testC1s));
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
      if (typeof document !== 'undefined') {
        document.removeEventListener('securitypolicyviolation', onViolation, true);
      }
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

    if (!isValidSmokeVideoId(videoId)) {
      finish({ error: 'Geçersiz videoId' });
      return;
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
      iframe.src = buildDirectEmbedUrl(videoId);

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
      if (typeof document !== 'undefined') {
        document.removeEventListener('securitypolicyviolation', onViolation, true);
      }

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

    if (!isValidSmokeVideoId(videoId)) {
      finish({ error: 'Geçersiz videoId' });
      return;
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
      // Gezinme yeni iç Document oluşturduğu için iç CSP dinleyicisi yalnız load sonrasında bağlanabilir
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
        isProxy404: false,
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
            isProxy404: false,
          };
        }
      }

      detachInnerListener();
      if (typeof document !== 'undefined') {
        document.removeEventListener('securitypolicyviolation', onParentViolation, true);
      }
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
        docTitle: snapshot.docTitle,
        errorText: snapshot.errorText,
        isProxy404: snapshot.isProxy404,
        parentViolations,
        innerViolations,
      });
      const resolvedDetail =
        detail ||
        (error ? String(error) : snapshot.accessible && snapshot.isProxy404 ? 'mapping/proxy 404' : '');

      resolve({
        status,
        passed: status === SMOKE_STATUS.PASS,
        loadFired,
        loadDurationMs,
        timedOut,
        error,
        detail: resolvedDetail,
        innerDocAccessible: snapshot.accessible,
        hasVideo: snapshot.hasVideo,
        docTitle: snapshot.docTitle,
        errorText: snapshot.errorText,
        hasYtpError: snapshot.hasYtpError,
        isProxy404: snapshot.isProxy404,
        parentViolations,
        innerViolations,
        durationMs,
      });
    }

    if (!isValidSmokeVideoId(videoId)) {
      finish({ error: 'Geçersiz videoId' });
      return;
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

function runTestC1s({ videoId, timeoutMs = SMOKE_TIMEOUT_MS, settleMs = 500 }) {
  return new Promise((resolve) => {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const parentViolations = [];
    let loadFired = false;
    let loadDurationMs = null;
    let settled = false;
    let mainTimer = null;
    let settleTimer = null;
    let host = null;
    let iframe = null;

    function onParentViolation(e) {
      if (parentViolations.length < MAX_RAW_VIOLATIONS) {
        parentViolations.push(collectCspViolation(e));
      }
    }

    function onIframeLoad() {
      if (settled) return;
      loadFired = true;
      if (loadDurationMs === null) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        loadDurationMs = Math.max(0, Math.round(now - startedAt));
      }
      if (mainTimer !== null) {
        clearTimeout(mainTimer);
        mainTimer = null;
      }
      if (settleTimer !== null) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        finish({});
      }, settleMs);
    }

    function onIframeError() {
      if (settled) return;
      if (settleTimer === null) {
        settleTimer = setTimeout(() => {
          finish({ error: 'sandbox proxy iframe yükleme hatası' });
        }, 200);
      }
    }

    function finish({ timedOut = false, error = null, detail = '' }) {
      if (settled) return;
      settled = true;
      if (mainTimer !== null) clearTimeout(mainTimer);
      if (settleTimer !== null) clearTimeout(settleTimer);

      if (typeof document !== 'undefined') {
        document.removeEventListener('securitypolicyviolation', onParentViolation, true);
      }
      if (iframe) {
        iframe.removeEventListener('load', onIframeLoad);
        iframe.removeEventListener('error', onIframeError);
      }
      if (host && host.parentNode) {
        host.parentNode.removeChild(host);
      }

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const durationMs = Math.max(0, Math.round(now - startedAt));
      const status = classifyProxySandboxOutcome({
        loadFired,
        timedOut,
        error,
        parentViolations,
      });

      resolve({
        status,
        passed: status === SMOKE_STATUS.PASS,
        sandboxed: true,
        loadFired,
        loadDurationMs,
        timedOut,
        error,
        detail: detail || (error ? String(error) : ''),
        parentViolations,
        durationMs,
      });
    }

    if (!isValidSmokeVideoId(videoId)) {
      finish({ error: 'Geçersiz videoId' });
      return;
    }

    document.addEventListener('securitypolicyviolation', onParentViolation, true);

    try {
      host = createVisibleTestHost('test-c1s', { width: 480, height: 270 });
      iframe = document.createElement('iframe');
      iframe.width = '480';
      iframe.height = '270';
      iframe.style.cssText = 'display:block;width:480px;height:270px;border:0;';
      // allow-same-origin kasıtlı olarak yok: üretim adayı izole sandbox
      iframe.setAttribute('sandbox', PROXY_SANDBOX_ATTR);
      iframe.allow = 'autoplay; encrypted-media; picture-in-picture';
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      iframe.addEventListener('load', onIframeLoad);
      iframe.addEventListener('error', onIframeError);
      iframe.src = buildProxyEmbedUrl(videoId);
      host.appendChild(iframe);

      mainTimer = setTimeout(() => {
        finish({ timedOut: !loadFired });
      }, timeoutMs);
    } catch (err) {
      finish({ error: err instanceof Error ? err.message : 'sandbox proxy iframe oluşturulamadı' });
    }
  });
}

function runTestC2({ timeoutMs = SMOKE_TIMEOUT_MS, settleMs = PROXY_SCRIPT_SETTLE_MS }) {
  return new Promise((resolve) => {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const violations = [];
    let hadYtBefore = false;
    let scriptLoaded = false;
    let scriptError = false;
    let settled = false;
    let mainTimer = null;
    let settleTimer = null;
    let host = null;
    let iframe = null;
    let iframeDoc = null;
    let iframeWin = null;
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
      // iframe_api içten www.youtube.com/s/player/... (widgetapi) yükler; CSP ihlalini ve YT.Player oluşumunu yakalamak için bekle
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

      // YT ve YT.Player varlığını yalnızca izole test iframe'inin penceresinde kontrol et; ana pencereye dokunma
      let hasYT = false;
      let hasYTPlayer = false;
      if (iframeWin) {
        try {
          hasYT = Boolean(iframeWin.YT);
          hasYTPlayer = Boolean(iframeWin.YT && typeof iframeWin.YT.Player === 'function');
        } catch {
          hasYT = false;
          hasYTPlayer = false;
        }
      }

      if (iframeDoc) {
        try {
          iframeDoc.removeEventListener('securitypolicyviolation', onViolation, true);
        } catch {
          // İç belge dinleyicisi sökülemezse yok say
        }
        iframeDoc = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('securitypolicyviolation', onViolation, true);
      }

      if (scriptEl) {
        scriptEl.removeEventListener('load', onScriptLoad);
        scriptEl.removeEventListener('error', onScriptError);
        scriptEl = null;
      }
      if (host && host.parentNode) {
        host.parentNode.removeChild(host);
      }
      iframe = null;
      iframeWin = null;
      host = null;

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const durationMs = Math.max(0, Math.round(now - startedAt));
      const status = classifyProxyScriptOutcome({
        scriptLoaded,
        scriptError,
        timedOut,
        error,
        hasYT,
        hasYTPlayer,
        hadYtBefore,
        violations,
      });
      const resolvedDetail =
        detail ||
        (error
          ? String(error)
          : scriptLoaded && hasYT && !hasYTPlayer && !hadYtBefore
            ? 'widgetapi gelmedi'
            : '');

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
        detail: resolvedDetail,
        violations,
        durationMs,
      });
    }

    document.addEventListener('securitypolicyviolation', onViolation, true);

    try {
      // Görünmez, aynı orijinli about:blank iframe: ana pencere global'leri kirlenmez ve tv.js ile yarış olmaz
      host = createHiddenTestHost('test-c2');
      iframe = document.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.cssText = 'display:block;width:0;height:0;border:0;';
      host.appendChild(iframe);

      iframeDoc = iframe.contentDocument;
      iframeWin = iframe.contentWindow;
      if (!iframeDoc || !iframeWin) {
        finish({ error: 'izole C2 test iframe belgesi oluşturulamadı' });
        return;
      }

      hadYtBefore = Boolean(iframeWin.YT);
      // Betik eklenmeden önce CSP dinleyicisini iframe belgesine bağla
      iframeDoc.addEventListener('securitypolicyviolation', onViolation, true);

      if (hadYtBefore) {
        finish({});
        return;
      }

      const parentOrigin =
        typeof window !== 'undefined' && window.location ? window.location.origin : '';
      scriptEl = iframeDoc.createElement('script');
      scriptEl.src = resolveProxyIframeApiUrl(parentOrigin);
      scriptEl.async = true;
      if (scriptEl.dataset) {
        scriptEl.dataset.tvSmokeTest = 'proxy-iframe-api';
      }
      scriptEl.addEventListener('load', onScriptLoad);
      scriptEl.addEventListener('error', onScriptError);

      const targetParent = iframeDoc.head || iframeDoc.body || iframeDoc.documentElement;
      if (!targetParent) {
        finish({ error: 'izole C2 iframe içinde betik eklenecek DOM yok' });
        return;
      }
      targetParent.appendChild(scriptEl);
      mainTimer = setTimeout(() => {
        finish({ timedOut: true });
      }, timeoutMs);
    } catch (err) {
      finish({ error: err instanceof Error ? err.message : 'Test C2 başlatılamadı' });
    }
  });
}

/**
 * Sırayla Test A, Test B, Test C1 (izolasyonsuz teşhis), Test C1s (sandbox) ve Test C2 (proxy betik) çalıştırır.
 * Test C, A/B sonucundan bağımsız çalışır; iş bitince tüm geçici DOM elemanları ve dinleyiciler temizlenir.
 */
export async function runTvSmokeTest({
  videoId = DEFAULT_SMOKE_VIDEO_ID,
  timeoutMs = SMOKE_TIMEOUT_MS,
  proxyWindowMs = PROXY_IFRAME_WINDOW_MS,
  proxyScriptSettleMs = PROXY_SCRIPT_SETTLE_MS,
  onProgress = null,
} = {}) {
  if (!isValidSmokeVideoId(videoId)) {
    throw new Error('Geçersiz videoId (11 karakterlik [A-Za-z0-9_-] beklenir)');
  }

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
    const emptyC1s = {
      status: SMOKE_STATUS.BLOCKED,
      detail: 'DOM yok',
      sandboxed: true,
      loadFired: false,
      parentViolations: [],
    };
    const emptyC2 = {
      status: SMOKE_STATUS.BLOCKED,
      detail: 'DOM yok',
      scriptLoaded: false,
      scriptError: false,
      hasYT: false,
      hasYTPlayer: false,
      hadYtBefore: false,
      violations: [],
    };
    return {
      testA: empty,
      testB: empty,
      testC1: emptyC1,
      testC1s: emptyC1s,
      testC2: emptyC2,
      reportText: formatSmokeReport({
        testA: empty,
        testB: empty,
        testC1: emptyC1,
        testC1s: emptyC1s,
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
  reportStage('Test C1 (izolasyonsuz teşhis, 12 sn) çalışıyor…');
  const testC1 = await runTestC1({ videoId, windowMs: proxyWindowMs });
  reportStage('Test C1s (sandbox, üretim adayı) çalışıyor…');
  const testC1s = await runTestC1s({ videoId, timeoutMs });
  reportStage('Test C2 (proxy betik) çalışıyor…');
  const testC2 = await runTestC2({ timeoutMs, settleMs: proxyScriptSettleMs });
  const reportText = formatSmokeReport({
    testA,
    testB,
    testC1,
    testC1s,
    testC2,
    origin,
    userAgent,
    videoId,
  });

  return { testA, testB, testC1, testC1s, testC2, reportText };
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
    'Test A/B (doğrudan, 8 sn) ve Test C1/C1s/C2 (proxy, C1 12 sn) sırayla denenir.';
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
    outputEl.textContent = 'Test A/B (doğrudan) ve Test C1/C1s/C2 (proxy) çalıştırılıyor…';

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
