import { useEffect, useMemo, useState } from "react";
import { Info, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getYellowCardFlag } from "../lib/discipline";
import { fdrBadgeClass, getEffectiveDifficulty } from "../lib/fdr";
import { PlayerAvatar } from "./PlayerAvatar";
import type { ComputedGwState, StoredPlannerState } from "../state/usePlanStore";
import type {
  FdrMode,
  FixtureOut,
  PlanOptimizeResponse,
  PlayerOut,
  PlayerProjection,
  Position,
  TransferMove,
} from "../types/fpl";
import type { TeamInfo } from "./CustomFdrModal";
import { FixtureTicker } from "./FixtureTicker";
import { GameweekSummary } from "./GameweekSummary";
import { PlanComparison } from "./PlanComparison";
import { PlannerControls } from "./PlannerControls";

type RightTab = "players" | "ticker" | "summary" | "lab";
type SortKey = "price" | "xp" | "ownership" | "form";

function compareDescNullable(
  a: number | null | undefined,
  b: number | null | undefined
): number {
  const av = a ?? -Infinity;
  const bv = b ?? -Infinity;
  if (av === bv) return 0;
  return bv - av;
}

interface DecisionWorkspaceProps {
  players: PlayerOut[];
  playersById: Map<number, PlayerOut>;
  projectionsById: Map<number, PlayerProjection>;
  fixtures: FixtureOut[];
  teams: TeamInfo[];
  activeGw: number;
  baseGw: number;
  totalGameweeks: number;
  gwState: ComputedGwState;
  planState: StoredPlannerState;
  transferOutId: number | null;
  fdrMode: FdrMode;
  onChangeFdrMode: (mode: FdrMode) => void;
  onSetCustomFdr: (mode: FdrMode, teamId: number, rating: number) => void;
  onResetCustomFdr: (mode?: FdrMode) => void;
  onSelectTransferIn: (inPlayerId: number) => void;
  onCancelTransferOut: () => void;
  onToggleWatchlist: (playerId: number) => void;
  onInspectPlayer: (playerId: number) => void;
  onSelectGw: (gw: number) => void;
  // Transfer Lab (Optimizer) props
  optStartGw: number;
  optEndGw: number;
  maxTransfers: number;
  optimizing: boolean;
  optimizeResult: PlanOptimizeResponse | null;
  onChangeOptRange: (start: number, end: number) => void;
  onChangeMaxTransfers: (max: number) => void;
  onOptimize: () => void;
  onApplyPlan: (transfers: TransferMove[]) => void;
  onModalOpenChange?: (open: boolean) => void;
}

export function DecisionWorkspace({
  players,
  playersById,
  projectionsById,
  fixtures,
  teams,
  activeGw,
  baseGw,
  totalGameweeks,
  gwState,
  planState,
  transferOutId,
  fdrMode,
  onChangeFdrMode,
  onSetCustomFdr,
  onResetCustomFdr,
  onSelectTransferIn,
  onCancelTransferOut,
  onToggleWatchlist,
  onInspectPlayer,
  onSelectGw,
  optStartGw,
  optEndGw,
  maxTransfers,
  optimizing,
  optimizeResult,
  onChangeOptRange,
  onChangeMaxTransfers,
  onOptimize,
  onApplyPlan,
  onModalOpenChange,
}: DecisionWorkspaceProps) {
  const [tab, setTab] = useState<RightTab>("players");
  const [subTab, setSubTab] = useState<"all" | "watchlist">("all");
  const [posFilter, setPosFilter] = useState<Position | "ALL">("ALL");
  const [teamFilter, setTeamFilter] = useState<string>("ALL");
  const [maxPrice, setMaxPrice] = useState<string>("16.0");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("price");

  const transferOutPlayer = transferOutId ? playersById.get(transferOutId) ?? null : null;
  const effectivePos = transferOutPlayer ? transferOutPlayer.position : posFilter;
  const squadIds = useMemo(() => new Set(gwState.picks.map((p) => p.player_id)), [gwState.picks]);

  const maxPriceTrimmed = maxPrice.trim();
  const parsedMaxPrice = maxPriceTrimmed === "" ? null : Number(maxPriceTrimmed);
  const maxPriceError =
    maxPriceTrimmed !== "" &&
    (parsedMaxPrice == null ||
      !Number.isFinite(parsedMaxPrice) ||
      parsedMaxPrice < 3.5 ||
      parsedMaxPrice > 20)
      ? "Max price must be between £3.5m and £20.0m."
      : null;

  const filteredPlayers = useMemo(() => {
    const validMaxPrice =
      parsedMaxPrice != null && Number.isFinite(parsedMaxPrice) && !maxPriceError
        ? parsedMaxPrice
        : 20;
    const maxPriceTenths = Math.round(validMaxPrice * 10);
    return players
      .filter((p) => (subTab === "watchlist" ? planState.watchlistIds.includes(p.id) : true))
      .filter((p) => effectivePos === "ALL" || p.position === effectivePos)
      .filter((p) => teamFilter === "ALL" || p.team_short_name === teamFilter)
      .filter((p) => p.price <= maxPriceTenths)
      .filter(
        (p) =>
          !search.trim() ||
          p.web_name.toLowerCase().includes(search.toLowerCase()) ||
          p.name.toLowerCase().includes(search.toLowerCase()) ||
          p.team_short_name.toLowerCase().includes(search.toLowerCase())
      )
      .sort((a, b) => {
        if (sortBy === "xp") {
          return compareDescNullable(
            projectionsById.get(a.id)?.expected_points,
            projectionsById.get(b.id)?.expected_points
          );
        }
        if (sortBy === "ownership") {
          return compareDescNullable(a.selected_by_percent, b.selected_by_percent);
        }
        if (sortBy === "form") {
          return compareDescNullable(a.form, b.form);
        }
        return b.price - a.price;
      })
      .slice(0, 60);
  }, [
    players,
    subTab,
    planState.watchlistIds,
    effectivePos,
    teamFilter,
    parsedMaxPrice,
    maxPriceError,
    search,
    sortBy,
    projectionsById,
  ]);

  const getNext3 = (teamId: number) =>
    fixtures
      .filter(
        (f) =>
          (f.home_team_id === teamId || f.away_team_id === teamId) &&
          f.gameweek != null &&
          f.gameweek >= activeGw
      )
      .sort((a, b) => (a.gameweek ?? 99) - (b.gameweek ?? 99))
      .slice(0, 3);

  const activeTab: RightTab = transferOutPlayer ? "players" : tab;

  useEffect(() => {
    if (activeTab !== "ticker") {
      onModalOpenChange?.(false);
    }
  }, [activeTab, onModalOpenChange]);

  return (
    <Card className="h-fit min-w-0" aria-label="Decision Workspace">
      <CardContent className="space-y-4 pt-0">
        {/* Top workspace tabs */}
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-muted/60 p-1 sm:grid-cols-4">
          {(
            [
              ["players", "Players"],
              ["ticker", "Ticker"],
              ["summary", "GW Summary"],
              ["lab", "Transfer Lab"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === id
                  ? "bg-card text-primary shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {activeTab === "players" && (
          <div className="space-y-3">
            {transferOutPlayer && (
              <div className="flex items-center justify-between rounded-lg border border-primary/50 bg-primary/10 px-3 py-2 text-xs">
                <span>
                  Transferring out <strong>{transferOutPlayer.web_name}</strong> (
                  {transferOutPlayer.position} · £{(transferOutPlayer.price / 10).toFixed(1)}m).
                  Click any replacement below.
                </span>
                <Button type="button" variant="ghost" size="xs" onClick={onCancelTransferOut}>
                  Cancel
                </Button>
              </div>
            )}

            <div className="flex gap-1.5">
              <Button
                type="button"
                size="xs"
                variant={subTab === "all" ? "default" : "outline"}
                onClick={() => setSubTab("all")}
              >
                Players
              </Button>
              <Button
                type="button"
                size="xs"
                variant={subTab === "watchlist" ? "default" : "outline"}
                onClick={() => setSubTab("watchlist")}
              >
                Watchlist ({planState.watchlistIds.length})
              </Button>
            </div>

            {/* Position pills */}
            <div className="grid grid-cols-5 gap-1">
              {(["ALL", "GKP", "DEF", "MID", "FWD"] as const).map((pos) => (
                <button
                  key={pos}
                  type="button"
                  disabled={Boolean(transferOutPlayer)}
                  onClick={() => setPosFilter(pos)}
                  className={`rounded-md border px-2 py-1 font-mono text-xs font-semibold transition-colors ${
                    effectivePos === pos
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-muted/30 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {pos === "ALL" ? "All" : pos}
                </button>
              ))}
            </div>

            {/* Filter row */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <select
                aria-label="Filter by team"
                className="h-8 rounded-lg border border-input bg-background px-2 text-xs"
                value={teamFilter}
                onChange={(e) => setTeamFilter(e.target.value)}
              >
                <option value="ALL">All teams</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.shortName}>
                    {t.shortName}
                  </option>
                ))}
              </select>
              <Input
                type="number"
                step="0.5"
                min="3.5"
                max="20"
                aria-label="Max price"
                aria-invalid={Boolean(maxPriceError)}
                aria-describedby={maxPriceError ? "workspace-max-price-error" : undefined}
                placeholder="Max £"
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
              />
              <Input
                type="search"
                placeholder="Search player..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                aria-label="Sort players by"
                className="h-8 rounded-lg border border-input bg-background px-2 text-xs"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
              >
                <option value="price">Price (desc)</option>
                <option value="xp">xP GW{activeGw}</option>
                <option value="ownership">Owned %</option>
                <option value="form">Form</option>
              </select>
            </div>

            {maxPriceError && (
              <p id="workspace-max-price-error" className="text-xs text-destructive" role="alert">
                {maxPriceError}
              </p>
            )}

            {/* Player pool table */}
            <div className="max-h-[460px] overflow-auto overscroll-contain rounded-xl border border-border">
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-muted font-mono text-muted-foreground">
                  <tr>
                    <th className="px-2 py-2 text-left">Player</th>
                    <th className="px-2 py-2 text-right">Owned</th>
                    <th className="px-2 py-2 text-right">xP GW{activeGw}</th>
                    <th className="px-2 py-2 text-right">£</th>
                    <th className="px-2 py-2 text-center">Next 3</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPlayers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                        {subTab === "watchlist" && planState.watchlistIds.length === 0
                          ? "Your watchlist is empty. Star players to track them here."
                          : "No players match the current filters."}
                      </td>
                    </tr>
                  ) : (
                    filteredPlayers.map((p) => {
                    const inSquad = squadIds.has(p.id);
                    const watched = planState.watchlistIds.includes(p.id);
                    const xp = projectionsById.get(p.id)?.expected_points ?? null;
                    const next3 = getNext3(p.team_id);

                    return (
                      <tr
                        key={p.id}
                        className={`border-t border-border/60 transition-colors ${
                          transferOutPlayer && !inSquad
                            ? "cursor-pointer hover:bg-primary/10"
                            : "hover:bg-muted/40"
                        } ${inSquad ? "opacity-55" : ""}`}
                        onClick={() => {
                          if (transferOutPlayer && !inSquad) {
                            onSelectTransferIn(p.id);
                          }
                        }}
                      >
                        <td className="px-2 py-1.5">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label={`Inspect ${p.web_name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectPlayer(p.id);
                              }}
                              className="text-muted-foreground hover:text-primary"
                            >
                              <Info className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Watchlist ${p.web_name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleWatchlist(p.id);
                              }}
                              className={watched ? "text-amber-400" : "text-muted-foreground/50 hover:text-amber-400"}
                            >
                              <Star className="size-3.5" fill={watched ? "currentColor" : "none"} />
                            </button>
                            <PlayerAvatar player={p} mode="face" size="sm" />
                            <div>
                              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                                <span>{p.web_name}</span>
                                {p.availability.toLowerCase() === "s" ? (
                                  <span
                                    title="Suspended"
                                    className="rounded bg-rose-500/20 px-1 py-0.5 font-mono text-[9px] font-bold text-rose-600 dark:text-rose-300"
                                  >
                                    SUS
                                  </span>
                                ) : (() => {
                                  const yf = getYellowCardFlag(p.yellow_cards, activeGw);
                                  return yf ? (
                                    <span
                                      title={yf.label}
                                      className="rounded bg-amber-400/90 px-1 py-0.5 font-mono text-[9px] font-bold text-slate-950"
                                    >
                                      {yf.shortLabel}
                                    </span>
                                  ) : null;
                                })()}
                              </div>
                              <div className="font-mono text-[10px] text-muted-foreground">
                                {p.position} · {p.team_short_name}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono">
                          {p.selected_by_percent != null ? `${p.selected_by_percent.toFixed(1)}%` : "—"}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono font-semibold text-primary">
                          {xp != null ? xp.toFixed(1) : "—"}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono">
                          {(p.price / 10).toFixed(1)}
                        </td>
                        <td className="px-2 py-1.5">
                          <div className="flex justify-center gap-0.5">
                            {next3.map((f) => {
                              const isHome = f.home_team_id === p.team_id;
                              const opp = isHome ? f.away_team_short : f.home_team_short.toLowerCase();
                              const diff = getEffectiveDifficulty(
                                f,
                                p.team_id,
                                planState.customFdr,
                                fdrMode
                              );
                              return (
                                <span
                                  key={f.id}
                                  className={`rounded px-1 py-0.5 font-mono text-[9px] font-bold ${fdrBadgeClass(
                                    diff
                                  )}`}
                                >
                                  {opp}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === "ticker" && (
          <FixtureTicker
            teams={teams}
            fixtures={fixtures}
            startGw={activeGw}
            totalGameweeks={totalGameweeks}
            customFdr={planState.customFdr}
            fdrMode={fdrMode}
            onChangeFdrMode={onChangeFdrMode}
            onSetCustomFdr={onSetCustomFdr}
            onResetCustomFdr={onResetCustomFdr}
            onModalOpenChange={onModalOpenChange}
          />
        )}

        {activeTab === "summary" && (
          <GameweekSummary
            state={planState}
            activeGw={activeGw}
            startGw={baseGw}
            totalGameweeks={totalGameweeks}
            playersById={playersById}
            onSelectGw={onSelectGw}
          />
        )}

        {activeTab === "lab" && (
          <div className="space-y-4">
            <PlannerControls
              startGw={optStartGw}
              endGw={optEndGw}
              totalGameweeks={totalGameweeks}
              maxTransfers={maxTransfers}
              optimizing={optimizing}
              onChangeRange={onChangeOptRange}
              onChangeMaxTransfers={onChangeMaxTransfers}
              onOptimize={onOptimize}
            />
            {optimizeResult && (
              <PlanComparison
                result={optimizeResult}
                playersById={playersById}
                onInspectPlayer={onInspectPlayer}
                onApplyPlan={onApplyPlan}
              />
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
