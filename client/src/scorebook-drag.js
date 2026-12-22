// Takımlı modda takım puan paneli (#okey-scorebook) sürükleme, klavye erişimi ve konum saklama.
// Saf mantık fonksiyonları DOM'dan bağımsızdır; Node birim testlerinde doğrudan içe aktarılabilir.

export const TEAM_SCOREBOOK_POS_KEY = 'kahvehane.takimPuanKonum.v1';
export const TEAM_SCOREBOOK_POS_VERSION = 1;
export const DEFAULT_EDGE_MARGIN = 8;
export const KEYBOARD_STEP_PX = 16;
export const KEYBOARD_SHIFT_STEP_PX = 48;

function isFiniteNonNeg(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

/**
 * Panel koordinatlarını (sol-üst köşe) görünüm alanı içinde tutacak şekilde kırpar.
 * Geçersiz girdi durumunda null döner.
 */
export function clampPanelPosition(pos, panelRect, viewport, margin = DEFAULT_EDGE_MARGIN) {
  if (
    !pos ||
    typeof pos.x !== 'number' ||
    typeof pos.y !== 'number' ||
    !Number.isFinite(pos.x) ||
    !Number.isFinite(pos.y)
  ) {
    return null;
  }
  if (!panelRect || !isFiniteNonNeg(panelRect.width) || !isFiniteNonNeg(panelRect.height)) {
    return null;
  }
  if (
    !viewport ||
    typeof viewport.width !== 'number' ||
    typeof viewport.height !== 'number' ||
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return null;
  }
  const safeMargin = isFiniteNonNeg(margin) ? margin : DEFAULT_EDGE_MARGIN;
  const maxX = Math.max(safeMargin, viewport.width - panelRect.width - safeMargin);
  const maxY = Math.max(safeMargin, viewport.height - panelRect.height - safeMargin);
  const minX = Math.min(safeMargin, maxX);
  const minY = Math.min(safeMargin, maxY);
  const x = Math.round(Math.min(maxX, Math.max(minX, pos.x)));
  const y = Math.round(Math.min(maxY, Math.max(minY, pos.y)));
  return { x, y };
}

/**
 * Sürümlü JSON metnini ayrıştırır; sürüm/biçim uyuşmazsa null döner.
 */
export function parseStoredPosition(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.v !== TEAM_SCOREBOOK_POS_VERSION) return null;
    if (typeof parsed.x !== 'number' || typeof parsed.y !== 'number') return null;
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null;
    return { x: Math.round(parsed.x), y: Math.round(parsed.y) };
  } catch {
    return null;
  }
}

export function serializeStoredPosition(pos) {
  if (
    !pos ||
    typeof pos.x !== 'number' ||
    typeof pos.y !== 'number' ||
    !Number.isFinite(pos.x) ||
    !Number.isFinite(pos.y)
  ) {
    return null;
  }
  return JSON.stringify({
    v: TEAM_SCOREBOOK_POS_VERSION,
    x: Math.round(pos.x),
    y: Math.round(pos.y),
  });
}

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadTeamScorebookPosition(storage, key = TEAM_SCOREBOOK_POS_KEY) {
  const store = resolveStorage(storage);
  if (!store || typeof store.getItem !== 'function') return null;
  try {
    return parseStoredPosition(store.getItem(key));
  } catch {
    return null;
  }
}

export function saveTeamScorebookPosition(pos, storage, key = TEAM_SCOREBOOK_POS_KEY) {
  const raw = serializeStoredPosition(pos);
  if (!raw) return false;
  const store = resolveStorage(storage);
  if (!store || typeof store.setItem !== 'function') return false;
  try {
    store.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

export function clearTeamScorebookPosition(storage, key = TEAM_SCOREBOOK_POS_KEY) {
  const store = resolveStorage(storage);
  if (!store || typeof store.removeItem !== 'function') return false;
  try {
    store.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sürükleme sırasında yeni panel konumunu hesaplar ve görünüm alanı içine kırpar.
 */
export function computeDragPosition(
  startPanelPos,
  startPointerPos,
  currentPointerPos,
  panelRect,
  viewport,
  margin = DEFAULT_EDGE_MARGIN
) {
  if (!startPanelPos || !startPointerPos || !currentPointerPos) return null;
  const dx = currentPointerPos.x - startPointerPos.x;
  const dy = currentPointerPos.y - startPointerPos.y;
  return clampPanelPosition(
    { x: startPanelPos.x + dx, y: startPanelPos.y + dy },
    panelRect,
    viewport,
    margin
  );
}

/**
 * Odaklanmış panelde ok tuşlarıyla bir adım konum hesaplar.
 * Ok tuşu dışındaki tuşlar için null döner.
 */
export function stepPositionByKey(
  pos,
  key,
  shiftKey,
  panelRect,
  viewport,
  margin = DEFAULT_EDGE_MARGIN
) {
  if (!pos) return null;
  const step = shiftKey ? KEYBOARD_SHIFT_STEP_PX : KEYBOARD_STEP_PX;
  let dx = 0;
  let dy = 0;
  if (key === 'ArrowLeft') dx = -step;
  else if (key === 'ArrowRight') dx = step;
  else if (key === 'ArrowUp') dy = -step;
  else if (key === 'ArrowDown') dy = step;
  else return null;
  return clampPanelPosition({ x: pos.x + dx, y: pos.y + dy }, panelRect, viewport, margin);
}

/**
 * DOM üzerindeki #okey-scorebook öğesine takımlı mod sürükleme + klavye taşıma bağlar.
 * Panel içeriği replaceChildren() ile yeniden çizilse bile dinleyiciler korunur.
 */
export function attachTeamScorebookDrag(el, { storage, getViewport } = {}) {
  if (!el || typeof window === 'undefined') {
    return {
      setEnabled() {},
      syncBounds() {},
      resetPosition() {
        return clearTeamScorebookPosition(storage);
      },
      isDragging: () => false,
      destroy() {},
    };
  }

  let enabled = false;
  let savedPos = loadTeamScorebookPosition(storage);
  let dragState = null;

  const readViewport = () =>
    typeof getViewport === 'function'
      ? getViewport()
      : { width: window.innerWidth, height: window.innerHeight };

  const readPanelSize = () => {
    const rect = el.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  };

  function clearInlinePosition() {
    el.style.left = '';
    el.style.top = '';
    el.style.right = '';
    el.style.bottom = '';
  }

  function applyPosition(pos) {
    if (!pos) {
      clearInlinePosition();
      return;
    }
    el.style.left = `${pos.x}px`;
    el.style.top = `${pos.y}px`;
    el.style.right = 'auto';
    el.style.bottom = 'auto';
  }

  function syncBounds() {
    if (!enabled || !savedPos) return;
    if (el.classList.contains('hidden')) return;
    const clamped = clampPanelPosition(savedPos, readPanelSize(), readViewport());
    if (!clamped) return;
    applyPosition(clamped);
  }

  function cancelDrag() {
    if (!dragState) return;
    if (typeof el.releasePointerCapture === 'function') {
      try {
        if (typeof el.hasPointerCapture !== 'function' || el.hasPointerCapture(dragState.pointerId)) {
          el.releasePointerCapture(dragState.pointerId);
        }
      } catch {
        // yoksay
      }
    }
    dragState = null;
    el.classList.remove('scorebook-dragging');
  }

  function resetPosition() {
    cancelDrag();
    savedPos = null;
    clearTeamScorebookPosition(storage);
    clearInlinePosition();
    return true;
  }

  function setEnabled(nextEnabled) {
    const next = Boolean(nextEnabled);
    if (!next) {
      enabled = false;
      cancelDrag();
      el.classList.remove('scorebook-draggable');
      el.removeAttribute('tabindex');
      el.removeAttribute('aria-roledescription');
      el.removeAttribute('aria-label');
      clearInlinePosition();
      return;
    }
    enabled = true;
    el.classList.add('scorebook-draggable');
    el.tabIndex = 0;
    el.setAttribute('aria-roledescription', 'Taşınabilir panel');
    el.setAttribute(
      'aria-label',
      'Takım puan paneli. Fare veya dokunmayla sürükleyebilir, ok tuşlarıyla taşıyabilir, çift tıklayarak konumu sıfırlayabilirsiniz.'
    );
    if (savedPos) {
      syncBounds();
    } else {
      clearInlinePosition();
    }
  }

  function isInteractiveTarget(target) {
    return Boolean(target && typeof target.closest === 'function' && target.closest('button, a, input, select, textarea'));
  }

  // Sürükleme yalnız başlıktan başlar; gövde (.scorebook-body) kaydırılabilir kalır.
  function isHandleTarget(target) {
    return Boolean(target && typeof target.closest === 'function' && target.closest('.scorebook-head'));
  }

  function onPointerDown(e) {
    if (!enabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (isInteractiveTarget(e.target) || !isHandleTarget(e.target)) return;

    e.stopPropagation();
    e.preventDefault();

    const rect = el.getBoundingClientRect();
    dragState = {
      pointerId: e.pointerId,
      startPointer: { x: e.clientX, y: e.clientY },
      startPanel: { x: rect.left, y: rect.top },
      panelSize: { width: rect.width, height: rect.height },
      moved: false,
    };
    el.classList.add('scorebook-dragging');
    if (typeof el.setPointerCapture === 'function') {
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // yoksay
      }
    }
  }

  function onPointerMove(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    e.stopPropagation();
    e.preventDefault();

    const next = computeDragPosition(
      dragState.startPanel,
      dragState.startPointer,
      { x: e.clientX, y: e.clientY },
      dragState.panelSize,
      readViewport()
    );
    if (!next) return;
    if (
      Math.abs(e.clientX - dragState.startPointer.x) >= 2 ||
      Math.abs(e.clientY - dragState.startPointer.y) >= 2
    ) {
      dragState.moved = true;
    }
    savedPos = next;
    applyPosition(next);
  }

  function onPointerUp(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    e.stopPropagation();
    const shouldSave = dragState.moved && savedPos !== null;
    const finalPos = savedPos;
    cancelDrag();
    if (shouldSave && finalPos) {
      saveTeamScorebookPosition(finalPos, storage);
    }
  }

  function onMouseDown(e) {
    if (!enabled) return;
    e.stopPropagation();
  }

  function onDblClick(e) {
    if (!enabled) return;
    if (isInteractiveTarget(e.target) || !isHandleTarget(e.target)) return;
    e.stopPropagation();
    resetPosition();
  }

  function onKeyDown(e) {
    if (!enabled) return;
    if (e.target !== el) return;
    const rect = el.getBoundingClientRect();
    const current = savedPos || { x: rect.left, y: rect.top };
    const next = stepPositionByKey(
      current,
      e.key,
      e.shiftKey,
      { width: rect.width, height: rect.height },
      readViewport()
    );
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    savedPos = next;
    applyPosition(next);
    saveTeamScorebookPosition(next, storage);
  }

  el.addEventListener('pointerdown', onPointerDown);
  el.addEventListener('pointermove', onPointerMove);
  el.addEventListener('pointerup', onPointerUp);
  el.addEventListener('pointercancel', onPointerUp);
  el.addEventListener('mousedown', onMouseDown);
  el.addEventListener('dblclick', onDblClick);
  el.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', syncBounds);

  return {
    setEnabled,
    syncBounds,
    resetPosition,
    isDragging: () => dragState !== null,
    destroy() {
      cancelDrag();
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerUp);
      el.removeEventListener('mousedown', onMouseDown);
      el.removeEventListener('dblclick', onDblClick);
      el.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', syncBounds);
    },
  };
}
