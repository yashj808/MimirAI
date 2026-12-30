import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Info, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiClient } from "../api/client";
import { getYellowCardFlag } from "../lib/discipline";
import { fdrBadgeClass, getEffectiveDifficulty } from "../lib/fdr";
import { PlayerAvatar } from "./PlayerAvatar";
import type {
  CustomFdrMap,
  FdrMode,
  FixtureOut,
  PlayerOut,
  PlayerProjection,
  Position,
} from "../types/fpl";
import type { TeamInfo } from "./CustomFdrModal";

type PlayersSortKey = "price" | "xp" | "ownership" | "form" | "total_points";

const PAGE_SIZE = 50;

function compareDescNullable(
  a: number | null | undefined,
  b: number | null | undefined
): number {
  const av = a ?? -Infinity;
  const bv = b ?? -Infinity;
  if (av === bv) return 0;
  return bv - av;
}

interface PlayersPageProps {
  players: PlayerOut[];
  fixtures: FixtureOut[];
  teams: TeamInfo[];
  defaultGw: number;
  totalGameweeks: number;
  watchlistIds: number[];
  squadPlayerIds?: Set<number>;
  customFdr: CustomFdrMap;
  fdrMode: FdrMode;
  onToggleWatchlist: (playerId: number) => void;
  onInspectPlayer: (playerId: number, gw: number, projection: PlayerProjection | null) => void;
}

export function PlayersPage({
  players,
  fixtures,
  teams,
  defaultGw,
  totalGameweeks,
  watchlistIds,
  squadPlayerIds,
  customFdr,
  fdrMode,
  onToggleWatchlist,
  onInspectPlayer,
}: PlayersPageProps) {
  const [playersGw, setPlayersGw] = useState<number>(() =>
    Math.min(totalGameweeks, Math.max(1, defaultGw))
  );
  const [projections, setProjections] = useState<PlayerProjection[]>([]);
  const [loadingProj, setLoadingProj] = useState(false);

  const [subTab, setSubTab] = useState<"all" | "watchlist">("all");
  const [posFilter, setPosFilter] = useState<Position | "ALL">("ALL");
  const [teamFilter, setTeamFilter] = useState<string>("ALL");
  const [maxPrice, setMaxPrice] = useState<string>("16.0");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<PlayersSortKey>("xp");
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (!players.length) return;
    let active = true;
    setLoadingProj(true);
    apiClient
      .getProjections(playersGw)
      .then((res) => {
        if (active) setProjections(res.projections);
      })
      .catch(() => {
        // Keep previous projections on transient error
      })
      .finally(() => {
        if (active) setLoadingProj(false);
      });
    return () => {
      active = false;
    };
  }, [playersGw, players.length]);

  const projectionsById = useMemo(
    () => new Map(projections.map((p) => [p.player_id, p])),
    [projections]
  );

  const filteredPlayers = useMemo(() => {
    const maxPriceTenths = Math.round((Number(maxPrice) || 20) * 10);
    return players
      .filter((p) => (subTab === "watchlist" ? watchlistIds.includes(p.id) : true))
      .filter((p) => posFilter === "ALL" || p.position === posFilter)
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
        if (sortBy === "total_points") {
          return b.total_points - a.total_points;
        }
        return b.price - a.price;
      });
  }, [
    players,
    subTab,
    watchlistIds,
    posFilter,
    teamFilter,
    maxPrice,
    search,
    sortBy,
    projectionsById,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredPlayers.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pagePlayers = filteredPlayers.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  useEffect(() => {
    setPage(0);
  }, [subTab, posFilter, teamFilter, maxPrice, search, sortBy]);

  const getNext3 = (teamId: number) =>
    fixtures
      .filter(
        (f) =>
          (f.home_team_id === teamId || f.away_team_id === teamId) &&
          f.gameweek != null &&
          f.gameweek >= playersGw
      )
      .sort((a, b) => (a.gameweek ?? 99) - (b.gameweek ?? 99))
      .slice(0, 3);

  return (
    <div className="space-y-4" aria-label="Player Pool & Insights Page">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Player Pool &amp; Projections</CardTitle>
              <CardDescription>
                Explore all {players.length} players across GW1–GW{totalGameweeks}, filter by
                position/team/price, and inspect per-GW projection drivers and Custom FDR ({fdrMode}).
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-xs font-medium">
                <span>Projection GW:</span>
                <select
                  aria-label="Select projection gameweek"
                  className="h-8 rounded-lg border border-input bg-background px-2 font-mono text-xs"
                  value={playersGw}
                  onChange={(e) => setPlayersGw(Number(e.target.value))}
                >
                  {Array.from({ length: totalGameweeks }, (_, i) => i + 1).map((gw) => (
                    <option key={gw} value={gw}>
                      GW{gw}
                    </option>
                  ))}
                </select>
              </label>
              {loadingProj && (
                <span className="font-mono text-xs text-muted-foreground">Updating xP...</span>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5">
              <Button
                type="button"
                size="xs"
                variant={subTab === "all" ? "default" : "outline"}
                onClick={() => setSubTab("all")}
              >
                All Players ({players.length})
              </Button>
              <Button
                type="button"
                size="xs"
                variant={subTab === "watchlist" ? "default" : "outline"}
                onClick={() => setSubTab("watchlist")}
              >
                Watchlist ({watchlistIds.length})
              </Button>
            </div>

            <div className="flex flex-wrap gap-1">
              {(["ALL", "GKP", "DEF", "MID", "FWD"] as const).map((pos) => (
                <button
                  key={pos}
                  type="button"
                  onClick={() => setPosFilter(pos)}
                  className={`rounded-md border px-2.5 py-1 font-mono text-xs font-semibold transition-colors ${
                    posFilter === pos
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-muted/30 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {pos === "ALL" ? "All" : pos}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Input
              type="search"
              aria-label="Search players"
              placeholder="Search player or club..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              aria-label="Filter players by team"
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
              aria-label="Max price in millions"
              placeholder="Max £"
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
            />
            <select
              aria-label="Sort players pool"
              className="h-8 rounded-lg border border-input bg-background px-2 text-xs"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as PlayersSortKey)}
            >
              <option value="xp">Sort: xP GW{playersGw}</option>
              <option value="price">Sort: Price (desc)</option>
              <option value="ownership">Sort: Ownership %</option>
              <option value="form">Sort: Form</option>
              <option value="total_points">Sort: Total Points</option>
            </select>
          </div>

          <div className="overflow-auto rounded-xl border border-border">
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-muted font-mono text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left">Player</th>
                  <th className="px-2 py-2 text-right">Price</th>
                  <th className="px-2 py-2 text-right">xP GW{playersGw}</th>
                  <th className="px-2 py-2 text-right">Form</th>
                  <th className="px-2 py-2 text-right">Pts</th>
                  <th className="px-2 py-2 text-right">Owned</th>
                  <th className="px-3 py-2 text-center">Next 3</th>
                </tr>
              </thead>
              <tbody>
                {pagePlayers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                      No players match the current filters.
                    </td>
                  </tr>
                ) : (
                  pagePlayers.map((p) => {
                    const proj = projectionsById.get(p.id) ?? null;
                    const watched = watchlistIds.includes(p.id);
                    const inSquad = squadPlayerIds?.has(p.id) ?? false;
                    const next3 = getNext3(p.team_id);

                    return (
                      <tr
                        key={p.id}
                        className="cursor-pointer border-t border-border/60 transition-colors hover:bg-muted/40"
                        onClick={() => onInspectPlayer(p.id, playersGw, proj)}
                      >
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              aria-label={`Inspect ${p.web_name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectPlayer(p.id, playersGw, proj);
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
                              className={
                                watched
                                  ? "text-amber-400"
                                  : "text-muted-foreground/50 hover:text-amber-400"
                              }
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
                                  const yf = getYellowCardFlag(p.yellow_cards, playersGw);
                                  return yf ? (
                                    <span
                                      title={yf.label}
                                      className="rounded bg-amber-400/90 px-1 py-0.5 font-mono text-[9px] font-bold text-slate-950"
                                    >
                                      {yf.shortLabel}
                                    </span>
                                  ) : null;
                                })()}
                                {inSquad && (
                                  <span className="rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[9px] text-primary">
                                    IN SQUAD
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[10px] text-muted-foreground">
                                {p.position} · {p.team_short_name}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right font-mono">
                          £{(p.price / 10).toFixed(1)}m
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-semibold text-primary">
                          {proj ? proj.expected_points.toFixed(1) : "—"}
                        </td>
                        <td className="px-2 py-2 text-right font-mono">
                          {p.form != null ? p.form.toFixed(1) : "—"}
                        </td>
                        <td className="px-2 py-2 text-right font-mono">{p.total_points}</td>
                        <td className="px-2 py-2 text-right font-mono">
                          {p.selected_by_percent != null
                            ? `${p.selected_by_percent.toFixed(1)}%`
                            : "—"}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex justify-center gap-1">
                            {next3.map((f) => {
                              const isHome = f.home_team_id === p.team_id;
                              const opp = isHome
                                ? f.away_team_short
                                : f.home_team_short.toLowerCase();
                              const diff = getEffectiveDifficulty(f, p.team_id, customFdr, fdrMode);
                              return (
                                <span
                                  key={f.id}
                                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${fdrBadgeClass(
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

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="font-mono">
              Showing {filteredPlayers.length === 0 ? 0 : safePage * PAGE_SIZE + 1}–
              {Math.min(filteredPlayers.length, (safePage + 1) * PAGE_SIZE)} of{" "}
              {filteredPlayers.length} players
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={safePage <= 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                <ChevronLeft className="size-3.5" />
                Prev
              </Button>
              <span className="px-2 font-mono">
                Page {safePage + 1} / {totalPages}
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              >
                Next
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
