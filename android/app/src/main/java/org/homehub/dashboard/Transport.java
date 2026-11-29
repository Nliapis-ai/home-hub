package org.homehub.dashboard;

import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import javax.net.ssl.*;

/** A single socket per request: no redirects, proxy credentials, or automatic retries. */
final class Transport {
    private static final java.util.concurrent.ScheduledThreadPoolExecutor DEADLINES = new java.util.concurrent.ScheduledThreadPoolExecutor(1, runnable -> {
        Thread thread = new Thread(runnable, "hub-deadlines"); thread.setDaemon(true); return thread;
    });
    static { DEADLINES.setRemoveOnCancelPolicy(true); }
    interface Guard { void check() throws EndpointPolicy.Failure; void send(OutputStream out, byte[] headers, byte[] body) throws Exception; }
    static String request(EndpointPolicy endpoint, String token, String path, String body, boolean command, Guard guard) throws EndpointPolicy.Failure {
        boolean handedOver = false;
        long deadline = System.nanoTime() + 20_000_000_000L;
        try {
            InetAddress address = endpoint.resolve();
            guard.check();
            if (System.nanoTime() > deadline) throw new IOException();
            try (Socket raw = new Socket()) {
                java.util.concurrent.ScheduledFuture<?> expiry = DEADLINES.schedule(() -> {
                    try { raw.close(); } catch (IOException ignored) { }
                }, Math.max(1, deadline - System.nanoTime()), java.util.concurrent.TimeUnit.NANOSECONDS);
                try {
                raw.connect(new InetSocketAddress(address, endpoint.port), 6000);
                raw.setSoTimeout(6000);
                Socket socket = raw;
                if (endpoint.secure) {
                    SSLSocket tls = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(raw, endpoint.host, endpoint.port, true);
                    tls.setSoTimeout(6000); tls.startHandshake();
                    if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(endpoint.host, tls.getSession())) throw new SSLHandshakeException("HOSTNAME");
                    socket = tls;
                }
                if (System.nanoTime() > deadline) throw new IOException();
                byte[] payload = body == null ? new byte[0] : body.getBytes(StandardCharsets.UTF_8);
                String headers = (body == null ? "GET " : "POST ") + path + " HTTP/1.1\r\nHost: " + endpoint.uri.getRawAuthority()
                    + "\r\nAuthorization: Bearer " + token + "\r\nAccept: application/json\r\nConnection: close\r\n"
                    + (body == null ? "" : "Content-Type: application/json\r\nContent-Length: " + payload.length + "\r\n") + "\r\n";
                handedOver = true;
                guard.send(socket.getOutputStream(), headers.getBytes(StandardCharsets.US_ASCII), payload);
                InputStream in = new BufferedInputStream(socket.getInputStream());
                String[] status = line(in).split(" ");
                if (status.length < 2 || !status[0].startsWith("HTTP/1.")) throw new IOException();
                int code = Integer.parseInt(status[1]);
                Map<String,String> fields = new HashMap<>();
                int total = 0;
                while (true) {
                    String line = line(in); total += line.length(); if (total > 32768) throw new IOException();
                    if (line.isEmpty()) break;
                    int colon = line.indexOf(':'); if (colon < 1) throw new IOException();
                    fields.put(line.substring(0, colon).toLowerCase(Locale.ROOT), line.substring(colon + 1).trim());
                }
                if (code == 401 || code == 403) throw new EndpointPolicy.Failure("AUTH");
                if (code < 200 || code >= 300) throw new EndpointPolicy.Failure(command ? "UNKNOWN_OUTCOME" : (code == 404 ? "UNSUPPORTED" : "CONNECTION"));
                ByteArrayOutputStream result = new ByteArrayOutputStream();
                if ("chunked".equalsIgnoreCase(fields.get("transfer-encoding"))) {
                    while (true) {
                        String sizeLine = line(in).split(";", 2)[0]; int size = Integer.parseInt(sizeLine.trim(), 16);
                        if (size < 0 || size > 2_097_152 - result.size()) throw new IOException();
                        if (size == 0) break;
                        copy(in, result, size, deadline); if (!line(in).isEmpty()) throw new IOException();
                    }
                } else if (fields.containsKey("content-length")) {
                    int length = Integer.parseInt(fields.get("content-length"));
                    if (length < 0 || length > 2_097_152) throw new IOException();
                    copy(in, result, length, deadline);
                } else {
                    byte[] buffer = new byte[4096]; int n;
                    while ((n = in.read(buffer)) != -1) { result.write(buffer, 0, n); if (result.size() > 2_097_152 || System.nanoTime() > deadline) throw new IOException(); }
                }
                guard.check();
                return result.toString("UTF-8");
                } finally { expiry.cancel(false); }
            }
        } catch (EndpointPolicy.Failure e) { throw e; }
        catch (Exception e) { throw new EndpointPolicy.Failure(command && handedOver ? "UNKNOWN_OUTCOME" : (command ? "NETWORK" : "CONNECTION")); }
    }
    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(); int previous = -1;
        for (int i = 0; i < 8192; i++) {
            int b = in.read(); if (b < 0) throw new EOFException();
            if (previous == '\r' && b == '\n') { byte[] bytes = out.toByteArray(); return new String(bytes, 0, bytes.length - 1, StandardCharsets.US_ASCII); }
            out.write(b); previous = b;
        }
        throw new IOException();
    }
    private static void copy(InputStream in, ByteArrayOutputStream out, int remaining, long deadline) throws IOException {
        byte[] buffer = new byte[4096];
        while (remaining > 0) {
            if (System.nanoTime() > deadline) throw new IOException();
            int n = in.read(buffer, 0, Math.min(buffer.length, remaining)); if (n < 0) throw new EOFException();
            out.write(buffer, 0, n); remaining -= n;
        }
    }
}
