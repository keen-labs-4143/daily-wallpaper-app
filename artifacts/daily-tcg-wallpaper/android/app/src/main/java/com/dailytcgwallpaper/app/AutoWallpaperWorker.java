package com.dailytcgwallpaper.app;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/**
 * Android WorkManager fallback Worker that handles network feed checks,
 * uncached image downloads, and exponential-backoff retries when delegated
 * by WallpaperAlarmReceiver, then re-arms the next while-idle production alarm.
 */
public final class AutoWallpaperWorker extends Worker {
    private static final int MAX_RETRY_ATTEMPTS = 3;

    public AutoWallpaperWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        boolean isDevTest = getInputData().getBoolean(AutoWallpaperScheduler.INPUT_IS_DEV_TEST, false);
        boolean allowReapply = getInputData().getBoolean(AutoWallpaperScheduler.INPUT_ALLOW_REAPPLY, false);

        AutoWallpaperRunner.RunResult runResult = AutoWallpaperRunner.run(
            getApplicationContext(),
            isDevTest,
            allowReapply,
            true,
            AutoWallpaperRunner.SOURCE_WORKMANAGER_FALLBACK
        );

        if (!isDevTest && runResult.retryable && getRunAttemptCount() < MAX_RETRY_ATTEMPTS) {
            return Result.retry();
        }

        if (!isDevTest) {
            AutoWallpaperScheduler.syncSchedule(getApplicationContext());
        }

        return runResult.applied || !runResult.retryable
            ? Result.success()
            : Result.failure();
    }
}
