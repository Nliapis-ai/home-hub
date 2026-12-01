package org.homehub.dashboard;

import android.content.Context;
import org.json.*;
import java.util.*;
import java.util.concurrent.*;
import java.io.OutputStream;

final class HubEngine {
    interface Reply { void deliver(String id, boolean ok, Object data, String code, long generation); }
    private final CredentialStore store;
    private final Reply reply;
    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS, new SynchronousQueue<>());
    private JSONObject saved;
    private final android.util.AtomicFile prefsFile;
    private AccessibilityPrefs prefs;
    private final Map<String,JSONObject> inventory = new HashMap<>();
    private final Map<String,JSONObject> readingInventory = new HashMap<>();
    private final java.util.concurrent.atomic.AtomicLong generation = new java.util.concurrent.atomic.AtomicLong();
    private volatile boolean closed;
    private final Object sessionCommit = new Object();
    private boolean commandActive, uncertain, refreshing, connecting;
    private volatile String connectId;
    private JSONObject previousConnection;
    private boolean connectCommitted;
    private static final String TEMPLATE = "{\"lights\":[{% for s in states.light %}{\"id\":{{ s.entity_id | to_json }},\"name\":{{ s.name | to_json }},\"state\":{{ s.state | to_json }},\"available\":{{ (s.state not in ['unavailable','unknown']) | to_json }},\"on\":{{ (s.state == 'on') | to_json }},\"brightness\":{{ s.attributes.get('brightness', none) | to_json }},\"supportedColorModes\":{{ s.attributes.get('supported_color_modes', []) | to_json }},\"areaId\":{{ area_id(s.entity_id) | to_json }},\"areaName\":{{ area_name(s.entity_id) | to_json }}}{% if not loop.last %},{% endif %}{% endfor %}],\"readings\":[{% set readings = (states.switch | list) + (states.sensor | selectattr('attributes.device_class', 'defined') | selectattr('attributes.device_class', 'in', ['power', 'energy']) | list) %}{% for s in readings %}{\"id\":{{ s.entity_id | to_json }},\"name\":{{ s.name | to_json }},\"domain\":{{ s.domain | to_json }},\"deviceClass\":{{ s.attributes.get('device_class', '') | to_json }},\"state\":{{ s.state | to_json }},\"unit\":{{ s.attributes.get('unit_of_measurement', '') | to_json }},\"available\":{{ (s.state not in ['unavailable','unknown']) | to_json }},\"areaId\":{{ area_id(s.entity_id) | to_json }},\"areaName\":{{ area_name(s.entity_id) | to_json }}}{% if not loop.last %},{% endif %}{% endfor %}]}";
    HubEngine(Context context, Reply reply) {
        this.reply = reply; store = new CredentialStore(context);
        prefsFile = new android.util.AtomicFile(new java.io.File(context.getNoBackupFilesDir(), "accessibility.prefs"));
        try { prefs = AccessibilityPrefs.decode(new String(prefsFile.readFully(), java.nio.charset.StandardCharsets.US_ASCII)); }
        catch (Exception ignored) { prefs = AccessibilityPrefs.DEFAULTS; }
        try { String value = store.load(); if (value != null) saved = new JSONObject(value); }
        catch (Exception ignored) { saved = null; store.clear(); }
    }
    boolean current(long value) { return !closed && value == generation.get(); }
    void close() { closed = true; generation.incrementAndGet(); workers.shutdownNow(); }
    void request(String id, String operation, String payload) {
        if (closed || id == null || id.length() > 128) return;
        if ("getPrefs".equals(operation) || "setPrefs".equals(operation)) { handlePrefs(id, operation, payload); return; }
        long epoch = generation.get();
        // Invalidate before waiting on the socket gate; serialize only with vault commits.
        boolean cancel = "cancelConnect".equals(operation);
        if (cancel) {
            try {
                if (payload == null || payload.length() > 32768) throw new Exception();
                JSONObject input = new JSONObject(payload);
                String target = input.has("connectId") ? input.getString("connectId") : null;
                // A late timeout for an older request must not cancel a newer connection.
                cancel = connectId != null && (target == null || connectId.equals(target));
            } catch (Exception e) { fail(id, "INVALID_REQUEST", epoch); return; }
        }
        if ("connect".equals(operation) || "disconnect".equals(operation) || cancel) {
            if ("connect".equals(operation)) {
                try {
                    if (payload == null || payload.length() > 32768) throw new Exception();
                    JSONObject candidate = new JSONObject(payload);
                    String token = candidate.getString("token");
                    if (token.isEmpty() || token.length() > 16384 || !token.matches("[!-~]+")) throw new EndpointPolicy.Failure("INVALID_TOKEN");
                    if (!(candidate.get("allowInsecure") instanceof Boolean)) throw new EndpointPolicy.Failure("INVALID_REQUEST");
                    new EndpointPolicy(candidate.getString("url"), candidate.getBoolean("allowInsecure"));
                } catch (EndpointPolicy.Failure e) { fail(id, e.code, epoch); return; }
                catch (Exception e) { fail(id, "INVALID_REQUEST", epoch); return; }
            }
            synchronized (sessionCommit) { epoch = generation.incrementAndGet(); }
        }
        synchronized (this) { requestLocked(id, operation, payload, epoch); }
    }
    // Device preferences are independent of the connection session: no epoch, busy or saved-connection logic,
    // and the reply is addressed to the current generation so a connection change cannot turn success into STALE_SESSION.
    private void handlePrefs(String id, String operation, String payload) {
        long epoch = generation.get();
        try {
            if ("setPrefs".equals(operation)) {
                if (payload == null || payload.length() > 1024) throw new IllegalArgumentException();
                JSONObject input = new JSONObject(payload);
                AccessibilityPrefs next = AccessibilityPrefs.fromValues(input.opt("largeTargets"), input.opt("dwell"), input.opt("dwellMs"));
                savePrefs(next);
                synchronized (this) { prefs = next; }
            }
            success(id, prefsJson(), generation.get());
        } catch (IllegalArgumentException | JSONException e) { fail(id, "INVALID_REQUEST", generation.get());
        } catch (Exception e) { fail(id, "STORAGE_OR_RESPONSE", generation.get()); }
    }
    private void requestLocked(String id, String operation, String payload, long epoch) {
        try {
            requireCurrent(epoch);
            if (payload == null || payload.length() > 32768) throw new EndpointPolicy.Failure("INVALID_REQUEST");
            JSONObject input = new JSONObject(payload);
            if ("disconnect".equals(operation)) {
                saved = null; inventory.clear(); readingInventory.clear(); commandActive = uncertain = refreshing = connecting = false; store.clear();
                connectId = null; previousConnection = null; connectCommitted = false;
                success(id, config(), epoch); return;
            }
            if ("cancelConnect".equals(operation)) {
                String target = input.has("connectId") ? input.getString("connectId") : null;
                if (connectId != null && (target == null || connectId.equals(target))) {
                    inventory.clear(); readingInventory.clear(); commandActive = uncertain = refreshing = connecting = false;
                    if (connectCommitted) persist(previousConnection, epoch);
                    connectId = null; previousConnection = null; connectCommitted = false;
                }
                success(id, config(), epoch); return;
            }
            if ("config".equals(operation)) { success(id, config(), epoch); return; }
            if ("connect".equals(operation)) {
                inventory.clear(); readingInventory.clear(); commandActive = uncertain = refreshing = connecting = false;
                if (workers.getActiveCount() >= 2) throw new EndpointPolicy.Failure("BUSY");
                String token = input.getString("token");
                if (token.isEmpty() || token.length() > 16384 || !token.matches("[!-~]+")) throw new EndpointPolicy.Failure("INVALID_TOKEN");
                boolean allow = input.getBoolean("allowInsecure");
                EndpointPolicy endpoint = new EndpointPolicy(input.getString("url"), allow);
                inventory.clear(); readingInventory.clear(); commandActive = uncertain = refreshing = false; connecting = true;
                connectId = id; previousConnection = saved; connectCommitted = false;
                submit(id, operation, input, epoch, endpoint, token); return;
            }
            if (saved == null) throw new EndpointPolicy.Failure("NOT_CONFIGURED");
            if (connecting) throw new EndpointPolicy.Failure("BUSY");
            if ("saveSelection".equals(operation)) {
                if (commandActive || refreshing) throw new EndpointPolicy.Failure("BUSY");
                JSONArray ids = input.getJSONArray("entityIds"), clean = new JSONArray(); Set<String> seen = new HashSet<>();
                if (ids.length() > 2048) throw new EndpointPolicy.Failure("INVALID_SELECTION");
                for (int i = 0; i < ids.length(); i++) {
                    String value = ids.getString(i);
                    if ((!inventory.containsKey(value) && !selected(value)) || !seen.add(value)) throw new EndpointPolicy.Failure("INVALID_SELECTION");
                    clean.put(value);
                }
                JSONArray cleanReadings = saved.optJSONArray("selectedReadingIds");
                if (cleanReadings == null) cleanReadings = new JSONArray();
                if (input.has("readingIds")) {
                    JSONArray readingIds = input.getJSONArray("readingIds"); cleanReadings = new JSONArray(); seen.clear();
                    if (readingIds.length() > 2048) throw new EndpointPolicy.Failure("INVALID_SELECTION");
                    for (int i = 0; i < readingIds.length(); i++) {
                        Object item = readingIds.get(i);
                        if (!(item instanceof String)) throw new EndpointPolicy.Failure("INVALID_SELECTION");
                        String value = (String)item;
                        if ((!readingInventory.containsKey(value) && !selectedReading(value)) || !seen.add(value)) throw new EndpointPolicy.Failure("INVALID_SELECTION");
                        cleanReadings.put(value);
                    }
                }
                JSONObject next = new JSONObject(saved.toString()); next.put("selectedIds", clean).put("selectedReadingIds", cleanReadings); persist(next, epoch);
                success(id, new JSONObject().put("selectedIds", clean).put("selectedReadingIds", cleanReadings), epoch); return;
            }
            if (!"devices".equals(operation) && !"command".equals(operation)) throw new EndpointPolicy.Failure("UNSUPPORTED_OPERATION");
            if (commandActive || refreshing) throw new EndpointPolicy.Failure("BUSY");
            if ("command".equals(operation)) {
                if (uncertain) throw new EndpointPolicy.Failure("REFRESH_REQUIRED");
                String entity = input.getString("entityId");
                if (!entity.matches("light\\.[a-z0-9_]+")) throw new EndpointPolicy.Failure("INVALID_DEVICE");
                JSONObject light = inventory.get(entity);
                if (light == null || !selected(entity) || !light.getBoolean("available")) throw new EndpointPolicy.Failure("INVALID_DEVICE");
                if (!Arrays.asList("on", "off").contains(light.optString("state"))) throw new EndpointPolicy.Failure("INVALID_DEVICE");
                if (!(input.get("on") instanceof Boolean)) throw new EndpointPolicy.Failure("INVALID_REQUEST");
                Iterator<String> fields = input.keys();
                while (fields.hasNext()) {
                    String field = fields.next();
                    if (!Arrays.asList("on", "entityId", "brightness", "rgb").contains(field)) throw new EndpointPolicy.Failure("INVALID_REQUEST");
                }
                if (input.has("brightness")) {
                    if (!input.getBoolean("on")) throw new EndpointPolicy.Failure("INVALID_REQUEST");
                    if (!supportsMode(light, false)) throw new EndpointPolicy.Failure("UNSUPPORTED_CAPABILITY");
                    if (!integerInRange(input.get("brightness"), 1, 255)) throw new EndpointPolicy.Failure("INVALID_BRIGHTNESS");
                }
                if (input.has("rgb")) {
                    if (!input.getBoolean("on")) throw new EndpointPolicy.Failure("INVALID_REQUEST");
                    if (!supportsMode(light, true)) throw new EndpointPolicy.Failure("UNSUPPORTED_CAPABILITY");
                    JSONArray rgb = input.optJSONArray("rgb");
                    if (rgb == null || rgb.length() != 3) throw new EndpointPolicy.Failure("INVALID_RGB");
                    for (int i = 0; i < 3; i++) if (!integerInRange(rgb.get(i), 0, 255)) throw new EndpointPolicy.Failure("INVALID_RGB");
                }
                commandActive = true;
            } else refreshing = true;
            submit(id, operation, input, epoch, new EndpointPolicy(saved.getString("url"), saved.getBoolean("allowInsecure")), saved.getString("token"));
        } catch (EndpointPolicy.Failure e) { fail(id, e.code, epoch); }
        catch (Exception e) { fail(id, "INVALID_REQUEST", epoch); }
    }
    private void submit(String id, String op, JSONObject input, long epoch, EndpointPolicy endpoint, String token) {
        try { workers.execute(() -> execute(id, op, input, epoch, endpoint, token)); }
        catch (RejectedExecutionException e) {
            if ("command".equals(op)) commandActive = false;
            if ("devices".equals(op)) refreshing = false;
            if ("connect".equals(op)) connecting = false;
            fail(id, "BUSY", epoch);
        }
    }
    private void execute(String id, String op, JSONObject input, long epoch, EndpointPolicy endpoint, String token) {
        try {
            Transport.Guard guard = new Transport.Guard() {
                public void check() throws EndpointPolicy.Failure { synchronized (HubEngine.this) { requireCurrent(epoch); } }
                public void send(OutputStream out, byte[] headers, byte[] body) throws Exception {
                    synchronized (HubEngine.this) {
                        requireCurrent(epoch);
                        out.write(headers); out.write(body); out.flush();
                    }
                }
            };
            Object result;
            if ("connect".equals(op)) {
                String body = Transport.request(endpoint, token, "/api/", null, false, guard);
                JSONObject verified = new JSONObject(body);
                if (!"API running.".equals(verified.optString("message"))) throw new EndpointPolicy.Failure("UNSUPPORTED");
                synchronized (this) {
                    requireCurrent(epoch);
                    JSONObject next = new JSONObject().put("url", endpoint.base).put("token", token).put("allowInsecure", input.getBoolean("allowInsecure")).put("selectedIds", new JSONArray()).put("selectedReadingIds", new JSONArray());
                    persist(next, epoch); connectCommitted = true; connecting = false; result = config();
                }
            } else if ("devices".equals(op)) {
                String body = Transport.request(endpoint, token, "/api/template", new JSONObject().put("template", TEMPLATE).toString(), false, guard);
                JSONObject discovered;
                try { discovered = normalize(new JSONObject(body)); }
                catch (Exception e) { throw new EndpointPolicy.Failure("UNSUPPORTED_DISCOVERY"); }
                synchronized (this) {
                    requireCurrent(epoch); inventory.clear(); readingInventory.clear(); JSONArray lights = discovered.getJSONArray("lights");
                    for (int i = 0; i < lights.length(); i++) { JSONObject light = lights.getJSONObject(i); inventory.put(light.getString("id"), light); }
                    JSONArray readings = discovered.getJSONArray("readings");
                    for (int i = 0; i < readings.length(); i++) { JSONObject reading = readings.getJSONObject(i); readingInventory.put(reading.getString("id"), reading); }
                    uncertain = false; refreshing = false; result = discovered;
                }
            } else {
                boolean on = input.getBoolean("on");
                JSONObject body = new JSONObject().put("entity_id", input.getString("entityId"));
                if (on && input.has("brightness")) body.put("brightness", input.getInt("brightness"));
                if (on && input.has("rgb")) body.put("rgb_color", input.getJSONArray("rgb"));
                Transport.request(endpoint, token, "/api/services/light/" + (on ? "turn_on" : "turn_off"), body.toString(), true, guard);
                result = new JSONObject().put("accepted", true);
            }
            synchronized (this) { requireCurrent(epoch); success(id, result, epoch); }
        } catch (EndpointPolicy.Failure e) {
            synchronized (this) { if (epoch == generation.get() && "UNKNOWN_OUTCOME".equals(e.code)) uncertain = true; fail(id, e.code, epoch); }
        } catch (Exception e) {
            synchronized (this) {
                boolean command = "command".equals(op);
                if (command && epoch == generation.get()) uncertain = true;
                fail(id, command ? "UNKNOWN_OUTCOME" : "STORAGE_OR_RESPONSE", epoch);
            }
        }
        finally {
            synchronized (this) {
                if (epoch == generation.get()) {
                    if ("command".equals(op)) commandActive = false;
                    if ("devices".equals(op)) refreshing = false;
                    if ("connect".equals(op)) connecting = false;
                }
            }
        }
    }
    private static boolean integerInRange(Object value, int min, int max) {
        if (!(value instanceof Number)) return false;
        double number = ((Number)value).doubleValue();
        return !Double.isNaN(number) && !Double.isInfinite(number) && number == Math.rint(number) && number >= min && number <= max;
    }
    private static boolean supportsMode(JSONObject light, boolean rgb) {
        JSONArray modes = light.optJSONArray("supportedColorModes");
        if (modes == null) return false;
        List<String> allowed = rgb ? Arrays.asList("hs", "xy", "rgb", "rgbw", "rgbww")
            : Arrays.asList("brightness", "color_temp", "hs", "xy", "rgb", "rgbw", "rgbww", "white");
        for (int i = 0; i < modes.length(); i++) {
            Object mode = modes.opt(i);
            if (mode instanceof String && allowed.contains(mode)) return true;
        }
        return false;
    }
    private JSONObject normalize(JSONObject source) throws Exception {
        JSONArray raw = source.getJSONArray("lights"), lights = new JSONArray(), areas = new JSONArray(); Set<String> ids = new HashSet<>(), areaIds = new HashSet<>();
        if (raw.length() > 10000) throw new Exception();
        for (int i = 0; i < raw.length(); i++) {
            JSONObject light = raw.getJSONObject(i); String id = light.getString("id");
            if (!id.matches("light\\.[a-z0-9_]+") || !ids.add(id)) throw new Exception();
            JSONObject clean = new JSONObject().put("id", id).put("name", light.getString("name")).put("state", light.getString("state"))
                .put("available", light.getBoolean("available")).put("on", light.getBoolean("on"))
                .put("brightness", light.opt("brightness")).put("supportedColorModes", light.getJSONArray("supportedColorModes"))
                .put("areaId", light.opt("areaId")).put("areaName", light.opt("areaName"));
            lights.put(clean);
            if (!clean.isNull("areaId") && !clean.isNull("areaName")) {
                String area = clean.getString("areaId");
                if (areaIds.add(area)) areas.put(new JSONObject().put("id", area).put("name", clean.getString("areaName")));
            }
        }
        JSONArray rawReadings = source.has("readings") ? source.getJSONArray("readings") : new JSONArray();
        JSONArray readings = new JSONArray();
        if (rawReadings.length() > 10000) throw new Exception();
        for (int i = 0; i < rawReadings.length(); i++) {
            JSONObject reading = rawReadings.getJSONObject(i);
            String id = reading.getString("id"), domain = reading.getString("domain"), deviceClass = reading.optString("deviceClass", "");
            boolean supported = ("switch".equals(domain) && id.matches("switch\\.[a-z0-9_]+")) ||
                ("sensor".equals(domain) && id.matches("sensor\\.[a-z0-9_]+") && Arrays.asList("power", "energy").contains(deviceClass));
            if (!supported || !ids.add(id)) throw new Exception();
            String state = reading.getString("state");
            JSONObject clean = new JSONObject().put("id", id).put("name", reading.getString("name")).put("domain", domain)
                .put("deviceClass", "sensor".equals(domain) ? deviceClass : "").put("state", state)
                .put("unit", reading.optString("unit", "")).put("available", reading.getBoolean("available") && !Arrays.asList("unknown", "unavailable").contains(state))
                .put("areaId", reading.opt("areaId")).put("areaName", reading.opt("areaName"));
            readings.put(clean);
            if (!clean.isNull("areaId") && !clean.isNull("areaName")) {
                String area = clean.getString("areaId");
                if (areaIds.add(area)) areas.put(new JSONObject().put("id", area).put("name", clean.getString("areaName")));
            }
        }
        return new JSONObject().put("lights", lights).put("readings", readings).put("areas", areas);
    }
    private void persist(JSONObject next, long epoch) throws Exception {
        synchronized (sessionCommit) {
            requireCurrent(epoch);
            if (next == null) store.clear(); else store.save(next.toString());
            saved = next;
        }
    }
    private boolean selected(String id) throws JSONException {
        JSONArray ids = saved.getJSONArray("selectedIds"); for (int i = 0; i < ids.length(); i++) if (id.equals(ids.getString(i))) return true; return false;
    }
    private boolean selectedReading(String id) throws JSONException {
        JSONArray ids = saved.optJSONArray("selectedReadingIds");
        if (ids == null) return false;
        for (int i = 0; i < ids.length(); i++) if (id.equals(ids.getString(i))) return true;
        return false;
    }
    private void requireCurrent(long epoch) throws EndpointPolicy.Failure { if (closed || epoch != generation.get()) throw new EndpointPolicy.Failure("STALE_SESSION"); }
    private JSONObject config() throws JSONException {
        JSONObject result = new JSONObject().put("configured", saved != null).put("selectedIds", saved == null ? new JSONArray() : saved.getJSONArray("selectedIds")).put("allowInsecure", saved != null && saved.getBoolean("allowInsecure"));
        JSONArray selectedReadings = saved == null ? null : saved.optJSONArray("selectedReadingIds");
        result.put("selectedReadingIds", selectedReadings == null ? new JSONArray() : selectedReadings);
        if (saved != null) result.put("url", saved.getString("url")); return result;
    }
    private synchronized JSONObject prefsJson() throws JSONException {
        return new JSONObject().put("largeTargets", prefs.largeTargets).put("dwell", prefs.dwell).put("dwellMs", prefs.dwellMs);
    }
    private void savePrefs(AccessibilityPrefs value) throws java.io.IOException {
        java.io.FileOutputStream out = null;
        try { out = prefsFile.startWrite(); out.write(value.encode().getBytes(java.nio.charset.StandardCharsets.US_ASCII)); prefsFile.finishWrite(out); }
        catch (java.io.IOException e) { if (out != null) prefsFile.failWrite(out); throw e; }
    }
    private void success(String id, Object data, long epoch) { reply.deliver(id, true, data, null, epoch); }
    private void fail(String id, String code, long epoch) { reply.deliver(id, false, null, epoch == generation.get() ? code : "STALE_SESSION", epoch); }
}
