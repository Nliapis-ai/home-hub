import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const serial = process.argv[2]
const host = process.argv[3]
assert(serial && host && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host), 'Provide exact tablet serial and private PC interface IPv4')
const pkg = 'org.homehub.dashboard'
const adb = (...args) => execFileSync(process.env.ADB || 'adb', ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000 }).trim()
assert(/mWakefulness=Awake/.test(adb('shell', 'dumpsys power')), 'Test tablet is asleep; wake it explicitly before running (no settings change is performed).')
const token = randomBytes(24).toString('hex')
let on = false
let brightness = 128
let discoveryFails = false
let verifyDelayMs = 0
let verificationHits = 0
const calls = []
const payloads = []
const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json')
  if (req.headers.authorization !== 'Bearer ' + token) { res.writeHead(401); res.end('{}'); return }
  let body = ''
  for await (const part of req) { body += part; if (body.length > 65536) { res.writeHead(413); res.end('{}'); return } }
  if (req.method === 'GET' && req.url === '/api/') { verificationHits++; if (verifyDelayMs) await wait(verifyDelayMs); res.end(JSON.stringify({ message: 'API running.' })); return }
  if (req.method === 'POST' && req.url === '/api/template') {
    if (discoveryFails) { res.writeHead(503); res.end('{}'); return }
    res.end(JSON.stringify({ lights: [
      { id: 'light.fixture', name: 'Synthetic test lamp', state: on ? 'on' : 'off', available: true, on, brightness: on ? brightness : null, supportedColorModes: ['rgb'], areaId: 'fixture-room', areaName: 'Synthetic room' },
      { id: 'light.unavailable', name: 'Synthetic missing lamp', state: 'unavailable', available: false, on: false, brightness: null, supportedColorModes: ['onoff'], areaId: 'fixture-room', areaName: 'Synthetic room' }
    ], readings: [
      { id: 'switch.fixture', name: 'Synthetic outlet', domain: 'switch', deviceClass: 'outlet', state: 'on', unit: '', available: true, areaId: 'fixture-room', areaName: 'Synthetic room' },
      { id: 'sensor.power', name: 'Synthetic zero power', domain: 'sensor', deviceClass: 'power', state: '0', unit: 'W', available: true, areaId: 'fixture-room', areaName: 'Synthetic room' },
      { id: 'sensor.energy', name: 'Synthetic energy', domain: 'sensor', deviceClass: 'energy', state: '2.75', unit: 'kWh', available: true, areaId: 'fixture-room', areaName: 'Synthetic room' },
      { id: 'sensor.unknown', name: 'Synthetic unknown reading', domain: 'sensor', deviceClass: 'power', state: 'unknown', unit: 'W', available: false, areaId: 'fixture-room', areaName: 'Synthetic room' }
    ] })); return
  }
  if (req.method === 'POST' && /^\/api\/services\/light\/turn_(on|off)$/.test(req.url)) {
    const payload = JSON.parse(body)
    if (payload.entity_id !== 'light.fixture') { res.writeHead(400); res.end('{}'); return }
    calls.push(req.url.endsWith('turn_on') ? 'turn_on' : 'turn_off'); payloads.push(payload); on = req.url.endsWith('turn_on')
    if (Number.isInteger(payload.brightness)) brightness = payload.brightness
    res.end('[]'); return
  }
  res.writeHead(404); res.end('{}')
})
server.requestTimeout = 10000
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, host, resolve) })
let ws, forward
try {
  adb('shell', 'am force-stop ' + pkg)
  adb('shell', 'am start -W -n ' + pkg + '/.MainActivity')
  const pid = adb('shell', 'pidof ' + pkg)
  assert(/^\d+$/.test(pid))
  forward = adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid)
  let page
  for (let i = 0; i < 80; i++) {
    try {
      const pages = await (await fetch('http://127.0.0.1:' + forward + '/json/list')).json()
      page = pages.find(p => p.url === 'https://appassets.androidplatform.net/index.html')
      if (page) break
    } catch {}
    await wait(100)
  }
  assert(page, 'Bundled Android page unavailable')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let sequence = 0
  const pending = new Map()
  ws.onmessage = event => { const message = JSON.parse(event.data); if (pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id) } }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout')) }, 15000)
    pending.set(id, m => { clearTimeout(timer); m.error ? reject(new Error('CDP error')) : resolve(m.result) })
    ws.send(JSON.stringify({ id, method, params }))
  })
  const ev = async expression => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error('Browser script failed')
    return r.result.value
  }
  const until = async (expression, label) => {
    for (let i = 0; i < 200; i++) { if (await ev(expression)) return; await wait(150) }
    throw new Error('Timed out: ' + label)
  }
  const click = async text => {
    assert(await ev('(()=>{const b=Array.from(document.querySelectorAll("button")).find(b=>b.textContent===' + JSON.stringify(text) + ');if(!b||b.disabled)return false;b.click();return true})()'), 'Missing button: ' + text)
  }
  await until("document.querySelector('#server-url') && !document.querySelector('#server-url').disabled", 'fresh onboarding')
  assert.equal(await ev("!!document.querySelector('#access-token')"), true)
  const endpoint = 'http://' + host + ':' + server.address().port
  const submit = async secret => {
    await ev('(()=>{document.querySelector("#server-url").value=' + JSON.stringify(endpoint) + ';document.querySelector("#access-token").value=' + JSON.stringify(secret) + ';const cb=document.querySelector("#insecure-http");cb.checked=true;cb.dispatchEvent(new Event("change",{bubbles:true}));document.querySelector("form").dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));return true})()')
  }
  await submit('invalid-synthetic-token')
  await until("document.querySelector('#server-url') && !document.querySelector('#server-url').disabled && !!document.querySelector('.notice')", 'invalid credentials reported')
  assert.equal(await ev("document.querySelector('#access-token').value"), '')
  assert.equal(calls.length, 0)
  await submit(token)
  await until("!!document.querySelector('#room-check-0')", 'native discovery')
  assert.equal(calls.length, 0, 'Connect/discovery must not command')
  await ev("document.querySelector('#room-check-0').click();document.querySelector('#reading-show-switches').click();document.querySelector('#reading-area-0').click();true")
  await click('Save & open dashboard')
  await until("document.querySelectorAll('.device:not(.reading-row)').length===2", 'saved dashboard')
  assert.equal(calls.length, 0, 'Save selection must not command')
  assert.equal(await ev("document.querySelectorAll('.device:not(.reading-row) > button:disabled').length"), 1, 'Unavailable disabled')
  assert.equal(await ev("document.querySelectorAll('.reading-row').length"), 4)
  assert.equal(await ev("document.querySelectorAll('.reading-row button').length"), 0, 'Readings have no command control')
  assert.deepEqual(await ev("Array.from(document.querySelectorAll('.reading-value')).map(n=>n.textContent)"), ['0 W', '2.75 kWh', 'Unknown', 'on'])
  await ev("document.querySelector('.device button:not(:disabled)').click();true")
  await until("!!document.querySelector('.device button.lit:not(:disabled)')", 'explicit command and confirming read')
  assert.deepEqual(calls, ['turn_on'])
  await click('More controls')
  await ev("(()=>{const r=document.querySelector('input[type=range]');r.value='40';r.dispatchEvent(new Event('input',{bubbles:true}));return true})()")
  await wait(200)
  assert.equal(calls.length, 1, 'Opening controls and editing slider must not command')
  await click('Apply brightness')
  await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Apply brightness' && !b.disabled)", 'brightness confirming read')
  assert.deepEqual(payloads[1], { entity_id: 'light.fixture', brightness: 102 })
  await ev("(()=>{const c=document.querySelector('input[type=color]');c.value='#123456';c.dispatchEvent(new Event('input',{bubbles:true}));return true})()")
  await wait(200)
  assert.equal(calls.length, 2, 'Editing color must not command')
  await click('Apply color')
  await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Apply color' && !b.disabled)", 'color confirming read')
  assert.deepEqual(payloads[2], { entity_id: 'light.fixture', rgb_color: [18, 52, 86] })
  assert.deepEqual(calls, ['turn_on', 'turn_on', 'turn_on'])
  const screenshot = await send('Page.captureScreenshot', { format: 'png' })
  await fs.mkdir(path.join(root, 'verification'), { recursive: true })
  await fs.writeFile(path.join(root, 'verification/native-dashboard.png'), Buffer.from(screenshot.data, 'base64'))
  await send('Page.reload')
  await until("document.querySelectorAll('.device:not(.reading-row)').length===2", 'selection persisted across reload')
  assert.deepEqual(calls, ['turn_on', 'turn_on', 'turn_on'], 'Reload must never replay command')
  const rpc = (operation, payload, id) => ev('new Promise((resolve,reject)=>{const id=' + JSON.stringify(id) + ';const t=setTimeout(()=>{window.removeEventListener("hubresponse",receive);reject(Error("native test timeout"))},10000);function receive(e){if(e.detail.id!==id)return;clearTimeout(t);window.removeEventListener("hubresponse",receive);resolve(e.detail)}window.addEventListener("hubresponse",receive);HomeHub.request(id,' + JSON.stringify(operation) + ',' + JSON.stringify(JSON.stringify(payload)) + ')})')
  const rejectedSwitch = await rpc('command', { entityId: 'switch.fixture', on: false }, 'test-switch-command-rejected')
  const rejectedSensor = await rpc('command', { entityId: 'sensor.power', on: true }, 'test-sensor-command-rejected')
  assert.equal(rejectedSwitch.ok, false, 'Native rejects switch command even if reading selected')
  assert.equal(rejectedSensor.ok, false, 'Native rejects sensor command')
  assert.equal(calls.length, 3)
  const priorHits = verificationHits
  verifyDelayMs = 500
  await ev('HomeHub.request("test-pending-connect","connect",' + JSON.stringify(JSON.stringify({ url: endpoint, token, allowInsecure: true })) + ');true')
  for (let i = 0; i < 50 && verificationHits === priorHits; i++) await wait(20)
  assert(verificationHits > priorHits, 'Delayed verification reached fixture')
  const canceled = await rpc('cancelConnect', { connectId: 'test-pending-connect' }, 'test-cancel-pending')
  assert.equal(canceled.ok, true)
  assert.equal(canceled.data.selectedIds.length, 2, 'Pending cancellation preserves prior selection')
  await wait(700)
  verifyDelayMs = 0
  const preserved = await rpc('config', {}, 'test-config-pending')
  assert.equal(preserved.data.selectedIds.length, 2, 'Late verification cannot overwrite prior selection')
  const committed = await rpc('connect', { url: endpoint, token, allowInsecure: true }, 'test-committed-connect')
  assert.equal(committed.ok, true)
  assert.equal(committed.data.selectedIds.length, 0)
  const rolledBack = await rpc('cancelConnect', { connectId: 'test-committed-connect' }, 'test-cancel-committed')
  assert.equal(rolledBack.ok, true)
  assert.equal(rolledBack.data.selectedIds.length, 2, 'Post-commit cancellation restores prior selection')
  assert.equal(rolledBack.data.selectedReadingIds.length, 4, 'Reading selections restore too')
  await send('Page.reload')
  await until("document.querySelectorAll('.device:not(.reading-row)').length===2", 'prior config after native rollback')
  assert.deepEqual(calls, ['turn_on', 'turn_on', 'turn_on'], 'Cancellation never commands or replays')
  await click('Edit lights & readings')
  await ev("document.querySelector('#room-check-0').click();true")
  await click('Save & open dashboard')
  await until("document.querySelectorAll('.device:not(.reading-row)').length===0 && document.querySelectorAll('.reading-row').length===4", 'readings-only dashboard')
  discoveryFails = true
  await click('Refresh')
  await until("!!document.querySelector('.status.stale')", 'failed refresh marks readings stale')
  assert.equal(await ev("Array.from(document.querySelectorAll('.reading-value')).some(n=>/0 W|2.75 kWh/.test(n.textContent))"), false, 'Stale sensor figures hidden')
  discoveryFails = false
  await click('Refresh')
  await until("Array.from(document.querySelectorAll('.reading-value')).some(n=>n.textContent==='0 W')", 'reading recovery')
  assert.equal(calls.length, 3, 'Read-only selection/error/recovery never commands')
  const readingShot = await send('Page.captureScreenshot', { format: 'png' })
  await fs.writeFile(path.join(root, 'verification/native-readings.png'), Buffer.from(readingShot.data, 'base64'))
  await click('Settings'); await click('Reconnect / change server'); await click('Try demo')
  await until("!!document.querySelector('#room-check-0')", 'demo selection')
  await click('Save & open dashboard'); await click('Settings'); await click('Forget connection')
  const confirmText = await ev("Array.from(document.querySelectorAll('.confirmation button')).map(b=>b.textContent)")
  assert(confirmText.length === 2, 'Forget requires confirmation')
  await ev("document.querySelector('.confirmation button.danger').click();true")
  await until("!!document.querySelector('#server-url')", 'forgot connection')
  await send('Page.reload')
  await until("document.querySelector('#server-url') && !document.querySelector('#server-url').disabled", 'forgot config persisted')
  assert.deepEqual(calls, ['turn_on', 'turn_on', 'turn_on'])
  await fs.writeFile(path.join(root, 'verification/native-smoke.json'), JSON.stringify({ syntheticOnly: true, authFailure: true, selectedLights: 2, selectedReadings: 4, readingsHaveNoControls: true, readingsOnlyDashboard: true, staleSensorFiguresHidden: true, readingRecovery: true, nativeNonLightCommandsRejected: true, selectionPersisted: true, unavailableDisabled: true, commands: calls, payloads, draftChangesSentNothing: true, pendingConnectCanceled: true, postCommitConnectionRolledBack: true, reloadDidNotReplay: true, disconnectPersisted: true }, null, 2))
  console.log('Native smoke passed: invalid auth, connect, discover, select, explicit synthetic command, reload and forget. No real HA or lights contacted.')
} finally {
  if (ws) ws.close()
  if (forward) adb('forward', '--remove', 'tcp:' + forward)
  server.close()
}
