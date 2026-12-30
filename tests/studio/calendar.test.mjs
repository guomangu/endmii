import test from 'node:test'
import assert from 'node:assert/strict'
import {validateCalendar,parseCalendar,exportCalendar,expandCalendar} from './calendar.js'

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

test('Validation complète de la série avant affichage ou publication',()=>{
  for(const day of ['2026-03-28','2026-10-24']){
    for(const [start,end] of [['02:30','04:00'],['01:30','02:30']]){
      const invalid={...event,start:day+'T'+start+':00',end:day+'T'+end+':00'}
      assert.throws(()=>validateCalendar([invalid]))
      assert.throws(()=>exportCalendar([invalid]))
      assert.throws(()=>expandCalendar([invalid],'2025-01-01','2025-01-15'))
    }
  }
})

test('Exceptions orphelines et champs non représentables refusés, normalisation indépendante',()=>{
  const outside='2026-04-04T09:00:00'
  const moved={...event,rule:null,recurrenceId:outside}
  assert.throws(()=>validateCalendar([event,moved]))
  assert.throws(()=>validateCalendar([moved]))
  for(const extra of [{exdates:[outside]},{alarm:true},{rule:{...event.rule,byday:'TU'}},{title:'\ud800'}])
    assert.throws(()=>validateCalendar([{...event,...extra}]))
  const source={...event,rule:{...event.rule},exdates:[event.start]}
  const [copy]=validateCalendar([source])
  source.exdates.length=0
  source.rule.interval=2
  assert.deepEqual(copy.exdates,[event.start])
  assert.equal(copy.rule.interval,1)
  assert.deepEqual(roundTrip([copy]),[copy])
})

test('Les syntaxes ICS ambiguës ne sont pas corrigées silencieusement',()=>{
  const source=exportCalendar([{...event,title:'Agenda'}])
  for(const [before,after] of [
    ['INTERVAL=1','INTERVAL=0'],['COUNT=3','COUNT=000'],
    ['SUMMARY:Agenda','SUMMARY:abc\\q'],['SUMMARY:Agenda','SUMMARY:abc,def'],
    ['SUMMARY:Agenda','SUMMARY:Agenda\r\nSUMMARY:Agenda'],
    ['DTSTART;TZID=Europe/Paris:20260328T090000','DTSTART;VALUE=DATE:20260328T090000'],
    ['20260328T090000','20260328T090000,20260329T090000'],
    ['20260328T090000','20260328T090000Z'],
    ['20260328T090000','20260328T023000'],
    ['END:VEVENT','EXDATE;TZID=Europe/Paris:20260404T090000\r\nEND:VEVENT']
  ]) assert.throws(()=>parseCalendar(source.replace(before,after)),after)
  assert.deepEqual(roundTrip([]),[])
})

test('Participants locaux triés, dédoublonnage des événements et exceptions indépendantes',()=>{
  const base={...event,participants:['bob_2','Alice-1']}
  const copy={...base,participants:[...base.participants].reverse()}
  const moved={...event,rule:null,recurrenceId:event.start,start:'2026-04-01T12:00:00',
    end:'2026-04-01T13:00:00',participants:['camille']}
  const ics=exportCalendar([base,copy,moved])
  assert.match(ics,/X-GUUU-PARTICIPANTS:Alice-1,bob_2\r\n/)
  assert.doesNotMatch(ics,/ATTENDEE|VALARM/)
  assert.deepEqual(base.participants,['bob_2','Alice-1'])
  const events=parseCalendar(ics)
  assert.equal(events.length,2)
  const occurrences=expandCalendar(events,'2026-03-01','2026-04-02')
  assert.deepEqual(occurrences.map(row=>row.participants),[copy.participants,copy.participants,['camille']])
  assert.throws(()=>validateCalendar([base,{...base,participants:['bob_2']}]))
  assert.deepEqual(roundTrip([{...event,participants:[]}]),roundTrip([event]))
  assert(!('participants' in roundTrip([event])[0]))
  const without=expandCalendar(roundTrip([base,{...moved,participants:[]}]),'2026-04-01','2026-04-02')
  assert(!('participants' in without[0]))
})

test('Participants ICS repliés, bornes, rejets de doublons et d’adresses',()=>{
  const ids=Array.from({length:32},(_,i)=>String(i).padStart(128,'x'))
  assert.deepEqual(roundTrip([{...event,participants:ids}])[0].participants,[...ids].sort())
  for(const participants of [null,'alice',['a','a'],[''],['a@b.fr'],['a\nb'],['x'.repeat(129)],[...ids,'extra'],[1]])
    assert.throws(()=>validateCalendar([{...event,participants}]))
  const source=exportCalendar([event])
  const field='X-GUUU-PARTICIPANTS:'
  for(const line of [field,field+'alice,alice',field+'bob,',field+'a\\,b',field+'a@b',
    field+'a\r\n'+field+'b',field+[...ids,'extra'].join(','),'ATTENDEE:mailto:a@example.invalid','BEGIN:VALARM'])
    assert.throws(()=>parseCalendar(source.replace('END:VEVENT',line+'\r\nEND:VEVENT')))
})
