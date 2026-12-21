package app.guuu.android;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.regex.Matcher;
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

    private static final Pattern ROUTED = Pattern.compile("https://guuu[.]fr/s/#(link|access|pair)=("
        + HEX + ")[.]" + BOX + "[.]" + HEX
        + "(?:[.]([01]))?[.]([a-f0-9]{32})[.]v2[.]([A-Za-z0-9_-]{6,338})");
    private static final Pattern HOST = Pattern.compile(
        "(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.]){1,126}[a-z]{2,63}");

    private static final Pattern DIRECT = Pattern.compile("https://guuu[.]fr/s/#pair=s3[.]("
        + HEX + ")[.](" + HEX + ")[.]([a-zA-Z0-9_-]{1,1400})[.]([a-f0-9]{32})");

    private static final Pattern SHARE = Pattern.compile("https://guuu[.]fr/s/#link=s3[.]("
        + HEX + ")[.](" + HEX + ")[.]([01])[.]([a-zA-Z0-9_-]{1,1024})[.]([a-f0-9]{32})");

    private static boolean tagged(String context, String tag) throws NoSuchAlgorithmException {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(context.getBytes(StandardCharsets.US_ASCII));
        for (int i = 0; i < 16; i++) {
            if ((digest[i] & 255) != Integer.parseInt(tag.substring(i * 2, i * 2 + 2), 16)) return false;
        }
        return true;
    }

    private static boolean direct(Matcher m, boolean share) {
        if (!m.matches()) return false;
        try {
            int index = share ? 4 : 3;
            String payload = m.group(index);
            byte[] raw = Base64.getUrlDecoder().decode(payload);
            if (!Base64.getUrlEncoder().withoutPadding().encodeToString(raw).equals(payload)) return false;
            // The portable parser validates the ticket before displaying
            // the bucket. No network request is made by this bridge.
            String purpose = share ? "GUUU-share-s3-v1" : "GUUU-pair-s3-v1";
            String flag = share ? "\",\"" + m.group(3) : "";
            String context = "[\"" + purpose + "\",\"https://guuu.fr/s/\",\"" + m.group(1)
                + "\",\"" + m.group(2) + flag + "\",\"" + payload + "\"]";
            return tagged(context, m.group(index + 1));
        } catch (IllegalArgumentException | NoSuchAlgorithmException invalid) {
            return false;
        }
    }

    // Only the official web entry is an Android App Link. A different relay
    // still requires confirmation and authenticated decryption in the client.
    private static boolean routed(Matcher m) {
        if (!m.matches() || m.group(1).equals("link") != (m.group(3) != null)) return false;
        try {
            byte[] raw = Base64.getUrlDecoder().decode(m.group(5));
            String host = new String(raw, StandardCharsets.US_ASCII);
            if (raw.length > 253 || !HOST.matcher(host).matches()
                    || !Base64.getUrlEncoder().withoutPadding().encodeToString(raw).equals(m.group(5))) return false;
            String flag = m.group(3) == null ? "null" : "\"" + m.group(3) + "\"";
            String context = "[\"GUUU-cap-v2\",\"https://guuu.fr/s/\",\"https://" + host + "\",\""
                + m.group(1) + "\",\"" + m.group(2) + "\"," + flag + "]";
            return tagged(context, m.group(4));
        } catch (IllegalArgumentException | NoSuchAlgorithmException invalid) {
            return false;
        }
    }

    // The custom scheme is unverified. It can only bring the app forward.
    static boolean launchOnly(String url) {
        return "guuu://open".equals(url);
    }

    static boolean accepts(String url) {
        if (url == null || url.length() > 2712) return false;
        String publication = "https://guuu.fr/s/#pub1=";
        if (url.startsWith(publication)) {
            // Route only the canonical v1 envelope. Portable verifies the
            // fields and asks permission before contacting any relay.
            String encoded = url.substring(publication.length());
            try {
                byte[] bytes = Base64.getUrlDecoder().decode(encoded);
                if (!Base64.getUrlEncoder().withoutPadding().encodeToString(bytes).equals(encoded)) return false;
                String json = new String(bytes, StandardCharsets.US_ASCII);
                return json.startsWith("{\"v\":1,\"origin\":\"https://") && json.endsWith("}")
                    && json.contains(",\"id\":\"") && json.contains(",\"read\":\"")
                    && json.contains(",\"key\":");
            } catch (IllegalArgumentException invalid) {
                return false;
            }
        }
        String prefix = "https://guuu.fr/s/#code=";
        if (url.startsWith(prefix)) {
            // The native filter admits only a canonical envelope for our verified
            // domain. Portable authenticates the inner ticket before any request.
            String code = url.substring(prefix.length());
            if (code.length() > 2406 || !code.matches("GUUU[12][.][a-zA-Z0-9_-]+")) return false;
            try {
                byte[] bytes = Base64.getUrlDecoder().decode(code.substring(6));
                if (bytes.length > 1800 || !Base64.getUrlEncoder().withoutPadding()
                        .encodeToString(bytes).equals(code.substring(6))) return false;
                String ticket = new String(bytes, StandardCharsets.US_ASCII);
                String site = code.startsWith("GUUU1.") ? "https://[a-z0-9.-]+/(?:[A-Za-z0-9_-]+/)*" : "";
                return ticket.matches(site + "#(?:pair|access|link)=[A-Za-z0-9._-]+");
            } catch (IllegalArgumentException invalid) {
                return false;
            }
        }
        if (url.length() > 1800) return false;
        if (url.startsWith("https://guuu.fr/s/#pair=s3.")) return direct(DIRECT.matcher(url), false);
        if (url.startsWith("https://guuu.fr/s/#link=s3.")) return direct(SHARE.matcher(url), true);
        if (url.length() > 640) return false;
        if (url.contains(".v2.")) return routed(ROUTED.matcher(url));
        java.util.regex.Matcher m = LINK.matcher(url);
        return m.matches() && (m.group(1) != null) == (m.group(3) != null)
            && (m.group(2).length() == 82) == (m.group(4) != null);
    }
}
