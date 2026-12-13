import app.meetline.android.ServerPolicy;

/** Lets build-apk.sh validate a server address with exactly the same rules the app uses. Prints the origin, exit 1 if invalid. */
public class NormalizeCli {
    public static void main(String[] a) {
        String origin = a.length == 1 ? ServerPolicy.normalize(a[0]) : null;
        if (origin == null) { System.err.println("Not a valid server address (it must be HTTPS): " + (a.length == 1 ? a[0] : "")); System.exit(1); }
        System.out.println(origin);
    }
}
