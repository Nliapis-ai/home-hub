import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeReadings, readingText } from '../model.js';
import { renderReadings, renderReadingSelection } from '../readings.js';
import { HubStore } from '../store.js';

const power = { id: 'sensor.power', name: 'Power', domain: 'sensor', deviceClass: 'power', state: '0', unit: 'W', available: true, areaId: 'a', areaName: 'Room' };
const energy = { ...power, id: 'sensor.energy', name: 'Energy', deviceClass: 'energy', state: '12.3', unit: 'kWh' };
const outlet = { id: 'switch.outlet', name: 'Outlet', domain: 'switch', state: 'off', available: true, areaId: 'a', areaName: 'Room' };
const data = { lights: [], readings: [outlet, power, energy] };
const t = key => key;
function fixture() {
  let selectedReadingIds = ['sensor.power'];
  const bridge = { available: true, calls: [], reset() {}, async request(op, payload) {
    this.calls.push({ op, payload });
    if (op === 'config' || op === 'connect') return { configured: true, selectedIds: [], selectedReadingIds };
    if (op === 'devices') return data;
    if (op === 'saveSelection') {
      if (payload.readingIds !== undefined) selectedReadingIds = payload.readingIds.slice();
      return { selectedIds: payload.entityIds, selectedReadingIds };
    }
    return {};
  } };
  return { bridge, store: new HubStore(bridge, null, () => 100000) };
}
// Minimal DOM double: exercises component handlers and text, not layout/accessibility APIs.
function create(tag, cls, text) {
  return { tag, className: cls, textContent: text, children: [], classList: { add() {} },
    appendChild(child) { this.children.push(child); }, querySelector() { return this.children[0]; }
  };
}
function flatten(node) { return [node, ...node.children.flatMap(flatten)]; }
function text(node) { return flatten(node).map(n => n.textContent || '').join('|'); }
function check(label, checked, change, id) {
  const node = create('label', '', label); node.change = change; node.id = id;
  const input = create('input'); input.checked = checked; node.appendChild(input); return node;
}

test('readings restrict entities/domains/classes and support optional old responses', () => {
  assert.deepEqual(normalizeReadings({ lights: [] }), []);
  const readings = normalizeReadings({ readings: [power, outlet, energy, power,
    { ...power, id: 'light.a' }, { ...power, id: 'switch.fake' },
    { ...power, id: 'sensor.temperature', deviceClass: 'temperature' },
    { ...outlet, id: 'sensor.fake' }, { ...outlet, id: 'switch.bad/path' }, { ...power, id: 'sensor.bad', domain: 'script' }
  ] });
  assert.deepEqual(readings.map(r => r.id), ['sensor.power', 'switch.outlet', 'sensor.energy']);
  assert.equal(readings[0].value, 0); assert.equal(readings[2].value, 12.3);
  assert.equal(readingText(readings[0], false, t), '0 W');
});
test('unknown, unavailable and invalid/nonfinite measurements never become zero', () => {
  for (const state of ['unknown', 'unavailable', '', ' ', 'NaN', 'Infinity', '-Infinity', '1e309', '12 W', '0x10']) {
    const [reading] = normalizeReadings({ readings: [{ ...power, state }] });
    assert.equal(reading.value, null, state); assert.notEqual(readingText(reading, false, t), '0 W');
  }
  const [unavailable] = normalizeReadings({ readings: [{ ...power, state: '0', available: false }] });
  assert.equal(unavailable.value, null); assert.equal(readingText(unavailable, false, t), 'unavailable');
  for (const state of ['-0.5', '0', '1e2']) {
    const [reading] = normalizeReadings({ readings: [{ ...power, state }] });
    assert.equal(reading.value, Number(state));
  }
});
test('read-only switch states are honest and units remain plain unconverted text', () => {
  for (const state of ['on', 'off', 'unknown', 'unavailable', 'unexpected']) {
    const [reading] = normalizeReadings({ readings: [{ ...outlet, state }] });
    assert.equal(readingText(reading, false, t), ['on', 'off', 'unavailable'].includes(state) ? state : 'unknown');
  }
  const [reading] = normalizeReadings({ readings: [{ ...energy, unit: '<unit>/month' }] });
  assert.equal(readingText(reading, false, t), '12.3 <unit>/month');
  assert.equal(readingText(reading, true, t), 'staleReading');
});
test('readings-only config, selection, polling and direct switch/sensor command attempts never command', async () => {
  const { store, bridge } = fixture(); await store.init();
  assert.deepEqual(store.state.lights, []); assert.equal(store.state.readings.length, 3);
  await store.saveSelection([], ['switch.outlet', 'sensor.power']);
  assert.equal(store.state.view, 'dashboard'); assert.deepEqual(store.state.selectedReadingIds, ['switch.outlet', 'sensor.power']);
  await store.saveSelection([]); assert.deepEqual(store.state.selectedReadingIds, ['switch.outlet', 'sensor.power']);
  await store.refresh();
  // Even injected light-list entries cannot bypass the explicit light domain gate.
  store.state.lights = [{ id: 'switch.outlet', on: false, available: true, supportedColorModes: ['rgb'] }];
  store.state.selectedIds = ['switch.outlet'];
  for (const id of ['switch.outlet', 'sensor.power']) {
    await store.command(id); await store.command(id, { on: true });
    await store.command(id, { on: true, brightness: 128 }); await store.command(id, { on: true, rgb: [0, 0, 0] });
  }
  assert.equal(bridge.calls.filter(c => c.op === 'command').length, 0);
  assert.deepEqual(bridge.calls.filter(c => c.op === 'saveSelection').map(c => c.payload), [
    { entityIds: [], readingIds: ['switch.outlet', 'sensor.power'] }, { entityIds: [] }
  ]);
});
test('old configs/fakes work; demo is explicit; reconnect and Forget clear reading state', async () => {
  const { store, bridge } = fixture();
  store.applyConfig({ configured: true, selectedIds: [] }); assert.deepEqual(store.state.selectedReadingIds, []);
  const original = bridge.request.bind(bridge);
  bridge.request = async (op, payload) => op === 'devices' ? { lights: [] } : original(op, payload);
  await store.init(); assert.deepEqual(store.state.readings, []);
  store.demo(); assert.equal(store.state.readings.length, 3);
  await store.saveSelection([], []); assert.deepEqual(store.state.selectedReadingIds, []);
  const connect = store.connect('https://example.invalid', 'transient', false);
  assert.deepEqual(store.state.readings, []); assert.deepEqual(store.state.selectedReadingIds, []); await connect;
  await store.disconnect(); assert.deepEqual(store.state.readings, []); assert.deepEqual(store.state.selectedReadingIds, []);
  assert.equal(bridge.calls.filter(c => c.op === 'command').length, 0);
});
test('late reading discovery cannot repopulate a switched or forgotten session', async () => {
  const { store, bridge } = fixture(); await store.init();
  const original = bridge.request.bind(bridge); let resolveRead;
  bridge.request = (op, payload) => op === 'devices' ? new Promise(resolve => { resolveRead = resolve; }) : original(op, payload);
  const read = store.refresh(); await store.disconnect(); resolveRead(data); await read;
  assert.deepEqual(store.state.readings, []); assert.deepEqual(store.state.selectedReadingIds, []);
});
test('readings-only dashboard renders text without controls; stale numeric readings disappear', async () => {
  const { store } = fixture(); await store.init();
  store.state.selectedReadingIds = ['switch.outlet', 'sensor.power', 'sensor.energy', 'sensor.missing'];
  for (const now of [100001, 130001]) {
    const main = create('main'); renderReadings(main, { state: store.state, create, t, now });
    assert.equal(flatten(main).some(n => ['button', 'input', 'a'].includes(n.tag)), false);
    assert.ok(text(main).includes('readOnly')); assert.ok(text(main).includes('missingReadings'));
    assert.equal(text(main).includes('0 W'), now === 100001);
    assert.equal(text(main).includes('12.3 kWh'), now === 100001);
    assert.equal(text(main).includes('staleReading'), now !== 100001);
  }
  const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  assert.ok(app.includes('if (!selected.length && !state.selectedReadingIds.length)'));
  assert.ok(app.includes('renderReadings(main,'));
});
test('per-area/individual reading selection and missing removal only edit the draft', () => {
  const state = { readings: normalizeReadings(data) }; const draft = new Set(['sensor.missing']);
  let renders = 0; const main = create('main');
  renderReadingSelection(main, draft, { state, create, check, t, render: () => renders++, showSwitches: true, setShowSwitches() {} });
  const area = flatten(main).find(n => n.id === 'reading-area-0'); area.change(true);
  assert.deepEqual([...draft], ['sensor.missing', 'sensor.power', 'sensor.energy', 'switch.outlet']);
  flatten(main).find(n => n.id === 'reading-check-0-0').change(false);
  assert.equal(draft.has('sensor.power'), false);
  flatten(main).find(n => n.id === 'missing-reading-0').change(false);
  assert.equal(draft.has('sensor.missing'), false); assert.equal(renders, 3);
  assert.equal(flatten(main).some(n => n.tag === 'button'), false);
});
