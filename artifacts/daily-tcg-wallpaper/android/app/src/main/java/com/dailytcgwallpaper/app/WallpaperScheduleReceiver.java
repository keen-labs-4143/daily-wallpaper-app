package com.dailytcgwallpaper.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Re-synchronizes the unique WorkManager automatic wallpaper schedule after device
 * reboot, local time zone change, or manual device clock change.
 */
public final class WallpaperScheduleReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) ||
            Intent.ACTION_TIMEZONE_CHANGED.equals(action) ||
            Intent.ACTION_TIME_CHANGED.equals(action)) {
            AutoWallpaperScheduler.syncSchedule(context.getApplicationContext());
        }
    }
}
