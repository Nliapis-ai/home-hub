var brightnessModes = ['brightness', 'color_temp', 'hs', 'xy', 'rgb', 'rgbw', 'rgbww', 'white'];
var rgbModes = ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'];
function hasMode(light, modes) {
  return Array.isArray(light.supportedColorModes) && light.supportedColorModes.some(function (mode) { return modes.indexOf(mode) >= 0; });
}
export function supportsBrightness(light) { return hasMode(light, brightnessModes); }
export function supportsRgb(light) { return hasMode(light, rgbModes); }
export function normalizeDevices(data) {
  var areas = Array.isArray(data.areas) ? data.areas : [];
  var names = new Map(areas.map(function (a) { return [a.id, a.name]; }));
  var seen = new Set();
  return (Array.isArray(data.lights) ? data.lights : []).filter(function (l) {
    if (!l || typeof l.id !== 'string' || l.id.indexOf('light.') !== 0 || seen.has(l.id)) return false;
    seen.add(l.id); return true;
  }).map(function (l) {
    var available = l.available === true && l.state !== 'unavailable' && l.state !== 'unknown';
    var on = available && typeof l.on === 'boolean' ? l.on : null;
    return { id: l.id, name: String(l.name || l.id), areaId: l.areaId || '',
      areaName: String(names.get(l.areaId) || l.areaName || ''), available: available,
      on: on, brightness: Number.isInteger(l.brightness) && l.brightness >= 0 && l.brightness <= 255 ? l.brightness : null,
      supportedColorModes: Array.isArray(l.supportedColorModes) ? Array.from(new Set(l.supportedColorModes.filter(function (mode) {
        return mode === 'onoff' || brightnessModes.indexOf(mode) >= 0;
      }))) : [] };
  });
}
export function normalizeReadings(data) {
  var areas = Array.isArray(data.areas) ? data.areas : [];
  var names = new Map(areas.map(function (a) { return [a.id, a.name]; }));
  var seen = new Set();
  return (Array.isArray(data.readings) ? data.readings : []).filter(function (r) {
    if (!r || typeof r.id !== 'string' || seen.has(r.id)) return false;
    var valid = (r.domain === 'switch' && /^switch\.[a-z0-9_]+$/.test(r.id)) ||
      (r.domain === 'sensor' && /^sensor\.[a-z0-9_]+$/.test(r.id) && ['power', 'energy'].indexOf(r.deviceClass) >= 0);
    if (valid) seen.add(r.id); return valid;
  }).map(function (r) {
    var state = typeof r.state === 'string' ? r.state : '';
    var available = r.available === true && state !== 'unknown' && state !== 'unavailable';
    var numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(state) ? Number(state) : NaN;
    return { id: r.id, name: String(r.name || r.id), domain: r.domain,
      deviceClass: r.domain === 'sensor' ? r.deviceClass : '', state: state,
      unit: typeof r.unit === 'string' ? r.unit : '', available: available,
      value: r.domain === 'sensor' && available && Number.isFinite(numeric) ? numeric : null,
      areaId: r.areaId || '', areaName: String(names.get(r.areaId) || r.areaName || '') };
  });
}
export function readingText(reading, stale, t) {
  if (stale && reading.domain === 'sensor') return t('staleReading');
  if (!reading.available) return t(reading.state === 'unknown' ? 'unknown' : 'unavailable');
  if (reading.domain === 'switch') return t(reading.state === 'on' ? 'on' : reading.state === 'off' ? 'off' : 'unknown');
  return reading.value === null ? t('unknown') : String(reading.value) + (reading.unit ? ' ' + reading.unit : '');
}
export function groups(lights) {
  var map = new Map();
  lights.forEach(function (l) {
    var key = l.areaId || '';
    if (!map.has(key)) map.set(key, { id: key, name: l.areaName, lights: [] });
    map.get(key).lights.push(l);
  });
  return Array.from(map.values());
}
export function counts(lights, selectedIds) {
  var selected = new Set(selectedIds);
  var chosen = lights.filter(function (l) { return selected.has(l.id); });
  return { selected: selected.size, discovered: chosen.length,
    available: chosen.filter(function (l) { return l.available; }).length,
    on: chosen.filter(function (l) { return l.available && l.on === true; }).length,
    unavailable: chosen.filter(function (l) { return !l.available; }).length,
    missing: selected.size - chosen.length };
}
export function isStale(state, now) {
  return state.failed || !state.updatedAt || now - state.updatedAt > 30000;
}
export function canCommand(state, light, now) {
  return state.configured && !state.demo && !state.busy && !state.pending && !state.batch &&
    !isStale(state, now) && light.available && typeof light.on === 'boolean';
}
export function validateEndpoint(value, allowInsecure) {
  var url;
  try { url = new URL(value); } catch (_) { throw new Error('INVALID_URL'); }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) throw new Error('INVALID_URL');
  if (url.protocol === 'https:') return url.origin;
  var h = url.hostname;
  var parts = h.split('.').map(Number);
  var ipv4 = parts.length === 4 && parts.every(function (p, i) { return /^\d+$/.test(h.split('.')[i]) && p >= 0 && p <= 255; });
  var privateIP = ipv4 && (parts[0] === 10 || (parts[0] === 192 && parts[1] === 168) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31));
  var localName = /\.local$/i.test(h);
  if (url.protocol !== 'http:' || !allowInsecure || (!privateIP && !localName)) throw new Error('HTTPS_REQUIRED');
  return url.origin;
}
