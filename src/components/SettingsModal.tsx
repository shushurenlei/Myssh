import React, { useEffect, useState } from "react";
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
  Plug,
  Copy,
  Check,
  Eye,
  EyeOff,
  KeyRound,
} from "lucide-react";
import {
  DEFAULT_SETTINGS,
  FONT_PRESETS,
  SCROLLBACK_PRESETS,
  type AppSettings,
  type ThemeMode,
} from "../hooks/useAppSettings";
import type { AppUpdaterState } from "../hooks/useAppUpdater";
import type { McpStatus } from "../types";
import { api } from "../api";
import { CustomSelect } from "./CustomSelect";

interface SettingsModalProps {
  settings: AppSettings;
  updater: AppUpdaterState;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onNotify?: (msg: string) => void;
  onClose: () => void;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  updater,
  onUpdate,
  onNotify,
  onClose,
}) => {
  const [mcpStatus, setMcpStatus] = useState<McpStatus | null>(null);
  const [mcpPortInput, setMcpPortInput] = useState("31942");
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [showMcpToken, setShowMcpToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<
    "token" | "claude" | "codex" | "agy" | null
  >(null);

  useEffect(() => {
    api
      .mcpGetStatus()
      .then((status) => {
        setMcpStatus(status);
        setMcpPortInput(String(status.config.port));
        setMcpError(status.lastError ?? null);
      })
      .catch((err) => setMcpError(String(err)));
  }, []);

  const markCopied = (
    key: "token" | "claude" | "codex" | "agy",
    toastText: string
  ) => {
    setCopiedKey(key);
    onNotify?.(toastText);
    setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr));
    }, 1800);
  };

  const parseMcpPort = (): number | null => {
    const parsed = Number(mcpPortInput.trim());
    if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
      setMcpError("端口需为 1024 ~ 65535 之间的整数");
      return null;
    }
    return parsed;
  };

  const handleToggleMcp = async (nextEnabled: boolean) => {
    const port = parseMcpPort();
    if (port === null) return;
    setMcpBusy(true);
    setMcpError(null);
    try {
      const updated = await api.mcpUpdateConfig(
        nextEnabled,
        port,
        mcpStatus?.config.maskIps,
        mcpStatus?.config.autoOpenConfiguredHost
      );
      setMcpStatus(updated);
      setMcpPortInput(String(updated.config.port));
      setMcpError(updated.lastError ?? null);
      if (updated.running) {
        onNotify?.(`本地 MCP 服务已启动（127.0.0.1:${updated.config.port}）`);
      } else if (!nextEnabled) {
        onNotify?.("本地 MCP 服务已停止");
      }
    } catch (err) {
      setMcpError(String(err));
    } finally {
      setMcpBusy(false);
    }
  };

  const handleApplyMcpPort = async () => {
    if (!mcpStatus) return;
    const port = parseMcpPort();
    if (port === null || port === mcpStatus.config.port) return;
    setMcpBusy(true);
    setMcpError(null);
    try {
      const updated = await api.mcpUpdateConfig(
        mcpStatus.config.enabled,
        port,
        mcpStatus.config.maskIps,
        mcpStatus.config.autoOpenConfiguredHost
      );
      setMcpStatus(updated);
      setMcpPortInput(String(updated.config.port));
      setMcpError(updated.lastError ?? null);
      onNotify?.(`MCP 端口已更新为 ${updated.config.port}`);
    } catch (err) {
      setMcpError(String(err));
    } finally {
      setMcpBusy(false);
    }
  };

  const handleUpdateMcpMaskIps = async (nextMaskIps: boolean) => {
    if (!mcpStatus || mcpStatus.config.maskIps === nextMaskIps) return;
    setMcpBusy(true);
    setMcpError(null);
    try {
      const updated = await api.mcpUpdateConfig(
        mcpStatus.config.enabled,
        mcpStatus.config.port,
        nextMaskIps,
        mcpStatus.config.autoOpenConfiguredHost
      );
      setMcpStatus(updated);
      setMcpError(updated.lastError ?? null);
      onNotify?.(
        nextMaskIps
          ? "MCP 已切换为严格脱敏（隐藏 IPv4）"
          : "MCP 已切换为凭据脱敏（保留 IPv4）"
      );
    } catch (err) {
      setMcpError(String(err));
    } finally {
      setMcpBusy(false);
    }
  };

  const handleToggleMcpAutoOpen = async (nextAutoOpen: boolean) => {
    if (!mcpStatus) return;
    setMcpBusy(true);
    setMcpError(null);
    try {
      const updated = await api.mcpUpdateConfig(
        mcpStatus.config.enabled,
        mcpStatus.config.port,
        mcpStatus.config.maskIps,
        nextAutoOpen
      );
      setMcpStatus(updated);
      setMcpError(updated.lastError ?? null);
      onNotify?.(
        nextAutoOpen
          ? "已允许 MCP 自动打开已配置主机终端"
          : "已改为由人工确认后打开 MCP 主机终端"
      );
    } catch (err) {
      setMcpError(String(err));
    } finally {
      setMcpBusy(false);
    }
  };

  const handleRegenerateMcpToken = async () => {
    setMcpBusy(true);
    setMcpError(null);
    try {
      const updated = await api.mcpRegenerateToken();
      setMcpStatus(updated);
      setMcpError(updated.lastError ?? null);
      onNotify?.("MCP Token 已重置（外部客户端需同步更新配置）");
    } catch (err) {
      setMcpError(String(err));
    } finally {
      setMcpBusy(false);
    }
  };

  const handleCopyText = async (
    key: "token" | "claude" | "codex" | "agy",
    text: string,
    toastText: string
  ) => {
    try {
      await api.clipboardWrite(text);
      markCopied(key, toastText);
    } catch (err) {
      setMcpError(`复制失败: ${String(err)}`);
    }
  };

  const maskedToken = mcpStatus?.config.token
    ? `${mcpStatus.config.token.slice(0, 4)}••••••••••••••••••••${mcpStatus.config.token.slice(-4)}`
    : "••••••••••••••••••••••••";

  const themeOptions: { id: ThemeMode; label: string; icon: React.ReactNode }[] =
    [
      { id: "system", label: "跟随系统", icon: <Monitor className="w-3.5 h-3.5" /> },
      { id: "light", label: "浅色模式", icon: <Sun className="w-3.5 h-3.5" /> },
      { id: "dark", label: "深色模式", icon: <Moon className="w-3.5 h-3.5" /> },
    ];

  return (
    <div className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 dark:bg-black/60 backdrop-blur-sm p-4">
      <div className="animate-modal-in w-full max-w-md max-h-[86vh] flex flex-col rounded-[14px] bg-white dark:bg-[#131924] border border-[#D8E0EA] dark:border-[#253046] shadow-[0_20px_50px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.65)] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 rounded-t-[14px] border-b border-[#E2E8F0] dark:border-[#222C3E] bg-[#F8FAFC] dark:bg-[#161C29] shrink-0">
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

        <div className="p-4 space-y-4 text-xs overflow-y-auto flex-1 min-h-0">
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

          {/* Local MCP Server */}
          <div className="p-3 rounded-[10px] bg-[#F8FAFC] dark:bg-[#0F141E] border border-[#E2E8F0] dark:border-[#222C3E] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 flex-wrap">
                  <Plug className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>本地 MCP 服务</span>
                  {mcpStatus?.running ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      运行中 127.0.0.1:{mcpStatus.config.port}
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-[#1B2436] text-[10px] text-slate-500 dark:text-slate-400">
                      未启动
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  兼容 Claude Code / Codex，仅监听本机且强制审批与凭据脱敏
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={Boolean(mcpStatus?.config.enabled)}
                disabled={mcpBusy || !mcpStatus}
                onClick={() => handleToggleMcp(!mcpStatus?.config.enabled)}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                  mcpStatus?.config.enabled
                    ? "bg-blue-600"
                    : "bg-slate-300 dark:bg-slate-700"
                }`}
                title={
                  mcpStatus?.config.enabled
                    ? "关闭本地 MCP 服务"
                    : "开启本地 MCP 服务"
                }
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                    mcpStatus?.config.enabled
                      ? "translate-x-[18px]"
                      : "translate-x-[3px]"
                  }`}
                />
              </button>
            </div>

            {/* Port & Token */}
            {mcpStatus && (
              <div className="space-y-2 pt-1 border-t border-slate-200/70 dark:border-[#222C3E]">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] text-slate-600 dark:text-slate-400 shrink-0">
                    监听端口
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-mono text-slate-400">
                      127.0.0.1:
                    </span>
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      value={mcpPortInput}
                      disabled={mcpBusy}
                      onChange={(e) => setMcpPortInput(e.target.value)}
                      onBlur={handleApplyMcpPort}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.currentTarget.blur();
                        }
                      }}
                      className="w-20 px-2 py-1 rounded-md bg-white dark:bg-[#131924] border border-[#CBD5E1] dark:border-[#253046] text-[11px] font-mono text-slate-800 dark:text-slate-100 outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-1">
                      <KeyRound className="w-3 h-3 text-slate-400" />
                      <span>Bearer Token</span>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setShowMcpToken((v) => !v)}
                        className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-[#1B2436] text-slate-500 dark:text-slate-400"
                        title={showMcpToken ? "隐藏 Token" : "显示 Token"}
                      >
                        {showMcpToken ? (
                          <EyeOff className="w-3 h-3" />
                        ) : (
                          <Eye className="w-3 h-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(
                            "token",
                            mcpStatus.config.token,
                            "已复制 MCP Bearer Token"
                          )
                        }
                        className="btn-press inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-[#161C29] hover:bg-slate-100 dark:hover:bg-[#1B2436] border border-[#CBD5E1] dark:border-[#253046] text-[10px] text-slate-700 dark:text-slate-200"
                      >
                        {copiedKey === "token" ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>复制 Token</span>
                      </button>
                      <button
                        type="button"
                        disabled={mcpBusy}
                        onClick={handleRegenerateMcpToken}
                        className="btn-press inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-[#161C29] hover:bg-slate-100 dark:hover:bg-[#1B2436] border border-[#CBD5E1] dark:border-[#253046] text-[10px] text-slate-600 dark:text-slate-300 disabled:opacity-50"
                        title="生成新 Token 并重启监听"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>重置</span>
                      </button>
                    </div>
                  </div>
                  <div className="px-2 py-1 rounded-md bg-white/90 dark:bg-[#131924] border border-slate-200/80 dark:border-[#222C3E] font-mono text-[10px] text-slate-600 dark:text-slate-300 truncate select-all">
                    {showMcpToken ? mcpStatus.config.token : maskedToken}
                  </div>
                </div>

                {/* Redaction level */}
                <div className="space-y-1 pt-1 border-t border-slate-200/70 dark:border-[#222C3E]">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                      脱敏级别
                    </span>
                    <span className="text-[10px] text-slate-400 dark:text-slate-500">
                      密码/Token/私钥/手机号始终脱敏
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={mcpBusy}
                      onClick={() => handleUpdateMcpMaskIps(false)}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium transition-colors disabled:opacity-50 ${
                        !mcpStatus.config.maskIps
                          ? "bg-[#EFF6FF] dark:bg-blue-500/15 border-blue-500 text-[#1D4ED8] dark:text-blue-300"
                          : "bg-white dark:bg-[#131924] border-[#CBD5E1] dark:border-[#253046] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2436]"
                      }`}
                    >
                      凭据脱敏（保留 IP）
                    </button>
                    <button
                      type="button"
                      disabled={mcpBusy}
                      onClick={() => handleUpdateMcpMaskIps(true)}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium transition-colors disabled:opacity-50 ${
                        mcpStatus.config.maskIps
                          ? "bg-[#EFF6FF] dark:bg-blue-500/15 border-blue-500 text-[#1D4ED8] dark:text-blue-300"
                          : "bg-white dark:bg-[#131924] border-[#CBD5E1] dark:border-[#253046] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2436]"
                      }`}
                    >
                      严格脱敏（隐藏 IP）
                    </button>
                  </div>
                </div>

                {/* Auto-open configured host */}
                <label className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-[#222C3E] text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                  <div>
                    <div className="text-[11px] font-medium">
                      允许 MCP 自动打开已配置主机终端
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      关闭时每次新开连接均弹出右下角确认卡
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    disabled={mcpBusy}
                    checked={mcpStatus.config.autoOpenConfiguredHost}
                    onChange={(e) => handleToggleMcpAutoOpen(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-sky-600 shrink-0"
                  />
                </label>

                {mcpStatus.config.enabled && (
                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText(
                          "claude",
                          `claude mcp add --scope user --transport http myssh http://127.0.0.1:${mcpStatus.config.port}/mcp --header "Authorization: Bearer ${mcpStatus.config.token}"`,
                          "已复制 Claude Code 全局接入命令"
                        )
                      }
                      className="btn-press inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-white dark:bg-[#161C29] hover:bg-blue-50 dark:hover:bg-blue-500/15 border border-[#CBD5E1] dark:border-[#253046] hover:border-blue-400/70 text-[10px] font-medium text-slate-700 dark:text-slate-200"
                    >
                      {copiedKey === "claude" ? (
                        <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                      ) : (
                        <Copy className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                      )}
                      <span className="truncate">复制 Claude Code 接入命令</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText(
                          "codex",
                          `[mcp_servers.myssh]\nurl = "http://127.0.0.1:${mcpStatus.config.port}/mcp"\nhttp_headers = { Authorization = "Bearer ${mcpStatus.config.token}" }`,
                          "已复制 Codex ~/.codex/config.toml 配置"
                        )
                      }
                      className="btn-press inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-white dark:bg-[#161C29] hover:bg-blue-50 dark:hover:bg-blue-500/15 border border-[#CBD5E1] dark:border-[#253046] hover:border-blue-400/70 text-[10px] font-medium text-slate-700 dark:text-slate-200"
                    >
                      {copiedKey === "codex" ? (
                        <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                      ) : (
                        <Copy className="w-3 h-3 text-violet-600 dark:text-violet-400 shrink-0" />
                      )}
                      <span className="truncate">复制 Codex 配置</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText(
                          "agy",
                          JSON.stringify(
                            {
                              myssh: {
                                url: `http://127.0.0.1:${mcpStatus.config.port}/mcp`,
                                headers: {
                                  Authorization: `Bearer ${mcpStatus.config.token}`,
                                },
                              },
                            },
                            null,
                            2
                          ),
                          "已复制 Antigravity ~/.gemini/config/mcp_config.json 配置"
                        )
                      }
                      className="col-span-2 btn-press inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-white dark:bg-[#161C29] hover:bg-blue-50 dark:hover:bg-blue-500/15 border border-[#CBD5E1] dark:border-[#253046] hover:border-blue-400/70 text-[10px] font-medium text-slate-700 dark:text-slate-200"
                    >
                      {copiedKey === "agy" ? (
                        <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                      ) : (
                        <Copy className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      )}
                      <span className="truncate">复制 Antigravity 配置</span>
                    </button>
                  </div>
                )}

                {mcpError && (
                  <div className="flex items-start gap-1 text-[10px] text-rose-600 dark:text-rose-400">
                    <AlertCircle className="w-3 h-3 shrink-0 mt-0.5" />
                    <span className="break-all">{mcpError}</span>
                  </div>
                )}
              </div>
            )}
          </div>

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
