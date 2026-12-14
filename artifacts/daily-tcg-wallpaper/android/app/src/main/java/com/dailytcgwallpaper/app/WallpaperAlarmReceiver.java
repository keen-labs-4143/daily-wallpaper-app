package com.dailytcgwallpaper.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lightweight BroadcastReceiver woken by AlarmManager.setAndAllowWhileIdle.
 * Applies already-cached or bundled wallpapers immediately (even while the device
 * is asleep in Doze), and delegates network fetches or retries to WorkManager.
 */
public final class WallpaperAlarmReceiver extends BroadcastReceiver {
    public static final String ACTION_PRODUCTION_ALARM =
        "com.dailytcgwallpaper.app.action.PRODUCTION_AUTO_WALLPAPER";
    public static final String ACTION_DEV_TEST_ALARM =
        "com.dailytcgwallpaper.app.action.DEV_TEST_AUTO_WALLPAPER";
    public static final String EXTRA_ALLOW_REAPPLY = "allow_reapply";

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        final String action = intent.getAction();
        final boolean isProduction = ACTION_PRODUCTION_ALARM.equals(action);
        final boolean isDevTest = ACTION_DEV_TEST_ALARM.equals(action);
        if (!isProduction && !isDevTest) return;

        final boolean allowReapply = intent.getBooleanExtra(EXTRA_ALLOW_REAPPLY, isDevTest);
        final Context appContext = context.getApplicationContext();
        final PendingResult pendingResult = goAsync();

        EXECUTOR.execute(() -> {
            try {
                AutoWallpaperRunner.RunResult result = AutoWallpaperRunner.run(
                    appContext,
                    isDevTest,
                    allowReapply,
                    false,
                    AutoWallpaperRunner.SOURCE_ALARM
                );

                if (result.needsWorkManagerFallback) {
                    AutoWallpaperScheduler.enqueueWorkManagerFallback(
                        appContext,
                        isDevTest,
                        allowReapply
                    );
                } else if (isProduction) {
                    AutoWallpaperScheduler.syncSchedule(appContext);
                }
            } finally {
                pendingResult.finish();
            }
        });
    }
}
