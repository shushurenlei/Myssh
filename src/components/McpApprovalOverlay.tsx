import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Eye,
  Loader2,
  Play,
  Plug,
  Server,
  ShieldAlert,
  Square,
  Terminal as TerminalIcon,
} from "lucide-react";
import { api } from "../api";
import type {
  McpApprovalRequest,
  McpOpenTerminalRequest,
  TerminalCommandPreview,
} from "../types";

export interface McpApprovalItem {
  request: McpApprovalRequest;
  preview: TerminalCommandPreview;
  editedCommand: string;
  status: "pending" | "running";
  submitting?: boolean;
}

export interface McpOpenTerminalApprovalItem {
  request: McpOpenTerminalRequest;
  connecting?: boolean;
}

interface McpApprovalOverlayProps {
  items: McpApprovalItem[];
  openRequests: McpOpenTerminalApprovalItem[];
  activeTabId: string | null;
  getTerminalRecentLines: (tabId: string) => string;
  onFocusTerminal: (tabId: string) => void;
  onUpdateEditedCommand: (requestId: string, nextCommand: string) => void;
  onUpdatePreview: (requestId: string, preview: TerminalCommandPreview) => void;
  onApprove: (requestId: string) => void;
  onReject: (requestId: string) => void;
  onApproveOpenTerminal: (requestId: string) => void;
  onRejectOpenTerminal: (requestId: string) => void;
  onNotify: (msg: string) => void;
}

function isTerminalLikelyIdle(recentText: string): boolean {
  const lines = recentText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return true;
  const last = lines[lines.length - 1];
  return /[$#%>❯➜]\s*$/.test(last);
}

export const McpApprovalOverlay: React.FC<McpApprovalOverlayProps> = ({
  items,
  openRequests,
  activeTabId,
  getTerminalRecentLines,
  onFocusTerminal,
  onUpdateEditedCommand,
  onUpdatePreview,
  onApprove,
  onReject,
  onApproveOpenTerminal,
  onRejectOpenTerminal,
  onNotify,
}) => {
  const [reclassifyingId, setReclassifyingId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const runningCommand = useMemo(
    () => items.find((it) => it.status === "running") ?? null,
    [items]
  );

  // Show running command first; otherwise show open-terminal request if any, then earliest pending command
  const currentOpen = useMemo(() => {
    if (runningCommand) return null;
    return openRequests[0] ?? null;
  }, [runningCommand, openRequests]);

  const currentCommand = useMemo(() => {
    if (runningCommand) return runningCommand;
    if (currentOpen) return null;
    return items[0] ?? null;
  }, [runningCommand, currentOpen, items]);

  const totalQueueCount = items.length + openRequests.length;
  const [terminalMayBeBusy, setTerminalMayBeBusy] = useState(false);

  useEffect(() => {
    if (!currentCommand || currentCommand.status !== "pending") {
      setTerminalMayBeBusy(false);
      return;
    }
    try {
      const recent = getTerminalRecentLines(currentCommand.request.tabId);
      setTerminalMayBeBusy(!isTerminalLikelyIdle(recent));
    } catch {
      setTerminalMayBeBusy(false);
    }
  }, [
    currentCommand?.request.requestId,
    currentCommand?.request.tabId,
    currentCommand?.status,
    getTerminalRecentLines,
  ]);

  if (currentOpen) {
    const { request, connecting } = currentOpen;
    const targetAddr = request.isLocal
      ? "本地 Shell 会话"
      : `${request.user ? `${request.user}@` : ""}${request.hostName || request.hostKey || request.displayName}${
          request.port && request.port !== 22 ? `:${request.port}` : ""
        }`;

    return (
      <div className="animate-pop-in fixed bottom-10 right-4 z-40 w-[390px] max-w-[calc(100vw-2rem)] rounded-xl bg-white/96 dark:bg-[#141926]/96 backdrop-blur-md border border-[#D8E0EA] dark:border-[#253046] shadow-[0_18px_44px_rgba(15,23,42,0.22)] dark:shadow-[0_22px_54px_rgba(0,0,0,0.7)] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[#E2E8F0] dark:border-[#222C3E] bg-[#F8FAFC] dark:bg-[#161C29]">
          <div className="flex items-center gap-1.5 min-w-0">
            <Plug className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
              外部 MCP 请求连接主机
            </span>
            {totalQueueCount > 1 && (
              <span className="px-1.5 py-0.5 rounded-full bg-sky-100 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-[10px] font-mono shrink-0">
                1/{totalQueueCount}
              </span>
            )}
          </div>
          <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
            超时 180s
          </span>
        </div>

        {/* Body */}
        <div className="p-3.5 space-y-3 text-xs">
          <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-[#F8FAFC] dark:bg-[#0F141E] border border-[#E2E8F0] dark:border-[#222C3E]">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/15 border border-blue-200/70 dark:border-blue-500/30 flex items-center justify-center shrink-0">
              {request.isLocal ? (
                <TerminalIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Server className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {request.displayName}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 shrink-0">
                  {request.isLocal ? "本机" : "已配置主机"}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {targetAddr}
              </div>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            确认后将在 MySSH 中打开可见终端并建立连接；后续执行命令仍需逐条审批。
          </div>

          {/* Footer actions */}
          <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-slate-200/80 dark:border-[#222C3E]">
            <button
              type="button"
              disabled={connecting}
              onClick={() => onRejectOpenTerminal(request.requestId)}
              className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1B2436] hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-medium disabled:opacity-50"
            >
              <Ban className="w-3 h-3" />
              <span>拒绝</span>
            </button>
            <button
              type="button"
              disabled={connecting}
              onClick={() => onApproveOpenTerminal(request.requestId)}
              className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium disabled:opacity-60"
            >
              {connecting ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>正在连接...</span>
                </>
              ) : (
                <>
                  <Play className="w-3 h-3" />
                  <span>打开终端连接</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!currentCommand) return null;

  const { request, preview, editedCommand, status, submitting } = currentCommand;
  const isTargetFocused = activeTabId === request.tabId;
  const risk = preview.riskLevel;

  const riskBadge =
    risk === "readonly"
      ? {
          text: "只读",
          cls: "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30",
        }
      : risk === "mutating"
      ? {
          text: "需人工确认",
          cls: "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30",
        }
      : {
          text: "已拦截",
          cls: "bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30",
        };

  const handleBlurReclassify = async () => {
    if (status !== "pending") return;
    setReclassifyingId(request.requestId);
    try {
      const updated = await api.mcpPreviewCommand(
        editedCommand,
        request.preview.reason
      );
      onUpdatePreview(request.requestId, updated);
    } catch {
      // Ignore transient preview errors
    } finally {
      setReclassifyingId((curr) => (curr === request.requestId ? null : curr));
    }
  };

  const handleCancelRunning = async () => {
    setCancellingId(request.requestId);
    try {
      await api.aiCancelTerminalCommand(request.sessionId);
      onNotify("已向目标终端发送 Ctrl+C 中止 MCP 命令");
    } catch (err) {
      onNotify(`中止失败: ${String(err)}`);
    } finally {
      setCancellingId((curr) => (curr === request.requestId ? null : curr));
    }
  };

  // Compact running state so user has unobstructed view of live terminal output
  if (status === "running") {
    return (
      <div className="animate-pop-in fixed bottom-10 right-4 z-40 w-[360px] max-w-[calc(100vw-2rem)] rounded-xl bg-white/95 dark:bg-[#141926]/95 backdrop-blur-md border border-sky-300/80 dark:border-sky-500/45 shadow-[0_14px_36px_rgba(15,23,42,0.18)] dark:shadow-[0_18px_46px_rgba(0,0,0,0.65)] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Loader2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 animate-spin shrink-0" />
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
              正在终端执行...
            </span>
            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1B2436] text-[10px] font-medium text-slate-600 dark:text-slate-300 truncate max-w-[120px]">
              {request.terminalLabel}
            </span>
          </div>
          {!isTargetFocused && (
            <button
              type="button"
              onClick={() => onFocusTerminal(request.tabId)}
              className="btn-press inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1B2436] hover:bg-slate-200 dark:hover:bg-slate-700 text-[10px] text-slate-600 dark:text-slate-300 shrink-0"
              title="切换到目标终端"
            >
              <Eye className="w-3 h-3" />
              <span>查看终端</span>
            </button>
          )}
        </div>

        <pre className="px-2 py-1.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono truncate">
          <code>$ {editedCommand || request.preview.command}</code>
        </pre>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[10px] text-slate-500 dark:text-slate-400">
            输出回传将自动脱敏
            {totalQueueCount > 1 ? ` · 队列剩余 ${totalQueueCount - 1}` : ""}
          </span>
          <button
            type="button"
            disabled={cancellingId === request.requestId}
            onClick={handleCancelRunning}
            className="btn-press inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-medium disabled:opacity-50 shrink-0"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            <span>停止 (Ctrl+C)</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="animate-pop-in fixed bottom-10 right-4 z-40 w-[400px] max-w-[calc(100vw-2rem)] rounded-xl bg-white/96 dark:bg-[#141926]/96 backdrop-blur-md border border-[#D8E0EA] dark:border-[#253046] shadow-[0_18px_44px_rgba(15,23,42,0.22)] dark:shadow-[0_22px_54px_rgba(0,0,0,0.7)] overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[#E2E8F0] dark:border-[#222C3E] bg-[#F8FAFC] dark:bg-[#161C29]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Plug className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
            外部 MCP 请求在终端执行
          </span>
          {totalQueueCount > 1 && (
            <span className="px-1.5 py-0.5 rounded-full bg-sky-100 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-[10px] font-mono shrink-0">
              1/{totalQueueCount}
            </span>
          )}
        </div>
        <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
          超时 {request.timeoutSecs}s
        </span>
      </div>

      {/* Body */}
      <div className="p-3.5 space-y-2.5 text-xs">
        {/* Target Terminal + Risk Badge */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <TerminalIcon className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
              {request.terminalLabel}
            </span>
            <span
              className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${riskBadge.cls}`}
            >
              {riskBadge.text}
            </span>
          </div>
          {!isTargetFocused && (
            <button
              type="button"
              onClick={() => onFocusTerminal(request.tabId)}
              className="btn-press inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1B2436] hover:bg-slate-200 dark:hover:bg-slate-700 text-[10px] font-medium text-slate-600 dark:text-slate-300 shrink-0"
            >
              <Eye className="w-3 h-3" />
              <span>查看终端</span>
            </button>
          )}
        </div>

        {/* Reason */}
        {preview.reason && (
          <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
            <span className="text-slate-400 dark:text-slate-500">原因：</span>
            {preview.reason}
          </div>
        )}

        {/* Idle pre-check hint */}
        {terminalMayBeBusy && (
          <div className="flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-[10px] text-amber-800 dark:text-amber-300 leading-relaxed">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              目标终端末尾不像空闲提示符，请确认未处于 vim / tail -f
              等交互程序中再执行。
            </span>
          </div>
        )}

        {/* Editable command input */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
            <span>待执行命令（执行前可直接微调）</span>
            {reclassifyingId === request.requestId && (
              <span className="text-sky-600 dark:text-sky-400">重新分级中...</span>
            )}
          </div>
          <input
            value={editedCommand}
            onChange={(e) =>
              onUpdateEditedCommand(request.requestId, e.target.value)
            }
            onBlur={handleBlurReclassify}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            disabled={submitting}
            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono border border-slate-700 focus:border-sky-500 outline-none disabled:opacity-60"
          />
        </div>

        {/* Mutating risk reasons */}
        {risk === "mutating" && preview.riskReasons.length > 0 && (
          <div className="px-2.5 py-1.5 rounded-lg bg-amber-50/80 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/30 text-[10px] text-amber-800 dark:text-amber-300 space-y-0.5">
            {preview.riskReasons.map((r, idx) => (
              <div key={idx}>• {r}</div>
            ))}
          </div>
        )}

        {/* Blocked error if user edited into dangerous command */}
        {risk === "blocked" && preview.blockedReason && (
          <div className="flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-[10px] text-rose-700 dark:text-rose-300">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{preview.blockedReason}</span>
          </div>
        )}

        {/* Footer actions */}
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/80 dark:border-[#222C3E]">
          <span className="text-[10px] text-slate-400 dark:text-slate-500">
            输出将自动脱敏后回传
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={submitting}
              onClick={() => onReject(request.requestId)}
              className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1B2436] hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-medium disabled:opacity-50"
            >
              <Ban className="w-3 h-3" />
              <span>拒绝</span>
            </button>
            <button
              type="button"
              disabled={submitting || risk === "blocked" || !editedCommand.trim()}
              onClick={() => onApprove(request.requestId)}
              className={`btn-press inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-white text-[11px] font-medium disabled:opacity-45 ${
                risk === "mutating"
                  ? "bg-amber-600 hover:bg-amber-500"
                  : "bg-emerald-600 hover:bg-emerald-500"
              }`}
            >
              {submitting ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Play className="w-3 h-3" />
              )}
              <span>在终端执行</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
