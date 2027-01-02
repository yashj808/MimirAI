import { useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { fdrBadgeClass, getEffectiveDifficulty } from "../lib/fdr";
import type { CustomFdrMap, FdrMode, FixtureOut } from "../types/fpl";
import type { TeamInfo } from "./CustomFdrModal";
import { FixtureTicker } from "./FixtureTicker";

interface FixturesPageProps {
  teams: TeamInfo[];
  fixtures: FixtureOut[];
  defaultStartGw: number;
  totalGameweeks: number;
  customFdr: CustomFdrMap;
  fdrMode: FdrMode;
  loadingBootstrap?: boolean;
  onChangeFdrMode: (mode: FdrMode) => void;
  onSetCustomFdr: (mode: FdrMode, teamId: number, rating: number) => void;
  onResetCustomFdr: (mode?: FdrMode) => void;
  onModalOpenChange?: (open: boolean) => void;
}

export function FixturesPage({
  teams,
  fixtures,
  defaultStartGw,
  totalGameweeks,
  customFdr,
  fdrMode,
  loadingBootstrap = false,
  onChangeFdrMode,
  onSetCustomFdr,
  onResetCustomFdr,
  onModalOpenChange,
}: FixturesPageProps) {
  const [startGw, setStartGw] = useState<number>(() =>
    Math.min(totalGameweeks, Math.max(1, defaultStartGw))
  );
  const [scheduleGwFilter, setScheduleGwFilter] = useState<number | "ALL">(() =>
    Math.min(totalGameweeks, Math.max(1, defaultStartGw))
  );
  const [scheduleTeamFilter, setScheduleTeamFilter] = useState<string>("ALL");

  const filteredSchedule = useMemo(() => {
    return fixtures
      .filter((f) => {
        if (scheduleGwFilter !== "ALL" && f.gameweek !== scheduleGwFilter) return false;
        if (
          scheduleTeamFilter !== "ALL" &&
          f.home_team_short !== scheduleTeamFilter &&
          f.away_team_short !== scheduleTeamFilter
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const gwDiff = (a.gameweek ?? 99) - (b.gameweek ?? 99);
        if (gwDiff !== 0) return gwDiff;
        return (a.kickoff_at ?? "").localeCompare(b.kickoff_at ?? "");
      });
  }, [fixtures, scheduleGwFilter, scheduleTeamFilter]);

  return (
    <div className="min-w-0 space-y-5" aria-label="Full-Season Fixtures Page">
      <Card className="min-w-0">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <CardTitle>Fixtures &amp; Custom FDR Ticker (GW1–GW{totalGameweeks})</CardTitle>
              <CardDescription>
                Analyze fixture swings across the full season and customize 1–5 team difficulty
                ratings ({fdrMode} mode). Changes sync across the Pitch, Players table, and Insights
                Drawer.
              </CardDescription>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium">
              <span>Start GW:</span>
              <select
                aria-label="Ticker start gameweek"
                className="h-8 rounded-lg border border-input bg-background px-2 font-mono text-xs"
                value={startGw}
                onChange={(e) => setStartGw(Number(e.target.value))}
              >
                {Array.from({ length: totalGameweeks }, (_, i) => i + 1).map((gw) => (
                  <option key={gw} value={gw}>
                    GW{gw}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </CardHeader>
        <CardContent>
          {teams.length === 0 ? (
            loadingBootstrap ? (
              <div
                role="status"
                aria-label="Loading fixtures"
                className="space-y-2.5 py-4"
              >
                <p className="font-mono text-xs text-muted-foreground">
                  Loading full-season teams and fixtures...
                </p>
                <div className="h-8 animate-pulse rounded-lg bg-muted/60" />
                <div className="h-8 animate-pulse rounded-lg bg-muted/40" />
                <div className="h-8 animate-pulse rounded-lg bg-muted/30" />
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No teams or fixtures loaded yet.
              </p>
            )
          ) : (
            <FixtureTicker
              teams={teams}
              fixtures={fixtures}
              startGw={startGw}
              totalGameweeks={totalGameweeks}
              customFdr={customFdr}
              fdrMode={fdrMode}
              onChangeFdrMode={onChangeFdrMode}
              onSetCustomFdr={onSetCustomFdr}
              onResetCustomFdr={onResetCustomFdr}
              onModalOpenChange={onModalOpenChange}
            />
          )}
        </CardContent>
      </Card>

      <Card className="min-w-0">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">Gameweek Fixture Schedule</CardTitle>
              <CardDescription>
                Effective difficulty badges reflect your active Custom FDR ({fdrMode}) overrides.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter schedule by gameweek"
                className="h-8 rounded-lg border border-input bg-background px-2 font-mono text-xs"
                value={scheduleGwFilter}
                onChange={(e) =>
                  setScheduleGwFilter(
                    e.target.value === "ALL" ? "ALL" : Number(e.target.value)
                  )
                }
              >
                <option value="ALL">All GWs (1–{totalGameweeks})</option>
                {Array.from({ length: totalGameweeks }, (_, i) => i + 1).map((gw) => (
                  <option key={gw} value={gw}>
                    GW{gw}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter schedule by team"
                className="h-8 rounded-lg border border-input bg-background px-2 font-mono text-xs"
                value={scheduleTeamFilter}
                onChange={(e) => setScheduleTeamFilter(e.target.value)}
              >
                <option value="ALL">All teams</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.shortName}>
                    {t.shortName}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {filteredSchedule.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No fixtures match the selected filters.
            </p>
          ) : (
            <div className="max-h-[460px] max-w-full overflow-auto rounded-xl border border-border">
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-muted font-mono text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left">GW</th>
                    <th className="px-3 py-2 text-right">Home</th>
                    <th className="px-2 py-2 text-center">Home FDR</th>
                    <th className="px-2 py-2 text-center">Away FDR</th>
                    <th className="px-3 py-2 text-left">Away</th>
                    <th className="px-3 py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSchedule.map((f) => {
                    const homeDiff = getEffectiveDifficulty(f, f.home_team_id, customFdr, fdrMode);
                    const awayDiff = getEffectiveDifficulty(f, f.away_team_id, customFdr, fdrMode);
                    return (
                      <tr key={f.id} className="border-t border-border/60">
                        <td className="px-3 py-2 font-mono font-semibold">
                          {f.gameweek != null ? `GW${f.gameweek}` : "TBD"}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">
                          {f.home_team_short}
                        </td>
                        <td className="px-2 py-2 text-center">
                          <span
                            className={`inline-block rounded px-2 py-0.5 font-mono text-[10px] font-bold ${fdrBadgeClass(
                              homeDiff
                            )}`}
                          >
                            {homeDiff}
                          </span>
                        </td>
                        <td className="px-2 py-2 text-center">
                          <span
                            className={`inline-block rounded px-2 py-0.5 font-mono text-[10px] font-bold ${fdrBadgeClass(
                              awayDiff
                            )}`}
                          >
                            {awayDiff}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold">{f.away_team_short}</td>
                        <td className="px-3 py-2 text-right font-mono text-muted-foreground">
                          {f.finished
                            ? "Finished"
                            : f.kickoff_at
                              ? new Date(f.kickoff_at).toLocaleDateString()
                              : "Scheduled"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
