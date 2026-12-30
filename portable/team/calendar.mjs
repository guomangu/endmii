import ICAL from 'ical.js'
import {Temporal} from '@js-temporal/polyfill'

const date = Temporal.PlainDate
const time = Temporal.PlainDateTime
const units = {DAILY:'days',WEEKLY:'weeks',MONTHLY:'months',YEARLY:'years'}
const encoder = new TextEncoder()
function check(ok) {
  if (!ok) throw Error('Calendrier ICS invalide, non pris en charge ou trop volumineux.')
}
function instant(value,zone) {
  return time.from(value).toZonedDateTime(zone,{disambiguation:'reject'}).toInstant().toString()
}
function fields(item,allowed) {
  check(item && Object.getPrototypeOf(item)===Object.prototype &&
    Object.keys(item).every(key=>allowed.includes(key) && item[key]!==undefined))
}
// Local device identifiers only. No scheduling or mail transport.
const participantField='X-GUUU-PARTICIPANTS:'
function participants(values) {
  check(Array.isArray(values) && values.length<=32)
  for (const id of values) check(typeof id==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id))
  check(new Set(values).size===values.length)
  return [...values].sort()
}
function normalize(events) {
  check(Array.isArray(events) && events.length <= 500)
  const unique = new Map()
  let total = 0
  for (const item of events) {
    fields(item,['uid','title','start','end','allDay','zone','recurrenceId','exdates','rule','participants'])
    const {uid,title,start,end,allDay,zone='floating',recurrenceId=null,exdates=[],rule=null} = item
    check(typeof uid === 'string' && /^[a-zA-Z0-9@._+:-]{1,255}$/.test(uid))
    check(typeof title === 'string' && title.length <= 512 && title.isWellFormed() && !/[\x00-\x1f\x7f]/.test(title))
    check(typeof allDay === 'boolean' && ['floating','UTC','Europe/Paris'].includes(zone))
    check(!allDay || zone === 'floating')
    check(Array.isArray(exdates) && exdates.length <= 512)
    for (const s of [start,end,...exdates,...(recurrenceId === null ? [] : [recurrenceId])]) {
      check(typeof s === 'string' && (allDay ? date : time).from(s).toString() === s)
      check((allDay ? /^\d{4}-\d\d-\d\d$/ : /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/).test(s))
      if (zone !== 'floating') instant(s,zone)
    }
    check(start < end && (!recurrenceId || !rule) && (!exdates.length || rule))
    if (rule !== null) {
      fields(rule,['freq','interval','count'])
      check(typeof rule.freq === 'string' && Object.hasOwn(units,rule.freq) && Number.isInteger(rule.count) && rule.count >= 1 && rule.count <= 512)
      check(Number.isInteger(rule.interval) && rule.interval >= 1 && rule.interval <= 52)
    }
    const key = uid+'|'+recurrenceId
    const event = {uid,title,start,end,allDay,zone,recurrenceId,exdates:[...new Set(exdates)].sort(),
      rule:rule && {freq:rule.freq,count:rule.count,interval:rule.interval}}
    const devices=participants(item.participants===undefined?[]:item.participants)
    if (devices.length) event.participants=devices
    if (unique.has(key)) check(JSON.stringify(unique.get(key)) === JSON.stringify(event))
    else total += rule?.count ?? 1
    check(total <= 4096)
    unique.set(key,event)
  }
  for (const event of unique.values()) if (event.recurrenceId) {
    const master = unique.get(event.uid+'|null')
    check(master?.rule && master.allDay === event.allDay && master.zone === event.zone)
    check(!master.exdates.includes(event.recurrenceId))
  }
  return [...unique.values()]
}

export function validateCalendar(events) {
  const items=normalize(events)
  occurrences(items)
  return items
}

function checkDateLine(line) {
  const match=/^(DTSTART|DTEND|RECURRENCE-ID|EXDATE)(;VALUE=DATE|;TZID=Europe\/Paris)?:(.+)$/.exec(line)
  check(match)
  const [,name,parameter,values]=match
  const parts=values.split(',')
  check(parts.length===1 || name==='EXDATE')
  for(const value of parts){
    if(parameter===';VALUE=DATE') check(/^\d{8}$/.test(value))
    else check(/^\d{8}T\d{6}Z?$/.test(value) && !(parameter && value.endsWith('Z')))
  }
}

export function parseCalendar(text) {
  check(typeof text === 'string' && text.length <= 1048576 && text.isWellFormed() && encoder.encode(text).length <= 1048576)
  const lines = text.replace(/\r?\n[ \t]/g,'').replace(/\r?\n$/,'').split(/\r?\n/)
  while (lines.at(-1)==='') lines.pop()
  check(lines.shift() === 'BEGIN:VCALENDAR' && lines.pop() === 'END:VCALENDAR')
  const calendarFields=new Set()
  let inEvent = false, version = false, count = 0
  check(lines.length <= 12000)
  for (const line of lines) {
    check(line.length <= 16384 && !/[\x00-\x1f\x7f]/.test(line))
    if (!inEvent && line === 'BEGIN:VEVENT') { check(++count <= 500); inEvent = true; continue }
    if (inEvent && line === 'END:VEVENT') { inEvent = false; continue }
    if (!inEvent) {
      check(/^(VERSION:2\.0$|PRODID:|CALSCALE:GREGORIAN$)/.test(line))
      const key=line.split(':',1)[0]
      check(!calendarFields.has(key))
      calendarFields.add(key)
      if (line === 'VERSION:2.0') { check(!version); version = true }
    } else if (line.startsWith('RRULE:')) {
      const fields = line.slice(6).split(';')
      check(fields.every(f => /^(FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)|COUNT=\d{1,3}|INTERVAL=\d{1,2})$/.test(f)))
      check(fields.every(f => !/^(?:COUNT|INTERVAL)=0+$/.test(f)))
      check(new Set(fields.map(f => f.split('=')[0])).size === fields.length)
      check(fields.some(f => f.startsWith('COUNT=')) && fields.some(f => f.startsWith('FREQ=')))
    } else if (line.startsWith(participantField)) {
      check(line.length<=participantField.length+32*129-1)
      participants(line.slice(participantField.length).split(','))
    } else if (line.startsWith('SUMMARY:')) {
      check(/^(?:[^\\,;]|\\[\\,;])*$/.test(line.slice(8)))
    } else if (line.startsWith('UID:')) {
      check(/^[a-zA-Z0-9@._+:-]{1,255}$/.test(line.slice(4)))
    } else if (line.startsWith('DTSTAMP:')) {
      check(/^DTSTAMP:\d{8}T\d{6}Z$/.test(line))
      Temporal.Instant.from(line.slice(8))
    } else {
      checkDateLine(line)
    }
  }
  check(!inEvent && version)
  const [, , components] = ICAL.parse(['BEGIN:VCALENDAR',...lines,'END:VCALENDAR'].join('\r\n'))
  check(components.length===count)
  return validateCalendar(components.map(([,properties]) => {
    const event = {exdates:[]}, seen = new Set()
    for (const [name,params,type,...values] of properties) {
      check(name === 'exdate' || (!seen.has(name) && values.length === 1))
      seen.add(name)
      const [value] = values
      if (name === 'summary') event.title = value
      else if (name === 'x-guuu-participants') event.participants=value.split(',')
      else if (name === 'uid') event.uid = value
      else if (name === 'rrule') event.rule = {freq:value.freq,count:value.count,interval:value.interval ?? 1}
      else if (name !== 'dtstamp') for (const s of values) {
        check(!(s.endsWith('Z') && params.tzid))
        const zone = params.tzid ?? (s.endsWith('Z') ? 'UTC' : 'floating')
        event.zone ??= zone
        event.allDay ??= type === 'date'
        check(event.zone === zone && event.allDay === (type === 'date'))
        const local = s.replace(/Z$/,'')
        if (name === 'exdate') event.exdates.push(local)
        else event[{'dtstart':'start','dtend':'end','recurrence-id':'recurrenceId'}[name]] = local
      }
    }
    return event
  }))
}

export function expandCalendar(events,from,to) {
  const days = date.from(from).until(date.from(to)).days
  check(days > 0 && days <= 366 && date.from(from).toString() === from && date.from(to).toString() === to)
  const result = []
  occurrences(normalize(events),(row,utc)=>{
    if (row.start >= to || row.end <= from+(row.allDay ? '' : 'T00:00:00')) return
    result.push({...row,...utc})
  })
  return result.sort((a,b) => a.start.localeCompare(b.start))
}

// Always validate the complete bounded series, even outside the visible month.
function occurrences(items,emit) {
  const overrides = new Map(items.filter(e => e.recurrenceId).map(e => [e.uid+'|'+e.recurrenceId,e]))
  for (const event of items) {
    if (event.recurrenceId) continue
    const {start,end,rule,exdates,uid,allDay} = event
    const first = (allDay ? date : time).from(start)
    const duration = first.until((allDay ? date : time).from(end))
    const excluded = new Set(exdates)
    let step = 0
    for (let n=0;n<(rule?.count ?? 1);n++) {
      let current = first
      if (rule) {
        // Invalid monthly/yearly dates are skipped, never clamped to month end.
        while (true) {
          check(step < 4096)
          try {
            current = first.add({[units[rule.freq]]:step++ * rule.interval},{overflow:'reject'})
            break
          } catch (error) { if (!(error instanceof RangeError)) throw error }
        }
      }
      const s = current.toString()
      const finish=current.add(duration).toString()
      check(s.length===start.length && finish.length===end.length)
      const utc = event.zone==='floating'?{}:
        {startUtc:instant(s,event.zone),endUtc:instant(finish,event.zone)}
      if (excluded.delete(s)) continue
      const key = uid+'|'+s
      const moved=overrides.get(key)
      overrides.delete(key)
      if (moved) {
        emit?.(moved,moved.zone==='floating'?{}:
          {startUtc:instant(moved.start,moved.zone),endUtc:instant(moved.end,moved.zone)})
      } else emit?.({...event,start:s,end:finish},utc)
    }
    check(!excluded.size)
  }
  check(!overrides.size)
}

export function exportCalendar(events) {
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//GUUU//Studio//FR']
  const stamp = Temporal.Now.instant().toString({smallestUnit:'second'}).replace(/[-:]/g,'')
  for (const event of validateCalendar(events)) {
    const {uid,title,start,end,rule,allDay,zone,recurrenceId,exdates} = event
    const prefix = allDay ? ';VALUE=DATE' : zone === 'Europe/Paris' ? ';TZID=Europe/Paris' : ''
    const field = (name,s) => name+prefix+':'+s.replace(/[-:]/g,'')+(zone === 'UTC' ? 'Z' : '')
    lines.push('BEGIN:VEVENT','UID:'+uid,'DTSTAMP:'+stamp,'SUMMARY:'+title.replace(/[\\,;]/g,'\\$&'),
      field('DTSTART',start),field('DTEND',end))
    if (event.participants) lines.push(participantField+event.participants.join(','))
    if (rule) lines.push('RRULE:FREQ='+rule.freq+';COUNT='+rule.count+';INTERVAL='+rule.interval)
    if (recurrenceId) lines.push(field('RECURRENCE-ID',recurrenceId))
    for (const s of exdates) lines.push(field('EXDATE',s))
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  const text = lines.map(line => ICAL.helpers.foldline(line)).join('\r\n')+'\r\n'
  check(encoder.encode(text).length <= 1048576)
  return text
}
