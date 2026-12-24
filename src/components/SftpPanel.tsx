import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  confirm as confirmDialog,
  open as openDialog,
  save as saveDialog,
} from "@tauri-apps/plugin-dialog";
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
  CheckSquare,
  Square,
  MinusSquare,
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

interface BatchTransferInfo {
  direction: "upload" | "download";
  current: number;
  total: number;
  fileName: string;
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

function basename(filePath: string): string {
  return filePath.split(/[/\\]/).pop() || filePath;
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
  const [transferring, setTransferring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<SftpTransferProgress | null>(null);
  const [batchInfo, setBatchInfo] = useState<BatchTransferInfo | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(
    () => new Set()
  );
  const [lastClickedFileIdx, setLastClickedFileIdx] = useState<number | null>(
    null
  );
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [mkdirName, setMkdirName] = useState("");

  const activeTransferIdRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const mkdirInputRef = useRef<HTMLInputElement | null>(null);

  const fileEntries = useMemo(
    () => entries.filter((e) => !e.isDir),
    [entries]
  );

  const selectedFiles = useMemo(
    () => fileEntries.filter((e) => selectedPaths.has(e.path)),
    [fileEntries, selectedPaths]
  );

  const allFilesSelected =
    fileEntries.length > 0 && selectedFiles.length === fileEntries.length;
  const someFilesSelected =
    selectedFiles.length > 0 && selectedFiles.length < fileEntries.length;

  useEffect(() => {
    if (mkdirOpen) {
      mkdirInputRef.current?.focus();
    }
  }, [mkdirOpen]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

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

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3000);
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedPaths(new Set());
    setLastClickedFileIdx(null);
  }, []);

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
        setSelectedPaths(new Set());
        setLastClickedFileIdx(null);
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
          const fallback =
            (await api.sftpGetHome(hostToSftpTarget(host))) || "/";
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

  const toggleSelectAllFiles = () => {
    if (fileEntries.length === 0) return;
    if (allFilesSelected) {
      clearSelection();
    } else {
      setSelectedPaths(new Set(fileEntries.map((f) => f.path)));
      setLastClickedFileIdx(null);
    }
  };

  const handleToggleFileSelection = (
    entry: RemoteFileEntry,
    shiftKey: boolean
  ) => {
    const fileIdx = fileEntries.findIndex((f) => f.path === entry.path);
    if (fileIdx === -1) return;

    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedFileIdx !== null) {
        const start = Math.min(lastClickedFileIdx, fileIdx);
        const end = Math.max(lastClickedFileIdx, fileIdx);
        for (let i = start; i <= end; i++) {
          next.add(fileEntries[i].path);
        }
      } else if (next.has(entry.path)) {
        next.delete(entry.path);
      } else {
        next.add(entry.path);
      }
      return next;
    });
    setLastClickedFileIdx(fileIdx);
  };

  const handleUpload = async () => {
    if (transferring) return;
    try {
      const selected = await openDialog({
        multiple: true,
        title: "选择要上传的文件（支持多选）",
      });
      const paths = Array.isArray(selected)
        ? selected
        : typeof selected === "string"
        ? [selected]
        : [];
      if (paths.length === 0) return;

      setError(null);
      setTransferring(true);
      setLoading(true);

      let successCount = 0;
      const failed: string[] = [];

      for (let i = 0; i < paths.length; i++) {
        const localPath = paths[i];
        const name = basename(localPath);
        const transferId = crypto.randomUUID();
        activeTransferIdRef.current = transferId;
        setBatchInfo({
          direction: "upload",
          current: i + 1,
          total: paths.length,
          fileName: name,
        });
        try {
          await api.sftpUploadFile(
            target,
            localPath,
            currentPath || "/",
            transferId
          );
          successCount++;
        } catch (err) {
          failed.push(`${name}: ${String(err)}`);
        }
      }

      await loadDirectory(currentPath || "/");

      if (failed.length === 0) {
        showToast(
          paths.length === 1
            ? `已上传 ${basename(paths[0])}`
            : `已上传 ${successCount} 个文件`
        );
      } else {
        if (successCount > 0) {
          showToast(`已上传 ${successCount}/${paths.length} 个文件`);
        }
        setError(`以下文件上传失败：${failed.join("；")}`);
      }
    } catch (err) {
      setError(String(err));
      setTransfer(null);
    } finally {
      activeTransferIdRef.current = null;
      setBatchInfo(null);
      setTransferring(false);
      setLoading(false);
    }
  };

  const handleDownload = async (entry: RemoteFileEntry) => {
    if (transferring) return;
    try {
      const dest = await saveDialog({ defaultPath: entry.name });
      if (!dest) return;
      const transferId = crypto.randomUUID();
      activeTransferIdRef.current = transferId;
      setBatchInfo({
        direction: "download",
        current: 1,
        total: 1,
        fileName: entry.name,
      });
      setError(null);
      setTransferring(true);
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
      setBatchInfo(null);
      setTransferring(false);
      setLoading(false);
    }
  };

  const handleDownloadSelected = async () => {
    if (transferring || selectedFiles.length === 0) return;
    if (selectedFiles.length === 1) {
      await handleDownload(selectedFiles[0]);
      clearSelection();
      return;
    }

    try {
      const destDir = await openDialog({
        directory: true,
        multiple: false,
        canCreateDirectories: true,
        title: `选择保存目录（将下载 ${selectedFiles.length} 个文件）`,
      });
      if (!destDir || typeof destDir !== "string") return;

      const cleanDir = destDir.replace(/[/\\]+$/, "");
      setError(null);
      setTransferring(true);
      setLoading(true);

      let successCount = 0;
      const failed: string[] = [];

      for (let i = 0; i < selectedFiles.length; i++) {
        const entry = selectedFiles[i];
        const transferId = crypto.randomUUID();
        activeTransferIdRef.current = transferId;
        setBatchInfo({
          direction: "download",
          current: i + 1,
          total: selectedFiles.length,
          fileName: entry.name,
        });
        const localPath = `${cleanDir}/${entry.name}`;
        try {
          await api.sftpDownloadFile(
            target,
            entry.path,
            localPath,
            entry.size > 0 ? entry.size : undefined,
            transferId
          );
          successCount++;
        } catch (err) {
          failed.push(`${entry.name}: ${String(err)}`);
        }
      }

      if (failed.length === 0) {
        clearSelection();
        showToast(`已下载 ${successCount} 个文件到 ${basename(cleanDir)}`);
      } else {
        if (successCount > 0) {
          showToast(`已下载 ${successCount}/${selectedFiles.length} 个文件`);
        }
        setError(`以下文件下载失败：${failed.join("；")}`);
      }
    } catch (err) {
      setError(String(err));
      setTransfer(null);
    } finally {
      activeTransferIdRef.current = null;
      setBatchInfo(null);
      setTransferring(false);
      setLoading(false);
    }
  };

  const handleMkdirSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = mkdirName.trim();
    if (!trimmed) return;
    if (trimmed === "." || trimmed === ".." || trimmed.includes("/")) {
      setError("文件夹名称不能包含 / 或为 . / ..");
      return;
    }
    const full =
      currentPath === "/"
        ? `/${trimmed}`
        : `${currentPath.replace(/\/+$/, "")}/${trimmed}`;
    setLoading(true);
    setError(null);
    try {
      await api.sftpMkdir(target, full);
      setMkdirOpen(false);
      setMkdirName("");
      await loadDirectory(currentPath || "/");
      showToast(`已创建目录 ${trimmed}`);
    } catch (err) {
      setError(String(err));
      setLoading(false);
    }
  };

  const handleDelete = async (entry: RemoteFileEntry) => {
    if (transferring) return;
    const confirmed = await confirmDialog(
      `确定要删除${entry.isDir ? "文件夹" : "文件"}「${entry.name}」吗？此操作不可撤销。`,
      {
        title: "确认删除",
        kind: "warning",
        okLabel: "删除",
        cancelLabel: "取消",
      }
    );
    if (!confirmed) return;

    setLoading(true);
    setError(null);
    try {
      await api.sftpDelete(target, entry.path, entry.isDir);
      await loadDirectory(currentPath || "/");
      showToast(`已删除 ${entry.name}`);
    } catch (err) {
      setError(String(err));
      setLoading(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (transferring || selectedFiles.length === 0) return;
    const preview = selectedFiles
      .slice(0, 5)
      .map((f) => `• ${f.name}`)
      .join("\n");
    const more =
      selectedFiles.length > 5
        ? `\n... 等共 ${selectedFiles.length} 个文件`
        : "";
    const confirmed = await confirmDialog(
      `确定要删除以下 ${selectedFiles.length} 个文件吗？此操作不可撤销。\n\n${preview}${more}`,
      {
        title: "确认批量删除",
        kind: "warning",
        okLabel: `删除 (${selectedFiles.length})`,
        cancelLabel: "取消",
      }
    );
    if (!confirmed) return;

    setLoading(true);
    setError(null);
    let successCount = 0;
    const failed: string[] = [];

    for (const entry of selectedFiles) {
      try {
        await api.sftpDelete(target, entry.path, false);
        successCount++;
      } catch (err) {
        failed.push(`${entry.name}: ${String(err)}`);
      }
    }

    await loadDirectory(currentPath || "/");

    if (failed.length === 0) {
      showToast(`已删除 ${successCount} 个文件`);
    } else {
      if (successCount > 0) {
        showToast(`已删除 ${successCount}/${selectedFiles.length} 个文件`);
      }
      setError(`以下文件删除失败：${failed.join("；")}`);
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
            const batchLabel =
              batchInfo && batchInfo.total > 1
                ? `(${batchInfo.current}/${batchInfo.total}) `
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
                      {batchLabel}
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
                    style={
                      hasTotal || transfer.done
                        ? { width: `${pct}%` }
                        : undefined
                    }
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
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{toast}</span>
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
          disabled={transferring}
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 disabled:opacity-40"
          title="上一级目录"
        >
          <ArrowUp className="w-3.5 h-3.5" />
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!transferring && pathInput.trim()) {
              loadDirectory(pathInput.trim());
            }
          }}
          className="flex-1 min-w-0"
        >
          <input
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            disabled={transferring}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="w-full px-2 py-1 rounded bg-slate-50 dark:bg-[#0c1018] border border-slate-200 dark:border-slate-700/70 focus:border-sky-500/60 text-xs font-mono text-slate-800 dark:text-slate-200 outline-none disabled:opacity-60"
            placeholder="/root"
          />
        </form>

        <button
          onClick={() => loadDirectory(currentPath || "/")}
          disabled={transferring}
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 disabled:opacity-40"
          title="刷新"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
          />
        </button>
        {terminalCwd && (
          <button
            onClick={handleSyncTerminalCwd}
            disabled={transferring}
            className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300 disabled:opacity-40"
            title={`同步到终端当前目录 (${terminalCwd})`}
          >
            <LocateFixed className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          onClick={() => {
            setMkdirOpen((prev) => !prev);
            setMkdirName("");
          }}
          disabled={transferring}
          className={`p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 ${
            mkdirOpen
              ? "bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-400"
              : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
          }`}
          title="新建文件夹"
        >
          <FolderPlus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleUpload}
          disabled={transferring}
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 disabled:opacity-40"
          title="上传文件到此目录（支持多选）"
        >
          <Upload className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Inline Mkdir Bar */}
      {mkdirOpen && (
        <form
          onSubmit={handleMkdirSubmit}
          className="flex items-center gap-1.5 px-2.5 py-1.5 bg-sky-50/70 dark:bg-sky-500/10 border-b border-sky-200/80 dark:border-sky-500/25 shrink-0"
        >
          <FolderPlus className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
          <input
            ref={mkdirInputRef}
            value={mkdirName}
            onChange={(e) => setMkdirName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setMkdirOpen(false);
                setMkdirName("");
              }
            }}
            placeholder="输入新建文件夹名称..."
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="flex-1 min-w-0 px-2 py-1 rounded bg-white dark:bg-[#0c1018] border border-sky-300 dark:border-sky-500/40 text-xs text-slate-800 dark:text-slate-200 outline-none"
          />
          <button
            type="submit"
            disabled={!mkdirName.trim() || loading}
            className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-medium disabled:opacity-40 shrink-0"
          >
            创建
          </button>
          <button
            type="button"
            onClick={() => {
              setMkdirOpen(false);
              setMkdirName("");
            }}
            className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0"
            title="取消"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}

      {/* Clickable Path Breadcrumbs */}
      {currentPath && (
        <div className="flex items-center gap-0.5 px-2.5 py-1.5 bg-slate-50/90 dark:bg-[#10141f] border-b border-slate-200/80 dark:border-slate-800/70 overflow-x-auto text-[11px] font-mono shrink-0">
          <button
            onClick={() => !transferring && loadDirectory("/")}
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
                    onClick={() => !transferring && loadDirectory(targetPath)}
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

      {/* Multi-select Action Bar */}
      {fileEntries.length > 0 && (
        <div
          className={`flex items-center justify-between gap-2 px-3 py-1.5 border-b text-[11px] shrink-0 transition-colors ${
            selectedFiles.length > 0
              ? "bg-sky-50/80 dark:bg-sky-500/10 border-sky-200/80 dark:border-sky-500/25"
              : "bg-slate-50/50 dark:bg-[#111622] border-slate-200/70 dark:border-slate-800/60"
          }`}
        >
          <button
            type="button"
            onClick={toggleSelectAllFiles}
            disabled={transferring}
            className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 disabled:opacity-40 min-w-0"
            title={allFilesSelected ? "取消全选" : "全选当前目录的文件"}
          >
            {allFilesSelected ? (
              <CheckSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            ) : someFilesSelected ? (
              <MinusSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            ) : (
              <Square className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
            )}
            <span className="truncate">
              {selectedFiles.length > 0
                ? `已选 ${selectedFiles.length} / ${fileEntries.length} 个文件`
                : `全选文件 (${fileEntries.length})`}
            </span>
          </button>

          {selectedFiles.length > 0 && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleDownloadSelected}
                disabled={transferring}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium disabled:opacity-40"
                title="批量下载选中的文件"
              >
                <Download className="w-3 h-3" />
                <span>下载 ({selectedFiles.length})</span>
              </button>
              <button
                type="button"
                onClick={handleDeleteSelected}
                disabled={transferring}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30 font-medium disabled:opacity-40"
                title="批量删除选中的文件"
              >
                <Trash2 className="w-3 h-3" />
                <span>删除</span>
              </button>
              <button
                type="button"
                onClick={clearSelection}
                disabled={transferring}
                className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 disabled:opacity-40"
                title="取消选择"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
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
          entries.map((entry) => {
            const isSelected = !entry.isDir && selectedPaths.has(entry.path);
            return (
              <div
                key={entry.path}
                className={`group flex items-center justify-between px-3 py-1.5 transition-colors cursor-pointer select-none ${
                  isSelected
                    ? "bg-sky-50/90 dark:bg-sky-500/15 hover:bg-sky-100/70 dark:hover:bg-sky-500/20"
                    : "hover:bg-slate-100/80 dark:hover:bg-slate-800/50"
                }`}
                onClick={(e) => {
                  if (transferring) return;
                  if (entry.isDir) {
                    loadDirectory(entry.path);
                  } else {
                    handleToggleFileSelection(entry, e.shiftKey);
                  }
                }}
                onDoubleClick={() => {
                  if (!transferring && !entry.isDir) {
                    handleDownload(entry);
                  }
                }}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {entry.isDir ? (
                    <span className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!transferring) {
                          handleToggleFileSelection(entry, e.shiftKey);
                        }
                      }}
                      className={`shrink-0 transition-opacity ${
                        isSelected
                          ? "text-sky-600 dark:text-sky-400 opacity-100"
                          : selectedFiles.length > 0
                          ? "text-slate-400 dark:text-slate-500 opacity-80 hover:text-sky-500"
                          : "text-slate-300 dark:text-slate-600 opacity-60 group-hover:opacity-100 hover:text-sky-500"
                      }`}
                      title={isSelected ? "取消勾选" : "勾选文件（支持 Shift 连选）"}
                    >
                      {isSelected ? (
                        <CheckSquare className="w-3.5 h-3.5" />
                      ) : (
                        <Square className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}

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
                      disabled={transferring}
                      className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-300 disabled:opacity-40"
                      title="下载到本地"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => handleDelete(entry)}
                    disabled={transferring}
                    className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-40"
                    title="删除"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
