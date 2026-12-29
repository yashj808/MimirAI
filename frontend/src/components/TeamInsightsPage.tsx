import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Shield, Swords } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiClient } from "../api/client";
import { fdrBadgeClass } from "../lib/fdr";
import { TeamBadge } from "./TeamBadge";
import type {
  CustomFdrMap,
  FdrMode,
  TeamFixtureInsight,
  TeamInsightEntry,
  TeamInsightsResponse,
} from "../types/fpl";

interface TeamInsightsPageProps {
  defaultGw?: number | null;
  totalGameweeks: number;
  customFdr: CustomFdrMap;
  fdrMode: FdrMode;
  refreshToken?: number;
}

function clampGw(gw: number, totalGameweeks: number): number {
  const maxGw = Math.max(1, totalGameweeks);
  return Math.min(maxGw, Math.max(1, gw));
}

function resolveEffectiveFdr(
  fix: TeamFixtureInsight,
  customFdr: CustomFdrMap,
  fdrMode: FdrMode
): number | null {
  return customFdr[fdrMode]?.[fix.opponent_id] ?? customFdr.overall?.[fix.opponent_id] ?? fix.fdr;
}

function formatSnapshotTime(dataAsOf: string | null): string {
  if (!dataAsOf) return "No snapshot";
  const parsed = new Date(dataAsOf);
  if (Number.isNaN(parsed.getTime())) return "No snapshot";
  return parsed.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface RankingCardProps {
  title: string;
  metricLabel: string;
  ariaLabel: string;
  mode: "attack" | "defence";
  entries: TeamInsightEntry[];
  customFdr: CustomFdrMap;
  fdrMode: FdrMode;
}

function TeamRankingCard({
  title,
  metricLabel,
  ariaLabel,
  mode,
  entries,
  customFdr,
  fdrMode,
}: RankingCardProps) {
  const Icon = mode === "attack" ? Swords : Shield;

  return (
    <Card aria-label={ariaLabel} className="min-w-0">
      <CardHeader className="border-b border-border/60 pb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
              <Icon aria-hidden="true" className="size-4" />
            </span>
            <CardTitle className="truncate text-base font-semibold">{title}</CardTitle>
          </div>
          <span className="shrink-0 font-mono text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {metricLabel}
          </span>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        <ul className="divide-y divide-border/50">
          {entries.map((entry) => {
            const isBgw = entry.is_blank_gameweek || entry.fixtures.length === 0;
            const metricDisplay =
              mode === "attack"
                ? entry.projected_goals !== null
                  ? entry.projected_goals.toFixed(2)
                  : "—"
                : entry.clean_sheet_pct !== null
                  ? `${entry.clean_sheet_pct.toFixed(1)}%`
                  : "—";

            return (
              <li
                key={entry.team_id}
                className="flex items-center justify-between gap-2.5 px-4 py-2.5 transition-colors hover:bg-muted/35"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span
                    className={`w-6 shrink-0 text-center font-mono text-xs font-semibold tabular-nums ${
                      entry.rank !== null ? "text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {entry.rank !== null ? entry.rank : "—"}
                  </span>

                  <TeamBadge
                    teamCode={entry.team_code}
                    teamName={entry.team_name}
                    teamShortName={entry.team_short_name}
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-foreground">
                        {entry.team_name}
                      </span>
                      {entry.is_double_gameweek && (
                        <span className="shrink-0 rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">
                          DGW
                        </span>
                      )}
                    </div>

                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {isBgw ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                          <span className="rounded border border-border/70 bg-muted/50 px-1.5 py-0.5 text-[10px] font-semibold">
                            BGW
                          </span>
                          <span>No fixture</span>
                        </span>
                      ) : (
                        entry.fixtures.map((fix) => {
                          const effectiveFdr = resolveEffectiveFdr(fix, customFdr, fdrMode);
                          const venuePrefix = fix.is_home ? "vs" : "@";
                          const venueTag = fix.is_home ? "H" : "A";
                          return (
                            <span
                              key={fix.fixture_id}
                              className="inline-flex items-center gap-1 font-mono text-[11px]"
                            >
                              <span className="text-muted-foreground">
                                {venuePrefix} {fix.opponent_short_name} ({venueTag})
                              </span>
                              {effectiveFdr !== null ? (
                                <span
                                  aria-label={`Difficulty ${effectiveFdr}`}
                                  className={`inline-flex min-w-4 items-center justify-center rounded px-1 py-0.5 text-[10px] font-bold leading-none ${fdrBadgeClass(
                                    effectiveFdr
                                  )}`}
                                >
                                  {effectiveFdr}
                                </span>
                              ) : (
                                <span
                                  aria-label="Difficulty unknown"
                                  className="inline-flex min-w-4 items-center justify-center rounded border border-border/70 bg-muted/50 px-1 py-0.5 text-[10px] font-semibold leading-none text-muted-foreground"
                                >
                                  —
                                </span>
                              )}
                            </span>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>

                <span
                  className={`shrink-0 font-mono text-sm font-semibold tabular-nums ${
                    metricDisplay === "—" ? "text-muted-foreground" : "text-primary"
                  }`}
                >
                  {metricDisplay}
                </span>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

export function TeamInsightsPage({
  defaultGw = null,
  totalGameweeks,
  customFdr,
  fdrMode,
  refreshToken = 0,
}: TeamInsightsPageProps) {
  const safeTotalGameweeks = Math.max(1, totalGameweeks);
  const [requestedGw, setRequestedGw] = useState<number | null>(() =>
    defaultGw != null ? clampGw(defaultGw, safeTotalGameweeks) : null
  );
  const [data, setData] = useState<TeamInsightsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCounter, setRetryCounter] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    apiClient
      .getTeamInsights(requestedGw ?? undefined)
      .then((res) => {
        if (!active) return;
        setData(res);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load team insights.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [requestedGw, refreshToken, retryCounter]);

  const effectiveTotalGws = Math.max(1, data?.total_gameweeks ?? safeTotalGameweeks);
  const selectedGw = clampGw(
    requestedGw ?? data?.gameweek ?? defaultGw ?? 1,
    effectiveTotalGws
  );
  const formattedSnapshot = data ? formatSnapshotTime(data.data_as_of) : null;

  return (
    <div className="space-y-4" aria-label="Team Insights Page">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <CardTitle className="text-lg font-semibold">Team Insights</CardTitle>
              <CardDescription>
                Attack and defence rankings for GW{selectedGw}
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {data && (
                <div
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-muted/35 px-2.5 py-1 text-xs"
                  aria-label="Team insights data freshness"
                >
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
                      data.is_stale
                        ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                        : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                    }`}
                  >
                    <span
                      className={`size-1.5 rounded-full ${
                        data.is_stale ? "bg-amber-500" : "bg-emerald-500"
                      }`}
                    />
                    {data.is_stale ? "Stale / Cached" : "Data Fresh"}
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {formattedSnapshot}
                  </span>
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label="Previous gameweek"
                  disabled={selectedGw <= 1}
                  onClick={() => setRequestedGw(Math.max(1, selectedGw - 1))}
                >
                  <ChevronLeft className="size-4" />
                </Button>

                <select
                  aria-label="Select team insights gameweek"
                  className="h-7 rounded-lg border border-input bg-background px-2 font-mono text-xs text-foreground"
                  value={selectedGw}
                  onChange={(e) => setRequestedGw(clampGw(Number(e.target.value), effectiveTotalGws))}
                >
                  {Array.from({ length: effectiveTotalGws }, (_, i) => i + 1).map((gw) => (
                    <option key={gw} value={gw}>
                      GW{gw}
                    </option>
                  ))}
                </select>

                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label="Next gameweek"
                  disabled={selectedGw >= effectiveTotalGws}
                  onClick={() => setRequestedGw(Math.min(effectiveTotalGws, selectedGw + 1))}
                >
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            </div>
          </div>
        </CardHeader>
      </Card>

      {loading && (
        <section
          role="status"
          className="rounded-xl border border-border bg-card px-4 py-6 text-center font-mono text-xs text-muted-foreground"
        >
          Loading team insights for GW{selectedGw}...
        </section>
      )}

      {!loading && error && (
        <section
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <span>{error}</span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => setRetryCounter((c) => c + 1)}
          >
            Retry
          </Button>
        </section>
      )}

      {!loading &&
        !error &&
        data &&
        data.attack_rankings.length === 0 &&
        data.defence_rankings.length === 0 && (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              No team insights available for GW{selectedGw}.
            </CardContent>
          </Card>
        )}

      {!loading &&
        !error &&
        data &&
        (data.attack_rankings.length > 0 || data.defence_rankings.length > 0) && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <TeamRankingCard
              title="Best Attack"
              metricLabel="Projected Goals"
              ariaLabel="Best Attack Rankings"
              mode="attack"
              entries={data.attack_rankings}
              customFdr={customFdr}
              fdrMode={fdrMode}
            />
            <TeamRankingCard
              title="Best Defence"
              metricLabel="Clean Sheet %"
              ariaLabel="Best Defence Rankings"
              mode="defence"
              entries={data.defence_rankings}
              customFdr={customFdr}
              fdrMode={fdrMode}
            />
          </div>
        )}
    </div>
  );
}
