// Offline model for permission audits only. A generated policy is not proof
// of deployed isolation. The historical inbox also allowed reading deposits.
export function denyDelegation(ErrorType){
  throw Object.assign(new ErrorType(
    'Invitation désactivée. Les droits du stockage ne sont pas vérifiés. Partagez une sélection temporaire en lecture seule.'
  ),{code:'unverified_scope'})
}

const roles = new Set(['reader','depositor','contributor'])
function requireValid(value) {
  if(!value) throw new Error('Vérifiez le nom du bucket, le rôle et les identifiants des espaces.')
}
function prefix(id) {
  if(typeof id==='string' && /^guuu\/v2\/[a-f0-9]{64}\/$/.test(id)) return id
  requireValid(typeof id==='string' && /^[a-f0-9]{64}$/.test(id))
  return 'guuu-portable-v1/'+id+'/'
}
export function memberPolicy(bucket,role,spaceId,inboxId) {
  requireValid(roles.has(role) && typeof bucket==='string' &&
    /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) &&
    !/\.\.|\.-|-\.|^\d+\.\d+\.\d+\.\d+$/.test(bucket))
  const arn='arn:aws:s3:::'+bucket
  const roots=[]
  if(role!=='depositor') roots.push(prefix(spaceId))
  if(role!=='reader'){
    requireValid(inboxId!==spaceId)
    roots.push(prefix(inboxId))
  }
  const paths=['account.key','journal/*','data/*','thumb/*']
  const grants=[
    {Sid:'ListMemberPrefixes',Effect:'Allow',Action:'s3:ListBucket',Resource:arn,
      Condition:{StringLike:{'s3:prefix':roots.flatMap(root=>[root+'account.key',root+'journal/*'])}}},
    {Sid:'ReadMemberObjects',Effect:'Allow',Action:'s3:GetObject',
      Resource:roots.flatMap(root=>(root.startsWith('guuu/v2/') ? [...paths,'vault.json'] : paths).map(path=>arn+'/'+root+path))}
  ]
  if(role!=='reader'){
    const inbox=prefix(inboxId)
    grants.push({Sid:'CreateInboxObjects',Effect:'Allow',Action:'s3:PutObject',
      Resource:paths.slice(1).map(path=>arn+'/'+inbox+path),
      Condition:{StringEquals:{'s3:if-none-match':'*'}}})
  }
  // Withhold all other actions. The provider must not grant them via another policy.
  return {Version:'2012-10-17',Statement:grants}
}
