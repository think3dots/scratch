import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { useNotesData, useNotesActions } from "../../context/NotesContext";
import { FolderSection } from "../notes/FolderSection";
import { FolderTreeView } from "../notes/FolderTreeView";
import { NoteList } from "../notes/NoteList";
import { Footer } from "./Footer";
import { IconButton, Input } from "../ui";
import {
  PlusIcon,
  XIcon,
  SearchIcon,
  SearchOffIcon,
  ListTreeIcon,
  ListIcon2,
  BrainIcon,
} from "../icons";
import { useReflectData, useReflectActions } from "../../reflect/context/ReflectContext";
import { ReflectPanel } from "../../reflect/components/ReflectPanel";
import type { Entity, Relationship } from "../../reflect/types";

const KnowledgeGraph = lazy(() =>
  import("../../reflect/components/KnowledgeGraph").then((m) => ({ default: m.KnowledgeGraph })),
);

function KnowledgeGraphModal({
  entities,
  relationships,
  onClose,
}: {
  entities: Entity[];
  relationships: Relationship[];
  onClose: () => void;
}) {
  return (
    <Suspense fallback={<div className="fixed inset-0 z-50 bg-bg flex items-center justify-center text-text-muted text-sm">Loading graph...</div>}>
      <KnowledgeGraph entities={entities} relationships={relationships} onClose={onClose} />
    </Suspense>
  );
}
import { mod, shift, isMac } from "../../lib/platform";

type ViewMode = "flat" | "tree";

function getStoredViewMode(): ViewMode {
  try {
    const v = localStorage.getItem("sidebar_view_mode");
    if (v === "tree") return "tree";
  } catch {}
  return "flat";
}

interface SidebarProps {
  onOpenSettings?: () => void;
}

export function Sidebar({ onOpenSettings }: SidebarProps) {
  const { folders, notesByFolder, allNotes, searchQuery, searchResults } = useNotesData();
  const { createNote, search, clearSearch } = useNotesActions();
  const [searchOpen, setSearchOpen] = useState(false);
  const [inputValue, setInputValue] = useState(searchQuery);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => {
    try {
      const stored = localStorage.getItem("sidebar_collapsed_folders");
      if (stored) return new Set(JSON.parse(stored));
    } catch {}
    return new Set();
  });
  const [viewMode, setViewMode] = useState<ViewMode>(getStoredViewMode);
  const [showReflectPanel, setShowReflectPanel] = useState(() => {
    try { return localStorage.getItem("sidebar_reflect_panel") === "true"; } catch { return false; }
  });
  const debounceRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const reflectData = useReflectData();
  const reflectActions = useReflectActions();

  const totalNotes = allNotes.length;
  const isSearching = searchQuery.trim().length > 0;

  // Sync input with search query
  useEffect(() => {
    setInputValue(searchQuery);
  }, [searchQuery]);

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const value = e.target.value;
      setInputValue(value);

      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }

      debounceRef.current = window.setTimeout(() => {
        search(value);
      }, 220);
    },
    [search]
  );

  const toggleSearch = useCallback(() => {
    setSearchOpen((prev) => !prev);
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setInputValue("");
    clearSearch();
  }, [clearSearch]);

  // Auto-focus search input when opened
  useEffect(() => {
    if (searchOpen) {
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }
  }, [searchOpen]);

  // Global shortcut hook: open and focus sidebar search
  useEffect(() => {
    const handleOpenSidebarSearch = () => {
      setSearchOpen(true);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    };

    window.addEventListener("open-sidebar-search", handleOpenSidebarSearch);
    return () =>
      window.removeEventListener("open-sidebar-search", handleOpenSidebarSearch);
  }, []);

  const handleSearchKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (inputValue) {
          setInputValue("");
          clearSearch();
        } else {
          closeSearch();
        }
      }
    },
    [inputValue, clearSearch, closeSearch]
  );

  const handleClearSearch = useCallback(() => {
    setInputValue("");
    clearSearch();
  }, [clearSearch]);

  const toggleViewMode = useCallback(() => {
    setViewMode((prev) => {
      const next = prev === "flat" ? "tree" : "flat";
      try { localStorage.setItem("sidebar_view_mode", next); } catch {}
      return next;
    });
  }, []);

  const [showGraph, setShowGraph] = useState(false);

  const toggleReflectPanel = useCallback(() => {
    setShowReflectPanel((prev) => {
      const next = !prev;
      try { localStorage.setItem("sidebar_reflect_panel", String(next)); } catch {}
      return next;
    });
  }, []);

  const toggleFolderCollapse = useCallback((folder: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folder)) {
        next.delete(folder);
      } else {
        next.add(folder);
      }
      try { localStorage.setItem("sidebar_collapsed_folders", JSON.stringify([...next])); } catch {}
      return next;
    });
  }, []);

  // Search results as NoteMetadata-shaped items for NoteList
  const searchDisplayItems = useMemo(() => {
    if (!isSearching) return [];
    return searchResults.map((r) => ({
      folder: r.folder,
      id: r.id,
      title: r.title,
      preview: r.preview,
      modified: r.modified,
    }));
  }, [isSearching, searchResults]);

  const showMultipleFolders = folders.length > 1;

  return (
    <div className="w-64 h-full bg-bg-secondary border-r border-border flex flex-col select-none">
      {/* Drag region */}
      <div className="h-11 shrink-0" data-tauri-drag-region></div>
      <div className="flex items-center justify-between pl-4 pr-3 pb-2 border-b border-border shrink-0">
        <div className="flex items-center gap-1">
          <div className="font-medium text-base">Notes</div>
          <div className="text-text-muted font-medium text-2xs min-w-4.75 h-4.75 flex items-center justify-center px-1 bg-bg-muted rounded-sm mt-0.5 pt-px">
            {totalNotes}
          </div>
        </div>
        <div className="flex items-center gap-px">
          <IconButton
            onClick={toggleSearch}
            title={`Search Notes (${mod}${isMac ? "" : "+"}${shift}${isMac ? "" : "+"}F)`}
          >
            {searchOpen ? (
              <SearchOffIcon className="w-4.25 h-4.25 stroke-[1.5]" />
            ) : (
              <SearchIcon className="w-4.25 h-4.25 stroke-[1.5]" />
            )}
          </IconButton>
          <IconButton
            onClick={toggleViewMode}
            title={viewMode === "flat" ? "Tree View" : "List View"}
          >
            {viewMode === "flat" ? (
              <ListTreeIcon className="w-4.25 h-4.25 stroke-[1.5]" />
            ) : (
              <ListIcon2 className="w-4.25 h-4.25 stroke-[1.5]" />
            )}
          </IconButton>
          {reflectData.enabled && (
            <IconButton
              onClick={toggleReflectPanel}
              title={showReflectPanel ? "Show Notes" : "Show Reflect"}
            >
              <BrainIcon className={`w-4.25 h-4.25 stroke-[1.5] ${showReflectPanel ? "text-accent" : ""}`} />
            </IconButton>
          )}
          <IconButton
            variant="ghost"
            onClick={() => createNote()}
            title={`New Note (${mod}${isMac ? "" : "+"}N)`}
          >
            <PlusIcon className="w-5.25 h-5.25 stroke-[1.4]" />
          </IconButton>
        </div>
      </div>
      {/* Scrollable area with search and notes */}
      <div className="flex-1 overflow-y-auto">
        {/* Reflect Panel */}
        {reflectData.enabled && showReflectPanel ? (
          <ReflectPanel
            reflections={reflectData.reflections}
            entities={reflectData.entities}
            generating={reflectData.generating}
            onDismiss={reflectActions.dismissReflection}
            onFeedback={reflectActions.feedbackReflection}
            onOpenGraph={() => setShowGraph(true)}
          />
        ) : (
        <>
        {/* Search - sticky at top */}
        {searchOpen && (
          <div className="sticky top-0 z-10 px-2 pt-2 bg-bg-secondary">
            <div className="relative">
              <Input
                ref={searchInputRef}
                type="text"
                value={inputValue}
                onChange={handleSearchChange}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search notes..."
                className="h-9 pr-8 text-sm"
              />
              {inputValue && (
                <button
                  onClick={handleClearSearch}
                  tabIndex={-1}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text"
                >
                  <XIcon className="w-4.5 h-4.5 stroke-[1.5]" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Note list content */}
        {isSearching ? (
          // Search results: flat list across all folders
          searchDisplayItems.length > 0 ? (
            <NoteList
              notes={searchDisplayItems}
              showFolderLabel={showMultipleFolders}
            />
          ) : (
            <div className="p-4 text-center text-sm text-text-muted select-none">
              No results found
            </div>
          )
        ) : totalNotes === 0 ? (
          <div className="p-4 text-center text-sm text-text-muted select-none">
            No notes yet
          </div>
        ) : showMultipleFolders ? (
          // Multiple folders: show FolderSection per folder
          folders.map((folder) => (
            <FolderSection
              key={folder}
              folder={folder}
              notes={notesByFolder[folder] || []}
              isCollapsed={collapsedFolders.has(folder)}
              viewMode={viewMode}
              onToggleCollapse={() => toggleFolderCollapse(folder)}
            />
          ))
        ) : (
          // Single folder
          folders.map((folder) => {
            const notes = notesByFolder[folder] || [];
            return viewMode === "tree" ? (
              <FolderTreeView key={folder} folder={folder} notes={notes} />
            ) : (
              <NoteList key={folder} notes={notes} />
            );
          })
        )}
        </>
        )}
      </div>

      {/* Knowledge Graph (lazy-loaded) */}
      {showGraph && (
        <KnowledgeGraphModal
          entities={reflectData.entities}
          relationships={reflectData.relationships}
          onClose={() => setShowGraph(false)}
        />
      )}

      {/* Footer with git status, commit, and settings */}
      <Footer onOpenSettings={onOpenSettings} />
    </div>
  );
}
