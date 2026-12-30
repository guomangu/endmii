// One instance per project session. No browser storage, timer or system notification.
import {Temporal} from '@js-temporal/polyfill'
import {expandCalendar} from './calendar.mjs'

const day=86400000
function instant(event){
  if(event.startUtc) return Temporal.Instant.from(event.startUtc).epochMilliseconds
  // Floating wall times use Paris. At the spring gap move forward by the
  // missing hour, at the autumn overlap choose the first occurrence.
  const local=event.allDay ? event.start+'T09:00:00' : event.start
  return Temporal.PlainDateTime.from(local).toZonedDateTime('Europe/Paris',
    {disambiguation:'compatible'}).epochMilliseconds
}

function schedule(events,device,date){
  // Include both UTC and Paris dates around the rolling 24-hour interval.
  const from=date.subtract({days:2}).toString(),to=date.add({days:2}).toString()
  const result=new Map()
  for(const event of expandCalendar(events,from,to)){
    if(!event.participants?.includes(device)) continue
    const {uid,recurrenceId,title,start,zone,allDay}=event
    const at=instant(event)
    // Keep acknowledgements across renames. When an exception is moved
    // onto the next occurrence of its series, prefer the explicit override.
    const key=JSON.stringify([uid,at])
    if(recurrenceId || !result.has(key)) result.set(key,{at,key,title,start,zone,allDay})
  }
  return [...result.values()].sort((a,b)=>a.at-b.at || a.key.localeCompare(b.key))
}

export function createReminders(device){
  if(typeof device!=='string' || !device) throw new TypeError('Appareil invalide.')
  let activation=null,cutoff=-Infinity,cache
  const dismissed=new Map(),active=new Map()
  function disable(){
    activation=cache=null
    cutoff=-Infinity
    active.clear()
    dismissed.clear()
  }
  function enable(nowMs){
    Temporal.Instant.fromEpochMilliseconds(nowMs)
    if(activation===null) activation=nowMs
  }
  function refresh(calendar,nowMs){
    active.clear()
    if(activation===null || !calendar) return []
    const date=Temporal.Instant.fromEpochMilliseconds(nowMs).toZonedDateTimeISO('UTC').toPlainDate()
    cutoff=Math.max(cutoff,nowMs-day)
    for(const [key,at] of dismissed) if(at<=cutoff) dismissed.delete(key)
    if(!cache || cache.revision!==calendar.revision || !date.equals(cache.date)){
      cache={date,revision:calendar.revision,rows:schedule(calendar.events,device,date)}
    }
    const alerts=[]
    for(const {at,...alert} of cache.rows){
      if(at>nowMs) break
      if(at<activation || at<=cutoff || dismissed.has(alert.key)) continue
      active.set(alert.key,at)
      alerts.push(alert)
    }
    return alerts
  }
  function dismiss(key){
    if(!active.has(key)) return
    dismissed.set(key,active.get(key))
    active.delete(key)
    // Limit retained history even under repeated rescheduling in one day.
    if(dismissed.size>8192) dismissed.delete(dismissed.keys().next().value)
  }
  return {enable,disable,refresh,dismiss}
}
