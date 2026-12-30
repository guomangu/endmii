use super::{actor, packet};
use guuu_collaboration::{Operation, Scope, append, pull};
use std::io::Write;
use std::process::{Command, Stdio};
use tokio_postgres::Client;

fn js(mode: &str, s: &Scope, op: &Operation) -> Command {
    let mut cmd = Command::new("node");
    cmd.args([
        "tests/wire/sign.mjs",
        mode,
        &s.org,
        &s.space,
        &s.doc,
        &s.device,
        &s.epoch.to_string(),
        &s.generation.to_string(),
        &op.op,
        &op.channel,
        &op.version.to_string(),
    ]);
    cmd
}
pub async fn publish(db: &mut Client) {
    let s = actor("wire", "a", 1);
    let mut op = packet(77);
    let out = js("sign", &s, &op).output().unwrap();
    assert!(out.status.success());
    let bytes = out.stdout;
    assert_eq!(bytes.len(), 675096);
    db.batch_execute(
        "INSERT INTO organizations VALUES ('wire');
        INSERT INTO spaces(org,space) VALUES ('wire','shared');
        INSERT INTO documents(org,space,doc) VALUES ('wire','shared','note');",
    )
    .await
    .unwrap();
    db.execute(
        "INSERT INTO devices(org,device,subject,public_key) VALUES ('wire','a','user_a',$1)",
        &[&&bytes[..32]],
    )
    .await
    .unwrap();
    db.batch_execute(
        "INSERT INTO members(org,space,device,role) VALUES ('wire','shared','a','editor')",
    )
    .await
    .unwrap();
    op.signature = bytes[32..96].to_vec();
    op.payload = bytes[96..].to_vec();
    assert_eq!(append(db, &s, &op, Some(0)).await.unwrap(), 1);
}
pub async fn verify(db: &mut Client) {
    let mut s = actor("wire", "a", 1);
    let mut page = pull(db, &s, "text", 0, 1).await.unwrap();
    let row = page.pop().unwrap();
    s.device = row.device;
    s.epoch = row.epoch;
    let mut child = js("verify", &s, &row.operation)
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    for bytes in [
        row.public_key,
        row.operation.signature,
        row.operation.payload,
    ] {
        input.write_all(&bytes).unwrap();
    }
    drop(input);
    assert!(child.wait().unwrap().success());
}
