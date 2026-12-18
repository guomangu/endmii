package app.guuu.android;

/** One bounded grace period. System music activity may belong to a different app. */
final class PlaybackLease {
    static final long SIGNAL_MS = 240000;
    static final long GRACE_MS = 120000;
    private long deadline;

    void signal(long now) {
        deadline=now+SIGNAL_MS+GRACE_MS;
    }

    long remaining(long now, boolean playing, boolean musicActive) {
        return playing && musicActive ? Math.max(0, Math.min(GRACE_MS, deadline-now)) : 0;
    }
}
