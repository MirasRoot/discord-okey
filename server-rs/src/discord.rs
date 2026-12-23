use std::collections::hash_map::RandomState;
use std::collections::{HashMap, VecDeque};
use std::fmt;
use std::hash::{BuildHasher, Hash, Hasher};
use std::sync::Mutex as StdMutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tokio::sync::{Semaphore, SemaphorePermit};

pub const DEFAULT_API_BASE: &str = "https://discord.com/api";
pub const HTTP_TIMEOUT: Duration = Duration::from_secs(5);
pub const INSTANCE_CACHE_TTL: Duration = Duration::from_secs(60);
pub const NEG_TOKEN_CACHE_TTL: Duration = Duration::from_secs(60);
pub const NEG_INSTANCE_CACHE_TTL: Duration = Duration::from_secs(5);
pub const NEG_CODE_CACHE_TTL: Duration = Duration::from_secs(60);
pub const USER_VERIFY_WINDOW: Duration = Duration::from_secs(10);
pub const USER_VERIFY_LIMIT: usize = 2;
pub const MAX_CODE_LEN: usize = 512;
pub const MAX_TOKEN_LEN: usize = 512;
pub const MAX_INSTANCE_ID_LEN: usize = 128;

const MAX_DISCORD_ID_LEN: usize = 64;
const MAX_AVATAR_HASH_LEN: usize = 128;
const MAX_CACHE_ENTRIES: usize = 4096;
const USER_VERIFY_MAX_ENTRIES: usize = 4096;
const MAX_CONCURRENT_REQUESTS: usize = 8;
const TOKEN_BUCKET_RATE_PER_SEC: f64 = 10.0;
const TOKEN_BUCKET_BURST: f64 = 20.0;
const VERIFY_MAX_CONCURRENT_REQUESTS: usize = 4;
const VERIFY_BUCKET_RATE_PER_SEC: f64 = 3.0;
const VERIFY_BUCKET_BURST: f64 = 6.0;
const PARTICIPANT_MAX_CONCURRENT_REQUESTS: usize = 2;
const PARTICIPANT_BUCKET_RATE_PER_SEC: f64 = 3.0;
const PARTICIPANT_BUCKET_BURST: f64 = 6.0;
/// Bu sunucunun Discord'dan aldığı ya da doğruladığı jetonlar bu süre boyunca "tanınan" sayılır.
const KNOWN_TOKEN_TTL: Duration = Duration::from_secs(6 * 60 * 60);
const KNOWN_TOKEN_MAX: usize = 4096;
/// Tanınan jeton IP sınırlarını aşar; küresel kovayı tek jeton boşaltmasın diye kendi sınırı vardır.
pub const KNOWN_TOKEN_WINDOW: Duration = Duration::from_secs(60);
pub const KNOWN_TOKEN_LIMIT: usize = 10;
const DEFAULT_RETRY_AFTER: Duration = Duration::from_secs(30);
const MAX_RETRY_AFTER: Duration = Duration::from_secs(300);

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
    /// Negatif önbellekten dönen ret: Discord'a istek gitmedi.
    UnauthorizedCached,
    NotInInstance,
    Busy,
    /// Devre açık ya da yerel kova boş: Discord'a istek gitmedi.
    BusyLocal,
    Upstream,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KnownTokenUse {
    Unknown,
    Allowed,
    Exhausted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VerifyInstanceOutcome {
    Verified,
    NotInInstanceFresh,
    NotInInstanceCached,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParticipantsFetch {
    Users(Vec<String>),
    NotInInstanceFresh,
    NotInInstanceCached { retry_after: Duration },
}

struct GuardState {
    tokens: f64,
    rate_per_sec: f64,
    burst: f64,
    last_refill: Instant,
    circuit_open_until: Option<Instant>,
}

impl GuardState {
    fn new(now: Instant, rate_per_sec: f64, burst: f64) -> Self {
        Self {
            tokens: burst,
            rate_per_sec,
            burst,
            last_refill: now,
            circuit_open_until: None,
        }
    }

    fn refill(&mut self, now: Instant) {
        let elapsed = now.saturating_duration_since(self.last_refill).as_secs_f64();
        if elapsed > 0.0 {
            self.tokens = (self.tokens + elapsed * self.rate_per_sec).min(self.burst);
            self.last_refill = now;
        }
    }

    fn is_circuit_open(&mut self, now: Instant) -> bool {
        match self.circuit_open_until {
            Some(until) if now < until => true,
            Some(_) => {
                self.circuit_open_until = None;
                false
            }
            None => false,
        }
    }

    fn trip_circuit(&mut self, retry_after: Duration) {
        let clamped = retry_after.min(MAX_RETRY_AFTER);
        let until = Instant::now() + clamped;
        self.circuit_open_until = Some(match self.circuit_open_until {
            Some(existing) if existing > until => existing,
            _ => until,
        });
    }
}

pub struct DiscordClient {
    config: DiscordConfig,
    http: reqwest::Client,
    semaphore: Semaphore,
    guard_state: StdMutex<GuardState>,
    verify_semaphore: Semaphore,
    verify_guard_state: StdMutex<GuardState>,
    participant_semaphore: Semaphore,
    participant_guard_state: StdMutex<GuardState>,
    neg_instance_cache_ttl: Duration,
    hash_state: RandomState,
    instance_cache: StdMutex<HashMap<(String, String), Instant>>,
    neg_instance_cache: StdMutex<HashMap<(String, String), Instant>>,
    neg_instance_missing_cache: StdMutex<HashMap<String, Instant>>,
    neg_token_cache: StdMutex<HashMap<u64, Instant>>,
    neg_code_cache: StdMutex<HashMap<u64, Instant>>,
    user_verify_limiter: StdMutex<UserVerifyLimiter>,
    known_tokens: StdMutex<HashMap<u64, KnownToken>>,
}

/// Geçerliliği Discord'dan görülmüş jetonun (yalnız özeti tutulur) son doğrulanma anı ve kullanım zamanları.
struct KnownToken {
    last_ok: Instant,
    uses: VecDeque<Instant>,
}

/// Discord kullanıcı kimliği (`user.id`) başına taze `verify_instance` çağrılarını sınırlar.
/// Tablo boyutu sınırlıdır; dolunca süresi dolanlar temizlenir, yine doluysa limit dışı en eski kayıt çıkarılır.
pub(crate) struct UserVerifyLimiter {
    entries: HashMap<String, VecDeque<Instant>>,
    limit: usize,
    window: Duration,
    max_entries: usize,
}

impl UserVerifyLimiter {
    pub(crate) fn new(limit: usize, window: Duration, max_entries: usize) -> Self {
        Self {
            entries: HashMap::new(),
            limit,
            window,
            max_entries: max_entries.max(1),
        }
    }

    pub(crate) fn check_and_record(&mut self, user_id: &str, now: Instant) -> bool {
        if self.limit == 0 {
            return true;
        }
        if let Some(times) = self.entries.get_mut(user_id) {
            prune_verify_window(times, now, self.window);
            if times.len() >= self.limit {
                return false;
            }
            times.push_back(now);
            return true;
        }

        if self.entries.len() >= self.max_entries {
            self.prune_expired(now);
            while self.entries.len() >= self.max_entries {
                let oldest_key = self
                    .entries
                    .iter()
                    .filter(|(_, times)| times.len() < self.limit)
                    .min_by_key(|(_, times)| times.back().copied())
                    .or_else(|| {
                        self.entries
                            .iter()
                            .min_by_key(|(_, times)| times.back().copied())
                    })
                    .map(|(k, _)| k.clone());
                let Some(evict) = oldest_key else {
                    break;
                };
                self.entries.remove(&evict);
            }
        }

        let mut times = VecDeque::with_capacity(self.limit.min(4));
        times.push_back(now);
        self.entries.insert(user_id.to_owned(), times);
        true
    }

    pub(crate) fn prune_expired(&mut self, now: Instant) {
        let window = self.window;
        self.entries.retain(|_, times| {
            prune_verify_window(times, now, window);
            !times.is_empty()
        });
    }
}

fn prune_verify_window(times: &mut VecDeque<Instant>, now: Instant, window: Duration) {
    while let Some(&front) = times.front() {
        if now.saturating_duration_since(front) >= window {
            times.pop_front();
        } else {
            break;
        }
    }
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
struct OAuth2ErrorResponse {
    #[serde(default)]
    error: Option<String>,
}

#[derive(Deserialize)]
struct OAuth2Application {
    id: String,
}

#[derive(Deserialize)]
struct OAuth2MeResponse {
    application: OAuth2Application,
    #[serde(default)]
    user: Option<MeResponse>,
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

fn parse_oauth2_me_response(
    json: &str,
    expected_client_id: &str,
) -> Result<DiscordUser, DiscordError> {
    let oauth: OAuth2MeResponse = serde_json::from_str(json).map_err(|_| DiscordError::Upstream)?;
    if oauth.application.id != expected_client_id {
        return Err(DiscordError::Unauthorized);
    }
    let Some(me) = oauth.user else {
        return Err(DiscordError::Unauthorized);
    };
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

fn parse_retry_after(headers: &reqwest::header::HeaderMap) -> Duration {
    let parsed = headers
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|secs| secs.is_finite() && *secs > 0.0);

    match parsed {
        Some(secs) => Duration::from_secs_f64(secs.min(MAX_RETRY_AFTER.as_secs_f64())),
        None => DEFAULT_RETRY_AFTER,
    }
}

fn is_global_rate_limit(headers: &reqwest::header::HeaderMap) -> bool {
    let is_global_flag = headers
        .get("x-ratelimit-global")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .is_some_and(|v| v.eq_ignore_ascii_case("true"));
    if is_global_flag {
        return true;
    }

    headers
        .get("x-ratelimit-scope")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .is_some_and(|v| {
            v.eq_ignore_ascii_case("global") || v.eq_ignore_ascii_case("shared")
        })
}

fn cache_remaining_valid<K: Eq + Hash>(
    cache: &StdMutex<HashMap<K, Instant>>,
    key: &K,
    ttl: Duration,
    now: Instant,
) -> Option<Duration> {
    if let Ok(mut map) = cache.lock() {
        if let Some(&cached_at) = map.get(key) {
            let elapsed = now.saturating_duration_since(cached_at);
            if elapsed < ttl {
                return Some(ttl - elapsed);
            }
            map.remove(key);
        }
    }
    None
}

fn cache_contains_valid<K: Eq + Hash>(
    cache: &StdMutex<HashMap<K, Instant>>,
    key: &K,
    ttl: Duration,
    now: Instant,
) -> bool {
    cache_remaining_valid(cache, key, ttl, now).is_some()
}

fn cache_insert<K: Eq + Hash>(
    cache: &StdMutex<HashMap<K, Instant>>,
    key: K,
    ttl: Duration,
    now: Instant,
) {
    if let Ok(mut map) = cache.lock() {
        if map.len() >= MAX_CACHE_ENTRIES && !map.contains_key(&key) {
            map.retain(|_, ts| now.saturating_duration_since(*ts) < ttl);
            if map.len() >= MAX_CACHE_ENTRIES {
                map.clear();
            }
        }
        map.insert(key, now);
    }
}

impl DiscordClient {
    pub fn new(config: DiscordConfig) -> Self {
        let http = reqwest::Client::builder()
            .timeout(HTTP_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("HTTP istemcisi oluşturulamadı");

        let now = Instant::now();
        Self {
            config,
            http,
            semaphore: Semaphore::new(MAX_CONCURRENT_REQUESTS),
            guard_state: StdMutex::new(GuardState::new(
                now,
                TOKEN_BUCKET_RATE_PER_SEC,
                TOKEN_BUCKET_BURST,
            )),
            verify_semaphore: Semaphore::new(VERIFY_MAX_CONCURRENT_REQUESTS),
            verify_guard_state: StdMutex::new(GuardState::new(
                now,
                VERIFY_BUCKET_RATE_PER_SEC,
                VERIFY_BUCKET_BURST,
            )),
            participant_semaphore: Semaphore::new(PARTICIPANT_MAX_CONCURRENT_REQUESTS),
            participant_guard_state: StdMutex::new(GuardState::new(
                now,
                PARTICIPANT_BUCKET_RATE_PER_SEC,
                PARTICIPANT_BUCKET_BURST,
            )),
            neg_instance_cache_ttl: NEG_INSTANCE_CACHE_TTL,
            hash_state: RandomState::new(),
            instance_cache: StdMutex::new(HashMap::new()),
            neg_instance_cache: StdMutex::new(HashMap::new()),
            neg_instance_missing_cache: StdMutex::new(HashMap::new()),
            neg_token_cache: StdMutex::new(HashMap::new()),
            neg_code_cache: StdMutex::new(HashMap::new()),
            user_verify_limiter: StdMutex::new(UserVerifyLimiter::new(
                USER_VERIFY_LIMIT,
                USER_VERIFY_WINDOW,
                USER_VERIFY_MAX_ENTRIES,
            )),
            known_tokens: StdMutex::new(HashMap::new()),
        }
    }

    fn remember_token(&self, token: &str, now: Instant) {
        let key = self.hash_value(token);
        let mut map = self.known_tokens.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = map.get_mut(&key) {
            entry.last_ok = now;
            return;
        }
        if map.len() >= KNOWN_TOKEN_MAX {
            map.retain(|_, e| now.saturating_duration_since(e.last_ok) < KNOWN_TOKEN_TTL);
            if map.len() >= KNOWN_TOKEN_MAX {
                if let Some(oldest) = map.iter().min_by_key(|(_, e)| e.last_ok).map(|(&k, _)| k) {
                    map.remove(&oldest);
                }
            }
        }
        map.insert(
            key,
            KnownToken {
                last_ok: now,
                uses: VecDeque::new(),
            },
        );
    }

    fn forget_token(&self, token: &str) {
        let key = self.hash_value(token);
        self.known_tokens
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&key);
    }

    /// Jeton tanınıyorsa ve kendi sınırını aşmadıysa kullanımı yazar ve `Allowed` döner.
    /// Jetonun hâlâ geçerli olduğunu kanıtlamaz; çağıran yine `fetch_me` ile doğrular.
    /// Sınırı dolan jeton `Exhausted` döner; çağıran onu tanınmayan jeton yoluna düşürmemeli.
    pub fn use_known_token(&self, token: &str, now: Instant) -> KnownTokenUse {
        let key = self.hash_value(token);
        let mut map = self.known_tokens.lock().unwrap_or_else(|e| e.into_inner());
        let Some(entry) = map.get_mut(&key) else {
            return KnownTokenUse::Unknown;
        };
        if now.saturating_duration_since(entry.last_ok) >= KNOWN_TOKEN_TTL {
            map.remove(&key);
            return KnownTokenUse::Unknown;
        }
        prune_verify_window(&mut entry.uses, now, KNOWN_TOKEN_WINDOW);
        if entry.uses.len() >= KNOWN_TOKEN_LIMIT {
            return KnownTokenUse::Exhausted;
        }
        entry.uses.push_back(now);
        KnownTokenUse::Allowed
    }

    pub fn neg_instance_cache_ttl(&self) -> Duration {
        self.neg_instance_cache_ttl
    }

    pub fn prune_user_verify_limiter(&self, now: Instant) {
        self.user_verify_limiter
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .prune_expired(now);
    }

    #[cfg(test)]
    pub fn with_neg_instance_cache_ttl(mut self, ttl: Duration) -> Self {
        self.neg_instance_cache_ttl = ttl;
        self
    }

    #[cfg(test)]
    pub fn with_user_verify_window(mut self, window: Duration) -> Self {
        self.user_verify_limiter = StdMutex::new(UserVerifyLimiter::new(
            USER_VERIFY_LIMIT,
            window,
            USER_VERIFY_MAX_ENTRIES,
        ));
        self
    }

    fn hash_value(&self, value: &str) -> u64 {
        let mut hasher = self.hash_state.build_hasher();
        value.hash(&mut hasher);
        hasher.finish()
    }

    fn is_circuit_open(&self, now: Instant) -> bool {
        self.guard_state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_circuit_open(now)
    }

    fn trip_circuit(&self, retry_after: Duration) {
        self.guard_state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .trip_circuit(retry_after);
    }

    fn is_participant_circuit_open(&self, now: Instant) -> bool {
        self.participant_guard_state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_circuit_open(now)
    }

    fn trip_participant_circuit(&self, retry_after: Duration) {
        self.participant_guard_state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .trip_circuit(retry_after);
    }

    fn handle_rate_limit(&self, headers: &reqwest::header::HeaderMap, always_trip: bool) {
        if always_trip || is_global_rate_limit(headers) {
            self.trip_circuit(parse_retry_after(headers));
        }
    }

    /// Join/token için küresel koruyucu:
    /// devre kesici + token kovası (10/sn, patlama 20) + eşzamanlılık semaforu (≤ 8).
    async fn acquire_outbound_permit(&self) -> Result<SemaphorePermit<'_>, DiscordError> {
        {
            let mut guard = self.guard_state.lock().unwrap_or_else(|e| e.into_inner());
            let now = Instant::now();
            if guard.is_circuit_open(now) {
                return Err(DiscordError::BusyLocal);
            }
            guard.refill(now);
            if guard.tokens < 1.0 {
                return Err(DiscordError::BusyLocal);
            }
            guard.tokens -= 1.0;
        }

        let permit = self
            .semaphore
            .acquire()
            .await
            .map_err(|_| DiscordError::BusyLocal)?;

        if self.is_circuit_open(Instant::now()) {
            return Err(DiscordError::BusyLocal);
        }

        Ok(permit)
    }

    /// `verify_instance` için küresel kovadan yalıtılmış pay:
    /// kendi token kovası (3/sn, patlama 6) + kendi semaforu (≤ 4).
    /// Küresel devre açıksa yine Busy döner, fakat geçersiz jeton selinin tükettiği
    /// küresel kovadan etkilenmez.
    async fn acquire_verify_permit(&self) -> Result<SemaphorePermit<'_>, DiscordError> {
        let now = Instant::now();
        if self.is_circuit_open(now) {
            return Err(DiscordError::Busy);
        }
        {
            let mut guard = self
                .verify_guard_state
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            guard.refill(now);
            if guard.tokens < 1.0 {
                return Err(DiscordError::Busy);
            }
            guard.tokens -= 1.0;
        }

        let permit = self
            .verify_semaphore
            .acquire()
            .await
            .map_err(|_| DiscordError::Busy)?;

        if self.is_circuit_open(Instant::now()) {
            return Err(DiscordError::Busy);
        }

        Ok(permit)
    }

    /// Katılımcı kontrolü (`fetch_instance_participants`) için küresel kovadan yalıtılmış pay:
    /// kendi devre kesicisi + kendi token kovası (3/sn, patlama 6) + kendi semaforu (≤ 2).
    /// Küresel devre açıksa yine Busy döner, fakat küresel kovadan jeton tüketmez.
    async fn acquire_participant_permit(&self) -> Result<SemaphorePermit<'_>, DiscordError> {
        let now = Instant::now();
        if self.is_circuit_open(now) {
            return Err(DiscordError::Busy);
        }
        {
            let mut guard = self
                .participant_guard_state
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            if guard.is_circuit_open(now) {
                return Err(DiscordError::Busy);
            }
            guard.refill(now);
            if guard.tokens < 1.0 {
                return Err(DiscordError::Busy);
            }
            guard.tokens -= 1.0;
        }

        let permit = self
            .participant_semaphore
            .acquire()
            .await
            .map_err(|_| DiscordError::Busy)?;

        let after = Instant::now();
        if self.is_circuit_open(after) || self.is_participant_circuit_open(after) {
            return Err(DiscordError::Busy);
        }

        Ok(permit)
    }

    /// OAuth2 yetkilendirme kodunu Discord access_token ile takas eder.
    pub async fn exchange_code(&self, code: &str) -> Result<String, DiscordError> {
        if !validate_code(code) {
            return Err(DiscordError::InvalidInput);
        }

        let now = Instant::now();
        if self.is_circuit_open(now) {
            return Err(DiscordError::BusyLocal);
        }

        let code_hash = self.hash_value(code);
        if cache_contains_valid(&self.neg_code_cache, &code_hash, NEG_CODE_CACHE_TTL, now) {
            return Err(DiscordError::UnauthorizedCached);
        }

        let _permit = self.acquire_outbound_permit().await?;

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

        let status = resp.status();
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            self.handle_rate_limit(resp.headers(), true);
            return Err(DiscordError::Busy);
        }
        if status == reqwest::StatusCode::BAD_REQUEST {
            let is_invalid_grant = resp
                .text()
                .await
                .ok()
                .and_then(|body| serde_json::from_str::<OAuth2ErrorResponse>(&body).ok())
                .and_then(|parsed| parsed.error)
                .is_some_and(|err| err == "invalid_grant");

            if is_invalid_grant {
                cache_insert(
                    &self.neg_code_cache,
                    code_hash,
                    NEG_CODE_CACHE_TTL,
                    Instant::now(),
                );
                return Err(DiscordError::Unauthorized);
            }

            eprintln!(
                "[discord] /oauth2/token HTTP 400 (invalid_grant dışı); sunucu yapılandırması kontrol edilmeli"
            );
            return Err(DiscordError::Upstream);
        }
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            eprintln!(
                "[discord] /oauth2/token HTTP {}; sunucu yapılandırması kontrol edilmeli",
                status.as_u16()
            );
            return Err(DiscordError::Upstream);
        }
        if !status.is_success() {
            return Err(DiscordError::Upstream);
        }

        let parsed: TokenResponse = resp.json().await.map_err(|_| DiscordError::Upstream)?;
        if !validate_access_token(&parsed.access_token) {
            return Err(DiscordError::Upstream);
        }
        self.remember_token(&parsed.access_token, Instant::now());
        Ok(parsed.access_token)
    }

    /// Bearer access_token ile /oauth2/@me üzerinden uygulama kimliğini ve kullanıcı bilgisini getirir.
    pub async fn fetch_me(&self, access_token: &str) -> Result<DiscordUser, DiscordError> {
        if !validate_access_token(access_token) {
            return Err(DiscordError::InvalidInput);
        }

        let now = Instant::now();
        if self.is_circuit_open(now) {
            return Err(DiscordError::BusyLocal);
        }

        let token_hash = self.hash_value(access_token);
        if cache_contains_valid(&self.neg_token_cache, &token_hash, NEG_TOKEN_CACHE_TTL, now) {
            return Err(DiscordError::UnauthorizedCached);
        }

        let _permit = self.acquire_outbound_permit().await?;

        let url = format!("{}/oauth2/@me", self.config.api_base);
        let resp = self
            .http
            .get(&url)
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|_| DiscordError::Upstream)?;

        let status = resp.status();
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            self.handle_rate_limit(resp.headers(), false);
            return Err(DiscordError::Busy);
        }
        if matches!(
            status,
            reqwest::StatusCode::BAD_REQUEST
                | reqwest::StatusCode::UNAUTHORIZED
                | reqwest::StatusCode::FORBIDDEN
        ) {
            cache_insert(
                &self.neg_token_cache,
                token_hash,
                NEG_TOKEN_CACHE_TTL,
                Instant::now(),
            );
            self.forget_token(access_token);
            return Err(DiscordError::Unauthorized);
        }
        if !status.is_success() {
            return Err(DiscordError::Upstream);
        }

        let body = resp.text().await.map_err(|_| DiscordError::Upstream)?;
        match parse_oauth2_me_response(&body, &self.config.client_id) {
            Ok(user) => {
                self.remember_token(access_token, Instant::now());
                Ok(user)
            }
            Err(DiscordError::Unauthorized) => {
                self.forget_token(access_token);
                cache_insert(
                    &self.neg_token_cache,
                    token_hash,
                    NEG_TOKEN_CACHE_TTL,
                    Instant::now(),
                );
                Err(DiscordError::Unauthorized)
            }
            Err(err) => Err(err),
        }
    }

    /// Kullanıcının belirtilen Discord Activity instance katılımcısı olduğunu Bot token ile doğrular.
    /// Başarılı sonuçlar (instance_id, discord_id) anahtarıyla 60 sn, başarısızlar 5 sn önbelleğe alınır.
    /// Taze `NotInInstance` ile negatif önbellek isabetini ayırt eder.
    pub async fn verify_instance_detailed(
        &self,
        instance_id: &str,
        discord_id: &str,
    ) -> Result<VerifyInstanceOutcome, DiscordError> {
        if !validate_instance_id(instance_id) || !validate_discord_id(discord_id) {
            return Err(DiscordError::InvalidInput);
        }

        let now = Instant::now();
        if self.is_circuit_open(now) {
            return Err(DiscordError::Busy);
        }

        let cache_key = (instance_id.to_owned(), discord_id.to_owned());
        if cache_contains_valid(&self.instance_cache, &cache_key, INSTANCE_CACHE_TTL, now) {
            return Ok(VerifyInstanceOutcome::Verified);
        }
        if cache_contains_valid(
            &self.neg_instance_cache,
            &cache_key,
            self.neg_instance_cache_ttl,
            now,
        ) {
            return Ok(VerifyInstanceOutcome::NotInInstanceCached);
        }

        {
            let mut limiter = self
                .user_verify_limiter
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            if !limiter.check_and_record(discord_id, now) {
                return Err(DiscordError::Busy);
            }
        }

        let _permit = self.acquire_verify_permit().await?;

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
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            self.handle_rate_limit(resp.headers(), true);
            return Err(DiscordError::Busy);
        }
        if status == reqwest::StatusCode::NOT_FOUND {
            cache_insert(
                &self.neg_instance_cache,
                cache_key,
                self.neg_instance_cache_ttl,
                Instant::now(),
            );
            return Ok(VerifyInstanceOutcome::NotInInstanceFresh);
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
            cache_insert(
                &self.neg_instance_cache,
                cache_key,
                self.neg_instance_cache_ttl,
                Instant::now(),
            );
            return Ok(VerifyInstanceOutcome::NotInInstanceFresh);
        }

        cache_insert(
            &self.instance_cache,
            cache_key,
            INSTANCE_CACHE_TTL,
            Instant::now(),
        );

        Ok(VerifyInstanceOutcome::Verified)
    }

    /// `verify_instance_detailed` için geriye uyumlu kısa arayüz.
    #[allow(dead_code)]
    pub async fn verify_instance(
        &self,
        instance_id: &str,
        discord_id: &str,
    ) -> Result<(), DiscordError> {
        match self.verify_instance_detailed(instance_id, discord_id).await? {
            VerifyInstanceOutcome::Verified => Ok(()),
            VerifyInstanceOutcome::NotInInstanceFresh
            | VerifyInstanceOutcome::NotInInstanceCached => Err(DiscordError::NotInInstance),
        }
    }

    /// Belirtilen Discord Activity instance'ının güncel katılımcı kimlik listesini Bot token ile çeker.
    /// Pozitif önbellek atlanır; ayrı katılımcı kovası/devre kesicisi ve 404 negatif önbelleği (5 sn) geçerlidir.
    /// Bu route'un 429'u yalnız bu route'u `Retry-After` kadar askıya alır, küresel devreyi açmaz.
    pub async fn fetch_instance_participants_detailed(
        &self,
        instance_id: &str,
    ) -> Result<ParticipantsFetch, DiscordError> {
        if !validate_instance_id(instance_id) {
            return Err(DiscordError::InvalidInput);
        }

        let now = Instant::now();
        if self.is_circuit_open(now) || self.is_participant_circuit_open(now) {
            return Err(DiscordError::Busy);
        }

        let inst_key = instance_id.to_owned();
        if let Some(retry_after) = cache_remaining_valid(
            &self.neg_instance_missing_cache,
            &inst_key,
            self.neg_instance_cache_ttl,
            now,
        ) {
            return Ok(ParticipantsFetch::NotInInstanceCached { retry_after });
        }

        let _permit = self.acquire_participant_permit().await?;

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
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            self.trip_participant_circuit(parse_retry_after(resp.headers()));
            return Err(DiscordError::Busy);
        }
        if status == reqwest::StatusCode::NOT_FOUND {
            cache_insert(
                &self.neg_instance_missing_cache,
                inst_key,
                self.neg_instance_cache_ttl,
                Instant::now(),
            );
            if let Ok(mut map) = self.instance_cache.lock() {
                map.retain(|(inst, _), _| inst.as_str() != instance_id);
            }
            return Ok(ParticipantsFetch::NotInInstanceFresh);
        }
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return Err(DiscordError::Unauthorized);
        }
        if !status.is_success() {
            return Err(DiscordError::Upstream);
        }

        let body: ActivityInstanceResponse =
            resp.json().await.map_err(|_| DiscordError::Upstream)?;

        // Listeden çıkmış kullanıcıların pozitif önbelleğini temizle ki taze kontrol yapılsın
        if let Ok(mut map) = self.instance_cache.lock() {
            map.retain(|(inst, uid), _| {
                inst.as_str() != instance_id || body.users.iter().any(|u| u == uid)
            });
        }

        Ok(ParticipantsFetch::Users(body.users))
    }

    /// `fetch_instance_participants_detailed` için geriye uyumlu kısa arayüz.
    #[allow(dead_code)]
    pub async fn fetch_instance_participants(
        &self,
        instance_id: &str,
    ) -> Result<Vec<String>, DiscordError> {
        match self.fetch_instance_participants_detailed(instance_id).await? {
            ParticipantsFetch::Users(users) => Ok(users),
            ParticipantsFetch::NotInInstanceFresh
            | ParticipantsFetch::NotInInstanceCached { .. } => Err(DiscordError::NotInInstance),
        }
    }
}

#[cfg(test)]
pub(crate) mod test_helpers {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, OnceLock};

    use axum::extract::{Path, State};
    use axum::http::{
        header::{HeaderName, AUTHORIZATION, RETRY_AFTER},
        HeaderMap, HeaderValue, StatusCode,
    };
    use axum::response::{IntoResponse, Response};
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

    #[derive(Clone)]
    pub enum MockInstanceBehavior {
        Users(Vec<String>),
        Status(StatusCode),
    }

    #[derive(Clone, Default)]
    pub struct MockDiscordState {
        pub token_calls: Arc<AtomicUsize>,
        pub me_calls: Arc<AtomicUsize>,
        pub verify_calls: Arc<AtomicUsize>,
        pub instance_overrides: Arc<std::sync::Mutex<HashMap<String, MockInstanceBehavior>>>,
    }

    impl MockDiscordState {
        pub fn set_instance_users(&self, instance_id: &str, users: &[&str]) {
            self.instance_overrides
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .insert(
                    instance_id.to_owned(),
                    MockInstanceBehavior::Users(users.iter().map(|s| (*s).to_owned()).collect()),
                );
        }

        pub fn set_instance_status(&self, instance_id: &str, status: StatusCode) {
            self.instance_overrides
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .insert(instance_id.to_owned(), MockInstanceBehavior::Status(status));
        }
    }

    fn too_many_requests(
        retry_after: Option<&'static str>,
        global: bool,
        scope: Option<&'static str>,
    ) -> Response {
        let mut resp = StatusCode::TOO_MANY_REQUESTS.into_response();
        if let Some(val) = retry_after {
            resp.headers_mut()
                .insert(RETRY_AFTER, HeaderValue::from_static(val));
        }
        if global {
            resp.headers_mut().insert(
                HeaderName::from_static("x-ratelimit-global"),
                HeaderValue::from_static("true"),
            );
        }
        if let Some(sc) = scope {
            resp.headers_mut().insert(
                HeaderName::from_static("x-ratelimit-scope"),
                HeaderValue::from_static(sc),
            );
        }
        resp
    }

    async fn mock_oauth_token(
        State(state): State<MockDiscordState>,
        Form(form): Form<HashMap<String, String>>,
    ) -> impl IntoResponse {
        state.token_calls.fetch_add(1, Ordering::SeqCst);
        let client_id = form.get("client_id").map(String::as_str);
        let client_secret = form.get("client_secret").map(String::as_str);
        let grant_type = form.get("grant_type").map(String::as_str);
        let code = form.get("code").map(String::as_str);

        if code == Some("rate_limit_code") {
            return too_many_requests(Some("60"), true, Some("global"));
        }
        if code == Some("rate_limit_no_header") {
            return too_many_requests(None, true, None);
        }
        if code == Some("rate_limit_user_code") {
            return too_many_requests(Some("60"), false, Some("user"));
        }
        if code == Some("rate_limit_plain_code") {
            return too_many_requests(None, false, None);
        }
        if code == Some("server_err_code") {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
        if code == Some("invalid_client_code") {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "invalid_client" })),
            )
                .into_response();
        }
        if code == Some("bad_json_400_code") {
            return (StatusCode::BAD_REQUEST, "not-json").into_response();
        }
        if code == Some("unauth_client_code") {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        if code == Some("forbidden_client_code") {
            return StatusCode::FORBIDDEN.into_response();
        }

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

    async fn mock_oauth2_me(
        State(state): State<MockDiscordState>,
        headers: HeaderMap,
    ) -> impl IntoResponse {
        state.me_calls.fetch_add(1, Ordering::SeqCst);
        let auth = headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok());
        match auth {
            Some("Bearer tok_429") => too_many_requests(Some("60"), true, None),
            Some("Bearer tok_429_user") => too_many_requests(Some("60"), false, Some("user")),
            Some("Bearer tok_429_plain") => too_many_requests(Some("60"), false, None),
            Some("Bearer tok_429_scope_global") => {
                too_many_requests(Some("60"), false, Some("global"))
            }
            Some("Bearer tok_429_scope_shared") => {
                too_many_requests(Some("60"), false, Some("shared"))
            }
            Some("Bearer tok_other_app") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "application": { "id": "other_app" },
                    "user": {
                        "id": "111222333",
                        "username": "mirac_user",
                        "global_name": "Miraç",
                        "avatar": null
                    }
                })),
            )
                .into_response(),
            Some("Bearer tok_no_user") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "application": { "id": "test_app" },
                    "scopes": ["guilds"]
                })),
            )
                .into_response(),
            Some("Bearer tok_ok") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "application": { "id": "test_app" },
                    "user": {
                        "id": "111222333",
                        "username": "mirac_user",
                        "global_name": "Miraç",
                        "avatar": "a_deadbeef1234"
                    }
                })),
            )
                .into_response(),
            Some("Bearer tok_no_global") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "application": { "id": "test_app" },
                    "user": {
                        "id": "444555666",
                        "username": "fallback_nick",
                        "global_name": null,
                        "avatar": null
                    }
                })),
            )
                .into_response(),
            Some("Bearer tok_url_avatar") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "application": { "id": "test_app" },
                    "user": {
                        "id": "777888999",
                        "username": "url_tester",
                        "global_name": "UrlTest",
                        "avatar": "https://evil.example/a.png"
                    }
                })),
            )
                .into_response(),
            Some("Bearer tok_u1") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "application": { "id": "test_app" },
                    "user": {
                        "id": "10001",
                        "username": "u1",
                        "global_name": "Oyuncu1",
                        "avatar": null
                    }
                })),
            )
                .into_response(),
            Some("Bearer tok_u2") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "application": { "id": "test_app" },
                    "user": {
                        "id": "10002",
                        "username": "u2",
                        "global_name": "Oyuncu2",
                        "avatar": null
                    }
                })),
            )
                .into_response(),
            Some("Bearer tok_u3") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "application": { "id": "test_app" },
                    "user": {
                        "id": "10003",
                        "username": "u3",
                        "global_name": "Oyuncu3",
                        "avatar": null
                    }
                })),
            )
                .into_response(),
            Some("Bearer tok_u4") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "application": { "id": "test_app" },
                    "user": {
                        "id": "10004",
                        "username": "u4",
                        "global_name": "Oyuncu4",
                        "avatar": null
                    }
                })),
            )
                .into_response(),
            Some("Bearer tok_u5") => (
                StatusCode::OK,
                Json(serde_json::json!({
                    "application": { "id": "test_app" },
                    "user": {
                        "id": "10005",
                        "username": "u5",
                        "global_name": "Saloncu",
                        "avatar": null
                    }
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

        if let Some(behavior) = state
            .instance_overrides
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&instance_id)
            .cloned()
        {
            return match behavior {
                MockInstanceBehavior::Users(users) => (
                    StatusCode::OK,
                    Json(serde_json::json!({
                        "application_id": "test_app",
                        "instance_id": instance_id,
                        "users": users
                    })),
                )
                    .into_response(),
                MockInstanceBehavior::Status(code) => code.into_response(),
            };
        }

        match instance_id.as_str() {
            "inst-429" => too_many_requests(Some("60"), true, None),
            "inst-429-user" => too_many_requests(Some("60"), false, Some("user")),
            "inst-429-plain" => too_many_requests(None, false, None),
            "inst-500" => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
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

    pub async fn spawn_mock_discord_full() -> (String, MockDiscordState) {
        let state = MockDiscordState::default();
        let ret_state = state.clone();
        let app = Router::new()
            .route("/oauth2/token", post(mock_oauth_token))
            .route("/oauth2/@me", get(mock_oauth2_me))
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

        (format!("http://{addr}"), ret_state)
    }

    pub async fn spawn_mock_discord() -> (String, Arc<AtomicUsize>) {
        let (base, state) = spawn_mock_discord_full().await;
        (base, state.verify_calls)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::Ordering;

    use super::test_helpers::{
        env_lock, spawn_mock_discord, spawn_mock_discord_full, EnvGuard, MockDiscordState,
    };
    use super::*;

    async fn client_from_mock_full() -> (DiscordClient, MockDiscordState) {
        let (base, state) = spawn_mock_discord_full().await;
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
        (DiscordClient::new(config), state)
    }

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
        assert_eq!(err, DiscordError::Unauthorized);

        let err500 = client
            .exchange_code("server_err_code")
            .await
            .expect_err("500 sunucu hatası Upstream dönmeli");
        assert_eq!(err500, DiscordError::Upstream);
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

    #[tokio::test]
    async fn kova_bosalinca_cagri_yapilmiyor() {
        let (client, state) = client_from_mock_full().await;

        let futs: Vec<_> = (0..30)
            .map(|i| {
                let tok = format!("tok_burst_{i}");
                let c = &client;
                async move { c.fetch_me(&tok).await }
            })
            .collect();
        let results = futures_util::future::join_all(futs).await;

        let busy_count = results
            .iter()
            .filter(|r| matches!(r, Err(DiscordError::BusyLocal)))
            .count();
        let unauth_count = results
            .iter()
            .filter(|r| matches!(r, Err(DiscordError::Unauthorized)))
            .count();

        assert!(
            busy_count >= 5,
            "patlama (20) aşıldığında kova boşalmalı; busy={busy_count}"
        );
        assert_eq!(busy_count + unauth_count, 30);
        assert_eq!(
            state.me_calls.load(Ordering::SeqCst),
            unauth_count,
            "kova boşken yapılan çağrılar API'ye gitmemeli"
        );
    }

    #[tokio::test]
    async fn negatif_onbellek_401_ikinci_denemede_apiye_gitmiyor() {
        let (client, state) = client_from_mock_full().await;

        // fetch_me 401 -> 60 sn negatif önbellek
        assert_eq!(
            client.fetch_me("tok_wrong_neg").await,
            Err(DiscordError::Unauthorized)
        );
        assert_eq!(state.me_calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            client.fetch_me("tok_wrong_neg").await,
            Err(DiscordError::UnauthorizedCached)
        );
        assert_eq!(
            state.me_calls.load(Ordering::SeqCst),
            1,
            "ikinci 401 denemesi API'ye gitmemeli"
        );

        // verify_instance listede değil & 404 -> 5 sn negatif önbellek
        assert_eq!(
            client.verify_instance("inst-1:abc", "555000111").await,
            Err(DiscordError::NotInInstance)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            client.verify_instance("inst-1:abc", "555000111").await,
            Err(DiscordError::NotInInstance)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);

        assert_eq!(
            client.verify_instance("inst-missing", "111222333").await,
            Err(DiscordError::NotInInstance)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 2);
        assert_eq!(
            client.verify_instance("inst-missing", "111222333").await,
            Err(DiscordError::NotInInstance)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 2);

        // exchange_code 400 -> 60 sn negatif önbellek
        assert_eq!(
            client.exchange_code("bad_code_neg").await,
            Err(DiscordError::Unauthorized)
        );
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            client.exchange_code("bad_code_neg").await,
            Err(DiscordError::UnauthorizedCached)
        );
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn taninan_jeton_takas_ve_dogrulamayla_ogrenilir_sinirli_ve_suresi_dolar() {
        let (client, _state) = client_from_mock_full().await;
        let now = Instant::now();

        // Doğrulanmamış ve geçersiz jeton tanınmaz
        assert_eq!(client.use_known_token("tok_ok", now), KnownTokenUse::Unknown);
        assert!(client.fetch_me("tok_wrong_known").await.is_err());
        assert_eq!(client.use_known_token("tok_wrong_known", now), KnownTokenUse::Unknown);

        // Kod takasından gelen jeton tanınır; pencere başına KNOWN_TOKEN_LIMIT kullanım
        assert_eq!(client.exchange_code("good_code").await, Ok("tok_ok".to_owned()));
        let now = Instant::now();
        for _ in 0..KNOWN_TOKEN_LIMIT {
            assert_eq!(client.use_known_token("tok_ok", now), KnownTokenUse::Allowed);
        }
        assert_eq!(client.use_known_token("tok_ok", now), KnownTokenUse::Exhausted);
        assert_eq!(client.use_known_token("tok_ok", now + KNOWN_TOKEN_WINDOW), KnownTokenUse::Allowed);

        // Süre dolunca ya da Discord reddedince unutulur
        assert_eq!(client.use_known_token("tok_ok", now + KNOWN_TOKEN_TTL + Duration::from_secs(1)), KnownTokenUse::Unknown);
        client.remember_token("tok_wrong_known2", now);
        assert_eq!(client.use_known_token("tok_wrong_known2", now), KnownTokenUse::Allowed);
        assert_eq!(
            client.fetch_me("tok_wrong_known2").await,
            Err(DiscordError::Unauthorized)
        );
        assert_eq!(client.use_known_token("tok_wrong_known2", now), KnownTokenUse::Unknown);

        // Tablo sınırlı kalır, en eski düşer
        for i in 0..=KNOWN_TOKEN_MAX {
            client.remember_token(&format!("t{i}"), now + Duration::from_millis(i as u64));
        }
        assert_eq!(client.known_tokens.lock().unwrap().len(), KNOWN_TOKEN_MAX);
        assert_eq!(client.use_known_token("t0", now + Duration::from_secs(5)), KnownTokenUse::Unknown);
        assert_eq!(client.use_known_token("t1", now + Duration::from_secs(5)), KnownTokenUse::Allowed);
    }

    #[tokio::test]
    async fn devre_kesici_429_sonrasi_apiye_gitmiyor() {
        let (client, state) = client_from_mock_full().await;

        assert_eq!(client.fetch_me("tok_429").await, Err(DiscordError::Busy));
        assert_eq!(state.me_calls.load(Ordering::SeqCst), 1);

        // Devre açıkken hiçbir uç Discord API'ye gitmemeli
        assert_eq!(client.fetch_me("tok_ok").await, Err(DiscordError::BusyLocal));
        assert_eq!(
            client.exchange_code("good_code").await,
            Err(DiscordError::BusyLocal)
        );
        assert_eq!(
            client.verify_instance("inst-1:abc", "111222333").await,
            Err(DiscordError::Busy)
        );

        assert_eq!(state.me_calls.load(Ordering::SeqCst), 1);
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 0);
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 0);

        // Retry-After ayrıştırma sınırları (varsayılan 30 sn, üst sınır 300 sn)
        let empty = reqwest::header::HeaderMap::new();
        assert_eq!(parse_retry_after(&empty), DEFAULT_RETRY_AFTER);

        let mut h45 = reqwest::header::HeaderMap::new();
        h45.insert(
            reqwest::header::RETRY_AFTER,
            reqwest::header::HeaderValue::from_static("45"),
        );
        assert_eq!(parse_retry_after(&h45), Duration::from_secs(45));

        let mut h999 = reqwest::header::HeaderMap::new();
        h999.insert(
            reqwest::header::RETRY_AFTER,
            reqwest::header::HeaderValue::from_static("999"),
        );
        assert_eq!(parse_retry_after(&h999), MAX_RETRY_AFTER);

        let mut hbad = reqwest::header::HeaderMap::new();
        hbad.insert(
            reqwest::header::RETRY_AFTER,
            reqwest::header::HeaderValue::from_static("invalid"),
        );
        assert_eq!(parse_retry_after(&hbad), DEFAULT_RETRY_AFTER);
    }

    #[tokio::test]
    async fn kullanici_429_devreyi_acmiyor_global_ve_shared_aciyor() {
        // 1) fetch_me için kullanıcıya özel veya başlıksız 429 devreyi açmamalı
        let (client, state) = client_from_mock_full().await;

        assert_eq!(
            client.fetch_me("tok_429_user").await,
            Err(DiscordError::Busy)
        );
        assert!(
            client.fetch_me("tok_ok").await.is_ok(),
            "X-RateLimit-Scope: user devreyi açmamalı"
        );

        assert_eq!(
            client.fetch_me("tok_429_plain").await,
            Err(DiscordError::Busy)
        );
        assert!(
            client.fetch_me("tok_ok").await.is_ok(),
            "global/scope başlığı olmayan 429 fetch_me için devreyi açmamalı"
        );
        assert_eq!(state.me_calls.load(Ordering::SeqCst), 4);

        // 2) X-RateLimit-Global: true devreyi açmalı
        let (c_global, s_global) = client_from_mock_full().await;
        assert_eq!(c_global.fetch_me("tok_429").await, Err(DiscordError::Busy));
        assert_eq!(c_global.fetch_me("tok_ok").await, Err(DiscordError::BusyLocal));
        assert_eq!(s_global.me_calls.load(Ordering::SeqCst), 1);

        // 3) X-RateLimit-Scope: global devreyi açmalı
        let (c_scope_g, s_scope_g) = client_from_mock_full().await;
        assert_eq!(
            c_scope_g.fetch_me("tok_429_scope_global").await,
            Err(DiscordError::Busy)
        );
        assert_eq!(c_scope_g.fetch_me("tok_ok").await, Err(DiscordError::BusyLocal));
        assert_eq!(s_scope_g.me_calls.load(Ordering::SeqCst), 1);

        // 4) X-RateLimit-Scope: shared devreyi açmalı
        let (c_scope_s, s_scope_s) = client_from_mock_full().await;
        assert_eq!(
            c_scope_s.fetch_me("tok_429_scope_shared").await,
            Err(DiscordError::Busy)
        );
        assert_eq!(c_scope_s.fetch_me("tok_ok").await, Err(DiscordError::BusyLocal));
        assert_eq!(s_scope_s.me_calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn uygulama_kimlikli_uclar_her_429da_devreyi_acar() {
        // 1) exchange_code: X-RateLimit-Scope: user olsa bile devreyi açmalı
        let (c_tok_user, s_tok_user) = client_from_mock_full().await;
        assert_eq!(
            c_tok_user.exchange_code("rate_limit_user_code").await,
            Err(DiscordError::Busy)
        );
        assert_eq!(
            c_tok_user.exchange_code("good_code").await,
            Err(DiscordError::BusyLocal)
        );
        assert_eq!(
            c_tok_user.fetch_me("tok_ok").await,
            Err(DiscordError::BusyLocal)
        );
        assert_eq!(s_tok_user.token_calls.load(Ordering::SeqCst), 1);
        assert_eq!(s_tok_user.me_calls.load(Ordering::SeqCst), 0);

        // 2) exchange_code: başlıksız 429 (Cloudflare kenarı) varsayılan süre kadar devreyi açmalı
        let (c_tok_plain, s_tok_plain) = client_from_mock_full().await;
        assert_eq!(
            c_tok_plain.exchange_code("rate_limit_plain_code").await,
            Err(DiscordError::Busy)
        );
        assert_eq!(
            c_tok_plain.exchange_code("good_code").await,
            Err(DiscordError::BusyLocal)
        );
        assert_eq!(s_tok_plain.token_calls.load(Ordering::SeqCst), 1);
        assert!(c_tok_plain.is_circuit_open(
            Instant::now() + DEFAULT_RETRY_AFTER - Duration::from_secs(5)
        ));

        // 3) verify_instance: X-RateLimit-Scope: user olsa bile devreyi açmalı
        let (c_ver_user, s_ver_user) = client_from_mock_full().await;
        assert_eq!(
            c_ver_user
                .verify_instance("inst-429-user", "111222333")
                .await,
            Err(DiscordError::Busy)
        );
        assert_eq!(
            c_ver_user.verify_instance("inst-1:abc", "111222333").await,
            Err(DiscordError::Busy)
        );
        assert_eq!(
            c_ver_user.fetch_me("tok_ok").await,
            Err(DiscordError::BusyLocal)
        );
        assert_eq!(s_ver_user.verify_calls.load(Ordering::SeqCst), 1);
        assert_eq!(s_ver_user.me_calls.load(Ordering::SeqCst), 0);

        // 4) verify_instance: başlıksız 429 varsayılan süre kadar devreyi açmalı
        let (c_ver_plain, s_ver_plain) = client_from_mock_full().await;
        assert_eq!(
            c_ver_plain
                .verify_instance("inst-429-plain", "111222333")
                .await,
            Err(DiscordError::Busy)
        );
        assert_eq!(
            c_ver_plain.verify_instance("inst-1:abc", "111222333").await,
            Err(DiscordError::Busy)
        );
        assert_eq!(s_ver_plain.verify_calls.load(Ordering::SeqCst), 1);
        assert!(c_ver_plain.is_circuit_open(
            Instant::now() + DEFAULT_RETRY_AFTER - Duration::from_secs(5)
        ));
    }

    #[tokio::test]
    async fn verify_instance_404_negatif_onbellek_5_sn() {
        assert_eq!(NEG_INSTANCE_CACHE_TTL, Duration::from_secs(5));

        let (client, state) = client_from_mock_full().await;
        let key = ("inst-missing".to_owned(), "111222333".to_owned());

        assert_eq!(
            client.verify_instance("inst-missing", "111222333").await,
            Err(DiscordError::NotInInstance)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);

        // Hemen ardından yapılan çağrı negatif önbellekten dönmeli
        assert_eq!(
            client.verify_instance("inst-missing", "111222333").await,
            Err(DiscordError::NotInInstance)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);

        let cached_at = *client
            .neg_instance_cache
            .lock()
            .expect("neg cache kilidi")
            .get(&key)
            .expect("404 kaydı negatif önbellekte olmalı");

        // 4. saniyede hâlâ önbellekte, 5. saniyede süresi dolup temizlenmeli
        assert!(cache_contains_valid(
            &client.neg_instance_cache,
            &key,
            NEG_INSTANCE_CACHE_TTL,
            cached_at + Duration::from_secs(4),
        ));
        assert!(!cache_contains_valid(
            &client.neg_instance_cache,
            &key,
            NEG_INSTANCE_CACHE_TTL,
            cached_at + Duration::from_secs(5),
        ));

        // Süresi dolunca yeniden Discord API'ye gidilebilmeli
        assert_eq!(
            client.verify_instance("inst-missing", "111222333").await,
            Err(DiscordError::NotInInstance)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn fetch_instance_participants_pozitif_onbellek_atlar_404_ve_429_uyar() {
        let (client, state) = client_from_mock_full().await;

        // Pozitif önbelleği verify_instance ile doldur
        client
            .verify_instance("inst-1:abc", "111222333")
            .await
            .expect("verify_instance başarılı olmalı");
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);

        // fetch_instance_participants pozitif önbelleği atlayıp taze liste çekmeli
        let users = client
            .fetch_instance_participants("inst-1:abc")
            .await
            .expect("katılımcı listesi dönmeli");
        assert_eq!(users, vec!["111222333".to_owned(), "999888777".to_owned()]);
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 2);

        // Kullanıcı listeden çıkınca pozitif önbellekteki eski kaydı temizlenmeli
        state.set_instance_users("inst-1:abc", &["999888777"]);
        let users2 = client
            .fetch_instance_participants("inst-1:abc")
            .await
            .expect("güncel katılımcı listesi dönmeli");
        assert_eq!(users2, vec!["999888777".to_owned()]);
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 3);
        assert_eq!(
            client.verify_instance("inst-1:abc", "111222333").await,
            Err(DiscordError::NotInInstance)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 4);

        // 404 yanıtı 5 sn negatif önbelleğe alınmalı; ikinci çağrı API'ye gitmemeli
        assert_eq!(
            client.fetch_instance_participants("inst-missing").await,
            Err(DiscordError::NotInInstance)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 5);
        assert_eq!(
            client.fetch_instance_participants("inst-missing").await,
            Err(DiscordError::NotInInstance)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 5);

        // 500 API hatası Upstream dönmeli
        assert_eq!(
            client.fetch_instance_participants("inst-500").await,
            Err(DiscordError::Upstream)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 6);

        // Geçersiz instance_id dış API çağrısı yapmamalı
        assert_eq!(
            client.fetch_instance_participants("../secret").await,
            Err(DiscordError::InvalidInput)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 6);

        // 429 katılımcı route devre kesicisini açmalı; sonraki katılımcı çağrıları API'ye gitmemeli
        assert_eq!(
            client.fetch_instance_participants("inst-429").await,
            Err(DiscordError::Busy)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 7);
        assert_eq!(
            client.fetch_instance_participants("inst-1:abc").await,
            Err(DiscordError::Busy)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 7);
    }

    #[tokio::test]
    async fn katilimci_route_429_ve_kovasi_join_yolunu_busy_yapmaz() {
        // 1) Katılımcı route'undaki 429 yalnız bu route'u askıya alır; küresel join/token/verify_instance çalışır
        for inst_429 in ["inst-429-plain", "inst-429-user", "inst-429"] {
            let (client, state) = client_from_mock_full().await;

            assert_eq!(
                client.fetch_instance_participants(inst_429).await,
                Err(DiscordError::Busy)
            );
            assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);

            // Katılımcı route askıda: ikinci çağrı API'ye gitmeden Busy dönmeli
            assert_eq!(
                client.fetch_instance_participants("inst-1:abc").await,
                Err(DiscordError::Busy)
            );
            assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);

            // Küresel devre kapalı kalmalı: join/token/verify_instance Busy olmamalı
            assert_eq!(
                client.exchange_code("good_code").await,
                Ok("tok_ok".to_owned()),
                "{inst_429} sonrası exchange_code Busy olmamalı"
            );
            assert!(
                client.fetch_me("tok_ok").await.is_ok(),
                "{inst_429} sonrası fetch_me Busy olmamalı"
            );
            assert_eq!(
                client.verify_instance("inst-1:abc", "111222333").await,
                Ok(()),
                "{inst_429} sonrası verify_instance Busy olmamalı"
            );
            assert_eq!(state.token_calls.load(Ordering::SeqCst), 1);
            assert_eq!(state.me_calls.load(Ordering::SeqCst), 1);
            assert_eq!(state.verify_calls.load(Ordering::SeqCst), 2);
        }

        // 2) Katılımcı kovası boşalsa bile küresel join/token/verify_instance kovası etkilenmez
        let (client, state) = client_from_mock_full().await;
        let futs: Vec<_> = (0..12)
            .map(|_| {
                let c = &client;
                async move { c.fetch_instance_participants("inst-1:abc").await }
            })
            .collect();
        let results = futures_util::future::join_all(futs).await;
        let busy_count = results
            .iter()
            .filter(|r| matches!(r, Err(DiscordError::Busy)))
            .count();
        assert!(
            busy_count >= 4,
            "katılımcı kovası (patlama 6) aşılınca Busy dönmeli; busy={busy_count}"
        );
        assert_eq!(client.exchange_code("good_code").await, Ok("tok_ok".to_owned()));
        assert!(client.fetch_me("tok_ok").await.is_ok());
        assert_eq!(
            client.verify_instance("inst-1:abc", "111222333").await,
            Ok(())
        );
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 1);
        assert_eq!(state.me_calls.load(Ordering::SeqCst), 1);

        // 3) 404 taze vs önbellekli ayrımı
        let (client_404, state_404) = client_from_mock_full().await;
        assert_eq!(
            client_404
                .fetch_instance_participants_detailed("inst-missing")
                .await,
            Ok(ParticipantsFetch::NotInInstanceFresh)
        );
        assert_eq!(state_404.verify_calls.load(Ordering::SeqCst), 1);
        assert!(matches!(
            client_404
                .fetch_instance_participants_detailed("inst-missing")
                .await,
            Ok(ParticipantsFetch::NotInInstanceCached { retry_after }) if !retry_after.is_zero()
        ));
        assert_eq!(state_404.verify_calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn parse_oauth2_me_response_ayristirma() {
        // Doğru application.id ve tam user alanı
        let ok_json = r#"{
            "application": { "id": "app_123" },
            "scopes": ["identify"],
            "user": {
                "id": "111222333",
                "username": "mirac_user",
                "global_name": "Miraç",
                "avatar": "a_deadbeef1234"
            }
        }"#;
        assert_eq!(
            parse_oauth2_me_response(ok_json, "app_123"),
            Ok(DiscordUser {
                id: "111222333".to_owned(),
                display_name: "Miraç".to_owned(),
                avatar: Some("a_deadbeef1234".to_owned()),
            })
        );

        // Yanlış application.id -> Unauthorized
        assert_eq!(
            parse_oauth2_me_response(ok_json, "baska_app"),
            Err(DiscordError::Unauthorized)
        );

        // user alanı eksik (scope eksik) -> Unauthorized
        let missing_user = r#"{
            "application": { "id": "app_123" },
            "scopes": ["guilds"]
        }"#;
        assert_eq!(
            parse_oauth2_me_response(missing_user, "app_123"),
            Err(DiscordError::Unauthorized)
        );

        // user: null -> Unauthorized
        let null_user = r#"{
            "application": { "id": "app_123" },
            "user": null
        }"#;
        assert_eq!(
            parse_oauth2_me_response(null_user, "app_123"),
            Err(DiscordError::Unauthorized)
        );

        // global_name yok + geçersiz URL avatar -> username yedeği ve avatar None
        let fallback_json = r#"{
            "application": { "id": "app_123" },
            "user": {
                "id": "444555666",
                "username": "yedek_ad",
                "global_name": "   ",
                "avatar": "https://evil.example/a.png"
            }
        }"#;
        assert_eq!(
            parse_oauth2_me_response(fallback_json, "app_123"),
            Ok(DiscordUser {
                id: "444555666".to_owned(),
                display_name: "yedek_ad".to_owned(),
                avatar: None,
            })
        );

        // Bozuk JSON ve geçersiz user.id -> Upstream
        assert_eq!(
            parse_oauth2_me_response("{bozuk", "app_123"),
            Err(DiscordError::Upstream)
        );
        let bad_id = r#"{
            "application": { "id": "app_123" },
            "user": { "id": "../bad", "username": "u" }
        }"#;
        assert_eq!(
            parse_oauth2_me_response(bad_id, "app_123"),
            Err(DiscordError::Upstream)
        );
    }

    #[tokio::test]
    async fn fetch_me_yanlis_uygulama_ve_eksik_user_reddedilir_ve_onbellenir() {
        let (client, state) = client_from_mock_full().await;

        // Farklı application.id -> Unauthorized + negatif önbellek
        assert_eq!(
            client.fetch_me("tok_other_app").await,
            Err(DiscordError::Unauthorized)
        );
        assert_eq!(state.me_calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            client.fetch_me("tok_other_app").await,
            Err(DiscordError::UnauthorizedCached)
        );
        assert_eq!(state.me_calls.load(Ordering::SeqCst), 1);

        // user alanı yok -> Unauthorized + negatif önbellek
        assert_eq!(
            client.fetch_me("tok_no_user").await,
            Err(DiscordError::Unauthorized)
        );
        assert_eq!(state.me_calls.load(Ordering::SeqCst), 2);
        assert_eq!(
            client.fetch_me("tok_no_user").await,
            Err(DiscordError::UnauthorizedCached)
        );
        assert_eq!(state.me_calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn verify_instance_kovasi_kuresel_kova_bosalsa_da_calisir() {
        let (client, state) = client_from_mock_full().await;

        // Geçersiz jeton seli ile küresel kovayı (patlama 20) boşalt
        let futs: Vec<_> = (0..30)
            .map(|i| {
                let tok = format!("tok_flood_{i}");
                let c = &client;
                async move { c.fetch_me(&tok).await }
            })
            .collect();
        let results = futures_util::future::join_all(futs).await;
        assert!(
            results.iter().any(|r| matches!(r, Err(DiscordError::BusyLocal))),
            "küresel kova boşalmış olmalıydı"
        );

        // Küresel kova boşken bile verify_instance kendi kovasından geçebilmeli
        assert_eq!(
            client.verify_instance("inst-1:abc", "111222333").await,
            Ok(())
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn exchange_code_yalniz_invalid_grant_unauthorized_ve_onbellenir() {
        let (client, state) = client_from_mock_full().await;

        // 400 + error=="invalid_grant" -> Unauthorized ve negatif önbelleğe girer
        assert_eq!(
            client.exchange_code("bad_code_ig").await,
            Err(DiscordError::Unauthorized)
        );
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            client.exchange_code("bad_code_ig").await,
            Err(DiscordError::UnauthorizedCached)
        );
        assert_eq!(
            state.token_calls.load(Ordering::SeqCst),
            1,
            "invalid_grant negatif önbellekten dönmeli"
        );

        // 400 + error=="invalid_client" -> Upstream ve negatif önbelleğe girmez
        assert_eq!(
            client.exchange_code("invalid_client_code").await,
            Err(DiscordError::Upstream)
        );
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 2);
        assert_eq!(
            client.exchange_code("invalid_client_code").await,
            Err(DiscordError::Upstream)
        );
        assert_eq!(
            state.token_calls.load(Ordering::SeqCst),
            3,
            "invalid_client negatif önbelleğe girmemeli"
        );

        // 400 JSON dışı gövde -> Upstream ve negatif önbelleğe girmez
        assert_eq!(
            client.exchange_code("bad_json_400_code").await,
            Err(DiscordError::Upstream)
        );
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 4);
        assert_eq!(
            client.exchange_code("bad_json_400_code").await,
            Err(DiscordError::Upstream)
        );
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 5);

        // 401 ve 403 -> Upstream ve negatif önbelleğe girmez
        assert_eq!(
            client.exchange_code("unauth_client_code").await,
            Err(DiscordError::Upstream)
        );
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 6);
        assert_eq!(
            client.exchange_code("unauth_client_code").await,
            Err(DiscordError::Upstream)
        );
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 7);

        assert_eq!(
            client.exchange_code("forbidden_client_code").await,
            Err(DiscordError::Upstream)
        );
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 8);
        assert_eq!(
            client.exchange_code("forbidden_client_code").await,
            Err(DiscordError::Upstream)
        );
        assert_eq!(state.token_calls.load(Ordering::SeqCst), 9);
    }

    #[tokio::test]
    async fn verify_instance_detailed_taze_ve_onbellek_ayrimi() {
        let (client, state) = client_from_mock_full().await;

        // 404: ilk çağrı taze, ikinci çağrı önbellek isabeti
        assert_eq!(
            client
                .verify_instance_detailed("inst-missing", "111222333")
                .await,
            Ok(VerifyInstanceOutcome::NotInInstanceFresh)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            client
                .verify_instance_detailed("inst-missing", "111222333")
                .await,
            Ok(VerifyInstanceOutcome::NotInInstanceCached)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);

        // Listede olmayan kullanıcı: ilk çağrı taze, ikinci çağrı önbellek isabeti
        assert_eq!(
            client
                .verify_instance_detailed("inst-1:abc", "555000111")
                .await,
            Ok(VerifyInstanceOutcome::NotInInstanceFresh)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 2);
        assert_eq!(
            client
                .verify_instance_detailed("inst-1:abc", "555000111")
                .await,
            Ok(VerifyInstanceOutcome::NotInInstanceCached)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 2);

        // Listedeki kullanıcı: Verified
        assert_eq!(
            client
                .verify_instance_detailed("inst-1:abc", "111222333")
                .await,
            Ok(VerifyInstanceOutcome::Verified)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn user_verify_siniri_iki_taze_ucuncu_red_ve_sure_dolunca_acilir() {
        assert_eq!(USER_VERIFY_LIMIT, 2);
        assert_eq!(USER_VERIFY_WINDOW, Duration::from_secs(10));

        // 1) Birim: 10 sn içinde kullanıcı başına en çok 2 taze çağrı, sınırlı tablo ve süre aşımı temizliği
        let t0 = Instant::now();
        let mut lim = UserVerifyLimiter::new(USER_VERIFY_LIMIT, USER_VERIFY_WINDOW, 3);
        assert!(lim.check_and_record("u1", t0));
        assert!(lim.check_and_record("u1", t0 + Duration::from_secs(1)));
        assert!(!lim.check_and_record("u1", t0 + Duration::from_secs(2)));
        // Farklı kullanıcı etkilenmez
        assert!(lim.check_and_record("u2", t0 + Duration::from_secs(2)));
        // Tablo kapasitesi (3) dolunca sınırda olmayan en eski kayıt düşer, u1 korunur
        assert!(lim.check_and_record("u3", t0 + Duration::from_secs(3)));
        assert!(lim.check_and_record("u4", t0 + Duration::from_secs(4)));
        assert_eq!(lim.entries.len(), 3);
        assert!(lim.entries.contains_key("u1"));
        assert!(!lim.check_and_record("u1", t0 + Duration::from_secs(9)));
        // 10 sn dolunca ilk kayıt düşer ve u1 yeniden kabul edilir
        assert!(lim.check_and_record("u1", t0 + USER_VERIFY_WINDOW));
        lim.prune_expired(t0 + Duration::from_secs(30));
        assert!(lim.entries.is_empty());

        // 2) İstemci: önbellek isabeti sayılmaz, 3. taze çağrı Discord'a gitmeden Busy döner, süre dolunca açılır
        let (raw_client, state) = client_from_mock_full().await;
        let client = raw_client.with_user_verify_window(Duration::from_millis(250));

        assert_eq!(
            client
                .verify_instance_detailed("inst-missing-1", "111222333")
                .await,
            Ok(VerifyInstanceOutcome::NotInInstanceFresh)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);

        // Negatif önbellek isabeti taze çağrı sayılmaz
        assert_eq!(
            client
                .verify_instance_detailed("inst-missing-1", "111222333")
                .await,
            Ok(VerifyInstanceOutcome::NotInInstanceCached)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 1);

        // 2. taze çağrı geçer
        assert_eq!(
            client
                .verify_instance_detailed("inst-missing-2", "111222333")
                .await,
            Ok(VerifyInstanceOutcome::NotInInstanceFresh)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 2);

        // 3. taze çağrı pencere içinde Discord'a gitmeden reddedilir
        assert_eq!(
            client
                .verify_instance_detailed("inst-1:abc", "111222333")
                .await,
            Err(DiscordError::Busy)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 2);

        // Başka kullanıcı etkilenmez
        assert_eq!(
            client
                .verify_instance_detailed("inst-1:abc", "999888777")
                .await,
            Ok(VerifyInstanceOutcome::Verified)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 3);

        // Süre dolunca 111222333 yeniden doğrulanabilir
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(
            client
                .verify_instance_detailed("inst-1:abc", "111222333")
                .await,
            Ok(VerifyInstanceOutcome::Verified)
        );
        assert_eq!(state.verify_calls.load(Ordering::SeqCst), 4);
    }
}
