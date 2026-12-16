package app.guuu.android;

public final class PolicyTest {
    private static int count;

    private static void check(boolean valid) {
        if (!valid) throw new AssertionError("Contrôle " + (count + 1));
        count++;
    }

    public static void main(String[] args) {
        String root = "https://guuu.fr/";
        String part = "0123456789abcdef";
        String key = part + part + part + part;
        check(key.equals(Policy.token(root + "#" + key)));
        check(Policy.token(null) == null && !Policy.root(null));
        check(!Policy.allow(null, null, false));
        check(Policy.root(root) && Policy.allow("GET", root, true));
        check(!Policy.allow("GET", root, false));
        check(!Policy.allow("POST", root, true));
        check(!Policy.root(root + "#" + key));
        for (String base : new String[]{"http://guuu.fr/", "https://guuu.fr:443/",
                "https://guuu.fr.evil.invalid/", "https://guuu.fr@evil.invalid/",
                "https://guuu.fr//", root + "../", " " + root, root + "?q="}) {
            check(Policy.token(base + "#" + key) == null);
            check(!Policy.allow("GET", base, true));
            check(!Policy.allow("GET", base + "client", false));
            check(!Policy.allow("POST", base + "api/list", false));
        }
        for (String bad : new String[]{"", key.substring(1), key + "a", key + "\n",
                key.toUpperCase(java.util.Locale.ROOT), key + "?x", "g" + key.substring(1)}) {
            check(Policy.token(root + "#" + bad) == null);
            check(!Policy.allow("HEAD", root + "media/" + bad, false));
        }
        for (String path : new String[]{"gate.js", "gate.css", "client", "assets/_a-b0.js",
                "assets/main.css", "assets/font.woff2", "media/" + key}) {
            check(Policy.allow("GET", root + path, false));
            check(!Policy.allow("GET", root + path, true));
            check(!Policy.allow("POST", root + path, false));
            check(Policy.allow("HEAD", root + path, false) == path.startsWith("media/"));
        }
        for (String path : new String[]{"assets/../gate.js", "assets/.js", "assets/x.svg",
                "assets/a%2Fb.js", "client/", "client?x", "gate.js#x", "api/unknown",
                "api/list/", "api/list?arg", "api/%6cist", "api/end\n"}) {
            check(!Policy.allow("GET", root + path, false));
            check(!Policy.allow("POST", root + path, false));
        }
        for (String cmd : new String[]{"list", "ping", "end", "open_video", "theme_dark",
                "track_window", "share", "connect_s3", "cast_start", "pdf_page"}) {
            String url = root + "api/" + cmd;
            check(Policy.allow("POST", url, false));
            check(!Policy.allow("POST", url, true));
            check(!Policy.allow("GET", url, false));
            check(!Policy.allow("post", url, false));
        }
        System.out.println("Policy OK (" + count + ")");
    }
}
