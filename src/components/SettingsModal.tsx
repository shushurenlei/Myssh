import React from "react";
import {
  X,
  Settings,
  Sun,
  Moon,
  Monitor,
  RotateCcw,
  RefreshCw,
  Download,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import {
  DEFAULT_SETTINGS,
  FONT_PRESETS,
  SCROLLBACK_PRESETS,
  type AppSettings,
  type ThemeMode,
} from "../hooks/useAppSettings";
import type { AppUpdaterState } from "../hooks/useAppUpdater";
import { CustomSelect } from "./CustomSelect";

interface SettingsModalProps {
  settings: AppSettings;
  updater: AppUpdaterState;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  updater,
  onUpdate,
  onClose,
}) => {
  const themeOptions: { id: ThemeMode; label: string; icon: React.ReactNode }[] =
    [
      { id: "system", label: "跟随系统", icon: <Monitor className="w-3.5 h-3.5" /> },
      { id: "light", label: "浅色模式", icon: <Sun className="w-3.5 h-3.5" /> },
      { id: "dark", label: "深色模式", icon: <Moon className="w-3.5 h-3.5" /> },
    ];

  return (
    <div className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 dark:bg-black/60 backdrop-blur-sm p-4">
      <div className="animate-modal-in w-full max-w-md rounded-[14px] bg-white dark:bg-[#131924] border border-[#D8E0EA] dark:border-[#253046] shadow-[0_20px_50px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
        <div className="flex items-center justify-between px-4 py-3 rounded-t-[14px] border-b border-[#E2E8F0] dark:border-[#222C3E] bg-[#F8FAFC] dark:bg-[#161C29]">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              偏好设置
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-slate-200/80 dark:hover:bg-[#1B2436] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          {/* Theme Mode */}
          <div>
            <label className="block text-slate-600 dark:text-slate-400 font-medium mb-1.5">
              外观主题
            </label>
            <div className="grid grid-cols-3 gap-2">
              {themeOptions.map((opt) => {
                const active = settings.themeMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdate({ themeMode: opt.id })}
                    className={`flex flex-col items-center justify-center gap-1.5 py-2.5 rounded-[10px] border font-medium transition-colors ${
                      active
                        ? "bg-[#EFF6FF] dark:bg-blue-500/15 border-blue-500 text-[#1D4ED8] dark:text-blue-300"
                        : "bg-[#F8FAFC] dark:bg-[#0F141E] border-[#CBD5E1] dark:border-[#253046] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2436]"
                    }`}
                  >
                    {opt.icon}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Font Size */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-slate-600 dark:text-slate-400 font-medium">
                终端字体大小
              </label>
              <span className="font-mono text-sky-700 dark:text-sky-300 font-semibold">
                {settings.fontSize} px
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[10px] text-slate-400 font-mono">10</span>
              <input
                type="range"
                min={10}
                max={24}
                step={1}
                value={settings.fontSize}
                onChange={(e) => onUpdate({ fontSize: Number(e.target.value) })}
                className="flex-1 accent-sky-600 cursor-pointer"
              />
              <span className="text-[10px] text-slate-400 font-mono">24</span>
            </div>
          </div>

          {/* Font Family */}
          <div>
            <label className="block text-slate-600 dark:text-slate-400 font-medium mb-1.5">
              终端等宽字体
            </label>
            <CustomSelect
              value={settings.fontFamily}
              options={FONT_PRESETS.map((preset) => ({
                value: preset.value,
                label: preset.label,
                mono: true,
              }))}
              onChange={(val) => onUpdate({ fontFamily: val })}
            />
          </div>

          {/* Live Terminal Font Preview */}
          <div className="p-3 rounded-[9px] bg-[#0F141E] border border-[#1E293B] space-y-1">
            <div
              className="text-emerald-400 truncate"
              style={{
                fontFamily: settings.fontFamily,
                fontSize: `${settings.fontSize}px`,
              }}
            >
              root@prod-api-01:~# uname -a
            </div>
            <div
              className="text-slate-300 truncate"
              style={{
                fontFamily: settings.fontFamily,
                fontSize: `${settings.fontSize}px`,
              }}
            >
              Linux prod-api-01 6.8.0-45-generic x86_64
            </div>
          </div>

          {/* Scrollback Limit */}
          <div>
            <label className="block text-slate-600 dark:text-slate-400 font-medium mb-1.5">
              终端历史回滚行数
            </label>
            <CustomSelect
              value={String(settings.scrollback)}
              options={SCROLLBACK_PRESETS.map((preset) => ({
                value: String(preset.value),
                label: preset.label,
              }))}
              onChange={(val) => onUpdate({ scrollback: Number(val) })}
            />
          </div>

          {/* Sidebar Default State */}
          <label className="flex items-center justify-between py-1 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
            <div>
              <div className="font-medium">收起左侧服务器栏</div>
              <div className="text-[10px] text-slate-500">
                也可随时按 ⌘B 快捷切换，重启自动记住
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.sidebarCollapsed}
              onChange={(e) =>
                onUpdate({ sidebarCollapsed: e.target.checked })
              }
              className="rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-sky-600"
            />
          </label>

          {/* Software Update */}
          <div className="p-3 rounded-[10px] bg-[#F8FAFC] dark:bg-[#0F141E] border border-[#E2E8F0] dark:border-[#222C3E] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <span>软件更新</span>
                  {updater.currentVersion && (
                    <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-[#1B2436] font-mono text-[10px] text-slate-600 dark:text-slate-300">
                      v{updater.currentVersion}
                    </span>
                  )}
                </div>
                {updater.status === "up-to-date" && (
                  <div className="flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>已是最新版本</span>
                  </div>
                )}
                {updater.status === "available" && updater.availableVersion && (
                  <div className="text-[10px] text-blue-600 dark:text-blue-400 font-medium mt-0.5">
                    发现新版本 v{updater.availableVersion}
                  </div>
                )}
                {updater.status === "error" && updater.error && (
                  <div
                    className="flex items-center gap-1 text-[10px] text-rose-600 dark:text-rose-400 mt-0.5 truncate"
                    title={updater.error}
                  >
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    <span className="truncate">{updater.error}</span>
                  </div>
                )}
              </div>

              {updater.status === "available" ? (
                <button
                  type="button"
                  onClick={() => updater.installUpdate()}
                  className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium shrink-0"
                >
                  <Download className="w-3 h-3" />
                  <span>更新并重启</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    updater.status === "checking" ||
                    updater.status === "downloading" ||
                    updater.status === "installing"
                  }
                  onClick={() => updater.checkForUpdates(false)}
                  className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#161C29] hover:bg-slate-100 dark:hover:bg-[#1B2436] border border-[#CBD5E1] dark:border-[#253046] text-slate-700 dark:text-slate-200 disabled:opacity-50 shrink-0"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${
                      updater.status === "checking" ? "animate-spin" : ""
                    }`}
                  />
                  <span>
                    {updater.status === "checking"
                      ? "检查中..."
                      : updater.status === "downloading"
                      ? "下载中..."
                      : updater.status === "installing"
                      ? "正在安装..."
                      : "检查更新"}
                  </span>
                </button>
              )}
            </div>

            {updater.status === "available" && updater.releaseNotes && (
              <div className="max-h-20 overflow-y-auto px-2 py-1.5 rounded-md bg-white/80 dark:bg-[#131924] border border-slate-200/80 dark:border-[#222C3E] text-[11px] text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
                {updater.releaseNotes}
              </div>
            )}

            {(updater.status === "downloading" ||
              updater.status === "installing") && (
              <div className="space-y-1">
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#1B2436] overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-all duration-150"
                    style={{
                      width:
                        updater.status === "installing"
                          ? "100%"
                          : updater.totalBytes && updater.totalBytes > 0
                          ? `${Math.min(
                              100,
                              Math.round(
                                (updater.downloadedBytes / updater.totalBytes) *
                                  100
                              )
                            )}%`
                          : "35%",
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                  <span>
                    {updater.status === "installing"
                      ? "正在应用更新并重启..."
                      : updater.totalBytes
                      ? `${formatMb(updater.downloadedBytes)} / ${formatMb(
                          updater.totalBytes
                        )}`
                      : formatMb(updater.downloadedBytes)}
                  </span>
                  {updater.totalBytes && updater.totalBytes > 0 && (
                    <span>
                      {Math.min(
                        100,
                        Math.round(
                          (updater.downloadedBytes / updater.totalBytes) * 100
                        )
                      )}
                      %
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => onUpdate(DEFAULT_SETTINGS)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              恢复默认
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold"
            >
              完成
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
