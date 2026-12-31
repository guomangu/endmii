//! The caller validates the ID token and consumes the browser-bound challenge
//! before calling issue. No identity or role is supplied by the device.
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::Deserialize;
use tokio_postgres::Client;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Proof {
    pub org: String,
    pub space: String,
    pub doc: String,
    pub device: String,
    pub challenge: String,
    pub signature: String,
}

pub async fn issue(
    db: &mut Client,
    issuer: &str,
    sub: &str,
    proof: &Proof,
    digest: &[u8],
    snapshot: &str,
) -> Result<(String, i64, i64, Option<i16>), ()> {
    let Proof {
        org,
        space,
        doc,
        device,
        ..
    } = proof;
    if digest.len() != 32 {
        return Err(());
    }
    let tx = db.transaction().await.map_err(|_| ())?;
    tx.batch_execute("SET LOCAL synchronous_commit = on")
        .await
        .map_err(|_| ())?;
    let subject: String = tx.query_one(
        "SELECT subject FROM public.oidc_identities WHERE issuer=$1 AND sub=$2 AND org=$3 FOR SHARE",
        &[&issuer, &sub, org],
    ).await.map_err(|_| ())?.try_get(0).map_err(|_| ())?;

    // Serialize with space-wide revocation before inspecting membership.
    let epoch: i64 = tx
        .query_one(
            "SELECT epoch FROM public.spaces WHERE org=$1 AND space=$2 AND NOT rotation_pending
         AND (rotation_xid IS NULL OR pg_visible_in_snapshot(rotation_xid, $3::text::pg_snapshot))
         FOR SHARE",
            &[org, space, &snapshot],
        )
        .await
        .map_err(|_| ())?
        .get(0);
    let member = tx
        .query_one(
            "SELECT d.public_key,m.role,doc.scoped_login,doc.document_slot FROM public.devices d
         JOIN public.members m USING (org, device)
         JOIN public.documents doc USING (org, space)
         WHERE d.org=$1 AND m.space=$2 AND doc.doc=$3 AND d.device=$4
           AND d.subject=$5 AND NOT m.revoked
           AND NOT EXISTS (SELECT FROM public.drive_documents WHERE org=$1 AND space=$2 AND doc=$3 AND trashed)
           FOR SHARE OF d,m,doc",
            &[org, space, doc, device, &subject],
        )
        .await
        .map_err(|_| ())?;
    let signing_key: Vec<u8> = member.try_get(0).map_err(|_| ())?;
    // The document decides which credential is required. A missing binding
    // must not turn a scoped login into a legacy device-key login.
    let key = if member.try_get::<_, bool>(2).map_err(|_| ())? {
        let login_key: Vec<u8> = tx
            .query_one(
                "SELECT public_key FROM public.document_logins
                 WHERE org=$1 AND space=$2 AND doc=$3 AND device=$4 FOR SHARE",
                &[org, space, doc, device],
            )
            .await
            .map_err(|_| ())?
            .try_get(0)
            .map_err(|_| ())?;
        if login_key == signing_key {
            return Err(());
        }
        login_key
    } else {
        signing_key
    };
    let slot: Option<i16> = member.try_get(3).map_err(|_| ())?;
    let role: String = member.try_get(1).map_err(|_| ())?;
    verify(proof, issuer, &key)?;
    let expiry = tx.query_one(
        "INSERT INTO public.sessions
         (digest, org, space, doc, device, subject, oidc_issuer, oidc_sub, issued_at, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,statement_timestamp(),statement_timestamp() + interval '5 minutes')
         RETURNING floor(extract(epoch FROM expires_at) * 1000)::bigint",
        &[&digest, org, space, doc, device, &subject, &issuer, &sub],
    ).await.map_err(|_| ())?;
    let expires_at: i64 = expiry.try_get(0).map_err(|_| ())?;
    tx.commit().await.map_err(|_| ())?;
    Ok((role, expires_at, epoch, slot))
}

pub fn hex64(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}

fn verify(proof: &Proof, issuer: &str, key: &[u8]) -> Result<(), ()> {
    let Proof {
        org,
        space,
        doc,
        device,
        challenge,
        signature,
    } = proof;
    if signature.len() != 88 || !hex64(challenge) {
        return Err(());
    }
    let signature =
        Signature::from_slice(&STANDARD.decode(signature).map_err(|_| ())?).map_err(|_| ())?;
    let key = VerifyingKey::from_bytes(key.try_into().map_err(|_| ())?).map_err(|_| ())?;
    let signed = serde_json::to_vec(&("GUUU-login-v1", issuer, org, space, doc, device, challenge))
        .map_err(|_| ())?;
    key.verify_strict(&signed, &signature).map_err(|_| ())?;

    Ok(())
}

// The invitation reference replaces the document in the login challenge.
// No document login key is issued by this service.
pub async fn accept(
    db: &mut Client,
    issuer: &str,
    sub: &str,
    proof: &Proof,
    snapshot: &str,
    presence: &crate::Presence,
) -> Result<i64, ()> {
    let Proof {
        org,
        space,
        doc,
        device,
        ..
    } = proof;
    if org != "atelier" || space != "essai" || device != "guest" || !hex64(doc) {
        return Err(());
    }
    let tx = db.transaction().await.map_err(|_| ())?;
    tx.batch_execute("SET LOCAL synchronous_commit = on")
        .await
        .map_err(|_| ())?;
    let epoch: i64 = tx
        .query_one(
            "SELECT epoch FROM public.spaces WHERE org=$1 AND space=$2 AND NOT rotation_pending
         AND (rotation_xid IS NULL OR pg_visible_in_snapshot(rotation_xid, $3::text::pg_snapshot))
         FOR UPDATE",
            &[org, space, &snapshot],
        )
        .await
        .map_err(|_| ())?
        .get(0);
    let key: Vec<u8> = tx
        .query_one(
            "SELECT i.public_key FROM public.invitations i
         JOIN public.devices d USING(org,device,subject,public_key)
         JOIN public.oidc_identities a USING(org,subject)
         WHERE i.org=$1 AND i.space=$2 AND i.epoch=$3 AND i.device=$4
           AND a.issuer=$5 AND a.sub=$6 AND i.digest=sha256(convert_to($7::text,'UTF8'))
         FOR SHARE",
            &[org, space, &epoch, device, &issuer, &sub, doc],
        )
        .await
        .map_err(|_| ())?
        .get(0);
    verify(proof, issuer, &key)?;
    // A revoked member still owns its primary key. Never update it.
    let count = tx
        .execute(
            "INSERT INTO public.members(org,space,device,role)
         SELECT org,space,device,role FROM public.invitations
         WHERE org=$1 AND space=$2 AND device=$3 AND expires_at>clock_timestamp()
         ON CONFLICT DO NOTHING",
            &[org, space, device],
        )
        .await
        .map_err(|_| ())?;
    if count != 1 {
        return Err(());
    }
    for query in [
        "UPDATE public.spaces SET epoch=epoch+1,rotation_pending=true WHERE org=$1 AND space=$2",
        "DELETE FROM public.sessions WHERE org=$1 AND space=$2",
    ] {
        tx.execute(query, &[org, space]).await.map_err(|_| ())?;
    }
    if tx.execute("DELETE FROM public.invitations WHERE org=$1 AND space=$2 AND expires_at>clock_timestamp()",&[org,space]).await.map_err(|_|())?!=1{return Err(())}
    presence
        .commit_membership(tx, org, space)
        .await
        .map_err(|_| ())?;
    Ok(epoch)
}
