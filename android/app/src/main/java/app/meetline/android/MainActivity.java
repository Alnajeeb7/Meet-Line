package app.meetline.android;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;

/**
 * A thin native shell around the Meetline web app. All meeting logic runs on the server and in the page; this class
 * only provides what a browser tab would: camera and microphone permission, the back button, and a safe place to
 * enter the server address. There are no JavaScript bridges, so the page cannot call into this app.
 */
public class MainActivity extends Activity {
    private static final int REQ_MEDIA = 42;
    private static final int BG = Color.parseColor("#0b0c0e");
    private static final int SURFACE = Color.parseColor("#141619");
    private static final int TEXT = Color.parseColor("#eceef0");
    private static final int MUTED = Color.parseColor("#9aa1ab");
    private static final int ACCENT = Color.parseColor("#8fb4ff");
    private static final int ON_ACCENT = Color.parseColor("#0b1220");
    private static final int DANGER = Color.parseColor("#e5645f");

    private SharedPreferences prefs;
    private String server;            // normalized origin, or null before setup
    private FrameLayout root;
    private WebView web;
    private ProgressBar progress;
    private View setupPanel, errorPanel;
    private TextView errorText, setupError;
    private EditText serverInput;
    private Button setupCancel;
    private String currentUrl = "";
    private String pendingStartUrl;
    private PermissionRequest pendingRequest;

    // ------------------------------------------------------------------------------------------ lifecycle
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("meetline", MODE_PRIVATE);
        server = ServerPolicy.normalize(prefs.getString("server", getString(R.string.default_server)));

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        buildWebView();
        buildSetupPanel();
        buildErrorPanel();
        setContentView(root);

        if (server == null) showSetup(false);
        else { pendingStartUrl = urlFromIntent(getIntent()); startWeb(); }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String url = urlFromIntent(intent);
        if (server != null && url != null) { show(web); web.loadUrl(url); }
    }

    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }

    @Override protected void onDestroy() {
        if (pendingRequest != null) { pendingRequest.deny(); pendingRequest = null; }
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }

    /** Only links that point at our own server (an invite link tapped in another app) are opened in-app. */
    private String urlFromIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction()) || intent.getData() == null) return null;
        String url = intent.getData().toString();
        return server != null && ServerPolicy.isSameOrigin(server, url) ? url : null;
    }

    // ------------------------------------------------------------------------------------------ web view
    private void buildWebView() {
        web = new WebView(this);
        web.setBackgroundColor(BG);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);                          // localStorage for settings, sessionStorage for the encryption key
        s.setMediaPlaybackRequiresUserGesture(false);          // remote audio must start without a tap
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setGeolocationEnabled(false);
        s.setUserAgentString(s.getUserAgentString() + " MeetlineAndroid/" + BuildInfo.VERSION);
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);

        web.setWebViewClient(new WebViewClient() {
            @SuppressWarnings("deprecation")
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                switch (ServerPolicy.classify(server, url)) {
                    case IN_APP: return false;
                    case CHANGE_SERVER: showSetup(true); return true;
                    case EXTERNAL: openExternally(url); return true;
                    default: return true; // blocked
                }
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
                progress.setVisibility(View.VISIBLE); noteUrl(url);
            }
            @Override public void onPageFinished(WebView view, String url) {
                progress.setVisibility(View.GONE); noteUrl(url);
            }
            @Override public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) { noteUrl(url); } // client-side route changes
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showError(getString(R.string.error_unreachable));
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, android.webkit.WebResourceResponse response) {
                if (request.isForMainFrame() && response.getStatusCode() >= 500) showError(getString(R.string.error_server));
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel(); // never proceed past a certificate problem
                showError(getString(R.string.error_certificate));
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int newProgress) { progress.setProgress(newProgress); }
            @Override public void onPermissionRequest(PermissionRequest request) { handleMediaRequest(request); }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingRequest == request) pendingRequest = null;
            }
        });

        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setVisibility(View.GONE);
        root.addView(progress, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
    }

    private void startWeb() {
        show(web);
        String url = pendingStartUrl != null ? pendingStartUrl : server + "/";
        pendingStartUrl = null;
        web.loadUrl(url);
    }

    /** Screen stays awake during a meeting. The page navigates client-side, so this runs on history updates too. */
    private void noteUrl(String url) {
        currentUrl = url == null ? "" : url;
        if (ServerPolicy.isMeetingUrl(server, currentUrl)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void openExternally(String url) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
        catch (ActivityNotFoundException ignored) { Toast.makeText(this, R.string.no_app_for_link, Toast.LENGTH_SHORT).show(); }
    }

    // ------------------------------------------------------------------------------------------ camera and microphone
    /**
     * Grants the page camera and microphone only when (1) the page is our own server and (2) Android's own runtime
     * permission is granted. Anything else the page asks for is refused. Camera and microphone are decided separately,
     * so someone who allows only the microphone can still join the call.
     */
    private void handleMediaRequest(PermissionRequest request) {
        if (server == null || !ServerPolicy.isSameOrigin(server, String.valueOf(request.getOrigin()))) { request.deny(); return; }
        if (pendingRequest != null) pendingRequest.deny();
        List<String> missing = new ArrayList<String>();
        boolean wantsAnything = false;
        for (String r : request.getResources()) {
            String perm = androidPermissionFor(r);
            if (perm == null) continue;
            wantsAnything = true;
            if (checkSelfPermission(perm) != PackageManager.PERMISSION_GRANTED && !missing.contains(perm)) missing.add(perm);
        }
        if (!wantsAnything) { request.deny(); return; }
        if (missing.isEmpty()) { request.grant(grantable(request)); return; }
        pendingRequest = request;
        requestPermissions(missing.toArray(new String[0]), REQ_MEDIA);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != REQ_MEDIA || pendingRequest == null) return;
        PermissionRequest request = pendingRequest;
        pendingRequest = null;
        String[] ok = grantable(request);
        if (ok.length > 0) request.grant(ok); else request.deny();

        boolean blockedForever = false;
        for (int i = 0; i < permissions.length; i++)
            if (results[i] != PackageManager.PERMISSION_GRANTED && !shouldShowRequestPermissionRationale(permissions[i])) blockedForever = true;
        if (blockedForever && ok.length < request.getResources().length) offerAppSettings();
    }

    private static String androidPermissionFor(String resource) {
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) return Manifest.permission.CAMERA;
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) return Manifest.permission.RECORD_AUDIO;
        return null; // protected media ids, MIDI and anything else are never granted
    }

    private String[] grantable(PermissionRequest request) {
        List<String> out = new ArrayList<String>();
        for (String r : request.getResources()) {
            String perm = androidPermissionFor(r);
            if (perm != null && checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED) out.add(r);
        }
        return out.toArray(new String[0]);
    }

    private void offerAppSettings() {
        new AlertDialog.Builder(this)
            .setTitle(R.string.permission_title)
            .setMessage(R.string.permission_blocked)
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(R.string.open_settings, new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int which) {
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
                }
            }).show();
    }

    // ------------------------------------------------------------------------------------------ back button
    @Override public void onBackPressed() {
        if (setupPanel.getVisibility() == View.VISIBLE) { if (server != null) show(web); else finish(); return; }
        if (errorPanel.getVisibility() == View.VISIBLE) { finish(); return; }
        if (!web.canGoBack()) { super.onBackPressed(); return; }
        if (ServerPolicy.isMeetingUrl(server, currentUrl)) {
            // One slip of the thumb should not drop you out of a call.
            new AlertDialog.Builder(this)
                .setTitle(R.string.leave_title)
                .setMessage(R.string.leave_message)
                .setNegativeButton(R.string.stay, null)
                .setPositiveButton(R.string.leave, new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface d, int which) { web.goBack(); }
                }).show();
        } else web.goBack();
    }

    // ------------------------------------------------------------------------------------------ native screens
    private void show(View which) {
        web.setVisibility(which == web ? View.VISIBLE : View.GONE);
        setupPanel.setVisibility(which == setupPanel ? View.VISIBLE : View.GONE);
        errorPanel.setVisibility(which == errorPanel ? View.VISIBLE : View.GONE);
        if (which != web) progress.setVisibility(View.GONE);
    }

    private void showError(String message) { errorText.setText(message); show(errorPanel); }

    private void showSetup(boolean canCancel) {
        serverInput.setText(server == null ? "" : server);
        setupError.setText("");
        setupCancel.setVisibility(canCancel && server != null ? View.VISIBLE : View.GONE);
        show(setupPanel);
    }

    private void connect() {
        String origin = ServerPolicy.normalize(serverInput.getText().toString());
        if (origin == null) { setupError.setText(R.string.setup_invalid); return; }
        boolean changed = !origin.equals(server);
        if (changed) { // never carry one server's cookies and stored data over to another
            CookieManager.getInstance().removeAllCookies(null);
            WebStorage.getInstance().deleteAllData();
            web.clearCache(true);
            web.clearHistory();
        }
        server = origin;
        prefs.edit().putString("server", origin).apply();
        pendingStartUrl = null;
        startWeb();
    }

    private void buildSetupPanel() {
        LinearLayout col = column();
        col.addView(title(getString(R.string.setup_title)));
        col.addView(body(getString(R.string.setup_body), MUTED));
        serverInput = new EditText(this);
        serverInput.setHint(R.string.setup_hint);
        serverInput.setHintTextColor(MUTED);
        serverInput.setTextColor(TEXT);
        serverInput.setSingleLine(true);
        serverInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        serverInput.setImeOptions(EditorInfo.IME_ACTION_GO);
        serverInput.setPadding(dp(12), dp(12), dp(12), dp(12));
        serverInput.setBackground(rounded(BG, MUTED));
        serverInput.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override public boolean onEditorAction(TextView v, int actionId, KeyEvent event) { connect(); return true; }
        });
        col.addView(serverInput, lp(dp(16)));
        setupError = body("", DANGER);
        col.addView(setupError);
        Button go = button(getString(R.string.connect), true);
        go.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { connect(); } });
        col.addView(go, lp(dp(8)));
        setupCancel = button(getString(android.R.string.cancel), false);
        setupCancel.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { show(web); } });
        col.addView(setupCancel, lp(dp(8)));
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(col);
        scroll.setBackgroundColor(BG);
        setupPanel = scroll;
        root.addView(setupPanel, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setupPanel.setVisibility(View.GONE);
    }

    private void buildErrorPanel() {
        LinearLayout col = column();
        col.addView(title(getString(R.string.error_title)));
        errorText = body("", MUTED);
        col.addView(errorText);
        Button retry = button(getString(R.string.try_again), true);
        retry.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                show(web);
                String url = web.getUrl();
                // After a failed first load there may be nothing meaningful to reload, so start from the server's home page.
                if (url == null || url.length() == 0 || !ServerPolicy.isSameOrigin(server, url)) web.loadUrl(server + "/"); else web.reload();
            }
        });
        col.addView(retry, lp(dp(16)));
        Button change = button(getString(R.string.change_server), false);
        change.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { showSetup(true); } });
        col.addView(change, lp(dp(8)));
        col.setBackgroundColor(BG);
        errorPanel = col;
        root.addView(errorPanel, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        errorPanel.setVisibility(View.GONE);
    }

    // ------------------------------------------------------------------------------------------ tiny view helpers
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private LinearLayout column() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setGravity(Gravity.CENTER_VERTICAL);
        c.setPadding(dp(24), dp(24), dp(24), dp(24));
        return c;
    }
    private LinearLayout.LayoutParams lp(int topMargin) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        p.topMargin = topMargin;
        return p;
    }
    private TextView title(String text) {
        TextView t = new TextView(this);
        t.setText(text); t.setTextColor(TEXT); t.setTextSize(24); t.setTypeface(null, android.graphics.Typeface.BOLD);
        return t;
    }
    private TextView body(String text, int color) {
        TextView t = new TextView(this);
        t.setText(text); t.setTextColor(color); t.setTextSize(16); t.setPadding(0, dp(8), 0, 0);
        return t;
    }
    private Button button(String text, boolean primary) {
        Button b = new Button(this);
        b.setText(text); b.setAllCaps(false); b.setMinHeight(dp(48)); b.setTextSize(16);
        b.setTextColor(primary ? ON_ACCENT : TEXT);
        b.setBackground(primary ? rounded(ACCENT, ACCENT) : rounded(SURFACE, MUTED));
        return b;
    }
    private GradientDrawable rounded(int fill, int stroke) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill); d.setCornerRadius(dp(10)); d.setStroke(dp(1), stroke);
        return d;
    }
}
