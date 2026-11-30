import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeReadings } from '../model.js';
import { renderReadings, renderReadingSelection, splitReadings, switchesShown } from '../readings.js';
import { translate } from '../i18n.js';

const base = { domain: 'sensor', deviceClass: 'power', state: '5', unit: 'W', available: true, areaId: 'a', areaName: 'Room' };
const sw = (n, area) => ({ id: 'switch.' + n, name: 'Sw ' + n, domain: 'switch', state: 'off', available: true, areaId: area || 'a', areaName: area ? 'Other' : 'Room' });
const pw = { ...base, id: 'sensor.power', name: 'Power' };
const en = { ...base, id: 'sensor.energy', name: 'Energy', deviceClass: 'energy', unit: 'kWh' };
// Discovery order deliberately puts switches first.
const mixed = normalizeReadings({ readings: [sw('x'), sw('y'), pw, en] });
const t = key => key;
function create(tag, cls, text) {
  return { tag, className: cls, textContent: text, children: [], classList: { add() {} },
    appendChild(child) { this.children.push(child); }, querySelector() { return this.children[0]; } };
}
function flatten(node) { return [node, ...node.children.flatMap(flatten)]; }
function text(node) { return flatten(node).map(n => n.textContent || '').join('|'); }
function check(label, checked, change, id) {
  const node = create('label', '', label); node.change = change; node.id = id;
  const input = create('input'); input.checked = checked; node.appendChild(input); return node;
}
function selection(readings, draft, showSwitches) {
  const main = create('main'); const log = { shown: [], renders: 0 };
  renderReadingSelection(main, draft, { state: { readings }, create, check, t, render: () => log.renders++,
    showSwitches, setShowSwitches: v => log.shown.push(v) });
  return { main, log };
}
const checks = main => flatten(main).filter(n => n.tag === 'label' && n.id && n.id.startsWith('reading-check-'));

test('helpers: split by domain and default filter with/without sensors', () => {
  const parts = splitReadings(mixed);
  assert.deepEqual(parts.sensors.map(r => r.id), ['sensor.power', 'sensor.energy']);
  assert.deepEqual(parts.switches.map(r => r.id), ['switch.x', 'switch.y']);
  assert.equal(switchesShown(mixed), false);
  assert.equal(switchesShown(normalizeReadings({ readings: [sw('x')] })), true);
  assert.equal(switchesShown(mixed, true), true); assert.equal(switchesShown([], false), false);
});
test('selection: switches hidden by default when sensors exist, count hint shown, nothing pre-checked', () => {
  const { main } = selection(mixed, new Set());
  assert.deepEqual(checks(main).map(n => n.textContent), ['Power', 'Energy']);
  assert.ok(text(main).includes('2 hiddenSwitches')); assert.equal(text(main).includes('switchStates'), false);
  assert.equal(flatten(main).filter(n => n.tag === 'input').some(n => n.checked), false);
  assert.equal(flatten(main).find(n => n.id === 'reading-show-switches').children[0].checked, false);
});
test('selection: with no sensors switches are shown and selectable; no toggle without switches', () => {
  const only = normalizeReadings({ readings: [sw('x'), sw('y')] });
  const { main } = selection(only, new Set());
  assert.deepEqual(checks(main).map(n => n.textContent), ['Sw x', 'Sw y']);
  assert.equal(text(main).includes('hiddenSwitches'), false);
  const none = selection(normalizeReadings({ readings: [pw] }), new Set()).main;
  assert.equal(flatten(none).some(n => n.id === 'reading-show-switches'), false);
});
test('selection: shown switches come after sensors under the sub-heading, only when area has switches', () => {
  const readings = normalizeReadings({ readings: [sw('x'), pw, { ...en, areaId: 'b', areaName: 'Two' }] });
  const { main } = selection(readings, new Set(), true);
  const nodes = flatten(main).filter(n => (n.id && n.id.startsWith('reading-check-')) || n.className === 'reading-subheading');
  assert.deepEqual(nodes.map(n => n.textContent), ['Power', 'switchStates', 'Sw x', 'Energy']);
});
test('toggle only calls the UI setter and re-renders; hidden selected switches stay in draft', () => {
  const draft = new Set(['switch.x', 'sensor.power']);
  const { main, log } = selection(mixed, draft);
  flatten(main).find(n => n.id === 'reading-show-switches').change(true);
  assert.deepEqual(log.shown, [true]); assert.equal(log.renders, 1);
  assert.deepEqual([...draft], ['switch.x', 'sensor.power']);
  assert.equal(flatten(main).some(n => n.tag === 'button'), false);
});
test('area check-all and indeterminate use visible rows only; hidden switches untouched', () => {
  const draft = new Set(['switch.x']);
  const { main } = selection(mixed, draft);
  const area = flatten(main).find(n => n.id === 'reading-area-0');
  assert.equal(area.children[0].checked, false); assert.equal(area.children[0].indeterminate, false);
  area.change(true);
  assert.deepEqual([...draft].sort(), ['sensor.energy', 'sensor.power', 'switch.x']);
  const again = selection(mixed, draft).main;
  assert.equal(flatten(again).find(n => n.id === 'reading-area-0').children[0].checked, true);
  flatten(again).find(n => n.id === 'reading-area-0').change(false);
  assert.deepEqual([...draft], ['switch.x']);
  const part = selection(mixed, new Set(['sensor.power'])).main;
  const input = flatten(part).find(n => n.id === 'reading-area-0').children[0];
  assert.equal(input.indeterminate, true); assert.equal(input.checked, false);
});
test('area with only hidden switches is not listed but stays selected', () => {
  const readings = normalizeReadings({ readings: [pw, sw('z', 'b')] });
  const draft = new Set(['switch.z']);
  const { main } = selection(readings, draft);
  assert.equal(flatten(main).some(n => n.id === 'reading-area-1'), false);
  assert.ok(text(main).includes('1 hiddenSwitchOne')); assert.ok(draft.has('switch.z'));
});
test('dashboard: selected switches render after sensors under sub-heading; none without switches', () => {
  const state = { readings: mixed, selectedReadingIds: ['switch.x', 'sensor.energy', 'sensor.power'], demo: true };
  const main = create('main'); renderReadings(main, { state, create, t, now: 1 });
  const rows = flatten(main).filter(n => n.className === 'reading-subheading' || n.tag === 'strong');
  assert.deepEqual(rows.map(n => n.textContent), ['Power', 'Energy', 'switchStates', 'Sw x']);
  const none = create('main');
  renderReadings(none, { state: { ...state, selectedReadingIds: ['sensor.power'] }, create, t, now: 1 });
  assert.equal(text(none).includes('switchStates'), false);
  assert.equal(flatten(main).some(n => ['button', 'input', 'a'].includes(n.tag)), false);
});
test('strings exist in both languages and touched served files avoid Chrome 70 unsafe syntax', async () => {
  assert.equal(translate('en', 'switchStates'), 'Switch states (read only)');
  assert.equal(translate('el', 'switchStates'), 'Καταστάσεις διακοπτών (μόνο ανάγνωση)');
  assert.equal(translate('en', 'showSwitches'), 'Show switches'); assert.equal(translate('el', 'showSwitches'), 'Εμφάνιση διακοπτών');
  for (const file of ['readings.js', 'app.js', 'i18n.js']) {
    const src = await readFile(new URL('../' + file, import.meta.url), 'utf8');
    assert.equal(/\?\.[a-zA-Z_(\[]|\?\?/.test(src.replace(/'(?:[^'\\\n]|\\.)*'/g, "''")), false, file);
    assert.equal(/\bclass\s+\w+/.test(src.replace(/'(?:[^'\\\n]|\\.)*'/g, "''")), false, file);
  }
});
