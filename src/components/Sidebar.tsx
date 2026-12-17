import React, { useMemo, useState } from "react";
import {
  Search,
  RefreshCw,
  Plus,
  Star,
  ChevronRight,
  Terminal as TerminalIcon,
  Pencil,
  Shield,
  Settings,
  PanelLeftClose,
  Trash2,
  KeyRound,
  Sun,
  Moon,
  ArrowUpCircle,
  Check,
  AlertCircle,
} from "lucide-react";
import type { SshHostConfig } from "../types";
import type { AppUpdaterState } from "../hooks/useAppUpdater";

interface SidebarProps {
  hosts: SshHostConfig[];
  activeHostKeys: Set<string>;
  isDark: boolean;
  onToggleTheme: () => void;
  onConnect: (host: SshHostConfig) => void;
  onOpenLocal: () => void;
  onOpenPalette: () => void;
  onOpenPublicKeys: () => void;
  onEditHost: (host: SshHostConfig) => void;
  onDeleteHost: (host: SshHostConfig) => void;
  onToggleFavorite: (host: SshHostConfig) => void;
  onAddHost: () => void;
  onRefresh: () => void;
  onOpenSettings: () => void;
  onCollapse: () => void;
  refreshing: boolean;
  updater: AppUpdaterState;
}

export const Sidebar: React.FC<SidebarProps> = ({
  hosts,
  activeHostKeys,
  isDark,
  onToggleTheme,
  onConnect,
  onOpenLocal,
  onOpenPalette,
  onOpenPublicKeys,
  onEditHost,
  onDeleteHost,
  onToggleFavorite,
  onAddHost,
  onRefresh,
  onOpenSettings,
  onCollapse,
  refreshing,
  updater,
}) => {
  const hasUpdate = updater.status === "available";
  const [search, setSearch] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<
    Record<string, boolean>
  >({});

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return hosts;
    return hosts.filter(
      (h) =>
        h.host.toLowerCase().includes(q) ||
        h.hostName.toLowerCase().includes(q) ||
        (h.displayName && h.displayName.toLowerCase().includes(q)) ||
        h.group.toLowerCase().includes(q) ||
        h.notes.toLowerCase().includes(q) ||
        h.user.toLowerCase().includes(q) ||
        h.aliases.some((a) => a.toLowerCase().includes(q))
    );
  }, [hosts, search]);

  const favorites = useMemo(
    () => filtered.filter((h) => h.favorite),
    [filtered]
  );

  const grouped = useMemo(() => {
    const map = new Map<string, SshHostConfig[]>();
    for (const h of filtered) {
      const g = h.group || "未分组";
      const list = map.get(g) ?? [];
      list.push(h);
      map.set(g, list);
    }
    return Array.from(map.entries()).sort((a, b) =>
      a[0].localeCompare(b[0], "zh-CN")
    );
  }, [filtered]);

  const toggleGroup = (g: string) => {
    setExpandedGroups((prev) => ({ ...prev, [g]: !prev[g] }));
  };

  const renderHostCard = (host: SshHostConfig) => {
    const isConnected = activeHostKeys.has(host.host);
    const title =
      host.displayName ||
      host.aliases[0] ||
      (host.fromSshConfig ? host.host : host.hostName);

    return (
      <div
        key={host.host}
        onClick={() => onConnect(host)}
        className={`btn-press group relative flex flex-col gap-0.5 px-2.5 py-2 mx-1 rounded-[10px] cursor-pointer select-none border transition-all duration-150 ${
          isConnected
            ? "bg-white dark:bg-[#161E2E] border-[#D6E0EE] dark:border-[#26334D] shadow-[0_2px_8px_rgba(15,23,42,0.06)] dark:shadow-none"
            : "border-transparent hover:bg-white/75 dark:hover:bg-[#131924] hover:border-[#DCE3ED] dark:hover:border-[#222C3E]"
        }`}
      >
        {isConnected && (
          <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-emerald-500 dark:bg-emerald-400" />
        )}

        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="relative flex h-2 w-2 shrink-0">
              {isConnected && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
              )}
              <span
                className={`relative inline-flex rounded-full h-2 w-2 transition-colors ${
                  isConnected
                    ? "bg-emerald-500 dark:bg-emerald-400"
                    : "bg-slate-300 dark:bg-slate-600 group-hover:bg-sky-500 dark:group-hover:bg-sky-400"
                }`}
              />
            </span>
            <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
              {title}
            </span>
          </div>

          <div
            className="flex items-center gap-0.5 opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-150 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => onToggleFavorite(host)}
              className={`p-1 rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 ${
                host.favorite
                  ? "text-amber-500 dark:text-amber-400"
                  : "text-slate-400 dark:text-slate-500 hover:text-amber-500 dark:hover:text-amber-300"
              }`}
              title={host.favorite ? "取消收藏" : "收藏置顶"}
            >
              <Star
                className="w-3 h-3"
                fill={host.favorite ? "currentColor" : "none"}
              />
            </button>
            <button
              onClick={() => onEditHost(host)}
              className="p-1 rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
              title="编辑别名 / 分组 / 默认编码"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              onClick={() => onDeleteHost(host)}
              className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-500/20 text-slate-400 dark:text-slate-500 hover:text-rose-600 dark:hover:text-rose-400"
              title="删除服务器"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-1 pl-3.5 text-[10px] font-mono text-slate-500">
          <span className="truncate">
            {host.user}@{host.hostName}
            {host.port !== 22 ? `:${host.port}` : ""}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {host.proxyJump && (
              <span
                className="text-indigo-500 dark:text-indigo-400"
                title={`通过跳板机 ${host.proxyJump}`}
              >
                <Shield className="w-2.5 h-2.5" />
              </span>
            )}
            {host.encoding !== "auto" && (
              <span
                className={`px-1 rounded text-[9px] font-sans font-semibold ${
                  host.encoding === "gbk"
                    ? "bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300"
                    : "bg-sky-100 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300"
                }`}
              >
                {host.encoding.toUpperCase()}
              </span>
            )}
          </div>
        </div>

        {host.notes && (
          <div className="pl-3.5 text-[10px] text-slate-500 truncate">
            {host.notes}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className="flex flex-col w-[248px] h-full bg-transparent shrink-0 select-none">
      {/* Brand header */}
      <div className="flex items-center justify-between pt-1.5 pb-2.5 px-1.5">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shadow-sm shadow-blue-500/20">
            <TerminalIcon className="w-3.5 h-3.5 text-white" />
          </div>
          <div>
            <div className="text-xs font-bold tracking-tight text-slate-900 dark:text-slate-100">
              MySSH
            </div>
            <div className="text-[10px] text-slate-500 whitespace-nowrap">
              {hosts.length} 台
              {activeHostKeys.size > 0 && (
                <span className="ml-1 text-emerald-600 dark:text-emerald-400 font-medium">
                  · {activeHostKeys.size} 在线
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-0.5">
          <button
            onClick={onToggleTheme}
            className="btn-press p-1.5 rounded-lg hover:bg-white/80 dark:hover:bg-[#161E2E] text-slate-500 dark:text-amber-400 hover:text-slate-900 dark:hover:text-amber-300 transition-colors"
            title={isDark ? "切换到浅色模式" : "切换到深色模式"}
          >
            {isDark ? (
              <Sun className="w-3.5 h-3.5" />
            ) : (
              <Moon className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            onClick={onRefresh}
            className="btn-press p-1.5 rounded-lg hover:bg-white/80 dark:hover:bg-[#161E2E] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            title="重新读取 ~/.ssh/config"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
          </button>
          <button
            onClick={onOpenPublicKeys}
            className="btn-press p-1.5 rounded-lg hover:bg-white/80 dark:hover:bg-[#161E2E] text-slate-500 dark:text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
            title="查看 / 复制本机 SSH 公钥"
          >
            <KeyRound className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenSettings}
            className="relative btn-press p-1.5 rounded-lg hover:bg-white/80 dark:hover:bg-[#161E2E] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            title={hasUpdate ? "偏好设置（有新版本可用）" : "偏好设置"}
          >
            <Settings className="w-3.5 h-3.5" />
            {hasUpdate && (
              <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-blue-500" />
            )}
          </button>
          <button
            onClick={onCollapse}
            className="btn-press p-1.5 rounded-lg hover:bg-white/80 dark:hover:bg-[#161E2E] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            title="收起侧边栏 (⌘B)"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Search Pill + Quick Actions Row */}
      <div className="px-1 pb-2.5 space-y-2">
        <div className="flex items-center gap-1.5 h-[34px] px-2.5 rounded-[10px] bg-white/90 dark:bg-[#131924] border border-[#D8E0EA] dark:border-[#222C3E] focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/15 transition-all">
          <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索主机..."
            className="flex-1 bg-transparent text-xs text-slate-800 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 outline-none min-w-0"
          />
          <button
            onClick={onOpenPalette}
            className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1C2436] hover:bg-blue-50 dark:hover:bg-blue-500/20 text-[10px] font-mono text-slate-400 hover:text-blue-600 dark:hover:text-blue-300 transition-colors shrink-0"
            title="打开全局快速搜索 (⌘K)"
          >
            ⌘K
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={onOpenLocal}
            className="btn-press flex items-center justify-center gap-1.5 h-8 px-2 rounded-[9px] bg-white dark:bg-[#131924] hover:bg-blue-50/70 dark:hover:bg-[#1B2436] border border-[#DCE3ED] dark:border-[#222C3E] hover:border-blue-300 dark:hover:border-blue-500/40 text-[11.5px] font-medium text-slate-700 dark:text-slate-200 transition-colors"
            title="打开本机 macOS 终端 (⌘T)"
          >
            <TerminalIcon className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>本机终端</span>
          </button>
          <button
            onClick={onAddHost}
            className="btn-press flex items-center justify-center gap-1.5 h-8 px-2 rounded-[9px] bg-white dark:bg-[#131924] hover:bg-blue-50/70 dark:hover:bg-[#1B2436] border border-[#DCE3ED] dark:border-[#222C3E] hover:border-blue-300 dark:hover:border-blue-500/40 text-[11.5px] font-medium text-slate-700 dark:text-slate-200 transition-colors"
            title="添加自定义服务器"
          >
            <Plus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>新建主机</span>
          </button>
        </div>
      </div>

      {/* Host Groups */}
      <div className="flex-1 overflow-y-auto py-2 space-y-1.5">
        {favorites.length > 0 && (
          <div className="mb-2">
            <div className="flex items-center gap-1.5 px-3.5 mb-1 text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400/90">
              <Star className="w-3 h-3" fill="currentColor" />
              <span>常用收藏</span>
            </div>
            <div className="space-y-0.5">{favorites.map(renderHostCard)}</div>
          </div>
        )}

        {grouped.map(([groupName, groupHosts]) => {
          const isSearching = search.trim().length > 0;
          const expanded = isSearching || !!expandedGroups[groupName];
          const activeCount = groupHosts.filter((h) =>
            activeHostKeys.has(h.host)
          ).length;

          return (
            <div key={groupName}>
              <button
                onClick={() => toggleGroup(groupName)}
                className="flex items-center justify-between w-full px-3 py-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <ChevronRight
                    className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                      expanded ? "rotate-90 text-sky-600 dark:text-sky-400" : ""
                    }`}
                  />
                  <span className="truncate">{groupName}</span>
                  {activeCount > 0 && !expanded && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400 shrink-0"
                      title={`该分组有 ${activeCount} 台已连接`}
                    />
                  )}
                </div>
                <span className="px-1.5 py-0.2 rounded-full bg-slate-200/70 dark:bg-slate-800/80 text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                  {groupHosts.length}
                </span>
              </button>
              {expanded && (
                <div className="space-y-0.5 mt-0.5 mb-1.5 animate-fade-in">
                  {groupHosts.map(renderHostCard)}
                </div>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="py-10 px-4 text-center text-xs text-slate-500">
            无匹配主机
          </div>
        )}
      </div>

      {/* Slim version & update footer */}
      <div className="mt-1.5 pt-2 px-1.5 border-t border-slate-200/70 dark:border-[#1E2738] flex items-center justify-between gap-2 text-[11px]">
        <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
          v{updater.currentVersion || "0.1.0"}
        </span>

        {updater.status === "available" && updater.availableVersion ? (
          <button
            type="button"
            onClick={() => updater.installUpdate()}
            title={
              updater.releaseNotes
                ? `点击立即更新到 v${updater.availableVersion}\n\n${updater.releaseNotes}`
                : `点击立即更新到 v${updater.availableVersion} 并重启`
            }
            className="btn-press inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium text-[10px] shadow-sm transition-colors"
          >
            <ArrowUpCircle className="w-3 h-3" />
            <span>更新 v{updater.availableVersion}</span>
          </button>
        ) : updater.status === "downloading" ||
          updater.status === "installing" ? (
          <span className="inline-flex items-center gap-1 text-[10px] font-mono text-blue-600 dark:text-blue-400">
            <RefreshCw className="w-3 h-3 animate-spin" />
            <span>
              {updater.status === "installing"
                ? "安装中..."
                : updater.totalBytes && updater.totalBytes > 0
                ? `下载 ${Math.min(
                    100,
                    Math.round(
                      (updater.downloadedBytes / updater.totalBytes) * 100
                    )
                  )}%`
                : "下载中..."}
            </span>
          </span>
        ) : (
          <button
            type="button"
            disabled={updater.status === "checking"}
            onClick={() => updater.checkForUpdates(false)}
            title={
              updater.status === "error" && updater.error
                ? `检查更新失败: ${updater.error}（点击重试）`
                : "检查 GitHub 最新版本"
            }
            className={`btn-press inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] transition-colors disabled:opacity-60 ${
              updater.status === "up-to-date"
                ? "text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10"
                : updater.status === "error"
                ? "text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-white/80 dark:hover:bg-[#161E2E]"
            }`}
          >
            {updater.status === "checking" ? (
              <RefreshCw className="w-3 h-3 animate-spin" />
            ) : updater.status === "up-to-date" ? (
              <Check className="w-3 h-3" />
            ) : updater.status === "error" ? (
              <AlertCircle className="w-3 h-3" />
            ) : (
              <RefreshCw className="w-3 h-3" />
            )}
            <span>
              {updater.status === "checking"
                ? "检查中..."
                : updater.status === "up-to-date"
                ? "已是最新"
                : updater.status === "error"
                ? "检查失败"
                : "检查更新"}
            </span>
          </button>
        )}
      </div>
    </aside>
  );
};
