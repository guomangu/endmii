import {normalize,S3,S3Error} from './s3.js'

const hex = bytes => Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')

function root(id) {
  if (typeof id!=='string' || !/^[a-f0-9]{64}$/.test(id)) throw new S3Error('Identifiant de préfixe invalide.')
  return 'guuu-portable-v1/'+id+'/'
}

// À attacher à une identité neuve sans autre autorisation, jamais au propriétaire.
export function accountPolicy(bucket,id) {
  if (typeof bucket!=='string' || bucket.length<3 || bucket.length>63 ||
      !bucket.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) ||
      /^\d+\.\d+\.\d+\.\d+$/.test(bucket)) throw new S3Error('Nom du bucket invalide.')
  const prefix=root(id)
  const arn='arn:aws:s3:::'+bucket
  const listed=['account.key','journal/*','restore.claim','data/*']
  const resources=[...listed,'probe/*','thumb/*','pair/*','shares/*/manifest'].map(path=>arn+'/'+prefix+path)
  return {Version:'2012-10-17',Statement:[
    {Sid:'ListAccount',Effect:'Allow',Action:'s3:ListBucket',Resource:arn,
      Condition:{StringLike:{'s3:prefix':listed.map(path=>prefix+path)}}},
    {Sid:'ReadAccount',Effect:'Allow',Action:'s3:GetObject',Resource:[...resources]},
    {Sid:'CreateAccountObjects',Effect:'Allow',Action:'s3:PutObject',Resource:resources,
      Condition:{StringEquals:{'s3:if-none-match':'*'}}}
  ]}
}

// Contrôle ponctuel de LIST et du non-écrasement. Il ne prouve ni le refus
// de GET/PUT hors espace ni l'absence de droits hérités ou de suppression.
export async function checkRestricted(config,id,signal) {
  let failure='Vérifiez les coordonnées du compte et les clés S3.'
  try {
    signal?.throwIfAborted()
    const normalized=normalize(config)
    const source=new TextEncoder().encode(normalized.url+'\n'+normalized.username)
    if (hex(await crypto.subtle.digest('SHA-256',source))!==id) throw new Error()
    const store=new S3(normalized,root(id),signal)
    async function empty() {
      failure='Lecture des préfixes du nouveau compte impossible.'
      if ((await store.list('account.key')).length || (await store.list('journal/')).length) {
        failure='Ce compte est déjà utilisé. N’activez pas une nouvelle identité ici.'
        throw new Error()
      }
    }
    await empty()
    failure='Isolation non confirmée. Un refus S3 AccessDenied du préfixe extérieur est requis.'
    await store.checkOutsideList()
    failure='Création du témoin de contrôle impossible.'
    const key='probe/'+hex(crypto.getRandomValues(new Uint8Array(32)))
    const original=crypto.getRandomValues(new Uint8Array(32))
    await store.put(key,original)
    failure='Protection contre le remplacement non confirmée.'
    let conflict=false
    try {
      await store.put(key,original.map(b=>b^255))
    } catch (error) {
      // S3.put attribue ce code uniquement au statut HTTP 412.
      if (error.code!=='exists') throw error
      conflict=true
    }
    if (!conflict) throw new Error()
    const saved=await store.get(key,original.length)
    if (saved?.length!==original.length || !original.every((b,i)=>b===saved[i])) throw new Error()
    await empty()
    signal?.throwIfAborted()
  } catch {
    throw new S3Error(signal?.aborted ? 'Contrôle interrompu.' : failure)
  }
}
