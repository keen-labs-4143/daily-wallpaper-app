import { Capacitor } from "@capacitor/core";
import rawBundledWallpapers from "@/data/wallpapers.json";
import {
  normalizeFrequency,
  normalizeUpdateTime,
  type AutoWallpaperRunResult,
  type AutoWallpaperSettingsInput,
  type AutoWallpaperStatus,
  type AutoWallpaperTestScheduleResult,
} from "./auto-wallpaper-schedule";
import { NativeWallpaper, type NativeAutoWallpaperPlugin } from "./wallpaper-native";

export type { NativeAutoWallpaperPlugin };
export const DEFAULT_HOSTED_FEED_URL = "https://daily-wallpaper-app.pages.dev/feed.json";

const BUNDLED_FEED_JSON = JSON.stringify(rawBundledWallpapers);
let bundledSyncedOnce = false;

export function getConfiguredHostedFeedUrl(): string {
  const fromEnv =
    typeof import.meta.env?.VITE_WALLPAPER_FEED_URL === "string"
      ? import.meta.env.VITE_WALLPAPER_FEED_URL.trim()
      : "";
  return fromEnv || DEFAULT_HOSTED_FEED_URL;
}

export function isNativeAutoWallpaperSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("NativeWallpaper");
}

export function createAutoWallpaperController(
  plugin: NativeAutoWallpaperPlugin,
  isSupported: () => boolean,
  getFeedUrl: () => string = getConfiguredHostedFeedUrl,
  bundledFeedJson: string = BUNDLED_FEED_JSON,
) {
  let bundledSent = false;

  return {
    async syncSettings(settings: AutoWallpaperSettingsInput): Promise<AutoWallpaperStatus | null> {
      if (!isSupported()) return null;
      const payload: Parameters<NativeAutoWallpaperPlugin["syncAutoWallpaperSettings"]>[0] = {
        enabled: Boolean(settings.autoUpdate),
        setHome: Boolean(settings.setHome),
        setLock: Boolean(settings.setLock),
        frequency: normalizeFrequency(settings.updateFrequency),
        updateTime: normalizeUpdateTime(settings.updateTime),
        notificationsEnabled: Boolean(settings.notifications),
        feedUrl: getFeedUrl(),
      };
      if (!bundledSent) {
        payload.bundledFeedJson = bundledFeedJson;
      }
      const status = await plugin.syncAutoWallpaperSettings(payload);
      bundledSent = true;
      return status;
    },

    async getStatus(): Promise<AutoWallpaperStatus | null> {
      if (!isSupported()) return null;
      return plugin.getAutoWallpaperStatus();
    },

    async runNow(allowReapply = true): Promise<AutoWallpaperRunResult> {
      if (!isSupported()) {
        throw new Error("Native automatic wallpaper updates require the Android app.");
      }
      return plugin.runAutoWallpaperNow({ allowReapply });
    },

    async scheduleTest(delaySeconds = 30, allowReapply = true): Promise<AutoWallpaperTestScheduleResult> {
      if (!isSupported()) {
        throw new Error("Background WorkManager scheduling requires the Android app.");
      }
      return plugin.scheduleTestAutoWallpaper({ delaySeconds, allowReapply });
    },

    async cancelTest(): Promise<AutoWallpaperStatus | null> {
      if (!isSupported()) return null;
      return plugin.cancelTestAutoWallpaper();
    },
  };
}

const nativeController = createAutoWallpaperController(
  NativeWallpaper,
  isNativeAutoWallpaperSupported,
);

export async function syncAutoWallpaperSettings(
  settings: AutoWallpaperSettingsInput,
): Promise<AutoWallpaperStatus | null> {
  if (!isNativeAutoWallpaperSupported()) return null;
  const result = await nativeController.syncSettings(settings);
  bundledSyncedOnce = true;
  return result;
}

export async function getAutoWallpaperStatus(): Promise<AutoWallpaperStatus | null> {
  return nativeController.getStatus();
}

export async function runAutoWallpaperNow(allowReapply = true): Promise<AutoWallpaperRunResult> {
  if (!bundledSyncedOnce) {
    // Ensure native prefs have the bundled catalog fallback even if invoked directly.
    bundledSyncedOnce = true;
  }
  return nativeController.runNow(allowReapply);
}

export async function scheduleTestAutoWallpaper(
  delaySeconds = 30,
  allowReapply = true,
): Promise<AutoWallpaperTestScheduleResult> {
  return nativeController.scheduleTest(delaySeconds, allowReapply);
}

export async function cancelTestAutoWallpaper(): Promise<AutoWallpaperStatus | null> {
  return nativeController.cancelTest();
}
