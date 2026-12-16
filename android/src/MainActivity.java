package app.guuu.android;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.IOException;
import java.io.OutputStream;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;

/** Client de session distante. Le bureau garde l’autorité sur le coffre. */
public final class MainActivity extends Activity {
    private final Handler timer = new Handler(Looper.getMainLooper());
    private LinearLayout root;
    private SecureClient client;
    private String bearer;
    private int generation;
    private boolean dark;
    private Portable portable;

    void openPortable() {
        if (portable != null || client != null) return;
        root.removeAllViews();
        Button exit = new Button(this);
        exit.setText("Fermer mes coffres");
        exit.setAllCaps(false);
        exit.setOnClickListener(v -> closePortable());
        root.addView(exit, -1, -2);
        portable = new Portable(this);
        root.addView(portable.view, new LinearLayout.LayoutParams(-1, 0, 1));
    }

    void closePortable() {
        if (portable == null) return;
        root.removeAllViews();
        portable.close();
        portable = null;
        if (!isFinishing() && !isDestroyed()) login("");
    }

    @Override protected void onActivityResult(int request, int code, android.content.Intent data) {
        super.onActivityResult(request,code,data);
        if (portable != null) portable.result(request,code,data);
    }

    @Override public void onDestroy() {
        if (portable != null) {
            root.removeAllViews();
            portable.close();
            portable = null;
        }
        super.onDestroy();
    }


    @Override public void onCreate(Bundle ignored) {
        super.onCreate(null);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        WebView.setWebContentsDebuggingEnabled(false);
        dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(dark ? 0xff171626 : 0xfff7f6fc);
        root.setSaveFromParentEnabled(false);
        root.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        if (Build.VERSION.SDK_INT >= 29) {
            root.setImportantForContentCapture(View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });

        }
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 30) {
            root.post(() -> {
                if (!root.isAttachedToWindow()) return;
                WindowInsetsController controller = root.getWindowInsetsController();
                if (controller == null) return;
                int appearance = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(dark ? 0 : appearance, appearance);
            });
        }
        login("");
    }

    private void login(String message) {
        root.removeAllViews();
        root.addView(new Login(this, this::connect, message).view(), -1, -1);
    }

    private void connect(String token) {
        if (client != null || token == null || !token.matches("[a-f0-9]{64}")) return;
        int ticket = ++generation;
        bearer = token;
        root.removeAllViews();
        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        TextView state = new TextView(this);
        state.setTextColor(dark ? Color.WHITE : 0xff231c47);
        state.setText("   Connexion…");
        bar.addView(state, new LinearLayout.LayoutParams(0, -2, 1));
        Button exit = new Button(this);
        exit.setText("Révoquer");
        exit.setAllCaps(false);
        exit.setOnClickListener(v -> disconnect());
        bar.addView(exit);
        root.addView(bar, -1, -2);
        try {
            client = new SecureClient(this, token,
                () -> {
                    if (ticket == generation) clear("Session indisponible ou terminée. Vérifiez le bureau Linux.");
                },
                () -> {
                    if (ticket == generation) state.setText("   GUUU · guuu.fr");
                });
            root.addView(client.view(), new LinearLayout.LayoutParams(-1, 0, 1));
            client.start();
            timer.postDelayed(() -> {
                if (ticket == generation) disconnect();
            }, 3 * 60 * 60 * 1000L);
        } catch (RuntimeException unavailable) {
            clear("Connexion impossible. Vérifiez Android System WebView et le bureau Linux.");
        }
    }

    private void clear(String message) {
        generation++;
        bearer = null;
        timer.removeCallbacksAndMessages(null);
        SecureClient old = client;
        client = null;
        root.removeAllViews();
        if (old != null) old.destroy();
        if (!isFinishing() && !isDestroyed()) login(message);
    }

    private void disconnect() {
        String token = bearer;
        if (token == null) return;
        clear("Vue fermée. Confirmation de la révocation en cours…");
        int ticket = generation;
        new Thread(() -> {
            boolean confirmed = revoke(token);
            runOnUiThread(() -> {
                if (generation == ticket && !isFinishing() && !isDestroyed()) {
                    login(confirmed ? "Session révoquée." : "Révocation non confirmée. Arrêtez l’accès distant sur le poste Linux.");
                }
            });
        }, "guuu-end").start();
    }

    private static boolean revoke(String token) {
        HttpsURLConnection http = null;
        try {
            http = (HttpsURLConnection) new URL("https://guuu.fr/api/end").openConnection();
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setConnectTimeout(5000);
            http.setReadTimeout(5000);
            http.setRequestMethod("POST");
            http.setRequestProperty("Origin", "https://guuu.fr");
            http.setRequestProperty("Authorization", "Bearer " + token);
            http.setRequestProperty("Content-Type", "application/json");
            http.setDoOutput(true);
            http.setFixedLengthStreamingMode(2);
            try (OutputStream body = http.getOutputStream()) {
                body.write(new byte[]{123, 125});
            }
            return http.getResponseCode() == 200;
        } catch (IOException | RuntimeException unavailable) {
            return false;
        } finally {
            if (http != null) http.disconnect();
        }
    }

    @Override protected void onStop() {
        disconnect();
        super.onStop();
    }

    @Override public void onBackPressed() {
        if (portable != null) closePortable();
        else if (bearer != null) disconnect();
        else super.onBackPressed();
    }
}
