package app.guuu.android;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;

public final class Policy {
    private static final String ROOT = "https://guuu.fr/";
    private static final Pattern HEX = Pattern.compile("[0-9a-f]{64}");
    private static final Pattern ASSET = Pattern.compile("assets/[A-Za-z0-9_-]+\\.(js|css|woff2)");
    private static final Set<String> COMMANDS = new HashSet<>(Arrays.asList(
        "ping", "end", "theme", "theme_dark", "theme_light",
        "list", "mkdir", "import_file", "retry_import", "export_file",
        "connect_s3", "disconnect_s3", "s3_destinations", "copy_s3", "share",
        "probe_metadata", "search_metadata", "attach_metadata",
        "cast_discover", "cast_start", "cast_control",
        "audio_track", "subtitle_track", "track_window",
        "preview_video", "pdf_page", "preview_shared", "open_video", "open_shared", "close_video"
    ));

    private Policy() {}

    public static String token(String link) {
        if (link == null || !link.startsWith(ROOT + "#")) return null;
        String value = link.substring(ROOT.length() + 1);
        return HEX.matcher(value).matches() ? value : null;
    }

    public static boolean root(String url) {
        return ROOT.equals(url);
    }

    public static boolean allow(String method, String url, boolean top) {
        boolean get = "GET".equals(method);
        if (top) return get && root(url);
        if (url == null || !url.startsWith(ROOT)) return false;
        String path = url.substring(ROOT.length());
        if (path.startsWith("api/")) {
            return "POST".equals(method) && COMMANDS.contains(path.substring(4));
        }
        if (path.startsWith("media/")) {
            return (get || "HEAD".equals(method)) && HEX.matcher(path.substring(6)).matches();
        }
        return get && (path.equals("client") || path.equals("gate.js")
                || path.equals("gate.css") || ASSET.matcher(path).matches());
    }
}
