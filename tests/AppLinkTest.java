package app.guuu.android;

import java.util.Base64;

public final class AppLinkTest {
    private static final String BASE = "https://guuu.fr/s/#";
    private static final String HEX = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    private static final String TAG = ".895dcc542e01f9e9debdcc601e4f5e70";
    private static final Base64.Encoder ENCODE = Base64.getUrlEncoder().withoutPadding();
    private static final String[] TYPES = {"link", "access", "pair"};

    private static String url(String type, String key, String flag, String tag) {
        return BASE + type + "=" + HEX + "." + key + "." + HEX + flag + tag;
    }

    private static void reject(String value) {
        if (AppLink.accepts(value)) throw new AssertionError("Invalid link accepted");
    }

    public static void main(String[] args) {
        byte[] bytes = new byte[61];
        bytes[0] = 1;
        int rejected = 0;
        for (int iv = 0; iv < 256; iv++) {
            bytes[1] = (byte) iv;
            for (int tail = 0; tail < 256; tail++) {
                bytes[60] = (byte) tail;
                String box = ENCODE.encodeToString(bytes);
                for (String type : TYPES) {
                    if (!AppLink.accepts(url(type, box, type.equals("link") ? ".0" : "", TAG))) rejected++;
                }
                if (!AppLink.accepts(url("link", box, ".1", TAG))) rejected++;
            }
        }
        if (rejected != 0) throw new AssertionError("Valid links rejected: " + rejected + "/262144");
        String box = ENCODE.encodeToString(bytes);
        for (String type : TYPES) {
            String flag = type.equals("link") ? ".0" : "";
            for (int version = 0; version < 256; version++) {
                if (version == 1) continue;
                bytes[0] = (byte) version;
                reject(url(type, ENCODE.encodeToString(bytes), flag, TAG));
            }
            for (String key : new String[]{HEX, box}) {
                String tag = key.equals(HEX) ? "" : TAG;
                String valid = url(type, key, flag, tag);
                if (!AppLink.accepts(valid)) throw new AssertionError(type);
                for (String domain : new String[]{"http://guuu.fr", "https://guuu.fr.invalid", "https://guuu.fr@evil.org",
                        "https://user@guuu.fr", "https://guuu.fr:443", "https://links.example.org"})
                    reject(valid.replace("https://guuu.fr", domain));
                reject(valid.replace("/s/", "/s/?redirect=x"));
                reject(valid + "\n");
                reject(url(type, key, flag, tag.isEmpty() ? TAG : ""));
                reject(url(type, key, ".2", tag));
                reject(url(type, key, flag.isEmpty() ? ".1" : "", tag));
                if (flag.isEmpty()) reject(url(type, key, ".0", tag));
                else if (!AppLink.accepts(url(type, key, ".1", tag))) throw new AssertionError("Protected link");
            }
            reject(url(type, box + "=", flag, TAG));
            reject(url(type, box.substring(0,81) + "B", flag, TAG));
            reject(url(type, box, flag, TAG.replace('8','7')));
        }
        // Vectors generated using the JS canonical JSON representation.
        String[] routedTags = {"64345cbdab70a2de58e7c7d192c58020", "201daa107053ede1453e72d9d7580c08",
            "d5efb9f344ccca9a8bc8490652bc8ae4"};
        for (int i = 0; i < TYPES.length; i++) {
            String name = TYPES[i];
            String full = url(name,box,name.equals("link") ? ".1" : "", "." + routedTags[i] + ".v2.cmVsYXkuZXhhbXBsZS5vcmc");
            if (!AppLink.accepts(full)) throw new AssertionError("Rejected v2 " + name);
            reject(full.replace("guuu.fr/s/", "guuu.fr/"));
            reject(full.replace("guuu.fr", "example.org"));
            reject(full.replace(".v2.", ".v3."));
            reject(full.replace("cmVsYXkuZXhhbXBsZS5vcmc", "Z3V1dS5mcg"));
            reject(full.replace(routedTags[i], "0" + routedTags[i].substring(1)));
            reject(full + "=");
        }
        String payload = "[\"https://demo.s3.eu-west-3.amazonaws.com\",\"eu-west-3\",\"demo\",\"guuu/v2/"
            + "1".repeat(64) + "/\",1700000000000,\"" + "c".repeat(64) + "\"]";
        String direct = BASE + "pair=s3." + HEX + "." + HEX + "."
            + ENCODE.encodeToString(payload.getBytes(java.nio.charset.StandardCharsets.US_ASCII))
            + ".1e2496afab932560d3cdd8566eeaa94a";
        if (!AppLink.accepts(direct)) throw new AssertionError("Rejected direct pairing");
        reject(direct.replace("pair=", "access="));
        reject(direct.replace("guuu.fr", "example.org"));
        reject(direct.replace("/s/", "/"));
        reject(direct.replace("1e2496", "0e2496"));
        reject(direct + ".");
        String share = BASE + "link=s3." + HEX + "." + HEX + ".1."
            + ENCODE.encodeToString(payload.replace("0000,", "0000,3600,").getBytes(java.nio.charset.StandardCharsets.US_ASCII))
            + ".111ab7f269d719861b366afbc5da46b6";
        if (!AppLink.accepts(share)) throw new AssertionError("Rejected direct share");
        reject(share.replace(".1.", ".0."));
        reject(share.replace("link=", "pair="));
        reject(share.replace("guuu.fr", "example.org"));
        reject(share.replace("/s/", "/"));
        reject(share + ".");
        reject(null);
        reject(url("unknown", box, "", TAG));
        System.out.println("AppLink OK: 262144 canonical cases, legacy links and invalid inputs");
    }
}
