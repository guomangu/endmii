import test from 'node:test'
import assert from 'node:assert/strict'
import {createReminders} from '../../portable/team/reminders.mjs'

const utc=iso=>Date.parse(iso+'Z')
const base={uid:'atelier',title:'Atelier',allDay:false,zone:'UTC',participants:['alice'],
  start:'2026-03-28T10:00:00',end:'2026-03-28T11:00:00'}
const start=utc(base.start)
const calendar=(events,revision=1)=>({events,revision})

test('Activation, veille, expiration à 24 h et filtrage par appareil',()=>{
  const agenda=calendar([base,{...base,uid:'sans',participants:[]},{...base,uid:'autre',participants:['bob']}])
  const r=createReminders('alice')
  assert.deepEqual(r.refresh(agenda,start),[])
  r.enable(start)
  assert.equal(r.refresh(agenda,start+86399999).length,1)
  assert.deepEqual(r.refresh(agenda,start+86400000),[])
  r.disable()
  r.enable(start+1)
  assert.deepEqual(r.refresh(agenda,start+2),[])
  r.disable()
  r.enable(start-1)
  assert.deepEqual(r.refresh(agenda,start-1),[])
  const [alert]=r.refresh(agenda,start)
  assert.deepEqual(alert,{key:alert.key,start:base.start,title:base.title,zone:'UTC',allDay:false})
  alert.title='Modifié'
  assert.equal(r.refresh(agenda,start)[0].title,base.title)
  r.dismiss(alert.key)
  assert.deepEqual(r.refresh(calendar([{...base,title:'Renommé'}],2),start+1),[])
  r.disable()
  assert.deepEqual(r.refresh(agenda,start),[])
})

test('Report, exclusion, retrait et déplacement sur une occurrence voisine',()=>{
  const r=createReminders('alice')
  r.enable(start-1)
  const series={...base,rule:{freq:'DAILY',count:3,interval:1}}
  const tomorrow={...base,title:'Report',recurrenceId:base.start,
    start:'2026-03-29T10:00:00',end:'2026-03-29T11:00:00'}
  const [alert]=r.refresh(calendar([series]),start)
  r.dismiss(alert.key)
  const agenda=calendar([series,tomorrow],2)
  assert.deepEqual(r.refresh(agenda,start),[])
  const alerts=r.refresh(agenda,utc(tomorrow.start))
  assert.deepEqual(alerts.map(x=>x.title).sort(),['Atelier','Report'])
  assert.notEqual(alerts[0].key,alert.key)
  assert.deepEqual(r.refresh(calendar([{...series,participants:[]}],3),utc(tomorrow.start)),[])
  assert.deepEqual(r.refresh(calendar([{...series,exdates:[tomorrow.start]}],4),utc(tomorrow.start)),[])
})

test('Paris : journée entière à 09 h, heure locale flottante manquante et doublée, heure zonée',()=>{
  for(const [date,zone,local,expected] of [
    ['2026-03-29','floating',null,'07:00:00'],
    ['2026-10-25','floating',null,'08:00:00'],
    ['2026-03-29','floating','02:30:00','01:30:00'],
    ['2026-10-25','floating','02:30:00','00:30:00'],
    ['2026-03-29','Europe/Paris','09:00:00','07:00:00']
  ]){
    const item={...base,zone,allDay:!local,start:local?date+'T'+local:date,
      end:local?date+'T12:00:00':date.slice(0,8)+(Number(date.slice(8))+1)}
    const due=utc(date+'T'+expected),r=createReminders('alice')
    const agenda=calendar([item])
    r.enable(due-1)
    assert.deepEqual(r.refresh(agenda,due-1),[])
    const alerts=r.refresh(agenda,due)
    assert.equal(alerts.length,1)
    r.dismiss(alerts[0].key)
    assert.deepEqual(r.refresh(agenda,due+3600000),[])
  }
})

test('Deux occurrences simultanées de même titre restent acquittables séparément',()=>{
  const reminders=createReminders('alice')
  reminders.enable(start)
  const series={...base,rule:{freq:'DAILY',count:2,interval:1}}
  const moved={...base,recurrenceId:base.start,start:'2026-03-29T10:00:00',end:'2026-03-29T11:00:00'}
  const due=utc(moved.start)
  const alerts=reminders.refresh(calendar([series,moved]),due)
  assert.equal(alerts.length,2)
  assert.notEqual(alerts[0].key,alerts[1].key)
  reminders.dismiss(alerts[0].key)
  const reordered=calendar([moved,series],2)
  assert.deepEqual(reminders.refresh(reordered,due+1),[alerts[1]])
  reminders.dismiss(alerts[1].key)
  assert.deepEqual(reminders.refresh(reordered,due+2),[])
})
