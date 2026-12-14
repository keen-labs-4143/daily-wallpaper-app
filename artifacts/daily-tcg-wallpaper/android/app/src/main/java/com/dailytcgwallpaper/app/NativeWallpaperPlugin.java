package com.dailytcgwallpaper.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import org.json.JSONObject;

@CapacitorPlugin(name = "NativeWallpaper")
public class NativeWallpaperPlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void setWallpaper(PluginCall call) {
        final String assetPath = call.getString("assetPath");
        final String imageUrl = call.getString("imageUrl");
        final WallpaperService.Target target;
        try {
            target = WallpaperService.Target.fromValue(call.getString("target"));
        } catch (IllegalArgumentException error) {
            call.reject(error.getMessage(), "INVALID_TARGET", error);
            return;
        }
        try {
            executor.execute(() -> {
                try {
                    WallpaperService service = new WallpaperService(getContext());
                    int wallpaperId;
                    if (WallpaperCache.isAllowedRemoteUrl(imageUrl)) {
                        File cachedFile = new WallpaperCache(getContext()).getOrDownload(imageUrl);
                        wallpaperId = service.applyFile(cachedFile, target);
                    } else {
                        wallpaperId = service.applyAsset(assetPath, target);
                    }
                    JSObject result = new JSObject();
                    result.put("applied", true);
                    result.put("target", target.value);
                    result.put("wallpaperId", wallpaperId);
                    call.resolve(result);
                } catch (SecurityException error) {
                    call.reject("Android blocked the wallpaper change. Check device or administrator restrictions.",
                        "WALLPAPER_BLOCKED", error);
                } catch (UnsupportedOperationException error) {
                    call.reject("This device does not support wallpaper changes.", "UNSUPPORTED_DEVICE", error);
                } catch (IllegalArgumentException error) {
                    call.reject("The selected wallpaper image is invalid.", "INVALID_IMAGE", error);
                } catch (IOException error) {
                    call.reject("The wallpaper image could not be opened or applied. Please try again.",
                        "WALLPAPER_IO_ERROR", error);
                } catch (OutOfMemoryError error) {
                    // Do not downsample silently or crash on a full-resolution decode.
                    call.reject("Not enough memory to apply the full-resolution image. Close other apps and try again.",
                        "WALLPAPER_MEMORY_ERROR");
                } catch (RuntimeException error) {
                    call.reject("Android could not apply the wallpaper. Please try again.", "WALLPAPER_FAILED", error);
                }
            });
        } catch (RejectedExecutionException error) {
            call.reject("The wallpaper service is closing. Reopen the app and try again.",
                "WALLPAPER_SERVICE_CLOSED", error);
        }
    }

    @PluginMethod
    public void syncAutoWallpaperSettings(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        final boolean setHome = Boolean.TRUE.equals(call.getBoolean("setHome", true));
        final boolean setLock = Boolean.TRUE.equals(call.getBoolean("setLock", true));
        final String frequency = call.getString("frequency", "daily");
        final String updateTime = call.getString("updateTime", "08:00");
        final boolean notificationsEnabled = Boolean.TRUE.equals(call.getBoolean("notificationsEnabled", false));
        final String feedUrl = call.getString("feedUrl");
        final String bundledFeedJson = call.getString("bundledFeedJson");

        try {
            executor.execute(() -> {
                try {
                    AutoWallpaperPreferences prefs = new AutoWallpaperPreferences(getContext());
                    prefs.saveSettings(
                        enabled,
                        setHome,
                        setLock,
                        frequency,
                        updateTime,
                        notificationsEnabled,
                        feedUrl,
                        bundledFeedJson
                    );
                    AutoWallpaperScheduler.syncSchedule(getContext());
                    call.resolve(buildStatusPayload());
                } catch (RuntimeException error) {
                    call.reject("Could not synchronize automatic wallpaper settings.", "SYNC_FAILED", error);
                }
            });
        } catch (RejectedExecutionException error) {
            call.reject("The wallpaper service is closing.", "WALLPAPER_SERVICE_CLOSED", error);
        }
    }

    @PluginMethod
    public void getAutoWallpaperStatus(PluginCall call) {
        try {
            executor.execute(() -> {
                try {
                    call.resolve(buildStatusPayload());
                } catch (RuntimeException error) {
                    call.reject("Could not read automatic wallpaper status.", "STATUS_FAILED", error);
                }
            });
        } catch (RejectedExecutionException error) {
            call.reject("The wallpaper service is closing.", "WALLPAPER_SERVICE_CLOSED", error);
        }
    }

    @PluginMethod
    public void runAutoWallpaperNow(PluginCall call) {
        final boolean allowReapply = Boolean.TRUE.equals(call.getBoolean("allowReapply", true));
        try {
            executor.execute(() -> {
                try {
                    AutoWallpaperRunner.RunResult runResult = AutoWallpaperRunner.run(
                        getContext(),
                        true,
                        allowReapply,
                        true,
                        AutoWallpaperRunner.SOURCE_DEV_MANUAL
                    );
                    JSObject result = new JSObject();
                    result.put("applied", runResult.applied);
                    result.put("resultCode", runResult.resultCode);
                    result.put("wallpaperId", runResult.wallpaperId > 0 ? runResult.wallpaperId : JSONObject.NULL);
                    result.put("wallpaperTitle", runResult.wallpaperTitle != null ? runResult.wallpaperTitle : JSONObject.NULL);
                    result.put("target", runResult.target != null ? runResult.target : JSONObject.NULL);
                    result.put("imageSource", runResult.imageSource);
                    result.put("executionSource", runResult.executionSource);
                    result.put("notificationSent", runResult.notificationSent);
                    result.put("error", runResult.error != null ? runResult.error : JSONObject.NULL);
                    result.put("status", buildStatusPayload());
                    call.resolve(result);
                } catch (RuntimeException error) {
                    call.reject("Could not run automatic wallpaper update.", "RUN_NOW_FAILED", error);
                }
            });
        } catch (RejectedExecutionException error) {
            call.reject("The wallpaper service is closing.", "WALLPAPER_SERVICE_CLOSED", error);
        }
    }

    @PluginMethod
    public void scheduleTestAutoWallpaper(PluginCall call) {
        final int delaySeconds = call.getInt("delaySeconds", 30);
        final boolean allowReapply = Boolean.TRUE.equals(call.getBoolean("allowReapply", true));
        try {
            executor.execute(() -> {
                try {
                    long scheduledFor = AutoWallpaperScheduler.scheduleDeveloperTest(
                        getContext(),
                        delaySeconds,
                        allowReapply
                    );
                    JSObject result = new JSObject();
                    result.put("scheduled", true);
                    result.put("delaySeconds", Math.max(5, Math.min(600, delaySeconds)));
                    result.put("scheduledFor", scheduledFor);
                    result.put("status", buildStatusPayload());
                    call.resolve(result);
                } catch (RuntimeException error) {
                    call.reject("Could not schedule test background update.", "SCHEDULE_TEST_FAILED", error);
                }
            });
        } catch (RejectedExecutionException error) {
            call.reject("The wallpaper service is closing.", "WALLPAPER_SERVICE_CLOSED", error);
        }
    }

    @PluginMethod
    public void cancelTestAutoWallpaper(PluginCall call) {
        try {
            executor.execute(() -> {
                AutoWallpaperScheduler.cancelDeveloperTest(getContext());
                call.resolve(buildStatusPayload());
            });
        } catch (RejectedExecutionException error) {
            call.reject("The wallpaper service is closing.", "WALLPAPER_SERVICE_CLOSED", error);
        }
    }

    private JSObject buildStatusPayload() {
        AutoWallpaperPreferences prefs = new AutoWallpaperPreferences(getContext());
        WallpaperService.Target target = prefs.resolveTarget();
        JSObject status = new JSObject();
        status.put("enabled", prefs.isEnabled());
        status.put("target", target != null ? target.value : null);
        status.put("frequency", prefs.getFrequency());
        status.put("updateTime", prefs.getUpdateTime());
        status.put("notificationsEnabled", prefs.isNotificationsEnabled());
        status.put("feedUrl", prefs.getFeedUrl());
        status.put("jobState", AutoWallpaperScheduler.getProductionScheduleState(getContext()));
        status.put("devTestJobState", AutoWallpaperScheduler.getDevTestScheduleState(getContext()));
        status.put("nextPlannedAt", prefs.getNextPlannedAt() > 0 ? prefs.getNextPlannedAt() : null);
        status.put("lastAttemptAt", prefs.getLastAttemptAt() > 0 ? prefs.getLastAttemptAt() : null);
        status.put("lastAttemptResult", prefs.getLastAttemptResult());
        status.put("lastSuccessAt", prefs.getLastSuccessAt() > 0 ? prefs.getLastSuccessAt() : null);
        status.put("lastAppliedWallpaperId", prefs.getLastAppliedWallpaperId() > 0 ? prefs.getLastAppliedWallpaperId() : null);
        status.put("lastAppliedWallpaperTitle", prefs.getLastAppliedWallpaperTitle());
        status.put("lastAppliedTarget", prefs.getLastAppliedTarget());
        status.put("lastImageSource", prefs.getLastImageSource());
        status.put("lastExecutionSource", prefs.getLastExecutionSource());
        status.put("lastError", prefs.getLastError());
        return status;
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdown();
    }
}
