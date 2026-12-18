package app.guuu.media3lab;

import android.app.Activity;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public final class LabActivity extends Activity {
    private TextView status;
    private LinearLayout panel;
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            status.setText(LabService.status());
            status.postDelayed(this, 1000);
        }
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        int gap = Math.round(20 * getResources().getDisplayMetrics().density);
        panel.setPadding(gap, gap * 3, gap, gap * 3);
        scroll.addView(panel);
        TextView title = new TextView(this);
        title.setText("GUUU · Essai Media3");
        title.setTextSize(26);
        title.setAccessibilityHeading(true);
        panel.addView(title);
        TextView notice = new TextView(this);
        notice.setText("Son de synthèse hors ligne · 7 minutes\n"
                + "Réglez le volume avant de lire. Une pause de 60 secondes termine la session. "
                + "Le verrouillage et le refus sont simulés. Lire ouvre ensuite un nouvel essai.");
        panel.addView(notice);
        status = new TextView(this);
        status.setTextSize(19);
        status.setPadding(0, gap, 0, gap);
        panel.addView(status);
        button("Lire", v -> LabService.play(this));
        button("Pause", v -> LabService.pauseAudio());
        button("Arrêter", v -> LabService.cancel("Arrêté"));
        button("Verrouiller le compte", v -> LabService.cancel("Compte verrouillé"));
        button("Simuler un refus", v -> LabService.cancel("Accès refusé"));
        setContentView(scroll);
    }

    private void button(String label, View.OnClickListener action) {
        Button button = new Button(this);
        button.setText(label);
        button.setOnClickListener(v -> {
            action.onClick(v);
            status.setText(LabService.status());
        });
        panel.addView(button);
    }

    @Override protected void onStart() {
        super.onStart();
        tick.run();
    }

    @Override protected void onStop() {
        status.removeCallbacks(tick);
        super.onStop();
    }
}
