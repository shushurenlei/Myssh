import React, { useState } from "react";
import {
  FolderOpen,
  Code2,
  Search,
  Languages,
  Shield,
  Radio,
  Activity,
  Sparkles,
  Check,
  Bookmark,
  Eraser,
} from "lucide-react";
import { useLatency } from "../latencyStore";
import type {
  EffectiveEncoding,
  EncodingPreference,
  TerminalTab,
} from "../types";

interface StatusBarProps {
  tab: TerminalTab;
  fontSize: number;
  broadcastOpen: boolean;
  broadcastCount: number;
  aiOpen: boolean;
  onChangeFontSize: (size: number) => void;
  onChangeEncoding: (tabId: string, mode: EncodingPreference) => void;
  onSaveHostEncoding: (host: string, mode: EncodingPreference) => void;
  onToggleSearch: () => void;
  onClearBuffer: () => void;
  onToggleBroadcast: () => void;
  onToggleSftp: (tabId: string) => void;
  onToggleSnippets: (tabId: string) => void;
  onToggleAi: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  tab,
  fontSize,
  broadcastOpen,
  broadcastCount,
  aiOpen,
  onChangeFontSize,
  onChangeEncoding,
  onSaveHostEncoding,
  onToggleSearch,
  onClearBuffer,
  onToggleBroadcast,
  onToggleSftp,
  onToggleSnippets,
  onToggleAi,
}) => {
  const [encMenuOpen, setEncMenuOpen] = useState(false);
  const latency = useLatency(tab.id);

  const fmtMs = (ms: number) => (ms < 10 ? ms.toFixed(1) : Math.round(ms).toString());

  const latencyBadgeClass = (totalMs: number) => {
    if (totalMs >= 150) {
      return "bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30";
    }
    if (totalMs >= 60) {
      return "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30";
    }
    return "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/25";
  };

  const formatEncodingLabel = (
    mode: EncodingPreference,
    effective: EffectiveEncoding
  ) => {
    const effLabel = effective === "gbk" ? "GBK" : "UTF-8";
    if (mode === "auto") return `Auto · ${effLabel}`;
    if (mode === "gbk") return "GBK (手动)";
    return "UTF-8 (手动)";
  };

  return (
    <div className="flex items-center justify-between gap-3 h-8 px-3.5 bg-[#F8FAFC] dark:bg-[#161C29] border-t border-[#E2E8F0] dark:border-[#222C3E] text-[11px] text-slate-600 dark:text-slate-400 select-none shrink-0">
      {/* Left: Connection info */}
      <div className="flex items-center gap-2.5 min-w-0 overflow-hidden">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              tab.status === "connected"
                ? tab.isLocal
                  ? "bg-sky-500 dark:bg-sky-400"
                  : "bg-emerald-500 dark:bg-emerald-400 shadow-[0_0_6px_rgba(16,185,129,0.5)]"
                : tab.status === "connecting"
                ? "bg-amber-500 dark:bg-amber-400 animate-pulse"
                : "bg-slate-400 dark:bg-slate-500"
            }`}
          />
          <span className="font-mono text-slate-700 dark:text-slate-300 truncate">
            {tab.isLocal
              ? `本机终端 (macOS)${tab.cwd ? ` · ${tab.cwd}` : ""}`
              : `${tab.host.user}@${tab.host.hostName}${
                  tab.host.port !== 22 ? `:${tab.host.port}` : ""
                }`}
          </span>
        </div>

        {!tab.isLocal && tab.host.proxyJump && (
          <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/25 whitespace-nowrap shrink-0">
            <Shield className="w-3 h-3 shrink-0" />
            <span>跳板: {tab.host.proxyJump}</span>
          </span>
        )}

        {tab.status === "connected" && latency && (
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono text-[10px] whitespace-nowrap shrink-0 ${latencyBadgeClass(
              latency.last.totalMs
            )}`}
            title={[
              `按键到画面回显延迟（最近 ${latency.count} 次采样）`,
              `最近一次：共 ${fmtMs(latency.last.totalMs)} ms（${
                tab.isLocal ? "Shell" : "网络+远端"
              } ${fmtMs(latency.last.netMs)} ms + MySSH ${fmtMs(
                latency.last.appMs
              )} ms）`,
              `中位数：${tab.isLocal ? "Shell" : "网络"} ${fmtMs(
                latency.medianNet
              )} ms · MySSH ${fmtMs(latency.medianApp)} ms`,
              `峰值：${tab.isLocal ? "Shell" : "网络"} ${fmtMs(
                latency.maxNet
              )} ms · MySSH ${fmtMs(latency.maxApp)} ms`,
            ].join("\n")}
          >
            <Activity className="w-3 h-3 shrink-0" />
            <span>
              {fmtMs(latency.last.totalMs)}ms
              <span className="hidden md:inline opacity-80">
                {" "}
                ({tab.isLocal ? "壳" : "网"}
                {fmtMs(latency.last.netMs)}/端{fmtMs(latency.last.appMs)})
              </span>
            </span>
          </span>
        )}
      </div>

      {/* Right: Controls (never wrap or overlap) */}
      <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
        {/* Adaptive Encoding Switcher */}
        <div className="relative">
          <button
            onClick={() => setEncMenuOpen((v) => !v)}
            className={`btn-press flex items-center gap-1.5 px-2 py-0.5 rounded border whitespace-nowrap ${
              tab.effectiveEncoding === "gbk"
                ? "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/30 hover:bg-amber-100 dark:hover:bg-amber-500/25"
                : "bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/25 hover:bg-sky-100 dark:hover:bg-sky-500/20"
            }`}
            title="切换终端字符编码（自适应 / UTF-8 / GBK）"
          >
            <Languages className="w-3.5 h-3.5 shrink-0" />
            <span className="font-medium">
              {formatEncodingLabel(tab.encodingMode, tab.effectiveEncoding)}
            </span>
          </button>

          {encMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setEncMenuOpen(false)}
              />
              <div className="animate-pop-in absolute right-0 bottom-8 z-40 w-64 rounded-[11px] bg-white dark:bg-[#131924] border border-[#D8E0EA] dark:border-[#253046] shadow-[0_12px_32px_rgba(15,23,42,0.14)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.55)] p-1.5 text-xs whitespace-normal">
                <div className="flex items-center justify-between px-2 py-1">
                  <span className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                    终端字符编码
                  </span>
                  <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                    当前: {tab.effectiveEncoding === "gbk" ? "GBK" : "UTF-8"}
                  </span>
                </div>
                <div className="space-y-0.5">
                  {(
                    [
                      {
                        id: "auto",
                        label: "Auto 自动检测",
                        desc: "依据远端 locale 与字节流自动切换",
                      },
                      {
                        id: "utf8",
                        label: "UTF-8 (手动)",
                        desc: "强制使用 UTF-8 编码解码输出",
                      },
                      {
                        id: "gbk",
                        label: "GBK (手动)",
                        desc: "兼容中文 Windows / 旧版内网主机",
                      },
                    ] as const
                  ).map((opt) => {
                    const isSelected = tab.encodingMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        onClick={() => {
                          onChangeEncoding(tab.id, opt.id);
                          setEncMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 text-left px-2.5 py-1.5 rounded-[8px] transition-colors ${
                          isSelected
                            ? "bg-[#EFF6FF] dark:bg-blue-500/15 text-[#1D4ED8] dark:text-blue-300"
                            : "text-slate-700 dark:text-slate-200 hover:bg-[#F1F5F9] dark:hover:bg-[#1B2436]"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className={isSelected ? "font-semibold" : "font-medium"}>
                            {opt.label}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            {opt.desc}
                          </div>
                        </div>
                        {isSelected && (
                          <Check className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                        )}
                      </button>
                    );
                  })}
                </div>
                {!tab.isLocal && (
                  <>
                    <div className="my-1 border-t border-[#E2E8F0] dark:border-[#1F293B]" />
                    <button
                      onClick={() => {
                        onSaveHostEncoding(tab.host.host, tab.encodingMode);
                        setEncMenuOpen(false);
                      }}
                      className="w-full flex items-center gap-1.5 text-left px-2.5 py-1.5 rounded-[7px] text-blue-600 dark:text-blue-400 hover:bg-[#EFF6FF] dark:hover:bg-blue-500/15 text-[11px] font-medium transition-colors"
                    >
                      <Bookmark className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        保存为 {tab.host.displayName || tab.host.host} 默认编码
                      </span>
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>

        {/* Font Size */}
        <div className="flex items-center rounded border border-slate-200 dark:border-slate-800 overflow-hidden shrink-0">
          <button
            onClick={() => onChangeFontSize(Math.max(10, fontSize - 1))}
            className="px-1.5 py-0.5 hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
            title="缩小字体 (⌘-)"
          >
            A-
          </button>
          <span className="px-1.5 text-[10px] font-mono text-slate-500 border-x border-slate-200 dark:border-slate-800">
            {fontSize}
          </span>
          <button
            onClick={() => onChangeFontSize(Math.min(24, fontSize + 1))}
            className="px-1.5 py-0.5 hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
            title="放大字体 (⌘+)"
          >
            A+
          </button>
        </div>

        {/* Clear scrollback buffer */}
        <button
          onClick={onClearBuffer}
          className="btn-press p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 shrink-0 transition-colors"
          title="清空终端历史缓冲（释放内存）"
        >
          <Eraser className="w-3.5 h-3.5" />
        </button>

        {/* Search */}
        <button
          onClick={onToggleSearch}
          className="btn-press flex items-center gap-1 px-2 py-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 shrink-0"
          title="搜索终端 (⌘F)"
        >
          <Search className="w-3.5 h-3.5" />
        </button>

        {/* Multi-Terminal Broadcast */}
        <button
          onClick={onToggleBroadcast}
          className={`btn-press flex items-center gap-1 px-2 py-0.5 rounded whitespace-nowrap shrink-0 ${
            broadcastOpen
              ? "bg-amber-50 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40"
              : "hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
          }`}
          title="一条命令同时在多个终端执行 (⌘⇧B)"
        >
          <Radio className="w-3.5 h-3.5 shrink-0" />
          <span>多端群发{broadcastOpen && broadcastCount > 0 ? ` (${broadcastCount})` : ""}</span>
        </button>

        {/* SFTP */}
        {!tab.isLocal && (
          <button
            onClick={() => onToggleSftp(tab.id)}
            className={`btn-press flex items-center gap-1 px-2 py-0.5 rounded whitespace-nowrap shrink-0 ${
              tab.showSftp
                ? "bg-blue-50 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30"
                : "hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
            title="打开 SFTP 文件浏览与上传下载"
          >
            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
            <span>SFTP 文件</span>
          </button>
        )}

        {/* Snippets */}
        <button
          onClick={() => onToggleSnippets(tab.id)}
          className={`btn-press flex items-center gap-1 px-2 py-0.5 rounded whitespace-nowrap shrink-0 ${
            tab.showSnippets
              ? "bg-violet-50 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-500/30"
              : "hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
          }`}
          title="打开快捷命令片段"
        >
          <Code2 className="w-3.5 h-3.5 shrink-0" />
          <span>快捷命令</span>
        </button>

        {/* AI Troubleshooting Assistant */}
        <button
          onClick={onToggleAi}
          className={`btn-press flex items-center gap-1 px-2 py-0.5 rounded whitespace-nowrap shrink-0 ${
            aiOpen
              ? "bg-sky-50 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-500/30"
              : "hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
          }`}
          title="打开 AI 只读排查助手（支持脱敏预览与 new-api）"
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>AI 排查</span>
        </button>
      </div>
    </div>
  );
};
