// Göreli /ws bağlantısı ve otomatik yeniden bağlanma yöneticisi

const KEEPALIVE_MOVE_MS = 10000;
const RECV_TIMEOUT_MS = 6000;
const WATCHDOG_TICK_MS = 500;

export function createNetClient(handlers) {
  let ws = null;
  let playerName = '';
  let started = false;
  let reconnectTimer = null;
  let watchdogTimer = null;
  let myId = null;
  let lastMove = null;
  let lastMoveSentAt = 0;
  let lastRecvAt = 0;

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
      if (ws !== socket || socket.readyState !== WebSocket.OPEN) return;
      const now = Date.now();

      // 6 sn hiç mesaj gelmezse soketi kapatıp yeniden bağlanmayı tetikle
      if (now - lastRecvAt >= RECV_TIMEOUT_MS) {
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
    if (!started || reconnectTimer !== null) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      openSocket();
    }, 2000);
  }

  function openSocket() {
    if (!started) return;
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
      send({ t: 'join', name: playerName });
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

      if (msg.t === 'welcome') {
        myId = msg.id;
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
      if (ws !== socket) return;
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
