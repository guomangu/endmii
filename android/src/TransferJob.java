package app.guuu.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.PersistableBundle;
import java.util.UUID;

/**
 * API 34+. JobScheduler owns the execution lease and wake lock. The user-selected
 * files, keys and streams remain in the active WebView, never in the scheduler.
 */
public final class TransferJob extends JobService {
    private static final int ID=703;
    private static final String TOKEN="generation";
    private static final String CHANNEL="activity";
    private static final String STOP="app.guuu.android.STOP_TRANSFER_JOB";
    private JobParameters running;

    static String schedule(Context context) {
        String token=UUID.randomUUID().toString();
        PersistableBundle extras=new PersistableBundle();
        extras.putString(TOKEN,token);
        try {
            JobInfo request=new JobInfo.Builder(ID,new ComponentName(context,TransferJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setUserInitiated(true)
                .setExtras(extras)
                .build();
            return context.getSystemService(JobScheduler.class).schedule(request)==JobScheduler.RESULT_SUCCESS
                ? token : null;
        } catch (RuntimeException denied) { return null; }
    }

    static void cancel(Context context) {
        context.getSystemService(JobScheduler.class).cancel(ID);
    }

    private static Background clientFor(String token) {
        Background client=Background.current();
        return client!=null && client.transfer && token!=null && token.equals(client.jobToken) ? client : null;
    }

    public static final class Stop extends BroadcastReceiver {
        @Override public void onReceive(Context context,Intent intent) {
            if (!STOP.equals(intent.getAction())) return;
            Background client=clientFor(intent.getStringExtra(TOKEN));
            if (client!=null) client.command("stop");
        }
    }

    private Notification notification(String token) {
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL,"Lecture et transferts",NotificationManager.IMPORTANCE_LOW));
        Intent stop=new Intent(this,Stop.class).setAction(STOP).putExtra(TOKEN,token);
        PendingIntent action=PendingIntent.getBroadcast(this,ID,stop,
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_CANCEL_CURRENT);
        return new Notification.Builder(this,CHANNEL)
            .setContentTitle("GUUU").setContentText("Transfert en cours")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true).setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(PendingIntent.getActivity(this,ID,new Intent(this,MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE))
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_delete,"Tout arrêter",action).build())
            .build();
    }

    @Override public boolean onStartJob(JobParameters params) {
        String token=params.getExtras().getString(TOKEN);
        Background client=clientFor(token);
        // No process resurrection of a closed vault or a replaced transfer.
        if (client==null) return false;
        try {
            setNotification(params,ID,notification(token),JOB_END_NOTIFICATION_POLICY_REMOVE);
        } catch (RuntimeException denied) {
            client.jobStopped("denied");
            return false;
        }
        running=params;
        client.job=this;
        return true;
    }

    void finish() {
        JobParameters params=running;
        running=null;
        if (params!=null) jobFinished(params,false);
    }

    @Override public boolean onStopJob(JobParameters params) {
        String token=params.getExtras().getString(TOKEN);
        Background client=clientFor(token);
        if (running==null || !running.getExtras().getString(TOKEN).equals(token)) return false;
        running=null;
        if (client==null || client.job!=this) return false;
        client.job=null;
        // The WebView handles bounded retries while the system waits for a network.
        if (params.getStopReason()==JobParameters.STOP_REASON_CONSTRAINT_CONNECTIVITY) return true;
        client.jobStopped("timeout");
        return false;
    }
}
