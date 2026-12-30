// Local synthetic devices only. Signature verification belongs to the client.
// Persist only the canonical signed envelope fields, never the token or key.
import {DatabaseSync} from 'node:sqlite'

function check(value) {
  if (!value) throw Error('Opération locale invalide ou contradictoire')
}
function base64(value, min, max) {
  check(typeof value === 'string' && value.length <= 4*Math.ceil(max/3))
  const bytes = Buffer.from(value,'base64')
  check(bytes.length >= min && bytes.length <= max && bytes.toString('base64') === value)
  return value
}

export function openOutbox(path,{org,space,doc,device,generation=1}) {
  check([org,space,doc,device].every(s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s)))
  check(Number.isSafeInteger(generation) && generation > 0)
  const scope = {org,space,doc,device,generation}
  const owner = JSON.stringify(scope)
  function validate(operation,message) {
    check(typeof operation === 'string' && /^[a-f0-9]{64}$/.test(operation))
    check(Object.entries(scope).every(([k,v]) => message[k] === v))
    const {epoch,channel,cipher,signature} = message
    check(message.operation === operation && message.v === 1)
    check(Number.isSafeInteger(epoch) && epoch > 0 && ['text','comment'].includes(channel))
    base64(cipher,29,675000)
    base64(signature,64,64)
    return Object.freeze({...scope,channel,epoch,operation,v:1,cipher,signature})
  }

  const db = new DatabaseSync(path)
  try {
    db.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS outbox(
        seq INTEGER PRIMARY KEY, owner TEXT NOT NULL, operation TEXT NOT NULL,
        channel TEXT NOT NULL, epoch INTEGER NOT NULL, cipher TEXT NOT NULL, signature TEXT NOT NULL,
        UNIQUE(owner,operation)
      ) STRICT;
    `)
    // Each mutation is a single SQLite transaction. A replay must be identical.
    const insert = db.prepare(`
      INSERT INTO outbox(owner,operation,channel,epoch,cipher,signature) VALUES(?,?,?,?,?,?)
      ON CONFLICT(owner,operation) DO UPDATE SET operation=excluded.operation
      WHERE channel=excluded.channel AND epoch=excluded.epoch AND cipher=excluded.cipher
        AND signature=excluded.signature`)
    const remove = db.prepare('DELETE FROM outbox WHERE owner=? AND operation=?')
    const count = db.prepare('SELECT count(*) AS n FROM outbox WHERE owner=?')
    const rows = db.prepare('SELECT operation,channel,epoch,cipher,signature FROM outbox WHERE owner=? ORDER BY seq')
    const box = {
      set(operation,message) {
        const {channel,epoch,cipher,signature} = validate(operation,message)
        check(insert.run(owner,operation,channel,epoch,cipher,signature).changes === 1)
        return box
      },
      delete(operation) { return remove.run(owner,operation).changes === 1 },
      get size() { return count.get(owner).n },
      *[Symbol.iterator]() {
        // Snapshot before yielding so the sender can delete acknowledged entries.
        for (const row of rows.all(owner))
          yield [row.operation,validate(row.operation,{...scope,...row,v:1})]
      },
      close() { db.close() }
    }
    return box
  } catch (error) {
    db.close()
    throw error
  }
}
