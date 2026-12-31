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
use std::{
    collections::{BTreeMap, BTreeSet},
    env,
};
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
#[serde(deny_unknown_fields)]
struct Document {
    doc: String,
    logins: Vec<Key>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manage {
    owner: String,
    space: String,
    epoch: i64,
    doc: String,
    revision: i64,
    operation: String,
    metadata: Value,
    members: Vec<Key>,
    documents: Vec<Document>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    owner: String,
    space: String,
    epoch: i64,
    target: String,
    role: String,
    history: bool,
    members: Vec<Key>,
    documents: Vec<Document>,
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
    Change(Change),
    Manage(Manage),
    Append {
        owner: String,
        epoch: i64,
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
        enrol(tx, issuer, &org, space, &device, &key, role(&device)?).await?;
    }
    Ok(json!({"space":space}))
}

async fn enrol(
    tx: &Transaction<'_>,
    issuer: &str,
    org: &str,
    space: &str,
    device: &str,
    key: &[u8],
    grant: &str,
) -> Result<(), Status> {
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
        &[&org, &space, &device, &grant],
    )
    .await
    .map_err(db)?;
    Ok(())
}

// The same space lock fences document creation, membership changes, logins,
// reads and writes. A missing owner binding is not a concurrent modification.
async fn lock(
    tx: &Transaction<'_>,
    org: &str,
    space: &str,
    owner: &str,
    epoch: i64,
) -> Result<(), Status> {
    let row=tx.query_opt(
        "SELECT s.epoch,s.rotation_pending FROM public.drive_spaces JOIN public.spaces s USING(org,space)
         WHERE org=$1 AND space=$2 AND owner=$3 FOR UPDATE OF s",
        &[&org,&space,&owner]
    ).await.map_err(db)?.ok_or(Status::FORBIDDEN)?;
    if row.get::<_, i64>(0) != epoch || row.get::<_, bool>(1) {
        return Err(CONFLICT);
    }
    Ok(())
}

async fn register_logins(
    tx: &Transaction<'_>,
    org: &str,
    space: &str,
    doc: &str,
    logins: Directory,
) -> Result<(), Status> {
    for (device, key) in logins {
        tx.execute(
            "INSERT INTO public.document_logins(org,space,doc,device,public_key) VALUES ($1,$2,$3,$4,$5)",
            &[&org,&space,&doc,&device,&key]
        ).await.map_err(db)?;
    }
    Ok(())
}

async fn change(
    tx: &Transaction<'_>,
    issuer: &str,
    request: Change,
) -> Result<(String, String, i64), Status> {
    let Change {
        owner,
        space,
        epoch,
        target,
        role: grant,
        history,
        members,
        documents,
    } = request;
    let org = org(&space)?;
    role(&target)?;
    if target == "admin" || !matches!(grant.as_str(), "editor" | "reader" | "commenter" | "remove")
    {
        return Err(Status::FORBIDDEN);
    }
    if !(1..12).contains(&epoch) || documents.len() > 64 {
        return Err(CONFLICT);
    }
    lock(tx, &org, &space, &owner, epoch).await?;
    let mut expected = roster(tx, &org, &space).await?;
    let supplied = directory(members)?;
    let current=tx.query_opt(
        "SELECT role,revoked FROM public.members WHERE org=$1 AND space=$2 AND device=$3 FOR UPDATE",
        &[&org,&space,&target]
    ).await.map_err(db)?;
    if let Some(row) = current {
        // Never reactivate an old device, nor rotate on a no-op role change.
        if history || row.get::<_, bool>(1) || row.get::<_, String>(0) == grant {
            return Err(CONFLICT);
        }
        if grant == "remove" {
            expected.remove(&target);
            tx.execute(
                "UPDATE public.members SET revoked=true WHERE org=$1 AND space=$2 AND device=$3",
                &[&org, &space, &target],
            )
            .await
            .map_err(db)?;
        } else {
            tx.execute(
                "UPDATE public.members SET role=$4 WHERE org=$1 AND space=$2 AND device=$3",
                &[&org, &space, &target, &grant],
            )
            .await
            .map_err(db)?;
        }
    } else {
        if !history || grant == "remove" {
            return Err(Status::FORBIDDEN);
        }
        let key = supplied.get(&target).ok_or(INVALID)?;
        enrol(tx, issuer, &org, &space, &target, key, &grant).await?;
        expected.insert(target, key.clone());
    }
    if expected != supplied {
        return Err(Status::FORBIDDEN);
    }

    reserve(tx, &org, &space, epoch + 1).await?;
    rotate(tx, org, space, epoch, expected, documents).await
}

// Count after mutation: a removal or restore consumes its own reserved epoch.
// All callers hold the space lock until commit.
async fn reserve(tx: &Transaction<'_>, org: &str, space: &str, epoch: i64) -> Result<(), Status> {
    let count: i64 = tx
        .query_one(
            "SELECT (SELECT count(*) FROM public.drive_documents WHERE org=$1 AND space=$2 AND trashed)
                  + (SELECT count(*) FROM public.members WHERE org=$1 AND space=$2 AND NOT revoked AND role<>'admin')",
            &[&org, &space],
        )
        .await
        .map_err(db)?
        .get(0);
    if epoch + count > 12 {
        return Err(CONFLICT);
    }
    Ok(())
}

async fn manage(
    tx: &Transaction<'_>,
    request: Manage,
) -> Result<(String, String, Value, bool), Status> {
    let Manage {
        owner,
        space,
        epoch,
        doc,
        revision,
        operation,
        metadata,
        members,
        documents,
    } = request;
    let org = org(&space)?;
    if !identity::hex64(&doc)
        || !(1..=12).contains(&epoch)
        || !(1..9007199254740991).contains(&revision)
    {
        return Err(INVALID);
    }
    let restore = operation == "restore";
    let trash = operation == "trash";
    if !restore && (!members.is_empty() || !documents.is_empty()) {
        return Err(INVALID);
    }
    let bytes = match (operation.as_str(), metadata) {
        ("rename" | "move", Value::String(v)) => {
            let b = STANDARD.decode(&v).map_err(|_| INVALID)?;
            if !(29..=1024).contains(&b.len()) || STANDARD.encode(&b) != v {
                return Err(INVALID);
            }
            Some(b)
        }
        ("restore" | "trash", Value::Null) => None,
        _ => return Err(INVALID),
    };
    lock(tx, &org, &space, &owner, epoch).await?;
    let updated=tx.execute("UPDATE public.drive_documents SET revision=revision+1,trashed=$5,metadata=coalesce($6,metadata)
         WHERE org=$1 AND space=$2 AND doc=$3 AND revision=$4 AND trashed=$7",
         &[&org,&space,&doc,&revision,&trash,&bytes,&restore]).await.map_err(db)?;
    if updated != 1 {
        return Err(CONFLICT);
    }
    let next = epoch + i64::from(restore);
    reserve(tx, &org, &space, next).await?;
    if restore {
        let expected = roster(tx, &org, &space).await?;
        if directory(members)? != expected {
            return Err(Status::FORBIDDEN);
        }
        rotate(tx, org.clone(), space.clone(), epoch, expected, documents).await?;
    }
    Ok((
        org,
        space,
        json!({"revision":revision+1,"epoch":next}),
        trash || restore,
    ))
}

async fn rotate(
    tx: &Transaction<'_>,
    org: String,
    space: String,
    epoch: i64,
    expected: Directory,
    documents: Vec<Document>,
) -> Result<(String, String, i64), Status> {
    let mut remaining: BTreeSet<String> = tx
        .query(
            "SELECT doc FROM public.documents WHERE org=$1 AND space=$2 FOR UPDATE",
            &[&org, &space],
        )
        .await
        .map_err(db)?
        .into_iter()
        .map(|r| r.get(0))
        .collect();
    if remaining.len() != documents.len() {
        return Err(CONFLICT);
    }
    tx.execute(
        "DELETE FROM public.document_logins WHERE org=$1 AND space=$2",
        &[&org, &space],
    )
    .await
    .map_err(db)?;
    for document in documents {
        if !remaining.remove(&document.doc) {
            return Err(CONFLICT);
        }
        let logins = directory(document.logins)?;
        if logins.keys().ne(expected.keys()) {
            return Err(Status::FORBIDDEN);
        }
        register_logins(tx, &org, &space, &document.doc, logins).await?;
    }
    // OIDC challenges begun before commit must be refused, including those
    // whose holder still has the same role and has received the new kit.
    tx.execute(
        "UPDATE public.spaces SET epoch=epoch+1,rotation_xid=pg_current_xact_id()
        WHERE org=$1 AND space=$2",
        &[&org, &space],
    )
    .await
    .map_err(db)?;
    tx.execute(
        "DELETE FROM public.sessions WHERE org=$1 AND space=$2",
        &[&org, &space],
    )
    .await
    .map_err(db)?;
    Ok((org, space, epoch + 1))
}

async fn append(
    tx: &Transaction<'_>,
    owner: &str,
    space: &str,
    doc: &str,
    epoch: i64,
    title: Vec<u8>,
    logins: Directory,
) -> Result<Value, Status> {
    let org = org(space)?;
    if !identity::hex64(doc) {
        return Err(INVALID);
    }
    lock(tx, &org, space, owner, epoch).await?;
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
    register_logins(tx, &org, space, doc, logins).await?;
    Ok(json!({"doc":doc,"slot":slot}))
}

async fn list(tx: &Transaction<'_>, owner: &str) -> Result<Value, Status> {
    // One statement snapshot. Only the private station gets the active
    // public keys for recovery after an acknowledgement was lost.
    let rows=tx.query("SELECT s.space,s.label,
        ARRAY(SELECT m.device FROM public.members m WHERE m.org=s.org AND m.space=s.space AND NOT m.revoked ORDER BY m.device),
        d.doc,d.label,d.document_slot,p.epoch,
        ARRAY(SELECT m.role FROM public.members m WHERE m.org=s.org AND m.space=s.space AND NOT m.revoked ORDER BY m.device),
        ARRAY(SELECT encode(k.public_key,'hex') FROM public.members m JOIN public.devices k USING(org,device)
            WHERE m.org=s.org AND m.space=s.space AND NOT m.revoked ORDER BY m.device),
        ARRAY(SELECT encode(l.public_key,'hex') FROM public.members m LEFT JOIN public.document_logins l
            ON l.org=m.org AND l.space=m.space AND l.device=m.device AND l.doc=d.doc
            WHERE m.org=s.org AND m.space=s.space AND NOT m.revoked ORDER BY m.device),d.revision,d.trashed,d.metadata
        FROM public.drive_spaces s
        JOIN public.spaces p USING(org,space)
        LEFT JOIN (SELECT org,space,doc,label,document_slot,revision,trashed,metadata FROM public.drive_documents
            JOIN public.documents USING(org,space,doc)) d USING(org,space)
        WHERE s.owner=$1 AND NOT p.rotation_pending
        ORDER BY s.space,d.document_slot",&[&owner]).await.map_err(db)?;
    let mut spaces = BTreeMap::new();
    for row in rows {
        let space: String = row.get(0);
        let members: Vec<String> = row.get(2);
        let keys = |index: usize| -> Result<Vec<Value>, Status> {
            let values: Vec<String> = row.try_get(index).map_err(|_| UNAVAILABLE)?;
            if members.len() != values.len() {
                return Err(UNAVAILABLE);
            }
            Ok(members
                .iter()
                .zip(values)
                .map(|(device, key)| json!({"device":device,"key":key}))
                .collect())
        };
        let signers = keys(8)?;
        let entry = spaces.entry(space.clone()).or_insert_with(|| {

            let roles:BTreeMap<_,_>=members.iter().zip(row.get::<_,Vec<String>>(7)).collect();
            json!({
                "epoch":row.get::<_,i64>(6),"roles":roles,"space":space,"label":STANDARD.encode(row.get::<_,Vec<u8>>(1)),
                "members":members,"signers":signers,"documents":[]
            })
        });
        if let Some(doc) = row.get::<_, Option<String>>(3) {
            entry["documents"].as_array_mut().ok_or(UNAVAILABLE)?.push(json!({
                "revision":row.get::<_,i64>(10),"trashed":row.get::<_,bool>(11),
                "metadata":row.get::<_,Option<Vec<u8>>>(12).map(|b|STANDARD.encode(b)),
                "doc":doc,"logins":keys(9)?,"label":STANDARD.encode(row.get::<_,Vec<u8>>(4)),"slot":row.get::<_,i16>(5)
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
    let bytes = to_bytes(req.into_body(), 40 * 1024)
        .await
        .map_err(|_| Status::PAYLOAD_TOO_LARGE)?;
    let command: Command = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if bytes.len() > 4096 && !matches!(command, Command::Change(_) | Command::Manage(_)) {
        return Err(Status::PAYLOAD_TOO_LARGE);
    }
    let (Command::Change(Change { owner, .. })
    | Command::Manage(Manage { owner, .. })
    | Command::Create { owner, .. }
    | Command::Append { owner, .. }
    | Command::List { owner }) = &command;
    if owner != "v1" && owner != "v2" {
        return Err(INVALID);
    }
    let mut client = access.relay.connect().await?;
    let tx = client.transaction().await.map_err(db)?;
    tx.batch_execute("SET LOCAL synchronous_commit = on")
        .await
        .map_err(db)?;
    let headers = [(header::CACHE_CONTROL, "no-store")];
    let result = match command {
        Command::Manage(request) => {
            let (org, space, response, purge) = manage(&tx, request).await?;
            if purge {
                access
                    .relay
                    .presence
                    .commit_membership(tx, &org, &space)
                    .await
                    .map_err(super::status)?;
                return Ok((headers, Json(response)));
            }
            response
        }
        Command::Change(change_request) => {
            let (org, space, epoch) = change(&tx, &access.issuer, change_request).await?;
            access
                .relay
                .presence
                .commit_membership(tx, &org, &space)
                .await
                .map_err(super::status)?;
            return Ok((headers, Json(json!({"epoch":epoch}))));
        }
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
            epoch,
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
                epoch,
                label(&title)?,
                directory(logins)?,
            )
            .await?
        }
        Command::List { owner } => list(&tx, &owner).await?,
    };
    tx.commit().await.map_err(db)?;
    Ok((headers, Json(result)))
}
