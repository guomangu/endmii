//! Private to the relay. No transaction or caller credentials are cached here.
use super::{Status, UNAVAILABLE};
use std::{
    fs,
    ops::{Deref, DerefMut},
    os::unix::fs::PermissionsExt,
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore},
    time::timeout,
};
use tokio_postgres::{Client, Config, NoTls, types::Type};

const CAPACITY: usize = 16;

pub(super) struct Pool {
    slots: Arc<Semaphore>,
    idle: Mutex<Vec<Client>>,
}

pub(super) struct Lease {
    pool: Arc<Pool>,
    client: Option<Client>,
    // Held until the client has been returned or discarded.
    _slot: OwnedSemaphorePermit,
}

impl Deref for Lease {
    type Target = Client;

    fn deref(&self) -> &Client {
        self.client.as_ref().expect("live lease")
    }
}

impl DerefMut for Lease {
    fn deref_mut(&mut self) -> &mut Client {
        self.client.as_mut().expect("live lease")
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        if let Some(client) = self.client.take()
            && !client.is_closed()
            && let Ok(mut idle) = self.pool.idle.lock()
        {
            idle.push(client);
        }
    }
}

impl Pool {
    pub(super) fn new() -> Arc<Self> {
        Arc::new(Self {
            slots: Arc::new(Semaphore::new(CAPACITY)),
            idle: Mutex::new(Vec::with_capacity(CAPACITY)),
        })
    }

    pub(super) async fn checkout(self: &Arc<Self>, socket: &str) -> Result<Lease, Status> {
        timeout(Duration::from_secs(5), self.acquire(socket))
            .await
            .map_err(|_| UNAVAILABLE)?
    }

    async fn acquire(self: &Arc<Self>, socket: &str) -> Result<Lease, Status> {
        let slot = self
            .slots
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| UNAVAILABLE)?;
        let path = Path::new(socket);
        if !socket.starts_with("/tmp/guuu-pg-")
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
        let cached = {
            let mut idle = self.idle.lock().map_err(|_| UNAVAILABLE)?;
            idle.retain(|db| !db.is_closed());
            idle.pop()
        };
        // Transaction::drop queues ROLLBACK on this same connection. DISCARD
        // runs after it and fails if the connection is still in a transaction.
        // Nothing from the application has been sent by this borrower yet.
        let db = match cached {
            Some(db) if db.batch_execute("DISCARD ALL").await.is_ok() => db,
            _ => {
                let (db, conn) = Config::new()
                    .host_path(path).user("guuu").dbname("guuu").port(5432)
                    .application_name("guuu_relay")
                    .options("-c statement_timeout=4000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=5000")
                    .connect(NoTls).await.map_err(|_| UNAVAILABLE)?;
                tokio::spawn(async move {
                    let _ = conn.await;
                });
                db
            }
        };
        let row = db
            .query_typed_one(
                "SELECT current_setting('data_directory') = $1
                AND current_setting('listen_addresses') = ''
                AND current_setting('unix_socket_directories') = $2
                AND inet_server_addr() IS NULL
                AND current_user = 'guuu' AND current_database() = 'guuu'
                AND current_setting('fsync') = 'on'
                AND current_setting('synchronous_commit') = 'on'
                AND to_regclass('public.sessions') IS NOT NULL",
                &[
                    (&format!("{socket}/data"), Type::TEXT),
                    (&socket, Type::TEXT),
                ],
            )
            .await
            .map_err(|_| UNAVAILABLE)?;
        if !row.try_get::<_, bool>(0).map_err(|_| UNAVAILABLE)? {
            return Err(UNAVAILABLE);
        }
        Ok(Lease {
            pool: self.clone(),
            client: Some(db),
            _slot: slot,
        })
    }
}
