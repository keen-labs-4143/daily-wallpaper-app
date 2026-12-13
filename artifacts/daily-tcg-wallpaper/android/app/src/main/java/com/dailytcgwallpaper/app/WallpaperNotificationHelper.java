package com.dailytcgwallpaper.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

/**
 * Native Android notification helper for confirmed automatic wallpaper updates.
 * Never notifies when automatic updates or notifications are disabled, when
 * permission is denied, when the update failed, or for duplicate wallpaper/day pairs.
 */
public final class WallpaperNotificationHelper {
    private static final String CHANNEL_ID = "daily_wallpaper_auto_updates";
    private static final String CHANNEL_NAME = "Automatic Wallpaper Updates";
    private static final String CHANNEL_DESCRIPTION = "Alerts when your wallpaper updates automatically.";
    private static final int AUTO_UPDATE_NOTIFICATION_ID = 4101;

    private WallpaperNotificationHelper() {}

    public static boolean notifyWallpaperUpdated(
        Context context,
        AutoWallpaperPreferences prefs,
        NativeWallpaperFeed.Record wallpaper,
        WallpaperService.Target target,
        String dateKey,
        boolean allowDuplicateForDevTest
    ) {
        if (wallpaper == null || target == null) return false;
        if (!prefs.isEnabled() || !prefs.isNotificationsEnabled()) return false;

        if (!allowDuplicateForDevTest &&
            prefs.getLastNotifiedWallpaperId() == wallpaper.id &&
            dateKey != null &&
            dateKey.equals(prefs.getLastNotifiedDateKey())) {
            return false;
        }

        if (!hasPermission(context)) return false;

        ensureChannel(context);

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            AUTO_UPDATE_NOTIFICATION_ID,
            launchIntent,
            pendingFlags
        );

        String targetLabel;
        if (target == WallpaperService.Target.HOME) {
            targetLabel = "Home Screen";
        } else if (target == WallpaperService.Target.LOCK) {
            targetLabel = "Lock Screen";
        } else {
            targetLabel = "Home & Lock Screens";
        }

        String body = "Applied to " + targetLabel + ".";
        if (wallpaper.description != null && !wallpaper.description.isEmpty()) {
            body = "Applied to " + targetLabel + " · " + wallpaper.description;
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(context.getApplicationInfo().icon)
            .setContentTitle(wallpaper.title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);

        try {
            NotificationManagerCompat.from(context).notify(AUTO_UPDATE_NOTIFICATION_ID, builder.build());
            prefs.recordNotificationSent(wallpaper.id, dateKey);
            return true;
        } catch (SecurityException ignored) {
            return false;
        }
    }

    private static boolean hasPermission(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            int status = ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS);
            if (status != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription(CHANNEL_DESCRIPTION);
        manager.createNotificationChannel(channel);
    }
}
