import { computeSquadAtGw, type StoredPlannerState } from "../state/usePlanStore";
import type { PlayerOut } from "../types/fpl";

interface GameweekSummaryProps {
  state: StoredPlannerState;
  activeGw: number;
  startGw: number;
  totalGameweeks: number;
  playersById: Map<number, PlayerOut>;
  onSelectGw: (gw: number) => void;
}

export function GameweekSummary({
  state,
  activeGw,
  startGw,
  totalGameweeks,
  playersById,
  onSelectGw,
}: GameweekSummaryProps) {
  const gws = Array.from({ length: Math.max(1, totalGameweeks - startGw + 1) }, (_, i) => startGw + i);

  return (
    <div className="max-h-[540px] overflow-auto rounded-xl border border-border" aria-label="GW Summary">
      <table className="w-full border-collapse text-xs">
        <thead className="sticky top-0 bg-muted font-mono text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left">GW</th>
            <th className="px-2 py-2 text-center">FT</th>
            <th className="px-2 py-2 text-left">Transfers</th>
            <th className="px-2 py-2 text-center">Chip</th>
            <th className="px-2 py-2 text-center">Hit</th>
            <th className="px-2 py-2 text-right">Bank</th>
          </tr>
        </thead>
        <tbody>
          {gws.map((gw) => {
            const snap = computeSquadAtGw(state, gw, playersById);
            if (!snap) return null;
            const isSelected = gw === activeGw;
            return (
              <tr
                key={gw}
                onClick={() => onSelectGw(gw)}
                className={`cursor-pointer border-t border-border/60 transition-colors hover:bg-muted/50 ${
                  isSelected ? "bg-primary/10" : ""
                }`}
              >
                <td className="px-3 py-2 font-mono font-semibold">GW{gw}</td>
                <td className="px-2 py-2 text-center font-mono">{snap.freeTransfersAvailable}</td>
                <td className="px-2 py-2">
                  {snap.transfersThisGw.length ? (
                    <div className="flex flex-wrap gap-1">
                      {snap.transfersThisGw.map((m, i) => (
                        <span key={i} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                          {playersById.get(m.out_player_id)?.web_name ?? m.out_player_id} →{" "}
                          <strong className="text-primary">
                            {playersById.get(m.in_player_id)?.web_name ?? m.in_player_id}
                          </strong>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">Roll</span>
                  )}
                </td>
                <td className="px-2 py-2 text-center font-mono text-[10px] uppercase">
                  {snap.activeChip ? (
                    <span className="rounded bg-primary/15 px-1.5 py-0.5 text-primary">
                      {snap.activeChip.replace("_", " ")}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-2 py-2 text-center font-mono text-rose-500">
                  {snap.hitCost > 0 ? `-${snap.hitCost}` : "0"}
                </td>
                <td className="px-2 py-2 text-right font-mono">£{(snap.bank / 10).toFixed(1)}m</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
