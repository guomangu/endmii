package app.guuu.android;

import java.util.Base64;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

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

    private static void manifest(String file) throws Exception {
        DocumentBuilderFactory xml = DocumentBuilderFactory.newInstance();
        xml.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        NodeList filters = xml.newDocumentBuilder().parse(new java.io.File(file)).getElementsByTagName("intent-filter");
        int verified = 0, launch = 0;
        for (int i = 0; i < filters.getLength(); i++) {
            Element filter = (Element)filters.item(i);
            NodeList data = filter.getElementsByTagName("data");
            if (data.getLength() == 0) continue;
            if (data.getLength() != 1) throw new AssertionError("Mixed intent filter");
            Element uri = (Element)data.item(0);
            String scheme = uri.getAttribute("android:scheme");
            String host = uri.getAttribute("android:host");
            String verify = filter.getAttribute("android:autoVerify");
            if ("https".equals(scheme) && "guuu.fr".equals(host) && "true".equals(verify)
                    && "/s/".equals(uri.getAttribute("android:path")) && uri.getAttributes().getLength() == 3) verified++;
            else if ("guuu".equals(scheme) && "open".equals(host) && "false".equals(verify)
                    && uri.getAttributes().getLength() == 2) launch++;
            else throw new AssertionError("Unexpected external route");
        }
        if (verified != 1 || launch != 1) throw new AssertionError("Missing or repeated intent filter");
    }

    public static void main(String[] args) throws Exception {
        if (args.length > 0) manifest(args[0]);
        String zeros = ENCODE.encodeToString(new byte[32]);
        String body = "{\"v\":1,\"origin\":\"https://relay.invalid\",\"id\":\"" + ENCODE.encodeToString(new byte[16])
            + "\",\"read\":\"" + zeros + "\",\"key\":\"" + zeros + "\"}";
        String pub = BASE + "pub1=" + ENCODE.encodeToString(body.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        if (!AppLink.accepts(pub)) throw new AssertionError("v1 publication rejected");
        reject(pub + "=");
        reject(pub.replace("guuu.fr", "other.invalid"));
        reject(pub.replace("pub1=", "pub2="));
        reject(BASE + "pub1=e30");
        reject(BASE + "pub1=%41");
        if (!AppLink.launchOnly("guuu://open")) throw new AssertionError("Missing empty launch");
        reject("guuu://open");
        for (String invalid : new String[]{null, "", "guuu://open/", "guuu://open?", "guuu://open#",
                "guuu://open?url=x", "guuu://open#pair=" + HEX, "guuu://open:42", "guuu://user@open",
                "GUUU://OPEN", "guuu://%6fpen", "guuu://open/../", "guuu://open\n", "guuu://open.invalid"}) {
            if (AppLink.launchOnly(invalid)) throw new AssertionError("Noncanonical launch");
            reject(invalid);
        }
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
        String code = BASE + "code=GUUU1." + ENCODE.encodeToString(share.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        if (!AppLink.accepts(code)) throw new AssertionError("Code refused");
        String nativeCode = BASE + "code=GUUU2." + ENCODE.encodeToString(share.substring(share.indexOf('#')).getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        if (!AppLink.accepts(nativeCode)) throw new AssertionError("Native code refused");
        reject(code.replace("guuu.fr", "example.org"));
        reject(code.replace("GUUU1.", "GUUU2."));
        reject(code.replace("GUUU1.", "GUUU3."));
        reject(code + "=");
        reject(nativeCode + "&code=test");
        reject(BASE + "code=GUUU1." + "a".repeat(2401));
        reject(BASE + "code=GUUU1." + ENCODE.encodeToString(code.getBytes(java.nio.charset.StandardCharsets.US_ASCII)));
        reject(null);
        reject(url("unknown", box, "", TAG));
        System.out.println("AppLink OK: 262144 canonical cases, legacy links and invalid inputs");
    }
}
