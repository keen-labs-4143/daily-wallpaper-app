# Wallpaper Publishing Guide (Stage 1 — Local Workflow)

This guide walks through adding new wallpapers (for example, a batch of **7 wallpapers for next week**) without needing to touch any application code.

---

## Quick Weekly Checklist (7 New Wallpapers)

1. Export 7 full-resolution portrait wallpaper images.
2. Name each file using lowercase letters, numbers, and hyphens (for example, `pastel-bunny-meadow.webp`).
3. Drop the files into `artifacts/daily-tcg-wallpaper/public/wallpapers/`.
4. Open `artifacts/daily-tcg-wallpaper/src/data/wallpapers.json` and add 7 new records at the bottom with sequential IDs and next week's dates.
5. Run `pnpm --filter @workspace/daily-tcg-wallpaper run validate:wallpapers`.
6. Commit and push your changes.
7. Run `cap:build` (or `cap:build:developer` to preview future dates) and verify in Android Studio.

---

## Step 1: Prepare Your Wallpaper Images

- **Recommended dimensions**: **1440 × 3120 px** (ideal for sharp modern Android phones) or **1080 × 2400 px** (minimum recommended for crisp full-screen display).
- **Aspect ratio**: Portrait, roughly **9:19.5** or **9:20**. Preserve the artwork's natural aspect ratio unless you are intentionally cropping for a phone screen.
- **Keep main subjects centered**: Android launchers and lock screens slightly crop edges and place clocks near the top.
- **Do not upscale low-resolution images**: If a source image is small or blurry, stretching it to 1440 × 3120 will look pixelated on a phone. Start from high-resolution artwork.
- **Full quality matters**: Android's native `WallpaperService` applies the original file directly—there is no separate preview file. Do not over-compress your wallpapers.

## Step 2: Choose the File Format

Supported formats: **WebP** (recommended), **JPG / JPEG**, and **PNG**.

- **WebP (Recommended)**: Best balance of crisp quality and small app size. Export at **quality 85–92** (aim for roughly 150 KB–600 KB per image).
- **JPG / JPEG**: Good alternative for textured or photographic art. Export at **quality 88–92**.
- **PNG**: Best only if you need lossless flat vector/line art and file size stays reasonable (typically under 1.5 MB).

## Step 3: Name Your Files

Follow this exact naming rule (the validator checks it):

- Use **only lowercase letters (`a–z`), numbers (`0–9`), and hyphens (`-`)**.
- End with `.webp`, `.jpg`, `.jpeg`, or `.png`.
- **No spaces, uppercase letters, underscores, or special characters.**

Good examples:
- `strawberry-milk-clouds.webp`
- `kawaii-bunny-tea-01.webp`
- `pink-ribbon-hearts.png`

Bad examples (will fail validation):
- `Pink Bunny.webp` (uppercase and space)
- `kawaii_bow.webp` (underscore)
- `cute-cat.gif` (unsupported format)

## Step 4: Place Images in the Project Folder

Copy your prepared image files into:

```text
artifacts/daily-tcg-wallpaper/public/wallpapers/
```

Do not put them in subfolders or outside `public/wallpapers/`.

## Step 5: Add Metadata to `wallpapers.json`

Open:

```text
artifacts/daily-tcg-wallpaper/src/data/wallpapers.json
```

Scroll to the bottom, add a comma `,` after the closing `}` of the last record, and paste your new records before the final `]`.

### Complete Sample Record

```json
  {
    "id": 115,
    "title": "Strawberry Cloud Bunny",
    "description": "A sleepy pastel bunny floating across soft pink clouds and tiny sparkles.",
    "imagePath": "wallpapers/strawberry-cloud-bunny.webp",
    "dateAvailable": "2026-09-15",
    "artist": "Studio Name",
    "source": "Original Studio",
    "credit": "Original artwork by Studio Name",
    "collection": "Pastel Dreams",
    "mood": "Cozy",
    "style": "Kawaii",
    "isPublished": true
  }
```

### What Each Field Does

| Field | Rule / Purpose |
|---|---|
| `id` | **Unique positive whole number** (e.g., `115`, `116`, `117`). **Never reuse or change an existing ID**—users' Favorites reference this number. |
| `title` | Display title shown on Today, Preview, and notifications. |
| `description` | Short caption shown on Preview and in notification body text. |
| `imagePath` | Must be `"wallpapers/<your-filename>"` matching the file you placed in `public/wallpapers/`. |
| `dateAvailable` | Scheduled release date in **`YYYY-MM-DD`** format (e.g., `"2026-09-15"`). |
| `artist` | Creator or studio name. |
| `source` | Where the artwork comes from (e.g., your studio name). |
| `credit` | Attribution line shown on Preview and notifications. |
| `collection` | Grouping label for organizing themes/series. |
| `mood` | Short 1–2 word mood tag shown on Preview (e.g., `"Cozy"`, `"Playful"`, `"Dreamy"`). |
| `style` | Short 1–2 word style tag shown on Preview (e.g., `"Kawaii"`, `"Pastel"`, `"Doodle"`). |
| `isPublished` | `true` to allow the wallpaper to appear on/after `dateAvailable`; `false` to keep it hidden as a draft. |

## Step 6: Assign Publication Dates for a Week

Give each of the 7 wallpapers one consecutive `YYYY-MM-DD` date:

- Day 1: `"2026-09-15"` (`id: 115`)
- Day 2: `"2026-09-16"` (`id: 116`)
- Day 3: `"2026-09-17"` (`id: 117`)
- Day 4: `"2026-09-18"` (`id: 118`)
- Day 5: `"2026-09-19"` (`id: 119`)
- Day 6: `"2026-09-20"` (`id: 120`)
- Day 7: `"2026-09-21"` (`id: 121`)

How scheduling works:
- Wallpapers with a **future `dateAvailable`** stay hidden until the user's local calendar reaches that date.
- Wallpapers with **`"isPublished": false`** stay hidden even after their `dateAvailable` passes.
- If a day has no new wallpaper, the app automatically keeps showing the newest earlier published wallpaper.

## Step 7: Validate the Feed

Run the validator from the project root terminal:

```bash
pnpm --filter @workspace/daily-tcg-wallpaper run validate:wallpapers
```

- **Success** prints the record count, published/unpublished breakdown, and date range:
  `[wallpapers] Validated 21 records (21 published, 0 unpublished; 2026-09-01 to 2026-09-21) and bundled images.`
- **Failure** lists each problem with the exact record number, ID, and title (such as a missing image file, typo in `imagePath`, duplicate ID, invalid date like `2026-02-30`, or missing field). Fix every listed item and re-run until it passes.

*(Optional safety check)* Run the automated test suite:

```bash
pnpm --filter @workspace/daily-tcg-wallpaper run test:wallpapers
```

## Step 8: Commit and Push Your Changes

Once validation passes, commit both the new image files and the updated `wallpapers.json`:

1. Stage `artifacts/daily-tcg-wallpaper/public/wallpapers/` and `artifacts/daily-tcg-wallpaper/src/data/wallpapers.json`.
2. Commit with a clear message (for example, `Add wallpapers for week of 2026-09-15`).
3. Push to your repository.

## Step 9: Build and Verify on Android

### Previewing future scheduled dates (Developer build)

Because next week's wallpapers are scheduled in the future, use the developer build so you can jump ahead with the Phase 6 date selector:

```bash
pnpm --filter @workspace/daily-tcg-wallpaper run cap:build:developer
```

1. Open `artifacts/daily-tcg-wallpaper/android` in Android Studio and run the app on your Pixel.
2. Open **Settings → Developer tools**.
3. Pick one of your new scheduled dates from the **Existing feed dates** dropdown (for example, `2026-09-15`).
4. Confirm the diagnostics show the new wallpaper's ID and title, then tap **View actual Today screen**.
5. Open Preview to verify full-resolution sharpness, metadata, and **Set wallpaper**.
6. Tap **Clear Override** when finished.

### Release build (for normal testing or publishing)

Before building a release APK/AAB, always switch back to the release bundle (which strips developer controls):

```bash
pnpm --filter @workspace/daily-tcg-wallpaper run cap:build
```

---

## Stage 2: Publishing to Cloudflare Pages (No Android Rebuild Needed)

Once your Android app is built with `VITE_WALLPAPER_FEED_URL` pointing to your Cloudflare Pages `feed.json`, you can publish new wallpapers without rebuilding or reinstalling the app.

### One-Time Cloudflare Pages Setup

1. Log in to Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
2. Select repository **`keen-labs-4143/daily-wallpaper-app`**.
3. Configure the build settings:
   - **Production branch**: `main`
   - **Root directory**: *(leave blank / `/`)*
   - **Build command**: *(leave blank)*
   - **Build output directory**: `hosted-content`
4. Deploy. Cloudflare assigns a public HTTPS URL like `https://<your-project>.pages.dev`.
5. Verify `https://<your-project>.pages.dev/feed.json` loads in a browser.
6. Set `VITE_WALLPAPER_FEED_URL=https://<your-project>.pages.dev/feed.json` in `artifacts/daily-tcg-wallpaper/.env` (or in your build environment), then build and install the Android app once.

### Ongoing Hosted Publishing Workflow

1. Place your new prepared wallpaper images in `artifacts/daily-tcg-wallpaper/public/wallpapers/`.
2. Add their records to `artifacts/daily-tcg-wallpaper/src/data/wallpapers.json` with unique IDs and `YYYY-MM-DD` publication dates.
   - Set `"isPublished": false` for drafts you are not ready to deploy yet.
3. Generate and validate the public Cloudflare Pages folder:
   ```bash
   pnpm --filter @workspace/daily-tcg-wallpaper run prepare:hosted-feed
   ```
   This script:
   - Validates all source records and image headers.
   - Excludes all `"isPublished": false` draft records and draft images.
   - Syncs published images into `hosted-content/wallpapers/` and writes `hosted-content/feed.json` + `hosted-content/_headers`.
   - Re-validates the generated `hosted-content/` output.
4. Commit and push `artifacts/daily-tcg-wallpaper/src/data/wallpapers.json`, `artifacts/daily-tcg-wallpaper/public/wallpapers/`, and `hosted-content/` to `main` on GitHub.
5. Cloudflare Pages automatically deploys the updated `hosted-content/` folder within ~1 minute.
6. Open or resume the existing Android app—eligible new wallpapers appear automatically without reinstalling.

> **Note on future-dated wallpapers**: The app hides future-dated wallpapers until their `dateAvailable` arrives on the user's device. Because Cloudflare Pages serves static public files, future-dated images and metadata already pushed to `hosted-content/` are technically reachable by direct URL if someone guesses them. Keep unreleased drafts marked `"isPublished": false` until you are ready for them to be deployed.

