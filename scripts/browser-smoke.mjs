import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const web = path.join(root, 'web')
const out = path.join(root, 'verification')
await fs.mkdir(out, { recursive: true })
const profile = await fs.mkdtemp(path.join(out, 'chrome-'))
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
const server = http.createServer(async (req, res) => {
  try {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const file = path.resolve(web, '.' + (name === '/' ? '/index.html' : name))
    if (!file.startsWith(web + path.sep)) throw new Error('Invalid path')
    const bytes = await fs.readFile(file)
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' })
    res.end(bytes)
  } catch { res.writeHead(404); res.end() }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const chrome = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'
], { stdio: 'ignore' })
let ws
try {
  let debugPort
  for (let i = 0; i < 100; i++) {
    try { debugPort = Number((await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); break } catch { await wait(100) }
  }
  assert(debugPort, 'Headless Chrome did not start')
  const pages = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json()
  ws = new WebSocket(pages[0].webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let sequence = 0
  const pending = new Map()
  const errors = []
  const external = []
  ws.onmessage = event => {
    const message = JSON.parse(event.data)
    if (pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id) }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text)
    if (message.method === 'Network.requestWillBeSent') {
      const url = message.params.request.url
      if (!url.startsWith('http://127.0.0.1:' + port + '/') && !url.startsWith('data:')) external.push(url)
    }
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(method + ' timeout')) }, 10000)
    pending.set(id, message => { clearTimeout(timer); message.error ? reject(new Error(message.error.message)) : resolve(message.result) })
    ws.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text)
    return result.result.value
  }
  await send('Runtime.enable'); await send('Network.enable'); await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 962, height: 602, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: 'http://127.0.0.1:' + port + '/' })
  for (let i = 0; i < 100; i++) {
    if (await evaluate("document.readyState==='complete' && document.body.innerText.trim().length>50")) break
    await wait(100)
  }
  await wait(250)
  const onboarding = await evaluate('document.body.innerText')
  assert.match(onboarding, /Home Assistant/i)
  console.log('ONBOARDING', onboarding)
  await evaluate("(()=>{const u=document.querySelector('#server-url');u.value='https://example.invalid';u.dispatchEvent(new Event('input',{bubbles:true}));const c=document.querySelector('#insecure-http');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#access-token').value='synthetic-transient';Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Ελληνικά').click();document.dispatchEvent(new Event('visibilitychange'));return true})()")
  assert.deepEqual(await evaluate("[document.querySelector('#server-url').value,document.querySelector('#insecure-http').checked,document.querySelector('#access-token').value]"), ['https://example.invalid', true, 'synthetic-transient'], 'Credential form survives language and visible resume')
  await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='English').click()")
  const demoOpened = await evaluate("(()=>{const b=Array.from(document.querySelectorAll('button,a')).find(b=>/try demo|demo|επίδειξη/i.test(b.textContent));if(!b)return false;b.click();return true})()")
  assert(demoOpened, 'Demo entry missing')
  await wait(300)
  const selection = await evaluate('document.body.innerText')
  assert.match(selection, /Select a whole room/i)
  const saved = await evaluate("(()=>{const b=Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Save & open dashboard');if(!b)return false;b.click();return true})()")
  assert(saved, 'Save selection entry missing')
  await wait(150)
  const demo = await evaluate('document.body.innerText')
  console.log('DEMO DASHBOARD', demo)
  assert.match(demo, /demo|επίδειξη/i)
  assert.equal(await evaluate("document.querySelectorAll('.device:not(.reading-row)').length"), 3, 'Selected demo lights on dashboard')
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.device button')).every(b=>b.disabled)"), true, 'Demo cannot send commands')
  await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Ελληνικά').click()")
  await wait(100)
  assert.equal(await evaluate('document.documentElement.lang'), 'el')
  for (const [name, width, height] of [['landscape', 962, 602], ['portrait', 602, 962], ['phone', 375, 812]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await wait(150)
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, name + ' horizontal overflow')
    assert.equal(await evaluate("getComputedStyle(document.querySelector('main')).opacity"), '1', 'No polling-driven content fade')
    if (name === 'landscape') assert.equal(await evaluate("document.querySelector('.device button').getBoundingClientRect().bottom <= innerHeight"), true, 'First light control visible without landscape scrolling')
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    await fs.writeFile(path.join(out, 'demo-' + name + '.png'), Buffer.from(shot.data, 'base64'))
  }
  assert.deepEqual(errors, [], 'Browser exceptions')
  assert.deepEqual(external, [], 'Unexpected external browser requests')
  await fs.writeFile(path.join(out, 'browser-smoke.json'), JSON.stringify({ onboarding, demo, errors, external, responsive: ['962x602', '602x962', '375x812'] }, null, 2))
  console.log('Browser smoke passed: onboarding, explicit demo, three widths, zero external requests and runtime exceptions.')
} finally {
  if (ws) ws.close()
  chrome.kill()
  server.close()
}
