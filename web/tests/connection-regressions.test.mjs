import test from 'node:test';
import assert from 'node:assert/strict';
import { HubStore } from '../store.js';
import { Bridge, safeError } from '../bridge.js';
import { credentialDraft, preserveCredentialView } from '../credentials.js';
function fixture() {
  const calls = [];
  const bridge = { available: true, reset() {}, request(op, payload) {
    calls.push({ op, payload });
    return Promise.resolve(op === 'config' || op === 'connect'
      ? { configured: true, url: 'https://saved.invalid', selectedIds: [] }
      : op === 'devices' ? { lights: [], areas: [] } : {});
  } };
  return { bridge, calls, store: new HubStore(bridge) };
}
test('native errors use finite meaningful aliases, not sensitive messages', () => {
  const aliases = { AUTH: 'UNAUTHORIZED', CONNECTION: 'NETWORK_ERROR', NETWORK: 'NETWORK_ERROR', INSECURE_NOT_ALLOWED: 'HTTPS_REQUIRED', STALE_SESSION: 'SESSION_CHANGED', BUSY: 'BUSY', REFRESH_REQUIRED: 'REFRESH_REQUIRED', INVALID_SELECTION: 'INVALID_SELECTION' };
  for (const [code, expected] of Object.entries(aliases)) {
    assert.equal(safeError({ code, message: 'sensitive native detail' }), expected);
    assert.equal(safeError(code), expected);
  }
  assert.equal(safeError({ message: 'AUTH secret' }), 'REQUEST_FAILED');
  assert.equal(safeError({ code: '__proto__' }), 'REQUEST_FAILED');
});
test('bridge default outlasts native 20 second connection deadline and exposes request id', async () => {
  const host = new EventTarget(); const calls = [];
  host.HomeHub = { request: (...args) => calls.push(args) };
  const bridge = new Bridge(host);
  assert.ok(bridge.timeout >= 25000);
  const request = bridge.request('connect', { token: 'ephemeral' });
  assert.equal(request.id, calls[0][0]);
  const rejected = assert.rejects(request, { message: 'SESSION_CHANGED' });
  bridge.reset(); await rejected; bridge.destroy();
});
test('real config -> reconnect screen -> demo -> Forget deletes native credentials', async () => {
  const { bridge, calls, store } = fixture();
  await store.init(); store.newSession(); store.state.view = 'connect'; store.demo();
  assert.equal(calls.filter(c => c.op === 'cancelConnect').length, 0);
  assert.equal(calls.filter(c => c.op === 'disconnect').length, 0);
  await store.disconnect();
  assert.equal(calls.filter(c => c.op === 'disconnect').length, 1);
  assert.equal(store.state.configured, false);
  assert.equal(calls.filter(c => c.op === 'command').length, 0);
  assert.equal(bridge.available, true);
});
test('connect timeout cancels exactly its request then reconciles config, never retries', async () => {
  const { bridge, calls, store } = fixture(); const request = bridge.request.bind(bridge);
  bridge.request = (op, payload) => {
    if (op !== 'connect') return request(op, payload);
    calls.push({ op, payload }); const promise = Promise.reject(new Error('TIMEOUT'));
    promise.id = 'timed-out-connect'; return promise;
  };
  await store.connect('https://new.invalid', 'transient', false);
  assert.deepEqual(calls.map(c => c.op), ['connect', 'cancelConnect', 'config']);
  assert.deepEqual(calls[1].payload, { connectId: 'timed-out-connect' });
  assert.equal(store.state.url, 'https://saved.invalid');
  assert.equal(store.state.message, 'CONNECT_RECONCILED');
  assert.equal(store.pendingConnectId, null); assert.equal(store.state.busy, false);
});
test('demo targets only pending connect and ignores its late reply', async () => {
  const { bridge, calls, store } = fixture(); const request = bridge.request.bind(bridge);
  let finish;
  bridge.request = (op, payload) => {
    if (op !== 'connect') return request(op, payload);
    calls.push({ op, payload }); const promise = new Promise(resolve => { finish = resolve; });
    promise.id = 'pending-connect'; return promise;
  };
  const connecting = store.connect('https://new.invalid', 'transient', false);
  store.demo();
  assert.deepEqual(calls.map(c => c.op), ['connect', 'cancelConnect']);
  assert.deepEqual(calls[1].payload, { connectId: 'pending-connect' });
  finish({ configured: true, url: 'https://late.invalid', selectedIds: [] }); await connecting;
  assert.equal(store.state.demo, true); assert.equal(store.state.url, '');
  assert.equal(calls.filter(c => c.op === 'disconnect' || c.op === 'command').length, 0);
});
test('completed native connect is never canceled merely by entering demo', async () => {
  const { calls, store } = fixture(); await store.connect('https://new.invalid', 'transient', false);
  store.demo(); await Promise.resolve();
  assert.equal(calls.filter(c => c.op === 'cancelConnect').length, 0);
});
test('failed cancellation still reads config but does not trust it as final', async () => {
  const { bridge, calls, store } = fixture();
  bridge.request = (op, payload) => {
    calls.push({ op, payload });
    const promise = op === 'config' ? Promise.resolve({ configured: true, selectedIds: [] }) : Promise.reject(new Error(op === 'connect' ? 'TIMEOUT' : 'NETWORK_ERROR'));
    promise.id = op + '-id'; return promise;
  };
  await store.connect('https://new.invalid', 'transient', false);
  assert.deepEqual(calls.map(c => c.op), ['connect', 'cancelConnect', 'config']);
  assert.equal(store.state.configured, false); assert.equal(store.state.message, 'CONFIG_UNCERTAIN');
});
test('nonsecret credential drafts survive edits; visibility resume preserves connect view', () => {
  const draft = credentialDraft({ url: 'https://saved.invalid', allowInsecure: false, token: 'never-copy' });
  draft.url = 'http://assistant.local:8123'; draft.allowInsecure = true;
  assert.deepEqual(credentialDraft(draft), { url: 'http://assistant.local:8123', allowInsecure: true });
  assert.equal(JSON.stringify(draft).includes('never-copy'), false);
  assert.equal(preserveCredentialView('connect', false), true);
  assert.equal(preserveCredentialView('dashboard', false), false);
  assert.equal(preserveCredentialView('connect', true), false);
});
