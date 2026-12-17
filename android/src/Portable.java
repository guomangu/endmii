package app.guuu.android;

import android.app.Activity;
import android.content.Intent;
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
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** A packaged origin with no native JavaScript interface and no file:// access. */
final class Portable {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String ROOT = ORIGIN + "/portable/";
    private static final int PICK = 603, SAVE = 604;
    private static final String POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; "
        + "connect-src 'self' https: blob:; media-src blob:; img-src 'self' blob: data:; "
        + "frame-src blob:; object-src 'none'; form-action 'none'; base-uri 'none'";
    private final MainActivity owner;
    final WebView view;
    private ValueCallback<Uri[]> picker;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final BackupDirectory directory;
    private final Background background;
    private final ExportDirectory exports;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private OutputStream output;
    private boolean closed, saving;

    Portable(MainActivity owner) {
        this.owner = owner;
        directory=new BackupDirectory(owner,io);
        background=new Background(owner);
        exports=new ExportDirectory(owner,io);
        view = new WebView(owner);
        view.setSaveEnabled(false);
        CookieManager.getInstance().setAcceptCookie(false);
        WebSettings settings = view.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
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
                        try {
                            InputStream input = owner.getAssets().open(file);
                            String mime = file.endsWith(".js") ? "text/javascript" :
                                file.endsWith(".css") ? "text/css" : "text/html";
                            return new WebResourceResponse(mime,"UTF-8",200,"OK",
                                Collections.singletonMap("Content-Security-Policy", POLICY),input);
                        } catch (java.io.IOException ignored) {}
                    }
                }
                if (!r.isForMainFrame() && !url.startsWith(ORIGIN) && url.startsWith("https://")) return null;
                return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",null,new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageStarted(WebView w,String url,android.graphics.Bitmap icon) {
                background.close(); exports.close();
            }
            @Override public void onPageFinished(WebView w, String url) {
                if (!ROOT.equals(url)) return;
                w.evaluateJavascript("window.addEventListener('message',e=>{if(e.data==='guuu-directory'&&e.ports.length===1){window.guuuDirectory=e.ports[0];const s=document.getElementById('vault-transport');if(s)s.options[0].disabled=false}},{once:true})",v->{if(!closed&&ROOT.equals(w.getUrl())){directory.attach(w,ORIGIN);background.attach(w,ORIGIN);exports.attach(w,ORIGIN);}});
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
        if(request==BackupDirectory.PICK){directory.result(intent==null?null:intent.getData());return;}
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
            + "if(!button)return false;button.click();return true})()", result -> {
                backPending = false;
                if (!closed && !"true".equals(result)) owner.closePortable();
            });
    }

    void close() {
        closed=true;
        background.close(); exports.close();
        directory.close();
        if (picker!=null) picker.onReceiveValue(null);
        io.execute(()->{try { if (output!=null) output.close(); } catch(Exception ignored) {}});
        io.shutdown();
        view.stopLoading();
        view.destroy();
    }
}
