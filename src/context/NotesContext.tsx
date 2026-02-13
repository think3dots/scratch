import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { listen } from "@tauri-apps/api/event";
import type { Note, NoteMetadata, NoteRef } from "../types/note";
import * as notesService from "../services/notes";
import type { SearchResult } from "../services/notes";

// Separate contexts to prevent unnecessary re-renders
interface NotesDataContextValue {
  folders: string[];
  notesByFolder: Record<string, NoteMetadata[]>;
  allNotes: NoteMetadata[]; // derived flat list
  selectedNoteRef: NoteRef | null;
  currentNote: Note | null;
  isLoading: boolean;
  error: string | null;
  searchQuery: string;
  searchResults: SearchResult[];
  isSearching: boolean;
  hasExternalChanges: boolean;
  reloadVersion: number;
}

interface NotesActionsContextValue {
  selectNote: (folder: string, id: string) => Promise<void>;
  createNote: (folder?: string) => Promise<void>;
  saveNote: (content: string, folder?: string, noteId?: string) => Promise<void>;
  deleteNote: (folder: string, id: string) => Promise<void>;
  duplicateNote: (folder: string, id: string) => Promise<void>;
  refreshNotes: () => Promise<void>;
  reloadCurrentNote: () => Promise<void>;
  addFolder: (path: string) => Promise<void>;
  removeFolder: (path: string) => Promise<void>;
  search: (query: string) => Promise<void>;
  clearSearch: () => void;
  pinNote: (folder: string, id: string) => Promise<void>;
  unpinNote: (folder: string, id: string) => Promise<void>;
}

const NotesDataContext = createContext<NotesDataContextValue | null>(null);
const NotesActionsContext = createContext<NotesActionsContextValue | null>(null);

export function NotesProvider({ children }: { children: ReactNode }) {
  const [folders, setFolders] = useState<string[]>([]);
  const [notesByFolder, setNotesByFolder] = useState<Record<string, NoteMetadata[]>>({});
  const [selectedNoteRef, setSelectedNoteRef] = useState<NoteRef | null>(null);
  const [currentNote, setCurrentNote] = useState<Note | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasExternalChanges, setHasExternalChanges] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);

  const recentlySavedRef = useRef<Set<string>>(new Set());
  const refreshTimeoutRef = useRef<number | null>(null);
  const selectedNoteRefRef = useRef<NoteRef | null>(null);
  selectedNoteRefRef.current = selectedNoteRef;
  const notesByFolderRef = useRef<Record<string, NoteMetadata[]>>({});
  notesByFolderRef.current = notesByFolder;
  const foldersRef = useRef<string[]>([]);
  foldersRef.current = folders;
  const searchRequestIdRef = useRef(0);

  // Derive flat list of all notes
  const allNotes = useMemo(() => {
    const all: NoteMetadata[] = [];
    for (const folder of folders) {
      const notes = notesByFolder[folder] || [];
      all.push(...notes);
    }
    // Sort by modified desc
    all.sort((a, b) => b.modified - a.modified);
    return all;
  }, [folders, notesByFolder]);

  // Helper to make a unique key for recently-saved tracking
  const noteKey = (folder: string, id: string) => `${folder}::${id}`;

  const refreshNotes = useCallback(async () => {
    const currentFolders = foldersRef.current;
    if (currentFolders.length === 0) return;
    try {
      const results = await Promise.all(
        currentFolders.map((folder) => notesService.listNotes(folder))
      );
      const newNotesByFolder: Record<string, NoteMetadata[]> = {};
      currentFolders.forEach((folder, i) => {
        newNotesByFolder[folder] = results[i];
      });
      setNotesByFolder(newNotesByFolder);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load notes");
    }
  }, []);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimeoutRef.current) {
      clearTimeout(refreshTimeoutRef.current);
    }
    refreshTimeoutRef.current = window.setTimeout(() => {
      refreshTimeoutRef.current = null;
      refreshNotes();
    }, 300);
  }, [refreshNotes]);

  const selectNote = useCallback(async (folder: string, id: string) => {
    try {
      setSelectedNoteRef({ folder, id });
      setHasExternalChanges(false);
      const note = await notesService.readNote(folder, id);
      setCurrentNote(note);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load note");
    }
  }, []);

  const reloadCurrentNote = useCallback(async () => {
    const ref = selectedNoteRefRef.current;
    if (!ref) return;
    try {
      const note = await notesService.readNote(ref.folder, ref.id);
      setCurrentNote(note);
      setHasExternalChanges(false);
      setReloadVersion((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reload note");
    }
  }, []);

  const createNote = useCallback(async (folder?: string) => {
    // Default to folder of currently selected note, or first folder
    const targetFolder = folder || selectedNoteRefRef.current?.folder || foldersRef.current[0];
    if (!targetFolder) return;
    try {
      const note = await notesService.createNote(targetFolder);
      recentlySavedRef.current.add(noteKey(targetFolder, note.id));
      await refreshNotes();
      setCurrentNote(note);
      setSelectedNoteRef({ folder: targetFolder, id: note.id });
      setSearchQuery("");
      setSearchResults([]);
      setTimeout(() => {
        recentlySavedRef.current.delete(noteKey(targetFolder, note.id));
      }, 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create note");
    }
  }, [refreshNotes]);

  const saveNote = useCallback(
    async (content: string, folder?: string, noteId?: string) => {
      const savingFolder = folder || currentNote?.folder;
      const savingNoteId = noteId || currentNote?.id;
      if (!savingFolder || !savingNoteId) return;
      let updatedId: string | null = null;

      try {
        recentlySavedRef.current.add(noteKey(savingFolder, savingNoteId));

        const updated = await notesService.saveNote(savingFolder, savingNoteId, content);
        updatedId = updated.id;

        if (updated.id !== savingNoteId) {
          recentlySavedRef.current.add(noteKey(savingFolder, updated.id));

          // Transfer pin status to new ID
          const currentSettings = await notesService.getSettings(savingFolder);
          const pinnedIds = currentSettings.pinnedNoteIds || [];
          if (pinnedIds.includes(savingNoteId)) {
            await notesService.updateSettings(savingFolder, {
              ...currentSettings,
              pinnedNoteIds: pinnedIds.map((id) =>
                id === savingNoteId ? updated.id : id
              ),
            });
          }
        }

        setHasExternalChanges(false);

        setSelectedNoteRef((prev) => {
          if (prev?.folder === savingFolder && prev?.id === savingNoteId) {
            setCurrentNote(updated);
            return { folder: savingFolder, id: updated.id };
          }
          return prev;
        });

        scheduleRefresh();

        setTimeout(() => {
          recentlySavedRef.current.delete(noteKey(savingFolder, savingNoteId));
          if (updatedId) recentlySavedRef.current.delete(noteKey(savingFolder, updatedId));
        }, 1000);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save note");
        recentlySavedRef.current.delete(noteKey(savingFolder, savingNoteId));
        if (updatedId) recentlySavedRef.current.delete(noteKey(savingFolder, updatedId));
      }
    },
    [currentNote, scheduleRefresh]
  );

  const deleteNote = useCallback(
    async (folder: string, id: string) => {
      try {
        await notesService.deleteNote(folder, id);

        // Clean up pinned status
        const currentSettings = await notesService.getSettings(folder);
        const pinnedIds = currentSettings.pinnedNoteIds || [];
        if (pinnedIds.includes(id)) {
          await notesService.updateSettings(folder, {
            ...currentSettings,
            pinnedNoteIds: pinnedIds.filter((pinId) => pinId !== id),
          });
        }

        setSelectedNoteRef((prev) => {
          if (prev?.folder === folder && prev?.id === id) {
            setCurrentNote(null);
            return null;
          }
          return prev;
        });
        await refreshNotes();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to delete note");
      }
    },
    [refreshNotes]
  );

  const duplicateNote = useCallback(
    async (folder: string, id: string) => {
      try {
        const newNote = await notesService.duplicateNote(folder, id);
        recentlySavedRef.current.add(noteKey(folder, newNote.id));
        await refreshNotes();
        setCurrentNote(newNote);
        setSelectedNoteRef({ folder, id: newNote.id });
        setTimeout(() => {
          recentlySavedRef.current.delete(noteKey(folder, newNote.id));
        }, 1000);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to duplicate note");
      }
    },
    [refreshNotes]
  );

  const pinNote = useCallback(
    async (folder: string, id: string) => {
      try {
        const currentSettings = await notesService.getSettings(folder);
        const pinnedIds = currentSettings.pinnedNoteIds || [];
        if (!pinnedIds.includes(id)) {
          await notesService.updateSettings(folder, {
            ...currentSettings,
            pinnedNoteIds: [...pinnedIds, id],
          });
          await refreshNotes();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to pin note");
      }
    },
    [refreshNotes]
  );

  const unpinNote = useCallback(
    async (folder: string, id: string) => {
      try {
        const currentSettings = await notesService.getSettings(folder);
        const pinnedIds = currentSettings.pinnedNoteIds || [];
        await notesService.updateSettings(folder, {
          ...currentSettings,
          pinnedNoteIds: pinnedIds.filter((pinId) => pinId !== id),
        });
        await refreshNotes();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to unpin note");
      }
    },
    [refreshNotes]
  );

  const addFolder = useCallback(async (path: string) => {
    try {
      await notesService.addNotesFolder(path);
      const updatedFolders = await notesService.getNotesFolders();
      setFolders(updatedFolders);
      // Start file watcher for all folders
      await notesService.startFileWatcher();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add folder");
    }
  }, []);

  const removeFolder = useCallback(async (path: string) => {
    try {
      await notesService.removeNotesFolder(path);
      const updatedFolders = await notesService.getNotesFolders();
      setFolders(updatedFolders);
      setNotesByFolder((prev) => {
        const next = { ...prev };
        delete next[path];
        return next;
      });
      // Clear selection if it was in the removed folder
      setSelectedNoteRef((prev) => {
        if (prev?.folder === path) {
          setCurrentNote(null);
          return null;
        }
        return prev;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove folder");
    }
  }, []);

  const search = useCallback(async (query: string) => {
    const requestId = ++searchRequestIdRef.current;
    setSearchQuery(query);

    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    const queryLower = trimmedQuery.toLowerCase();
    // Instant local results
    const allCurrentNotes = Object.values(notesByFolderRef.current).flat();
    const instantResults: SearchResult[] = allCurrentNotes
      .filter(
        (note) =>
          note.title.toLowerCase().includes(queryLower) ||
          note.preview.toLowerCase().includes(queryLower),
      )
      .slice(0, 20)
      .map((note) => ({
        folder: note.folder,
        id: note.id,
        title: note.title,
        preview: note.preview,
        modified: note.modified,
        score: 0,
      }));

    setSearchResults(instantResults);
    setIsSearching(true);

    try {
      const results = await notesService.searchNotes(trimmedQuery);
      if (requestId !== searchRequestIdRef.current) return;
      if (results.length === 0) {
        setSearchResults(instantResults);
      } else {
        const merged = [...results];
        const seen = new Set(results.map((r) => `${r.folder}::${r.id}`));
        for (const r of instantResults) {
          if (!seen.has(`${r.folder}::${r.id}`)) {
            merged.push(r);
          }
        }
        setSearchResults(merged);
      }
    } catch (err) {
      console.error("Search failed:", err);
    }
    if (requestId !== searchRequestIdRef.current) return;
    setIsSearching(false);
  }, []);

  const clearSearch = useCallback(() => {
    searchRequestIdRef.current += 1;
    setSearchQuery("");
    setSearchResults([]);
    setIsSearching(false);
  }, []);

  // Load initial state
  useEffect(() => {
    async function init() {
      try {
        const loadedFolders = await notesService.getNotesFolders();
        setFolders(loadedFolders);
        if (loadedFolders.length > 0) {
          const results = await Promise.all(
            loadedFolders.map((folder) => notesService.listNotes(folder))
          );
          const newNotesByFolder: Record<string, NoteMetadata[]> = {};
          loadedFolders.forEach((folder, i) => {
            newNotesByFolder[folder] = results[i];
          });
          setNotesByFolder(newNotesByFolder);
          await notesService.startFileWatcher();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to initialize");
      } finally {
        setIsLoading(false);
      }
    }
    init();
  }, []);

  // Listen for file change events
  useEffect(() => {
    let isCancelled = false;
    let unlisten: (() => void) | undefined;

    listen<{ folder: string; changed_ids: string[] }>("file-change", (event) => {
      if (isCancelled) return;

      const { folder, changed_ids: changedIds } = event.payload;

      const externalChanges = changedIds.filter(
        (id) => !recentlySavedRef.current.has(noteKey(folder, id))
      );

      if (externalChanges.length > 0) {
        refreshNotes();

        const currentRef = selectedNoteRefRef.current;
        if (currentRef && currentRef.folder === folder && externalChanges.includes(currentRef.id)) {
          setHasExternalChanges(true);
        }
      }
    }).then((fn) => {
      if (isCancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      isCancelled = true;
      if (unlisten) unlisten();
    };
  }, [refreshNotes]);

  // Refresh notes when folders change
  useEffect(() => {
    if (folders.length > 0) {
      refreshNotes();
    }
  }, [folders, refreshNotes]);

  const dataValue = useMemo<NotesDataContextValue>(
    () => ({
      folders,
      notesByFolder,
      allNotes,
      selectedNoteRef,
      currentNote,
      isLoading,
      error,
      searchQuery,
      searchResults,
      isSearching,
      hasExternalChanges,
      reloadVersion,
    }),
    [
      folders,
      notesByFolder,
      allNotes,
      selectedNoteRef,
      currentNote,
      isLoading,
      error,
      searchQuery,
      searchResults,
      isSearching,
      hasExternalChanges,
      reloadVersion,
    ]
  );

  const actionsValue = useMemo<NotesActionsContextValue>(
    () => ({
      selectNote,
      createNote,
      saveNote,
      deleteNote,
      duplicateNote,
      refreshNotes,
      reloadCurrentNote,
      addFolder,
      removeFolder,
      search,
      clearSearch,
      pinNote,
      unpinNote,
    }),
    [
      selectNote,
      createNote,
      saveNote,
      deleteNote,
      duplicateNote,
      refreshNotes,
      reloadCurrentNote,
      addFolder,
      removeFolder,
      search,
      clearSearch,
      pinNote,
      unpinNote,
    ]
  );

  return (
    <NotesActionsContext.Provider value={actionsValue}>
      <NotesDataContext.Provider value={dataValue}>
        {children}
      </NotesDataContext.Provider>
    </NotesActionsContext.Provider>
  );
}

export function useNotesData() {
  const context = useContext(NotesDataContext);
  if (!context) {
    throw new Error("useNotesData must be used within a NotesProvider");
  }
  return context;
}

export function useNotesActions() {
  const context = useContext(NotesActionsContext);
  if (!context) {
    throw new Error("useNotesActions must be used within a NotesProvider");
  }
  return context;
}

export function useNotes() {
  const data = useNotesData();
  const actions = useNotesActions();
  return { ...data, ...actions };
}
