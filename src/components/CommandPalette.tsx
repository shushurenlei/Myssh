import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Server,
  Terminal as TerminalIcon,
  Settings,
  RefreshCw,
  Shield,
  CornerDownLeft,
  Star,
  KeyRound,
} from "lucide-react";
import type { SshHostConfig } from "../types";

interface CommandPaletteProps {
  hosts: SshHostConfig[];
  activeHostKeys: Set<string>;
  onConnectHost: (host: SshHostConfig) => void;
  onOpenLocal: () => void;
  onOpenPublicKeys: () => void;
  onOpenSettings: () => void;
  onRefreshHosts: () => void;
  onClose: () => void;
}

type PaletteItem =
  | { kind: "action"; id: string; title: string; subtitle: string; shortcut?: string; icon: React.ReactNode; run: () => void }
  | { kind: "host"; id: string; host: SshHostConfig };

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  hosts,
  activeHostKeys,
  onConnectHost,
  onOpenLocal,
  onOpenPublicKeys,
  onOpenSettings,
  onRefreshHosts,
  onClose,
}) => {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const items: PaletteItem[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const actions: PaletteItem[] = [
      {
        kind: "action",
        id: "__local__",
        title: "打开本机终端 (macOS Shell)",
        subtitle: "新建本机 zsh 标签页",
        shortcut: "⌘T",
        icon: <TerminalIcon className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
        run: onOpenLocal,
      },
      {
        kind: "action",
        id: "__pubkeys__",
        title: "复制本机 SSH 公钥",
        subtitle: "查看公钥或一键写入 Linux authorized_keys",
        icon: <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
        run: onOpenPublicKeys,
      },
      {
        kind: "action",
        id: "__settings__",
        title: "偏好设置",
        subtitle: "调整主题、字号、字体与侧边栏",
        icon: <Settings className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        run: onOpenSettings,
      },
      {
        kind: "action",
        id: "__refresh__",
        title: "重新读取 ~/.ssh/config",
        subtitle: "同步最新服务器配置",
        icon: <RefreshCw className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
        run: onRefreshHosts,
      },
    ];

    const matchedHosts = hosts
      .filter((h) => {
        if (!q) return true;
        return (
          h.host.toLowerCase().includes(q) ||
          h.hostName.toLowerCase().includes(q) ||
          (h.displayName && h.displayName.toLowerCase().includes(q)) ||
          h.group.toLowerCase().includes(q) ||
          h.notes.toLowerCase().includes(q) ||
          h.user.toLowerCase().includes(q) ||
          h.aliases.some((a) => a.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => Number(b.favorite) - Number(a.favorite))
      .map((host): PaletteItem => ({ kind: "host", id: host.host, host }));

    const matchedActions = actions.filter((a) => {
      if (a.kind !== "action") return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.subtitle.toLowerCase().includes(q)
      );
    });

    return q ? [...matchedHosts, ...matchedActions] : [...matchedActions, ...matchedHosts];
  }, [hosts, query, onOpenLocal, onOpenPublicKeys, onOpenSettings, onRefreshHosts]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector(
      `[data-palette-idx="${selectedIdx}"]`
    ) as HTMLElement | null;
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIdx]);

  const executeItem = (item?: PaletteItem) => {
    if (!item) return;
    onClose();
    if (item.kind === "host") {
      onConnectHost(item.host);
    } else {
      item.run();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx((i) =>
        items.length ? (i - 1 + items.length) % items.length : 0
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      executeItem(items[selectedIdx]);
    }
  };

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-start justify-center pt-[13vh] bg-black/30 dark:bg-black/55 backdrop-blur-sm px-4"
      onClick={onClose}
    >
      <div
        className="animate-modal-in w-full max-w-lg rounded-[14px] bg-white dark:bg-[#131924] border border-[#D8E0EA] dark:border-[#253046] shadow-[0_24px_56px_rgba(15,23,42,0.25)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.65)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Search Input */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[#E2E8F0] dark:border-[#222C3E]">
          <Search className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索服务器别名、IP、分组、备注或快捷操作..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none"
          />
          <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div
          ref={listRef}
          className="max-h-[360px] overflow-y-auto p-2 space-y-0.5"
        >
          {items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              没有找到匹配的服务器或命令
            </div>
          ) : (
            items.map((item, idx) => {
              const selected = idx === selectedIdx;
              if (item.kind === "action") {
                return (
                  <button
                    key={item.id}
                    data-palette-idx={idx}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => executeItem(item)}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-[9px] text-left transition-colors ${
                      selected
                        ? "bg-[#EFF6FF] dark:bg-blue-500/15 text-[#1E3A8A] dark:text-blue-200"
                        : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2436]"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center shrink-0">
                        {item.icon}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">
                          {item.title}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {item.subtitle}
                        </div>
                      </div>
                    </div>
                    {item.shortcut ? (
                      <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800 text-slate-500 border border-slate-200 dark:border-slate-700 shrink-0">
                        {item.shortcut}
                      </kbd>
                    ) : selected ? (
                      <CornerDownLeft className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                    ) : null}
                  </button>
                );
              }

              const h = item.host;
              const connected = activeHostKeys.has(h.host);
              const title =
                h.displayName ||
                h.aliases[0] ||
                (h.fromSshConfig ? h.host : h.hostName);
              return (
                <button
                  key={item.id}
                  data-palette-idx={idx}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => executeItem(item)}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left transition-colors ${
                    selected
                      ? "bg-sky-50 dark:bg-sky-500/15 text-sky-950 dark:text-sky-100"
                      : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="relative w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center shrink-0">
                      <Server className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                      {connected && (
                        <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#151a27]" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium truncate">
                          {title}
                        </span>
                        {h.favorite && (
                          <Star
                            className="w-3 h-3 text-amber-500 shrink-0"
                            fill="currentColor"
                          />
                        )}
                        <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-[10px] text-slate-500 shrink-0">
                          {h.group}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[10px] font-mono text-slate-500 truncate">
                        <span>
                          {h.user}@{h.hostName}
                          {h.port !== 22 ? `:${h.port}` : ""}
                        </span>
                        {h.proxyJump && (
                          <span className="inline-flex items-center gap-0.5 text-indigo-500 dark:text-indigo-400 font-sans">
                            <Shield className="w-2.5 h-2.5" />
                            跳板
                          </span>
                        )}
                        {h.notes && (
                          <span className="font-sans truncate">· {h.notes}</span>
                        )}
                      </div>
                    </div>
                  </div>
                  {selected && (
                    <CornerDownLeft className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hint */}
        <div className="flex items-center justify-between px-4 py-2 bg-slate-50/90 dark:bg-[#10141f] border-t border-slate-200/70 dark:border-slate-800/80 text-[10px] text-slate-500">
          <div className="flex items-center gap-3">
            <span>↑↓ 移动</span>
            <span>↵ 连接 / 执行</span>
            <span>ESC 关闭</span>
          </div>
          <span>共 {hosts.length} 台服务器</span>
        </div>
      </div>
    </div>
  );
};
