import React, { useEffect, useRef, useState } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import {
  Search,
  X,
  RotateCw,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { api } from "../api";
import { clearLatency, recordLatency } from "../latencyStore";
import type { TerminalReaderHandle, TerminalTab } from "../types";

function concatUint8Arrays(chunks: Uint8Array[], totalBytes: number): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

const LIGHT_TERM_THEME: ITheme = {
  background: "#fafbfd",
  foreground: "#1e293b",
  cursor: "#2563eb",
  cursorAccent: "#fafbfd",
  selectionBackground: "rgba(37, 99, 235, 0.2)",
  black: "#1e293b",
  red: "#dc2626",
  green: "#16a34a",
  yellow: "#ca8a04",
  blue: "#2563eb",
  magenta: "#9333ea",
  cyan: "#0891b2",
  white: "#cbd5e1",
  brightBlack: "#64748b",
  brightRed: "#ef4444",
  brightGreen: "#22c55e",
  brightYellow: "#eab308",
  brightBlue: "#3b82f6",
  brightMagenta: "#a855f7",
  brightCyan: "#06b6d4",
  brightWhite: "#0f172a",
};

const DARK_TERM_THEME: ITheme = {
  background: "#0f141e",
  foreground: "#f1f5f9",
  cursor: "#3b82f6",
  cursorAccent: "#0f141e",
  selectionBackground: "rgba(59, 130, 246, 0.28)",
  black: "#cbd5e1",
  red: "#f87171",
  green: "#4ade80",
  yellow: "#facc15",
  blue: "#60a5fa",
  magenta: "#c084fc",
  cyan: "#22d3ee",
  white: "#f8fafc",
  brightBlack: "#e2e8f0",
  brightRed: "#fca5a5",
  brightGreen: "#86efac",
  brightYellow: "#fde047",
  brightBlue: "#93c5fd",
  brightMagenta: "#d8b4fe",
  brightCyan: "#67e8f9",
  brightWhite: "#ffffff",
};

interface TerminalPaneProps {
  tabId: string;
  sessionId: string | null;
  status: TerminalTab["status"];
  errorMsg?: string;
  isActive: boolean;
  isVisible: boolean;
  isDark: boolean;
  fontSize: number;
  fontFamily: string;
  scrollback: number;
  searchToggleTick: number;
  focusTick?: number;
  registerWriter: (
    tabId: string,
    writer: (data: Uint8Array, rttMs?: number) => void
  ) => () => void;
  registerReader?: (tabId: string, reader: TerminalReaderHandle) => () => void;
  onTerminalInput?: (tabId: string, data: string) => void;
  onNotify?: (msg: string) => void;
  onChangeFontSize: (size: number) => void;
  onReconnect: (tabId: string) => void;
}

const TerminalPaneInner: React.FC<TerminalPaneProps> = ({
  tabId,
  sessionId,
  status,
  errorMsg,
  isActive,
  isVisible,
  isDark,
  fontSize,
  fontFamily,
  scrollback,
  searchToggleTick,
  focusTick,
  registerWriter,
  registerReader,
  onTerminalInput,
  onNotify,
  onChangeFontSize,
  onReconnect,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const forceRepaintRef = useRef<(() => void) | null>(null);
  const sessionIdRef = useRef<string | null>(sessionId);
  const isDarkRef = useRef<boolean>(isDark);
  const isActiveRef = useRef<boolean>(isActive);
  const isVisibleRef = useRef<boolean>(isVisible);
  const wasAtBottomRef = useRef<boolean>(true);
  const hiddenBufferRef = useRef<Uint8Array[]>([]);
  const hiddenBufferBytesRef = useRef<number>(0);
  const hiddenFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastKeyTimeRef = useRef<number | null>(null);
  const onTerminalInputRef = useRef(onTerminalInput);

  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  sessionIdRef.current = sessionId;
  isDarkRef.current = isDark;
  isActiveRef.current = isActive;
  isVisibleRef.current = isVisible;
  onTerminalInputRef.current = onTerminalInput;

  useEffect(() => {
    if (searchToggleTick > 0 && isActive) {
      setShowSearch((v) => !v);
    }
  }, [searchToggleTick, isActive]);

  useEffect(() => {
    if (focusTick && focusTick > 0 && isActive) {
      forceRepaintRef.current?.();
      try {
        termRef.current?.focus();
      } catch {
        // Ignore transient focus errors
      }
      const raf = requestAnimationFrame(() => {
        forceRepaintRef.current?.();
        try {
          termRef.current?.focus();
        } catch {
          // Ignore transient focus errors
        }
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [focusTick, isActive]);

  // Initialize xterm instance once per tab
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      fontFamily,
      fontSize,
      lineHeight: 1.25,
      cursorBlink: true,
      cursorStyle: "bar",
      scrollback,
      macOptionIsMeta: false,
      minimumContrastRatio: isDark ? 12 : 4.5,
      allowProposedApi: true,
      theme: isDark ? DARK_TERM_THEME : LIGHT_TERM_THEME,
    });

    // Answer OSC 10 (foreground) & OSC 11 (background) queries so modern CLIs
    // (such as agy CLI, Claude Code, Charm/Lipgloss, etc.) accurately detect dark/light mode.
    const osc10Disposable = term.parser.registerOscHandler(10, (data) => {
      if (data === "?" && sessionIdRef.current) {
        const rgb = isDarkRef.current
          ? "rgb:e2e2/e8e8/f0f0"
          : "rgb:1e1e/2929/3b3b";
        api
          .writeTerminalInput(sessionIdRef.current, `\x1b]10;${rgb}\x07`)
          .catch(() => {});
        return true;
      }
      return false;
    });

    const osc11Disposable = term.parser.registerOscHandler(11, (data) => {
      if (data === "?" && sessionIdRef.current) {
        const rgb = isDarkRef.current
          ? "rgb:0d0d/1010/1717"
          : "rgb:ffff/ffff/ffff";
        api
          .writeTerminalInput(sessionIdRef.current, `\x1b]11;${rgb}\x07`)
          .catch(() => {});
        return true;
      }
      return false;
    });

    const fit = new FitAddon();
    const webLinks = new WebLinksAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(webLinks);
    term.loadAddon(search);

    term.open(el);

    const safeFit = (forceFullRecovery = false) => {
      if (
        !el.isConnected ||
        el.clientWidth < 20 ||
        el.clientHeight < 20 ||
        !fitRef.current ||
        !termRef.current
      ) {
        return;
      }
      try {
        const t = termRef.current;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const core = (t as any)._core;
        const rs = core?._renderService;

        if (forceFullRecovery) {
          // Force synchronous layout in WKWebView after Portal DOM re-attach
          void el.offsetHeight;
          // Work around WKWebView IntersectionObserver bug where detaching and
          // re-attaching an xterm container leaves RenderService._isPaused = true,
          // causing all refresh() calls to be silently dropped (blank screen).
          if (rs) {
            rs._isPaused = false;
            rs._pausedResizeTask?.flush?.();
            if (t.element && typeof rs._registerIntersectionObserver === "function") {
              try {
                rs._registerIntersectionObserver(window, t.element);
              } catch {
                // Ignore internal observer re-register errors
              }
            }
          }
          core?._charSizeService?.measure?.();
        }

        fitRef.current.fit();

        if (forceFullRecovery) {
          rs?.clear?.();
          if (t.cols > 0 && t.rows > 0) {
            rs?.handleResize?.(t.cols, t.rows);
          }
          core?.viewport?.syncScrollArea?.(true);
          if (wasAtBottomRef.current) {
            t.scrollToBottom();
          }
        }

        if (t.rows > 0) {
          t.refresh(0, t.rows - 1);
        }
        const sid = sessionIdRef.current;
        if (sid && t.cols > 0 && t.rows > 0) {
          api.resizeTerminal(sid, t.cols, t.rows).catch(() => {});
        }
        if (forceFullRecovery && isActiveRef.current) {
          try {
            t.focus();
          } catch {
            // Ignore transient focus errors
          }
        }
      } catch {
        // Ignore transient layout errors during split transitions
      }
    };

    termRef.current = term;
    fitRef.current = fit;
    searchRef.current = search;
    forceRepaintRef.current = () => safeFit(true);
    safeFit(true);

    const scrollDisposable = term.onScroll(() => {
      if (!el.isConnected) return;
      const buf = term.buffer.active;
      wasAtBottomRef.current = buf.viewportY >= buf.baseY - 1;
    });

    let attachedRaf: number | null = null;
    const onTerminalAttached = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tabId?: string }>).detail;
      if (detail?.tabId !== tabId) return;
      safeFit(true);
      if (attachedRaf !== null) cancelAnimationFrame(attachedRaf);
      attachedRaf = requestAnimationFrame(() => {
        attachedRaf = null;
        safeFit(true);
      });
    };
    window.addEventListener("myssh-terminal-attached", onTerminalAttached);

    const dataDisposable = term.onData((data) => {
      if (data.length > 0 && data.length <= 8) {
        const now = performance.now();
        if (lastKeyTimeRef.current === null || now - lastKeyTimeRef.current > 2000) {
          lastKeyTimeRef.current = now;
        }
      }
      if (onTerminalInputRef.current) {
        onTerminalInputRef.current(tabId, data);
        return;
      }
      const sid = sessionIdRef.current;
      if (sid) {
        api.writeTerminalInput(sid, data).catch(() => {});
      }
    });

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => safeFit(false), 60);
    });
    resizeObserver.observe(el);

    return () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      if (attachedRaf !== null) cancelAnimationFrame(attachedRaf);
      if (hiddenFlushTimerRef.current) {
        clearTimeout(hiddenFlushTimerRef.current);
        hiddenFlushTimerRef.current = null;
      }
      hiddenBufferRef.current = [];
      hiddenBufferBytesRef.current = 0;
      lastKeyTimeRef.current = null;
      clearLatency(tabId);
      window.removeEventListener("myssh-terminal-attached", onTerminalAttached);
      try {
        osc10Disposable.dispose();
        osc11Disposable.dispose();
        scrollDisposable.dispose();
        dataDisposable.dispose();
        resizeObserver.disconnect();
      } catch {
        // Ignore cleanup errors
      }
      try {
        term.dispose();
      } catch {
        // Ignore terminal dispose errors
      }
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
      forceRepaintRef.current = null;
    };
  }, []);

  // Flush any binary output coalesced while this tab was hidden when it becomes visible again.
  // Uses xterm.js DOM renderer (no WebglAddon) to avoid WKWebView GPU framebuffer & WebGL
  // context-churn memory growth across long-running sessions.
  useEffect(() => {
    const term = termRef.current;
    if (!term || !isVisible) return;

    if (hiddenFlushTimerRef.current) {
      clearTimeout(hiddenFlushTimerRef.current);
      hiddenFlushTimerRef.current = null;
    }
    if (hiddenBufferRef.current.length > 0) {
      const merged = concatUint8Arrays(
        hiddenBufferRef.current,
        hiddenBufferBytesRef.current
      );
      hiddenBufferRef.current = [];
      hiddenBufferBytesRef.current = 0;
      try {
        term.write(merged);
      } catch {
        // Ignore write errors
      }
    }

    const raf = requestAnimationFrame(() => {
      forceRepaintRef.current?.();
    });
    return () => cancelAnimationFrame(raf);
  }, [isVisible]);

  // Dynamically update scrollback buffer size from settings
  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.scrollback = scrollback;
    }
  }, [scrollback]);

  // Dynamically follow light/dark mode
  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = isDark
        ? DARK_TERM_THEME
        : LIGHT_TERM_THEME;
      termRef.current.options.minimumContrastRatio = isDark ? 12 : 4.5;
    }
  }, [isDark]);

  // Update font size and font family dynamically
  useEffect(() => {
    const el = containerRef.current;
    if (
      termRef.current &&
      fitRef.current &&
      el?.isConnected &&
      el.clientWidth >= 20 &&
      el.clientHeight >= 20
    ) {
      try {
        termRef.current.options.fontSize = fontSize;
        termRef.current.options.fontFamily = fontFamily;
        fitRef.current.fit();
        if (sessionIdRef.current) {
          api
            .resizeTerminal(
              sessionIdRef.current,
              termRef.current.cols,
              termRef.current.rows
            )
            .catch(() => {});
        }
      } catch {
        // Ignore transient resize errors
      }
    }
  }, [fontSize, fontFamily]);

  // Refocus and refit when tab becomes active
  useEffect(() => {
    if (isActive && fitRef.current && termRef.current) {
      const timer = setTimeout(() => {
        forceRepaintRef.current?.();
        try {
          termRef.current?.focus();
        } catch {
          // Ignore transient focus errors
        }
      }, 40);
      return () => clearTimeout(timer);
    }
  }, [isActive]);

  // Register terminal buffer/selection reader for AI troubleshooting context capture
  useEffect(() => {
    if (!registerReader) return;
    return registerReader(tabId, {
      getSelection: () => {
        try {
          return termRef.current?.getSelection() ?? "";
        } catch {
          return "";
        }
      },
      getRecentLines: (maxLines: number) => {
        try {
          const term = termRef.current;
          if (!term) return "";
          const buf = term.buffer.active;
          const total = buf.length;
          const start = Math.max(0, total - Math.max(1, maxLines));
          const lines: string[] = [];
          for (let i = start; i < total; i++) {
            const line = buf.getLine(i);
            if (line) {
              lines.push(line.translateToString(true));
            }
          }
          // Trim trailing empty viewport lines
          while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
            lines.pop();
          }
          return lines.join("\n");
        } catch {
          return "";
        }
      },
      clearBuffer: () => {
        try {
          hiddenBufferRef.current = [];
          hiddenBufferBytesRef.current = 0;
          termRef.current?.clear();
        } catch {
          // Ignore clear errors
        }
      },
    });
  }, [tabId, registerReader]);

  // Register O(1) binary writer callback with the per-tab Tauri Channel router in App.
  // Visible terminals write Uint8Array directly; hidden tabs coalesce into 250ms batches
  // (capped at 256 KB) to save CPU and keep WebKit JS heap flat under heavy log output.
  useEffect(() => {
    const MAX_HIDDEN_BUFFER_BYTES = 256 * 1024;
    return registerWriter(tabId, (data, rttMs) => {
      if (!isVisibleRef.current) {
        if (data.byteLength >= MAX_HIDDEN_BUFFER_BYTES) {
          hiddenBufferRef.current = [data.subarray(data.byteLength - MAX_HIDDEN_BUFFER_BYTES)];
          hiddenBufferBytesRef.current = MAX_HIDDEN_BUFFER_BYTES;
        } else {
          hiddenBufferRef.current.push(data);
          hiddenBufferBytesRef.current += data.byteLength;
          while (
            hiddenBufferBytesRef.current > MAX_HIDDEN_BUFFER_BYTES &&
            hiddenBufferRef.current.length > 1
          ) {
            const dropped = hiddenBufferRef.current.shift();
            if (dropped) hiddenBufferBytesRef.current -= dropped.byteLength;
          }
        }
        if (!hiddenFlushTimerRef.current) {
          hiddenFlushTimerRef.current = setTimeout(() => {
            hiddenFlushTimerRef.current = null;
            if (hiddenBufferRef.current.length === 0) return;
            const merged = concatUint8Arrays(
              hiddenBufferRef.current,
              hiddenBufferBytesRef.current
            );
            hiddenBufferRef.current = [];
            hiddenBufferBytesRef.current = 0;
            try {
              termRef.current?.write(merged);
            } catch {
              // Ignore write to disposed terminal
            }
          }, 250);
        }
        return;
      }
      const keyStart = rttMs !== undefined ? lastKeyTimeRef.current : null;
      if (rttMs !== undefined) {
        lastKeyTimeRef.current = null;
      }
      try {
        if (rttMs !== undefined && keyStart !== null) {
          termRef.current?.write(data, () => {
            requestAnimationFrame(() => {
              const totalMs = performance.now() - keyStart;
              if (totalMs < 5000) {
                recordLatency(tabId, rttMs, totalMs);
              }
            });
          });
        } else {
          termRef.current?.write(data);
          if (rttMs !== undefined) {
            recordLatency(tabId, rttMs, rttMs);
          }
        }
      } catch {
        // Ignore write to disposed terminal
      }
    });
  }, [registerWriter, tabId]);

  // Keyboard shortcuts: Cmd+F search, Cmd+=/- zoom
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setShowSearch((prev) => !prev);
      } else if (e.metaKey && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        onChangeFontSize(Math.min(24, fontSize + 1));
      } else if (e.metaKey && e.key === "-") {
        e.preventDefault();
        onChangeFontSize(Math.max(10, fontSize - 1));
      } else if (e.metaKey && e.key === "0") {
        e.preventDefault();
        onChangeFontSize(15);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, fontSize, onChangeFontSize]);

  return (
    <div className="relative flex flex-col flex-1 min-w-0 h-full bg-white dark:bg-[#0d1017]">
      {/* Floating Search Bar */}
      {showSearch && (
        <div className="animate-pop-in absolute top-2 right-3 z-20 flex items-center gap-1.5 bg-white/95 dark:bg-[#181d29]/95 backdrop-blur-md border border-slate-200 dark:border-slate-700/80 rounded-lg px-2.5 py-1.5 shadow-lg">
          <Search className="w-3.5 h-3.5 text-slate-400" />
          <input
            autoFocus
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              searchRef.current?.findNext(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                if (e.shiftKey) {
                  searchRef.current?.findPrevious(searchQuery);
                } else {
                  searchRef.current?.findNext(searchQuery);
                }
              } else if (e.key === "Escape") {
                setShowSearch(false);
              }
            }}
            placeholder="搜索终端输出..."
            className="bg-transparent text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none w-44"
          />
          <button
            onClick={() => searchRef.current?.findPrevious(searchQuery)}
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700/60 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
            title="上一个"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => searchRef.current?.findNext(searchQuery)}
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700/60 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
            title="下一个"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setShowSearch(false)}
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700/60 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Closed / Error Banner */}
      {(status === "closed" || status === "error") && (
        <div className="flex items-center justify-between px-4 py-2 bg-amber-50 dark:bg-amber-500/10 border-b border-amber-200 dark:border-amber-500/20 text-xs text-amber-800 dark:text-amber-200">
          <span>
            {status === "error"
              ? `连接失败: ${errorMsg ?? "未知错误"}`
              : "SSH 会话已断开"}
          </span>
          <button
            onClick={() => {
              termRef.current?.clear();
              onReconnect(tabId);
            }}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-900 dark:text-amber-100 font-medium transition-colors"
          >
            <RotateCw className="w-3.5 h-3.5" />
            重新连接
          </button>
        </div>
      )}

      {/* xterm Container (Right-click: copy selection, or paste if no selection) */}
      <div
        ref={containerRef}
        onMouseDown={() => {
          try {
            termRef.current?.focus();
          } catch {
            // Ignore focus errors
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          const term = termRef.current;
          if (!term) return;
          if (term.hasSelection()) {
            const text = term.getSelection();
            if (text) {
              api
                .clipboardWrite(text)
                .then(() => {
                  term.clearSelection();
                  onNotify?.("已复制到剪贴板");
                })
                .catch(() => {
                  navigator.clipboard?.writeText(text).catch(() => {});
                  term.clearSelection();
                  onNotify?.("已复制到剪贴板");
                });
            }
          } else {
            api
              .clipboardRead()
              .then((text) => {
                if (!text) return;
                if (onTerminalInputRef.current) {
                  onTerminalInputRef.current(tabId, text);
                } else if (sessionIdRef.current) {
                  api.writeTerminalInput(sessionIdRef.current, text).catch(() => {});
                }
                term.focus();
              })
              .catch(() => {});
          }
        }}
        className="flex-1 min-h-0 w-full overflow-hidden"
      />
    </div>
  );
};

export const TerminalPane = React.memo(TerminalPaneInner);
