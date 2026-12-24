import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { confirm as confirmDialog } from "@tauri-apps/plugin-dialog";
import {
  Terminal as TerminalIcon,
  Server,
  PanelLeftOpen,
  Settings,
  Search,
  CheckCircle2,
  ArrowRight,
  KeyRound,
} from "lucide-react";
import { api } from "./api";
import { useAppSettings } from "./hooks/useAppSettings";
import type {
  CommandSnippet,
  CustomHostEntry,
  EffectiveEncoding,
  EncodingPreference,
  HostMetadata,
  McpActivityEvent,
  McpApprovalRequest,
  McpApprovalStatusEvent,
  McpFocusTerminalEvent,
  McpOpenTerminalRequest,
  McpOpenTerminalStatusEvent,
  McpTerminalSnapshot,
  SshHostConfig,
  TerminalCommandPreview,
  TerminalReaderHandle,
  TerminalTab,
} from "./types";
import {
  addItemToPane,
  collectAllItems,
  collectVisibleTerminalIds,
  findFirstLeaf,
  findLeafById,
  findPaneContainingItem,
  moveItemInTree,
  removeItemFromTree,
  setActiveItemInPane,
  splitPaneWithItem,
  updateSplitRatio,
  type DockItem,
  type DockNode,
  type DropZone,
} from "./layout/dockTree";
import { Sidebar } from "./components/Sidebar";
import { TerminalPane } from "./components/TerminalPane";
import { SftpPanel } from "./components/SftpPanel";
import { SnippetsPanel } from "./components/SnippetsPanel";
import { HostModal } from "./components/HostModal";
import { SettingsModal } from "./components/SettingsModal";
import { UpdateModal } from "./components/UpdateModal";
import { CommandPalette } from "./components/CommandPalette";
import { StatusBar } from "./components/StatusBar";
import { DockLayout } from "./components/DockLayout";
import { BroadcastBar } from "./components/BroadcastBar";
import { PublicKeysModal } from "./components/PublicKeysModal";
import { AiPanel } from "./components/AiPanel";
import {
  McpApprovalOverlay,
  type McpApprovalItem,
  type McpOpenTerminalApprovalItem,
} from "./components/McpApprovalOverlay";
import { useAppUpdater } from "./hooks/useAppUpdater";

interface PtyEncodingPayload {
  sessionId: string;
  mode: EncodingPreference;
  effective: EffectiveEncoding;
  source: "locale" | "stream";
}

interface PtyExitPayload {
  sessionId: string;
  exitCode?: number | null;
}

interface PtyCwdPayload {
  sessionId: string;
  cwd: string;
}

const LOCAL_HOST_PLACEHOLDER: SshHostConfig = {
  host: "__local__",
  aliases: [],
  hostName: "localhost",
  user: "local",
  port: 0,
  fromSshConfig: false,
  displayName: "本机终端",
  group: "本机",
  notes: "",
  encoding: "auto",
  favorite: false,
};

/**
 * Imperatively attaches a persistent Portal DOM container into the currently
 * visible dock pane so dragging a live SSH terminal across splits never
 * unmounts xterm.js or loses scrollback!
 */
const TerminalSlot: React.FC<{
  tabId: string;
  getContainer: (tabId: string) => HTMLDivElement;
}> = ({ tabId, getContainer }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const container = getContainer(tabId);
    try {
      if (container.parentElement !== host) {
        host.appendChild(container);
      }
    } catch {
      // Ignore transient DOM move errors
    }
    const notifyAttached = () => {
      window.dispatchEvent(
        new CustomEvent("myssh-terminal-attached", { detail: { tabId } })
      );
    };
    notifyAttached();
    const raf = requestAnimationFrame(notifyAttached);
    return () => {
      cancelAnimationFrame(raf);
      try {
        if (container.parentElement === host) {
          host.removeChild(container);
        }
      } catch {
        // Ignore transient DOM cleanup errors
      }
    };
  }, [tabId, getContainer]);

  return (
    <div
      ref={hostRef}
      className="flex flex-1 min-w-0 min-h-0 w-full h-full overflow-hidden"
    />
  );
};

/**
 * Floating-island right drawer wrapper with a draggable left edge resize handle.
 * Double-click the handle to reset to defaultWidth; persists custom width in localStorage.
 */
const ResizableRightDrawer: React.FC<{
  storageKey: string;
  defaultWidth: number;
  minWidth?: number;
  children: React.ReactNode;
}> = ({ storageKey, defaultWidth, minWidth = 280, children }) => {
  const [width, setWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(`myssh.drawerWidth.${storageKey}`));
      if (Number.isFinite(saved) && saved >= minWidth && saved <= 1200) {
        return saved;
      }
    } catch {
      // Ignore storage errors
    }
    return defaultWidth;
  });
  const [dragging, setDragging] = useState(false);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setDragging(true);

    const onMove = (ev: MouseEvent) => {
      const maxWidth = Math.max(460, Math.floor(window.innerWidth * 0.72));
      const next = Math.min(
        maxWidth,
        Math.max(minWidth, startWidth + (startX - ev.clientX))
      );
      setWidth(next);
    };

    const onUp = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDragging(false);
      const maxWidth = Math.max(460, Math.floor(window.innerWidth * 0.72));
      const finalW = Math.min(
        maxWidth,
        Math.max(minWidth, startWidth + (startX - ev.clientX))
      );
      try {
        localStorage.setItem(`myssh.drawerWidth.${storageKey}`, String(finalW));
      } catch {
        // Ignore storage errors
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleReset = () => {
    setWidth(defaultWidth);
    try {
      localStorage.removeItem(`myssh.drawerWidth.${storageKey}`);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="relative flex h-full shrink-0" style={{ width }}>
      {/* Interactive left resize handle */}
      <div
        onMouseDown={handleMouseDown}
        onDoubleClick={handleReset}
        title="左右拖动调整宽度（双击恢复默认）"
        className="group absolute -left-2 top-2 bottom-2 w-3 z-20 cursor-col-resize flex items-center justify-center"
      >
        <div
          className={`w-1 rounded-full transition-all duration-150 ${
            dragging
              ? "h-16 bg-blue-500"
              : "h-10 bg-slate-300/70 dark:bg-slate-600/60 opacity-0 group-hover:opacity-100 group-hover:bg-blue-500/80"
          }`}
        />
      </div>

      {/* Full-screen pointer capture overlay while dragging over xterm */}
      {dragging && <div className="fixed inset-0 z-50 cursor-col-resize" />}

      <div className="flex flex-1 min-w-0 h-full rounded-xl bg-white dark:bg-[#121722] border border-[#D8E0EA] dark:border-[#222C3E] shadow-[0_4px_16px_rgba(15,23,42,0.06)] dark:shadow-none overflow-hidden">
        {children}
      </div>
    </div>
  );
};

export function App() {
  const { settings, effectiveDark, updateSettings } = useAppSettings();
  const updater = useAppUpdater();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [publicKeysOpen, setPublicKeysOpen] = useState(false);
  const [searchToggleTick, setSearchToggleTick] = useState(0);
  const [focusTerminalTick, setFocusTerminalTick] = useState(0);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Multi-terminal broadcast state
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastSelectedIds, setBroadcastSelectedIds] = useState<Set<string>>(
    () => new Set()
  );
  const [broadcastLiveSync, setBroadcastLiveSync] = useState(false);

  // Dedicated right-side utility drawers (independent of terminal splits)
  const [showSftpDrawer, setShowSftpDrawer] = useState(false);
  const [showSnippetsDrawer, setShowSnippetsDrawer] = useState(false);
  const [showAiDrawer, setShowAiDrawer] = useState(false);

  // Pending / running local MCP terminal command approval cards
  const [mcpApprovals, setMcpApprovals] = useState<McpApprovalItem[]>([]);
  const mcpApprovalsRef = useRef<McpApprovalItem[]>(mcpApprovals);
  mcpApprovalsRef.current = mcpApprovals;

  // Pending local MCP open-terminal connection approval cards
  const [mcpOpenApprovals, setMcpOpenApprovals] = useState<
    McpOpenTerminalApprovalItem[]
  >([]);
  const mcpOpenApprovalsRef =
    useRef<McpOpenTerminalApprovalItem[]>(mcpOpenApprovals);
  mcpOpenApprovalsRef.current = mcpOpenApprovals;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  const [hosts, setHosts] = useState<SshHostConfig[]>([]);
  const hostsRef = useRef<SshHostConfig[]>(hosts);
  hostsRef.current = hosts;
  const [refreshing, setRefreshing] = useState(false);
  const [snippets, setSnippets] = useState<CommandSnippet[]>([]);
  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const tabsRef = useRef<TerminalTab[]>(tabs);
  tabsRef.current = tabs;

  // Recursive docking layout tree
  const [dockRoot, setDockRoot] = useState<DockNode | null>(null);
  const dockRootRef = useRef<DockNode | null>(dockRoot);
  dockRootRef.current = dockRoot;
  const [focusedPaneId, setFocusedPaneId] = useState<string | null>(null);
  const focusedPaneIdRef = useRef<string | null>(focusedPaneId);
  focusedPaneIdRef.current = focusedPaneId;
  const [lastActiveTerminalId, setLastActiveTerminalId] = useState<
    string | null
  >(null);

  // Persistent DOM nodes for Portal-mounted TerminalPane instances
  const portalMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const getTerminalContainer = useCallback((tabId: string): HTMLDivElement => {
    let el = portalMapRef.current.get(tabId);
    if (!el) {
      el = document.createElement("div");
      el.className = "flex flex-1 min-w-0 min-h-0 w-full h-full overflow-hidden";
      portalMapRef.current.set(tabId, el);
    }
    return el;
  }, []);

  // Single O(1) per-tab binary Channel router (zero JSON escaping/parsing overhead)
  const termWritersRef = useRef<
    Map<string, (data: Uint8Array, rttMs?: number) => void>
  >(new Map());
  const pendingOutputRef = useRef<
    Map<
      string,
      {
        chunks: Uint8Array[];
        bytes: number;
        timer: ReturnType<typeof setTimeout>;
      }
    >
  >(new Map());
  const tabChannelsRef = useRef<Map<string, Channel<ArrayBuffer>>>(new Map());

  const clearTabOutputChannel = useCallback((tabId: string) => {
    const ch = tabChannelsRef.current.get(tabId);
    if (ch) {
      ch.onmessage = () => {};
      tabChannelsRef.current.delete(tabId);
    }
    const entry = pendingOutputRef.current.get(tabId);
    if (entry) {
      clearTimeout(entry.timer);
      pendingOutputRef.current.delete(tabId);
    }
  }, []);

  const createTabOutputChannel = useCallback(
    (tabId: string): Channel<ArrayBuffer> => {
      clearTabOutputChannel(tabId);
      const MAX_PENDING_BYTES = 64 * 1024;
      const PENDING_TTL_MS = 15_000;
      const ch = new Channel<ArrayBuffer>();
      ch.onmessage = (raw) => {
        const bytes =
          raw instanceof Uint8Array
            ? raw
            : raw instanceof ArrayBuffer
            ? new Uint8Array(raw)
            : new Uint8Array(raw as unknown as number[]);
        if (bytes.byteLength <= 4) return;
        const view = new DataView(bytes.buffer, bytes.byteOffset, 4);
        const rttRaw = view.getUint32(0, true);
        const rttMs = rttRaw === 0xffffffff ? undefined : rttRaw / 10;
        const payload = bytes.subarray(4);

        const writer = termWritersRef.current.get(tabId);
        if (writer) {
          writer(payload, rttMs);
          return;
        }
        let entry = pendingOutputRef.current.get(tabId);
        if (!entry) {
          const timer = setTimeout(() => {
            pendingOutputRef.current.delete(tabId);
          }, PENDING_TTL_MS);
          entry = { chunks: [], bytes: 0, timer };
          pendingOutputRef.current.set(tabId, entry);
        }
        if (payload.byteLength >= MAX_PENDING_BYTES) {
          entry.chunks = [
            payload.subarray(payload.byteLength - MAX_PENDING_BYTES),
          ];
          entry.bytes = MAX_PENDING_BYTES;
        } else {
          entry.chunks.push(payload);
          entry.bytes += payload.byteLength;
          while (entry.bytes > MAX_PENDING_BYTES && entry.chunks.length > 1) {
            const dropped = entry.chunks.shift();
            if (dropped) entry.bytes -= dropped.byteLength;
          }
        }
      };
      tabChannelsRef.current.set(tabId, ch);
      return ch;
    },
    [clearTabOutputChannel]
  );

  const registerTerminalWriter = useCallback(
    (tabId: string, writer: (data: Uint8Array, rttMs?: number) => void) => {
      termWritersRef.current.set(tabId, writer);
      const entry = pendingOutputRef.current.get(tabId);
      if (entry) {
        clearTimeout(entry.timer);
        pendingOutputRef.current.delete(tabId);
        if (entry.chunks.length > 0) {
          if (entry.chunks.length === 1) {
            writer(entry.chunks[0]);
          } else {
            const merged = new Uint8Array(entry.bytes);
            let offset = 0;
            for (const c of entry.chunks) {
              merged.set(c, offset);
              offset += c.byteLength;
            }
            writer(merged);
          }
        }
      }
      return () => {
        if (termWritersRef.current.get(tabId) === writer) {
          termWritersRef.current.delete(tabId);
        }
      };
    },
    []
  );

  // Per-tab terminal buffer/selection readers for AI troubleshooting context capture
  const termReadersRef = useRef<Map<string, TerminalReaderHandle>>(new Map());
  const registerTerminalReader = useCallback(
    (tabId: string, reader: TerminalReaderHandle) => {
      termReadersRef.current.set(tabId, reader);
      return () => {
        if (termReadersRef.current.get(tabId) === reader) {
          termReadersRef.current.delete(tabId);
        }
      };
    },
    []
  );

  const handleChangeFontSize = useCallback(
    (size: number) => updateSettings({ fontSize: size }),
    [updateSettings]
  );

  // Clean up detached portal DOM containers AFTER React has unmounted closed tabs
  useEffect(() => {
    const aliveIds = new Set(tabs.map((t) => t.id));
    for (const [id, el] of portalMapRef.current.entries()) {
      if (!aliveIds.has(id)) {
        try {
          el.remove();
        } catch {
          // Ignore
        }
        portalMapRef.current.delete(id);
      }
    }
  }, [tabs]);

  const [modalState, setModalState] = useState<
    | { open: false }
    | { open: true; mode: "add" }
    | { open: true; mode: "edit"; host: SshHostConfig }
  >({ open: false });

  const loadHosts = useCallback(async () => {
    setRefreshing(true);
    try {
      const list = await api.listSshHosts();
      setHosts(list);
    } catch (err) {
      console.error("Failed to load SSH hosts:", err);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadHosts();
    api.getSnippets().then(setSnippets).catch(console.error);
  }, [loadHosts]);

  const tabsById = useMemo(() => {
    const map = new Map<string, TerminalTab>();
    for (const t of tabs) map.set(t.id, t);
    return map;
  }, [tabs]);

  // Determine the currently active terminal tab (for StatusBar & Snippets)
  const activeTerminalTab = useMemo<TerminalTab | null>(() => {
    if (dockRoot && focusedPaneId) {
      const pane = findLeafById(dockRoot, focusedPaneId);
      const activeItem = pane?.items.find((i) => i.id === pane.activeItemId);
      if (activeItem?.kind === "terminal") {
        const t = tabsById.get(activeItem.tabId);
        if (t) return t;
      }
      if (activeItem?.kind === "sftp") {
        const t = tabsById.get(activeItem.tabId);
        if (t) return t;
      }
    }
    if (lastActiveTerminalId) {
      const t = tabsById.get(lastActiveTerminalId);
      if (t) return t;
    }
    return tabs[tabs.length - 1] ?? null;
  }, [dockRoot, focusedPaneId, lastActiveTerminalId, tabs, tabsById]);

  const allDockItems = useMemo(() => collectAllItems(dockRoot), [dockRoot]);

  const visibleTerminalIds = useMemo(
    () => new Set(collectVisibleTerminalIds(dockRoot)),
    [dockRoot]
  );

  const handleToggleBroadcast = useCallback(() => {
    setBroadcastOpen((prev) => {
      const next = !prev;
      if (next) {
        // Auto-select visible connected terminals (or all connected if only 1 visible)
        const visibleConnected = tabs.filter(
          (t) => t.status === "connected" && visibleTerminalIds.has(t.id)
        );
        const allConnected = tabs.filter((t) => t.status === "connected");
        const initial =
          visibleConnected.length >= 2 ? visibleConnected : allConnected;
        setBroadcastSelectedIds(new Set(initial.map((t) => t.id)));
      } else {
        setBroadcastLiveSync(false);
      }
      return next;
    });
  }, [tabs, visibleTerminalIds]);

  const isSnippetsOpen = showSnippetsDrawer;
  const isActiveSftpOpen = Boolean(
    showSftpDrawer && activeTerminalTab && !activeTerminalTab.isLocal
  );

  // Sync active terminal metadata table to Rust local MCP server
  useEffect(() => {
    const activeId = activeTerminalTab?.id ?? null;
    const snapshots: McpTerminalSnapshot[] = tabs.map((t) => ({
      tabId: t.id,
      sessionId: t.sessionId,
      label: t.isLocal
        ? "本机终端"
        : t.host.displayName || t.host.aliases[0] || t.host.host,
      isLocal: Boolean(t.isLocal),
      cwd: t.cwd ?? null,
      encoding: t.effectiveEncoding,
      status: t.status,
      isActive: t.id === activeId,
      hostKey: t.isLocal ? null : t.host.host,
      hostName: t.isLocal ? null : t.host.hostName,
      user: t.isLocal ? "local" : t.host.user,
    }));
    const timer = setTimeout(() => {
      api.mcpSyncTerminals(snapshots).catch(() => {});
    }, 100);
    return () => clearTimeout(timer);
  }, [tabs, activeTerminalTab?.id]);

  // Listen to local MCP server events (activity toast + approval request + execution status)
  useEffect(() => {
    let unlistenReq: (() => void) | null = null;
    let unlistenStatus: (() => void) | null = null;
    let unlistenActivity: (() => void) | null = null;

    listen<McpApprovalRequest>("mcp-approval-request", (event) => {
      const req = event.payload;
      setMcpApprovals((prev) => {
        if (prev.some((it) => it.request.requestId === req.requestId)) {
          return prev;
        }
        return [
          ...prev,
          {
            request: req,
            preview: req.preview,
            editedCommand: req.preview.command,
            status: "pending",
          },
        ];
      });
    }).then((fn) => {
      unlistenReq = fn;
    });

    listen<McpApprovalStatusEvent>("mcp-approval-status", (event) => {
      const st = event.payload;
      if (st.status === "running") {
        setMcpApprovals((prev) =>
          prev.map((it) =>
            it.request.requestId === st.requestId
              ? {
                  ...it,
                  status: "running",
                  submitting: false,
                  editedCommand: st.command ?? it.editedCommand,
                }
              : it
          )
        );
        return;
      }

      setMcpApprovals((prev) =>
        prev.filter((it) => it.request.requestId !== st.requestId)
      );

      if (st.status === "done") {
        if (st.timedOut) {
          showToast("MCP 命令执行超时，已强脱敏回传部分输出");
        } else {
          const redactPart =
            st.redactions > 0 ? ` · 已脱敏 ${st.redactions} 处` : "";
          showToast(
            `MCP 命令执行完成（退出码 ${st.exitCode ?? 0}${redactPart}）`
          );
        }
      } else if (st.status === "cancelled") {
        showToast(st.message || "MCP 命令已中止");
      } else if (st.status === "timeout") {
        showToast(st.message || "MCP 审批超时，已自动拒绝");
      } else if (st.status === "rejected") {
        showToast("已拒绝 MCP 终端执行请求");
      } else if (st.status === "error") {
        showToast(st.message ? `MCP 执行失败：${st.message}` : "MCP 命令执行失败");
      }
    }).then((fn) => {
      unlistenStatus = fn;
    });

    listen<McpActivityEvent>("mcp-activity", (event) => {
      if (event.payload.message) {
        showToast(event.payload.message);
      }
    }).then((fn) => {
      unlistenActivity = fn;
    });

    return () => {
      if (unlistenReq) unlistenReq();
      if (unlistenStatus) unlistenStatus();
      if (unlistenActivity) unlistenActivity();
    };
  }, [showToast]);

  const activateTerminalTab = useCallback((tabId: string) => {
    setDockRoot((prev) => {
      if (!prev) return prev;
      const itemId = `term-${tabId}`;
      const pane = findPaneContainingItem(prev, itemId);
      if (!pane) return prev;
      setFocusedPaneId(pane.id);
      return setActiveItemInPane(prev, pane.id, itemId);
    });
    setLastActiveTerminalId(tabId);
    setFocusTerminalTick((n) => n + 1);
  }, []);

  const handleUpdateMcpEditedCommand = useCallback(
    (requestId: string, nextCommand: string) => {
      setMcpApprovals((prev) =>
        prev.map((it) =>
          it.request.requestId === requestId
            ? { ...it, editedCommand: nextCommand }
            : it
        )
      );
    },
    []
  );

  const handleUpdateMcpPreview = useCallback(
    (requestId: string, preview: TerminalCommandPreview) => {
      setMcpApprovals((prev) =>
        prev.map((it) =>
          it.request.requestId === requestId ? { ...it, preview } : it
        )
      );
    },
    []
  );

  const handleApproveMcpApproval = useCallback(
    async (requestId: string) => {
      const item = mcpApprovalsRef.current.find(
        (it) => it.request.requestId === requestId
      );
      if (!item || item.status !== "pending") return;

      const finalCmd = item.editedCommand.trim();
      if (!finalCmd) return;

      setMcpApprovals((prev) =>
        prev.map((it) =>
          it.request.requestId === requestId ? { ...it, submitting: true } : it
        )
      );

      try {
        const checked = await api.mcpPreviewCommand(
          finalCmd,
          item.request.preview.reason
        );
        if (checked.riskLevel === "blocked") {
          setMcpApprovals((prev) =>
            prev.map((it) =>
              it.request.requestId === requestId
                ? { ...it, preview: checked, submitting: false }
                : it
            )
          );
          return;
        }

        // Automatically switch to target terminal so the user can watch live execution
        activateTerminalTab(item.request.tabId);

        await api.mcpRespondApproval(requestId, true, finalCmd);
        setMcpApprovals((prev) =>
          prev.map((it) =>
            it.request.requestId === requestId
              ? {
                  ...it,
                  preview: checked,
                  editedCommand: finalCmd,
                  status: "running",
                  submitting: false,
                }
              : it
          )
        );
      } catch (err) {
        setMcpApprovals((prev) =>
          prev.filter((it) => it.request.requestId !== requestId)
        );
        showToast(String(err));
      }
    },
    [activateTerminalTab, showToast]
  );

  const handleRejectMcpApproval = useCallback(
    async (requestId: string) => {
      setMcpApprovals((prev) =>
        prev.map((it) =>
          it.request.requestId === requestId ? { ...it, submitting: true } : it
        )
      );
      try {
        await api.mcpRespondApproval(requestId, false, null);
        setMcpApprovals((prev) =>
          prev.filter((it) => it.request.requestId !== requestId)
        );
      } catch (err) {
        setMcpApprovals((prev) =>
          prev.filter((it) => it.request.requestId !== requestId)
        );
        showToast(String(err));
      }
    },
    [showToast]
  );

  const getTerminalRecentLinesForMcp = useCallback((tabId: string) => {
    return termReadersRef.current.get(tabId)?.getRecentLines(4) ?? "";
  }, []);

  // Listen to backend PTY output (single central router), encoding, exit, and CWD events
  useEffect(() => {
    let unlistenEnc: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;
    let unlistenCwd: (() => void) | null = null;

    listen<PtyEncodingPayload>("pty-encoding-detected", (event) => {
      const { sessionId, mode, effective, source } = event.payload;
      setTabs((prev) =>
        prev.map((t) =>
          t.sessionId === sessionId
            ? {
                ...t,
                encodingMode: mode,
                effectiveEncoding: effective,
                detectionSource: source,
              }
            : t
        )
      );
    }).then((fn) => {
      unlistenEnc = fn;
    });

    listen<PtyExitPayload>("pty-exit", (event) => {
      const { sessionId } = event.payload;
      const exitedTab = tabsRef.current.find((t) => t.sessionId === sessionId);
      if (!exitedTab) return;

      const tid = exitedTab.id;
      clearTabOutputChannel(tid);
      setTabs((prev) => prev.filter((t) => t.id !== tid));
      setBroadcastSelectedIds((prev) => {
        if (!prev.has(tid)) return prev;
        const next = new Set(prev);
        next.delete(tid);
        return next;
      });
      const nextTree = removeItemFromTree(dockRootRef.current, `term-${tid}`);
      const currPane = focusedPaneIdRef.current;
      const validPane = currPane ? findLeafById(nextTree, currPane) : null;
      const targetPane = validPane ?? findFirstLeaf(nextTree);
      setDockRoot(nextTree);
      setFocusedPaneId(targetPane?.id ?? null);
      const nextActiveItem =
        targetPane?.items.find((i) => i.id === targetPane.activeItemId) ??
        targetPane?.items[0];
      setLastActiveTerminalId(
        nextActiveItem?.kind === "terminal" ? nextActiveItem.tabId : null
      );
      if (targetPane) {
        setFocusTerminalTick((n) => n + 1);
      }
    }).then((fn) => {
      unlistenExit = fn;
    });

    listen<PtyCwdPayload>("pty-cwd-changed", (event) => {
      const { sessionId, cwd } = event.payload;
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.sessionId === sessionId);
        if (idx === -1 || prev[idx].cwd === cwd) return prev;
        const next = [...prev];
        next[idx] = { ...prev[idx], cwd };
        return next;
      });
    }).then((fn) => {
      unlistenCwd = fn;
    });

    return () => {
      if (unlistenEnc) unlistenEnc();
      if (unlistenExit) unlistenExit();
      if (unlistenCwd) unlistenCwd();
      for (const entry of pendingOutputRef.current.values()) {
        clearTimeout(entry.timer);
      }
      pendingOutputRef.current.clear();
      for (const ch of tabChannelsRef.current.values()) {
        ch.onmessage = () => {};
      }
      tabChannelsRef.current.clear();
    };
  }, []);

  const effectiveDarkRef = useRef(effectiveDark);
  effectiveDarkRef.current = effectiveDark;

  const openLocalTerminal = useCallback(
    async (
      targetPaneId?: string
    ): Promise<{ tabId: string; sessionId: string } | null> => {
      const tabId = crypto.randomUUID();
      const newTab: TerminalTab = {
        id: tabId,
        sessionId: null,
        host: LOCAL_HOST_PLACEHOLDER,
        isLocal: true,
        status: "connecting",
        encodingMode: "auto",
        effectiveEncoding: "utf8",
        showSftp: false,
        showSnippets: false,
      };

      setTabs((prev) => [...prev, newTab]);
      setLastActiveTerminalId(tabId);
      setDockRoot((prev) => {
        const res = addItemToPane(
          prev,
          targetPaneId ?? focusedPaneIdRef.current,
          {
            id: `term-${tabId}`,
            kind: "terminal",
            tabId,
          }
        );
        setFocusedPaneId(res.paneId);
        return res.tree;
      });

      try {
        const onOutput = createTabOutputChannel(tabId);
        const sessionId = await api.openLocalTerminalSession(
          120,
          34,
          effectiveDarkRef.current,
          onOutput
        );
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId ? { ...t, sessionId, status: "connected" } : t
          )
        );
        return { tabId, sessionId };
      } catch (err) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? { ...t, status: "error", errorMsg: String(err) }
              : t
          )
        );
        return null;
      }
    },
    [createTabOutputChannel]
  );

  // Global shortcuts: Cmd+B toggle sidebar, Cmd+Shift+B broadcast bar, Cmd+T local terminal, Cmd+K quick palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey && e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        handleToggleBroadcast();
      } else if (e.metaKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        updateSettings({ sidebarCollapsed: !settings.sidebarCollapsed });
      } else if (e.metaKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        openLocalTerminal();
      } else if (e.metaKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    settings.sidebarCollapsed,
    updateSettings,
    openLocalTerminal,
    handleToggleBroadcast,
  ]);

  const connectHost = useCallback(
    async (
      host: SshHostConfig
    ): Promise<{ tabId: string; sessionId: string } | null> => {
      const tabId = crypto.randomUUID();
      const initialEffective: EffectiveEncoding =
        host.encoding === "gbk" ? "gbk" : "utf8";

      const newTab: TerminalTab = {
        id: tabId,
        sessionId: null,
        host,
        status: "connecting",
        encodingMode: host.encoding,
        effectiveEncoding: initialEffective,
        showSftp: false,
        showSnippets: false,
      };

      setTabs((prev) => [...prev, newTab]);
      setLastActiveTerminalId(tabId);
      setDockRoot((prev) => {
        const res = addItemToPane(prev, focusedPaneIdRef.current, {
          id: `term-${tabId}`,
          kind: "terminal",
          tabId,
        });
        setFocusedPaneId(res.paneId);
        return res.tree;
      });

      try {
        const onOutput = createTabOutputChannel(tabId);
        const sessionId = await api.openTerminalSession({
          host: host.host,
          hostName: host.hostName,
          user: host.user,
          port: host.port,
          identityFile: host.identityFile ?? null,
          proxyJump: host.proxyJump ?? null,
          fromSshConfig: host.fromSshConfig,
          encoding: host.encoding,
          cols: 120,
          rows: 34,
          isDark: effectiveDarkRef.current,
          onOutput,
        });

        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId ? { ...t, sessionId, status: "connected" } : t
          )
        );
        return { tabId, sessionId };
      } catch (err) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? { ...t, status: "error", errorMsg: String(err) }
              : t
          )
        );
        return null;
      }
    },
    [createTabOutputChannel]
  );

  const executeMcpOpenTerminal = useCallback(
    async (req: McpOpenTerminalRequest, isAuto: boolean) => {
      try {
        let result: { tabId: string; sessionId: string } | null = null;
        if (req.isLocal) {
          result = await openLocalTerminal();
        } else {
          let targetHost = hostsRef.current.find((h) => h.host === req.hostKey);
          if (!targetHost) {
            const latest = await api.listSshHosts();
            setHosts(latest);
            targetHost = latest.find((h) => h.host === req.hostKey);
          }
          if (!targetHost) {
            await api.mcpCompleteOpenTerminal(
              req.requestId,
              true,
              null,
              null,
              `未在 MySSH 主机列表中找到配置: ${req.hostKey ?? req.displayName}`
            );
            return;
          }
          result = await connectHost(targetHost);
        }

        if (!result) {
          await api.mcpCompleteOpenTerminal(
            req.requestId,
            true,
            null,
            null,
            `打开终端「${req.displayName}」失败，请检查 SSH 连接或终端报错`
          );
          return;
        }

        // Wait briefly (~600ms) for initial prompt/session handshake and terminal sync to stabilize
        await new Promise((resolve) => setTimeout(resolve, 600));

        await api.mcpCompleteOpenTerminal(
          req.requestId,
          true,
          result.tabId,
          result.sessionId,
          null
        );
        showToast(
          isAuto
            ? `MCP 已自动连接 ${req.displayName}`
            : `已为 MCP 打开终端 ${req.displayName}`
        );
      } catch (err) {
        await api
          .mcpCompleteOpenTerminal(req.requestId, true, null, null, String(err))
          .catch(() => {});
      }
    },
    [connectHost, openLocalTerminal, showToast]
  );

  const handleApproveMcpOpenTerminal = useCallback(
    async (requestId: string) => {
      const item = mcpOpenApprovalsRef.current.find(
        (it) => it.request.requestId === requestId
      );
      if (!item || item.connecting) return;

      setMcpOpenApprovals((prev) =>
        prev.map((it) =>
          it.request.requestId === requestId ? { ...it, connecting: true } : it
        )
      );

      await executeMcpOpenTerminal(item.request, false);

      setMcpOpenApprovals((prev) =>
        prev.filter((it) => it.request.requestId !== requestId)
      );
    },
    [executeMcpOpenTerminal]
  );

  const handleRejectMcpOpenTerminal = useCallback(
    async (requestId: string) => {
      setMcpOpenApprovals((prev) =>
        prev.filter((it) => it.request.requestId !== requestId)
      );
      try {
        await api.mcpCompleteOpenTerminal(requestId, false, null, null, null);
        showToast("已拒绝 MCP 打开终端请求");
      } catch (err) {
        showToast(String(err));
      }
    },
    [showToast]
  );

  // Listen to MCP focus-terminal & open-terminal requests
  useEffect(() => {
    let unlistenFocus: (() => void) | null = null;
    let unlistenOpenReq: (() => void) | null = null;
    let unlistenOpenStatus: (() => void) | null = null;

    listen<McpFocusTerminalEvent>("mcp-focus-terminal", (event) => {
      if (event.payload.tabId) {
        activateTerminalTab(event.payload.tabId);
      }
    }).then((fn) => {
      unlistenFocus = fn;
    });

    listen<McpOpenTerminalRequest>("mcp-open-terminal-request", (event) => {
      const req = event.payload;
      if (req.autoApprove) {
        void executeMcpOpenTerminal(req, true);
        return;
      }
      setMcpOpenApprovals((prev) => {
        if (prev.some((it) => it.request.requestId === req.requestId)) {
          return prev;
        }
        return [...prev, { request: req, connecting: false }];
      });
    }).then((fn) => {
      unlistenOpenReq = fn;
    });

    listen<McpOpenTerminalStatusEvent>("mcp-open-terminal-status", (event) => {
      const st = event.payload;
      setMcpOpenApprovals((prev) =>
        prev.filter((it) => it.request.requestId !== st.requestId)
      );
      if (st.message) {
        showToast(st.message);
      }
    }).then((fn) => {
      unlistenOpenStatus = fn;
    });

    return () => {
      if (unlistenFocus) unlistenFocus();
      if (unlistenOpenReq) unlistenOpenReq();
      if (unlistenOpenStatus) unlistenOpenStatus();
    };
  }, [activateTerminalTab, executeMcpOpenTerminal, showToast]);

  const broadcastStateRef = useRef({
    open: broadcastOpen,
    liveSync: broadcastLiveSync,
    selectedIds: broadcastSelectedIds,
  });
  broadcastStateRef.current = {
    open: broadcastOpen,
    liveSync: broadcastLiveSync,
    selectedIds: broadcastSelectedIds,
  };

  const handleReconnect = useCallback(async (tabId: string) => {
    const target = tabsRef.current.find((t) => t.id === tabId);
    if (!target) return;

    if (target.sessionId) {
      api.closeTerminalSession(target.sessionId).catch(() => {});
    }
    clearTabOutputChannel(tabId);

    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId
          ? { ...t, status: "connecting", errorMsg: undefined }
          : t
      )
    );

    const isDarkNow = effectiveDarkRef.current;
    try {
      const onOutput = createTabOutputChannel(tabId);
      const sessionId = target.isLocal
        ? await api.openLocalTerminalSession(120, 34, isDarkNow, onOutput)
        : await api.openTerminalSession({
            host: target.host.host,
            hostName: target.host.hostName,
            user: target.host.user,
            port: target.host.port,
            identityFile: target.host.identityFile ?? null,
            proxyJump: target.host.proxyJump ?? null,
            fromSshConfig: target.host.fromSshConfig,
            encoding: target.encodingMode,
            cols: 120,
            rows: 34,
            isDark: isDarkNow,
            onOutput,
          });

      setTabs((prev) =>
        prev.map((t) =>
          t.id === tabId ? { ...t, sessionId, status: "connected" } : t
        )
      );
    } catch (err) {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === tabId
            ? { ...t, status: "error", errorMsg: String(err) }
            : t
        )
      );
    }
  }, []);

  const handleCloseDockItem = useCallback(
    (item: DockItem) => {
      let nextTree = removeItemFromTree(dockRootRef.current, item.id);
      if (item.kind === "terminal") {
        // Also close any SFTP panel bound to this terminal tab
        nextTree = removeItemFromTree(nextTree, `sftp-${item.tabId}`);
      }
      const currPane = focusedPaneIdRef.current;
      const validPane = currPane ? findLeafById(nextTree, currPane) : null;
      const targetPane = validPane ?? findFirstLeaf(nextTree);

      setDockRoot(nextTree);
      setFocusedPaneId(targetPane?.id ?? null);
      const nextActiveItem =
        targetPane?.items.find((i) => i.id === targetPane.activeItemId) ??
        targetPane?.items[0];
      setLastActiveTerminalId(
        nextActiveItem?.kind === "terminal" ? nextActiveItem.tabId : null
      );
      if (targetPane) {
        setFocusTerminalTick((n) => n + 1);
      }

      if (item.kind === "terminal") {
        clearTabOutputChannel(item.tabId);
        const target = tabsRef.current.find((t) => t.id === item.tabId);
        if (target?.sessionId) {
          api.closeTerminalSession(target.sessionId).catch(() => {});
        }
        setTabs((prev) => prev.filter((t) => t.id !== item.tabId));
      }
    },
    [clearTabOutputChannel]
  );

  const handleToggleSftp = useCallback((_tabId: string) => {
    setShowSftpDrawer((v) => !v);
  }, []);

  const handleToggleSnippets = useCallback(() => {
    setShowSnippetsDrawer((v) => !v);
  }, []);

  const handleMoveItem = useCallback(
    (
      sourcePaneId: string,
      itemId: string,
      targetPaneId: string,
      zone: DropZone
    ) => {
      setDockRoot((prev) => {
        if (!prev) return prev;
        const res = moveItemInTree(prev, sourcePaneId, itemId, targetPaneId, zone);
        setFocusedPaneId(res.focusedPaneId);
        return res.tree;
      });
    },
    []
  );

  const handleResizeSplit = useCallback((splitId: string, ratio: number) => {
    setDockRoot((prev) => (prev ? updateSplitRatio(prev, splitId, ratio) : prev));
  }, []);

  const handleSelectItem = useCallback((paneId: string, itemId: string) => {
    setDockRoot((prev) =>
      prev ? setActiveItemInPane(prev, paneId, itemId) : prev
    );
    if (itemId.startsWith("term-")) {
      setLastActiveTerminalId(itemId.slice(5));
    }
  }, []);

  const handleChangeEncoding = useCallback(
    async (tabId: string, mode: EncodingPreference) => {
      const target = tabs.find((t) => t.id === tabId);
      if (!target?.sessionId) return;
      try {
        const effective = await api.setTerminalEncoding(target.sessionId, mode);
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  encodingMode: mode,
                  effectiveEncoding: effective,
                  detectionSource: "manual",
                }
              : t
          )
        );
      } catch (err) {
        console.error(err);
      }
    },
    [tabs]
  );

  const handleSaveMetadata = useCallback(
    async (hostKey: string, meta: HostMetadata) => {
      try {
        const updated = await api.updateHostMeta(hostKey, meta);
        setHosts(updated);
        const fresh = updated.find((h) => h.host === hostKey);
        if (fresh) {
          setTabs((prev) =>
            prev.map((t) => (t.host.host === hostKey ? { ...t, host: fresh } : t))
          );
        }
      } catch (err) {
        console.error(err);
      }
    },
    []
  );

  const handleAddCustomHost = useCallback(
    async (entry: CustomHostEntry, meta: HostMetadata) => {
      try {
        const updated = await api.addCustomSshHost(entry, meta);
        setHosts(updated);
      } catch (err) {
        console.error(err);
      }
    },
    []
  );

  const handleDeleteCustomHost = useCallback(async (hostKey: string) => {
    try {
      const updated = await api.deleteCustomSshHost(hostKey);
      setHosts(updated);
    } catch (err) {
      console.error(err);
    }
  }, []);

  const handleToggleFavorite = useCallback(
    (host: SshHostConfig) => {
      handleSaveMetadata(host.host, { favorite: !host.favorite });
    },
    [handleSaveMetadata]
  );

  const handleSaveSnippets = useCallback(async (next: CommandSnippet[]) => {
    setSnippets(next);
    await api.saveAllSnippets(next).catch(console.error);
  }, []);

  const handleBroadcastPayload = useCallback(
    (payload: string) => {
      const sessionIds = tabs
        .filter(
          (t) =>
            t.status === "connected" &&
            t.sessionId &&
            broadcastSelectedIds.has(t.id)
        )
        .map((t) => t.sessionId as string);
      if (sessionIds.length > 0) {
        api.writeTerminalInputBatch(sessionIds, payload).catch(console.error);
      }
      return sessionIds.length;
    },
    [tabs, broadcastSelectedIds]
  );

  const handleBroadcastCommand = useCallback(
    (command: string, execute: boolean) => {
      const payload = execute ? `${command}\r` : command;
      const count = handleBroadcastPayload(payload);
      if (count > 0) {
        showToast(`已向 ${count} 个终端发送命令`);
      }
    },
    [handleBroadcastPayload, showToast]
  );

  const handleBroadcastCtrlC = useCallback(() => {
    const count = handleBroadcastPayload("\x03");
    if (count > 0) {
      showToast(`已向 ${count} 个终端发送 Ctrl+C`);
    }
  }, [handleBroadcastPayload, showToast]);

  const handleTerminalInput = useCallback(
    (sourceTabId: string, data: string) => {
      const { open, liveSync, selectedIds } = broadcastStateRef.current;
      const currentTabs = tabsRef.current;
      if (open && liveSync) {
        const targetIds = new Set(selectedIds);
        targetIds.add(sourceTabId);
        const sessionIds: string[] = [];
        for (const t of currentTabs) {
          if (targetIds.has(t.id) && t.status === "connected" && t.sessionId) {
            sessionIds.push(t.sessionId);
          }
        }
        if (sessionIds.length === 1) {
          api.writeTerminalInput(sessionIds[0], data).catch(() => {});
        } else if (sessionIds.length > 1) {
          api.writeTerminalInputBatch(sessionIds, data).catch(() => {});
        }
        return;
      }
      const tab = currentTabs.find((t) => t.id === sourceTabId);
      if (tab?.sessionId) {
        api.writeTerminalInput(tab.sessionId, data).catch(() => {});
      }
    },
    []
  );

  const handleRunSnippet = useCallback(
    (command: string, execute: boolean) => {
      const payload = execute ? `${command}\r` : command;
      if (broadcastOpen && broadcastSelectedIds.size > 0) {
        const count = handleBroadcastPayload(payload);
        if (count > 0) {
          showToast(`已群发快捷命令至 ${count} 个终端`);
        }
        return;
      }
      if (!activeTerminalTab?.sessionId) return;
      api
        .writeTerminalInput(activeTerminalTab.sessionId, payload)
        .catch(console.error);
    },
    [
      activeTerminalTab,
      broadcastOpen,
      broadcastSelectedIds,
      handleBroadcastPayload,
      showToast,
    ]
  );

  const activeHostKeys = useMemo(
    () =>
      new Set(
        tabs
          .filter((t) => !t.isLocal && t.status === "connected")
          .map((t) => t.host.host)
      ),
    [tabs]
  );

  const existingGroups = useMemo(
    () =>
      Array.from(new Set(hosts.map((h) => h.group).filter(Boolean))).sort(
        (a, b) => a.localeCompare(b, "zh-CN")
      ),
    [hosts]
  );

  const existingKeys = useMemo(
    () =>
      Array.from(
        new Set(
          hosts
            .map((h) => h.identityFile?.trim())
            .filter((k): k is string => Boolean(k))
        )
      ),
    [hosts]
  );

  // Sync status bar badge flags onto the active terminal tab view
  const statusBarTab = useMemo<TerminalTab | null>(() => {
    if (!activeTerminalTab) return null;
    return {
      ...activeTerminalTab,
      showSftp: isActiveSftpOpen,
      showSnippets: isSnippetsOpen,
    };
  }, [activeTerminalTab, isActiveSftpOpen, isSnippetsOpen]);

  const renderDockItemContent = useCallback(
    (item: DockItem, _paneId: string, _isFocused: boolean) => {
      if (item.kind === "terminal") {
        return (
          <TerminalSlot
            key={item.tabId}
            tabId={item.tabId}
            getContainer={getTerminalContainer}
          />
        );
      }
      if (item.kind === "sftp") {
        const tab = tabsById.get(item.tabId);
        if (!tab) return null;
        return (
          <SftpPanel
            key={item.id}
            host={tab.host}
            terminalCwd={tab.cwd}
            onClose={() => handleCloseDockItem(item)}
          />
        );
      }
      return (
        <SnippetsPanel
          key={item.id}
          snippets={snippets}
          onSaveSnippets={handleSaveSnippets}
          onRunCommand={handleRunSnippet}
          onClose={() => handleCloseDockItem(item)}
        />
      );
    },
    [
      getTerminalContainer,
      tabsById,
      snippets,
      handleSaveSnippets,
      handleRunSnippet,
      handleCloseDockItem,
    ]
  );

  return (
    <div className="flex h-screen w-screen p-2.5 gap-2.5 bg-[#EAEFF5] dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Left Server Sidebar */}
      {!settings.sidebarCollapsed ? (
        <Sidebar
          hosts={hosts}
          activeHostKeys={activeHostKeys}
          isDark={effectiveDark}
          onToggleTheme={() =>
            updateSettings({ themeMode: effectiveDark ? "light" : "dark" })
          }
          onConnect={connectHost}
          onOpenLocal={() => openLocalTerminal()}
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenPublicKeys={() => setPublicKeysOpen(true)}
          onEditHost={(host) => setModalState({ open: true, mode: "edit", host })}
          onDeleteHost={async (host) => {
            const label = host.displayName || host.aliases[0] || host.host;
            const msg = host.fromSshConfig
              ? `确定要删除服务器 ${label} 吗？（将同时从 ~/.ssh/config 中移除该配置）`
              : `确定要删除服务器 ${label} 吗？`;
            const confirmed = await confirmDialog(msg, {
              title: "确认删除服务器",
              kind: "warning",
              okLabel: "删除",
              cancelLabel: "取消",
            });
            if (confirmed) {
              handleDeleteCustomHost(host.host);
              showToast(`已删除服务器 ${label}`);
            }
          }}
          onToggleFavorite={handleToggleFavorite}
          onAddHost={() => setModalState({ open: true, mode: "add" })}
          onRefresh={async () => {
            await loadHosts();
            showToast("已重新加载 ~/.ssh/config");
          }}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenUpdateModal={() => setUpdateModalOpen(true)}
          onCollapse={() => updateSettings({ sidebarCollapsed: true })}
          refreshing={refreshing}
          updater={updater}
        />
      ) : (
        /* Slim collapsed sidebar rail */
        <div className="flex flex-col items-center w-10 py-2 gap-1.5 rounded-xl bg-white/75 dark:bg-[#121722]/90 border border-[#D8E0EA] dark:border-[#222C3E] shrink-0">
          <button
            onClick={() => updateSettings({ sidebarCollapsed: false })}
            className="btn-press p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-[#1B2436] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            title="展开侧边栏 (⌘B)"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
          <button
            onClick={() => setPaletteOpen(true)}
            className="btn-press p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-[#1B2436] text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400"
            title="快速搜索连接 (⌘K)"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            onClick={() => openLocalTerminal()}
            className="btn-press p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-[#1B2436] text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
            title="新建本机终端 (⌘T)"
          >
            <TerminalIcon className="w-4 h-4" />
          </button>
          <button
            onClick={() => setPublicKeysOpen(true)}
            className="btn-press p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-[#1B2436] text-slate-500 dark:text-slate-400 hover:text-amber-600 dark:hover:text-amber-400"
            title="查看 / 复制本机 SSH 公钥"
          >
            <KeyRound className="w-4 h-4" />
          </button>
          <div className="flex-1" />
          <button
            onClick={() => setSettingsOpen(true)}
            className="relative btn-press p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-[#1B2436] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            title={
              updater.status === "available"
                ? "偏好设置（有新版本可用）"
                : "偏好设置"
            }
          >
            <Settings className="w-4 h-4" />
            {updater.status === "available" && (
              <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-blue-500" />
            )}
          </button>
        </div>
      )}

      {/* Right Workspace */}
      <main className="flex flex-1 min-w-0 h-full gap-2.5 overflow-hidden">
        {!dockRoot ? (
          /* Interactive Welcome Screen Island */
          <div className="relative flex-1 flex flex-col items-center justify-center p-8 text-center select-none rounded-xl bg-white dark:bg-[#121722] border border-[#D8E0EA] dark:border-[#222C3E] shadow-[0_4px_16px_rgba(15,23,42,0.06)] dark:shadow-none overflow-hidden">
            <div className="pointer-events-none absolute -top-24 w-[480px] h-[260px] rounded-full bg-blue-400/10 dark:bg-blue-500/10 blur-3xl" />

            <div className="relative w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center mb-4 shadow-lg shadow-blue-500/20">
              <TerminalIcon className="w-7 h-7 text-white" />
            </div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mb-1">
              MySSH
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-6">
              {hosts.length} 台服务器
            </p>

            <div className="grid grid-cols-3 gap-3 max-w-xl w-full text-left">
              <button
                onClick={() => setPaletteOpen(true)}
                className="btn-press group p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#161C29] hover:bg-white dark:hover:bg-[#1B2436] border border-[#E2E8F0] dark:border-[#222C3E] hover:border-blue-400/70 dark:hover:border-blue-500/50 hover:shadow-md dark:hover:shadow-none text-left transition-all"
              >
                <div className="flex items-center justify-between mb-2">
                  <Search className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <kbd className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-[#222C3E] text-[10px] font-mono text-slate-500 dark:text-slate-400">
                    ⌘K
                  </kbd>
                </div>
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1">
                  <span>快速连接</span>
                  <ArrowRight className="w-3 h-3 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all text-blue-500" />
                </div>
              </button>

              <button
                onClick={() => openLocalTerminal()}
                className="btn-press group p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#161C29] hover:bg-white dark:hover:bg-[#1B2436] border border-[#E2E8F0] dark:border-[#222C3E] hover:border-emerald-400/70 dark:hover:border-emerald-500/50 hover:shadow-md dark:hover:shadow-none text-left transition-all"
              >
                <div className="flex items-center justify-between mb-2">
                  <TerminalIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <kbd className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-[#222C3E] text-[10px] font-mono text-slate-500 dark:text-slate-400">
                    ⌘T
                  </kbd>
                </div>
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1">
                  <span>本机终端</span>
                  <ArrowRight className="w-3 h-3 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all text-emerald-500" />
                </div>
              </button>

              <button
                onClick={() => setSettingsOpen(true)}
                className="btn-press group p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#161C29] hover:bg-white dark:hover:bg-[#1B2436] border border-[#E2E8F0] dark:border-[#222C3E] hover:border-violet-400/70 dark:hover:border-violet-500/50 hover:shadow-md dark:hover:shadow-none text-left transition-all"
              >
                <div className="flex items-center justify-between mb-2">
                  <Settings className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                  <span className="text-[10px] font-mono text-slate-400">
                    {settings.fontSize}px
                  </span>
                </div>
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1">
                  <span>偏好设置</span>
                  <ArrowRight className="w-3 h-3 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all text-violet-500" />
                </div>
              </button>
            </div>

            {hosts.length > 0 && (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2 max-w-2xl">
                {hosts.slice(0, 6).map((h) => (
                  <button
                    key={h.host}
                    onClick={() => connectHost(h)}
                    className="btn-press group flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F8FAFC] dark:bg-[#161C29] hover:bg-white dark:hover:bg-[#1B2436] border border-[#E2E8F0] dark:border-[#222C3E] hover:border-blue-400 dark:hover:border-blue-500/50 hover:shadow-sm text-xs text-slate-700 dark:text-slate-300 transition-all"
                  >
                    <Server className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>{h.displayName || h.aliases[0] || h.host}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Primary Terminal Floating Island */}
            <div className="flex flex-col flex-1 min-w-0 min-h-0 rounded-xl bg-white dark:bg-[#121722] border border-[#D8E0EA] dark:border-[#222C3E] shadow-[0_4px_16px_rgba(15,23,42,0.06)] dark:shadow-none overflow-hidden">
              {broadcastOpen && (
                <BroadcastBar
                  tabs={tabs}
                  activeTab={activeTerminalTab}
                  visibleTabIds={visibleTerminalIds}
                  selectedTabIds={broadcastSelectedIds}
                  liveSync={broadcastLiveSync}
                  onToggleTab={(id) =>
                    setBroadcastSelectedIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    })
                  }
                  onSelectAll={() =>
                    setBroadcastSelectedIds(
                      new Set(
                        tabs
                          .filter((t) => t.status === "connected")
                          .map((t) => t.id)
                      )
                    )
                  }
                  onSelectVisible={() =>
                    setBroadcastSelectedIds(
                      new Set(
                        tabs
                          .filter(
                            (t) =>
                              t.status === "connected" &&
                              visibleTerminalIds.has(t.id)
                          )
                          .map((t) => t.id)
                      )
                    )
                  }
                  onToggleLiveSync={() => {
                    setBroadcastLiveSync((prev) => {
                      const next = !prev;
                      if (next) {
                        const allConnected = tabs.filter(
                          (t) => t.status === "connected"
                        );
                        const currSelected = allConnected.filter((t) =>
                          broadcastSelectedIds.has(t.id)
                        );
                        if (currSelected.length < 2 && allConnected.length >= 2) {
                          setBroadcastSelectedIds(
                            new Set(allConnected.map((t) => t.id))
                          );
                          showToast(
                            `已开启实时同步按键（${allConnected.length} 个终端），请直接在终端输入`
                          );
                        } else {
                          showToast(
                            `已开启实时同步按键（${currSelected.length} 个终端），请直接在终端输入`
                          );
                        }
                        setFocusTerminalTick((n) => n + 1);
                      } else {
                        showToast("已关闭实时同步按键");
                      }
                      return next;
                    });
                  }}
                  onBroadcastCommand={handleBroadcastCommand}
                  onBroadcastCtrlC={handleBroadcastCtrlC}
                  onClose={() => {
                    setBroadcastOpen(false);
                    setBroadcastLiveSync(false);
                  }}
                />
              )}

              <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
                <DockLayout
                  root={dockRoot}
                  focusedPaneId={focusedPaneId}
                  tabsById={tabsById}
                  onFocusPane={setFocusedPaneId}
                  onSelectItem={handleSelectItem}
                  onCloseItem={handleCloseDockItem}
                  onMoveItem={handleMoveItem}
                  onResizeSplit={handleResizeSplit}
                  onOpenLocalInPane={(paneId) => openLocalTerminal(paneId)}
                  renderItemContent={renderDockItemContent}
                />
              </div>

              {statusBarTab && (
                <StatusBar
                  tab={statusBarTab}
                  fontSize={settings.fontSize}
                  broadcastOpen={broadcastOpen}
                  broadcastCount={
                    tabs.filter(
                      (t) =>
                        t.status === "connected" && broadcastSelectedIds.has(t.id)
                    ).length
                  }
                  aiOpen={showAiDrawer}
                  onChangeFontSize={(size) => updateSettings({ fontSize: size })}
                  onChangeEncoding={handleChangeEncoding}
                  onSaveHostEncoding={(hostKey, mode) => {
                    handleSaveMetadata(hostKey, { encoding: mode });
                    showToast(`已将 ${mode.toUpperCase()} 设为该服务器默认编码`);
                  }}
                  onToggleSearch={() => setSearchToggleTick((t) => t + 1)}
                  onClearBuffer={() => {
                    termReadersRef.current.get(statusBarTab.id)?.clearBuffer();
                    showToast("已清空当前终端滚动缓冲");
                  }}
                  onToggleBroadcast={handleToggleBroadcast}
                  onToggleSftp={handleToggleSftp}
                  onToggleSnippets={handleToggleSnippets}
                  onToggleAi={() => setShowAiDrawer((v) => !v)}
                />
              )}
            </div>

            {/* Right Auxiliary Floating Islands (SFTP / Snippets / AI) */}
            {showSftpDrawer &&
              activeTerminalTab &&
              !activeTerminalTab.isLocal && (
                <ResizableRightDrawer
                  storageKey="sftp"
                  defaultWidth={348}
                  minWidth={280}
                >
                  <SftpPanel
                    key={activeTerminalTab.host.host}
                    host={activeTerminalTab.host}
                    terminalCwd={activeTerminalTab.cwd}
                    onClose={() => setShowSftpDrawer(false)}
                  />
                </ResizableRightDrawer>
              )}

            {showSnippetsDrawer && (
              <ResizableRightDrawer
                storageKey="snippets"
                defaultWidth={328}
                minWidth={260}
              >
                <SnippetsPanel
                  snippets={snippets}
                  onSaveSnippets={handleSaveSnippets}
                  onRunCommand={handleRunSnippet}
                  onClose={() => setShowSnippetsDrawer(false)}
                />
              </ResizableRightDrawer>
            )}

            {showAiDrawer && (
              <ResizableRightDrawer
                storageKey="ai"
                defaultWidth={400}
                minWidth={320}
              >
                <AiPanel
                  activeTab={activeTerminalTab}
                  onCaptureSelection={() =>
                    activeTerminalTab
                      ? termReadersRef.current
                          .get(activeTerminalTab.id)
                          ?.getSelection() ?? ""
                      : ""
                  }
                  onCaptureRecentLines={(maxLines) =>
                    activeTerminalTab
                      ? termReadersRef.current
                          .get(activeTerminalTab.id)
                          ?.getRecentLines(maxLines) ?? ""
                      : ""
                  }
                  onInsertCommand={(cmd) => {
                    if (!activeTerminalTab?.sessionId) {
                      showToast("当前没有已连接的终端");
                      return;
                    }
                    api
                      .writeTerminalInput(activeTerminalTab.sessionId, cmd)
                      .catch(console.error);
                    setFocusTerminalTick((n) => n + 1);
                  }}
                  onNotify={showToast}
                  onClose={() => setShowAiDrawer(false)}
                />
              </ResizableRightDrawer>
            )}
          </>
        )}
      </main>

      {/* Persistent Portal-mounted TerminalPane instances (never lose scrollback on drag/split!) */}
      {tabs.map((tab) => {
        const container = getTerminalContainer(tab.id);
        const isActive = activeTerminalTab?.id === tab.id;
        const isVisible = visibleTerminalIds.has(tab.id);
        return createPortal(
          <TerminalPane
            key={tab.id}
            tabId={tab.id}
            sessionId={tab.sessionId}
            status={tab.status}
            errorMsg={tab.errorMsg}
            isActive={isActive}
            isVisible={isVisible}
            isDark={effectiveDark}
            fontSize={settings.fontSize}
            fontFamily={settings.fontFamily}
            scrollback={settings.scrollback}
            searchToggleTick={searchToggleTick}
            focusTick={focusTerminalTick}
            registerWriter={registerTerminalWriter}
            registerReader={registerTerminalReader}
            onTerminalInput={handleTerminalInput}
            onNotify={showToast}
            onChangeFontSize={handleChangeFontSize}
            onReconnect={handleReconnect}
          />,
          container
        );
      })}

      {/* Edit / Add Host Modal */}
      {modalState.open && (
        <HostModal
          mode={modalState.mode}
          host={modalState.mode === "edit" ? modalState.host : undefined}
          existingGroups={existingGroups}
          existingKeys={existingKeys}
          onClose={() => setModalState({ open: false })}
          onSaveMetadata={handleSaveMetadata}
          onAddCustom={handleAddCustomHost}
          onDeleteCustom={handleDeleteCustomHost}
        />
      )}

      {/* Preferences Modal */}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          updater={updater}
          onUpdate={updateSettings}
          onNotify={showToast}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {/* Software Update Detail Modal */}
      {updateModalOpen && updater.availableVersion && (
        <UpdateModal
          updater={updater}
          onClose={() => setUpdateModalOpen(false)}
        />
      )}

      {/* Cmd+K Quick Command Palette */}
      {paletteOpen && (
        <CommandPalette
          hosts={hosts}
          activeHostKeys={activeHostKeys}
          onConnectHost={connectHost}
          onOpenLocal={() => openLocalTerminal()}
          onOpenPublicKeys={() => setPublicKeysOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onRefreshHosts={async () => {
            await loadHosts();
            showToast("已重新加载 ~/.ssh/config");
          }}
          onClose={() => setPaletteOpen(false)}
        />
      )}

      {/* SSH Public Keys Modal */}
      {publicKeysOpen && (
        <PublicKeysModal
          hasActiveTerminal={Boolean(activeTerminalTab?.sessionId)}
          onSendToTerminal={(cmd) => {
            if (activeTerminalTab?.sessionId) {
              api
                .writeTerminalInput(activeTerminalTab.sessionId, `${cmd}\r`)
                .catch(console.error);
            }
          }}
          onNotify={showToast}
          onClose={() => setPublicKeysOpen(false)}
        />
      )}

      {/* Bottom-right non-blocking MCP Command & Open-Terminal Approval Floating Overlay */}
      {(mcpApprovals.length > 0 || mcpOpenApprovals.length > 0) && (
        <McpApprovalOverlay
          items={mcpApprovals}
          openRequests={mcpOpenApprovals}
          activeTabId={activeTerminalTab?.id ?? null}
          getTerminalRecentLines={getTerminalRecentLinesForMcp}
          onFocusTerminal={activateTerminalTab}
          onUpdateEditedCommand={handleUpdateMcpEditedCommand}
          onUpdatePreview={handleUpdateMcpPreview}
          onApprove={handleApproveMcpApproval}
          onReject={handleRejectMcpApproval}
          onApproveOpenTerminal={handleApproveMcpOpenTerminal}
          onRejectOpenTerminal={handleRejectMcpOpenTerminal}
          onNotify={showToast}
        />
      )}

      {/* Floating Global Toast */}
      {toastMsg && (
        <div className="animate-toast-in fixed top-12 right-4 z-50 flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/95 dark:bg-[#1a2030]/95 backdrop-blur-md border border-slate-200 dark:border-slate-700/80 shadow-xl text-xs font-medium text-slate-800 dark:text-slate-100 pointer-events-none">
          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}

export default App;
