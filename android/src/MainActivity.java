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
import android.widget.FrameLayout;
import android.webkit.WebChromeClient.CustomViewCallback;
import android.widget.LinearLayout;

/** Client autonome. */
public final class MainActivity extends Activity {
    private LinearLayout root;

    private FrameLayout stage;
    private View video;
    private CustomViewCallback onHidden;
    private Runnable unregisterBack;

    void showVideo(View custom, CustomViewCallback callback) {
        if (video != null || isFinishing() || custom.getParent() != null) {
            callback.onCustomViewHidden();
            return;
        }
        video = custom;
        onHidden = callback;
        stage.addView(video, -1, -1);
        root.setVisibility(View.INVISIBLE);
        video.requestFocus();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController bars = stage.getWindowInsetsController();
            if (bars != null) bars.hide(WindowInsets.Type.systemBars());
        } else {
            stage.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    void hideVideo() {
        if (video == null) return;
        CustomViewCallback callback = onHidden;
        View old = video;
        video = null;
        onHidden = null;
        stage.removeView(old);
        root.setVisibility(View.VISIBLE);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController bars = stage.getWindowInsetsController();
            if (bars != null) bars.show(WindowInsets.Type.systemBars());
        } else stage.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        callback.onCustomViewHidden();
    }

    boolean visible;
    private boolean videoPlaying;
    void keepVideoAwake(boolean playing) {
        videoPlaying=playing;
        // The stage contains both the inline WebView and its fullscreen custom view.
        stage.setKeepScreenOn(visible && videoPlaying);
    }
    @Override protected void onStart() {
        super.onStart();
        visible=true;
        keepVideoAwake(videoPlaying);
    }
    @Override protected void onStop() {
        visible=false;
        stage.setKeepScreenOn(false);
        super.onStop();
    }

    private boolean dark;
    private Portable portable;

    void openPortable() {
        if (portable != null) return;
        root.removeAllViews();
        Button exit = new Button(this);
        exit.setText("Fermer mes coffres");
        exit.setAllCaps(false);
        exit.setOnClickListener(v -> { if (portable != null) portable.requestClose(); });
        root.addView(exit, -1, -2);
        portable = new Portable(this);
        root.addView(portable.view, new LinearLayout.LayoutParams(-1, 0, 1));
    }

    void restoreWebVisibility() {
        if (portable == null) return;
        WebView view = portable.view;
        if (view.isAttachedToWindow() && view.getWindowVisibility() != View.VISIBLE)
            view.dispatchWindowVisibilityChanged(view.getWindowVisibility());
    }

    void closePortable() {
        if (portable == null) return;
        hideVideo();
        root.removeAllViews();
        portable.close();
        portable = null;
        finish();
    }

    @Override protected void onActivityResult(int request, int code, android.content.Intent data) {
        super.onActivityResult(request,code,data);
        if (portable != null) portable.result(request,code,data);
    }

    @Override public void onRequestPermissionsResult(int code,String[] names,int[] results) {
        super.onRequestPermissionsResult(code,names,results);
        Background client=Background.current();
        if (code==605 && client!=null &&
            (results.length==0 || results[0]!=android.content.pm.PackageManager.PERMISSION_GRANTED)) {
            client.notificationsDenied();
        }
    }

    @Override public void onDestroy() {
        if (unregisterBack != null) unregisterBack.run();
        hideVideo();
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
        stage = new FrameLayout(this);
        stage.setBackgroundColor(0xff101114);
        stage.setSaveFromParentEnabled(false);
        stage.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        if (Build.VERSION.SDK_INT >= 29) {
            stage.setImportantForContentCapture(View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS);
        }
        stage.addView(root, -1, -1);
        setContentView(stage);
        if (Build.VERSION.SDK_INT >= 33) unregisterBack = BackApi33.register(this);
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
        receive(getIntent());
    }

    @Override protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        receive(intent);
    }

    private void receive(android.content.Intent intent) {
        setIntent(new android.content.Intent(android.content.Intent.ACTION_MAIN));
        if (intent == null) return;
        // Never consult extras, ClipData, selector URLs or browser referrers.
        // An external launcher may put private or untrusted values there.
        String link = android.content.Intent.ACTION_VIEW.equals(intent.getAction())
            ? intent.getDataString() : null;
        intent.setData(null);
        intent.setClipData(null);
        intent.replaceExtras((Bundle)null);
        if (link == null) return;
        if (AppLink.launchOnly(link)) {
            if (portable != null && !isFinishing()) portable.openPaste();
            return;
        }
        if (portable != null && !isFinishing()) portable.receive(link);
    }

    private void back() {
        if (video != null) hideVideo();
        else if (portable != null) portable.back();
    }

    @Override public void onBackPressed() { back(); }

    private static final class BackApi33 {
        static Runnable register(MainActivity activity) {
            android.window.OnBackInvokedDispatcher dispatcher = activity.getOnBackInvokedDispatcher();
            android.window.OnBackInvokedCallback callback = activity::back;
            dispatcher.registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback);
            return () -> dispatcher.unregisterOnBackInvokedCallback(callback);
        }
    }
}
