mod wire;
use guuu_collaboration::*;
use std::{env, fs, os::unix::fs::PermissionsExt, path::Path};
use tokio_postgres::{Client, Config, NoTls};

async fn connect() -> Client {
    let host = env::var("PGHOST").expect("use the isolated PostgreSQL test runner");
    let path = Path::new(&host);
    assert!(host.starts_with("/tmp/guuu-pg-") && path.parent() == Some(Path::new("/tmp")));
    assert_eq!(path.canonicalize().unwrap(), path);
    assert_eq!(
        fs::metadata(path).unwrap().permissions().mode() & 0o777,
        0o700
    );
    let (db, conn) = Config::new()
        .host_path(path)
        .user("guuu")
        .dbname("guuu")
        .port(5432)
        .connect(NoTls)
        .await
        .unwrap();
    tokio::spawn(async move { conn.await.unwrap() });
    let row=db.query_one("SELECT current_setting('data_directory'),current_setting('listen_addresses'),inet_server_addr() IS NULL",&[]).await.unwrap();
    assert_eq!(row.get::<_, String>(0), format!("{host}/data"));
    assert_eq!(row.get::<_, String>(1), "");
    assert!(row.get::<_, bool>(2));
    db
}

fn actor(org: &str, device: &str, epoch: i64) -> Scope {
    Scope {
        org: org.into(),
        space: "shared".into(),
        doc: "note".into(),
        subject: format!("user_{device}"),
        device: device.into(),
        generation: 1,
        epoch,
    }
}
fn packet(id: u8) -> Operation {
    Operation {
        op: format!("{id:064x}"),
        channel: "text".into(),
        version: 1,
        payload: vec![id; 32],
        signature: vec![id; 64],
    }
}

#[tokio::test]
async fn journal() {
    let mut db = connect().await;
    db.batch_execute("
      INSERT INTO organizations VALUES ('north'),('south');
      INSERT INTO spaces(org,space) SELECT org,'shared' FROM organizations;
      INSERT INTO documents(org,space,doc) SELECT org,space,'note' FROM spaces;
      INSERT INTO devices SELECT org,d,'user_'||d,decode(repeat(k,32),'hex') FROM organizations
        CROSS JOIN (VALUES ('a','01'),('b','02'),('c','03'),('d','04'),('e','05')) AS people(d,k);
      INSERT INTO members(org,space,device,role) SELECT org,'shared',device,
        CASE device WHEN 'a' THEN 'admin' WHEN 'd' THEN 'commenter' WHEN 'e' THEN 'reader' ELSE 'editor' END FROM devices;
    ").await.unwrap();
    let [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map(|name| actor("north", name, 1));
    let south = actor("south", "a", 1);
    let first = packet(1);
    let mut db_b = connect().await;
    let mut db_c = connect().await;

    // Three devices with the same operation id must each receive a sequence.
    let (x, y, z) = tokio::join!(
        append(&mut db, &a, &first, None),
        append(&mut db_b, &b, &first, None),
        append(&mut db_c, &c, &first, None)
    );
    let a_seq = x.unwrap();
    let mut seq = [a_seq, y.unwrap(), z.unwrap()];
    seq.sort();
    assert_eq!(seq, [1, 2, 3]);
    drop(db);
    let mut db = connect().await;
    // Reconnect after discarding the original connection. CAS is now stale.
    assert_eq!(append(&mut db, &a, &first, Some(0)).await.unwrap(), a_seq);
    for divergent in [
        Operation {
            payload: vec![9; 32],
            ..packet(1)
        },
        Operation {
            signature: vec![8; 64],
            ..packet(1)
        },
    ] {
        assert!(matches!(
            append(&mut db, &a, &divergent, None).await,
            Err(Error::Divergent)
        ));
    }
    assert!(
        pull(&mut db, &south, "text", 0, 1)
            .await
            .unwrap()
            .is_empty()
    );
    let other = Operation {
        payload: vec![5; 32],
        ..packet(1)
    };
    assert_eq!(append(&mut db, &south, &other, Some(0)).await.unwrap(), 1);
    let mut rows = pull(&mut db, &e, "text", 0, 2).await.unwrap();
    assert_eq!(rows.len(), 2);
    rows.extend(pull(&mut db, &e, "text", 2, 2).await.unwrap());
    assert_eq!(rows.len(), 3);
    for (i, row) in rows.iter().enumerate() {
        assert_eq!(row.seq, i as i64 + 1);
        assert_eq!(row.operation.payload, first.payload);
        assert_eq!(row.operation.signature, first.signature);
        assert_eq!(row.epoch, 1);
        assert_eq!(
            row.public_key,
            vec![
                match row.device.as_str() {
                    "a" => 1,
                    "b" => 2,
                    "c" => 3,
                    _ => panic!(),
                };
                32
            ]
        );
    }
    for (after, limit) in [(-1, 1), (0, 0), (0, 129), (4, 1)] {
        assert!(matches!(
            pull(&mut db, &a, "text", after, limit).await,
            Err(Error::Invalid | Error::Conflict)
        ));
    }
    for bad in [
        Operation {
            op: "A".repeat(64),
            ..packet(2)
        },
        Operation {
            op: "a".repeat(63),
            ..packet(2)
        },
        Operation {
            payload: vec![0; 675001],
            ..packet(2)
        },
        Operation {
            payload: vec![0; 28],
            ..packet(2)
        },
        Operation {
            signature: vec![0; 63],
            ..packet(2)
        },
        Operation {
            channel: "presence".into(),
            ..packet(2)
        },
        Operation {
            version: 0,
            ..packet(2)
        },
    ] {
        assert!(matches!(
            append(&mut db, &a, &bad, None).await,
            Err(Error::Invalid)
        ));
    }
    let wrong = Scope {
        subject: "user_a".into(),
        ..actor("north", "b", 1)
    };
    assert!(matches!(
        pull(&mut db, &wrong, "text", 0, 1).await,
        Err(Error::Forbidden)
    ));
    for who in [&wrong, &e, &d] {
        assert!(matches!(
            append(&mut db, who, &first, None).await,
            Err(Error::Forbidden)
        ));
    }
    let stale = Scope {
        generation: 2,
        ..actor("north", "a", 1)
    };
    assert!(matches!(
        append(&mut db, &stale, &first, None).await,
        Err(Error::Stale)
    ));
    assert!(matches!(
        pull(&mut db, &stale, "text", 0, 1).await,
        Err(Error::Stale)
    ));
    let comment = Operation {
        channel: "comment".into(),
        ..packet(2)
    };
    assert!(matches!(
        append(&mut db, &e, &comment, None).await,
        Err(Error::Forbidden)
    ));
    let shared_id = Operation {
        channel: "comment".into(),
        ..packet(1)
    };
    assert_eq!(append(&mut db, &a, &shared_id, Some(0)).await.unwrap(), 1);
    assert_eq!(append(&mut db, &d, &comment, Some(1)).await.unwrap(), 2);
    assert_eq!(append(&mut db, &d, &comment, Some(1)).await.unwrap(), 2);
    let minimum = Operation {
        payload: vec![4; 29],
        ..packet(2)
    };
    assert_eq!(append(&mut db, &a, &minimum, Some(3)).await.unwrap(), 4);
    let cas = packet(3);
    let (left, right) = tokio::join!(
        append(&mut db, &a, &cas, Some(4)),
        append(&mut db_b, &b, &cas, Some(4))
    );
    assert!(matches!(
        (left, right),
        (Ok(5), Err(Error::Conflict)) | (Err(Error::Conflict), Ok(5))
    ));
    assert!(matches!(
        revoke(&mut db_b, &b, "c").await,
        Err(Error::Forbidden)
    ));
    let late = packet(4);
    let (write, epoch) = tokio::join!(
        append(&mut db_c, &c, &late, Some(5)),
        revoke(&mut db, &a, "c")
    );
    assert_eq!(epoch.unwrap(), 2);
    let head = match write {
        Ok(6) => 6,
        Err(Error::Forbidden | Error::Stale) => 5,
        other => panic!("{other:?}"),
    };
    assert!(matches!(
        pull(&mut db, &a, "text", 0, 1).await,
        Err(Error::Stale)
    ));
    assert!(matches!(
        append(&mut db, &a, &first, None).await,
        Err(Error::Stale)
    ));
    let admin = actor("north", "a", 2);
    for id in 1..=4u8 {
        let marker = Operation {
            payload: vec![id; 675000],
            ..packet(id)
        };
        let expected = head + i64::from(id) - 1;
        assert_eq!(
            append(&mut db, &admin, &marker, Some(expected))
                .await
                .unwrap(),
            expected + 1
        );
    }
    let page = pull(&mut db, &admin, "text", head, 128).await.unwrap();
    assert_eq!(page.len(), 3);
    let rest = pull(&mut db, &admin, "text", page[2].seq, 128)
        .await
        .unwrap();
    assert_eq!(rest.len(), 1);
    assert_eq!(rest[0].seq, head + 4);
    verify(&mut db).await;
    wire::publish(&mut db).await;
    structured_limits(&mut db).await;
    pending_rotation(&mut db).await;
    tokio::time::timeout(
        std::time::Duration::from_secs(10),
        expired_while_waiting(&mut db),
    )
    .await
    .expect("session expiry test timed out");
}
async fn verify(db: &mut Client) {
    let revoked = actor("north", "c", 2);
    assert!(matches!(
        pull(db, &revoked, "text", 0, 1).await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        append(db, &revoked, &packet(1), None).await,
        Err(Error::Forbidden)
    ));
    let reader = actor("north", "b", 2);
    let comments = pull(db, &reader, "comment", 0, 128).await.unwrap();
    assert_eq!(comments.len(), 2);
    assert_eq!(comments[0].seq, 1);
    assert_eq!(comments[1].seq, 2);
    assert_eq!(comments[1].device, "d");
    assert_eq!(comments[1].operation.channel, "comment");
    let mut rows = pull(db, &reader, "text", 0, 128).await.unwrap();
    let cursor = rows.last().unwrap().seq;
    rows.extend(pull(db, &reader, "text", cursor, 128).await.unwrap());
    assert!((9..=10).contains(&rows.len()));
    for (i, row) in rows.iter().enumerate() {
        assert_eq!(row.seq, i as i64 + 1);
        assert_eq!(row.operation.channel, "text");
        assert_eq!(row.epoch, if i >= rows.len() - 4 { 2 } else { 1 });
    }
    let last = rows.last().unwrap();
    assert_eq!(last.operation.payload, vec![4; 675000]);
    assert_eq!(
        append(db, &actor("north", "a", 2), &last.operation, Some(0))
            .await
            .unwrap(),
        last.seq
    );
    let south = pull(db, &actor("south", "c", 1), "text", 0, 128)
        .await
        .unwrap();
    assert_eq!(south.len(), 1);
    assert_eq!(south[0].operation.payload, vec![5; 32]);
}
#[tokio::test]
#[ignore = "run after restarting the same temporary cluster"]
async fn restart() {
    assert!(matches!(
        pull(&mut connect().await, &actor("fence", "a", 2), "text", 0, 1).await,
        Err(Error::Forbidden)
    ));
    verify(&mut connect().await).await;
    wire::verify(&mut connect().await).await;
}

async fn expired_while_waiting(db: &mut Client) {
    let mut reader = connect().await;
    let pid: i32 = reader
        .query_one("SELECT pg_backend_pid()", &[])
        .await
        .unwrap()
        .get(0);
    let mut scope = actor("wire", "a", 1);
    scope.subject.clear();
    let digest = vec![42u8; 32];
    db.execute(
        "INSERT INTO sessions(digest, org, space, doc, device, subject, expires_at)
         VALUES ($1, 'wire', 'shared', 'note', 'a', 'user_a', clock_timestamp() + interval '1 second')",
        &[&digest],
    ).await.unwrap();
    let lock = db.transaction().await.unwrap();
    lock.query_one(
        "SELECT epoch FROM spaces WHERE org='wire' AND space='shared' FOR UPDATE",
        &[],
    )
    .await
    .unwrap();
    let wait_for_expiry = async {
        // Observe contention before waiting for the actual database deadline.
        loop {
            let blocked: bool = lock
                .query_one(
                    "SELECT pg_backend_pid() = ANY(pg_blocking_pids($1))",
                    &[&pid],
                )
                .await
                .unwrap()
                .get(0);
            if blocked {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
        loop {
            let expired: bool = lock
                .query_one(
                    "SELECT expires_at <= clock_timestamp() FROM sessions WHERE digest = $1",
                    &[&digest],
                )
                .await
                .unwrap()
                .get(0);
            if expired {
                break;
            }
            lock.execute(
                "SELECT pg_sleep(greatest(0, extract(epoch FROM expires_at - clock_timestamp())::float8))
                 FROM sessions WHERE digest = $1", &[&digest],
            ).await.unwrap();
        }
        lock.commit().await.unwrap();
    };
    let (result, ()) = tokio::join!(
        pull_session(&mut reader, &digest, &scope, "text", 0, 1),
        wait_for_expiry
    );
    assert!(matches!(result, Err(Error::Unauthenticated)));
}

async fn structured_limits(db: &mut Client) {
    let mut scope = actor("south", "a", 1);
    db.batch_execute(
        "INSERT INTO documents(org,space,doc) VALUES
          ('south','shared','comments'), ('south','shared','pdf'), ('south','shared','project'), ('south','shared','reserve')",
    )
    .await
    .unwrap();
    scope.doc = "comments".into();
    let comment = Operation {
        channel: "comment".into(),
        ..packet(1)
    };
    assert_eq!(append(db, &scope, &comment, None).await.unwrap(), 1);
    let change = |version: i32, head: i64| Operation {
        version,
        op: format!("{head:08x}{version:056x}"),
        ..packet(2)
    };
    assert!(matches!(
        initialize(db, &scope, &change(3, 0)).await,
        Err(Error::Conflict)
    ));

    for (doc, initial, edit, before) in [
        ("pdf", 5, 6, 99_i64),
        ("project", 7, 8, 4094_i64),
        ("reserve", 7, 8, 4095_i64),
    ] {
        scope.doc = doc.into();
        let seed = change(initial, 0);
        assert_eq!(initialize(db, &scope, &seed).await.unwrap(), 1);
        // Build complete, gap-free fixtures near the limits in one SQL statement.
        db.execute(
            "INSERT INTO messages(org,space,doc,generation,channel,seq,epoch,device,op,version,payload,signature,public_key)
             SELECT org,space,doc,generation,channel,n,epoch,device,
                    lpad(to_hex(n-1),8,'0') || repeat('0',56),$2,payload,signature,public_key
             FROM messages CROSS JOIN generate_series(2::bigint,$3) AS n
             WHERE org='south' AND space='shared' AND doc=$1 AND seq=1",
            &[&doc,&edit,&before],
        ).await.unwrap();
        db.execute(
            "UPDATE documents SET head=$2 WHERE org='south' AND space='shared' AND doc=$1",
            &[&doc, &before],
        )
        .await
        .unwrap();
        if doc == "reserve" {
            assert!(matches!(
                append(db, &scope, &change(10, before), None).await,
                Err(Error::Quota)
            ));
            assert_eq!(
                append(db, &scope, &change(edit, before), None)
                    .await
                    .unwrap(),
                4096
            );
            continue;
        }
        let op = change(if initial == 7 { 10 } else { edit }, before);
        assert_eq!(append(db, &scope, &op, None).await.unwrap(), before + 1);
        assert_eq!(initialize(db, &scope, &seed).await.unwrap(), 1);
        let next = change(if initial == 7 { 11 } else { edit }, before + 1);
        assert_eq!(append(db, &scope, &next, None).await.unwrap(), before + 2);
        assert_eq!(append(db, &scope, &op, None).await.unwrap(), before + 1);
        assert!(matches!(
            append(db, &scope, &change(edit, before + 2), None).await,
            Err(Error::Quota)
        ));
        assert!(matches!(
            append(db, &scope, &change(edit, before - 1), None).await,
            Err(Error::Conflict)
        ));
        assert_eq!(pull(db, &scope, "text", before, 3).await.unwrap().len(), 2);
    }
}

// Leave the space frozen for the actual PostgreSQL restart below.
async fn pending_rotation(db: &mut Client) {
    db.batch_execute("
        INSERT INTO organizations VALUES ('fence');
        INSERT INTO spaces(org,space) VALUES ('fence','shared');
        INSERT INTO documents(org,space,doc) VALUES ('fence','shared','note');
        INSERT INTO devices SELECT 'fence',device,subject,public_key FROM devices WHERE org='south';
        INSERT INTO members(org,space,device,role) SELECT 'fence','shared',device,role FROM members WHERE org='south';
        INSERT INTO oidc_identities SELECT 'fixture',device,org,subject FROM devices WHERE org='fence';
        INSERT INTO sessions(digest,org,space,doc,device,subject,expires_at,oidc_issuer,oidc_sub)
        SELECT decode(repeat(CASE device WHEN 'a' THEN '61' ELSE '62' END,32),'hex'),org,'shared','note',device,subject,
        clock_timestamp()+interval '1 minute','fixture',device FROM devices WHERE org='fence' AND device IN ('a','b')
    ").await.unwrap();
    let mut scope = actor("fence", "a", 1);
    scope.device.clear();
    scope.subject.clear();
    let cache = presence::Presence::new();
    for (device, target) in [(b'b', "a"), (b'a', "a")] {
        assert!(matches!(
            cache.revoke(db, &[device; 32], &scope, target).await,
            Err(Error::Forbidden)
        ));
    }
    let other = connect().await;
    let first = db.transaction().await.unwrap();
    // Capture a login attempt that predates this withdrawal.
    let before: String = first
        .query_one("SELECT pg_current_snapshot()::text", &[])
        .await
        .unwrap()
        .get(0);
    first.commit().await.unwrap();
    cache.revoke(db, &[b'a'; 32], &scope, "b").await.unwrap();
    assert!(
        db.query_opt("SELECT 1 FROM sessions WHERE org='fence' LIMIT 1", &[])
            .await
            .unwrap()
            .is_none()
    );
    assert!(matches!(
        append(db, &actor("fence", "a", 2), &packet(1), None).await,
        Err(Error::Forbidden)
    ));
    let rotation = db.transaction().await.unwrap();
    rotation
        .execute(
            "UPDATE spaces SET rotation_pending=false WHERE org='fence' AND rotation_pending",
            &[],
        )
        .await
        .unwrap();
    let during: String = other
        .query_one("SELECT pg_current_snapshot()::text", &[])
        .await
        .unwrap()
        .get(0);
    for snapshot in [before, during] {
        assert!(!rotation.query_one("SELECT pg_visible_in_snapshot(rotation_xid,$1::text::pg_snapshot) FROM spaces WHERE org='fence'", &[&snapshot]).await.unwrap().get::<_,bool>(0));
    }
    rotation.rollback().await.unwrap();
}
