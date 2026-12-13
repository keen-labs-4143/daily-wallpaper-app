package com.dailytcgwallpaper.app;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/**
 * Android WorkManager Worker that performs background automatic wallpaper updates
 * independently of the React UI and reschedules the next occurrence cleanly.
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
            allowReapply
        );

        if (!isDevTest && runResult.retryable && getRunAttemptCount() < MAX_RETRY_ATTEMPTS) {
            return Result.retry();
        }

        // For production schedules, always enqueue the next planned run strictly after now
        // so DST, timezone, weekly, and shorter-month rules stay accurate with zero duplicates.
        if (!isDevTest) {
            AutoWallpaperScheduler.syncSchedule(getApplicationContext());
        }

        return runResult.applied || !runResult.retryable
            ? Result.success()
            : Result.failure();
    }
}
