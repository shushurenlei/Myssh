import React from "react";
import {
  X,
  ArrowUpCircle,
  Download,
  RefreshCw,
  AlertCircle,
  ArrowRight,
} from "lucide-react";
import type { AppUpdaterState } from "../hooks/useAppUpdater";

interface UpdateModalProps {
  updater: AppUpdaterState;
  onClose: () => void;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  updater,
  onClose,
}) => {
  const isBusy =
    updater.status === "downloading" || updater.status === "installing";
  const pct =
    updater.status === "installing"
      ? 100
      : updater.totalBytes && updater.totalBytes > 0
      ? Math.min(
          100,
          Math.round((updater.downloadedBytes / updater.totalBytes) * 100)
        )
      : 0;

  return (
    <div className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 dark:bg-black/60 backdrop-blur-sm p-4">
      <div className="animate-modal-in w-full max-w-md rounded-[14px] bg-white dark:bg-[#131924] border border-[#D8E0EA] dark:border-[#253046] shadow-[0_20px_50px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
        <div className="flex items-center justify-between px-4 py-3 rounded-t-[14px] border-b border-[#E2E8F0] dark:border-[#222C3E] bg-[#F8FAFC] dark:bg-[#161C29]">
          <div className="flex items-center gap-2">
            <ArrowUpCircle className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              发现新版本
            </span>
          </div>
          {!isBusy && (
            <button
              onClick={onClose}
              className="p-1 rounded-lg hover:bg-slate-200/80 dark:hover:bg-[#1B2436] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="p-4 space-y-3.5 text-xs">
          {/* Version badge row */}
          <div className="flex items-center gap-2 font-mono">
            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1B2436] text-slate-600 dark:text-slate-300">
              v{updater.currentVersion || "0.1.0"}
            </span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold border border-blue-200/80 dark:border-blue-500/30">
              v{updater.availableVersion}
            </span>
          </div>

          {/* Release notes */}
          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              更新内容
            </div>
            <div className="max-h-52 overflow-y-auto p-3 rounded-[10px] bg-[#F8FAFC] dark:bg-[#0F141E] border border-[#E2E8F0] dark:border-[#222C3E] text-xs leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
              {updater.releaseNotes || "常规维护与体验优化"}
            </div>
          </div>

          {/* Download progress */}
          {isBusy && (
            <div className="space-y-1.5">
              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#1B2436] overflow-hidden">
                <div
                  className="h-full bg-blue-500 transition-all duration-150"
                  style={{
                    width:
                      updater.status === "installing"
                        ? "100%"
                        : updater.totalBytes
                        ? `${pct}%`
                        : "35%",
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <RefreshCw className="w-3 h-3 animate-spin text-blue-500" />
                  {updater.status === "installing"
                    ? "正在安装并准备重启..."
                    : updater.totalBytes
                    ? `已下载 ${formatMb(updater.downloadedBytes)} / ${formatMb(
                        updater.totalBytes
                      )}`
                    : `已下载 ${formatMb(updater.downloadedBytes)}`}
                </span>
                {updater.totalBytes && updater.totalBytes > 0 && (
                  <span>{pct}%</span>
                )}
              </div>
            </div>
          )}

          {/* Error */}
          {updater.status === "error" && updater.error && (
            <div className="flex items-start gap-1.5 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-[11px] text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span className="break-all">{updater.error}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2436] disabled:opacity-50"
            >
              稍后再说
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => updater.installUpdate()}
              className="btn-press inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isBusy ? "更新中..." : "立即更新并重启"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
