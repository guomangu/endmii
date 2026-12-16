package app.guuu.android;

import android.app.Activity;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.LinearLayout;

/** Client autonome. */
public final class MainActivity extends Activity {
    private LinearLayout root;

    private boolean dark;
    private Portable portable;

    void openPortable() {
        if (portable != null) return;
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
        finish();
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
        openPortable();
    }

    @Override public void onBackPressed() { closePortable(); }
}
