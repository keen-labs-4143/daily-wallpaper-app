import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  computeNextPlannedUpdateDate,
  formatPlannedUpdateTimestamp,
  normalizeFrequency,
  normalizeUpdateTime,
  planBackgroundWallpaperUpdate,
  resolveWallpaperTarget,
} from "../src/lib/auto-wallpaper-schedule.ts";
import { createLocalWallpaperFeed } from "../src/lib/wallpaper.ts";

const APP_ROOT = resolve(import.meta.dirname, "..");

const SAMPLE_FEED = createLocalWallpaperFeed(
  [
    {
      id: 101,
      title: "Earlier Release",
      description: "Published earlier.",
      imagePath: "wallpapers/void-between-stars.webp",
      dateAvailable: "2026-09-01",
      artist: "Studio",
      source: "Studio",
      credit: "Studio",
      collection: "Test",
      mood: "Dark",
      style: "Minimal",
      isPublished: true,
    },
    {
      id: 115,
      title: "Today Release",
      description: "Published today.",
      imagePath: "wallpapers/live-feed-test-115.webp",
      dateAvailable: "2026-12-13",
      artist: "Studio",
      source: "Studio",
      credit: "Studio",
      collection: "Test",
      mood: "Vibrant",
      style: "Holographic",
      isPublished: true,
    },
    {
      id: 116,
      title: "Unpublished Draft",
      description: "Must never be selected.",
      imagePath: "wallpapers/copper-dusk.webp",
      dateAvailable: "2026-12-13",
      artist: "Studio",
      source: "Studio",
      credit: "Studio",
      collection: "Test",
      mood: "Warm",
      style: "Gradient",
      isPublished: false,
    },
    {
      id: 117,
      title: "Future Release",
      description: "Scheduled for tomorrow.",
      imagePath: "wallpapers/arctic-signal.webp",
      dateAvailable: "2026-12-14",
      artist: "Studio",
      source: "Studio",
      credit: "Studio",
      collection: "Test",
      mood: "Cool",
      style: "Neon",
      isPublished: true,
    },
  ],
  "https://daily-wallpaper-app.pages.dev/",
);

test("daily scheduling selects today when time is ahead and tomorrow when time has passed", () => {
  const morning = new Date(2026, 11, 13, 7, 30, 0, 0);
  const nextSameDay = computeNextPlannedUpdateDate({
    now: morning,
    frequency: "daily",
    updateTime: "08:00",
  });
  assert.equal(nextSameDay.getFullYear(), 2026);
  assert.equal(nextSameDay.getMonth(), 11);
  assert.equal(nextSameDay.getDate(), 13);
  assert.equal(nextSameDay.getHours(), 8);
  assert.equal(nextSameDay.getMinutes(), 0);

  const afternoon = new Date(2026, 11, 13, 14, 0, 0, 0);
  const nextTomorrow = computeNextPlannedUpdateDate({
    now: afternoon,
    frequency: "daily",
    updateTime: "08:00",
  });
  assert.equal(nextTomorrow.getDate(), 14);
  assert.equal(nextTomorrow.getHours(), 8);
  assert.equal(nextTomorrow.getMinutes(), 0);

  const exactMatch = new Date(2026, 11, 13, 8, 0, 0, 0);
  const nextAfterExact = computeNextPlannedUpdateDate({
    now: exactMatch,
    frequency: "daily",
    updateTime: "08:00",
  });
  assert.equal(nextAfterExact.getDate(), 14);
});

test("weekly scheduling respects anchor weekday and advances 7 days once passed", () => {
  // Dec 13, 2026 is a Sunday (day 0).
  const sundayMorning = new Date(2026, 11, 13, 7, 0, 0, 0);
  const sameSunday = computeNextPlannedUpdateDate({
    now: sundayMorning,
    frequency: "weekly",
    updateTime: "09:15",
    weeklyDayOfWeek: 0,
  });
  assert.equal(sameSunday.getDate(), 13);
  assert.equal(sameSunday.getHours(), 9);
  assert.equal(sameSunday.getMinutes(), 15);

  const sundayEvening = new Date(2026, 11, 13, 19, 0, 0, 0);
  const nextSunday = computeNextPlannedUpdateDate({
    now: sundayEvening,
    frequency: "weekly",
    updateTime: "09:15",
    weeklyDayOfWeek: 0,
  });
  assert.equal(nextSunday.getDate(), 20);
  assert.equal(nextSunday.getDay(), 0);
  assert.equal(nextSunday.getHours(), 9);
  assert.equal(nextSunday.getMinutes(), 15);
});

test("monthly scheduling clamps anchor day 31 across shorter months and leap years", () => {
  // Jan 31, 2026 at 10:00 -> Feb 28, 2026 (non-leap year) at 08:00
  const jan31NonLeap = new Date(2026, 0, 31, 10, 0, 0, 0);
  const feb2026 = computeNextPlannedUpdateDate({
    now: jan31NonLeap,
    frequency: "monthly",
    updateTime: "08:00",
    monthlyDayOfMonth: 31,
  });
  assert.equal(feb2026.getFullYear(), 2026);
  assert.equal(feb2026.getMonth(), 1);
  assert.equal(feb2026.getDate(), 28);
  assert.equal(feb2026.getHours(), 8);

  // Jan 31, 2028 at 10:00 -> Feb 29, 2028 (leap year) at 08:00
  const jan31Leap = new Date(2028, 0, 31, 10, 0, 0, 0);
  const feb2028 = computeNextPlannedUpdateDate({
    now: jan31Leap,
    frequency: "monthly",
    updateTime: "08:00",
    monthlyDayOfMonth: 31,
  });
  assert.equal(feb2028.getFullYear(), 2028);
  assert.equal(feb2028.getMonth(), 1);
  assert.equal(feb2028.getDate(), 29);

  // Mar 31, 2026 at 10:00 -> Apr 30, 2026 at 08:00
  const mar31 = new Date(2026, 2, 31, 10, 0, 0, 0);
  const apr2026 = computeNextPlannedUpdateDate({
    now: mar31,
    frequency: "monthly",
    updateTime: "08:00",
    monthlyDayOfMonth: 31,
  });
  assert.equal(apr2026.getMonth(), 3);
  assert.equal(apr2026.getDate(), 30);

  // Dec 31, 2026 -> rolls cleanly into Jan 31, 2027
  const dec31 = new Date(2026, 11, 31, 10, 0, 0, 0);
  const jan2027 = computeNextPlannedUpdateDate({
    now: dec31,
    frequency: "monthly",
    updateTime: "08:00",
    monthlyDayOfMonth: 31,
  });
  assert.equal(jan2027.getFullYear(), 2027);
  assert.equal(jan2027.getMonth(), 0);
  assert.equal(jan2027.getDate(), 31);
});

test("wall-clock update time stays preserved across DST spring-forward boundary", () => {
  // Day before US DST spring-forward (Mar 7, 2026 -> Mar 8, 2026)
  const beforeDst = new Date(2026, 2, 7, 20, 0, 0, 0);
  const nextMorning = computeNextPlannedUpdateDate({
    now: beforeDst,
    frequency: "daily",
    updateTime: "08:30",
  });
  assert.equal(nextMorning.getDate(), 8);
  assert.equal(nextMorning.getHours(), 8);
  assert.equal(nextMorning.getMinutes(), 30);
});

test("settings target derivation and input normalization handle all combinations", () => {
  assert.equal(resolveWallpaperTarget(true, true), "both");
  assert.equal(resolveWallpaperTarget(true, false), "home");
  assert.equal(resolveWallpaperTarget(false, true), "lock");
  assert.equal(resolveWallpaperTarget(false, false), null);

  assert.equal(normalizeUpdateTime("09:45"), "09:45");
  assert.equal(normalizeUpdateTime("25:99"), "08:00");
  assert.equal(normalizeUpdateTime("invalid"), "08:00");

  assert.equal(normalizeFrequency("daily"), "daily");
  assert.equal(normalizeFrequency("weekly"), "weekly");
  assert.equal(normalizeFrequency("monthly"), "monthly");
  assert.equal(normalizeFrequency("hourly"), "daily");

  assert.equal(formatPlannedUpdateTimestamp(null), "Not scheduled");
});

test("background selection ignores unpublished/future records, avoids duplicate applications, and gates notifications", () => {
  const dec13 = new Date(2026, 11, 13, 8, 5, 0, 0);
  const baseSettings = {
    autoUpdate: true,
    setHome: true,
    setLock: false,
    updateFrequency: "daily",
    updateTime: "08:00",
    notifications: true,
  };

  // Selects published today record (115), ignores unpublished (116) and future (117).
  const firstRun = planBackgroundWallpaperUpdate({
    settings: baseSettings,
    wallpapers: SAMPLE_FEED,
    now: dec13,
    notificationPermissionGranted: true,
  });
  assert.equal(firstRun.action, "apply");
  assert.equal(firstRun.wallpaper?.id, 115);
  assert.equal(firstRun.target, "home");
  assert.equal(firstRun.shouldNotify, true);

  // Re-running with same wallpaper ID and same target skips duplicate change & notification.
  const duplicateRun = planBackgroundWallpaperUpdate({
    settings: baseSettings,
    wallpapers: SAMPLE_FEED,
    now: dec13,
    lastAppliedWallpaperId: 115,
    lastAppliedTarget: "home",
    notificationPermissionGranted: true,
  });
  assert.equal(duplicateRun.action, "skip_duplicate");
  assert.equal(duplicateRun.shouldNotify, false);

  // Changing destination from home -> both allows applying 115 to the new target.
  const newTargetRun = planBackgroundWallpaperUpdate({
    settings: { ...baseSettings, setLock: true },
    wallpapers: SAMPLE_FEED,
    now: dec13,
    lastAppliedWallpaperId: 115,
    lastAppliedTarget: "home",
    lastNotifiedWallpaperId: 115,
    lastNotifiedDateKey: "2026-12-13",
    notificationPermissionGranted: true,
  });
  assert.equal(newTargetRun.action, "apply");
  assert.equal(newTargetRun.target, "both");
  assert.equal(newTargetRun.shouldNotify, false, "duplicate same-day notification suppressed");

  // Disabled auto-updates never apply and never notify.
  const disabledRun = planBackgroundWallpaperUpdate({
    settings: { ...baseSettings, autoUpdate: false },
    wallpapers: SAMPLE_FEED,
    now: dec13,
    notificationPermissionGranted: true,
  });
  assert.equal(disabledRun.action, "skip_disabled");
  assert.equal(disabledRun.shouldNotify, false);

  // Notifications stay off when permission is denied or notifications setting is false.
  const noPermissionRun = planBackgroundWallpaperUpdate({
    settings: baseSettings,
    wallpapers: SAMPLE_FEED,
    now: dec13,
    notificationPermissionGranted: false,
  });
  assert.equal(noPermissionRun.action, "apply");
  assert.equal(noPermissionRun.shouldNotify, false);

  // No destination selected skips cleanly.
  const noTargetRun = planBackgroundWallpaperUpdate({
    settings: { ...baseSettings, setHome: false, setLock: false },
    wallpapers: SAMPLE_FEED,
    now: dec13,
    notificationPermissionGranted: true,
  });
  assert.equal(noTargetRun.action, "skip_no_target");
  assert.equal(noTargetRun.shouldNotify, false);

  // Date before any release skips cleanly with no eligible wallpaper.
  const tooEarlyRun = planBackgroundWallpaperUpdate({
    settings: baseSettings,
    wallpapers: SAMPLE_FEED,
    now: new Date(2026, 7, 1, 8, 0, 0, 0),
    notificationPermissionGranted: true,
  });
  assert.equal(tooEarlyRun.action, "skip_no_eligible");
  assert.equal(tooEarlyRun.shouldNotify, false);
});

test("Android native architecture enforces unique WorkManager jobs, offline support, and Play-safe permissions", () => {
  const manifest = readFileSync(
    resolve(APP_ROOT, "android/app/src/main/AndroidManifest.xml"),
    "utf8",
  );
  assert.match(manifest, /RECEIVE_BOOT_COMPLETED/);
  assert.match(manifest, /POST_NOTIFICATIONS/);
  assert.match(manifest, /WallpaperScheduleReceiver/);
  assert.match(manifest, /WallpaperAlarmReceiver/);
  assert.doesNotMatch(manifest, /SCHEDULE_EXACT_ALARM/);
  assert.doesNotMatch(manifest, /USE_EXACT_ALARM/);
  assert.doesNotMatch(manifest, /REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/);

  const scheduler = readFileSync(
    resolve(APP_ROOT, "android/app/src/main/java/com/dailytcgwallpaper/app/AutoWallpaperScheduler.java"),
    "utf8",
  );
  assert.match(scheduler, /setAndAllowWhileIdle/);
  assert.match(scheduler, /alarmManager\.cancel\(/, "must cancel scheduled alarms when disabled");
  assert.match(scheduler, /ExistingWorkPolicy\.REPLACE/);
  assert.match(scheduler, /PRODUCTION_WORK_NAME = "daily_wallpaper_auto_update"/);
  assert.match(scheduler, /DEV_TEST_WORK_NAME = "daily_wallpaper_dev_test_update"/);
  assert.doesNotMatch(scheduler, /setExactAndAllowWhileIdle/, "must not use restricted exact alarms");
  assert.doesNotMatch(scheduler, /setRequiredNetworkType/, "offline cached updates must not require network constraint");

  const alarmReceiver = readFileSync(
    resolve(APP_ROOT, "android/app/src/main/java/com/dailytcgwallpaper/app/WallpaperAlarmReceiver.java"),
    "utf8",
  );
  assert.match(alarmReceiver, /goAsync\(\)/, "receiver must stay lightweight and run off main thread");
  assert.match(alarmReceiver, /enqueueWorkManagerFallback/, "receiver must delegate network/retries to WorkManager");

  const runner = readFileSync(
    resolve(APP_ROOT, "android/app/src/main/java/com/dailytcgwallpaper/app/AutoWallpaperRunner.java"),
    "utf8",
  );
  assert.match(runner, /synchronized \(RUN_LOCK\)/, "must serialize alarm and WorkManager execution");
  assert.match(runner, /new WallpaperService\(/, "must reuse existing WallpaperService");
  assert.match(runner, /getCachedIfValid\(/, "must prefer cached full-res file offline");
  assert.match(runner, /precacheNextUpcoming\(/, "must pre-cache only next upcoming wallpaper");
});
