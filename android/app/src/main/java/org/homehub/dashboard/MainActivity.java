package org.homehub.dashboard;

import android.app.Activity;
import android.os.*;
import android.webkit.*;
import android.net.Uri;
import android.graphics.Bitmap;
import org.json.*;
import java.io.*;
import java.util.*;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String HOME = ORIGIN + "/index.html";
    private WebView web;
    private HubEngine engine;
    private volatile boolean ready;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        engine = new HubEngine(this, (id, ok, data, code, epoch) -> runOnUiThread(() -> {
            if (web == null || !ready || !HOME.equals(web.getUrl())) return;
            try {
                boolean current = engine.current(epoch);
                JSONObject detail = new JSONObject().put("id", id).put("ok", ok && current)
                    .put("data", ok && current ? data : JSONObject.NULL)
                    .put("error", ok && current ? JSONObject.NULL : new JSONObject().put("code", current ? code : "STALE_SESSION").put("message", "Request could not be completed."));
                web.evaluateJavascript("window.dispatchEvent(new CustomEvent('hubresponse',{detail:" + safeJson(detail.toString()) + "}));", null);
            } catch (Exception ignored) { }
        }));
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(false);
        settings.setAllowFileAccess(false); settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false); settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false); settings.setSupportMultipleWindows(false);
        settings.setBlockNetworkLoads(true); settings.setSaveFormData(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        if (Build.VERSION.SDK_INT >= 26) settings.setSafeBrowsingEnabled(true);
        CookieManager.getInstance().setAcceptCookie(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        if (Build.VERSION.SDK_INT >= 24) {
            ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setBlockNetworkLoads(true);
            ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
                @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) { return denied(); }
            });
        }
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) { callback.invoke(origin, false, false); }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) { return true; }
            @Override public void onPageStarted(WebView view, String url, Bitmap icon) { ready = HOME.equals(url); if (!ready) view.stopLoading(); }
            @Override public void onPageFinished(WebView view, String url) { ready = HOME.equals(url); }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!"GET".equals(request.getMethod())) return denied();
                return asset(request.getUrl(), request.isForMainFrame());
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, android.net.http.SslError error) { handler.cancel(); }
        });
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public void request(String id, String operation, String payloadJson) {
                // JavascriptInterface runs on WebView's bridge thread, never the UI thread.
                if (ready) engine.request(id, operation, payloadJson);
            }
        }, "HomeHub");
        setContentView(web);
        web.loadUrl(HOME);
    }
    private WebResourceResponse asset(Uri uri, boolean mainFrame) {
        if (!"https".equals(uri.getScheme()) || !"appassets.androidplatform.net".equals(uri.getHost()) || uri.getPort() != -1 || uri.getQuery() != null || uri.getUserInfo() != null) return denied();
        String path = uri.getPath();
        if (path == null || !path.matches("/[A-Za-z0-9_./-]+") || path.contains("..") || path.contains("//") || (mainFrame && !"/index.html".equals(path))) return denied();
        String extension = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String mime;
        switch (extension) {
            case "html": if (!mainFrame || !"/index.html".equals(path)) return denied(); mime = "text/html"; break;
            case "js": case "mjs": mime = "text/javascript"; break;
            case "css": mime = "text/css"; break;
            case "json": mime = "application/json"; break;
            case "svg": mime = "image/svg+xml"; break;
            case "png": mime = "image/png"; break;
            case "jpg": case "jpeg": mime = "image/jpeg"; break;
            case "webp": mime = "image/webp"; break;
            case "woff2": mime = "font/woff2"; break;
            default: return denied();
        }
        try {
            Map<String,String> headers = new HashMap<>();
            headers.put("Content-Security-Policy", "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
            headers.put("X-Content-Type-Options", "nosniff"); headers.put("Cache-Control", "no-store"); headers.put("Referrer-Policy", "no-referrer");
            return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, getAssets().open("web" + path));
        } catch (IOException e) { return denied(); }
    }
    private static WebResourceResponse denied() { return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(new byte[0])); }
    private static String safeJson(String json) { return json.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"); }
    @Override public void onBackPressed() { if (web != null && ready) web.evaluateJavascript("window.dispatchEvent(new CustomEvent('hubback'));", null); }
    @Override public void onDestroy() {
        ready = false; engine.close();
        if (web != null) { web.removeJavascriptInterface("HomeHub"); web.stopLoading(); web.destroy(); web = null; }
        super.onDestroy();
    }
}
