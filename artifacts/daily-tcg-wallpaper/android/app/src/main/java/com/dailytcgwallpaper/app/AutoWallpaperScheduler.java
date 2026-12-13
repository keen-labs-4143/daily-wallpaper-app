package com.dailytcgwallpaper.app;

import android.content.Context;
import androidx.work.BackoffPolicy;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import java.util.List;
import java.util.TimeZone;
import java.util.concurrent.TimeUnit;

/**
 * Manages unique Android WorkManager scheduling for production automatic wallpaper
 * updates and isolated one-time developer test runs.
 *
 * Uses ExistingWorkPolicy.REPLACE on a single unique work name so duplicate production
 * jobs are never created and developer test jobs cannot disturb production schedules.
 */
public final class AutoWallpaperScheduler {
    public static final String PRODUCTION_WORK_NAME = "daily_wallpaper_auto_update";
    public static final String DEV_TEST_WORK_NAME = "daily_wallpaper_dev_test_update";
    public static final String INPUT_IS_DEV_TEST = "is_dev_test";
    public static final String INPUT_ALLOW_REAPPLY = "allow_reapply";

    private AutoWallpaperScheduler() {}

    public static long syncSchedule(Context context) {
        Context appContext = context.getApplicationContext();
        AutoWallpaperPreferences prefs = new AutoWallpaperPreferences(appContext);
        WorkManager workManager = WorkManager.getInstance(appContext);

        if (!prefs.isEnabled() || prefs.resolveTarget() == null) {
            workManager.cancelUniqueWork(PRODUCTION_WORK_NAME);
            prefs.setNextPlannedAt(0L);
            return 0L;
        }

        long now = System.currentTimeMillis();
        long nextRunAt = WallpaperScheduleCalculator.computeNextRunAtMillis(
            now,
            TimeZone.getDefault(),
            prefs.getFrequency(),
            prefs.getUpdateTime(),
            prefs.getWeeklyDayOfWeek(),
            prefs.getMonthlyDayOfMonth()
        );
        long delayMs = Math.max(0L, nextRunAt - now);

        Data input = new Data.Builder()
            .putBoolean(INPUT_IS_DEV_TEST, false)
            .putBoolean(INPUT_ALLOW_REAPPLY, false)
            .build();

        // Intentionally no NetworkType.CONNECTED constraint so offline updates
        // can still apply cached or bundled wallpapers on schedule.
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(AutoWallpaperWorker.class)
            .setInitialDelay(delayMs, TimeUnit.MILLISECONDS)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.MINUTES)
            .setInputData(input)
            .addTag(PRODUCTION_WORK_NAME)
            .build();

        workManager.enqueueUniqueWork(
            PRODUCTION_WORK_NAME,
            ExistingWorkPolicy.REPLACE,
            request
        );
        prefs.setNextPlannedAt(nextRunAt);
        return nextRunAt;
    }

    public static void cancelProductionSchedule(Context context) {
        Context appContext = context.getApplicationContext();
        WorkManager.getInstance(appContext).cancelUniqueWork(PRODUCTION_WORK_NAME);
        new AutoWallpaperPreferences(appContext).setNextPlannedAt(0L);
    }

    public static long scheduleDeveloperTest(Context context, int delaySeconds, boolean allowReapply) {
        Context appContext = context.getApplicationContext();
        int clampedDelay = Math.max(5, Math.min(600, delaySeconds));
        long scheduledFor = System.currentTimeMillis() + (clampedDelay * 1000L);

        Data input = new Data.Builder()
            .putBoolean(INPUT_IS_DEV_TEST, true)
            .putBoolean(INPUT_ALLOW_REAPPLY, allowReapply)
            .build();

        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(AutoWallpaperWorker.class)
            .setInitialDelay(clampedDelay, TimeUnit.SECONDS)
            .setInputData(input)
            .addTag(DEV_TEST_WORK_NAME)
            .build();

        WorkManager.getInstance(appContext).enqueueUniqueWork(
            DEV_TEST_WORK_NAME,
            ExistingWorkPolicy.REPLACE,
            request
        );
        return scheduledFor;
    }

    public static void cancelDeveloperTest(Context context) {
        WorkManager.getInstance(context.getApplicationContext()).cancelUniqueWork(DEV_TEST_WORK_NAME);
    }

    public static String getJobState(Context context, String uniqueWorkName) {
        try {
            List<WorkInfo> infos = WorkManager.getInstance(context.getApplicationContext())
                .getWorkInfosForUniqueWork(uniqueWorkName)
                .get();
            if (infos == null || infos.isEmpty()) {
                return "NOT_SCHEDULED";
            }
            WorkInfo latest = infos.get(0);
            return latest.getState().name();
        } catch (Exception ignored) {
            return "UNKNOWN";
        }
    }
}
