package cn.niuwancheng.dshmobile;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.util.Locale;

/**
 * DSH 随行 for Android: the web app of the chosen server (see Server) in a full-screen WebView.
 * Pages of the app and Feishu sign-in stay inside; every other link opens in the browser.
 */
public class MainActivity extends Activity {
    private boolean clearHistory = false;
    private WebView web;
    private Updater updater;
    private boolean showingError = false;
    private static final int REQUEST_MIC = 41;
    /** The page's microphone request waiting for the system permission dialog. */
    private PermissionRequest pendingMic;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private String pendingSpeech;

    /** What the page may ask of the shell: its version, update check, and reading text aloud. */
    final class AppBridge {
        @JavascriptInterface
        public String version() {
            return BuildInfo.VERSION;
        }

        @JavascriptInterface
        public int versionCode() {
            return BuildInfo.VERSION_CODE;
        }

        @JavascriptInterface
        public void checkUpdate() {
            runOnUiThread(() -> updater.check(true));
        }

        /** Ask for another server address (native dialog; the page cannot set it). */
        @JavascriptInterface
        public void changeServer() {
            runOnUiThread(() -> Server.choose(MainActivity.this));
        }

        /** Whether a text-to-speech engine is installed (the page hides read-aloud otherwise). */
        @JavascriptInterface
        public boolean canSpeak() {
            Intent intent = new Intent(TextToSpeech.Engine.INTENT_ACTION_TTS_SERVICE);
            return !getPackageManager().queryIntentServices(intent, 0).isEmpty();
        }

        @JavascriptInterface
        public void speak(String text) {
            runOnUiThread(() -> speakNow(text));
        }

        @JavascriptInterface
        public void stopSpeaking() {
            runOnUiThread(() -> {
                pendingSpeech = null;
                if (tts != null) tts.stop();
            });
        }
    }

    private void speakNow(String text) {
        if (text == null || text.isEmpty()) return;
        if (tts == null) {
            pendingSpeech = text;
            tts = new TextToSpeech(this, status -> {
                ttsReady = status == TextToSpeech.SUCCESS;
                if (!ttsReady) {
                    notifyPage("window.__dshmSpeech&&__dshmSpeech('error')");
                    return;
                }
                int lang = tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
                if (lang == TextToSpeech.LANG_MISSING_DATA || lang == TextToSpeech.LANG_NOT_SUPPORTED) tts.setLanguage(Locale.getDefault());
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) { notifyPage("window.__dshmSpeech&&__dshmSpeech('start')"); }
                    @Override public void onDone(String id) { notifyPage("window.__dshmSpeech&&__dshmSpeech('done')"); }
                    @Override public void onError(String id) { notifyPage("window.__dshmSpeech&&__dshmSpeech('error')"); }
                    @Override public void onStop(String id, boolean interrupted) { notifyPage("window.__dshmSpeech&&__dshmSpeech('done')"); }
                });
                String waiting = pendingSpeech;
                pendingSpeech = null;
                if (waiting != null) tts.speak(waiting, TextToSpeech.QUEUE_FLUSH, null, "dshm");
            });
            return;
        }
        if (!ttsReady) {
            pendingSpeech = text;
            return;
        }
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "dshm");
    }

    private void notifyPage(String script) {
        runOnUiThread(() -> {
            if (web != null) web.evaluateJavascript(script, null);
        });
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSupportMultipleWindows(false);
        s.setUserAgentString(s.getUserAgentString() + " DSHMobileApp/" + BuildInfo.VERSION);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);

        web.setWebChromeClient(new WebChromeClient() {
            // Voice input: the page asks for the microphone; only our own pages get it.
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                boolean mic = false;
                for (String r : request.getResources()) if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) mic = true;
                Uri origin = request.getOrigin();
                if (!mic || !"https".equals(origin.getScheme()) || !Server.sameOrigin(Uri.parse(Server.home(MainActivity.this)), origin)) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[] {PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    return;
                }
                if (pendingMic != null) pendingMic.deny();
                pendingMic = request;
                requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, REQUEST_MIC);
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (showingError && "dshm".equals(uri.getScheme())) { // buttons of the offline page
                    if ("server".equals(uri.getHost())) Server.choose(MainActivity.this);
                    else openHome();
                    return true;
                }
                if (inApp(uri)) return false;
                openExternal(uri);
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (url != null && url.startsWith("http")) showingError = false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!clearHistory || showingError) return;
                clearHistory = false;
                view.clearHistory(); // back must not lead to the previous server
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame()) return;
                showingError = true;
                view.loadDataWithBaseURL(null, OFFLINE_PAGE, "text/html", "utf-8", null);
            }
        });
        updater = new Updater(this);
        web.addJavascriptInterface(new AppBridge(), "DSHApp");
        // The app's own APK is installed through the updater; other downloads go to the browser.
        web.setDownloadListener((url, userAgent, contentDisposition, mimetype, length) -> {
            if (url.equals(Updater.APK_URL) || url.equals(Server.home(this) + "download/dsh-mobile.apk")) updater.start(0);
            else openExternal(Uri.parse(url));
        });

        Uri data = getIntent() != null ? getIntent().getData() : null;
        if (state != null) web.restoreState(state);
        else web.loadUrl(data != null && inApp(data) ? data.toString() : Server.home(this));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (Updater.INSTALL_ACTION.equals(intent.getAction())) {
            updater.onInstallStatus(intent);
            return;
        }
        Uri data = intent.getData();
        if (data != null && inApp(data)) web.loadUrl(data.toString());
    }

    void openHome() {
        clearHistory = true;
        web.loadUrl(Server.home(this));
    }

    boolean inApp(Uri uri) {
        if (Server.owns(this, uri)) return true;
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if (!"https".equals(scheme) || host == null) return false;
        // Feishu sign-in pages.
        return host.equals("feishu.cn") || host.endsWith(".feishu.cn") || host.endsWith(".larksuite.com") || host.endsWith(".feishucdn.com");
    }

    void openExternal(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException ignored) {
            // nothing can open it
        }
    }

    @Override
    public void onBackPressed() {
        if (showingError) {
            openHome();
        } else if (web.canGoBack()) {
            web.goBack();
        } else {
            moveTaskToBack(true);
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code != REQUEST_MIC || pendingMic == null) return;
        PermissionRequest request = pendingMic;
        pendingMic = null;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) request.grant(new String[] {PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        else request.deny();
    }

    @Override
    protected void onResume() {
        super.onResume();
        updater.onResume();
        if (Server.official(this)) updater.check(false); // with another server, only when asked from the account page
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        if (updater != null) updater.dispose();
        if (tts != null) tts.shutdown();
        if (web != null) {
            ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }

    static final String OFFLINE_PAGE =
        "<!doctype html><html lang='zh-CN'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
        + "<style>body{font-family:-apple-system,'PingFang SC',sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color:#1b1c1a;background:#f6f6f3;text-align:center}"
        + "@media(prefers-color-scheme:dark){body{background:#121412;color:#e9ebe6}}"
        + "a{display:inline-block;margin-top:16px;padding:12px 24px;border-radius:8px;background:#155e54;color:#fff;text-decoration:none}a.s{background:none;color:inherit}</style></head>"
        + "<body><div><h2>无法连接</h2><p>请检查网络后重试。</p><a href='dshm://retry'>重试</a><br><a class='s' href='dshm://server'>更换服务器</a></div></body></html>";
}
