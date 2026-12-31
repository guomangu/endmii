// Local trusted workstation only. No Drive credentials or private keys.
use super::{
    INVALID, Relay, Request, Router, State, Status, UNAVAILABLE, authorize, header, identity, post,
    to_bytes,
};
use axum::Json;
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::VerifyingKey;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, env};
use tokio_postgres::Transaction;

type Directory = BTreeMap<String, Vec<u8>>;
const CONFLICT: Status = Status::CONFLICT;

#[derive(Clone)]
struct Access {
    relay: Relay,
    issuer: String,
    digest: [u8; 32],
}

pub fn install(router: Router, relay: Relay) -> Result<Router, Status> {
    let (Some(token), Some(issuer)) = (
        env::var_os("GUUU_DRIVE_PROVISION"),
        env::var_os("GUUU_OIDC_ISSUER"),
    ) else {
        return Ok(router);
    };
    let token = token.into_string().map_err(|_| INVALID)?;
    if !identity::hex64(&token) {
        return Err(INVALID);
    }
    let state = Access {
        relay,
        issuer: issuer.into_string().map_err(|_| INVALID)?,
        digest: Sha256::digest(token.as_bytes()).into(),
    };
    Ok(router.merge(
        Router::new()
            .route("/provision", post(handle))
            .with_state(state),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Key {
    device: String,
    key: String,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
enum Command {
    List {
        owner: String,
    },
    Create {
        owner: String,
        space: String,
        label: String,
        members: Vec<Key>,
    },
    Append {
        owner: String,
        space: String,
        label: String,
        doc: String,
        logins: Vec<Key>,
    },
}

fn org(space: &str) -> Result<String, Status> {
    let suffix = space.strip_prefix("s_").ok_or(INVALID)?;
    if suffix.len() != 32
        || !suffix
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
    {
        return Err(INVALID);
    }
    Ok(format!("d_{suffix}"))
}
fn label(value: &str) -> Result<Vec<u8>, Status> {
    let bytes = STANDARD.decode(value).map_err(|_| INVALID)?;
    if !(29..=512).contains(&bytes.len()) || STANDARD.encode(&bytes) != value {
        return Err(INVALID);
    }
    Ok(bytes)
}
fn role(device: &str) -> Result<&'static str, Status> {
    match device {
        "admin" => Ok("admin"),
        "alice" | "bob" => Ok("editor"),
        "reader" => Ok("reader"),
        _ => Err(INVALID),
    }
}
fn directory(input: Vec<Key>) -> Result<Directory, Status> {
    let mut members = Directory::new();
    for Key { device, key } in input {
        role(&device)?;
        if !identity::hex64(&key) || members.contains_key(&device) {
            return Err(INVALID);
        }
        let mut bytes = [0; 32];
        for (i, b) in bytes.iter_mut().enumerate() {
            *b = u8::from_str_radix(&key[2 * i..2 * i + 2], 16).map_err(|_| INVALID)?;
        }
        if VerifyingKey::from_bytes(&bytes)
            .map_err(|_| INVALID)?
            .is_weak()
            || members.values().any(|k| k.as_slice() == bytes)
        {
            return Err(INVALID);
        }
        members.insert(device, bytes.to_vec());
    }
    if !members.contains_key("admin") {
        return Err(INVALID);
    }
    Ok(members)
}

fn db(error: tokio_postgres::Error) -> Status {
    if error.code() == Some(&tokio_postgres::error::SqlState::UNIQUE_VIOLATION) {
        CONFLICT
    } else {
        UNAVAILABLE
    }
}
async fn roster(tx: &Transaction<'_>, org: &str, space: &str) -> Result<Directory, Status> {
    let rows = tx
        .query(
            "SELECT device,public_key FROM public.members JOIN public.devices USING(org,device)
        WHERE org=$1 AND space=$2 AND NOT revoked FOR SHARE",
            &[&org, &space],
        )
        .await
        .map_err(db)?;
    Ok(rows.into_iter().map(|r| (r.get(0), r.get(1))).collect())
}

async fn create(
    tx: &Transaction<'_>,
    issuer: &str,
    owner: &str,
    space: &str,
    title: Vec<u8>,
    members: Directory,
) -> Result<Value, Status> {
    let org = org(space)?;
    // Serialize only the control plane. In particular, count and insert cannot
    // both succeed in competing requests when a single quota slot remains.
    tx.batch_execute("LOCK TABLE public.drive_spaces IN SHARE ROW EXCLUSIVE MODE")
        .await
        .map_err(db)?;
    if let Some(r)=tx.query_opt("SELECT owner,label,rotation_pending FROM public.drive_spaces JOIN public.spaces USING(org,space)
        WHERE org=$1 AND space=$2 FOR UPDATE",&[&org,&space]).await.map_err(db)?{
        if r.get::<_,String>(0)!=owner || r.get::<_,Vec<u8>>(1)!=title || r.get::<_,bool>(2) || roster(tx,&org,space).await?!=members{return Err(CONFLICT)}
        return Ok(json!({"space":space}))
    }
    let count: i64 = tx
        .query_one(
            "SELECT count(*) FROM public.drive_spaces WHERE owner=$1",
            &[&owner],
        )
        .await
        .map_err(db)?
        .get(0);
    if count >= 12 {
        return Err(CONFLICT);
    }
    tx.execute("INSERT INTO public.organizations(org) VALUES ($1)", &[&org])
        .await
        .map_err(db)?;
    tx.execute(
        "INSERT INTO public.spaces(org,space) VALUES ($1,$2)",
        &[&org, &space],
    )
    .await
    .map_err(db)?;
    tx.execute(
        "INSERT INTO public.drive_spaces(org,space,owner,label) VALUES ($1,$2,$3,$4)",
        &[&org, &space, &owner, &title],
    )
    .await
    .map_err(db)?;
    for (device, key) in members {
        let subject = format!("u_{device}");
        tx.execute(
            "INSERT INTO public.devices(org,device,subject,public_key) VALUES ($1,$2,$3,$4)",
            &[&org, &device, &subject, &key],
        )
        .await
        .map_err(db)?;
        tx.execute(
            "INSERT INTO public.oidc_identities(issuer,sub,org,subject) VALUES ($1,$2,$3,$4)",
            &[&issuer, &device, &org, &subject],
        )
        .await
        .map_err(db)?;
        tx.execute(
            "INSERT INTO public.members(org,space,device,role) VALUES ($1,$2,$3,$4)",
            &[&org, &space, &device, &role(&device)?],
        )
        .await
        .map_err(db)?;
    }
    Ok(json!({"space":space}))
}

async fn append(
    tx: &Transaction<'_>,
    owner: &str,
    space: &str,
    doc: &str,
    title: Vec<u8>,
    logins: Directory,
) -> Result<Value, Status> {
    let org = org(space)?;
    if !identity::hex64(doc) {
        return Err(INVALID);
    }
    tx.query_opt("SELECT 1 FROM public.drive_spaces JOIN public.spaces s USING(org,space)
        WHERE org=$1 AND space=$2 AND owner=$3 AND NOT s.rotation_pending AND s.epoch=1 FOR UPDATE OF s",
        &[&org,&space,&owner]).await.map_err(db)?.ok_or(Status::FORBIDDEN)?;
    let members = roster(tx, &org, space).await?;
    if members.keys().ne(logins.keys()) || logins.values().any(|k| members.values().any(|v| v == k))
    {
        return Err(Status::FORBIDDEN);
    }
    if let Some(r)=tx.query_opt("SELECT label,document_slot FROM public.drive_documents JOIN public.documents USING(org,space,doc)
        WHERE org=$1 AND space=$2 AND doc=$3",&[&org,&space,&doc]).await.map_err(db)?{
        let saved:Directory=tx.query("SELECT device,public_key FROM public.document_logins
            WHERE org=$1 AND space=$2 AND doc=$3",&[&org,&space,&doc]).await.map_err(db)?.into_iter().map(|r|(r.get(0),r.get(1))).collect();
        if r.get::<_,Vec<u8>>(0)!=title || saved!=logins{return Err(CONFLICT)}
        return Ok(json!({"doc":doc,"slot":r.get::<_,i16>(1)}))
    }
    let last: i16 = tx
        .query_one(
            "SELECT coalesce(max(document_slot),0::smallint) FROM public.documents
        WHERE org=$1 AND space=$2",
            &[&org, &space],
        )
        .await
        .map_err(db)?
        .get(0);
    if last >= 64 {
        return Err(CONFLICT);
    }
    let slot = last + 1;
    tx.execute("INSERT INTO public.documents(org,space,doc,scoped_login,document_slot) VALUES ($1,$2,$3,true,$4)",&[&org,&space,&doc,&slot]).await.map_err(db)?;
    tx.execute(
        "INSERT INTO public.drive_documents(org,space,doc,label) VALUES ($1,$2,$3,$4)",
        &[&org, &space, &doc, &title],
    )
    .await
    .map_err(db)?;
    for (device, key) in logins {
        tx.execute("INSERT INTO public.document_logins(org,space,doc,device,public_key) VALUES ($1,$2,$3,$4,$5)",&[&org,&space,&doc,&device,&key]).await.map_err(db)?;
    }
    Ok(json!({"doc":doc,"slot":slot}))
}

async fn list(tx: &Transaction<'_>, owner: &str) -> Result<Value, Status> {
    // One statement snapshot. Do not return keys, login rows or journal bodies.
    let rows=tx.query("SELECT s.space,s.label,
        ARRAY(SELECT m.device FROM public.members m WHERE m.org=s.org AND m.space=s.space AND NOT m.revoked ORDER BY m.device),
        d.doc,d.label,d.document_slot FROM public.drive_spaces s
        JOIN public.spaces p USING(org,space)
        LEFT JOIN (SELECT org,space,doc,label,document_slot FROM public.drive_documents
            JOIN public.documents USING(org,space,doc)) d USING(org,space)
        WHERE s.owner=$1 AND NOT p.rotation_pending AND p.epoch=1
        ORDER BY s.space,d.document_slot",&[&owner]).await.map_err(db)?;
    let mut spaces = BTreeMap::new();
    for row in rows {
        let space: String = row.get(0);
        let entry = spaces.entry(space.clone()).or_insert_with(|| {
            json!({
                "space":space,"label":STANDARD.encode(row.get::<_,Vec<u8>>(1)),
                "members":row.get::<_,Vec<String>>(2),"documents":[]
            })
        });
        if let Some(doc) = row.get::<_, Option<String>>(3) {
            entry["documents"].as_array_mut().ok_or(UNAVAILABLE)?.push(json!({
                "doc":doc,"label":STANDARD.encode(row.get::<_,Vec<u8>>(4)),"slot":row.get::<_,i16>(5)
            }));
        }
    }
    Ok(json!({"spaces":spaces.into_values().collect::<Vec<_>>()}))
}

async fn handle(
    State(access): State<Access>,
    req: Request,
) -> Result<impl axum::response::IntoResponse, Status> {
    let digest = authorize(&req, &access.relay.host)?;
    if digest != access.digest {
        return Err(Status::UNAUTHORIZED);
    }
    if !req.headers().contains_key(header::ORIGIN) {
        return Err(Status::FORBIDDEN);
    }
    let bytes = to_bytes(req.into_body(), 4096)
        .await
        .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
    let command: Command = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    let (Command::Create { owner, .. } | Command::Append { owner, .. } | Command::List { owner }) =
        &command;
    if owner != "v1" && owner != "v2" {
        return Err(INVALID);
    }
    let mut client = access.relay.connect().await?;
    let tx = client.transaction().await.map_err(db)?;
    tx.batch_execute("SET LOCAL synchronous_commit = on")
        .await
        .map_err(db)?;
    let result = match command {
        Command::Create {
            owner,
            space,
            label: title,
            members,
        } => {
            create(
                &tx,
                &access.issuer,
                &owner,
                &space,
                label(&title)?,
                directory(members)?,
            )
            .await?
        }
        Command::Append {
            owner,
            space,
            doc,
            label: title,
            logins,
        } => {
            append(
                &tx,
                &owner,
                &space,
                &doc,
                label(&title)?,
                directory(logins)?,
            )
            .await?
        }
        Command::List { owner } => list(&tx, &owner).await?,
    };
    tx.commit().await.map_err(db)?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(result)))
}
