import { useCallback, useEffect, memo, useMemo, useState } from "react";
import { Menu, MenuItem } from "@tauri-apps/api/menu";
import { useNotesData, useNotesActions } from "../../context/NotesContext";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui";
import { ChevronDownIcon, FolderIcon, NoteIcon, PinIcon } from "../icons";
import { cleanTitle } from "../../lib/utils";
import type { NoteMetadata, NoteRef } from "../../types/note";

interface TreeNode {
  name: string;
  path: string; // relative path within folder (e.g. "sub/deep")
  type: "folder" | "note";
  children: TreeNode[];
  note?: NoteMetadata;
}

function buildTree(notes: NoteMetadata[], pinnedIds: Set<string>): TreeNode[] {
  const root: TreeNode[] = [];
  const folderMap = new Map<string, TreeNode>();

  for (const note of notes) {
    const parts = note.id.split("/");
    const fileName = parts.pop()!;

    // Ensure parent folders exist
    let currentChildren = root;
    let currentPath = "";

    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      let folderNode = folderMap.get(currentPath);
      if (!folderNode) {
        folderNode = {
          name: part,
          path: currentPath,
          type: "folder",
          children: [],
        };
        folderMap.set(currentPath, folderNode);
        currentChildren.push(folderNode);
      }
      currentChildren = folderNode.children;
    }

    // Add note leaf
    currentChildren.push({
      name: fileName,
      path: note.id,
      type: "note",
      children: [],
      note,
    });
  }

  // Sort recursively: folders first (alpha), then notes (pinned first, then by modified desc)
  function sortNodes(nodes: TreeNode[]) {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      if (a.type === "note" && b.type === "note") {
        const aPinned = a.note ? pinnedIds.has(a.note.id) : false;
        const bPinned = b.note ? pinnedIds.has(b.note.id) : false;
        if (aPinned !== bPinned) return aPinned ? -1 : 1;
        return (b.note?.modified ?? 0) - (a.note?.modified ?? 0);
      }
      return a.name.localeCompare(b.name);
    });
    for (const node of nodes) {
      if (node.children.length > 0) sortNodes(node.children);
    }
  }

  sortNodes(root);
  return root;
}

interface TreeNodeRowProps {
  node: TreeNode;
  folder: string;
  depth: number;
  isSelected: boolean;
  isPinned: boolean;
  isExpanded: boolean;
  onToggle: (path: string) => void;
  onSelect: (folder: string, id: string) => void;
  onContextMenu: (e: React.MouseEvent, folder: string, id: string) => void;
}

const TreeNodeRow = memo(function TreeNodeRow({
  node,
  folder,
  depth,
  isSelected,
  isPinned,
  isExpanded,
  onToggle,
  onSelect,
  onContextMenu,
}: TreeNodeRowProps) {
  const handleClick = useCallback(() => {
    if (node.type === "folder") {
      onToggle(node.path);
    } else if (node.note) {
      onSelect(folder, node.note.id);
    }
  }, [node, folder, onToggle, onSelect]);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (node.note) {
        onContextMenu(e, folder, node.note.id);
      }
    },
    [node, folder, onContextMenu]
  );

  const paddingLeft = 8 + depth * 16;

  if (node.type === "folder") {
    const noteCount = countNotes(node);
    return (
      <button
        onClick={handleClick}
        className="w-full flex items-center gap-1.5 py-1 text-xs text-text-muted hover:text-text hover:bg-bg-hover transition-colors rounded-md"
        style={{ paddingLeft }}
      >
        <ChevronDownIcon
          className={`w-3 h-3 stroke-[2] shrink-0 transition-transform ${isExpanded ? "" : "-rotate-90"}`}
        />
        <FolderIcon className="w-3.5 h-3.5 stroke-[1.5] shrink-0" />
        <span className="truncate">{node.name}</span>
        <span className="text-text-muted/50 ml-auto pr-2 text-2xs">{noteCount}</span>
      </button>
    );
  }

  return (
    <button
      onClick={handleClick}
      onContextMenu={handleContextMenu}
      className={`w-full flex items-center gap-1.5 py-1 pr-2 text-xs rounded-md transition-colors ${
        isSelected
          ? "bg-accent text-text-inverse"
          : "text-text hover:bg-bg-hover"
      }`}
      style={{ paddingLeft: paddingLeft + 16 }}
    >
      <NoteIcon className={`w-3.5 h-3.5 stroke-[1.5] shrink-0 ${isSelected ? "text-text-inverse/70" : "text-text-muted"}`} />
      <span className="truncate">{cleanTitle(node.note?.title)}</span>
      {isPinned && (
        <PinIcon className={`w-3 h-3 shrink-0 ml-auto ${isSelected ? "text-text-inverse/70" : "text-text-muted/50"}`} />
      )}
    </button>
  );
});

function countNotes(node: TreeNode): number {
  if (node.type === "note") return 1;
  return node.children.reduce((sum, child) => sum + countNotes(child), 0);
}

interface FolderTreeViewProps {
  folder: string;
  notes: NoteMetadata[];
  pinnedIds?: Set<string>;
}

export function FolderTreeView({ folder, notes, pinnedIds = new Set() }: FolderTreeViewProps) {
  const { selectedNoteRef } = useNotesData();
  const { selectNote, deleteNote, duplicateNote, pinNote, unpinNote } = useNotesActions();

  const storageKey = `tree_expanded:${folder}`;

  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => {
    // Restore from localStorage, or default to all expanded
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) return new Set(JSON.parse(stored));
    } catch {}
    const paths = new Set<string>();
    for (const note of notes) {
      const parts = note.id.split("/");
      let path = "";
      for (let i = 0; i < parts.length - 1; i++) {
        path = path ? `${path}/${parts[i]}` : parts[i];
        paths.add(path);
      }
    }
    return paths;
  });

  // Track all subfolder paths we've seen, so only truly new ones get auto-expanded.
  // Initialized from all current subfolder paths (not just expanded ones).
  const [knownPaths] = useState<Set<string>>(() => {
    const paths = new Set<string>();
    for (const note of notes) {
      const parts = note.id.split("/");
      let path = "";
      for (let i = 0; i < parts.length - 1; i++) {
        path = path ? `${path}/${parts[i]}` : parts[i];
        paths.add(path);
      }
    }
    return paths;
  });

  // Auto-expand newly discovered subfolders
  useEffect(() => {
    const newPaths: string[] = [];
    for (const note of notes) {
      const parts = note.id.split("/");
      let path = "";
      for (let i = 0; i < parts.length - 1; i++) {
        path = path ? `${path}/${parts[i]}` : parts[i];
        if (!knownPaths.has(path)) {
          knownPaths.add(path);
          newPaths.push(path);
        }
      }
    }
    if (newPaths.length > 0) {
      setExpandedPaths((prev) => {
        const next = new Set(prev);
        for (const p of newPaths) next.add(p);
        try { localStorage.setItem(storageKey, JSON.stringify([...next])); } catch {}
        return next;
      });
    }
  }, [notes, storageKey, knownPaths]);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [noteToDelete, setNoteToDelete] = useState<NoteRef | null>(null);

  const tree = useMemo(() => buildTree(notes, pinnedIds), [notes, pinnedIds]);

  const toggleExpand = useCallback((path: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      try { localStorage.setItem(storageKey, JSON.stringify([...next])); } catch {}
      return next;
    });
  }, [storageKey]);

  const handleDeleteConfirm = useCallback(async () => {
    if (noteToDelete) {
      try {
        await deleteNote(noteToDelete.folder, noteToDelete.id);
        setNoteToDelete(null);
        setDeleteDialogOpen(false);
      } catch (error) {
        console.error("Failed to delete note:", error);
      }
    }
  }, [noteToDelete, deleteNote]);

  const handleContextMenu = useCallback(
    async (e: React.MouseEvent, noteFolder: string, noteId: string) => {
      e.preventDefault();
      const isPinned = pinnedIds.has(noteId);

      const menu = await Menu.new({
        items: [
          await MenuItem.new({
            text: isPinned ? "Unpin" : "Pin",
            action: async () => {
              try {
                await (isPinned ? unpinNote(noteFolder, noteId) : pinNote(noteFolder, noteId));
              } catch (error) {
                console.error("Failed to pin/unpin note:", error);
              }
            },
          }),
          await MenuItem.new({
            text: "Duplicate",
            action: () => duplicateNote(noteFolder, noteId),
          }),
          await MenuItem.new({
            text: "Delete",
            action: () => {
              setNoteToDelete({ folder: noteFolder, id: noteId });
              setDeleteDialogOpen(true);
            },
          }),
        ],
      });

      await menu.popup();
    },
    [pinnedIds, pinNote, unpinNote, duplicateNote]
  );

  function renderNodes(nodes: TreeNode[], depth: number) {
    const result: React.ReactNode[] = [];

    for (const node of nodes) {
      const isExpanded = node.type === "folder" && expandedPaths.has(node.path);
      const isSelected =
        node.note != null &&
        selectedNoteRef?.folder === folder &&
        selectedNoteRef?.id === node.note.id;
      const isPinned = node.note ? pinnedIds.has(node.note.id) : false;

      result.push(
        <TreeNodeRow
          key={`${node.type}::${node.path}`}
          node={node}
          folder={folder}
          depth={depth}
          isSelected={isSelected}
          isPinned={isPinned}
          isExpanded={isExpanded}
          onToggle={toggleExpand}
          onSelect={selectNote}
          onContextMenu={handleContextMenu}
        />
      );

      if (node.type === "folder" && isExpanded) {
        result.push(...renderNodes(node.children, depth + 1));
      }
    }

    return result;
  }

  if (notes.length === 0) return null;

  return (
    <>
      <div className="flex flex-col gap-px p-1.5">
        {renderNodes(tree, 0)}
      </div>

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete note?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the note and all its content. This
              action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteConfirm}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
