import { useEffect, useMemo, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fdrBadgeClass, getEffectiveDifficulty } from "../lib/fdr";
import type { CustomFdrMap, FdrMode, FixtureOut } from "../types/fpl";
import { CustomFdrModal, type TeamInfo } from "./CustomFdrModal";

interface FixtureTickerProps {
  teams: TeamInfo[];
  fixtures: FixtureOut[];
  startGw: number;
  totalGameweeks: number;
  customFdr: CustomFdrMap;
  fdrMode: FdrMode;
  onChangeFdrMode: (mode: FdrMode) => void;
  onSetCustomFdr: (mode: FdrMode, teamId: number, rating: number) => void;
  onResetCustomFdr: (mode?: FdrMode) => void;
  onModalOpenChange?: (open: boolean) => void;
}

export function FixtureTicker({
  teams,
  fixtures,
  startGw,
  totalGameweeks,
  customFdr,
  fdrMode,
  onChangeFdrMode,
  onSetCustomFdr,
  onResetCustomFdr,
  onModalOpenChange,
}: FixtureTickerProps) {
  const [windowSize, setWindowSize] = useState<number>(6);
  const [sortOrder, setSortOrder] = useState<"easiest" | "hardest">("easiest");
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    onModalOpenChange?.(modalOpen);
  }, [modalOpen, onModalOpenChange]);

  const remainingGws = Math.max(1, totalGameweeks - startGw + 1);
  const presetWindows = useMemo(() => {
    const presets: { size: number; label: string }[] = [];
    for (const size of [3, 6, 10]) {
      if (size < remainingGws) {
        presets.push({ size, label: `Next ${size}` });
      }
    }
    presets.push({ size: remainingGws, label: "Full Season" });
    return presets;
  }, [remainingGws]);
  const effectiveWindowSize = Math.min(windowSize, remainingGws);

  const gws = useMemo(() => {
    const end = Math.min(totalGameweeks, startGw + effectiveWindowSize - 1);
    return Array.from({ length: Math.max(1, end - startGw + 1) }, (_, i) => startGw + i);
  }, [startGw, totalGameweeks, effectiveWindowSize]);

  const rankedTeams = useMemo(() => {
    const rows = teams.map((team) => {
      let sum = 0;
      let count = 0;
      const byGw = new Map<number, FixtureOut[]>();
      for (const gw of gws) byGw.set(gw, []);

      for (const f of fixtures) {
        if (f.gameweek == null || !byGw.has(f.gameweek)) continue;
        if (f.home_team_id === team.id || f.away_team_id === team.id) {
          byGw.get(f.gameweek)!.push(f);
          sum += getEffectiveDifficulty(f, team.id, customFdr, fdrMode);
          count += 1;
        }
      }
      const avg = count > 0 ? sum / count : 3.5;
      return { team, byGw, avg };
    });

    rows.sort((a, b) => (sortOrder === "easiest" ? a.avg - b.avg : b.avg - a.avg));
    return rows;
  }, [teams, fixtures, gws, customFdr, fdrMode, sortOrder]);

  return (
    <div className="space-y-3" aria-label="Fixture Ticker">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {presetWindows.map(({ size, label }) => (
            <Button
              key={size}
              type="button"
              size="xs"
              variant={effectiveWindowSize === size ? "default" : "outline"}
              onClick={() => setWindowSize(size)}
            >
              {label}
            </Button>
          ))}
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => setSortOrder((prev) => (prev === "easiest" ? "hardest" : "easiest"))}
          >
            Sort: {sortOrder === "easiest" ? "Easiest First" : "Hardest First"}
          </Button>
        </div>

        <Button type="button" size="xs" variant="default" onClick={() => setModalOpen(true)}>
          <SlidersHorizontal className="size-3" />
          Customise FDR ({fdrMode})
        </Button>
      </div>

      <div className="max-h-[520px] max-w-full overflow-auto rounded-xl border border-border">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
            <tr>
              <th className="px-2.5 py-2 text-left font-mono">Team</th>
              <th className="px-2 py-2 text-center font-mono">Avg</th>
              {gws.map((gw) => (
                <th key={gw} className="px-1.5 py-2 text-center font-mono">
                  GW{gw}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rankedTeams.map(({ team, byGw, avg }) => (
              <tr key={team.id} className="border-t border-border/60">
                <td className="px-2.5 py-1.5 font-mono font-semibold">{team.shortName}</td>
                <td className="px-2 py-1.5 text-center font-mono text-muted-foreground">
                  {avg.toFixed(2)}
                </td>
                {gws.map((gw) => {
                  const gwFixes = byGw.get(gw) ?? [];
                  if (!gwFixes.length) {
                    return (
                      <td key={gw} className="px-1 py-1 text-center font-mono text-muted-foreground">
                        —
                      </td>
                    );
                  }
                  return (
                    <td key={gw} className="px-1 py-1">
                      <div className="flex flex-col gap-0.5">
                        {gwFixes.map((f) => {
                          const isHome = f.home_team_id === team.id;
                          const opp = isHome ? f.away_team_short : f.home_team_short;
                          const diff = getEffectiveDifficulty(f, team.id, customFdr, fdrMode);
                          return (
                            <span
                              key={f.id}
                              className={`block rounded px-1.5 py-0.5 text-center font-mono text-[10px] font-bold ${fdrBadgeClass(
                                diff
                              )}`}
                            >
                              {opp} ({isHome ? "H" : "A"})
                            </span>
                          );
                        })}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <CustomFdrModal
        open={modalOpen}
        teams={teams}
        customFdr={customFdr}
        mode={fdrMode}
        onChangeMode={onChangeFdrMode}
        onSetRating={onSetCustomFdr}
        onReset={onResetCustomFdr}
        onClose={() => setModalOpen(false)}
      />
    </div>
  );
}
