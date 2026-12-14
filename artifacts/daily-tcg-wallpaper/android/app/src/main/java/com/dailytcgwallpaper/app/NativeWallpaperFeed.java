package com.dailytcgwallpaper.app;

import android.content.Context;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Native wallpaper catalog loader and publication-date selector.
 * Mirrors src/lib/wallpaper.ts and src/lib/remote-wallpaper-feed.ts so background
 * workers can select eligible wallpapers without starting the React WebView.
 */
public final class NativeWallpaperFeed {
    private static final int CONNECT_TIMEOUT_MS = 10_000;
    private static final int READ_TIMEOUT_MS = 15_000;
    private static final String IMAGE_PATH_REGEX = "^wallpapers/[a-z0-9][a-z0-9-]*\\.(webp|jpg|jpeg|png)$";
    private static final String ISO_DATE_REGEX = "^\\d{4}-\\d{2}-\\d{2}$";

    public static final class Record {
        public final int id;
        public final String title;
        public final String description;
        public final String imagePath;
        public final String imageUrl;
        public final String dateAvailable;
        public final String credit;
        public final boolean isPublished;
        public final boolean isRemote;

        public Record(
            int id,
            String title,
            String description,
            String imagePath,
            String imageUrl,
            String dateAvailable,
            String credit,
            boolean isPublished,
            boolean isRemote
        ) {
            this.id = id;
            this.title = title;
            this.description = description;
            this.imagePath = imagePath;
            this.imageUrl = imageUrl;
            this.dateAvailable = dateAvailable;
            this.credit = credit;
            this.isPublished = isPublished;
            this.isRemote = isRemote;
        }
    }

    public static final class LoadResult {
        public final List<Record> records;
        public final String feedSource; // "remote", "cached", or "bundled"
        public final String networkError;

        public LoadResult(List<Record> records, String feedSource, String networkError) {
            this.records = records;
            this.feedSource = feedSource;
            this.networkError = networkError;
        }
    }

    private NativeWallpaperFeed() {}

    public static String getLocalDateKey(Calendar calendar) {
        Calendar cal = calendar != null ? calendar : Calendar.getInstance();
        return String.format(
            Locale.US,
            "%04d-%02d-%02d",
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH) + 1,
            cal.get(Calendar.DAY_OF_MONTH)
        );
    }

    public static LoadResult loadLocalOnlyCatalog(AutoWallpaperPreferences prefs) {
        String feedUrl = prefs.getFeedUrl();
        String cachedJson = prefs.getCachedFeedJson(feedUrl);
        List<Record> cachedRecords = parseRecords(cachedJson, feedUrl, true);
        if (!cachedRecords.isEmpty()) {
            return new LoadResult(cachedRecords, "cached", null);
        }

        String bundledJson = prefs.getBundledFeedJson();
        List<Record> bundledRecords = parseRecords(bundledJson, null, false);
        return new LoadResult(bundledRecords, "bundled", null);
    }

    public static LoadResult loadCatalog(Context context, AutoWallpaperPreferences prefs) {
        String feedUrl = prefs.getFeedUrl();
        String networkError = null;

        if (WallpaperCache.isAllowedRemoteUrl(feedUrl)) {
            HttpURLConnection connection = null;
            try {
                URL url = new URL(feedUrl);
                connection = (HttpURLConnection) url.openConnection();
                connection.setRequestMethod("GET");
                connection.setRequestProperty("Accept", "application/json");
                String cachedEtag = prefs.getCachedFeedEtag(feedUrl);
                if (cachedEtag != null && !cachedEtag.isEmpty()) {
                    connection.setRequestProperty("If-None-Match", cachedEtag);
                }
                connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
                connection.setReadTimeout(READ_TIMEOUT_MS);
                connection.setInstanceFollowRedirects(true);

                int status = connection.getResponseCode();
                if (status == HttpURLConnection.HTTP_NOT_MODIFIED) {
                    String cachedJson = prefs.getCachedFeedJson(feedUrl);
                    List<Record> cachedRecords = parseRecords(cachedJson, feedUrl, true);
                    if (!cachedRecords.isEmpty()) {
                        return new LoadResult(cachedRecords, "remote", null);
                    }
                } else if (status == HttpURLConnection.HTTP_OK) {
                    String body = readStreamToString(connection.getInputStream());
                    List<Record> parsed = parseRecords(body, feedUrl, true);
                    if (!parsed.isEmpty()) {
                        String etag = connection.getHeaderField("ETag");
                        prefs.saveCachedFeed(feedUrl, body, etag, System.currentTimeMillis());
                        return new LoadResult(parsed, "remote", null);
                    }
                    networkError = "Hosted feed JSON failed validation.";
                } else {
                    networkError = "Hosted feed returned HTTP " + status + ".";
                }
            } catch (IOException error) {
                networkError = error.getMessage() != null
                    ? error.getMessage()
                    : "Could not reach hosted wallpaper feed.";
            } finally {
                if (connection != null) {
                    connection.disconnect();
                }
            }
        }

        // Tier 2: last valid cached hosted feed
        String cachedJson = prefs.getCachedFeedJson(feedUrl);
        List<Record> cachedRecords = parseRecords(cachedJson, feedUrl, true);
        if (!cachedRecords.isEmpty()) {
            return new LoadResult(cachedRecords, "cached", networkError);
        }

        // Tier 3: bundled wallpaper catalog synced from app
        String bundledJson = prefs.getBundledFeedJson();
        List<Record> bundledRecords = parseRecords(bundledJson, null, false);
        return new LoadResult(bundledRecords, "bundled", networkError);
    }

    public static List<Record> getEligibleWallpapers(List<Record> records, String localDateKey) {
        List<Record> eligible = new ArrayList<>();
        if (records == null || !isValidCalendarDate(localDateKey)) {
            return eligible;
        }
        for (Record record : records) {
            if (record.isPublished &&
                isValidCalendarDate(record.dateAvailable) &&
                record.dateAvailable.compareTo(localDateKey) <= 0) {
                eligible.add(record);
            }
        }
        Collections.sort(eligible, new Comparator<Record>() {
            @Override
            public int compare(Record a, Record b) {
                int dateCompare = b.dateAvailable.compareTo(a.dateAvailable);
                if (dateCompare != 0) return dateCompare;
                return Integer.compare(b.id, a.id);
            }
        });
        return eligible;
    }

    public static Record selectUpcomingForPrecache(List<Record> records, String localDateKey) {
        if (records == null || !isValidCalendarDate(localDateKey)) {
            return null;
        }
        Record earliestUpcoming = null;
        for (Record record : records) {
            if (!record.isPublished || !record.isRemote || !isValidCalendarDate(record.dateAvailable)) {
                continue;
            }
            if (record.dateAvailable.compareTo(localDateKey) <= 0) {
                continue;
            }
            if (earliestUpcoming == null ||
                record.dateAvailable.compareTo(earliestUpcoming.dateAvailable) < 0 ||
                (record.dateAvailable.equals(earliestUpcoming.dateAvailable) && record.id > earliestUpcoming.id)) {
                earliestUpcoming = record;
            }
        }
        return earliestUpcoming;
    }

    public static List<Record> parseRecords(String rawJson, String feedUrl, boolean isRemote) {
        List<Record> results = new ArrayList<>();
        if (rawJson == null || rawJson.trim().isEmpty()) {
            return results;
        }
        String baseUrl = isRemote && WallpaperCache.isAllowedRemoteUrl(feedUrl)
            ? resolveFeedBaseUrl(feedUrl)
            : null;
        try {
            JSONArray array = new JSONArray(rawJson);
            Set<Integer> seenIds = new HashSet<>();
            for (int i = 0; i < array.length(); i++) {
                JSONObject item = array.optJSONObject(i);
                if (item == null) continue;
                int id = item.optInt("id", -1);
                boolean isPublished = item.optBoolean("isPublished", false);
                String title = cleanText(item.optString("title", null));
                String description = cleanText(item.optString("description", null));
                String imagePath = cleanText(item.optString("imagePath", null));
                String dateAvailable = cleanText(item.optString("dateAvailable", null));
                String credit = cleanText(item.optString("credit", null));

                if (id < 1 || !isPublished || seenIds.contains(id)) continue;
                if (title == null || description == null || imagePath == null || dateAvailable == null) continue;
                if (!imagePath.matches(IMAGE_PATH_REGEX) || !isValidCalendarDate(dateAvailable)) continue;

                String resolvedUrl = baseUrl != null ? (baseUrl + imagePath) : null;
                seenIds.add(id);
                results.add(new Record(
                    id,
                    title,
                    description,
                    imagePath,
                    resolvedUrl,
                    dateAvailable,
                    credit != null ? credit : "",
                    true,
                    isRemote && resolvedUrl != null
                ));
            }
        } catch (JSONException ignored) {
            return new ArrayList<>();
        }
        return results;
    }

    public static String resolveFeedBaseUrl(String feedUrl) {
        URI uri = URI.create(feedUrl.trim());
        String path = uri.getPath();
        if (path == null || path.isEmpty()) {
            path = "/";
        }
        String dirPath = path.endsWith("/") ? path : path.substring(0, path.lastIndexOf('/') + 1);
        String portPart = uri.getPort() > 0 ? (":" + uri.getPort()) : "";
        return uri.getScheme() + "://" + uri.getHost() + portPart + dirPath;
    }

    public static boolean isValidCalendarDate(String value) {
        if (value == null || !value.matches(ISO_DATE_REGEX)) return false;
        int year = Integer.parseInt(value.substring(0, 4));
        int month = Integer.parseInt(value.substring(5, 7));
        int day = Integer.parseInt(value.substring(8, 10));
        if (month < 1 || month > 12 || day < 1 || day > 31) return false;
        Calendar cal = Calendar.getInstance();
        cal.setLenient(false);
        cal.set(Calendar.YEAR, year);
        cal.set(Calendar.MONTH, month - 1);
        cal.set(Calendar.DAY_OF_MONTH, day);
        try {
            cal.getTime();
            return cal.get(Calendar.YEAR) == year &&
                cal.get(Calendar.MONTH) == month - 1 &&
                cal.get(Calendar.DAY_OF_MONTH) == day;
        } catch (IllegalArgumentException error) {
            return false;
        }
    }

    private static String cleanText(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String readStreamToString(InputStream stream) throws IOException {
        StringBuilder builder = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(
            new InputStreamReader(stream, StandardCharsets.UTF_8)
        )) {
            String line;
            while ((line = reader.readLine()) != null) {
                builder.append(line).append('\n');
            }
        }
        return builder.toString();
    }
}
