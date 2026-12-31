package app.lodge.pathseeker;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;

/**
 * Служба связи с Ложей: пока она работает, Android не усыпляет приложение
 * при свёрнутом окне и выключенном экране, и связь с ноутбуком держится. В шторке — постоянное
 * уведомление «На связи с Ложей». Сама служба ничего не передаёт: соединение держат экраны приложения,
 * служба лишь не даёт системе их остановить (процессор и Wi-Fi остаются включёнными).
 */
public class LinkService extends Service {
    static final String CHANNEL_LINK = "link";
    static final String CHANNEL_ALERTS = "alerts";
    static final int NOTIFICATION_LINK = 1;
    static final int NOTIFICATION_ALERT = 2;
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_TEXT = "text";

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels(this);
        PowerManager power = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (power != null) {
            wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pathseeker:link");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire();
        }
        WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifi != null) {
            int mode = Build.VERSION.SDK_INT >= 29 ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
            wifiLock = wifi.createWifiLock(mode, "pathseeker:link");
            wifiLock.setReferenceCounted(false);
            wifiLock.acquire();
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String title = intent != null && intent.getStringExtra(EXTRA_TITLE) != null ? intent.getStringExtra(EXTRA_TITLE) : "Путеискатель";
        String text = intent != null && intent.getStringExtra(EXTRA_TEXT) != null ? intent.getStringExtra(EXTRA_TEXT) : "На связи с Ложей";
        int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE : 0;
        ServiceCompat.startForeground(this, NOTIFICATION_LINK, build(this, title, text), type);
        // Если система всё-таки остановит приложение, служба без экранов не нужна: не перезапускаем.
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    static void createChannels(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel link = new NotificationChannel(CHANNEL_LINK, "Связь с Ложей", NotificationManager.IMPORTANCE_LOW);
        link.setDescription("Постоянное уведомление, пока телефон на связи с ноутбуком Ведущего");
        link.setShowBadge(false);
        manager.createNotificationChannel(link);
        NotificationChannel alerts = new NotificationChannel(CHANNEL_ALERTS, "Твой ход", NotificationManager.IMPORTANCE_HIGH);
        alerts.setDescription("«Твой ход» и «Ты следующий», когда приложение свёрнуто");
        alerts.enableVibration(true);
        alerts.setVibrationPattern(new long[] { 0, 250, 120, 250 });
        manager.createNotificationChannel(alerts);
    }

    static PendingIntent openApp(Context context) {
        Intent open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static Notification build(Context context, String title, String text) {
        return new NotificationCompat.Builder(context, CHANNEL_LINK)
            .setSmallIcon(R.drawable.ic_stat_link)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(openApp(context))
            .build();
    }

    /** Обновить текст постоянного уведомления (служба уже работает). */
    static void update(Context context, String title, String text) {
        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_LINK, build(context, title, text));
        } catch (SecurityException ignored) {
            // нет разрешения на уведомления — служба работает и без видимого уведомления
        }
    }

    /** Заметное уведомление со звуком и вибрацией: «Твой ход!». */
    static void alert(Context context, String title, String text) {
        createChannels(context);
        Notification notification = new NotificationCompat.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_stat_link)
            .setContentTitle(title)
            .setContentText(text)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVibrate(new long[] { 0, 250, 120, 250 })
            .setContentIntent(openApp(context))
            .build();
        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ALERT, notification);
        } catch (SecurityException ignored) {
            // нет разрешения на уведомления
        }
    }

    static void clearAlert(Context context) {
        NotificationManagerCompat.from(context).cancel(NOTIFICATION_ALERT);
    }
}
