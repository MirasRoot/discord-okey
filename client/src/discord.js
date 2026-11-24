// Discord Activity algılama, dinamik SDK başlatma ve OAuth2 akışı
// Erişim jetonu asla loglanmaz veya depolamaya yazılmaz; yalnız bellekte tutulur.

export function isInDiscord() {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).has('frame_id');
}

export async function bootDiscord() {
  if (!isInDiscord()) {
    return null;
  }

  const clientId =
    typeof import.meta.env.VITE_DISCORD_CLIENT_ID === 'string'
      ? import.meta.env.VITE_DISCORD_CLIENT_ID.trim()
      : '';
  if (!clientId) {
    throw new Error('VITE_DISCORD_CLIENT_ID tanımlı değil.');
  }

  const { DiscordSDK } = await import('@discord/embedded-app-sdk');
  const sdk = new DiscordSDK(clientId);
  // Discord dışında ?frame_id ile açılırsa ready() hiç çözülmez; sonsuz beklemeyi kes
  let readyTimer;
  await Promise.race([
    sdk.ready(),
    new Promise((_, reject) => {
      readyTimer = setTimeout(() => reject(new Error('Discord SDK zaman aşımı.')), 15000);
    }),
  ]).finally(() => clearTimeout(readyTimer));

  const authz = await sdk.commands.authorize({
    client_id: clientId,
    response_type: 'code',
    state: '',
    prompt: 'none',
    scope: ['identify'],
  });
  const code = authz?.code;
  if (typeof code !== 'string' || !code) {
    throw new Error('Discord yetkilendirme kodu alınamadı.');
  }

  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  if (!res.ok) {
    throw new Error(`Jeton takası başarısız (HTTP ${res.status}).`);
  }

  let tokenData;
  try {
    tokenData = await res.json();
  } catch {
    throw new Error('Jeton yanıtı geçersiz.');
  }

  const accessToken = tokenData?.access_token;
  if (typeof accessToken !== 'string' || !accessToken) {
    throw new Error('Erişim jetonu alınamadı.');
  }

  const auth = await sdk.commands.authenticate({ access_token: accessToken });
  if (!auth || !auth.user) {
    throw new Error('Discord kimlik doğrulaması başarısız.');
  }

  if (typeof sdk.instanceId !== 'string' || !sdk.instanceId) {
    throw new Error('Discord oturum kimliği bulunamadı.');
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
