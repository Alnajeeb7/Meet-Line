import app.meetline.android.ServerPolicy;
import app.meetline.android.ServerPolicy.Navigation;

/** Plain-Java tests (no JUnit needed): run with `android/build-apk.sh test`. Exits non-zero on the first failure. */
public class ServerPolicyTest {
    static int passed = 0;
    static void eq(Object expected, Object actual, String what) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            System.err.println("FAIL " + what + ": expected <" + expected + "> but was <" + actual + ">");
            System.exit(1);
        }
        passed++;
    }

    public static void main(String[] args) {
        // normalize: accepted forms
        eq("https://meet.example.com", ServerPolicy.normalize("meet.example.com"), "bare host");
        eq("https://meet.example.com", ServerPolicy.normalize("  https://Meet.Example.COM/  "), "case, spaces, slash");
        eq("https://meet.example.com", ServerPolicy.normalize("https://meet.example.com:443"), "default port dropped");
        eq("https://meet.example.com:8443", ServerPolicy.normalize("meet.example.com:8443"), "custom port kept");
        eq("https://meet.example.com", ServerPolicy.normalize("https://meet.example.com/j/abc-defg-hjk#k=SECRET"), "invite link reduced to its origin");
        eq("https://203.0.113.7:8443", ServerPolicy.normalize("https://203.0.113.7:8443"), "IPv4 address");
        // normalize: rejected forms
        for (String bad : new String[] { null, "", "   ", "http://meet.example.com", "ftp://meet.example.com", "javascript:alert(1)",
                "https://good.com@evil.com", "https://user:pw@meet.example.com", "https://", "https://exa mple.com", "meet example.com",
                "https://meet.example.com:99999", "https://meet.example.com:0", "https://[::1]:3000", "https://-bad.example.com",
                "https://bad..example.com", "file:///etc/passwd", "meetline-app://change-server", "https://evil.com\\@good.com" })
            eq(null, ServerPolicy.normalize(bad), "rejected: " + bad);

        // same origin
        String s = "https://meet.example.com";
        eq(true, ServerPolicy.isSameOrigin(s, "https://meet.example.com/"), "same origin with slash");
        eq(true, ServerPolicy.isSameOrigin(s, "https://MEET.example.com/j/abc"), "host case");
        eq(true, ServerPolicy.isSameOrigin(s, "https://meet.example.com:443/x"), "explicit default port");
        eq(false, ServerPolicy.isSameOrigin(s, "http://meet.example.com/"), "http is a different origin");
        eq(false, ServerPolicy.isSameOrigin(s, "https://meet.example.com:8443/"), "different port");
        eq(false, ServerPolicy.isSameOrigin(s, "https://evil.example.com/"), "different host");
        eq(false, ServerPolicy.isSameOrigin(s, "https://meet.example.com.evil.com/"), "suffix trick");
        eq(false, ServerPolicy.isSameOrigin(s, "https://evil.com/?https://meet.example.com"), "origin in the query");
        eq(false, ServerPolicy.isSameOrigin(s, "https://meet.example.com@evil.com/"), "userinfo trick");
        eq(false, ServerPolicy.isSameOrigin(s, "https://evil.com\\@meet.example.com/"), "backslash trick");
        eq(false, ServerPolicy.isSameOrigin(s, null), "null url");
        eq(false, ServerPolicy.isSameOrigin(null, "https://meet.example.com"), "null server");
        eq(false, ServerPolicy.isSameOrigin(s, "not a url"), "garbage");
        eq(true, ServerPolicy.isSameOrigin("https://meet.example.com:8443", "https://meet.example.com:8443/a"), "custom port server");

        // navigation policy
        eq(Navigation.IN_APP, ServerPolicy.classify(s, "https://meet.example.com/new"), "own page");
        eq(Navigation.IN_APP, ServerPolicy.classify(s, "about:blank"), "about:blank");
        eq(Navigation.EXTERNAL, ServerPolicy.classify(s, "https://example.org/"), "other site");
        eq(Navigation.EXTERNAL, ServerPolicy.classify(s, "http://meet.example.com/"), "downgrade goes out of the app");
        eq(Navigation.EXTERNAL, ServerPolicy.classify(s, "mailto:support@example.com?subject=Report%20abuse"), "mail");
        eq(Navigation.EXTERNAL, ServerPolicy.classify(s, "tel:+966500000000"), "phone");
        eq(Navigation.CHANGE_SERVER, ServerPolicy.classify(s, "meetline-app://change-server"), "change server");
        eq(Navigation.CHANGE_SERVER, ServerPolicy.classify(null, "meetline-app://change-server"), "change server before setup");
        for (String blocked : new String[] { "javascript:alert(1)", "intent://scan/#Intent;scheme=zxing;end", "file:///data/data/x", "content://x/y",
                "data:text/html,hi", "market://details?id=x", "sms:123", "meetline-app://other", null, "", "ftp://x" })
            eq(Navigation.BLOCK, ServerPolicy.classify(s, blocked), "blocked: " + blocked);

        // meeting pages
        eq(true, ServerPolicy.isMeetingUrl(s, "https://meet.example.com/j/abc-defg-hjk"), "meeting url");
        eq(true, ServerPolicy.isMeetingUrl(s, "https://meet.example.com/j/abc-defg-hjk?relay=1"), "meeting url with query");
        eq(false, ServerPolicy.isMeetingUrl(s, "https://meet.example.com/new"), "not a meeting");
        eq(false, ServerPolicy.isMeetingUrl(s, "https://meet.example.com/join"), "join form is not a meeting");
        eq(false, ServerPolicy.isMeetingUrl(s, "https://evil.com/j/abc-defg-hjk"), "meeting-shaped url on another origin");
        eq(false, ServerPolicy.isMeetingUrl(s, null), "null");

        System.out.println("ServerPolicy: " + passed + " checks passed");
    }
}
