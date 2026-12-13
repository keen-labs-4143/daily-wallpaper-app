package com.dailytcgwallpaper.app;

import android.content.Context;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.Calendar;
import java.util.List;

/**
 * Shared native automatic wallpaper update execution engine.
 * Used directly by WorkManager (background) and Developer Tools Test A (immediate native run).
 * Never launches or depends on the React WebView.
 */
public final class AutoWallpaperRunner {
    public static final class RunResult {
        public final boolean applied;
        public final boolean retryable;
        public final String resultCode;
        public final int wallpaperId;
        public final String wallpaperTitle;
        public final String target;
        public final String imageSource;
        public final boolean notificationSent;
        public final String error;

        public RunResult(
            boolean applied,
            boolean retryable,
            String resultCode,
            int wallpaperId,
            String wallpaperTitle,
            String target,
            String imageSource,
            boolean notificationSent,
            String error
        ) {
            this.applied = applied;
            this.retryable = retryable;
            this.resultCode = resultCode;
            this.wallpaperId = wallpaperId;
            this.wallpaperTitle = wallpaperTitle;
            this.target = target;
            this.imageSource = imageSource;
            this.notificationSent = notificationSent;
            this.error = error;
        }
    }

    private AutoWallpaperRunner() {}

    public static RunResult run(Context context, boolean isDevTest, boolean allowReapply) {
        Context appContext = context.getApplicationContext();
        AutoWallpaperPreferences prefs = new AutoWallpaperPreferences(appContext);
        long now = System.currentTimeMillis();

        if (!isDevTest && !prefs.isEnabled()) {
            prefs.recordSkipped(now, "skipped_disabled", null);
            return new RunResult(false, false, "skipped_disabled", -1, null, null, "none", false, null);
        }

        WallpaperService.Target target = prefs.resolveTarget();
        if (target == null) {
            String msg = "No wallpaper destination selected (enable Home Screen or Lock Screen).";
            prefs.recordSkipped(now, "skipped_no_target", msg);
            return new RunResult(false, false, "skipped_no_target", -1, null, null, "none", false, msg);
        }

        String todayDateKey = NativeWallpaperFeed.getLocalDateKey(Calendar.getInstance());
        NativeWallpaperFeed.LoadResult catalog = NativeWallpaperFeed.loadCatalog(appContext, prefs);
        List<NativeWallpaperFeed.Record> eligible = NativeWallpaperFeed.getEligibleWallpapers(
            catalog.records,
            todayDateKey
        );

        if (eligible.isEmpty()) {
            String msg = catalog.networkError != null
                ? "No eligible wallpaper available (" + catalog.networkError + ")."
                : "No eligible published wallpaper is available for " + todayDateKey + ".";
            prefs.recordSkipped(now, "skipped_no_eligible", msg);
            return new RunResult(
                false,
                catalog.networkError != null,
                "skipped_no_eligible",
                -1,
                null,
                target.value,
                "none",
                false,
                msg
            );
        }

        NativeWallpaperFeed.Record primary = eligible.get(0);
        if (!allowReapply &&
            prefs.getLastAppliedWallpaperId() == primary.id &&
            target.value.equals(prefs.getLastAppliedTarget())) {
            prefs.recordSkipped(now, "skipped_duplicate", null);
            precacheNextUpcoming(appContext, catalog.records, todayDateKey);
            return new RunResult(
                false,
                false,
                "skipped_duplicate",
                primary.id,
                primary.title,
                target.value,
                prefs.getLastImageSource(),
                false,
                null
            );
        }

        WallpaperService wallpaperService = new WallpaperService(appContext);
        WallpaperCache cache = new WallpaperCache(appContext);

        // Attempt to apply the primary eligible wallpaper first (cache-first, then network, then bundled asset).
        try {
            ApplyOutcome outcome = applyRecord(appContext, wallpaperService, cache, primary, target);
            prefs.recordSuccess(
                now,
                primary.id,
                primary.title,
                todayDateKey,
                target.value,
                outcome.imageSource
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
                "applied",
                primary.id,
                primary.title,
                target.value,
                outcome.imageSource,
                notified,
                null
            );
        } catch (IOException primaryError) {
            // Offline resilience: if the newest hosted image could not be downloaded,
            // look for the newest eligible wallpaper already available locally (cached or bundled).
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
                            fallbackOutcome.imageSource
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
                            "applied",
                            fallback.id,
                            fallback.title,
                            target.value,
                            fallbackOutcome.imageSource,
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
            prefs.recordFailure(now, errMsg);
            return new RunResult(
                false,
                true,
                "failed",
                primary.id,
                primary.title,
                target.value,
                "none",
                false,
                errMsg
            );
        } catch (SecurityException | UnsupportedOperationException | IllegalArgumentException error) {
            String errMsg = error.getMessage() != null
                ? error.getMessage()
                : "Android prevented the wallpaper update.";
            prefs.recordFailure(now, errMsg);
            return new RunResult(
                false,
                false,
                "failed",
                primary.id,
                primary.title,
                target.value,
                "none",
                false,
                errMsg
            );
        } catch (OutOfMemoryError error) {
            String errMsg = "Not enough memory to apply the full-resolution wallpaper.";
            prefs.recordFailure(now, errMsg);
            return new RunResult(
                false,
                false,
                "failed",
                primary.id,
                primary.title,
                target.value,
                "none",
                false,
                errMsg
            );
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

    /**
     * Best-effort pre-cache of only the next 1 upcoming published wallpaper
     * so tomorrow's scheduled update can still succeed during a network outage.
     */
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
            // Best-effort only; never fail a completed update because pre-caching failed.
        }
    }
}
