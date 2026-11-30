import { groups, isStale, readingText } from './model.js';

// Sensors first, switches second; no name-based guessing, only the domain.
export function splitReadings(list) {
  return { sensors: list.filter(function (r) { return r.domain !== 'switch'; }), switches: list.filter(function (r) { return r.domain === 'switch'; }) };
}
// Default filter: hide switches only when some power/energy sensor exists, so switches stay selectable otherwise.
export function switchesShown(readings, override) {
  if (typeof override === 'boolean') return override;
  return !readings.some(function (r) { return r.domain !== 'switch'; });
}

export function renderReadingSelection(main, draft, context) {
  var { state, create: el, check, t, render } = context;
  main.appendChild(el('h2', 'readings-heading', t('readingsTitle')));
  main.appendChild(el('p', 'hint', t('readingsHint')));
  var allSwitches = splitReadings(state.readings).switches;
  var show = switchesShown(state.readings, context.showSwitches);
  if (allSwitches.length) {
    main.appendChild(check(t('showSwitches'), show, function (value) { context.setShowSwitches(value); render(); }, 'reading-show-switches'));
    if (!show) main.appendChild(el('p', 'hint', allSwitches.length + ' ' + t(allSwitches.length === 1 ? 'hiddenSwitchOne' : 'hiddenSwitches')));
  }
  var grid = el('div', 'room-grid'); main.appendChild(grid);
  if (!state.readings.length) grid.appendChild(el('p', 'hint', t('noReadings')));
  groups(state.readings).forEach(function (group, index) {
    var parts = splitReadings(group.lights);
    var visible = parts.sensors.concat(show ? parts.switches : []);
    if (!visible.length) return;
    var card = el('section', 'glass room selection-room'); grid.appendChild(card);
    // Area check-all acts on VISIBLE rows only; hidden selected switches are never touched.
    var all = visible.every(function (r) { return draft.has(r.id); });
    var some = visible.some(function (r) { return draft.has(r.id); });
    var area = check(group.name || t('unassigned'), all, function (value) {
      visible.forEach(function (r) { if (value) draft.add(r.id); else draft.delete(r.id); }); render();
    }, 'reading-area-' + index);
    area.classList.add('room-title'); area.querySelector('input').indeterminate = some && !all; card.appendChild(area);
    visible.forEach(function (reading, readingIndex) {
      if (show && parts.switches.length && readingIndex === parts.sensors.length) card.appendChild(el('h3', 'reading-subheading', t('switchStates')));
      var row = check(reading.name, draft.has(reading.id), function (value) {
        if (value) draft.add(reading.id); else draft.delete(reading.id); render();
      }, 'reading-check-' + index + '-' + readingIndex);
      row.appendChild(el('small', 'light-state', t('readOnly'))); card.appendChild(row);
    });
  });
  var discovered = new Set(state.readings.map(function (r) { return r.id; }));
  var missing = Array.from(draft).filter(function (id) { return !discovered.has(id); });
  if (missing.length) {
    var orphan = el('section', 'glass room'); grid.appendChild(orphan);
    orphan.appendChild(el('h2', '', t('missingReadings'))); orphan.appendChild(el('p', 'hint', t('missingHint')));
    missing.forEach(function (id, index) {
      orphan.appendChild(check(id, true, function () { draft.delete(id); render(); }, 'missing-reading-' + index));
    });
  }
}

export function renderReadings(main, context) {
  var { state, create: el, t, now } = context;
  if (!state.selectedReadingIds.length) return;
  var section = el('section', 'readings-section'); main.appendChild(section);
  section.appendChild(el('h2', '', t('readingsTitle')));
  section.appendChild(el('p', 'hint', t('readingsHint')));
  var selected = state.readings.filter(function (r) { return state.selectedReadingIds.indexOf(r.id) >= 0; });
  var missing = state.selectedReadingIds.filter(function (id) { return !state.readings.some(function (r) { return r.id === id; }); });
  if (missing.length) section.appendChild(el('p', 'notice', missing.length + ' - ' + t('missingReadings')));
  var stale = !state.demo && isStale(state, now);
  var grid = el('div', 'room-grid'); section.appendChild(grid);
  groups(selected).forEach(function (group) {
    var card = el('section', 'glass room'); grid.appendChild(card);
    card.appendChild(el('h2', '', group.name || t('unassigned')));
    var parts = splitReadings(group.lights);
    parts.sensors.concat(parts.switches).forEach(function (reading, readingIndex) {
      if (parts.switches.length && readingIndex === parts.sensors.length) card.appendChild(el('h3', 'reading-subheading', t('switchStates')));
      var row = el('div', 'device reading-row');
      var info = el('div', 'device-info'); info.appendChild(el('strong', '', reading.name));
      info.appendChild(el('span', 'light-state', t('readOnly') + (stale ? ' - ' + t('staleReading') : '')));
      row.appendChild(info); row.appendChild(el('span', 'reading-value', readingText(reading, stale, t)));
      card.appendChild(row);
    });
  });
}
