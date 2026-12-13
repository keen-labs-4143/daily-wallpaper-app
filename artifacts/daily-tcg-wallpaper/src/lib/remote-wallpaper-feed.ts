import { createLocalWallpaperFeed, type WallpaperRecord } from "./wallpaper.ts";

export const HOSTED_FEED_CACHE_KEY = "daily-wallpaper:hosted-feed-cache:v1";
export const DEFAULT_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

export type WallpaperFeedSource = "remote" | "cached" | "bundled";

export interface WallpaperFeedSnapshot {
  wallpapers: WallpaperRecord[];
  source: WallpaperFeedSource;
  feedUrl: string | null;
  lastSyncedAt: number | null;
  lastError: string | null;
  isRefreshing: boolean;
}

interface StoredFeedCache {
  feedUrl: string;
  etag: string | null;
  fetchedAt: number;
  records: unknown[];
}

export interface WallpaperFeedStoreEnvironment {
  feedUrl: string | null;
  bundledWallpapers: WallpaperRecord[];
  fetchImpl?: typeof fetch;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  now?: () => number;
  onResume?: (callback: () => void) => () => void;
  minRefreshIntervalMs?: number;
}

export function isValidHostedFeedUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return true;
    // Allow localhost HTTP only for local testing.
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function resolveFeedBaseUrl(feedUrl: string): string {
  const parsed = new URL(feedUrl);
  const path = parsed.pathname;
  const directoryPath = path.endsWith("/")
    ? path
    : path.slice(0, path.lastIndexOf("/") + 1);
  return `${parsed.origin}${directoryPath}`;
}

export function parseHostedFeedPayload(
  payload: unknown,
  feedUrl: string,
): WallpaperRecord[] | null {
  if (!Array.isArray(payload)) return null;
  const baseUrl = resolveFeedBaseUrl(feedUrl);
  const normalized = createLocalWallpaperFeed(payload, baseUrl).filter(
    (record) => record.isPublished === true,
  );
  // Require at least one valid published record so a broken or empty remote
  // payload never wipes out a working cached or bundled catalog.
  return normalized.length > 0 ? normalized : null;
}

function readCachedFeed(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined,
  expectedFeedUrl: string | null,
): { wallpapers: WallpaperRecord[]; etag: string | null; fetchedAt: number } | null {
  if (!storage || !expectedFeedUrl) return null;
  try {
    const raw = storage.getItem(HOSTED_FEED_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredFeedCache>;
    if (parsed.feedUrl !== expectedFeedUrl || !Array.isArray(parsed.records)) {
      return null;
    }
    const wallpapers = parseHostedFeedPayload(parsed.records, expectedFeedUrl);
    if (!wallpapers) return null;
    return {
      wallpapers,
      etag: typeof parsed.etag === "string" ? parsed.etag : null,
      fetchedAt: typeof parsed.fetchedAt === "number" ? parsed.fetchedAt : 0,
    };
  } catch {
    return null;
  }
}

function writeCachedFeed(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined,
  payload: StoredFeedCache,
): void {
  if (!storage) return;
  try {
    storage.setItem(HOSTED_FEED_CACHE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.warn("[feed] Could not persist hosted feed cache", error);
  }
}

export function createWallpaperFeedStore(environment: WallpaperFeedStoreEnvironment) {
  const feedUrl = isValidHostedFeedUrl(environment.feedUrl)
    ? environment.feedUrl.trim()
    : null;
  const bundled = environment.bundledWallpapers;
  const fetchImpl = environment.fetchImpl ?? (typeof fetch === "function" ? fetch.bind(globalThis) : undefined);
  const now = environment.now ?? (() => Date.now());
  const minRefreshIntervalMs = environment.minRefreshIntervalMs ?? DEFAULT_REFRESH_INTERVAL_MS;

  const cached = readCachedFeed(environment.storage, feedUrl);
  let etag: string | null = cached?.etag ?? null;
  let lastAttemptAt = 0;
  let inFlight: Promise<WallpaperFeedSnapshot> | null = null;
  let removeResumeListener: (() => void) | undefined;
  const listeners = new Set<() => void>();

  let snapshot: WallpaperFeedSnapshot = cached
    ? {
        wallpapers: cached.wallpapers,
        source: "cached",
        feedUrl,
        lastSyncedAt: cached.fetchedAt || null,
        lastError: null,
        isRefreshing: false,
      }
    : {
        wallpapers: bundled,
        source: "bundled",
        feedUrl,
        lastSyncedAt: null,
        lastError: null,
        isRefreshing: false,
      };

  const emit = (next: WallpaperFeedSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  const refresh = async (options: { force?: boolean } = {}): Promise<WallpaperFeedSnapshot> => {
    if (!feedUrl || !fetchImpl) {
      return snapshot;
    }
    if (inFlight) return inFlight;

    const currentTime = now();
    if (!options.force && lastAttemptAt > 0 && currentTime - lastAttemptAt < minRefreshIntervalMs) {
      return snapshot;
    }

    lastAttemptAt = currentTime;
    emit({ ...snapshot, isRefreshing: true });

    inFlight = (async () => {
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timeoutId = controller
        ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
        : undefined;

      try {
        const headers: Record<string, string> = { Accept: "application/json" };
        if (etag) headers["If-None-Match"] = etag;

        const response = await fetchImpl(feedUrl, {
          method: "GET",
          headers,
          cache: "no-cache",
          signal: controller?.signal,
        });

        if (response.status === 304) {
          const syncedAt = now();
          emit({
            ...snapshot,
            source: snapshot.source === "bundled" ? "bundled" : "remote",
            lastSyncedAt: syncedAt,
            lastError: null,
            isRefreshing: false,
          });
          return snapshot;
        }

        if (!response.ok) {
          throw new Error(`Hosted feed returned HTTP ${response.status}.`);
        }

        const rawJson: unknown = await response.json();
        const validated = parseHostedFeedPayload(rawJson, feedUrl);
        if (!validated) {
          throw new Error("Hosted feed JSON failed validation.");
        }

        const nextEtag = response.headers?.get?.("etag") ?? etag;
        const syncedAt = now();
        etag = nextEtag;

        // Persist only the validated published records; never overwrite cache with bad data.
        writeCachedFeed(environment.storage, {
          feedUrl,
          etag: nextEtag,
          fetchedAt: syncedAt,
          records: (rawJson as unknown[]).filter(
            (item) =>
              item !== null &&
              typeof item === "object" &&
              (item as { isPublished?: unknown }).isPublished === true,
          ),
        });

        emit({
          wallpapers: validated,
          source: "remote",
          feedUrl,
          lastSyncedAt: syncedAt,
          lastError: null,
          isRefreshing: false,
        });
        return snapshot;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not load hosted feed.";
        console.warn("[feed] Remote refresh failed; keeping fallback catalog.", { message });
        emit({
          ...snapshot,
          lastError: message,
          isRefreshing: false,
        });
        return snapshot;
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
        inFlight = null;
      }
    })();

    return inFlight;
  };

  return {
    getSnapshot: () => snapshot,
    getWallpapers: () => snapshot.wallpapers,
    refresh,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) {
        if (environment.onResume) {
          removeResumeListener = environment.onResume(() => {
            void refresh();
          });
        }
        void refresh();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          removeResumeListener?.();
          removeResumeListener = undefined;
        }
      };
    },
  };
}
