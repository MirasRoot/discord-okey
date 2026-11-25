import assert from 'node:assert/strict';
import {
  DISCORD_READY_MAX_ATTEMPTS,
  DISCORD_READY_TIMEOUT_MS,
  DISCORD_STEPS,
  DiscordStepError,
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
  getNextRetryDelay,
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
