// Oyundan bağımsız genel ikram modülü (okey, poker, blackjack, bilardo vb. için ortak).
// Güvenlik kuralı: Hiçbir yerde innerHTML kullanılmaz; metinler textContent ile, SVG createElementNS ile kurulur.

import * as THREE from 'three';
import { INTERACT } from './constants.js';
import { CAY_IKRAM } from './tea.js';

const STYLE_ID = 'ikram-module-styles';
const DRAG_THRESHOLD_PX = 6;
const CROSSHAIR_INTERVAL_MS = 80;

// Kayıtlı ikram türleri (bugün yalnız "cay"; ileride yeni türler registerIkramTuru ile eklenir)
export const IKRAM_TURLERI = [CAY_IKRAM];

export function registerIkramTuru(def) {
  if (!def || typeof def.id !== 'string' || !def.id) return false;
  if (IKRAM_TURLERI.some((t) => t.id === def.id)) return false;
  IKRAM_TURLERI.push(def);
  return true;
}

export function getIkramTuru(id) {
  return IKRAM_TURLERI.find((t) => t.id === id) || null;
}

// Saf menzil ve hedef kontrolü: aynı masadaysa menzil yok, değilse TEA_RANGE
export function canIkramTarget(
  me,
  target,
  { range = INTERACT.TEA_RANGE, isSameTable = null } = {}
) {
  if (!me || !target || target.id === me.id || target.away) return false;
  if (typeof isSameTable === 'function' && isSameTable(me, target)) {
    return true;
  }
  const dist = Math.hypot((target.x ?? 0) - (me.x ?? 0), (target.z ?? 0) - (me.z ?? 0));
  return dist <= range;
}

function ensureIkramStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .ikram-menu {
      position: fixed;
      z-index: 35;
      min-width: 178px;
      max-width: 248px;
      padding: 6px;
      border-radius: 12px;
      background: rgba(36, 22, 15, 0.95);
      border: 1px solid rgba(255, 205, 148, 0.45);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
      backdrop-filter: blur(6px);
      color: #fff6ea;
      display: flex;
      flex-direction: column;
      gap: 4px;
      pointer-events: auto;
    }
    .ikram-menu.hidden {
      display: none;
    }
    .ikram-menu-header {
      padding: 4px 8px 6px;
      border-bottom: 1px solid rgba(255, 210, 160, 0.2);
      font-size: 0.8rem;
      font-weight: 700;
      color: #ffe2b3;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ikram-menu-btn {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      padding: 7px 9px;
      border: 1px solid rgba(255, 205, 148, 0.22);
      border-radius: 8px;
      background: rgba(68, 41, 24, 0.72);
      color: #fff6ea;
      font-family: inherit;
      font-size: 0.86rem;
      font-weight: 600;
      text-align: left;
      cursor: pointer;
      transition: background 0.12s ease, border-color 0.12s ease, transform 0.08s ease;
    }
    .ikram-menu-btn:hover:not(:disabled) {
      background: rgba(164, 82, 34, 0.78);
      border-color: rgba(255, 218, 150, 0.62);
    }
    .ikram-menu-btn:active:not(:disabled) {
      transform: scale(0.98);
    }
    .ikram-menu-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .ikram-menu-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .ikram-menu-label {
      flex: 1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ikram-menu-badge {
      font-size: 0.72rem;
      font-weight: 600;
      color: #e6bfa0;
      white-space: nowrap;
    }
    .ikram-crosshair {
      position: fixed;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      z-index: 12;
      pointer-events: none;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .ikram-crosshair.hidden {
      display: none;
    }
    .ikram-crosshair-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: rgba(255, 242, 220, 0.55);
      box-shadow: 0 0 0 1.5px rgba(24, 14, 10, 0.6);
      transition: transform 0.12s ease, background 0.12s ease, box-shadow 0.12s ease;
    }
    .ikram-crosshair.targeted .ikram-crosshair-dot {
      transform: scale(1.6);
      background: rgba(255, 224, 102, 0.92);
      box-shadow: 0 0 0 2px rgba(24, 14, 10, 0.75), 0 0 10px rgba(255, 214, 92, 0.65);
    }
    .ikram-crosshair-tag {
      position: absolute;
      top: 14px;
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(28, 17, 11, 0.84);
      border: 1px solid rgba(255, 224, 102, 0.52);
      color: #fff3d6;
      font-size: 0.74rem;
      font-weight: 600;
      white-space: nowrap;
      opacity: 0;
      transition: opacity 0.12s ease;
    }
    .ikram-crosshair.targeted .ikram-crosshair-tag {
      opacity: 1;
    }
    [data-ikram-player-id] {
      cursor: pointer;
    }
  `;
  document.head.appendChild(style);
}

function isVisibleInHierarchy(obj) {
  let cur = obj;
  while (cur) {
    if (cur.visible === false) return false;
    cur = cur.parent;
  }
  return true;
}

export function createIkram({
  camera,
  domElement,
  getMe,
  getPlayers,
  getPlayerById,
  isJoined,
  isSameTable,
  isStanding,
  isBlockedByGame,
  getExtraPickTargets,
  resolveDomTarget,
  send,
  onEffect,
  showToast,
  range = INTERACT.TEA_RANGE,
  cooldownMs = INTERACT.TEA_COOLDOWN_MS,
  crosshairMaxDist = 12,
}) {
  ensureIkramStyles();

  // Menü ve crosshair DOM elemanları
  const menuEl = document.createElement('div');
  menuEl.id = 'ikram-menu';
  menuEl.className = 'ikram-menu hidden';
  menuEl.setAttribute('role', 'menu');
  document.body.appendChild(menuEl);

  const crosshairEl = document.createElement('div');
  crosshairEl.id = 'ikram-crosshair';
  crosshairEl.className = 'ikram-crosshair hidden';
  const crosshairDot = document.createElement('div');
  crosshairDot.className = 'ikram-crosshair-dot';
  const crosshairTag = document.createElement('div');
  crosshairTag.className = 'ikram-crosshair-tag';
  crosshairEl.appendChild(crosshairDot);
  crosshairEl.appendChild(crosshairTag);
  document.body.appendChild(crosshairEl);

  // Paylaşılan raycast çalışma nesneleri
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const centerNdc = new THREE.Vector2(0, 0);
  const pickRoots = [];
  const rootToPlayer = new Map();

  let openTargetId = null;
  let openAnchorX = 0;
  let openAnchorY = 0;
  let lastSentAt = -Infinity;
  let lastCrosshairCheckAt = -Infinity;
  let crosshairTargetId = null;
  let lastCrosshairTagText = '';

  // Sol tık vs sürükleme ve dışarı tıklama takibi
  let pointerDownInfo = null;
  let closedTargetOnDown = null;

  function isOpen() {
    return openTargetId !== null;
  }

  function close() {
    if (openTargetId === null) return false;
    openTargetId = null;
    menuEl.classList.add('hidden');
    menuEl.replaceChildren();
    return true;
  }

  function closeIfTarget(playerId) {
    if (openTargetId !== null && openTargetId === playerId) {
      close();
    }
  }

  function sendIkram(targetId, tur = 'cay') {
    const me = getMe?.();
    const target = getPlayerById?.(targetId);
    if (!me || !target) return false;

    const def = getIkramTuru(tur);
    if (!def) return false;

    if (!canIkramTarget(me, target, { range, isSameTable })) {
      return false;
    }

    const now = performance.now();
    if (now - lastSentAt < cooldownMs) {
      return false;
    }

    lastSentAt = now;
    send({ t: 'ikram', hedef: target.id, tur: def.id });
    return true;
  }

  function positionMenu(x, y) {
    const pad = 8;
    const vw = window.innerWidth || 800;
    const vh = window.innerHeight || 600;
    const w = menuEl.offsetWidth || 190;
    const h = menuEl.offsetHeight || 76;
    const left = Math.max(pad, Math.min(vw - w - pad, x + 6));
    const top = Math.max(pad, Math.min(vh - h - pad, y + 6));
    menuEl.style.left = `${Math.round(left)}px`;
    menuEl.style.top = `${Math.round(top)}px`;
  }

  function renderMenuContent(target) {
    const me = getMe?.();
    if (!me || !target || target.away) {
      close();
      return;
    }

    const inRange = canIkramTarget(me, target, { range, isSameTable });
    const remMs = Math.max(0, cooldownMs - (performance.now() - lastSentAt));
    const remSec = Math.ceil(remMs / 1000);

    menuEl.replaceChildren();

    const header = document.createElement('div');
    header.className = 'ikram-menu-header';
    header.textContent = target.name || 'Oyuncu';
    menuEl.appendChild(header);

    for (let i = 0; i < IKRAM_TURLERI.length; i++) {
      const def = IKRAM_TURLERI[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ikram-menu-btn';
      btn.setAttribute('role', 'menuitem');

      if (typeof def.createIcon === 'function') {
        const iconWrap = document.createElement('span');
        iconWrap.className = 'ikram-menu-icon';
        iconWrap.appendChild(def.createIcon({ size: 18 }));
        btn.appendChild(iconWrap);
      }

      const labelSpan = document.createElement('span');
      labelSpan.className = 'ikram-menu-label';
      labelSpan.textContent = def.label;
      btn.appendChild(labelSpan);

      if (!inRange) {
        btn.disabled = true;
        btn.title = 'İkram etmek için yaklaşmalısın';
        const badge = document.createElement('span');
        badge.className = 'ikram-menu-badge';
        badge.textContent = 'Uzakta';
        btn.appendChild(badge);
      } else if (remMs > 0) {
        btn.disabled = true;
        btn.title = 'Kısa süre bekle';
        const badge = document.createElement('span');
        badge.className = 'ikram-menu-badge';
        badge.textContent = `${remSec} sn`;
        btn.appendChild(badge);
      } else {
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          sendIkram(target.id, def.id);
          close();
        });
      }

      menuEl.appendChild(btn);
    }
  }

  function openForPlayer(target, clientX, clientY) {
    const me = getMe?.();
    if (!isJoined?.() || !me || !target || target.id === me.id || target.away) {
      return false;
    }

    openTargetId = target.id;
    openAnchorX = clientX;
    openAnchorY = clientY;
    renderMenuContent(target);
    menuEl.classList.remove('hidden');
    positionMenu(clientX, clientY);
    return true;
  }

  // Verilen NDC noktasında 3D avatar, 3D isim plakası veya ek masa paneli seçimi
  function pickPlayerAtNdc(targetNdc, { includeExtras = true, maxDistance = Infinity } = {}) {
    const me = getMe?.();
    if (!me || !camera) return null;

    pickRoots.length = 0;
    rootToPlayer.clear();

    const list = getPlayers?.();
    if (list) {
      for (const p of list) {
        if (!p || p.id === me.id || p.away) continue;
        const grp = p.avatar && p.avatar.group;
        if (!grp || grp.visible === false) continue;
        pickRoots.push(grp);
        rootToPlayer.set(grp, p);
      }
    }

    if (includeExtras && typeof getExtraPickTargets === 'function') {
      const extras = getExtraPickTargets();
      if (Array.isArray(extras)) {
        for (let i = 0; i < extras.length; i++) {
          const item = extras[i];
          if (!item || !item.object || !item.playerId) continue;
          const p = getPlayerById?.(item.playerId);
          if (!p || p.id === me.id || p.away) continue;
          pickRoots.push(item.object);
          rootToPlayer.set(item.object, p);
        }
      }
    }

    if (pickRoots.length === 0) return null;

    raycaster.setFromCamera(targetNdc, camera);
    const hits = raycaster.intersectObjects(pickRoots, true);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      if (hit.distance > maxDistance) break;
      if (!isVisibleInHierarchy(hit.object)) continue;
      let cur = hit.object;
      while (cur) {
        const matched = rootToPlayer.get(cur);
        if (matched) return matched;
        cur = cur.parent;
      }
    }
    return null;
  }

  function pickPlayerAtClient(clientX, clientY) {
    if (!domElement) return null;
    const rect = domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    return pickPlayerAtNdc(ndc, { includeExtras: true, maxDistance: Infinity });
  }

  function pickCrosshairPlayer() {
    const me = getMe?.();
    if (!me || !isStanding?.(me)) return null;
    return pickPlayerAtNdc(centerNdc, {
      includeExtras: false,
      maxDistance: crosshairMaxDist,
    });
  }

  function resolvePlayerFromDom(targetEl) {
    if (!targetEl || typeof targetEl.closest !== 'function') return null;
    const generic = targetEl.closest('[data-ikram-player-id]');
    if (generic) {
      const pid = generic.getAttribute('data-ikram-player-id');
      if (pid) return getPlayerById?.(pid) || null;
    }
    if (typeof resolveDomTarget === 'function') {
      return resolveDomTarget(targetEl) || null;
    }
    return null;
  }

  // --- Olay Dinleyicileri ---
  function onDocumentPointerDown(e) {
    closedTargetOnDown = null;
    if (openTargetId !== null && !menuEl.contains(e.target)) {
      closedTargetOnDown = openTargetId;
      close();
    }
  }

  function onCanvasPointerDown(e) {
    if (e.button !== 0) return;
    if (!isJoined?.()) return;
    pointerDownInfo = {
      x: e.clientX,
      y: e.clientY,
      closedTargetId: closedTargetOnDown,
    };
  }

  function onCanvasPointerUp(e) {
    if (e.button !== 0 || !pointerDownInfo) return;
    const down = pointerDownInfo;
    pointerDownInfo = null;
    closedTargetOnDown = null;

    if (!isJoined?.()) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (moved > DRAG_THRESHOLD_PX) return;
    if (isBlockedByGame?.(e.clientX, e.clientY)) return;

    const direct = pickPlayerAtClient(e.clientX, e.clientY);
    if (direct) {
      if (down.closedTargetId === direct.id) return;
      openForPlayer(direct, e.clientX, e.clientY);
      return;
    }

    // Ayaktayken crosshair ile nişanlanan oyuncu (açık menüyü kapatma tıkında yeniden açma)
    if (down.closedTargetId === null) {
      const aimed = pickCrosshairPlayer();
      if (aimed) {
        openForPlayer(aimed, window.innerWidth * 0.5, window.innerHeight * 0.5);
      }
    }
  }

  function onCanvasContextMenu(e) {
    closedTargetOnDown = null;
    if (!isJoined?.()) return;
    if (isBlockedByGame?.(e.clientX, e.clientY)) return;

    let target = pickPlayerAtClient(e.clientX, e.clientY);
    let menuX = e.clientX;
    let menuY = e.clientY;
    if (!target) {
      target = pickCrosshairPlayer();
      if (target) {
        menuX = window.innerWidth * 0.5;
        menuY = window.innerHeight * 0.5;
      }
    }
    if (!target) return;

    e.preventDefault();
    openForPlayer(target, menuX, menuY);
  }

  function onDocumentClick(e) {
    const prevClosed = closedTargetOnDown;
    closedTargetOnDown = null;
    if (!isJoined?.() || menuEl.contains(e.target) || e.target === domElement) return;

    const target = resolvePlayerFromDom(e.target);
    if (!target) return;
    if (prevClosed === target.id) return;

    openForPlayer(target, e.clientX, e.clientY);
  }

  function onDocumentContextMenu(e) {
    closedTargetOnDown = null;
    if (!isJoined?.() || menuEl.contains(e.target) || e.target === domElement) return;

    const target = resolvePlayerFromDom(e.target);
    if (!target) return;

    e.preventDefault();
    openForPlayer(target, e.clientX, e.clientY);
  }

  function onWindowBlur() {
    pointerDownInfo = null;
    closedTargetOnDown = null;
    close();
  }

  function onWindowResize() {
    if (openTargetId !== null) {
      positionMenu(openAnchorX, openAnchorY);
    }
  }

  document.addEventListener('pointerdown', onDocumentPointerDown, true);
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('contextmenu', onDocumentContextMenu);
  domElement.addEventListener('pointerdown', onCanvasPointerDown);
  domElement.addEventListener('pointerup', onCanvasPointerUp);
  domElement.addEventListener('contextmenu', onCanvasContextMenu);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('resize', onWindowResize);

  // Sunucudan gelen ikram/çay olayını işler
  function handleServerEvent(msg) {
    if (!msg) return;
    const tur = typeof msg.tur === 'string' && msg.tur ? msg.tur : 'cay';
    const def = getIkramTuru(tur);
    const giver = getPlayerById?.(msg.from) || null;
    const receiver = getPlayerById?.(msg.to) || null;

    if (typeof onEffect === 'function') {
      onEffect(tur, msg, giver, receiver);
    }

    if (typeof showToast === 'function') {
      const fromName = giver ? giver.name : 'Bir oyuncu';
      const toName = receiver ? receiver.name : 'arkadaşına';
      const text =
        def && typeof def.formatToast === 'function'
          ? def.formatToast(fromName, toName)
          : `${fromName}, ${toName}'ye ikramda bulundu`;
      showToast(text);
    }
  }

  // Her karede hafif güncelleme: açık menü hedefini doğrula + ayaktayken crosshair hedefi
  function update(now = performance.now()) {
    if (openTargetId !== null) {
      const target = getPlayerById?.(openTargetId);
      if (!isJoined?.() || !target || target.away) {
        close();
      }
    }

    const me = getMe?.();
    const showCrosshair = Boolean(isJoined?.() && me && isStanding?.(me));
    crosshairEl.classList.toggle('hidden', !showCrosshair);

    if (!showCrosshair) {
      if (crosshairTargetId !== null) {
        crosshairTargetId = null;
        crosshairEl.classList.remove('targeted');
      }
      return;
    }

    if (now - lastCrosshairCheckAt < CROSSHAIR_INTERVAL_MS) return;
    lastCrosshairCheckAt = now;

    const aimed = pickCrosshairPlayer();
    const nextId = aimed ? aimed.id : null;
    crosshairTargetId = nextId;
    crosshairEl.classList.toggle('targeted', aimed !== null);
    if (aimed) {
      const tagText = `${aimed.name} · İkram`;
      if (tagText !== lastCrosshairTagText) {
        lastCrosshairTagText = tagText;
        crosshairTag.textContent = tagText;
      }
    }
  }

  function dispose() {
    close();
    document.removeEventListener('pointerdown', onDocumentPointerDown, true);
    document.removeEventListener('click', onDocumentClick);
    document.removeEventListener('contextmenu', onDocumentContextMenu);
    domElement.removeEventListener('pointerdown', onCanvasPointerDown);
    domElement.removeEventListener('pointerup', onCanvasPointerUp);
    domElement.removeEventListener('contextmenu', onCanvasContextMenu);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('resize', onWindowResize);
    menuEl.remove();
    crosshairEl.remove();
  }

  return {
    openForPlayer,
    close,
    closeIfTarget,
    isOpen,
    sendIkram,
    handleServerEvent,
    getCrosshairTargetId: () => crosshairTargetId,
    update,
    dispose,
  };
}
