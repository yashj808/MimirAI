import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiClient } from "./api/client";
import { CookieBanner } from "./components/CookieBanner";
import type { TeamInfo } from "./components/CustomFdrModal";
import { FixturesPage } from "./components/FixturesPage";
import { FreshnessBanner } from "./components/FreshnessBanner";
import { HomeView } from "./components/HomeView";
import { MobileStickyCta } from "./components/MobileStickyCta";
import { NotFoundPage } from "./components/NotFoundPage";
import { PlayerExplainDrawer } from "./components/PlayerExplainDrawer";
import { PlayersPage } from "./components/PlayersPage";
import { PrivacyPage } from "./components/PrivacyPage";
import { RecommenderPage } from "./components/RecommenderPage";
import { TeamInsightsPage } from "./components/TeamInsightsPage";
import { DashboardShell } from "./components/watermelon/gridline-dashboard/components/layout/dashboard-shell";
import {
  DashboardLink,
  DashboardNavigationProvider,
  isKnownDashboardRoute,
  useDashboardNavigation,
} from "./components/watermelon/gridline-dashboard/components/navigation";
import { trackEvent, trackPageView, useAnalyticsConsent } from "./lib/analytics";
import type { DraftActionResult } from "./lib/drafts";
import { usePageMetadata } from "./lib/metadata";
import { computeSquadAtGw, usePlanStore } from "./state/usePlanStore";
import type {
  FixtureOut,
  GameweekOut,
  MetaResponse,
  PlanOptimizeResponse,
  PlayerOut,
  PlayerProjection,
  SquadState,
  UsedChip,
} from "./types/fpl";

interface InspectedPlayerState {
  playerId: number;
  gw?: number;
  projection?: PlayerProjection | null;
}

function PlannerWorkspace() {
  const { pathname, navigate } = useDashboardNavigation();
  usePageMetadata(pathname);
  const { consent } = useAnalyticsConsent();

  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [players, setPlayers] = useState<PlayerOut[]>([]);
  const [fixtures, setFixtures] = useState<FixtureOut[]>([]);
  const [gameweeks, setGameweeks] = useState<GameweekOut[]>([]);
  const [projections, setProjections] = useState<PlayerProjection[]>([]);
  const [loadingBootstrap, setLoadingBootstrap] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bootstrapError, setBootstrapError] = useState(false);

  const {
    state: planState,
    squad,
    entryId,
    entryName,
    fdrMode,
    drafts,
    activeDraft,
    isActiveDraftDirty,
    exitedDraftOnLoad,
    setSquad,
    syncUsedChips,
    syncLiveSquad,
    clearSquad,
    addTransfer,
    undoLastTransfer,
    resetGameweek,
    addSwap,
    setCaptain,
    toggleChip,
    toggleWatchlist,
    setCustomFdrRating,
    resetCustomFdr,
    setFdrMode,
    saveDraft,
    overwriteDraft,
    renameDraft,
    loadDraft,
    deleteDraft,
  } = usePlanStore();

  const [activeGw, setActiveGw] = useState(1);
  const [transferOutId, setTransferOutId] = useState<number | null>(null);
  const [optStartGw, setOptStartGw] = useState(1);
  const [optEndGw, setOptEndGw] = useState(38);
  const [maxTransfers, setMaxTransfers] = useState(1);
  const [optimizing, setOptimizing] = useState(false);
  const [optimizeResult, setOptimizeResult] = useState<PlanOptimizeResponse | null>(null);
  const [inspectedState, setInspectedState] = useState<InspectedPlayerState | null>(null);
  const [modalOverlayOpen, setModalOverlayOpen] = useState(false);
  const [focusEntryRequestId, setFocusEntryRequestId] = useState(0);

  useEffect(() => {
    if (consent.status === "accepted") {
      trackPageView(pathname);
    }
  }, [pathname, consent.status]);

  useEffect(() => {
    setModalOverlayOpen(false);
  }, [pathname]);

  const handleSyncSquadFromCta = useCallback(() => {
    trackEvent("cta_click", pathname, {
      cta: "mobile_sticky_sync_squad",
      target: "/",
    });
    if (pathname !== "/") {
      navigate("/");
    }
    setFocusEntryRequestId((n) => n + 1);
  }, [pathname, navigate]);

  const loadBootstrap = useCallback(async () => {
    setLoadingBootstrap(true);
    setBootstrapError(false);
    setError(null);
    try {
      const [metaData, playersData, fixturesData] = await Promise.all([
        apiClient.getMeta(),
        apiClient.getPlayers(),
        apiClient.getFixtures(),
      ]);
      setMeta(metaData);
      setPlayers(playersData.players);
      setFixtures(fixturesData.fixtures);
      setGameweeks(fixturesData.gameweeks ?? []);
      const nextGw = metaData.next_gameweek ?? metaData.current_gameweek ?? 1;
      setActiveGw((prev) => Math.max(nextGw, prev));
      setOptStartGw(nextGw);
      setOptEndGw(metaData.total_gameweeks);
      return metaData;
    } catch (err: unknown) {
      setBootstrapError(true);
      setError(err instanceof Error ? err.message : "Failed to load planner data");
      return null;
    } finally {
      setLoadingBootstrap(false);
    }
  }, []);

  const deadlineSyncedKeyRef = useRef<string | null>(null);
  const startupDepsRef = useRef({
    squad,
    entryId,
    setSquad,
    syncLiveSquad,
    clearSquad,
    exitedDraftOnLoad,
  });
  startupDepsRef.current = {
    squad,
    entryId,
    setSquad,
    syncLiveSquad,
    clearSquad,
    exitedDraftOnLoad,
  };

  useEffect(() => {
    let active = true;
    apiClient
      .getActiveEntry()
      .then((res) => {
        if (!active) return;
        const latest = startupDepsRef.current;
        if (res.has_active_entry && res.entry) {
          if (
            !latest.squad ||
            latest.exitedDraftOnLoad ||
            latest.entryId !== res.entry.entry_id
          ) {
            latest.setSquad(
              res.entry.squad,
              res.entry.entry_name,
              res.start_gameweek,
              res.entry.entry_id,
              res.entry.used_chips ?? []
            );
          } else {
            latest.syncLiveSquad(
              res.entry.squad,
              res.entry.entry_name,
              res.start_gameweek,
              res.entry.entry_id,
              res.entry.used_chips ?? []
            );
          }
          deadlineSyncedKeyRef.current = `${res.entry.entry_id}:${res.start_gameweek}`;
          setActiveGw(res.start_gameweek);
          setTransferOutId(null);
        } else if (!res.has_active_entry && latest.entryId != null) {
          latest.clearSquad();
          setTransferOutId(null);
        }
      })
      .catch(() => {
        // Ignore if backend active-entry endpoint is unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const baseGw = meta?.next_gameweek ?? meta?.current_gameweek ?? planState.baseGw;
  const totalGameweeks = meta?.total_gameweeks ?? 38;
  const clampedActiveGw = Math.min(totalGameweeks, Math.max(baseGw, activeGw));

  // Automatically re-sync live FPL squad whenever a GW deadline advances past stored baseGw
  useEffect(() => {
    if (entryId == null || !players.length || !meta) return;
    const liveBaseGw = meta.next_gameweek ?? meta.current_gameweek;
    if (liveBaseGw == null || planState.baseGw >= liveBaseGw) return;
    const syncKey = `${entryId}:${liveBaseGw}`;
    if (deadlineSyncedKeyRef.current === syncKey) return;
    deadlineSyncedKeyRef.current = syncKey;

    let active = true;
    apiClient
      .getEntrySquad(entryId, undefined, true)
      .then((res) => {
        if (!active) return;
        syncLiveSquad(
          res.squad,
          res.entry_name,
          liveBaseGw,
          res.entry_id,
          res.used_chips ?? []
        );
        setActiveGw(liveBaseGw);
        setTransferOutId(null);
      })
      .catch(() => {
        // Allow retry if upstream was transiently unavailable
        if (deadlineSyncedKeyRef.current === syncKey) {
          deadlineSyncedKeyRef.current = null;
        }
      });
    return () => {
      active = false;
    };
  }, [entryId, players.length, meta, planState.baseGw, syncLiveSquad]);

  // Fetch live per-GW projections whenever the viewed gameweek or player pool changes
  useEffect(() => {
    if (!players.length) return;
    let active = true;
    apiClient
      .getProjections(clampedActiveGw)
      .then((res) => {
        if (active) setProjections(res.projections);
      })
      .catch(() => {
        // Keep previous projections if transient failure
      });
    return () => {
      active = false;
    };
  }, [clampedActiveGw, players.length]);

  const playersById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const projectionsById = useMemo(
    () => new Map(projections.map((p) => [p.player_id, p])),
    [projections]
  );

  const teams: TeamInfo[] = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of players) map.set(p.team_id, p.team_short_name);
    for (const f of fixtures) {
      map.set(f.home_team_id, f.home_team_short);
      map.set(f.away_team_id, f.away_team_short);
    }
    return Array.from(map.entries())
      .map(([id, shortName]) => ({ id, shortName }))
      .sort((a, b) => a.shortName.localeCompare(b.shortName));
  }, [players, fixtures]);

  const gwState = useMemo(
    () => computeSquadAtGw(planState, clampedActiveGw, playersById),
    [planState, clampedActiveGw, playersById]
  );

  const activeDeadlineAt = useMemo(
    () => gameweeks.find((g) => g.number === clampedActiveGw)?.deadline_at ?? null,
    [gameweeks, clampedActiveGw]
  );

  const squadPlayerIds = useMemo(
    () => new Set((gwState?.picks ?? squad?.picks ?? []).map((p) => p.player_id)),
    [gwState?.picks, squad?.picks]
  );

  // Backfill real account used_chips once for previously-saved squads with an entryId
  useEffect(() => {
    if (entryId == null || planState.usedChipsSynced || !players.length) return;
    let active = true;
    apiClient
      .getEntrySquad(entryId)
      .then((res) => {
        if (active) syncUsedChips(res.used_chips ?? []);
      })
      .catch(() => {
        // Leave existing state if upstream unavailable
      });
    return () => {
      active = false;
    };
  }, [entryId, planState.usedChipsSynced, players.length, syncUsedChips]);

  const handleSquadReady = (
    newSquad: SquadState,
    name: string,
    importedEntryId: number | null,
    usedChips: UsedChip[] = []
  ) => {
    const isManual = importedEntryId == null;
    trackEvent(isManual ? "squad_manual_create" : "squad_import", pathname, {
      source: isManual ? "manual" : "fpl_id",
    });
    setSquad(newSquad, name, baseGw, importedEntryId, usedChips);
    setActiveGw(baseGw);
    setTransferOutId(null);
    setOptimizeResult(null);
  };

  const handleClearSquad = () => {
    clearSquad();
    setTransferOutId(null);
    setOptimizeResult(null);
    apiClient.clearActiveEntry().catch(() => {
      // Ignore if backend unavailable
    });
  };

  const handleLoadDraft = (draftId: string): DraftActionResult => {
    const result = loadDraft(draftId);
    if (result.ok) {
      const nextViewGw =
        meta?.next_gameweek ??
        meta?.current_gameweek ??
        result.draft.snapshot.baseGw;
      setActiveGw(
        Math.min(
          totalGameweeks,
          Math.max(nextViewGw, result.draft.snapshot.baseGw)
        )
      );
      setTransferOutId(null);
      setOptimizeResult(null);
      setError(null);
    }
    return result;
  };

  const handleSelectTransferIn = (inPlayerId: number) => {
    if (!transferOutId || !gwState) return;
    addTransfer({
      gameweek: clampedActiveGw,
      out_player_id: transferOutId,
      in_player_id: inPlayerId,
    });
    setTransferOutId(null);
  };

  const handleOptimize = async () => {
    if (!gwState) return;
    setOptimizing(true);
    setBootstrapError(false);
    setError(null);
    try {
      const res = await apiClient.optimizePlans({
        squad: {
          picks: gwState.picks,
          bank: Math.max(0, gwState.bank),
          free_transfers: gwState.freeTransfersAvailable,
        },
        start_gameweek: optStartGw,
        end_gameweek: optEndGw,
        max_transfers_first_gw: maxTransfers,
        locked_player_ids: [],
        excluded_player_ids: [],
        top_k: 5,
        chips: planState.chipsByGw,
      });
      setOptimizeResult(res);
      trackEvent("optimizer_run", pathname, {
        horizon_gws: Math.max(1, optEndGw - optStartGw + 1),
        max_transfers: maxTransfers,
      });
    } catch (err: unknown) {
      setBootstrapError(false);
      setError(err instanceof Error ? err.message : "Optimization failed");
    } finally {
      setOptimizing(false);
    }
  };

  const inspectedPlayer = inspectedState
    ? playersById.get(inspectedState.playerId) ?? null
    : null;
  const inspectedGw = inspectedState?.gw ?? clampedActiveGw;
  const inspectedProjection = inspectedState
    ? inspectedState.projection !== undefined
      ? inspectedState.projection
      : projectionsById.get(inspectedState.playerId) ??
        optimizeResult?.plans[0]?.gameweek_breakdown[0]?.player_projections.find(
          (p) => p.player_id === inspectedState.playerId
        ) ??
        null
    : null;

  const inspectedPick =
    inspectedPlayer && gwState
      ? gwState.picks.find((p) => p.player_id === inspectedPlayer.id) ?? null
      : null;
  const canCaptainInspected = Boolean(inspectedPick && inspectedPick.position_in_squad <= 11);

  const handleDrawerMakeCaptain = () => {
    if (!inspectedPlayer || !gwState) return;
    const starters = gwState.picks.filter((p) => p.position_in_squad <= 11);
    const curCap = starters.find((p) => p.is_captain)?.player_id ?? starters[0]?.player_id;
    const curVice =
      starters.find((p) => p.is_vice_captain && p.player_id !== curCap)?.player_id ??
      starters.find((p) => p.player_id !== inspectedPlayer.id)?.player_id;
    const nextVice =
      curVice === inspectedPlayer.id
        ? (curCap ?? starters.find((p) => p.player_id !== inspectedPlayer.id)?.player_id)
        : curVice;
    if (nextVice && nextVice !== inspectedPlayer.id) {
      setCaptain(clampedActiveGw, inspectedPlayer.id, nextVice);
    }
  };

  const handleDrawerMakeVice = () => {
    if (!inspectedPlayer || !gwState) return;
    const starters = gwState.picks.filter((p) => p.position_in_squad <= 11);
    const curCap = starters.find((p) => p.is_captain)?.player_id ?? starters[0]?.player_id;
    const curVice = starters.find((p) => p.is_vice_captain)?.player_id;
    const nextCap =
      curCap === inspectedPlayer.id
        ? (curVice ?? starters.find((p) => p.player_id !== inspectedPlayer.id)?.player_id)
        : curCap;
    if (nextCap && nextCap !== inspectedPlayer.id) {
      setCaptain(clampedActiveGw, nextCap, inspectedPlayer.id);
    }
  };

  const isPlannerRoute = isKnownDashboardRoute(pathname) && pathname !== "/privacy";

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 p-3 sm:p-5">
      <CookieBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          {isPlannerRoute ? (
            <h1 className="text-xl font-semibold tracking-tight">
              FPL Transfer Planner
            </h1>
          ) : (
            <span className="block text-xl font-semibold tracking-tight">
              FPL Transfer Planner
            </span>
          )}
        </div>
      </div>

      {error && (
        <section
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/50 bg-destructive/10 p-3.5 text-sm text-destructive"
          role="alert"
        >
          <div>
            <strong>Error:</strong> {error}
          </div>
          {bootstrapError && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={loadingBootstrap}
              onClick={() => {
                void loadBootstrap();
              }}
            >
              {loadingBootstrap ? "Retrying..." : "Retry"}
            </Button>
          )}
        </section>
      )}

      {loadingBootstrap && !meta && (
        <section
          className="space-y-2.5 rounded-xl border border-border bg-card px-4 py-3.5"
          role="status"
          aria-label="Loading planner data"
        >
          <p className="font-mono text-xs text-muted-foreground">
            Loading FPL season metadata, player pool, and full-season fixtures...
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="h-8 animate-pulse rounded-lg bg-muted/60" />
            <div className="h-8 animate-pulse rounded-lg bg-muted/45" />
            <div className="h-8 animate-pulse rounded-lg bg-muted/30" />
          </div>
        </section>
      )}

      {pathname === "/recommender" ? (
        <RecommenderPage
          gwState={gwState}
          entryName={entryName}
          activeGw={clampedActiveGw}
          chipsByGw={planState.chipsByGw}
          playersById={playersById}
          onApplyTransfers={(moves) => {
            for (const m of moves) addTransfer(m);
            if (moves.length > 0) setActiveGw(Math.max(baseGw, moves[0].gameweek));
            navigate("/");
          }}
          onInspectPlayer={(playerId, gw) => setInspectedState({ playerId, gw })}
          onNavigateHome={() => navigate("/")}
          onRecommendationSuccess={({ riskProfile, horizonGws }) =>
            trackEvent("recommender_run", pathname, {
              risk_profile: riskProfile,
              horizon_gws: horizonGws,
            })
          }
        />
      ) : pathname === "/fixtures" ? (
        <FixturesPage
          teams={teams}
          fixtures={fixtures}
          defaultStartGw={baseGw}
          totalGameweeks={totalGameweeks}
          customFdr={planState.customFdr}
          fdrMode={fdrMode}
          loadingBootstrap={loadingBootstrap}
          onChangeFdrMode={setFdrMode}
          onSetCustomFdr={setCustomFdrRating}
          onResetCustomFdr={resetCustomFdr}
          onModalOpenChange={setModalOverlayOpen}
        />
      ) : pathname === "/players" ? (
        <PlayersPage
          players={players}
          fixtures={fixtures}
          teams={teams}
          defaultGw={baseGw}
          totalGameweeks={totalGameweeks}
          watchlistIds={planState.watchlistIds}
          squadPlayerIds={squadPlayerIds}
          customFdr={planState.customFdr}
          fdrMode={fdrMode}
          onToggleWatchlist={toggleWatchlist}
          onInspectPlayer={(playerId, gw, projection) =>
            setInspectedState({ playerId, gw, projection })
          }
        />
      ) : pathname === "/team-insights" ? (
        <TeamInsightsPage
          defaultGw={meta ? (meta.next_gameweek ?? meta.current_gameweek ?? planState.baseGw) : null}
          totalGameweeks={totalGameweeks}
          customFdr={planState.customFdr}
          fdrMode={fdrMode}
        />
      ) : pathname === "/privacy" ? (
        <PrivacyPage />
      ) : !isKnownDashboardRoute(pathname) ? (
        <NotFoundPage pathname={pathname} />
      ) : (
        <HomeView
          meta={meta}
          loadingBootstrap={loadingBootstrap}
          players={players}
          playersById={playersById}
          projectionsById={projectionsById}
          fixtures={fixtures}
          teams={teams}
          squad={squad}
          entryId={entryId}
          entryName={entryName}
          gwState={gwState}
          planState={planState}
          drafts={drafts}
          activeDraft={activeDraft}
          isActiveDraftDirty={isActiveDraftDirty}
          activeGw={clampedActiveGw}
          baseGw={baseGw}
          activeDeadlineAt={activeDeadlineAt}
          transferOutId={transferOutId}
          fdrMode={fdrMode}
          optStartGw={optStartGw}
          optEndGw={optEndGw}
          maxTransfers={maxTransfers}
          optimizing={optimizing}
          optimizeResult={optimizeResult}
          onSquadReady={handleSquadReady}
          onClearSquad={handleClearSquad}
          onSaveDraft={saveDraft}
          onOverwriteDraft={overwriteDraft}
          onRenameDraft={renameDraft}
          onLoadDraft={handleLoadDraft}
          onDeleteDraft={deleteDraft}
          onChangeGw={(gw) => {
            setActiveGw(Math.max(baseGw, gw));
            setTransferOutId(null);
          }}
          onSelectTransferOut={setTransferOutId}
          onSelectTransferIn={handleSelectTransferIn}
          onSwapPlayers={(a, b) => addSwap(clampedActiveGw, a, b)}
          onSetCaptain={(capId, viceId) => setCaptain(clampedActiveGw, capId, viceId)}
          onUndoTransfer={() => {
            undoLastTransfer(clampedActiveGw);
            setTransferOutId(null);
          }}
          onResetGameweek={() => {
            resetGameweek(clampedActiveGw);
            setTransferOutId(null);
          }}
          onToggleChip={toggleChip}
          onChangeFdrMode={setFdrMode}
          onSetCustomFdr={setCustomFdrRating}
          onResetCustomFdr={resetCustomFdr}
          onToggleWatchlist={toggleWatchlist}
          onInspectPlayer={(playerId) => setInspectedState({ playerId })}
          onChangeOptRange={(s, e) => {
            setOptStartGw(s);
            setOptEndGw(e);
          }}
          onChangeMaxTransfers={setMaxTransfers}
          onOptimize={handleOptimize}
          onApplyPlan={(moves) => {
            for (const m of moves) addTransfer(m);
            if (moves.length > 0) setActiveGw(Math.max(baseGw, moves[0].gameweek));
          }}
          onOpenRecommender={() => navigate("/recommender")}
          focusEntryRequestId={focusEntryRequestId}
          onCtaClick={(cta, target) =>
            trackEvent("cta_click", pathname, { cta, target })
          }
          onModalOpenChange={setModalOverlayOpen}
        />
      )}

      <PlayerExplainDrawer
        player={inspectedPlayer}
        projection={inspectedProjection}
        upcomingFixtures={fixtures}
        activeGw={inspectedGw}
        customFdr={planState.customFdr}
        fdrMode={fdrMode}
        canCaptain={canCaptainInspected}
        isCaptain={Boolean(inspectedPick?.is_captain)}
        isViceCaptain={Boolean(inspectedPick?.is_vice_captain)}
        onMakeCaptain={handleDrawerMakeCaptain}
        onMakeViceCaptain={handleDrawerMakeVice}
        onClose={() => setInspectedState(null)}
      />

      <MobileStickyCta
        pathname={pathname}
        hasSquad={Boolean(squad)}
        isOverlayOpen={inspectedState != null || modalOverlayOpen}
        onSyncSquad={handleSyncSquadFromCta}
        onOpenRecommender={() => {
          trackEvent("cta_click", pathname, {
            cta: "mobile_sticky_open_recommender",
            target: "/recommender",
          });
          navigate("/recommender");
        }}
      />

      <footer className="flex flex-col items-center justify-between gap-2 border-t border-border/50 pt-3 text-center text-[11px] text-muted-foreground sm:flex-row sm:text-left">
        <div className="flex flex-col items-center gap-1 sm:items-start">
          <p>
            Projections are statistical estimates, not official FPL advice. Read-only public FPL
            data only — no FPL password or login is ever requested.
          </p>
          {meta && <FreshnessBanner meta={meta} compact />}
        </div>
        <DashboardLink
          href="/privacy"
          className="shrink-0 font-medium text-primary underline underline-offset-4 hover:text-primary/80"
        >
          Privacy Policy &amp; Analytics
        </DashboardLink>
      </footer>
    </div>
  );
}

export function App() {
  return (
    <DashboardNavigationProvider>
      <DashboardShell>
        <PlannerWorkspace />
      </DashboardShell>
    </DashboardNavigationProvider>
  );
}

export default App;
