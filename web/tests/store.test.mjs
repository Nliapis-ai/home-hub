import test from 'node:test';
import assert from 'node:assert/strict';
import { HubStore } from '../store.js';
const devices = { lights: [{ id: 'light.example', name: 'Example', available: true, state: 'off', on: false }], areas: [] };
function setup() {
  const bridge = { available: true, calls: [], reset() {}, async request(op, payload) {
    this.calls.push({ op, payload });
    if (op === 'config' || op === 'connect') return { configured: true, selectedIds: ['light.example'], url: 'https://example.invalid' };
    if (op === 'devices') return devices;
    if (op === 'saveSelection') return { selectedIds: payload.entityIds };
    return {};
  } };
  return { bridge, store: new HubStore(bridge, null, () => 100000) };
}
test('config, connecting, selection including zero and read-only polling never command', async () => {
  const { store, bridge } = setup();
  await store.init(); await store.refresh(); await store.saveSelection([]);
  assert.deepEqual(store.state.selectedIds, []); assert.equal(store.state.view, 'dashboard');
  await store.connect('https://example.invalid', 'transient-token', false);
  assert.equal(bridge.calls.filter(c => c.op === 'command').length, 0);
  assert.equal(JSON.stringify(store.state).includes('transient-token'), false);
});
test('only explicit eligible command invokes native, and refresh supplies actual state', async () => {
  const { store, bridge } = setup(); await store.init();
  await store.command('light.other'); assert.equal(bridge.calls.filter(c => c.op === 'command').length, 0);
  await store.command('light.example');
  const calls = bridge.calls.filter(c => c.op === 'command');
  assert.equal(calls.length, 1); assert.deepEqual(calls[0].payload, { entityId: 'light.example', on: true });
  assert.equal(store.state.lights[0].on, false); assert.equal(store.state.pending, null);
  store.state.failed = true; await store.command('light.example'); assert.equal(bridge.calls.filter(c => c.op === 'command').length, 1);
});
test('unknown outcome stays locked through failed refresh; never retries command', async () => {
  const { store, bridge } = setup(); await store.init();
  const request = bridge.request.bind(bridge); let failReads = true;
  bridge.request = async function (op, payload) {
    if (op === 'command') { this.calls.push({ op, payload }); throw new Error('UNKNOWN_OUTCOME'); }
    if (op === 'devices' && failReads) throw new Error('NETWORK_ERROR');
    return request(op, payload);
  };
  await store.command('light.example'); assert.equal(store.state.pending.phase, 'checking');
  assert.equal(store.state.message, 'CHECKING'); await store.command('light.example');
  assert.equal(bridge.calls.filter(c => c.op === 'command').length, 1);
  failReads = false; await store.refresh(); assert.equal(store.state.pending, null);
  assert.equal(store.state.message, 'RESULT_CHECKED');
});
test('poll started while sending cannot clear unknown-outcome lock', async () => {
  const { store, bridge } = setup(); await store.init();
  let resolveCommand; let resolvePoll; let resolveCheck;
  bridge.request = (op) => new Promise(resolve => {
    if (op === 'command') resolveCommand = resolve;
    else if (!resolvePoll) resolvePoll = resolve;
    else resolveCheck = resolve;
  });
  const command = store.command('light.example'); const poll = store.refresh();
  resolveCommand({}); await Promise.resolve();
  resolvePoll(devices); await poll;
  assert.equal(store.state.pending.phase, 'checking');
  resolveCheck(devices); await command; assert.equal(store.state.pending, null);
});
test('explicit brightness and RGB dispatch exactly one allowlisted command each', async () => {
  const { store, bridge } = setup(); await store.init();
  store.state.lights[0].supportedColorModes = ['rgb'];
  await store.command('light.example', { on: true, brightness: 128 });
  store.state.lights[0].supportedColorModes = ['hs'];
  await store.command('light.example', { on: true, rgb: [0, 128, 255] });
  assert.deepEqual(bridge.calls.filter(c => c.op === 'command').map(c => c.payload), [
    { entityId: 'light.example', on: true, brightness: 128 }, { entityId: 'light.example', on: true, rgb: [0, 128, 255] }
  ]);
  assert.equal(store.state.lights[0].on, false); assert.equal(store.state.pending, null);
});
test('unsupported, malformed, off-with-settings and arbitrary command data never dispatch', async () => {
  const { store, bridge } = setup(); await store.init();
  for (const modes of [[], ['onoff'], ['future']]) {
    store.state.lights[0].supportedColorModes = modes;
    await store.command('light.example', { on: true, brightness: 128 });
    await store.command('light.example', { on: true, rgb: [1, 2, 3] });
  }
  store.state.lights[0].supportedColorModes = ['color_temp'];
  await store.command('light.example', { on: true, rgb: [1, 2, 3] });
  store.state.lights[0].supportedColorModes = ['rgb'];
  for (const brightness of [0, -1, 256, 1.5, '1', NaN, Infinity, null]) await store.command('light.example', { on: true, brightness });
  for (const rgb of [null, 'red', [], new Array(3), [0, 1], [0, 1, 2, 3], [-1, 0, 0], [256, 0, 0], [1.5, 0, 0], [NaN, 0, 0], [Infinity, 0, 0], ['1', 0, 0]]) await store.command('light.example', { on: true, rgb });
  for (const action of [{ on: false, brightness: 1 }, { on: false, rgb: [1, 2, 3] }, { brightness: 128 }, { on: true, service: 'anything' }, { on: true, entityId: 'light.other' }, { on: true, brightness: 1, rgb: [0, 0, 0] }]) await store.command('light.example', action);
  assert.equal(bridge.calls.filter(c => c.op === 'command').length, 0);
  assert.equal(store.state.pending, null);
});
test('latest capabilities are rechecked immediately before dispatch', async () => {
  const { store, bridge } = setup(); await store.init();
  store.state.lights[0].supportedColorModes = ['rgb'];
  store.changed = () => { store.state.lights[0].supportedColorModes = ['onoff']; };
  await store.command('light.example', { on: true, brightness: 100 });
  store.state.lights[0].supportedColorModes = ['rgb'];
  await store.command('light.example', { on: true, rgb: [1, 2, 3] });
  assert.equal(bridge.calls.filter(c => c.op === 'command').length, 0); assert.equal(store.state.pending, null);
});
test('unknown outcome locks every action; failed refresh never retries', async () => {
  const { store, bridge } = setup(); await store.init();
  store.state.lights[0].supportedColorModes = ['rgb'];
  bridge.request = async function (op, payload) {
    this.calls.push({ op, payload }); throw new Error(op === 'command' ? 'UNKNOWN_OUTCOME' : 'NETWORK_ERROR');
  };
  await store.command('light.example', { on: true, rgb: [1, 2, 3] });
  await store.command('light.example', { on: true, brightness: 50 });
  await store.command('light.example', { on: true, rgb: [4, 5, 6] });
  await store.command('light.example');
  assert.equal(store.state.pending.phase, 'checking');
  assert.equal(bridge.calls.filter(c => c.op === 'command').length, 1);
});
test('new actions respect demo, stale, unknown, unavailable, pending and missing inventory locks', async () => {
  for (const extra of [{ demo: true }, { failed: true }, { updatedAt: 1 }, { busy: true }, { pending: {} }, { selectedIds: [] }]) {
    const { store, bridge } = setup(); await store.init();
    store.state.lights[0].supportedColorModes = ['rgb']; Object.assign(store.state, extra);
    await store.command('light.example', { on: true, brightness: 1 });
    await store.command('light.example', { on: true, rgb: [1, 2, 3] });
    assert.equal(bridge.calls.filter(c => c.op === 'command').length, 0);
  }
  for (const extra of [{ available: false }, { on: null }]) {
    const { store, bridge } = setup(); await store.init(); Object.assign(store.state.lights[0], extra, { supportedColorModes: ['rgb'] });
    await store.command('light.example', { on: true, brightness: 1 });
    await store.command('light.example', { on: true, rgb: [1, 2, 3] });
    store.state.lights = [];
    await store.command('light.example', { on: true, brightness: 1 });
    assert.equal(bridge.calls.filter(c => c.op === 'command').length, 0);
  }
});
test('late device discovery cannot repopulate a disconnected session', async () => {
  const { store, bridge } = setup(); await store.init();
  let resolveRead; const request = bridge.request.bind(bridge);
  bridge.request = (op, payload) => op === 'devices' ? new Promise(resolve => { resolveRead = resolve; }) : request(op, payload);
  const read = store.refresh(); await store.disconnect(); resolveRead(devices); await read;
  assert.equal(store.state.configured, false); assert.deepEqual(store.state.lights, []);
});
test('demo is explicit, in-memory and read-only; makes no native requests', async () => {
  const { store, bridge } = setup(); bridge.available = false; store.demo(); await store.refresh();
  await store.saveSelection(['light.sample_one']); await store.command('light.sample_one'); await store.disconnect();
  assert.equal(bridge.calls.length, 0); assert.equal(store.state.demo, false);
});
