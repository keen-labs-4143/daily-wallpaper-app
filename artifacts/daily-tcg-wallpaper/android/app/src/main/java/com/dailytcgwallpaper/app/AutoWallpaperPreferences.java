package com.dailytcgwallpaper.app;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.Calendar;

/**
 * Native SharedPreferences store for automatic wallpaper settings, cached hosted feed,
 * and execution diagnostics. Readable by WorkManager workers and BroadcastReceivers
 * even when the React WebView is closed.
 */
public final class AutoWallpaperPreferences {
    public static final String PREFS_NAME = "daily_wallpaper_auto_prefs";
    public static final String DEFAULT_FEED_URL = "https://daily-wallpaper-app.pages.dev/feed.json";

    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_SET_HOME = "set_home";
    private static final String KEY_SET_LOCK = "set_lock";
    private static final String KEY_FREQUENCY = "frequency";
    private static final String KEY_UPDATE_TIME = "update_time";
    private static final String KEY_WEEKLY_DAY_OF_WEEK = "weekly_day_of_week";
    private static final String KEY_MONTHLY_DAY_OF_MONTH = "monthly_day_of_month";
    private static final String KEY_NOTIFICATIONS_ENABLED = "notifications_enabled";
    private static final String KEY_FEED_URL = "feed_url";
    private static final String KEY_NEXT_PLANNED_AT = "next_planned_at";

    private static final String KEY_LAST_ATTEMPT_AT = "last_attempt_at";
    private static final String KEY_LAST_ATTEMPT_RESULT = "last_attempt_result";
    private static final String KEY_LAST_SUCCESS_AT = "last_success_at";
    private static final String KEY_LAST_APPLIED_WALLPAPER_ID = "last_applied_wallpaper_id";
    private static final String KEY_LAST_APPLIED_WALLPAPER_TITLE = "last_applied_wallpaper_title";
    private static final String KEY_LAST_APPLIED_DATE_KEY = "last_applied_date_key";
    private static final String KEY_LAST_APPLIED_TARGET = "last_applied_target";
    private static final String KEY_LAST_IMAGE_SOURCE = "last_image_source";
    private static final String KEY_LAST_EXECUTION_SOURCE = "last_execution_source";
    private static final String KEY_LAST_ERROR = "last_error";

    private static final String KEY_LAST_NOTIFIED_WALLPAPER_ID = "last_notified_wallpaper_id";
    private static final String KEY_LAST_NOTIFIED_DATE_KEY = "last_notified_date_key";

    private static final String KEY_CACHED_FEED_JSON = "cached_feed_json";
    private static final String KEY_CACHED_FEED_ETAG = "cached_feed_etag";
    private static final String KEY_CACHED_FEED_URL = "cached_feed_url";
    private static final String KEY_CACHED_FEED_FETCHED_AT = "cached_feed_fetched_at";
    private static final String KEY_BUNDLED_FEED_JSON = "bundled_feed_json";

    private final SharedPreferences prefs;

    public AutoWallpaperPreferences(Context context) {
        this.prefs = context.getApplicationContext()
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public boolean isEnabled() {
        return prefs.getBoolean(KEY_ENABLED, false);
    }

    public boolean isSetHome() {
        return prefs.getBoolean(KEY_SET_HOME, true);
    }

    public boolean isSetLock() {
        return prefs.getBoolean(KEY_SET_LOCK, true);
    }

    public WallpaperService.Target resolveTarget() {
        boolean home = isSetHome();
        boolean lock = isSetLock();
        if (home && lock) return WallpaperService.Target.BOTH;
        if (home) return WallpaperService.Target.HOME;
        if (lock) return WallpaperService.Target.LOCK;
        return null;
    }

    public String getFrequency() {
        return normalizeFrequency(prefs.getString(KEY_FREQUENCY, "daily"));
    }

    public String getUpdateTime() {
        return normalizeUpdateTime(prefs.getString(KEY_UPDATE_TIME, "08:00"));
    }

    public int getWeeklyDayOfWeek() {
        int fallback = Calendar.getInstance().get(Calendar.DAY_OF_WEEK);
        int stored = prefs.getInt(KEY_WEEKLY_DAY_OF_WEEK, fallback);
        return (stored >= Calendar.SUNDAY && stored <= Calendar.SATURDAY) ? stored : fallback;
    }

    public int getMonthlyDayOfMonth() {
        int fallback = Calendar.getInstance().get(Calendar.DAY_OF_MONTH);
        int stored = prefs.getInt(KEY_MONTHLY_DAY_OF_MONTH, fallback);
        return (stored >= 1 && stored <= 31) ? stored : fallback;
    }

    public boolean isNotificationsEnabled() {
        return prefs.getBoolean(KEY_NOTIFICATIONS_ENABLED, false);
    }

    public String getFeedUrl() {
        String stored = prefs.getString(KEY_FEED_URL, DEFAULT_FEED_URL);
        if (WallpaperCache.isAllowedRemoteUrl(stored)) {
            return stored.trim();
        }
        return DEFAULT_FEED_URL;
    }

    public long getNextPlannedAt() {
        return prefs.getLong(KEY_NEXT_PLANNED_AT, 0L);
    }

    public void setNextPlannedAt(long timestampMs) {
        prefs.edit().putLong(KEY_NEXT_PLANNED_AT, Math.max(0L, timestampMs)).apply();
    }

    public long getLastAttemptAt() {
        return prefs.getLong(KEY_LAST_ATTEMPT_AT, 0L);
    }

    public String getLastAttemptResult() {
        return prefs.getString(KEY_LAST_ATTEMPT_RESULT, "never");
    }

    public long getLastSuccessAt() {
        return prefs.getLong(KEY_LAST_SUCCESS_AT, 0L);
    }

    public int getLastAppliedWallpaperId() {
        return prefs.getInt(KEY_LAST_APPLIED_WALLPAPER_ID, -1);
    }

    public String getLastAppliedWallpaperTitle() {
        return prefs.getString(KEY_LAST_APPLIED_WALLPAPER_TITLE, null);
    }

    public String getLastAppliedDateKey() {
        return prefs.getString(KEY_LAST_APPLIED_DATE_KEY, null);
    }

    public String getLastAppliedTarget() {
        return prefs.getString(KEY_LAST_APPLIED_TARGET, null);
    }

    public String getLastImageSource() {
        return prefs.getString(KEY_LAST_IMAGE_SOURCE, "none");
    }

    public String getLastExecutionSource() {
        return prefs.getString(KEY_LAST_EXECUTION_SOURCE, "none");
    }

    public String getLastError() {
        return prefs.getString(KEY_LAST_ERROR, null);
    }

    public int getLastNotifiedWallpaperId() {
        return prefs.getInt(KEY_LAST_NOTIFIED_WALLPAPER_ID, -1);
    }

    public String getLastNotifiedDateKey() {
        return prefs.getString(KEY_LAST_NOTIFIED_DATE_KEY, null);
    }

    public void saveSettings(
        boolean enabled,
        boolean setHome,
        boolean setLock,
        String frequency,
        String updateTime,
        boolean notificationsEnabled,
        String feedUrl,
        String bundledFeedJson
    ) {
        String normalizedFrequency = normalizeFrequency(frequency);
        String normalizedTime = normalizeUpdateTime(updateTime);
        String previousFrequency = prefs.getString(KEY_FREQUENCY, null);

        Calendar now = Calendar.getInstance();
        int weeklyAnchor = prefs.getInt(KEY_WEEKLY_DAY_OF_WEEK, -1);
        int monthlyAnchor = prefs.getInt(KEY_MONTHLY_DAY_OF_MONTH, -1);

        if (weeklyAnchor < Calendar.SUNDAY || weeklyAnchor > Calendar.SATURDAY ||
            ("weekly".equals(normalizedFrequency) && !"weekly".equals(previousFrequency))) {
            weeklyAnchor = now.get(Calendar.DAY_OF_WEEK);
        }
        if (monthlyAnchor < 1 || monthlyAnchor > 31 ||
            ("monthly".equals(normalizedFrequency) && !"monthly".equals(previousFrequency))) {
            monthlyAnchor = now.get(Calendar.DAY_OF_MONTH);
        }

        SharedPreferences.Editor editor = prefs.edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putBoolean(KEY_SET_HOME, setHome)
            .putBoolean(KEY_SET_LOCK, setLock)
            .putString(KEY_FREQUENCY, normalizedFrequency)
            .putString(KEY_UPDATE_TIME, normalizedTime)
            .putInt(KEY_WEEKLY_DAY_OF_WEEK, weeklyAnchor)
            .putInt(KEY_MONTHLY_DAY_OF_MONTH, monthlyAnchor)
            .putBoolean(KEY_NOTIFICATIONS_ENABLED, notificationsEnabled);

        if (WallpaperCache.isAllowedRemoteUrl(feedUrl)) {
            editor.putString(KEY_FEED_URL, feedUrl.trim());
        } else if (!prefs.contains(KEY_FEED_URL)) {
            editor.putString(KEY_FEED_URL, DEFAULT_FEED_URL);
        }

        if (bundledFeedJson != null && !bundledFeedJson.trim().isEmpty()) {
            editor.putString(KEY_BUNDLED_FEED_JSON, bundledFeedJson);
        }

        editor.apply();
    }

    public void recordSuccess(
        long timestampMs,
        int wallpaperId,
        String wallpaperTitle,
        String dateKey,
        String targetValue,
        String imageSource,
        String executionSource
    ) {
        prefs.edit()
            .putLong(KEY_LAST_ATTEMPT_AT, timestampMs)
            .putString(KEY_LAST_ATTEMPT_RESULT, "applied")
            .putLong(KEY_LAST_SUCCESS_AT, timestampMs)
            .putInt(KEY_LAST_APPLIED_WALLPAPER_ID, wallpaperId)
            .putString(KEY_LAST_APPLIED_WALLPAPER_TITLE, wallpaperTitle)
            .putString(KEY_LAST_APPLIED_DATE_KEY, dateKey)
            .putString(KEY_LAST_APPLIED_TARGET, targetValue)
            .putString(KEY_LAST_IMAGE_SOURCE, imageSource)
            .putString(KEY_LAST_EXECUTION_SOURCE, executionSource != null ? executionSource : "none")
            .remove(KEY_LAST_ERROR)
            .apply();
    }

    public void recordSkipped(long timestampMs, String resultCode, String executionSource, String note) {
        SharedPreferences.Editor editor = prefs.edit()
            .putLong(KEY_LAST_ATTEMPT_AT, timestampMs)
            .putString(KEY_LAST_ATTEMPT_RESULT, resultCode)
            .putString(KEY_LAST_EXECUTION_SOURCE, executionSource != null ? executionSource : "none");
        if (note != null && !note.trim().isEmpty()) {
            editor.putString(KEY_LAST_ERROR, note.trim());
        } else {
            editor.remove(KEY_LAST_ERROR);
        }
        editor.apply();
    }

    public void recordFailure(long timestampMs, String executionSource, String errorMessage) {
        prefs.edit()
            .putLong(KEY_LAST_ATTEMPT_AT, timestampMs)
            .putString(KEY_LAST_ATTEMPT_RESULT, "failed")
            .putString(KEY_LAST_EXECUTION_SOURCE, executionSource != null ? executionSource : "none")
            .putString(KEY_LAST_ERROR, errorMessage != null ? errorMessage : "Automatic wallpaper update failed.")
            .apply();
    }

    public void recordNotificationSent(int wallpaperId, String dateKey) {
        prefs.edit()
            .putInt(KEY_LAST_NOTIFIED_WALLPAPER_ID, wallpaperId)
            .putString(KEY_LAST_NOTIFIED_DATE_KEY, dateKey)
            .apply();
    }

    public String getCachedFeedJson(String expectedFeedUrl) {
        String storedUrl = prefs.getString(KEY_CACHED_FEED_URL, null);
        if (expectedFeedUrl == null || !expectedFeedUrl.equals(storedUrl)) {
            return null;
        }
        return prefs.getString(KEY_CACHED_FEED_JSON, null);
    }

    public String getCachedFeedEtag(String expectedFeedUrl) {
        String storedUrl = prefs.getString(KEY_CACHED_FEED_URL, null);
        if (expectedFeedUrl == null || !expectedFeedUrl.equals(storedUrl)) {
            return null;
        }
        return prefs.getString(KEY_CACHED_FEED_ETAG, null);
    }

    public void saveCachedFeed(String feedUrl, String jsonPayload, String etag, long fetchedAtMs) {
        SharedPreferences.Editor editor = prefs.edit()
            .putString(KEY_CACHED_FEED_URL, feedUrl)
            .putString(KEY_CACHED_FEED_JSON, jsonPayload)
            .putLong(KEY_CACHED_FEED_FETCHED_AT, fetchedAtMs);
        if (etag != null && !etag.trim().isEmpty()) {
            editor.putString(KEY_CACHED_FEED_ETAG, etag.trim());
        } else {
            editor.remove(KEY_CACHED_FEED_ETAG);
        }
        editor.apply();
    }

    public String getBundledFeedJson() {
        return prefs.getString(KEY_BUNDLED_FEED_JSON, null);
    }

    public static String normalizeFrequency(String value) {
        if ("weekly".equals(value)) return "weekly";
        if ("monthly".equals(value)) return "monthly";
        return "daily";
    }

    public static String normalizeUpdateTime(String value) {
        if (value == null) return "08:00";
        String trimmed = value.trim();
        if (!trimmed.matches("^\\d{2}:\\d{2}$")) return "08:00";
        int hour = Integer.parseInt(trimmed.substring(0, 2));
        int minute = Integer.parseInt(trimmed.substring(3, 5));
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return "08:00";
        return trimmed;
    }
}
