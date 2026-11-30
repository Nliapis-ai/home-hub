import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const assets = path.join(root, 'android/app/src/main/assets/web')
const manifest = JSON.parse(await fs.readFile(path.join(assets, 'asset-manifest.json'), 'utf8'))
for (const entry of manifest) {
  if (entry.path.includes('..') || path.isAbsolute(entry.path)) throw new Error('Invalid asset path')
  for (const base of [assets, path.join(root, 'web')]) {
    const bytes = await fs.readFile(path.join(base, entry.path))
    if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new Error('Asset mismatch: ' + entry.path)
  }
}
const excluded = new Set(['build', '.gradle', 'node_modules', '.git', 'verification'])
let checked = 0
async function scan(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (excluded.has(entry.name) || entry.name === 'local.properties') continue
    const full = path.join(dir, entry.name)
    if (entry.isSymbolicLink()) throw new Error('Review symlink before publishing')
    if (entry.isDirectory()) { await scan(full); continue }
    if (/\.(mp3|glb|jks|keystore|p12|pfx|hprof|apk|aab|jsonl)$/i.test(entry.name) || /^(ha\.json|\.env(?:\..*)?)$/.test(entry.name)) throw new Error('Private or unreviewed artifact: ' + path.relative(root, full))
    if (!/\.(js|mjs|java|json|html|css|xml|gradle|properties|md|txt)$/i.test(entry.name)) continue
    const text = await fs.readFile(full, 'utf8')
    if (/eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/.test(text)) throw new Error('Potential embedded credential; inspect locally')
    checked++
  }
}
await scan(root)
console.log('Asset hashes matched: ' + manifest.length + '. Source hygiene checks passed for ' + checked + ' text files. This is not a complete security or license audit.')
