import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  isValidCalendarDate,
  validateWallpaperFeed,
} from "../scripts/validate-wallpaper-feed.mjs";
import {
  createLocalWallpaperFeed,
  getAvailableWallpapers,
  selectWallpaperForDate,
} from "../src/lib/wallpaper.ts";

const appRoot = resolve(import.meta.dirname, "..");
const realPublicDir = resolve(appRoot, "public");
const realFeed = JSON.parse(
  readFileSync(resolve(appRoot, "src/data/wallpapers.json"), "utf8"),
);

function buildRecord(id, dateAvailable, overrides = {}) {
  return {
    id,
    title: `Scheduled Wallpaper ${id}`,
    description: `Description for wallpaper ${id}.`,
    imagePath: "wallpapers/void-between-stars.webp",
    dateAvailable,
    artist: "Studio Artist",
    source: "Local Studio",
    credit: "Curated by Local Studio",
    collection: "Weekly Drop",
    mood: "Calm",
    style: "Illustration",
    isPublished: true,
    ...overrides,
  };
}

function isoDayAfter(baseDate, offsetDays) {
  const date = new Date(Date.UTC(baseDate.year, baseDate.month - 1, baseDate.day + offsetDays));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

test("current bundled wallpapers.json passes validation cleanly", () => {
  const result = validateWallpaperFeed(realFeed, { publicDir: realPublicDir });
  assert.equal(result.valid, true, result.errors.join("\n"));
  assert.equal(result.summary.total, realFeed.length);
  assert.equal(result.summary.published, realFeed.filter((r) => r.isPublished).length);
  assert.equal(result.summary.unpublished, realFeed.filter((r) => !r.isPublished).length);
});

test("pipeline validates and schedules more than 30 wallpapers without disturbing existing records", () => {
  const extraRecords = Array.from({ length: 24 }, (_, index) =>
    buildRecord(
      201 + index,
      isoDayAfter({ year: 2026, month: 9, day: 15 }, index),
      { isPublished: index < 21 },
    ),
  );
  const largeFeed = [...realFeed, ...extraRecords];
  const expectedTotal = realFeed.length + 24;
  const expectedPublished = realFeed.filter((r) => r.isPublished).length + 21;
  assert.equal(largeFeed.length, expectedTotal);

  const validation = validateWallpaperFeed(largeFeed, { publicDir: realPublicDir });
  assert.equal(validation.valid, true, validation.errors.join("\n"));
  assert.equal(validation.summary.total, expectedTotal);
  assert.equal(validation.summary.published, expectedPublished);
  assert.equal(validation.summary.unpublished, 3);

  const normalized = createLocalWallpaperFeed(largeFeed, "/");
  assert.equal(normalized.length, expectedTotal);

  // Earlier existing records remain unaffected
  assert.equal(selectWallpaperForDate(normalized, new Date("2026-09-01T12:00:00"))?.id, 101);
  assert.equal(selectWallpaperForDate(normalized, new Date("2026-09-14T12:00:00"))?.id, 114);

  // Newly added scheduled records unlock on their exact dates and stay hidden before then
  assert.equal(selectWallpaperForDate(normalized, new Date("2026-09-15T12:00:00"))?.id, 201);
  assert.equal(selectWallpaperForDate(normalized, new Date("2026-10-05T12:00:00"))?.id, 221);

  // Unpublished records (222, 223, 224 scheduled Oct 6-8) remain hidden even after their dates
  const availableAfterDrafts = getAvailableWallpapers(normalized, new Date("2026-10-20T12:00:00"));
  assert.equal(availableAfterDrafts.length, 35);
  assert.equal(availableAfterDrafts[0]?.id, 221);
  assert.equal(availableAfterDrafts.some((w) => w.id >= 222), false);
});

test("validator rejects impossible dates, duplicate IDs, bad booleans, and missing metadata", () => {
  assert.equal(isValidCalendarDate("2026-02-28"), true);
  assert.equal(isValidCalendarDate("2026-02-30"), false);
  assert.equal(isValidCalendarDate("2026-9-01"), false);

  const brokenFeed = [
    buildRecord(101, "2026-09-01"),
    buildRecord(101, "2026-02-30", { title: "   ", isPublished: "true" }),
    null,
  ];

  const result = validateWallpaperFeed(brokenFeed, { publicDir: realPublicDir });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes("duplicate id 101")));
  assert.ok(result.errors.some((e) => e.includes("title must be a non-empty string")));
  assert.ok(result.errors.some((e) => e.includes('dateAvailable "2026-02-30"')));
  assert.ok(result.errors.some((e) => e.includes("isPublished must be true or false")));
  assert.ok(result.errors.some((e) => e.includes("Record 3: must be a JSON object.")));
});

test("validator catches unsafe image paths, missing files, empty files, and corrupted image headers", () => {
  const tempDir = mkdtempSync(join(tmpdir(), "wallpaper-validator-"));
  try {
    const wallpapersDir = join(tempDir, "wallpapers");
    mkdirSync(wallpapersDir, { recursive: true });

    // Valid PNG (8-byte signature + padding)
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    // Valid JPEG (SOI + marker + padding)
    const validJpg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ]);
    writeFileSync(join(wallpapersDir, "good-png.png"), validPng);
    writeFileSync(join(wallpapersDir, "good-jpg.jpg"), validJpg);
    writeFileSync(join(wallpapersDir, "empty.webp"), Buffer.alloc(0));
    writeFileSync(join(wallpapersDir, "fake.webp"), Buffer.from("not-really-a-webp-image"));

    const validMix = validateWallpaperFeed(
      [
        buildRecord(1, "2026-09-01", { imagePath: "wallpapers/good-png.png" }),
        buildRecord(2, "2026-09-02", { imagePath: "wallpapers/good-jpg.jpg" }),
      ],
      { publicDir: tempDir },
    );
    assert.equal(validMix.valid, true, validMix.errors.join("\n"));

    const invalidMix = validateWallpaperFeed(
      [
        buildRecord(1, "2026-09-01", { imagePath: "../escape.webp" }),
        buildRecord(2, "2026-09-02", { imagePath: "wallpapers/UpperCase.webp" }),
        buildRecord(3, "2026-09-03", { imagePath: "wallpapers/missing.webp" }),
        buildRecord(4, "2026-09-04", { imagePath: "wallpapers/empty.webp" }),
        buildRecord(5, "2026-09-05", { imagePath: "wallpapers/fake.webp" }),
        buildRecord(6, "2026-09-06", { imagePath: "wallpapers/animated.gif" }),
      ],
      { publicDir: tempDir },
    );
    assert.equal(invalidMix.valid, false);
    assert.ok(invalidMix.errors.some((e) => e.includes("id: 1") && e.includes("imagePath")));
    assert.ok(invalidMix.errors.some((e) => e.includes("id: 2") && e.includes("imagePath")));
    assert.ok(invalidMix.errors.some((e) => e.includes("id: 3") && e.includes("missing image file")));
    assert.ok(invalidMix.errors.some((e) => e.includes("id: 4") && e.includes("empty (0 bytes)")));
    assert.ok(invalidMix.errors.some((e) => e.includes("id: 5") && e.includes("valid WEBP image header")));
    assert.ok(invalidMix.errors.some((e) => e.includes("id: 6") && e.includes("imagePath")));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
