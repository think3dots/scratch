import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { getVersion } from "@tauri-apps/api/app";
import { toast } from "sonner";
import { useNotesData, useNotesActions } from "../../context/NotesContext";
import { useTheme } from "../../context/ThemeContext";
import { useGit } from "../../context/GitContext";
import { showUpdateToast } from "../../App";
import { Button } from "../ui";
import { Input } from "../ui";
import {
  FolderIcon,
  RefreshCwIcon,
  ExternalLinkIcon,
  SpinnerIcon,
  CloudPlusIcon,
  TrashIcon,
  PlusIcon,
  FileDownIcon,
} from "../icons";
import * as exportService from "../../services/export";

// Format remote URL for display
function formatRemoteUrl(url: string | null): string {
  if (!url) return "Connected";
  const sshMatch = url.match(/:([^/]+\/[^/]+?)(?:\.git)?$/);
  const httpsMatch = url.match(/\/([^/]+\/[^/]+?)(?:\.git)?$/);
  return sshMatch?.[1] || httpsMatch?.[1] || url;
}

// Convert git remote URL to a browsable web URL
function getRemoteWebUrl(url: string | null): string | null {
  if (!url) return null;
  const sshMatch = url.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (sshMatch) {
    return `https://${sshMatch[1]}/${sshMatch[2]}`;
  }
  const httpsMatch = url.match(/^(https?:\/\/.+?)(?:\.git)?$/);
  if (httpsMatch) {
    return httpsMatch[1];
  }
  return null;
}

export function GeneralSettingsSection() {
  const { folders } = useNotesData();
  const { addFolder, removeFolder } = useNotesActions();
  const { reloadSettings } = useTheme();
  const {
    status,
    gitAvailable,
    initRepo,
    isLoading,
    addRemote,
    pushWithUpstream,
    isAddingRemote,
    isPushing,
    lastError,
    clearError,
  } = useGit();

  const [remoteUrl, setRemoteUrl] = useState("");
  const [showRemoteInput, setShowRemoteInput] = useState(false);
  const [appVersion, setAppVersion] = useState<string>("");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [folderToRemove, setFolderToRemove] = useState<string | null>(null);
  const [letterMakerPath, setLetterMakerPathState] = useState<string | null>(null);

  useEffect(() => {
    getVersion()
      .then(setAppVersion)
      .catch(() => {});
    exportService.getLetterMakerPath().then(setLetterMakerPathState).catch(() => {});
  }, []);

  const handleCheckForUpdates = async () => {
    setCheckingUpdate(true);
    const result = await showUpdateToast();
    setCheckingUpdate(false);
    if (result === "no-update") {
      toast.success("You're on the latest version!");
    } else if (result === "error") {
      toast.error("Could not check for updates. Try again later.");
    }
  };

  const handleAddFolder = useCallback(async () => {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "Add Notes Folder",
      });

      if (selected && typeof selected === "string") {
        await addFolder(selected);
        await reloadSettings();
      }
    } catch (err) {
      console.error("Failed to add folder:", err);
      toast.error("Failed to add folder");
    }
  }, [addFolder, reloadSettings]);

  const handleRemoveFolder = useCallback(async (folder: string) => {
    setFolderToRemove(folder);
  }, []);

  const confirmRemoveFolder = useCallback(async () => {
    if (!folderToRemove) return;
    try {
      await removeFolder(folderToRemove);
      setFolderToRemove(null);
    } catch (err) {
      console.error("Failed to remove folder:", err);
      toast.error("Failed to remove folder");
    }
  }, [folderToRemove, removeFolder]);

  const handleOpenFolder = async (folder: string) => {
    try {
      await invoke("reveal_in_file_manager", { path: folder });
    } catch (err) {
      console.error("Failed to open folder:", err);
      toast.error("Failed to open folder");
    }
  };

  const handleOpenUrl = async (url: string) => {
    try {
      await invoke("open_url_safe", { url });
    } catch (err) {
      console.error("Failed to open URL:", err);
      toast.error(err instanceof Error ? err.message : "Failed to open URL");
    }
  };

  const formatPath = (path: string): string => {
    const maxLength = 50;
    if (path.length <= maxLength) return path;
    const start = path.slice(0, 20);
    const end = path.slice(-25);
    return `${start}...${end}`;
  };

  const handleAddRemote = async () => {
    if (isAddingRemote) return;
    if (!remoteUrl.trim()) return;
    const success = await addRemote(remoteUrl.trim());
    if (success) {
      setRemoteUrl("");
      setShowRemoteInput(false);
    }
  };

  const handlePushWithUpstream = async () => {
    await pushWithUpstream();
  };

  const handleCancelRemote = () => {
    setShowRemoteInput(false);
    setRemoteUrl("");
    clearError();
  };

  const handleSetLetterMakerPath = async () => {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "Select Letter Maker Directory",
      });
      if (selected && typeof selected === "string") {
        await exportService.setLetterMakerPath(selected);
        setLetterMakerPathState(selected);
        toast.success("Letter Maker path updated");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(msg);
    }
  };

  const handleClearLetterMakerPath = async () => {
    try {
      await exportService.setLetterMakerPath(null);
      setLetterMakerPathState(null);
    } catch (err) {
      toast.error("Failed to clear Letter Maker path");
    }
  };

  return (
    <div className="space-y-8">
      {/* Folder Locations */}
      <section>
        <h2 className="text-xl font-medium mb-0.5">Notes Folders</h2>
        <p className="text-sm text-text-muted mb-4">
          Your notes are stored as markdown files in these folders
        </p>
        <div className="space-y-2 mb-3">
          {folders.map((folder) => {
            const folderName = folder.split('/').pop() || folder;
            return (
              <div
                key={folder}
                className="flex items-center gap-2.5 p-2.5 rounded-[10px] border border-border"
              >
                <div className="p-2 rounded-md bg-bg-muted">
                  <FolderIcon className="w-4.5 h-4.5 stroke-[1.5] text-text-muted" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-text truncate">
                    {folderName}
                  </div>
                  <div
                    className="text-xs text-text-muted truncate"
                    title={folder}
                  >
                    {formatPath(folder)}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    onClick={() => handleOpenFolder(folder)}
                    variant="ghost"
                    size="sm"
                    className="text-xs"
                  >
                    Open
                  </Button>
                  {folders.length > 1 && (
                    <Button
                      onClick={() => handleRemoveFolder(folder)}
                      variant="ghost"
                      size="sm"
                      className="text-xs text-text-muted hover:text-red-500"
                    >
                      <TrashIcon className="w-3.5 h-3.5 stroke-[1.5]" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <Button
          onClick={handleAddFolder}
          variant="outline"
          size="md"
          className="gap-1.25"
        >
          <PlusIcon className="w-4 h-4 stroke-[1.5]" />
          Add Folder
        </Button>
      </section>

      {/* Remove folder confirmation */}
      {folderToRemove && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-bg rounded-xl border border-border p-6 max-w-md mx-4 shadow-2xl">
            <h3 className="text-lg font-medium mb-2">Remove folder?</h3>
            <p className="text-sm text-text-muted mb-4">
              This will remove <strong>{folderToRemove.split('/').pop()}</strong> from
              Scratch. Your files will not be deleted from disk.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                onClick={() => setFolderToRemove(null)}
                variant="ghost"
                size="sm"
              >
                Cancel
              </Button>
              <Button
                onClick={confirmRemoveFolder}
                variant="outline"
                size="sm"
              >
                Remove
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Divider */}
      <div className="border-t border-border border-dashed" />

      {/* Git Section */}
      <section>
        <h2 className="text-xl font-medium mb-0.5">Version Control</h2>
        <p className="text-sm text-text-muted mb-4">
          Track changes and store backups of your notes using Git
        </p>
        {!gitAvailable ? (
          <div className="bg-bg-secondary rounded-[10px] border border-border p-4">
            <p className="text-sm text-text-muted">
              Git is not available on this system.{" "}
              <a
                href="https://git-scm.com/downloads"
                target="_blank"
                rel="noopener noreferrer"
                className="text-text-muted border-b border-text-muted/50 hover:text-text hover:border-text cursor-pointer transition-colors"
              >
                Install Git
              </a>{" "}
              to enable version control.
            </p>
          </div>
        ) : isLoading ? (
          <div className="rounded-[10px] border border-border p-4 flex items-center justify-center">
            <SpinnerIcon className="w-4.5 h-4.5 stroke-[1.5] animate-spin text-text-muted" />
          </div>
        ) : !status?.isRepo ? (
          <div className="bg-bg-secondary rounded-[10px] border border-border p-4">
            <p className="text-sm text-text-muted mb-2">
              Enable Git to track changes to your notes with version control.
              Your changes will be tracked automatically and you can commit and
              push from the sidebar.
            </p>
            <Button
              onClick={initRepo}
              disabled={isLoading}
              variant="outline"
              size="md"
            >
              Initialize Git Repository
            </Button>
          </div>
        ) : (
          <>
            <div className="rounded-[10px] border border-border p-4 space-y-2.5">
              {/* Branch status */}
              <div className="flex items-center justify-between">
                <span className="text-sm text-text font-medium">Status</span>
                <span className="text-sm text-text-muted">
                  {status.currentBranch
                    ? `On branch ${status.currentBranch}`
                    : "Git enabled"}
                </span>
              </div>

              {/* Remote configuration */}
              {status.hasRemote ? (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-text font-medium">
                      Remote
                    </span>
                    {getRemoteWebUrl(status.remoteUrl) ? (
                      <button
                        onClick={() =>
                          handleOpenUrl(getRemoteWebUrl(status.remoteUrl)!)
                        }
                        className="flex items-center gap-0.75 text-sm text-text-muted hover:text-text truncate max-w-50 transition-colors cursor-pointer"
                        title={status.remoteUrl || undefined}
                      >
                        <span className="truncate">
                          {formatRemoteUrl(status.remoteUrl)}
                        </span>
                        <ExternalLinkIcon className="w-3.25 h-3.25 shrink-0" />
                      </button>
                    ) : (
                      <span
                        className="text-sm text-text-muted truncate max-w-50"
                        title={status.remoteUrl || undefined}
                      >
                        {formatRemoteUrl(status.remoteUrl)}
                      </span>
                    )}
                  </div>

                  {/* Upstream tracking status */}
                  {status.hasUpstream ? (
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-text font-medium">
                        Tracking
                      </span>
                      <span className="text-sm text-text-muted">
                        origin/{status.currentBranch}
                      </span>
                    </div>
                  ) : (
                    status.currentBranch && (
                      <div className="pt-3 border-t border-border border-dashed space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="text-sm text-text font-medium">
                            Tracking
                          </span>
                          <span className="text-sm font-medium text-amber-500">
                            Not set up
                          </span>
                        </div>
                        <p className="text-sm text-text-muted mb-2">
                          Push your commits and set up tracking for the '
                          {status.currentBranch}' branch.
                        </p>
                        <Button
                          onClick={handlePushWithUpstream}
                          disabled={isPushing}
                          size="sm"
                          className="mb-1.5"
                        >
                          {isPushing ? (
                            <>
                              <SpinnerIcon className="w-3.25 h-3.25 mr-2 animate-spin" />
                              Pushing...
                            </>
                          ) : (
                            `Push & track '${status.currentBranch}'`
                          )}
                        </Button>
                      </div>
                    )
                  )}
                </>
              ) : (
                <div className="pt-3 border-t border-border border-dashed space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-text font-medium">
                      Remote
                    </span>
                    <span className="text-sm font-medium text-orange-500">
                      Not connected
                    </span>
                  </div>

                  {showRemoteInput ? (
                    <div className="space-y-2">
                      <Input
                        type="text"
                        value={remoteUrl}
                        onChange={(e) => setRemoteUrl(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleAddRemote();
                          if (e.key === "Escape") handleCancelRemote();
                        }}
                        placeholder="https://github.com/user/repo.git"
                        autoFocus
                      />
                      <div className="flex gap-2">
                        <Button
                          onClick={handleAddRemote}
                          disabled={isAddingRemote || !remoteUrl.trim()}
                          size="sm"
                        >
                          {isAddingRemote ? (
                            <>
                              <SpinnerIcon className="w-3 h-3 mr-2 animate-spin" />
                              Connecting...
                            </>
                          ) : (
                            "Connect"
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={handleCancelRemote}
                        >
                          Cancel
                        </Button>
                      </div>
                      <RemoteInstructions />
                    </div>
                  ) : (
                    <>
                      <Button
                        onClick={() => setShowRemoteInput(true)}
                        variant="outline"
                        size="md"
                      >
                        <CloudPlusIcon className="w-4 h-4 stroke-[1.7] mr-1.5" />
                        Add Remote
                      </Button>
                      <RemoteInstructions />
                    </>
                  )}
                </div>
              )}

              {/* Changes count */}
              {status.changedCount > 0 && (
                <div className="flex items-center justify-between pt-3 border-t border-border border-dashed">
                  <span className="text-sm text-text font-medium">
                    Changes to commit
                  </span>
                  <span className="text-sm text-text-muted">
                    {status.changedCount} file
                    {status.changedCount === 1 ? "" : "s"} changed
                  </span>
                </div>
              )}

              {/* Commits to push */}
              {status.aheadCount > 0 && status.hasUpstream && (
                <div className="flex items-center justify-between">
                  <span className="text-sm text-text font-medium">
                    Commits to push
                  </span>
                  <span className="text-sm text-text-muted">
                    {status.aheadCount} commit
                    {status.aheadCount === 1 ? "" : "s"}
                  </span>
                </div>
              )}

              {/* Error display */}
              {lastError && (
                <div className="pt-3 border-t border-border">
                  <div className="bg-red-500/10 border border-red-500/20 rounded-md p-3">
                    <p className="text-sm text-red-500">{lastError}</p>
                    {(lastError.includes("Authentication") ||
                      lastError.includes("SSH")) && (
                      <a
                        href="https://docs.github.com/en/authentication/connecting-to-github-with-ssh"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-red-400 hover:text-red-300 underline mt-1 inline-block"
                      >
                        Learn more about SSH authentication
                      </a>
                    )}
                    <Button
                      onClick={clearError}
                      variant="link"
                      className="block text-xs h-auto p-0 mt-2 text-red-400 hover:text-red-300"
                    >
                      Dismiss
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {/* Divider */}
      <div className="border-t border-border border-dashed" />

      {/* Letter Maker */}
      <section>
        <h2 className="text-xl font-medium mb-0.5">Letter Maker</h2>
        <p className="text-sm text-text-muted mb-4">
          Export notes as professional letters using the render-letter tool
        </p>
        {letterMakerPath ? (
          <div className="flex items-center gap-2.5 p-2.5 rounded-[10px] border border-border">
            <div className="p-2 rounded-md bg-bg-muted">
              <FileDownIcon className="w-4.5 h-4.5 stroke-[1.5] text-text-muted" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-text truncate">
                {letterMakerPath.split('/').pop()}
              </div>
              <div
                className="text-xs text-text-muted truncate"
                title={letterMakerPath}
              >
                {formatPath(letterMakerPath)}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Button
                onClick={handleSetLetterMakerPath}
                variant="ghost"
                size="sm"
                className="text-xs"
              >
                Change
              </Button>
              <Button
                onClick={handleClearLetterMakerPath}
                variant="ghost"
                size="sm"
                className="text-xs text-text-muted hover:text-red-500"
              >
                <TrashIcon className="w-3.5 h-3.5 stroke-[1.5]" />
              </Button>
            </div>
          </div>
        ) : (
          <Button
            onClick={handleSetLetterMakerPath}
            variant="outline"
            size="md"
            className="gap-1.25"
          >
            <FileDownIcon className="w-4 h-4 stroke-[1.5]" />
            Set Letter Maker Path
          </Button>
        )}
      </section>

      {/* Divider */}
      <div className="border-t border-border border-dashed" />

      {/* About */}
      <section>
        <h2 className="text-xl font-medium mb-0.5">About Scratch</h2>
        <p className="text-sm text-text-muted mb-3">
          You are currently using Scratch v{appVersion || "..."}. Learn more on{" "}
          <a
            href="https://github.com/erictli/scratch"
            target="_blank"
            rel="noopener noreferrer"
            className="text-text-muted border-b border-text-muted/50 hover:text-text hover:border-text cursor-pointer transition-colors"
          >
            GitHub
          </a>
          .
        </p>
        <Button
          onClick={handleCheckForUpdates}
          disabled={checkingUpdate}
          variant="outline"
          size="md"
          className="gap-1.25"
        >
          {checkingUpdate ? (
            <>
              <SpinnerIcon className="w-4.5 h-4.5 stroke-[1.5] animate-spin" />
              Checking...
            </>
          ) : (
            <>
              <RefreshCwIcon className="w-4.5 h-4.5 stroke-[1.5]" />
              Check for Updates
            </>
          )}
        </Button>
      </section>
    </div>
  );
}

function RemoteInstructions() {
  return (
    <div className="text-sm text-text-muted space-y-1.5 pt-2 pb-1.5">
      <p className="font-medium">To get your remote URL:</p>
      <ol className="list-decimal list-inside space-y-0.5 pl-1">
        <li>Create a repository on GitHub, GitLab, etc.</li>
        <li>Copy the repository URL (HTTPS or SSH)</li>
        <li>Click "Add Remote" and paste the URL</li>
      </ol>
      <p className="text-text-muted/70 pt-1">
        Example: https://github.com/username/my-notes.git
      </p>
    </div>
  );
}
