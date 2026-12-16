import {test} from 'node:test'
import assert from 'node:assert/strict'
import {memberPolicy} from '../iam.js'
const drive='a'.repeat(64), inbox='b'.repeat(64)
for(const role of ['reader','depositor','contributor']){
  test('Droits S3 minimaux du rôle '+role,()=>{
    const policy=memberPolicy('bucket-qa',role,drive,inbox)
    const [list,get,put]=policy.Statement
    assert.equal(list.Action,'s3:ListBucket')
    assert.equal(get.Action,'s3:GetObject')
    assert.equal(policy.Statement.length,role==='reader'?2:3)
    const expected=role==='reader'?[drive]:role==='depositor'?[inbox]:[drive,inbox]
    const roots=expected.map(id=>'guuu-portable-v1/'+id+'/')
    assert.deepEqual(list.Condition.StringLike['s3:prefix'],roots.flatMap(p=>[p+'account.key',p+'journal/*']))
    assert.deepEqual(get.Resource,roots.flatMap(p=>['account.key','journal/*','data/*','thumb/*'].map(k=>list.Resource+'/'+p+k)))
    if(role!=='reader'){
      assert.equal(put.Action,'s3:PutObject')
      assert.deepEqual(put.Resource,['journal/*','data/*','thumb/*'].map(k=>list.Resource+'/guuu-portable-v1/'+inbox+'/'+k))
      assert.deepEqual(put.Condition,{StringEquals:{'s3:if-none-match':'*'}})
    }
    assert.ok(!JSON.stringify(policy).includes('Delete'))
  })
}
test('Refuser les espaces confondus et toute extension des ressources par joker',()=>{
  for(const name of ['x','a/b','foo*','foo?','a..b','192.0.2.1','x'.repeat(64),'foo$'+'{aws:username}'])
    assert.throws(()=>memberPolicy(name,'reader',drive))
  assert.throws(()=>memberPolicy('bucket-qa','owner',drive))
  assert.throws(()=>memberPolicy('bucket-qa','contributor',drive,drive))
  assert.throws(()=>memberPolicy('bucket-qa','reader','*'))
  assert.throws(()=>memberPolicy('bucket-qa','depositor',drive))
})
