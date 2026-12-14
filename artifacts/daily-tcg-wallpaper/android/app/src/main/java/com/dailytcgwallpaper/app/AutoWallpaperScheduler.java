package com.dailytcgwallpaper.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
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
 * Hybrid scheduler using AlarmManager.setAndAllowWhileIdle for doze-resilient
 * wake-ups (with zero restricted exact-alarm permissions) and WorkManager for
 * network downloads, retries, and fallback execution.
 */
public final class AutoWallpaperScheduler {
    public static final String PRODUCTION_WORK_NAME = "daily_wallpaper_auto_update";
    public static final String DEV_TEST_WORK_NAME = "daily_wallpaper_dev_test_update";
    public static final String INPUT_IS_DEV_TEST = "is_dev_test";
    public static final String INPUT_ALLOW_REAPPLY = "allow_reapply";

    private static final int PRODUCTION_ALARM_REQUEST_CODE = 1001;
    private static final int DEV_TEST_ALARM_REQUEST_CODE = 1002;

    private AutoWallpaperScheduler() {}

    public static long syncSchedule(Context context) {
        Context appContext = context.getApplicationContext();
        AutoWallpaperPreferences prefs = new AutoWallpaperPreferences(appContext);

        if (!prefs.isEnabled() || prefs.resolveTarget() == null) {
            cancelProductionSchedule(appContext);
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

        // Cancel any stale WorkManager fallback before arming the unique while-idle alarm.
        WorkManager.getInstance(appContext).cancelUniqueWork(PRODUCTION_WORK_NAME);

        AlarmManager alarmManager = (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager != null) {
            PendingIntent pi = buildAlarmPendingIntent(
                appContext,
                WallpaperAlarmReceiver.ACTION_PRODUCTION_ALARM,
                PRODUCTION_ALARM_REQUEST_CODE,
                false,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextRunAt, pi);
        } else {
            // Rare fallback if AlarmManager service is unavailable.
            enqueueDelayedWorkManager(appContext, PRODUCTION_WORK_NAME, false, false, Math.max(0L, nextRunAt - now));
        }

        prefs.setNextPlannedAt(nextRunAt);
        return nextRunAt;
    }

    public static void cancelProductionSchedule(Context context) {
        Context appContext = context.getApplicationContext();
        cancelAlarm(
            appContext,
            WallpaperAlarmReceiver.ACTION_PRODUCTION_ALARM,
            PRODUCTION_ALARM_REQUEST_CODE
        );
        WorkManager.getInstance(appContext).cancelUniqueWork(PRODUCTION_WORK_NAME);
        new AutoWallpaperPreferences(appContext).setNextPlannedAt(0L);
    }

    public static long scheduleDeveloperTest(Context context, int delaySeconds, boolean allowReapply) {
        Context appContext = context.getApplicationContext();
        int clampedDelay = Math.max(5, Math.min(600, delaySeconds));
        long scheduledFor = System.currentTimeMillis() + (clampedDelay * 1000L);

        // Cancel any previous isolated dev test job without touching production schedules.
        WorkManager.getInstance(appContext).cancelUniqueWork(DEV_TEST_WORK_NAME);

        AlarmManager alarmManager = (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager != null) {
            PendingIntent pi = buildAlarmPendingIntent(
                appContext,
                WallpaperAlarmReceiver.ACTION_DEV_TEST_ALARM,
                DEV_TEST_ALARM_REQUEST_CODE,
                allowReapply,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, scheduledFor, pi);
        } else {
            enqueueDelayedWorkManager(appContext, DEV_TEST_WORK_NAME, true, allowReapply, clampedDelay * 1000L);
        }
        return scheduledFor;
    }

    public static void cancelDeveloperTest(Context context) {
        Context appContext = context.getApplicationContext();
        cancelAlarm(
            appContext,
            WallpaperAlarmReceiver.ACTION_DEV_TEST_ALARM,
            DEV_TEST_ALARM_REQUEST_CODE
        );
        WorkManager.getInstance(appContext).cancelUniqueWork(DEV_TEST_WORK_NAME);
    }

    /**
     * Delegates network fetches, uncached image downloads, or retries to WorkManager
     * using ExistingWorkPolicy.REPLACE so duplicate jobs are never created.
     */
    public static void enqueueWorkManagerFallback(
        Context context,
        boolean isDevTest,
        boolean allowReapply
    ) {
        String workName = isDevTest ? DEV_TEST_WORK_NAME : PRODUCTION_WORK_NAME;
        enqueueDelayedWorkManager(context.getApplicationContext(), workName, isDevTest, allowReapply, 0L);
    }

    private static void enqueueDelayedWorkManager(
        Context appContext,
        String workName,
        boolean isDevTest,
        boolean allowReapply,
        long delayMs
    ) {
        Data input = new Data.Builder()
            .putBoolean(INPUT_IS_DEV_TEST, isDevTest)
            .putBoolean(INPUT_ALLOW_REAPPLY, allowReapply)
            .build();

        OneTimeWorkRequest.Builder builder = new OneTimeWorkRequest.Builder(AutoWallpaperWorker.class)
            .setInputData(input)
            .addTag(workName);

        if (delayMs > 0L) {
            builder.setInitialDelay(delayMs, TimeUnit.MILLISECONDS);
        }
        if (!isDevTest) {
            builder.setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.MINUTES);
        }

        WorkManager.getInstance(appContext).enqueueUniqueWork(
            workName,
            ExistingWorkPolicy.REPLACE,
            builder.build()
        );
    }

    public static String getProductionScheduleState(Context context) {
        return getHybridState(
            context,
            WallpaperAlarmReceiver.ACTION_PRODUCTION_ALARM,
            PRODUCTION_ALARM_REQUEST_CODE,
            PRODUCTION_WORK_NAME
        );
    }

    public static String getDevTestScheduleState(Context context) {
        return getHybridState(
            context,
            WallpaperAlarmReceiver.ACTION_DEV_TEST_ALARM,
            DEV_TEST_ALARM_REQUEST_CODE,
            DEV_TEST_WORK_NAME
        );
    }

    private static String getHybridState(
        Context context,
        String alarmAction,
        int requestCode,
        String workName
    ) {
        Context appContext = context.getApplicationContext();
        String wmState = getWorkManagerState(appContext, workName);
        if ("RUNNING".equals(wmState) || "ENQUEUED".equals(wmState)) {
            return "WORKMANAGER_" + wmState;
        }
        if (isAlarmScheduled(appContext, alarmAction, requestCode)) {
            return "ALARM_SCHEDULED";
        }
        if (!"NOT_SCHEDULED".equals(wmState) && !"UNKNOWN".equals(wmState)) {
            return "WORKMANAGER_" + wmState;
        }
        return "NOT_SCHEDULED";
    }

    private static boolean isAlarmScheduled(Context appContext, String action, int requestCode) {
        PendingIntent existing = buildAlarmPendingIntent(
            appContext,
            action,
            requestCode,
            false,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
        );
        return existing != null;
    }

    private static void cancelAlarm(Context appContext, String action, int requestCode) {
        PendingIntent existing = buildAlarmPendingIntent(
            appContext,
            action,
            requestCode,
            false,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
        );
        if (existing != null) {
            AlarmManager alarmManager = (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager != null) {
                alarmManager.cancel(existing);
            }
            existing.cancel();
        }
    }

    private static PendingIntent buildAlarmPendingIntent(
        Context appContext,
        String action,
        int requestCode,
        boolean allowReapply,
        int flags
    ) {
        Intent intent = new Intent(appContext, WallpaperAlarmReceiver.class);
        intent.setAction(action);
        intent.putExtra(WallpaperAlarmReceiver.EXTRA_ALLOW_REAPPLY, allowReapply);
        return PendingIntent.getBroadcast(appContext, requestCode, intent, flags);
    }

    private static String getWorkManagerState(Context appContext, String uniqueWorkName) {
        try {
            List<WorkInfo> infos = WorkManager.getInstance(appContext)
                .getWorkInfosForUniqueWork(uniqueWorkName)
                .get();
            if (infos == null || infos.isEmpty()) {
                return "NOT_SCHEDULED";
            }
            return infos.get(0).getState().name();
        } catch (Exception ignored) {
            return "UNKNOWN";
        }
    }
}
