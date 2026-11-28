// Göreli /ws bağlantısı ve otomatik yeniden bağlanma yöneticisi

const KEEPALIVE_MOVE_MS = 10000;
const RECV_TIMEOUT_MS = 15000;
const WATCHDOG_TICK_MS = 500;
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 5000];
export const DISCORD_JOIN_RETRY_DELAYS_MS = [2000, 4000];
export const DISCORD_CONNECT_RETRY_DELAYS_MS = [1000, 2000];
export const DISCORD_RECONNECT_JOIN_ERROR_MAX_ATTEMPTS = 5;
const RESUME_STORAGE_KEY = 'kahvehane_resume_token';
const DISCORD_RESUME_STORAGE_PREFIX = 'kahvehane_resume_token_d:';
const PERMANENT_JOIN_ERROR_MESSAGES = new Set([
  'Oda dolu.',
  'Bu sunucu yalnız Discord üzerinden açılır.',
  'Discord etkinliğinden ayrıldığın için bağlantın kapatıldı.',
  'Discord doğrulaması başarısız.',
]);

export function isPermanentJoinError(mesaj, msg = null) {
  if (msg && (msg.fatal === true || msg.kalici === true)) {
    return true;
  }
  if (typeof mesaj !== 'string') {
    return false;
  }
  return PERMANENT_JOIN_ERROR_MESSAGES.has(mesaj.trim());
}

export function getNextRetryDelay(attempt, delays) {
  if (!Array.isArray(delays) || !Number.isInteger(attempt) || attempt < 1) {
    return null;
  }
  const idx = attempt - 1;
  if (idx >= delays.length) {
    return null;
  }
  const delay = delays[idx];
  return typeof delay === 'number' && Number.isFinite(delay) && delay >= 0 ? delay : null;
}

function loadResumeToken(storageKey) {
  try {
    const tok = sessionStorage.getItem(storageKey);
    if (typeof tok === 'string' && /^[0-9a-f]{1,64}$/i.test(tok)) {
      return tok;
    }
  } catch {
    // Depolama erişilemezse yok say
  }
  return null;
}

function saveResumeToken(storageKey, tok) {
  if (typeof tok !== 'string' || !tok) return;
  try {
    sessionStorage.setItem(storageKey, tok);
  } catch {
    // Depolama yazılamazsa yok say
  }
}

function clearResumeToken(storageKey) {
  try {
    sessionStorage.removeItem(storageKey);
  } catch {
    // Depolama erişilemezse yok say
  }
}

export function createNetClient(handlers) {
  let ws = null;
  let mode = 'web';
  let playerName = '';
  let discordAuth = null;
  let resumeStorageKey = RESUME_STORAGE_KEY;
  let started = false;
  let replaced = false;
  let hasWelcomed = false;
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let joinErrorCount = 0;
  let initialConnectErrorCount = 0;
  let watchdogTimer = null;
  let myId = null;
  let resumeToken = loadResumeToken(resumeStorageKey);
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

  function handleSocketFailure() {
    clearWatchdog();
    ws = null;
    if (mode === 'discord' && !hasWelcomed) {
      initialConnectErrorCount += 1;
      const retryDelay = getNextRetryDelay(
        initialConnectErrorCount,
        DISCORD_CONNECT_RETRY_DELAYS_MS
      );
      if (retryDelay !== null) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          openSocket();
        }, retryDelay);
      } else {
        started = false;
        handlers.onJoinError?.('', {
          retrying: false,
          fatal: true,
          step: 'server',
          attempt: initialConnectErrorCount,
        });
      }
      return;
    }
    handlers.onDisconnected?.();
    scheduleReconnect();
  }

  function startWatchdog(socket) {
    clearWatchdog();
    watchdogTimer = setInterval(() => {
      if (replaced || ws !== socket || socket.readyState !== WebSocket.OPEN) return;
      const now = Date.now();
      const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const allowHiddenTimeout = mode === 'discord' && !hasWelcomed;

      // Arka planda zamanlayıcılar kısıldığı için normalde yalnız sekme görünürken kontrol et;
      // ilk Discord katılımı tamamlanmadıysa arka planda da takılı kalmasın.
      if ((!isHidden || allowHiddenTimeout) && now - lastRecvAt >= RECV_TIMEOUT_MS) {
        clearWatchdog();
        ws = null;
        try {
          socket.close();
        } catch {
          // Kapatma hatasını yok say
        }
        handleSocketFailure();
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
      handleSocketFailure();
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
      let joinPayload;
      if (mode === 'discord' && discordAuth) {
        joinPayload = {
          t: 'join',
          mode: 'discord',
          access_token: discordAuth.accessToken,
          instance_id: discordAuth.instanceId,
        };
        if (resumeToken) {
          joinPayload.resume = resumeToken;
        }
      } else {
        joinPayload = resumeToken
          ? { t: 'join', name: playerName, resume: resumeToken }
          : { t: 'join', name: playerName };
      }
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
        clearResumeToken(resumeStorageKey);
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

      if (msg.t === 'join_hata') {
        const mesaj = typeof msg.mesaj === 'string' ? msg.mesaj : '';
        if (mode === 'discord') {
          clearWatchdog();
          clearReconnectTimer();
          ws = null;
          try {
            socket.close();
          } catch {
            // Kapatma hatasını yok say
          }
          if (isPermanentJoinError(mesaj, msg)) {
            started = false;
            handlers.onJoinError?.(mesaj, {
              retrying: false,
              fatal: true,
              step: 'server',
              attempt: joinErrorCount + 1,
            });
            return;
          }
          if (hasWelcomed) {
            // Oyun içi yeniden bağlanmada geçici join_hata: art arda en fazla 5 deneme, sonra fatal
            joinErrorCount += 1;
            if (joinErrorCount >= DISCORD_RECONNECT_JOIN_ERROR_MAX_ATTEMPTS) {
              started = false;
              handlers.onJoinError?.(mesaj, {
                retrying: false,
                fatal: true,
                step: 'server',
                attempt: joinErrorCount,
              });
              return;
            }
            handlers.onDisconnected?.();
            handlers.onJoinError?.(mesaj, {
              retrying: true,
              fatal: false,
              step: 'server',
              attempt: joinErrorCount,
            });
            scheduleReconnect();
            return;
          }
          joinErrorCount += 1;
          const retryDelay = getNextRetryDelay(joinErrorCount, DISCORD_JOIN_RETRY_DELAYS_MS);
          if (retryDelay !== null) {
            handlers.onJoinError?.(mesaj, {
              retrying: true,
              fatal: false,
              step: 'server',
              attempt: joinErrorCount,
            });
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              openSocket();
            }, retryDelay);
          } else {
            started = false;
            handlers.onJoinError?.(mesaj, {
              retrying: false,
              fatal: true,
              step: 'server',
              attempt: joinErrorCount,
            });
          }
          return;
        }
        // Web modu: sunucu join'i reddetti (ör. web modu kapalı); yeniden bağlanma döngüsüne girme
        started = false;
        clearWatchdog();
        clearReconnectTimer();
        ws = null;
        try {
          socket.close();
        } catch {
          // Kapatma hatasını yok say
        }
        handlers.onJoinError?.(mesaj, { retrying: false, fatal: true, step: 'server' });
        return;
      }

      if (msg.t === 'welcome') {
        hasWelcomed = true;
        reconnectAttempt = 0;
        joinErrorCount = 0;
        initialConnectErrorCount = 0;
        myId = msg.id;
        if (typeof msg.resume === 'string' && msg.resume) {
          resumeToken = msg.resume;
          saveResumeToken(resumeStorageKey, msg.resume);
        }
        lastMove = {
          t: 'move',
          x: msg.x,
          z: msg.z,
          ry: msg.ry || 0,
          anim: 'idle',
        };
        lastMoveSentAt = Date.now();
        handlers.onConnected?.();
      } else if (msg.t === 'punched' && myId && msg.to === myId && lastMove) {
        lastMove = { ...lastMove, x: msg.x, z: msg.z };
      }

      handlers.onMessage?.(msg);
    });

    socket.addEventListener('close', () => {
      if (ws !== socket || replaced) return;
      handleSocketFailure();
    });

    socket.addEventListener('error', () => {
      // Kapanış olayı reconnect akışını tetikler
    });
  }

  function connect(name) {
    mode = 'web';
    discordAuth = null;
    playerName = name;
    resumeStorageKey = RESUME_STORAGE_KEY;
    resumeToken = loadResumeToken(resumeStorageKey);
    started = true;
    replaced = false;
    hasWelcomed = false;
    reconnectAttempt = 0;
    joinErrorCount = 0;
    initialConnectErrorCount = 0;
    openSocket();
  }

  function connectDiscord({ accessToken, instanceId }) {
    mode = 'discord';
    playerName = '';
    discordAuth = { accessToken, instanceId };
    resumeStorageKey = `${DISCORD_RESUME_STORAGE_PREFIX}${instanceId}`;
    resumeToken = loadResumeToken(resumeStorageKey);
    started = true;
    replaced = false;
    hasWelcomed = false;
    reconnectAttempt = 0;
    joinErrorCount = 0;
    initialConnectErrorCount = 0;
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

  function notifyParticipantsChanged() {
    // Yalnız Discord modunda, welcome alındıktan sonra içeriksiz ipucu gönder
    if (mode !== 'discord' || !myId || replaced) return;
    send({ t: 'katilimci_degisti' });
  }

  return { connect, connectDiscord, send, notifyParticipantsChanged };
}
