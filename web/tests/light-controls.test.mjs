import test from 'node:test';
import assert from 'node:assert/strict';
import { LightDrafts, renderLightControls } from '../light-controls.js';

// Minimal DOM test double: verifies handlers and properties, not browser rendering.
function create(tag, cls, text) {
  return { tag, className: cls, textContent: text, children: [], events: {}, attributes: {},
    appendChild(child) { this.children.push(child); },
    addEventListener(name, handler) { this.events[name] = handler; },
    setAttribute(name, value) { this.attributes[name] = value; }
  };
}
function button(label, action, cls, disabled) {
  const node = create('button', cls, label); node.disabled = !!disabled; node.events.click = action; return node;
}
const light = { id: 'light.a', on: false, available: true, brightness: 128, supportedColorModes: ['rgb'] };
const state = { configured: true, updatedAt: 1000 };
function setup(extra = {}, device = light) {
  const drafts = new LightDrafts(); drafts.sync(1, [device], [device.id]); const draft = drafts.get(device);
  const calls = [];
  const context = { create, button, t: key => key, state: { ...state, ...extra }, now: 2000, command: (...args) => calls.push(args) };
  return { drafts, draft, calls, context, section: renderLightControls(device, draft, context) };
}
test('opening and editing drafts send nothing; each Apply sends one exact explicit action', () => {
  const { draft, calls, section, context } = setup();
  const [more, panel] = section.children;
  assert.equal(panel.hidden, true); more.events.click(); assert.equal(panel.hidden, false);
  assert.equal(more.attributes['aria-expanded'], 'true');
  const [, brightnessLabel, applyBrightness, colorLabel, applyColor] = panel.children;
  const slider = brightnessLabel.children[1]; slider.value = '50'; slider.events.input();
  const color = colorLabel.children[0]; color.value = '#0180ff'; color.events.input();
  assert.deepEqual(calls, []);
  const rerender = renderLightControls(light, draft, context);
  assert.equal(rerender.children[1].hidden, false);
  assert.equal(rerender.children[1].children[1].children[1].value, '50');
  assert.equal(rerender.children[1].children[3].children[0].value, '#0180ff');
  applyBrightness.events.click(); applyColor.events.click();
  assert.deepEqual(calls, [['light.a', { on: true, brightness: 128 }], ['light.a', { on: true, rgb: [1, 128, 255] }]]);
  slider.value = '0'; slider.events.input(); assert.equal(applyBrightness.disabled, true);
  applyBrightness.events.click(); assert.equal(calls.length, 2);
});
test('capabilities disclose only supported controls and all unsafe states disable controls', () => {
  for (const supportedColorModes of [[], ['onoff'], ['future']]) assert.equal(setup({}, { ...light, supportedColorModes }).section, null);
  const brightnessOnly = setup({}, { ...light, supportedColorModes: ['white'] }).section;
  assert.equal(brightnessOnly.children[1].children.length, 3);
  for (const extra of [{ demo: true }, { busy: true }, { failed: true }, { pending: { phase: 'checking' } }, { updatedAt: 0 }]) {
    const { section } = setup(extra); assert.equal(section.children[0].disabled, true);
    const panel = section.children[1]; assert.equal(panel.disabled, true);
    assert.equal(panel.children[1].children[1].disabled, true);
    assert.equal(panel.children[2].disabled, true);
    assert.equal(panel.children[3].children[0].disabled, true);
    assert.equal(panel.children[4].disabled, true);
  }
  for (const device of [{ ...light, available: false }, { ...light, on: null }]) assert.equal(setup({}, device).section.children[1].disabled, true);
});
test('drafts survive readonly rerenders, but are discarded on removal, deselection or session switch', () => {
  const drafts = new LightDrafts(); drafts.sync(1, [light], [light.id]);
  const initial = drafts.get(light); initial.open = true; initial.brightness = 42; initial.color = '#123456';
  drafts.sync(1, [{ ...light, brightness: 255 }], [light.id]); assert.equal(drafts.get(light), initial);
  drafts.sync(1, [], [light.id]); assert.notEqual(drafts.get(light), initial);
  const removed = drafts.get(light); drafts.sync(1, [light], []); assert.notEqual(drafts.get(light), removed);
  const deselected = drafts.get(light); drafts.sync(2, [light], [light.id]); assert.notEqual(drafts.get(light), deselected);
});
