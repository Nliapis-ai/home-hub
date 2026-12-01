import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DWELL_CHOICES, DEFAULT_PREFS, normalizePrefs, nextDwellMs, dwellPointer, DwellTracker } from '../accessibility.js';
import { translate } from '../i18n.js';

function fakeTimers() {
  let time = 0, next = 1; const jobs = new Map();
  return {
    set(fn, ms) { const id = next++; jobs.set(id, { fn, at: time + ms }); return id; },
    clear(id) { jobs.delete(id); },
    now() { return time; },
    advance(ms) {
      const target = time + ms;
      for (;;) {
        const due = [...jobs.entries()].filter(([, j]) => j.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break; jobs.delete(due[0]); time = due[1].at; due[1].fn();
      }
      time = target;
    },
    pending() { return jobs.size; }
  };
}
function ready(tracker, x, y) { tracker.move(x === undefined ? 0 : x, y === undefined ? 0 : y); return tracker; }
function hooks(log, name) { return { start: () => log.push(name + ':start'), cancel: () => log.push(name + ':cancel'), fire: () => log.push(name + ':fire') }; }

test('preferences default to everything off and reject anything that is not exact', () => {
  assert.deepEqual(DEFAULT_PREFS, { largeTargets: false, dwell: false, dwellMs: 1500 });
  assert.deepEqual(normalizePrefs(undefined), DEFAULT_PREFS);
  assert.deepEqual(normalizePrefs({ largeTargets: 'true', dwell: 1, dwellMs: '1500' }), DEFAULT_PREFS);
  assert.deepEqual(normalizePrefs({ largeTargets: true, dwell: true, dwellMs: 2000 }), { largeTargets: true, dwell: true, dwellMs: 2000 });
  for (const bad of [0, 999, 1501, 60000, -1500, NaN, Infinity, null]) assert.equal(normalizePrefs({ dwellMs: bad }).dwellMs, 1500);
});
test('dwell time cycles through the allowed choices only', () => {
  let value = 1000; const seen = [];
  for (let i = 0; i < DWELL_CHOICES.length; i++) { seen.push(value); value = nextDwellMs(value); }
  assert.deepEqual(seen, DWELL_CHOICES); assert.equal(value, 1000); assert.equal(nextDwellMs(777), DWELL_CHOICES[0]);
});
test('only a hovering pointer dwells; touch and unknown input never do', () => {
  assert.equal(dwellPointer({ pointerType: 'mouse' }), true); assert.equal(dwellPointer({ pointerType: 'pen' }), true);
  assert.equal(dwellPointer({ pointerType: 'touch' }), false); assert.equal(dwellPointer({}), false); assert.equal(dwellPointer(null), false);
});
test('a dwell fires exactly once after the full time and not before', () => {
  const timers = fakeTimers(), log = [], tracker = ready(new DwellTracker(timers));
  assert.equal(tracker.begin('a', 1500, hooks(log, 'a')), true);
  timers.advance(1499); assert.deepEqual(log, ['a:start']);
  timers.advance(1); assert.deepEqual(log, ['a:start', 'a:cancel', 'a:fire']);
  timers.advance(10000); assert.equal(log.filter(x => x === 'a:fire').length, 1);
});
test('leaving before the time cancels and never fires', () => {
  const timers = fakeTimers(), log = [], tracker = ready(new DwellTracker(timers));
  tracker.begin('a', 1500, hooks(log, 'a')); timers.advance(700); tracker.end('a'); timers.advance(5000);
  assert.deepEqual(log, ['a:start', 'a:cancel']); assert.equal(timers.pending(), 0);
});
test('a re-render cancels the dwell so nothing fires on a replaced button', () => {
  const timers = fakeTimers(), log = [], tracker = ready(new DwellTracker(timers));
  tracker.begin('a', 1500, hooks(log, 'a')); timers.advance(1000); tracker.cancel(); timers.advance(5000);
  assert.deepEqual(log, ['a:start', 'a:cancel']);
});
test('a light just activated cannot re-arm until the pointer leaves it, even after the cooldown', () => {
  const timers = fakeTimers(), log = [], tracker = ready(new DwellTracker(timers, 2000));
  tracker.begin('a', 1000, hooks(log, 'a')); timers.advance(1000);
  timers.advance(10000);
  assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), false);
  tracker.end('a'); tracker.move(100, 100);
  assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), true); timers.advance(1000);
  assert.equal(log.filter(x => x === 'a:fire').length, 2);
});
test('after any activation nothing can be armed during the cooldown', () => {
  const timers = fakeTimers(), log = [], tracker = ready(new DwellTracker(timers, 2000));
  tracker.begin('a', 1000, hooks(log, 'a')); timers.advance(1000);
  tracker.move(100, 0);
  timers.advance(1999); assert.equal(tracker.begin('b', 1000, hooks(log, 'b')), false);
  timers.advance(1); assert.equal(tracker.begin('b', 1000, hooks(log, 'b')), true);
});
test('moving to another target replaces the active dwell and only the new one fires', () => {
  const timers = fakeTimers(), log = [], tracker = ready(new DwellTracker(timers, 0));
  tracker.begin('a', 1500, hooks(log, 'a')); timers.advance(500); tracker.begin('b', 1500, hooks(log, 'b')); timers.advance(5000);
  assert.deepEqual(log, ['a:start', 'a:cancel', 'b:start', 'b:cancel', 'b:fire']);
});
test('re-entering the same target while it is arming does not restart or double-fire it', () => {
  const timers = fakeTimers(), log = [], tracker = ready(new DwellTracker(timers, 0));
  assert.equal(tracker.begin('a', 1500, hooks(log, 'a')), true); timers.advance(500);
  assert.equal(tracker.begin('a', 1500, hooks(log, 'a')), false); timers.advance(5000);
  assert.equal(log.filter(x => x === 'a:fire').length, 1);
});
test('every accessibility string exists in English and Greek', () => {
  for (const key of ['accessibility', 'largeTargets', 'dwell', 'dwellTime', 'dwellSeconds', 'dwellHint', 'prefsFailed']) {
    const en = translate('en', key), el = translate('el', key), fallback = translate('en', 'REQUEST_FAILED');
    assert.notEqual(en, fallback, key); assert.notEqual(el, fallback, key); assert.notEqual(en, el, key);
  }
});
test('app wiring keeps dwell behind the same gates as a tap and out of touch input', () => {
  const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const dwell = app.slice(app.indexOf('function attachDwell'), app.indexOf('function setPrefs'));
  assert.ok(dwell.includes('dwellPointer(event)') && dwell.includes('canCommand(store.state, current, Date.now())') && dwell.includes('node.isConnected'));
  assert.equal((dwell.match(/store\.command\(/g) || []).length, 1);
  assert.ok(!/\.command\(\w+,\s*\{/.test(dwell), 'dwell must only toggle, never send brightness or colour');
  assert.ok(app.includes('if (prefs.dwell) attachDwell(control, light.id)'));
  assert.equal((app.match(/attachDwell\(/g) || []).length, 2, 'only the light toggle button uses dwell');
  assert.equal((app.match(/if \(dwellTracker\.active\) return;/g) || []).length, 2, 'background refresh and re-render wait for a dwell in progress');
  assert.ok(app.includes('event.isTrusted') && app.includes('dwellTracker.invalidate();') && app.includes('dwellTracker.leaveWindow()'));
  assert.ok(app.includes('dwellTracker.invalidate();'));
});
test('default timers are wrapped (browsers throw Illegal invocation on a bare setTimeout method)', () => {
  const source = fs.readFileSync(new URL('../accessibility.js', import.meta.url), 'utf8');
  assert.ok(!/set:\s*setTimeout/.test(source) && !/clear:\s*clearTimeout/.test(source));
  const tracker = new DwellTracker(); tracker.move(1, 1); let fired = false;
  assert.equal(tracker.begin('x', 5, { fire: () => { fired = true; } }), true); tracker.end('x');
  assert.equal(fired, false);
});

test('nothing arms until the pointer really moves: not at start, not after a re-render', () => {
  const timers = fakeTimers(), log = [], tracker = new DwellTracker(timers, 0);
  assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), false);
  tracker.move(10, 10); assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), true);
  tracker.invalidate(); timers.advance(5000); assert.deepEqual(log, ['a:start', 'a:cancel']);
  assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), false, 'boundary event after a re-render must not arm');
  tracker.move(11, 10); assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), false, 'jitter below 3 px is not movement');
  tracker.move(14, 10); assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), true);
});
test('after an activation no light, not only that one, arms until the pointer travels 30 px or leaves', () => {
  const timers = fakeTimers(), log = [], tracker = ready(new DwellTracker(timers, 0), 50, 50);
  tracker.begin('b', 1000, hooks(log, 'b')); timers.advance(1000);
  tracker.invalidate(); tracker.move(60, 60);
  assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), false, 'a layout shift put another light under the pointer');
  tracker.move(70, 60); assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), false, 'still under 30 px');
  tracker.move(100, 50); assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), true);
  tracker.cancel(); tracker.end('b');
  const second = ready(new DwellTracker(fakeTimers(), 0), 50, 50); second.begin('b', 1, hooks([], 'b'));
});
test('leaving the window clears the pointer and requires fresh movement', () => {
  const timers = fakeTimers(), log = [], tracker = ready(new DwellTracker(timers, 0), 5, 5);
  tracker.leaveWindow(); assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), false);
  tracker.move(5, 5); assert.equal(tracker.begin('a', 1000, hooks(log, 'a')), true);
});
test('large-mode labels: Greek uses a decimal comma and the app unit', () => {
  const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.ok(app.includes("language === 'el' ? ',' : '.'"));
  assert.equal(translate('el', 'dwellSeconds'), 'δευτ.');
});
test('prefs reads retry once and are ignored once the user has changed a setting', () => {
  const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.ok(app.includes('function loadPrefs(retry)') && app.includes('seq === prefsSeq') && app.includes('loadPrefs(true)'));
});
