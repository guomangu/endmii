import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {randomId} from '../../portable/crypto.js'
import {parseCalendar,exportCalendar} from '../../portable/team/calendar.mjs'
import {teamClient} from './client.mjs'
import {openStore} from './store.mjs'

const master={uid:'atelier@example.invalid',title:'Atelier confidentiel',allDay:false,
  zone:'Europe/Paris',start:'2026-03-28T09:00:00',end:'2026-03-28T10:00:00',
  rule:{freq:'DAILY',count:3,interval:1}}
const shifted={...master,rule:null,recurrenceId:'2026-03-29T09:00:00',
  start:'2026-03-29T11:00:00',end:'2026-03-29T12:00:00'}
const day={uid:'jour',title:'Journée',allDay:true,start:'2026-05-02',end:'2026-05-03'}

async function fixture(t){
  const store=openStore(':memory:')
  t.after(()=>store.close())
  const scope={org:'atelier',space:'essai',doc:'projet'}
  const users=['admin','editor','reader','commenter'].map(role=>({
    ...scope,role,device:role,token:randomId(),...generateKeyPairSync('ed25519',{
      publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}})
  }))
  for(const {privateKey,...row} of users) store.seed(row)
  const authors=users.map(u=>[u.device,u.publicKey])
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const attempts=[]
  function client(role,loseAck=false){
    const request=(route,token,body)=>{
      const result=store[route](token,body)
      if(loseAck && route==='append'){
        attempts.push(body)
        throw Error('Accusé perdu')
      }
      return result
    }
    const instance=teamClient({...users.find(u=>u.role===role),authors,keys:[[1,key]],request})
    t.after(()=>instance.close())
    return instance
  }
  const a=client('admin')
  assert.equal(a.calendar,null)
  await a.initializeProject('Essai')
  const revoke=()=>store.revoke(users[0].token,{...scope,epoch:1,generation:1,device:'admin',target:'editor'})
  return {a,client,attempts,revoke}
}

test('Agenda · import ICS, réouverture, exception et séparation des révisions',async t=>{
  const {a,client,attempts}=await fixture(t)
  const b=client('editor',true)
  await b.sync()
  assert.deepEqual(b.calendar,{revision:0,events:[]})
  await a.addTask({title:'Plan'})
  const id=a.project.tasks[0].id
  await a.saveDescription(id,null,'Brouillon de travail')
  const events=parseCalendar(exportCalendar([master,shifted]))
  assert.equal(await b.saveCalendar(0,events),4)
  assert.equal(attempts.length,2)
  assert.deepEqual(attempts[0],attempts[1])
  assert.doesNotMatch(JSON.stringify(attempts),/Atelier confidentiel|atelier@example.invalid/)
  assert.deepEqual(b.project,a.project)
  assert.equal(b.description(id).text,'Brouillon de travail')
  await a.updateTask(id,1,{status:'done'})
  const fresh=client('reader')
  await fresh.sync()
  assert.equal(fresh.after,5)
  assert.deepEqual(fresh.calendar,{revision:1,events})
  assert.equal(fresh.project.revision,3)
  fresh.calendar.events[0].title='Altération'
  assert.deepEqual(fresh.calendar,b.calendar)
  await assert.rejects(a.saveCalendar(1,[master]),/retirerait/)
  await assert.rejects(a.saveCalendar(1,[]),/retirerait/)
  await assert.rejects(a.saveCalendar(1,[master,{...shifted,recurrenceId:'2026-09-01T09:00:00'}]))
  assert.equal(a.after,5)
})

test('Agenda · conflit simultané, reprise explicite, plafond, droits et révocation',async t=>{
  const {a,client,revoke}=await fixture(t)
  const b=client('editor')
  await b.sync()
  const results=await Promise.allSettled([a.saveCalendar(0,[day]),b.saveCalendar(0,[master])])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  const failure=results.find(r=>r.status==='rejected').reason
  assert.equal(failure.status,409)
  assert.equal(failure.code,'CALENDAR_CONFLICT')
  assert.deepEqual(a.calendar,b.calendar)
  await b.saveCalendar(1,[day,master])
  await a.sync()
  assert.equal(a.calendar.revision,2)
  const large=Array.from({length:50},(_,i)=>({...day,uid:'jour'+i,title:'é'.repeat(500)}))
  await assert.rejects(a.saveCalendar(2,[day,master,...large]))
  for(const role of ['reader','commenter']){
    const reader=client(role)
    await reader.sync()
    assert.deepEqual(reader.calendar,a.calendar)
    await assert.rejects(reader.saveCalendar(2,[day,master]),{status:403})
  }
  revoke()
  await assert.rejects(b.saveCalendar(2,[day,master,shifted]),{status:403})
  await assert.rejects(b.sync(),{status:403})
  assert.deepEqual(b.calendar,a.calendar)
  assert.equal(b.after,3)
})
