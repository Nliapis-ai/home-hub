package org.homehub.dashboard;

import java.io.File;
import java.io.FileInputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.Socket;
import java.nio.file.Files;
import java.security.KeyStore;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLServerSocket;
import javax.net.ssl.TrustManagerFactory;

/** HTTPS behaviour of the real Transport against local TLS servers on loopback. Needs keytool from the running JDK. */
final class TlsChecks {
    private static KeyStore makeKeyStore(File dir, String name, String san) throws Exception {
        File file = new File(dir, name + ".p12");
        String keytool = System.getProperty("java.home") + File.separator + "bin" + File.separator
            + (System.getProperty("os.name").toLowerCase().contains("win") ? "keytool.exe" : "keytool");
        Process process = new ProcessBuilder(keytool, "-genkeypair", "-alias", name, "-keyalg", "RSA", "-keysize", "2048", "-dname", "CN=" + name,
            "-ext", "san=" + san, "-validity", "2", "-storetype", "PKCS12", "-keystore", file.getPath(), "-storepass", "changeit", "-keypass", "changeit")
            .redirectErrorStream(true).start();
        process.getInputStream().readAllBytes();
        if (process.waitFor() != 0) throw new AssertionError("keytool failed");
        KeyStore store = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(file)) { store.load(in, "changeit".toCharArray()); }
        return store;
    }

    private static final class TlsServer implements AutoCloseable {
        final SSLServerSocket socket;
        final StringBuffer received = new StringBuffer();
        volatile int served;
        TlsServer(KeyStore store) throws Exception {
            KeyManagerFactory keys = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
            keys.init(store, "changeit".toCharArray());
            SSLContext context = SSLContext.getInstance("TLS");
            context.init(keys.getKeyManagers(), null, null);
            socket = (SSLServerSocket) context.getServerSocketFactory().createServerSocket(0, 5, InetAddress.getByName("127.0.0.1"));
            Thread thread = new Thread(() -> {
                while (!socket.isClosed()) {
                    try (Socket client = socket.accept()) {
                        client.setSoTimeout(1500);
                        byte[] buffer = new byte[4096];
                        int n = client.getInputStream().read(buffer);
                        if (n > 0) {
                            received.append(new String(buffer, 0, n, "US-ASCII"));
                            served++;
                            byte[] body = "{\"ok\":true}".getBytes("US-ASCII");
                            client.getOutputStream().write(("HTTP/1.1 200 OK\r\nContent-Length: " + body.length + "\r\nContent-Type: application/json\r\n\r\n").getBytes("US-ASCII"));
                            client.getOutputStream().write(body);
                            client.getOutputStream().flush();
                        }
                    } catch (Exception ignored) { }
                }
            }, "tls-test-server");
            thread.setDaemon(true);
            thread.start();
        }
        int port() { return socket.getLocalPort(); }
        public void close() throws Exception { socket.close(); }
    }

    private static final Transport.Guard NO_GUARD = new Transport.Guard() {
        public void check() { }
        public void send(OutputStream out, byte[] headers, byte[] body) throws Exception { out.write(headers); out.write(body); out.flush(); }
    };

    private static String failureCode(String url, boolean command) throws Exception {
        try {
            Transport.request(new EndpointPolicy(url, false), "SECRET-TOKEN-123", "/api/", null, command, NO_GUARD);
            return "OK";
        } catch (EndpointPolicy.Failure e) { return e.code; }
    }

    /** Returns the number of checks performed. Throws AssertionError on failure. */
    static int run() throws Exception {
        int checks = 0;
        File dir = Files.createTempDirectory("hub-tls").toFile();
        try {
            KeyStore good = makeKeyStore(dir, "good", "dns:localhost,ip:127.0.0.1");
            KeyStore wrongHost = makeKeyStore(dir, "wronghost", "dns:other.example");
            KeyStore untrusted = makeKeyStore(dir, "untrusted", "dns:localhost,ip:127.0.0.1");
            // Trust only "good" and "wronghost"; the default socket factory must be configured before its first use.
            KeyStore trust = KeyStore.getInstance("PKCS12");
            trust.load(null, null);
            trust.setCertificateEntry("good", good.getCertificate("good"));
            trust.setCertificateEntry("wronghost", wrongHost.getCertificate("wronghost"));
            TrustManagerFactory trustFactory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            trustFactory.init(trust);
            SSLContext defaults = SSLContext.getInstance("TLS");
            defaults.init(null, trustFactory.getTrustManagers(), null);
            SSLContext.setDefault(defaults);
            // The desktop JDK's default HostnameVerifier rejects everything (Android's checks the certificate), so install
            // a strict subjectAltName verifier here. This exercises Transport's rule: no token before the verifier approves.
            javax.net.ssl.HttpsURLConnection.setDefaultHostnameVerifier((host, session) -> {
                try {
                    java.security.cert.X509Certificate leaf = (java.security.cert.X509Certificate) session.getPeerCertificates()[0];
                    java.util.Collection<java.util.List<?>> names = leaf.getSubjectAlternativeNames();
                    if (names != null) for (java.util.List<?> entry : names) if (host.equals(entry.get(1))) return true;
                } catch (Exception ignored) { }
                return false;
            });
            try (TlsServer ok = new TlsServer(good); TlsServer bad = new TlsServer(untrusted); TlsServer mismatch = new TlsServer(wrongHost)) {
                // Trusted certificate for the requested host: succeeds, and only now is the token written.
                String body = Transport.request(new EndpointPolicy("https://localhost:" + ok.port(), false), "SECRET-TOKEN-123", "/api/", null, false, NO_GUARD);
                if (!"{\"ok\":true}".equals(body) || !ok.received.toString().contains("Authorization: Bearer SECRET-TOKEN-123")) throw new AssertionError("valid HTTPS");
                checks++;
                // Untrusted certificate: refused; a command is NETWORK (never sent), not UNKNOWN_OUTCOME.
                if (!"CONNECTION".equals(failureCode("https://localhost:" + bad.port(), false))) throw new AssertionError("untrusted read");
                if (!"NETWORK".equals(failureCode("https://localhost:" + bad.port(), true))) throw new AssertionError("untrusted command");
                checks += 2;
                // Trusted certificate for a different hostname: refused before any token is written.
                if (!"CONNECTION".equals(failureCode("https://localhost:" + mismatch.port(), false))) throw new AssertionError("mismatch read");
                if (!"NETWORK".equals(failureCode("https://localhost:" + mismatch.port(), true))) throw new AssertionError("mismatch command");
                checks += 2;
                Thread.sleep(300);
                if (bad.served != 0 || mismatch.served != 0 || bad.received.toString().contains("SECRET") || mismatch.received.toString().contains("SECRET")) throw new AssertionError("token leaked to a refused server");
                checks++;
            }
        } finally {
            File[] files = dir.listFiles();
            if (files != null) for (File f : files) f.delete();
            dir.delete();
        }
        return checks;
    }
}
