// Takımlı mod takım puan paneli sürükleme/konum saf mantık birim testleri (DOM'suz, ağ bağlantısız).
// Kullanım: node tests-scorebook-drag.mjs [depo-kökü]
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const ROOT = path.resolve(process.argv[2] || '.');

const drag = await import(
  pathToFileURL(path.join(ROOT, 'client/src/scorebook-drag.js')).href
);

const results = [];
const ok = (name, cond, extra = '') =>
  results.push(`${cond ? 'GEÇTİ' : 'KALDI'}  ${name}${extra ? ` (${extra})` : ''}`);

const VP = { width: 1280, height: 720 };
const PANEL = { width: 360, height: 240 };
const M = drag.DEFAULT_EDGE_MARGIN;

// --- 1) clampPanelPosition ---
{
  const inside = drag.clampPanelPosition({ x: 200.4, y: 120.6 }, PANEL, VP);
  ok(
    'ekran içi konum yuvarlanarak korunur',
    inside && inside.x === 200 && inside.y === 121,
    JSON.stringify(inside)
  );

  const neg = drag.clampPanelPosition({ x: -150, y: -40 }, PANEL, VP);
  ok(
    'negatif koordinatlar kenar payına kırpılır',
    neg && neg.x === M && neg.y === M,
    JSON.stringify(neg)
  );

  const over = drag.clampPanelPosition({ x: 5000, y: 4000 }, PANEL, VP);
  const expMaxX = VP.width - PANEL.width - M;
  const expMaxY = VP.height - PANEL.height - M;
  ok(
    'sağ/alt taşma görünüm alanı içine kırpılır',
    over && over.x === expMaxX && over.y === expMaxY,
    JSON.stringify(over)
  );

  // Pencere küçülünce kayıtlı konum yeni ekran içine çekilir
  const resized = drag.clampPanelPosition({ x: 900, y: 460 }, PANEL, { width: 640, height: 480 });
  ok(
    'pencere küçülünce konum ekran içinde tutulur',
    resized && resized.x === 640 - PANEL.width - M && resized.y === 480 - PANEL.height - M,
    JSON.stringify(resized)
  );

  // Panel pencereden büyükse sol-üst kenar payında sabitlenir (negatife düşmez)
  const tiny = drag.clampPanelPosition({ x: 300, y: 300 }, { width: 500, height: 400 }, { width: 320, height: 240 });
  ok(
    'panel pencereden büyükse kenar payında sabitlenir',
    tiny && tiny.x === M && tiny.y === M,
    JSON.stringify(tiny)
  );

  // Geçersiz girdiler null döner
  ok(
    'geçersiz konum/görünüm girdileri reddedilir',
    drag.clampPanelPosition({ x: Number.NaN, y: 10 }, PANEL, VP) === null &&
      drag.clampPanelPosition({ x: 10, y: Number.POSITIVE_INFINITY }, PANEL, VP) === null &&
      drag.clampPanelPosition(null, PANEL, VP) === null &&
      drag.clampPanelPosition({ x: 10, y: 10 }, PANEL, { width: 0, height: 720 }) === null
  );
}

// --- 2) Sürümlü localStorage serileştirme / yükleme / sıfırlama ---
{
  ok(
    'sürümlü anahtar adı v1 içerir',
    typeof drag.TEAM_SCOREBOOK_POS_KEY === 'string' && drag.TEAM_SCOREBOOK_POS_KEY.endsWith('.v1')
  );

  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };

  ok('boş depodan okuma null döner', drag.loadTeamScorebookPosition(mockStorage) === null);

  const saved = drag.saveTeamScorebookPosition({ x: 144.7, y: 88.2 }, mockStorage);
  const raw = mockStorage.getItem(drag.TEAM_SCOREBOOK_POS_KEY);
  const loaded = drag.loadTeamScorebookPosition(mockStorage);
  ok(
    'kaydetme ve yükleme yuvarlanmış konumu korur',
    saved && loaded && loaded.x === 145 && loaded.y === 88 && raw.includes('"v":1'),
    raw
  );

  // Sürüm uyumsuz veya bozuk JSON reddedilir
  ok(
    'uyumsuz sürüm ve bozuk JSON reddedilir',
    drag.parseStoredPosition('{"v":2,"x":10,"y":20}') === null &&
      drag.parseStoredPosition('{"x":10,"y":20}') === null &&
      drag.parseStoredPosition('{"v":1,"x":"10","y":20}') === null &&
      drag.parseStoredPosition('{bozuk') === null &&
      drag.parseStoredPosition('') === null
  );

  const cleared = drag.clearTeamScorebookPosition(mockStorage);
  ok(
    'sıfırlama kayıtlı konumu siler',
    cleared && drag.loadTeamScorebookPosition(mockStorage) === null
  );

  // Hata fırlatan storage (gizli sekme / iframe) çökmez
  const brokenStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
    removeItem() {
      throw new Error('SecurityError');
    },
  };
  ok(
    'hata fırlatan storage güvenli biçimde yönetilir',
    drag.loadTeamScorebookPosition(brokenStorage) === null &&
      drag.saveTeamScorebookPosition({ x: 10, y: 10 }, brokenStorage) === false &&
      drag.clearTeamScorebookPosition(brokenStorage) === false
  );
}

// --- 3) Sürükleme konum hesabı ---
{
  const moved = drag.computeDragPosition(
    { x: 500, y: 100 },
    { x: 520, y: 110 },
    { x: 420, y: 210 },
    PANEL,
    VP
  );
  ok(
    'sürükleme farkı panel konumuna doğru uygulanır',
    moved && moved.x === 400 && moved.y === 200,
    JSON.stringify(moved)
  );

  const clampedDrag = drag.computeDragPosition(
    { x: 100, y: 100 },
    { x: 110, y: 110 },
    { x: -500, y: 2000 },
    PANEL,
    VP
  );
  ok(
    'ekran dışına sürükleme kenarlarda kırpılır',
    clampedDrag && clampedDrag.x === M && clampedDrag.y === VP.height - PANEL.height - M,
    JSON.stringify(clampedDrag)
  );
}

// --- 4) Klavye ok tuşlarıyla taşıma ---
{
  const start = { x: 200, y: 200 };
  const left = drag.stepPositionByKey(start, 'ArrowLeft', false, PANEL, VP);
  const right = drag.stepPositionByKey(start, 'ArrowRight', false, PANEL, VP);
  const up = drag.stepPositionByKey(start, 'ArrowUp', false, PANEL, VP);
  const down = drag.stepPositionByKey(start, 'ArrowDown', false, PANEL, VP);
  ok(
    'ok tuşları varsayılan adımda hareket ettirir',
    left.x === start.x - drag.KEYBOARD_STEP_PX &&
      left.y === start.y &&
      right.x === start.x + drag.KEYBOARD_STEP_PX &&
      up.y === start.y - drag.KEYBOARD_STEP_PX &&
      down.y === start.y + drag.KEYBOARD_STEP_PX
  );

  const fastRight = drag.stepPositionByKey(start, 'ArrowRight', true, PANEL, VP);
  ok(
    'Shift + ok tuşu hızlı adımda hareket ettirir',
    fastRight.x === start.x + drag.KEYBOARD_SHIFT_STEP_PX && fastRight.y === start.y
  );

  const edgeClamp = drag.stepPositionByKey({ x: M, y: M }, 'ArrowLeft', true, PANEL, VP);
  ok('klavye hareketi kenar dışına taşmaz', edgeClamp.x === M && edgeClamp.y === M);

  ok(
    'ok tuşu dışındaki tuşlar yoksayılır',
    drag.stepPositionByKey(start, 'KeyW', false, PANEL, VP) === null &&
      drag.stepPositionByKey(start, 'Enter', false, PANEL, VP) === null &&
      drag.stepPositionByKey(start, 'Escape', false, PANEL, VP) === null
  );
}

// --- 5) Bağlantı ve güvenlik duman denetimleri ---
{
  const dragSrc = fs.readFileSync(path.join(ROOT, 'client/src/scorebook-drag.js'), 'utf8');
  const okeyUiSrc = fs.readFileSync(path.join(ROOT, 'client/src/okey-ui.js'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(ROOT, 'client/src/settings.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(ROOT, 'client/src/main.js'), 'utf8');

  ok('scorebook-drag.js içinde innerHTML kullanılmaz', !dragSrc.includes('innerHTML'));
  ok(
    'scorebook-drag.js oyun kontrollerini bozmamak için stopPropagation çağırır',
    dragSrc.includes('e.stopPropagation()') && dragSrc.includes('setPointerCapture')
  );
  ok(
    'sürükleme yalnız başlıktan başlar, gövde kaydırılabilir kalır',
    dragSrc.includes("closest('.scorebook-head')") &&
      dragSrc.includes('!isHandleTarget(e.target)') &&
      !/#okey-scorebook\.scorebook-draggable\s*\{[^}]*touch-action/.test(
        fs.readFileSync(path.join(ROOT, 'client/index.html'), 'utf8')
      )
  );
  ok(
    'okey-ui.js yalnız takımlı modda sürüklemeyi açar ve sıfırlama yöntemi sunar',
    okeyUiSrc.includes('scorebookDrag.setEnabled(isTakimli)') &&
      okeyUiSrc.includes('resetTeamScorebookPosition')
  );
  ok(
    'ayarlar menüsü panel konumunu sıfırlama düğmesini main.js üzerinden bağlar',
    settingsSrc.includes('onResetTeamScorePos') &&
      settingsSrc.includes('Konumu Sıfırla') &&
      mainSrc.includes('resetTeamScorebookPosition()')
  );
}

console.log(results.join('\n'));
const fails = results.filter((r) => r.startsWith('KALDI')).length;
console.log(`\n${results.length - fails}/${results.length} geçti`);
process.exit(fails ? 1 : 0);
