package app.guuu.android;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import java.lang.ref.WeakReference;
import org.json.JSONObject;

/** Main-thread channel. No file names, URLs, credentials or arbitrary native commands. */
final class Background {
    private static WeakReference<Background> current = new WeakReference<>(null);
    static Background current() { return current.get(); }
    private final MainActivity owner;
    private WebMessagePort port;
    private boolean asked, blockedMedia, blockedTransfer;
    long generation;
    boolean playing, media, transfer;
    WorkService playback, sync;
    String jobToken;
    TransferJob job;
    private final android.os.Handler timer=new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable expiry=()->{ if (jobToken!=null) command("timeout"); };

    Background(MainActivity owner) { this.owner = owner; }

    void attach(WebView view, String origin) {
        close();
        generation=0;
        current = new WeakReference<>(this);
        WebMessagePort[] pair = view.createWebMessageChannel();
        port = pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort channel, WebMessage message) {
                if (channel != port || current() != Background.this ||
                    !(origin+"/portable/").equals(view.getUrl())) return;
                String raw = message.getData();
                if (raw == null || raw.length()>128) return;
                try {
                    JSONObject state = new JSONObject(raw);
                    if (!(state.opt("transfer") instanceof Boolean)) return;
                    if (state.has("video") ? state.length()!=4 || !(state.opt("video") instanceof Boolean)
                                           : state.length()!=3) return;
                    String mode = state.getString("media");
                    if (!mode.matches("off|paused|playing")) return;
                    long next=state.getLong("generation");
                    if (next<generation) return;
                    if (next!=generation) blockedMedia=false;
                    generation=next;
                    owner.keepVideoAwake("playing".equals(mode) && state.optBoolean("video"));
                    update(mode,state.getBoolean("transfer"));
                } catch (org.json.JSONException ignored) {}
            }
        });
        view.postWebMessage(new WebMessage("guuu-background-v2",new WebMessagePort[]{pair[1]}),Uri.parse(origin));
        send("ready");
    }

    private boolean start(Class<?> type) {
        if (!owner.visible) return false;
        try {
            owner.startForegroundService(new Intent(owner,type));
            return true;
        } catch (RuntimeException denied) { return false; }
    }

    private void update(String mode, boolean uploading) {
        if (!"playing".equals(mode)) blockedMedia=false;
        if (!uploading) blockedTransfer=false;
        playing = "playing".equals(mode) && !blockedMedia;
        if (playing && !media) {
            media=start(WorkService.class);
            if (!media) { playing=false;blockedMedia=true;send("denied"); }
        } else if (media && "off".equals(mode)) stopMedia();
        if (uploading && !transfer && !blockedTransfer) {
            if (Build.VERSION.SDK_INT>=34) {
                jobToken=owner.visible ? TransferJob.schedule(owner) : null;
                transfer=jobToken!=null;
            } else transfer=start(WorkService.Transfer.class);
            if (!transfer) { blockedTransfer=true;send("denied"); }
        } else if (!uploading && transfer) stopTransfer();
        if (playback!=null && media) playback.refresh(playing);
        if (sync!=null && transfer) sync.refresh(true);
        if (jobToken!=null) {
            timer.removeCallbacks(expiry);
            timer.postDelayed(expiry,240000);
        }
        if (Build.VERSION.SDK_INT>=33 && !asked && owner.visible && (media||transfer)
            && owner.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED) {
            asked=true;
            owner.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},605);
        }
    }

    void expireMedia() {
        owner.keepVideoAwake(false);
        boolean wasPlaying=playing;
        blockedMedia=wasPlaying;
        stopMedia();
        if (wasPlaying) send("pause:"+generation);
    }
    void denied(boolean syncOnly) {
        if (syncOnly) { blockedTransfer=true;stopTransfer(); }
        else { blockedMedia=true;stopMedia(); }
        send("denied");
    }
    void notificationsDenied() { send("notifications-denied"); }
    private void stopMedia() {
        media=playing=false;
        owner.restoreWebVisibility();
        owner.stopService(new Intent(owner,WorkService.class));
    }
    void jobStopped(String reason) {
        timer.removeCallbacks(expiry);
        transfer=false;
        jobToken=null;
        job=null;
        blockedTransfer=true;
        send(reason);
    }
    private void stopTransfer() {
        transfer=false;
        if (jobToken!=null) {
            timer.removeCallbacks(expiry);
            jobToken=null;
            if (job!=null) job.finish();
            else TransferJob.cancel(owner);
            job=null;
        } else if (Build.VERSION.SDK_INT<34) owner.stopService(new Intent(owner,WorkService.Transfer.class));
    }
    void mediaCommand(String action) {
        if (!media) return;
        if ("stop".equals(action)) {
            owner.keepVideoAwake(false);
            blockedMedia=true;
            stopMedia();
            action="media-stop";
        }
        send(action+":"+generation);
    }
    void command(String action) {
        if ("stop".equals(action)) {
            owner.keepVideoAwake(false);
            blockedMedia=media;
            blockedTransfer=transfer;
            if (media) stopMedia();
            if (transfer) stopTransfer();
        } else if ("timeout".equals(action)) {
            blockedTransfer=true;
            if (transfer) stopTransfer();
        }
        send(action);
    }
    private void send(String value) {
        if (port!=null) {
            try { port.postMessage(new WebMessage(value)); }
            catch (IllegalStateException gone) { close(); }
        }
    }
    void close() {
        owner.keepVideoAwake(false);
        if (current()==this) current.clear();
        if (port!=null) {
            try { port.postMessage(new WebMessage("detached")); }
            catch (IllegalStateException gone) {}
            port.close();
            port=null;
        }
        if (media) stopMedia();
        if (transfer) stopTransfer();
        blockedTransfer=blockedMedia=false;
    }
}
