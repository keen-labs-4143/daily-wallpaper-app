import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  createWallpaperFeedStore,
  HOSTED_FEED_CACHE_KEY,
  isValidHostedFeedUrl,
  resolveFeedBaseUrl,
} from "../src/lib/remote-wallpaper-feed.ts";
import {
  createWallpaperImageCache,
  hasValidImageBytes,
} from "../src/lib/image-cache.ts";
import { createWallpaperSetter } from "../src/lib/wallpaper-setting.ts";
import { createLocalWallpaperFeed, getAvailableWallpapers, selectWallpaperForDate } from "../src/lib/wallpaper.ts";
import { createLocalDateStore } from "../src/lib/local-date-store.ts";
import { prepareHostedFeed } from "../scripts/prepare-hosted-feed.mjs";

const appRoot = resolve(import.meta.dirname, "..");
const realRawFeed = JSON.parse(readFileSync(resolve(appRoot, "src/data/wallpapers.json"), "utf8"));
const bundledFeed = createLocalWallpaperFeed(realRawFeed, "/");
const FEED_URL = "https://daily-wallpaper-feed.pages.dev/feed.json";

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
  };
}

function makeRecord(id, dateAvailable, overrides = {}) {
  return {
    id,
    title: `Hosted Wallpaper ${id}`,
    description: `Hosted description ${id}`,
    imagePath: `wallpapers/hosted-${id}.webp`,
    dateAvailable,
    artist: "Studio Artist",
    source: "Hosted Studio",
    credit: "Curated by Hosted Studio",
    collection: "Monthly Drop",
    mood: "Calm",
    style: "Illustration",
    isPublished: true,
    ...overrides,
  };
}

function mockCacheApi() {
  const entries = new Map();
  return {
    entries,
    async match(url) {
      const res = entries.get(url);
      return res ? res.clone() : undefined;
    },
    async put(url, response) {
      entries.set(url, response.clone());
    },
    async delete(url) {
      return entries.delete(url);
    },
    async keys() {
      return [...entries.keys()];
    },
  };
}

test("hosted feed URL validation enforces HTTPS (allowing only localhost HTTP)", () => {
  assert.equal(isValidHostedFeedUrl("https://daily-wallpaper-feed.pages.dev/feed.json"), true);
  assert.equal(isValidHostedFeedUrl("http://localhost:8788/feed.json"), true);
  assert.equal(isValidHostedFeedUrl("http://127.0.0.1:8788/feed.json"), true);
  assert.equal(isValidHostedFeedUrl("http://example.com/feed.json"), false);
  assert.equal(isValidHostedFeedUrl(""), false);
  assert.equal(isValidHostedFeedUrl(null), false);
  assert.equal(resolveFeedBaseUrl(FEED_URL), "https://daily-wallpaper-feed.pages.dev/");
});

test("remote feed fetches over HTTPS, resolves image URLs, filters drafts, and respects ETag/throttling", async () => {
  const storage = memoryStorage();
  let nowMs = 1_000_000;
  let fetchCalls = 0;
  const seenHeaders = [];

  const remotePayload = [
    ...realRawFeed,
    makeRecord(201, "2026-09-15"),
    makeRecord(202, "2026-09-16", { isPublished: false }),
    makeRecord(203, "2026-09-20"),
  ];

  const store = createWallpaperFeedStore({
    feedUrl: FEED_URL,
    bundledWallpapers: bundledFeed,
    storage,
    now: () => nowMs,
    minRefreshIntervalMs: 60_000,
    fetchImpl: async (_url, init) => {
      fetchCalls++;
      seenHeaders.push(init?.headers ?? {});
      if (fetchCalls === 1) {
        return new Response(JSON.stringify(remotePayload), {
          status: 200,
          headers: { etag: '"v1"' },
        });
      }
      return new Response(null, { status: 304 });
    },
  });

  // Starts immediately with bundled fallback before first network fetch
  assert.equal(store.getSnapshot().source, "bundled");
  assert.equal(store.getWallpapers().length, bundledFeed.length);

  const afterFirst = await store.refresh();
  assert.equal(fetchCalls, 1);
  assert.equal(afterFirst.source, "remote");
  // Draft record 202 must be excluded even if present in remote JSON
  assert.equal(afterFirst.wallpapers.length, bundledFeed.length + 2);
  assert.equal(afterFirst.wallpapers.some((w) => w.id === 202), false);

  const hosted201 = afterFirst.wallpapers.find((w) => w.id === 201);
  assert.equal(hosted201?.imageUrl, "https://daily-wallpaper-feed.pages.dev/wallpapers/hosted-201.webp");

  // Publication-date selection + developer override work on hosted feed
  const dateStore = createLocalDateStore({
    now: () => new Date("2026-09-15T12:00:00"),
    setTimer: () => 1,
    clearTimer: () => {},
    onResume: () => () => {},
  }, true);
  assert.equal(selectWallpaperForDate(afterFirst.wallpapers, dateStore.getEffectiveDate())?.id, 201);
  // Future-dated 203 (Sept 20) must stay hidden on Sept 15
  assert.equal(getAvailableWallpapers(afterFirst.wallpapers, dateStore.getEffectiveDate()).some((w) => w.id === 203), false);
  dateStore.setOverride("2026-09-20");
  assert.equal(selectWallpaperForDate(afterFirst.wallpapers, dateStore.getEffectiveDate())?.id, 203);

  // Favorites lookup by stable ID works seamlessly across bundled + hosted records
  const byId = new Map(afterFirst.wallpapers.map((w) => [w.id, w]));
  assert.equal(byId.get(101)?.title, "Void Between Stars");
  assert.equal(byId.get(201)?.title, "Hosted Wallpaper 201");

  // Throttling prevents redundant requests inside minRefreshIntervalMs
  nowMs += 10_000;
  await store.refresh();
  assert.equal(fetchCalls, 1);

  // After interval elapses, conditional request sends If-None-Match and handles 304 cleanly
  nowMs += 60_000;
  const afterNotModified = await store.refresh();
  assert.equal(fetchCalls, 2);
  assert.equal(seenHeaders[1]["If-None-Match"], '"v1"');
  assert.equal(afterNotModified.source, "remote");
  assert.equal(afterNotModified.lastError, null);
});

test("3-tier offline fallback preserves cached hosted feed on network/JSON failure and falls back to bundled when uncached", async () => {
  // Tier 3: no cache + network failure -> bundled 14 wallpapers
  const uncachedStore = createWallpaperFeedStore({
    feedUrl: FEED_URL,
    bundledWallpapers: bundledFeed,
    storage: memoryStorage(),
    fetchImpl: async () => { throw new Error("Offline"); },
  });
  await uncachedStore.refresh({ force: true });
  assert.equal(uncachedStore.getSnapshot().source, "bundled");
  assert.equal(uncachedStore.getWallpapers().length, bundledFeed.length);

  // Seed a valid cached hosted feed
  const storage = memoryStorage({
    [HOSTED_FEED_CACHE_KEY]: JSON.stringify({
      feedUrl: FEED_URL,
      etag: '"cached-v1"',
      fetchedAt: 500_000,
      records: [...realRawFeed, makeRecord(301, "2026-09-15")],
    }),
  });

  // Tier 2: starts from cached hosted feed, and invalid remote JSON must NOT overwrite it
  const cachedStore = createWallpaperFeedStore({
    feedUrl: FEED_URL,
    bundledWallpapers: bundledFeed,
    storage,
    fetchImpl: async () => new Response(JSON.stringify({ broken: true }), { status: 200 }),
  });
  assert.equal(cachedStore.getSnapshot().source, "cached");
  assert.equal(cachedStore.getWallpapers().length, bundledFeed.length + 1);
  assert.ok(cachedStore.getWallpapers().some((w) => w.id === 301));

  await cachedStore.refresh({ force: true });
  assert.equal(cachedStore.getSnapshot().source, "cached");
  assert.equal(cachedStore.getWallpapers().length, bundledFeed.length + 1);
  assert.ok(cachedStore.getSnapshot().lastError?.includes("failed validation"));
  // Verify storage was not corrupted
  const stillCached = JSON.parse(storage.getItem(HOSTED_FEED_CACHE_KEY));
  assert.equal(stillCached.records.length, bundledFeed.length + 1);
});

test("image cache validates magic bytes, deduplicates downloads, serves offline cache, and enforces maxEntries", async () => {
  const validWebp = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  ]);
  const invalidBytes = new TextEncoder().encode("<html>502 Bad Gateway</html>");
  assert.equal(hasValidImageBytes(validWebp), true);
  assert.equal(hasValidImageBytes(invalidBytes), false);

  const cache = mockCacheApi();
  let downloads = 0;
  let failNext = false;

  const imageCache = createWallpaperImageCache({
    openCache: async () => cache,
    maxEntries: 2,
    fetchImpl: async (url) => {
      downloads++;
      if (failNext) throw new Error("Offline");
      if (String(url).includes("corrupt")) {
        return new Response(invalidBytes, { status: 200 });
      }
      return new Response(validWebp, { status: 200, headers: { "Content-Type": "image/webp" } });
    },
  });

  // First download fetches and caches
  const url1 = "https://daily-wallpaper-feed.pages.dev/wallpapers/w1.webp";
  const blob1 = await imageCache.getFullResolutionBlob(url1);
  assert.equal(blob1.size, validWebp.byteLength);
  assert.equal(downloads, 1);

  // Second request hits cache even when offline
  failNext = true;
  const cachedBlob1 = await imageCache.getFullResolutionBlob(url1);
  assert.equal(cachedBlob1.size, validWebp.byteLength);
  assert.equal(downloads, 1);

  // Corrupted image is rejected and never cached
  failNext = false;
  await assert.rejects(
    imageCache.getFullResolutionBlob("https://daily-wallpaper-feed.pages.dev/wallpapers/corrupt.webp"),
    /not a valid WebP, JPEG, or PNG/,
  );
  assert.equal(cache.entries.size, 1);

  // Bounded eviction caps cache at maxEntries (2)
  await imageCache.getFullResolutionBlob("https://daily-wallpaper-feed.pages.dev/wallpapers/w2.webp");
  await imageCache.getFullResolutionBlob("https://daily-wallpaper-feed.pages.dev/wallpapers/w3.webp");
  assert.equal(cache.entries.size, 2);
});

test("native wallpaper setter forwards hosted HTTPS URLs while preserving bundled assetPath contract", async () => {
  const calls = [];
  const set = createWallpaperSetter({
    setWallpaper: async (options) => {
      calls.push(options);
      return { applied: true, target: options.target, wallpaperId: 42 };
    },
  }, () => true);

  // Hosted wallpaper includes imageUrl
  await set(
    "wallpapers/hosted-201.webp",
    "both",
    "https://daily-wallpaper-feed.pages.dev/wallpapers/hosted-201.webp",
  );
  assert.deepEqual(calls[0], {
    assetPath: "wallpapers/hosted-201.webp",
    target: "both",
    imageUrl: "https://daily-wallpaper-feed.pages.dev/wallpapers/hosted-201.webp",
  });

  // Bundled relative imageUrl omits imageUrl so Android uses applyAsset
  await set("wallpapers/void-between-stars.webp", "home", "/wallpapers/void-between-stars.webp");
  assert.deepEqual(calls[1], {
    assetPath: "wallpapers/void-between-stars.webp",
    target: "home",
  });
});

test("prepareHostedFeed excludes unpublished drafts, cleans stale files, and writes a valid hosted-content bundle", () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "hosted-feed-test-"));
  try {
    const srcPublic = join(tempRoot, "public");
    const srcWallpapers = join(srcPublic, "wallpapers");
    const hostedOut = join(tempRoot, "hosted-content");
    mkdirSync(srcWallpapers, { recursive: true });
    mkdirSync(join(hostedOut, "wallpapers"), { recursive: true });

    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    writeFileSync(join(srcWallpapers, "published-one.png"), validPng);
    writeFileSync(join(srcWallpapers, "draft-two.png"), validPng);
    writeFileSync(join(hostedOut, "wallpapers", "old-removed.png"), validPng);

    const sourceFeedPath = join(tempRoot, "wallpapers.json");
    writeFileSync(
      sourceFeedPath,
      JSON.stringify([
        makeRecord(101, "2026-09-01", { imagePath: "wallpapers/published-one.png", isPublished: true }),
        makeRecord(102, "2026-09-02", { imagePath: "wallpapers/draft-two.png", isPublished: false }),
      ]),
    );

    const result = prepareHostedFeed({
      sourceFeedPath,
      sourcePublicDir: srcPublic,
      hostedDir: hostedOut,
    });

    assert.equal(result.publishedCount, 1);
    assert.equal(result.excludedDrafts, 1);
    assert.equal(result.removedStaleImages, 1);
    assert.equal(existsSync(join(hostedOut, "feed.json")), true);
    assert.equal(existsSync(join(hostedOut, "_headers")), true);
    assert.equal(existsSync(join(hostedOut, "wallpapers", "published-one.png")), true);
    assert.equal(existsSync(join(hostedOut, "wallpapers", "draft-two.png")), false);
    assert.equal(existsSync(join(hostedOut, "wallpapers", "old-removed.png")), false);

    const publishedJson = JSON.parse(readFileSync(join(hostedOut, "feed.json"), "utf8"));
    assert.equal(publishedJson.length, 1);
    assert.equal(publishedJson[0].id, 101);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
