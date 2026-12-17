package app.guuu.android;

import java.util.regex.Pattern;

/** Only canonical, raw GUUU fragments. The portable client authenticates the envelope. */
final class AppLink {
    private static final String HEX = "[a-f0-9]{64}";
    // v1 envelope: 61 bytes, base64url without padding. Tag = SHA-256(origin) cut to 128 bits.
    // After 0x01, the second sextet is 01 plus four random IV bits (indices 16..31).
    private static final String BOX = "A[Q-Za-f][A-Za-z0-9_-]{79}[AQgw]";
    private static final Pattern LINK = Pattern.compile("https://guuu[.]fr/s/#(?:(link)|access|pair)="
        + HEX + "[.](" + HEX + "|" + BOX + ")[.]" + HEX
        + "(?:[.]([01]))?(?:[.](895dcc542e01f9e9debdcc601e4f5e70))?");

    static boolean accepts(String url) {
        if (url == null || url.length() > 274) return false;
        java.util.regex.Matcher m = LINK.matcher(url);
        return m.matches() && (m.group(1) != null) == (m.group(3) != null)
            && (m.group(2).length() == 82) == (m.group(4) != null);
    }
}
