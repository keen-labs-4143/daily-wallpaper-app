import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { validateWallpaperFeed } from "./validate-wallpaper-feed.mjs";

const appRoot = resolve(import.meta.dirname, "..");
const repoRoot = resolve(appRoot, "..", "..");
const defaultSourceFeedPath = resolve(appRoot, "src/data/wallpapers.json");
const defaultSourcePublicDir = resolve(appRoot, "public");
const defaultHostedDir = resolve(repoRoot, "hosted-content");

const CLOUDFLARE_HEADERS = `# Public read-only wallpaper feed hosted on Cloudflare Pages
/feed.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=300, must-revalidate

/wallpapers/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=31536000, immutable
`;

export function prepareHostedFeed(options = {}) {
  const sourceFeedPath = options.sourceFeedPath ?? defaultSourceFeedPath;
  const sourcePublicDir = options.sourcePublicDir ?? defaultSourcePublicDir;
  const hostedDir = options.hostedDir ?? defaultHostedDir;

  let sourceFeed;
  try {
    sourceFeed = JSON.parse(readFileSync(sourceFeedPath, "utf8"));
  } catch (error) {
    throw new Error(`Could not parse source feed at ${sourceFeedPath}: ${error.message}`);
  }

  const sourceValidation = validateWallpaperFeed(sourceFeed, {
    publicDir: sourcePublicDir,
  });
  if (!sourceValidation.valid) {
    throw new Error(
      `Source feed validation failed:\n${sourceValidation.errors.map((e) => `- ${e}`).join("\n")}`,
    );
  }

  // Never expose unpublished draft records or draft images in the hosted deploy.
  const publishedRecords = sourceFeed.filter((record) => record.isPublished === true);
  if (publishedRecords.length === 0) {
    throw new Error("Cannot prepare hosted feed: at least one record must have isPublished: true.");
  }

  const hostedWallpapersDir = resolve(hostedDir, "wallpapers");
  mkdirSync(hostedWallpapersDir, { recursive: true });

  const expectedFilenames = new Set();
  for (const record of publishedRecords) {
    const filename = basename(record.imagePath);
    expectedFilenames.add(filename);
    const sourceImagePath = resolve(sourcePublicDir, record.imagePath);
    const destImagePath = resolve(hostedWallpapersDir, filename);
    copyFileSync(sourceImagePath, destImagePath);
  }

  // Remove stale or unpublished images that are no longer in the published feed.
  let removedCount = 0;
  for (const existing of readdirSync(hostedWallpapersDir)) {
    if (!expectedFilenames.has(existing)) {
      rmSync(resolve(hostedWallpapersDir, existing), { force: true });
      removedCount++;
    }
  }

  const hostedFeedPath = resolve(hostedDir, "feed.json");
  writeFileSync(hostedFeedPath, `${JSON.stringify(publishedRecords, null, 2)}\n`, "utf8");
  writeFileSync(resolve(hostedDir, "_headers"), CLOUDFLARE_HEADERS, "utf8");

  // Re-validate the generated public output against hosted-content/ itself.
  const outputValidation = validateWallpaperFeed(publishedRecords, {
    publicDir: hostedDir,
  });
  if (!outputValidation.valid) {
    throw new Error(
      `Generated hosted feed failed validation:\n${outputValidation.errors.map((e) => `- ${e}`).join("\n")}`,
    );
  }

  return {
    hostedDir,
    hostedFeedPath,
    totalSource: sourceFeed.length,
    publishedCount: publishedRecords.length,
    excludedDrafts: sourceFeed.length - publishedRecords.length,
    removedStaleImages: removedCount,
    summary: outputValidation.summary,
  };
}

function runCli() {
  try {
    const result = prepareHostedFeed();
    console.log(
      `[hosted-feed] Prepared ${result.publishedCount} published wallpapers in hosted-content/ ` +
        `(excluded ${result.excludedDrafts} draft(s), removed ${result.removedStaleImages} stale image(s); ` +
        `${result.summary.firstDate} to ${result.summary.lastDate}).`,
    );
  } catch (error) {
    console.error(`[hosted-feed] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  runCli();
}
