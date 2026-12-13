package com.dailytcgwallpaper.app;

import java.util.Calendar;
import java.util.TimeZone;

/**
 * Deterministic local-time schedule calculator for daily, weekly, and monthly updates.
 * Handles local time zones, daylight saving transitions, and shorter months
 * (for example, anchor day 31 clamps to Feb 28/29 or Apr 30).
 */
public final class WallpaperScheduleCalculator {
    private WallpaperScheduleCalculator() {}

    public static long computeNextRunAtMillis(
        long nowMillis,
        TimeZone timeZone,
        String frequency,
        String updateTime,
        int weeklyDayOfWeek,
        int monthlyDayOfMonth
    ) {
        TimeZone tz = timeZone != null ? timeZone : TimeZone.getDefault();
        String normalizedFrequency = AutoWallpaperPreferences.normalizeFrequency(frequency);
        String normalizedTime = AutoWallpaperPreferences.normalizeUpdateTime(updateTime);
        int hour = Integer.parseInt(normalizedTime.substring(0, 2));
        int minute = Integer.parseInt(normalizedTime.substring(3, 5));

        Calendar candidate = Calendar.getInstance(tz);
        candidate.setTimeInMillis(nowMillis);
        candidate.set(Calendar.SECOND, 0);
        candidate.set(Calendar.MILLISECOND, 0);
        candidate.set(Calendar.HOUR_OF_DAY, hour);
        candidate.set(Calendar.MINUTE, minute);

        if ("weekly".equals(normalizedFrequency)) {
            int anchorDow = (weeklyDayOfWeek >= Calendar.SUNDAY && weeklyDayOfWeek <= Calendar.SATURDAY)
                ? weeklyDayOfWeek
                : candidate.get(Calendar.DAY_OF_WEEK);
            int currentDow = candidate.get(Calendar.DAY_OF_WEEK);
            int deltaDays = (anchorDow - currentDow + 7) % 7;
            if (deltaDays > 0) {
                candidate.add(Calendar.DAY_OF_MONTH, deltaDays);
            }
            // Re-apply local wall-clock time after calendar day adjustment for DST safety.
            candidate.set(Calendar.HOUR_OF_DAY, hour);
            candidate.set(Calendar.MINUTE, minute);
            if (candidate.getTimeInMillis() <= nowMillis) {
                candidate.add(Calendar.DAY_OF_MONTH, 7);
                candidate.set(Calendar.HOUR_OF_DAY, hour);
                candidate.set(Calendar.MINUTE, minute);
            }
            return candidate.getTimeInMillis();
        }

        if ("monthly".equals(normalizedFrequency)) {
            int anchorDom = Math.max(1, Math.min(31, monthlyDayOfMonth));
            int year = candidate.get(Calendar.YEAR);
            int month = candidate.get(Calendar.MONTH);
            setClampedMonthDay(candidate, year, month, anchorDom, hour, minute);
            if (candidate.getTimeInMillis() <= nowMillis) {
                month += 1;
                if (month > Calendar.DECEMBER) {
                    month = Calendar.JANUARY;
                    year += 1;
                }
                setClampedMonthDay(candidate, year, month, anchorDom, hour, minute);
            }
            return candidate.getTimeInMillis();
        }

        // Daily
        if (candidate.getTimeInMillis() <= nowMillis) {
            candidate.add(Calendar.DAY_OF_MONTH, 1);
            candidate.set(Calendar.HOUR_OF_DAY, hour);
            candidate.set(Calendar.MINUTE, minute);
        }
        return candidate.getTimeInMillis();
    }

    private static void setClampedMonthDay(
        Calendar calendar,
        int year,
        int month,
        int anchorDayOfMonth,
        int hour,
        int minute
    ) {
        calendar.set(Calendar.DAY_OF_MONTH, 1);
        calendar.set(Calendar.YEAR, year);
        calendar.set(Calendar.MONTH, month);
        int maxDay = calendar.getActualMaximum(Calendar.DAY_OF_MONTH);
        calendar.set(Calendar.DAY_OF_MONTH, Math.min(anchorDayOfMonth, maxDay));
        calendar.set(Calendar.HOUR_OF_DAY, hour);
        calendar.set(Calendar.MINUTE, minute);
        calendar.set(Calendar.SECOND, 0);
        calendar.set(Calendar.MILLISECOND, 0);
    }
}
