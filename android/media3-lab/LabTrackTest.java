package app.guuu.media3lab;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import java.util.Base64;

public final class LabTrackTest {
    private static void reject(byte[] key, byte[] box, String path) {
        try {
            LabTrack.unseal(key, box, path);
            throw new AssertionError("Invalid block accepted");
        } catch (GeneralSecurityException expected) {}
    }

    private static void vector(String prefix, String text) throws Exception {
        byte[] key = new byte[32];
        for (int i = 0; i < key.length; i++) key[i] = (byte)i;
        String path = prefix + "a".repeat(64) + "/data/" + "b".repeat(64) + "/1";
        byte[] box = Base64.getDecoder().decode(text);
        assert Arrays.equals(LabTrack.unseal(key, box, path), new byte[]{0, 1, 127, -128, -1});
        for (int index : new int[]{0, 1, 13, box.length - 1}) {
            byte[] corrupt = box.clone();
            corrupt[index] ^= 1;
            reject(key, corrupt, path);
        }
        reject(key, Arrays.copyOf(box, box.length - 1), path);
        reject(key, box, path.replace("/1", "/0"));
        reject(key, box, path.replace("/1", "/01"));
        key[0] ^= 1;
        reject(key, box, path);
    }

    private static void invalid(LabTrack track, long pos, int offset, int count) {
        try {
            track.read(pos, new byte[8], offset, count);
            throw new AssertionError("Invalid read accepted");
        } catch (IOException expected) {}
    }

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.US_ASCII));
        vector("guuu-portable-v1/", in.readLine());
        vector("guuu/v2/", in.readLine());
        assert in.readLine() == null;
        final int length = LabTrack.LENGTH, part = LabTrack.PART;
        assert part == 4194304 && length == 6720044;
        LabTrack track = new LabTrack();
        byte[] data = new byte[64];
        try (track) {
            assert track.read(0, data, 0, 44) == 44;
            ByteBuffer b = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
            String header = new String(data, StandardCharsets.US_ASCII);
            assert header.startsWith("RIFF") && header.startsWith("WAVEfmt ", 8) && header.startsWith("data", 36);
            assert b.getInt(4) == length - 8 && b.getInt(16) == 16 && b.getInt(40) == length - 44;
            assert b.getShort(20) == 1 && b.getShort(22) == 1 && b.getInt(24) == 8000;
            assert b.getShort(32) == 2 && b.getShort(34) == 16 && b.getInt(28) == 16000;
            assert b.getInt(40) == 420 * b.getInt(28);
            for (int pos : new int[]{part - 17, length - 9, 45}) {
                Arrays.fill(data, (byte)42);
                int n = Math.min(60, length - pos);
                assert track.read(pos, data, 2, 60) == n && data[1] == 42 && data[n+2] == 42;
                for (int i = 0; i < n; i++) {
                    int sample = (pos + i - 44) / 2;
                    int pcm = (int)Math.round(1024 * Math.sin(2 * Math.PI * 440 * (sample % 200) / 8000));
                    assert data[i+2] == (byte)(pcm >> (8 * ((pos + i) % 2)));
                }
            }
            assert track.read(length, data, 0, 1) == -1;
            assert track.read(length, data, data.length, 0) == 0;
            invalid(track, -1, 0, 1);
            invalid(track, length + 1L, 0, 1);
            invalid(track, Long.MAX_VALUE, 0, 1);
            invalid(track, 0, -1, 1);
            invalid(track, 0, 1, Integer.MAX_VALUE);
            invalid(track, 0, 0, -1);
        }
        track.close();
        invalid(track, 0, 0, 1);
        invalid(track, part, 0, 0);
        System.out.println("LabTrack OK · WebCrypto v1/v2, altérations, WAV 420 s, frontière 4 Mio et fermeture");
    }
}
