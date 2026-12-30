import test from 'node:test'
import assert from 'node:assert/strict'
import {parseCalendar,exportCalendar,expandCalendar} from './calendar.js'

const event = {uid:'a@example.org',title:'Été, hiver; '+ 'é'.repeat(90),allDay:false,
  zone:'Europe/Paris',start:'2026-03-28T09:00:00',end:'2026-03-28T10:00:00',
  rule:{freq:'DAILY',count:3,interval:1}}
const roundTrip = events => parseCalendar(exportCalendar(events))

test('Paris, heure murale stable aux deux changements d’heure',()=>{
  const spring = expandCalendar(roundTrip([event]),'2026-03-01','2026-04-01')
  assert.deepEqual(spring.map(x=>x.startUtc),['2026-03-28T08:00:00Z','2026-03-29T07:00:00Z','2026-03-30T07:00:00Z'])
  assert.equal(spring[0].title,event.title)
  const autumn = expandCalendar(roundTrip([{...event,start:'2026-10-24T09:00:00',end:'2026-10-24T10:00:00'}]),'2026-10-24','2026-10-26')
  assert.deepEqual(autumn.map(x=>x.startUtc),['2026-10-24T07:00:00Z','2026-10-25T08:00:00Z'])
})

test('UID et exception dédupliqués, jour exclu et séance déplacée',()=>{
  const base = {...event,exdates:['2026-03-29T09:00:00']}
  const moved = {...event,rule:null,recurrenceId:event.start,start:'2026-04-01T12:00:00',end:'2026-04-01T13:00:00'}
  const input = exportCalendar([base,moved])
  const events = parseCalendar(input.replace('END:VCALENDAR',input.slice(input.indexOf('BEGIN:VEVENT'))))
  assert.equal(events.length,2)
  assert.deepEqual(expandCalendar(events,'2026-03-01','2026-04-02').map(e=>e.start),
    ['2026-03-30T09:00:00',moved.start])
  assert.throws(()=>roundTrip([base,{...base,title:'Conflit'}]))
})

test('journée entière, fin exclusive, aucun report forcé au 28 février',()=>{
  const days = roundTrip([{uid:'d',title:'Test',allDay:true,start:'2026-01-31',end:'2026-02-01',
    rule:{freq:'MONTHLY',count:2,interval:1}}])
  assert.deepEqual(expandCalendar(days,'2026-02-01','2026-04-01').map(e=>e.start),['2026-03-31'])
})

test('refus des actions, des lignes injectées et des séries non bornées',()=>{
  const source = exportCalendar([event])
  for(const line of ['ATTACH:https://invalid','BEGIN:VALARM','METHOD:REQUEST','RRULE:FREQ=SECONDLY'])
    assert.throws(()=>parseCalendar(source.replace('END:VEVENT',line+'\r\nEND:VEVENT')))
  assert.throws(()=>parseCalendar(source.replace(';COUNT=3','')))
  assert.throws(()=>parseCalendar('x'.repeat(1048577)))
  assert.throws(()=>roundTrip([{...event,title:'X\r\nURL:danger'}]))
  assert.throws(()=>roundTrip([{...event,start:'2026-03-29T02:00:00',end:'2026-03-29T04:00:00'}]))
})
