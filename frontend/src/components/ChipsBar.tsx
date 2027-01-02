import { getChipHalf } from "../state/usePlanStore";
import type { ChipType, UsedChip } from "../types/fpl";

interface ChipsBarProps {
  activeGw: number;
  chipsByGw: Record<number, ChipType>;
  usedChips?: UsedChip[];
  onToggleChip: (gw: number, chip: ChipType) => void;
}

const CHIPS: { id: ChipType; label: string }[] = [
  { id: "wildcard", label: "Wildcard" },
  { id: "free_hit", label: "Free Hit" },
  { id: "triple_captain", label: "Triple Captain" },
  { id: "bench_boost", label: "Bench Boost" },
];

export function ChipsBar({ activeGw, chipsByGw, usedChips = [], onToggleChip }: ChipsBarProps) {
  const activeHalf = getChipHalf(activeGw);

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Chips Bar">
      {CHIPS.map(({ id, label }) => {
        const officialUsed = usedChips.find(
          (c) => c.name === id && getChipHalf(c.event) === activeHalf
        );
        const plannedEntry = Object.entries(chipsByGw).find(
          ([gwStr, v]) => v === id && getChipHalf(Number(gwStr)) === activeHalf
        );
        const plannedGw = plannedEntry ? Number(plannedEntry[0]) : null;
        const isActiveHere = !officialUsed && plannedGw === activeGw;
        const adjacentFreeHitGw =
          id === "free_hit" && !officialUsed && !isActiveHere
            ? (usedChips.find(
                (c) => c.name === "free_hit" && Math.abs(c.event - activeGw) === 1
              )?.event ??
              (() => {
                const entry = Object.entries(chipsByGw).find(
                  ([gwStr, v]) =>
                    v === "free_hit" &&
                    Math.abs(Number(gwStr) - activeGw) === 1 &&
                    getChipHalf(Number(gwStr)) !== activeHalf
                );
                return entry ? Number(entry[0]) : null;
              })())
            : null;
        const isConsecutiveFhBlocked = adjacentFreeHitGw !== null;

        let subLabel = "Available";
        let stateClasses =
          "border-border bg-card text-foreground hover:border-primary/60 cursor-pointer";

        if (officialUsed) {
          subLabel = `Used (GW${officialUsed.event})`;
          stateClasses =
            "border-rose-500/30 bg-rose-500/8 text-rose-400/80 opacity-75 cursor-not-allowed";
        } else if (isConsecutiveFhBlocked) {
          subLabel = `Blocked (GW${adjacentFreeHitGw} FH)`;
          stateClasses =
            "border-rose-500/30 bg-rose-500/8 text-rose-400/80 opacity-75 cursor-not-allowed";
        } else if (isActiveHere) {
          subLabel = `Active (GW${activeGw})`;
          stateClasses = "border-primary bg-primary/15 text-primary cursor-pointer";
        } else if (plannedGw !== null) {
          subLabel = `Planned (GW${plannedGw})`;
          stateClasses =
            "border-amber-500/40 bg-amber-500/10 text-amber-500 hover:border-primary/60 cursor-pointer";
        }

        return (
          <button
            key={id}
            type="button"
            disabled={Boolean(officialUsed) || isConsecutiveFhBlocked}
            title={
              officialUsed
                ? `${label} was already used by this FPL account in GW${officialUsed.event} (${
                    activeHalf === 1 ? "1st half: GW1–19" : "2nd half: GW20–38"
                  })`
                : isConsecutiveFhBlocked
                  ? `Free Hit cannot be played in consecutive gameweeks (GW${adjacentFreeHitGw} Free Hit active)`
                  : `Toggle ${label} for GW${activeGw}`
            }
            onClick={() => onToggleChip(activeGw, id)}
            className={`flex flex-col items-center justify-center rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${stateClasses}`}
          >
            <span>{label}</span>
            <span className="mt-0.5 font-mono text-[10px] opacity-85">{subLabel}</span>
          </button>
        );
      })}
    </div>
  );
}
