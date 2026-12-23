// Blackjack 2D HUD (okey-hud.js / okey-kurallar.js kahvehane diliyle uyumlu; okey dosyalarına dokunmaz).
// Güvenlik kuralı: Hiçbir yerde HTML enjeksiyonu (inner-HTML) kullanılmaz; bütün metinler textContent ile yazılır.
// Mesaj gönderimi dışarıdan enjekte edilen send(msg) üzerinden yapılır.

import {
  asamaEtiketi,
  bahisEkle,
  bahisGecerli,
  BJ_AYAR,
  BJ_KURAL_MADDELERI,
  BJ_NASIL_OYNANIR,
  createClockAnchor,
  durumEtiketi,
  elDegeri,
  elDegerMetni,
  elSonucu,
  ETIKET,
  FIS_DEGERLERI,
  gorunumuNormalizeEt,
  gorunurDugmeler,
  HAMLE,
  kisayolHamlesi,
  netMetni,
  sayacBilgisi,
  sigortaMiktari,
  sonucEtiketi,
} from './blackjack-flow.js';
import { FIS_STILI } from './blackjack-kart.js';

/**
 * Sunucuya gönderilen Blackjack istemci mesaj türleri:
 * - otur:    { type: 'bj_otur', koltuk }
 * - kalk:    { type: 'bj_kalk' }
 * - bahis:   { type: 'bj_bahis', miktar }
 * - hamle:   { type: 'bj_hamle', hamle: 'KartCek' | 'Dur' | 'IkiyeKatla' | 'Bol', el, kart }
 *            (el: sıradaki el indeksi, kart: o eldeki kart sayısı; sunucu uyuşmayan bayat hamleyi yok sayar)
 * - sigorta: { type: 'bj_sigorta', al: boolean }
 * - doldur:  { type: 'bj_doldur' }
 */
export const BJ_MSG = Object.freeze({
  otur: 'bj_otur',
  kalk: 'bj_kalk',
  bahis: 'bj_bahis',
  hamle: 'bj_hamle',
  sigorta: 'bj_sigorta',
  doldur: 'bj_doldur',
});

const STYLE_ID = 'bj-hud-styles';
const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_RULES = [
  'M6 4h9a3 3 0 0 1 3 3v13H9a3 3 0 0 1-3-3V4z',
  'M6 17a3 3 0 0 1 3-3h9',
  'M9.5 8h5',
  'M9.5 11h3',
];
const ICON_LEAVE = ['M13 4h6v16h-6', 'M10 8l-4 4 4 4', 'M6 12h10'];

function ensureBjStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .bj-hud {
      position: fixed;
      inset: 0;
      z-index: 18;
      pointer-events: none;
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      color: var(--kh-cream, #fbf1dc);
      user-select: none;
    }
    .bj-hud.hidden {
      display: none;
    }
    .bj-panel {
      background-color: var(--kh-wood-2, #24150c);
      background-image:
        linear-gradient(180deg, rgba(255, 226, 170, 0.08), rgba(0, 0, 0, 0.22)),
        var(--kh-wood-tex, none),
        repeating-linear-gradient(92deg, rgba(255, 210, 150, 0.035) 0 2px, transparent 2px 9px),
        linear-gradient(180deg, var(--kh-wood-1, #3a2416), var(--kh-wood-2, #24150c));
      background-size: auto, 256px 256px, auto, auto;
      border: 1px solid var(--kh-brass, #c9a24a);
      box-shadow:
        inset 0 0 0 1px rgba(0, 0, 0, 0.55),
        inset 0 1px 0 rgba(255, 236, 190, 0.28),
        0 8px 22px rgba(0, 0, 0, 0.5);
    }
    .bj-hud-top {
      position: fixed;
      top: 10px;
      left: 50%;
      transform: translateX(-50%);
      max-width: calc(100vw - 24px);
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 5px 8px 5px 12px;
      border-radius: 12px;
      pointer-events: auto;
    }
    .bj-hud-top.my-turn {
      border-color: var(--kh-brass-hi, #f0d78c);
      box-shadow:
        inset 0 0 0 1px rgba(0, 0, 0, 0.55),
        inset 0 1px 0 rgba(255, 236, 190, 0.28),
        0 0 0 2px rgba(95, 179, 230, 0.55),
        0 8px 22px rgba(0, 0, 0, 0.5);
    }
    .bj-turn-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--kh-cini-hi, #5fb3e6);
      box-shadow: 0 0 6px var(--kh-cini-hi, #5fb3e6);
      flex: 0 0 auto;
    }
    .bj-status-wrap {
      display: flex;
      align-items: baseline;
      gap: 8px;
      min-width: 0;
    }
    .bj-status-main {
      font-family: var(--kh-serif, 'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif);
      font-size: 1rem;
      font-weight: 700;
      color: var(--kh-cream, #fbf1dc);
      white-space: nowrap;
      letter-spacing: 0.2px;
    }
    .bj-hud-top.my-turn .bj-status-main {
      color: #fff6d8;
    }
    .bj-status-sub {
      font-size: 0.78rem;
      color: var(--kh-muted, #d8c4a0);
      white-space: nowrap;
    }
    .bj-timer-pill {
      flex: 0 0 auto;
      width: 34px;
      height: 34px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      background: radial-gradient(circle at 35% 30%, #2f7d52, #173f29 72%);
      border: 2px solid var(--kh-brass, #c9a24a);
      box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.5), 0 2px 6px rgba(0, 0, 0, 0.5);
      color: #fff8e6;
      font-size: 0.92rem;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      line-height: 1;
    }
    .bj-timer-pill.hidden {
      display: none;
    }
    .bj-timer-pill.urgent {
      background: radial-gradient(circle at 35% 30%, #c2402f, #7a1d16 72%);
      border-color: var(--kh-brass-hi, #f0d78c);
      animation: bjTimerPulse 1s ease-in-out infinite;
    }
    @keyframes bjTimerPulse {
      0%, 100% { box-shadow: 0 0 0 0 rgba(255, 110, 80, 0.55); }
      50% { box-shadow: 0 0 0 5px rgba(255, 110, 80, 0); }
    }
    @media (prefers-reduced-motion: reduce) {
      .bj-timer-pill.urgent { animation: none; }
    }
    .bj-sep {
      width: 1px;
      align-self: stretch;
      margin: 3px 0;
      background: linear-gradient(180deg, transparent, var(--kh-brass-lo, #7a5a22), transparent);
    }
    .bj-balance-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 999px;
      background: rgba(15, 46, 26, 0.78);
      border: 1px solid rgba(201, 162, 74, 0.65);
      font-size: 0.84rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: var(--kh-brass-hi, #f0d78c);
      white-space: nowrap;
    }
    .bj-balance-pill.empty {
      background: rgba(122, 29, 22, 0.8);
      border-color: #e7a08c;
      color: #ffecea;
    }
    .bj-bet-pill {
      font-size: 0.8rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: var(--kh-cream, #fbf1dc);
      white-space: nowrap;
    }
    .bj-hud-icons {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .bj-rules-trigger {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 10px;
      border-radius: 999px;
      border: 1px solid var(--kh-brass-lo, #7a5a22);
      background: radial-gradient(circle at 35% 30%, #5a3a22, #2a180d 70%);
      color: var(--kh-brass-hi, #f0d78c);
      font-family: inherit;
      font-size: 0.78rem;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      transition: filter 0.12s ease, border-color 0.12s ease;
    }
    .bj-rules-trigger:hover {
      filter: brightness(1.22);
      border-color: var(--kh-brass, #c9a24a);
    }
    .bj-rules-trigger[aria-pressed='true'] {
      border-color: var(--kh-brass-hi, #f0d78c);
      filter: brightness(1.2);
    }
    .bj-rules-trigger svg,
    .bj-icon-btn svg {
      width: 14px;
      height: 14px;
      stroke: currentColor;
      fill: none;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .bj-icon-btn {
      position: relative;
      width: 28px;
      height: 28px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      border: 1px solid var(--kh-brass-lo, #7a5a22);
      background: radial-gradient(circle at 35% 30%, #5a3a22, #2a180d 70%);
      color: var(--kh-brass-hi, #f0d78c);
      cursor: pointer;
      padding: 0;
      transition: filter 0.12s ease, border-color 0.12s ease;
    }
    .bj-icon-btn:hover {
      filter: brightness(1.25);
      border-color: var(--kh-brass, #c9a24a);
    }
    .bj-kbd {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 16px;
      height: 16px;
      padding: 0 4px;
      border-radius: 4px;
      background: var(--kh-paper, #f6ecd2);
      color: var(--kh-wood-2, #24150c);
      font-size: 0.68rem;
      font-weight: 800;
      line-height: 1;
      margin-left: 6px;
    }
    .bj-icon-btn .bj-kbd {
      position: absolute;
      right: -3px;
      bottom: -3px;
      min-width: 12px;
      height: 12px;
      margin-left: 0;
      padding: 0 2px;
      border-radius: 3px;
      font-size: 0.55rem;
    }
    .bj-hand-strip {
      position: fixed;
      left: 50%;
      bottom: 72px;
      transform: translateX(-50%);
      max-width: calc(100vw - 24px);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      pointer-events: none;
    }
    .bj-hand-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      justify-content: center;
    }
    .bj-hand-pill {
      padding: 4px 11px;
      border-radius: 999px;
      background: rgba(36, 21, 12, 0.88);
      border: 1px solid rgba(201, 162, 74, 0.55);
      font-size: 0.82rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: var(--kh-cream, #fbf1dc);
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.42);
      white-space: nowrap;
    }
    .bj-hand-pill.dealer {
      background: rgba(24, 15, 10, 0.9);
      border-color: rgba(216, 196, 160, 0.45);
      color: var(--kh-muted, #d8c4a0);
    }
    .bj-hand-pill.active {
      border-color: var(--kh-cini-hi, #5fb3e6);
      box-shadow: 0 0 0 2px rgba(95, 179, 230, 0.35), 0 4px 12px rgba(0, 0, 0, 0.42);
      color: #fff8e6;
    }
    .bj-hand-pill.bust {
      background: rgba(122, 29, 22, 0.9);
      border-color: #e7a08c;
      color: #ffecea;
    }
    .bj-hand-pill.bj {
      background: linear-gradient(180deg, #b88c34, #7a5a1c);
      border-color: var(--kh-brass-hi, #f0d78c);
      color: #fffaf0;
    }
    .bj-hand-pill.leaving {
      opacity: 0.55;
      border-style: dashed;
      border-color: rgba(216, 196, 160, 0.42);
      color: var(--kh-muted, #d8c4a0);
    }
    .bj-leaving-tag {
      display: inline-block;
      margin-left: 5px;
      padding: 0 5px;
      border-radius: 4px;
      background: rgba(216, 196, 160, 0.16);
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.2px;
    }
    .bj-result-row {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      padding: 6px 16px;
      border-radius: 10px;
      font-family: var(--kh-serif, 'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif);
      font-size: 0.96rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      box-shadow: 0 8px 20px rgba(0, 0, 0, 0.5);
      white-space: nowrap;
    }
    .bj-result-row.win {
      background: linear-gradient(180deg, #2f7d52, #1b4d31);
      border: 1px solid var(--kh-brass-hi, #f0d78c);
      color: #f6fff2;
    }
    .bj-result-row.lose {
      background: linear-gradient(180deg, #9e2a22, #691914);
      border: 1px solid #e7a08c;
      color: #fff3ef;
    }
    .bj-result-row.push {
      background: linear-gradient(180deg, #5a4224, #3a2915);
      border: 1px solid var(--kh-brass, #c9a24a);
      color: var(--kh-brass-hi, #f0d78c);
    }
    .bj-result-net {
      padding: 1px 8px;
      border-radius: 6px;
      background: rgba(0, 0, 0, 0.28);
      font-family: 'Segoe UI', system-ui, sans-serif;
      font-size: 0.88rem;
      font-weight: 800;
    }
    .bj-hud-bottom {
      position: fixed;
      bottom: 10px;
      left: 50%;
      transform: translateX(-50%);
      max-width: calc(100vw - 20px);
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 6px 12px;
      border-radius: 12px;
      pointer-events: auto;
      white-space: nowrap;
    }
    .bj-hud-bottom.hidden {
      display: none;
    }
    .bj-btn-group {
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .bj-btn-group + .bj-btn-group {
      padding-left: 10px;
      border-left: 1px solid rgba(201, 162, 74, 0.35);
    }
    .bj-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 7px 14px;
      border-radius: 7px;
      border: 1px solid var(--kh-brass-lo, #7a5a22);
      background: linear-gradient(180deg, #5b3a22, #3a2414);
      box-shadow: inset 0 1px 0 rgba(255, 226, 170, 0.22), 0 1px 2px rgba(0, 0, 0, 0.45);
      color: var(--kh-cream, #fbf1dc);
      font-family: inherit;
      font-size: 0.85rem;
      font-weight: 700;
      cursor: pointer;
      transition: filter 0.12s ease, transform 0.1s ease, border-color 0.12s ease;
      white-space: nowrap;
    }
    .bj-btn:hover:not(:disabled) {
      filter: brightness(1.18);
      border-color: var(--kh-brass, #c9a24a);
    }
    .bj-btn:active:not(:disabled) {
      transform: translateY(1px);
    }
    .bj-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .bj-btn:focus-visible,
    .bj-chip-btn:focus-visible,
    .bj-icon-btn:focus-visible,
    .bj-rules-trigger:focus-visible,
    .bj-rules-close:focus-visible {
      outline: 2px solid var(--kh-cini-hi, #5fb3e6);
      outline-offset: 2px;
    }
    .bj-btn-primary {
      background: linear-gradient(180deg, var(--kh-felt-hi, #2f7d52), var(--kh-felt, #1f5a3a));
      border-color: var(--kh-brass, #c9a24a);
      color: #f6fff2;
    }
    .bj-btn-gold {
      background: linear-gradient(180deg, #e3c271, #a87e2c);
      border-color: var(--kh-brass-hi, #f0d78c);
      color: #2a180d;
    }
    .bj-btn-danger {
      background: linear-gradient(180deg, #b23a2e, #7a1d16);
      border-color: #e7a08c;
      color: #fff3ef;
    }
    .bj-chip-btn {
      width: 42px;
      height: 42px;
      border-radius: 50%;
      border: 3px dashed var(--bj-chip-stripe, #f4efe2);
      background: var(--bj-chip-bg, #2f8a4a);
      color: var(--bj-chip-fg, #ffffff);
      box-shadow:
        inset 0 0 0 3px var(--bj-chip-inner, #3a9c58),
        0 3px 8px rgba(0, 0, 0, 0.5);
      font-family: inherit;
      font-size: 0.78rem;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: transform 0.1s ease, filter 0.12s ease;
    }
    .bj-chip-btn:hover:not(:disabled) {
      transform: translateY(-2px);
      filter: brightness(1.12);
    }
    .bj-chip-btn:active:not(:disabled) {
      transform: translateY(1px);
    }
    .bj-chip-btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }
    .bj-bet-readout {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      line-height: 1.15;
      min-width: 72px;
    }
    .bj-bet-amount {
      font-size: 0.92rem;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      color: var(--kh-brass-hi, #f0d78c);
    }
    .bj-bet-range {
      font-size: 0.68rem;
      color: var(--kh-muted, #d8c4a0);
    }
    .bj-note-text {
      font-size: 0.84rem;
      color: var(--kh-cream, #fbf1dc);
      font-weight: 600;
    }
    .bj-rules-backdrop {
      position: fixed;
      inset: 0;
      z-index: 25;
      background: transparent;
      pointer-events: auto;
    }
    .bj-rules-backdrop.hidden {
      display: none;
    }
    .bj-rules-panel {
      position: fixed;
      top: 58px;
      left: 50%;
      transform: translateX(-50%);
      width: min(490px, calc(100vw - 28px));
      max-height: clamp(220px, calc(100vh - 180px), 540px);
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: rgba(201, 162, 74, 0.45) rgba(10, 5, 2, 0.25);
      z-index: 26;
      padding: 12px 16px 14px;
      border-radius: 12px;
      color: var(--kh-cream, #fbf1dc);
      pointer-events: auto;
    }
    .bj-rules-panel.hidden {
      display: none;
    }
    .bj-rules-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 7px;
      border-bottom: 1px solid rgba(201, 162, 74, 0.4);
      margin-bottom: 8px;
    }
    .bj-rules-title {
      font-family: var(--kh-serif, 'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif);
      font-size: 1.04rem;
      font-weight: 700;
      color: var(--kh-brass-hi, #f0d78c);
    }
    .bj-rules-sub {
      font-size: 0.78rem;
      color: var(--kh-muted, #d8c4a0);
    }
    .bj-rules-close {
      flex: 0 0 auto;
      width: 28px;
      height: 28px;
      border-radius: 50%;
      border: 1px solid var(--kh-brass-lo, #7a5a22);
      background: radial-gradient(circle at 35% 30%, #5a3a22, #2a180d 70%);
      color: var(--kh-brass-hi, #f0d78c);
      font-size: 1rem;
      line-height: 1;
      cursor: pointer;
    }
    .bj-rules-sec {
      margin-top: 8px;
    }
    .bj-rules-sec-title {
      font-family: var(--kh-serif, 'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif);
      font-size: 0.88rem;
      font-weight: 700;
      color: var(--kh-brass-hi, #f0d78c);
      margin-bottom: 3px;
    }
    .bj-rules-list {
      margin: 0;
      padding-left: 18px;
      font-size: 0.81rem;
      line-height: 1.42;
      color: #fff3e2;
    }
    .bj-rules-list li {
      margin: 2px 0;
    }
  `;
  document.head.appendChild(style);
}

function makeIcon(paths) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

function makeBtn(label, className, onClick, { disabled = false, kbd = '', title = '' } = {}) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.disabled = disabled;
  if (title) btn.title = title;
  const text = document.createElement('span');
  text.textContent = label;
  btn.appendChild(text);
  if (kbd) {
    const badge = document.createElement('span');
    badge.className = 'bj-kbd';
    badge.textContent = kbd;
    btn.appendChild(badge);
  }
  btn.addEventListener('click', onClick);
  return btn;
}

function makeChipBtn(deger, disabled, onClick) {
  const st = FIS_STILI[deger] || { taban: '#2f8a4a', serit: '#f4efe2', yazi: '#ffffff', ic: '#3a9c58' };
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'bj-chip-btn';
  btn.disabled = disabled;
  btn.textContent = String(deger);
  btn.title = `+${deger} fiş`;
  btn.setAttribute('aria-label', `${deger} fiş ekle`);
  btn.style.setProperty('--bj-chip-bg', st.taban);
  btn.style.setProperty('--bj-chip-stripe', st.serit);
  btn.style.setProperty('--bj-chip-fg', st.yazi);
  btn.style.setProperty('--bj-chip-inner', st.ic);
  btn.addEventListener('click', onClick);
  return btn;
}

// Aynı hamle bu süreden önce yinelenirse çift basış sayılır
const HAMLE_TEKRAR_MS = 350;

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

function formatDealerLabel(krupiye) {
  if (!krupiye || !Array.isArray(krupiye.kartlar) || krupiye.kartlar.length === 0) return '';
  const d = elDegeri(krupiye.kartlar);
  if (d.gizli > 0) {
    return `${ETIKET.krupiye}: ${elDegerMetni(d)} + ?`;
  }
  const toplam = Number.isFinite(krupiye.toplam) ? krupiye.toplam : d.toplam;
  if (krupiye.kartlar.length === 2 && toplam === 21) {
    return `${ETIKET.krupiye}: ${ETIKET.blackjack}`;
  }
  if (toplam > 21) {
    return `${ETIKET.krupiye}: ${toplam} (Patladı)`;
  }
  return `${ETIKET.krupiye}: ${toplam}`;
}

function buildResultSummary(gv, kol) {
  if (!kol) return null;
  const hasNet = Number.isFinite(kol.son_net);
  if (gv.asama !== 'Odeme' && !hasNet) return null;
  if (!hasNet && kol.eller.length === 0) return null;

  const etiketler = [];
  for (const el of kol.eller) {
    const s = elSonucu(el, gv.krupiye);
    const e = sonucEtiketi(s, el);
    if (e) etiketler.push(e);
  }
  let baslik = '';
  if (etiketler.length === 1) {
    baslik = etiketler[0];
  } else if (etiketler.length > 1) {
    baslik = etiketler.map((e, idx) => `El ${idx + 1}: ${e}`).join(' · ');
  } else if (hasNet) {
    baslik = kol.son_net > 0 ? ETIKET.kazandin : kol.son_net < 0 ? ETIKET.kaybettin : ETIKET.berabere;
  }

  let tur = 'push';
  if (hasNet) {
    if (kol.son_net > 0) tur = 'win';
    else if (kol.son_net < 0) tur = 'lose';
  } else if (kol.eller.length === 1) {
    const s = elSonucu(kol.eller[0], gv.krupiye);
    if (s === 'Kazandi' || s === 'Blackjack') tur = 'win';
    else if (s === 'Kaybetti') tur = 'lose';
  }

  return {
    baslik,
    net: hasNet ? netMetni(kol.son_net) : '',
    tur,
  };
}

function buildTopStatus(gv, benimKoltugum, dugmeler) {
  const benimKoltuk = benimKoltugum !== null ? gv.koltuklar[benimKoltugum] : null;
  let main = asamaEtiketi(gv.asama) || 'Blackjack';
  let sub = '';
  let myTurn = false;

  if (dugmeler.sigorta) {
    main = `${ETIKET.sigorta}?`;
    sub = 'Krupiyede As açık';
    myTurn = true;
  } else if (gv.asama === 'OyuncuSirasi' && gv.sira) {
    const siraKoltuk = gv.koltuklar[gv.sira.koltuk];
    if (gv.sira.koltuk === benimKoltugum) {
      main = 'Sıra sende';
      sub = benimKoltuk && benimKoltuk.eller.length > 1 ? `El ${gv.sira.el + 1}` : '';
      myTurn = true;
    } else if (siraKoltuk) {
      main = `${siraKoltuk.ad} oynuyor`;
      sub = siraKoltuk.eller.length > 1 ? `El ${gv.sira.el + 1}` : '';
    }
  } else if (gv.asama === 'Bahis') {
    if (dugmeler.bahis) {
      main = 'Bahsini koy';
      sub = `${gv.ayarlar.min_bahis}–${gv.ayarlar.max_bahis} fiş`;
      myTurn = true;
    } else if (dugmeler.doldur) {
      main = 'Fiş bitti';
      sub = 'Yeniden doldurabilirsin';
      myTurn = true;
    } else if (benimKoltuk && benimKoltuk.bahis > 0) {
      main = 'Bahsin hazır';
      sub = 'Diğer oyuncular bekleniyor';
    }
  }

  if (!sub && gv.kalan_kart > 0) {
    sub = `${gv.kalan_kart} kart`;
  }
  return { main, sub, myTurn };
}

/**
 * Blackjack 2D HUD kurucu.
 * @param {Object} [opts]
 * @param {(msg: Object) => void} [opts.send] Sunucu mesaj göndericisi
 * @param {HTMLElement} [opts.container] DOM üst öğesi (varsayılan document.body)
 * @param {() => void} [opts.onStand] Masadan kalk özel geri çağrısı (verilmezse BJ_MSG.kalk gönderir)
 * @param {boolean} [opts.bindKeyboard=true] H/S/D/P ve Escape kısayollarını window'a bağla
 */
export function createBlackjackUI({ send, container = null, onStand = null, bindKeyboard = true } = {}) {
  const hasDom = typeof document !== 'undefined' && Boolean(document.body);
  if (hasDom) ensureBjStyles();

  let hudEl = null;
  let rulesBackdrop = null;
  let rulesPanel = null;
  let rulesBtnEl = null;
  let timerEl = null;
  // Kalıcı HUD parçaları: basılı düğme `bj_durum` gelince DOM'dan silinip tıklama kaybolmasın
  let topBar = null;
  let icons = null;
  let iconsImza = null;
  let strip = null;
  let bottomBar = null;
  let bottomImza = null;
  let sonHamle = null;
  let sonHamleMs = -Infinity;

  let sonGorunum = null;
  let benim = null;
  let sonDugmeler = gorunurDugmeler(null, null);
  let seciliBahis = 0;
  let oncekiAsama = null;
  let clockAnchor = null;
  let timerIntervalId = null;
  let rulesOpen = false;
  let visible = true;
  let disposed = false;

  function emit(msg) {
    if (typeof send === 'function') send(msg);
  }

  /** Hamleyi ekrandaki elin kimliğiyle gönderir; aynı hamlenin çift basışını yutar. */
  function hamleGonder(hamle) {
    const t = nowMs();
    if (hamle === sonHamle && t - sonHamleMs < HAMLE_TEKRAR_MS) return;
    const sira = sonGorunum && sonGorunum.sira;
    const el = sira ? sonGorunum.koltuklar[sira.koltuk]?.eller[sira.el] : null;
    if (!el) return;
    sonHamle = hamle;
    sonHamleMs = t;
    emit({ type: BJ_MSG.hamle, hamle, el: sira.el, kart: el.kartlar.length });
  }

  function hudParcalariniSifirla() {
    topBar = null;
    icons = null;
    iconsImza = null;
    strip = null;
    bottomBar = null;
    bottomImza = null;
  }

  function ensureDom() {
    if (!hasDom || hudEl) return Boolean(hudEl);
    const parent = container || document.body;
    hudEl = document.createElement('div');
    hudEl.className = 'bj-hud';
    hudEl.setAttribute('data-bj-hud', 'true');
    // Fareyle basılan düğme odakta kalmasın: düğmeler artık DOM'da kaldığından Boşluk/Enter hamleyi yinelerdi
    hudEl.addEventListener('click', (e) => {
      if (e.detail > 0) e.target.closest?.('button')?.blur();
    });
    parent.appendChild(hudEl);

    rulesBackdrop = document.createElement('div');
    rulesBackdrop.className = 'bj-rules-backdrop hidden';
    rulesBackdrop.setAttribute('aria-hidden', 'true');
    rulesBackdrop.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setRulesOpen(false);
    });
    parent.appendChild(rulesBackdrop);

    rulesPanel = document.createElement('div');
    rulesPanel.className = 'bj-rules-panel bj-panel hidden';
    rulesPanel.setAttribute('role', 'dialog');
    rulesPanel.setAttribute('aria-label', 'Blackjack kuralları');
    rulesPanel.addEventListener('pointerdown', (e) => e.stopPropagation());

    const head = document.createElement('div');
    head.className = 'bj-rules-head';
    const titleWrap = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'bj-rules-title';
    title.textContent = 'Blackjack — Kurallar';
    const sub = document.createElement('div');
    sub.className = 'bj-rules-sub';
    sub.textContent = '6 deste · S17 · Peek · 3:2 · Teslim yok';
    titleWrap.appendChild(title);
    titleWrap.appendChild(sub);
    head.appendChild(titleWrap);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bj-rules-close';
    closeBtn.textContent = '×';
    closeBtn.title = 'Kapat';
    closeBtn.setAttribute('aria-label', 'Kuralları kapat');
    closeBtn.addEventListener('click', () => setRulesOpen(false));
    head.appendChild(closeBtn);
    rulesPanel.appendChild(head);

    const sections = [
      { baslik: 'Nasıl oynanır', maddeler: BJ_NASIL_OYNANIR },
      { baslik: 'Kurallar', maddeler: BJ_KURAL_MADDELERI },
    ];
    for (const sec of sections) {
      const secEl = document.createElement('div');
      secEl.className = 'bj-rules-sec';
      const secTitle = document.createElement('div');
      secTitle.className = 'bj-rules-sec-title';
      secTitle.textContent = sec.baslik;
      secEl.appendChild(secTitle);
      const ul = document.createElement('ul');
      ul.className = 'bj-rules-list';
      for (const madde of sec.maddeler) {
        const li = document.createElement('li');
        li.textContent = madde;
        ul.appendChild(li);
      }
      secEl.appendChild(ul);
      rulesPanel.appendChild(secEl);
    }
    parent.appendChild(rulesPanel);
    return true;
  }

  function setRulesOpen(next) {
    rulesOpen = Boolean(next);
    if (rulesPanel) rulesPanel.classList.toggle('hidden', !rulesOpen);
    if (rulesBackdrop) rulesBackdrop.classList.toggle('hidden', !rulesOpen);
    if (rulesBtnEl) {
      rulesBtnEl.setAttribute('aria-pressed', rulesOpen ? 'true' : 'false');
      rulesBtnEl.setAttribute('aria-expanded', rulesOpen ? 'true' : 'false');
    }
  }

  function stopTimerLoop() {
    if (timerIntervalId !== null) {
      clearInterval(timerIntervalId);
      timerIntervalId = null;
    }
  }

  function refreshTimerBadge() {
    if (!timerEl || !sonGorunum) return;
    const info = sayacBilgisi(sonGorunum, clockAnchor, nowMs());
    if (!info) {
      timerEl.classList.add('hidden');
      return;
    }
    timerEl.classList.remove('hidden');
    timerEl.textContent = String(info.saniye);
    const turAd = info.tur === 'bahis' ? 'Bahis süresi' : info.tur === 'sigorta' ? 'Sigorta süresi' : 'Karar süresi';
    timerEl.title = `${turAd}: ${info.saniye} sn`;
    timerEl.classList.toggle('urgent', info.saniye <= 5);
  }

  function syncTimerLoop() {
    if (!hasDom || !visible || !sonGorunum || !Number.isFinite(sonGorunum.bitis_ms)) {
      stopTimerLoop();
      return;
    }
    const info = sayacBilgisi(sonGorunum, clockAnchor, nowMs());
    if (!info) {
      stopTimerLoop();
      return;
    }
    refreshTimerBadge();
    if (timerIntervalId === null) {
      timerIntervalId = setInterval(refreshTimerBadge, 200);
    }
  }

  function syncSelectedBet(gv, prevAsama, prevBenim) {
    const k = benim !== null ? gv.koltuklar[benim] : null;
    if (!k || gv.asama !== 'Bahis' || k.bahis > 0 || benim !== prevBenim || prevAsama !== 'Bahis') {
      seciliBahis = 0;
      return;
    }
    const sinir = {
      fis: k.fis,
      min_bahis: gv.ayarlar.min_bahis,
      max_bahis: gv.ayarlar.max_bahis,
    };
    const limit = Math.min(sinir.max_bahis, Math.max(0, sinir.fis));
    if (limit < sinir.min_bahis) {
      seciliBahis = 0;
    } else if (seciliBahis > limit) {
      seciliBahis = limit;
    }
  }

  function render() {
    if (!ensureDom() || !hudEl) return;
    if (!visible || !sonGorunum) {
      hudEl.classList.add('hidden');
      hudEl.replaceChildren();
      hudParcalariniSifirla();
      timerEl = null;
      rulesBtnEl = null;
      stopTimerLoop();
      return;
    }

    const gv = sonGorunum;
    const dugmeler = sonDugmeler;
    const kol = benim !== null ? gv.koltuklar[benim] : null;

    hudEl.classList.remove('hidden');
    if (!topBar) {
      topBar = document.createElement('div');
      icons = document.createElement('div');
      icons.className = 'bj-hud-icons';
      topBar.appendChild(icons);
      strip = document.createElement('div');
      strip.className = 'bj-hand-strip';
      bottomBar = document.createElement('div');
      hudEl.appendChild(topBar);
      hudEl.appendChild(strip);
      hudEl.appendChild(bottomBar);
    }

    // --- 1) Üst durum çubuğu ---
    // Yalnız bilgi alanları yenilenir; düğmeli `icons` yerinde kalır
    for (const ch of Array.from(topBar.children)) if (ch !== icons) topBar.removeChild(ch);
    topBar.className = 'bj-hud-top bj-panel';
    const topInfo = buildTopStatus(gv, benim, dugmeler);
    if (topInfo.myTurn) topBar.classList.add('my-turn');

    if (topInfo.myTurn) {
      const dot = document.createElement('span');
      dot.className = 'bj-turn-dot';
      topBar.insertBefore(dot, icons);
    }

    const statusWrap = document.createElement('div');
    statusWrap.className = 'bj-status-wrap';
    const statusMain = document.createElement('span');
    statusMain.className = 'bj-status-main';
    statusMain.textContent = topInfo.main;
    statusWrap.appendChild(statusMain);
    if (topInfo.sub) {
      const statusSub = document.createElement('span');
      statusSub.className = 'bj-status-sub';
      statusSub.textContent = topInfo.sub;
      statusWrap.appendChild(statusSub);
    }
    topBar.insertBefore(statusWrap, icons);

    timerEl = document.createElement('span');
    timerEl.className = 'bj-timer-pill hidden';
    timerEl.setAttribute('role', 'timer');
    topBar.insertBefore(timerEl, icons);

    if (kol) {
      const sep1 = document.createElement('span');
      sep1.className = 'bj-sep';
      topBar.insertBefore(sep1, icons);

      const bal = document.createElement('span');
      bal.className = kol.fis < gv.ayarlar.min_bahis ? 'bj-balance-pill empty' : 'bj-balance-pill';
      bal.textContent = `Fiş: ${kol.fis}`;
      topBar.insertBefore(bal, icons);

      const aktifBahis =
        kol.eller.length > 0
          ? kol.eller.reduce((acc, e) => acc + (Number.isFinite(e.bahis) ? e.bahis : 0), 0)
          : kol.bahis;
      if (aktifBahis > 0) {
        const betPill = document.createElement('span');
        betPill.className = 'bj-bet-pill';
        betPill.textContent = `Bahis: ${aktifBahis}`;
        topBar.insertBefore(betPill, icons);
      }
    }

    const sep2 = document.createElement('span');
    sep2.className = 'bj-sep';
    topBar.insertBefore(sep2, icons);

    renderIcons(Boolean(kol));

    renderStrip(gv, kol);
    renderBottom(gv, kol, dugmeler);
    syncTimerLoop();
  }

  function renderIcons(oturuyor) {
    if (iconsImza === oturuyor) return;
    iconsImza = oturuyor;
    icons.replaceChildren();

    const rulesBtn = document.createElement('button');
    rulesBtn.type = 'button';
    rulesBtn.className = 'bj-rules-trigger';
    rulesBtn.title = 'Blackjack kuralları';
    rulesBtn.setAttribute('aria-pressed', rulesOpen ? 'true' : 'false');
    rulesBtn.setAttribute('aria-expanded', rulesOpen ? 'true' : 'false');
    rulesBtn.appendChild(makeIcon(ICON_RULES));
    const rulesTxt = document.createElement('span');
    rulesTxt.textContent = 'Kurallar';
    rulesBtn.appendChild(rulesTxt);
    rulesBtn.addEventListener('click', () => setRulesOpen(!rulesOpen));
    rulesBtnEl = rulesBtn;
    icons.appendChild(rulesBtn);

    if (oturuyor) {
      const standBtn = document.createElement('button');
      standBtn.type = 'button';
      standBtn.className = 'bj-icon-btn';
      standBtn.title = 'Masadan kalk (Q)';
      standBtn.setAttribute('aria-label', 'Masadan kalk');
      standBtn.appendChild(makeIcon(ICON_LEAVE));
      const kbd = document.createElement('span');
      kbd.className = 'bj-kbd';
      kbd.textContent = 'Q';
      standBtn.appendChild(kbd);
      standBtn.addEventListener('click', () => {
        if (typeof onStand === 'function') onStand();
        else emit({ type: BJ_MSG.kalk });
      });
      icons.appendChild(standBtn);
    }

  }

  // --- 2) El bilgisi + El sonucu satırı (düğme yok; her seferinde yenilenir) ---
  function renderStrip(gv, kol) {
    strip.replaceChildren();

    const dealerText = formatDealerLabel(gv.krupiye);
    const hasMyHands = Boolean(kol && kol.eller.length > 0);
    const leavingSeats = gv.koltuklar.filter((k) => Boolean(k && k.ayrildi));
    if (dealerText || hasMyHands || leavingSeats.length > 0) {
      const handRow = document.createElement('div');
      handRow.className = 'bj-hand-row';

      if (dealerText) {
        const dp = document.createElement('span');
        dp.className = 'bj-hand-pill dealer';
        dp.textContent = dealerText;
        handRow.appendChild(dp);
      }

      if (hasMyHands) {
        const bolunmus = kol.eller.length > 1;
        kol.eller.forEach((el, idx) => {
          const pill = document.createElement('span');
          const aktifEl =
            gv.asama === 'OyuncuSirasi' &&
            gv.sira &&
            gv.sira.koltuk === benim &&
            gv.sira.el === idx;
          let cls = 'bj-hand-pill';
          if (el.durum === 'Patladi') cls += ' bust';
          else if (el.durum === 'Blackjack') cls += ' bj';
          else if (aktifEl) cls += ' active';
          pill.className = cls;

          const hesap = elDegeri(el.kartlar, { bolunmus });
          const degerTxt =
            el.durum === 'Blackjack'
              ? ETIKET.blackjack
              : el.yumusak && el.toplam < 21
                ? `${el.toplam - 10}/${el.toplam}`
                : String(Number.isFinite(el.toplam) ? el.toplam : hesap.toplam);
          const onEk = bolunmus ? `El ${idx + 1}` : 'Elin';
          const durumTxt =
            el.durum === 'Oynuyor'
              ? aktifEl
                ? 'Sıra'
                : ''
              : el.durum === 'Blackjack'
                ? ''
                : durumEtiketi(el.durum, true);
          const parcalar = [`${onEk}: ${degerTxt}`];
          if (durumTxt) parcalar.push(durumTxt);
          if (el.bahis > 0) parcalar.push(`${el.bahis} fiş`);
          pill.textContent = parcalar.join(' · ');
          handRow.appendChild(pill);
        });
      }

      if (leavingSeats.length > 0) {
        for (const lk of leavingSeats) {
          const pill = document.createElement('span');
          pill.className = 'bj-hand-pill leaving';
          pill.title = 'El bitince boşalır';

          const info = document.createElement('span');
          if (lk.eller.length > 0) {
            const ozetler = lk.eller.map((el) => {
              const hesap = elDegeri(el.kartlar, { bolunmus: lk.eller.length > 1 });
              return el.durum === 'Blackjack'
                ? ETIKET.blackjack
                : String(Number.isFinite(el.toplam) ? el.toplam : hesap.toplam);
            });
            const netEk = Number.isFinite(lk.son_net) ? ` · ${netMetni(lk.son_net)}` : '';
            info.textContent = `${lk.ad}: ${ozetler.join(' / ')}${netEk}`;
          } else {
            info.textContent = lk.ad;
          }
          pill.appendChild(info);

          const tag = document.createElement('span');
          tag.className = 'bj-leaving-tag';
          tag.textContent = ETIKET.ayrildi;
          pill.appendChild(tag);

          handRow.appendChild(pill);
        }
      }
      strip.appendChild(handRow);
    }

    const result = buildResultSummary(gv, kol);
    if (result) {
      const row = document.createElement('div');
      row.className = `bj-result-row ${result.tur}`;
      const lbl = document.createElement('span');
      lbl.textContent = result.baslik;
      row.appendChild(lbl);
      if (result.net) {
        const net = document.createElement('span');
        net.className = 'bj-result-net';
        net.textContent = result.net;
        row.appendChild(net);
      }
      strip.appendChild(row);
    }

  }

  // --- 3) Alt eylem tepsisi (yalnız kendi içeriği değişince yeniden kurulur) ---
  function renderBottom(gv, kol, dugmeler) {
    const imza = JSON.stringify([dugmeler, seciliBahis, gv.asama, gv.ayarlar, kol && [kol.fis, kol.bahis]]);
    if (imza === bottomImza) return;
    bottomImza = imza;
    bottomBar.replaceChildren();
    bottomBar.className = 'bj-hud-bottom bj-panel';

    if (dugmeler.doldur) {
      const grp = document.createElement('div');
      grp.className = 'bj-btn-group';
      grp.appendChild(
        makeBtn(
          'Fiş bitti → Yeniden doldur',
          'bj-btn bj-btn-gold',
          () => emit({ type: BJ_MSG.doldur }),
          { title: `${BJ_AYAR.baslangicFis} fiş ile ücretsiz yeniden doldur` }
        )
      );
      bottomBar.appendChild(grp);
    } else if (dugmeler.bahis && kol) {
      const sinir = {
        fis: kol.fis,
        min_bahis: gv.ayarlar.min_bahis,
        max_bahis: gv.ayarlar.max_bahis,
      };
      const limit = Math.min(sinir.max_bahis, Math.max(0, sinir.fis));

      const chipsGrp = document.createElement('div');
      chipsGrp.className = 'bj-btn-group';
      for (const deger of FIS_DEGERLERI) {
        const canAdd = seciliBahis < limit && limit >= sinir.min_bahis;
        chipsGrp.appendChild(
          makeChipBtn(deger, !canAdd, () => {
            const yeni = bahisEkle(seciliBahis, deger, sinir);
            if (yeni !== seciliBahis) {
              seciliBahis = yeni;
              render();
            }
          })
        );
      }
      bottomBar.appendChild(chipsGrp);

      const actGrp = document.createElement('div');
      actGrp.className = 'bj-btn-group';
      const readout = document.createElement('div');
      readout.className = 'bj-bet-readout';
      const amt = document.createElement('span');
      amt.className = 'bj-bet-amount';
      amt.textContent = `${seciliBahis} fiş`;
      const rng = document.createElement('span');
      rng.className = 'bj-bet-range';
      rng.textContent = `${sinir.min_bahis}–${limit}`;
      readout.appendChild(amt);
      readout.appendChild(rng);
      actGrp.appendChild(readout);

      actGrp.appendChild(
        makeBtn(
          'Temizle',
          'bj-btn',
          () => {
            if (seciliBahis === 0) return;
            seciliBahis = 0;
            render();
          },
          { disabled: seciliBahis === 0 }
        )
      );

      const valid = bahisGecerli(seciliBahis, sinir);
      actGrp.appendChild(
        makeBtn(
          'Bahsi Koy',
          'bj-btn bj-btn-primary',
          () => {
            if (!bahisGecerli(seciliBahis, sinir)) return;
            emit({ type: BJ_MSG.bahis, miktar: seciliBahis });
          },
          { disabled: !valid }
        )
      );
      bottomBar.appendChild(actGrp);
    } else if (dugmeler.sigorta && kol) {
      const miktar = sigortaMiktari(kol.bahis);
      const grp = document.createElement('div');
      grp.className = 'bj-btn-group';
      const note = document.createElement('span');
      note.className = 'bj-note-text';
      note.textContent = `${ETIKET.sigorta} (${miktar} fiş · 2:1)?`;
      grp.appendChild(note);
      grp.appendChild(
        makeBtn(
          'Evet',
          'bj-btn bj-btn-gold',
          () => emit({ type: BJ_MSG.sigorta, al: true }),
          { disabled: !dugmeler.sigortaEvet, title: `${miktar} fiş sigorta al` }
        )
      );
      grp.appendChild(
        makeBtn('Hayır', 'bj-btn', () => emit({ type: BJ_MSG.sigorta, al: false }))
      );
      bottomBar.appendChild(grp);
    } else if (dugmeler.kartCek || dugmeler.dur) {
      const grp = document.createElement('div');
      grp.className = 'bj-btn-group';
      if (dugmeler.kartCek) {
        grp.appendChild(
          makeBtn(
            ETIKET.kartCek,
            'bj-btn bj-btn-primary',
            () => hamleGonder(HAMLE.kartCek),
            { kbd: 'H' }
          )
        );
      }
      if (dugmeler.dur) {
        grp.appendChild(
          makeBtn(
            ETIKET.dur,
            'bj-btn',
            () => hamleGonder(HAMLE.dur),
            { kbd: 'S' }
          )
        );
      }
      if (dugmeler.ikiyeKatla) {
        grp.appendChild(
          makeBtn(
            ETIKET.ikiyeKatla,
            'bj-btn bj-btn-gold',
            () => hamleGonder(HAMLE.ikiyeKatla),
            { kbd: 'D' }
          )
        );
      }
      if (dugmeler.bol) {
        grp.appendChild(
          makeBtn(
            ETIKET.bol,
            'bj-btn bj-btn-gold',
            () => hamleGonder(HAMLE.bol),
            { kbd: 'P' }
          )
        );
      }
      bottomBar.appendChild(grp);
    } else if (gv.asama === 'Bahis' && kol && kol.bahis > 0) {
      const note = document.createElement('span');
      note.className = 'bj-note-text';
      note.textContent = `Bahsin kondu: ${kol.bahis} fiş — el başlıyor`;
      bottomBar.appendChild(note);
    } else {
      bottomBar.classList.add('hidden');
    }
  }

  function handleKeyDown(e) {
    if (disposed || !visible || !e) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (isEditableTarget(e.target)) return;
    if (rulesOpen) {
      if (e.key === 'Escape') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        setRulesOpen(false);
      }
      return;
    }
    const hamle = kisayolHamlesi(e.key, sonDugmeler);
    if (!hamle) return;
    if (typeof e.preventDefault === 'function') e.preventDefault();
    hamleGonder(hamle);
  }

  if (bindKeyboard && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', handleKeyDown);
  }

  function update(gorunum, benimKoltugum = null) {
    if (disposed) return;
    if (!gorunum) {
      sonGorunum = null;
      benim = null;
      sonDugmeler = gorunurDugmeler(null, null);
      seciliBahis = 0;
      oncekiAsama = null;
      clockAnchor = null;
      setRulesOpen(false);
      render();
      return;
    }

    const prevAsama = oncekiAsama;
    const prevBenim = benim;
    const gv = gorunumuNormalizeEt(gorunum);
    sonGorunum = gv;
    benim = Number.isInteger(benimKoltugum) ? benimKoltugum : null;
    sonDugmeler = gorunurDugmeler(gv, benim);
    if (Number.isFinite(gv.sunucu_ms)) {
      clockAnchor = createClockAnchor(gv.sunucu_ms, nowMs());
    } else if (Number.isFinite(gv.bitis_ms)) {
      clockAnchor = createClockAnchor(Date.now(), nowMs());
    } else {
      clockAnchor = null;
    }

    syncSelectedBet(gv, prevAsama, prevBenim);
    oncekiAsama = gv.asama;
    render();
  }

  function hide() {
    visible = false;
    setRulesOpen(false);
    render();
  }

  function show() {
    visible = true;
    render();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopTimerLoop();
    if (bindKeyboard && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', handleKeyDown);
    }
    if (hudEl && hudEl.parentNode) hudEl.parentNode.removeChild(hudEl);
    if (rulesPanel && rulesPanel.parentNode) rulesPanel.parentNode.removeChild(rulesPanel);
    if (rulesBackdrop && rulesBackdrop.parentNode) rulesBackdrop.parentNode.removeChild(rulesBackdrop);
    hudEl = null;
    hudParcalariniSifirla();
    rulesPanel = null;
    rulesBackdrop = null;
    rulesBtnEl = null;
    timerEl = null;
  }

  function getState() {
    return {
      gorunum: sonGorunum,
      benimKoltugum: benim,
      dugmeler: { ...sonDugmeler },
      seciliBahis,
      rulesOpen,
      visible,
    };
  }

  return {
    update,
    hide,
    show,
    toggleRules: () => setRulesOpen(!rulesOpen),
    closeRules: () => setRulesOpen(false),
    isRulesOpen: () => rulesOpen,
    handleKeyDown,
    getState,
    dispose,
  };
}
