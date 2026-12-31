//! Trusted storage calls are separate from the session-authenticated API.
//! Only session-authenticated operations may be exposed by the test relay.
pub mod objects;
pub mod presence;
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::{Signature, VerifyingKey};
use sha2::{Digest, Sha256};
use tokio_postgres::{Client, Row, Transaction};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Scope {
    pub org: String,
    pub space: String,
    pub doc: String,
    pub device: String,
    pub subject: String,
    pub generation: i64,
    pub epoch: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Operation {
    pub op: String,
    pub channel: String,
    pub version: i32,
    /// Opaque ciphertext, decoded from canonical base64.
    pub payload: Vec<u8>,
    pub signature: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Message {
    pub seq: i64,
    pub epoch: i64,
    pub device: String,
    pub public_key: Vec<u8>,
    pub operation: Operation,
}

#[derive(Debug)]
pub enum Error {
    Invalid,
    Forbidden,
    Stale,
    Conflict,
    Divergent,
    Quota,
    Unauthenticated,
    Signature,
    Storage,
    Database(tokio_postgres::Error),
}

impl From<tokio_postgres::Error> for Error {
    fn from(error: tokio_postgres::Error) -> Self {
        Self::Database(error)
    }
}

fn valid_id(value: &str) -> bool {
    (1..=96).contains(&value.len())
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

struct Access {
    role: String,
    public_key: Vec<u8>,
    head: i64,
    comment_head: i64,
}

impl Access {
    fn cursor(&self, channel: &str) -> i64 {
        if channel == "comment" {
            self.comment_head
        } else {
            self.head
        }
    }
}

/// DELETE waits for the row locks held by authorize. Never distinguish
/// an unknown session from one that was already closed.
pub async fn logout(client: &mut Client, digest: &[u8]) -> Result<(), Error> {
    if digest.len() != 32 {
        return Err(Error::Unauthenticated);
    }
    let tx = client.transaction().await?;
    tx.batch_execute("SET LOCAL synchronous_commit = on")
        .await?;
    tx.execute("DELETE FROM public.sessions WHERE digest=$1", &[&digest])
        .await?;
    tx.commit().await?;
    Ok(())
}

// Only pulls may share their space and document locks. All other paths
// acquire FOR UPDATE from the outset, so no lock upgrades are necessary.
#[derive(Clone, Copy)]
enum JournalLock {
    Pull,
    Exclusive,
}

impl JournalLock {
    fn clause(self) -> &'static str {
        match self {
            Self::Pull => "FOR SHARE",
            Self::Exclusive => "FOR UPDATE",
        }
    }
}

// Do not reveal which spaces exist to unknown sessions. The join locks
// only the space; authorize rechecks the session under its own row lock.
async fn lock_session_space(
    tx: &Transaction<'_>,
    hash: &[u8],
    s: &Scope,
    lock: JournalLock,
) -> Result<(), Error> {
    tx.query_opt(
        &format!(
            "SELECT 1 FROM public.spaces p JOIN public.sessions t USING(org,space)
         WHERE t.digest=$1 AND p.org=$2 AND p.space=$3 AND t.doc=$4
           AND t.issued_at <= clock_timestamp() AND t.expires_at > clock_timestamp()
         {} OF p",
            lock.clause()
        ),
        &[&hash, &s.org, &s.space, &s.doc],
    )
    .await?
    .ok_or(Error::Unauthenticated)?;
    Ok(())
}

// Keep the session locked for the full transaction. The subject comes
// exclusively from the issuer, never from the request.
async fn authorize(
    tx: &Transaction<'_>,
    digest: Option<&[u8]>,
    s: &Scope,
    lock: JournalLock,
) -> Result<Access, Error> {
    let Some(hash) = digest else {
        return access(tx, s, lock).await;
    };
    if hash.len() != 32 || !s.subject.is_empty() {
        return Err(Error::Unauthenticated);
    }
    // Always lock space before session: revoke deletes every session under this lock.
    lock_session_space(tx, hash, s, lock).await?;
    let row = tx
        .query_opt(
            "SELECT subject FROM public.sessions
         WHERE digest=$1 AND org=$2 AND space=$3 AND doc=$4 AND device=$5
           AND issued_at <= clock_timestamp() AND expires_at > clock_timestamp()
         FOR SHARE",
            &[&hash, &s.org, &s.space, &s.doc, &s.device],
        )
        .await?
        .ok_or(Error::Unauthenticated)?;
    let mut scope = s.clone();
    scope.subject = row.try_get("subject")?;
    let a = access(tx, &scope, lock).await?;
    check_time(tx, digest).await?;
    Ok(a)
}

// Resolve the current peer set under the same space lock as revocation.
// No presence packet or timestamp is sent to PostgreSQL.
pub(crate) async fn presence_access(
    tx: &Transaction<'_>,
    digest: &[u8],
    scope: &Scope,
) -> Result<([u8; 32], std::collections::HashSet<String>), Error> {
    let access = authorize(tx, Some(digest), scope, JournalLock::Exclusive).await?;
    let rows = tx
        .query(
            "SELECT device FROM public.members
             WHERE org=$1 AND space=$2 AND NOT revoked LIMIT 129 FOR SHARE",
            &[&scope.org, &scope.space],
        )
        .await?;
    check_time(tx, Some(digest)).await?;
    if rows.len() > 128 {
        return Err(Error::Quota);
    }
    let key = access.public_key.try_into().map_err(|_| Error::Signature)?;
    let devices = rows
        .iter()
        .map(|row| row.try_get(0))
        .collect::<Result<_, _>>()?;
    Ok((key, devices))
}

// A transaction timestamp would remain frozen during lock contention.
async fn check_time(tx: &Transaction<'_>, digest: Option<&[u8]>) -> Result<(), Error> {
    if let Some(hash) = digest {
        let valid: bool = tx
            .query_one(
                "SELECT issued_at <= clock_timestamp() AND expires_at > clock_timestamp()
             FROM public.sessions WHERE digest=$1",
                &[&hash],
            )
            .await?
            .try_get(0)?;
        if !valid {
            return Err(Error::Unauthenticated);
        }
    }
    Ok(())
}

fn verify(s: &Scope, op: &Operation, public_key: &[u8]) -> Result<(), Error> {
    let key = VerifyingKey::from_bytes(public_key.try_into().map_err(|_| Error::Signature)?)
        .map_err(|_| Error::Signature)?;
    let signature = Signature::from_slice(&op.signature).map_err(|_| Error::Signature)?;
    let signed = serde_json::to_vec(&(
        "GUUU-team-message-v1",
        &s.org,
        &s.space,
        &s.doc,
        &s.device,
        s.epoch,
        s.generation,
        &op.op,
        &op.channel,
        op.version,
        STANDARD.encode(&op.payload),
    ))
    .map_err(|_| Error::Invalid)?;
    key.verify_strict(&signed, &signature)
        .map_err(|_| Error::Signature)
}

// One linearization point per space. Always lock it *before* reading
// membership, including for a duplicate operation or an empty pull.
async fn lock_space(tx: &Transaction<'_>, s: &Scope, lock: JournalLock) -> Result<i64, Error> {
    tx.query_opt(
        &format!(
            "SELECT epoch FROM public.spaces WHERE org=$1 AND space=$2 AND NOT rotation_pending {}",
            lock.clause()
        ),
        &[&s.org, &s.space],
    )
    .await?
    .ok_or(Error::Forbidden)?
    .try_get("epoch")
    .map_err(Error::Database)
}

async fn access(tx: &Transaction<'_>, s: &Scope, lock: JournalLock) -> Result<Access, Error> {
    if ![&s.org, &s.space, &s.doc, &s.device, &s.subject]
        .into_iter()
        .all(|field| valid_id(field))
        || s.generation < 1
        || s.epoch < 1
    {
        return Err(Error::Invalid);
    }
    tx.batch_execute("SET LOCAL synchronous_commit = on")
        .await?;
    let epoch = lock_space(tx, s, lock).await?;
    let member = tx
        .query_opt(
            "SELECT m.role,d.public_key FROM public.members m
        JOIN public.devices d USING (org,device)
        WHERE m.org=$1 AND m.space=$2 AND m.device=$3 AND d.subject=$4 AND NOT m.revoked
        FOR SHARE OF m,d",
            &[&s.org, &s.space, &s.device, &s.subject],
        )
        .await?
        .ok_or(Error::Forbidden)?;
    let doc = tx
        .query_opt(
            &format!(
                "SELECT generation,head,comment_head FROM public.documents
        WHERE org=$1 AND space=$2 AND doc=$3
        AND NOT EXISTS (SELECT FROM public.drive_documents WHERE org=$1 AND space=$2 AND doc=$3 AND trashed) {}",
                lock.clause()
            ),
            &[&s.org, &s.space, &s.doc],
        )
        .await?
        .ok_or(Error::Forbidden)?;
    if s.epoch != epoch || s.generation != doc.try_get::<_, i64>("generation")? {
        return Err(Error::Stale);
    }
    Ok(Access {
        role: member.try_get("role")?,
        public_key: member.try_get("public_key")?,
        head: doc.try_get("head")?,
        comment_head: doc.try_get("comment_head")?,
    })
}

fn decode(row: Row) -> Result<Message, Error> {
    Ok(Message {
        seq: row.try_get("seq")?,
        epoch: row.try_get("epoch")?,
        device: row.try_get("device")?,
        public_key: row.try_get("public_key")?,
        operation: Operation {
            op: row.try_get("op")?,
            channel: row.try_get("channel")?,
            version: row.try_get("version")?,
            payload: row.try_get("payload")?,
            signature: row.try_get("signature")?,
        },
    })
}

/// Only returns an acknowledgement after COMMIT. Retry the identical
/// operation after an ambiguous connection failure, including the old CAS.
pub async fn append(
    client: &mut Client,
    s: &Scope,
    op: &Operation,
    expected: Option<i64>,
) -> Result<i64, Error> {
    append_inner(client, None, s, op, expected, false).await
}

/// The issuer supplies the subject. Pass an empty Scope.subject.
pub async fn append_session(
    client: &mut Client,
    digest: &[u8],
    s: &Scope,
    op: &Operation,
    expected: Option<i64>,
) -> Result<i64, Error> {
    append_inner(client, Some(digest), s, op, expected, false).await
}

/// Initialize a previously empty generation, including its comment stream.
pub async fn initialize(client: &mut Client, s: &Scope, op: &Operation) -> Result<i64, Error> {
    append_inner(client, None, s, op, None, true).await
}

pub async fn initialize_session(
    client: &mut Client,
    digest: &[u8],
    s: &Scope,
    op: &Operation,
) -> Result<i64, Error> {
    append_inner(client, Some(digest), s, op, None, true).await
}

// Both cursors and the format are protected by the document lock obtained
// during authorization. A key rotation must not reset the format or archive.
async fn transition(
    tx: &Transaction<'_>,
    s: &Scope,
    access: &Access,
    op: &Operation,
    initial: bool,
) -> Result<(), Error> {
    let args: &[&(dyn tokio_postgres::types::ToSql + Sync)] =
        &[&s.org, &s.space, &s.doc, &s.generation];
    if initial {
        if access.head != 0
            || access.comment_head != 0
            || tx
                .query_opt(
                    "SELECT 1 FROM public.messages
                WHERE org=$1 AND space=$2 AND doc=$3 AND generation=$4 LIMIT 1",
                    args,
                )
                .await?
                .is_some()
        {
            return Err(Error::Conflict);
        }
        return Ok(());
    }

    if access.head == 0 {
        return if op.version == 1 {
            Ok(())
        } else {
            Err(Error::Conflict)
        };
    }
    let row = tx
        .query_opt(
            "SELECT first_msg.version, last_msg.version FROM public.messages first_msg
         JOIN public.messages last_msg USING (org,space,doc,generation,channel)
         WHERE org=$1 AND space=$2 AND doc=$3 AND generation=$4
           AND channel='text' AND first_msg.seq=1 AND last_msg.seq=$5",
            &[&s.org, &s.space, &s.doc, &s.generation, &access.head],
        )
        .await?
        .ok_or(Error::Conflict)?;
    let first: i32 = row.try_get(0)?;
    let last: i32 = row.try_get(1)?;
    let allowed = match first {
        1 | 2 => op.version == 1,
        3 => op.version == 4,
        5 => op.version == 6,
        7 => op.version >= 8 && (last == 10) == (op.version == 11),
        _ => false,
    };
    if !allowed {
        return Err(Error::Conflict);
    }
    if op.version == 6 || op.version >= 8 {
        // The first eight hex digits are part of the signed operation ID.
        let base = i64::from_str_radix(&op.op[..8], 16).map_err(|_| Error::Invalid)?;
        if base != access.head {
            return Err(Error::Conflict);
        }
        // Reserve the final project slot for reopening an archived project.
        let limit = match op.version {
            6 => 101,
            10 => 4095,
            _ => 4096,
        };
        if access.head >= limit {
            return Err(Error::Quota);
        }
    }
    Ok(())
}

async fn append_inner(
    client: &mut Client,
    digest: Option<&[u8]>,
    s: &Scope,
    op: &Operation,
    expected: Option<i64>,
    initial: bool,
) -> Result<i64, Error> {
    let valid_route = matches!(
        (initial, op.channel.as_str(), op.version),
        (true, "text", 2 | 3 | 5 | 7) | (false, "text", 1 | 4 | 6 | 8..=11) | (false, "comment", 1)
    );
    let max_payload = if op.version >= 5 { 49_152 } else { 675_000 };
    if op.op.len() != 64
        || !op
            .op
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
        || !valid_route
        || !(29..=max_payload).contains(&op.payload.len())
        || op.signature.len() != 64
        || expected.is_some_and(|head| head < 0)
    {
        return Err(Error::Invalid);
    }
    let tx = client.transaction().await?;
    let a = authorize(&tx, digest, s, JournalLock::Exclusive).await?;
    match a.role.as_str() {
        "admin" => (),
        "editor" if op.version < 10 => (),
        "commenter" if op.channel == "comment" || op.version == 9 => (),
        _ => return Err(Error::Forbidden),
    }
    if digest.is_some() {
        verify(s, op, &a.public_key)?;
    }
    let existing=tx.query_opt("SELECT seq,epoch,device,public_key,op,channel,version,payload,signature
        FROM public.messages WHERE org=$1 AND space=$2 AND doc=$3 AND generation=$4 AND device=$5 AND op=$6 AND channel=$7 AND epoch=$8",
        &[&s.org,&s.space,&s.doc,&s.generation,&s.device,&op.op,&op.channel,&s.epoch]).await?;
    if let Some(row) = existing {
        let prev = decode(row)?;
        if prev.epoch != s.epoch
            || prev.public_key != a.public_key
            || prev.operation != *op
            || (initial && prev.seq != 1)
        {
            return Err(Error::Divergent);
        }
        check_time(&tx, digest).await?;
        tx.commit().await?;
        return Ok(prev.seq);
    }
    if expected.is_some_and(|head| head != a.cursor(&op.channel)) {
        return Err(Error::Conflict);
    }
    transition(&tx, s, &a, op, initial).await?;
    let seq: i64 = tx
        .query_one(
            if op.channel == "comment" {
                "UPDATE public.documents SET comment_head=comment_head+1
                 WHERE org=$1 AND space=$2 AND doc=$3 RETURNING comment_head AS head"
            } else {
                "UPDATE public.documents SET head=head+1
                 WHERE org=$1 AND space=$2 AND doc=$3 RETURNING head"
            },
            &[&s.org, &s.space, &s.doc],
        )
        .await?
        .try_get("head")?;
    tx.query_one(
        "INSERT INTO public.messages
        (org,space,doc,generation,seq,epoch,channel,device,op,version,payload,signature,public_key)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING seq",
        &[
            &s.org,
            &s.space,
            &s.doc,
            &s.generation,
            &seq,
            &s.epoch,
            &op.channel,
            &s.device,
            &op.op,
            &op.version,
            &op.payload,
            &op.signature,
            &a.public_key,
        ],
    )
    .await?;
    check_time(&tx, digest).await?;
    tx.commit().await?;
    Ok(seq)
}

/// A current member may replay prior epochs in the current generation.
/// Reject a gap instead of silently advancing a caller's cursor.
pub async fn pull(
    client: &mut Client,
    s: &Scope,
    channel: &str,
    after: i64,
    limit: i64,
) -> Result<Vec<Message>, Error> {
    pull_inner(client, None, s, channel, after, limit)
        .await
        .map(|(page, _)| page)
}

/// The issuer supplies the subject. Pass an empty Scope.subject.
pub async fn pull_session(
    client: &mut Client,
    digest: &[u8],
    s: &Scope,
    channel: &str,
    after: i64,
    limit: i64,
) -> Result<Vec<Message>, Error> {
    pull_page_session(client, digest, s, channel, after, limit)
        .await
        .map(|(page, _)| page)
}

/// Report continuation against the head locked by this very read, even when
/// the byte ceiling truncates a page before the row limit is reached.
pub async fn pull_page_session(
    client: &mut Client,
    digest: &[u8],
    s: &Scope,
    channel: &str,
    after: i64,
    limit: i64,
) -> Result<(Vec<Message>, bool), Error> {
    pull_inner(client, Some(digest), s, channel, after, limit).await
}

async fn pull_inner(
    client: &mut Client,
    digest: Option<&[u8]>,
    s: &Scope,
    channel: &str,
    after: i64,
    limit: i64,
) -> Result<(Vec<Message>, bool), Error> {
    if !matches!(channel, "text" | "comment") || after < 0 || !(1..=128).contains(&limit) {
        return Err(Error::Invalid);
    }
    let tx = client.transaction().await?;
    let a = authorize(&tx, digest, s, JournalLock::Pull).await?;
    let head = a.cursor(channel);
    if after > head {
        return Err(Error::Conflict);
    }
    let batch = tx
        .query(
            "WITH page AS (
                SELECT seq,epoch,device,public_key,op,channel,version,payload,signature
                FROM public.messages WHERE org=$1 AND space=$2 AND doc=$3 AND generation=$4
                AND seq>$5 AND channel=$7 ORDER BY seq LIMIT $6
             ), sized AS (
                SELECT page.*,sum(octet_length(payload)) OVER (ORDER BY seq) AS bytes
                FROM page
             ) SELECT * FROM sized WHERE bytes <= 2097152 ORDER BY seq",
            &[
                &s.org,
                &s.space,
                &s.doc,
                &s.generation,
                &after,
                &limit,
                &channel,
            ],
        )
        .await?
        .into_iter()
        .map(decode)
        .collect::<Result<Vec<_>, _>>()?;
    if (batch.is_empty() && head != after)
        || batch.len() as i64 > head - after
        || batch
            .iter()
            .enumerate()
            .any(|(i, m)| m.seq != after + i as i64 + 1 || m.epoch > s.epoch)
    {
        return Err(Error::Conflict);
    }
    check_time(&tx, digest).await?;
    tx.commit().await?;
    let more = (batch.len() as i64) < head - after;
    Ok((batch, more))
}

/// The trusted authority coordinates key distribution separately. This
/// transaction revokes one device across the whole space and fences old epochs.
pub async fn revoke(client: &mut Client, s: &Scope, target: &str) -> Result<i64, Error> {
    if !valid_id(target) {
        return Err(Error::Invalid);
    }
    let tx = client.transaction().await?;
    let a = access(&tx, s, JournalLock::Exclusive).await?;
    let epoch = revoke_member(&tx, s, target, a, false).await?;
    tx.commit().await?;
    Ok(epoch)
}

// The issuer-bound session is the only source for the administrator device.
async fn revoke_session(
    tx: &Transaction<'_>,
    digest: &[u8],
    s: &Scope,
    target: &str,
) -> Result<(), Error> {
    if !valid_id(target) || !s.subject.is_empty() || !s.device.is_empty() {
        return Err(Error::Invalid);
    }
    let (actor, access) = admin_session(tx, digest, s).await?;
    revoke_member(tx, &actor, target, access, true).await?;
    check_time(tx, Some(digest)).await?;
    tx.execute(
        "DELETE FROM public.sessions WHERE org=$1 AND space=$2",
        &[&s.org, &s.space],
    )
    .await?;
    Ok(())
}

async fn admin_session(
    tx: &Transaction<'_>,
    digest: &[u8],
    s: &Scope,
) -> Result<(Scope, Access), Error> {
    lock_session_space(tx, digest, s, JournalLock::Exclusive).await?;
    let mut actor = s.clone();
    actor.device = tx
        .query_opt(
            "SELECT device FROM public.sessions WHERE digest=$1 AND oidc_issuer IS NOT NULL
         AND org=$2 AND space=$3 AND doc=$4 FOR SHARE",
            &[&digest, &s.org, &s.space, &s.doc],
        )
        .await?
        .ok_or(Error::Unauthenticated)?
        .try_get(0)?;
    let access = authorize(tx, Some(digest), &actor, JournalLock::Exclusive).await?;
    if access.role != "admin" {
        return Err(Error::Forbidden);
    }
    Ok((actor, access))
}

pub async fn invite_session(
    client: &mut Client,
    digest: &[u8],
    s: &Scope,
    code: &str,
    cancel: bool,
) -> Result<(), Error> {
    if s.org != "atelier" || s.space != "essai" || !s.device.is_empty() || !s.subject.is_empty() {
        return Err(Error::Forbidden);
    }
    let tx = client.transaction().await?;
    admin_session(&tx, digest, s).await?;
    let query = if cancel {
        "DELETE FROM public.invitations WHERE org=$1 AND space=$2 AND epoch=$3
         AND digest=sha256(convert_to($4::text,'UTF8'))"
    } else {
        tx.execute(
            "DELETE FROM public.invitations WHERE org=$1 AND space=$2
           AND (epoch<>$3 OR expires_at<=clock_timestamp())",
            &[&s.org, &s.space, &s.epoch],
        )
        .await?;
        "INSERT INTO public.invitations(org,space,epoch,device,subject,public_key,digest)
         SELECT d.org,$2,$3,d.device,d.subject,d.public_key,sha256(convert_to($4::text,'UTF8'))
         FROM public.devices d WHERE d.org=$1 AND d.device='guest'
         AND EXISTS(SELECT FROM public.oidc_identities a WHERE a.org=d.org AND a.subject=d.subject)
         AND NOT EXISTS(SELECT FROM public.members m WHERE m.org=d.org AND m.space=$2 AND m.device=d.device)
         ON CONFLICT DO NOTHING"
    };
    if tx
        .execute(query, &[&s.org, &s.space, &s.epoch, &code])
        .await?
        != 1
    {
        return Err(Error::Forbidden);
    }
    check_time(&tx, Some(digest)).await?;
    tx.commit().await?;
    Ok(())
}

async fn revoke_member(
    tx: &Transaction<'_>,
    s: &Scope,
    target: &str,
    a: Access,
    pending: bool,
) -> Result<i64, Error> {
    if a.role != "admin" || s.device == target {
        return Err(Error::Forbidden);
    }
    if tx
        .execute(
            "UPDATE public.members SET revoked=true
        WHERE org=$1 AND space=$2 AND device=$3 AND NOT revoked",
            &[&s.org, &s.space, &target],
        )
        .await?
        != 1
    {
        return Err(Error::Forbidden);
    }
    tx.execute(
        "DELETE FROM public.invitations WHERE org=$1 AND space=$2",
        &[&s.org, &s.space],
    )
    .await?;
    let epoch = tx
        .query_one(
            "UPDATE public.spaces SET epoch=epoch+1,rotation_pending=$3
        WHERE org=$1 AND space=$2 RETURNING epoch",
            &[&s.org, &s.space, &pending],
        )
        .await?
        .try_get("epoch")?;
    Ok(epoch)
}

/// Opaque v1 snapshot of the text stream (including Yjs rich documents).
pub struct Snapshot {
    pub device: String,
    pub frontier: i64,
    pub payload: Vec<u8>,
    pub signature: Vec<u8>,
}

impl Snapshot {
    fn verify(&self, s: &Scope, public_key: &[u8]) -> Result<(), Error> {
        let key = VerifyingKey::from_bytes(public_key.try_into().map_err(|_| Error::Signature)?)
            .map_err(|_| Error::Signature)?;
        let sig = Signature::from_slice(&self.signature).map_err(|_| Error::Signature)?;
        let bytes = serde_json::to_vec(&(
            "GUUU-team-snapshot-v1",
            &s.org,
            &s.space,
            &s.doc,
            &self.device,
            s.epoch,
            s.generation,
            self.frontier,
            "text",
            1,
            STANDARD.encode(&self.payload),
        ))
        .map_err(|_| Error::Invalid)?;
        key.verify_strict(&bytes, &sig)
            .map_err(|_| Error::Signature)
    }
}

// A versioned, scoped identity prevents one tenant or author from resolving
// another object's address, even with identical ciphertext.
fn object_key(s: &Scope, snap: &Snapshot, hash: &[u8]) -> Result<String, Error> {
    let context = serde_json::to_vec(&(
        "GUUU-object-snapshot-v1",
        &s.org,
        &s.space,
        &s.doc,
        s.generation,
        "text",
        s.epoch,
        snap.frontier,
        &snap.device,
        &snap.signature,
        hash,
    ))
    .map_err(|_| Error::Storage)?;
    Ok(format!("snapshots/{:x}.bin", Sha256::digest(context)))
}

pub async fn snapshot_session(
    client: &mut Client,
    digest: &[u8],
    s: &Scope,
    snap: &Snapshot,
    objects: Option<&objects::Objects>,
) -> Result<(), Error> {
    if let Some(store) = objects {
        let hash = Sha256::digest(&snap.payload);
        // No SQL lock is held while waiting on the object store. A duplicate
        // of an older inline snapshot needs neither upload nor migration.
        if snapshot_step(client, digest, s, snap, Some(&hash), false).await? {
            return Ok(());
        }
        store
            .put_verified(&object_key(s, snap, &hash)?, &snap.payload)
            .await
            .map_err(|_| Error::Storage)?;
        snapshot_step(client, digest, s, snap, Some(&hash), true).await?;
    } else {
        snapshot_step(client, digest, s, snap, None, true).await?;
    }
    Ok(())
}

async fn snapshot_step(
    client: &mut Client,
    digest: &[u8],
    s: &Scope,
    snap: &Snapshot,
    hash: Option<&[u8]>,
    publish: bool,
) -> Result<bool, Error> {
    if snap.device != s.device
        || snap.frontier < 1
        || !(29..=675000).contains(&snap.payload.len())
        || snap.signature.len() != 64
    {
        return Err(Error::Invalid);
    }
    let tx = client.transaction().await?;
    let access = authorize(&tx, Some(digest), s, JournalLock::Exclusive).await?;
    if !matches!(access.role.as_str(), "admin" | "editor") {
        return Err(Error::Forbidden);
    }
    let args: &[&(dyn tokio_postgres::types::ToSql + Sync)] =
        &[&s.org, &s.space, &s.doc, &s.generation];
    let first = tx
        .query_opt(
            "SELECT version FROM public.messages WHERE org=$1 AND space=$2 AND doc=$3
        AND generation=$4 AND channel='text' AND seq=1",
            args,
        )
        .await?
        .ok_or(Error::Conflict)?;
    if !matches!(first.try_get::<_, i32>(0)?, 1..=3) {
        return Err(Error::Conflict);
    }
    snap.verify(s, &access.public_key)?;
    // Sequence numbers are positive and unique. Count and max together
    // prove the prefix is contiguous under the same lock used for appends.
    if snap.frontier != access.head {
        return Err(Error::Conflict);
    }
    let row = tx
        .query_one(
            "SELECT count(*),coalesce(max(seq),0) FROM public.messages
        WHERE org=$1 AND space=$2 AND doc=$3 AND generation=$4 AND channel='text'",
            args,
        )
        .await?;
    if row.try_get::<_, i64>(0)? != access.head || row.try_get::<_, i64>(1)? != access.head {
        return Err(Error::Conflict);
    }
    let previous = tx
        .query_opt(
            "SELECT frontier,epoch,device,payload,signature,object_sha256 FROM public.snapshots
        WHERE org=$1 AND space=$2 AND doc=$3 AND generation=$4 AND channel='text' FOR UPDATE",
            args,
        )
        .await?;
    let mut retry = false;
    let mut inline_retry = false;
    if let Some(old) = previous {
        let frontier: i64 = old.try_get("frontier")?;
        let epoch: i64 = old.try_get("epoch")?;
        if frontier > snap.frontier || epoch > s.epoch {
            return Err(Error::Conflict);
        }
        retry = frontier == snap.frontier && epoch == s.epoch;
        let old_hash: Option<&[u8]> = old.try_get("object_sha256")?;
        if old_hash.is_some() && hash.is_none() {
            return Err(Error::Storage);
        }
        inline_retry = retry && old_hash.is_none();
        if retry
            && (old.try_get::<_, String>("device")? != s.device
                || old.try_get::<_, Vec<u8>>("signature")? != snap.signature
                || match old_hash {
                    Some(previous) => Some(previous) != hash,
                    None => old.try_get::<_, &[u8]>("payload")? != snap.payload,
                })
        {
            return Err(Error::Conflict);
        }
    }
    if publish && !retry {
        let inline = hash.is_none().then_some(snap.payload.as_slice());
        tx.execute("INSERT INTO public.snapshots
            (org,space,doc,generation,channel,frontier,device,epoch,version,payload,signature,public_key,object_sha256)
            VALUES ($1,$2,$3,$4,'text',$5,$6,$7,1,$8,$9,$10,$11)
            ON CONFLICT (org,space,doc,generation,channel) DO UPDATE SET
            frontier=excluded.frontier,device=excluded.device,epoch=excluded.epoch,
            payload=excluded.payload,signature=excluded.signature,public_key=excluded.public_key,object_sha256=excluded.object_sha256",
            &[&s.org,&s.space,&s.doc,&s.generation,&snap.frontier,&s.device,&s.epoch,
              &inline,&snap.signature,&access.public_key,&hash]).await?;
    }
    check_time(&tx, Some(digest)).await?;
    tx.commit().await?;
    Ok(inline_retry)
}

pub async fn latest_session(
    client: &mut Client,
    digest: &[u8],
    s: &Scope,
    objects: Option<&objects::Objects>,
) -> Result<Option<Snapshot>, Error> {
    let Some((mut snap, hash, _)) = read_pointer(client, digest, s).await? else {
        return Ok(None);
    };
    let Some(hash) = hash else {
        return Ok(Some(snap));
    };
    let key = object_key(s, &snap, &hash)?;
    snap.payload = objects
        .ok_or(Error::Storage)?
        .read(&key)
        .await
        .map_err(|_| Error::Storage)?;
    if !(29..=675000).contains(&snap.payload.len()) || Sha256::digest(&snap.payload)[..] != hash {
        return Err(Error::Storage);
    }
    // Recheck rights, author, signature and the exact same pointer after I/O.
    let Some((current, Some(current_hash), key_bytes)) = read_pointer(client, digest, s).await?
    else {
        return Err(Error::Conflict);
    };
    if object_key(s, &current, &current_hash)? != key {
        return Err(Error::Conflict);
    }
    snap.verify(s, &key_bytes)?;
    Ok(Some(snap))
}

type Pointer = (Snapshot, Option<Vec<u8>>, Vec<u8>);

async fn read_pointer(
    client: &mut Client,
    digest: &[u8],
    s: &Scope,
) -> Result<Option<Pointer>, Error> {
    let tx = client.transaction().await?;
    let access = authorize(&tx, Some(digest), s, JournalLock::Exclusive).await?;
    let record = tx
        .query_opt(
            "SELECT p.frontier,p.device,p.payload,p.signature,p.public_key,p.object_sha256
        FROM public.snapshots p
        JOIN public.members m ON m.org=p.org AND m.space=p.space AND m.device=p.device
        JOIN public.devices d ON d.org=p.org AND d.device=p.device AND d.public_key=p.public_key
        JOIN public.messages first_msg ON first_msg.org=p.org AND first_msg.space=p.space
            AND first_msg.doc=p.doc AND first_msg.generation=p.generation
            AND first_msg.channel=p.channel AND first_msg.seq=1
        WHERE p.org=$1 AND p.space=$2 AND p.doc=$3 AND p.generation=$4 AND p.channel='text'
            AND p.epoch=$5 AND p.version=1 AND p.frontier<=$6 AND first_msg.version IN (1,2,3)
            AND NOT m.revoked AND m.role IN ('admin','editor') FOR SHARE OF m,d",
            &[
                &s.org,
                &s.space,
                &s.doc,
                &s.generation,
                &s.epoch,
                &access.head,
            ],
        )
        .await?;
    let result = if let Some(row) = record {
        let snap = Snapshot {
            device: row.try_get("device")?,
            frontier: row.try_get("frontier")?,
            payload: row
                .try_get::<_, Option<Vec<u8>>>("payload")?
                .unwrap_or_default(),
            signature: row.try_get("signature")?,
        };
        let hash: Option<Vec<u8>> = row.try_get("object_sha256")?;
        if hash.is_none() {
            snap.verify(s, row.try_get("public_key")?)?;
        }
        Some((snap, hash, row.try_get("public_key")?))
    } else {
        None
    };
    check_time(&tx, Some(digest)).await?;
    tx.commit().await?;
    Ok(result)
}
