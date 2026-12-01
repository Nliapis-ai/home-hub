import { normalizeDevices, normalizeReadings, canCommand, validateEndpoint, supportsBrightness, supportsRgb } from './model.js';
function commandPayload(light, action) {
  if (action === undefined) return { entityId: light.id, on: !light.on };
  if (!action || typeof action !== 'object' || Array.isArray(action) || typeof action.on !== 'boolean' ||
      Object.keys(action).some(function (key) { return ['on', 'brightness', 'rgb'].indexOf(key) < 0; })) return null;
  var payload = { entityId: light.id, on: action.on };
  if ('brightness' in action) {
    if (!action.on || !supportsBrightness(light) || !Number.isInteger(action.brightness) || action.brightness < 1 || action.brightness > 255) return null;
    payload.brightness = action.brightness;
  }
  if ('rgb' in action) {
    if (!action.on || !supportsRgb(light) || 'brightness' in action || !Array.isArray(action.rgb) || action.rgb.length !== 3 ||
        !Array.from(action.rgb).every(function (n) { return Number.isInteger(n) && n >= 0 && n <= 255; })) return null;
    payload.rgb = action.rgb.slice();
  }
  return payload;
}
var demoDevices = { areas: [{ id: 'sample-a', name: 'Living room' }, { id: 'sample-b', name: 'Reading room' }], lights: [
  { id: 'light.sample_one', name: 'Pendant', areaId: 'sample-a', available: true, on: true, state: 'on' },
  { id: 'light.sample_two', name: 'Table lamp', areaId: 'sample-a', available: true, on: false, state: 'off' },
  { id: 'light.sample_three', name: 'Reading light', areaId: 'sample-b', available: false, state: 'unavailable' },
  { id: 'light.sample_four', name: 'Accent light', available: true, on: false, state: 'off' }
], readings: [
  { id: 'switch.sample', name: 'Sample switch', domain: 'switch', state: 'off', available: true, areaId: 'sample-a' },
  { id: 'sensor.sample_power', name: 'Sample power', domain: 'sensor', deviceClass: 'power', state: '0', unit: 'W', available: true, areaId: 'sample-a' },
  { id: 'sensor.sample_energy', name: 'Sample energy', domain: 'sensor', deviceClass: 'energy', state: '1.25', unit: 'kWh', available: true, areaId: 'sample-b' }
] };
export class HubStore {
  constructor(bridge, changed, clock) {
    this.bridge = bridge; this.changed = changed || function () {}; this.clock = clock || Date.now;
    this.generation = 0; this.readSequence = 0; this.pendingConnectId = null; this.batchActive = false;
    this.state = { configured: false, demo: false, selectedIds: [], selectedReadingIds: [], lights: [], readings: [], updatedAt: 0,
      failed: false, busy: false, pending: null, message: '', url: '', allowInsecure: false, view: 'connect' };
  }
  emit() { this.changed(this.state); }
  newSession() {
    this.generation++; this.bridge.reset(); this.readSequence++;
    this.state.pending = null; this.state.busy = false; this.state.updatedAt = 0; this.state.failed = false;
    this.batchActive = false; this.state.batch = false;
  }
  applyConfig(config) {
    this.state.configured = config.configured === true;
    this.state.url = typeof config.url === 'string' ? config.url : '';
    this.state.allowInsecure = config.allowInsecure === true;
    this.state.selectedIds = Array.isArray(config.selectedIds) ? config.selectedIds.filter(function (id) { return typeof id === 'string'; }) : [];
    this.state.selectedReadingIds = Array.isArray(config.selectedReadingIds) ? config.selectedReadingIds.filter(function (id) { return typeof id === 'string'; }) : [];
  }
  async init() {
    if (!this.bridge.available) { this.emit(); return; }
    var gen = this.generation; this.state.busy = true; this.emit();
    try {
      var config = await this.bridge.request('config');
      if (gen !== this.generation) return;
      this.applyConfig(config); this.state.view = this.state.configured ? 'dashboard' : 'connect';
      if (this.state.configured) await this.refresh();
    } catch (e) { if (gen === this.generation) this.state.message = e.message; }
    finally { if (gen === this.generation) { this.state.busy = false; this.emit(); } }
  }
  async connect(url, token, allowInsecure) {
    var endpoint;
    try { endpoint = validateEndpoint(url, allowInsecure); }
    catch (e) { this.state.message = e.message; this.emit(); return; }
    this.newSession(); this.state.demo = false; this.state.configured = false; this.state.lights = []; this.state.selectedIds = []; this.state.readings = []; this.state.selectedReadingIds = [];
    var gen = this.generation; var connectId = null;
    this.state.busy = true; this.state.message = ''; this.emit();
    try {
      var request = this.bridge.request('connect', { url: endpoint, token: token, allowInsecure: allowInsecure });
      connectId = request.id; this.pendingConnectId = connectId;
      token = ''; // Never retain credentials across the asynchronous boundary.
      var config = await request;
      if (this.pendingConnectId === connectId) this.pendingConnectId = null;
      if (gen !== this.generation) return;
      this.applyConfig(config);
      if (!this.state.configured) throw new Error('REQUEST_FAILED');
      this.state.view = 'selection'; await this.refresh();
    } catch (e) {
      if (gen === this.generation) {
        if (e.message === 'TIMEOUT') await this.reconcileTimedOutConnect(gen, connectId);
        else this.state.message = e.message;
      }
    }
    finally {
      token = '';
      if (this.pendingConnectId === connectId) this.pendingConnectId = null;
      if (gen === this.generation) { this.state.busy = false; this.emit(); }
    }
  }
  async reconcileTimedOutConnect(gen, connectId) {
    var canceled = false;
    if (connectId) {
      try { await this.bridge.request('cancelConnect', { connectId: connectId }); canceled = true; } catch (_) {}
    }
    if (gen !== this.generation) return;
    try {
      var config = await this.bridge.request('config');
      if (gen !== this.generation) return;
      if (canceled) { this.applyConfig(config); this.state.message = 'CONNECT_RECONCILED'; }
      else { this.state.configured = false; this.state.failed = true; this.state.message = 'CONFIG_UNCERTAIN'; }
    } catch (_) {
      if (gen === this.generation) { this.state.configured = false; this.state.failed = true; this.state.message = 'CONFIG_UNCERTAIN'; }
    }
  }
  demo() {
    var connectId = this.pendingConnectId;
    this.pendingConnectId = null;
    this.newSession(); var gen = this.generation;
    if (this.bridge.available && connectId) {
      this.bridge.request('cancelConnect', { connectId: connectId }).catch(function () {
        if (gen === this.generation) { this.state.message = 'CONFIG_UNCERTAIN'; this.emit(); }
      }.bind(this));
    }
    this.state.demo = true; this.state.configured = true;
    this.state.url = ''; this.state.lights = normalizeDevices(demoDevices);
    this.state.selectedIds = ['light.sample_one', 'light.sample_two', 'light.sample_three'];
    this.state.readings = normalizeReadings(demoDevices);
    this.state.selectedReadingIds = this.state.readings.map(function (r) { return r.id; });
    this.state.updatedAt = this.clock(); this.state.view = 'selection'; this.state.message = ''; this.emit();
  }
  async refresh() {
    if (!this.state.configured || this.state.demo) return;
    var gen = this.generation; var seq = ++this.readSequence;
    var pendingAtStart = this.state.pending;
    try {
      var data = await this.bridge.request('devices');
      if (gen !== this.generation || seq !== this.readSequence) return;
      this.state.lights = normalizeDevices(data); this.state.readings = normalizeReadings(data); this.state.updatedAt = this.clock(); this.state.failed = false;
      if (pendingAtStart && pendingAtStart === this.state.pending && pendingAtStart.phase === 'checking') {
        this.state.pending = null; this.state.message = 'RESULT_CHECKED';
      } else if (!this.state.pending) this.state.message = '';
    } catch (e) {
      if (gen !== this.generation || seq !== this.readSequence) return;
      this.state.failed = true;
      if (!this.state.pending) this.state.message = e.message;
    }
    this.emit();
  }
  async saveSelection(ids, readingIds) {
    if (this.state.busy) return;
    if (this.state.demo) {
      this.state.selectedIds = ids.slice();
      if (readingIds !== undefined) this.state.selectedReadingIds = readingIds.slice();
      this.state.view = 'dashboard'; this.emit(); return;
    }
    var gen = this.generation; this.state.busy = true; this.state.message = ''; this.emit();
    try {
      var payload = { entityIds: ids };
      if (readingIds !== undefined) payload.readingIds = readingIds;
      var result = await this.bridge.request('saveSelection', payload);
      if (gen !== this.generation) return;
      this.state.selectedIds = Array.isArray(result.selectedIds) ? result.selectedIds : [];
      if (Array.isArray(result.selectedReadingIds)) this.state.selectedReadingIds = result.selectedReadingIds;
      this.state.view = 'dashboard';
    } catch (e) { if (gen === this.generation) this.state.message = e.message; }
    finally { if (gen === this.generation) { this.state.busy = false; this.emit(); } }
  }
  command(id, action) { return this.sendCommand(id, action, false); }
  // Internal: only setRoom passes batch=true, so its own sequential commands are not blocked by the batch lock.
  async sendCommand(id, action, batch) {
    var gate = batch === true ? function (state) { return Object.assign({}, state, { batch: false }); } : function (state) { return state; };
    if (typeof id !== 'string' || !/^light\.[a-z0-9_]+$/.test(id)) return;
    var light = this.state.lights.filter(function (l) { return l.id === id; })[0];
    if (!light || this.state.selectedIds.indexOf(id) < 0 || !canCommand(gate(this.state), light, this.clock()) || !commandPayload(light, action)) return;
    var gen = this.generation;
    var pending = { id: id, phase: 'sending' };
    this.state.pending = pending; this.state.message = 'SENDING'; this.emit();
    // Rendering observers may change the session or inventory; validate again at dispatch.
    light = this.state.lights.filter(function (l) { return l.id === id; })[0];
    var payload = light && commandPayload(light, action);
    if (gen !== this.generation || this.state.pending !== pending) return;
    if (!payload || this.state.selectedIds.indexOf(id) < 0 || !canCommand(Object.assign({}, gate(this.state), { pending: null }), light, this.clock())) {
      this.state.pending = null; this.state.message = ''; this.emit(); return;
    }
    try { await this.bridge.request('command', payload); }
    catch (e) {
      if (gen !== this.generation) return;
      this.state.message = e.message === 'UNKNOWN_OUTCOME' ? 'CHECKING' : 'COMMAND_FAILED_CHECKING';
    }
    if (gen !== this.generation) return;
    this.state.pending = { id: id, phase: 'checking' };
    if (this.state.message === 'SENDING') this.state.message = 'CHECKING';
    this.emit(); await this.refresh();
  }
  // One explicit tap switches the eligible lights of one room, one command at a time, never retried. It stops at the first
  // light whose refreshed state is not the requested one (failed, unknown or slow device), so a fault never fans out.
  async setRoom(ids, on) {
    if (typeof on !== 'boolean' || !Array.isArray(ids) || this.batchActive) return;
    var self = this; var gen = this.generation;
    var seen = new Set();
    var targets = ids.filter(function (id) {
      if (typeof id !== 'string' || !/^light\.[a-z0-9_]+$/.test(id) || seen.has(id)) return false;
      seen.add(id); return self.state.selectedIds.indexOf(id) >= 0;
    });
    function lookup(id) { return self.state.lights.filter(function (l) { return l.id === id; })[0]; }
    targets = targets.filter(function (id) { var l = lookup(id); return l && l.available && typeof l.on === 'boolean' && l.on !== on; });
    if (!targets.length || !canCommand(this.state, lookup(targets[0]), this.clock())) return;
    this.batchActive = true; this.state.batch = true; this.emit();
    try {
      for (var i = 0; i < targets.length; i++) {
        if (gen !== this.generation) return;
        var light = lookup(targets[i]);
        if (!light || light.on === on) continue;
        await this.sendCommand(targets[i], { on: on }, true);
        if (gen !== this.generation) return;
        var after = lookup(targets[i]);
        if (this.state.pending || !after || after.on !== on) { if (!this.state.pending) this.state.message = 'ROOM_STOPPED'; break; }
      }
    } finally {
      if (gen === this.generation) { this.batchActive = false; this.state.batch = false; this.emit(); }
    }
  }
  async disconnect() {
    if (this.state.busy) return;
    this.pendingConnectId = null; this.newSession(); var gen = this.generation;
    this.state.busy = true; this.emit();
    try {
      if (this.bridge.available) await this.bridge.request('disconnect');
      if (gen !== this.generation) return;
      this.state.configured = false; this.state.demo = false; this.state.selectedIds = []; this.state.lights = []; this.state.selectedReadingIds = []; this.state.readings = [];
      this.state.url = ''; this.state.view = 'connect'; this.state.message = '';
    } catch (e) { if (gen === this.generation) { this.state.failed = true; this.state.message = e.message; } }
    finally { if (gen === this.generation) { this.state.busy = false; this.emit(); } }
  }
}
