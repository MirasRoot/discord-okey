// Göreli /ws bağlantısı ve otomatik yeniden bağlanma yöneticisi

export function createNetClient(handlers) {
  let ws = null;
  let playerName = '';
  let started = false;
  let reconnectTimer = null;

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

    try {
      ws = new WebSocket(buildWsUrl());
    } catch {
      handlers.onDisconnected?.();
      scheduleReconnect();
      return;
    }

    ws.addEventListener('open', () => {
      handlers.onConnected?.();
      send({ t: 'join', name: playerName });
    });

    ws.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
      handlers.onMessage?.(msg);
    });

    ws.addEventListener('close', () => {
      ws = null;
      handlers.onDisconnected?.();
      scheduleReconnect();
    });

    ws.addEventListener('error', () => {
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
      ws.send(JSON.stringify(payload));
    }
  }

  return { connect, send };
}
