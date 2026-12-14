import { getLocalDateKey, selectWallpaperForDate, type WallpaperRecord } from "./wallpaper.ts";
import type { WallpaperTarget } from "./wallpaper-setting.ts";

export type UpdateFrequency = "daily" | "weekly" | "monthly";

export interface AutoWallpaperSettingsInput {
  autoUpdate: boolean;
  setHome: boolean;
  setLock: boolean;
  updateFrequency: UpdateFrequency;
  updateTime: string;
  notifications: boolean;
}

export interface AutoWallpaperStatus {
  enabled: boolean;
  target: WallpaperTarget | null;
  frequency: UpdateFrequency;
  updateTime: string;
  notificationsEnabled: boolean;
  feedUrl: string;
  jobState: string;
  devTestJobState: string;
  nextPlannedAt: number | null;
  lastAttemptAt: number | null;
  lastAttemptResult: string;
  lastSuccessAt: number | null;
  lastAppliedWallpaperId: number | null;
  lastAppliedWallpaperTitle: string | null;
  lastAppliedTarget: WallpaperTarget | null;
  lastImageSource: "network" | "cache" | "bundled" | "none";
  lastExecutionSource?: "alarm" | "workmanager_fallback" | "dev_manual" | "none";
  lastError: string | null;
}

export interface AutoWallpaperRunResult {
  applied: boolean;
  resultCode: string;
  wallpaperId: number | null;
  wallpaperTitle: string | null;
  target: WallpaperTarget | null;
  imageSource: "network" | "cache" | "bundled" | "none";
  executionSource?: "alarm" | "workmanager_fallback" | "dev_manual" | "none";
  notificationSent: boolean;
  error: string | null;
  status: AutoWallpaperStatus;
}

export interface AutoWallpaperTestScheduleResult {
  scheduled: boolean;
  delaySeconds: number;
  scheduledFor: number;
  status: AutoWallpaperStatus;
}

export function resolveWallpaperTarget(
  setHome: boolean,
  setLock: boolean,
): WallpaperTarget | null {
  if (setHome && setLock) return "both";
  if (setHome) return "home";
  if (setLock) return "lock";
  return null;
}

export function normalizeUpdateTime(value: string | null | undefined): string {
  if (typeof value !== "string") return "08:00";
  const trimmed = value.trim();
  if (!/^\d{2}:\d{2}$/.test(trimmed)) return "08:00";
  const [hour, minute] = trimmed.split(":").map(Number);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return "08:00";
  return trimmed;
}

export function normalizeFrequency(value: unknown): UpdateFrequency {
  if (value === "weekly" || value === "monthly") return value;
  return "daily";
}

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/**
 * Deterministic local-time next-run calculator matching Android's
 * WallpaperScheduleCalculator.java.
 *
 * - Daily: today at HH:MM if strictly in the future, else tomorrow at HH:MM.
 * - Weekly: next occurrence of weeklyDayOfWeek (0 = Sun .. 6 = Sat) at HH:MM strictly after now.
 * - Monthly: anchor day-of-month (1..31), clamped to the last day of shorter months
 *   (e.g. Jan 31 -> Feb 28/29 -> Mar 31 -> Apr 30), strictly after now.
 */
export function computeNextPlannedUpdateDate(options: {
  now?: Date;
  frequency: UpdateFrequency;
  updateTime: string;
  weeklyDayOfWeek?: number;
  monthlyDayOfMonth?: number;
}): Date {
  const now = options.now ? new Date(options.now.getTime()) : new Date();
  const frequency = normalizeFrequency(options.frequency);
  const [hour, minute] = normalizeUpdateTime(options.updateTime).split(":").map(Number);

  const candidate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    hour,
    minute,
    0,
    0,
  );

  if (frequency === "weekly") {
    const anchorDow =
      typeof options.weeklyDayOfWeek === "number" &&
      options.weeklyDayOfWeek >= 0 &&
      options.weeklyDayOfWeek <= 6
        ? options.weeklyDayOfWeek
        : now.getDay();
    const deltaDays = (anchorDow - now.getDay() + 7) % 7;
    if (deltaDays > 0) {
      candidate.setDate(candidate.getDate() + deltaDays);
      candidate.setHours(hour, minute, 0, 0);
    }
    if (candidate.getTime() <= now.getTime()) {
      candidate.setDate(candidate.getDate() + 7);
      candidate.setHours(hour, minute, 0, 0);
    }
    return candidate;
  }

  if (frequency === "monthly") {
    const anchorDom =
      typeof options.monthlyDayOfMonth === "number" &&
      options.monthlyDayOfMonth >= 1 &&
      options.monthlyDayOfMonth <= 31
        ? options.monthlyDayOfMonth
        : now.getDate();

    let year = now.getFullYear();
    let month = now.getMonth();
    const clampedCurrent = Math.min(anchorDom, daysInMonth(year, month));
    candidate.setFullYear(year, month, clampedCurrent);
    candidate.setHours(hour, minute, 0, 0);

    if (candidate.getTime() <= now.getTime()) {
      month += 1;
      if (month > 11) {
        month = 0;
        year += 1;
      }
      const clampedNext = Math.min(anchorDom, daysInMonth(year, month));
      candidate.setFullYear(year, month, clampedNext);
      candidate.setHours(hour, minute, 0, 0);
    }
    return candidate;
  }

  if (candidate.getTime() <= now.getTime()) {
    candidate.setDate(candidate.getDate() + 1);
    candidate.setHours(hour, minute, 0, 0);
  }
  return candidate;
}

export function formatPlannedUpdateTimestamp(timestampMs: number | null): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return "Not scheduled";
  const date = new Date(timestampMs);
  const datePart = date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
  });
  const timePart = date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${datePart} at ${timePart}`;
}

/**
 * Pure decision helper mirroring AutoWallpaperRunner.java for automated testing
 * of background selection, duplicate avoidance, and notification gating.
 */
export function planBackgroundWallpaperUpdate(input: {
  settings: AutoWallpaperSettingsInput;
  wallpapers: WallpaperRecord[];
  now?: Date;
  lastAppliedWallpaperId?: number | null;
  lastAppliedTarget?: WallpaperTarget | null;
  lastNotifiedWallpaperId?: number | null;
  lastNotifiedDateKey?: string | null;
  notificationPermissionGranted?: boolean;
  allowReapply?: boolean;
  isDevTest?: boolean;
}): {
  action: "apply" | "skip_disabled" | "skip_no_target" | "skip_no_eligible" | "skip_duplicate";
  wallpaper: WallpaperRecord | null;
  target: WallpaperTarget | null;
  shouldNotify: boolean;
  dateKey: string;
} {
  const now = input.now ?? new Date();
  const dateKey = getLocalDateKey(now);

  if (!input.isDevTest && !input.settings.autoUpdate) {
    return {
      action: "skip_disabled",
      wallpaper: null,
      target: null,
      shouldNotify: false,
      dateKey,
    };
  }

  const target = resolveWallpaperTarget(input.settings.setHome, input.settings.setLock);
  if (!target) {
    return {
      action: "skip_no_target",
      wallpaper: null,
      target: null,
      shouldNotify: false,
      dateKey,
    };
  }

  const selected = selectWallpaperForDate(input.wallpapers, now);
  if (!selected) {
    return {
      action: "skip_no_eligible",
      wallpaper: null,
      target,
      shouldNotify: false,
      dateKey,
    };
  }

  if (
    !input.allowReapply &&
    input.lastAppliedWallpaperId === selected.id &&
    input.lastAppliedTarget === target
  ) {
    return {
      action: "skip_duplicate",
      wallpaper: selected,
      target,
      shouldNotify: false,
      dateKey,
    };
  }

  const duplicateNotification =
    !input.isDevTest &&
    input.lastNotifiedWallpaperId === selected.id &&
    input.lastNotifiedDateKey === dateKey;

  const shouldNotify = Boolean(
    input.settings.autoUpdate &&
      input.settings.notifications &&
      input.notificationPermissionGranted &&
      !duplicateNotification,
  );

  return {
    action: "apply",
    wallpaper: selected,
    target,
    shouldNotify,
    dateKey,
  };
}
