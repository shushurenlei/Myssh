import React, { useEffect, useRef, useState } from "react";
import {
  X,
  Plus,
  FolderOpen,
  Code2,
  GripVertical,
  Columns2,
  Rows2,
} from "lucide-react";
import type {
  DockItem,
  DockLeaf,
  DockNode,
  DockSplit,
  DropZone,
} from "../layout/dockTree";
import type { TerminalTab } from "../types";

export interface DragState {
  sourcePaneId: string;
  itemId: string;
  label: string;
  x: number;
  y: number;
}

interface HoverTarget {
  paneId: string;
  zone: DropZone;
}

interface DockLayoutProps {
  root: DockNode;
  focusedPaneId: string | null;
  tabsById: Map<string, TerminalTab>;
  onFocusPane: (paneId: string) => void;
  onSelectItem: (paneId: string, itemId: string) => void;
  onCloseItem: (item: DockItem) => void;
  onMoveItem: (
    sourcePaneId: string,
    itemId: string,
    targetPaneId: string,
    zone: DropZone
  ) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
  onOpenLocalInPane: (paneId: string) => void;
  renderItemContent: (
    item: DockItem,
    paneId: string,
    isFocused: boolean
  ) => React.ReactNode;
}

const ZONE_LABELS: Record<DropZone, string> = {
  left: "放置到左侧分屏",
  right: "放置到右侧分屏",
  top: "放置到上方分屏",
  bottom: "放置到下方分屏",
  center: "合并到当前标签栏",
};

const ZONE_STYLES: Record<DropZone, string> = {
  left: "left-1.5 top-1.5 bottom-1.5 w-[calc(50%-0.375rem)]",
  right: "right-1.5 top-1.5 bottom-1.5 w-[calc(50%-0.375rem)]",
  top: "top-1.5 left-1.5 right-1.5 h-[calc(50%-0.375rem)]",
  bottom: "bottom-1.5 left-1.5 right-1.5 h-[calc(50%-0.375rem)]",
  center: "inset-2",
};

function hitTestPane(
  clientX: number,
  clientY: number,
  sourcePaneId: string,
  sourceItemCount: number
): HoverTarget | null {
  const paneEls = document.querySelectorAll<HTMLElement>("[data-dock-pane-id]");
  for (const el of paneEls) {
    const rect = el.getBoundingClientRect();
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      const paneId = el.dataset.dockPaneId;
      if (!paneId) continue;

      const rx = (clientX - rect.left) / Math.max(rect.width, 1);
      const ry = (clientY - rect.top) / Math.max(rect.height, 1);

      let zone: DropZone = "center";
      const edge = 0.27;
      // Pick closest edge if within edge band
      const distLeft = rx;
      const distRight = 1 - rx;
      const distTop = ry;
      const distBottom = 1 - ry;
      const minDist = Math.min(distLeft, distRight, distTop, distBottom);

      if (minDist < edge) {
        if (minDist === distLeft) zone = "left";
        else if (minDist === distRight) zone = "right";
        else if (minDist === distTop) zone = "top";
        else zone = "bottom";
      }

      // Disallow meaningless drop onto the same single-item pane
      if (paneId === sourcePaneId) {
        if (sourceItemCount <= 1) return null;
        if (zone === "center") return null;
      }

      return { paneId, zone };
    }
  }
  return null;
}

export const DockLayout: React.FC<DockLayoutProps> = (props) => {
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [hoverTarget, setHoverTarget] = useState<HoverTarget | null>(null);
  const [resizingDir, setResizingDir] = useState<
    "horizontal" | "vertical" | null
  >(null);

  const pendingDragRef = useRef<{
    sourcePaneId: string;
    sourceItemCount: number;
    itemId: string;
    label: string;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);

  const hoverTargetRef = useRef<HoverTarget | null>(null);
  hoverTargetRef.current = hoverTarget;

  const onMoveItemRef = useRef(props.onMoveItem);
  onMoveItemRef.current = props.onMoveItem;

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const pending = pendingDragRef.current;
      if (!pending) return;

      if (!pending.active) {
        const dx = e.clientX - pending.startX;
        const dy = e.clientY - pending.startY;
        if (dx * dx + dy * dy < 36) return; // 6px drag threshold
        pending.active = true;
      }

      setDragState({
        sourcePaneId: pending.sourcePaneId,
        itemId: pending.itemId,
        label: pending.label,
        x: e.clientX,
        y: e.clientY,
      });

      const target = hitTestPane(
        e.clientX,
        e.clientY,
        pending.sourcePaneId,
        pending.sourceItemCount
      );
      setHoverTarget(target);
    };

    const onMouseUp = () => {
      const pending = pendingDragRef.current;
      if (!pending) return;
      const wasActive = pending.active;
      const target = hoverTargetRef.current;
      pendingDragRef.current = null;

      if (wasActive && target) {
        onMoveItemRef.current(
          pending.sourcePaneId,
          pending.itemId,
          target.paneId,
          target.zone
        );
      }
      setDragState(null);
      setHoverTarget(null);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  const beginPointerDrag = (
    e: React.MouseEvent,
    sourcePaneId: string,
    sourceItemCount: number,
    itemId: string,
    label: string
  ) => {
    if (e.button !== 0) return;
    pendingDragRef.current = {
      sourcePaneId,
      sourceItemCount,
      itemId,
      label,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    };
  };

  return (
    <div className="relative flex-1 min-h-0 min-w-0 flex overflow-hidden">
      <DockNodeView
        {...props}
        node={props.root}
        dragState={dragState}
        hoverTarget={hoverTarget}
        onBeginPointerDrag={beginPointerDrag}
        onResizingChange={setResizingDir}
      />

      {/* Full-screen mouse capture overlay while dragging a split divider */}
      {resizingDir && (
        <div
          className={`fixed inset-0 z-50 ${
            resizingDir === "horizontal"
              ? "cursor-col-resize"
              : "cursor-row-resize"
          }`}
        />
      )}

      {/* Floating ghost tab pill while dragging a pane/tab */}
      {dragState && (
        <div
          style={{
            left: dragState.x + 12,
            top: dragState.y + 12,
          }}
          className="pointer-events-none fixed z-50 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/95 dark:bg-[#1e2436]/95 backdrop-blur-md border border-sky-400/80 dark:border-sky-500/70 shadow-2xl text-xs font-medium text-slate-900 dark:text-slate-100"
        >
          <GripVertical className="w-3.5 h-3.5 text-sky-500" />
          <span>{dragState.label}</span>
        </div>
      )}
    </div>
  );
};

interface DockNodeViewProps extends DockLayoutProps {
  node: DockNode;
  dragState: DragState | null;
  hoverTarget: HoverTarget | null;
  onBeginPointerDrag: (
    e: React.MouseEvent,
    sourcePaneId: string,
    sourceItemCount: number,
    itemId: string,
    label: string
  ) => void;
  onResizingChange: (dir: "horizontal" | "vertical" | null) => void;
}

const DockNodeView: React.FC<DockNodeViewProps> = (props) => {
  if (props.node.type === "split") {
    return <SplitView {...props} split={props.node} />;
  }
  return <LeafView {...props} leaf={props.node} />;
};

interface SplitViewProps extends DockNodeViewProps {
  split: DockSplit;
}

const SplitView: React.FC<SplitViewProps> = ({
  split,
  onResizeSplit,
  onResizingChange,
  ...rest
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isHoriz = split.direction === "horizontal";

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;

    onResizingChange(split.direction);

    const onMouseMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (isHoriz && rect.width > 0) {
        const ratio = (ev.clientX - rect.left) / rect.width;
        onResizeSplit(split.id, ratio);
      } else if (!isHoriz && rect.height > 0) {
        const ratio = (ev.clientY - rect.top) / rect.height;
        onResizeSplit(split.id, ratio);
      }
    };

    const onMouseUp = () => {
      onResizingChange(null);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const firstPct = `${(split.ratio * 100).toFixed(3)}%`;
  const secondPct = `${((1 - split.ratio) * 100).toFixed(3)}%`;

  return (
    <div
      ref={containerRef}
      className={`flex flex-1 min-w-0 min-h-0 overflow-hidden ${
        isHoriz ? "flex-row" : "flex-col"
      }`}
    >
      <div
        style={isHoriz ? { width: firstPct } : { height: firstPct }}
        className="flex min-w-0 min-h-0 overflow-hidden shrink-0"
      >
        <DockNodeView
          {...rest}
          onResizeSplit={onResizeSplit}
          onResizingChange={onResizingChange}
          node={split.first}
        />
      </div>

      {/* Draggable Split Divider */}
      <div
        onMouseDown={handleMouseDown}
        onDoubleClick={() => onResizeSplit(split.id, 0.5)}
        title="拖拽调整分屏大小（双击恢复均分）"
        className={`group relative z-20 shrink-0 transition-colors ${
          isHoriz
            ? "w-[7px] -mx-[3px] cursor-col-resize flex items-center justify-center"
            : "h-[7px] -my-[3px] cursor-row-resize flex items-center justify-center"
        }`}
      >
        <div
          className={`transition-all duration-150 ${
            isHoriz ? "w-[1px] h-full group-hover:w-[3px]" : "h-[1px] w-full group-hover:h-[3px]"
          } bg-[#E2E8F0] dark:bg-[#222C3E] group-hover:bg-blue-500 dark:group-hover:bg-blue-400`}
        />
      </div>

      <div
        style={isHoriz ? { width: secondPct } : { height: secondPct }}
        className="flex min-w-0 min-h-0 overflow-hidden shrink-0"
      >
        <DockNodeView
          {...rest}
          onResizeSplit={onResizeSplit}
          onResizingChange={onResizingChange}
          node={split.second}
        />
      </div>
    </div>
  );
};

interface LeafViewProps extends DockNodeViewProps {
  leaf: DockLeaf;
}

const LeafView: React.FC<LeafViewProps> = ({
  leaf,
  focusedPaneId,
  tabsById,
  dragState,
  hoverTarget,
  onBeginPointerDrag,
  onFocusPane,
  onSelectItem,
  onCloseItem,
  onMoveItem,
  onOpenLocalInPane,
  renderItemContent,
}) => {
  const isFocused = focusedPaneId === leaf.id;
  const activeItem =
    leaf.items.find((i) => i.id === leaf.activeItemId) ?? leaf.items[0];
  const activeZone =
    hoverTarget?.paneId === leaf.id ? hoverTarget.zone : null;

  const renderTabMeta = (item: DockItem) => {
    if (item.kind === "snippets") {
      return {
        label: "快捷命令",
        icon: <Code2 className="w-3.5 h-3.5 text-violet-500 shrink-0" />,
        badge: null as string | null,
      };
    }
    if (item.kind === "sftp") {
      const tab = tabsById.get(item.tabId);
      const hostLabel = tab
        ? tab.host.displayName || tab.host.aliases[0] || tab.host.host
        : "SFTP";
      return {
        label: `SFTP · ${hostLabel}`,
        icon: <FolderOpen className="w-3.5 h-3.5 text-sky-500 shrink-0" />,
        badge: null as string | null,
      };
    }
    const tab = tabsById.get(item.tabId);
    const label = !tab
      ? "终端"
      : tab.isLocal
      ? "本机终端"
      : tab.host.displayName ||
        tab.host.aliases[0] ||
        (tab.host.fromSshConfig ? tab.host.host : tab.host.hostName);
    const dotClass =
      tab?.status === "connected"
        ? tab.isLocal
          ? "bg-sky-500 dark:bg-sky-400"
          : "bg-emerald-500 dark:bg-emerald-400"
        : tab?.status === "connecting"
        ? "bg-amber-500 dark:bg-amber-400 animate-pulse"
        : "bg-slate-400 dark:bg-slate-500";
    return {
      label,
      icon: <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />,
      badge: tab?.effectiveEncoding === "gbk" ? "GBK" : null,
    };
  };

  return (
    <div
      data-dock-pane-id={leaf.id}
      onMouseDown={() => onFocusPane(leaf.id)}
      className="relative flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden bg-[#FAFBFD] dark:bg-[#0F141E]"
    >
      {/* Pane Tab Bar */}
      <div
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) onOpenLocalInPane(leaf.id);
        }}
        className={`flex items-center justify-between h-10 px-2 gap-1 shrink-0 border-b transition-colors select-none ${
          isFocused
            ? "bg-[#F8FAFC] dark:bg-[#161C29] border-[#E2E8F0] dark:border-[#222C3E] border-t-2 border-t-blue-500 dark:border-t-blue-500"
            : "bg-[#F8FAFC]/80 dark:bg-[#121722] border-[#E2E8F0]/80 dark:border-[#1E2636] border-t-2 border-t-transparent"
        }`}
      >
        <div className="flex items-center gap-1 overflow-x-auto min-w-0 flex-1">
          {leaf.items.map((item) => {
            const active = item.id === activeItem?.id;
            const meta = renderTabMeta(item);
            const isBeingDragged =
              dragState?.sourcePaneId === leaf.id &&
              dragState?.itemId === item.id;

            return (
              <div
                key={item.id}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onCloseItem(item);
                    return;
                  }
                  if (e.button === 0) {
                    onFocusPane(leaf.id);
                    onSelectItem(leaf.id, item.id);
                    onBeginPointerDrag(
                      e,
                      leaf.id,
                      leaf.items.length,
                      item.id,
                      meta.label
                    );
                  }
                }}
                title="按住拖动到任意区域的上 / 下 / 左 / 右即可分屏停靠"
                className={`relative group flex items-center gap-1.5 h-7 px-2.5 rounded-[8px] text-xs cursor-grab active:cursor-grabbing select-none transition-all duration-150 max-w-[210px] shrink-0 ${
                  isBeingDragged ? "opacity-35 scale-95" : ""
                } ${
                  active
                    ? "bg-white dark:bg-[#1F293B] text-slate-900 dark:text-slate-100 border border-[#D8E0EA] dark:border-[#31415C] shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
                    : "text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-[#1B2436] hover:text-slate-900 dark:hover:text-slate-200 border border-transparent"
                }`}
              >
                <GripVertical className="w-3 h-3 text-slate-400/70 dark:text-slate-500 -ml-0.5 shrink-0" />
                {meta.icon}
                <span className="truncate font-medium">{meta.label}</span>
                {meta.badge && (
                  <span className="px-1 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[9px] font-semibold shrink-0">
                    GBK
                  </span>
                )}
                <button
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseItem(item);
                  }}
                  className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 opacity-60 group-hover:opacity-100 transition-opacity shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}

          <button
            onClick={() => onOpenLocalInPane(leaf.id)}
            className="btn-press flex items-center justify-center w-6 h-6 rounded-md hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 shrink-0"
            title="在此分屏新建本机终端 (⌘T)"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* One-click Split Out Buttons (when this pane has 2+ tabs) */}
        {leaf.items.length > 1 && activeItem && (
          <div className="flex items-center gap-0.5 pl-1 border-l border-slate-200/80 dark:border-slate-800 shrink-0">
            <button
              onClick={() =>
                onMoveItem(leaf.id, activeItem.id, leaf.id, "right")
              }
              className="btn-press p-1 rounded hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400"
              title="将当前标签拆分到右侧分屏"
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() =>
                onMoveItem(leaf.id, activeItem.id, leaf.id, "bottom")
              }
              className="btn-press p-1 rounded hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400"
              title="将当前标签拆分到下方分屏"
            >
              <Rows2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Active Item Body */}
      <div className="relative flex-1 min-h-0 min-w-0 flex overflow-hidden">
        {activeItem && renderItemContent(activeItem, leaf.id, isFocused)}
      </div>

      {/* Live Drop-Zone Preview Overlay */}
      {activeZone && (
        <div className="pointer-events-none absolute inset-0 z-30">
          <div
            className={`absolute ${ZONE_STYLES[activeZone]} rounded-xl bg-sky-500/20 dark:bg-sky-400/20 border-2 border-sky-500 dark:border-sky-400 backdrop-blur-[2px] flex items-center justify-center transition-all duration-100`}
          >
            <span className="px-3 py-1 rounded-full bg-sky-600 text-white text-xs font-medium shadow-lg">
              {ZONE_LABELS[activeZone]}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
