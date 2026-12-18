package app.guuu.android;

public class PlaybackLeaseTest {
    private static void expect(long expected, long actual) {
        if (expected!=actual) throw new AssertionError(actual);
    }

    public static void main(String[] args) {
        PlaybackLease lease=new PlaybackLease();
        lease.signal(0);
        expect(120000,lease.remaining(240000,true,true));
        expect(60000,lease.remaining(300000,true,true));
        expect(0,lease.remaining(360000,true,true));
        expect(0,lease.remaining(240000,false,true));
        expect(0,lease.remaining(240000,true,false));
        for(long now=30000;now<=600000;now+=30000) {
            lease.signal(now);
            expect(120000,lease.remaining(now+240000,true,true));
        }
    }
}
