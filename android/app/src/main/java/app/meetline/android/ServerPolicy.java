package app.meetline.android;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/**
 * The security rules of the Android shell, as plain Java with no Android imports so they can be unit-tested on a
 * development machine (see android/test/ServerPolicyTest.java).
 *
 * The rules: the app talks to exactly one server over HTTPS; camera and microphone are granted only to that origin;
 * pages from any other origin never load inside the app.
 */
public final class ServerPolicy {
    private ServerPolicy() {}

    public static final String CHANGE_SERVER_URL = "meetline-app://change-server";

    /**
     * Turns what a person typed into a server origin such as {@code https://meet.example.com} or
     * {@code https://meet.example.com:8443}. Returns null when it is not acceptable. HTTPS only.
     * A pasted invite link is reduced to its origin.
     */
    public static String normalize(String input) {
        if (input == null) return null;
        String text = input.trim();
        if (text.isEmpty() || containsWhitespace(text)) return null;
        if (!text.contains("://")) text = "https://" + text;
        URI uri;
        try { uri = new URI(text); } catch (URISyntaxException e) { return null; }
        if (uri.getScheme() == null || !uri.getScheme().equalsIgnoreCase("https")) return null; // no http, no custom schemes
        if (uri.getUserInfo() != null) return null;                                              // https://good.com@evil.com tricks
        String host = uri.getHost();
        if (host == null || host.isEmpty() || host.length() > 253) return null;
        host = host.toLowerCase(Locale.ROOT);
        if (!host.matches("[a-z0-9]([a-z0-9.-]*[a-z0-9])?") || host.contains("..")) return null; // also rejects IPv6 literals
        int port = uri.getPort();
        if (port != -1 && (port < 1 || port > 65535)) return null;
        return port == -1 || port == 443 ? "https://" + host : "https://" + host + ":" + port;
    }

    /** True when {@code url} belongs to the server origin (scheme, host and effective port all equal). */
    public static boolean isSameOrigin(String serverOrigin, String url) {
        if (serverOrigin == null || url == null) return false;
        try {
            URI a = new URI(serverOrigin), b = new URI(url.trim());
            return "https".equalsIgnoreCase(a.getScheme()) && "https".equalsIgnoreCase(b.getScheme())
                    && a.getHost() != null && b.getHost() != null && b.getUserInfo() == null
                    && a.getHost().equalsIgnoreCase(b.getHost()) && effectivePort(a) == effectivePort(b);
        } catch (URISyntaxException e) { return false; }
    }

    /** What to do with a navigation the page asked for. */
    public enum Navigation { IN_APP, EXTERNAL, CHANGE_SERVER, BLOCK }

    public static Navigation classify(String serverOrigin, String url) {
        if (url == null) return Navigation.BLOCK;
        String u = url.trim();
        if (u.equalsIgnoreCase(CHANGE_SERVER_URL) || u.toLowerCase(Locale.ROOT).startsWith(CHANGE_SERVER_URL + "/")) return Navigation.CHANGE_SERVER;
        if (u.equalsIgnoreCase("about:blank")) return Navigation.IN_APP;
        if (isSameOrigin(serverOrigin, u)) return Navigation.IN_APP;
        String scheme = u.contains(":") ? u.substring(0, u.indexOf(':')).toLowerCase(Locale.ROOT) : "";
        // Other websites, mail and phone links go to the system. Everything else (javascript:, intent:, file:, content:, data:) is dropped.
        return scheme.equals("https") || scheme.equals("http") || scheme.equals("mailto") || scheme.equals("tel") ? Navigation.EXTERNAL : Navigation.BLOCK;
    }

    /** Meeting pages keep the screen awake and ask before the back button leaves the call. */
    public static boolean isMeetingUrl(String serverOrigin, String url) {
        if (!isSameOrigin(serverOrigin, url)) return false;
        try { String p = new URI(url.trim()).getPath(); return p != null && p.startsWith("/j/"); } catch (URISyntaxException e) { return false; }
    }

    private static int effectivePort(URI u) { return u.getPort() == -1 ? 443 : u.getPort(); }
    private static boolean containsWhitespace(String s) { for (int i = 0; i < s.length(); i++) if (Character.isWhitespace(s.charAt(i))) return true; return false; }
}
