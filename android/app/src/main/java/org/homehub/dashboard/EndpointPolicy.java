package org.homehub.dashboard;

import java.net.*;

final class EndpointPolicy {
    static final class Failure extends Exception {
        final String code;
        Failure(String code) { super(code); this.code = code; }
    }
    final URI uri;
    final String base;
    final String host;
    final int port;
    final boolean secure;
    EndpointPolicy(String value, boolean allowInsecure) throws Failure {
        try {
            uri = new URI(value.trim());
            String scheme = uri.getScheme();
            secure = "https".equals(scheme);
            host = uri.getHost();
            if ((!secure && !"http".equals(scheme)) || host == null || host.isEmpty()
                    || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null
                    || !(uri.getRawPath() == null || uri.getRawPath().isEmpty() || "/".equals(uri.getRawPath()))
                    || value.length() > 2048) throw new Failure("INVALID_URL");
            port = uri.getPort() == -1 ? (secure ? 443 : 80) : uri.getPort();
            if (port < 1 || port > 65535) throw new Failure("INVALID_URL");
            if (!secure && !allowInsecure) throw new Failure("INSECURE_NOT_ALLOWED");
            base = scheme + "://" + uri.getRawAuthority();
        } catch (Failure e) { throw e; }
        catch (Exception e) { throw new Failure("INVALID_URL"); }
    }
    static boolean privateAddress(InetAddress address) {
        byte[] b = address.getAddress();
        if (b.length == 4) {
            int a = b[0] & 255, c = b[1] & 255;
            return a == 10 || (a == 172 && c >= 16 && c <= 31) || (a == 192 && c == 168);
        }
        return b.length == 16 && ((b[0] & 254) == 252);
    }
    InetAddress resolve() throws Failure {
        try {
            InetAddress[] addresses = InetAddress.getAllByName(host);
            if (addresses.length == 0) throw new Failure("CONNECTION");
            if (!secure) for (InetAddress a : addresses) {
                if (!privateAddress(a)) throw new Failure("INSECURE_NOT_ALLOWED");
            }
            return addresses[0];
        } catch (Failure e) { throw e; }
        catch (Exception e) { throw new Failure("CONNECTION"); }
    }
}
