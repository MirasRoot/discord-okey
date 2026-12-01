// TV modülü ve smoke test saf mantık birim testleri (DOM'suz, ağ bağlantısız).
// Kullanım: node tests-tv.mjs [depo-kökü]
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
ok('admin değilken TV ekran metni null', tv.getTvScreenText({ isAdmin: false, isOn: false }) === null && tv.getTvScreenText({ isAdmin: false, isOn: true }) === null);
ok('admin + TV kapalı -> TV', tv.getTvScreenText({ isAdmin: true, isOn: false }) === 'TV');
ok('admin + TV açık -> izleme yazısı', tv.getTvScreenText({ isAdmin: true, isOn: true }) === 'TV AÇIK — izlemek için tıkla/E');
ok('TV kanepesi kontrolü', tv.isPlayerOnTvSofa({ salon: 3 }) && tv.isPlayerOnTvSofa({ salon: 6 }) && !tv.isPlayerOnTvSofa({ salon: 2 }) && !tv.isPlayerOnTvSofa({ salon: null }));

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
    report.includes('Origin: https://1234567890.discordsays.com') &&
    report.includes('UA: Windows') &&
    report.includes('A/B engelliyse sonraki adım Developer Portal URL Mapping denemesi'),
  report.replace(/\n/g, ' | ')
);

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
  stubTv.isAdmin() === false && stubTv.isOpen() === false && stubTv.isOn() === false && stubTv.open() === false
);

console.log(results.join('\n'));
const fails = results.filter((r) => r.startsWith('KALDI')).length;
console.log(`\n${results.length - fails}/${results.length} geçti`);
process.exit(fails ? 1 : 0);
