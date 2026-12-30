//! Transactional storage only. The caller authenticates the subject and device,
//! and verifies the v1 Ed25519 envelope against its enrolled key before append.
//! Do not expose these functions directly as a network protocol.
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

// One linearization point per space. Always lock it *before* reading
// membership, including for a duplicate operation or an empty pull.
async fn access(tx: &Transaction<'_>, s: &Scope) -> Result<Access, Error> {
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
    let space = tx
        .query_opt(
            "SELECT epoch FROM public.spaces WHERE org=$1 AND space=$2 FOR UPDATE",
            &[&s.org, &s.space],
        )
        .await?
        .ok_or(Error::Forbidden)?;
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
            "SELECT generation,head,comment_head FROM public.documents
        WHERE org=$1 AND space=$2 AND doc=$3 FOR UPDATE",
            &[&s.org, &s.space, &s.doc],
        )
        .await?
        .ok_or(Error::Forbidden)?;
    if s.epoch != space.try_get::<_, i64>("epoch")?
        || s.generation != doc.try_get::<_, i64>("generation")?
    {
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
    if op.op.len() != 64
        || !op
            .op
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
        || !matches!(op.channel.as_str(), "text" | "comment")
        || op.version != 1
        || !(29..=675_000).contains(&op.payload.len())
        || op.signature.len() != 64
        || expected.is_some_and(|head| head < 0)
    {
        return Err(Error::Invalid);
    }
    let tx = client.transaction().await?;
    let a = access(&tx, s).await?;
    match a.role.as_str() {
        "admin" | "editor" => (),
        "commenter" if op.channel == "comment" => (),
        _ => return Err(Error::Forbidden),
    }
    let existing=tx.query_opt("SELECT seq,epoch,device,public_key,op,channel,version,payload,signature
        FROM public.messages WHERE org=$1 AND space=$2 AND doc=$3 AND generation=$4 AND device=$5 AND op=$6 AND channel=$7 AND epoch=$8",
        &[&s.org,&s.space,&s.doc,&s.generation,&s.device,&op.op,&op.channel,&s.epoch]).await?;
    if let Some(row) = existing {
        let prev = decode(row)?;
        if prev.epoch != s.epoch || prev.public_key != a.public_key || prev.operation != *op {
            return Err(Error::Divergent);
        }
        tx.commit().await?;
        return Ok(prev.seq);
    }
    if expected.is_some_and(|head| head != a.cursor(&op.channel)) {
        return Err(Error::Conflict);
    }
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
    if !matches!(channel, "text" | "comment") || after < 0 || !(1..=128).contains(&limit) {
        return Err(Error::Invalid);
    }
    let tx = client.transaction().await?;
    let a = access(&tx, s).await?;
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
    tx.commit().await?;
    Ok(batch)
}

/// The trusted authority coordinates key distribution separately. This
/// transaction revokes one device across the whole space and fences old epochs.
pub async fn revoke(client: &mut Client, s: &Scope, target: &str) -> Result<i64, Error> {
    if !valid_id(target) {
        return Err(Error::Invalid);
    }
    let tx = client.transaction().await?;
    let a = access(&tx, s).await?;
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
    let epoch = tx
        .query_one(
            "UPDATE public.spaces SET epoch=epoch+1
        WHERE org=$1 AND space=$2 RETURNING epoch",
            &[&s.org, &s.space],
        )
        .await?
        .try_get("epoch")?;
    tx.commit().await?;
    Ok(epoch)
}
