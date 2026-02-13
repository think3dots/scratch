import { useState, useEffect, useCallback, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { invoke } from "@tauri-apps/api/core";
import { SpinnerIcon, FileDownIcon } from "../icons";
import * as exportService from "../../services/export";
import type { LetterTemplate } from "../../services/export";

interface LetterExportModalProps {
  open: boolean;
  notePath: string | null;
  onClose: () => void;
}

export function LetterExportModal({
  open,
  notePath,
  onClose,
}: LetterExportModalProps) {
  const [templates, setTemplates] = useState<LetterTemplate[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<string>("");
  const [isExporting, setIsExporting] = useState(false);
  const [loading, setLoading] = useState(true);

  // Load templates when modal opens
  useEffect(() => {
    if (!open) return;
    setLoading(true);
    exportService
      .listTemplates()
      .then((tpl) => {
        setTemplates(tpl);
        if (tpl.length > 0 && !selectedTemplate) {
          setSelectedTemplate(tpl[0].id);
        }
      })
      .catch((err) => {
        console.error("Failed to load templates:", err);
        toast.error("Failed to load letter templates");
      })
      .finally(() => setLoading(false));
  }, [open]);

  // Reset when modal closes
  useEffect(() => {
    if (!open) {
      setIsExporting(false);
    }
  }, [open]);

  // Handle Escape
  useEffect(() => {
    if (!open) return;
    const handleEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [open, onClose]);

  const handleExport = useCallback(async () => {
    if (!notePath || !selectedTemplate || isExporting) return;

    setIsExporting(true);
    try {
      const result = await exportService.renderLetter(notePath, selectedTemplate);
      if (result.success && result.outputPath) {
        onClose();
        toast.success("Letter exported", {
          action: {
            label: "Reveal in Finder",
            onClick: () =>
              invoke("reveal_in_file_manager", { path: result.outputPath }),
          },
        });
      } else if (result.error) {
        toast.error(result.error);
      }
      // null error = user cancelled save dialog, silently ignore
    } catch (error) {
      toast.error(
        `Export failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      );
    } finally {
      setIsExporting(false);
    }
  }, [notePath, selectedTemplate, isExporting, onClose]);

  const handleKeyDown = (e: KeyboardEvent<HTMLSelectElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleExport();
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center py-11 px-4 pointer-events-none">
      <div className="relative w-full max-w-md bg-bg rounded-xl shadow-2xl overflow-hidden border border-border animate-slide-down pointer-events-auto">
        {/* Header */}
        <div className="border-b border-border px-4.5 py-3.5 flex items-center gap-3">
          <FileDownIcon className="w-5 h-5 text-text-muted stroke-[1.5]" />
          <span className="text-[17px] text-text font-medium">
            Export as Letter
          </span>
        </div>

        {/* Content */}
        <div className="p-4.5 space-y-4">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-text-muted">
              <SpinnerIcon className="w-4 h-4 animate-spin" />
              <span>Loading templates...</span>
            </div>
          ) : templates.length === 0 ? (
            <div className="text-sm space-y-0.5 p-3 bg-orange-500/10 rounded-md">
              <div className="font-medium text-orange-700 dark:text-orange-400">
                No Templates Found
              </div>
              <div className="text-orange-700/80 dark:text-orange-400/80">
                Check your Letter Maker path in Settings &gt; General.
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-text">
                  Template
                </label>
                <select
                  value={selectedTemplate}
                  onChange={(e) => setSelectedTemplate(e.target.value)}
                  onKeyDown={handleKeyDown}
                  disabled={isExporting}
                  autoFocus
                  className="w-full px-3 py-2 text-sm bg-bg border border-border rounded-md text-text outline-none focus:ring-1 focus:ring-accent"
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <button
                onClick={handleExport}
                disabled={isExporting || !selectedTemplate}
                className="w-full py-2 px-4 text-sm font-medium rounded-md bg-text text-bg hover:opacity-90 disabled:opacity-50 transition-opacity flex items-center justify-center gap-2"
              >
                {isExporting ? (
                  <>
                    <SpinnerIcon className="w-4 h-4 animate-spin" />
                    Exporting...
                  </>
                ) : (
                  "Export"
                )}
              </button>
            </>
          )}

          {/* Footer */}
          <div className="flex items-center gap-1.5 text-sm text-text-muted">
            <kbd className="text-xs px-1.5 py-0.5 rounded-md bg-bg-muted text-text-muted">
              Esc
            </kbd>
            <span>to close</span>
          </div>
        </div>
      </div>
    </div>
  );
}
