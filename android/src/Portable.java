package app.guuu.android;

import android.app.Activity;
import android.content.Intent;
import android.content.res.AssetManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.*;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** A packaged origin with no native JavaScript interface and no file:// access. */
final class Portable {
    static final String ORIGIN = "https://appassets.androidplatform.net";
    static final String ROOT = ORIGIN + "/portable/";
    private static final int PICK = 603, SAVE = 604;
    private static final String POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; "
        + "connect-src 'self' https: blob:; worker-src 'self'; media-src 'self' blob:; img-src 'self' blob: data:; "
        + "frame-src blob:; object-src 'none'; form-action 'none'; base-uri 'none'";
    private static final String WORKER = "media-sw.js";
    private static final String WORKER_POLICY =
        "default-src 'none'; script-src 'none'; connect-src 'none'; worker-src 'none'";
    private static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",null,
            new ByteArrayInputStream(new byte[0]));
    }

    private static WebResourceResponse asset(AssetManager assets,String file) {
        try {
            String mime=file.endsWith(".js") ? "text/javascript" :
                file.endsWith(".css") ? "text/css" : "text/html";
            java.util.Map<String,String> headers=new java.util.HashMap<>();
            headers.put("Content-Security-Policy",WORKER.equals(file) ? WORKER_POLICY : POLICY);
            headers.put("Cache-Control","no-store");
            headers.put("X-Content-Type-Options","nosniff");
            return new WebResourceResponse(mime,"UTF-8",200,"OK",headers,assets.open(file));
        } catch (java.io.IOException missing) { return denied(); }
    }

    // Global to the process. Capture APK assets only, never a WebView or Activity.
    private static void installWorker(AssetManager assets) {
        ServiceWorkerController controller=ServiceWorkerController.getInstance();
        ServiceWorkerWebSettings settings=controller.getServiceWorkerWebSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        controller.setServiceWorkerClient(new ServiceWorkerClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                if ("GET".equals(request.getMethod()) && (ROOT+WORKER).equals(request.getUrl().toString()))
                    return asset(assets,WORKER);
                // Returning null would let WebView issue a real network request.
                return denied();
            }
        });
    }

    private final MainActivity owner;
    final WebView view;
    private ValueCallback<Uri[]> picker;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final BackupDirectory directory;
    private final Background background;
    private final Profiles profiles = new Profiles();
    private final Journal journal = new Journal();
    private final ExportDirectory exports;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private OutputStream output;
    private boolean closed, saving;

    private String pendingLink;
    private boolean ready, delivering;

    private boolean pasteRequested;

    void openPaste() {
        if (closed || pendingLink != null || delivering) return;
        pasteRequested = !ready;
        if (ready && ROOT.equals(view.getUrl())) {
            view.evaluateJavascript("window.guuuOpenPaste?.()", null);
        }
    }

    void receive(String link) {
        if (!AppLink.accepts(link) || pendingLink != null || delivering || closed) {
            refused();
            return;
        }
        pasteRequested = false;
        pendingLink = link;
        deliver();
    }

    private void refused() {
        Toast.makeText(owner, "Lien refusé. Vérifiez le lien et revenez à l’accueil.", Toast.LENGTH_LONG).show();
    }

    private void deliver() {
        if (!ready || pendingLink == null || closed) return;
        String link = pendingLink;
        pendingLink = null;
        if (!ROOT.equals(view.getUrl())) {
            refused();
            return;
        }
        delivering = true;
        view.evaluateJavascript("typeof window.guuuReceiveLink==='function' && window.guuuReceiveLink("
                + org.json.JSONObject.quote(link) + ")", result -> {
            delivering = false;
            if (!closed && !"true".equals(result)) refused();
        });
    }

    Portable(MainActivity owner) {
        this.owner = owner;
        directory=new BackupDirectory(owner,io);
        background=new Background(owner);
        exports=new ExportDirectory(owner,io);
        installWorker(owner.getApplicationContext().getAssets());
        view = new WebView(owner) {
            @Override protected void onWindowVisibilityChanged(int visibility) {
                // Keep Chromium advancing the queue only during a live playback
                // service, including the short paused transition between items.
                super.onWindowVisibilityChanged(!closed && background.media ? VISIBLE : visibility);
            }
        };
        view.setSaveEnabled(false);
        CookieManager.getInstance().setAcceptCookie(false);
        WebSettings settings = view.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        // The packaged player starts the next selected title without a new tap.
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setJavaScriptEnabled(true);
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) {
                return !ROOT.equals(r.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest r) {
                String url = r.getUrl().toString();
                if (url.startsWith(ROOT) && "GET".equals(r.getMethod())) {
                    String file = url.substring(ROOT.length());
                    if (file.isEmpty()) file = "index.html";
                    if (file.matches("index[.]html|[a-zA-Z0-9_-]+[.](js|css)")) {
                        for (String name : r.getRequestHeaders().keySet()) {
                            if ("Service-Worker".equalsIgnoreCase(name) && !WORKER.equals(file)) return denied();
                        }
                        return asset(owner.getAssets(),file);
                    }
                }
                if (!r.isForMainFrame() && !url.startsWith(ORIGIN) && url.startsWith("https://")) return null;
                return denied();
            }
            private long generation;
            @Override public void onPageStarted(WebView w,String url,android.graphics.Bitmap icon) {
                generation++;
                directory.close();
                ready = false;
                background.close(); exports.close(); journal.close(); profiles.close();
            }
            @Override public void onPageFinished(WebView w, String url) {
                if (closed || !ROOT.equals(url) || !ROOT.equals(w.getUrl())) return;
                ready = true;
                if (pasteRequested) openPaste();
                deliver();
                final long ticket=generation;
                w.evaluateJavascript("(()=>{if(location.href!=='"+ROOT+"'||window!==window.top||window.guuuDirectory)return;"
                    +"function receive(e){if(!e.isTrusted||e.source||location.href!=='"+ROOT+"'||"
                    +"(e.origin&&e.origin!=='null'&&e.origin!==location.origin)||"
                    +"e.data!=='guuu-directory'||!e.ports||e.ports.length!==1)return;"
                    +"window.removeEventListener('message',receive);window.guuuDirectory=e.ports[0];"
                    +"const s=document.getElementById('vault-transport');if(s)s.options[0].disabled=false}"
                    +"window.addEventListener('message',receive)})()",v->{
                    if(closed||ticket!=generation||!ROOT.equals(w.getUrl()))return;
                    directory.attach(w);
                    background.attach(w,ORIGIN);exports.attach(w,ORIGIN);
                    journal.attach(w,ORIGIN);profiles.attach(w,ORIGIN);
                });
                w.evaluateJavascript("document.addEventListener('click',e=>{const a=e.target.closest('a[download]');"
                  +"if(a&&a.href.startsWith('blob:')){window.guuuName=a.download;window.guuuFile=fetch(a.href).then(r=>r.blob())}},true)",null);
            }
            @Override public boolean onRenderProcessGone(WebView w, RenderProcessGoneDetail d) {
                if (!closed) owner.closePortable();
                return true;
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public void onShowCustomView(android.view.View custom, CustomViewCallback callback) {
                if (closed || !ROOT.equals(view.getUrl())) callback.onCustomViewHidden();
                else owner.showVideo(custom, callback);
            }
            @Override public void onHideCustomView() { owner.hideVideo(); }
            @Override public boolean onConsoleMessage(ConsoleMessage m) { return true; }
            @Override public void onPermissionRequest(PermissionRequest r) { r.deny(); }
            @Override public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picker != null || !ROOT.equals(w.getUrl())) return false;
                picker = callback;
                try {
                    owner.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .setType("*/*").addCategory(Intent.CATEGORY_OPENABLE)
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true),PICK);
                } catch (RuntimeException e) { picker.onReceiveValue(null); picker=null; }
                return true;
            }
        });
        view.setDownloadListener((url,ua,disposition,mime,size)->{
            if (saving || !ROOT.equals(view.getUrl()) || !url.startsWith("blob:"+ORIGIN+"/")) return;
            saving=true;
            view.evaluateJavascript("window.guuuName", name->{
                if (closed) return;
                try {
                    String title = new org.json.JSONArray("["+name+"]").getString(0);
                    owner.startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .setType("application/octet-stream").addCategory(Intent.CATEGORY_OPENABLE)
                        .putExtra(Intent.EXTRA_TITLE,title),SAVE);
                } catch (Exception e) { finish(false); }
            });
        });
        view.loadUrl(ROOT);
    }

    private boolean granted(Uri uri) {
        return uri != null && "content".equals(uri.getScheme()) && uri.getAuthority()!=null;
    }
    void result(int request, int code, Intent intent) {
        if (closed) return;
        if (code != Activity.RESULT_OK) intent=null;
        if(request==ExportDirectory.PICK){exports.result(intent==null?null:intent.getData());return;}
        if(directory.awaiting(request)){directory.result(request,intent==null?null:intent.getData());return;}
        if (request==PICK && picker!=null) {
            ArrayList<Uri> uris = new ArrayList<>();
            if (intent!=null && intent.getClipData()!=null) {
                for (int i=0;i<intent.getClipData().getItemCount();i++) {
                    Uri uri=intent.getClipData().getItemAt(i).getUri();
                    if (granted(uri)) uris.add(uri);
                }
            } else if (intent!=null && granted(intent.getData())) uris.add(intent.getData());
            picker.onReceiveValue(uris.isEmpty()?null:uris.toArray(new Uri[0]));
            picker=null;
        } else if (request==SAVE && saving) {
            Uri uri=intent==null?null:intent.getData();
            if (!granted(uri)) { finish(false); return; }
            io.execute(()->{
                try {
                    output=owner.getContentResolver().openOutputStream(uri,"wt");
                    if (output==null) throw new java.io.IOException();
                    ui.post(()->chunk(0));
                } catch(Exception e) { ui.post(()->finish(false)); }
            });
        }
    }

    private void chunk(int offset) {
        if (closed || !saving) return;
        view.evaluateJavascript("window.guuuBlock=null;Promise.resolve(window.guuuFile).then(async b=>{"
            +"const p="+offset+";if(p>=b.size){window.guuuBlock='end';return}"
            +"const a=new Uint8Array(await b.slice(p,p+49152).arrayBuffer());"
            +"window.guuuBlock=btoa(String.fromCharCode(...a))}).catch(()=>window.guuuBlock='fail');void 0",
            ignored->poll(offset,0));
    }
    private void poll(int offset,int retry) {
        if (closed || !saving) return;
        view.evaluateJavascript("window.guuuBlock", value->{
            if (closed || !saving) return;
            if ("null".equals(value) && retry<150) { ui.postDelayed(()->poll(offset,retry+1),30); return; }
            if ("\"end\"".equals(value)) { finish(true); return; }
            if ("\"fail\"".equals(value) || "null".equals(value)) { finish(false); return; }
            io.execute(()->{
                try {
                    byte[] data=Base64.decode(value.substring(1,value.length()-1),Base64.NO_WRAP);
                    output.write(data);
                    ui.post(()->chunk(offset+data.length));
                } catch(Exception e) { ui.post(()->finish(false)); }
            });
        });
    }
    private void finish(boolean ok) {
        if (closed) return;
        view.evaluateJavascript("delete window.guuuFile;delete window.guuuBlock;delete window.guuuName",null);
        io.execute(()->{
            boolean done=ok;
            try { if (output!=null) output.close(); } catch(Exception e) { done=false; }
            output=null;
            final String message=done?"Copie enregistrée":"Copie annulée ou incomplète";
            ui.post(()->{saving=false; if (!closed) Toast.makeText(owner,message,Toast.LENGTH_SHORT).show();});
        });
    }
    private boolean backPending;

    void back() {
        if (closed || backPending) return;
        if (!ROOT.equals(view.getUrl())) {
            owner.closePortable();
            return;
        }
        backPending = true;
        view.evaluateJavascript("(()=>{if(document.fullscreenElement){document.exitFullscreen();return true}"
            + "const button=document.querySelector('dialog.guuu-viewer[open] #viewer-close');"
            + "if(button){button.click();return true}"
            + "if(document.querySelector('dialog[open]'))return false;"
            + "const media=document.querySelector('#drive[data-destination=media]:not([hidden]) #catalog-home:not([hidden]) button[data-media-back=true]');"
            + "if(!media||media.disabled||!media.getClientRects().length)return false;"
            + "media.click();return true})()", result -> {
                backPending = false;
                if (!closed && !"true".equals(result)) owner.moveTaskToBack(true);
            });
    }

    private boolean closing;
    void requestClose() {
        if (closed || closing) return;
        closing=true;
        view.setAlpha(0f);
        view.setEnabled(false);
        // A navigation or renderer failure may close the port before its reply.
        ui.postDelayed(() -> finishClose(false),2500);
        profiles.flush(this::finishClose);
    }

    private void finishClose(boolean confirmed) {
        if (closed) return;
        if (!confirmed) Toast.makeText(owner,
            "Dernier repère du journal non confirmé.", Toast.LENGTH_SHORT).show();
        owner.closePortable();
    }

    void close() {
        closed=true;
        pendingLink = null;
        background.close(); exports.close(); journal.close(); profiles.close();
        directory.close();
        if (picker!=null) picker.onReceiveValue(null);
        io.execute(()->{try { if (output!=null) output.close(); } catch(Exception ignored) {}});
        io.shutdown();
        view.stopLoading();
        view.destroy();
    }
}
