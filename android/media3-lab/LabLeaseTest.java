package app.guuu.media3lab;

public final class LabLeaseTest {
    private static void terminal(LabLease lease, long now) {
        assert !lease.allowed() && !lease.playing();
        assert !lease.resume(now) && !lease.start(now) && !lease.pause(now);
        assert lease.expired(now);
    }

    public static void main(String[] args) {
        LabLease lease = new LabLease();
        assert !lease.allowed() && !lease.resume(1) && !lease.pause(2);
        assert lease.start(3) && !lease.start(4);
        assert !lease.expired(390000) && lease.playing();
        assert lease.pause(390001) && !lease.playing() && lease.allowed();
        assert lease.resume(450000) && lease.playing();
        assert lease.pause(450001) && !lease.pause(500000);
        assert !lease.expired(510000) && lease.expired(510001);
        terminal(lease, 510002);
        LabLease delayed = new LabLease();
        assert delayed.start(0) && delayed.pause(10) && !delayed.resume(60010);
        terminal(delayed, 60011);
        LabLease locked = new LabLease();
        assert locked.start(0);
        locked.terminate();
        locked.terminate();
        terminal(locked, 1);
        System.out.println("LabLease OK · pause 59 999/60 000 ms, reprise tardive et arrêt définitif");
    }
}
