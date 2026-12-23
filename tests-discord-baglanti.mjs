import assert from 'node:assert/strict';
import {
  DISCORD_READY_MAX_ATTEMPTS,
  DISCORD_READY_TIMEOUT_MS,
  DISCORD_STEPS,
  DiscordStepError,
  TOKEN_RETRY_DELAYS_MS,
  fetchTokenWithRetry,
  initDiscordSdkWithRetry,
} from './client/src/discord.js';
import {
  DISCORD_ERROR_MESSAGES,
  DISCORD_FALLBACK_ERROR,
  getDiscordErrorMessage,
} from './client/src/ui.js';
import {
  DISCORD_CONNECT_RETRY_DELAYS_MS,
  DISCORD_JOIN_RETRY_DELAYS_MS,
  DISCORD_RECONNECT_JOIN_ERROR_MAX_ATTEMPTS,
  createNetClient,
  getNextRetryDelay,
  isPermanentJoinError,
} from './client/src/net.js';

const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

test('SDK ready zaman aşımı 30 sn ve en fazla 2 deneme', () => {
  assert.equal(DISCORD_READY_TIMEOUT_MS, 30000);
  assert.equal(DISCORD_READY_MAX_ATTEMPTS, 2);
});

test('initDiscordSdkWithRetry: ilk denemede başarılı olursa tekrar etmez', async () => {
  let created = 0;
  let retries = 0;
  const firstSdk = {
    id: 'sdk-1',
    ready: () => Promise.resolve(),
  };

  const result = await initDiscordSdkWithRetry({
    createSdk: () => {
      created += 1;
      return firstSdk;
    },
    timeoutMs: 50,
    maxAttempts: 2,
    onRetry: () => {
      retries += 1;
    },
  });

  assert.equal(created, 1);
  assert.equal(retries, 0);
  assert.equal(result.attempts, 1);
  assert.equal(result.sdk, firstSdk);
});

test('initDiscordSdkWithRetry: ilk deneme hata verirse yeni SDK örneğiyle 1 kez sessizce tekrar eder', async () => {
  const instances = [];
  const retryAttempts = [];

  const result = await initDiscordSdkWithRetry({
    createSdk: () => {
      const idx = instances.length + 1;
      const sdk = {
        id: `sdk-${idx}`,
        ready: () =>
          idx === 1 ? Promise.reject(new Error('geçici hata')) : Promise.resolve(),
      };
      instances.push(sdk);
      return sdk;
    },
    timeoutMs: 50,
    maxAttempts: 2,
    retryDelayMs: 5,
    onRetry: (attempt) => {
      retryAttempts.push(attempt);
    },
  });

  assert.equal(instances.length, 2);
  assert.notEqual(instances[0], instances[1]);
  assert.deepEqual(retryAttempts, [1]);
  assert.equal(result.attempts, 2);
  assert.equal(result.sdk, instances[1]);
});

test('initDiscordSdkWithRetry: ilk deneme zaman aşımına uğrarsa yeni SDK örneğiyle ikinci denemede kurtarır', async () => {
  let created = 0;
  const secondSdk = {
    id: 'sdk-2',
    ready: () => Promise.resolve(),
  };

  const result = await initDiscordSdkWithRetry({
    createSdk: () => {
      created += 1;
      if (created === 1) {
        return {
          id: 'sdk-1',
          ready: () => new Promise(() => {}),
        };
      }
      return secondSdk;
    },
    timeoutMs: 20,
    maxAttempts: 2,
  });

  assert.equal(created, 2);
  assert.equal(result.attempts, 2);
  assert.equal(result.sdk, secondSdk);
});

test('initDiscordSdkWithRetry: createSdk ilk denemede senkron fırlatırsa ikinci denemede kurtarır', async () => {
  let created = 0;
  const secondSdk = {
    id: 'sdk-2',
    ready: () => Promise.resolve(),
  };

  const result = await initDiscordSdkWithRetry({
    createSdk: () => {
      created += 1;
      if (created === 1) {
        throw new Error('ilk kurulum hatası');
      }
      return secondSdk;
    },
    timeoutMs: 50,
    maxAttempts: 2,
  });

  assert.equal(created, 2);
  assert.equal(result.attempts, 2);
  assert.equal(result.sdk, secondSdk);
});

test('initDiscordSdkWithRetry: iki deneme de reddedilirse ready adımıyla DiscordStepError fırlatır', async () => {
  let created = 0;

  await assert.rejects(
    () =>
      initDiscordSdkWithRetry({
        createSdk: () => {
          created += 1;
          return {
            id: `sdk-${created}`,
            ready: () => Promise.reject(new Error(`başarısız-${created}`)),
          };
        },
        timeoutMs: 50,
        maxAttempts: 2,
      }),
    (err) => {
      assert.ok(err instanceof DiscordStepError);
      assert.equal(err.step, DISCORD_STEPS.READY);
      return true;
    }
  );

  assert.equal(created, 2);
});

test('initDiscordSdkWithRetry: iki deneme de zaman aşımına uğrarsa ready adımıyla DiscordStepError fırlatır', async () => {
  let created = 0;

  await assert.rejects(
    () =>
      initDiscordSdkWithRetry({
        createSdk: () => {
          created += 1;
          return {
            id: `sdk-${created}`,
            ready: () => new Promise(() => {}),
          };
        },
        timeoutMs: 15,
        maxAttempts: 2,
      }),
    (err) => {
      assert.ok(err instanceof DiscordStepError);
      assert.equal(err.step, DISCORD_STEPS.READY);
      return true;
    }
  );

  assert.equal(created, 2);
});

test('initDiscordSdkWithRetry: onRetry hata fırlatsa bile ikinci deneme çalışır', async () => {
  let created = 0;
  const result = await initDiscordSdkWithRetry({
    createSdk: () => {
      created += 1;
      return {
        ready: () => (created === 1 ? Promise.reject(new Error('ilk')) : Promise.resolve()),
      };
    },
    timeoutMs: 50,
    maxAttempts: 2,
    onRetry: () => {
      throw new Error('loglayıcı hatası');
    },
  });

  assert.equal(created, 2);
  assert.equal(result.attempts, 2);
});

test('getNextRetryDelay: bağlantı ve katılım gecikme dizilerini ve sınırları doğru döner', () => {
  assert.equal(getNextRetryDelay(1, DISCORD_CONNECT_RETRY_DELAYS_MS), 1000);
  assert.equal(getNextRetryDelay(2, DISCORD_CONNECT_RETRY_DELAYS_MS), 2000);
  assert.equal(getNextRetryDelay(3, DISCORD_CONNECT_RETRY_DELAYS_MS), null);

  assert.equal(getNextRetryDelay(1, DISCORD_JOIN_RETRY_DELAYS_MS), 2000);
  assert.equal(getNextRetryDelay(2, DISCORD_JOIN_RETRY_DELAYS_MS), 4000);
  assert.equal(getNextRetryDelay(3, DISCORD_JOIN_RETRY_DELAYS_MS), null);

  assert.equal(getNextRetryDelay(0, DISCORD_JOIN_RETRY_DELAYS_MS), null);
  assert.equal(getNextRetryDelay(-1, DISCORD_JOIN_RETRY_DELAYS_MS), null);
  assert.equal(getNextRetryDelay(1.5, DISCORD_JOIN_RETRY_DELAYS_MS), null);
  assert.equal(getNextRetryDelay(1, []), null);
  assert.equal(getNextRetryDelay(1, null), null);
});

test('getDiscordErrorMessage: her adımı kısa ve anlaşılır Türkçe mesaja eşler', () => {
  assert.equal(getDiscordErrorMessage(DISCORD_STEPS.READY), 'Discord hazır değil');
  assert.equal(getDiscordErrorMessage(DISCORD_STEPS.AUTHORIZE), 'Yetki verilmedi');
  assert.equal(
    getDiscordErrorMessage(DISCORD_STEPS.TOKEN),
    'Sunucuya bağlanılamadı (token)'
  );
  assert.equal(
    getDiscordErrorMessage(DISCORD_STEPS.SERVER),
    'Oyun sunucusuna bağlanılamadı'
  );
});

test('getDiscordErrorMessage: DiscordStepError nesnelerinde teknik ayrıntı, URL veya sır sızdırmaz', () => {
  const readyErr = new DiscordStepError(
    DISCORD_STEPS.READY,
    'iframe timeout https://internal.example.com/frame?token=secret123'
  );
  const authErr = new DiscordStepError(
    DISCORD_STEPS.AUTHORIZE,
    'OAuth2 denied client_secret=abc https://discord.com/api'
  );
  const tokenErr = new DiscordStepError(
    DISCORD_STEPS.TOKEN,
    'HTTP 502 https://api.internal/api/token Bearer eyJ123'
  );
  const serverErr = new DiscordStepError(
    DISCORD_STEPS.SERVER,
    'wss://game.internal/ws ECONNREFUSED'
  );

  assert.equal(getDiscordErrorMessage(readyErr), 'Discord hazır değil');
  assert.equal(getDiscordErrorMessage(authErr), 'Yetki verilmedi');
  assert.equal(getDiscordErrorMessage(tokenErr), 'Sunucuya bağlanılamadı (token)');
  assert.equal(getDiscordErrorMessage(serverErr), 'Oyun sunucusuna bağlanılamadı');
});

test('getDiscordErrorMessage: bilinmeyen veya düz hatalarda güvenli varsayılan mesaj döner', () => {
  const rawErr = new Error('https://secret.host/api/token?code=99999');
  assert.equal(getDiscordErrorMessage(rawErr), DISCORD_FALLBACK_ERROR);
  assert.equal(getDiscordErrorMessage('bilinmeyen_adim'), DISCORD_FALLBACK_ERROR);
  assert.equal(getDiscordErrorMessage(null), DISCORD_FALLBACK_ERROR);
  assert.equal(getDiscordErrorMessage(undefined), DISCORD_FALLBACK_ERROR);
  assert.equal(getDiscordErrorMessage({}), DISCORD_FALLBACK_ERROR);

  for (const msg of [...Object.values(DISCORD_ERROR_MESSAGES), DISCORD_FALLBACK_ERROR]) {
    assert.ok(!/https?:\/\/|wss?:\/\/|Bearer\s|token=|secret/i.test(msg));
  }
});

test('initDiscordSdkWithRetry: başarısız deneme sonrası gelen gecikmeli READY eski SDK dinleyicisini tetiklemez, close() çağrılmaz', async () => {
  const hadWindow = 'window' in globalThis;
  const origWindow = globalThis.window;
  const messageListeners = new Set();
  globalThis.window = {
    addEventListener(type, fn) {
      if (type === 'message') messageListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'message') messageListeners.delete(fn);
    },
    dispatchMessage(event) {
      for (const listener of [...messageListeners]) {
        listener(event);
      }
    },
  };

  let closeCalled = 0;
  let busCleared = 0;
  let onRetrySnapshot = null;
  const sdks = [];

  function createEventBus() {
    const listeners = new Map();
    return {
      on(event, fn) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
      },
      emit(event, payload) {
        const set = listeners.get(event);
        if (!set) return;
        for (const fn of [...set]) {
          fn(payload);
        }
      },
      removeAllListeners() {
        busCleared += 1;
        listeners.clear();
      },
      listenerCount(event) {
        return listeners.get(event)?.size ?? 0;
      },
    };
  }

  try {
    const result = await initDiscordSdkWithRetry({
      createSdk: () => {
        const idx = sdks.length + 1;
        const eventBus = createEventBus();
        let handleMessageCalls = 0;
        let readyEventCalls = 0;
        let readyResolved = false;

        const handleMessage = (ev) => {
          handleMessageCalls += 1;
          if (ev?.data?.evt === 'READY') {
            eventBus.emit('READY', ev.data);
          }
        };
        globalThis.window.addEventListener('message', handleMessage);

        const pendingCommands = new Map([['nonce-1', { resolve() {}, reject() {} }]]);
        const sdk = {
          id: `sdk-${idx}`,
          handleMessage,
          pendingCommands,
          eventBus,
          get handleMessageCalls() {
            return handleMessageCalls;
          },
          get readyEventCalls() {
            return readyEventCalls;
          },
          get readyResolved() {
            return readyResolved;
          },
          close() {
            closeCalled += 1;
          },
          ready() {
            const p = new Promise((resolve) => {
              eventBus.on('READY', () => {
                readyEventCalls += 1;
                readyResolved = true;
                resolve();
              });
            });
            if (idx === 2) {
              queueMicrotask(() => {
                globalThis.window.dispatchMessage({ data: { evt: 'READY', attempt: 2 } });
              });
            }
            return p;
          },
        };
        sdks.push(sdk);
        return sdk;
      },
      timeoutMs: 20,
      maxAttempts: 2,
      onRetry: () => {
        // İlk deneme başarısız olduktan hemen sonra gelen gecikmeli READY (hem window hem eventBus üzerinden)
        globalThis.window.dispatchMessage({ data: { evt: 'READY', attempt: 1, delayed: true } });
        sdks[0].eventBus.emit('READY', { evt: 'READY', attempt: 1, delayed: true });
        onRetrySnapshot = {
          handleMessageCalls: sdks[0].handleMessageCalls,
          readyEventCalls: sdks[0].readyEventCalls,
          readyResolved: sdks[0].readyResolved,
        };
      },
    });

    assert.equal(sdks.length, 2);
    assert.equal(result.sdk, sdks[1]);
    assert.equal(closeCalled, 0);
    assert.equal(busCleared, 1);
    assert.equal(sdks[0].pendingCommands.size, 0);
    assert.equal(sdks[1].pendingCommands.size, 1);
    assert.equal(messageListeners.has(sdks[0].handleMessage), false);
    assert.equal(messageListeners.has(sdks[1].handleMessage), true);

    // Başarısız ilk denemeden hemen sonra gelen gecikmeli READY eski SDK'yı tetiklememiş olmalı
    assert.deepEqual(onRetrySnapshot, {
      handleMessageCalls: 0,
      readyEventCalls: 0,
      readyResolved: false,
    });
    assert.equal(sdks[0].handleMessageCalls, 0);
    assert.equal(sdks[0].readyEventCalls, 0);
    assert.equal(sdks[0].readyResolved, false);
    assert.equal(sdks[0].eventBus.listenerCount('READY'), 0);
    assert.equal(sdks[1].handleMessageCalls, 1);
    assert.equal(sdks[1].readyEventCalls, 1);
    assert.equal(sdks[1].readyResolved, true);
    assert.equal(sdks[1].eventBus.listenerCount('READY'), 1);

    // İkinci deneme tamamlandıktan sonra gelen ek gecikmeli READY de eski SDK'yı tetiklemez
    globalThis.window.dispatchMessage({ data: { evt: 'READY', attempt: 1, delayed: true } });
    sdks[0].eventBus.emit('READY', { evt: 'READY', attempt: 1, delayed: true });
    await Promise.resolve();

    assert.equal(sdks[0].handleMessageCalls, 0);
    assert.equal(sdks[0].readyEventCalls, 0);
    assert.equal(sdks[0].readyResolved, false);
    assert.equal(sdks[1].handleMessageCalls, 2);
    assert.equal(sdks[1].readyEventCalls, 2);
  } finally {
    if (hadWindow) globalThis.window = origWindow;
    else delete globalThis.window;
  }
});

test('isPermanentJoinError: kalıcı ve geçici join_hata mesajlarını doğru ayırır', () => {
  assert.equal(isPermanentJoinError('Oda dolu.'), true);
  assert.equal(isPermanentJoinError('Bu sunucu yalnız Discord üzerinden açılır.'), true);
  assert.equal(
    isPermanentJoinError('Discord etkinliğinden ayrıldığın için bağlantın kapatıldı.'),
    true
  );
  assert.equal(
    isPermanentJoinError('Discord doğrulaması başarısız.', { kalici: true }),
    true
  );
  assert.equal(isPermanentJoinError('Herhangi bir hata', { kalici: true }), true);
  assert.equal(isPermanentJoinError('Herhangi bir hata', { fatal: true }), true);

  assert.equal(
    isPermanentJoinError('Discord doğrulaması başarısız.', { kalici: false }),
    false
  );
  assert.equal(isPermanentJoinError('Discord doğrulaması başarısız.'), false);
  assert.equal(isPermanentJoinError(''), false);
  assert.equal(isPermanentJoinError(null), false);
});

function withFakeNetEnv(fn) {
  const hadWindow = 'window' in globalThis;
  const origWindow = globalThis.window;
  const hadWebSocket = 'WebSocket' in globalThis;
  const origWebSocket = globalThis.WebSocket;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;

  const sockets = [];
  class FakeWebSocket {
    static OPEN = 1;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = FakeWebSocket.OPEN;
      this.listeners = new Map();
      this.sent = [];
      sockets.push(this);
    }
    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(listener);
    }
    send(data) {
      this.sent.push(JSON.parse(data));
    }
    close() {
      this.readyState = FakeWebSocket.CLOSED;
    }
    emit(type, ev = {}) {
      const set = this.listeners.get(type);
      if (!set) return;
      for (const listener of [...set]) listener(ev);
    }
  }

  let nextTimerId = 1;
  const pendingTimeouts = new Map();
  globalThis.window = {
    location: { protocol: 'https:', host: 'example.com' },
  };
  globalThis.WebSocket = FakeWebSocket;
  globalThis.setTimeout = (cb, ms) => {
    const id = nextTimerId++;
    pendingTimeouts.set(id, { fn: cb, ms });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    pendingTimeouts.delete(id);
  };
  globalThis.setInterval = () => nextTimerId++;
  globalThis.clearInterval = () => {};

  const flushNextTimeout = () => {
    const first = pendingTimeouts.entries().next();
    assert.ok(!first.done, 'bekleyen reconnect zamanlayıcısı olmalı');
    const [id, entry] = first.value;
    pendingTimeouts.delete(id);
    entry.fn();
  };

  try {
    fn({ sockets, pendingTimeouts, flushNextTimeout });
  } finally {
    if (hadWindow) globalThis.window = origWindow;
    else delete globalThis.window;
    if (hadWebSocket) globalThis.WebSocket = origWebSocket;
    else delete globalThis.WebSocket;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
}

test('createNetClient (Discord): onConnected yalnız welcome alınınca çağrılır; geçici join_hata yeniden dener, kalıcı hata fatal olur', () => {
  withFakeNetEnv(({ sockets, pendingTimeouts, flushNextTimeout }) => {
    const joinErrors = [];
    let connectCount = 0;
    let disconnectCount = 0;
    const net = createNetClient({
      onConnected() {
        connectCount += 1;
      },
      onDisconnected() {
        disconnectCount += 1;
      },
      onJoinError(mesaj, info) {
        joinErrors.push({ mesaj, info });
      },
    });

    net.connectDiscord({ accessToken: 'tok-1', instanceId: 'inst-1' });
    assert.equal(sockets.length, 1);

    // Soket açılınca join gider ama welcome gelmeden onConnected çağrılmaz
    sockets[0].emit('open');
    assert.equal(sockets[0].sent.length, 1);
    assert.equal(sockets[0].sent[0].t, 'join');
    assert.equal(connectCount, 0);

    // Welcome gelince onConnected çağrılır -> hasWelcomed = true
    sockets[0].emit('message', {
      data: JSON.stringify({ t: 'welcome', id: 'p1', x: 0, z: 0, ry: 0, resume: 'abcd1234' }),
    });
    assert.equal(connectCount, 1);

    // Oyun içi bağlantı kopar -> yeniden bağlanma planlanır
    sockets[0].emit('close');
    assert.equal(disconnectCount, 1);

    // 4 kez üst üste geçici join_hata gelse bile fatal olmaz, yeniden bağlanma sürer ve bant yanıp sönmez
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      flushNextTimeout();
      const sock = sockets[sockets.length - 1];
      sock.emit('open');
      assert.equal(connectCount, 1);
      sock.emit('message', {
        data: JSON.stringify({
          t: 'join_hata',
          mesaj: 'Discord doğrulaması başarısız.',
          kalici: false,
        }),
      });
      const lastErr = joinErrors[joinErrors.length - 1];
      assert.equal(lastErr.mesaj, 'Discord doğrulaması başarısız.');
      assert.equal(lastErr.info.retrying, true);
      assert.equal(lastErr.info.fatal, false);
      assert.equal(lastErr.info.attempt, attempt);
      assert.equal(pendingTimeouts.size, 1);
    }

    // Kalıcı hata gelince yeniden bağlanma durur ve fatal: true döner
    flushNextTimeout();
    const lastSock = sockets[sockets.length - 1];
    lastSock.emit('open');
    lastSock.emit('message', {
      data: JSON.stringify({ t: 'join_hata', mesaj: 'Oda dolu.', kalici: true }),
    });
    const fatalErr = joinErrors[joinErrors.length - 1];
    assert.equal(fatalErr.mesaj, 'Oda dolu.');
    assert.equal(fatalErr.info.retrying, false);
    assert.equal(fatalErr.info.fatal, true);
    assert.equal(pendingTimeouts.size, 0);
  });
});

test('createNetClient (Discord): hasWelcomed dalında art arda 5 geçici join_hata sonrası fatal olur ve welcome sayacı sıfırlar', () => {
  assert.equal(DISCORD_RECONNECT_JOIN_ERROR_MAX_ATTEMPTS, 5);
  withFakeNetEnv(({ sockets, pendingTimeouts, flushNextTimeout }) => {
    const joinErrors = [];
    let connectCount = 0;
    const net = createNetClient({
      onConnected() {
        connectCount += 1;
      },
      onJoinError(mesaj, info) {
        joinErrors.push({ mesaj, info });
      },
    });

    net.connectDiscord({ accessToken: 'tok-2', instanceId: 'inst-2' });
    sockets[0].emit('open');
    sockets[0].emit('message', {
      data: JSON.stringify({ t: 'welcome', id: 'p1', x: 0, z: 0, ry: 0 }),
    });
    assert.equal(connectCount, 1);

    // Kopma -> 3 geçici join_hata, ardından welcome ile sayaç sıfırlanır
    sockets[0].emit('close');
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      flushNextTimeout();
      const sock = sockets[sockets.length - 1];
      sock.emit('open');
      sock.emit('message', {
        data: JSON.stringify({
          t: 'join_hata',
          mesaj: 'Discord doğrulaması başarısız.',
          kalici: false,
        }),
      });
      const err = joinErrors[joinErrors.length - 1];
      assert.equal(err.mesaj, 'Discord doğrulaması başarısız.');
      assert.equal(err.info.attempt, attempt);
      assert.equal(err.info.retrying, true);
      assert.equal(err.info.fatal, false);
    }

    flushNextTimeout();
    const recoveredSock = sockets[sockets.length - 1];
    recoveredSock.emit('open');
    assert.equal(connectCount, 1);
    recoveredSock.emit('message', {
      data: JSON.stringify({ t: 'welcome', id: 'p1', x: 0, z: 0, ry: 0 }),
    });
    assert.equal(connectCount, 2);

    // Tekrar kopma -> sayaç sıfırlandığı için ilk 4 deneme retry, 5. deneme fatal olur
    recoveredSock.emit('close');
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      flushNextTimeout();
      const sock = sockets[sockets.length - 1];
      sock.emit('open');
      sock.emit('message', {
        data: JSON.stringify({
          t: 'join_hata',
          mesaj: 'Discord doğrulaması başarısız.',
          kalici: false,
        }),
      });
      const err = joinErrors[joinErrors.length - 1];
      assert.equal(err.mesaj, 'Discord doğrulaması başarısız.');
      assert.equal(err.info.attempt, attempt);
      assert.equal(err.info.retrying, true);
      assert.equal(err.info.fatal, false);
      assert.equal(pendingTimeouts.size, 1);
    }

    flushNextTimeout();
    const fifthSock = sockets[sockets.length - 1];
    fifthSock.emit('open');
    fifthSock.emit('message', {
      data: JSON.stringify({
        t: 'join_hata',
        mesaj: 'Discord doğrulaması başarısız.',
        kalici: false,
      }),
    });
    const fifthErr = joinErrors[joinErrors.length - 1];
    assert.equal(fifthErr.mesaj, 'Discord doğrulaması başarısız.');
    assert.equal(fifthErr.info.attempt, 5);
    assert.equal(fifthErr.info.retrying, false);
    assert.equal(fifthErr.info.fatal, true);
    assert.equal(pendingTimeouts.size, 0);
    assert.equal(connectCount, 2);
  });
});

test('createNetClient (Discord): Discord doğrulaması başarısız. kalici:false ile ilk katılımda 2 kez yeniden dener, 3. hatada fatal olur', () => {
  withFakeNetEnv(({ sockets, pendingTimeouts, flushNextTimeout }) => {
    const errors = [];
    const net = createNetClient({
      onJoinError(mesaj, info) {
        errors.push({ mesaj, info });
      },
    });
    net.connectDiscord({ accessToken: 'tok-temp', instanceId: 'inst-temp' });

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const sock = sockets[sockets.length - 1];
      sock.emit('open');
      sock.emit('message', {
        data: JSON.stringify({
          t: 'join_hata',
          mesaj: 'Discord doğrulaması başarısız.',
          kalici: false,
        }),
      });
      const err = errors[errors.length - 1];
      assert.equal(err.mesaj, 'Discord doğrulaması başarısız.');
      assert.equal(err.info.retrying, true);
      assert.equal(err.info.fatal, false);
      assert.equal(err.info.attempt, attempt);
      assert.equal(pendingTimeouts.size, 1);
      flushNextTimeout();
    }

    const thirdSock = sockets[sockets.length - 1];
    thirdSock.emit('open');
    thirdSock.emit('message', {
      data: JSON.stringify({
        t: 'join_hata',
        mesaj: 'Discord doğrulaması başarısız.',
        kalici: false,
      }),
    });
    assert.equal(sockets.length, 3);
    assert.equal(errors.length, 3);
    assert.equal(errors[2].mesaj, 'Discord doğrulaması başarısız.');
    assert.equal(errors[2].info.retrying, false);
    assert.equal(errors[2].info.fatal, true);
    assert.equal(errors[2].info.attempt, 3);
    assert.equal(pendingTimeouts.size, 0);
  });
});

test('createNetClient (Discord): Discord doğrulaması başarısız. kalici:true ile hem ilk katılımda hem yeniden bağlanmada anında fatal olur', () => {
  withFakeNetEnv(({ sockets, pendingTimeouts, flushNextTimeout }) => {
    const initialErrors = [];
    const net1 = createNetClient({
      onJoinError(mesaj, info) {
        initialErrors.push({ mesaj, info });
      },
    });
    net1.connectDiscord({ accessToken: 'bad-tok', instanceId: 'inst-3' });
    sockets[0].emit('open');
    sockets[0].emit('message', {
      data: JSON.stringify({
        t: 'join_hata',
        mesaj: 'Discord doğrulaması başarısız.',
        kalici: true,
      }),
    });
    assert.equal(initialErrors.length, 1);
    assert.equal(initialErrors[0].mesaj, 'Discord doğrulaması başarısız.');
    assert.equal(initialErrors[0].info.retrying, false);
    assert.equal(initialErrors[0].info.fatal, true);
    assert.equal(pendingTimeouts.size, 0);

    const reconnectErrors = [];
    const net2 = createNetClient({
      onJoinError(mesaj, info) {
        reconnectErrors.push({ mesaj, info });
      },
    });
    net2.connectDiscord({ accessToken: 'expiring-tok', instanceId: 'inst-4' });
    const firstSock = sockets[sockets.length - 1];
    firstSock.emit('open');
    firstSock.emit('message', {
      data: JSON.stringify({ t: 'welcome', id: 'p2', x: 0, z: 0, ry: 0 }),
    });
    firstSock.emit('close');
    flushNextTimeout();
    const retrySock = sockets[sockets.length - 1];
    retrySock.emit('open');
    retrySock.emit('message', {
      data: JSON.stringify({
        t: 'join_hata',
        mesaj: 'Discord doğrulaması başarısız.',
        kalici: true,
      }),
    });
    assert.equal(reconnectErrors.length, 1);
    assert.equal(reconnectErrors[0].mesaj, 'Discord doğrulaması başarısız.');
    assert.equal(reconnectErrors[0].info.retrying, false);
    assert.equal(reconnectErrors[0].info.fatal, true);
    assert.equal(pendingTimeouts.size, 0);
  });
});

test('jeton takası 429/503 iken aynı kodla yeniden denenir, kalıcı hatada denenmez', async () => {
  const run = async (statuses) => {
    const bodies = [];
    const waits = [];
    const queue = [...statuses];
    const p = fetchTokenWithRetry('kod1', {
      fetchFn: async (_url, opts) => {
        bodies.push(JSON.parse(opts.body).code);
        const status = queue.shift();
        return { ok: status === 200, status };
      },
      sleep: async (ms) => waits.push(ms),
    });
    const res = await p.catch((e) => e);
    return { res, bodies, waits };
  };
  const ok = await run([429, 503, 200]);
  assert.equal(ok.res.status, 200);
  assert.deepEqual(ok.bodies, ['kod1', 'kod1', 'kod1']);
  assert.ok(ok.waits[0] >= 2000 && ok.waits[0] < 3000 && ok.waits[1] >= 4000);
  const perm = await run([502]);
  assert.equal(perm.res.step, DISCORD_STEPS.TOKEN);
  assert.equal(perm.bodies.length, 1);
  const full = await run([429, 429, 429, 429, 200]);
  assert.equal(full.res.step, DISCORD_STEPS.TOKEN);
  assert.equal(full.bodies.length, TOKEN_RETRY_DELAYS_MS.length + 1);
  // Kilitli IP'de 5 sn'lik deneme aralığı en az bir kez yakalanır
  assert.ok(TOKEN_RETRY_DELAYS_MS.at(-1) > 5000);
});

let passed = 0;
let failed = 0;

for (const t of tests) {
  try {
    await t.fn();
    passed += 1;
    console.log(`PASS: ${t.name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${t.name}`);
    console.error(err);
  }
}

console.log(`\nToplam: ${passed} başarılı, ${failed} başarısız`);
if (failed > 0) {
  process.exitCode = 1;
}

export { passed, failed };
