package app.klartext;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Mantiene viva la llamada con la pantalla bloqueada: servicio en primer plano con permiso de
 * micrófono y de audio, y un WakeLock para que el procesador no se duerma entre frase y frase.
 */
public class CallService extends Service {
    static final String START = "start", UPDATE = "update", PAUSE = "pause", HANG = "hang";
    private static final String CHANNEL = "call";
    private static final int ID = 1;
    static volatile boolean running;

    private PowerManager.WakeLock wake;
    private String title = "Klartext", text = "";
    private boolean paused;

    static void start(Context c, String title) {
        Intent i = new Intent(c, CallService.class).setAction(START).putExtra("title", title);
        c.startForegroundService(i);
    }
    static void update(Context c, String text, boolean paused) {
        if (!running) return;
        try { c.startService(new Intent(c, CallService.class).setAction(UPDATE).putExtra("text", text).putExtra("paused", paused)); }
        catch (IllegalStateException ignored) { /* la llamada acaba de terminar */ }
    }
    static void stop(Context c) { c.stopService(new Intent(c, CallService.class)); }

    @Override public int onStartCommand(Intent i, int flags, int startId) {
        String a = i == null || i.getAction() == null ? "" : i.getAction();
        switch (a) {
            case START:
                title = i.getStringExtra("title"); text = "Conectando…"; paused = false;
                if (!foreground()) { stopSelf(); return START_NOT_STICKY; }
                running = true;
                if (wake == null) {
                    wake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "klartext:call");
                    wake.setReferenceCounted(false);
                }
                wake.acquire(3 * 3600_000L);
                break;
            case UPDATE:
                text = i.getStringExtra("text"); paused = i.getBooleanExtra("paused", false);
                getSystemService(NotificationManager.class).notify(ID, notification());
                break;
            case PAUSE: MainActivity.action("pause"); break;
            case HANG: MainActivity.action("hang"); stopSelf(); break;
            default: stopSelf();
        }
        return START_NOT_STICKY;
    }

    private boolean foreground() {
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Llamada con el tutor", NotificationManager.IMPORTANCE_LOW);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        getSystemService(NotificationManager.class).createNotificationChannel(ch);
        try {
            if (Build.VERSION.SDK_INT >= 30) startForeground(ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE | ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(ID, notification());
            return true;
        } catch (RuntimeException e) { // sin permiso de micrófono o iniciado en segundo plano
            android.util.Log.e("Klartext", "startForeground", e);
            return false;
        }
    }

    private Notification notification() {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_call).setColor(0xFF2448C8)
            .setContentTitle(title).setContentText(text)
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setCategory(Notification.CATEGORY_CALL).setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(open)
            .addAction(button(paused ? "Seguir" : "Pausa", PAUSE, 1))
            .addAction(button("Colgar", HANG, 2))
            .build();
    }
    private Notification.Action button(String label, String action, int code) {
        PendingIntent pi = PendingIntent.getService(this, code, new Intent(this, CallService.class).setAction(action), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_call), label, pi).build();
    }

    // Al quitar la app de recientes se cuelga: nada queda escuchando sin que lo sepas.
    @Override public void onTaskRemoved(Intent i) { MainActivity.action("hang"); stopSelf(); }
    @Override public void onDestroy() {
        running = false;
        if (wake != null && wake.isHeld()) wake.release();
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent i) { return null; }
}
