use std::collections::HashMap;
use std::fmt;
use std::sync::Mutex as StdMutex;
use std::time::{Duration, Instant};

use serde::Deserialize;

pub const DEFAULT_API_BASE: &str = "https://discord.com/api";
pub const HTTP_TIMEOUT: Duration = Duration::from_secs(5);
pub const INSTANCE_CACHE_TTL: Duration = Duration::from_secs(60);
pub const MAX_CODE_LEN: usize = 512;
pub const MAX_TOKEN_LEN: usize = 512;
pub const MAX_INSTANCE_ID_LEN: usize = 128;

const MAX_DISCORD_ID_LEN: usize = 64;
const MAX_AVATAR_HASH_LEN: usize = 128;
const MAX_CACHE_ENTRIES: usize = 2048;

#[derive(Clone)]
pub struct DiscordConfig {
    pub client_id: String,
    pub client_secret: String,
    pub bot_token: String,
    pub api_base: String,
}

impl fmt::Debug for DiscordConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DiscordConfig")
            .field("client_id", &self.client_id)
            .field("client_secret", &"[REDACTED]")
            .field("bot_token", &"[REDACTED]")
            .field("api_base", &self.api_base)
            .finish()
    }
}

impl DiscordConfig {
    pub fn from_env() -> Option<Self> {
        let client_id = non_empty_env("DISCORD_CLIENT_ID")?;
        let client_secret = non_empty_env("DISCORD_CLIENT_SECRET")?;
        let bot_token = non_empty_env("DISCORD_BOT_TOKEN")?;
        let api_base = non_empty_env("DISCORD_API_BASE")
            .map(|b| b.trim_end_matches('/').to_owned())
            .filter(|b| !b.is_empty())
            .unwrap_or_else(|| DEFAULT_API_BASE.to_owned());

        Some(Self {
            client_id,
            client_secret,
            bot_token,
            api_base,
        })
    }
}

fn non_empty_env(key: &str) -> Option<String> {
    let val = std::env::var(key).ok()?;
    let trimmed = val.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_owned())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiscordUser {
    pub id: String,
    pub display_name: String,
    pub avatar: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiscordError {
    InvalidInput,
    Unauthorized,
    NotInInstance,
    Upstream,
}

pub struct DiscordClient {
    config: DiscordConfig,
    http: reqwest::Client,
    instance_cache: StdMutex<HashMap<(String, String), Instant>>,
}

impl fmt::Debug for DiscordClient {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DiscordClient")
            .field("config", &self.config)
            .finish()
    }
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
}

#[derive(Deserialize)]
struct MeResponse {
    id: String,
    username: String,
    #[serde(default)]
    global_name: Option<String>,
    #[serde(default)]
    avatar: Option<String>,
}

#[derive(Deserialize)]
struct ActivityInstanceResponse {
    #[serde(default)]
    users: Vec<String>,
}

pub fn validate_code(code: &str) -> bool {
    !code.is_empty()
        && code.len() <= MAX_CODE_LEN
        && !code.bytes().any(|b| b < 0x20 || b == 0x7f)
}

pub fn validate_access_token(token: &str) -> bool {
    !token.is_empty()
        && token.len() <= MAX_TOKEN_LEN
        && token.bytes().all(|b| b > 0x20 && b < 0x7f)
}

pub fn validate_instance_id(instance_id: &str) -> bool {
    !instance_id.is_empty()
        && instance_id.len() <= MAX_INSTANCE_ID_LEN
        && instance_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b':'))
}

fn validate_discord_id(discord_id: &str) -> bool {
    !discord_id.is_empty()
        && discord_id.len() <= MAX_DISCORD_ID_LEN
        && discord_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn sanitize_avatar_hash(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty()
        || s.len() > MAX_AVATAR_HASH_LEN
        || !s
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return None;
    }
    Some(s.to_owned())
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.') {
            out.push(b as char);
        } else {
            const HEX: &[u8; 16] = b"0123456789ABCDEF";
            out.push('%');
            out.push(HEX[(b >> 4) as usize] as char);
            out.push(HEX[(b & 0x0f) as usize] as char);
        }
    }
    out
}

fn encode_form_urlencoded(pairs: &[(&str, &str)]) -> String {
    let mut out = String::new();
    for (idx, (k, v)) in pairs.iter().enumerate() {
        if idx > 0 {
            out.push('&');
        }
        out.push_str(&percent_encode(k));
        out.push('=');
        out.push_str(&percent_encode(v));
    }
    out
}

impl DiscordClient {
    pub fn new(config: DiscordConfig) -> Self {
        let http = reqwest::Client::builder()
            .timeout(HTTP_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("HTTP istemcisi oluşturulamadı");

        Self {
            config,
            http,
            instance_cache: StdMutex::new(HashMap::new()),
        }
    }

    /// OAuth2 yetkilendirme kodunu Discord access_token ile takas eder.
    pub async fn exchange_code(&self, code: &str) -> Result<String, DiscordError> {
        if !validate_code(code) {
            return Err(DiscordError::InvalidInput);
        }

        let url = format!("{}/oauth2/token", self.config.api_base);
        let body = encode_form_urlencoded(&[
            ("client_id", &self.config.client_id),
            ("client_secret", &self.config.client_secret),
            ("grant_type", "authorization_code"),
            ("code", code),
        ]);

        let resp = self
            .http
            .post(&url)
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body(body)
            .send()
            .await
            .map_err(|_| DiscordError::Upstream)?;

        if !resp.status().is_success() {
            return Err(DiscordError::Upstream);
        }

        let parsed: TokenResponse = resp.json().await.map_err(|_| DiscordError::Upstream)?;
        if !validate_access_token(&parsed.access_token) {
            return Err(DiscordError::Upstream);
        }
        Ok(parsed.access_token)
    }

    /// Bearer access_token ile /users/@me bilgisini getirir.
    pub async fn fetch_me(&self, access_token: &str) -> Result<DiscordUser, DiscordError> {
        if !validate_access_token(access_token) {
            return Err(DiscordError::InvalidInput);
        }

        let url = format!("{}/users/@me", self.config.api_base);
        let resp = self
            .http
            .get(&url)
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|_| DiscordError::Upstream)?;

        let status = resp.status();
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return Err(DiscordError::Unauthorized);
        }
        if !status.is_success() {
            return Err(DiscordError::Upstream);
        }

        let me: MeResponse = resp.json().await.map_err(|_| DiscordError::Upstream)?;
        if !validate_discord_id(&me.id) {
            return Err(DiscordError::Upstream);
        }

        let display_name = me
            .global_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(me.username.as_str())
            .to_owned();
        let avatar = sanitize_avatar_hash(me.avatar.as_deref());

        Ok(DiscordUser {
            id: me.id,
            display_name,
            avatar,
        })
    }

    /// Kullanıcının belirtilen Discord Activity instance katılımcısı olduğunu Bot token ile doğrular.
    /// Başarılı sonuçlar (instance_id, discord_id) anahtarıyla 60 sn önbelleğe alınır.
    pub async fn verify_instance(
        &self,
        instance_id: &str,
        discord_id: &str,
    ) -> Result<(), DiscordError> {
        if !validate_instance_id(instance_id) || !validate_discord_id(discord_id) {
            return Err(DiscordError::InvalidInput);
        }

        let cache_key = (instance_id.to_owned(), discord_id.to_owned());
        let now = Instant::now();
        if let Ok(mut cache) = self.instance_cache.lock() {
            if let Some(&cached_at) = cache.get(&cache_key) {
                if now.saturating_duration_since(cached_at) < INSTANCE_CACHE_TTL {
                    return Ok(());
                }
                cache.remove(&cache_key);
            }
        }

        let url = format!(
            "{}/applications/{}/activity-instances/{}",
            self.config.api_base,
            percent_encode(&self.config.client_id),
            instance_id
        );
        let resp = self
            .http
            .get(&url)
            .header(
                reqwest::header::AUTHORIZATION,
                format!("Bot {}", self.config.bot_token),
            )
            .send()
            .await
            .map_err(|_| DiscordError::Upstream)?;

        let status = resp.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            return Err(DiscordError::NotInInstance);
        }
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return Err(DiscordError::Unauthorized);
        }
        if !status.is_success() {
            return Err(DiscordError::Upstream);
        }

        let body: ActivityInstanceResponse =
            resp.json().await.map_err(|_| DiscordError::Upstream)?;
        if !body.users.iter().any(|u| u == discord_id) {
            return Err(DiscordError::NotInInstance);
        }

        let verified_at = Instant::now();
        if let Ok(mut cache) = self.instance_cache.lock() {
            if cache.len() >= MAX_CACHE_ENTRIES {
                cache.retain(|_, ts| {
                    verified_at.saturating_duration_since(*ts) < INSTANCE_CACHE_TTL
                });
                if cache.len() >= MAX_CACHE_ENTRIES {
                    cache.clear();
                }
            }
            cache.insert(cache_key, verified_at);
        }

        Ok(())
    }
}

#[cfg(test)]
pub(crate) mod test_helpers {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, OnceLock};

    use axum::extract::{Path, State};
    use axum::http::{header::AUTHORIZATION, HeaderMap, StatusCode};
    use axum::response::IntoResponse;
    use axum::routing::{get, post};
    use axum::{Form, Json, Router};
    use tokio::net::TcpListener;
    use tokio::sync::Mutex;

    pub fn env_lock() -> &'static Mutex<()> {
        static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
        LOCK.get_or_init(|| Mutex::new(()))
    }

    pub struct EnvGuard {
        saved: Vec<(&'static str, Option<String>)>,
    }

    impl EnvGuard {
        pub fn set(vars: &[(&'static str, Option<&str>)]) -> Self {
            let mut saved = Vec::with_capacity(vars.len());
            for &(k, v) in vars {
                saved.push((k, std::env::var(k).ok()));
                match v {
                    Some(val) => std::env::set_var(k, val),
                    None => std::env::remove_var(k),
                }
            }
            Self { saved }
        }
    }

    impl Drop for EnvGuard {
        fn drop(&mut self) {
            for (k, prev) in &self.saved {
                match prev {
                    Some(val) => std::env::set_var(k, val),
                    None => std::env::remove_var(k),
                }
            }
        }
    }

    #[derive(Clone, Default)]
    pub struct MockDiscordState {
        pub verify_calls: Arc<AtomicUsize>,
    }

    async fn mock_oauth_token(Form(form): Form<HashMap<String, String>>) -> impl IntoResponse {
        let client_id = form.get("client_id").map(String::as_str);
        let client_secret = form.get("client_secret").map(String::as_str);
        let grant_type = form.get("grant_type").map(String::as_str);
        let code = form.get("code").map(String::as_str);

        if client_id == Some("test_app")
            && client_secret == Some("test_secret")
            && grant_type == Some("authorization_code")
            && code == Some("good_code")
        {
            return (
                StatusCode::OK,
                Json(serde_json::json!({
                    "access_token": "tok_ok",
                    "token_type": "Bearer"
                })),
            )
                .into_response();
        }
        (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "invalid_grant" })),
        )
            .into_response()
    }

    async fn mock_users_me(headers: HeaderMap) -> impl IntoResponse {
        let auth = headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok());
        match auth {
            Some("Bearer tok_ok") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "id": "111222333",
                    "username": "mirac_user",
                    "global_name": "Miraç",
                    "avatar": "a_deadbeef1234"
                })),
            )
                .into_response(),
            Some("Bearer tok_no_global") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "id": "444555666",
                    "username": "fallback_nick",
                    "global_name": null,
                    "avatar": null
                })),
            )
                .into_response(),
            Some("Bearer tok_url_avatar") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "id": "777888999",
                    "username": "url_tester",
                    "global_name": "UrlTest",
                    "avatar": "https://evil.example/a.png"
                })),
            )
                .into_response(),
            _ => (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({ "message": "401: Unauthorized" })),
            )
                .into_response(),
        }
    }

    async fn mock_activity_instance(
        State(state): State<MockDiscordState>,
        Path((app_id, instance_id)): Path<(String, String)>,
        headers: HeaderMap,
    ) -> impl IntoResponse {
        state.verify_calls.fetch_add(1, Ordering::SeqCst);
        let auth = headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok());
        if auth != Some("Bot test_bot_token") || app_id != "test_app" {
            return StatusCode::UNAUTHORIZED.into_response();
        }

        match instance_id.as_str() {
            "inst-1:abc" => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "application_id": "test_app",
                    "instance_id": "inst-1:abc",
                    "users": ["111222333", "999888777"]
                })),
            )
                .into_response(),
            "inst-missing" => StatusCode::NOT_FOUND.into_response(),
            _ => StatusCode::NOT_FOUND.into_response(),
        }
    }

    pub async fn spawn_mock_discord() -> (String, Arc<AtomicUsize>) {
        let state = MockDiscordState::default();
        let calls = Arc::clone(&state.verify_calls);
        let app = Router::new()
            .route("/oauth2/token", post(mock_oauth_token))
            .route("/users/@me", get(mock_users_me))
            .route(
                "/applications/{app_id}/activity-instances/{instance_id}",
                get(mock_activity_instance),
            )
            .with_state(state);

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("sahte Discord dinleyicisi");
        let addr = listener.local_addr().expect("yerel adres");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        (format!("http://{addr}"), calls)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::Ordering;

    use super::test_helpers::{env_lock, spawn_mock_discord, EnvGuard};
    use super::*;

    async fn client_from_mock() -> (DiscordClient, std::sync::Arc<std::sync::atomic::AtomicUsize>)
    {
        let (base, calls) = spawn_mock_discord().await;
        let config = {
            let _lock = env_lock().lock().await;
            let _guard = EnvGuard::set(&[
                ("DISCORD_CLIENT_ID", Some("test_app")),
                ("DISCORD_CLIENT_SECRET", Some("test_secret")),
                ("DISCORD_BOT_TOKEN", Some("test_bot_token")),
                ("DISCORD_API_BASE", Some(&base)),
            ]);
            DiscordConfig::from_env().expect("env ile DiscordConfig oluşmalı")
        };
        (DiscordClient::new(config), calls)
    }

    #[tokio::test]
    async fn exchange_code_basari_ve_hata() {
        let (client, _) = client_from_mock().await;

        let token = client
            .exchange_code("good_code")
            .await
            .expect("geçerli kod token dönmeli");
        assert_eq!(token, "tok_ok");

        let err = client
            .exchange_code("bad_code")
            .await
            .expect_err("geçersiz kod hata vermeli");
        assert_eq!(err, DiscordError::Upstream);
    }

    #[tokio::test]
    async fn fetch_me_basari_fallback_ve_401() {
        let (client, _) = client_from_mock().await;

        let user = client
            .fetch_me("tok_ok")
            .await
            .expect("geçerli token kullanıcı dönmeli");
        assert_eq!(
            user,
            DiscordUser {
                id: "111222333".to_owned(),
                display_name: "Miraç".to_owned(),
                avatar: Some("a_deadbeef1234".to_owned()),
            }
        );

        let fallback = client
            .fetch_me("tok_no_global")
            .await
            .expect("global_name yoksa username kullanılmalı");
        assert_eq!(fallback.display_name, "fallback_nick");
        assert_eq!(fallback.avatar, None);

        let url_avatar = client
            .fetch_me("tok_url_avatar")
            .await
            .expect("URL avatar yok sayılmalı");
        assert_eq!(url_avatar.avatar, None);

        let err = client
            .fetch_me("tok_wrong")
            .await
            .expect_err("401 reddedilmeli");
        assert_eq!(err, DiscordError::Unauthorized);
    }

    #[tokio::test]
    async fn verify_instance_listede_degil_404_ve_onbellek() {
        let (client, calls) = client_from_mock().await;

        client
            .verify_instance("inst-1:abc", "111222333")
            .await
            .expect("listedeki kullanıcı doğrulanmalı");
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        // İkinci çağrı 60 sn önbellekten dönmeli, API'ye gitmemeli
        client
            .verify_instance("inst-1:abc", "111222333")
            .await
            .expect("önbellekten başarı dönmeli");
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        // Listede olmayan kullanıcı reddedilmeli
        let not_in = client
            .verify_instance("inst-1:abc", "555000111")
            .await
            .expect_err("listede olmayan kullanıcı reddedilmeli");
        assert_eq!(not_in, DiscordError::NotInInstance);
        assert_eq!(calls.load(Ordering::SeqCst), 2);

        // 404 dönen instance reddedilmeli
        let missing = client
            .verify_instance("inst-missing", "111222333")
            .await
            .expect_err("404 instance reddedilmeli");
        assert_eq!(missing, DiscordError::NotInInstance);
        assert_eq!(calls.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn girdi_dogrulama_reddi() {
        let (client, calls) = client_from_mock().await;

        let long_code = "a".repeat(MAX_CODE_LEN + 1);
        assert_eq!(
            client.exchange_code("").await,
            Err(DiscordError::InvalidInput)
        );
        assert_eq!(
            client.exchange_code(&long_code).await,
            Err(DiscordError::InvalidInput)
        );
        assert_eq!(
            client.exchange_code("abc\ndef").await,
            Err(DiscordError::InvalidInput)
        );

        let long_tok = "b".repeat(MAX_TOKEN_LEN + 1);
        assert_eq!(client.fetch_me("").await, Err(DiscordError::InvalidInput));
        assert_eq!(
            client.fetch_me(&long_tok).await,
            Err(DiscordError::InvalidInput)
        );
        assert_eq!(
            client.fetch_me("tok with space").await,
            Err(DiscordError::InvalidInput)
        );

        let long_inst = "c".repeat(MAX_INSTANCE_ID_LEN + 1);
        for bad_inst in [
            "",
            long_inst.as_str(),
            "../secret",
            "inst/1",
            "inst?x=1",
            "inst 1",
        ] {
            assert_eq!(
                client.verify_instance(bad_inst, "111222333").await,
                Err(DiscordError::InvalidInput),
                "geçersiz instance_id reddedilmeli: {bad_inst}"
            );
        }
        // Hiçbir geçersiz girdi dış API çağrısı yapmamış olmalı
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        // Sınır içi geçerli biçimler
        assert!(validate_code(&"x".repeat(MAX_CODE_LEN)));
        assert!(validate_access_token(&"y".repeat(MAX_TOKEN_LEN)));
        assert!(validate_instance_id(&format!(
            "Ab_09-:{rest}",
            rest = "z".repeat(MAX_INSTANCE_ID_LEN - 7)
        )));
    }

    #[tokio::test]
    async fn env_eksikse_discord_kapali_ve_sirlar_gizli() {
        let _lock = env_lock().lock().await;
        {
            let _guard = EnvGuard::set(&[
                ("DISCORD_CLIENT_ID", None),
                ("DISCORD_CLIENT_SECRET", None),
                ("DISCORD_BOT_TOKEN", None),
                ("DISCORD_API_BASE", None),
            ]);
            assert!(DiscordConfig::from_env().is_none());
        }
        {
            let _guard = EnvGuard::set(&[
                ("DISCORD_CLIENT_ID", Some("app1")),
                ("DISCORD_CLIENT_SECRET", Some("super_secret_val")),
                ("DISCORD_BOT_TOKEN", Some("super_bot_val")),
                ("DISCORD_API_BASE", None),
            ]);
            let cfg = DiscordConfig::from_env().expect("tüm env'ler varken oluşmalı");
            assert_eq!(cfg.api_base, DEFAULT_API_BASE);
            let dbg = format!("{cfg:?}");
            assert!(!dbg.contains("super_secret_val"));
            assert!(!dbg.contains("super_bot_val"));
        }
    }
}
