//! Browser-bound, single-use OIDC attempts for a trusted local test issuer.
use super::{
    INVALID, Relay, Request, Router, State, Status, UNAVAILABLE, header, identity, one, post,
    provider::Provider,
};
use axum::{
    Json,
    body::to_bytes,
    response::{Html, IntoResponse, Response},
    routing::get,
};
use rand::{RngCore, rngs::OsRng};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    env,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const DENIED: Status = Status::FORBIDDEN;
const MAX_PENDING: usize = 128;
const LIFETIME: Duration = Duration::from_secs(120);
struct Login {
    relay: Relay,
    provider: Provider,
    issuer: String,
    cookie: String,
    pending: Mutex<HashMap<String, (Instant, Phase)>>,
}
enum Phase {
    Started {
        snapshot: String,
        state: String,
        nonce: String,
        verifier: String,
    },
    Verified {
        sub: String,
        snapshot: String,
        challenge: String,
    },
}
impl Login {
    fn save(&self, id: String, deadline: Instant, phase: Phase) -> Result<(), Status> {
        let mut entries = self.pending.lock().map_err(|_| UNAVAILABLE)?;
        let now = Instant::now();
        entries.retain(|_, (until, _)| *until > now);
        if deadline <= now {
            return Err(DENIED);
        }
        if entries.len() >= MAX_PENDING || entries.contains_key(&id) {
            return Err(UNAVAILABLE);
        }
        entries.insert(id, (deadline, phase));
        Ok(())
    }
    fn take(&self, req: &Request) -> Result<(String, Instant, Phase), Status> {
        let values = one(req.headers(), header::COOKIE).ok_or(DENIED)?;
        let mut ids = values
            .split(';')
            .filter_map(|v| v.trim().strip_prefix(&self.cookie));
        let id = ids.next().ok_or(DENIED)?;
        if ids.next().is_some() || id.len() != 64 {
            return Err(DENIED);
        }
        let (deadline, phase) = self
            .pending
            .lock()
            .map_err(|_| UNAVAILABLE)?
            .remove(id)
            .ok_or(DENIED)?;
        if deadline <= Instant::now() {
            return Err(DENIED);
        }
        Ok((id.to_owned(), deadline, phase))
    }
    fn check(&self, req: &Request, callback: bool) -> Result<(), Status> {
        let h = req.headers();
        let local = format!("http://{}", self.relay.host);
        let (origin, media) = if callback {
            (&self.issuer, "application/x-www-form-urlencoded")
        } else {
            (&local, "application/json")
        };
        if req.uri().query().is_some()
            || req.uri().authority().is_some()
            || one(h, header::HOST) != Some(&self.relay.host)
            || one(h, header::ORIGIN) != Some(origin)
            || one(h, header::CONTENT_TYPE) != Some(media)
            || h.contains_key(header::CONTENT_ENCODING)
        {
            return Err(DENIED);
        }
        Ok(())
    }
}
pub(super) fn random() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn private(body: impl IntoResponse) -> Response {
    (
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::REFERRER_POLICY, "strict-origin"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
            ),
        ],
        body,
    )
        .into_response()
}
async fn entry(State(login): State<Arc<Login>>, req: Request) -> Result<Response, Status> {
    if one(req.headers(), header::HOST) != Some(&login.relay.host)
        || req.uri().query().is_some()
        || req.uri().authority().is_some()
    {
        return Err(DENIED);
    }
    Ok(private(Html(
        "<!doctype html><meta charset=utf-8><title>GUUU</title>Connexion de test locale",
    )))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}
async fn start(State(login): State<Arc<Login>>, req: Request) -> Result<Response, Status> {
    login.check(&req, false)?;
    let bytes = to_bytes(req.into_body(), 64).await.map_err(|_| INVALID)?;
    serde_json::from_slice::<Empty>(&bytes).map_err(|_| INVALID)?;
    // No scope is declared until finish. Capture visibility before the browser
    // leaves for the issuer, without keeping a transaction open across HTTP.
    let snapshot: String = login
        .relay
        .connect()
        .await?
        .query_one("SELECT pg_current_snapshot()::text", &[])
        .await
        .map_err(|_| UNAVAILABLE)?
        .get(0);
    let id = random();
    let (url, state, nonce, verifier) = login.provider.begin();
    login.save(
        id.clone(),
        Instant::now() + LIFETIME,
        Phase::Started {
            snapshot,
            state,
            nonce,
            verifier,
        },
    )?;
    let cookie = format!(
        "{}{}; Path=/login/; HttpOnly; SameSite=Strict; Max-Age=120",
        login.cookie, id
    );
    Ok(private((
        [(header::SET_COOKIE, cookie)],
        Json(json!({"url":url})),
    )))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Grant {
    code: String,
    state: String,
}
async fn callback(State(login): State<Arc<Login>>, req: Request) -> Result<Response, Status> {
    login.check(&req, true)?;
    let (
        id,
        deadline,
        Phase::Started {
            snapshot,
            state,
            nonce,
            verifier,
        },
    ) = login.take(&req)?
    else {
        return Err(DENIED);
    };
    let bytes = to_bytes(req.into_body(), 4096).await.map_err(|_| INVALID)?;
    let grant: Grant = serde_urlencoded::from_bytes(&bytes).map_err(|_| INVALID)?;
    if grant.state != state || grant.code.is_empty() || grant.code.len() > 1024 {
        return Err(DENIED);
    }
    let sub = login
        .provider
        .exchange(&grant.code, &nonce, &verifier)
        .await
        .map_err(|_| DENIED)?;
    let challenge = random();
    login.save(
        id,
        deadline,
        Phase::Verified {
            snapshot,
            sub,
            challenge: challenge.clone(),
        },
    )?;
    Ok(private(Json(json!({"challenge":challenge}))))
}
async fn finish<const ACCEPT: bool>(
    State(login): State<Arc<Login>>,
    req: Request,
) -> Result<Response, Status> {
    login.check(&req, false)?;
    let (
        _,
        deadline,
        Phase::Verified {
            snapshot,
            sub,
            challenge,
        },
    ) = login.take(&req)?
    else {
        return Err(DENIED);
    };
    let bytes = to_bytes(req.into_body(), 2048).await.map_err(|_| INVALID)?;
    let proof: identity::Proof = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if challenge != proof.challenge {
        return Err(DENIED);
    }
    let token = random();
    let digest = Sha256::digest(token.as_bytes());
    let mut db = login.relay.connect().await?;
    let remaining = deadline
        .checked_duration_since(Instant::now())
        .ok_or(DENIED)?;
    let clear = format!(
        "{}; Path=/login/; HttpOnly; SameSite=Strict; Max-Age=0",
        login.cookie
    );
    if ACCEPT {
        let epoch = tokio::time::timeout(
            remaining,
            identity::accept(
                &mut db,
                &login.issuer,
                &sub,
                &proof,
                &snapshot,
                &login.relay.presence,
            ),
        )
        .await
        .map_err(|_| DENIED)?
        .map_err(|_| DENIED)?;
        return Ok(private((
            [(header::SET_COOKIE, clear)],
            Json(json!({"epoch":epoch})),
        )));
    }
    let (role, expires_at, epoch, slot) = tokio::time::timeout(
        remaining,
        identity::issue(&mut db, &login.issuer, &sub, &proof, &digest, &snapshot),
    )
    .await
    .map_err(|_| DENIED)?
    .map_err(|_| DENIED)?;
    Ok(private((
        [(header::SET_COOKIE, clear)],
        Json(
            json!({"token":token,"role":role,"expiresAt":expires_at,"epoch":epoch,"documentSlot":slot}),
        ),
    )))
}
pub fn install(router: Router, relay: Relay) -> Result<Router, Status> {
    let (issuer, jwks) = match (
        env::var_os("GUUU_OIDC_ISSUER"),
        env::var_os("GUUU_OIDC_JWKS"),
    ) {
        (None, None) => return Ok(router),
        (Some(i), Some(j)) => (
            i.into_string().map_err(|_| INVALID)?,
            j.into_string().map_err(|_| INVALID)?,
        ),
        _ => return Err(INVALID),
    };
    let provider = Provider::new(
        &issuer,
        &jwks,
        &format!("http://{}/login/callback", relay.host),
    )
    .map_err(|_| INVALID)?;
    let cookie = format!("guuu_login_{}=", relay.host.replace(':', "_"));
    let login = Arc::new(Login {
        relay,
        provider,
        issuer,
        cookie,
        pending: Mutex::new(HashMap::new()),
    });
    Ok(router.merge(
        Router::new()
            .route("/login/", get(entry))
            .route("/login/start", post(start))
            .route("/login/callback", post(callback))
            .route("/login/finish", post(finish::<false>))
            .route("/login/accept", post(finish::<true>))
            .with_state(login),
    ))
}
