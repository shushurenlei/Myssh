export type SplitDirection = "horizontal" | "vertical";
export type DropZone = "center" | "left" | "right" | "top" | "bottom";

export type DockItem =
  | { id: string; kind: "terminal"; tabId: string }
  | { id: string; kind: "sftp"; tabId: string }
  | { id: string; kind: "snippets" };

export interface DockLeaf {
  type: "leaf";
  id: string;
  items: DockItem[];
  activeItemId: string;
}

export interface DockSplit {
  type: "split";
  id: string;
  direction: SplitDirection;
  /** Ratio of `first` child (0.15 .. 0.85) */
  ratio: number;
  first: DockNode;
  second: DockNode;
}

export type DockNode = DockLeaf | DockSplit;

let idCounter = 1;
export function genDockId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function createLeaf(item: DockItem): DockLeaf {
  return {
    type: "leaf",
    id: genDockId("pane"),
    items: [item],
    activeItemId: item.id,
  };
}

export function findFirstLeaf(node: DockNode | null): DockLeaf | null {
  if (!node) return null;
  if (node.type === "leaf") return node;
  return findFirstLeaf(node.first) ?? findFirstLeaf(node.second);
}

export function findLeafById(
  node: DockNode | null,
  paneId: string
): DockLeaf | null {
  if (!node) return null;
  if (node.type === "leaf") return node.id === paneId ? node : null;
  return (
    findLeafById(node.first, paneId) ?? findLeafById(node.second, paneId)
  );
}

export function findPaneContainingItem(
  node: DockNode | null,
  itemId: string
): DockLeaf | null {
  if (!node) return null;
  if (node.type === "leaf") {
    return node.items.some((i) => i.id === itemId) ? node : null;
  }
  return (
    findPaneContainingItem(node.first, itemId) ??
    findPaneContainingItem(node.second, itemId)
  );
}

export function collectAllItems(node: DockNode | null): DockItem[] {
  if (!node) return [];
  if (node.type === "leaf") return [...node.items];
  return [...collectAllItems(node.first), ...collectAllItems(node.second)];
}

export function collectVisibleTerminalIds(node: DockNode | null): string[] {
  if (!node) return [];
  if (node.type === "leaf") {
    const active =
      node.items.find((i) => i.id === node.activeItemId) ?? node.items[0];
    return active?.kind === "terminal" ? [active.tabId] : [];
  }
  return [
    ...collectVisibleTerminalIds(node.first),
    ...collectVisibleTerminalIds(node.second),
  ];
}

export function setActiveItemInPane(
  node: DockNode,
  paneId: string,
  itemId: string
): DockNode {
  if (node.type === "leaf") {
    if (node.id !== paneId) return node;
    if (!node.items.some((i) => i.id === itemId)) return node;
    return { ...node, activeItemId: itemId };
  }
  return {
    ...node,
    first: setActiveItemInPane(node.first, paneId, itemId),
    second: setActiveItemInPane(node.second, paneId, itemId),
  };
}

export function addItemToPane(
  node: DockNode | null,
  paneId: string | null,
  item: DockItem
): { tree: DockNode; paneId: string } {
  if (!node) {
    const leaf = createLeaf(item);
    return { tree: leaf, paneId: leaf.id };
  }
  const targetId =
    (paneId && findLeafById(node, paneId)?.id) ??
    findFirstLeaf(node)?.id ??
    "";

  const updated = insertIntoLeaf(node, targetId, item);
  return { tree: updated, paneId: targetId };
}

function insertIntoLeaf(
  node: DockNode,
  paneId: string,
  item: DockItem
): DockNode {
  if (node.type === "leaf") {
    if (node.id !== paneId) return node;
    const exists = node.items.some((i) => i.id === item.id);
    return {
      ...node,
      items: exists ? node.items : [...node.items, item],
      activeItemId: item.id,
    };
  }
  return {
    ...node,
    first: insertIntoLeaf(node.first, paneId, item),
    second: insertIntoLeaf(node.second, paneId, item),
  };
}

export function splitPaneWithItem(
  node: DockNode | null,
  targetPaneId: string | null,
  item: DockItem,
  zone: Exclude<DropZone, "center">,
  ratio = 0.65
): { tree: DockNode; newPaneId: string } {
  const newLeaf = createLeaf(item);
  if (!node) {
    return { tree: newLeaf, newPaneId: newLeaf.id };
  }

  const resolvedTarget =
    (targetPaneId && findLeafById(node, targetPaneId)?.id) ??
    findFirstLeaf(node)?.id ??
    "";

  const tree = splitLeafNode(node, resolvedTarget, newLeaf, zone, ratio);
  return { tree, newPaneId: newLeaf.id };
}

function splitLeafNode(
  node: DockNode,
  targetPaneId: string,
  newLeaf: DockLeaf,
  zone: Exclude<DropZone, "center">,
  ratio: number
): DockNode {
  if (node.type === "leaf") {
    if (node.id !== targetPaneId) return node;
    const direction: SplitDirection =
      zone === "left" || zone === "right" ? "horizontal" : "vertical";
    const isNewFirst = zone === "left" || zone === "top";
    return {
      type: "split",
      id: genDockId("split"),
      direction,
      ratio: isNewFirst ? 1 - ratio : ratio,
      first: isNewFirst ? newLeaf : node,
      second: isNewFirst ? node : newLeaf,
    };
  }
  return {
    ...node,
    first: splitLeafNode(node.first, targetPaneId, newLeaf, zone, ratio),
    second: splitLeafNode(node.second, targetPaneId, newLeaf, zone, ratio),
  };
}

export function removeItemFromTree(
  node: DockNode | null,
  itemId: string
): DockNode | null {
  if (!node) return null;
  if (node.type === "leaf") {
    if (!node.items.some((i) => i.id === itemId)) return node;
    const nextItems = node.items.filter((i) => i.id !== itemId);
    if (nextItems.length === 0) return null;
    const nextActive =
      node.activeItemId === itemId
        ? nextItems[nextItems.length - 1].id
        : node.activeItemId;
    return { ...node, items: nextItems, activeItemId: nextActive };
  }

  const nextFirst = removeItemFromTree(node.first, itemId);
  const nextSecond = removeItemFromTree(node.second, itemId);
  if (!nextFirst && !nextSecond) return null;
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  return { ...node, first: nextFirst, second: nextSecond };
}

export function moveItemInTree(
  tree: DockNode,
  sourcePaneId: string,
  itemId: string,
  targetPaneId: string,
  zone: DropZone
): { tree: DockNode; focusedPaneId: string } {
  const sourcePane = findLeafById(tree, sourcePaneId);
  const item = sourcePane?.items.find((i) => i.id === itemId);
  if (!sourcePane || !item) {
    return { tree, focusedPaneId: targetPaneId };
  }

  // Dropping onto the same single-item pane does nothing
  if (sourcePaneId === targetPaneId && sourcePane.items.length === 1) {
    return { tree, focusedPaneId: targetPaneId };
  }

  // Dropping onto center of the same pane just activates it
  if (sourcePaneId === targetPaneId && zone === "center") {
    return {
      tree: setActiveItemInPane(tree, targetPaneId, itemId),
      focusedPaneId: targetPaneId,
    };
  }

  // Remove item from source first
  const withoutSource = removeItemFromTree(tree, itemId);
  if (!withoutSource) {
    const leaf = createLeaf(item);
    return { tree: leaf, focusedPaneId: leaf.id };
  }

  if (zone === "center") {
    const res = addItemToPane(withoutSource, targetPaneId, item);
    return { tree: res.tree, focusedPaneId: res.paneId };
  }

  const res = splitPaneWithItem(withoutSource, targetPaneId, item, zone, 0.5);
  return { tree: res.tree, focusedPaneId: res.newPaneId };
}

export function updateSplitRatio(
  node: DockNode,
  splitId: string,
  ratio: number
): DockNode {
  const clamped = Math.max(0.15, Math.min(0.85, ratio));
  if (node.type === "leaf") return node;
  if (node.id === splitId) {
    return { ...node, ratio: clamped };
  }
  return {
    ...node,
    first: updateSplitRatio(node.first, splitId, clamped),
    second: updateSplitRatio(node.second, splitId, clamped),
  };
}
