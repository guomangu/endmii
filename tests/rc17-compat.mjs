import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {open,keyScope,descriptor} from '../portable/engine.js'
import {identityV1,identityV2,legacyId} from '../portable/vault-identity.js'
import {createKeys,unlockInvitationKeys,sha256} from '../portable/crypto.js'
import {createWindowsProfiles} from '../portable/windows-profiles.js'
import {setProfileBridge,prepareProfile,saveProfile,unlockProfile} from '../portable/local-profiles.js'
import {decodeInvitation} from '../portable/invitation.js'
import {encodeInvitation,invitationEnvelope} from '../portable/tests/legacy-invitation.mjs'
import {encodeArchive} from '../portable/archive.js'
import {verifyBackup} from '../portable/backup.js'
import {S3} from '../portable/s3.js'

const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:'demo'}
const password='mot-factice-rc17'
const phrase='invitation-test-rc17'
const source=new URL('./rc17-compat.json',import.meta.url)
const blob=s=>new Blob([Buffer.from(s,'base64')])
const encode=async b=>Buffer.from(await b.arrayBuffer()).toString('base64')

// Génération unique depuis 20e72f0, sans réseau. Aucun écrasement du témoin.
if(process.argv.includes('--generate')){
  const vaults=[]
  for(const {prefix} of [identityV1(await legacyId(config)),identityV2('a'.repeat(64))]){
    const {envelope}=await createKeys(password,keyScope(prefix))
    vaults.push({prefix,key:Buffer.from(envelope).toString('base64'),descriptor:descriptor(prefix)})
  }
  const original=Buffer.from(vaults[0].key,'base64')
  const fingerprint=await sha256(original)
  const windows=createWindowsProfiles()
  setProfileBridge(windows.bridge)
  const profile=windows.exportProfile(await saveProfile(await prepareProfile(config,password,{fingerprint})))
  const envelope=await invitationEnvelope(original,password,keyScope(vaults[0].prefix),phrase)
  const {username,url,region}=config
  const invitation=await encode(await encodeInvitation({role:'reader',url,region,inbox:null,
    space:{username,envelope,fingerprint}},phrase))
  const backup=await encode(await encodeArchive({entries:[],preferences:{theme:'dark',audio:'',subtitle:''},
    playlists:[],history:[]},()=>{},password))
  writeFileSync(source,JSON.stringify({vaults,profile,invitation,backup},null,2)+'\n',{flag:'wx'})
}
if(!process.argv.includes('--generate')) assert.equal(await sha256(readFileSync(source)),'f06a408c2d8a42aa67707a6132773def15dfa69a398c3023075237041e9b7d3d')
const {vaults,profile,invitation,backup}=JSON.parse(readFileSync(source,'utf8'))
test('RC17 • import Windows manuel et déchiffrement',async()=>{
  const windows=createWindowsProfiles()
  windows.importProfile(profile)
  setProfileBridge(windows.bridge)
  const [row]=windows.bridge('readProfiles')
  assert.equal(row.auto,false)
  assert.equal(windows.exportProfile(row),profile)
  assert.equal((await unlockProfile(row.id,password)).fingerprint,await sha256(Buffer.from(vaults[0].key,'base64')))
})
test('RC17 • invitation en lecture',async()=>{
  const {role,space}=await decodeInvitation(blob(invitation),phrase)
  assert.equal(role,'reader')
  assert.equal(space.fingerprint,await sha256(Buffer.from(vaults[0].key,'base64')))
  await unlockInvitationKeys(space.envelope,phrase,keyScope(vaults[0].prefix))
})
test('RC17 • sauvegarde vide',async()=>{
  assert.deepEqual(await verifyBackup(blob(backup),password),{count:0,size:0})
})
for(const {prefix,key,descriptor:json} of vaults) test('RC17 • ouverture '+prefix.slice(0,8),async t=>{
  const objects=new Map([['account.key',Buffer.from(key,'base64')]])
  if(json) objects.set('vault.json',Buffer.from(json))
  t.mock.method(S3.prototype,'list',async path=>[...objects.keys()].filter(k=>k.startsWith(path)))
  t.mock.method(S3.prototype,'get',async path=>objects.get(path)?.slice()??null)
  t.mock.method(S3.prototype,'put',async()=>assert.fail('Écriture inattendue'))
  const session=await open(config,password,{reference:json?prefix:undefined,skipIndex:true})
  assert.equal(session.reference,prefix)
  assert.deepEqual(session.entries,[])
  session.lock()
})
