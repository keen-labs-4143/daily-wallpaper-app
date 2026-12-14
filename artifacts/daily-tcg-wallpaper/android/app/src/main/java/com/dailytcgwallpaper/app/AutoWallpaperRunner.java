package com.dailytcgwallpaper.app;

import android.content.Context;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.Calendar;
import java.util.List;

/**
 * Shared native automatic wallpaper update execution engine.
 * Serialized by RUN_LOCK so AlarmManager and WorkManager can never race,
 * apply the same wallpaper twice, or emit duplicate notifications.
 */
public final class AutoWallpaperRunner {
    public static final String SOURCE_ALARM = "alarm";
    public static final String SOURCE_WORKMANAGER_FALLBACK = "workmanager_fallback";
    public static final String SOURCE_DEV_MANUAL = "dev_manual";

    private static final Object RUN_LOCK = new Object();

    public static final class RunResult {
        public final boolean applied;
        public final boolean retryable;
        public final boolean needsWorkManagerFallback;
        public final String resultCode;
        public final int wallpaperId;
        public final String wallpaperTitle;
        public final String target;
        public final String imageSource;
        public final String executionSource;
        public final boolean notificationSent;
        public final String error;

        public RunResult(
            boolean applied,
            boolean retryable,
            boolean needsWorkManagerFallback,
            String resultCode,
            int wallpaperId,
            String wallpaperTitle,
            String target,
            String imageSource,
            String executionSource,
            boolean notificationSent,
            String error
        ) {
            this.applied = applied;
            this.retryable = retryable;
            this.needsWorkManagerFallback = needsWorkManagerFallback;
            this.resultCode = resultCode;
            this.wallpaperId = wallpaperId;
            this.wallpaperTitle = wallpaperTitle;
            this.target = target;
            this.imageSource = imageSource;
            this.executionSource = executionSource;
            this.notificationSent = notificationSent;
            this.error = error;
        }
    }

    private AutoWallpaperRunner() {}

    public static RunResult run(Context context, boolean isDevTest, boolean allowReapply) {
        return run(context, isDevTest, allowReapply, true, SOURCE_WORKMANAGER_FALLBACK);
    }

    /**
     * Executes an automatic wallpaper update.
     * When allowNetwork is false (lightweight AlarmManager BroadcastReceiver path),
     * only locally cached or bundled wallpapers are applied; if a remote fetch or
     * download is needed, needsWorkManagerFallback is returned as true so the caller
     * delegates network work and retries to WorkManager.
     */
    public static RunResult run(
        Context context,
        boolean isDevTest,
        boolean allowReapply,
        boolean allowNetwork,
        String executionSource
    ) {
        synchronized (RUN_LOCK) {
            Context appContext = context.getApplicationContext();
            AutoWallpaperPreferences prefs = new AutoWallpaperPreferences(appContext);
            long now = System.currentTimeMillis();
            String sourceTag = executionSource != null ? executionSource : SOURCE_WORKMANAGER_FALLBACK;

            if (!isDevTest && !prefs.isEnabled()) {
                prefs.recordSkipped(now, "skipped_disabled", sourceTag, null);
                return new RunResult(
                    false, false, false, "skipped_disabled",
                    -1, null, null, "none", sourceTag, false, null
                );
            }

            WallpaperService.Target target = prefs.resolveTarget();
            if (target == null) {
                String msg = "No wallpaper destination selected (enable Home Screen or Lock Screen).";
                prefs.recordSkipped(now, "skipped_no_target", sourceTag, msg);
                return new RunResult(
                    false, false, false, "skipped_no_target",
                    -1, null, null, "none", sourceTag, false, msg
                );
            }

            String todayDateKey = NativeWallpaperFeed.getLocalDateKey(Calendar.getInstance());
            NativeWallpaperFeed.LoadResult catalog = allowNetwork
                ? NativeWallpaperFeed.loadCatalog(appContext, prefs)
                : NativeWallpaperFeed.loadLocalOnlyCatalog(prefs);
            List<NativeWallpaperFeed.Record> eligible = NativeWallpaperFeed.getEligibleWallpapers(
                catalog.records,
                todayDateKey
            );

            if (eligible.isEmpty()) {
                if (!allowNetwork) {
                    // Delegate to WorkManager to fetch the hosted feed over the network.
                    return new RunResult(
                        false, false, true, "delegated_to_workmanager",
                        -1, null, target.value, "none", sourceTag, false, null
                    );
                }
                String msg = catalog.networkError != null
                    ? "No eligible wallpaper available (" + catalog.networkError + ")."
                    : "No eligible published wallpaper is available for " + todayDateKey + ".";
                prefs.recordSkipped(now, "skipped_no_eligible", sourceTag, msg);
                return new RunResult(
                    false,
                    catalog.networkError != null,
                    false,
                    "skipped_no_eligible",
                    -1,
                    null,
                    target.value,
                    "none",
                    sourceTag,
                    false,
                    msg
                );
            }

            NativeWallpaperFeed.Record primary = eligible.get(0);
            if (!allowReapply &&
                prefs.getLastAppliedWallpaperId() == primary.id &&
                target.value.equals(prefs.getLastAppliedTarget())) {
                if (!allowNetwork) {
                    // Local cache had no newer release; let WorkManager check Cloudflare Pages
                    // for a newly published wallpaper without blocking the BroadcastReceiver.
                    return new RunResult(
                        false, false, true, "delegated_to_workmanager",
                        primary.id, primary.title, target.value,
                        prefs.getLastImageSource(), sourceTag, false, null
                    );
                }
                prefs.recordSkipped(now, "skipped_duplicate", sourceTag, null);
                precacheNextUpcoming(appContext, catalog.records, todayDateKey);
                return new RunResult(
                    false,
                    false,
                    false,
                    "skipped_duplicate",
                    primary.id,
                    primary.title,
                    target.value,
                    prefs.getLastImageSource(),
                    sourceTag,
                    false,
                    null
                );
            }

            WallpaperService wallpaperService = new WallpaperService(appContext);
            WallpaperCache cache = new WallpaperCache(appContext);

            // Fast local-only path for AlarmManager BroadcastReceiver: never block on network I/O.
            if (!allowNetwork) {
                try {
                    ApplyOutcome localOutcome = applyRecordOfflineOnly(
                        appContext,
                        wallpaperService,
                        cache,
                        primary,
                        target
                    );
                    if (localOutcome != null) {
                        prefs.recordSuccess(
                            now,
                            primary.id,
                            primary.title,
                            todayDateKey,
                            target.value,
                            localOutcome.imageSource,
                            sourceTag
                        );
                        boolean notified = WallpaperNotificationHelper.notifyWallpaperUpdated(
                            appContext,
                            prefs,
                            primary,
                            target,
                            todayDateKey,
                            isDevTest
                        );
                        return new RunResult(
                            true,
                            false,
                            false,
                            "applied",
                            primary.id,
                            primary.title,
                            target.value,
                            localOutcome.imageSource,
                            sourceTag,
                            notified,
                            null
                        );
                    }
                    // Primary image is not cached locally yet -> hand off download to WorkManager.
                    return new RunResult(
                        false, false, true, "delegated_to_workmanager",
                        primary.id, primary.title, target.value, "none", sourceTag, false, null
                    );
                } catch (IOException | RuntimeException | OutOfMemoryError ignored) {
                    return new RunResult(
                        false, false, true, "delegated_to_workmanager",
                        primary.id, primary.title, target.value, "none", sourceTag, false, null
                    );
                }
            }

            // Full network-capable path (WorkManager fallback or Developer Test A manual run).
            try {
                ApplyOutcome outcome = applyRecord(appContext, wallpaperService, cache, primary, target);
                prefs.recordSuccess(
                    now,
                    primary.id,
                    primary.title,
                    todayDateKey,
                    target.value,
                    outcome.imageSource,
                    sourceTag
                );
                boolean notified = WallpaperNotificationHelper.notifyWallpaperUpdated(
                    appContext,
                    prefs,
                    primary,
                    target,
                    todayDateKey,
                    isDevTest
                );
                precacheNextUpcoming(appContext, catalog.records, todayDateKey);
                return new RunResult(
                    true,
                    false,
                    false,
                    "applied",
                    primary.id,
                    primary.title,
                    target.value,
                    outcome.imageSource,
                    sourceTag,
                    notified,
                    null
                );
            } catch (IOException primaryError) {
                for (int i = 1; i < eligible.size(); i++) {
                    NativeWallpaperFeed.Record fallback = eligible.get(i);
                    if (!allowReapply &&
                        prefs.getLastAppliedWallpaperId() == fallback.id &&
                        target.value.equals(prefs.getLastAppliedTarget())) {
                        continue;
                    }
                    try {
                        ApplyOutcome fallbackOutcome = applyRecordOfflineOnly(
                            appContext,
                            wallpaperService,
                            cache,
                            fallback,
                            target
                        );
                        if (fallbackOutcome != null) {
                            prefs.recordSuccess(
                                now,
                                fallback.id,
                                fallback.title,
                                todayDateKey,
                                target.value,
                                fallbackOutcome.imageSource,
                                sourceTag
                            );
                            boolean notified = WallpaperNotificationHelper.notifyWallpaperUpdated(
                                appContext,
                                prefs,
                                fallback,
                                target,
                                todayDateKey,
                                isDevTest
                            );
                            return new RunResult(
                                true,
                                false,
                                false,
                                "applied",
                                fallback.id,
                                fallback.title,
                                target.value,
                                fallbackOutcome.imageSource,
                                sourceTag,
                                notified,
                                null
                            );
                        }
                    } catch (IOException ignored) {
                        // Continue searching for a valid local fallback.
                    }
                }

                String errMsg = primaryError.getMessage() != null
                    ? primaryError.getMessage()
                    : "Could not download or apply the wallpaper.";
                prefs.recordFailure(now, sourceTag, errMsg);
                return new RunResult(
                    false,
                    true,
                    false,
                    "failed",
                    primary.id,
                    primary.title,
                    target.value,
                    "none",
                    sourceTag,
                    false,
                    errMsg
                );
            } catch (SecurityException | UnsupportedOperationException | IllegalArgumentException error) {
                String errMsg = error.getMessage() != null
                    ? error.getMessage()
                    : "Android prevented the wallpaper update.";
                prefs.recordFailure(now, sourceTag, errMsg);
                return new RunResult(
                    false,
                    false,
                    false,
                    "failed",
                    primary.id,
                    primary.title,
                    target.value,
                    "none",
                    sourceTag,
                    false,
                    errMsg
                );
            } catch (OutOfMemoryError error) {
                String errMsg = "Not enough memory to apply the full-resolution wallpaper.";
                prefs.recordFailure(now, sourceTag, errMsg);
                return new RunResult(
                    false,
                    false,
                    false,
                    "failed",
                    primary.id,
                    primary.title,
                    target.value,
                    "none",
                    sourceTag,
                    false,
                    errMsg
                );
            }
        }
    }

    private static final class ApplyOutcome {
        final String imageSource;

        ApplyOutcome(String imageSource) {
            this.imageSource = imageSource;
        }
    }

    private static ApplyOutcome applyRecord(
        Context context,
        WallpaperService wallpaperService,
        WallpaperCache cache,
        NativeWallpaperFeed.Record record,
        WallpaperService.Target target
    ) throws IOException {
        if (record.isRemote && WallpaperCache.isAllowedRemoteUrl(record.imageUrl)) {
            File cached = cache.getCachedIfValid(record.imageUrl);
            if (cached != null) {
                wallpaperService.applyFile(cached, target);
                return new ApplyOutcome("cache");
            }
            try {
                WallpaperCache.FetchResult fetched = cache.getOrDownloadWithSource(record.imageUrl);
                wallpaperService.applyFile(fetched.file, target);
                return new ApplyOutcome(fetched.fromCache ? "cache" : "network");
            } catch (IOException downloadError) {
                if (hasBundledAsset(context, record.imagePath)) {
                    wallpaperService.applyAsset(record.imagePath, target);
                    return new ApplyOutcome("bundled");
                }
                throw downloadError;
            }
        }
        wallpaperService.applyAsset(record.imagePath, target);
        return new ApplyOutcome("bundled");
    }

    private static ApplyOutcome applyRecordOfflineOnly(
        Context context,
        WallpaperService wallpaperService,
        WallpaperCache cache,
        NativeWallpaperFeed.Record record,
        WallpaperService.Target target
    ) throws IOException {
        if (record.isRemote && WallpaperCache.isAllowedRemoteUrl(record.imageUrl)) {
            File cached = cache.getCachedIfValid(record.imageUrl);
            if (cached != null) {
                wallpaperService.applyFile(cached, target);
                return new ApplyOutcome("cache");
            }
        }
        if (hasBundledAsset(context, record.imagePath)) {
            wallpaperService.applyAsset(record.imagePath, target);
            return new ApplyOutcome("bundled");
        }
        return null;
    }

    private static boolean hasBundledAsset(Context context, String imagePath) {
        if (imagePath == null) return false;
        try (InputStream stream = context.getAssets().open("public/" + imagePath)) {
            return stream != null;
        } catch (IOException ignored) {
            return false;
        }
    }

    private static void precacheNextUpcoming(
        Context context,
        List<NativeWallpaperFeed.Record> records,
        String todayDateKey
    ) {
        NativeWallpaperFeed.Record upcoming = NativeWallpaperFeed.selectUpcomingForPrecache(
            records,
            todayDateKey
        );
        if (upcoming == null || !WallpaperCache.isAllowedRemoteUrl(upcoming.imageUrl)) {
            return;
        }
        try {
            WallpaperCache cache = new WallpaperCache(context);
            if (cache.getCachedIfValid(upcoming.imageUrl) == null) {
                cache.getOrDownloadWithSource(upcoming.imageUrl);
            }
        } catch (IOException ignored) {
            // Best-effort only.
        }
    }
}
