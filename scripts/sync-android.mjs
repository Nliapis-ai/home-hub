import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.join(root, 'web')
const target = path.join(root, 'android/app/src/main/assets/web')
const allowed = new Set(['.html', '.js', '.css', '.svg', '.woff2'])
const entries = []
async function walk(dir, relative = '') {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'tests' || (relative === '' && entry.name === 'package.json')) continue
    const rel = path.join(relative, entry.name)
    if (entry.isSymbolicLink()) throw new Error('Symlinks are not distributable: ' + rel)
    if (entry.isDirectory()) await walk(path.join(dir, entry.name), rel)
    else if (allowed.has(path.extname(entry.name))) entries.push(rel)
    else throw new Error('Unexpected web asset: ' + rel)
  }
}
await walk(source)
if (!entries.includes('index.html')) throw new Error('Missing web/index.html')
await fs.mkdir(target, { recursive: true })
const manifest = []
for (const relative of entries.sort()) {
  const bytes = await fs.readFile(path.join(source, relative))
  await fs.mkdir(path.dirname(path.join(target, relative)), { recursive: true })
  await fs.writeFile(path.join(target, relative), bytes)
  manifest.push({ path: relative.replaceAll('\\', '/'), sha256: createHash('sha256').update(bytes).digest('hex') })
}
// Refuse stale packaged files rather than silently shipping an old module.
async function check(dir, relative = '') {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const rel = path.join(relative, entry.name)
    if (entry.isDirectory()) await check(path.join(dir, entry.name), rel)
    else if (!entries.includes(rel) && rel !== 'asset-manifest.json') throw new Error('Stale packaged asset; review before removing: ' + rel)
  }
}
await check(target)
await fs.writeFile(path.join(target, 'asset-manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log('Synced ' + entries.length + ' original web assets into Android.')
