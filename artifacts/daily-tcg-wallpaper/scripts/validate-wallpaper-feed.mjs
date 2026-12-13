import { openSync, readFileSync, readSync, closeSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const defaultFeedPath = resolve(root, "src/data/wallpapers.json");
const defaultPublicDir = resolve(root, "public");

const requiredText = [
  "title",
  "description",
  "imagePath",
  "dateAvailable",
  "artist",
  "source",
  "credit",
  "collection",
  "mood",
  "style",
];

const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/;
const imagePathPattern = /^wallpapers\/[a-z0-9][a-z0-9-]*\.(webp|jpg|jpeg|png)$/;

export function isValidCalendarDate(value) {
  if (typeof value !== "string") return false;
  const match = isoDate.exec(value);
  if (!match) return false;
  const [, year, month, day] = match;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.getUTCFullYear() === Number(year) &&
    parsed.getUTCMonth() + 1 === Number(month) &&
    parsed.getUTCDate() === Number(day)
  );
}

export function hasValidImageSignature(buffer, extension) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  if (extension === "webp") {
    return (
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (extension === "jpg" || extension === "jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (extension === "png") {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  return false;
}

function readHeaderBytes(filePath) {
  const header = Buffer.alloc(12);
  const fd = openSync(filePath, "r");
  try {
    const bytesRead = readSync(fd, header, 0, 12, 0);
    return header.subarray(0, bytesRead);
  } finally {
    closeSync(fd);
  }
}

function formatRecordLabel(record, index) {
  const parts = [];
  if (record && typeof record === "object") {
    if (record.id !== undefined) parts.push(`id: ${record.id}`);
    if (typeof record.title === "string" && record.title.trim()) {
      parts.push(`"${record.title.trim()}"`);
    }
  }
  return parts.length
    ? `Record ${index + 1} (${parts.join(", ")})`
    : `Record ${index + 1}`;
}

export function validateWallpaperFeed(feed, options = {}) {
  const publicDir = options.publicDir ?? defaultPublicDir;
  const errors = [];
  const ids = new Set();

  if (!Array.isArray(feed) || feed.length === 0) {
    errors.push("Feed must be a non-empty JSON array of wallpaper records.");
    return { valid: false, errors, summary: null };
  }

  let publishedCount = 0;
  let unpublishedCount = 0;
  const validDates = [];

  feed.forEach((record, index) => {
    const label = formatRecordLabel(record, index);

    if (!record || typeof record !== "object" || Array.isArray(record)) {
      errors.push(`${label}: must be a JSON object.`);
      return;
    }

    if (!Number.isInteger(record.id) || record.id < 1) {
      errors.push(`${label}: id must be a positive integer.`);
    } else if (ids.has(record.id)) {
      errors.push(`${label}: duplicate id ${record.id}. Every wallpaper must have a unique ID.`);
    } else {
      ids.add(record.id);
    }

    for (const key of requiredText) {
      if (typeof record[key] !== "string" || !record[key].trim()) {
        errors.push(`${label}: ${key} must be a non-empty string.`);
      }
    }

    if (!isValidCalendarDate(record.dateAvailable)) {
      errors.push(
        `${label}: dateAvailable "${record.dateAvailable}" must be a real YYYY-MM-DD calendar date.`,
      );
    } else {
      validDates.push(record.dateAvailable);
    }

    if (record.isPublished === true) {
      publishedCount++;
    } else if (record.isPublished === false) {
      unpublishedCount++;
    } else {
      errors.push(`${label}: isPublished must be true or false (boolean).`);
    }

    const pathMatch = typeof record.imagePath === "string"
      ? imagePathPattern.exec(record.imagePath)
      : null;

    if (!pathMatch) {
      errors.push(
        `${label}: imagePath "${record.imagePath}" must look like wallpapers/my-wallpaper.webp (lowercase letters, numbers, hyphens; .webp, .jpg, .jpeg, or .png).`,
      );
    } else {
      const extension = pathMatch[1];
      const absoluteImagePath = resolve(publicDir, record.imagePath);
      try {
        const stats = statSync(absoluteImagePath);
        if (!stats.isFile()) {
          errors.push(`${label}: ${record.imagePath} is not a file.`);
        } else if (stats.size === 0) {
          errors.push(`${label}: ${record.imagePath} is empty (0 bytes).`);
        } else {
          const header = readHeaderBytes(absoluteImagePath);
          if (!hasValidImageSignature(header, extension)) {
            errors.push(
              `${label}: ${record.imagePath} does not have a valid ${extension.toUpperCase()} image header.`,
            );
          }
        }
      } catch {
        errors.push(`${label}: missing image file public/${record.imagePath}.`);
      }
    }
  });

  validDates.sort();

  return {
    valid: errors.length === 0,
    errors,
    summary: {
      total: feed.length,
      published: publishedCount,
      unpublished: unpublishedCount,
      firstDate: validDates[0] ?? null,
      lastDate: validDates.at(-1) ?? null,
    },
  };
}

function runCli() {
  const feedPath = process.argv[2] ? resolve(process.argv[2]) : defaultFeedPath;
  let feed;
  try {
    feed = JSON.parse(readFileSync(feedPath, "utf8"));
  } catch (error) {
    console.error(`[wallpapers] Could not parse ${feedPath}:`, error.message);
    process.exit(1);
  }

  const result = validateWallpaperFeed(feed, { publicDir: defaultPublicDir });
  if (!result.valid) {
    console.error("[wallpapers] Feed validation failed:");
    result.errors.forEach((error) => console.error(`- ${error}`));
    process.exit(1);
  }

  const { total, published, unpublished, firstDate, lastDate } = result.summary;
  console.log(
    `[wallpapers] Validated ${total} records (${published} published, ${unpublished} unpublished; ${firstDate} to ${lastDate}) and bundled images.`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  runCli();
}
