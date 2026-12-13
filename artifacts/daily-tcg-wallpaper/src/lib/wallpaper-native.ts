import { Capacitor, registerPlugin } from "@capacitor/core";
import { createWallpaperSetter, type NativeWallpaperBridge } from "./wallpaper-setting";
import type {
  AutoWallpaperRunResult,
  AutoWallpaperStatus,
  AutoWallpaperTestScheduleResult,
} from "./auto-wallpaper-schedule";

export type { WallpaperTarget } from "./wallpaper-setting";

export interface NativeAutoWallpaperPlugin {
  syncAutoWallpaperSettings(options: {
    enabled: boolean;
    setHome: boolean;
    setLock: boolean;
    frequency: string;
    updateTime: string;
    notificationsEnabled: boolean;
    feedUrl: string;
    bundledFeedJson?: string;
  }): Promise<AutoWallpaperStatus>;
  getAutoWallpaperStatus(): Promise<AutoWallpaperStatus>;
  runAutoWallpaperNow(options?: { allowReapply?: boolean }): Promise<AutoWallpaperRunResult>;
  scheduleTestAutoWallpaper(options: {
    delaySeconds: number;
    allowReapply?: boolean;
  }): Promise<AutoWallpaperTestScheduleResult>;
  cancelTestAutoWallpaper(): Promise<AutoWallpaperStatus>;
}

export const NativeWallpaper = registerPlugin<
  NativeWallpaperBridge & NativeAutoWallpaperPlugin
>("NativeWallpaper");

export function isSetWallpaperSupported(): boolean {
  return Capacitor.getPlatform() === "android" &&
    Capacitor.isPluginAvailable("NativeWallpaper");
}

export const setWallpaper = createWallpaperSetter(NativeWallpaper, isSetWallpaperSupported);
