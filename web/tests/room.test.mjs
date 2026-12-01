import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { HubStore } from '../store.js';
// A fake bridge whose lights follow commands unless listed in `stuck` (command accepted but state unchanged) or `fail`.
function setup({ stuck = [], fail = [], states = { 'light.a': true, 'light.b': true, 'light.c': false, 'light.d': true } } = {}) {
  const on = { ...states };
  const bridge = { available: true, calls: [], reset() {}, async request(op, payload) {
    this.calls.push({ op, payload });
    if (op === 'config') return { configured: true, selectedIds: ['light.a', 'light.b', 'light.c', 'light.x'], url: 'https://example.invalid' };
    if (op === 'devices') return { areas: [], lights: Object.keys(on).map(id => ({ id, name: id, available: true, on: on[id], state: on[id] ? 'on' : 'off' })) };
    if (op === 'command') {
      if (fail.includes(payload.entityId)) throw new Error('COMMAND_FAILED');
      if (!stuck.includes(payload.entityId)) on[payload.entityId] = payload.on;
    }
    return {};
  } };
  return { bridge, store: new HubStore(bridge, null, () => 100000), on };
}
const commands = bridge => bridge.calls.filter(c => c.op === 'command').map(c => c.payload);
test('room off sends one explicit off per eligible selected light, in order, and unlocks afterwards', async () => {
  const { store, bridge, on } = setup(); await store.init();
  await store.setRoom(['light.a', 'light.b', 'light.c', 'light.d', 'light.a', 'light.nope'], false);
  assert.deepEqual(commands(bridge), [{ entityId: 'light.a', on: false }, { entityId: 'light.b', on: false }]);
  assert.equal(on['light.c'], false); assert.equal(store.state.batch, false); assert.equal(store.state.pending, null);
});
test('room on only targets lights that are off', async () => {
  const { store, bridge } = setup(); await store.init();
  await store.setRoom(['light.a', 'light.c'], true);
  assert.deepEqual(commands(bridge), [{ entityId: 'light.c', on: true }]);
});
test('stops at the first light that does not reach the requested state and never retries', async () => {
  const { store, bridge } = setup({ stuck: ['light.a'] }); await store.init();
  await store.setRoom(['light.a', 'light.b'], false);
  assert.deepEqual(commands(bridge), [{ entityId: 'light.a', on: false }]);
  assert.equal(store.state.message, 'ROOM_STOPPED'); assert.equal(store.state.batch, false);
  const failing = setup({ fail: ['light.a'] }); await failing.store.init();
  await failing.store.setRoom(['light.a', 'light.b'], false);
  assert.equal(commands(failing.bridge).length, 1);
});
test('invalid input, stale data, demo and re-entrancy send nothing extra', async () => {
  const { store, bridge } = setup(); await store.init();
  await store.setRoom('light.a', false); await store.setRoom(['light.a'], 'off'); await store.setRoom([], false);
  store.state.failed = true; await store.setRoom(['light.a'], false); store.state.failed = false;
  assert.equal(commands(bridge).length, 0);
  const first = store.setRoom(['light.a', 'light.b'], false); const second = store.setRoom(['light.a', 'light.b'], false);
  await Promise.all([first, second]);
  assert.equal(commands(bridge).length, 2, 'A second tap during a batch is ignored');
  const demo = new HubStore({ available: false, reset() {}, async request() { throw new Error('NO'); } }, null, () => 1);
  demo.demo(); await demo.setRoom(['light.sample_one'], false);
});
test('single-light taps are locked while a batch is running; dwell and the room button stay separate', async () => {
  const { store } = setup(); await store.init();
  const running = store.setRoom(['light.a', 'light.b'], false);
  assert.equal(store.state.batch, true);
  await store.command('light.c'); // blocked by the batch lock
  await running;
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.equal((app.match(/store\.setRoom\(/g) || []).length, 1);
  const dwell = app.slice(app.indexOf('function attachDwell'), app.indexOf('function setPrefs'));
  assert.ok(!dwell.includes('setRoom'), 'dwell never switches a whole room');
});
