package com.dailytcgwallpaper.app;

import android.content.Context;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.Comparator;

/**
 * App-private, full-resolution cache for remotely hosted wallpapers.
 * Reusable by both manual wallpaper setting and future background workers.
 * Never re-encodes or compresses downloaded images.
 */
public final class WallpaperCache {
    private static final String CACHE_DIR_NAME = "wallpaper-cache";
    private static final int MAX_CACHED_FILES = 60;
    private static final long MAX_CACHE_BYTES = 80L * 1024L * 1024L;
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 30_000;
    private static final Object DOWNLOAD_LOCK = new Object();

    private final File cacheDir;

    public WallpaperCache(Context context) {
        this.cacheDir = new File(context.getApplicationContext().getFilesDir(), CACHE_DIR_NAME);
    }

    public static boolean isAllowedRemoteUrl(String imageUrl) {
        if (imageUrl == null || imageUrl.trim().isEmpty()) return false;
        try {
            URI uri = URI.create(imageUrl.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if ("https".equalsIgnoreCase(scheme) && host != null && !host.isEmpty()) {
                return true;
            }
            return "http".equalsIgnoreCase(scheme) &&
                ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host));
        } catch (IllegalArgumentException error) {
            return false;
        }
    }

    public static final class FetchResult {
        public final File file;
        public final boolean fromCache;

        public FetchResult(File file, boolean fromCache) {
            this.file = file;
            this.fromCache = fromCache;
        }
    }

    public File getCachedIfValid(String imageUrl) {
        if (!isAllowedRemoteUrl(imageUrl)) {
            return null;
        }
        String normalizedUrl = imageUrl.trim();
        synchronized (DOWNLOAD_LOCK) {
            File targetFile = new File(cacheDir, cacheKeyForUrl(normalizedUrl));
            try {
                if (targetFile.isFile() && targetFile.length() > 0 && hasValidImageHeader(targetFile)) {
                    targetFile.setLastModified(System.currentTimeMillis());
                    return targetFile;
                }
            } catch (IOException ignored) {
                return null;
            }
            return null;
        }
    }

    public File getOrDownload(String imageUrl) throws IOException {
        return getOrDownloadWithSource(imageUrl).file;
    }

    public FetchResult getOrDownloadWithSource(String imageUrl) throws IOException {
        if (!isAllowedRemoteUrl(imageUrl)) {
            throw new IllegalArgumentException("Hosted wallpaper URL must use HTTPS.");
        }
        String normalizedUrl = imageUrl.trim();
        synchronized (DOWNLOAD_LOCK) {
            if (!cacheDir.exists() && !cacheDir.mkdirs()) {
                throw new IOException("Could not create wallpaper cache directory.");
            }

            File targetFile = new File(cacheDir, cacheKeyForUrl(normalizedUrl));
            if (targetFile.isFile() && targetFile.length() > 0 && hasValidImageHeader(targetFile)) {
                // Touch modified time for LRU retention.
                targetFile.setLastModified(System.currentTimeMillis());
                return new FetchResult(targetFile, true);
            }
            if (targetFile.exists()) {
                targetFile.delete();
            }

            File tempFile = new File(cacheDir, targetFile.getName() + ".tmp");
            try {
                downloadToFile(normalizedUrl, tempFile);
                if (tempFile.length() == 0 || !hasValidImageHeader(tempFile)) {
                    throw new IOException("Downloaded wallpaper file is invalid or corrupted.");
                }
                if (!tempFile.renameTo(targetFile)) {
                    throw new IOException("Could not save downloaded wallpaper to cache.");
                }
                pruneCache(targetFile);
                return new FetchResult(targetFile, false);
            } finally {
                if (tempFile.exists()) {
                    tempFile.delete();
                }
            }
        }
    }

    private void downloadToFile(String imageUrl, File destination) throws IOException {
        HttpURLConnection connection = null;
        try {
            URL url = new URL(imageUrl);
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setInstanceFollowRedirects(true);

            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) {
                throw new IOException("Wallpaper download failed with HTTP " + status + ".");
            }

            try (InputStream input = connection.getInputStream();
                 FileOutputStream output = new FileOutputStream(destination)) {
                byte[] buffer = new byte[16 * 1024];
                int read;
                while ((read = input.read(buffer)) != -1) {
                    output.write(buffer, 0, read);
                }
                output.flush();
            }
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private void pruneCache(File keepFile) {
        File[] files = cacheDir.listFiles((dir, name) -> !name.endsWith(".tmp"));
        if (files == null || files.length == 0) return;

        long totalBytes = 0;
        for (File file : files) {
            totalBytes += file.length();
        }
        if (files.length <= MAX_CACHED_FILES && totalBytes <= MAX_CACHE_BYTES) {
            return;
        }

        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        int remaining = files.length;
        for (File file : files) {
            if (remaining <= MAX_CACHED_FILES && totalBytes <= MAX_CACHE_BYTES) {
                break;
            }
            if (file.equals(keepFile)) continue;
            long size = file.length();
            if (file.delete()) {
                remaining--;
                totalBytes -= size;
            }
        }
    }

    private static boolean hasValidImageHeader(File file) throws IOException {
        byte[] header = new byte[12];
        int bytesRead;
        try (InputStream stream = new FileInputStream(file)) {
            bytesRead = stream.read(header);
        }
        if (bytesRead < 12) return false;
        // WebP: RIFF....WEBP
        if (header[0] == 'R' && header[1] == 'I' && header[2] == 'F' && header[3] == 'F' &&
            header[8] == 'W' && header[9] == 'E' && header[10] == 'B' && header[11] == 'P') {
            return true;
        }
        // JPEG: FF D8 FF
        if ((header[0] & 0xFF) == 0xFF && (header[1] & 0xFF) == 0xD8 && (header[2] & 0xFF) == 0xFF) {
            return true;
        }
        // PNG: 89 50 4E 47 0D 0A 1A 0A
        return (header[0] & 0xFF) == 0x89 && header[1] == 'P' && header[2] == 'N' && header[3] == 'G' &&
            header[4] == 0x0D && header[5] == 0x0A && header[6] == 0x1A && header[7] == 0x0A;
    }

    private static String cacheKeyForUrl(String imageUrl) {
        String extension = ".img";
        String lower = imageUrl.toLowerCase();
        int queryIndex = lower.indexOf('?');
        String clean = queryIndex >= 0 ? lower.substring(0, queryIndex) : lower;
        if (clean.endsWith(".webp")) extension = ".webp";
        else if (clean.endsWith(".jpg")) extension = ".jpg";
        else if (clean.endsWith(".jpeg")) extension = ".jpeg";
        else if (clean.endsWith(".png")) extension = ".png";

        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(imageUrl.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(hash.length * 2);
            for (byte b : hash) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString() + extension;
        } catch (NoSuchAlgorithmException error) {
            return Integer.toHexString(imageUrl.hashCode()) + extension;
        }
    }
}
