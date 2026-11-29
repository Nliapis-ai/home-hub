package org.homehub.dashboard;

import java.net.InetAddress;
import java.io.*;
import java.lang.reflect.*;

public final class HostChecks {
    private static int checks;
    private static void check(boolean value) { checks++; if (!value) throw new AssertionError("Check " + checks); }
    private static void reject(String url, boolean insecure, String expected) throws Exception {
        try { new EndpointPolicy(url, insecure); throw new AssertionError("Accepted invalid endpoint"); }
        catch (EndpointPolicy.Failure e) { check(expected.equals(e.code)); }
    }
    public static void main(String[] args) throws Exception {
        check(new EndpointPolicy("https://example.invalid:8123/", false).base.equals("https://example.invalid:8123"));
        check(new EndpointPolicy("http://192.168.1.2:8123", true).port == 8123);
        reject("http://192.168.1.2", false, "INSECURE_NOT_ALLOWED");
        for (String url : new String[]{"file:///secret", "https://u:p@example.invalid", "https://example.invalid/path", "https://example.invalid/?token=x", "https://example.invalid/#x", "https://example.invalid:0", "https://example.invalid:65536", "https://example.invalid\r\nInjected: x", "ftp://example.invalid", "https://example.invalid/%2f"}) reject(url, true, "INVALID_URL");
        for (String address : new String[]{"10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.2", "fd00::1"}) check(EndpointPolicy.privateAddress(InetAddress.getByName(address)));
        for (String address : new String[]{"127.0.0.1", "0.0.0.0", "169.254.1.1", "172.15.0.1", "172.32.0.1", "192.0.0.1", "8.8.8.8", "::1", "fe80::1", "ff02::1", "2001:db8::1"}) check(!EndpointPolicy.privateAddress(InetAddress.getByName(address)));
        Method line = Transport.class.getDeclaredMethod("line", InputStream.class); line.setAccessible(true);
        check("HTTP/1.1 200 OK".equals(line.invoke(null, new ByteArrayInputStream("HTTP/1.1 200 OK\r\n".getBytes("US-ASCII")))));
        try { line.invoke(null, new ByteArrayInputStream("unfinished".getBytes("US-ASCII"))); throw new AssertionError(); } catch (InvocationTargetException e) { check(e.getCause() instanceof EOFException); }
        if (args.length == 1) {
            java.nio.file.Path root = java.nio.file.Paths.get(args[0]);
            String activity = java.nio.file.Files.readString(root.resolve("app/src/main/java/org/homehub/dashboard/MainActivity.java"));
            check(activity.contains("setWebContentsDebuggingEnabled(BuildConfig.DEBUG)"));
            String bridge = activity.substring(activity.indexOf("@JavascriptInterface"), activity.indexOf("}, \"HomeHub\")"));
            check(!bridge.contains("runOnUiThread"));
            check(bridge.contains("engine.request(id, operation, payloadJson)"));
            String engine = java.nio.file.Files.readString(root.resolve("app/src/main/java/org/homehub/dashboard/HubEngine.java"));
            check(engine.contains("new SynchronousQueue<>()"));
            check(engine.contains("boolean current(long value) { return !closed && value == generation.get(); }"));
            check(engine.contains("command ? \"UNKNOWN_OUTCOME\" : \"STORAGE_OR_RESPONSE\""));
            check(engine.contains("if (command && epoch == generation.get()) uncertain = true"));
            check(engine.contains("(!inventory.containsKey(value) && !selected(value)) || !seen.add(value)"));
            check(engine.contains("light == null || !selected(entity) || !light.getBoolean(\"available\")"));
            // Static source guards only: these do not execute Android/JSONObject command validation.
            String command = engine.substring(engine.indexOf("if (\"command\".equals(operation)) {"), engine.indexOf("commandActive = true;"));
            check(command.contains("Arrays.asList(\"on\", \"entityId\", \"brightness\", \"rgb\").contains(field)"));
            check(command.contains("!supportsMode(light, false)"));
            check(command.contains("!supportsMode(light, true)"));
            check(command.contains("integerInRange(input.get(\"brightness\"), 1, 255)"));
            check(command.contains("rgb == null || rgb.length() != 3"));
            check(command.contains("integerInRange(rgb.get(i), 0, 255)"));
            check(command.indexOf("!input.getBoolean(\"on\")") != command.lastIndexOf("!input.getBoolean(\"on\")"));
            check(command.contains("Arrays.asList(\"on\", \"off\").contains(light.optString(\"state\"))"));
            check(engine.contains("!Double.isNaN(number) && !Double.isInfinite(number) && number == Math.rint(number) && number >= min && number <= max"));
            check(engine.contains("rgb ? Arrays.asList(\"hs\", \"xy\", \"rgb\", \"rgbw\", \"rgbww\")"));
            check(engine.contains("Arrays.asList(\"brightness\", \"color_temp\", \"hs\", \"xy\", \"rgb\", \"rgbw\", \"rgbww\", \"white\")"));
            check(engine.contains("body.put(\"rgb_color\", input.getJSONArray(\"rgb\"))"));
            check(engine.contains("\"/api/services/light/\" + (on ? \"turn_on\" : \"turn_off\")"));
            check(!command.contains("submit(") && !command.contains("Transport.request"));
            // Readings guards are static as well; real HA template/service integration is not exercised.
            check(engine.contains("Map<String,JSONObject> readingInventory = new HashMap<>()"));
            check(engine.contains("(states.switch | list) + (states.sensor | selectattr('attributes.device_class', 'defined') | selectattr('attributes.device_class', 'in', ['power', 'energy']) | list)"));
            check(engine.contains("readingInventory.put(reading.getString(\"id\"), reading)"));
            check(engine.contains("source.has(\"readings\") ? source.getJSONArray(\"readings\") : new JSONArray()"));
            check(engine.contains("Arrays.asList(\"power\", \"energy\").contains(deviceClass)"));
            check(engine.contains("(!readingInventory.containsKey(value) && !selectedReading(value)) || !seen.add(value)"));
            check(engine.contains("if (input.has(\"readingIds\"))"));
            check(engine.contains("JSONArray cleanReadings = saved.optJSONArray(\"selectedReadingIds\")"));
            check(engine.contains("selectedReadings == null ? new JSONArray() : selectedReadings"));
            check(engine.contains(".put(\"selectedReadingIds\", cleanReadings)"));
            check(command.contains("entity.matches(\"light\\\\.[a-z0-9_]+\")"));
            check(!command.contains("readingInventory.get("));
            check(!engine.contains("/api/services/switch/") && !engine.contains("/api/services/sensor/"));
            check(engine.contains("inventory.clear(); readingInventory.clear();"));
            int cancellation = engine.indexOf("if (\"cancelConnect\".equals(operation)) {");
            String cancelBody = engine.substring(cancellation, engine.indexOf("if (\"config\".equals(operation))", cancellation));
            check(cancelBody.contains("if (connectCommitted) persist(previousConnection, epoch)"));
            check(cancelBody.contains("target == null || connectId.equals(target)"));
            check(!cancelBody.contains("Transport.request") && !cancelBody.contains("submit("));
            check(engine.contains("connectId = id; previousConnection = saved; connectCommitted = false"));
            check(engine.contains("persist(next, epoch); connectCommitted = true"));
            String release = java.nio.file.Files.readString(root.resolve("app/build/generated/source/buildConfig/release/org/homehub/dashboard/BuildConfig.java"));
            check(release.contains("boolean DEBUG = false"));
        }
        System.out.println("PASS " + checks + " offline endpoint/parser/static checks; no network used.");
    }
}
