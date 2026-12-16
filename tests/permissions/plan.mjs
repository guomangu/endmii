import {createHash, randomBytes} from 'node:crypto'
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, writeFileSync
} from 'node:fs'
import {isAbsolute, resolve, sep} from 'node:path'
import {memberPolicy} from '../../portable/iam.js'

const roles = ['reader', 'depositor', 'contributor']
const keys = ['space', 'depositor', 'contributor', 'outside']
const options = ['--bucket', '--endpoint', '--region', '--out']
const encode = value => Buffer.from(JSON.stringify(value, null, 2) + '\n')
const {O_RDONLY, O_NOFOLLOW, O_DIRECTORY, O_NONBLOCK} = constants

function requireValid(condition) {
  if (!condition) throw new Error('invalide')
}

function documents(input) {
  const {version, bucket, endpoint, region} = input
  requireValid(version === 1 && typeof bucket === 'string')
  requireValid(typeof endpoint === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(endpoint))
  const host = new URL(endpoint).hostname
  const labels = host.split('.')
  requireValid('https://' + host === endpoint && host.length <= 253 && labels.length >= 2 &&
    /^[a-z]{2,63}$/.test(labels.at(-1)) &&
    labels.every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)))
  requireValid(typeof region === 'string' && /^[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(region))
  const ids = {}
  for (const key of keys) {
    const id = input.ids[key]
    requireValid(typeof id === 'string' && /^[0-9a-f]{64}$/.test(id))
    ids[key] = id
  }
  requireValid(new Set(Object.values(ids)).size === keys.length)
  const files = new Map([['plan.json', encode({version, bucket, endpoint, region, ids})]])
  for (const role of roles) {
    const policy = memberPolicy(bucket, role, role === 'depositor' ? null : ids.space, ids[role] ?? null)
    files.set(role + '.json', encode(policy))
  }
  return files
}

// Open each directory without following links. Linux descriptor paths keep
// subsequent operations bound to that directory even if its name changes.
function withDirectory(path, create, action) {
  requireValid(isAbsolute(path) && resolve(path) === path && path !== sep)
  const parts = path.slice(1).split(sep)
  let fd = openSync(sep, O_RDONLY | O_DIRECTORY)
  try {
    let dir = '/proc/self/fd/' + fd
    for (const [index, part] of parts.entries()) {
      requireValid(part !== '.git' && !lstatSync(dir + '/.git', {throwIfNoEntry:false}))
      const next = dir + '/' + part
      if (create && index === parts.length - 1) mkdirSync(next, {mode:0o700})
      const child = openSync(next, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
      closeSync(fd)
      fd = child
      dir = '/proc/self/fd/' + fd
    }
    const stat = fstatSync(fd)
    requireValid(stat.uid === process.getuid() && (stat.mode & 0o7777) === 0o700)
    return action(dir)
  } finally {
    closeSync(fd)
  }
}

function read(dir, name) {
  const fd = openSync(dir + '/' + name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    requireValid(stat.isFile() && stat.nlink === 1 && stat.size <= 65536 &&
      stat.uid === process.getuid() && (stat.mode & 0o7777) === 0o600)
    return readFileSync(fd)
  } finally {
    closeSync(fd)
  }
}

function check(dir) {
  const bytes = read(dir, 'plan.json')
  const expected = documents(JSON.parse(bytes.toString('utf8')))
  requireValid(readdirSync(dir).length === expected.size)
  for (const [name, content] of expected) {
    requireValid(content.equals(name === 'plan.json' ? bytes : read(dir, name)))
  }
  return createHash('sha256').update(bytes).digest('hex')
}

function main(args) {
  if (args.length === 2 && args[0] === '--check') return withDirectory(args[1], false, check)
  requireValid(args.length === 2 * options.length)
  const values = new Map()
  for (let i = 0; i < args.length; i += 2) {
    requireValid(options.includes(args[i]) && !values.has(args[i]))
    values.set(args[i], args[i + 1])
  }
  const ids = Object.fromEntries(keys.map(key => [key, randomBytes(32).toString('hex')]))
  const files = documents({version:1, bucket:values.get('--bucket'), endpoint:values.get('--endpoint'),
    region:values.get('--region'), ids})
  process.umask(0o077)
  return withDirectory(values.get('--out'), true, dir => {
    for (const [name, bytes] of files) {
      writeFileSync(dir + '/' + name, bytes, {flag:'wx', mode:0o600})
    }
    return check(dir)
  })
}

try {
  process.stdout.write(main(process.argv.slice(2)) + '\n')
} catch {
  process.stderr.write('Plan refusé. Vérifiez les arguments, le dossier privé hors dépôt et les politiques IAM.\n')
  process.exitCode = 1
}
