package app.guuu.android;

import java.io.IOException;
import java.io.InputStream;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.ResolverStyle;
import java.util.Arrays;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class JournalPolicy {
    static final int LIMIT = 16384;
    private static final Pattern URL = Pattern.compile(
        "https://[a-z0-9][a-z0-9-]{1,61}[a-z0-9][.]s3[.][a-z0-9-]{1,63}[.]idrivee2[.]com"
        + "/guuu-portable-v1/[a-f0-9]{64}/journal/[a-f0-9]{64}");
    private static final Pattern AUTH = Pattern.compile(
        "AWS4-HMAC-SHA256 Credential=[a-zA-Z0-9._-]{1,256}/([0-9]{8})/[a-z][a-z0-9-]{0,61}[a-z0-9]/s3/aws4_request, "
        + "SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}");
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("uuuuMMdd'T'HHmmss'Z'",
        java.util.Locale.ROOT).withResolverStyle(ResolverStyle.STRICT);

    static boolean accepts(String url, String date, String authorization) {
        Matcher match = AUTH.matcher(authorization);
        if (!URL.matcher(url).matches() || !match.matches() || !date.startsWith(match.group(1))
            || !date.matches("[0-9]{8}T[0-9]{6}Z")) return false;
        try { LocalDateTime.parse(date, DATE); return true; }
        catch (java.time.DateTimeException invalid) { return false; }
    }

    // Numeric fields and NO_WRAP base64 contain no JSON metacharacters.
    static String response(long id, int status, String body) {
        return "{\"id\":"+id+",\"status\":"+status+",\"body\":\""+body+"\"}";
    }

    static byte[] read(InputStream input, long deadline) throws IOException {
        byte[] buffer = new byte[LIMIT+1];
        int n = 0;
        while (n <= LIMIT && System.nanoTime()-deadline < 0 && !Thread.currentThread().isInterrupted()) {
            int count = input.read(buffer,n,buffer.length-n);
            if (count < 0) return Arrays.copyOf(buffer,n);
            n += count;
        }
        throw new IOException();
    }
}
