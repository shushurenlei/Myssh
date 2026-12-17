import React, { useRef, useState } from "react";
import {
  Radio,
  Send,
  X,
  Check,
  OctagonX,
  Keyboard,
  Loader2,
} from "lucide-react";
import { api, hostToSftpTarget } from "../api";
import type { TerminalTab } from "../types";

interface BroadcastBarProps {
  tabs: TerminalTab[];
  activeTab: TerminalTab | null;
  visibleTabIds: Set<string>;
  selectedTabIds: Set<string>;
  liveSync: boolean;
  onToggleTab: (tabId: string) => void;
  onSelectAll: () => void;
  onSelectVisible: () => void;
  onToggleLiveSync: () => void;
  onBroadcastCommand: (command: string, execute: boolean) => void;
  onBroadcastCtrlC: () => void;
  onClose: () => void;
}

function longestCommonPrefix(items: string[]): string {
  if (items.length === 0) return "";
  let prefix = items[0];
  for (let i = 1; i < items.length; i++) {
    while (!items[i].startsWith(prefix)) {
      prefix = prefix.slice(0, -1);
      if (!prefix) return "";
    }
  }
  return prefix;
}

export const BroadcastBar: React.FC<BroadcastBarProps> = ({
  tabs,
  activeTab,
  visibleTabIds,
  selectedTabIds,
  liveSync,
  onToggleTab,
  onSelectAll,
  onSelectVisible,
  onToggleLiveSync,
  onBroadcastCommand,
  onBroadcastCtrlC,
  onClose,
}) => {
  const [command, setCommand] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [selectedSugIdx, setSelectedSugIdx] = useState(0);
  const [completing, setCompleting] = useState(false);
  const completionCtxRef = useRef<{
    prefix: string;
    suffix: string;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const connectedTabs = tabs.filter((t) => t.status === "connected");
  const selectedCount = connectedTabs.filter((t) =>
    selectedTabIds.has(t.id)
  ).length;

  // Pick the best reference terminal for Tab completion: active tab if connected & selected, else first selected
  const refTab =
    (activeTab &&
      activeTab.status === "connected" &&
      selectedTabIds.has(activeTab.id) &&
      activeTab) ||
    connectedTabs.find((t) => selectedTabIds.has(t.id)) ||
    activeTab ||
    connectedTabs[0] ||
    null;

  const clearSuggestions = () => {
    setSuggestions([]);
    setSelectedSugIdx(0);
    completionCtxRef.current = null;
  };

  const applyCompletion = (
    prefix: string,
    replacement: string,
    suffix: string,
    addTrailingSpace: boolean
  ) => {
    const trailing =
      addTrailingSpace && !replacement.endsWith("/") && !suffix.startsWith(" ")
        ? " "
        : "";
    const nextCmd = `${prefix}${replacement}${trailing}${suffix}`;
    const nextCursor = prefix.length + replacement.length + trailing.length;
    setCommand(nextCmd);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const handleTabComplete = async (reverse: boolean) => {
    if (!refTab) return;

    // Cycle through existing suggestions if already open
    if (suggestions.length > 1 && completionCtxRef.current) {
      const nextIdx = reverse
        ? (selectedSugIdx - 1 + suggestions.length) % suggestions.length
        : (selectedSugIdx + 1) % suggestions.length;
      setSelectedSugIdx(nextIdx);
      const { prefix, suffix } = completionCtxRef.current;
      applyCompletion(prefix, suggestions[nextIdx], suffix, false);
      return;
    }

    const input = inputRef.current;
    const cursor = input?.selectionStart ?? command.length;
    const before = command.slice(0, cursor);
    const suffix = command.slice(cursor);

    const lastSpaceIdx = Math.max(before.lastIndexOf(" "), before.lastIndexOf("\t"));
    const tokenStart = lastSpaceIdx + 1;
    const prefix = before.slice(0, tokenStart);
    const token = before.slice(tokenStart);
    const isFirstWord = prefix.trim().length === 0;

    setCompleting(true);
    try {
      const target = refTab.isLocal ? null : hostToSftpTarget(refTab.host);
      const cwd = refTab.cwd ?? null;
      const matches = await api.completeCommandToken(
        target,
        cwd,
        token,
        isFirstWord
      );

      if (matches.length === 0) {
        clearSuggestions();
        return;
      }

      if (matches.length === 1) {
        clearSuggestions();
        applyCompletion(prefix, matches[0], suffix, true);
        return;
      }

      const lcp = longestCommonPrefix(matches);
      completionCtxRef.current = { prefix, suffix };
      setSuggestions(matches);
      setSelectedSugIdx(0);
      if (lcp.length > token.length) {
        applyCompletion(prefix, lcp, suffix, false);
      }
    } catch {
      clearSuggestions();
    } finally {
      setCompleting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim() || selectedCount === 0) return;
    const cmd = command;
    clearSuggestions();
    onBroadcastCommand(cmd, true);
    setHistory((prev) =>
      prev[0] === cmd ? prev : [cmd, ...prev].slice(0, 50)
    );
    setHistIdx(-1);
    setCommand("");
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Tab") {
      e.preventDefault();
      handleTabComplete(e.shiftKey);
      return;
    }
    if (e.key === "ArrowUp" && history.length > 0) {
      e.preventDefault();
      clearSuggestions();
      const next = Math.min(histIdx + 1, history.length - 1);
      setHistIdx(next);
      setCommand(history[next]);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      clearSuggestions();
      if (histIdx <= 0) {
        setHistIdx(-1);
        setCommand("");
      } else {
        const next = histIdx - 1;
        setHistIdx(next);
        setCommand(history[next]);
      }
    } else if (e.key === "Escape") {
      if (suggestions.length > 0) {
        e.preventDefault();
        clearSuggestions();
      } else {
        onClose();
      }
    }
  };

  return (
    <div className="animate-pop-in flex flex-col gap-1.5 px-3 py-2 bg-[#FFF8F1] dark:bg-[#1E1610] border-b border-amber-200/90 dark:border-orange-500/30 shrink-0 select-none">
      {/* Row 1: Target terminals selector + quick controls */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 shrink-0">
            <Radio className="w-3.5 h-3.5" />
            <span>群发目标 ({selectedCount})</span>
          </span>

          {connectedTabs.length === 0 ? (
            <span className="text-[11px] text-slate-400">暂无已连接终端</span>
          ) : (
            connectedTabs.map((t) => {
              const checked = selectedTabIds.has(t.id);
              const label = t.isLocal
                ? "本机终端"
                : t.host.displayName ||
                  t.host.aliases[0] ||
                  (t.host.fromSshConfig ? t.host.host : t.host.hostName);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onToggleTab(t.id)}
                  className={`btn-press inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border transition-colors ${
                    checked
                      ? "bg-orange-500/15 dark:bg-orange-500/20 border-orange-400/60 dark:border-orange-500/50 text-orange-800 dark:text-orange-200 font-medium"
                      : "bg-white dark:bg-[#0F131C] border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600"
                  }`}
                >
                  <span
                    className={`w-3 h-3 rounded-full flex items-center justify-center ${
                      checked
                        ? "bg-orange-500 text-white"
                        : "border border-slate-300 dark:border-slate-600"
                    }`}
                  >
                    {checked && <Check className="w-2 h-2 stroke-[3]" />}
                  </span>
                  <span className="max-w-[140px] truncate">{label}</span>
                  {visibleTabIds.has(t.id) && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"
                      title="当前分屏可见"
                    />
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
          <button
            type="button"
            onClick={onSelectVisible}
            className="px-1.5 py-0.5 rounded hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          >
            当前同屏
          </button>
          <button
            type="button"
            onClick={onSelectAll}
            className="px-1.5 py-0.5 rounded hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          >
            全选
          </button>
          <button
            type="button"
            onClick={onToggleLiveSync}
            className={`btn-press inline-flex items-center gap-1 px-2 py-0.5 rounded border transition-colors ${
              liveSync
                ? "bg-amber-100 dark:bg-amber-500/20 border-amber-400 dark:border-amber-500/60 text-amber-900 dark:text-amber-200 font-medium"
                : "bg-white dark:bg-[#0d111a] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
            title="在终端内敲键盘时同步发送到所有勾选终端"
          >
            <Keyboard className="w-3 h-3" />
            <span>{liveSync ? "同步中" : "实时同步"}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            title="关闭群发栏 (ESC)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Row 2: Live Sync Banner OR Command Input */}
      {liveSync ? (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-300/80 dark:border-amber-500/40 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
            <span className="truncate">
              实时同步中 · 已选 <strong>{selectedCount}</strong> 个终端
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={onBroadcastCtrlC}
              className="btn-press inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 text-[11px] font-medium"
            >
              <OctagonX className="w-3 h-3" />
              <span>Ctrl+C</span>
            </button>
            <button
              type="button"
              onClick={onToggleLiveSync}
              className="btn-press px-2 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-100 text-[11px] font-medium"
            >
              退出同步
            </button>
          </div>
        </div>
      ) : (
        <div className="relative flex flex-col gap-1.5">
          {/* Tab Completion Candidates Strip */}
          {suggestions.length > 1 && (
            <div className="flex items-center gap-1 flex-wrap max-h-24 overflow-y-auto px-2 py-1.5 rounded-lg bg-white dark:bg-[#0f1420] border border-sky-200 dark:border-sky-500/30 shadow-sm text-[11px] font-mono">
              <span className="text-[10px] text-slate-400 dark:text-slate-500 mr-1 shrink-0 font-sans">
                Tab 补全 ({suggestions.length}):
              </span>
              {suggestions.map((item, idx) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    if (completionCtxRef.current) {
                      const { prefix, suffix } = completionCtxRef.current;
                      applyCompletion(prefix, item, suffix, true);
                    }
                    clearSuggestions();
                  }}
                  className={`px-1.5 py-0.5 rounded transition-colors ${
                    idx === selectedSugIdx
                      ? "bg-sky-500 text-white font-medium"
                      : "bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-sky-100 dark:hover:bg-sky-500/20"
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
            <div className="relative flex-1 flex items-center">
              <input
                ref={inputRef}
                autoFocus
                value={command}
                onChange={(e) => {
                  setCommand(e.target.value);
                  if (suggestions.length > 0) clearSuggestions();
                }}
                onKeyDown={handleKeyDown}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder={
                  selectedCount > 0
                    ? `群发命令至 ${selectedCount} 个终端（Tab 补全 · ↑↓ 历史）`
                    : "请先勾选目标终端..."
                }
                className="w-full px-3 py-1.5 pr-8 rounded-lg bg-white dark:bg-[#0b0e16] border border-slate-300 dark:border-slate-700 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none"
              />
              {completing && (
                <Loader2 className="w-3.5 h-3.5 text-sky-500 animate-spin absolute right-2.5 pointer-events-none" />
              )}
            </div>
            <button
              type="submit"
              disabled={!command.trim() || selectedCount === 0}
              className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-medium shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>群发执行</span>
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={onBroadcastCtrlC}
              className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/25 disabled:opacity-40 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-medium shrink-0"
              title="向所有勾选终端同时发送 Ctrl+C（停止 tail -f 等命令）"
            >
              <OctagonX className="w-3.5 h-3.5" />
              <span>Ctrl+C</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
