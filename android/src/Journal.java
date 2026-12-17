package app.guuu.android;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import java.io.InputStream;
import java.net.CookieHandler;
import java.net.Proxy;
import java.net.URL;
import java.util.HashMap;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** One authenticated GET per message. The main thread owns the port and pending map. */
final class Journal {
    private static final int MAX = 24;
    private static final String EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    private static final ThreadPoolExecutor POOL = new ThreadPoolExecutor(0, MAX, 20, TimeUnit.SECONDS,
        new SynchronousQueue<Runnable>());
    private static final ThreadPoolExecutor CANCEL = new ThreadPoolExecutor(0, 1, 10, TimeUnit.SECONDS,
        new ArrayBlockingQueue<Runnable>(MAX),new ThreadPoolExecutor.DiscardPolicy());
    private final Handler main = new Handler(Looper.getMainLooper());
    private final HashMap<Long,Job> pending = new HashMap<>();
    private WebMessagePort port;

    void attach(WebView view, String origin) {
        close();
        WebMessagePort[] pair = view.createWebMessageChannel();
        port = pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort channel, WebMessage message) {
                if (channel != port || !(origin+"/portable/").equals(view.getUrl())) return;
                String raw = message.getData();
                if (raw == null || raw.length()>1536) return;
                try {
                    JSONObject state = new JSONObject(raw);
                    if (!(state.opt("id") instanceof Integer || state.opt("id") instanceof Long)) return;
                    long id = state.getLong("id");
                    if (id<=0 || id>9007199254740991L) return;
                    if (state.length()==2 && Boolean.TRUE.equals(state.opt("cancel"))) {
                        Job job = pending.remove(id);
                        if (job!=null) job.cancel();
                        return;
                    }
                    if (pending.containsKey(id)) return;
                    String url = state.optString("url"), date = state.optString("date");
                    String auth = state.optString("authorization");
                    if (pending.size()>=MAX || state.length()!=4 || !JournalPolicy.accepts(url,date,auth)) {
                        reply(id,0,"");
                        return;
                    }
                    Job job = new Job();
                    pending.put(id,job);
                    try { job.task = POOL.submit(()->job.fetch(id,url,date,auth)); }
                    catch (RejectedExecutionException full) { pending.remove(id); reply(id,0,""); }
                } catch (org.json.JSONException ignored) {}
            }
        });
        view.postWebMessage(new WebMessage("guuu-journal",new WebMessagePort[]{pair[1]}),Uri.parse(origin));
    }

    private void reply(long id, int status, String body) {
        try {
            port.postMessage(new WebMessage(JournalPolicy.response(id,status,body)));
        } catch (IllegalStateException gone) { close(); }
    }

    private final class Job {
        Future<?> task;
        volatile HttpsURLConnection connection;

        void cancel() {
            task.cancel(true);
            HttpsURLConnection active = connection;
            if (active!=null) CANCEL.execute(active::disconnect);
        }

        void fetch(long id, String url, String date, String auth) {
            int status = 0;
            String body = "";
            try {
                long deadline = System.nanoTime()+TimeUnit.SECONDS.toNanos(20);
                if (CookieHandler.getDefault()!=null) throw new java.io.IOException();
                HttpsURLConnection c = (HttpsURLConnection)new URL(url).openConnection(Proxy.NO_PROXY);
                connection = c;
                if (Thread.currentThread().isInterrupted()) return;
                c.setUseCaches(false);
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(8000);
                c.setReadTimeout(8000);
                c.setRequestMethod("GET");
                c.setRequestProperty("Accept-Encoding","identity");
                c.setRequestProperty("x-amz-content-sha256",EMPTY);
                c.setRequestProperty("x-amz-date",date);
                c.setRequestProperty("Authorization",auth);
                status = c.getResponseCode();
                if (status<100 || status>599) status=0;
                if (status==200) {
                    if (c.getContentLengthLong()>JournalPolicy.LIMIT) throw new java.io.IOException();
                    try (InputStream input = c.getInputStream()) {
                        body = Base64.encodeToString(JournalPolicy.read(input,deadline),Base64.NO_WRAP);
                    }
                }
            } catch (Exception failed) { status=0; body=""; }
            finally {
                if (connection!=null) connection.disconnect();
                connection=null;
            }
            final int code=status;
            final String payload=body;
            main.post(()->{ if (pending.remove(id,this)) reply(id,code,payload); });
        }
    }

    void close() {
        for (Job job : pending.values()) job.cancel();
        pending.clear();
        if (port!=null) { port.close(); port=null; }
    }
}
