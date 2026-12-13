import { useSyncExternalStore } from "react";
import { localDateStore } from "@/lib/local-date-store";
import { LOCAL_WALLPAPERS } from "@/data/local-wallpapers";
import {
  createWallpaperFeedStore,
  type WallpaperFeedSnapshot,
} from "@/lib/remote-wallpaper-feed";
import {
  getAvailableWallpapers,
  type WallpaperRecord,
} from "@/lib/wallpaper";

const configuredFeedUrl =
  typeof import.meta.env?.VITE_WALLPAPER_FEED_URL === "string"
    ? import.meta.env.VITE_WALLPAPER_FEED_URL.trim() || null
    : null;

export const wallpaperFeedStore = createWallpaperFeedStore({
  feedUrl: configuredFeedUrl,
  bundledWallpapers: LOCAL_WALLPAPERS,
  storage: {
    getItem: (key) => (typeof window === "undefined" ? null : window.localStorage.getItem(key)),
    setItem: (key, value) => window.localStorage.setItem(key, value),
    removeItem: (key) => {
      if (typeof window !== "undefined") window.localStorage.removeItem(key);
    },
  },
  onResume: (callback) => {
    const onVisible = () => {
      if (document.visibilityState === "visible") callback();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", callback);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", callback);
    };
  },
});

export function useWallpaperFeedSnapshot(): WallpaperFeedSnapshot {
  return useSyncExternalStore(
    wallpaperFeedStore.subscribe,
    wallpaperFeedStore.getSnapshot,
  );
}

export function useWallpaperFeed(): {
  data: WallpaperRecord[];
  isLoading: boolean;
  error: unknown;
  source: WallpaperFeedSnapshot["source"];
  refresh: (options?: { force?: boolean }) => Promise<WallpaperFeedSnapshot>;
} {
  useSyncExternalStore(localDateStore.subscribe, localDateStore.getSnapshot);
  const feedSnapshot = useWallpaperFeedSnapshot();
  return {
    data: getAvailableWallpapers(
      feedSnapshot.wallpapers,
      localDateStore.getEffectiveDate(),
    ),
    isLoading: false,
    error: feedSnapshot.lastError,
    source: feedSnapshot.source,
    refresh: wallpaperFeedStore.refresh,
  };
}
