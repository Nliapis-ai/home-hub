// Accessibility preferences and dwell activation. No DOM access here, so it can be unit tested.
export var DWELL_CHOICES = [1000, 1500, 2000, 3000];
export var DEFAULT_PREFS = { largeTargets: false, dwell: false, dwellMs: 1500 };

// Strict: anything that is not a real boolean / allowed duration falls back to the safe default (off).
export function normalizePrefs(raw) {
  var value = raw && typeof raw === 'object' ? raw : {};
  return {
    largeTargets: value.largeTargets === true,
    dwell: value.dwell === true,
    dwellMs: DWELL_CHOICES.indexOf(value.dwellMs) >= 0 ? value.dwellMs : DEFAULT_PREFS.dwellMs
  };
}
export function nextDwellMs(current) {
  var index = DWELL_CHOICES.indexOf(current);
  return DWELL_CHOICES[(index + 1) % DWELL_CHOICES.length];
}
// Only a hovering pointer dwells. Touch already taps, so touch never starts a dwell.
export function dwellPointer(event) { return !!event && (event.pointerType === 'mouse' || event.pointerType === 'pen'); }

/*
 * One dwell at a time. A light that was just activated cannot be armed again until the pointer has
 * left it, and nothing can be armed for a cooldown period or until the pointer has travelled AWAY_PX
 * from where it activated (so a pointer resting still while the layout shifts never switches a light).
 */
var MOVE_PX = 3, AWAY_PX = 30;
function distance(a, b) { var dx = a.x - b.x, dy = a.y - b.y; return Math.sqrt(dx * dx + dy * dy); }
export class DwellTracker {
  constructor(timers, cooldownMs) {
    // Wrapped, not passed directly: browsers throw "Illegal invocation" when setTimeout is called as a method of another object.
    this.timers = timers || {
      set: function (fn, ms) { return setTimeout(fn, ms); },
      clear: function (id) { clearTimeout(id); },
      now: function () { return Date.now(); }
    };
    this.cooldownMs = cooldownMs === undefined ? 2000 : cooldownMs;
    this.active = null; this.latched = null; this.lastFire = -Infinity;
    // A boundary event produced by a re-render or layout shift is not the user moving. Arming needs a real
    // pointer move (>= MOVE_PX) after the page last changed, and after an activation the pointer must travel
    // AWAY_PX before any light can be armed again.
    this.pos = null; this.anchor = null; this.needsMove = true; this.firedAt = null;
  }
  move(x, y) {
    this.pos = { x: x, y: y };
    if (this.firedAt && distance(this.pos, this.firedAt) >= AWAY_PX) this.firedAt = null;
    // With no anchor (start, or the pointer re-entered the window) the move event itself is the user moving.
    if (this.needsMove && (!this.anchor || distance(this.pos, this.anchor) >= MOVE_PX)) this.needsMove = false;
  }
  // The page was re-rendered: nothing may arm until the pointer really moves again.
  invalidate() { this.cancel(); this.needsMove = true; this.anchor = this.pos; }
  leaveWindow() { this.cancel(); this.pos = null; this.anchor = null; this.firedAt = null; this.needsMove = true; }
  begin(key, ms, hooks) {
    if (this.needsMove || this.firedAt) return false;
    if (this.latched === key) return false;
    if (this.timers.now() - this.lastFire < this.cooldownMs) return false;
    if (this.active && this.active.key === key) return false;
    this.cancel();
    var self = this; var entry = { key: key, hooks: hooks, timer: null };
    entry.timer = this.timers.set(function () {
      if (self.active !== entry) return;
      self.active = null; self.latched = key; self.lastFire = self.timers.now(); self.firedAt = self.pos;
      if (hooks.cancel) hooks.cancel();
      hooks.fire();
    }, ms);
    this.active = entry;
    if (hooks.start) hooks.start();
    return true;
  }
  // The pointer left this target: stop its dwell and allow it to be armed again.
  end(key) {
    if (this.latched === key) this.latched = null;
    if (this.active && this.active.key === key) this.cancel();
  }
  // Used on every re-render, and whenever anything else may have changed the page under the pointer.
  cancel() {
    if (!this.active) return;
    var entry = this.active; this.active = null; this.timers.clear(entry.timer);
    if (entry.hooks.cancel) entry.hooks.cancel();
  }
}
