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
