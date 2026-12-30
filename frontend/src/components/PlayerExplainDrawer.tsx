import { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Shield,
  Sparkles,
  TrendingUp,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiClient } from "../api/client";
import { getYellowCardFlag } from "../lib/discipline";
import { EMPTY_CUSTOM_FDR, fdrBadgeClass, getEffectiveDifficulty } from "../lib/fdr";
import { PlayerAvatar } from "./PlayerAvatar";
import type {
  CustomFdrMap,
  FdrMode,
  FixtureOut,
  MatchupFactor,
  PlayerInsightsResponse,
  PlayerOut,
  PlayerProjection,
  TeamRecordSummary,
  VerdictLabel,
} from "../types/fpl";

export interface PlayerExplainDrawerProps {
  player: PlayerOut | null;
  projection: PlayerProjection | null;
  upcomingFixtures: FixtureOut[];
  activeGw?: number;
  customFdr?: CustomFdrMap;
  fdrMode?: FdrMode;
  canCaptain?: boolean;
  isCaptain?: boolean;
  isViceCaptain?: boolean;
  onMakeCaptain?: () => void;
  onMakeViceCaptain?: () => void;
  onClose: () => void;
}

const COMPONENT_LABELS: Record<string, string> = {
  appearance: "Appearance",
  attacking: "Attacking",
  clean_sheet: "Clean Sheet",
  fixture_adjustment: "Fixture Adj.",
  bonus: "Bonus",
  saves: "Saves",
};

function formatComponentLabel(key: string): string {
  if (COMPONENT_LABELS[key]) return COMPONENT_LABELS[key];
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function getAvailabilityBadge(
  availability: string,
  chance: number | null
): { label: string; className: string } {
  const code = availability.toLowerCase();
  const chanceSuffix = chance != null ? ` · ${chance}%` : "";

  if (code === "a") {
    return {
      label: `Available${chanceSuffix}`,
      className:
        "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    };
  }
  if (code === "d") {
    return {
      label: `Doubtful${chance != null ? ` · ${chance}%` : " · Chance: Unknown"}`,
      className:
        "border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300",
    };
  }
  if (code === "i") {
    return {
      label: `Injured${chanceSuffix}`,
      className:
        "border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-300",
    };
  }
  if (code === "s") {
    return {
      label: `Suspended${chanceSuffix}`,
      className:
        "border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-300",
    };
  }
  if (code === "u" || code === "n") {
    return {
      label: `Unavailable${chanceSuffix}`,
      className:
        "border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-300",
    };
  }
  return {
    label: `Unknown${chanceSuffix}`,
    className: "border-border bg-muted/60 text-muted-foreground",
  };
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function formatDataTimestamp(iso: string | null | undefined): string {
  if (!iso) return "Unknown";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "Unknown";
  return parsed.toLocaleString();
}

function verdictBadgeClass(verdict: VerdictLabel): string {
  switch (verdict) {
    case "Favorable":
      return "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    case "Tough":
      return "border-rose-500/35 bg-rose-500/15 text-rose-700 dark:text-rose-300";
    default:
      return "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300";
  }
}

function formatSignedScore(score: number): string {
  const normalized = Object.is(score, -0) ? 0 : score;
  return `${normalized >= 0 ? "+" : ""}${normalized.toFixed(1)}`;
}

function formatScopeLabel(scope: TeamRecordSummary["venue_scope"]): string {
  switch (scope) {
    case "home":
      return "Home";
    case "away":
      return "Away";
    default:
      return "Overall";
  }
}

function renderTeamRecordCard(record: TeamRecordSummary) {
  const useVenue = record.venue_played > 0;
  const scopeLabel = useVenue
    ? formatScopeLabel(record.venue_scope)
    : record.played > 0
      ? "Overall"
      : formatScopeLabel(record.venue_scope);
  const gp = useVenue ? record.venue_played : record.played;
  const wins = useVenue ? record.venue_wins : record.wins;
  const draws = useVenue ? record.venue_draws : record.draws;
  const losses = useVenue ? record.venue_losses : record.losses;
  const gf = useVenue ? record.venue_goals_for : record.goals_for;
  const ga = useVenue ? record.venue_goals_against : record.goals_against;

  return (
    <div className="min-w-0 rounded-lg border border-border/80 bg-background/70 px-3 py-2">
      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate font-mono text-[10px] text-muted-foreground uppercase">
          {record.team_short} ({scopeLabel})
        </span>
        {record.league_position != null && (
          <span className="shrink-0 font-mono text-[10px] font-semibold text-teal-700 tabular-nums dark:text-primary">
            #{record.league_position}
          </span>
        )}
      </div>
      <div className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
        {gp > 0 ? `${wins}W-${draws}D-${losses}L` : "—"}
      </div>
      {(gp > 0 || record.xgc_per_90 != null) && (
        <div className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground tabular-nums">
          {gp > 0
            ? `GF ${(gf / gp).toFixed(1)} · GA ${(ga / gp).toFixed(1)} /g`
            : ""}
          {record.xgc_per_90 != null
            ? `${gp > 0 ? " · " : ""}xGC/90 ${record.xgc_per_90.toFixed(2)}`
            : ""}
        </div>
      )}
    </div>
  );
}

function renderMatchupFactorItem(
  factor: MatchupFactor,
  tone: "pro" | "con",
  idx: number
) {
  const pillClass =
    tone === "pro"
      ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
      : "border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-300";
  const impactText =
    tone === "pro"
      ? `+${Math.abs(factor.impact).toFixed(1)}`
      : factor.impact.toFixed(1);

  return (
    <li key={`${factor.label}-${idx}`} className="min-w-0 space-y-0.5 text-xs">
      <div className="flex items-center gap-1.5">
        <span
          className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${pillClass}`}
        >
          {impactText}
        </span>
        <span className="min-w-0 break-words font-medium text-foreground">
          {factor.label}
        </span>
      </div>
      <p className="break-words text-[11px] leading-snug text-muted-foreground">
        {factor.detail}
      </p>
    </li>
  );
}

export function PlayerExplainDrawer({
  player,
  projection,
  upcomingFixtures,
  activeGw,
  customFdr = EMPTY_CUSTOM_FDR,
  fdrMode = "overall",
  canCaptain = false,
  isCaptain = false,
  isViceCaptain = false,
  onMakeCaptain,
  onMakeViceCaptain,
  onClose,
}: PlayerExplainDrawerProps) {
  const [insights, setInsights] = useState<PlayerInsightsResponse | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [showAllFixtures, setShowAllFixtures] = useState(false);

  const playerId = player?.id ?? null;

  useEffect(() => {
    setShowAllFixtures(false);
  }, [playerId]);

  useEffect(() => {
    if (playerId == null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [playerId, onClose]);

  useEffect(() => {
    setInsights(null);
    setInsightsError(null);

    if (playerId == null) {
      setLoadingInsights(false);
      return;
    }

    let active = true;
    setLoadingInsights(true);

    apiClient
      .getPlayerInsights(playerId, activeGw)
      .then((res) => {
        if (active) setInsights(res);
      })
      .catch((err: unknown) => {
        if (active) {
          setInsights(null);
          setInsightsError(
            err instanceof Error
              ? err.message
              : "Failed to load detailed player insights."
          );
        }
      })
      .finally(() => {
        if (active) setLoadingInsights(false);
      });

    return () => {
      active = false;
    };
  }, [playerId, activeGw]);

  if (!player) return null;

  const effectiveProjection =
    projection && (activeGw == null || projection.gameweek === activeGw)
      ? projection
      : insights?.projection ?? projection ?? null;

  const minGw = activeGw ?? 1;
  const allPlayerFixtures = upcomingFixtures
    .filter(
      (f) =>
        (f.home_team_id === player.team_id || f.away_team_id === player.team_id) &&
        f.gameweek != null &&
        f.gameweek >= minGw
    )
    .sort((a, b) => (a.gameweek ?? 99) - (b.gameweek ?? 99));

  const visibleFixtures = showAllFixtures
    ? allPlayerFixtures
    : allPlayerFixtures.slice(0, 6);

  const hasCustomFixtureOverride = allPlayerFixtures.some((f) => {
    const isHome = f.home_team_id === player.team_id;
    const oppId = isHome ? f.away_team_id : f.home_team_id;
    return (
      customFdr[fdrMode]?.[oppId] != null || customFdr.overall?.[oppId] != null
    );
  });

  const statusBadge = getAvailabilityBadge(
    player.availability,
    player.chance_of_playing_next_round
  );

  const displayGw = activeGw ?? effectiveProjection?.gameweek ?? null;
  const showDistinctWebName =
    player.web_name.trim().toLowerCase() !== player.name.trim().toLowerCase();

  // Safe uncertainty bar bounds
  let rangeLow = 0;
  let rangeHigh = 0;
  let rangeLeftPct = 0;
  let rangeWidthPct = 0;
  let markerPct = 0;
  if (effectiveProjection) {
    const rawLow = Number.isFinite(effectiveProjection.range[0])
      ? effectiveProjection.range[0]
      : 0;
    const rawHigh = Number.isFinite(effectiveProjection.range[1])
      ? effectiveProjection.range[1]
      : rawLow;
    const rawXp = Number.isFinite(effectiveProjection.expected_points)
      ? effectiveProjection.expected_points
      : 0;
    rangeLow = Math.max(0, Math.min(rawLow, rawHigh));
    rangeHigh = Math.max(rangeLow, rawHigh);
    const scaleMax = Math.max(15, rangeHigh * 1.1, rawXp * 1.1, 1);
    rangeLeftPct = clampPct((rangeLow / scaleMax) * 100);
    const rangeRightPct = clampPct((rangeHigh / scaleMax) * 100);
    rangeWidthPct = Math.max(2, rangeRightPct - rangeLeftPct);
    markerPct = clampPct((Math.max(0, rawXp) / scaleMax) * 100);
  }

  // Matchup Context Custom FDR resolution
  const mc = insights?.matchup_context ?? null;
  let mcEffectiveFdr: number | null = mc?.official_fdr ?? null;
  let mcIsCustomFdr = false;
  if (mc) {
    const matchingFixture = allPlayerFixtures.find(
      (f) => f.gameweek === mc.gameweek
    );
    const oppId =
      mc.opponent_id ??
      (matchingFixture
        ? matchingFixture.home_team_id === player.team_id
          ? matchingFixture.away_team_id
          : matchingFixture.home_team_id
        : null);
    const customOverride =
      oppId != null
        ? customFdr[fdrMode]?.[oppId] ?? customFdr.overall?.[oppId]
        : undefined;
    if (customOverride != null) {
      mcEffectiveFdr = customOverride;
      mcIsCustomFdr = true;
    }
  }

  const dataAsOfValue =
    insights?.data_as_of ?? effectiveProjection?.data_as_of ?? null;
  const isGkp = player.position === "GKP";
  const fallbackYellowFlag = getYellowCardFlag(
    player.yellow_cards,
    displayGw ?? 1
  );
  const activeDisciplineBadge =
    insights?.discipline_risk &&
    (insights.discipline_risk.is_one_card_away ||
      insights.discipline_risk.is_threshold_reached)
      ? {
          title: insights.discipline_risk.summary,
          text: `${insights.discipline_risk.yellow_cards} YC · ${
            insights.discipline_risk.is_threshold_reached
              ? `${insights.discipline_risk.ban_matches}-match ban (GW${insights.discipline_risk.cutoff_gameweek})`
              : `1 from ban (GW${insights.discipline_risk.cutoff_gameweek})`
          }`,
        }
      : fallbackYellowFlag
        ? {
            title: fallbackYellowFlag.label,
            text: `${fallbackYellowFlag.yellowCards} YC · ${
              fallbackYellowFlag.isThresholdReached
                ? `${fallbackYellowFlag.banMatches}-match ban (GW${fallbackYellowFlag.cutoffGameweek})`
                : `1 from ban (GW${fallbackYellowFlag.cutoffGameweek})`
            }`,
          }
        : null;

  return (
    <div
      className="fixed inset-0 z-50 !m-0 flex justify-end bg-black/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Player Insights"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-xl flex-col border-l border-border bg-card text-card-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Top Bar */}
        <div className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-border/80 bg-card/95 px-5 py-3 backdrop-blur-sm">
          <div className="flex min-w-0 items-center gap-2">
            <span className="font-mono text-xs font-semibold tracking-wider text-teal-700 uppercase dark:text-primary">
              Player Insights
            </span>
            {displayGw != null && (
              <span className="rounded-md border border-border bg-muted/60 px-2 py-0.5 font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                GW{displayGw}
              </span>
            )}
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            <X className="size-3.5" />
            Close
          </Button>
        </div>

        {/* Unified Single-Scroll Body */}
        <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5">
          {/* 1. Hero Identity & Status Header */}
          <section
            aria-label="Player summary"
            className="rounded-xl border border-border bg-muted/25 p-4"
          >
            <div className="flex items-start gap-3.5">
              <div className="rounded-xl border border-border/80 bg-background/70 p-1.5">
                <PlayerAvatar
                  player={player}
                  mode="face"
                  size="lg"
                  variant="cutout"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md border border-primary/35 bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-teal-700 dark:text-primary">
                    {player.position}
                  </span>
                  <span className="rounded-md border border-border bg-background/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                    {player.team_short_name}
                  </span>
                  <span
                    className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium ${statusBadge.className}`}
                  >
                    {statusBadge.label}
                  </span>
                  {activeDisciplineBadge && (
                    <span
                      className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-700 dark:text-amber-300"
                      title={activeDisciplineBadge.title}
                    >
                      {activeDisciplineBadge.text}
                    </span>
                  )}
                </div>

                <div>
                  <h2 className="truncate text-lg font-semibold leading-snug text-foreground">
                    {player.name}
                  </h2>
                  {showDistinctWebName && (
                    <p className="font-mono text-xs text-muted-foreground">
                      Display name: {player.web_name}
                    </p>
                  )}
                </div>

                {canCaptain && (onMakeCaptain || onMakeViceCaptain) && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {onMakeCaptain && (
                      <Button
                        type="button"
                        size="xs"
                        variant={isCaptain ? "default" : "outline"}
                        onClick={onMakeCaptain}
                      >
                        {isCaptain ? "Captain (C)" : "Make Captain"}
                      </Button>
                    )}
                    {onMakeViceCaptain && (
                      <Button
                        type="button"
                        size="xs"
                        variant={isViceCaptain ? "default" : "outline"}
                        onClick={onMakeViceCaptain}
                      >
                        {isViceCaptain ? "Vice-Captain (VC)" : "Make Vice-Captain"}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 5-Metric Season Snapshot Strip */}
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
              <div className="rounded-lg border border-border/80 bg-background/60 px-2.5 py-2">
                <div className="font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
                  Price
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                  £{(player.price / 10).toFixed(1)}m
                </div>
              </div>
              <div className="rounded-lg border border-border/80 bg-background/60 px-2.5 py-2">
                <div className="font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
                  Selected
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                  {player.selected_by_percent != null
                    ? `${player.selected_by_percent}%`
                    : "Unknown"}
                </div>
              </div>
              <div className="rounded-lg border border-border/80 bg-background/60 px-2.5 py-2">
                <div className="font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
                  Form
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                  {player.form != null ? player.form.toFixed(1) : "Unknown"}
                </div>
              </div>
              <div className="rounded-lg border border-border/80 bg-background/60 px-2.5 py-2">
                <div className="font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
                  Season Pts
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                  {player.total_points}
                </div>
              </div>
              <div className="col-span-2 rounded-lg border border-border/80 bg-background/60 px-2.5 py-2 sm:col-span-1">
                <div className="font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
                  Season Mins
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                  {player.minutes}
                </div>
              </div>
            </div>
          </section>

          {/* 2. Projection & Drivers Spotlight */}
          <section
            aria-label="Projection spotlight"
            className="rounded-xl border border-border bg-card p-4"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles
                  className="size-4 text-teal-700 dark:text-primary"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-semibold">
                  {effectiveProjection
                    ? `GW${effectiveProjection.gameweek} Projected Points`
                    : "Gameweek Projection"}
                </h3>
              </div>
              {effectiveProjection && (
                <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                  <Clock className="size-3" aria-hidden="true" />
                  Expected Minutes: {effectiveProjection.expected_minutes}
                </span>
              )}
            </div>

            {effectiveProjection ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-3xl font-bold tracking-tight text-teal-700 tabular-nums dark:text-primary">
                      {effectiveProjection.expected_points.toFixed(2)}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">
                      xP
                    </span>
                  </div>
                  <div className="font-mono text-xs text-muted-foreground tabular-nums">
                    Range:{" "}
                    <span className="font-semibold text-foreground">
                      {effectiveProjection.range[0].toFixed(1)} –{" "}
                      {effectiveProjection.range[1].toFixed(1)}
                    </span>
                  </div>
                </div>

                {/* Uncertainty Range Bar */}
                <div className="space-y-1.5">
                  <div
                    className="relative h-2.5 w-full overflow-hidden rounded-full border border-border/70 bg-muted/50"
                    aria-label={`Projected range ${effectiveProjection.range[0].toFixed(1)} to ${effectiveProjection.range[1].toFixed(1)}`}
                  >
                    <div
                      className="absolute top-0 bottom-0 rounded-full bg-primary/35"
                      style={{
                        left: `${rangeLeftPct}%`,
                        width: `${rangeWidthPct}%`,
                      }}
                    />
                    <div
                      className="absolute top-0 bottom-0 w-1 -translate-x-1/2 rounded-full bg-primary"
                      style={{ left: `${markerPct}%` }}
                    />
                  </div>
                  <div className="flex justify-between font-mono text-[10px] text-muted-foreground tabular-nums">
                    <span>Floor {effectiveProjection.range[0].toFixed(1)}</span>
                    <span>Projected</span>
                    <span>Ceiling {effectiveProjection.range[1].toFixed(1)}</span>
                  </div>
                </div>

                {/* Component Breakdown Grid */}
                {Object.keys(effectiveProjection.components).length > 0 && (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {Object.entries(effectiveProjection.components).map(
                      ([key, val]) => (
                        <div
                          key={key}
                          className="rounded-lg border border-border/80 bg-muted/30 px-2.5 py-2"
                        >
                          <div className="truncate font-mono text-[10px] text-muted-foreground">
                            {formatComponentLabel(key)}
                          </div>
                          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                            {val != null ? val.toFixed(2) : "—"}
                          </div>
                        </div>
                      )
                    )}
                  </div>
                )}

                {/* Key Drivers List */}
                {effectiveProjection.drivers.length > 0 && (
                  <div className="space-y-1.5 border-t border-border/70 pt-3">
                    <div className="font-mono text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                      Key Drivers
                    </div>
                    <ul className="space-y-1 text-xs text-foreground/90">
                      {effectiveProjection.drivers.map((driver, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span
                            className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary"
                            aria-hidden="true"
                          />
                          <span>{driver}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-xs text-muted-foreground">
                No gameweek projection loaded yet. Select a gameweek or run the
                squad planner to view projected points.
              </p>
            )}
          </section>

          {/* Loading & Non-blocking Error Banners */}
          {loadingInsights && (
            <div
              className="space-y-2 rounded-xl border border-border bg-muted/25 p-4"
              role="status"
            >
              <div className="font-mono text-xs text-muted-foreground">
                Loading recent form &amp; matchup insights...
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="h-12 animate-pulse rounded-lg bg-muted/60" />
                <div className="h-12 animate-pulse rounded-lg bg-muted/60" />
                <div className="h-12 animate-pulse rounded-lg bg-muted/60" />
              </div>
            </div>
          )}

          {insightsError && !loadingInsights && (
            <div
              className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300"
              role="alert"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>Detailed insights unavailable: {insightsError}</span>
            </div>
          )}

          {/* 3. Matchup Context & Next Fixture */}
          {mc && (() => {
            const hasValidStrengths =
              (mc.team_attack_strength ?? 0) > 0 &&
              (mc.opponent_defence_strength ?? 0) > 0;
            const showStrengthMetrics =
              Boolean(mc.strength_data_available || hasValidStrengths) &&
              hasValidStrengths;
            const hasTeamRecords =
              mc.own_team_record != null || mc.opponent_record != null;
            const showProsCons = mc.pros != null || mc.cons != null;
            const prosList = mc.pros ?? [];
            const consList = mc.cons ?? [];

            return (
              <section
                aria-label="Matchup context"
                className="rounded-xl border border-primary/35 bg-primary/5 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Shield
                      className="size-4 shrink-0 text-teal-700 dark:text-primary"
                      aria-hidden="true"
                    />
                    <h3 className="truncate font-mono text-xs font-semibold text-teal-700 dark:text-primary">
                      Matchup Context · GW{mc.gameweek} (
                      {mc.is_home ? "vs" : "@"} {mc.opponent_short})
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {mc.verdict != null && (
                      <span
                        className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${verdictBadgeClass(
                          mc.verdict
                        )}`}
                      >
                        {mc.verdict}
                        {mc.verdict_score != null
                          ? ` (${formatSignedScore(mc.verdict_score)})`
                          : ""}
                      </span>
                    )}
                    {mcEffectiveFdr != null && (
                      <span
                        className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${fdrBadgeClass(
                          mcEffectiveFdr
                        )}`}
                      >
                        FDR {mcEffectiveFdr}
                        {mcIsCustomFdr ? " (Custom)" : ""}
                      </span>
                    )}
                    <span className="rounded-md border border-border bg-background/70 px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                      Official FDR: {mc.official_fdr ?? "—"}
                    </span>
                  </div>
                </div>

                {/* Real Metrics Strip */}
                {showStrengthMetrics ? (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div className="min-w-0 rounded-lg border border-border/80 bg-background/70 px-3 py-2">
                      <div className="font-mono text-[10px] text-muted-foreground uppercase">
                        Team Attack
                      </div>
                      <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                        {mc.team_attack_strength}
                      </div>
                    </div>
                    <div className="min-w-0 rounded-lg border border-border/80 bg-background/70 px-3 py-2">
                      <div className="font-mono text-[10px] text-muted-foreground uppercase">
                        Opp Defence
                      </div>
                      <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                        {mc.opponent_defence_strength}
                      </div>
                    </div>
                  </div>
                ) : hasTeamRecords ? (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {mc.own_team_record ? (
                      renderTeamRecordCard(mc.own_team_record)
                    ) : (
                      <div className="min-w-0 rounded-lg border border-border/80 bg-background/70 px-3 py-2">
                        <div className="font-mono text-[10px] text-muted-foreground uppercase">
                          Venue
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-semibold">
                          {mc.is_home ? "Home" : "Away"}
                        </div>
                      </div>
                    )}
                    {mc.opponent_record ? (
                      renderTeamRecordCard(mc.opponent_record)
                    ) : (
                      <div className="min-w-0 rounded-lg border border-border/80 bg-background/70 px-3 py-2">
                        <div className="font-mono text-[10px] text-muted-foreground uppercase">
                          Opponent
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-semibold">
                          {mc.opponent_short}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div className="min-w-0 rounded-lg border border-border/80 bg-background/70 px-3 py-2">
                      <div className="font-mono text-[10px] text-muted-foreground uppercase">
                        Venue
                      </div>
                      <div className="mt-0.5 font-mono text-sm font-semibold">
                        {mc.is_home ? "Home" : "Away"}
                      </div>
                    </div>
                    <div className="min-w-0 rounded-lg border border-border/80 bg-background/70 px-3 py-2">
                      <div className="font-mono text-[10px] text-muted-foreground uppercase">
                        Opponent
                      </div>
                      <div className="mt-0.5 font-mono text-sm font-semibold">
                        {mc.opponent_short}
                      </div>
                    </div>
                  </div>
                )}

                {/* Pros & Cons Grid */}
                {showProsCons && (
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div
                      aria-label="Matchup pros"
                      className="min-w-0 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3"
                    >
                      <div className="font-mono text-[10px] font-semibold tracking-wider text-emerald-700 uppercase dark:text-emerald-300">
                        Pros
                      </div>
                      {prosList.length > 0 ? (
                        <ul className="mt-2 space-y-2">
                          {prosList.map((factor, idx) =>
                            renderMatchupFactorItem(factor, "pro", idx)
                          )}
                        </ul>
                      ) : (
                        <p className="mt-2 text-xs text-muted-foreground">
                          No clear matchup advantages identified.
                        </p>
                      )}
                    </div>

                    <div
                      aria-label="Matchup cons"
                      className="min-w-0 rounded-lg border border-rose-500/25 bg-rose-500/5 p-3"
                    >
                      <div className="font-mono text-[10px] font-semibold tracking-wider text-rose-700 uppercase dark:text-rose-300">
                        Cons
                      </div>
                      {consList.length > 0 ? (
                        <ul className="mt-2 space-y-2">
                          {consList.map((factor, idx) =>
                            renderMatchupFactorItem(factor, "con", idx)
                          )}
                        </ul>
                      ) : (
                        <p className="mt-2 text-xs text-muted-foreground">
                          No major matchup caveats flagged.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Calculated Conclusion Box */}
                <div
                  aria-label="Matchup conclusion"
                  className="mt-3 rounded-lg border border-border/80 bg-background/70 px-3 py-2.5"
                >
                  <div className="font-mono text-[10px] font-semibold tracking-wider text-teal-700 uppercase dark:text-primary">
                    Verdict Conclusion
                  </div>
                  <p className="mt-1 break-words text-xs leading-relaxed text-foreground/90">
                    {mc.conclusion || mc.summary}
                  </p>
                </div>
              </section>
            );
          })()}

          {/* 4. Recent Form & Underlying Metrics */}
          {insights && (
            <section
              aria-label="Recent form and underlying metrics"
              className="space-y-3 rounded-xl border border-border bg-card p-4"
            >
              <div className="flex items-center gap-1.5">
                <Activity
                  className="size-4 text-teal-700 dark:text-primary"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-semibold">
                  Recent Form &amp; Underlying Metrics
                </h3>
              </div>

              {/* 3 Rate Tiles — always rendered when insights exists */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg border border-border/80 bg-muted/30 p-2.5">
                  <div className="font-mono text-[10px] text-muted-foreground uppercase">
                    xG / 90
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-teal-700 tabular-nums dark:text-primary">
                    {insights.xg_per_90 != null
                      ? insights.xg_per_90.toFixed(2)
                      : "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-border/80 bg-muted/30 p-2.5">
                  <div className="font-mono text-[10px] text-muted-foreground uppercase">
                    xA / 90
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-teal-700 tabular-nums dark:text-primary">
                    {insights.xa_per_90 != null
                      ? insights.xa_per_90.toFixed(2)
                      : "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-border/80 bg-muted/30 p-2.5">
                  <div className="font-mono text-[10px] text-muted-foreground uppercase">
                    Avg Mins
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums">
                    {insights.avg_minutes_recent != null
                      ? insights.avg_minutes_recent
                      : "—"}
                  </div>
                </div>
              </div>

              {insights.recent_history.length > 0 ? (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 font-mono text-xs font-medium text-muted-foreground">
                      <TrendingUp className="size-3.5" aria-hidden="true" />
                      <span>
                        Last {insights.recent_history.length} Gameweeks
                      </span>
                    </div>
                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                        <thead className="bg-muted/70 text-muted-foreground">
                          <tr>
                            <th className="px-2.5 py-1.5 text-left">GW</th>
                            <th className="px-2 py-1.5 text-right">Min</th>
                            <th className="px-2 py-1.5 text-right">Pts</th>
                            <th className="px-2 py-1.5 text-right">G/A</th>
                            <th className="px-2 py-1.5 text-right">xG/xA</th>
                            <th className="px-2.5 py-1.5 text-right">
                              {isGkp ? "CS/Sv" : "CS"}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {insights.recent_history.map((h) => {
                            const oppText =
                              h.opponent_short != null
                                ? `${h.is_home === true ? "vs" : h.is_home === false ? "@" : ""}${h.is_home != null ? " " : ""}${h.opponent_short}`
                                : null;
                            return (
                              <tr
                                key={h.gameweek}
                                className="border-t border-border/60"
                              >
                                <td className="px-2.5 py-1.5 text-left">
                                  <span className="font-semibold text-foreground">
                                    GW{h.gameweek}
                                  </span>
                                  {oppText && (
                                    <span className="ml-1.5 text-[10px] text-muted-foreground">
                                      {oppText}
                                    </span>
                                  )}
                                </td>
                                <td className="px-2 py-1.5 text-right">
                                  {h.minutes ?? "—"}
                                </td>
                                <td className="px-2 py-1.5 text-right font-semibold">
                                  {h.points ?? "—"}
                                </td>
                                <td className="px-2 py-1.5 text-right">
                                  {h.goals ?? "—"}/{h.assists ?? "—"}
                                </td>
                                <td className="px-2 py-1.5 text-right text-teal-700 dark:text-primary">
                                  {h.xg != null ? h.xg.toFixed(2) : "—"}/
                                  {h.xa != null ? h.xa.toFixed(2) : "—"}
                                </td>
                                <td className="px-2.5 py-1.5 text-right">
                                  {isGkp
                                    ? `${h.clean_sheets ?? "—"}/${h.saves ?? "—"}`
                                    : h.clean_sheets ?? "—"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
                  No recent gameweek match history recorded yet.
                </p>
              )}
            </section>
          )}

          {/* 5. Upcoming Fixtures & Custom FDR Strip */}
          <section
            aria-label="Upcoming fixtures"
            className="space-y-2.5 rounded-xl border border-border bg-card p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Calendar
                  className="size-4 text-teal-700 dark:text-primary"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-semibold">
                  Upcoming Fixtures · FDR ({fdrMode})
                </h3>
              </div>
              <div className="flex items-center gap-2">
                {hasCustomFixtureOverride && (
                  <span className="rounded-md border border-primary/35 bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-medium text-teal-700 dark:text-primary">
                    Custom FDR active
                  </span>
                )}
                {allPlayerFixtures.length > 6 && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setShowAllFixtures((prev) => !prev)}
                  >
                    {showAllFixtures
                      ? "Show next 6"
                      : `Show all ${allPlayerFixtures.length} (to GW38)`}
                  </Button>
                )}
              </div>
            </div>

            {visibleFixtures.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {visibleFixtures.map((f) => {
                  const isHome = f.home_team_id === player.team_id;
                  const opp = isHome ? f.away_team_short : f.home_team_short;
                  const diff = getEffectiveDifficulty(
                    f,
                    player.team_id,
                    customFdr,
                    fdrMode
                  );
                  return (
                    <span
                      key={f.id}
                      title={`FDR ${diff}`}
                      aria-label={`GW${f.gameweek}: ${isHome ? "vs" : "@"} ${opp}, FDR ${diff}`}
                      className={`rounded-md px-2.5 py-1 font-mono text-xs font-semibold tabular-nums ${fdrBadgeClass(
                        diff
                      )}`}
                    >
                      GW{f.gameweek}: {isHome ? "vs" : "@"} {opp}
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
                No upcoming fixtures scheduled in the current horizon.
              </p>
            )}
          </section>

          {/* 6. Freshness Footer */}
          <footer className="space-y-2 border-t border-border/80 pt-3 pb-1">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-muted-foreground">
              <span>Data as of: {formatDataTimestamp(dataAsOfValue)}</span>
              {insights && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                    insights.is_stale
                      ? "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  {insights.is_stale ? (
                    <>
                      <AlertTriangle className="size-3" aria-hidden="true" />
                      Stale / Cached
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="size-3" aria-hidden="true" />
                      Live Snapshot
                    </>
                  )}
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Projections are statistical estimates, not official FPL advice.
            </p>
          </footer>
        </div>
      </aside>
    </div>
  );
}
