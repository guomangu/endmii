package app.guuu.android;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.text.InputType;
import android.text.method.PasswordTransformationMethod;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.function.Consumer;

public final class Login {
    private final ScrollView root;
    private final float density;

    public Login(Activity activity, Consumer<String> onConnect, String message) {
        density = activity.getResources().getDisplayMetrics().density;
        boolean dark = (activity.getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int background = dark ? 0xff14141e : 0xfff6f6fc;
        int surface = dark ? 0xff222232 : 0xffffffff;
        int ink = dark ? 0xfff5f4ff : 0xff212138;
        int muted = dark ? 0xffc7c5df : 0xff575970;
        int accent = dark ? 0xffbcafff : 0xff6042ce;

        root = new ScrollView(activity);
        root.setBackgroundColor(background);
        root.setFillViewport(true);
        root.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        if (Build.VERSION.SDK_INT >= 29) {
            root.setImportantForContentCapture(View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS);
            root.setForceDarkAllowed(false);
        }

        LinearLayout page = new LinearLayout(activity);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER_VERTICAL);
        page.setPadding(dp(18), dp(28), dp(18), dp(28));
        page.setFocusableInTouchMode(true);
        root.addView(page, new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER_HORIZONTAL));
        root.addOnLayoutChangeListener((v, l, t, r, b, oldL, oldT, oldR, oldB) -> {
            int side = Math.max(dp(18), (r - l - dp(480)) / 2);
            if (page.getPaddingLeft() != side) page.setPadding(side, dp(28), side, dp(28));
        });

        LinearLayout brand = new LinearLayout(activity);
        brand.setGravity(Gravity.CENTER_VERTICAL);
        page.addView(brand);
        ImageView icon = new ImageView(activity);
        icon.setImageResource(activity.getApplicationInfo().icon);
        brand.addView(icon, dp(44), dp(44));
        TextView title = text(brand, "GUUU", 24, ink, 0, true);
        title.setPadding(dp(12), 0, 0, 0);

        Button portable = new Button(activity);
        portable.setText("Mes coffres S3 · accès direct");
        portable.setAllCaps(false);
        portable.setTextColor(0xffffffff);
        portable.setBackgroundTintList(ColorStateList.valueOf(0xff6141cf));
        portable.setMinHeight(dp(56));
        portable.setOnClickListener(v -> ((MainActivity) activity).openPortable());
        append(page, portable, 14);

        TextView error = text(page, message, 15, dark ? 0xffffadc3 : 0xffa02344, 12, false);
        error.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        if (message == null || message.isEmpty()) error.setVisibility(View.GONE);
        if (error.getVisibility() == View.VISIBLE) {
            root.post(() -> {
                page.requestFocus();
                root.scrollTo(0, 0);
                error.announceForAccessibility(error.getText());
            });
        }

        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(20), dp(24), dp(20), dp(24));
        GradientDrawable panel = new GradientDrawable();
        panel.setColor(surface);
        panel.setCornerRadius(dp(22));
        card.setBackground(panel);
        card.setElevation(dp(2));
        append(page, card, 22);
        text(card, "ACCÈS DISTANT", 12, accent, 0, true).setLetterSpacing(0.1f);
        text(card, "Ouvrir mon coffre", 26, ink, 6, true).setAccessibilityHeading(true);
        text(card, "Déverrouillez GUUU sur le poste Linux et choisissez « Activer l’accès distant ». Gardez le bureau ouvert.", 15, muted, 10, false);

        TextView label = text(card, "Lien privé du bureau Linux", 15, ink, 22, true);
        EditText link = new EditText(activity);
        link.setId(View.generateViewId());
        label.setLabelFor(link.getId());
        link.setSingleLine(true);
        link.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD
                | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        link.setTransformationMethod(PasswordTransformationMethod.getInstance());
        link.setImeOptions(EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
                | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        link.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        link.setSaveEnabled(false);
        link.setSaveFromParentEnabled(false);
        link.setHint("Collez votre lien privé");
        link.setHintTextColor(muted);
        link.setTextColor(ink);
        link.setTextSize(16);
        link.setMinHeight(dp(52));
        link.setBackgroundTintList(ColorStateList.valueOf(accent));
        append(card, link, 4);
        text(card, "Seuls les liens HTTPS de guuu.fr sont acceptés. Gardez ce lien secret.", 13, muted, 4, false);

        CheckBox consent = new CheckBox(activity);
        consent.setSaveEnabled(false);
        consent.setButtonTintList(ColorStateList.valueOf(accent));
        consent.setTextColor(ink);
        consent.setTextSize(15);
        consent.setMinHeight(dp(48));
        consent.setPadding(dp(8), dp(6), 0, dp(6));
        consent.setText("J’autorise l’accès complet à mon coffre via guuu.fr sur cet appareil de confiance. Le service peut voir mes fichiers en clair.");
        append(card, consent, 14);

        Button connect = new Button(activity);
        connect.setAllCaps(false);
        connect.setText("Se connecter à guuu.fr");
        connect.setTextColor(0xffffffff);
        connect.setBackgroundTintList(ColorStateList.valueOf(0xff6141cf));
        connect.setMinHeight(dp(56));
        append(card, connect, 16);
        text(page, "En mode bureau uniquement. Les fenêtres d’import et d’export s’ouvrent sur le poste Linux. Verrouillez ce poste pour couper l’accès.", 14, muted, 18, false);

        connect.setOnClickListener(v -> {
            String input = link.getText().toString();
            link.getText().clear();
            String token = Policy.token(input);
            if (token == null || !consent.isChecked()) {
                error.setVisibility(View.VISIBLE);
                error.setText(token == null
                        ? "Lien invalide. Copiez le lien complet depuis GUUU, sans espace."
                        : "Confirmez votre accord puis collez à nouveau le lien privé.");
                page.requestFocus();
                android.view.inputmethod.InputMethodManager keyboard =
                        activity.getSystemService(android.view.inputmethod.InputMethodManager.class);
                if (keyboard != null) keyboard.hideSoftInputFromWindow(link.getWindowToken(), 0);
                root.post(() -> root.scrollTo(0, 0));
                return;
            }
            consent.setChecked(false);
            error.setVisibility(View.GONE);
            onConnect.accept(token);
        });
        link.setOnEditorActionListener((v, action, event) ->
                action == EditorInfo.IME_ACTION_DONE && connect.performClick());
    }

    private int dp(int value) {
        return Math.round(value * density);
    }

    private void append(LinearLayout parent, View child, int margin) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(margin);
        parent.addView(child, params);
    }

    private TextView text(LinearLayout parent, String value, int size, int color, int margin, boolean bold) {
        TextView label = new TextView(parent.getContext());
        label.setText(value);
        label.setTextSize(size);
        label.setTextColor(color);
        label.setLineSpacing(0, 1.08f);
        if (bold) label.setTypeface(Typeface.DEFAULT_BOLD);
        append(parent, label, margin);
        return label;
    }

    public View view() {
        return root;
    }
}
