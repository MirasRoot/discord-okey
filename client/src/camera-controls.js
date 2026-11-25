// Ayaktayken nişangâh + fare kilidi (Pointer Lock) ve Discord/iframe için Alt tuşuyla
// açılıp kapanan fare serbest kipi denetleyicisi.
// Güvenlik kuralı: DOM öğeleri yalnız createElement ile oluşturulur (innerHTML kullanılmaz).

const BASE_YAW_SENS = 0.0028;
const BASE_PITCH_SENS = 0.0024;
const DEFAULT_SENSITIVITY = 1.0;
const LOCK_SPIKE_LIMIT = 200;
const FREE_SPIKE_LIMIT = 180;
const POST_UNLOCK_COOLDOWN_MS = 1800;
const SILENT_FAIL_TIMEOUT_MS = 320;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function isEditableFocused() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function createCrosshairElement() {
  const root = document.createElement('div');
  root.id = 'camera-crosshair';
  root.setAttribute('aria-hidden', 'true');
  root.style.cssText =
    'position:fixed;left:50%;top:50%;width:18px;height:18px;' +
    'transform:translate(-50%,-50%);pointer-events:none;z-index:15;' +
    'display:none;opacity:0.45;transition:opacity 0.12s ease;';

  const barBase =
    'position:absolute;background:rgba(255,248,236,0.92);' +
    'box-shadow:0 0 2px rgba(0,0,0,0.85);border-radius:1px;';

  const top = document.createElement('span');
  top.style.cssText = `${barBase}left:8px;top:1px;width:2px;height:5px;`;
  const bottom = document.createElement('span');
  bottom.style.cssText = `${barBase}left:8px;bottom:1px;width:2px;height:5px;`;
  const left = document.createElement('span');
  left.style.cssText = `${barBase}top:8px;left:1px;width:5px;height:2px;`;
  const right = document.createElement('span');
  right.style.cssText = `${barBase}top:8px;right:1px;width:5px;height:2px;`;
  const dot = document.createElement('span');
  dot.style.cssText =
    'position:absolute;left:8px;top:8px;width:2px;height:2px;border-radius:50%;' +
    'background:rgba(255,248,236,0.95);box-shadow:0 0 2px rgba(0,0,0,0.9);';

  root.appendChild(top);
  root.appendChild(bottom);
  root.appendChild(left);
  root.appendChild(right);
  root.appendChild(dot);
  document.body.appendChild(root);
  return root;
}

export function createCameraControls({
  domElement,
  inDiscord = false,
  getSensitivity = null,
  onLook,
  onParallax = null,
}) {
  const crosshair = createCrosshairElement();
  const supportsPointerLock = typeof domElement.requestPointerLock === 'function';

  let standing = false;
  let suspended = false;
  let freeLookBeforeSuspend = false;
  let consumedEscapeEvent = null;
  let isPointerLocked = document.pointerLockElement === domElement;
  let everLocked = isPointerLocked;
  let pointerLockFailed = !supportsPointerLock;
  let freeLookActive = false;
  let userPausedFreeLook = false;
  let lastUnlockAt = 0;
  let skipNextLockMove = false;

  let lastFreeX = null;
  let lastFreeY = null;
  let altTapPending = false;
  let fallbackTimer = null;

  function readSensitivity() {
    if (typeof getSensitivity === 'function') {
      const v = Number(getSensitivity());
      if (Number.isFinite(v) && v > 0) return clamp(v, 0.1, 5.0);
    }
    return DEFAULT_SENSITIVITY;
  }

  function clearFallbackTimer() {
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  }

  function updateCrosshair() {
    if (!standing || suspended) {
      crosshair.style.display = 'none';
      return;
    }
    crosshair.style.display = 'block';
    crosshair.style.opacity = isPointerLocked || freeLookActive ? '0.9' : '0.45';
  }

  function exitPointerLockSafe() {
    if (document.pointerLockElement === domElement && typeof document.exitPointerLock === 'function') {
      try {
        document.exitPointerLock();
      } catch {
        // Kilit zaten bırakılmış olabilir
      }
    }
  }

  function activateFallbackLook() {
    pointerLockFailed = true;
    if (!standing || suspended) return;
    freeLookActive = true;
    userPausedFreeLook = false;
    lastFreeX = null;
    lastFreeY = null;
    updateCrosshair();
  }

  function onPointerLockRequestError() {
    clearFallbackTimer();
    // Chrome, ESC ile kilit bırakıldıktan hemen sonra (~1.2 sn) yeniden kilidi geçici reddeder
    if (everLocked && performance.now() - lastUnlockAt < POST_UNLOCK_COOLDOWN_MS) {
      return;
    }
    activateFallbackLook();
  }

  function onPointerLockChange() {
    clearFallbackTimer();
    const nowLocked = document.pointerLockElement === domElement;
    if (nowLocked && (!standing || suspended)) {
      // Kilit gecikmeli geldiyse ama oyuncu artık ayakta değilse veya menü açıksa hemen bırak
      exitPointerLockSafe();
      isPointerLocked = false;
      updateCrosshair();
      return;
    }
    if (isPointerLocked && !nowLocked) {
      lastUnlockAt = performance.now();
    }
    isPointerLocked = nowLocked;
    if (nowLocked) {
      everLocked = true;
      pointerLockFailed = false;
      freeLookActive = false;
      skipNextLockMove = true;
      lastFreeX = null;
      lastFreeY = null;
    }
    updateCrosshair();
  }

  function onPointerLockError() {
    onPointerLockRequestError();
  }

  function onCanvasMouseDown(e) {
    if (e.button !== 0 || !standing || suspended) return;
    if (isPointerLocked) return;

    if (pointerLockFailed) {
      freeLookActive = true;
      userPausedFreeLook = false;
      lastFreeX = e.clientX;
      lastFreeY = e.clientY;
      updateCrosshair();
      return;
    }

    clearFallbackTimer();
    try {
      const res = domElement.requestPointerLock();
      if (res && typeof res.then === 'function') {
        res.then(
          () => clearFallbackTimer(),
          () => onPointerLockRequestError()
        );
      }
      // Bazı sandbox iframe'ler hata fırlatmadan kilidi sessizce reddeder
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        if (standing && !suspended && !isPointerLocked && document.hasFocus()) {
          onPointerLockRequestError();
        }
      }, SILENT_FAIL_TIMEOUT_MS);
    } catch {
      onPointerLockRequestError();
    }
  }

  function onMouseMove(e) {
    if (suspended) return;

    if (!standing) {
      if (onParallax) {
        const w = window.innerWidth || 1;
        const h = window.innerHeight || 1;
        onParallax(clamp((e.clientX / w) * 2 - 1, -1, 1), clamp(-((e.clientY / h) * 2 - 1), -1, 1));
      }
      return;
    }

    if (isPointerLocked) {
      const rawDx = e.movementX || 0;
      const rawDy = e.movementY || 0;
      if (skipNextLockMove) {
        skipNextLockMove = false;
        if (Math.abs(rawDx) > 250 || Math.abs(rawDy) > 250) return;
      }
      if (rawDx === 0 && rawDy === 0) return;
      const dx = clamp(rawDx, -LOCK_SPIKE_LIMIT, LOCK_SPIKE_LIMIT);
      const dy = clamp(rawDy, -LOCK_SPIKE_LIMIT, LOCK_SPIKE_LIMIT);
      const sens = readSensitivity();
      onLook(dx * BASE_YAW_SENS * sens, dy * BASE_PITCH_SENS * sens);
      return;
    }

    if (freeLookActive) {
      if (lastFreeX === null || lastFreeY === null) {
        lastFreeX = e.clientX;
        lastFreeY = e.clientY;
        return;
      }
      const rawDx = e.clientX - lastFreeX;
      const rawDy = e.clientY - lastFreeY;
      lastFreeX = e.clientX;
      lastFreeY = e.clientY;
      if (rawDx === 0 && rawDy === 0) return;
      const dx = clamp(rawDx, -FREE_SPIKE_LIMIT, FREE_SPIKE_LIMIT);
      const dy = clamp(rawDy, -FREE_SPIKE_LIMIT, FREE_SPIKE_LIMIT);
      const sens = readSensitivity();
      onLook(dx * BASE_YAW_SENS * sens, dy * BASE_PITCH_SENS * sens);
    }
  }

  function onKeyDown(e) {
    consumedEscapeEvent = null;
    if (!standing || suspended || isEditableFocused()) return;

    const isAltKey = e.code === 'AltLeft' || (e.code === 'AltRight' && !e.ctrlKey);
    if (isAltKey) {
      if (!e.metaKey && !e.shiftKey && !isPointerLocked) {
        e.preventDefault();
        if (!e.repeat) altTapPending = true;
      }
      return;
    }

    // Alt+Tab / Alt+diğer tuş bileşimleri kilidi yanlışlıkla açıp kapatmasın
    altTapPending = false;

    if (e.code === 'Escape' && !e.repeat && !isPointerLocked && freeLookActive) {
      freeLookActive = false;
      userPausedFreeLook = true;
      lastFreeX = null;
      lastFreeY = null;
      consumedEscapeEvent = e;
      updateCrosshair();
    }
  }

  function onKeyUp(e) {
    if ((e.code === 'AltLeft' || e.code === 'AltRight') && altTapPending) {
      altTapPending = false;
      if (standing && !suspended && !isPointerLocked) {
        e.preventDefault();
        freeLookActive = !freeLookActive;
        userPausedFreeLook = !freeLookActive;
        lastFreeX = null;
        lastFreeY = null;
        updateCrosshair();
      }
    }
  }

  function onBlurOrLeave() {
    clearFallbackTimer();
    altTapPending = false;
    consumedEscapeEvent = null;
    lastFreeX = null;
    lastFreeY = null;
  }

  function onVisibilityChange() {
    if (document.visibilityState !== 'visible') {
      onBlurOrLeave();
    }
  }

  function setStanding(next) {
    const nextStanding = Boolean(next);
    if (nextStanding === standing) return;
    standing = nextStanding;
    clearFallbackTimer();
    altTapPending = false;
    lastFreeX = null;
    lastFreeY = null;

    if (!standing) {
      freeLookActive = false;
      freeLookBeforeSuspend = false;
      exitPointerLockSafe();
    } else if ((pointerLockFailed || (inDiscord && !everLocked)) && !userPausedFreeLook) {
      if (suspended) {
        freeLookBeforeSuspend = true;
      } else {
        freeLookActive = true;
      }
    }
    updateCrosshair();
  }

  function setSuspended(next) {
    const nextSuspended = Boolean(next);
    if (nextSuspended === suspended) return;
    suspended = nextSuspended;
    clearFallbackTimer();
    altTapPending = false;
    lastFreeX = null;
    lastFreeY = null;

    if (suspended) {
      freeLookBeforeSuspend = freeLookActive;
      freeLookActive = false;
      exitPointerLockSafe();
    } else {
      if (standing && freeLookBeforeSuspend && !userPausedFreeLook && !isPointerLocked) {
        freeLookActive = true;
      }
      freeLookBeforeSuspend = false;
    }
    updateCrosshair();
  }

  function consumeEscape(e) {
    if (consumedEscapeEvent !== null && (e === undefined || consumedEscapeEvent === e)) {
      consumedEscapeEvent = null;
      return true;
    }
    return false;
  }

  function getStandingHint() {
    if (isPointerLocked) {
      return 'WASD: Yürü · Shift: Koş · ESC: Fareyi bırak';
    }
    if (freeLookActive) {
      return 'WASD: Yürü · Shift: Koş · Alt: Fareyi serbest bırak';
    }
    if (pointerLockFailed || inDiscord) {
      return 'WASD: Yürü · Shift: Koş · Alt / Tıkla: Kamera';
    }
    return 'WASD: Yürü · Shift: Koş · Tıkla: Kamerayı kilitle';
  }

  domElement.addEventListener('mousedown', onCanvasMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlurOrLeave);
  document.addEventListener('mouseleave', onBlurOrLeave);
  document.addEventListener('visibilitychange', onVisibilityChange);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  document.addEventListener('pointerlockerror', onPointerLockError);

  function dispose() {
    clearFallbackTimer();
    exitPointerLockSafe();
    domElement.removeEventListener('mousedown', onCanvasMouseDown);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlurOrLeave);
    document.removeEventListener('mouseleave', onBlurOrLeave);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    document.removeEventListener('pointerlockerror', onPointerLockError);
    crosshair.remove();
  }

  return {
    setStanding,
    setSuspended,
    consumeEscape,
    getStandingHint,
    isLocked: () => isPointerLocked,
    isFreeLook: () => freeLookActive,
    isSuspended: () => suspended,
    isPointerLockFailed: () => pointerLockFailed,
    dispose,
  };
}
