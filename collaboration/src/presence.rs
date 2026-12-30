//! Ephemeral state belongs to one relay instance. Never send packets to SQL.
use super::{Client, Error, Scope, check_time, presence_access};
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::Mutex;

const TTL: u64 = 6000;
const LIMIT: usize = 128;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Packet {
    pub org: String,
    pub space: String,
    pub doc: String,
    pub device: String,
    pub generation: i64,
    pub epoch: i64,
    pub operation: String,
    pub channel: String,
    pub v: i32,
    pub cipher: String,
    pub signature: String,
}

impl Packet {
    fn verify(&self, s: &Scope, key: &[u8; 32]) -> Result<u64, Error> {
        if self.org != s.org
            || self.space != s.space
            || self.doc != s.doc
            || self.device != s.device
            || self.epoch != s.epoch
            || self.generation != s.generation
            || self.v != 1
            || self.channel != "presence"
            || self.operation.len() != 13
            || !self.operation.bytes().all(|b| b.is_ascii_digit())
            || self.signature.len() != 88
            || self.cipher.len() > 512
        {
            return Err(Error::Invalid);
        }
        if self.cipher != "leave"
            && STANDARD
                .decode(&self.cipher)
                .map_err(|_| Error::Invalid)?
                .len()
                < 29
        {
            return Err(Error::Invalid);
        }
        let bytes = serde_json::to_vec(&(
            "GUUU-team-message-v1",
            &self.org,
            &self.space,
            &self.doc,
            &self.device,
            self.epoch,
            self.generation,
            &self.operation,
            &self.channel,
            self.v,
            &self.cipher,
        ))
        .map_err(|_| Error::Invalid)?;
        let signature = Signature::from_slice(
            &STANDARD
                .decode(&self.signature)
                .map_err(|_| Error::Invalid)?,
        )
        .map_err(|_| Error::Invalid)?;
        VerifyingKey::from_bytes(key)
            .map_err(|_| Error::Signature)?
            .verify_strict(&bytes, &signature)
            .map_err(|_| Error::Signature)?;
        self.operation.parse().map_err(|_| Error::Invalid)
    }

    fn same_document(&self, other: &Packet) -> bool {
        self.org == other.org && self.space == other.space && self.doc == other.doc
    }
}

struct Entry {
    sent: u64,
    deadline: Instant,
    packet: Packet,
}
struct Cache {
    started: u64,
    high_water: u64,
    entries: Vec<Entry>,
}

fn millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
impl Cache {
    fn purge(&mut self, now: u64) {
        self.high_water = self.high_water.max(now);
        let instant = Instant::now();
        self.entries
            .retain(|e| e.sent + TTL > self.high_water && e.deadline > instant);
    }

    fn publish(
        &mut self,
        packet: Packet,
        sent: u64,
        active: &HashSet<String>,
        now: u64,
    ) -> Result<Vec<Packet>, Error> {
        self.purge(now);
        if now < self.high_water || sent <= self.started || sent > now || now >= sent + TTL {
            return Err(Error::Invalid);
        }
        let mut messages = Vec::new();
        let mut replace = None;
        for (i, entry) in self.entries.iter().enumerate() {
            let peer = &entry.packet;
            if !peer.same_document(&packet) {
                continue;
            }
            if peer.device == packet.device {
                if entry.sent >= sent {
                    return Err(Error::Invalid);
                }
                replace = Some(i);
            } else if peer.generation == packet.generation
                && peer.epoch == packet.epoch
                && active.contains(&peer.device)
                && peer.cipher != "leave"
            {
                messages.push(peer.clone());
            }
        }
        // A signed departure is a replay barrier until its own expiry.
        let entry = Entry {
            sent,
            deadline: Instant::now() + Duration::from_millis(sent + TTL - now),
            packet,
        };
        if let Some(i) = replace {
            self.entries[i] = entry
        } else if self.entries.len() < LIMIT {
            self.entries.push(entry)
        } else {
            return Err(Error::Quota);
        }
        Ok(messages)
    }
}

#[derive(Clone)]
pub struct Presence(Arc<Mutex<Cache>>);
impl Default for Presence {
    fn default() -> Self {
        Self::new()
    }
}
impl Presence {
    pub fn new() -> Self {
        let started = millis();
        let shared = Arc::new(Mutex::new(Cache {
            started,
            high_water: started,
            entries: Vec::new(),
        }));
        let weak = Arc::downgrade(&shared);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(100)).await;
                let Some(cache) = weak.upgrade() else { break };
                cache.lock().await.purge(millis());
            }
        });
        Self(shared)
    }
    // Same lock order as exchange: space first, then ephemeral cache. A
    // publication cannot land after the purge, even across the commit boundary.
    pub async fn revoke(
        &self,
        client: &mut Client,
        digest: &[u8],
        s: &Scope,
        target: &str,
    ) -> Result<(), Error> {
        let tx = client.transaction().await?;
        super::revoke_session(&tx, digest, s, target).await?;
        self.commit_membership(tx, &s.org, &s.space).await
    }
    pub async fn commit_membership(
        &self,
        tx: tokio_postgres::Transaction<'_>,
        org: &str,
        space: &str,
    ) -> Result<(), Error> {
        let mut cache = self.0.lock().await;
        tx.commit().await?;
        cache
            .entries
            .retain(|entry| entry.packet.org != org || entry.packet.space != space);
        Ok(())
    }
    pub async fn exchange(
        &self,
        client: &mut Client,
        digest: &[u8],
        s: &Scope,
        packet: Packet,
    ) -> Result<Vec<Packet>, Error> {
        let tx = client.transaction().await?;
        let (key, active) = presence_access(&tx, digest, s).await?;
        let sent = packet.verify(s, &key)?;
        // Serialize across the commit boundary: no packet escapes on a failed
        // commit, and a later transaction cannot publish ahead of this one.
        let mut cache = self.0.lock().await;
        check_time(&tx, Some(digest)).await?;
        tx.commit().await?;
        cache.publish(packet, sent, &active, millis())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn packet(device: usize) -> Packet {
        Packet {
            org: "o".into(),
            space: "s".into(),
            doc: "d".into(),
            device: device.to_string(),
            generation: 1,
            epoch: 1,
            operation: "1000000000001".into(),
            channel: "presence".into(),
            v: 1,
            cipher: "opaque".into(),
            signature: String::new(),
        }
    }
    fn cache() -> Cache {
        Cache {
            started: 100,
            high_water: 100,
            entries: vec![],
        }
    }
    #[test]
    fn replay_and_time_boundaries() {
        let mut c = cache();
        let active = HashSet::from(["0".to_owned()]);
        for sent in [100, 102] {
            assert!(matches!(
                c.publish(packet(0), sent, &active, 101),
                Err(Error::Invalid)
            ))
        }
        c.publish(packet(0), 101, &active, 101).unwrap();
        assert_eq!(c.publish(packet(1), 102, &active, 6100).unwrap().len(), 1);
        assert!(
            c.publish(packet(2), 6101, &active, 6101)
                .unwrap()
                .is_empty()
        );
        assert!(matches!(
            c.publish(packet(0), 101, &active, 6101),
            Err(Error::Invalid)
        ));
        assert!(matches!(
            c.publish(packet(0), 6100, &active, 6100),
            Err(Error::Invalid)
        ));
    }
    #[test]
    fn leave_reserves_a_slot_until_expiry() {
        let mut c = cache();
        let active = HashSet::from(["0".to_owned()]);
        for i in 0..LIMIT {
            c.publish(packet(i), 101, &active, 101).unwrap();
        }
        assert!(matches!(
            c.publish(packet(LIMIT), 102, &active, 102),
            Err(Error::Quota)
        ));
        let mut leave = packet(0);
        leave.cipher = "leave".into();
        c.publish(leave, 103, &active, 103).unwrap();
        assert!(matches!(
            c.publish(packet(0), 102, &active, 104),
            Err(Error::Invalid)
        ));
        assert!(c.publish(packet(1), 104, &active, 104).unwrap().is_empty());
        c.purge(6103);
        assert_eq!(c.entries.len(), 1);
        c.publish(packet(LIMIT), 6104, &active, 6104).unwrap();
    }
}
