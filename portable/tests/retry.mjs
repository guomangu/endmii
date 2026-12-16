import {test} from 'node:test'
import assert from 'node:assert/strict'
import {retryDelay} from '../s3.js'

test('S3 limite les reprises et respecte Retry-After',()=>{
  for (const status of [0,408,429,500,502,503,504]) {
    for(let i=0;i<3;i++) assert.ok(retryDelay(status,i)<500*2**i)
    assert.equal(retryDelay(status,3),null)
    assert.equal(retryDelay(status,1,'4'),4000)
    assert.equal(retryDelay(status,0,'30'),null)
  }
  for(const status of [undefined,400,401,403,404,409,412,507]) assert.equal(retryDelay(status,0),null)
})
