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
import * as gitService from "../services/git";
import type { GitStatus } from "../services/git";
import { useNotesData } from "./NotesContext";

interface GitContextValue {
  // State
  activeFolder: string | null;
  status: GitStatus | null;
  isLoading: boolean;
  isCommitting: boolean;
  isPushing: boolean;
  isAddingRemote: boolean;
  gitAvailable: boolean;
  lastError: string | null;

  // Actions
  refreshStatus: () => Promise<void>;
  initRepo: () => Promise<boolean>;
  commit: (message: string) => Promise<boolean>;
  push: () => Promise<boolean>;
  addRemote: (url: string) => Promise<boolean>;
  pushWithUpstream: () => Promise<boolean>;
  clearError: () => void;
}

const GitContext = createContext<GitContextValue | null>(null);

export function GitProvider({ children }: { children: ReactNode }) {
  const { selectedNoteRef, folders } = useNotesData();
  const activeFolder = selectedNoteRef?.folder || folders[0] || null;

  const [status, setStatus] = useState<GitStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [isAddingRemote, setIsAddingRemote] = useState(false);
  const [gitAvailable, setGitAvailable] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const hasLoadedRef = useRef(false);
  const refreshInFlightRef = useRef(false);
  const activeFolderRef = useRef(activeFolder);
  activeFolderRef.current = activeFolder;

  const refreshStatus = useCallback(async () => {
    const folder = activeFolderRef.current;
    if (!folder) return;

    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;

    const isInitialLoad = !hasLoadedRef.current;
    if (isInitialLoad) {
      setIsLoading(true);
    }

    try {
      const newStatus = await gitService.getGitStatus(folder);
      hasLoadedRef.current = true;
      setStatus(newStatus);
      if (newStatus.error) {
        setLastError(newStatus.error);
      }
    } catch (err) {
      setLastError(err instanceof Error ? err.message : "Failed to get git status");
    } finally {
      refreshInFlightRef.current = false;
      if (isInitialLoad) {
        setIsLoading(false);
      }
    }
  }, []);

  const initRepo = useCallback(async () => {
    const folder = activeFolderRef.current;
    if (!folder) return false;
    try {
      await gitService.initGitRepo(folder);
      await refreshStatus();
      return true;
    } catch (err) {
      setLastError(err instanceof Error ? err.message : "Failed to initialize git");
      return false;
    }
  }, [refreshStatus]);

  const commit = useCallback(async (message: string) => {
    const folder = activeFolderRef.current;
    if (!folder) return false;
    setIsCommitting(true);
    try {
      const result = await gitService.gitCommit(folder, message);
      if (result.error) {
        setLastError(result.error);
        return false;
      }
      await refreshStatus();
      return true;
    } catch (err) {
      setLastError(err instanceof Error ? err.message : "Failed to commit");
      return false;
    } finally {
      setIsCommitting(false);
    }
  }, [refreshStatus]);

  const push = useCallback(async () => {
    const folder = activeFolderRef.current;
    if (!folder) return false;
    setIsPushing(true);
    try {
      const result = await gitService.gitPush(folder);
      if (result.error) {
        setLastError(result.error);
        return false;
      }
      await refreshStatus();
      return true;
    } catch (err) {
      setLastError(err instanceof Error ? err.message : "Failed to push");
      return false;
    } finally {
      setIsPushing(false);
    }
  }, [refreshStatus]);

  const addRemote = useCallback(async (url: string) => {
    const folder = activeFolderRef.current;
    if (!folder) return false;
    setIsAddingRemote(true);
    try {
      const result = await gitService.addRemote(folder, url);
      if (result.error) {
        setLastError(result.error);
        return false;
      }
      await refreshStatus();
      return true;
    } catch (err) {
      setLastError(err instanceof Error ? err.message : "Failed to add remote");
      return false;
    } finally {
      setIsAddingRemote(false);
    }
  }, [refreshStatus]);

  const pushWithUpstream = useCallback(async () => {
    const folder = activeFolderRef.current;
    if (!folder) return false;
    setIsPushing(true);
    try {
      const result = await gitService.pushWithUpstream(folder);
      if (result.error) {
        setLastError(result.error);
        return false;
      }
      await refreshStatus();
      return true;
    } catch (err) {
      setLastError(err instanceof Error ? err.message : "Failed to push");
      return false;
    } finally {
      setIsPushing(false);
    }
  }, [refreshStatus]);

  const clearError = useCallback(() => {
    setLastError(null);
  }, []);

  // Check git availability on mount
  useEffect(() => {
    gitService.isGitAvailable().then(setGitAvailable);
  }, []);

  const refreshStatusRef = useRef(refreshStatus);
  refreshStatusRef.current = refreshStatus;

  // Refresh status when active folder changes
  useEffect(() => {
    hasLoadedRef.current = false;
    if (activeFolder && gitAvailable) {
      refreshStatus();
    } else {
      setStatus(null);
    }
  }, [activeFolder, gitAvailable, refreshStatus]);

  // Refresh on file changes
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let debounceTimer: number | undefined;

    listen("file-change", () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        refreshStatusRef.current();
      }, 1000);
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      if (unlisten) unlisten();
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, []);

  const value = useMemo<GitContextValue>(
    () => ({
      activeFolder,
      status,
      isLoading,
      isCommitting,
      isPushing,
      isAddingRemote,
      gitAvailable,
      lastError,
      refreshStatus,
      initRepo,
      commit,
      push,
      addRemote,
      pushWithUpstream,
      clearError,
    }),
    [
      activeFolder,
      status,
      isLoading,
      isCommitting,
      isPushing,
      isAddingRemote,
      gitAvailable,
      lastError,
      refreshStatus,
      initRepo,
      commit,
      push,
      addRemote,
      pushWithUpstream,
      clearError,
    ]
  );

  return <GitContext.Provider value={value}>{children}</GitContext.Provider>;
}

export function useGit() {
  const context = useContext(GitContext);
  if (!context) {
    throw new Error("useGit must be used within a GitProvider");
  }
  return context;
}
