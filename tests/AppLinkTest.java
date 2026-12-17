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
        reject(null);
        reject(url("unknown", box, "", TAG));
        System.out.println("AppLink OK: 262144 canonical cases, legacy links and invalid inputs");
    }
}
