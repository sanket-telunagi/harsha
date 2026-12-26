/**
 * Versioned workbench layout state & pure recursive split-group tree helpers.
 *
 * Powers Cursor-IDE-style configurable Explorer position (left/right),
 * Agent-panel-style Monitor dock (left/right/bottom/hidden), and auto-splitting
 * editor groups via drag-and-drop without remounting existing buffers.
 */

export type SidebarSide = "left" | "right";
export type MonitorDock = "right" | "left" | "bottom" | "hidden";
export type LayoutPreset = "authoring" | "monitor" | "focus" | "custom";
export type SplitDirection = "horizontal" | "vertical";
export type DropZone = "center" | "left" | "right" | "top" | "bottom";

export interface EditorLeafNode {
  type: "leaf";
  id: string;
  tabIds: string[];
  activeTabId: string | null;
}

export interface EditorSplitNode {
  type: "split";
  id: string;
  direction: SplitDirection;
  children: EditorGroupNode[];
}

export type EditorGroupNode = EditorLeafNode | EditorSplitNode;

export interface WorkbenchLayoutState {
  version: 2;
  sidebarSide: SidebarSide;
  sidebarOpen: boolean;
  monitorDock: MonitorDock;
  monitorMaximized: boolean;
  preset: LayoutPreset;
  editorTree: EditorGroupNode;
  focusedGroupId: string;
}

export const WORKBENCH_LAYOUT_KEY = "loadtest_workbench_layout_v2";

let seq = 1;
export function nextGroupId(prefix = "grp"): string {
  return `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
}

export function createDefaultLayout(): WorkbenchLayoutState {
  const rootId = "grp-main";
  return {
    version: 2,
    sidebarSide: "right",
    sidebarOpen: true,
    monitorDock: "right",
    monitorMaximized: false,
    preset: "authoring",
    editorTree: { type: "leaf", id: rootId, tabIds: [], activeTabId: null },
    focusedGroupId: rootId,
  };
}

export function loadWorkbenchLayout(): WorkbenchLayoutState {
  try {
    const raw = localStorage.getItem(WORKBENCH_LAYOUT_KEY);
    if (!raw) return createDefaultLayout();
    const parsed = JSON.parse(raw) as Partial<WorkbenchLayoutState>;
    if (parsed.version !== 2) return createDefaultLayout();
    const sidebarSide: SidebarSide = parsed.sidebarSide === "left" ? "left" : "right";
    const monitorDock: MonitorDock =
      parsed.monitorDock === "left" ||
      parsed.monitorDock === "right" ||
      parsed.monitorDock === "bottom" ||
      parsed.monitorDock === "hidden"
        ? parsed.monitorDock
        : "right";
    const base = createDefaultLayout();
    return {
      ...base,
      sidebarSide,
      sidebarOpen: typeof parsed.sidebarOpen === "boolean" ? parsed.sidebarOpen : true,
      monitorDock,
      monitorMaximized: false,
      preset:
        parsed.preset === "authoring" ||
        parsed.preset === "monitor" ||
        parsed.preset === "focus" ||
        parsed.preset === "custom"
          ? parsed.preset
          : "authoring",
    };
  } catch {
    return createDefaultLayout();
  }
}

export function saveWorkbenchLayout(state: WorkbenchLayoutState): void {
  try {
    localStorage.setItem(
      WORKBENCH_LAYOUT_KEY,
      JSON.stringify({
        version: 2,
        sidebarSide: state.sidebarSide,
        sidebarOpen: state.sidebarOpen,
        monitorDock: state.monitorDock,
        preset: state.preset,
      }),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function applyLayoutPreset(
  current: WorkbenchLayoutState,
  preset: Exclude<LayoutPreset, "custom">,
): WorkbenchLayoutState {
  if (preset === "authoring") {
    return {
      ...current,
      preset,
      sidebarOpen: true,
      monitorDock: "right",
      monitorMaximized: false,
    };
  }
  if (preset === "monitor") {
    return {
      ...current,
      preset,
      sidebarOpen: false,
      monitorDock: "bottom",
      monitorMaximized: false,
    };
  }
  // focus: full-width editor
  return {
    ...current,
    preset,
    sidebarOpen: false,
    monitorDock: "hidden",
    monitorMaximized: false,
  };
}

export function collectLeaves(node: EditorGroupNode): EditorLeafNode[] {
  if (node.type === "leaf") return [node];
  return node.children.flatMap(collectLeaves);
}

export function findLeaf(node: EditorGroupNode, id: string): EditorLeafNode | null {
  if (node.type === "leaf") return node.id === id ? node : null;
  for (const child of node.children) {
    const found = findLeaf(child, id);
    if (found) return found;
  }
  return null;
}

export function mapLeaves(
  node: EditorGroupNode,
  fn: (leaf: EditorLeafNode) => EditorLeafNode,
): EditorGroupNode {
  if (node.type === "leaf") return fn(node);
  return { ...node, children: node.children.map((child) => mapLeaves(child, fn)) };
}

/** Collapse empty leaves (unless it is the only remaining leaf) and single-child splits. */
export function normalizeTree(node: EditorGroupNode, isRoot = true): EditorGroupNode {
  if (node.type === "leaf") return node;
  const children: EditorGroupNode[] = [];
  for (const child of node.children) {
    const normalized = normalizeTree(child, false);
    if (normalized.type === "leaf" && normalized.tabIds.length === 0) {
      continue;
    }
    if (normalized.type === "split" && normalized.direction === node.direction) {
      children.push(...normalized.children);
    } else {
      children.push(normalized);
    }
  }
  if (children.length === 0) {
    return isRoot ? { type: "leaf", id: "grp-main", tabIds: [], activeTabId: null } : node;
  }
  if (children.length === 1) {
    return children[0]!;
  }
  return { ...node, children };
}

export function openTabInGroup(
  tree: EditorGroupNode,
  groupId: string,
  tabId: string,
): { tree: EditorGroupNode; focusedGroupId: string } {
  const leaves = collectLeaves(tree);
  // If tab is already open in target group, just activate it there.
  const target = leaves.find((l) => l.id === groupId) ?? leaves[0];
  if (!target) return { tree, focusedGroupId: groupId };

  // Prefer focusing existing leaf if already open anywhere in the tree.
  const existing = leaves.find((l) => l.tabIds.includes(tabId));
  const dest = existing ?? target;

  const next = mapLeaves(tree, (leaf) => {
    if (leaf.id !== dest.id) return leaf;
    const tabIds = leaf.tabIds.includes(tabId) ? leaf.tabIds : [...leaf.tabIds, tabId];
    return { ...leaf, tabIds, activeTabId: tabId };
  });
  return { tree: next, focusedGroupId: dest.id };
}

export function closeTabInGroup(
  tree: EditorGroupNode,
  groupId: string,
  tabId: string,
): EditorGroupNode {
  const updated = mapLeaves(tree, (leaf) => {
    if (leaf.id !== groupId) return leaf;
    const idx = leaf.tabIds.indexOf(tabId);
    if (idx === -1) return leaf;
    const tabIds = leaf.tabIds.filter((id) => id !== tabId);
    const activeTabId =
      leaf.activeTabId === tabId
        ? (tabIds[Math.min(idx, tabIds.length - 1)] ?? null)
        : leaf.activeTabId;
    return { ...leaf, tabIds, activeTabId };
  });
  return normalizeTree(updated);
}

export function closeTabEverywhere(tree: EditorGroupNode, tabId: string): EditorGroupNode {
  const updated = mapLeaves(tree, (leaf) => {
    if (!leaf.tabIds.includes(tabId)) return leaf;
    const idx = leaf.tabIds.indexOf(tabId);
    const tabIds = leaf.tabIds.filter((id) => id !== tabId);
    const activeTabId =
      leaf.activeTabId === tabId
        ? (tabIds[Math.min(idx, tabIds.length - 1)] ?? null)
        : leaf.activeTabId;
    return { ...leaf, tabIds, activeTabId };
  });
  return normalizeTree(updated);
}

export function setActiveTabInGroup(
  tree: EditorGroupNode,
  groupId: string,
  tabId: string,
): EditorGroupNode {
  return mapLeaves(tree, (leaf) =>
    leaf.id === groupId && leaf.tabIds.includes(tabId) ? { ...leaf, activeTabId: tabId } : leaf,
  );
}

export function splitGroupWithTab(
  tree: EditorGroupNode,
  targetGroupId: string,
  direction: SplitDirection,
  tabId: string,
  placeBefore = false,
): { tree: EditorGroupNode; focusedGroupId: string } {
  const newId = nextGroupId("grp");
  const newLeaf: EditorLeafNode = { type: "leaf", id: newId, tabIds: [tabId], activeTabId: tabId };

  const replace = (node: EditorGroupNode): EditorGroupNode => {
    if (node.type === "leaf") {
      if (node.id !== targetGroupId) return node;
      const children = placeBefore ? [newLeaf, node] : [node, newLeaf];
      return {
        type: "split",
        id: nextGroupId("split"),
        direction,
        children,
      };
    }
    return { ...node, children: node.children.map(replace) };
  };

  return { tree: normalizeTree(replace(tree)), focusedGroupId: newId };
}

/**
 * Move or drop a tab (from another group or from the Explorer) onto a drop zone
 * of `targetGroupId`, auto-splitting when dropped on left/right/top/bottom edges.
 */
export function dropTabOnGroup(
  tree: EditorGroupNode,
  targetGroupId: string,
  tabId: string,
  zone: DropZone,
  sourceGroupId?: string | null,
): { tree: EditorGroupNode; focusedGroupId: string } {
  const target = findLeaf(tree, targetGroupId);
  if (!target) return { tree, focusedGroupId: targetGroupId };

  // Dropping onto the same single-tab group center is a no-op.
  if (sourceGroupId === targetGroupId && zone !== "center" && target.tabIds.length <= 1) {
    return { tree, focusedGroupId: targetGroupId };
  }

  // Remove tab from source group first when moving across groups or splitting.
  let nextTree = tree;
  if (sourceGroupId && (sourceGroupId !== targetGroupId || zone !== "center")) {
    nextTree = mapLeaves(nextTree, (leaf) => {
      if (leaf.id !== sourceGroupId) return leaf;
      const idx = leaf.tabIds.indexOf(tabId);
      if (idx === -1) return leaf;
      const tabIds = leaf.tabIds.filter((id) => id !== tabId);
      const activeTabId =
        leaf.activeTabId === tabId
          ? (tabIds[Math.min(idx, tabIds.length - 1)] ?? null)
          : leaf.activeTabId;
      return { ...leaf, tabIds, activeTabId };
    });
  }

  if (zone === "center") {
    nextTree = mapLeaves(nextTree, (leaf) => {
      if (leaf.id !== targetGroupId) return leaf;
      const tabIds = leaf.tabIds.includes(tabId) ? leaf.tabIds : [...leaf.tabIds, tabId];
      return { ...leaf, tabIds, activeTabId: tabId };
    });
    return { tree: normalizeTree(nextTree), focusedGroupId: targetGroupId };
  }

  const direction: SplitDirection = zone === "left" || zone === "right" ? "horizontal" : "vertical";
  const placeBefore = zone === "left" || zone === "top";
  return splitGroupWithTab(nextTree, targetGroupId, direction, tabId, placeBefore);
}

export function reorderTabInGroup(
  tree: EditorGroupNode,
  groupId: string,
  fromTabId: string,
  toTabId: string,
): EditorGroupNode {
  if (fromTabId === toTabId) return tree;
  return mapLeaves(tree, (leaf) => {
    if (leaf.id !== groupId) return leaf;
    const fromIdx = leaf.tabIds.indexOf(fromTabId);
    const toIdx = leaf.tabIds.indexOf(toTabId);
    if (fromIdx === -1 || toIdx === -1) return leaf;
    const next = leaf.tabIds.slice();
    const [moved] = next.splice(fromIdx, 1);
    if (moved !== undefined) next.splice(toIdx, 0, moved);
    return { ...leaf, tabIds: next };
  });
}

export function ensureValidFocus(tree: EditorGroupNode, focusedGroupId: string): string {
  const leaves = collectLeaves(tree);
  if (leaves.some((l) => l.id === focusedGroupId)) return focusedGroupId;
  return leaves[0]?.id ?? "grp-main";
}
