package app.guuu.media3lab;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import java.util.Locale;

public final class LabService extends MediaSessionService {
    // All entry points run on the application main looper. A queued start is single-use.
    private static final String START = "app.guuu.media3lab.START";
    private static LabService active;
    private static long generation, pending;
    private static String message = "Prêt";
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final LabLease lease = new LabLease();
    private ExoPlayer player;
    private MediaSession session;
    private LabSource source;
    private boolean closed;

    static void play(Activity activity) {
        if (active != null) {
            active.resumeAudio();
        } else if (pending == 0) {
            pending = ++generation;
            message = "Préparation";
            try {
                activity.startService(new Intent(activity, LabService.class)
                        .setAction(START).putExtra("generation", pending));
            } catch (RuntimeException denied) {
                cancel("Démarrage refusé");
            }
        }
    }

    static void pauseAudio() {
        if (active != null) active.player.pause();
    }

    static void cancel(String reason) {
        pending = 0;
        message = reason;
        if (active != null) active.finishPlayback(reason);
    }

    static String status() {
        if (active == null) return message;
        ExoPlayer engine = active.player;
        long seconds = engine.getCurrentPosition() / 1000;
        return String.format(Locale.FRANCE, "%s · %02d:%02d / 07:00",
                engine.isPlaying() ? "Lecture" : "En attente", seconds / 60, seconds % 60);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && START.equals(intent.getAction())) {
            if (pending != 0 && pending == intent.getLongExtra("generation", 0)) {
                pending = 0;
                if (!closed && lease.start(SystemClock.elapsedRealtime())) {
                    try {
                        begin();
                    } catch (RuntimeException failure) {
                        finishPlayback("Lecture impossible");
                    }
                } else if (closed) message = "Session terminée · relancez la lecture";
            }
        } else if (intent != null && active == this && !timedOut()) {
            super.onStartCommand(intent, flags, startId);
        }
        if (active != this) stopSelf(startId);
        return START_NOT_STICKY;
    }

    private void begin() {
        source = new LabSource();
        player = new ExoPlayer.Builder(this)
                .setAudioAttributes(AudioAttributes.DEFAULT, true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_LOCAL).build();
        MediaItem item = new MediaItem.Builder().setUri(source.uri())
                .setMediaMetadata(new MediaMetadata.Builder().setTitle("GUUU").build()).build();
        player.setMediaSource(new ProgressiveMediaSource.Factory(source).createMediaSource(item));
        player.addListener(new Player.Listener() {
            @Override public void onPlayerError(PlaybackException error) {
                finishPlayback("Lecture interrompue");
            }
            @Override public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_ENDED || state == Player.STATE_IDLE)
                    finishPlayback("Lecture terminée");
            }
            @Override public void onIsPlayingChanged(boolean playing) {
                if (closed || timedOut()) return;
                if (playing) {
                    lease.resume(SystemClock.elapsedRealtime());
                    timer.removeCallbacksAndMessages(null);
                } else armTimeout();
            }
        });
        // Both hardware and notification actions pass through the same terminal gate.
        Player controls = new ForwardingPlayer(player) {
            @Override public void play() { resumeAudio(); }
            @Override public void pause() { if (!closed) player.pause(); }
            @Override public void setPlayWhenReady(boolean ready) {
                if (ready) play(); else pause();
            }
            @Override public void stop() { finishPlayback("Arrêté"); }
        };
        session = new MediaSession.Builder(this, controls)
                .setSessionActivity(PendingIntent.getActivity(this, 0,
                        new Intent(this, LabActivity.class), PendingIntent.FLAG_IMMUTABLE))
                .build();
        active = this;
        addSession(session);
        armTimeout();
        player.prepare();
        if (!closed) player.play();
    }

    private void armTimeout() {
        if (lease.pause(SystemClock.elapsedRealtime()))
            timer.postDelayed(this::timedOut, LabLease.PAUSE_LIMIT_MS);
    }

    private boolean timedOut() {
        if (!lease.expired(SystemClock.elapsedRealtime())) return false;
        finishPlayback("Pause expirée");
        return true;
    }

    private void resumeAudio() {
        if (!closed && !timedOut()) player.play();
    }

    @Override public MediaSession onGetSession(MediaSession.ControllerInfo controller) {
        return active == this && !timedOut() && controller.isTrusted() ? session : null;
    }

    private void finishPlayback(String reason) {
        if (closed) return;
        closed = true;
        lease.terminate();
        timer.removeCallbacksAndMessages(null);
        if (active == this) active = null;
        message = reason;
        if (source != null) source.close();
        if (session != null) {
            removeSession(session);
            session.release();
        }
        if (player != null) player.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override public void onTaskRemoved(Intent rootIntent) { finishPlayback("Arrêté"); }

    @Override public void onDestroy() {
        finishPlayback("Arrêté");
        super.onDestroy();
    }
}
