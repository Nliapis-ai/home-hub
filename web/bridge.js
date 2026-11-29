export function safeError(error) {
  var code = error && typeof error === 'object' ? error.code : error;
  var aliases = { AUTH: 'UNAUTHORIZED', CONNECTION: 'NETWORK_ERROR', NETWORK: 'NETWORK_ERROR',
    INSECURE_NOT_ALLOWED: 'HTTPS_REQUIRED', STALE_SESSION: 'SESSION_CHANGED' };
  var known = ['UNKNOWN_OUTCOME', 'UNAUTHORIZED', 'NETWORK_ERROR', 'INVALID_URL', 'HTTPS_REQUIRED', 'TIMEOUT', 'SESSION_CHANGED', 'NO_BRIDGE', 'BUSY', 'REFRESH_REQUIRED', 'INVALID_SELECTION'];
  if (typeof code !== 'string') return 'REQUEST_FAILED';
  if (Object.prototype.hasOwnProperty.call(aliases, code)) return aliases[code];
  return known.indexOf(code) >= 0 ? code : 'REQUEST_FAILED';
}
export class Bridge {
  constructor(host, timeout) {
    this.host = host;
    this.timeout = timeout || 25000;
    this.prefix = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    this.counter = 0;
    this.pending = new Map();
    this.receive = this.receive.bind(this);
    host.addEventListener('hubresponse', this.receive);
  }
  get available() { return !!(this.host.HomeHub && typeof this.host.HomeHub.request === 'function'); }
  receive(event) {
    var reply = event.detail;
    if (!reply || !this.pending.has(reply.id)) return;
    var entry = this.pending.get(reply.id);
    this.pending.delete(reply.id); clearTimeout(entry.timer);
    if (reply.ok === true) entry.resolve(reply.data || {});
    else entry.reject(new Error(safeError(reply.error)));
  }
  request(operation, payload) {
    var self = this;
    var requestId = null;
    var promise = new Promise(function (resolve, reject) {
      if (!self.available) { reject(new Error('NO_BRIDGE')); return; }
      var id = self.prefix + '-' + (++self.counter);
      requestId = id;
      var timer = setTimeout(function () {
        self.pending.delete(id);
        reject(new Error(operation === 'command' ? 'UNKNOWN_OUTCOME' : 'TIMEOUT'));
      }, self.timeout);
      self.pending.set(id, { resolve: resolve, reject: reject, timer: timer });
      try { self.host.HomeHub.request(id, operation, JSON.stringify(payload || {})); }
      catch (_) {
        clearTimeout(timer); self.pending.delete(id);
        reject(new Error(operation === 'command' ? 'UNKNOWN_OUTCOME' : 'REQUEST_FAILED'));
      } finally { payload = null; }
    });
    promise.id = requestId;
    return promise;
  }
  reset() {
    this.pending.forEach(function (entry) { clearTimeout(entry.timer); entry.reject(new Error('SESSION_CHANGED')); });
    this.pending.clear();
  }
  destroy() { this.reset(); this.host.removeEventListener('hubresponse', this.receive); }
}
