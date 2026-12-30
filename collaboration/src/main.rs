//! Disposable team relay. Only the private test cluster is eligible.
mod assets;
mod identity;
mod login;
mod provider;
use axum::{
    Json, Router,
    body::to_bytes,
    extract::{Request, State},
    http::{HeaderMap, StatusCode as Status, header},
    routing::post,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use guuu_collaboration::objects::Objects;
use guuu_collaboration::presence::{Packet, Presence};
use guuu_collaboration::{
    Error, Operation, Scope, Snapshot, append_session, initialize_session, latest_session,
    pull_session, snapshot_session,
};
use hyper::server::conn::http1;
use hyper_util::{rt::TokioIo, service::TowerToHyperService};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    env, fs, os::unix::fs::PermissionsExt, path::Path, process::ExitCode, sync::Arc, time::Duration,
};
use tokio::{net::TcpListener, sync::Semaphore, time::timeout};
use tokio_postgres::{Client, Config, NoTls};

const UNAVAILABLE: Status = Status::SERVICE_UNAVAILABLE;
const INVALID: Status = Status::BAD_REQUEST;
const SAFE_MAX: i64 = 9_007_199_254_740_991;

#[derive(Clone)]
struct Relay {
    host: String,
    socket: String,
    presence: Presence,
    objects: Option<Objects>,
}

impl Relay {
    async fn connect(&self) -> Result<Client, Status> {
        let path = Path::new(&self.socket);
        if !self.socket.starts_with("/tmp/guuu-pg-")
            || path.parent() != Some(Path::new("/tmp"))
            || path.canonicalize().map_err(|_| UNAVAILABLE)? != path
            || fs::metadata(path)
                .map_err(|_| UNAVAILABLE)?
                .permissions()
                .mode()
                & 0o777
                != 0o700
        {
            return Err(UNAVAILABLE);
        }
        let (db, conn) = Config::new()
            .host_path(path).user("guuu").dbname("guuu").port(5432)
            .options("-c statement_timeout=4000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=5000")
            .connect(NoTls).await.map_err(|_| UNAVAILABLE)?;
        tokio::spawn(async move {
            let _ = conn.await;
        });
        let row = db
            .query_one(
                "SELECT current_setting('data_directory') = $1
                AND current_setting('listen_addresses') = ''
                AND current_setting('unix_socket_directories') = $2
                AND inet_server_addr() IS NULL
                AND current_setting('fsync') = 'on'
                AND to_regclass('public.sessions') IS NOT NULL",
                &[&format!("{}/data", self.socket), &self.socket],
            )
            .await
            .map_err(|_| UNAVAILABLE)?;
        if !row.try_get::<_, bool>(0).map_err(|_| UNAVAILABLE)? {
            return Err(UNAVAILABLE);
        }
        Ok(db)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Publish {
    org: String,
    space: String,
    doc: String,
    device: String,
    epoch: i64,
    generation: i64,
    channel: String,
    operation: String,
    v: i32,
    cipher: String,
    signature: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read {
    org: String,
    space: String,
    doc: String,
    device: String,
    epoch: i64,
    generation: i64,
    channel: String,
    after: i64,
}

fn status(error: Error) -> Status {
    match error {
        Error::Invalid => INVALID,
        Error::Unauthenticated => Status::UNAUTHORIZED,
        Error::Forbidden | Error::Signature => Status::FORBIDDEN,
        Error::Stale | Error::Conflict | Error::Divergent => Status::CONFLICT,
        Error::Database(_) | Error::Storage => UNAVAILABLE,
        Error::Quota => Status::INSUFFICIENT_STORAGE,
    }
}

fn one(headers: &HeaderMap, name: header::HeaderName) -> Option<&str> {
    let mut values = headers.get_all(name).iter();
    let value = values.next()?.to_str().ok()?;
    values.next().is_none().then_some(value)
}

fn authorize(req: &Request, host: &str) -> Result<[u8; 32], Status> {
    let h = req.headers();
    if req.uri().query().is_some() || req.uri().authority().is_some() {
        return Err(INVALID);
    }
    if one(h, header::HOST) != Some(host)
        || (h.contains_key(header::ORIGIN)
            && one(h, header::ORIGIN) != Some(&format!("http://{host}")))
    {
        return Err(Status::FORBIDDEN);
    }
    if one(h, header::CONTENT_TYPE) != Some("application/json")
        || h.contains_key(header::CONTENT_ENCODING)
    {
        return Err(Status::UNSUPPORTED_MEDIA_TYPE);
    }
    let token = one(h, header::AUTHORIZATION)
        .and_then(|s| s.strip_prefix("Bearer "))
        .ok_or(Status::UNAUTHORIZED)?;
    if token.len() != 64
        || !token
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
    {
        return Err(Status::UNAUTHORIZED);
    }
    Ok(Sha256::digest(token.as_bytes()).into())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Invitation {
    org: String,
    space: String,
    doc: String,
    generation: i64,
    epoch: i64,
    target: String,
    role: String,
    invitation: Option<String>,
}

async fn invite<const CANCEL: bool>(
    State(relay): State<Relay>,
    req: Request,
) -> Result<impl axum::response::IntoResponse, Status> {
    let digest = authorize(&req, &relay.host)?;
    let bytes = to_bytes(req.into_body(), 2048)
        .await
        .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
    let r: Invitation = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if r.epoch >= SAFE_MAX || r.generation > SAFE_MAX {
        return Err(INVALID);
    }
    let scope = Scope {
        org: r.org,
        space: r.space,
        doc: r.doc,
        generation: r.generation,
        epoch: r.epoch,
        device: String::new(),
        subject: String::new(),
    };
    let mut db = relay.connect().await?;
    if r.target != "guest" || r.role != "commenter" {
        return Err(Status::FORBIDDEN);
    }
    let code = match (CANCEL, r.invitation) {
        (true, Some(code)) if identity::hex64(&code) => code,
        (false, None) => login::random(),
        _ => return Err(INVALID),
    };
    guuu_collaboration::invite_session(&mut db, &digest, &scope, &code, CANCEL)
        .await
        .map_err(status)?;
    let result = if CANCEL {
        json!({})
    } else {
        json!({"invitation":code})
    };
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(result)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Removal {
    org: String,
    space: String,
    doc: String,
    generation: i64,
    epoch: i64,
    target: String,
}

async fn revoke(
    State(relay): State<Relay>,
    req: Request,
) -> Result<impl axum::response::IntoResponse, Status> {
    let digest = authorize(&req, &relay.host)?;
    let bytes = to_bytes(req.into_body(), 2048)
        .await
        .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
    let r: Removal = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if r.epoch >= SAFE_MAX || r.generation > SAFE_MAX {
        return Err(INVALID);
    }
    let scope = Scope {
        org: r.org,
        space: r.space,
        doc: r.doc,
        generation: r.generation,
        epoch: r.epoch,
        device: String::new(),
        subject: String::new(),
    };
    let mut db = relay.connect().await?;
    relay
        .presence
        .revoke(&mut db, &digest, &scope, &r.target)
        .await
        .map_err(status)?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(json!({}))))
}

async fn logout(
    State(relay): State<Relay>,
    req: Request,
) -> Result<impl axum::response::IntoResponse, Status> {
    let digest = authorize(&req, &relay.host)?;
    let bytes = to_bytes(req.into_body(), 64)
        .await
        .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
    let body: Value = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if !body.as_object().is_some_and(|fields| fields.is_empty()) {
        return Err(INVALID);
    }
    let mut db = relay.connect().await?;
    guuu_collaboration::logout(&mut db, &digest)
        .await
        .map_err(status)?;
    Ok((Status::NO_CONTENT, [(header::CACHE_CONTROL, "no-store")]))
}

async fn append(State(relay): State<Relay>, req: Request) -> Result<Json<Value>, Status> {
    publish(relay, req, false).await
}

async fn initialize(State(relay): State<Relay>, req: Request) -> Result<Json<Value>, Status> {
    publish(relay, req, true).await
}

async fn publish(relay: Relay, req: Request, initial: bool) -> Result<Json<Value>, Status> {
    let digest = authorize(&req, &relay.host)?;
    let bytes = to_bytes(req.into_body(), 902_048)
        .await
        .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
    let p: Publish = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if p.epoch > SAFE_MAX
        || p.generation > SAFE_MAX
        || p.signature.len() != 88
        || p.cipher.len()
            > if p.channel == "comment" {
                18_000
            } else if p.v >= 5 {
                65_536
            } else {
                900_000
            }
    {
        return Err(INVALID);
    }
    let scope = Scope {
        org: p.org,
        space: p.space,
        doc: p.doc,
        device: p.device,
        subject: String::new(),
        epoch: p.epoch,
        generation: p.generation,
    };
    let op = Operation {
        op: p.operation,
        channel: p.channel,
        version: p.v,
        payload: STANDARD.decode(p.cipher).map_err(|_| INVALID)?,
        signature: STANDARD.decode(p.signature).map_err(|_| INVALID)?,
    };
    let mut db = relay.connect().await?;
    let seq = if initial {
        initialize_session(&mut db, &digest, &scope, &op).await
    } else {
        append_session(&mut db, &digest, &scope, &op, None).await
    }
    .map_err(status)?;
    Ok(Json(json!({"seq":seq})))
}

async fn pull(State(relay): State<Relay>, req: Request) -> Result<Json<Value>, Status> {
    let digest = authorize(&req, &relay.host)?;
    let bytes = to_bytes(req.into_body(), 2048)
        .await
        .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
    let p: Read = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if p.epoch > SAFE_MAX || p.generation > SAFE_MAX || p.after > SAFE_MAX {
        return Err(INVALID);
    }
    let scope = Scope {
        org: p.org,
        space: p.space,
        doc: p.doc,
        device: p.device,
        subject: String::new(),
        epoch: p.epoch,
        generation: p.generation,
    };
    let mut db = relay.connect().await?;
    let rows = pull_session(&mut db, &digest, &scope, &p.channel, p.after, 128)
        .await
        .map_err(status)?;
    let messages:Vec<_>=rows.into_iter().map(|row|{
        let op=row.operation;
        json!({"org":scope.org,"space":scope.space,"doc":scope.doc,"generation":scope.generation,
            "device":row.device,"epoch":row.epoch,"channel":op.channel,"operation":op.op,"v":op.version,
            "cipher":STANDARD.encode(op.payload),"signature":STANDARD.encode(op.signature),"seq":row.seq})
    }).collect();
    Ok(Json(
        json!({"more":!messages.is_empty(),"messages":messages}),
    ))
}

// Only the explicit synthetic configuration is eligible. Never fall back
// to the host's credentials or silently accept half a configuration.
fn object_store() -> Result<Option<Objects>, Status> {
    let names = ["GUUU_S3_ENDPOINT", "GUUU_S3_ACCESS", "GUUU_S3_SECRET"];
    if names.iter().all(|name| env::var_os(name).is_none()) {
        return Ok(None);
    }
    let [url, access, secret] = names.map(env::var);
    let store = Objects::new(
        &url.map_err(|_| INVALID)?,
        &access.map_err(|_| INVALID)?,
        &secret.map_err(|_| INVALID)?,
    )
    .map_err(|_| INVALID)?;
    Ok(Some(store))
}

async fn serve() -> Result<(), Status> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| UNAVAILABLE)?;
    let host = listener.local_addr().map_err(|_| UNAVAILABLE)?.to_string();
    let relay = Relay {
        presence: Presence::new(),
        objects: object_store()?,
        host: host.clone(),
        socket: env::var("PGHOST").map_err(|_| UNAVAILABLE)?,
    };
    timeout(Duration::from_secs(5), relay.connect())
        .await
        .map_err(|_| UNAVAILABLE)??;
    let routes = Router::new()
        .route("/initialize", post(initialize))
        .route("/logout", post(logout))
        .route("/invite", post(invite::<false>))
        .route("/cancel", post(invite::<true>))
        .route("/revoke", post(revoke))
        .route("/append", post(append))
        .route("/pull", post(pull))
        .route("/snapshot", post(snapshot))
        .route("/latest", post(latest))
        .route("/presence", post(presence))
        .with_state(relay.clone());
    let routes = login::install(routes, relay.clone())?;
    let routes = assets::install(routes, &relay)?;
    println!("http://{host}");
    let slots = Arc::new(Semaphore::new(16));
    loop {
        let permit = slots
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| UNAVAILABLE)?;
        let (stream, _) = listener.accept().await.map_err(|_| UNAVAILABLE)?;
        let service = TowerToHyperService::new(routes.clone());
        tokio::spawn(async move {
            let _permit = permit;
            let mut builder = http1::Builder::new();
            builder
                .keep_alive(false)
                .max_headers(32)
                .max_buf_size(16_384);
            let conn = builder.serve_connection(TokioIo::new(stream), service);
            let _ = timeout(Duration::from_secs(10), conn).await;
        });
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    match serve().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SnapshotRequest {
    org: String,
    space: String,
    doc: String,
    device: String,
    epoch: i64,
    generation: i64,
    channel: String,
    frontier: i64,
    v: i32,
    cipher: String,
    signature: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LatestRequest {
    org: String,
    space: String,
    doc: String,
    device: String,
    epoch: i64,
    generation: i64,
    channel: String,
}

async fn snapshot(State(relay): State<Relay>, req: Request) -> Result<Json<Value>, Status> {
    let digest = authorize(&req, &relay.host)?;
    let bytes = to_bytes(req.into_body(), 902_048)
        .await
        .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
    let p: SnapshotRequest = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if p.epoch > SAFE_MAX
        || p.generation > SAFE_MAX
        || p.frontier > SAFE_MAX
        || p.channel != "text"
        || p.v != 1
        || p.signature.len() != 88
        || p.cipher.len() > 900_000
    {
        return Err(INVALID);
    }
    let scope = Scope {
        org: p.org,
        space: p.space,
        doc: p.doc,
        device: p.device,
        subject: String::new(),
        epoch: p.epoch,
        generation: p.generation,
    };
    let snap = Snapshot {
        device: scope.device.clone(),
        frontier: p.frontier,
        payload: STANDARD.decode(p.cipher).map_err(|_| INVALID)?,
        signature: STANDARD.decode(p.signature).map_err(|_| INVALID)?,
    };
    let mut db = relay.connect().await?;
    snapshot_session(&mut db, &digest, &scope, &snap, relay.objects.as_ref())
        .await
        .map_err(status)?;
    Ok(Json(json!({"frontier":snap.frontier})))
}

async fn latest(State(relay): State<Relay>, req: Request) -> Result<Json<Value>, Status> {
    let digest = authorize(&req, &relay.host)?;
    let bytes = to_bytes(req.into_body(), 2048)
        .await
        .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
    let p: LatestRequest = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if p.epoch > SAFE_MAX || p.generation > SAFE_MAX || p.channel != "text" {
        return Err(INVALID);
    }
    let scope = Scope {
        org: p.org,
        space: p.space,
        doc: p.doc,
        device: p.device,
        subject: String::new(),
        epoch: p.epoch,
        generation: p.generation,
    };
    let mut db = relay.connect().await?;
    let snapshot=latest_session(&mut db,&digest,&scope,relay.objects.as_ref()).await.map_err(status)?.map(|snap|{
        json!({"org":scope.org,"space":scope.space,"doc":scope.doc,"device":snap.device,
            "generation":scope.generation,"epoch":scope.epoch,"frontier":snap.frontier,
            "channel":"text","v":1,"cipher":STANDARD.encode(snap.payload),"signature":STANDARD.encode(snap.signature)})
    });
    Ok(Json(json!({"snapshot":snapshot})))
}

async fn presence(
    State(relay): State<Relay>,
    req: Request,
) -> Result<impl axum::response::IntoResponse, Status> {
    let digest = authorize(&req, &relay.host)?;
    let bytes = to_bytes(req.into_body(), 2048)
        .await
        .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
    let packet: Packet = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if packet.epoch > SAFE_MAX || packet.generation > SAFE_MAX {
        return Err(INVALID);
    }
    let scope = Scope {
        org: packet.org.clone(),
        space: packet.space.clone(),
        doc: packet.doc.clone(),
        device: packet.device.clone(),
        subject: String::new(),
        epoch: packet.epoch,
        generation: packet.generation,
    };
    let mut db = relay.connect().await?;
    let messages = relay
        .presence
        .exchange(&mut db, &digest, &scope, packet)
        .await
        .map_err(status)?;
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({"messages":messages})),
    ))
}
