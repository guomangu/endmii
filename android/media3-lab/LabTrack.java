package app.guuu.media3lab;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** Single synthetic track. The only secret is a random, per-instance file key. */
public final class LabTrack implements AutoCloseable {
    public static final int PART = 4 * 1024 * 1024;
    private static final int RATE = 8000;
    public static final int LENGTH = 44 + 420 * RATE * 2;
    private static final String PREFIX = "guuu-portable-v1/"
        + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/data/"
        + "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/";
    private static final Pattern PATH = Pattern.compile(
        "(?:guuu-portable-v1|guuu/v2)/[a-f0-9]{64}/data/[a-f0-9]{64}/(?:0|[1-9][0-9]{0,5})");
    private final SecureRandom rng = new SecureRandom();
    private final byte[] key = new byte[32];
    private final byte[][] blocks = new byte[(LENGTH + PART - 1) / PART][];
    private byte[] plain;
    private int current = -1;
    private boolean closed;

    public LabTrack() {
        rng.nextBytes(key);
    }

    private static Cipher cipher(int mode, byte[] key, byte[] box, String context)
            throws GeneralSecurityException {
        // Canonical paths have no JSON escaping. Match crypto.js aad('data', context).
        if (key == null || key.length != 32 || context == null || context.length() > 200
                || !PATH.matcher(context).matches() || box == null || box.length < 29
                || box.length > PART + 29 || box[0] != 1) {
            throw new GeneralSecurityException("Invalid GUUU block");
        }
        Cipher aes = Cipher.getInstance("AES/GCM/NoPadding");
        aes.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, box, 1, 12));
        aes.updateAAD(("[\"GUUU-portable-v1\",\"data\",\"" + context + "\"]")
                .getBytes(StandardCharsets.UTF_8));
        return aes;
    }

    public static byte[] unseal(byte[] key, byte[] box, String context)
            throws GeneralSecurityException {
        return cipher(Cipher.DECRYPT_MODE, key, box, context).doFinal(box, 13, box.length - 13);
    }

    private byte[] generate(int index, int size) throws GeneralSecurityException {
        byte[] source = new byte[size];
        try {
            ByteBuffer pcm = ByteBuffer.wrap(source).order(ByteOrder.LITTLE_ENDIAN);
            if (index == 0) {
                pcm.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt(LENGTH - 8)
                   .put("WAVEfmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16)
                   .putShort((short) 1).putShort((short) 1).putInt(RATE).putInt(RATE * 2)
                   .putShort((short) 2).putShort((short) 16)
                   .put("data".getBytes(StandardCharsets.US_ASCII)).putInt(LENGTH - 44);
            }
            // 11 cycles per 200 samples. Absolute phase survives seeks and block cuts.
            short[] wave = new short[200];
            for (int i = 0; i < wave.length; i++) {
                wave[i] = (short) Math.round(1024 * Math.sin(2 * Math.PI * 440 * i / RATE));
            }
            int sample = (index * PART + pcm.position() - 44) / 2;
            while (pcm.hasRemaining()) pcm.putShort(wave[sample++ % wave.length]);
            byte[] box = new byte[size + 29];
            byte[] nonce = new byte[12];
            rng.nextBytes(nonce);
            box[0] = 1;
            System.arraycopy(nonce, 0, box, 1, nonce.length);
            int written = cipher(Cipher.ENCRYPT_MODE, key, box, PREFIX + index)
                .doFinal(source, 0, size, box, 13);
            if (written != size + 16) throw new GeneralSecurityException("Invalid length");
            return box;
        } finally {
            Arrays.fill(source, (byte) 0);
        }
    }

    private void select(int index) throws IOException {
        if (current == index) return;
        discard();
        int size = Math.min(PART, LENGTH - index * PART);
        try {
            if (blocks[index] == null) blocks[index] = generate(index, size);
            if (blocks[index].length != size + 29) throw new IOException("Incomplete block");
            plain = unseal(key, blocks[index], PREFIX + index);
            current = index;
        } catch (GeneralSecurityException error) {
            throw new IOException("Block verification failed", error);
        }
    }

    synchronized void checkOpen() throws IOException {
        if (closed) throw new IOException("Closed track");
    }

    public synchronized int read(long position, byte[] buffer, int offset, int length) throws IOException {
        checkOpen();
        if (position < 0 || position > LENGTH || buffer == null || offset < 0
                || length < 0 || offset > buffer.length - length) throw new IOException("Invalid range");
        if (length == 0) return 0;
        if (position == LENGTH) return -1;
        int count = Math.min(length, LENGTH - (int) position);
        for (int done = 0; done < count;) {
            int cursor = (int) position + done;
            select(cursor / PART);
            int start = cursor % PART;
            int n = Math.min(count - done, plain.length - start);
            System.arraycopy(plain, start, buffer, offset + done, n);
            done += n;
        }
        return count;
    }

    synchronized void discard() {
        if (plain != null) Arrays.fill(plain, (byte) 0);
        plain = null;
        current = -1;
    }

    @Override public synchronized void close() {
        closed = true;
        discard();
        Arrays.fill(key, (byte) 0);
        for (byte[] block : blocks) if (block != null) Arrays.fill(block, (byte) 0);
        Arrays.fill(blocks, null);
    }
}
