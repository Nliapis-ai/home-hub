import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const fail = message => { console.error('FAIL: ' + message); process.exit(1) }
const arg = process.argv[2]
if (!arg || !fs.existsSync(arg)) {
  console.error('Usage: node scripts/verify-apk.mjs <path-to.apk>')
  process.exit(2)
}
const apk = path.resolve(arg)

// apksigner.jar is run with Java directly, so no shell is involved and the APK path is never re-parsed.
function findApksignerJar() {
  if (process.env.APKSIGNER_JAR) return process.env.APKSIGNER_JAR
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  if (!sdk) fail('Set APKSIGNER_JAR, or ANDROID_HOME so build-tools/<version>/lib/apksigner.jar can be found.')
  const tools = path.join(sdk, 'build-tools')
  let versions = []
  try {
    versions = fs.readdirSync(tools).filter(v => fs.existsSync(path.join(tools, v, 'lib', 'apksigner.jar')))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  } catch (_) { /* reported below */ }
  if (!versions.length) fail('No apksigner.jar found under ' + tools + '. Check ANDROID_HOME.')
  return path.join(tools, versions[versions.length - 1], 'lib', 'apksigner.jar')
}

const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java'
const run = spawnSync(java, ['-jar', findApksignerJar(), 'verify', '--verbose', '--print-certs', apk], { encoding: 'utf8' })
if (run.error) fail('could not start Java for apksigner: ' + run.error.message)
const output = (run.stdout || '') + (run.stderr || '')
if (run.status !== 0) {
  console.error(output.trim())
  fail('apksigner could not verify this APK. It may be unsigned or tampered, or Java may be too old for this apksigner (use JDK 17 or newer).')
}

const count = Number((output.match(/Number of signers: (\d+)/) || [])[1])
const subjects = [...output.matchAll(/Signer #\d+ certificate DN: (.+)/g)].map(m => m[1])
const digests = [...output.matchAll(/Signer #\d+ certificate SHA-256 digest: ([0-9a-f]{64})/gi)].map(m => m[1].toLowerCase())
if (count !== 1 || subjects.length !== 1 || digests.length !== 1) {
  console.error(output.trim())
  fail('expected exactly one signer, found ' + (Number.isNaN(count) ? 'an unreadable number' : count) + '. A release must have a single signer.')
}
if (subjects.some(s => /Android Debug/i.test(s))) fail('this APK is signed with the Android debug certificate and must not be released.')

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pinFile = path.join(root, 'docs', 'release-cert.sha256')
let pinned = null
if (fs.existsSync(pinFile)) {
  pinned = (fs.readFileSync(pinFile, 'utf8').match(/[0-9a-f]{64}/i) || [])[0]
  if (!pinned) fail(pinFile + ' exists but holds no 64-digit SHA-256.')
  if (pinned.toLowerCase() !== digests[0]) fail('signer certificate ' + digests[0] + ' does not match the pinned release certificate ' + pinned.toLowerCase() + '. Wrong key, or a test-signed build.')
}

const schemes = ['v1', 'v2', 'v3'].filter(v => new RegExp('Verified using ' + v + ' scheme[^:]*: true', 'i').test(output))
console.log('Signature verified by apksigner.')
console.log('Signer:', subjects[0])
console.log('Signer certificate SHA-256:', digests[0])
console.log('Verified schemes:', schemes.join(', ') || 'unknown')
console.log('APK SHA-256:', createHash('sha256').update(fs.readFileSync(apk)).digest('hex'))
console.log(pinned
  ? 'Signer certificate matches the pinned release certificate in docs/release-cert.sha256.'
  : 'NOTE: no pinned certificate yet. After the FIRST real release, commit its signer SHA-256 to docs/release-cert.sha256 so later builds are checked against it.')
