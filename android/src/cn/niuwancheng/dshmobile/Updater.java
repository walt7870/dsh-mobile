package cn.niuwancheng.dshmobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.view.Gravity;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * In-app updates: read /dsh/download/manifest.json, offer a newer versionCode, then stream the APK
 * straight into a PackageInstaller session (with a progress dialog) and let the system confirm.
 * DownloadManager is not used: it waits for a "validated" network, which many phones in mainland
 * China (no Google connectivity check) never report. The web page cannot replace the native shell
 * (icon, version), so this is how it gets updated.
 */
final class Updater {
    static final String MANIFEST_URL = "https://www.niuwancheng.cn/dsh/download/manifest.json";
    static final String APK_URL = "https://www.niuwancheng.cn/dsh/download/dsh-mobile.apk";
    static final String INSTALL_ACTION = "cn.niuwancheng.dshmobile.INSTALL_STATUS";
    private static final long AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000L;

    private final Activity activity;
    private final SharedPreferences prefs;
    private int pendingCode = 0;
    private boolean awaitingPermission = false;
    private boolean checking = false;
    private boolean downloading = false;

    Updater(Activity activity) {
        this.activity = activity;
        this.prefs = activity.getSharedPreferences("updater", Context.MODE_PRIVATE);
    }

    /** Automatic check (at most every 6 hours) or a manual one from the account page. */
    void check(final boolean manual) {
        long now = System.currentTimeMillis();
        if (checking) return;
        if (!manual && now - prefs.getLong("lastCheck", 0) < AUTO_CHECK_INTERVAL_MS) return;
        checking = true;
        new Thread(() -> {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(MANIFEST_URL + "?t=" + now).openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(8000);
                c.setUseCaches(false);
                StringBuilder body = new StringBuilder();
                try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"))) {
                    String line;
                    while ((line = r.readLine()) != null) body.append(line);
                }
                JSONObject apk = new JSONObject(body.toString()).getJSONObject("apk");
                final int code = apk.optInt("versionCode", 0);
                final String name = apk.optString("version", "");
                final long bytes = apk.optLong("bytes", 0);
                final JSONArray notes = apk.optJSONArray("notes");
                prefs.edit().putLong("lastCheck", now).apply();
                activity.runOnUiThread(() -> {
                    checking = false;
                    if (code > BuildInfo.VERSION_CODE && (manual || prefs.getInt("skipped", 0) != code)) prompt(code, name, bytes, notes);
                    else if (manual) toast("已是最新版本（" + BuildInfo.VERSION + "）");
                });
            } catch (Exception e) {
                activity.runOnUiThread(() -> {
                    checking = false;
                    if (manual) toast("检查更新失败，请检查网络");
                });
            }
        }).start();
    }

    private void prompt(final int code, String name, long bytes, JSONArray notes) {
        if (activity.isFinishing()) return;
        StringBuilder msg = new StringBuilder();
        if (notes != null) {
            for (int i = 0; i < notes.length(); i++) msg.append("· ").append(notes.optString(i)).append('\n');
        }
        msg.append("\n当前版本 ").append(BuildInfo.VERSION);
        if (bytes > 0) msg.append("，安装包 ").append(Math.max(1, bytes / 1024)).append(" KB");
        new AlertDialog.Builder(activity)
            .setTitle("发现新版本 " + name)
            .setMessage(msg.toString().trim())
            .setPositiveButton("立即更新", (d, w) -> start(code))
            .setNegativeButton("稍后", null)
            .setNeutralButton("跳过此版本", (d, w) -> prefs.edit().putInt("skipped", code).apply())
            .show();
    }

    /** Also used when the page links to the APK (e.g. the "有新版本" banner). */
    void start(int code) {
        pendingCode = code;
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            awaitingPermission = true;
            toast("请允许「DSH 随行」安装应用，返回后会自动继续更新");
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName())));
            return;
        }
        download();
    }

    void onResume() {
        if (!awaitingPermission) return;
        awaitingPermission = false;
        if (Build.VERSION.SDK_INT < 26 || activity.getPackageManager().canRequestPackageInstalls()) download();
        else toast("未允许安装应用，可以稍后在账号页「检查更新」重试");
    }

    private void download() {
        if (downloading) return;
        downloading = true;
        final ProgressBar bar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        final TextView label = new TextView(activity);
        label.setText("正在连接…");
        label.setGravity(Gravity.END);
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (24 * activity.getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad / 2, pad, 0);
        box.addView(bar);
        box.addView(label);
        final AlertDialog dialog = new AlertDialog.Builder(activity).setTitle("正在下载更新").setView(box).setCancelable(false).create();
        dialog.show();
        new Thread(() -> {
            PackageInstaller.Session session = null;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(APK_URL + "?v=" + pendingCode).openConnection();
                c.setConnectTimeout(10000);
                c.setReadTimeout(20000);
                c.setUseCaches(false);
                final long total = c.getContentLengthLong();
                PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(activity.getPackageName());
                if (total > 0) params.setSize(total);
                int sessionId = installer.createSession(params);
                session = installer.openSession(sessionId);
                try (InputStream in = c.getInputStream(); OutputStream out = session.openWrite("dsh-mobile.apk", 0, total > 0 ? total : -1)) {
                    byte[] buf = new byte[16 * 1024];
                    long done = 0;
                    int lastPct = -1;
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        done += n;
                        final int pct = total > 0 ? (int) (done * 100 / total) : -1;
                        final long kb = done / 1024;
                        if (pct != lastPct) {
                            lastPct = pct;
                            activity.runOnUiThread(() -> {
                                bar.setIndeterminate(pct < 0);
                                if (pct >= 0) bar.setProgress(pct);
                                label.setText(pct >= 0 ? pct + "%" : kb + " KB");
                            });
                        }
                    }
                    session.fsync(out);
                }
                Intent status = new Intent(activity, MainActivity.class).setAction(INSTALL_ACTION);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent pi = PendingIntent.getActivity(activity, 1, status, flags);
                session.commit(pi.getIntentSender());
                session.close();
                session = null;
                activity.runOnUiThread(() -> {
                    downloading = false;
                    dialog.dismiss();
                });
            } catch (Exception e) {
                if (session != null) session.abandon();
                activity.runOnUiThread(() -> {
                    downloading = false;
                    dialog.dismiss();
                    new AlertDialog.Builder(activity)
                        .setTitle("更新下载失败")
                        .setMessage("请检查网络后重试，也可以用浏览器下载安装包。")
                        .setPositiveButton("重试", (d, w) -> download())
                        .setNeutralButton("用浏览器下载", (d, w) -> openInBrowser())
                        .setNegativeButton("取消", null)
                        .show();
                });
            }
        }).start();
    }

    /** Result of the install session, delivered to MainActivity.onNewIntent. */
    void onInstallStatus(Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = Build.VERSION.SDK_INT >= 33 ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class) : intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(confirm);
            }
        } else if (status != PackageInstaller.STATUS_SUCCESS) {
            String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            if (status == PackageInstaller.STATUS_FAILURE_ABORTED) toast("已取消更新");
            else toast("更新未完成" + (msg != null ? "：" + msg : ""));
        }
    }

    private void openInBrowser() {
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(APK_URL)));
        } catch (Exception ignored) {
            toast("无法打开下载链接");
        }
    }

    void dispose() {
        // nothing held between calls
    }

    private void toast(String text) {
        Toast.makeText(activity, text, Toast.LENGTH_LONG).show();
    }
}
