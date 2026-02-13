import { useCallback, memo, useEffect, useRef, useState } from "react";
import { Menu, MenuItem } from "@tauri-apps/api/menu";
import { useNotesData, useNotesActions } from "../../context/NotesContext";
import {
  ListItem,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui";
import { cleanTitle } from "../../lib/utils";
import type { NoteMetadata, NoteRef } from "../../types/note";

function formatDate(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  const now = new Date();

  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  );
  const startOfYesterday = new Date(startOfToday.getTime() - 86400000);

  if (date >= startOfToday) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }

  if (date >= startOfYesterday) {
    return "Yesterday";
  }

  const daysAgo =
    Math.floor((startOfToday.getTime() - date.getTime()) / 86400000) + 1;

  if (daysAgo <= 6) {
    return `${daysAgo} days ago`;
  }

  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString([], { month: "short", day: "numeric" });
  }

  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

interface NoteItemProps {
  folder: string;
  id: string;
  title: string;
  preview?: string;
  modified: number;
  isSelected: boolean;
  isPinned: boolean;
  showFolderLabel?: boolean;
  onSelect: (folder: string, id: string) => void;
  onContextMenu: (e: React.MouseEvent, folder: string, id: string) => void;
}

const NoteItem = memo(function NoteItem({
  folder,
  id,
  title,
  preview,
  modified,
  isSelected,
  isPinned,
  showFolderLabel,
  onSelect,
  onContextMenu,
}: NoteItemProps) {
  const handleClick = useCallback(() => onSelect(folder, id), [onSelect, folder, id]);
  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => onContextMenu(e, folder, id),
    [onContextMenu, folder, id]
  );

  const subfolder = id.includes('/') ? id.substring(0, id.lastIndexOf('/')) : null;
  const folderLabel = showFolderLabel ? folder.split('/').pop() : null;
  const prefix = [folderLabel, subfolder].filter(Boolean).join('/');
  const displayPreview = prefix
    ? preview ? `${prefix}/ · ${preview}` : `${prefix}/`
    : preview;

  return (
    <ListItem
      title={cleanTitle(title)}
      subtitle={displayPreview}
      meta={formatDate(modified)}
      isSelected={isSelected}
      isPinned={isPinned}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
    />
  );
});

interface NoteListProps {
  notes: NoteMetadata[];
  pinnedIds?: Set<string>;
  showFolderLabel?: boolean;
}

export function NoteList({ notes, pinnedIds = new Set(), showFolderLabel }: NoteListProps) {
  const { selectedNoteRef } = useNotesData();
  const { selectNote, deleteNote, duplicateNote, pinNote, unpinNote } = useNotesActions();

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [noteToDelete, setNoteToDelete] = useState<NoteRef | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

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
    async (e: React.MouseEvent, folder: string, noteId: string) => {
      e.preventDefault();
      const isPinned = pinnedIds.has(noteId);

      const menu = await Menu.new({
        items: [
          await MenuItem.new({
            text: isPinned ? "Unpin" : "Pin",
            action: async () => {
              try {
                await (isPinned ? unpinNote(folder, noteId) : pinNote(folder, noteId));
              } catch (error) {
                console.error("Failed to pin/unpin note:", error);
              }
            },
          }),
          await MenuItem.new({
            text: "Duplicate",
            action: () => duplicateNote(folder, noteId),
          }),
          await MenuItem.new({
            text: "Delete",
            action: () => {
              setNoteToDelete({ folder, id: noteId });
              setDeleteDialogOpen(true);
            },
          }),
        ],
      });

      await menu.popup();
    },
    [pinnedIds, pinNote, unpinNote, duplicateNote]
  );

  // Listen for focus request from editor
  useEffect(() => {
    const handleFocusNoteList = () => {
      containerRef.current?.focus();
    };

    window.addEventListener("focus-note-list", handleFocusNoteList);
    return () =>
      window.removeEventListener("focus-note-list", handleFocusNoteList);
  }, []);

  if (notes.length === 0) {
    return null;
  }

  return (
    <>
      <div
        ref={containerRef}
        tabIndex={0}
        className="flex flex-col gap-1 p-1.5 outline-none"
      >
        {notes.map((item) => (
          <NoteItem
            key={`${item.folder}::${item.id}`}
            folder={item.folder}
            id={item.id}
            title={item.title}
            preview={item.preview}
            modified={item.modified}
            isSelected={
              selectedNoteRef?.folder === item.folder &&
              selectedNoteRef?.id === item.id
            }
            isPinned={pinnedIds.has(item.id)}
            showFolderLabel={showFolderLabel}
            onSelect={selectNote}
            onContextMenu={handleContextMenu}
          />
        ))}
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
