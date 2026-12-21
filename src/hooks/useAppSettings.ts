import { useEffect, useState, useCallback } from "react";

export type ThemeMode = "system" | "light" | "dark";

export interface AppSettings {
  themeMode: ThemeMode;
  fontSize: number;
  fontFamily: string;
  scrollback: number;
  sidebarCollapsed: boolean;
}

export const SCROLLBACK_PRESETS = [
  { label: "1,000 行（最省内存）", value: 1000 },
  { label: "1,500 行（推荐）", value: 1500 },
  { label: "2,000 行", value: 2000 },
  { label: "3,000 行", value: 3000 },
  { label: "5,000 行", value: 5000 },
];

export const FONT_PRESETS = [
  {
    label: "SF Mono / Menlo (macOS 推荐)",
    value: '"SF Mono", Menlo, Monaco, "PingFang SC", monospace',
  },
  {
    label: "JetBrains Mono",
    value: '"JetBrains Mono", "SF Mono", Menlo, "PingFang SC", monospace',
  },
  {
    label: "Menlo (经典终端)",
    value: 'Menlo, Monaco, "PingFang SC", monospace',
  },
  {
    label: "Monaco",
    value: 'Monaco, Menlo, "PingFang SC", monospace',
  },
];

const STORAGE_KEY = "myssh_app_settings_v1";

export const DEFAULT_SETTINGS: AppSettings = {
  themeMode: "system",
  fontSize: 15,
  fontFamily: FONT_PRESETS[0].value,
  scrollback: 1500,
  sidebarCollapsed: false,
};

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      themeMode:
        parsed.themeMode === "light" ||
        parsed.themeMode === "dark" ||
        parsed.themeMode === "system"
          ? parsed.themeMode
          : DEFAULT_SETTINGS.themeMode,
      fontSize:
        typeof parsed.fontSize === "number" &&
        parsed.fontSize >= 10 &&
        parsed.fontSize <= 24
          ? parsed.fontSize
          : DEFAULT_SETTINGS.fontSize,
      fontFamily:
        typeof parsed.fontFamily === "string" && parsed.fontFamily.trim()
          ? parsed.fontFamily
          : DEFAULT_SETTINGS.fontFamily,
      scrollback:
        typeof parsed.scrollback === "number" &&
        parsed.scrollback >= 500 &&
        parsed.scrollback <= 10000
          ? parsed.scrollback
          : DEFAULT_SETTINGS.scrollback,
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [systemDark, setSystemDark] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const effectiveDark =
    settings.themeMode === "dark" ||
    (settings.themeMode === "system" && systemDark);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", effectiveDark);
    document.documentElement.style.colorScheme = effectiveDark
      ? "dark"
      : "light";
  }, [effectiveDark]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  return {
    settings,
    effectiveDark,
    updateSettings,
  };
}
