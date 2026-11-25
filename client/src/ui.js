// Güvenli DOM yönetimi (kullanıcı verisi asla innerHTML ile yazılmaz)

const NAME_STORAGE_KEY = 'kahvehane_player_name';
const RECONNECT_BANNER_TEXT = 'Bağlantı koptu, yeniden bağlanılıyor…';
const REPLACED_BANNER_TEXT = 'Bu oturum başka bir sekmede açıldı.';

export function createUI({ onJoin, discordMode = false }) {
  const loginOverlay = document.getElementById('login-overlay');
  const loginForm = document.getElementById('login-form');
  const nameInput = document.getElementById('name-input');
  const discordStatusBox = document.getElementById('discord-status-box');
  const discordStatusText = document.getElementById('discord-status-text');
  const discordRetryBtn = document.getElementById('discord-retry-btn');
  const reconnectBanner = document.getElementById('reconnect-banner');
  const toastContainer = document.getElementById('toast-container');
  const okeyPanel = document.getElementById('okey-panel');
  const hintBar = document.getElementById('hint-bar');
  const playerCountEl = document.getElementById('player-count');
  let isReplaced = false;

  if (discordMode) {
    loginForm.classList.add('hidden');
    discordStatusBox.classList.remove('hidden');
    discordStatusText.textContent = "Discord'a bağlanılıyor…";
    discordStatusText.classList.remove('error');
    discordRetryBtn.classList.add('hidden');
  } else {
    // Kayıtlı ismi localStorage'dan oku (try/catch ile güvenli)
    try {
      const saved = sessionStorage.getItem(NAME_STORAGE_KEY);
      if (saved) nameInput.value = saved.slice(0, 20);
    } catch {
      // Depolama engelliyse sessizce devam et
    }

    nameInput.focus();
  }

  discordRetryBtn.addEventListener('click', () => {
    window.location.reload();
  });

  loginForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const rawName = nameInput.value.trim().slice(0, 20);
    try {
      sessionStorage.setItem(NAME_STORAGE_KEY, rawName);
    } catch {
      // Depolama yazılamazsa yok say
    }
    loginOverlay.classList.add('hidden');
    nameInput.blur();
    onJoin(rawName);
  });

  function setDiscordStatus(message) {
    loginForm.classList.add('hidden');
    discordStatusBox.classList.remove('hidden');
    discordStatusText.textContent = message;
    discordStatusText.classList.remove('error');
    discordRetryBtn.classList.add('hidden');
    loginOverlay.classList.remove('hidden');
  }

  function setDiscordError(message) {
    loginForm.classList.add('hidden');
    discordStatusBox.classList.remove('hidden');
    discordStatusText.textContent = message;
    discordStatusText.classList.add('error');
    discordRetryBtn.classList.remove('hidden');
    loginOverlay.classList.remove('hidden');
  }

  function hideLoginOverlay() {
    loginOverlay.classList.add('hidden');
  }

  function setReconnecting(visible) {
    if (isReplaced) return;
    reconnectBanner.textContent = RECONNECT_BANNER_TEXT;
    reconnectBanner.classList.toggle('hidden', !visible);
  }

  function setReplaced(visible) {
    isReplaced = Boolean(visible);
    if (isReplaced) {
      reconnectBanner.textContent = REPLACED_BANNER_TEXT;
      reconnectBanner.classList.remove('hidden');
    } else {
      reconnectBanner.textContent = RECONNECT_BANNER_TEXT;
      reconnectBanner.classList.add('hidden');
    }
  }

  function setPlayerCount(count) {
    playerCountEl.textContent = `Oyuncular: ${count}`;
  }

  let lastHintText = '';
  let lastHintSubtle = false;

  function setHint(text, subtle = false) {
    if (text === lastHintText && subtle === lastHintSubtle) return;
    lastHintText = text;
    lastHintSubtle = subtle;
    if (!text) {
      hintBar.classList.add('hidden');
      return;
    }
    hintBar.textContent = text;
    hintBar.classList.remove('hidden');
    hintBar.classList.toggle('subtle', subtle);
  }

  let lastOkeyText = '';
  let lastOkeyVisible = false;

  function setOkeyPanel(visible, seatedCount) {
    const text = `101 Okey masası: ${seatedCount}/4. Oyun yakında. · E: Çay ısmarla  Esc: Kalk`;
    if (visible !== lastOkeyVisible) {
      lastOkeyVisible = visible;
      okeyPanel.classList.toggle('hidden', !visible);
    }
    if (visible && text !== lastOkeyText) {
      lastOkeyText = text;
      okeyPanel.textContent = text;
    }
  }

  function showToast(message, variant = 'info') {
    const el = document.createElement('div');
    el.className = variant === 'error' ? 'toast toast-error' : 'toast';
    el.textContent = message;
    toastContainer.appendChild(el);

    requestAnimationFrame(() => {
      el.classList.add('show');
    });

    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => {
        el.remove();
      }, 260);
    }, variant === 'error' ? 4200 : 3400);
  }

  return {
    setReconnecting,
    setReplaced,
    setPlayerCount,
    setHint,
    setOkeyPanel,
    showToast,
    setDiscordStatus,
    setDiscordError,
    hideLoginOverlay,
  };
}
