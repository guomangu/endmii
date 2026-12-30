// The textarea normalises CR/CRLF to LF. Retain the original separators separately.
const limit = 2 * 1024 * 1024
const utf8 = new TextEncoder()
const newline = /\r\n?|\n/g

export function decodeText(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length > limit)
    throw new RangeError('La limite est de 2 Mio par fichier.')
  const original = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : ''
  const body = original.slice(bom.length)
  if (body.includes('\0')) throw new Error('Fichier binaire ou encodage incompatible.')
  const text = body.replace(newline,'\n')
  const separators = body.match(newline) ?? []
  const fallback = separators[0] ?? '\n'
  function encode(value) {
    if (typeof value !== 'string' || value.length > limit)
      throw new RangeError('La limite est de 2 Mio par fichier.')
    if (/[\0\uD800-\uDFFF]/u.test(value)) throw new Error('Texte Unicode invalide.')
    const next = value.replace(newline,'\n')
    // Anchor unchanged prefix and suffix, then reuse separators in the edited span.
    let start = 0, end = 0, prefix = 0, suffix = 0
    while (start < text.length && text[start] === next[start]) {
      if (text[start++] === '\n') prefix++
    }
    while (end < Math.min(text.length,next.length)-start && text.at(-1-end) === next.at(-1-end)) {
      if (text.at(-1-end++) === '\n') suffix++
    }
    let i = 0
    const count = (next.match(/\n/g) ?? []).length
    const content = next.replace(/\n/g,() => {
      const index = i++
      if (index >= count-suffix) return separators[separators.length-count+index]
      if (index < prefix || index < separators.length-suffix) return separators[index]
      return fallback
    })
    const result = utf8.encode(bom+content)
    if (result.length > limit) throw new RangeError('La limite est de 2 Mio par fichier.')
    return result
  }
  return {text,encode}
}
