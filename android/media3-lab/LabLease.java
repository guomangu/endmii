package app.guuu.media3lab;

/** Single use, confined to the main looper. All times are elapsedRealtime milliseconds. */
final class LabLease {
    private enum State { NEW, PLAYING, PAUSED, CLOSED }
    static final long PAUSE_LIMIT_MS = 60_000L;
    private State state = State.NEW;
    private long pausedAt;

    boolean start(long now) {
        if (state != State.NEW) return false;
        state = State.PLAYING;
        return true;
    }

    boolean pause(long now) {
        if (expired(now) || !playing()) return false;
        pausedAt = now;
        state = State.PAUSED;
        return true;
    }

    boolean resume(long now) {
        if (expired(now) || state != State.PAUSED) return false;
        state = State.PLAYING;
        return true;
    }

    boolean expired(long now) {
        if (state == State.PAUSED && now - pausedAt >= PAUSE_LIMIT_MS) terminate();
        return state == State.CLOSED;
    }

    void terminate() { state = State.CLOSED; }
    boolean allowed() { return playing() || state == State.PAUSED; }
    boolean playing() { return state == State.PLAYING; }
}
