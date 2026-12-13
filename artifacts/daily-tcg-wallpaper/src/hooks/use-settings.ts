import { useSyncExternalStore } from "react";
import type { UpdateFrequency } from "@/lib/auto-wallpaper-schedule";

export type { UpdateFrequency };

const STORAGE_KEY = "dtcg:settings";

export interface AppSettings {
  autoUpdate: boolean;
  setHome: boolean;
  setLock: boolean;
  updateFrequency: UpdateFrequency;
  updateTime: string; // "HH:MM" 24-hour format
  autoDownload: boolean;
  notifications: boolean;
}

const DEFAULTS: AppSettings = {
  autoUpdate: true,
  setHome: true,
  setLock: true,
  updateFrequency: "daily",
  updateTime: "08:00",
  autoDownload: false,
  notifications: false,
};

function load(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return DEFAULTS;
  }
}

function persist(s: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // storage unavailable
  }
}

let currentSettings: AppSettings = load();
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

export const settingsStore = {
  getSnapshot(): AppSettings {
    return currentSettings;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  set<K extends keyof AppSettings>(key: K, value: AppSettings[K]): AppSettings {
    const next = { ...currentSettings, [key]: value };
    currentSettings = next;
    persist(next);
    notify();
    return next;
  },
};

export function useSettings() {
  const settings = useSyncExternalStore(
    settingsStore.subscribe,
    settingsStore.getSnapshot,
  );

  function set<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    settingsStore.set(key, value);
  }

  return { settings, set };
}
