export const IMAGE_CACHE_NAME = "daily-wallpaper-images-v1";
export const MAX_CACHED_IMAGES = 60;

export function isRemoteImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" ||
      (parsed.protocol === "http:" &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1"))
    );
  } catch {
    return false;
  }
}

export function hasValidImageBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return true;
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return true;
  }
  return false;
}

export interface ImageCacheEnvironment {
  fetchImpl?: typeof fetch;
  openCache?: () => Promise<Cache | null>;
  maxEntries?: number;
}

async function defaultOpenCache(): Promise<Cache | null> {
  if (typeof caches === "undefined") return null;
  try {
    return await caches.open(IMAGE_CACHE_NAME);
  } catch {
    return null;
  }
}

export function createWallpaperImageCache(environment: ImageCacheEnvironment = {}) {
  const fetchImpl = environment.fetchImpl ?? fetch.bind(globalThis);
  const openCache = environment.openCache ?? defaultOpenCache;
  const maxEntries = environment.maxEntries ?? MAX_CACHED_IMAGES;
  const inFlight = new Map<string, Promise<Blob>>();

  const pruneCache = async (cache: Cache) => {
    try {
      const keys = await cache.keys();
      const excess = keys.length - maxEntries;
      if (excess <= 0) return;
      for (let i = 0; i < excess; i++) {
        await cache.delete(keys[i]);
      }
    } catch {
      // Cache cleanup is best-effort.
    }
  };

  const getFullResolutionBlob = async (imageUrl: string): Promise<Blob> => {
    if (!imageUrl) {
      throw new Error("No wallpaper image URL is available.");
    }

    const cache = isRemoteImageUrl(imageUrl) ? await openCache() : null;
    if (cache) {
      const cachedResponse = await cache.match(imageUrl);
      if (cachedResponse) {
        const cachedBlob = await cachedResponse.blob();
        const header = new Uint8Array(await cachedBlob.slice(0, 12).arrayBuffer());
        if (hasValidImageBytes(header)) {
          return cachedBlob;
        }
        // Evict corrupted cached entry before re-fetching.
        await cache.delete(imageUrl);
      }
    }

    const existing = inFlight.get(imageUrl);
    if (existing) return existing;

    const downloadPromise = (async () => {
      const response = await fetchImpl(imageUrl);
      if (!response.ok) {
        throw new Error(`Image request returned HTTP ${response.status}`);
      }
      const blob = await response.blob();
      if (blob.size === 0) {
        throw new Error("Downloaded wallpaper image was empty.");
      }
      const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      if (!hasValidImageBytes(header)) {
        throw new Error("Downloaded file is not a valid WebP, JPEG, or PNG image.");
      }

      if (cache) {
        try {
          await cache.put(
            imageUrl,
            new Response(blob, {
              headers: {
                "Content-Type": blob.type || "application/octet-stream",
              },
            }),
          );
          await pruneCache(cache);
        } catch {
          // Storage quota errors should not fail an already-downloaded image.
        }
      }
      return blob;
    })();

    inFlight.set(imageUrl, downloadPromise);
    try {
      return await downloadPromise;
    } finally {
      inFlight.delete(imageUrl);
    }
  };

  return {
    getFullResolutionBlob,
  };
}

export const wallpaperImageCache = createWallpaperImageCache();
