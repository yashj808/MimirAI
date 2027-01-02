import { useEffect, useState, type FormEvent } from "react";
import {
  Bookmark,
  Check,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  MAX_DRAFTS,
  MAX_DRAFT_NAME_LENGTH,
  type DraftActionResult,
  type DraftDeleteResult,
  type PlannerDraft,
} from "../lib/drafts";

export interface DraftsModalProps {
  open: boolean;
  hasSquad: boolean;
  drafts: PlannerDraft[];
  activeDraftId: string | null;
  activeDraft: PlannerDraft | null;
  isActiveDraftDirty: boolean;
  initialError?: string | null;
  onSaveDraft: (name: string) => DraftActionResult;
  onOverwriteDraft: (draftId: string, name?: string) => DraftActionResult;
  onRenameDraft: (draftId: string, newName: string) => DraftActionResult;
  onLoadDraft: (draftId: string) => DraftActionResult;
  onDeleteDraft: (draftId: string) => DraftDeleteResult;
  onClose: () => void;
}

function formatUpdatedTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "Unknown";
  return parsed.toLocaleString();
}

function countPlannedTransfers(draft: PlannerDraft): number {
  return Object.values(draft.snapshot.transfersByGw).reduce(
    (sum, moves) => sum + moves.length,
    0
  );
}

function countPlannedChips(draft: PlannerDraft): number {
  return Object.keys(draft.snapshot.chipsByGw).length;
}

export function DraftsModal({
  open,
  hasSquad,
  drafts,
  activeDraftId,
  activeDraft,
  isActiveDraftDirty,
  initialError = null,
  onSaveDraft,
  onOverwriteDraft,
  onRenameDraft,
  onLoadDraft,
  onDeleteDraft,
  onClose,
}: DraftsModalProps) {
  const [draftName, setDraftName] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    setDraftName("");
    setRenamingId(null);
    setRenameInput("");
    setError(open ? (initialError ?? null) : null);
    setStatus(null);
  }, [open, initialError]);

  useEffect(() => {
    if (renamingId !== null && !drafts.some((d) => d.id === renamingId)) {
      setRenamingId(null);
      setRenameInput("");
      setError(null);
    }
  }, [drafts, renamingId]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (renamingId !== null) {
        setRenamingId(null);
        setRenameInput("");
        setError(null);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, renamingId, onClose]);

  if (!open) return null;

  const isLimitReached = drafts.length >= MAX_DRAFTS;

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    const res = onSaveDraft(draftName);
    if (!res.ok) {
      setError(res.message);
      setStatus(null);
      return;
    }
    setDraftName("");
    setError(null);
    setStatus(`Saved draft "${res.draft.name}".`);
  };

  const handleOverwrite = (draft: PlannerDraft) => {
    const res = onOverwriteDraft(draft.id);
    if (!res.ok) {
      setError(res.message);
      setStatus(null);
      return;
    }
    setError(null);
    setStatus(`Updated "${res.draft.name}" with current planner state.`);
  };

  const handleStartRename = (draft: PlannerDraft) => {
    setRenamingId(draft.id);
    setRenameInput(draft.name);
    setError(null);
    setStatus(null);
  };

  const handleCancelRename = () => {
    setRenamingId(null);
    setRenameInput("");
    setError(null);
  };

  const handleRenameSubmit = (e: FormEvent, draftId: string) => {
    e.preventDefault();
    const res = onRenameDraft(draftId, renameInput);
    if (!res.ok) {
      setError(res.message);
      setStatus(null);
      return;
    }
    setRenamingId(null);
    setRenameInput("");
    setError(null);
    setStatus(`Renamed draft to "${res.draft.name}".`);
  };

  const handleLoad = (draft: PlannerDraft) => {
    const res = onLoadDraft(draft.id);
    if (!res.ok) {
      setError(res.message);
      setStatus(null);
      return;
    }
    setError(null);
    onClose();
  };

  const handleDelete = (draft: PlannerDraft) => {
    const res = onDeleteDraft(draft.id);
    if (!res.ok) {
      setError(res.message);
      setStatus(null);
      return;
    }
    if (renamingId === draft.id) {
      setRenamingId(null);
      setRenameInput("");
    }
    setError(null);
    setStatus(`Deleted draft "${draft.name}".`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Saved Drafts"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-2xl border border-border bg-card text-card-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Bookmark className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <h2 className="text-base font-semibold">Saved Transfer Drafts</h2>
              <span className="rounded-full bg-primary/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary tabular-nums">
                {drafts.length} / {MAX_DRAFTS} slots
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Save up to 2 named drafts locally. Global FDR and watchlist settings stay shared.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close saved drafts"
          >
            <X className="size-4" />
          </Button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Save New Draft Section */}
          <section className="space-y-2.5 rounded-xl border border-border bg-muted/30 p-3.5">
            {hasSquad ? (
              <>
                <form
                  onSubmit={handleCreateSubmit}
                  className="flex flex-col gap-2 sm:flex-row sm:items-center"
                >
                  <Input
                    type="text"
                    aria-label="Draft name"
                    aria-invalid={renamingId === null && Boolean(error)}
                    aria-describedby={
                      renamingId === null && error ? "drafts-modal-error" : undefined
                    }
                    placeholder="e.g. Wildcard GW18"
                    maxLength={MAX_DRAFT_NAME_LENGTH}
                    disabled={isLimitReached}
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    className="bg-background/80"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isLimitReached}
                    className="shrink-0"
                  >
                    Save New Draft
                  </Button>
                </form>
                {isLimitReached && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                    <span>
                      2 of 2 draft slots used. Update or delete an existing draft below to save
                      current changes.
                    </span>
                    {activeDraft && isActiveDraftDirty && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => handleOverwrite(activeDraft)}
                      >
                        <RefreshCw className="size-3" />
                        Update {activeDraft.name}
                      </Button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                Load or import a squad first to save a new draft. You can still load, rename, or
                delete saved drafts below.
              </p>
            )}

            {error && (
              <div
                id="drafts-modal-error"
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
              >
                {error}
              </div>
            )}

            {status && !error && (
              <div
                role="status"
                className="flex items-center gap-1.5 rounded-lg border border-primary/35 bg-primary/10 px-3 py-2 text-xs font-medium text-teal-800 dark:text-primary"
              >
                <Check className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{status}</span>
              </div>
            )}
          </section>

          {/* Draft Cards List */}
          <section className="space-y-3" aria-label="Saved drafts list">
            {drafts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-6 text-center text-xs text-muted-foreground">
                No saved drafts yet. Save your current plan to compare strategies across the season
                up to GW38.
              </div>
            ) : (
              drafts.map((draft) => {
                const isActive = draft.id === activeDraftId;
                const showUnsaved = isActive && isActiveDraftDirty;
                const isRenaming = renamingId === draft.id;
                const transferCount = countPlannedTransfers(draft);
                const chipCount = countPlannedChips(draft);

                return (
                  <article
                    key={draft.id}
                    aria-label={`Draft ${draft.name}`}
                    className={`rounded-xl border p-3.5 transition-colors ${
                      isActive
                        ? "border-primary/50 bg-primary/5"
                        : "border-border bg-muted/20"
                    }`}
                  >
                    {isRenaming ? (
                      <form
                        onSubmit={(e) => handleRenameSubmit(e, draft.id)}
                        className="flex flex-col gap-2 sm:flex-row sm:items-center"
                      >
                        <Input
                          type="text"
                          aria-label={`Rename ${draft.name}`}
                          aria-invalid={Boolean(error)}
                          aria-describedby={error ? "drafts-modal-error" : undefined}
                          maxLength={MAX_DRAFT_NAME_LENGTH}
                          value={renameInput}
                          onChange={(e) => setRenameInput(e.target.value)}
                          autoFocus
                          className="bg-background/80"
                        />
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button type="submit" size="xs">
                            Save Name
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={handleCancelRename}
                          >
                            Cancel
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="truncate text-sm font-semibold text-foreground">
                                {draft.name}
                              </h3>
                              {isActive && (
                                <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-teal-800 dark:text-primary">
                                  Active
                                </span>
                              )}
                              {showUnsaved && (
                                <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                                  Unsaved edits
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
                              <span className="font-medium text-foreground/90">
                                {draft.snapshot.entryName}
                              </span>
                              {draft.snapshot.entryId != null && (
                                <span>#{draft.snapshot.entryId}</span>
                              )}
                              <span>· Base GW{draft.snapshot.baseGw}</span>
                              <span>
                                · {transferCount}{" "}
                                {transferCount === 1 ? "transfer" : "transfers"}
                              </span>
                              <span>
                                · {chipCount} {chipCount === 1 ? "chip" : "chips"}
                              </span>
                            </div>

                            <div className="font-mono text-[10px] text-muted-foreground">
                              Updated {formatUpdatedTimestamp(draft.updatedAt)}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <Button
                            type="button"
                            size="xs"
                            onClick={() => handleLoad(draft)}
                          >
                            <Upload className="size-3" />
                            Load
                          </Button>
                          {isActive && hasSquad && (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => handleOverwrite(draft)}
                            >
                              <RefreshCw className="size-3" />
                              Update
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => handleStartRename(draft)}
                          >
                            <Pencil className="size-3" />
                            Rename
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="text-destructive hover:text-destructive"
                            onClick={() => handleDelete(draft)}
                          >
                            <Trash2 className="size-3" />
                            Delete
                          </Button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-border px-5 py-3">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}
