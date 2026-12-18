package app.guuu.android;

import android.app.*;
import android.content.Intent;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.*;

/** Separate service lifetimes: a dataSync timeout must not interrupt playback. */
public class WorkService extends Service {
    public static final class Transfer extends WorkService {}
    private static final long LEASE = PlaybackLease.SIGNAL_MS;
    private final PlaybackLease lease=new PlaybackLease();
    private long generation=-1;
    private String token;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final boolean transfer = this instanceof Transfer;
    private final int id = transfer ? 702 : 701;
    private PowerManager.WakeLock wake;
    private MediaSession session;
    private boolean notified, active;
    private final Runnable expiry = () -> {
        Background client = Background.current();
        if (client!=null && (transfer ? client.sync : client.playback)==this) {
            if (transfer) client.command("timeout");
            else {
                boolean music=false;
                try { music=getSystemService(android.media.AudioManager.class).isMusicActive(); }
                catch (RuntimeException unavailable) { /* expire normally */ }
                long grace=lease.remaining(SystemClock.elapsedRealtime(),active && client.playing,music);
                if (grace>0) {
                    wake.acquire(grace);
                    handler.postDelayed(this.expiry,grace);
                    return;
                }
                client.expireMedia();
            }
        }
        stopSelf();
    };

    @Override public IBinder onBind(Intent intent) { return null; }

    private void command(String action) {
        Background client=Background.current();
        if (client==null) return;
        if (transfer && client.sync==this) client.command(action);
        else if (!transfer && client.playback==this && client.generation==generation)
            client.mediaCommand(action);
    }

    @Override public void onCreate() {
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel("activity","Lecture et transferts",NotificationManager.IMPORTANCE_LOW));
        wake=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,
            transfer ? "GUUU:transfer" : "GUUU:playback");
        wake.setReferenceCounted(false);
    }

    private void replaceSession() {
        if (session!=null) session.release();
        final String expected=token=java.util.UUID.randomUUID().toString();
        session=new MediaSession(this,"GUUU");
        session.setCallback(new MediaSession.Callback(){
            private void command(String action) {
                if (expected.equals(token)) WorkService.this.command(action);
            }
            @Override public void onPlay(){command("play");}
            @Override public void onPause(){command("pause");}
            @Override public void onSkipToNext(){command("next");}
            @Override public void onSkipToPrevious(){command("previous");}
            @Override public void onStop(){command("stop");}
            @Override public void onCustomAction(String action,Bundle extras) {
                if ("stop".equals(action)) command("stop");
            }
        });
    }

    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        Background client=Background.current();
        if (client==null || !(transfer ? client.transfer : client.media)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (transfer) client.sync=this; else client.playback=this;
        String action=intent==null ? null : intent.getAction();
        if (action!=null) {
            if (transfer || (token!=null && token.equals(intent.getStringExtra("token")))) command(action);
        }
        else refresh(transfer || client.playing);
        return START_NOT_STICKY;
    }

    private Notification.Action action(int icon,String text,String action) {
        Intent intent=new Intent(this,getClass()).setAction(action);
        if (!transfer) intent.setData(android.net.Uri.parse("guuu-control:"+token)).putExtra("token",token);
        return new Notification.Action.Builder(icon,text,
            PendingIntent.getService(this,id,intent,PendingIntent.FLAG_IMMUTABLE)).build();
    }
    private Notification notification(boolean playing) {
        Notification.Builder n=new Notification.Builder(this,"activity")
            .setContentTitle("GUUU").setVisibility(Notification.VISIBILITY_PRIVATE)
            .setSmallIcon(transfer ? android.R.drawable.stat_notify_sync : android.R.drawable.ic_media_play)
            .setContentText(transfer ? "Transfert en cours" : playing ? "Lecture en cours" : "Lecture en pause")
            .setOngoing(true).setOnlyAlertOnce(true)
            .setContentIntent(PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE));
        if (Build.VERSION.SDK_INT>=31) n.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        if (session!=null) {
            session.setPlaybackState(new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE |
                    PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP)
                .addCustomAction("stop","Arrêter la lecture",android.R.drawable.ic_delete)
                .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                    PlaybackState.PLAYBACK_POSITION_UNKNOWN,playing ? 1f : 0f).build());
            session.setActive(true);
            n.setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0,1,2))
                .addAction(action(android.R.drawable.ic_media_previous,"Précédent","previous"))
                .addAction(playing ? action(android.R.drawable.ic_media_pause,"Pause","pause")
                    : action(android.R.drawable.ic_media_play,"Lire","play"))
                .addAction(action(android.R.drawable.ic_media_next,"Suivant","next"));
        }
        return n.addAction(action(android.R.drawable.ic_delete,transfer ? "Tout arrêter" : "Arrêter la lecture","stop")).build();
    }

    void refresh(boolean running) {
        if (!transfer) {
            Background client=Background.current();
            if (client==null || !client.media) return;
            if (generation!=client.generation) {
                generation=client.generation;
                replaceSession();
                notified=false;
            }
            if (running) lease.signal(SystemClock.elapsedRealtime());
        }
        if (!notified || active!=running) {
            try { startForeground(id,notification(running)); }
            catch (RuntimeException denied) {
                Background client=Background.current();
                if (client!=null) client.denied(transfer);
                stopSelf();
                return;
            }
        }
        if (running) wake.acquire(LEASE);
        else if (wake.isHeld()) wake.release();
        if (!notified || running || active) {
            handler.removeCallbacks(expiry);
            handler.postDelayed(expiry,LEASE);
        }
        notified=true;
        active=running;
    }

    @Override public void onTimeout(int startId,int type) {
        if (transfer) command("timeout");
        else command("stop");
        stopSelf();
    }

    @Override public void onDestroy() {
        handler.removeCallbacks(expiry);
        if (wake.isHeld()) wake.release();
        token=null;
        if (session!=null) session.release();
        Background client=Background.current();
        if (client!=null) {
            if (client.sync==this) client.sync=null;
            if (client.playback==this) client.playback=null;
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
