package cn.niuwancheng.dshmobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.net.Uri;
import android.text.InputType;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

/**
 * Which server the app opens: the official one, or the user's own (docs/self-hosting.md). Plain
 * HTTP is accepted only for addresses on the local network, where there may be no certificate.
 */
final class Server {
    static final String OFFICIAL = "https://www.niuwancheng.cn/dsh/";

    private Server() {}

    static String home(Context context) {
        return context.getSharedPreferences("server", Context.MODE_PRIVATE).getString("home", OFFICIAL);
    }

    static boolean official(Context context) {
        return OFFICIAL.equals(home(context));
    }

    private static void save(Context context, String home) {
        context.getSharedPreferences("server", Context.MODE_PRIVATE).edit().putString("home", home).apply();
    }

    /** Same scheme, host and port as the server, under its /dsh/ path. */
    static boolean owns(Context context, Uri uri) {
        Uri home = Uri.parse(home(context));
        String path = uri.getPath();
        return sameOrigin(home, uri) && path != null && (path.equals("/dsh") || path.startsWith("/dsh/"));
    }

    static boolean sameOrigin(Uri a, Uri b) {
        return a.getScheme() != null && a.getScheme().equals(b.getScheme()) && a.getHost() != null && a.getHost().equals(b.getHost()) && port(a) == port(b);
    }

    private static int port(Uri u) {
        return u.getPort() != -1 ? u.getPort() : "http".equals(u.getScheme()) ? 80 : 443;
    }

    /** What the user typed as a server address ending in /dsh/, or null when it is not one. */
    static String normalize(String typed) {
        String t = typed.trim();
        if (t.isEmpty() || t.contains(" ")) return null;
        if (!t.contains("://")) t = (local(hostOf(t)) ? "http://" : "https://") + t;
        Uri u = Uri.parse(t);
        String host = u.getHost();
        boolean http = "http".equals(u.getScheme());
        if (host == null || host.isEmpty() || u.getUserInfo() != null || !(http || "https".equals(u.getScheme()))) return null;
        if (http && !local(host)) return null;
        return u.getScheme() + "://" + host.toLowerCase(java.util.Locale.ROOT) + (u.getPort() != -1 ? ":" + u.getPort() : "") + "/dsh/";
    }

    private static String hostOf(String t) {
        Uri u = Uri.parse("http://" + t);
        return u.getHost() == null ? "" : u.getHost();
    }

    /** Private and loopback IPv4 addresses, and .local names. */
    static boolean local(String host) {
        if (host.equals("localhost") || host.endsWith(".local")) return true;
        if (!host.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return false;
        String[] p = host.split("\\.");
        int a = Integer.parseInt(p[0]), b = Integer.parseInt(p[1]);
        return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31);
    }

    /** Ask for an address, check that a DSH 随行 server answers there, then open it. */
    static void choose(final MainActivity activity) {
        final EditText input = new EditText(activity);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setSingleLine(true);
        input.setHint("例如 dsh.example.com 或 192.168.1.10:18930");
        if (!official(activity)) input.setText(home(activity));
        FrameLayout box = new FrameLayout(activity);
        int pad = (int) (24 * activity.getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad / 3, pad, 0);
        box.addView(input);
        AlertDialog.Builder builder = new AlertDialog.Builder(activity)
            .setTitle("使用自己的服务器")
            .setMessage("填写自己部署的 DSH 随行地址。只连接你信任的服务器。")
            .setView(box)
            .setPositiveButton("连接", null)
            .setNegativeButton("取消", null);
        if (!official(activity)) builder.setNeutralButton("恢复官方服务器", (d, w) -> use(activity, OFFICIAL));
        final AlertDialog dialog = builder.create();
        dialog.show();
        // kept open until the address is right
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            final String home = normalize(input.getText().toString());
            if (home == null) {
                input.setError("地址不正确。外网地址必须用 https，局域网可以用 http");
                return;
            }
            v.setEnabled(false);
            new Thread(() -> {
                final String problem = check(home);
                activity.runOnUiThread(() -> {
                    if (activity.isFinishing()) return;
                    v.setEnabled(true);
                    if (problem != null) {
                        input.setError(problem);
                        return;
                    }
                    dialog.dismiss();
                    use(activity, home);
                });
            }).start();
        });
    }

    private static void use(MainActivity activity, String home) {
        save(activity, home);
        Toast.makeText(activity, OFFICIAL.equals(home) ? "已恢复官方服务器" : "已切换服务器", Toast.LENGTH_SHORT).show();
        activity.openHome();
    }

    private static String check(String home) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(home + "api/config").openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            c.setInstanceFollowRedirects(false);
            if (c.getResponseCode() != 200) return "这个地址不是 DSH 随行服务器";
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) > 0 && body.size() < 65536) body.write(buf, 0, n);
            }
            JSONObject json = new JSONObject(body.toString("UTF-8"));
            return json.has("register") && json.has("version") ? null : "这个地址不是 DSH 随行服务器";
        } catch (org.json.JSONException e) {
            return "这个地址不是 DSH 随行服务器";
        } catch (Exception e) {
            return "连不上这个地址，请检查网络和地址";
        }
    }
}
