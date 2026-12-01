// TV modülü ve smoke test saf mantık birim testleri (DOM'suz, ağ bağlantısız).
// Kullanım: node tests-tv.mjs [depo-kökü]
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const ROOT = path.resolve(process.argv[2] || '.');

const tv = await import(pathToFileURL(path.join(ROOT, 'client/src/tv.js')).href);
const tvTest = await import(pathToFileURL(path.join(ROOT, 'client/src/tv-test.js')).href);
const hedef = await import(pathToFileURL(path.join(ROOT, 'client/src/hedef.js')).href);
const constants = await import(pathToFileURL(path.join(ROOT, 'client/src/constants.js')).href);

const results = [];
const ok = (name, cond, extra = '') =>
  results.push(`${cond ? 'GEÇTİ' : 'KALDI'}  ${name}${extra ? ` (${extra})` : ''}`);

// --- 1) YouTube Video ID doğrulama ve ayıklama ---
const VALID_ID = 'M7lc1UVf-VE';
ok('geçerli 11 karakterlik ham ID', tv.isValidYouTubeVideoId(VALID_ID) && tv.extractYouTubeVideoId(VALID_ID) === VALID_ID);
ok('alt çizgi ve tire içeren ID', tv.extractYouTubeVideoId('aB3_dE5-gH9') === 'aB3_dE5-gH9');
ok('boşluklu ham ID kırpılır', tv.extractYouTubeVideoId(`  ${VALID_ID}\n`) === VALID_ID);

ok('youtu.be/ bağlantısı', tv.extractYouTubeVideoId(`https://youtu.be/${VALID_ID}`) === VALID_ID);
ok('youtu.be/ zaman ve si parametreli', tv.extractYouTubeVideoId(`https://youtu.be/${VALID_ID}?t=42&si=xyz123`) === VALID_ID);
ok('watch?v= bağlantısı', tv.extractYouTubeVideoId(`https://www.youtube.com/watch?v=${VALID_ID}`) === VALID_ID);
ok(
  'm.youtube.com çoklu parametreli watch',
  tv.extractYouTubeVideoId(`https://m.youtube.com/watch?list=PL123&v=${VALID_ID}&t=9s`) === VALID_ID
);
ok('/embed/ bağlantısı', tv.extractYouTubeVideoId(`https://www.youtube.com/embed/${VALID_ID}?playsinline=1`) === VALID_ID);
ok(
  'youtube-nocookie /embed/ bağlantısı',
  tv.extractYouTubeVideoId(`https://www.youtube-nocookie.com/embed/${VALID_ID}`) === VALID_ID
);
ok('/shorts/ bağlantısı', tv.extractYouTubeVideoId(`https://www.youtube.com/shorts/${VALID_ID}?feature=share`) === VALID_ID);
ok('şemasız youtu.be/ bağlantısı', tv.extractYouTubeVideoId(`youtu.be/${VALID_ID}`) === VALID_ID);
ok('şemasız www.youtube.com/watch?v=', tv.extractYouTubeVideoId(`www.youtube.com/watch?v=${VALID_ID}`) === VALID_ID);

ok('boş / null / sayı girdisi reddi', tv.extractYouTubeVideoId('') === null && tv.extractYouTubeVideoId(null) === null && tv.extractYouTubeVideoId(12345678901) === null);
ok('kısa veya uzun ID reddi', tv.extractYouTubeVideoId('abc1234567') === null && tv.extractYouTubeVideoId('abc123456789') === null);
ok('geçersiz karakterli ID reddi', tv.extractYouTubeVideoId('M7lc1UVf!VE') === null);
ok('yabancı alan adı reddi', tv.extractYouTubeVideoId(`https://evil.example/watch?v=${VALID_ID}`) === null);
ok('sahte youtube alt alan adı reddi', tv.extractYouTubeVideoId(`https://youtube.com.evil.example/watch?v=${VALID_ID}`) === null);
ok('javascript: protokolü reddi', tv.extractYouTubeVideoId('javascript:alert(1)') === null);
ok('XSS HTML girdisi reddi', tv.extractYouTubeVideoId('<img src=x onerror=alert(1)>') === null);
ok('v parametresiz watch reddi', tv.extractYouTubeVideoId('https://www.youtube.com/watch?foo=bar') === null);

// --- 2) YouTube hata kodları ---
ok('onError 101 mesajı', tv.getYouTubeErrorMessage(101) === 'Bu video gömülü oynatmaya kapalı');
ok('onError 150 mesajı', tv.getYouTubeErrorMessage(150) === 'Bu video gömülü oynatmaya kapalı');
ok('onError 2 mesajı', tv.getYouTubeErrorMessage(2) === 'Geçersiz video');
ok('onError 5 mesajı okunur', typeof tv.getYouTubeErrorMessage(5) === 'string' && tv.getYouTubeErrorMessage(5).length > 5);
ok('onError 100 mesajı okunur', typeof tv.getYouTubeErrorMessage(100) === 'string' && tv.getYouTubeErrorMessage(100).length > 5);
ok('onError bilinmeyen kod okunur', tv.getYouTubeErrorMessage(999).includes('999'));
ok('onError tanımsız kod güvenli', tv.getYouTubeErrorMessage(undefined) === 'Video oynatılamadı');

// --- 3) Ana ses ölçekleme (0..1 -> 0..100) ---
ok('ses 0 -> 0', tv.masterVolumeToYouTube(0) === 0);
ok('ses 0.8 -> 80', tv.masterVolumeToYouTube(0.8) === 80);
ok('ses 1 -> 100', tv.masterVolumeToYouTube(1) === 100);
ok('ses yuvarlama 0.356 -> 36', tv.masterVolumeToYouTube(0.356) === 36);
ok('ses sınır kırpma', tv.masterVolumeToYouTube(-0.4) === 0 && tv.masterVolumeToYouTube(1.9) === 100);
ok('ses NaN/undefined -> 0', tv.masterVolumeToYouTube(NaN) === 0 && tv.masterVolumeToYouTube(undefined) === 0);

// --- 4) 3D TV ekran metni ve yönetici kapısı ---
ok(
  'admin değilken TV ekran metni null',
  tv.getTvScreenText({ isAdmin: false, isOn: false }) === null &&
    tv.getTvScreenText({ isAdmin: false, isOn: true }) === null &&
    tv.getTvScreenText({ isAdmin: false, isOn: false, hasError: true }) === null
);
ok('admin + TV kapalı -> TV', tv.getTvScreenText({ isAdmin: true, isOn: false }) === 'TV');
ok('admin + TV açık -> izleme yazısı', tv.getTvScreenText({ isAdmin: true, isOn: true }) === 'TV AÇIK — izlemek için tıkla/E');
ok(
  'admin + onError sonrası 3D ekran hata metni gösterir',
  tv.getTvScreenText({ isAdmin: true, isOn: false, hasError: true }) === 'TV: video oynatılamadı' &&
    tv.getTvScreenText({ isAdmin: true, isOn: true, hasError: true }) === 'TV: video oynatılamadı'
);
ok('TV kanepesi kontrolü', tv.isPlayerOnTvSofa({ salon: 3 }) && tv.isPlayerOnTvSofa({ salon: 6 }) && !tv.isPlayerOnTvSofa({ salon: 2 }) && !tv.isPlayerOnTvSofa({ salon: null }));

// --- 4b) Kilitli nişangâh tıklama ve kapanış sonrası yeniden açma engeli ---
const tvAimTarget = { kind: 'tv', canTv: true };
ok('TV yeniden açma soğuması 400 ms', tv.TV_REOPEN_COOLDOWN_MS === 400);
ok(
  'kilitsiz sol tık TV açmaz',
  tv.shouldOpenTvOnCanvasClick({
    wasAimLocked: false,
    aimedTarget: tvAimTarget,
    nowMs: 5000,
    lastClosedAt: -Infinity,
  }) === false
);
ok(
  'kilitli sol tık + TV hedefi soğuma yoksa açar',
  tv.shouldOpenTvOnCanvasClick({
    wasAimLocked: true,
    aimedTarget: tvAimTarget,
    nowMs: 5000,
    lastClosedAt: -Infinity,
  }) === true
);
ok(
  'kilitli sol tık TV dışı hedefte açmaz',
  tv.shouldOpenTvOnCanvasClick({
    wasAimLocked: true,
    aimedTarget: { kind: 'seat', canSit: true },
    nowMs: 5000,
    lastClosedAt: -Infinity,
  }) === false
);
ok(
  'kapanış sonrası 400 ms içinde yeniden açma engellenir',
  tv.isTvReopenCoolingDown(1399, 1000) === true &&
    tv.isTvReopenCoolingDown(1400, 1000) === false &&
    tv.shouldOpenTvOnCanvasClick({
      wasAimLocked: true,
      aimedTarget: tvAimTarget,
      nowMs: 1200,
      lastClosedAt: 1000,
    }) === false &&
    tv.shouldOpenTvOnCanvasClick({
      wasAimLocked: true,
      aimedTarget: tvAimTarget,
      nowMs: 1400,
      lastClosedAt: 1000,
    }) === true
);

// --- 4c) YouTube IFrame API yükleyicisi (hata/zaman aşımı temizliği, mevcut etiket, tek sarmalayıcı) ---
function createMockScriptEnv() {
  const timers = new Map();
  let nextTimerId = 1;
  let createdCount = 0;

  function makeScript(src = '') {
    const listeners = { load: new Set(), error: new Set() };
    return {
      src,
      async: false,
      dataset: {},
      parentNode: null,
      _listeners: listeners,
      addEventListener(type, fn) {
        if (listeners[type]) listeners[type].add(fn);
      },
      removeEventListener(type, fn) {
        if (listeners[type]) listeners[type].delete(fn);
      },
      emit(type) {
        const set = listeners[type];
        if (!set) return;
        for (const fn of Array.from(set)) fn();
      },
    };
  }

  const head = {
    children: [],
    appendChild(el) {
      el.parentNode = head;
      head.children.push(el);
      return el;
    },
    removeChild(el) {
      const idx = head.children.indexOf(el);
      if (idx >= 0) head.children.splice(idx, 1);
      el.parentNode = null;
      return el;
    },
  };

  const doc = {
    head,
    createElement() {
      createdCount += 1;
      return makeScript('');
    },
    querySelector(sel) {
      for (let i = 0; i < head.children.length; i++) {
        if (sel === `script[src="${head.children[i].src}"]`) {
          return head.children[i];
        }
      }
      return null;
    },
  };

  function setTimeoutFn(fn) {
    const id = nextTimerId++;
    timers.set(id, fn);
    return id;
  }

  function clearTimeoutFn(id) {
    timers.delete(id);
  }

  function flushTimers() {
    for (const [id, fn] of Array.from(timers.entries())) {
      timers.delete(id);
      fn();
    }
  }

  return {
    doc,
    head,
    makeScript,
    getCreatedCount: () => createdCount,
    setTimeoutFn,
    clearTimeoutFn,
    flushTimers,
  };
}

{
  const env = createMockScriptEnv();
  let prevReadyCalls = 0;
  const win = {
    onYouTubeIframeAPIReady() {
      prevReadyCalls += 1;
    },
  };
  const loader = tv.createYouTubeApiLoader({
    getWindow: () => win,
    getDocument: () => env.doc,
    timeoutMs: 100,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
  });

  // 1. deneme: betik error -> <script> DOM'dan kalkar
  const p1 = loader.ensure();
  const p1ErrPromise = p1.then(() => null, (e) => e);
  const firstWrapper = win.onYouTubeIframeAPIReady;
  const firstScript = env.head.children[0];
  firstScript.emit('error');
  const err1 = await p1ErrPromise;
  ok(
    'ensureYouTubeIframeApi hata sonrası script etiketini DOM dan kaldırır',
    err1 instanceof Error && env.head.children.length === 0 && firstScript.parentNode === null
  );

  // 2. deneme: zaman aşımı -> <script> DOM'dan kalkar, sarmalayıcı uzamaz
  const p2 = loader.ensure();
  const p2ErrPromise = p2.then(() => null, (e) => e);
  const secondWrapper = win.onYouTubeIframeAPIReady;
  const secondScript = env.head.children[0];
  env.flushTimers();
  const err2 = await p2ErrPromise;
  ok(
    'ensureYouTubeIframeApi zaman aşımında script etiketini DOM dan kaldırır',
    err2 instanceof Error && env.head.children.length === 0 && secondScript.parentNode === null
  );

  // 3. deneme: yeni betik eklenir, sarmalayıcı tek kalır ve başarıyla çözülür
  const p3 = loader.ensure();
  const thirdWrapper = win.onYouTubeIframeAPIReady;
  const fakeYT = { Player: function MockPlayer() {} };
  win.YT = fakeYT;
  win.onYouTubeIframeAPIReady();
  const resolvedYt = await p3;
  ok(
    'onYouTubeIframeAPIReady sarmalayıcısı tek kez kurulur ve yeniden denemede başarıyla çözülür',
    firstWrapper === secondWrapper &&
      secondWrapper === thirdWrapper &&
      resolvedYt === fakeYT &&
      prevReadyCalls === 1 &&
      env.getCreatedCount() === 3
  );
}

{
  // Mevcut <script> etiketi varken load/error dinleyicisi bağlanır, hata sonrası kaldırılıp yenisi eklenir
  const env = createMockScriptEnv();
  const preExisting = env.makeScript('https://www.youtube.com/iframe_api');
  env.head.appendChild(preExisting);
  const win = {};
  const loader = tv.createYouTubeApiLoader({
    getWindow: () => win,
    getDocument: () => env.doc,
    timeoutMs: 100,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
  });

  const q1 = loader.ensure();
  const q1ErrPromise = q1.then(() => null, (e) => e);
  const reusedWithoutDuplicate =
    env.head.children.length === 1 &&
    env.getCreatedCount() === 0 &&
    preExisting._listeners.load.size === 1 &&
    preExisting._listeners.error.size === 1;
  preExisting.emit('error');
  const q1Err = await q1ErrPromise;

  const q2 = loader.ensure();
  const fakeYT2 = { Player: function MockPlayer2() {} };
  win.YT = fakeYT2;
  env.head.children[0].emit('load');
  const resolvedYt2 = await q2;
  ok(
    'mevcut iframe_api etiketine load/error bağlanır ve hata sonrası temizlenip yenilenir',
    reusedWithoutDuplicate &&
      q1Err instanceof Error &&
      env.getCreatedCount() === 1 &&
      resolvedYt2 === fakeYT2
  );
}

// --- 5) Smoke test sınıflandırma ve rapor biçimleme ---
ok('smoke GEÇTİ sınıflandırması', tvTest.classifySmokeOutcome({ passed: true, violations: [] }) === 'GEÇTİ');
ok(
  'smoke sahte load + CSP ihlali -> ENGELLENDİ',
  tvTest.classifySmokeOutcome({
    passed: true,
    violations: [{ directive: 'frame-src', blockedURI: 'https://www.youtube-nocookie.com' }],
  }) === 'ENGELLENDİ'
);
ok('smoke ZAMAN AŞIMI sınıflandırması', tvTest.classifySmokeOutcome({ timedOut: true, violations: [] }) === 'ZAMAN AŞIMI');
ok(
  'smoke zaman aşımı + CSP ihlali -> ENGELLENDİ',
  tvTest.classifySmokeOutcome({
    timedOut: true,
    violations: [{ directive: 'script-src', blockedURI: 'https://www.youtube.com/iframe_api' }],
  }) === 'ENGELLENDİ'
);
ok('smoke hata -> ENGELLENDİ', tvTest.classifySmokeOutcome({ error: 'script error' }) === 'ENGELLENDİ');

const sampleUa =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) discord/1.0.9163 Chrome/128.0.6613.186 Electron/32.2.2 Safari/537.36';
const shortUa = tvTest.summarizeUserAgent(sampleUa);
ok(
  'UA kısa özeti okunur ve kısa',
  shortUa.includes('Windows') && shortUa.includes('Chrome/128') && shortUa.includes('Electron/32') && shortUa.length <= 96,
  shortUa
);
ok('boş UA güvenli', tvTest.summarizeUserAgent('') === 'bilinmiyor' && tvTest.summarizeUserAgent(null) === 'bilinmiyor');

const deduped = tvTest.formatViolationSummary([
  { directive: 'frame-src', blockedURI: 'https://www.youtube-nocookie.com' },
  { directive: 'frame-src', blockedURI: 'https://www.youtube-nocookie.com' },
  { directive: 'script-src', blockedURI: 'https://www.youtube.com/iframe_api' },
]);
ok(
  'CSP ihlalleri tekilleştirilir',
  deduped === 'frame-src (https://www.youtube-nocookie.com); script-src (https://www.youtube.com/iframe_api)',
  deduped
);

const report = tvTest.formatSmokeReport({
  videoId: VALID_ID,
  origin: 'https://1234567890.discordsays.com',
  userAgent: sampleUa,
  testA: {
    status: 'ENGELLENDİ',
    durationMs: 42,
    violations: [{ directive: 'frame-src', blockedURI: 'https://www.youtube-nocookie.com' }],
  },
  testB: {
    status: 'ZAMAN AŞIMI',
    durationMs: 8000,
    violations: [],
  },
});
ok(
  'smoke raporu tüm gerekli alanları ve URL Mapping notunu içerir',
  report.includes('Test A (youtube-nocookie iframe): ENGELLENDİ') &&
    report.includes('frame-src (https://www.youtube-nocookie.com)') &&
    report.includes('Test B (iframe_api + YT.Player): ZAMAN AŞIMI') &&
    !report.includes(tvTest.SMOKE_API_PRELOADED_NOTE) &&
    report.includes('Origin: https://1234567890.discordsays.com') &&
    report.includes('UA: Windows') &&
    report.includes('A/B engelliyse sonraki adım Developer Portal URL Mapping denemesi'),
  report.replace(/\n/g, ' | ')
);

// --- 5b) CSP ihlal filtresi (DÜŞÜK-6) ---
ok(
  'YouTube/ytimg/googlevideo/gstatic CSP ihlalleri kabul edilir',
  tvTest.isYouTubeCspViolation({ directive: 'frame-src', blockedURI: 'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE' }) &&
    tvTest.isYouTubeCspViolation({ directive: 'script-src', blockedURI: 'https://www.youtube.com/iframe_api' }) &&
    tvTest.isYouTubeCspViolation({ directive: 'img-src', blockedURI: 'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg' }) &&
    tvTest.isYouTubeCspViolation({ directive: 'media-src', blockedURI: 'https://rr1---sn.googlevideo.com/videoplayback' }) &&
    tvTest.isYouTubeCspViolation({ directive: 'script-src', blockedURI: 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js' })
);
ok(
  'ilgisiz, boş, inline veya sahte YouTube CSP ihlalleri elenir',
  !tvTest.isYouTubeCspViolation({ directive: 'style-src', blockedURI: 'inline' }) &&
    !tvTest.isYouTubeCspViolation({ directive: 'script-src', blockedURI: 'eval' }) &&
    !tvTest.isYouTubeCspViolation({ directive: 'img-src', blockedURI: '' }) &&
    !tvTest.isYouTubeCspViolation({ directive: 'img-src', blockedURI: 'data:image/png;base64,AAA' }) &&
    !tvTest.isYouTubeCspViolation({ directive: 'connect-src', blockedURI: 'https://cdn.discordapp.com/avatars/1.png' }) &&
    !tvTest.isYouTubeCspViolation({ directive: 'script-src', blockedURI: 'https://evil.example/youtube.com/iframe_api' }) &&
    !tvTest.isYouTubeCspViolation({ directive: 'script-src', blockedURI: 'https://youtube.com.evil.example/iframe_api' })
);

// --- 5c) Test B önceden yüklü API notu (DÜŞÜK-7) ---
const preloadedReport = tvTest.formatSmokeReport({
  videoId: VALID_ID,
  origin: 'https://1234567890.discordsays.com',
  userAgent: sampleUa,
  testA: { status: 'GEÇTİ', durationMs: 35, violations: [] },
  testB: { status: 'GEÇTİ', durationMs: 80, violations: [], apiPreloaded: true },
});
ok(
  'YT.Player önceden yüklüyse raporda betik yükleme denenmedi notu yer alır',
  preloadedReport.includes('Test B: API önceden yüklüydü (betik yükleme denenmedi)')
);

// --- 5d) Test B mevcut iframe_api etiketini tekrar kullanır (DÜŞÜK-8) ---
{
  const env = createMockScriptEnv();
  const existingTag = env.makeScript('https://www.youtube.com/iframe_api');
  env.head.appendChild(existingTag);
  let loadFired = 0;
  let errorFired = 0;
  const handle = tvTest.attachOrCreateIframeApiScript(env.doc, {
    onLoad: () => {
      loadFired += 1;
    },
    onError: () => {
      errorFired += 1;
    },
  });
  existingTag.emit('load');
  existingTag.emit('error');
  handle.cleanup();
  ok(
    'mevcut iframe_api etiketi varken ikinci etiket eklenmez ve cleanup etiketi silmez',
    handle.reused === true &&
      handle.scriptEl === existingTag &&
      env.head.children.length === 1 &&
      env.getCreatedCount() === 0 &&
      loadFired === 1 &&
      errorFired === 1 &&
      existingTag.parentNode === env.head &&
      existingTag._listeners.load.size === 0 &&
      existingTag._listeners.error.size === 0
  );
}
{
  const env = createMockScriptEnv();
  const handle = tvTest.attachOrCreateIframeApiScript(env.doc, {
    onLoad: () => {},
    onError: () => {},
  });
  const appendedCount = env.head.children.length;
  handle.cleanup();
  ok(
    'mevcut iframe_api etiketi yoksa tek geçici etiket eklenir ve cleanup ile kaldırılır',
    handle.reused === false &&
      appendedCount === 1 &&
      env.getCreatedCount() === 1 &&
      env.head.children.length === 0
  );
}

// --- 5e) Test C1 / C1s / C2 (Discord URL Mapping proxy) saf fonksiyonlar ---
function throwsError(fn) {
  try {
    fn();
    return false;
  } catch (err) {
    return err instanceof Error;
  }
}

ok(
  'videoId doğrulaması ve doğrudan/proxy embed URL üretimi sıkı çalışır (G-DÜŞÜK)',
  tvTest.isValidSmokeVideoId('M7lc1UVf-VE') === true &&
    tvTest.isValidSmokeVideoId('aB3_dE5-gH9') === true &&
    tvTest.isValidSmokeVideoId('') === false &&
    tvTest.isValidSmokeVideoId('   ') === false &&
    tvTest.isValidSmokeVideoId('abc1234567') === false &&
    tvTest.isValidSmokeVideoId('abc123456789') === false &&
    tvTest.isValidSmokeVideoId('M7lc1UVf!VE') === false &&
    tvTest.isValidSmokeVideoId('../evil/1234') === false &&
    tvTest.isValidSmokeVideoId('M7lc1UVf-VE?x=1') === false &&
    tvTest.isValidSmokeVideoId(null) === false &&
    tvTest.buildDirectEmbedUrl() === 'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?playsinline=1&enablejsapi=1' &&
    tvTest.buildProxyEmbedUrl() === '/.proxy/yt/embed/M7lc1UVf-VE?playsinline=1&autoplay=0&enablejsapi=0' &&
    tvTest.buildProxyEmbedUrl('aB3_dE5-gH9') === '/.proxy/yt/embed/aB3_dE5-gH9?playsinline=1&autoplay=0&enablejsapi=0' &&
    throwsError(() => tvTest.buildProxyEmbedUrl('   ')) &&
    throwsError(() => tvTest.buildProxyEmbedUrl('../evil')) &&
    throwsError(() => tvTest.buildDirectEmbedUrl('short')) &&
    throwsError(() => tvTest.buildDirectEmbedUrl('M7lc1UVf-VE&x=1')) &&
    tvTest.resolveProxyIframeApiUrl('https://123.discordsays.com') === 'https://123.discordsays.com/.proxy/ytw/iframe_api' &&
    tvTest.resolveProxyIframeApiUrl('') === '/.proxy/ytw/iframe_api' &&
    tvTest.PROXY_IFRAME_API_URL === '/.proxy/ytw/iframe_api' &&
    tvTest.PROXY_IFRAME_WINDOW_MS === 12000 &&
    tvTest.PROXY_CSP_VIOLATION_LIMIT === 15 &&
    tvTest.PROXY_SANDBOX_ATTR === 'allow-scripts allow-presentation' &&
    !tvTest.PROXY_SANDBOX_ATTR.includes('allow-same-origin') &&
    tvTest.SMOKE_STATUS.PARTIAL === 'KISMEN' &&
    tvTest.SMOKE_STATUS.NOT_RUN === 'DENENMEDİ (YT önceden vardı)'
);

{
  let invalidRejected = false;
  try {
    await tvTest.runTvSmokeTest({ videoId: '../bad-id' });
  } catch (err) {
    invalidRejected = err instanceof Error && err.message.includes('videoId');
  }
  ok('runTvSmokeTest geçersiz videoId ile testi çalıştırmaz, hata fırlatır', invalidRejected);
}

ok(
  'isRelevantProxyCspViolation YouTube alan adlarını ve /.proxy/yt|ytw|ytimg|gstatic|gv yollarını ayırır (D-DÜŞÜK-5)',
  tvTest.isRelevantProxyCspViolation({ directive: 'script-src-elem', blockedURI: 'https://www.youtube.com/s/player/a/www-widgetapi.js' }) &&
    tvTest.isRelevantProxyCspViolation({ directive: 'frame-src', blockedURI: 'https://123.discordsays.com/.proxy/yt/embed/M7lc1UVf-VE' }) &&
    tvTest.isRelevantProxyCspViolation({ directive: 'script-src-elem', blockedURI: 'https://123.discordsays.com/.proxy/ytw/iframe_api' }) &&
    tvTest.isRelevantProxyCspViolation({ directive: 'img-src', blockedURI: 'https://123.discordsays.com/.proxy/ytimg/vi/x/hq.jpg' }) &&
    tvTest.isRelevantProxyCspViolation({ directive: 'script-src', blockedURI: 'https://123.discordsays.com/.proxy/gstatic/a.js' }) &&
    tvTest.isRelevantProxyCspViolation({ directive: 'media-src', blockedURI: 'https://123.discordsays.com/.proxy/gv/videoplayback' }) &&
    tvTest.isRelevantProxyCspViolation({ directive: 'script-src', blockedURI: '/.proxy/ytw/iframe_api' }) &&
    !tvTest.isRelevantProxyCspViolation({ directive: 'connect-src', blockedURI: 'https://cdn.discordapp.com/avatars/1.png' }) &&
    !tvTest.isRelevantProxyCspViolation({ directive: 'connect-src', blockedURI: 'https://123.discordsays.com/.proxy/other/api' }) &&
    !tvTest.isRelevantProxyCspViolation({ directive: 'connect-src', blockedURI: 'https://123.discordsays.com/.proxy/ytx/foo' }) &&
    !tvTest.isRelevantProxyCspViolation({ directive: 'style-src', blockedURI: 'inline' }) &&
    !tvTest.isRelevantProxyCspViolation({ directive: 'img-src', blockedURI: '' })
);

ok(
  'extractViolationHost tüm URI biçimlerini doğru ayrıştırır',
  tvTest.extractViolationHost('https://www.youtube.com/s/player/abc/www-widgetapi.js') === 'www.youtube.com' &&
    tvTest.extractViolationHost('https://rr1---sn.googlevideo.com/videoplayback?id=1') === 'rr1---sn.googlevideo.com' &&
    tvTest.extractViolationHost('https://cdn.example.net:8443/app.js') === 'cdn.example.net:8443' &&
    tvTest.extractViolationHost('inline') === 'inline' &&
    tvTest.extractViolationHost('eval') === 'eval' &&
    tvTest.extractViolationHost('data:image/png;base64,AAA') === 'data' &&
    tvTest.extractViolationHost('blob:https://123.discordsays.com/uuid') === 'blob' &&
    tvTest.extractViolationHost('') === ''
);

{
  const rawViolations = [
    { directive: 'script-src-elem', blockedURI: 'https://www.youtube.com/s/player/a/base.js' },
    { directive: 'script-src-elem', blockedURI: 'https://www.youtube.com/s/player/b/widget.js' },
    { directive: 'img-src', blockedURI: 'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg' },
    { directive: 'style-src', blockedURI: 'inline' },
    { directive: 'connect-src', blockedURI: 'https://analytics.other-domain.example/ping' },
  ];
  const hostSummary = tvTest.formatHostViolationSummary(rawViolations);
  ok(
    'filtresiz host+direktif CSP özeti tüm kaynakları alır ve aynı host+direktifi tekilleştirir',
    hostSummary ===
      'script-src-elem (www.youtube.com); img-src (i.ytimg.com); style-src (inline); connect-src (analytics.other-domain.example)',
    hostSummary
  );

  const manyViolations = [];
  for (let i = 1; i <= 18; i++) {
    manyViolations.push({
      directive: 'connect-src',
      blockedURI: `https://h${i}.example.test/path`,
    });
  }
  const capped = tvTest.dedupeViolationsByHost(manyViolations);
  const cappedText = tvTest.formatHostViolationSummary(manyViolations);
  ok(
    'host+direktif CSP listesi en çok 15 tekil öğe ile sınırlandırılır',
    capped.items.length === 15 &&
      capped.totalUnique === 18 &&
      capped.truncated === 3 &&
      cappedText.endsWith('(+3 daha)') &&
      !cappedText.includes('h16.example.test'),
    `${capped.items.length}/${capped.totalUnique}`
  );
}

{
  // extractInnerDocSnapshot: null ve cross-origin hata durumu
  const nullSnap = tvTest.extractInnerDocSnapshot(null);
  const crossOriginDoc = {
    get title() {
      throw new Error('Blocked a frame with origin from accessing a cross-origin frame');
    },
  };
  const errSnap = tvTest.extractInnerDocSnapshot(crossOriginDoc);
  ok(
    'extractInnerDocSnapshot null veya cross-origin hatasında accessible:false döner',
    nullSnap.accessible === false && errSnap.accessible === false
  );

  // extractInnerDocSnapshot: görünür .ytp-error + video + 120 karakter kırpma
  const longErr = `Video oynatılamıyor: ${'A'.repeat(150)}`;
  const docWithYtpError = {
    title: '  YouTube   Embed  ',
    querySelector(sel) {
      if (sel === 'video') return { tagName: 'VIDEO' };
      if (sel === '.ytp-error') return { textContent: longErr, hidden: false, style: {} };
      return null;
    },
    body: { textContent: 'Gövde metni' },
  };
  const ytpSnap = tvTest.extractInnerDocSnapshot(docWithYtpError);
  ok(
    'extractInnerDocSnapshot video, başlık ve görünür .ytp-error metnini 120 karakterle okur',
    ytpSnap.accessible === true &&
      ytpSnap.hasVideo === true &&
      ytpSnap.docTitle === 'YouTube Embed' &&
      ytpSnap.hasYtpError === true &&
      ytpSnap.isProxy404 === false &&
      ytpSnap.errorText.length === 120 &&
      ytpSnap.errorText.startsWith('Video oynatılamıyor: AAA')
  );

  // extractInnerDocSnapshot: gizli .ytp-error atlanır, body içindeki script/style atlanarak görünür metin okunur ve 404 işaretlenir
  const docWithHiddenErrAndScript = {
    title: '404 Not Found',
    defaultView: {
      getComputedStyle(el) {
        return el.id === 'hidden-err' ? { display: 'none', visibility: 'visible' } : { display: 'block', visibility: 'visible' };
      },
    },
    querySelector(sel) {
      if (sel === 'video') return null;
      if (sel === '.ytp-error') return { id: 'hidden-err', textContent: 'Gizli hata' };
      return null;
    },
    body: {
      childNodes: [
        { nodeType: 1, tagName: 'SCRIPT', childNodes: [{ nodeType: 3, textContent: 'var ytcfg = {secret:1};' }] },
        { nodeType: 1, tagName: 'STYLE', childNodes: [{ nodeType: 3, textContent: 'body{color:red}' }] },
        { nodeType: 1, tagName: 'DIV', childNodes: [{ nodeType: 3, textContent: '404   Mapping   eksik' }] },
      ],
    },
  };
  const bodySnap = tvTest.extractInnerDocSnapshot(docWithHiddenErrAndScript);
  ok(
    'extractInnerDocSnapshot gizli .ytp-error ve script/style düğümlerini atlayıp body metnini ve 404 bayrağını okur',
    bodySnap.accessible === true &&
      bodySnap.hasVideo === false &&
      bodySnap.hasYtpError === false &&
      bodySnap.isProxy404 === true &&
      bodySnap.docTitle === '404 Not Found' &&
      bodySnap.errorText === '404 Mapping eksik',
    bodySnap.errorText
  );
}

// Test C1 sınıflandırması
ok(
  'Test C1: load + video + ihlalsiz -> GEÇTİ',
  tvTest.classifyProxyIframeOutcome({
    loadFired: true,
    innerDocAccessible: true,
    hasVideo: true,
    hasYtpError: false,
    parentViolations: [],
    innerViolations: [],
  }) === 'GEÇTİ'
);
ok(
  'Test C1: ilgisiz parent ihlali sonucu etkilemez -> GEÇTİ (D-DÜŞÜK-5)',
  tvTest.classifyProxyIframeOutcome({
    loadFired: true,
    innerDocAccessible: true,
    hasVideo: true,
    hasYtpError: false,
    parentViolations: [
      { directive: 'connect-src', blockedURI: 'https://cdn.discordapp.com/avatars/1.png' },
      { directive: 'style-src', blockedURI: 'inline' },
    ],
    innerViolations: [],
  }) === 'GEÇTİ'
);
ok(
  'Test C1: load + video + iç CSP ihlali -> KISMEN',
  tvTest.classifyProxyIframeOutcome({
    loadFired: true,
    innerDocAccessible: true,
    hasVideo: true,
    innerViolations: [{ directive: 'img-src', blockedURI: 'https://i.ytimg.com/a.jpg' }],
  }) === 'KISMEN'
);
ok(
  'Test C1: load + video yok + iç CSP ihlali -> KISMEN',
  tvTest.classifyProxyIframeOutcome({
    loadFired: true,
    innerDocAccessible: true,
    hasVideo: false,
    innerViolations: [{ directive: 'script-src-elem', blockedURI: 'https://www.youtube.com/s/player/x/base.js' }],
  }) === 'KISMEN'
);
ok(
  'Test C1: load + parent frame-src ihlali (sahte load, proxy yolu) -> ENGELLENDİ',
  tvTest.classifyProxyIframeOutcome({
    loadFired: true,
    innerDocAccessible: false,
    parentViolations: [{ directive: 'frame-src', blockedURI: 'https://123.discordsays.com/.proxy/yt/embed/x' }],
  }) === 'ENGELLENDİ'
);
ok(
  'Test C1: iç belgede 404/Not Found tespit edilirse -> ENGELLENDİ (D-DÜŞÜK-6)',
  tvTest.classifyProxyIframeOutcome({
    loadFired: true,
    innerDocAccessible: true,
    hasVideo: false,
    docTitle: '404 Not Found',
    errorText: '',
  }) === 'ENGELLENDİ' &&
    tvTest.classifyProxyIframeOutcome({
      loadFired: true,
      innerDocAccessible: true,
      hasVideo: false,
      docTitle: '',
      errorText: 'Not Found',
    }) === 'ENGELLENDİ' &&
    tvTest.classifyProxyIframeOutcome({
      loadFired: true,
      innerDocAccessible: true,
      hasVideo: true,
      docTitle: '404 Error Explained - YouTube',
      errorText: '',
    }) === 'GEÇTİ'
);
ok(
  'Test C1: load gelmedi + ihlal yok + zaman aşımı -> ZAMAN AŞIMI',
  tvTest.classifyProxyIframeOutcome({
    loadFired: false,
    timedOut: true,
    parentViolations: [],
    innerViolations: [],
  }) === 'ZAMAN AŞIMI'
);
ok(
  'Test C1: hata -> ENGELLENDİ',
  tvTest.classifyProxyIframeOutcome({ error: 'proxy iframe yükleme hatası' }) === 'ENGELLENDİ'
);

// Test C1s (sandbox, üretim adayı) sınıflandırması (G-ORTA-1)
ok(
  'Test C1s: load + ilgili parent ihlali yok -> GEÇTİ (ilgisiz ihlal sonucu etkilemez)',
  tvTest.classifyProxySandboxOutcome({
    loadFired: true,
    parentViolations: [{ directive: 'connect-src', blockedURI: 'https://cdn.discordapp.com/a.png' }],
  }) === 'GEÇTİ'
);
ok(
  'Test C1s: load + ilgili proxy frame-src ihlali -> ENGELLENDİ',
  tvTest.classifyProxySandboxOutcome({
    loadFired: true,
    parentViolations: [{ directive: 'frame-src', blockedURI: 'https://123.discordsays.com/.proxy/yt/embed/M7lc1UVf-VE' }],
  }) === 'ENGELLENDİ'
);
ok(
  'Test C1s: zaman aşımı + ilgili ihlal yok -> ZAMAN AŞIMI',
  tvTest.classifyProxySandboxOutcome({
    loadFired: false,
    timedOut: true,
    parentViolations: [],
  }) === 'ZAMAN AŞIMI'
);

// Test C2 sınıflandırması (D-ORTA-1, D-ORTA-2, D-DÜŞÜK-5)
ok(
  'Test C2: load + YT.Player (widgetapi) + ihlalsiz -> GEÇTİ',
  tvTest.classifyProxyScriptOutcome({
    scriptLoaded: true,
    hasYT: true,
    hasYTPlayer: true,
    hadYtBefore: false,
    violations: [],
  }) === 'GEÇTİ'
);
ok(
  'Test C2: load + yalnız stub YT (YT.Player yok) -> KISMEN (D-ORTA-2)',
  tvTest.classifyProxyScriptOutcome({
    scriptLoaded: true,
    hasYT: true,
    hasYTPlayer: false,
    hadYtBefore: false,
    violations: [],
  }) === 'KISMEN'
);
ok(
  'Test C2: hadYtBefore true iken GEÇTİ vermez -> DENENMEDİ (YT önceden vardı) (D-ORTA-1)',
  tvTest.classifyProxyScriptOutcome({
    scriptLoaded: true,
    hasYT: true,
    hasYTPlayer: true,
    hadYtBefore: true,
    violations: [],
  }) === 'DENENMEDİ (YT önceden vardı)'
);
ok(
  'Test C2: load + YT.Player + iç player CSP ihlali -> KISMEN',
  tvTest.classifyProxyScriptOutcome({
    scriptLoaded: true,
    hasYT: true,
    hasYTPlayer: true,
    violations: [{ directive: 'script-src-elem', blockedURI: 'https://www.youtube.com/s/player/abc/www-widgetapi.js' }],
  }) === 'KISMEN'
);
ok(
  'Test C2: load + YT.Player + ilgisiz CSP ihlali -> GEÇTİ (D-DÜŞÜK-5)',
  tvTest.classifyProxyScriptOutcome({
    scriptLoaded: true,
    hasYT: true,
    hasYTPlayer: true,
    violations: [{ directive: 'connect-src', blockedURI: 'https://cdn.discordapp.com/avatars/1.png' }],
  }) === 'GEÇTİ'
);
ok(
  'Test C2: load + YT yok -> KISMEN',
  tvTest.classifyProxyScriptOutcome({
    scriptLoaded: true,
    hasYT: false,
    hasYTPlayer: false,
    violations: [],
  }) === 'KISMEN'
);
ok(
  'Test C2: betik error (ör. 404) -> ENGELLENDİ',
  tvTest.classifyProxyScriptOutcome({
    scriptLoaded: false,
    scriptError: true,
    hasYT: false,
    hasYTPlayer: false,
    violations: [],
  }) === 'ENGELLENDİ'
);
ok(
  'Test C2: zaman aşımı + ihlalsiz -> ZAMAN AŞIMI',
  tvTest.classifyProxyScriptOutcome({
    scriptLoaded: false,
    timedOut: true,
    violations: [],
  }) === 'ZAMAN AŞIMI'
);

// Rapor biçimleme (Test A/B + C1/C1s/C2 + 404 notu + diğer ihlaller + iç ihlal notu)
{
  const fullReport = tvTest.formatSmokeReport({
    videoId: VALID_ID,
    origin: 'https://1234567890.discordsays.com',
    userAgent: sampleUa,
    testA: {
      status: 'ENGELLENDİ',
      durationMs: 30,
      violations: [{ directive: 'frame-src', blockedURI: 'https://www.youtube-nocookie.com' }],
    },
    testB: {
      status: 'ENGELLENDİ',
      durationMs: 28,
      violations: [{ directive: 'script-src-elem', blockedURI: 'https://www.youtube.com/iframe_api' }],
    },
    testC1: {
      status: 'KISMEN',
      durationMs: 12000,
      loadFired: true,
      loadDurationMs: 410,
      innerDocAccessible: true,
      hasVideo: false,
      docTitle: 'YouTube',
      errorText: 'An error occurred',
      hasYtpError: true,
      parentViolations: [
        { directive: 'connect-src', blockedURI: 'https://cdn.discordapp.com/avatars/1.png' },
      ],
      innerViolations: [
        { directive: 'script-src-elem', blockedURI: 'https://www.youtube.com/s/player/abc/base.js' },
        { directive: 'img-src', blockedURI: 'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg' },
      ],
    },
    testC1s: {
      durationMs: 850,
      loadFired: true,
      loadDurationMs: 320,
      sandboxed: true,
      parentViolations: [],
    },
    testC2: {
      durationMs: 1650,
      scriptLoaded: true,
      scriptError: false,
      hasYT: true,
      hasYTPlayer: false,
      hadYtBefore: false,
      violations: [
        { directive: 'script-src-elem', blockedURI: 'https://www.youtube.com/s/player/abc/www-widgetapi.js' },
        { directive: 'style-src', blockedURI: 'inline' },
      ],
    },
  });
  ok(
    'tam smoke raporu C1 (izolasyonsuz teşhis), C1s (sandbox, üretim adayı), C2, diğer ihlaller ve notları içerir',
    fullReport.includes('Test C1 (izolasyonsuz teşhis): KISMEN') &&
      fullReport.includes('load: evet (410 ms)') &&
      fullReport.includes('parent CSP: yok') &&
      fullReport.includes('iç CSP: script-src-elem (www.youtube.com); img-src (i.ytimg.com)') &&
      fullReport.includes('iç ihlaller yalnız load sonrası') &&
      fullReport.includes('video: yok') &&
      fullReport.includes('başlık: YouTube') &&
      fullReport.includes('hata(.ytp-error): An error occurred') &&
      fullReport.includes('diğer ihlaller (C1): connect-src (cdn.discordapp.com)') &&
      fullReport.includes('Test C1s (sandbox, üretim adayı): GEÇTİ') &&
      fullReport.includes('iç belge erişilemez (beklenen)') &&
      fullReport.includes('Test C2 (proxy betik): KISMEN') &&
      fullReport.includes('YT: var (yalnız stub)') &&
      fullReport.includes('widgetapi gelmedi') &&
      fullReport.includes('CSP: script-src-elem (www.youtube.com)') &&
      fullReport.includes('diğer ihlaller (C2): style-src (inline)') &&
      fullReport.includes('Mapping eksikse 404 görülebilir'),
    fullReport.replace(/\n/g, ' | ')
  );

  const c1404Line = tvTest.formatProxyIframeLine({
    loadFired: true,
    durationMs: 500,
    innerDocAccessible: true,
    hasVideo: false,
    docTitle: '404 Not Found',
    errorText: 'Not Found',
    parentViolations: [],
    innerViolations: [],
  });
  ok(
    'C1 404/Not Found raporda ENGELLENDİ ve mapping/proxy 404 yazar (D-DÜŞÜK-6)',
    c1404Line.includes('Test C1 (izolasyonsuz teşhis): ENGELLENDİ') &&
      c1404Line.includes('mapping/proxy 404'),
    c1404Line
  );

  const inaccessibleLine = tvTest.formatProxyIframeLine({
    loadFired: true,
    durationMs: 12000,
    innerDocAccessible: false,
    parentViolations: [],
    innerViolations: [],
  });
  ok(
    'C1 iç belge erişilemezse "iç belge erişilemedi" yazar',
    inaccessibleLine.includes('Test C1 (izolasyonsuz teşhis): KISMEN') &&
      inaccessibleLine.includes('iç belge erişilemedi'),
    inaccessibleLine
  );

  const stubC2Line = tvTest.formatProxyScriptLine({
    durationMs: 1550,
    scriptLoaded: true,
    hasYT: true,
    hasYTPlayer: false,
    hadYtBefore: false,
    violations: [],
  });
  ok(
    'C2 yalnız stub YT raporda KISMEN ve widgetapi gelmedi yazar (D-ORTA-2)',
    stubC2Line.includes('Test C2 (proxy betik): KISMEN') &&
      stubC2Line.includes('widgetapi gelmedi'),
    stubC2Line
  );

  const preYtC2Line = tvTest.formatProxyScriptLine({
    durationMs: 10,
    scriptLoaded: false,
    hasYT: true,
    hasYTPlayer: true,
    hadYtBefore: true,
    violations: [],
  });
  ok(
    'C2 hadYtBefore raporda DENENMEDİ (YT önceden vardı) yazar (D-ORTA-1)',
    preYtC2Line.includes('Test C2 (proxy betik): DENENMEDİ (YT önceden vardı)'),
    preYtC2Line
  );

  const noDomRes = await tvTest.runTvSmokeTest();
  ok(
    'DOM olmadan runTvSmokeTest C1/C1s/C2 dahil güvenli yedek rapor döner',
    noDomRes.testC1.status === 'ENGELLENDİ' &&
      noDomRes.testC1s.status === 'ENGELLENDİ' &&
      noDomRes.testC2.status === 'ENGELLENDİ' &&
      noDomRes.reportText.includes('Test C1 (izolasyonsuz teşhis): ENGELLENDİ') &&
      noDomRes.reportText.includes('Test C1s (sandbox, üretim adayı): ENGELLENDİ') &&
      noDomRes.reportText.includes('Test C2 (proxy betik): ENGELLENDİ') &&
      noDomRes.reportText.includes('Mapping eksikse 404 görülebilir')
  );

  // Statik güvenlik kontrolü: tv-test.js içinde innerHTML yok ve runTestC2 ana pencere global'lerine dokunmuyor
  const tvTestSrc = fs.readFileSync(path.join(ROOT, 'client/src/tv-test.js'), 'utf8');
  const tvTestCodeOnly = tvTestSrc.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const c2Start = tvTestSrc.indexOf('function runTestC2(');
  const c2End = tvTestSrc.indexOf('export async function runTvSmokeTest(');
  const c2Src = c2Start >= 0 && c2End > c2Start ? tvTestSrc.slice(c2Start, c2End) : '';
  ok(
    'tv-test.js innerHTML kullanmaz ve runTestC2 izole iframe içinde çalışıp ana pencere global lerine dokunmaz',
    !tvTestCodeOnly.includes('innerHTML') &&
      !tvTestCodeOnly.includes('/ 2') &&
      c2Src.includes("document.createElement('iframe')") &&
      c2Src.includes('iframeDoc.createElement(\'script\')') &&
      c2Src.includes('iframeDoc.addEventListener(\'securitypolicyviolation\'') &&
      c2Src.indexOf('iframeDoc.addEventListener(\'securitypolicyviolation\'') <
        c2Src.indexOf('targetParent.appendChild(scriptEl)') &&
      !c2Src.includes('window.YT') &&
      !c2Src.includes('window.onYTReady') &&
      !c2Src.includes('window.onYouTubeIframeAPIReady')
  );
}

// --- 6) hedef.js TV hedefi ve yönetici kapısı ---
const nearTvMe = { id: 'me', x: constants.TV_SPOT.x, z: -constants.WALL_INNER + 4.0 };
const farTvMe = { id: 'me', x: constants.TV_SPOT.x, z: -constants.WALL_INNER + 12.0 };
const tvRayOrigin = { x: constants.TV_SPOT.x, y: constants.TV_SPOT.y, z: -constants.WALL_INNER + 4.0 };
const tvRayDir = { x: 0, y: 0, z: -1 };

const nonAdminPick = hedef.pickCrosshairTarget({
  rayOrigin: tvRayOrigin,
  rayDir: tvRayDir,
  me: nearTvMe,
  tables: [],
  loungeSeats: [],
  tvTarget: null,
});
ok('admin değilken TV hedef alınmaz', nonAdminPick === null);

const adminPick = hedef.pickCrosshairTarget({
  rayOrigin: tvRayOrigin,
  rayDir: tvRayDir,
  me: nearTvMe,
  tables: [],
  loungeSeats: [],
  tvTarget: tv.TV_SCREEN_TARGET,
});
ok('admin menzil içinde TV hedef alır', adminPick !== null && adminPick.kind === 'tv' && adminPick.canTv === true);

const adminFarPick = hedef.pickCrosshairTarget({
  rayOrigin: { x: constants.TV_SPOT.x, y: constants.TV_SPOT.y, z: -constants.WALL_INNER + 12.0 },
  rayDir: tvRayDir,
  me: farTvMe,
  tables: [],
  loungeSeats: [],
  tvTarget: tv.TV_SCREEN_TARGET,
});
ok('admin menzil dışında TV hedef almaz', adminFarPick === null);

// --- 7) DOM olmadan denetleyici güvenliği ---
const stubTv = tv.createTvController();
ok(
  'DOM olmadan createTvController güvenli yedek döner',
  stubTv.isAdmin() === false &&
    stubTv.isOpen() === false &&
    stubTv.isOn() === false &&
    stubTv.hasError() === false &&
    stubTv.open() === false
);

// --- 8) main.js F9/Esc panel açılışında TV kapatma bağlantısı (DÜŞÜK-4) ---
{
  const mainSrc = fs.readFileSync(path.join(ROOT, 'client/src/main.js'), 'utf8');
  const f9Block = mainSrc.match(/if\s*\(e\.code === 'F9'[\s\S]*?return;\s*\}/);
  const f9ClosesTvFirst =
    Boolean(f9Block) &&
    f9Block[0].includes('tvController.close()') &&
    f9Block[0].indexOf('tvController.close()') < f9Block[0].indexOf('settingsPanel.toggleAdmin()');

  const settingsOnOpenBlock = mainSrc.match(/settingsPanel = createSettingsPanel\(\{[\s\S]*?onOpenChange\(open\)\s*\{[\s\S]*?syncCameraSuspension\(\);/);
  const settingsOpenClosesTv =
    Boolean(settingsOnOpenBlock) && settingsOnOpenBlock[0].includes('tvController.close()');

  const escOpenBlock = mainSrc.match(/if\s*\(settingsPanel\)\s*\{[\s\S]*?settingsPanel\.open\(\);[\s\S]*?\}/);
  const escOpenClosesTvFirst =
    Boolean(escOpenBlock) &&
    escOpenBlock[0].includes('tvController.close()') &&
    escOpenBlock[0].indexOf('tvController.close()') < escOpenBlock[0].indexOf('settingsPanel.open()');

  ok(
    'F9/Esc ile ayarlar veya admin paneli açılırken açıksa önce TV kapatılır',
    f9ClosesTvFirst && settingsOpenClosesTv && escOpenClosesTvFirst
  );
}

console.log(results.join('\n'));
const fails = results.filter((r) => r.startsWith('KALDI')).length;
console.log(`\n${results.length - fails}/${results.length} geçti`);
process.exit(fails ? 1 : 0);
