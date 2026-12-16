const limit = 2 * 1024 ** 2

function check(condition) {
  if (!condition) throw new Error('Sous-titres invalides ou trop volumineux.')
}

function seconds(time) {
  const match = /^(?:(\d{2,3}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(time)
  check(match)
  return ((Number(match[1] || 0) * 60 + Number(match[2])) * 60 + Number(match[3])) + Number(match[4]) / 1000
}

// Plain text only. Never hand a file, URL, stylesheet or cue settings to the browser.
export function parseSubtitles(text) {
  check(typeof text === 'string' && text.length <= limit && new TextEncoder().encode(text).length <= limit)
  check(!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))
  const blocks = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n(?:[ \t]*\n)+/)
  check(blocks.length <= 10001)
  if (/^WEBVTT(?:[ \t]|$)/.test(blocks[0])) {
    check(!blocks[0].includes('\n'))
    blocks.shift()
  }
  check(blocks.length && blocks.length <= 10000)
  return blocks.map(block => {
    check(block.length <= 8192)
    const lines = block.split('\n')
    check(!/^(?:STYLE|REGION|NOTE)(?:\s|$)/.test(lines[0]))
    if (!lines[0].includes('-->')) lines.shift()
    const timing = /^(\S+)[ \t]+-->[ \t]+(\S+)$/.exec(lines.shift()?.trim())
    check(timing)
    const start = seconds(timing[1]), end = seconds(timing[2])
    check(end > start && lines.length && lines.length <= 16)
    const plain = lines.join('\n').replace(/<[^<>\n]{0,512}>/g, '').trim()
    check(plain && !plain.includes('-->') && plain.length <= 4096)
    return {start,end,text:plain}
  })
}

export function siblings(entry, entries) {
  const prefix = entry.name.replace(/\.[^.]+$/, '').toLowerCase() + '.'
  const result = []
  for (const item of entries) {
    if (item.folder || item.parent !== entry.parent || item.id === entry.id) continue
    const name = item.name.toLowerCase()
    if (!name.startsWith(prefix)) continue
    const match = /^(?:([a-z]{2,3}(?:[-_][a-z0-9]{2,8}){0,3})\.)?(?:srt|vtt)$/.exec(name.slice(prefix.length))
    if (match) result.push({entry:item,language:(match[1] || '').replaceAll('_','-')})
  }
  return result
}

export async function attachSubtitles(player, session, entry, current, warning) {
  const matches = siblings(entry,session.entries)
  let budget = 8 * 1024 ** 2
  let remaining = 20000
  const fail = () => { warning.textContent = 'Certaines pistes sont indisponibles ou dépassent les limites de lecture.' }
  if (matches.length > 12) fail()
  for (const {entry:file,language} of matches.slice(0,12)) {
    if (!current()) return
    try {
      check(file.size > 0 && file.size <= limit && file.size <= budget)
      budget -= file.size
      const blob = await session.read(file.id)
      check(blob.size === file.size)
      if (!current()) return
      const data = await blob.arrayBuffer()
      if (!current()) return
      const cues = parseSubtitles(new TextDecoder('utf-8',{fatal:true}).decode(data))
      check(cues.length <= remaining)
      remaining -= cues.length
      addSubtitles(player,file.name,language,cues)
    } catch { if (current()) fail() }
  }
}

export function addSubtitles(player,name,language,cues) {
  const track = player.addTextTrack('subtitles',name,language)
  track.mode = 'disabled'
  for (const cue of cues) {
    const safe = cue.text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    track.addCue(new VTTCue(cue.start,cue.end,safe))
  }
}
