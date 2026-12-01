import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

// Real-browser check of the accessibility mode against a FAKE native bridge. No Home Assistant, no network.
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
  await send('Emulation.setDeviceMetricsOverride', { width: 962, height: 900, deviceScaleFactor: 1, mobile: false })

  // Fake native bridge: a configured connection, two lights, in-memory commands, preferences kept in localStorage.
  const fake = `(() => {
    window.__log = [];
    const lights = [
      { id: 'light.a', name: 'Lamp A', state: 'off', available: true, on: false, brightness: null, supportedColorModes: [], areaId: 'r', areaName: 'Room' },
      { id: 'light.b', name: 'Lamp B', state: 'on', available: true, on: true, brightness: null, supportedColorModes: [], areaId: 'r', areaName: 'Room' }
    ];
    const none = { largeTargets: false, dwell: false, dwellMs: 1500 };
    const prefs = () => { try { return JSON.parse(localStorage.getItem('mockPrefs')) || none; } catch (_) { return none; } };
    window.HomeHub = { request(id, op, json) {
      const input = JSON.parse(json); window.__log.push({ op, input });
      let data = {};
      if (op === 'config') data = { configured: true, selectedIds: ['light.a', 'light.b'], selectedReadingIds: [], allowInsecure: true, url: 'http://192.168.1.2:8123' };
      else if (op === 'devices') data = { lights: lights.map(l => Object.assign({}, l)), readings: [] };
      else if (op === 'getPrefs') data = prefs();
      else if (op === 'setPrefs') { localStorage.setItem('mockPrefs', JSON.stringify(input)); data = input; }
      else if (op === 'command') { const l = lights.find(x => x.id === input.entityId); if (l) { l.on = !l.on; l.state = l.on ? 'on' : 'off'; } }
      setTimeout(() => window.dispatchEvent(new CustomEvent('hubresponse', { detail: { id, ok: true, data, error: null } })), 5);
    } };
  })();`
  await send('Page.addScriptToEvaluateOnNewDocument', { source: fake })
  const load = async () => {
    await send('Page.navigate', { url: 'http://127.0.0.1:' + port + '/' })
    for (let i = 0; i < 100; i++) {
      if (await evaluate("document.readyState==='complete' && /Lamp A/.test(document.body.innerText)")) break
      await wait(100)
    }
    await wait(250)
  }
  const click = label => evaluate("(()=>{const b=Array.from(document.querySelectorAll('button')).find(b=>b.textContent.indexOf(" + JSON.stringify(label) + ")===0);if(!b)return false;b.click();return true})()")
  const commands = () => evaluate("window.__log.filter(e=>e.op==='command').length")
  const center = async selector => JSON.parse(await evaluate("(()=>{const r=document.querySelector(" + JSON.stringify(selector) + ").getBoundingClientRect();return JSON.stringify([r.left+r.width/2,r.top+r.height/2])})()"))
  const move = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, pointerType: 'mouse' })
  const buttonOf = name => "[aria-label^='" + name + ":']"
  const arming = name => evaluate("document.querySelector(" + JSON.stringify(buttonOf(name)) + ").classList.contains('dwell-arming')")

  await load()
  assert.equal(await commands(), 0, 'Loading sends no command')
  assert.equal(await evaluate("document.documentElement.classList.contains('a11y-large')"), false, 'Default: large targets off')
  const smallHeight = await evaluate("document.querySelector('.light-button').getBoundingClientRect().height")

  // Settings: both options are opt-in, saved through the bridge, and applied at once.
  assert(await click('Settings'), 'Settings button')
  await wait(100)
  await evaluate("document.querySelector('#pref-large').click()")
  await wait(100)
  await evaluate("document.querySelector('#pref-dwell').click()")
  await wait(100)
  const saves = await evaluate("window.__log.filter(e=>e.op==='setPrefs').map(e=>e.input)")
  assert.deepEqual(saves[saves.length - 1], { largeTargets: true, dwell: true, dwellMs: 1500 })
  assert.equal(await evaluate("document.documentElement.classList.contains('a11y-large')"), true)
  assert.equal(await commands(), 0, 'Changing settings sends no command')
  assert(await click('Back'), 'Back button'); await wait(150)
  const largeHeight = await evaluate("document.querySelector('.light-button').getBoundingClientRect().height")
  assert(largeHeight >= 72 && largeHeight > smallHeight, 'Large targets: ' + smallHeight + ' -> ' + largeHeight)
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'No horizontal overflow in large mode')
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  await fs.writeFile(path.join(out, 'a11y-large.png'), Buffer.from(shot.data, 'base64'))

  // Preferences survive a reload (read back through getPrefs).
  await load(); await wait(300)
  assert.equal(await evaluate("document.documentElement.classList.contains('a11y-large')"), true, 'Prefs restored after reload')

  // Moving onto a button and away before the time is up sends nothing.
  let [x, y] = await center(buttonOf('Lamp A'))
  await move(x, y); await wait(300)
  assert.equal(await arming('Lamp A'), true, 'Dwell bar shows while arming')
  assert.equal(await commands(), 0, 'Arming alone sends nothing')
  await move(5, 5); await wait(1800)
  assert.equal(await commands(), 0, 'Leaving cancels the dwell')

  // Resting on the button switches the light exactly once, even if the pointer keeps wiggling on it.
  ;[x, y] = await center(buttonOf('Lamp A'))
  await move(x, y); await wait(1900)
  assert.equal(await commands(), 1, 'Dwell sends one command')
  const sent = await evaluate("window.__log.find(e=>e.op==='command').input")
  assert.equal(sent.entityId, 'light.a'); assert.equal(sent.brightness, undefined); assert.equal(sent.rgb, undefined)
  for (let i = 0; i < 12; i++) { [x, y] = await center(buttonOf('Lamp A')); await move(x + (i % 2 ? 3 : -3), y); await wait(350) }
  assert.equal(await commands(), 1, 'A pointer resting on a re-rendered button never repeats the command')
  await move(5, 5); await wait(300)

  // Layout shift: after B switches, a notice may push another light under a motionless pointer. It must not switch.
  ;[x, y] = await center(buttonOf('Lamp B'))
  await move(x, y); for (let i = 0; i < 6; i++) { await move(x + (i % 2 ? 4 : -4), y); await wait(350) }
  assert.equal(await commands(), 2, 'Dwell on Lamp B switches it once')
  for (let i = 0; i < 20; i++) { await move(x + (i % 2 ? 2 : -2), y); await wait(350) }
  assert.equal(await commands(), 2, 'A pointer resting through a layout shift switches nothing else')
  await move(5, 5); await wait(300)

  // Parked pointer on a disabled button: when the next re-render re-enables it, it must not switch by itself.
  ;[x, y] = await center(buttonOf('Lamp A'))
  await evaluate("document.querySelector(" + JSON.stringify(buttonOf('Lamp A')) + ").disabled = true")
  await move(x, y); await wait(300)
  await wait(7000)
  assert.equal(await evaluate("document.querySelector(" + JSON.stringify(buttonOf('Lamp A')) + ").disabled"), false, 'The periodic re-render re-enabled the button')
  assert.equal(await commands(), 2, 'Re-enabling a button under a parked pointer switches nothing')
  await move(5, 5); await wait(200)

  // Touch never starts a dwell.
  ;[x, y] = await center(buttonOf('Lamp B'))
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await wait(2000)
  assert.equal(await arming('Lamp B'), false, 'Touch does not arm a dwell')
  await send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })

  // Room button: one explicit click switches only the lights that match, as plain on/off commands, and dwell never does it.
  const before = await commands()
  assert.equal(await evaluate("(()=>{const b=document.querySelector('#room-control-0');if(!b||b.disabled)return false;b.click();return true})()"), true, 'Room button is available')
  await wait(1200)
  assert.equal(await commands(), before + 1, 'Room button switched exactly the one matching light')
  const roomSent = await evaluate("window.__log.filter(e=>e.op==='command').pop().input")
  assert.deepEqual(roomSent, { entityId: 'light.a', on: false })
  assert.equal(await evaluate("document.querySelector('#room-control-0').classList.contains('dwell-arming')"), false, 'The room button never dwells')

  assert.deepEqual(errors, [], 'Browser exceptions')
  assert.deepEqual(external, [], 'Unexpected external browser requests')
  console.log('Accessibility smoke passed: opt-in settings saved via bridge, large targets, restore after reload, dwell cancel, single activation, no repeat, no touch dwell. Commands sent to the fake bridge: ' + (await commands()))
} finally {
  if (ws) ws.close()
  chrome.kill()
  server.close()
}
