import {generateKeyPairSync, randomBytes, createPublicKey} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {signMessage, verifyMessage} from '../../../portable/team/web-signatures.mjs'

const [, , mode, org, space, doc, device, epoch, generation, operation, channel, v] = process.argv
const fields = {org, space, doc, device, epoch:Number(epoch), generation:Number(generation), operation, channel, v:Number(v)}
if (mode === 'sign') {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519')
  const raw = Buffer.from(publicKey.export({format:'jwk'}).x, 'base64url')
  const payload = randomBytes(675000)
  const signature = await signMessage({...fields, cipher:payload.toString('base64')}, privateKey.export({type:'pkcs8',format:'pem'}))
  process.stdout.write(Buffer.concat([raw, Buffer.from(signature,'base64'), payload]))
} else {
  assert.equal(mode, 'verify')
  const data = readFileSync(0)
  assert.equal(data.length, 675096)
  const key = createPublicKey({format:'jwk', key:{kty:'OKP',crv:'Ed25519',x:data.subarray(0,32).toString('base64url')}})
    .export({type:'spki',format:'pem'})
  const body = {...fields, signature:data.subarray(32,96).toString('base64'), cipher:data.subarray(96).toString('base64')}
  assert(await verifyMessage(body,key))
  assert(!await verifyMessage({...body,channel:'comment'},key))
}
