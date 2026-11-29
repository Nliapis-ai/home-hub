import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDevices, counts, groups, isStale, canCommand, validateEndpoint, supportsBrightness, supportsRgb } from '../model.js';
test('fresh and zero selections have honest counts', () => {
  const lights = normalizeDevices({ lights: [{ id: 'light.a', available: true, on: true, state: 'on' }, { id: 'light.b', available: false, on: false, state: 'unavailable' }] });
  assert.deepEqual(counts(lights, []), { selected: 0, discovered: 0, available: 0, on: 0, unavailable: 0, missing: 0 });
  assert.deepEqual(counts(lights, ['light.a', 'light.b', 'light.missing']), { selected: 3, discovered: 2, available: 1, on: 1, unavailable: 1, missing: 1 });
  assert.equal(lights[1].on, null);
});
test('arbitrary rooms, unassigned, unknown and duplicate entities', () => {
  const lights = normalizeDevices({ areas: [{ id: 'random', name: '<unsafe>' }], lights: [
    { id: 'light.a', areaId: 'random', areaName: 'fallback', state: 'on', on: true, available: true },
    { id: 'light.b', state: 'unknown', on: false, available: true },
    { id: 'light.a', available: false }, { id: 'switch.ignore' }
  ] });
  assert.equal(lights.length, 2); assert.equal(groups(lights)[0].name, '<unsafe>');
  assert.equal(groups(lights)[1].id, ''); assert.equal(lights[1].on, null);
});
test('commands require freshness, known available state and no pending work', () => {
  const state = { configured: true, updatedAt: 1000, failed: false };
  const light = { available: true, on: true };
  assert.equal(canCommand(state, light, 2000), true);
  assert.equal(isStale(state, 31001), true);
  assert.equal(canCommand(state, light, 31001), false);
  for (const extra of [{ failed: true }, { pending: {} }, { busy: true }, { demo: true }, { updatedAt: 0 }]) assert.equal(canCommand({ ...state, ...extra }, light, 2000), false);
  assert.equal(canCommand(state, { available: false, on: null }, 2000), false);
});
test('known capabilities only; normalized brightness is an integer or null', () => {
  const modes = ['brightness', 'color_temp', 'hs', 'xy', 'rgb', 'rgbw', 'rgbww', 'white', 'onoff'];
  for (const mode of modes) {
    const [light] = normalizeDevices({ lights: [{ id: 'light.a', supportedColorModes: [mode, mode, 'future', null, 1], brightness: 128 }] });
    assert.deepEqual(light.supportedColorModes, [mode]);
    assert.equal(supportsBrightness(light), mode !== 'onoff');
    assert.equal(supportsRgb(light), ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'].includes(mode));
    assert.equal(light.brightness, 128);
  }
  for (const modes of [undefined, null, 'rgb', ['future'], [null, {}]]) {
    const [light] = normalizeDevices({ lights: [{ id: 'light.a', supportedColorModes: modes }] });
    assert.deepEqual(light.supportedColorModes, []);
    assert.equal(supportsBrightness(light), false); assert.equal(supportsRgb(light), false);
  }
  for (const brightness of [undefined, null, -1, 256, 1.5, '128', NaN, Infinity, 0, 255]) {
    const [light] = normalizeDevices({ lights: [{ id: 'light.a', brightness }] });
    assert.equal(light.brightness, brightness === 0 || brightness === 255 ? brightness : null);
  }
});
test('HTTPS recommended; explicit private-LAN HTTP only', () => {
  assert.equal(validateEndpoint('https://example.invalid:8123/', false), 'https://example.invalid:8123');
  assert.equal(validateEndpoint('http://192.168.1.2:8123', true), 'http://192.168.1.2:8123');
  assert.equal(validateEndpoint('http://assistant.local:8123', true), 'http://assistant.local:8123');
  for (const url of ['http://192.168.1.2', 'http://example.invalid', 'https://user:secret@example.invalid', 'https://example.invalid/path', 'javascript:alert(1)']) assert.throws(() => validateEndpoint(url, false));
  assert.throws(() => validateEndpoint('http://8.8.8.8', true));
});
