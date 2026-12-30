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
        Operation {
            channel: "comment".into(),
            ..packet(1)
        },
    ] {
        assert!(matches!(
            append(&mut db, &a, &divergent, None).await,
            Err(Error::Divergent)
        ));
    }
    assert!(pull(&mut db, &south, 0, 1).await.unwrap().is_empty());
    let other = Operation {
        payload: vec![5; 32],
        ..packet(1)
    };
    assert_eq!(append(&mut db, &south, &other, Some(0)).await.unwrap(), 1);
    let mut rows = pull(&mut db, &e, 0, 2).await.unwrap();
    assert_eq!(rows.len(), 2);
    rows.extend(pull(&mut db, &e, 2, 2).await.unwrap());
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
            pull(&mut db, &a, after, limit).await,
            Err(Error::Invalid | Error::Conflict)
        ));
    }
    for bad in [
        Operation {
            payload: vec![0; 262145],
            ..packet(2)
        },
        Operation {
            payload: vec![],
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
        pull(&mut db, &wrong, 0, 1).await,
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
        pull(&mut db, &stale, 0, 1).await,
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
    assert_eq!(append(&mut db, &d, &comment, Some(3)).await.unwrap(), 4);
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
    assert!(matches!(pull(&mut db, &a, 0, 1).await, Err(Error::Stale)));
    assert!(matches!(
        append(&mut db, &a, &first, None).await,
        Err(Error::Stale)
    ));
    let admin = actor("north", "a", 2);
    let marker = Operation {
        payload: vec![6; 262144],
        ..packet(5)
    };
    assert_eq!(
        append(&mut db, &admin, &marker, Some(head)).await.unwrap(),
        head + 1
    );
    verify(&mut db).await;
}
async fn verify(db: &mut Client) {
    let revoked = actor("north", "c", 2);
    assert!(matches!(
        pull(db, &revoked, 0, 1).await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        append(db, &revoked, &packet(1), None).await,
        Err(Error::Forbidden)
    ));
    let rows = pull(db, &actor("north", "b", 2), 0, 128).await.unwrap();
    assert!((6..=7).contains(&rows.len()));
    for (i, row) in rows.iter().enumerate() {
        assert_eq!(row.seq, i as i64 + 1);
        assert_eq!(row.epoch, if i + 1 == rows.len() { 2 } else { 1 });
    }
    assert_eq!(rows[3].operation.channel, "comment");
    let last = rows.last().unwrap();
    assert_eq!(last.operation.payload, vec![6; 262144]);
    assert_eq!(
        append(db, &actor("north", "a", 2), &last.operation, Some(0))
            .await
            .unwrap(),
        last.seq
    );
    let south = pull(db, &actor("south", "c", 1), 0, 128).await.unwrap();
    assert_eq!(south.len(), 1);
    assert_eq!(south[0].operation.payload, vec![5; 32]);
}
#[tokio::test]
#[ignore = "run after restarting the same temporary cluster"]
async fn restart() {
    verify(&mut connect().await).await;
}
