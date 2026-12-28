//! Who may use the API: users with a password, and programs with a key, which can connect any number of devices.
//!
//! A login makes a random token, which the browser keeps in a cookie. The database only has hashes. Everything needed to check a
//! request is also in memory, because a slow or broken database must not stop a command or keep out a device.

use std::{
    collections::{HashMap, HashSet},
    env,
    error::Error,
    io,
    sync::{LazyLock, Mutex, PoisonError, RwLock, RwLockReadGuard, RwLockWriteGuard},
    time::{Duration, Instant},
};

use axum::{
    Extension, Json as JsonBody,
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::Next,
    response::{AppendHeaders, IntoResponse, Response},
};
use chrono::{DateTime, TimeDelta, Utc};
use password_auth::{generate_hash, verify_password};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{FromRow, PgPool, postgres::PgQueryResult};
use tokio::{sync::Semaphore, task, time};

use crate::{
    Shared,
    db::{self, GIVE_UP},
    http::{ApiError, ApiResult, Json, Path},
    lock,
};

const COOKIE: &str = "praxis_session";
const SESSION: TimeDelta = TimeDelta::days(30);
/// Proves that a browser logged in before. It gives no access, only its own login limits.
const BROWSER_COOKIE: &str = "praxis_browser";
/// Browsers do not keep a cookie for longer.
const BROWSER: TimeDelta = TimeDelta::days(400);
/// What NIST and OWASP ask for without a second factor.
const MIN_PASSWORD_LENGTH: usize = 15;
const MAX_PASSWORD_LENGTH: usize = 1024;
/// How soon a change in the database takes effect, such as by `manage` or another program.
const REFRESH: Duration = Duration::from_secs(5);
/// How soon an open connection ends after that.
const CHECK: Duration = Duration::from_secs(1);
/// The user that an empty database gets, and the only one who manages users and keys.
/// ponytail: found by its name. Give users a role when a second person has to manage them.
const FIRST_USER: &str = "admin";
const USAGE: &str = "Use one of: health, add-user NAME, remove-user NAME, add-key NAME, remove-key NAME";

/// Each check takes 19 MB and a CPU core. Refuse extra requests instead of queuing passwords.
///
/// Browsers that logged in before have their own turn and their own attempts. Otherwise anyone could keep a user out with wrong passwords.
static STRANGER_TURN: Semaphore = Semaphore::const_new(1);
static KNOWN_TURN: Semaphore = Semaphore::const_new(1);
const LOGIN_WINDOW: Duration = Duration::from_secs(30);
const LOGIN_ATTEMPTS: u8 = 5;

/// Count unknown names too. Rejected requests never extend the wait.
#[derive(Default)]
struct Attempts {
    /// By name, and whether the browser is known.
    by_login: HashMap<(String, bool), (Instant, u8)>,
}

impl Attempts {
    /// Reserve one check or return the number of seconds left in this window.
    fn reserve(&mut self, name: &str, is_known: bool, now: Instant) -> Result<(), u64> {
        self.by_login.retain(|_, (start, _)| now.duration_since(*start) < LOGIN_WINDOW);
        let (start, count) = self.by_login.entry((name.to_owned(), is_known)).or_insert((now, 0));
        if *count >= LOGIN_ATTEMPTS {
            return Err(LOGIN_WINDOW.as_secs() - now.duration_since(*start).as_secs());
        }
        *count += 1;
        Ok(())
    }
}

/// Checked when a user does not exist, so that the time of the answer does not tell.
static NO_USER: LazyLock<String> = LazyLock::new(|| generate_hash(new_secret()));

pub type Hash = [u8; 32];

/// With 256 random bits, nobody can guess it. That is why a fast hash is enough, unlike for a password.
fn new_secret() -> String {
    format!("{:032x}{:032x}", rand::random::<u128>(), rand::random::<u128>())
}

/// The prefix lets people and scanners recognise a key that leaked.
fn new_key() -> String {
    format!("praxis_{}", new_secret())
}

fn hash(secret: &str) -> Hash {
    Sha256::digest(secret).into()
}

/// Nobody else can make it, because the password hash has a random salt. A new password makes it invalid.
fn browser_token(password_hash: &str) -> String {
    format!("{:x}", Sha256::digest(password_hash))
}

/// The session of a request.
#[derive(Clone)]
pub struct Login {
    pub user: String,
    token: Hash,
}

struct Session {
    user: String,
    expires_at: DateTime<Utc>,
}

/// Everyone who has access.
pub struct Access {
    sessions: HashMap<Hash, Session>,
    /// The hash of the `browser_token` of each user. In memory, so that strangers cannot flood the database with logins.
    browsers: HashMap<String, Hash>,
    keys: HashSet<Hash>,
}

impl Access {
    async fn load_sessions(pool: &PgPool) -> sqlx::Result<HashMap<Hash, Session>> {
        let sessions: Vec<(Hash, String, DateTime<Utc>)> =
            sqlx::query_as("SELECT token_hash, user_name, expires_at FROM user_session").fetch_all(pool).await?;
        Ok(sessions.into_iter().map(|(token, user, expires_at)| (token, Session { user, expires_at })).collect())
    }

    async fn load_browsers(pool: &PgPool) -> sqlx::Result<HashMap<String, Hash>> {
        let users: Vec<(String, String)> = sqlx::query_as("SELECT name, password_hash FROM app_user").fetch_all(pool).await?;
        Ok(users.into_iter().map(|(name, password_hash)| (name, hash(&browser_token(&password_hash)))).collect())
    }

    async fn load_keys(pool: &PgPool) -> sqlx::Result<HashSet<Hash>> {
        let keys: Vec<Hash> = sqlx::query_scalar("SELECT key_hash FROM api_key").fetch_all(pool).await?;
        Ok(keys.into_iter().collect())
    }

    fn login(&self, token: Hash) -> Option<Login> {
        let session = self.sessions.get(&token).filter(|session| session.expires_at > Utc::now())?;
        Some(Login { user: session.user.clone(), token })
    }

    pub fn has_login(&self, login: &Login) -> bool {
        self.login(login.token).is_some()
    }

    pub fn has_key(&self, key: &Hash) -> bool {
        self.keys.contains(key)
    }
}

/// Keeps `Access` in memory. The last version stays in use while the database does not answer.
pub struct AuthStore {
    pool: PgPool,
    current: RwLock<Access>,
    attempts: Mutex<Attempts>,
    /// A refresh that started before logout must never restore the session.
    turn: tokio::sync::Mutex<()>,
}

impl AuthStore {
    pub async fn load(pool: PgPool) -> sqlx::Result<Self> {
        let current = Access {
            sessions: Access::load_sessions(&pool).await?,
            browsers: Access::load_browsers(&pool).await?,
            keys: Access::load_keys(&pool).await?,
        };
        Ok(Self { pool, current: RwLock::new(current), attempts: Mutex::default(), turn: tokio::sync::Mutex::new(()) })
    }

    pub fn get(&self) -> RwLockReadGuard<'_, Access> {
        self.current.read().unwrap_or_else(PoisonError::into_inner)
    }

    fn write(&self) -> RwLockWriteGuard<'_, Access> {
        self.current.write().unwrap_or_else(PoisonError::into_inner)
    }

    async fn refresh_sessions(&self) {
        let _turn = self.turn.lock().await;
        match db::limit(GIVE_UP, Access::load_sessions(&self.pool)).await {
            Ok(sessions) => self.write().sessions = sessions,
            Err(error) => tracing::error!("Could not read the sessions: {error}"),
        }
    }

    /// After they were deleted from the database. Does not read it again, because that can fail, and they would go on.
    async fn end_sessions(&self, is_ended: impl Fn(&Hash, &Session) -> bool) {
        let _turn = self.turn.lock().await;
        self.write().sessions.retain(|token, session| !is_ended(token, session));
    }

    async fn refresh_browsers(&self) {
        match db::limit(GIVE_UP, Access::load_browsers(&self.pool)).await {
            Ok(browsers) => self.write().browsers = browsers,
            Err(error) => tracing::error!("Could not read the users: {error}"),
        }
    }

    async fn refresh_keys(&self) {
        match db::limit(GIVE_UP, Access::load_keys(&self.pool)).await {
            Ok(keys) => self.write().keys = keys,
            Err(error) => tracing::error!("Could not read the API keys: {error}"),
        }
    }

    /// For an open connection. Returns once whoever opened it has no access anymore.
    pub async fn until_refused(&self, is_allowed: impl Fn(&Access) -> bool) {
        while is_allowed(&self.get()) {
            time::sleep(CHECK).await;
        }
    }
}

/// Notices changes that were not made by this process, until the API stops.
pub async fn run(app: Shared) {
    loop {
        time::sleep(REFRESH).await;
        tokio::join!(app.auth.refresh_sessions(), app.auth.refresh_browsers(), app.auth.refresh_keys());
    }
}

/// The hash of the token in a cookie.
fn cookie_token(headers: &HeaderMap, cookie: &str) -> Option<Hash> {
    let cookies = headers.get_all(header::COOKIE).iter().filter_map(|value| value.to_str().ok()).flat_map(|value| value.split(';'));
    let mut pairs = cookies.filter_map(|cookie| cookie.trim().split_once('='));
    pairs.find(|(name, _)| *name == cookie).map(|(_, token)| hash(token))
}

/// The hash of the key that a device sends as `Authorization: Bearer <key>`.
pub fn api_key(headers: &HeaderMap) -> Option<Hash> {
    headers.get(header::AUTHORIZATION)?.to_str().ok()?.strip_prefix("Bearer ").map(hash)
}

/// Refuses requests without a login. The others can read who sent them, as `Extension<Login>`.
pub async fn require_login(State(app): State<Shared>, mut request: Request, next: Next) -> ApiResult<Response> {
    let login = cookie_token(request.headers(), COOKIE)
        .and_then(|token| app.auth.get().login(token))
        .ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "Log in first"))?;
    request.extensions_mut().insert(login);
    let mut response = next.run(request).await;
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

/// Scripts cannot read the cookies, and other sites cannot send a command with them. Each has a name, a token and an age.
///
/// Browsers drop a `Secure` cookie on http, which a computer in the field uses. `Origin` tells which one the page has.
fn set_cookies<const N: usize>(headers: &HeaderMap, cookies: [(&str, &str, TimeDelta); N]) -> Response {
    let is_http = headers.get(header::ORIGIN).is_some_and(|origin| origin.as_bytes().starts_with(b"http://"));
    let secure = if is_http { "" } else { "; Secure" };
    let cookies = cookies.map(|(name, token, max_age)| {
        (header::SET_COOKIE, format!("{name}={token}; Path=/; Max-Age={}; HttpOnly; SameSite=Lax{secure}", max_age.num_seconds()))
    });
    (StatusCode::NO_CONTENT, [(header::CACHE_CONTROL, "no-store")], AppendHeaders(cookies)).into_response()
}

#[derive(Deserialize)]
pub struct LoginRequest {
    name: String,
    password: String,
}

pub async fn login(State(app): State<Shared>, headers: HeaderMap, Json(input): Json<LoginRequest>) -> ApiResult<Response> {
    let LoginRequest { name, password } = input;
    let refusal = || ApiError::new(StatusCode::UNAUTHORIZED, "Wrong name or password");
    if check_user_name(&name).is_err() || password.len() > MAX_PASSWORD_LENGTH {
        return Err(refusal());
    }
    let is_known = cookie_token(&headers, BROWSER_COOKIE).is_some_and(|token| app.auth.get().browsers.get(&name) == Some(&token));
    let turns = if is_known { &KNOWN_TURN } else { &STRANGER_TURN };
    let turn = turns.try_acquire().map_err(|_| ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Login is busy. Try again shortly."))?;
    if let Err(wait) = lock(&app.auth.attempts).reserve(&name, is_known, Instant::now()) {
        let unit = if wait == 1 { "second" } else { "seconds" };
        let error = ApiError::new(StatusCode::TOO_MANY_REQUESTS, format!("Too many login attempts. Try again in {wait} {unit}."));
        return Ok(([(header::RETRY_AFTER, wait.to_string())], error).into_response());
    }
    let stored: Option<String> =
        sqlx::query_scalar("SELECT password_hash FROM app_user WHERE name = $1").bind(&name).fetch_optional(&app.pools.requests).await?;
    // Slow on purpose, so it must not run where it holds up telemetry.
    let verified = task::spawn_blocking(move || {
        let _turn = turn;
        let is_match = verify_password(password, stored.as_deref().unwrap_or(&NO_USER)).is_ok();
        stored.filter(|_| is_match)
    });
    let Some(password_hash) = verified.await.unwrap_or_default() else {
        tracing::warn!("Refused a login as {name:?}");
        return Err(refusal());
    };

    let token = new_secret();
    let token_hash = hash(&token);
    let expires_at = Utc::now() + SESSION;
    sqlx::query("DELETE FROM user_session WHERE expires_at < now()").execute(&app.pools.requests).await?;
    let _turn = app.auth.turn.lock().await;
    // Recheck the password version and hold the user row until the insert commits.
    let inserted = sqlx::query(
        "INSERT INTO user_session (token_hash, user_name, expires_at)
         SELECT $1, name, $3 FROM app_user WHERE name = $2 AND password_hash = $4 FOR SHARE",
    )
    .bind(token_hash)
    .bind(&name)
    .bind(expires_at)
    .bind(&password_hash)
    .execute(&app.pools.requests)
    .await?;
    if inserted.rows_affected() == 0 {
        return Err(refusal());
    }
    lock(&app.auth.attempts).by_login.remove(&(name.clone(), is_known));
    tracing::info!("{name} logged in");
    app.auth.write().sessions.insert(token_hash, Session { user: name, expires_at });
    Ok(set_cookies(&headers, [(COOKIE, &token, SESSION), (BROWSER_COOKIE, &browser_token(&password_hash), BROWSER)]))
}

/// Tells a page whether its browser is logged in. Only looks in memory, so it also answers while the database fails.
pub async fn session() -> StatusCode {
    StatusCode::NO_CONTENT
}

pub async fn logout(State(app): State<Shared>, Extension(login): Extension<Login>, headers: HeaderMap) -> ApiResult<Response> {
    let _turn = app.auth.turn.lock().await;
    sqlx::query("DELETE FROM user_session WHERE token_hash = $1").bind(login.token).execute(&app.pools.requests).await?;
    app.auth.write().sessions.remove(&login.token);
    Ok(set_cookies(&headers, [(COOKIE, "", TimeDelta::zero())]))
}

/// Creates `admin` with the password in PRAXIS_ADMIN_PASSWORD when there are no users, so that someone can log in.
///
/// Later starts ignore the variable, so it never resets a password that was changed.
pub async fn create_first_user(pool: &PgPool) -> Result<(), Box<dyn Error>> {
    if sqlx::query_scalar("SELECT EXISTS (SELECT FROM app_user)").fetch_one(pool).await? {
        return Ok(());
    }
    let Some(password) = env::var("PRAXIS_ADMIN_PASSWORD").ok().filter(|password| !password.is_empty()) else {
        tracing::warn!("Nobody can log in yet. Set PRAXIS_ADMIN_PASSWORD and start again, or run add-user");
        return Ok(());
    };
    check_password(&password).map_err(|problem| format!("PRAXIS_ADMIN_PASSWORD: {problem}"))?;
    sqlx::query("INSERT INTO app_user (name, password_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(FIRST_USER)
        .bind(generate_hash(password))
        .execute(pool)
        .await?;
    tracing::info!("Created the user {FIRST_USER}");
    Ok(())
}

/// Runs after `require_login`. Refuses everyone who may not give access to others.
pub async fn require_admin(Extension(login): Extension<Login>, request: Request, next: Next) -> ApiResult<Response> {
    if login.user != FIRST_USER {
        return Err(ApiError::new(StatusCode::FORBIDDEN, format!("Only {FIRST_USER} can do this")));
    }
    Ok(next.run(request).await)
}

/// A user or a key.
#[derive(Serialize, FromRow)]
pub struct Named {
    name: String,
}

pub async fn list_users(State(app): State<Shared>) -> ApiResult<JsonBody<Vec<Named>>> {
    Ok(JsonBody(sqlx::query_as("SELECT name FROM app_user ORDER BY name").fetch_all(&app.pools.requests).await?))
}

#[derive(Deserialize)]
pub struct NewPassword {
    password: String,
}

impl NewPassword {
    /// Slow on purpose, so it must not run where it holds up telemetry.
    async fn hash(self) -> ApiResult<String> {
        check_password(&self.password).map_err(ApiError::invalid)?;
        let hashed = task::spawn_blocking(move || generate_hash(self.password)).await;
        hashed.map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Could not hash the password"))
    }
}

/// Refuses a name that exists, so that nobody replaces a password by accident.
pub async fn create_user(State(app): State<Shared>, Path(name): Path<String>, Json(input): Json<NewPassword>) -> ApiResult<StatusCode> {
    check_user_name(&name).map_err(ApiError::invalid)?;
    let created = sqlx::query("INSERT INTO app_user (name, password_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(&name)
        .bind(input.hash().await?)
        .execute(&app.pools.requests)
        .await?;
    if created.rows_affected() == 0 {
        return Err(ApiError::conflict(format!("The user {name} already exists")));
    }
    tracing::info!("Created the user {name}");
    Ok(StatusCode::NO_CONTENT)
}

/// Ends the sessions of the user, except the one that asks for it.
pub async fn change_password(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    Path(name): Path<String>,
    Json(input): Json<NewPassword>,
) -> ApiResult<StatusCode> {
    let password_hash = input.hash().await?;
    let mut transaction = app.pools.requests.begin().await?;
    let changed = sqlx::query("UPDATE app_user SET password_hash = $2 WHERE name = $1")
        .bind(&name)
        .bind(password_hash)
        .execute(&mut *transaction)
        .await?;
    // A separate statement sees sessions that committed while the update waited for the user row.
    sqlx::query("DELETE FROM user_session WHERE user_name = $1 AND token_hash <> $2")
        .bind(&name)
        .bind(login.token)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    app.auth.end_sessions(|token, session| session.user == name && *token != login.token).await;
    done(&changed, &format!("Changed the password of {name}"))
}

pub async fn remove_user(State(app): State<Shared>, Path(name): Path<String>) -> ApiResult<StatusCode> {
    if name == FIRST_USER {
        return Err(ApiError::conflict(format!("{FIRST_USER} cannot be removed, because nobody else can manage users")));
    }
    let removed = sqlx::query("DELETE FROM app_user WHERE name = $1").bind(&name).execute(&app.pools.requests).await?;
    app.auth.end_sessions(|_, session| session.user == name).await;
    done(&removed, &format!("Removed the user {name}"))
}

/// Only their names, because the database has no keys, only hashes.
pub async fn list_keys(State(app): State<Shared>) -> ApiResult<JsonBody<Vec<Named>>> {
    Ok(JsonBody(sqlx::query_as("SELECT name FROM api_key ORDER BY name").fetch_all(&app.pools.requests).await?))
}

#[derive(Serialize)]
pub struct NewKey {
    key: String,
}

/// Refuses a name that exists, because replacing that key would disconnect every device that uses it.
pub async fn create_key(State(app): State<Shared>, Path(name): Path<String>) -> ApiResult<JsonBody<NewKey>> {
    check_key_name(&name).map_err(ApiError::invalid)?;
    let key = new_key();
    let created = sqlx::query("INSERT INTO api_key (name, key_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(&name)
        .bind(hash(&key))
        .execute(&app.pools.requests)
        .await?;
    if created.rows_affected() == 0 {
        return Err(ApiError::conflict(format!("The key {name} already exists")));
    }
    app.auth.refresh_keys().await;
    tracing::info!("Created the key {name}");
    Ok(JsonBody(NewKey { key }))
}

/// Disconnects every device that uses the key.
pub async fn remove_key(State(app): State<Shared>, Path(name): Path<String>) -> ApiResult<StatusCode> {
    let removed = sqlx::query("DELETE FROM api_key WHERE name = $1").bind(&name).execute(&app.pools.requests).await?;
    app.auth.refresh_keys().await;
    done(&removed, &format!("Removed the key {name}"))
}

/// Fails when there was nothing to change, such as after someone else removed it.
fn done(result: &PgQueryResult, what: &str) -> ApiResult<StatusCode> {
    if result.rows_affected() == 0 {
        return Err(ApiError::not_found("It does not exist anymore"));
    }
    tracing::info!("{what}");
    Ok(StatusCode::NO_CONTENT)
}

/// The commands for whoever runs the server. They need no login, so they also help when nobody can log in.
pub async fn manage(arguments: &[String]) -> Result<(), Box<dyn Error>> {
    let [action, name] = arguments else { return Err(USAGE.into()) };
    let pool = db::connect().await?.background;
    let changed = match action.as_str() {
        "add-user" => {
            check_user_name(name)?;
            let password_hash = generate_hash(read_password()?);
            let mut transaction = pool.begin().await?;
            let result = sqlx::query(
                "INSERT INTO app_user (name, password_hash) VALUES ($1, $2)
                 ON CONFLICT (name) DO UPDATE SET password_hash = excluded.password_hash",
            )
            .bind(name)
            .bind(password_hash)
            .execute(&mut *transaction)
            .await?;
            // A separate statement sees sessions that committed while the update waited for the user row.
            sqlx::query("DELETE FROM user_session WHERE user_name = $1").bind(name).execute(&mut *transaction).await?;
            transaction.commit().await?;
            result
        }
        "remove-user" => sqlx::query("DELETE FROM app_user WHERE name = $1").bind(name).execute(&pool).await?,
        "add-key" => {
            check_key_name(name)?;
            let key = new_key();
            let result = sqlx::query(
                "INSERT INTO api_key (name, key_hash) VALUES ($1, $2)
                 ON CONFLICT (name) DO UPDATE SET key_hash = excluded.key_hash, created_at = now()",
            )
            .bind(name)
            .bind(hash(&key))
            .execute(&pool)
            .await?;
            println!("{key}");
            result
        }
        "remove-key" => sqlx::query("DELETE FROM api_key WHERE name = $1").bind(name).execute(&pool).await?,
        _ => return Err(USAGE.into()),
    };
    if changed.rows_affected() == 0 {
        return Err(format!("{name} does not exist").into());
    }
    eprintln!("Done. The API knows within {} seconds.", REFRESH.as_secs());
    Ok(())
}

/// Starts with a letter, because `created_by` of a node can also be the ID of a device.
fn check_user_name(name: &str) -> Result<(), &'static str> {
    let is_valid = name.len() <= 64
        && name.starts_with(|first: char| first.is_ascii_alphabetic())
        && name.chars().all(|character| character.is_ascii_alphanumeric() || "._-@".contains(character));
    if is_valid { Ok(()) } else { Err("A name starts with a letter, and has up to 64 letters, digits and . _ - @") }
}

/// Such as "Stand PC". It is part of an address, so it cannot start with a dot.
fn check_key_name(name: &str) -> Result<(), &'static str> {
    let is_valid = name.len() <= 64
        && name.starts_with(|first: char| first.is_ascii_alphanumeric())
        && name.chars().all(|character| character.is_ascii_alphanumeric() || " ._-@".contains(character));
    if is_valid { Ok(()) } else { Err("A name starts with a letter or digit, and has up to 64 letters, digits, spaces and . _ - @") }
}

fn check_password(password: &str) -> Result<(), String> {
    // Only for an API that no other computer can reach.
    let allows_short = env::var("PRAXIS_ALLOW_SHORT_PASSWORDS").is_ok_and(|value| value == "true");
    let min_length = if allows_short { 1 } else { MIN_PASSWORD_LENGTH };
    if password.chars().count() < min_length || password.len() > MAX_PASSWORD_LENGTH {
        return Err(format!("A password needs at least {min_length} characters and at most {MAX_PASSWORD_LENGTH} bytes"));
    }
    Ok(())
}

/// From the terminal or a pipe, and not from the arguments, which other programs can see.
fn read_password() -> Result<String, Box<dyn Error>> {
    eprint!("Password: ");
    let mut line = String::new();
    io::stdin().read_line(&mut line)?;
    let password = line.trim_end_matches(['\r', '\n']);
    check_password(password)?;
    Ok(password.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_login_limit_applies_to_one_name_and_expires_on_time() {
        let mut attempts = Attempts::default();
        let start = Instant::now();
        for _ in 0..LOGIN_ATTEMPTS {
            assert_eq!(attempts.reserve("alice", false, start), Ok(()));
        }
        assert_eq!(attempts.reserve("alice", false, start), Err(LOGIN_WINDOW.as_secs()));
        assert_eq!(attempts.reserve("alice", true, start), Ok(()), "a known browser has its own limit");
        assert_eq!(attempts.reserve("bob", false, start), Ok(()));
        assert_eq!(attempts.reserve("alice", false, start + LOGIN_WINDOW - Duration::from_millis(1)), Err(1));
        assert_eq!(attempts.reserve("alice", false, start + LOGIN_WINDOW), Ok(()));
        assert_eq!(attempts.by_login.len(), 1, "the others expired");
    }

    #[test]
    fn an_expired_session_has_no_access() {
        let session = |seconds| Session { user: "alice".into(), expires_at: Utc::now() + TimeDelta::seconds(seconds) };
        let sessions = HashMap::from([(hash("new"), session(60)), (hash("old"), session(-1))]);
        let access = Access { sessions, browsers: HashMap::new(), keys: HashSet::new() };
        assert_eq!(access.login(hash("new")).unwrap().user, "alice");
        assert!(access.login(hash("old")).is_none());
        assert!(access.login(hash("other")).is_none());
    }

    #[test]
    fn the_session_is_found_among_other_cookies() {
        let mut headers = HeaderMap::new();
        headers.append(header::COOKIE, "praxis_tree_a=1; xpraxis_session=no".parse().unwrap());
        assert!(cookie_token(&headers, COOKIE).is_none());
        headers.append(header::COOKIE, "b=2; praxis_session=token".parse().unwrap());
        assert_eq!(cookie_token(&headers, COOKIE), Some(hash("token")));
    }

    #[test]
    fn a_user_cannot_have_the_name_of_a_device() {
        assert!(check_user_name("alice.b@example.com").is_ok());
        for name in ["", "2000000001", "a b", "a\0"] {
            assert!(check_user_name(name).is_err(), "{name:?}");
        }
    }
}
