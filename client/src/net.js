// Göreli /ws bağlantısı ve otomatik yeniden bağlanma yöneticisi

const KEEPALIVE_MOVE_MS = 10000;
const RECV_TIMEOUT_MS = 15000;
const WATCHDOG_TICK_MS = 500;
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 5000];
const RESUME_STORAGE_KEY = 'kahvehane_resume_token';

function loadResumeToken() {
  try {
    const tok = sessionStorage.getItem(RESUME_STORAGE_KEY);
    if (typeof tok === 'string' && /^[0-9a-f]{1,64}$/i.test(tok)) {
      return tok;
    }
  } catch {
    // Depolama erişilemezse yok say
  }
  return null;
}

function saveResumeToken(tok) {
  if (typeof tok !== 'string' || !tok) return;
  try {
    sessionStorage.setItem(RESUME_STORAGE_KEY, tok);
  } catch {
    // Depolama yazılamazsa yok say
  }
}

function clearResumeToken() {
  try {
    sessionStorage.removeItem(RESUME_STORAGE_KEY);
  } catch {
    // Depolama erişilemezse yok say
  }
}

export function createNetClient(handlers) {
  let ws = null;
  let playerName = '';
  let started = false;
  let replaced = false;
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let watchdogTimer = null;
  let myId = null;
  let resumeToken = loadResumeToken();
  let lastMove = null;
  let lastMoveSentAt = 0;
  let lastRecvAt = 0;

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        lastRecvAt = Date.now();
        if (ws && ws.readyState === WebSocket.OPEN && lastMove) {
          send(lastMove);
        }
      }
    });
  }

  function buildWsUrl() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function clearWatchdog() {
    if (watchdogTimer !== null) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
  }

  function startWatchdog(socket) {
    clearWatchdog();
    watchdogTimer = setInterval(() => {
      if (replaced || ws !== socket || socket.readyState !== WebSocket.OPEN) return;
      const now = Date.now();
      const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';

      // Arka planda zamanlayıcılar kısıldığı için yalnızca sekme görünürken zaman aşımı kontrol et
      if (!isHidden && now - lastRecvAt >= RECV_TIMEOUT_MS) {
        clearWatchdog();
        ws = null;
        try {
          socket.close();
        } catch {
          // Kapatma hatasını yok say
        }
        handlers.onDisconnected?.();
        scheduleReconnect();
        return;
      }

      // Hareketsizken 10 sn'de bir son konumla move gönder (bağlantıyı canlı tut)
      if (lastMove && now - lastMoveSentAt >= KEEPALIVE_MOVE_MS) {
        send(lastMove);
      }
    }, WATCHDOG_TICK_MS);
  }

  function scheduleReconnect() {
    if (!started || replaced || reconnectTimer !== null) return;
    const delay =
      RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      openSocket();
    }, delay);
  }

  function openSocket() {
    if (!started || replaced) return;
    clearReconnectTimer();
    clearWatchdog();

    let socket;
    try {
      socket = new WebSocket(buildWsUrl());
    } catch {
      handlers.onDisconnected?.();
      scheduleReconnect();
      return;
    }
    ws = socket;

    socket.addEventListener('open', () => {
      if (ws !== socket) return;
      const now = Date.now();
      myId = null;
      lastMove = null;
      lastMoveSentAt = now;
      lastRecvAt = now;
      startWatchdog(socket);
      handlers.onConnected?.();
      const joinPayload = resumeToken
        ? { t: 'join', name: playerName, resume: resumeToken }
        : { t: 'join', name: playerName };
      send(joinPayload);
    });

    socket.addEventListener('message', (event) => {
      if (ws !== socket) return;
      lastRecvAt = Date.now();
      if (typeof event.data !== 'string') return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;

      if (msg.t === 'replaced') {
        replaced = true;
        started = false;
        resumeToken = null;
        clearResumeToken();
        clearReconnectTimer();
        clearWatchdog();
        ws = null;
        handlers.onReplaced?.();
        try {
          socket.close();
        } catch {
          // Kapatma hatasını yok say
        }
        return;
      }

      if (msg.t === 'welcome') {
        reconnectAttempt = 0;
        myId = msg.id;
        if (typeof msg.resume === 'string' && msg.resume) {
          resumeToken = msg.resume;
          saveResumeToken(msg.resume);
        }
        lastMove = {
          t: 'move',
          x: msg.x,
          z: msg.z,
          ry: msg.ry || 0,
          anim: 'idle',
        };
        lastMoveSentAt = Date.now();
      } else if (msg.t === 'punched' && myId && msg.to === myId && lastMove) {
        lastMove = { ...lastMove, x: msg.x, z: msg.z };
      }

      handlers.onMessage?.(msg);
    });

    socket.addEventListener('close', () => {
      if (ws !== socket || replaced) return;
      clearWatchdog();
      ws = null;
      handlers.onDisconnected?.();
      scheduleReconnect();
    });

    socket.addEventListener('error', () => {
      // Kapanış olayı reconnect akışını tetikler
    });
  }

  function connect(name) {
    playerName = name;
    started = true;
    replaced = false;
    reconnectAttempt = 0;
    openSocket();
  }

  function send(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      if (payload && payload.t === 'move') {
        lastMove = {
          t: 'move',
          x: payload.x,
          z: payload.z,
          ry: payload.ry,
          anim: payload.anim,
        };
        lastMoveSentAt = Date.now();
      }
      ws.send(JSON.stringify(payload));
    }
  }

  return { connect, send };
}
