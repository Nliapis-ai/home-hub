import { Bridge } from './bridge.js';
import { HubStore } from './store.js';
import { groups, counts, isStale, canCommand } from './model.js';
import { translate } from './i18n.js';
import { credentialDraft, preserveCredentialView } from './credentials.js';
import { LightDrafts, renderLightControls } from './light-controls.js';
var lightDrafts = new LightDrafts();
import { renderReadingSelection, renderReadings } from './readings.js';
var readingDraft = null;
import { DEFAULT_PREFS, normalizePrefs, nextDwellMs, dwellPointer, DwellTracker } from './accessibility.js';
var prefs = DEFAULT_PREFS;
var prefsFailed = false;
var prefsSeq = 0;
var dwellTracker = new DwellTracker();
var showSwitches = null;
var root = document.getElementById('app');
var language = 'en';
var draft = null;
var confirming = false;
var refreshBusy = false;
var previousView = '';
var buttonNumber = 0;
var connectionDraft = null;
var passwordInput = null;
var credentialGeneration = 0;
var bridge = new Bridge(window);
// Preferences are device-level: a separate bridge so a connection change never cancels them.
var prefsBridge = new Bridge(window);
var store = new HubStore(bridge, render);
function t(key) { return translate(language, key); }
function el(tag, cls, text) {
  var node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(label, action, cls, disabled) {
  var node = el('button', cls || 'button', label); node.type = 'button'; node.id = 'action-' + (++buttonNumber);
  node.disabled = !!disabled; node.addEventListener('click', action); return node;
}
function go(view) {
  if (store.state.busy) return;
  if (view === 'selection') { draft = new Set(store.state.selectedIds); readingDraft = new Set(store.state.selectedReadingIds); }
  if (view === 'connect') store.newSession();
  confirming = false; store.state.view = view; render();
  if (view === 'dashboard') refresh();
  var heading = root.querySelector('h1'); if (heading) heading.focus();
}
function back() {
  if (store.state.busy) return;
  if (confirming) { confirming = false; render(); return; }
  if (store.state.view !== 'dashboard' && store.state.configured) go('dashboard');
  else if (store.state.view === 'selection' || store.state.view === 'settings') go('connect');
}
window.addEventListener('hubback', back);
function description(text) { return el('p', 'description', text); }
function heading(parent, title, text) {
  var h = el('h1', '', title); h.tabIndex = -1; parent.appendChild(h);
  if (text) parent.appendChild(description(text));
}
function check(label, checked, change, id) {
  var row = el('label', 'check-row'); var input = el('input'); input.type = 'checkbox';
  input.checked = checked; if (id) input.id = id;
  input.disabled = store.state.busy;
  input.addEventListener('change', function () { change(input.checked); });
  row.appendChild(input); row.appendChild(el('span', '', label)); return row;
}
function refresh() {
  if (refreshBusy || store.state.demo) return;
  refreshBusy = true; render();
  store.refresh().then(function () { refreshBusy = false; render(); });
}
function render() {
  var active = document.activeElement && document.activeElement.id;
  dwellTracker.invalidate();
  document.documentElement.classList.toggle('a11y-large', prefs.largeTargets);
  buttonNumber = 0;
  var state = store.state;
  lightDrafts.sync(store.generation, state.lights, state.selectedIds);
  if (credentialGeneration !== store.generation || state.view !== 'connect') {
    if (passwordInput) passwordInput.value = '';
    passwordInput = null;
  }
  if (credentialGeneration !== store.generation) { draft = null; readingDraft = null; showSwitches = null; }
  credentialGeneration = store.generation;
  if (state.view === 'connect' && (previousView !== 'connect' || !connectionDraft)) connectionDraft = credentialDraft(state);
  if (state.view === 'selection' && previousView !== 'selection') { draft = new Set(state.selectedIds); readingDraft = new Set(state.selectedReadingIds); }
  previousView = state.view;
  document.documentElement.lang = language;
  while (root.firstChild) root.removeChild(root.firstChild);
  var shell = el('div', 'shell'); shell.setAttribute('data-view', state.view); root.appendChild(shell);
  if (state.demo) shell.appendChild(el('div', 'demo-banner', t('demoBanner')));
  var header = el('header', 'header'); shell.appendChild(header);
  var brand = el('div', 'brand'); brand.appendChild(el('span', 'brand-mark', 'h.')); var identity = el('div');
  identity.appendChild(el('strong', '', t('brand'))); identity.appendChild(el('span', 'tagline', t('subtitle'))); brand.appendChild(identity); header.appendChild(brand);
  var nav = el('nav', 'header-actions'); nav.setAttribute('aria-label', t('settings'));
  nav.appendChild(button(t('language'), function () { language = language === 'en' ? 'el' : 'en'; render(); }, 'quiet'));
  if (state.configured && state.view === 'dashboard') nav.appendChild(button(t('settings'), function () { go('settings'); }, 'quiet', state.busy));
  else if (state.configured || state.view === 'settings') nav.appendChild(button(t('back'), back, 'quiet', state.busy));
  header.appendChild(nav);
  var main = el('main'); shell.appendChild(main);
  if (state.view === 'connect' || state.view === 'selection') {
    var steps = el('ol', 'steps');
    ['connect', 'selection', 'dashboard'].forEach(function (key, index) {
      var item = el('li', state.view === key ? 'current' : '', String(index + 1) + ' / ' + t(key));
      if (state.view === key) item.setAttribute('aria-current', 'step'); steps.appendChild(item);
    }); main.appendChild(steps);
  }
  if (state.message) {
    var message = el('div', 'notice', t(state.message)); message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite'); main.appendChild(message);
  }
  if (state.busy) { var busy = el('p', 'working', t('loading')); busy.setAttribute('role', 'status'); main.appendChild(busy); }
  if (state.view === 'connect') renderConnect(main);
  if (state.view === 'selection') renderSelection(main);
  if (state.view === 'dashboard') renderDashboard(main);
  if (state.view === 'settings') renderSettings(main);
  shell.appendChild(el('footer', '', t('privacy')));
  if (active) { var replacement = document.getElementById(active); if (replacement) replacement.focus(); }
}
function renderConnect(main) {
  var layout = el('div', 'connect-layout'); main.appendChild(layout);
  var intro = el('section', 'intro'); layout.appendChild(intro);
  intro.appendChild(el('p', 'eyebrow', 'HOME ASSISTANT / HOME HUB'));
  heading(intro, t('welcome'), t('intro'));
  var note = el('aside', 'requirement'); note.appendChild(el('h2', '', t('requirement'))); note.appendChild(description(t('requirementText'))); intro.appendChild(note);
  var panel = el('section', 'glass connect-panel'); layout.appendChild(panel);
  var form = el('form'); form.autocomplete = 'off'; panel.appendChild(form);
  var urlLabel = el('label', 'field-label', t('url')); urlLabel.htmlFor = 'server-url'; form.appendChild(urlLabel);
  var url = el('input', 'text-input'); url.id = 'server-url'; url.type = 'url'; url.required = true; url.placeholder = 'https://'; url.value = connectionDraft.url;
  url.addEventListener('input', function () { connectionDraft.url = url.value; });
  url.autocomplete = 'off'; url.spellcheck = false; url.setAttribute('aria-describedby', 'url-help'); form.appendChild(url);
  var urlHint = el('p', 'hint', t('urlHint')); urlHint.id = 'url-help'; form.appendChild(urlHint);
  var tokenLabel = el('label', 'field-label', t('token')); tokenLabel.htmlFor = 'access-token'; form.appendChild(tokenLabel);
  var token = passwordInput || el('input', 'text-input'); passwordInput = token;
  token.id = 'access-token'; token.type = 'password'; token.required = true;
  token.autocomplete = 'new-password'; token.spellcheck = false; token.setAttribute('autocapitalize', 'none'); token.setAttribute('aria-describedby', 'token-help'); form.appendChild(token);
  var tokenHint = el('p', 'hint', t('tokenHint')); tokenHint.id = 'token-help'; form.appendChild(tokenHint);
  form.appendChild(check(t('insecure'), connectionDraft.allowInsecure, function (value) { connectionDraft.allowInsecure = value; }, 'insecure-http'));
  form.appendChild(el('p', 'risk', t('risk')));
  var submit = el('button', 'button primary', t('submit')); submit.type = 'submit'; submit.disabled = store.state.busy || !bridge.available; form.appendChild(submit);
  url.disabled = token.disabled = store.state.busy || !bridge.available;
  form.addEventListener('submit', function (event) {
    event.preventDefault(); if (store.state.busy || !bridge.available) { token.value = ''; return; }
    var secret = token.value.trim(); token.value = '';
    connectionDraft.url = url.value;
    store.connect(connectionDraft.url.trim(), secret, connectionDraft.allowInsecure); secret = '';
  });
  if (!bridge.available) panel.appendChild(description(t('browser')));
  if (bridge.available && store.state.message === 'CONFIG_UNCERTAIN') {
    panel.appendChild(button(t('forget'), function () {
      confirming = true; store.state.view = 'settings'; render();
    }, 'button danger', store.state.busy));
  }
  panel.appendChild(button(t('demo'), function () { draft = null; store.demo(); }, 'button secondary', store.state.busy));
}
function roomSummary(lights) {
  var c = counts(lights, lights.map(function (l) { return l.id; }));
  return c.available + '/' + lights.length + ' ' + t('available') + ' · ' + c.on + ' ' + t('on');
}
function renderSelection(main) {
  if (!draft) draft = new Set(store.state.selectedIds);
  if (!readingDraft) readingDraft = new Set(store.state.selectedReadingIds);
  heading(main, t('chooseTitle'), t('chooseText'));
  if (!store.state.demo && isStale(store.state, Date.now())) main.appendChild(el('p', 'notice', t('stale')));
  var tools = el('div', 'toolbar'); main.appendChild(tools);
  tools.appendChild(el('span', 'status', (draft.size + readingDraft.size) + ' ' + t('selected')));
  tools.appendChild(button(t('refresh'), refresh, 'quiet', refreshBusy || store.state.busy || store.state.demo));
  var grid = el('div', 'room-grid'); main.appendChild(grid);
  if (!store.state.lights.length) grid.appendChild(el('p', 'empty glass', t('noLights')));
  groups(store.state.lights).forEach(function (group, index) {
    var card = el('section', 'glass room selection-room'); grid.appendChild(card);
    var all = group.lights.every(function (l) { return draft.has(l.id); });
    var some = group.lights.some(function (l) { return draft.has(l.id); });
    var groupCheck = check(group.name || t('unassigned'), all, function (value) {
      group.lights.forEach(function (l) { if (value) draft.add(l.id); else draft.delete(l.id); }); render();
    }, 'room-check-' + index);
    groupCheck.classList.add('room-title'); groupCheck.querySelector('input').indeterminate = some && !all;
    card.appendChild(groupCheck); card.appendChild(el('p', 'hint room-count', roomSummary(group.lights)));
    group.lights.forEach(function (light, lightIndex) {
      var row = check(light.name, draft.has(light.id), function (value) {
        if (value) draft.add(light.id); else draft.delete(light.id); render();
      }, 'light-check-' + index + '-' + lightIndex);
      row.appendChild(el('small', 'light-state', lightStatus(light))); card.appendChild(row);
    });
  });
  var discovered = new Set(store.state.lights.map(function (l) { return l.id; }));
  var missing = Array.from(draft).filter(function (id) { return !discovered.has(id); });
  if (missing.length) {
    var orphan = el('section', 'glass room'); grid.appendChild(orphan); orphan.appendChild(el('h2', '', t('missing'))); orphan.appendChild(description(t('missingHint')));
    missing.forEach(function (id, index) { orphan.appendChild(check(id, true, function () { draft.delete(id); render(); }, 'missing-' + index)); });
  }
  renderReadingSelection(main, readingDraft, { state: store.state, create: el, check: check, t: t, render: render,
    showSwitches: showSwitches, setShowSwitches: function (value) { showSwitches = value; } });
  var actions = el('div', 'save-row'); actions.appendChild(button(t('save'), function () { store.saveSelection(Array.from(draft), Array.from(readingDraft)); }, 'button primary', store.state.busy)); main.appendChild(actions);
}
function lightStatus(light) {
  if (!light.available) return t('unavailable');
  return light.on === null ? t('unknown') : light.on ? t('on') : t('off');
}
function renderDashboard(main) {
  heading(main, t('homeTitle'), t('homeText'));
  var state = store.state;
  var stale = isStale(state, Date.now());
  var toolbar = el('div', 'toolbar'); main.appendChild(toolbar);
  var age = state.updatedAt ? Math.max(0, Math.floor((Date.now() - state.updatedAt) / 1000)) : null;
  var freshness = state.demo ? t('demoStatus') : stale ? t('stale') : age < 5 ? t('fresh') : (language === 'el' ? 'Ενημέρωση πριν ' : 'Updated ') + age + (language === 'el' ? ' δευτ.' : 's ago');
  toolbar.appendChild(el('span', stale && !state.demo ? 'status stale' : 'status', freshness));
  toolbar.appendChild(button(t('refresh'), refresh, 'quiet', refreshBusy || state.busy || state.demo || state.batch === true));
  toolbar.appendChild(button(t('edit'), function () { go('selection'); }, 'quiet', state.busy));
  var selected = state.lights.filter(function (l) { return state.selectedIds.indexOf(l.id) >= 0; });
  var c = counts(state.lights, state.selectedIds);
  if (c.missing) main.appendChild(el('p', 'notice', c.missing + ' · ' + t('missing')));
  if (!selected.length && !state.selectedReadingIds.length) {
    var empty = el('section', 'glass empty'); heading(empty, state.selectedIds.length ? t('missing') : t('empty'), state.selectedIds.length ? t('noVisible') : t('emptyText'));
    empty.appendChild(button(t('edit'), function () { go('selection'); }, 'button primary')); main.appendChild(empty); return;
  }
  var grid = el('div', 'room-grid'); main.appendChild(grid);
  groups(selected).forEach(function (group, index) {
    var card = el('section', 'glass room'); grid.appendChild(card);
    var top = el('div', 'room-heading'); top.appendChild(el('span', 'room-symbol', '0' + (index + 1))); top.appendChild(el('h2', '', group.name || t('unassigned'))); card.appendChild(top);
    card.appendChild(el('p', 'hint', (stale && !state.demo ? t('stale') + ' · ' : '') + roomSummary(group.lights)));
    var roomOn = group.lights.some(function (l) { return l.available && l.on === true; });
    var roomTargets = group.lights.filter(function (l) { return l.available && typeof l.on === 'boolean' && l.on === roomOn; });
    var roomLabel = t(roomOn ? 'roomOff' : 'roomOn') + ' (' + roomTargets.length + ')';
    var roomControl = button(roomLabel, function () { store.setRoom(roomTargets.map(function (l) { return l.id; }), !roomOn); }, 'quiet room-button',
      !roomTargets.length || !canCommand(state, roomTargets[0], Date.now()));
    roomControl.id = 'room-control-' + index; roomControl.setAttribute('aria-label', (group.name || t('unassigned')) + ': ' + roomLabel);
    card.appendChild(roomControl);
    group.lights.forEach(function (light, lightIndex) {
      var row = el('div', 'device'); var info = el('div', 'device-info');
      info.appendChild(el('strong', '', light.name)); info.appendChild(el('span', 'light-state', lightStatus(light))); row.appendChild(info);
      var pending = state.pending && state.pending.id === light.id;
      var label = pending ? t(state.pending.phase === 'sending' ? 'sending' : 'checking') : t(light.on === true ? 'turnOff' : 'turnOn');
      var control = button(label, function () { store.command(light.id); }, light.on === true ? 'light-button lit' : 'light-button', !canCommand(state, light, Date.now()));
      control.id = 'control-' + index + '-' + lightIndex; control.setAttribute('aria-label', light.name + ': ' + label);
      if (prefs.dwell) attachDwell(control, light.id);
      row.appendChild(control); card.appendChild(row);
      var extra = renderLightControls(light, lightDrafts.get(light), {
        create: el, button: button, t: t, state: state, now: Date.now(),
        command: function (id, action) { store.command(id, action); }
      });
      if (extra) card.appendChild(extra);
    });
  });
  renderReadings(main, { state: state, create: el, t: t, now: Date.now() });
  if (state.demo) main.appendChild(el('p', 'hint', t('demoReadOnly')));
}
document.addEventListener('pointermove', function (event) { if (dwellPointer(event) && event.isTrusted) dwellTracker.move(event.clientX, event.clientY); }, true);
document.documentElement.addEventListener('pointerleave', function () { dwellTracker.leaveWindow(); });
function attachDwell(node, lightId) {
  function leave() { dwellTracker.end(lightId); }
  function arm(event) {
    if (!dwellPointer(event) || !event.isTrusted || node.disabled) return;
    dwellTracker.begin(lightId, prefs.dwellMs, {
      start: function () { node.style.setProperty('--dwell-ms', prefs.dwellMs + 'ms'); node.classList.add('dwell-arming'); },
      cancel: function () { node.classList.remove('dwell-arming'); },
      fire: function () {
        var current = store.state.lights.filter(function (l) { return l.id === lightId; })[0];
        // Same gates as a tap: fresh data, available light, nothing else pending.
        if (!current || node.disabled || !node.isConnected || !canCommand(store.state, current, Date.now())) return;
        store.command(lightId);
      }
    });
  }
  node.addEventListener('pointerenter', arm);
  node.addEventListener('pointermove', arm);
  node.addEventListener('pointerleave', leave);
  node.addEventListener('pointercancel', leave);
}
function setPrefs(next) {
  var seq = ++prefsSeq; prefs = normalizePrefs(next); prefsFailed = false; render();
  if (!bridge.available) return;
  prefsBridge.request('setPrefs', prefs).then(function (saved) {
    if (seq === prefsSeq) { prefs = normalizePrefs(saved); render(); }
  }).catch(function () { if (seq === prefsSeq) { prefsFailed = true; render(); } });
}
function renderAccessibility(main) {
  var panel = el('section', 'glass settings-panel a11y-panel'); main.appendChild(panel);
  panel.appendChild(el('h2', '', t('accessibility')));
  panel.appendChild(check(t('largeTargets'), prefs.largeTargets, function (value) { setPrefs({ largeTargets: value, dwell: prefs.dwell, dwellMs: prefs.dwellMs }); }, 'pref-large'));
  panel.appendChild(check(t('dwell'), prefs.dwell, function (value) { setPrefs({ largeTargets: prefs.largeTargets, dwell: value, dwellMs: prefs.dwellMs }); }, 'pref-dwell'));
  panel.appendChild(button(t('dwellTime') + ': ' + String(prefs.dwellMs / 1000).replace('.', language === 'el' ? ',' : '.') + ' ' + t('dwellSeconds'), function () {
    setPrefs({ largeTargets: prefs.largeTargets, dwell: prefs.dwell, dwellMs: nextDwellMs(prefs.dwellMs) });
  }, 'button', !prefs.dwell));
  panel.appendChild(el('p', 'hint', t('dwellHint')));
  if (prefsFailed) panel.appendChild(el('p', 'notice', t('prefsFailed')));
}
function renderSettings(main) {
  heading(main, t('settingsTitle'));
  var panel = el('section', 'glass settings-panel'); main.appendChild(panel);
  panel.appendChild(el('h2', '', t('server'))); panel.appendChild(el('p', 'server-address', store.state.demo ? t('demoStatus') : store.state.url));
  panel.appendChild(button(t('change'), function () { go('connect'); }, 'button', store.state.busy));
  panel.appendChild(button(t('edit'), function () { go('selection'); }, 'button', store.state.busy));
  panel.appendChild(button(t('forget'), function () { confirming = true; render(); }, 'button danger', store.state.busy));
  if (confirming) {
    var confirm = el('section', 'confirmation'); confirm.setAttribute('role', 'alert'); confirm.appendChild(description(t('confirm')));
    confirm.appendChild(button(t('cancel'), function () { confirming = false; render(); }, 'button'));
    confirm.appendChild(button(t('yesForget'), function () { confirming = false; draft = null; store.disconnect(); }, 'button danger', store.state.busy)); panel.appendChild(confirm);
  }
  renderAccessibility(main);
}
setInterval(function () {
  if (dwellTracker.active) return; // never cancel a dwell in progress with a background refresh
  if (!document.hidden && store.state.configured && !store.state.demo && store.state.view !== 'connect') refresh();
}, 15000);
setInterval(function () {
  if (dwellTracker.active) return;
  if (!document.hidden && store.state.view === 'dashboard' && !store.state.demo && store.state.updatedAt) render();
}, 5000);
document.addEventListener('visibilitychange', function () {
  if (preserveCredentialView(store.state.view, document.hidden)) return;
  if (!document.hidden) { render(); refresh(); }
});
store.init();
function loadPrefs(retry) {
  var seq = prefsSeq;
  prefsBridge.request('getPrefs').then(function (saved) {
    if (seq === prefsSeq) { prefs = normalizePrefs(saved); render(); }
  }).catch(function () {
    if (seq !== prefsSeq) return;
    if (retry) setTimeout(function () { loadPrefs(false); }, 1000); else { prefsFailed = true; render(); }
  });
}
if (bridge.available) loadPrefs(true);
