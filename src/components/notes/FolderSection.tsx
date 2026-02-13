import { useState, useEffect, useMemo } from "react";
import { NoteList } from "./NoteList";
import { FolderTreeView } from "./FolderTreeView";
import { ChevronDownIcon } from "../icons";
import * as notesService from "../../services/notes";
import type { NoteMetadata, Settings } from "../../types/note";

interface FolderSectionProps {
  folder: string;
  notes: NoteMetadata[];
  isCollapsed: boolean;
  viewMode: "flat" | "tree";
  onToggleCollapse: () => void;
}

export function FolderSection({ folder, notes, isCollapsed, viewMode, onToggleCollapse }: FolderSectionProps) {
  const [settings, setSettings] = useState<Settings | null>(null);

  const folderName = folder.split('/').pop() || folder;

  // Load settings for pinned note tracking
  useEffect(() => {
    notesService.getSettings(folder).then(setSettings).catch(() => {});
  }, [folder, notes]);

  const pinnedIds = useMemo(
    () => new Set(settings?.pinnedNoteIds || []),
    [settings]
  );

  // Sort notes: pinned first, then by modified desc (used by flat view)
  const sortedNotes = useMemo(() => {
    const pinned = notes.filter(n => pinnedIds.has(n.id));
    const unpinned = notes.filter(n => !pinnedIds.has(n.id));
    return [...pinned, ...unpinned];
  }, [notes, pinnedIds]);

  return (
    <div>
      <button
        onClick={onToggleCollapse}
        className="w-full flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-text-muted hover:text-text transition-colors"
      >
        <ChevronDownIcon
          className={`w-3.5 h-3.5 stroke-[2] transition-transform ${isCollapsed ? "-rotate-90" : ""}`}
        />
        <span className="truncate">{folderName}</span>
        <span className="text-text-muted/60 ml-auto">{notes.length}</span>
      </button>
      {!isCollapsed && (
        viewMode === "tree" ? (
          <FolderTreeView folder={folder} notes={notes} pinnedIds={pinnedIds} />
        ) : (
          <NoteList notes={sortedNotes} pinnedIds={pinnedIds} />
        )
      )}
    </div>
  );
}
