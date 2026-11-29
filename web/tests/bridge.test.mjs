import test from 'node:test';
import assert from 'node:assert/strict';
import { Bridge, safeError } from '../bridge.js';
function host() {
  const target = new EventTarget(); target.calls = [];
  target.HomeHub = { request: (...args) => target.calls.push(args) };
  target.reply = detail => { const event = new Event('hubresponse'); event.detail = detail; target.dispatchEvent(event); };
  return target;
}
test('correlation IDs, sanitized errors, out-of-order replies', async () => {
  const h = host(); const bridge = new Bridge(h, 1000);
  const a = bridge.request('config'); const b = bridge.request('devices');
  assert.notEqual(h.calls[0][0], h.calls[1][0]);
  h.reply({ id: h.calls[1][0], ok: true, data: { lights: [] } });
  h.reply({ id: h.calls[0][0], ok: false, error: { code: 'UNAUTHORIZED', message: 'secret token' } });
  await assert.rejects(a, { message: 'UNAUTHORIZED' }); assert.deepEqual(await b, { lights: [] });
  assert.equal(safeError('Bearer secret'), 'REQUEST_FAILED');
  bridge.destroy();
});
test('command timeout is unknown outcome; late response ignored', async () => {
  const h = host(); const bridge = new Bridge(h, 8);
  const command = bridge.request('command', { entityId: 'light.example', on: true });
  await assert.rejects(command, { message: 'UNKNOWN_OUTCOME' });
  h.reply({ id: h.calls[0][0], ok: true, data: {} });
  assert.equal(bridge.pending.size, 0); assert.equal(h.calls.length, 1); bridge.destroy();
});
test('session reset rejects pending and old replies cannot satisfy new requests', async () => {
  const h = host(); const bridge = new Bridge(h, 1000);
  const old = bridge.request('devices'); const rejected = assert.rejects(old, { message: 'SESSION_CHANGED' });
  bridge.reset(); await rejected;
  const current = bridge.request('config');
  h.reply({ id: h.calls[0][0], ok: true, data: { configured: true } });
  assert.equal(bridge.pending.size, 1);
  h.reply({ id: h.calls[1][0], ok: true, data: { configured: false } });
  assert.equal((await current).configured, false); bridge.destroy();
});
test('missing bridge and synchronous command failure fail safely', async () => {
  const h = new EventTarget(); const bridge = new Bridge(h, 1000);
  await assert.rejects(bridge.request('config'), { message: 'NO_BRIDGE' });
  h.HomeHub = { request() { throw new Error('sensitive'); } };
  await assert.rejects(bridge.request('command'), { message: 'UNKNOWN_OUTCOME' }); bridge.destroy();
});
