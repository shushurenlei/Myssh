import React, { useEffect, useRef, useState, useCallback } from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  Folder,
  FileText,
  ArrowUp,
  RefreshCw,
  Upload,
  Download,
  FolderPlus,
  Trash2,
  X,
  Loader2,
  Check,
  AlertCircle,
  LocateFixed,
} from "lucide-react";
import { api, hostToSftpTarget } from "../api";
import type { RemoteFileEntry, SshHostConfig } from "../types";

interface SftpTransferProgress {
  transferId: string;
  direction: "upload" | "download";
  fileName: string;
  transferredBytes: number;
  totalBytes: number;
  speedBps: number;
  done: boolean;
}

interface SftpPanelProps {
  host: SshHostConfig;
  terminalCwd?: string;
  onClose: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "--";
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
}

function formatEta(remainingBytes: number, bps: number): string {
  if (remainingBytes <= 0 || !Number.isFinite(bps) || bps <= 1) return "";
  const sec = Math.ceil(remainingBytes / bps);
  if (sec < 60) return `剩余 ${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `剩余 ${m}m${s > 0 ? `${s}s` : ""}`;
}

export const SftpPanel: React.FC<SftpPanelProps> = ({
  host,
  terminalCwd,
  onClose,
}) => {
  const target = hostToSftpTarget(host);

  const [homeDir, setHomeDir] = useState<string | null>(null);
  const [currentPath, setCurrentPath] = useState<string>("");
  const [pathInput, setPathInput] = useState<string>("");
  const [entries, setEntries] = useState<RemoteFileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<SftpTransferProgress | null>(null);
  const activeTransferIdRef = useRef<string | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen<SftpTransferProgress>("sftp-transfer-progress", (event) => {
      const payload = event.payload;
      if (
        activeTransferIdRef.current &&
        payload.transferId !== activeTransferIdRef.current
      ) {
        return;
      }
      setTransfer(payload);
      if (payload.done) {
        setTimeout(() => {
          setTransfer((curr) =>
            curr?.transferId === payload.transferId ? null : curr
          );
        }, 900);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const resolveCwdPath = useCallback(
    async (rawCwd?: string): Promise<string> => {
      if (rawCwd && rawCwd.startsWith("/")) {
        return rawCwd;
      }
      let home = homeDir;
      if (!home) {
        home = (await api.sftpGetHome(hostToSftpTarget(host))) || "/";
        setHomeDir(home);
      }
      if (!rawCwd || rawCwd === "~") {
        return home;
      }
      if (rawCwd.startsWith("~/")) {
        return `${home.replace(/\/+$/, "")}/${rawCwd.slice(2)}`;
      }
      return home;
    },
    [host, homeDir]
  );

  const loadDirectory = useCallback(
    async (dirPath: string): Promise<boolean> => {
      setLoading(true);
      setError(null);
      try {
        const list = await api.sftpListDir(hostToSftpTarget(host), dirPath);
        setEntries(list);
        setCurrentPath(dirPath);
        setPathInput(dirPath);
        return true;
      } catch (err) {
        setError(String(err));
        return false;
      } finally {
        setLoading(false);
      }
    },
    [host]
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      setLoading(true);
      try {
        const initial = await resolveCwdPath(terminalCwd);
        if (!mounted) return;
        const ok = await loadDirectory(initial);
        if (!ok && mounted && terminalCwd) {
          // Fallback to remote home if tracked terminal path no longer exists
          const fallback = (await api.sftpGetHome(hostToSftpTarget(host))) || "/";
          if (mounted) {
            setHomeDir(fallback);
            await loadDirectory(fallback);
          }
        }
      } catch (err) {
        if (mounted) {
          setError(String(err));
          setLoading(false);
        }
      }
    })();
    return () => {
      mounted = false;
    };
    // Only run on mount / host switch so manual SFTP browsing isn't interrupted
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host]);

  const handleSyncTerminalCwd = async () => {
    if (!terminalCwd) return;
    try {
      const targetPath = await resolveCwdPath(terminalCwd);
      const ok = await loadDirectory(targetPath);
      if (ok) {
        showToast(`已同步到终端目录 ${targetPath}`);
      }
    } catch (err) {
      setError(String(err));
    }
  };

  const handleGoUp = () => {
    if (!currentPath || currentPath === "/") return;
    const parts = currentPath.replace(/\/+$/, "").split("/");
    parts.pop();
    const parent = parts.length <= 1 ? "/" : parts.join("/");
    loadDirectory(parent);
  };

  const handleUpload = async () => {
    try {
      const selected = await openDialog({ multiple: false });
      if (!selected || typeof selected !== "string") return;
      const transferId = crypto.randomUUID();
      activeTransferIdRef.current = transferId;
      setError(null);
      setLoading(true);
      await api.sftpUploadFile(target, selected, currentPath || "/", transferId);
      showToast("文件上传成功");
      await loadDirectory(currentPath || "/");
    } catch (err) {
      setError(String(err));
      setTransfer(null);
      setLoading(false);
    } finally {
      activeTransferIdRef.current = null;
    }
  };

  const handleDownload = async (entry: RemoteFileEntry) => {
    try {
      const dest = await saveDialog({ defaultPath: entry.name });
      if (!dest) return;
      const transferId = crypto.randomUUID();
      activeTransferIdRef.current = transferId;
      setError(null);
      setLoading(true);
      await api.sftpDownloadFile(
        target,
        entry.path,
        dest,
        entry.size > 0 ? entry.size : undefined,
        transferId
      );
      showToast(`已下载 ${entry.name}`);
    } catch (err) {
      setError(String(err));
      setTransfer(null);
    } finally {
      activeTransferIdRef.current = null;
      setLoading(false);
    }
  };

  const handleMkdir = async () => {
    const name = window.prompt("请输入新建文件夹名称:");
    if (!name || !name.trim()) return;
    const full =
      currentPath === "/"
        ? `/${name.trim()}`
        : `${currentPath.replace(/\/+$/, "")}/${name.trim()}`;
    setLoading(true);
    try {
      await api.sftpMkdir(target, full);
      await loadDirectory(currentPath || "/");
      showToast(`已创建目录 ${name.trim()}`);
    } catch (err) {
      setError(String(err));
      setLoading(false);
    }
  };

  const handleDelete = async (entry: RemoteFileEntry) => {
    if (!window.confirm(`确定要删除 ${entry.name} 吗？`)) return;
    setLoading(true);
    try {
      await api.sftpDelete(target, entry.path, entry.isDir);
      await loadDirectory(currentPath || "/");
      showToast(`已删除 ${entry.name}`);
    } catch (err) {
      setError(String(err));
      setLoading(false);
    }
  };

  return (
    <div className="animate-drawer-in flex flex-col w-full h-full bg-white dark:bg-[#121722] min-w-0">
      {/* Header */}
      <div className="flex items-center justify-between h-10 px-3.5 border-b border-[#E2E8F0] dark:border-[#222C3E] bg-[#F8FAFC] dark:bg-[#161C29] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Folder className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
            SFTP ·{" "}
            {host.displayName ||
              host.aliases[0] ||
              (host.fromSshConfig ? host.host : host.hostName)}
          </span>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          title="关闭 SFTP"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Transfer Progress & Speed */}
      {transfer && (
        <div className="px-3 py-2 bg-sky-50/90 dark:bg-sky-500/10 border-b border-sky-200 dark:border-sky-500/25 text-[11px]">
          {(() => {
            const hasTotal = transfer.totalBytes > 0;
            const pct = hasTotal
              ? Math.min(
                  100,
                  Math.round(
                    (transfer.transferredBytes / transfer.totalBytes) * 100
                  )
                )
              : transfer.done
              ? 100
              : 0;
            const eta =
              hasTotal && !transfer.done
                ? formatEta(
                    transfer.totalBytes - transfer.transferredBytes,
                    transfer.speedBps
                  )
                : "";
            return (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0 text-sky-900 dark:text-sky-200 font-medium">
                    {transfer.direction === "upload" ? (
                      <Upload className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                    ) : (
                      <Download className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                    )}
                    <span className="truncate" title={transfer.fileName}>
                      {transfer.direction === "upload" ? "上传" : "下载"}{" "}
                      {transfer.fileName}
                    </span>
                  </div>
                  <span className="font-mono font-semibold text-sky-700 dark:text-sky-300 shrink-0">
                    {hasTotal || transfer.done ? `${pct}%` : "..."}
                  </span>
                </div>

                <div className="w-full h-1.5 rounded-full bg-sky-200/70 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-150 ${
                      transfer.done
                        ? "bg-emerald-500"
                        : hasTotal
                        ? "bg-sky-500"
                        : "bg-sky-500 animate-pulse w-1/2"
                    }`}
                    style={hasTotal || transfer.done ? { width: `${pct}%` } : undefined}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-600 dark:text-slate-400">
                  <span>
                    {formatSize(transfer.transferredBytes)}
                    {hasTotal ? ` / ${formatSize(transfer.totalBytes)}` : ""}
                  </span>
                  <span className="text-sky-700 dark:text-sky-300">
                    {formatSpeed(transfer.speedBps)}
                    {eta ? ` · ${eta}` : ""}
                  </span>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 dark:bg-emerald-500/15 border-b border-emerald-200 dark:border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300">
          <Check className="w-3.5 h-3.5" />
          <span>{toast}</span>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="flex items-start justify-between gap-2 px-3 py-2 bg-rose-50 dark:bg-rose-500/15 border-b border-rose-200 dark:border-rose-500/25 text-xs text-rose-700 dark:text-rose-200">
          <div className="flex items-start gap-1.5 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="break-all">{error}</span>
          </div>
          <button
            onClick={() => setError(null)}
            className="text-rose-500 dark:text-rose-300 hover:text-rose-800 dark:hover:text-rose-100 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Path & Toolbar */}
      <div className="flex items-center gap-1 px-2.5 py-2 border-b border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#131825]">
        <button
          onClick={handleGoUp}
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
          title="上一级目录"
        >
          <ArrowUp className="w-3.5 h-3.5" />
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pathInput.trim()) loadDirectory(pathInput.trim());
          }}
          className="flex-1 min-w-0"
        >
          <input
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="w-full px-2 py-1 rounded bg-slate-50 dark:bg-[#0c1018] border border-slate-200 dark:border-slate-700/70 focus:border-sky-500/60 text-xs font-mono text-slate-800 dark:text-slate-200 outline-none"
            placeholder="/root"
          />
        </form>

        <button
          onClick={() => loadDirectory(currentPath || "/")}
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
          title="刷新"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
          />
        </button>
        {terminalCwd && (
          <button
            onClick={handleSyncTerminalCwd}
            className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300"
            title={`同步到终端当前目录 (${terminalCwd})`}
          >
            <LocateFixed className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          onClick={handleMkdir}
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
          title="新建文件夹"
        >
          <FolderPlus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleUpload}
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
          title="上传文件到此目录"
        >
          <Upload className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Clickable Path Breadcrumbs */}
      {currentPath && (
        <div className="flex items-center gap-0.5 px-2.5 py-1.5 bg-slate-50/90 dark:bg-[#10141f] border-b border-slate-200/80 dark:border-slate-800/70 overflow-x-auto text-[11px] font-mono shrink-0">
          <button
            onClick={() => loadDirectory("/")}
            className="px-1.5 py-0.5 rounded hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors shrink-0"
          >
            /
          </button>
          {currentPath
            .split("/")
            .filter(Boolean)
            .map((seg, idx, arr) => {
              const targetPath = "/" + arr.slice(0, idx + 1).join("/");
              const isLast = idx === arr.length - 1;
              return (
                <React.Fragment key={targetPath}>
                  <span className="text-slate-400 dark:text-slate-600 select-none">
                    /
                  </span>
                  <button
                    onClick={() => loadDirectory(targetPath)}
                    className={`px-1.5 py-0.5 rounded transition-colors truncate max-w-[140px] shrink-0 ${
                      isLast
                        ? "bg-sky-100/80 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 font-medium"
                        : "hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400"
                    }`}
                    title={targetPath}
                  >
                    {seg}
                  </button>
                </React.Fragment>
              );
            })}
        </div>
      )}

      {/* File List */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/40 bg-white dark:bg-transparent">
        {loading && entries.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>正在读取远程目录...</span>
          </div>
        ) : entries.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            当前目录为空
          </div>
        ) : (
          entries.map((entry) => (
            <div
              key={entry.path}
              className="group flex items-center justify-between px-3 py-1.5 hover:bg-slate-100/80 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
              onClick={() => {
                if (entry.isDir) loadDirectory(entry.path);
              }}
              onDoubleClick={() => {
                if (!entry.isDir) handleDownload(entry);
              }}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {entry.isDir ? (
                  <Folder className="w-4 h-4 text-amber-500 dark:text-amber-400/90 shrink-0" />
                ) : (
                  <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-slate-800 dark:text-slate-200 truncate">
                    {entry.name}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono flex items-center gap-2">
                    <span>{entry.permissions}</span>
                    {!entry.isDir && <span>{formatSize(entry.size)}</span>}
                    <span>{entry.modified}</span>
                  </div>
                </div>
              </div>

              <div
                className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                onClick={(e) => e.stopPropagation()}
              >
                {!entry.isDir && (
                  <button
                    onClick={() => handleDownload(entry)}
                    className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-300"
                    title="下载到本地"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  onClick={() => handleDelete(entry)}
                  className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                  title="删除"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
