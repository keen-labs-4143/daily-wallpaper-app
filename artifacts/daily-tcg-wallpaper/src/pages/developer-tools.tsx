import { useEffect, useState, useSyncExternalStore } from "react";
import { useLocation } from "wouter";
import { Capacitor } from "@capacitor/core";
import { MobileContainer } from "@/components/layout/mobile-container";
import { localDateStore } from "@/lib/local-date-store";
import { getLocalDateKey, selectWallpaperForDate } from "@/lib/wallpaper";
import { getCurrentNotificationContent } from "@/lib/notification-content";
import { hasNotificationPermission, scheduleTestNotification } from "@/lib/notifications";
import { useSettings } from "@/hooks/use-settings";
import { useWallpaperFeedSnapshot, wallpaperFeedStore } from "@/hooks/use-wallpaper-feed";
import {
  formatPlannedUpdateTimestamp,
  type AutoWallpaperStatus,
} from "@/lib/auto-wallpaper-schedule";
import {
  cancelTestAutoWallpaper,
  getAutoWallpaperStatus,
  isNativeAutoWallpaperSupported,
  runAutoWallpaperNow,
  scheduleTestAutoWallpaper,
  syncAutoWallpaperSettings,
} from "@/lib/auto-wallpaper";

const fieldClass = "rounded-xl border border-white/10 bg-white/[0.05] p-3 text-sm text-white";
const buttonClass = `${fieldClass} hover:bg-white/10 disabled:opacity-35 disabled:cursor-not-allowed`;

export default function DeveloperTools() {
  const [, navigate] = useLocation();
  const { settings } = useSettings();
  const feedSnapshot = useWallpaperFeedSnapshot();
  const allWallpapers = feedSnapshot.wallpapers;
  const effectiveKey = useSyncExternalStore(localDateStore.subscribe, localDateStore.getSnapshot);
  const override = useSyncExternalStore(localDateStore.subscribe, localDateStore.getOverride);
  const [customDate, setCustomDate] = useState(override ?? effectiveKey);
  const [permission, setPermission] = useState(false);
  const [busy, setBusy] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [testDelaySeconds, setTestDelaySeconds] = useState(30);
  const [autoStatus, setAutoStatus] = useState<AutoWallpaperStatus | null>(null);
  const [message, setMessage] = useState("");
  const nativeAutoSupported = isNativeAutoWallpaperSupported();
  const effectiveDate = localDateStore.getEffectiveDate();
  const selected = selectWallpaperForDate(allWallpapers, effectiveDate);
  const content = getCurrentNotificationContent(allWallpapers, effectiveDate);
  const feedDates = [...new Set(allWallpapers.map(w => w.dateAvailable))].sort();
  const eligible = Boolean(selected?.isPublished && selected.dateAvailable <= effectiveKey);
  const reason = !selected
    ? "No eligible published wallpaper. Today shows its empty state; notifications use generic copy."
    : selected.dateAvailable === effectiveKey
      ? "Newest published record on this date; same-date ties use the higher ID."
      : "No exact-date release. Using the newest eligible earlier published record.";

  useEffect(() => {
    const check = () => {
      void hasNotificationPermission().then(setPermission).catch(() => setPermission(false));
      if (isNativeAutoWallpaperSupported()) {
        void getAutoWallpaperStatus().then(setAutoStatus).catch(() => {});
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  async function refreshAutoDiagnostics() {
    if (!nativeAutoSupported) {
      setMessage("Native background scheduling diagnostics require the Android app.");
      return;
    }
    setAutoBusy(true);
    try {
      const status = await getAutoWallpaperStatus();
      setAutoStatus(status);
      setMessage("Refreshed native background scheduling diagnostics.");
    } catch (error) {
      setMessage(`Could not read diagnostics: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setAutoBusy(false);
    }
  }

  async function handleRunAutoUpdateNow() {
    if (!nativeAutoSupported || autoBusy) return;
    setAutoBusy(true);
    try {
      await syncAutoWallpaperSettings(settings);
      const result = await runAutoWallpaperNow(true);
      setAutoStatus(result.status);
      if (result.applied) {
        setMessage(
          `Native update applied #${result.wallpaperId} (${result.wallpaperTitle}) to ${result.target} from ${result.imageSource}` +
            (result.notificationSent ? " and sent notification." : ".")
        );
      } else {
        setMessage(
          `Native update finished with ${result.resultCode}` +
            (result.error ? `: ${result.error}` : ".")
        );
      }
    } catch (error) {
      setMessage(`Run now failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setAutoBusy(false);
    }
  }

  async function handleScheduleBackgroundTest() {
    if (!nativeAutoSupported || autoBusy) return;
    setAutoBusy(true);
    try {
      await syncAutoWallpaperSettings(settings);
      const result = await scheduleTestAutoWallpaper(testDelaySeconds, true);
      setAutoStatus(result.status);
      setMessage(
        `Scheduled isolated while-idle alarm test in ~${result.delaySeconds}s (${formatPlannedUpdateTimestamp(result.scheduledFor)}). ` +
          "Swipe away the app and let the phone sleep; Android may still apply brief Doze batching (not exact-minute)."
      );
    } catch (error) {
      setMessage(`Could not schedule test job: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setAutoBusy(false);
    }
  }

  async function handleCancelBackgroundTest() {
    if (!nativeAutoSupported || autoBusy) return;
    setAutoBusy(true);
    try {
      const status = await cancelTestAutoWallpaper();
      setAutoStatus(status);
      setMessage("Canceled isolated developer test WorkManager job (production schedule untouched).");
    } catch (error) {
      setMessage(`Could not cancel test job: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setAutoBusy(false);
    }
  }

  function formatExecutionSource(source: AutoWallpaperStatus["lastExecutionSource"]): string {
    if (source === "alarm") return "Scheduled alarm (while-idle)";
    if (source === "workmanager_fallback") return "WorkManager fallback";
    if (source === "dev_manual") return "Developer manual run";
    return "None";
  }

  function formatTimestamp(ms: number | null | undefined): string {
    if (!ms) return "None";
    return new Date(ms).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  function applyDate(value: string | null) {
    try {
      localDateStore.setOverride(value);
      setMessage(value ? `Applied ${value} to the real app selection.` : "Override cleared. Using the real device date.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not apply date.");
    }
  }

  function relativeDay(offset: number) {
    const date = localDateStore.getDeviceDate();
    date.setDate(date.getDate() + offset);
    const key = getLocalDateKey(date);
    setCustomDate(key);
    applyDate(key);
  }

  async function sendTest() {
    if (!settings.notifications || !permission || busy) return;
    setBusy(true);
    try {
      // Recheck system permission immediately before the real native scheduler.
      const granted = await hasNotificationPermission();
      setPermission(granted);
      if (!granted) {
        setMessage("Android notification permission is blocked. Nothing scheduled.");
        return;
      }
      const result = await scheduleTestNotification(allWallpapers, 10);
      setMessage(result.scheduled
        ? `Scheduled in 10 seconds: #${result.content.wallpaperId ?? "none"} — ${result.content.title}`
        : "No notification was scheduled. Check Android permission.");
    } catch (error) {
      setMessage(`Scheduling failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <MobileContainer>
      <div className="flex-1 overflow-y-auto px-4 pt-12 pb-10 space-y-4">
        <button className="text-sm text-white/60" onClick={() => navigate("/today")}>← Back to Today</button>
        <h1 className="text-xl font-bold text-white">Developer date testing</h1>
        <p className="text-xs leading-relaxed text-amber-200/70">
          Developer build only. Foreground selection testing—not WorkManager, background scheduling, or automatic wallpaper application.
          Overrides survive background/resume and app restarts until Clear Override. Developer builds only.
        </p>

        <section className="rounded-2xl bg-[#1c1c20] p-4 space-y-3">
          <h2 className="font-semibold text-white">Use a test date</h2>
          <div className="grid grid-cols-3 gap-2">
            <button className={buttonClass} onClick={() => relativeDay(-1)}>Yesterday</button>
            <button className={buttonClass} onClick={() => relativeDay(0)}>Today</button>
            <button className={buttonClass} onClick={() => relativeDay(1)}>Tomorrow</button>
          </div>
          <p className="text-xs text-white/45">Relative to the real device date. These may select the same final release.</p>
          <label className="block text-sm text-white/70" htmlFor="test-date">Custom local date</label>
          <input
            id="test-date" type="date" value={customDate}
            onChange={event => setCustomDate(event.target.value)}
            className={`${fieldClass} w-full`} style={{ colorScheme: "dark" }}
          />
          <button className={`${buttonClass} w-full`} disabled={!customDate} onClick={() => applyDate(customDate)}>Apply custom date</button>
          <label className="block text-xs text-white/45" htmlFor="feed-date">Existing feed dates ({feedDates[0]}–{feedDates.at(-1)})</label>
          <select
            id="feed-date" className={`${fieldClass} w-full`} value={feedDates.includes(customDate) ? customDate : ""}
            onChange={event => { setCustomDate(event.target.value); applyDate(event.target.value); }}
            style={{ colorScheme: "dark" }}
          >
            <option value="" disabled>Choose an existing release date</option>
            {feedDates.map(date => <option key={date} value={date}>{date}</option>)}
          </select>
          <button className={`${buttonClass} w-full`} onClick={() => applyDate(null)}>Clear Override</button>
          <button className={`${buttonClass} w-full`} onClick={() => navigate("/today")}>View actual Today screen</button>
        </section>

        <section className="rounded-2xl bg-[#1c1c20] p-4 space-y-3">
          <h2 className="font-semibold text-white">Live selection diagnostics</h2>
          <dl className="space-y-2 text-sm">
            {[
              ["Feed source", feedSnapshot.source === "remote" ? "Hosted (live)" : feedSnapshot.source === "cached" ? "Hosted (cached)" : "Bundled fallback"],
              ["Feed records", String(allWallpapers.length)],
              ["Actual device date", getLocalDateKey(localDateStore.getDeviceDate())],
              ["Effective date", effectiveKey],
              ["Override", override ?? "None — real device date"],
              ["Selected wallpaper ID", selected?.id ?? "None"],
              ["Title", selected?.title ?? "No eligible wallpaper"],
              ["dateAvailable", selected?.dateAvailable ?? "None"],
              ["Eligible", eligible ? "Yes" : "No"],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4">
                <dt className="text-white/45">{label}</dt>
                <dd className="text-right text-white" data-testid={`diagnostic-${label}`}>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs leading-relaxed text-white/60" data-testid="selection-reason">{reason}</p>
          {feedSnapshot.feedUrl && (
            <button
              className={`${buttonClass} w-full`}
              disabled={feedSnapshot.isRefreshing}
              onClick={() => void wallpaperFeedStore.refresh({ force: true }).then(snap => {
                setMessage(snap.lastError
                  ? `Hosted feed refresh failed (${snap.lastError}). Using ${snap.source} catalog.`
                  : `Hosted feed synced (${snap.wallpapers.length} published records).`);
              })}
            >
              {feedSnapshot.isRefreshing ? "Refreshing hosted feed…" : "Refresh hosted feed now"}
            </button>
          )}
        </section>

        <section className="rounded-2xl bg-[#1c1c20] p-4 space-y-3">
          <h2 className="font-semibold text-white">Actual notification content</h2>
          <p className="text-sm text-white" data-testid="notification-title">{content.title}</p>
          <p className="whitespace-pre-line text-xs text-white/60" data-testid="notification-body">{content.body}</p>
          <button className={`${buttonClass} w-full`} disabled={!settings.notifications || !permission || busy} onClick={() => void sendTest()}>
            {busy ? "Scheduling…" : "Send test notification in 10 seconds"}
          </button>
          <p className="text-xs text-white/40">
            {Capacitor.isNativePlatform()
              ? "Requires Notifications enabled in Settings and Android permission allowed."
              : "Native notification delivery requires Android. Content above uses the actual builder."}
          </p>
          <button className="text-xs text-white/60 underline" onClick={() => navigate("/settings")}>Open notification Settings</button>
        </section>

        <section className="rounded-2xl bg-[#1c1c20] p-4 space-y-3" data-testid="phase10-dev-controls">
          <h2 className="font-semibold text-white">Background automatic updates (Phase 10)</h2>
          <p className="text-xs leading-relaxed text-white/50">
            Executes the real native Android AlarmManager (while-idle) + WorkManager fallback pipeline. Developer test alarms use an isolated request code and never duplicate production schedules.
          </p>

          <button
            className={`${buttonClass} w-full`}
            disabled={!nativeAutoSupported || autoBusy}
            onClick={() => void handleRunAutoUpdateNow()}
            data-testid="dev-run-auto-now"
          >
            {autoBusy ? "Running…" : "Test A · Run automatic update now"}
          </button>

          <div className="space-y-2 pt-1 border-t border-white/[0.06]">
            <label className="block text-xs text-white/55" htmlFor="dev-test-delay">
              Test B · One-time while-idle alarm delay
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[15, 30, 60].map((seconds) => (
                <button
                  key={seconds}
                  type="button"
                  onClick={() => setTestDelaySeconds(seconds)}
                  className={
                    testDelaySeconds === seconds
                      ? "rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white"
                      : `${buttonClass} py-2 text-xs`
                  }
                >
                  {seconds}s
                </button>
              ))}
            </div>
            <button
              className={`${buttonClass} w-full`}
              disabled={!nativeAutoSupported || autoBusy}
              onClick={() => void handleScheduleBackgroundTest()}
              data-testid="dev-schedule-auto-test"
            >
              {autoBusy ? "Scheduling…" : `Test B · Schedule test update in ${testDelaySeconds}s`}
            </button>
            <button
              className={`${buttonClass} w-full text-xs text-white/70`}
              disabled={!nativeAutoSupported || autoBusy}
              onClick={() => void handleCancelBackgroundTest()}
            >
              Cancel pending test job
            </button>
          </div>

          <div className="space-y-2 pt-2 border-t border-white/[0.06]">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Test C · Scheduling diagnostics</h3>
              <button
                type="button"
                className="text-xs text-white/60 underline disabled:opacity-35"
                disabled={!nativeAutoSupported || autoBusy}
                onClick={() => void refreshAutoDiagnostics()}
              >
                Refresh
              </button>
            </div>
            <dl className="space-y-1.5 text-xs">
              {[
                ["Auto updates enabled", autoStatus ? (autoStatus.enabled ? "Yes" : "No") : (settings.autoUpdate ? "Yes (web)" : "No (web)")],
                ["Destination", autoStatus?.target ?? (settings.setHome && settings.setLock ? "both" : settings.setHome ? "home" : settings.setLock ? "lock" : "none")],
                ["Production job status", autoStatus?.jobState ?? (nativeAutoSupported ? "Loading…" : "Android only")],
                ["Dev test job status", autoStatus?.devTestJobState ?? (nativeAutoSupported ? "Loading…" : "Android only")],
                ["Next planned update", autoStatus?.nextPlannedAt ? formatPlannedUpdateTimestamp(autoStatus.nextPlannedAt) : "Not scheduled"],
                ["Last attempted", formatTimestamp(autoStatus?.lastAttemptAt)],
                ["Last outcome", autoStatus?.lastAttemptResult ?? "never"],
                ["Execution path", formatExecutionSource(autoStatus?.lastExecutionSource)],
                ["Last successful", formatTimestamp(autoStatus?.lastSuccessAt)],
                ["Wallpaper applied", autoStatus?.lastAppliedWallpaperId ? `#${autoStatus.lastAppliedWallpaperId} — ${autoStatus.lastAppliedWallpaperTitle ?? ""}` : "None"],
                ["Image source", autoStatus?.lastImageSource ?? "none"],
                ["Last error", autoStatus?.lastError ?? "None"],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3">
                  <dt className="text-white/45 shrink-0">{label}</dt>
                  <dd className="text-right text-white break-words">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {message && <p role="status" className="text-sm text-white/70">{message}</p>}
      </div>
    </MobileContainer>
  );
}
