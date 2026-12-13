import { AppShell } from "@astryxdesign/core/AppShell";
import { Button } from "@astryxdesign/core/Button";
import { CommandPalette } from "@astryxdesign/core/CommandPalette";
import { Divider } from "@astryxdesign/core/Divider";
import { DropdownMenu, DropdownMenuItem } from "@astryxdesign/core/DropdownMenu";
import { useHotkeys } from "@astryxdesign/core/hooks";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Kbd } from "@astryxdesign/core/Kbd";
import { SideNav } from "@astryxdesign/core/SideNav";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { TopNav } from "@astryxdesign/core/TopNav";
import { TreeList, type TreeListItemData } from "@astryxdesign/core/TreeList";
import { createStaticSource } from "@astryxdesign/core/Typeahead";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import {
  ArrowPathIcon,
  DocumentTextIcon as DocumentIcon,
  DocumentPlusIcon,
  FolderIcon,
  PlayIcon,
  MagnifyingGlassIcon as SearchIcon,
} from "@heroicons/react/24/outline";
import * as stylex from "@stylexjs/stylex";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import type { IdeFile } from "./workspace-files";

type MenuEntry = {
  id: string;
  label: string;
  shortcut?: string;
};

const MENU_WIDTH = 268;

const styles = stylex.create({
  shellRoot: {
    height: "100%",
    minHeight: 0,
    width: "100%",
  },
  searchField: {
    width: 240,
  },
  explorerWrap: {
    display: "flex",
    flexDirection: "column",
    gap: spacingVars["--spacing-2"],
    padding: spacingVars["--spacing-3"],
    minWidth: 0,
    height: "100%",
  },
  explorerHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacingVars["--spacing-2"],
  },
  explorerActions: {
    display: "flex",
    alignItems: "center",
    gap: spacingVars["--spacing-1"],
  },
  explorerTree: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
  },
  dirtyMark: {
    color: colorVars["--color-text-accent"],
    fontWeight: 700,
  },
});

interface TreeFolderAcc {
  folders: Map<string, TreeFolderAcc>;
  files: IdeFile[];
}

function buildWorkspaceTree(
  files: IdeFile[],
  activeFilePath: string | null,
  filterQuery: string,
  onSelectFile: (path: string) => void,
): TreeListItemData[] {
  const q = filterQuery.trim().toLowerCase();
  const visibleFiles = q
    ? files.filter((f) => f.path.toLowerCase().includes(q) || f.name.toLowerCase().includes(q))
    : files;

  const root: TreeFolderAcc = { folders: new Map(), files: [] };

  for (const file of visibleFiles) {
    const parts = file.path.split("/");
    let curr = root;
    for (const segment of parts.slice(0, -1)) {
      let next = curr.folders.get(segment);
      if (!next) {
        next = { folders: new Map(), files: [] };
        curr.folders.set(segment, next);
      }
      curr = next;
    }
    curr.files.push(file);
  }

  const toItems = (acc: TreeFolderAcc, prefix: string): TreeListItemData[] => {
    const folderNodes: TreeListItemData[] = Array.from(acc.folders.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([folderName, childAcc]) => {
        const folderId = prefix ? `${prefix}/${folderName}` : folderName;
        return {
          id: `folder:${folderId}`,
          label: <Text maxLines={1}>{folderName}</Text>,
          startContent: <Icon icon={FolderIcon} size="xsm" />,
          isExpanded: true,
          children: toItems(childAcc, folderId),
        };
      });

    const fileNodes: TreeListItemData[] = [...acc.files]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((file) => {
        const isDirty = file.content !== file.savedContent;
        return {
          id: file.path,
          label: <Text maxLines={1}>{file.name}</Text>,
          startContent: <Icon icon={DocumentIcon} size="xsm" />,
          endContent: isDirty ? <span {...stylex.props(styles.dirtyMark)}>•</span> : undefined,
          isSelected: file.path === activeFilePath,
          onClick: () => onSelectFile(file.path),
        };
      });

    return [...folderNodes, ...fileNodes];
  };

  return toItems(root, "");
}

export interface IdeShellNavProps {
  files: IdeFile[];
  activeFilePath: string | null;
  showExplorer: boolean;
  onSelectFile: (path: string) => void;
  onAction: (actionId: string) => void;
  children: ReactNode;
}

export function IdeShellNav({
  files,
  activeFilePath,
  showExplorer,
  onSelectFile,
  onAction,
  children,
}: IdeShellNavProps) {
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [treeFilter, setTreeFilter] = useState("");

  useHotkeys([
    { keys: "mod+shift+p", onPress: () => setIsPaletteOpen(true), allowInInputs: true },
    { keys: "mod+p", onPress: () => setIsPaletteOpen(true), allowInInputs: true },
    { keys: "F1", onPress: () => setIsPaletteOpen(true), allowInInputs: true },
  ]);

  const menus: { label: string; groups: MenuEntry[][] }[] = useMemo(
    () => [
      {
        label: "File",
        groups: [
          [
            { id: "new-file", label: "New File", shortcut: "⌥N" },
            { id: "quick-open", label: "Quick Open File…", shortcut: "⌘P" },
          ],
          [
            { id: "save", label: "Save", shortcut: "⌘S" },
            { id: "save-all", label: "Save All", shortcut: "⇧⌘S" },
            { id: "download-file", label: "Download Active File" },
          ],
          [
            { id: "close-editor", label: "Close Editor", shortcut: "⌥W" },
            { id: "delete-file", label: "Delete Active File" },
            { id: "refresh-workspace", label: "Reload Files from Disk" },
          ],
        ],
      },
      {
        label: "Edit",
        groups: [
          [
            { id: "undo", label: "Undo", shortcut: "⌘Z" },
            { id: "redo", label: "Redo", shortcut: "⇧⌘Z" },
          ],
          [
            { id: "find", label: "Find in File", shortcut: "⌘F" },
            { id: "format", label: "Format Document", shortcut: "⇧⌥F" },
          ],
          [
            { id: "go-to-definition", label: "Go to Definition", shortcut: "F12" },
            { id: "find-references", label: "Find References" },
          ],
        ],
      },
      {
        label: "View",
        groups: [
          [{ id: "command-palette", label: "Command Palette", shortcut: "⇧⌘P" }],
          [
            { id: "toggle-explorer", label: "Toggle Explorer", shortcut: "⌥E" },
            { id: "toggle-inspector", label: "Toggle Inspector", shortcut: "⌥I" },
            { id: "toggle-terminal", label: "Toggle Terminal", shortcut: "⌃`" },
          ],
          [{ id: "toggle-zen", label: "Zen Mode", shortcut: "⌥Z" }],
        ],
      },
      {
        label: "Window",
        groups: [
          [
            { id: "next-tab", label: "Next Tab" },
            { id: "prev-tab", label: "Previous Tab" },
            { id: "close-others", label: "Close Other Tabs" },
          ],
        ],
      },
      {
        label: "Help",
        groups: [
          [
            { id: "terminal-help", label: "Terminal Commands" },
            { id: "run-active", label: "Run Active File", shortcut: "⌘↵" },
            { id: "build-ui", label: "Build Plugin UI" },
            { id: "deploy-plugin", label: "Build & Use as Private Plugin" },
            { id: "about-ide", label: "About Harsha IDE" },
          ],
        ],
      },
    ],
    [],
  );

  const fileTree = useMemo(
    () => buildWorkspaceTree(files, activeFilePath, treeFilter, onSelectFile),
    [files, activeFilePath, treeFilter, onSelectFile],
  );

  const searchSource = useMemo(() => {
    const commandEntries = [
      { id: "cmd:new-file", label: "File: New File" },
      { id: "cmd:save", label: "File: Save Active File" },
      { id: "cmd:save-all", label: "File: Save All Files" },
      { id: "cmd:download-file", label: "File: Download Active File" },
      { id: "cmd:format", label: "Editor: Format Document" },
      { id: "cmd:find", label: "Editor: Find in Active File" },
      { id: "cmd:run-active", label: "Run: Execute Active File" },
      { id: "cmd:toggle-explorer", label: "View: Toggle Explorer Sidebar" },
      { id: "cmd:toggle-inspector", label: "View: Toggle Properties Inspector" },
      { id: "cmd:toggle-terminal", label: "View: Toggle Bottom Terminal" },
      { id: "cmd:toggle-zen", label: "View: Toggle Zen Mode" },
      { id: "cmd:reset-workspace", label: "Workspace: Reset Demo Files" },
    ];
    const fileEntries = files.map((file) => ({
      id: `file:${file.path}`,
      label: file.path,
    }));
    return createStaticSource([...fileEntries, ...commandEntries]);
  }, [files]);

  const handlePaletteSelect = (value: string) => {
    setIsPaletteOpen(false);
    if (value.startsWith("file:")) {
      onSelectFile(value.slice("file:".length));
      return;
    }
    if (value.startsWith("cmd:")) {
      onAction(value.slice("cmd:".length));
    }
  };

  const handleMenuAction = (id: string) => {
    if (id === "command-palette" || id === "quick-open") {
      setIsPaletteOpen(true);
      return;
    }
    onAction(id);
  };

  return (
    <>
      <AppShell
        contentPadding={0}
        variant="elevated"
        xstyle={styles.shellRoot}
        topNav={
          <TopNav
            label="IDE shell menu bar"
            startContent={
              <>
                {menus.map((menu) => (
                  <DropdownMenu
                    key={menu.label}
                    button={{ label: menu.label, variant: "ghost", size: "sm" }}
                    hasChevron={false}
                    menuWidth={MENU_WIDTH}
                  >
                    {menu.groups.map((group, gi) => (
                      <Fragment key={group[0]?.id ?? gi}>
                        {gi > 0 && <Divider />}
                        {group.map((entry) => (
                          <DropdownMenuItem
                            key={entry.id}
                            label={entry.label}
                            onClick={() => handleMenuAction(entry.id)}
                            endContent={entry.shortcut ? <Kbd keys={entry.shortcut} /> : undefined}
                          />
                        ))}
                      </Fragment>
                    ))}
                  </DropdownMenu>
                ))}
              </>
            }
            endContent={
              <>
                <StackItem
                  size="fill"
                  xstyle={styles.searchField}
                  onClick={() => setIsPaletteOpen(true)}
                >
                  <TextInput
                    label="Search files and commands"
                    isLabelHidden
                    size="sm"
                    width="100%"
                    startIcon={SearchIcon}
                    placeholder="Search files and commands…"
                    value=""
                    isReadOnly
                    onChange={() => {}}
                  />
                </StackItem>
                <IconButton
                  label="Run active file"
                  tooltip="Run (Ctrl/Cmd+Enter)"
                  variant="ghost"
                  icon={<Icon icon={PlayIcon} size="sm" />}
                  onClick={() => onAction("run-active")}
                />
                <StackItem>
                  <Button
                    label="Save All"
                    variant="secondary"
                    size="sm"
                    onClick={() => onAction("save-all")}
                  />
                </StackItem>
              </>
            }
          />
        }
        sideNav={
          showExplorer ? (
            <SideNav
              resizable={{
                defaultWidth: 248,
                minWidth: 180,
                maxWidth: 420,
                autoSaveId: "harsha-ide-sidenav",
              }}
            >
              <div {...stylex.props(styles.explorerWrap)}>
                <div {...stylex.props(styles.explorerHeader)}>
                  <Text type="label" maxLines={1}>
                    Explorer
                  </Text>
                  <div {...stylex.props(styles.explorerActions)}>
                    <IconButton
                      label="New file"
                      tooltip="New File"
                      variant="ghost"
                      size="sm"
                      icon={<Icon icon={DocumentPlusIcon} size="xsm" />}
                      onClick={() => onAction("new-file")}
                    />
                    <IconButton
                      label="Reset workspace"
                      tooltip="Reset Demo Files"
                      variant="ghost"
                      size="sm"
                      icon={<Icon icon={ArrowPathIcon} size="xsm" />}
                      onClick={() => onAction("reset-workspace")}
                    />
                  </div>
                </div>
                <TextInput
                  label="Filter files"
                  isLabelHidden
                  size="sm"
                  width="100%"
                  startIcon={SearchIcon}
                  hasClear
                  placeholder="Filter files…"
                  value={treeFilter}
                  onChange={setTreeFilter}
                />
                <div {...stylex.props(styles.explorerTree)}>
                  {fileTree.length > 0 ? (
                    <TreeList items={fileTree} density="compact" />
                  ) : (
                    <Text type="supporting" color="secondary">
                      No matching files
                    </Text>
                  )}
                </div>
              </div>
            </SideNav>
          ) : undefined
        }
      >
        {children}
      </AppShell>

      <CommandPalette
        isOpen={isPaletteOpen}
        onOpenChange={setIsPaletteOpen}
        searchSource={searchSource}
        label="Search files and commands"
        onValueChange={handlePaletteSelect}
      />
    </>
  );
}
