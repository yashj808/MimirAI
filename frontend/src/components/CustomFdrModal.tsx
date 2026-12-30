import { RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fdrBadgeClass } from "../lib/fdr";
import type { CustomFdrMap, FdrMode } from "../types/fpl";

export interface TeamInfo {
  id: number;
  shortName: string;
}

interface CustomFdrModalProps {
  open: boolean;
  teams: TeamInfo[];
  customFdr: CustomFdrMap;
  mode: FdrMode;
  onChangeMode: (mode: FdrMode) => void;
  onSetRating: (mode: FdrMode, teamId: number, rating: number) => void;
  onReset: (mode?: FdrMode) => void;
  onClose: () => void;
}

const MODES: { id: FdrMode; label: string; desc: string }[] = [
  { id: "overall", label: "Overall", desc: "Adjust overall difficulty when playing against each team (higher = tougher)." },
  { id: "attack", label: "Attack", desc: "Adjust attacking difficulty (how hard it is to score against each team)." },
  { id: "defence", label: "Defence", desc: "Adjust defensive difficulty (how likely each team is to score against you)." },
];

export function CustomFdrModal({
  open,
  teams,
  customFdr,
  mode,
  onChangeMode,
  onSetRating,
  onReset,
  onClose,
}: CustomFdrModalProps) {
  if (!open) return null;

  const activeModeInfo = MODES.find((m) => m.id === mode) ?? MODES[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Custom Fixture Difficulty Rating"
    >
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-2xl border border-border bg-card text-card-foreground shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <h2 className="text-base font-semibold">Custom Fixture Difficulty (FDR)</h2>
            <p className="text-xs text-muted-foreground">
              Saved locally in your browser. Immediately updates ticker colors and rankings.
            </p>
          </div>
          <Button type="button" variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close">
            <X className="size-4" />
          </Button>
        </div>

        <div className="space-y-3 border-b border-border px-5 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1.5">
              {MODES.map((m) => (
                <Button
                  key={m.id}
                  type="button"
                  size="xs"
                  variant={mode === m.id ? "default" : "outline"}
                  onClick={() => onChangeMode(m.id)}
                >
                  {m.label}
                </Button>
              ))}
            </div>
            <Button type="button" variant="outline" size="xs" onClick={() => onReset(mode)}>
              <RotateCcw className="size-3" />
              Reset {activeModeInfo.label}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{activeModeInfo.desc}</p>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto px-5 py-3">
          {teams.map((team) => {
            const currentRating = customFdr[mode][team.id] ?? 3;
            const isCustomized = customFdr[mode][team.id] != null;
            return (
              <div
                key={team.id}
                className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 px-3 py-2"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold">{team.shortName}</span>
                  {isCustomized && (
                    <span className="rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] text-primary">
                      Custom
                    </span>
                  )}
                </div>
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map((rating) => {
                    const selected = currentRating === rating;
                    return (
                      <button
                        key={rating}
                        type="button"
                        aria-label={`Set ${team.shortName} ${mode} difficulty to ${rating}`}
                        onClick={() => onSetRating(mode, team.id, rating)}
                        className={`flex size-7 items-center justify-center rounded font-mono text-xs font-bold transition-all ${fdrBadgeClass(
                          rating
                        )} ${
                          selected
                            ? "ring-2 ring-primary ring-offset-2 ring-offset-card scale-105"
                            : "opacity-45 hover:opacity-90"
                        }`}
                      >
                        {rating}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex justify-end border-t border-border px-5 py-3">
          <Button type="button" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}
