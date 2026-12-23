// Discord Activity algılama, dinamik SDK başlatma ve OAuth2 akışı
// Erişim jetonu asla loglanmaz veya depolamaya yazılmaz; yalnız bellekte tutulur.

export function isInDiscord() {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).has('frame_id');
}

export const DISCORD_READY_TIMEOUT_MS = 30000;
export const DISCORD_READY_MAX_ATTEMPTS = 2;
export const DISCORD_READY_RETRY_DELAY_MS = 400;

// Sunucu yoğunken (429/503) kod Discord'da harcanmaz; aynı kodla yeniden denenir.
// Kilitli ortak IP'de sunucu 5 sn'de bir deneme geçirir, son bekleme bu yüzden daha uzundur.
export const TOKEN_RETRY_DELAYS_MS = [2000, 4000, 6000];

export const DISCORD_STEPS = Object.freeze({
  READY: 'ready',
  AUTHORIZE: 'authorize',
  TOKEN: 'token',
  SERVER: 'server',
});

export class DiscordStepError extends Error {
  constructor(step, message) {
    super(message || step);
    this.name = 'DiscordStepError';
    this.step = step;
  }
}

function cleanupFailedSdk(sdk) {
  if (!sdk || typeof sdk !== 'object') return;
  // sdk.close() üst pencereye Opcodes.CLOSE gönderip Discord etkinliğini kapatır; asla çağrılmaz.
  try {
    if (
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function' &&
      typeof sdk.handleMessage === 'function'
    ) {
      window.removeEventListener('message', sdk.handleMessage);
    }
  } catch {
    // Temizleme hatasını yok say
  }
  try {
    if (typeof sdk.eventBus?.removeAllListeners === 'function') {
      sdk.eventBus.removeAllListeners();
    }
  } catch {
    // Temizleme hatasını yok say
  }
  try {
    if (typeof sdk.pendingCommands?.clear === 'function') {
      sdk.pendingCommands.clear();
    }
  } catch {
    // Temizleme hatasını yok say
  }
}

export async function initDiscordSdkWithRetry({
  createSdk,
  timeoutMs = DISCORD_READY_TIMEOUT_MS,
  maxAttempts = DISCORD_READY_MAX_ATTEMPTS,
  retryDelayMs = 0,
  onRetry = null,
}) {
  const attempts = Math.max(1, Math.floor(Number(maxAttempts) || 1));
  let lastErr = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let readyTimer = null;
    let sdk = null;
    try {
      sdk = createSdk();
      // Discord dışında ?frame_id ile açılırsa ready() hiç çözülmez; sonsuz beklemeyi kes
      await Promise.race([
        Promise.resolve().then(() => sdk.ready()),
        new Promise((_, reject) => {
          readyTimer = setTimeout(
            () => reject(new DiscordStepError(DISCORD_STEPS.READY, 'Discord SDK zaman aşımı.')),
            timeoutMs
          );
        }),
      ]);
      return { sdk, attempts: attempt };
    } catch (err) {
      cleanupFailedSdk(sdk);
      lastErr = err;
      if (attempt < attempts) {
        try {
          onRetry?.(attempt, err);
        } catch {
          // Geri çağırım hatasını sessizce yut
        }
        if (retryDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        }
      }
    } finally {
      if (readyTimer !== null) {
        clearTimeout(readyTimer);
      }
    }
  }

  if (lastErr instanceof DiscordStepError) {
    throw lastErr;
  }
  throw new DiscordStepError(
    DISCORD_STEPS.READY,
    lastErr instanceof Error ? lastErr.message : 'Discord SDK başlatılamadı.'
  );
}

export async function fetchTokenWithRetry(
  code,
  {
    fetchFn = fetch,
    delays = TOKEN_RETRY_DELAYS_MS,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {}
) {
  for (let attempt = 0; ; attempt += 1) {
    let res;
    try {
      res = await fetchFn('/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
    } catch {
      throw new DiscordStepError(DISCORD_STEPS.TOKEN, 'Jeton sunucusuna ulaşılamadı.');
    }
    if (res.ok) return res;
    if ((res.status !== 429 && res.status !== 503) || attempt >= delays.length) {
      throw new DiscordStepError(DISCORD_STEPS.TOKEN, 'Jeton takası başarısız.');
    }
    // Aynı anda takılan oyuncular aynı anda dönmesin
    await sleep(delays[attempt] + Math.random() * 1000);
  }
}

export async function bootDiscord() {
  if (!isInDiscord()) {
    return null;
  }

  const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
  const clientId =
    typeof env.VITE_DISCORD_CLIENT_ID === 'string'
      ? env.VITE_DISCORD_CLIENT_ID.trim()
      : '';
  if (!clientId) {
    throw new DiscordStepError(DISCORD_STEPS.READY, 'Discord istemci kimliği eksik.');
  }

  let DiscordSDK;
  try {
    ({ DiscordSDK } = await import('@discord/embedded-app-sdk'));
  } catch {
    throw new DiscordStepError(DISCORD_STEPS.READY, 'Discord SDK yüklenemedi.');
  }

  const { sdk } = await initDiscordSdkWithRetry({
    createSdk: () => new DiscordSDK(clientId),
    timeoutMs: DISCORD_READY_TIMEOUT_MS,
    maxAttempts: DISCORD_READY_MAX_ATTEMPTS,
    retryDelayMs: DISCORD_READY_RETRY_DELAY_MS,
    onRetry(attempt) {
      console.warn(`Discord SDK ready() başarısız (deneme ${attempt}), yeniden deneniyor.`);
    },
  });

  let authz;
  try {
    authz = await sdk.commands.authorize({
      client_id: clientId,
      response_type: 'code',
      state: '',
      prompt: 'none',
      scope: ['identify'],
    });
  } catch {
    throw new DiscordStepError(DISCORD_STEPS.AUTHORIZE, 'Discord yetkilendirmesi başarısız.');
  }
  const code = authz?.code;
  if (typeof code !== 'string' || !code) {
    throw new DiscordStepError(DISCORD_STEPS.AUTHORIZE, 'Discord yetkilendirme kodu alınamadı.');
  }

  const res = await fetchTokenWithRetry(code);

  let tokenData;
  try {
    tokenData = await res.json();
  } catch {
    throw new DiscordStepError(DISCORD_STEPS.TOKEN, 'Jeton yanıtı geçersiz.');
  }

  const accessToken = tokenData?.access_token;
  if (typeof accessToken !== 'string' || !accessToken) {
    throw new DiscordStepError(DISCORD_STEPS.TOKEN, 'Erişim jetonu alınamadı.');
  }

  let auth;
  try {
    auth = await sdk.commands.authenticate({ access_token: accessToken });
  } catch {
    throw new DiscordStepError(DISCORD_STEPS.AUTHORIZE, 'Discord kimlik doğrulaması başarısız.');
  }
  if (!auth || !auth.user) {
    throw new DiscordStepError(DISCORD_STEPS.AUTHORIZE, 'Discord kimlik doğrulaması başarısız.');
  }

  if (typeof sdk.instanceId !== 'string' || !sdk.instanceId) {
    throw new DiscordStepError(DISCORD_STEPS.READY, 'Discord oturum kimliği bulunamadı.');
  }

  return {
    accessToken,
    instanceId: sdk.instanceId,
    user: {
      id: auth.user.id,
      username: auth.user.username,
      global_name: auth.user.global_name ?? null,
      avatar: auth.user.avatar ?? null,
    },
    sdk,
  };
}

export function onParticipants(sdk, cb) {
  if (!sdk || typeof cb !== 'function') {
    return () => {};
  }

  try {
    if (typeof sdk.commands?.getInstanceConnectedParticipants === 'function') {
      Promise.resolve(sdk.commands.getInstanceConnectedParticipants())
        .then((participants) => {
          try {
            cb(participants);
          } catch {
            // Geri çağırım hatasını sessizce yut
          }
        })
        .catch(() => {
          // İlk katılımcı listesi hatasını sessizce yut
        });
    }

    if (typeof sdk.subscribe === 'function') {
      Promise.resolve(sdk.subscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', cb)).catch(() => {
        // Katılımcı abonelik hatasını sessizce yut
      });
    }
  } catch {
    // Katılımcı kancası hatasını sessizce yut
  }

  return () => {
    try {
      if (typeof sdk.unsubscribe === 'function') {
        Promise.resolve(sdk.unsubscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', cb)).catch(
          () => {}
        );
      }
    } catch {
      // Abonelik iptali hatasını sessizce yut
    }
  };
}

export function onParticipantsUpdate(sdk, cb) {
  if (!sdk || typeof cb !== 'function') {
    return () => {};
  }

  const handler = () => {
    try {
      cb();
    } catch {
      // Geri çağırım hatasını sessizce yut
    }
  };

  try {
    if (typeof sdk.subscribe === 'function') {
      Promise.resolve(sdk.subscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', handler)).catch(
        () => {
          // Katılımcı abonelik hatasını sessizce yut
        }
      );
    }
  } catch {
    // Katılımcı kancası hatasını sessizce yut
  }

  return () => {
    try {
      if (typeof sdk.unsubscribe === 'function') {
        Promise.resolve(sdk.unsubscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', handler)).catch(
          () => {}
        );
      }
    } catch {
      // Abonelik iptali hatasını sessizce yut
    }
  };
}
