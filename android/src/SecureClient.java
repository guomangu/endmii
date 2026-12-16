package app.guuu.android;

import android.app.Activity;
import android.graphics.Bitmap;
import android.net.http.SslError;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.*;
import java.io.ByteArrayInputStream;

/** Session éphémère. Toutes les méthodes publiques s'exécutent sur le fil UI. */
public final class SecureClient {
    private static final String ROOT = "https://guuu.fr/";
    private final WebView browser;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable failed, ready;
    private String secret;
    private volatile boolean closed;
    private boolean started, loading, injected, mounted, ended;

    @SuppressWarnings("deprecation")
    public SecureClient(Activity activity, String token, Runnable failed, Runnable ready) {
        if (token == null || !token.matches("[a-f0-9]{64}")) throw new IllegalArgumentException();
        this.secret = token;
        this.failed = failed;
        this.ready = ready;
        WebView.setWebContentsDebuggingEnabled(false);
        browser = new WebView(activity);
        browser.setSaveEnabled(false);
        browser.setSaveFromParentEnabled(false);
        browser.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(false);
        cookies.setAcceptThirdPartyCookies(browser, false);
        WebSettings settings = browser.getSettings();
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setDomStorageEnabled(false);
        settings.setDatabaseEnabled(false);
        settings.setGeolocationEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(true);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setJavaScriptEnabled(true);
        browser.setDownloadListener((url, agent, disposition, mime, size) -> {});
        browser.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage message) { return true; }
            @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }
            @Override public boolean onCreateWindow(WebView view, boolean dialog, boolean gesture,
                    Message result) { return false; }
        });
        browser.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
                if (r.isForMainFrame() && r.isRedirect()) ui.post(SecureClient.this::failure);
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest r) {
                if (!closed && !r.isRedirect() && Policy.allow(r.getMethod(),
                        r.getUrl().toString(), r.isForMainFrame())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null,
                        new ByteArrayInputStream(new byte[0]));
            }

            @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
                if (loading || !Policy.root(url)) failure();
                loading = true;
            }

            @Override public void onReceivedSslError(WebView view, SslErrorHandler h, SslError e) {
                h.cancel();
                failure();
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) failure();
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest r,
                    WebResourceResponse response) {
                if (r.isForMainFrame()) failure();
            }

            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                destroy();
                if (!ended) { ended = true; failed.run(); }
                return true;
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (closed || ended || injected) return;
                if (!loading || !Policy.root(url) || !Policy.root(view.getUrl())) {
                    failure();
                    return;
                }
                injected = true;
                view.clearHistory();
                String code = BOOT + secret + "');";
                secret = null;
                view.evaluateJavascript(code, ignored -> poll());
            }
        });
    }

    public WebView view() { return browser; }

    public void start() {
        if (started || closed) return;
        started = true;
        ui.postDelayed(() -> { if (!mounted) failure(); }, 40000);
        browser.loadUrl(ROOT);
    }

    private void poll() {
        if (closed || ended) return;
        if (!Policy.root(browser.getUrl())) { failure(); return; }
        browser.evaluateJavascript(
            "location.href!=='https://guuu.fr/'||document.body.dataset.denied?'failed':"
            + "document.getElementById('web-end')?'ready':'waiting'", result -> {
                if (closed || ended) return;
                if ("\"ready\"".equals(result)) {
                    if (!mounted) { mounted = true; ready.run(); }
                } else if (mounted || !"\"waiting\"".equals(result)) {
                    failure();
                    return;
                }
                if (!closed) ui.postDelayed(this::poll, 500);
            });
    }

    private void failure() {
        if (closed || ended) return;
        ended = true;
        secret = null;
        ui.post(() -> { if (!closed) failed.run(); });
    }

    public void destroy() {
        if (closed) return;
        closed = true;
        secret = null;
        ui.removeCallbacksAndMessages(null);
        if (browser.getParent() instanceof ViewGroup)
            ((ViewGroup) browser.getParent()).removeView(browser);
        browser.destroy();
    }

    // Le secret est strictement hexadécimal. Seule la fermeture JavaScript le
    // conserve jusqu'à la prise en charge unique par le module du client.
    private static final String BOOT =
        "(async token=>{if(location.href!=='https://guuu.fr/'||window!==top)return;"
        + "const abort=new AbortController();const clear=()=>{token='';abort.abort()};"
        + "window.addEventListener('pagehide',clear,{once:true});"
        + "const timeout=setTimeout(clear,30000);"
        + "async function request(path,method){const response=await fetch(path,{method,"
        + "mode:'same-origin',credentials:'omit',cache:'no-store',redirect:'error',"
        + "referrerPolicy:'no-referrer',signal:abort.signal,headers:{Authorization:'Bearer '+token,"
        + "'Content-Type':'application/json'},body:method==='POST'?'{}':undefined});"
        + "if(!response.ok)throw Error();return response}"
        + "try{if(await (await request('/api/ping','POST')).json()!==null)throw Error();"
        + "const html=await (await request('/client','GET')).text();"
        + "const doc=new DOMParser().parseFromString(html,'text/html');"
        + "const script=doc.querySelector('script[type=module]').getAttribute('src');"
        + "const style=doc.querySelector('link[rel=stylesheet]').getAttribute('href');"
        + "if(!/^\\/assets\\/index-[a-zA-Z0-9_-]+\\.js$/.test(script)||"
        + "!/^\\/assets\\/index-[a-zA-Z0-9_-]+\\.css$/.test(style))throw Error();"
        + "const css=document.createElement('link');css.rel='stylesheet';css.href=style;"
        + "await new Promise((ok,no)=>{css.onload=ok;css.onerror=no;document.head.append(css)});"
        + "if(!token)throw Error();const app=document.createElement('div');app.id='app';"
        + "document.body.replaceChildren(app);"
        + "window.addEventListener('guuu-client-ready',event=>{event.detail.take=()=>{"
        + "const value=token;token='';return value}},{once:true,signal:abort.signal});"
        + "await new Promise((ok,no)=>{const entry=document.createElement('script');"
        + "entry.type='module';entry.src=script;entry.onload=ok;entry.onerror=no;"
        + "document.head.append(entry)});if(token||!app.hasChildNodes())throw Error();"
        + "document.querySelector('link[href=\"/gate.css\"]').remove();document.title=doc.title;"
        + "}catch{document.body.dataset.denied='1'}finally{clearTimeout(timeout);clear()}})('";
}
