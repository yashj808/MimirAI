import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Bookmark,
  CalendarRange,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  MAX_DRAFTS,
  type DraftActionResult,
  type DraftDeleteResult,
  type PlannerDraft,
} from "../lib/drafts";
import type { ComputedGwState, StoredPlannerState } from "../state/usePlanStore";
import type {
  ChipType,
  FdrMode,
  FixtureOut,
  MetaResponse,
  PlanOptimizeResponse,
  PlayerOut,
  PlayerProjection,
  SquadState,
  TransferMove,
  UsedChip,
} from "../types/fpl";
import { ChipsBar } from "./ChipsBar";
import type { TeamInfo } from "./CustomFdrModal";
import { DecisionWorkspace } from "./DecisionWorkspace";
import { DraftsModal } from "./DraftsModal";
import { FixtureTicker } from "./FixtureTicker";
import { SquadSetup } from "./SquadSetup";
import { VisualPitch } from "./VisualPitch";

interface HomeViewProps {
  meta: MetaResponse | null;
  loadingBootstrap: boolean;
  players: PlayerOut[];
  playersById: Map<number, PlayerOut>;
  projectionsById: Map<number, PlayerProjection>;
  fixtures: FixtureOut[];
  teams: TeamInfo[];
  squad: SquadState | null;
  entryId: number | null;
  entryName: string;
  gwState: ComputedGwState | null;
  planState: StoredPlannerState;
  drafts: PlannerDraft[];
  activeDraft: PlannerDraft | null;
  isActiveDraftDirty: boolean;
  activeGw: number;
  baseGw: number;
  activeDeadlineAt?: string | null;
  transferOutId: number | null;
  fdrMode: FdrMode;
  optStartGw: number;
  optEndGw: number;
  maxTransfers: number;
  optimizing: boolean;
  optimizeResult: PlanOptimizeResponse | null;
  onSquadReady: (
    squad: SquadState,
    entryName: string,
    entryId: number | null,
    usedChips?: UsedChip[]
  ) => void;
  onClearSquad: () => void;
  onSaveDraft: (name: string) => DraftActionResult;
  onOverwriteDraft: (draftId: string, name?: string) => DraftActionResult;
  onRenameDraft: (draftId: string, newName: string) => DraftActionResult;
  onLoadDraft: (draftId: string) => DraftActionResult;
  onDeleteDraft: (draftId: string) => DraftDeleteResult;
  onChangeGw: (gw: number) => void;
  onSelectTransferOut: (playerId: number | null) => void;
  onSelectTransferIn: (inPlayerId: number) => void;
  onSwapPlayers: (aId: number, bId: number) => void;
  onSetCaptain: (captainId: number, viceCaptainId: number) => void;
  onUndoTransfer: () => void;
  onResetGameweek: () => void;
  onToggleChip: (gw: number, chip: ChipType) => void;
  onChangeFdrMode: (mode: FdrMode) => void;
  onSetCustomFdr: (mode: FdrMode, teamId: number, rating: number) => void;
  onResetCustomFdr: (mode?: FdrMode) => void;
  onToggleWatchlist: (playerId: number) => void;
  onInspectPlayer: (playerId: number) => void;
  onChangeOptRange: (start: number, end: number) => void;
  onChangeMaxTransfers: (max: number) => void;
  onOptimize: () => void;
  onApplyPlan: (transfers: TransferMove[]) => void;
}

export function HomeView({
  meta,
  loadingBootstrap,
  players,
  playersById,
  projectionsById,
  fixtures,
  teams,
  squad,
  entryId,
  entryName,
  gwState,
  planState,
  drafts,
  activeDraft,
  isActiveDraftDirty,
  activeGw,
  baseGw,
  activeDeadlineAt = null,
  transferOutId,
  fdrMode,
  optStartGw,
  optEndGw,
  maxTransfers,
  optimizing,
  optimizeResult,
  onSquadReady,
  onClearSquad,
  onSaveDraft,
  onOverwriteDraft,
  onRenameDraft,
  onLoadDraft,
  onDeleteDraft,
  onChangeGw,
  onSelectTransferOut,
  onSelectTransferIn,
  onSwapPlayers,
  onSetCaptain,
  onUndoTransfer,
  onResetGameweek,
  onToggleChip,
  onChangeFdrMode,
  onSetCustomFdr,
  onResetCustomFdr,
  onToggleWatchlist,
  onInspectPlayer,
  onChangeOptRange,
  onChangeMaxTransfers,
  onOptimize,
  onApplyPlan,
}: HomeViewProps) {
  const [showSwitcher, setShowSwitcher] = useState(false);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [draftModalInitialError, setDraftModalInitialError] = useState<string | null>(null);
  const totalGameweeks = meta?.total_gameweeks ?? 38;
  const hasCustomFdr =
    Object.keys(planState.customFdr[fdrMode] ?? {}).length > 0 ||
    Object.keys(planState.customFdr.overall ?? {}).length > 0;

  const showHomescreen = !squad || showSwitcher;

  const openDraftsModal = (initialError: string | null = null) => {
    setDraftModalInitialError(initialError);
    setDraftsOpen(true);
  };

  const closeDraftsModal = () => {
    setDraftsOpen(false);
    setDraftModalInitialError(null);
  };

  const handleModalLoadDraft = (draftId: string): DraftActionResult => {
    const result = onLoadDraft(draftId);
    if (result.ok) {
      closeDraftsModal();
      setShowSwitcher(false);
    }
    return result;
  };

  let content: ReactNode;

  if (showHomescreen) {
    content = (
      <div className="space-y-5" aria-label="Homescreen">
        <Card className="border-primary/30 bg-gradient-to-br from-primary/10 via-card to-card">
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
                  <CalendarRange className="size-3.5" />
                  Full-Season Planner · GW1–GW{totalGameweeks}
                </div>
                <CardTitle className="text-xl">
                  Load Your FPL Team into the Transfer Planner
                </CardTitle>
                <CardDescription className="max-w-2xl">
                  Enter your public FPL Team ID to import your live 15-man squad, bank, and
                  estimated free transfers, or build a squad manually to plan through GW
                  {totalGameweeks}.
                </CardDescription>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center font-mono text-xs">
                <div className="rounded-lg border border-border bg-card/80 px-3 py-2">
                  <div className="text-[10px] text-muted-foreground">Season</div>
                  <div className="font-semibold text-foreground">{meta?.season ?? "—"}</div>
                </div>
                <div className="rounded-lg border border-border bg-card/80 px-3 py-2">
                  <div className="text-[10px] text-muted-foreground">Current GW</div>
                  <div className="font-semibold text-foreground">
                    {meta?.current_gameweek != null ? `GW${meta.current_gameweek}` : "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-card/80 px-3 py-2">
                  <div className="text-[10px] text-muted-foreground">Next GW</div>
                  <div className="font-semibold text-primary">
                    {meta?.next_gameweek != null ? `GW${meta.next_gameweek}` : "—"}
                  </div>
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-1 flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                <ShieldCheck className="size-4 shrink-0 text-primary" />
                <span>
                  Read-only public FPL data only — no FPL password, login, or session cookie is ever
                  requested or stored. Find your Team ID in the official FPL URL:{" "}
                  <code className="font-mono text-foreground">/entry/&lt;YOUR_ID&gt;/event/...</code>
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openDraftsModal(null)}
              >
                <Bookmark className="size-3.5" />
                Saved Drafts ({drafts.length}/{MAX_DRAFTS})
              </Button>
            </div>
          </CardContent>
        </Card>

        <SquadSetup
          players={players}
          initialEntryId={entryId}
          savedSummary={squad ? { entryName, entryId } : null}
          onResumeSaved={() => setShowSwitcher(false)}
          onClearSaved={() => {
            onClearSquad();
            setShowSwitcher(false);
          }}
          onSquadReady={(newSquad, name, id, usedChips) => {
            setShowSwitcher(false);
            onSquadReady(newSquad, name, id, usedChips);
          }}
        />
      </div>
    );
  } else if (players.length === 0) {
    content = (
      <Card aria-label="Loading squad players">
        <CardContent className="py-8 text-center text-sm text-muted-foreground" role="status">
          {loadingBootstrap
            ? "Loading player pool for your saved squad..."
            : "Waiting for FPL player pool before rendering pitch..."}
        </CardContent>
      </Card>
    );
  } else {
    const missingPicks = squad.picks.filter((p) => !playersById.has(p.player_id));
    if (missingPicks.length > 0 || !gwState) {
      content = (
        <Card className="border-amber-500/60 bg-amber-500/5" role="alert">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-amber-700 dark:text-amber-300">
              <AlertTriangle className="size-4" />
              Saved Squad Needs Refresh
            </CardTitle>
            <CardDescription>
              {missingPicks.length > 0
                ? `${missingPicks.length} player(s) in your saved squad "${entryName}" were not found in the current database snapshot.`
                : "Unable to compute squad state for the selected gameweek."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => setShowSwitcher(true)}>
              Re-import by FPL ID
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onClearSquad}>
              Clear Saved Squad
            </Button>
          </CardContent>
        </Card>
      );
    } else {
      content = (
        <div className="space-y-4">
          {/* Loaded Squad Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Loaded:</span>
              <strong className="text-foreground">{entryName}</strong>
              {entryId != null && (
                <span className="rounded bg-primary/15 px-2 py-0.5 font-mono text-xs font-semibold text-primary">
                  #{entryId}
                </span>
              )}
              <span className="font-mono text-xs text-muted-foreground">
                · Base GW{baseGw}
              </span>
              {activeDraft && (
                <span className="rounded-full bg-primary/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-teal-800 dark:text-primary">
                  Draft: {activeDraft.name}
                </span>
              )}
              {activeDraft && isActiveDraftDirty && (
                <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  Unsaved edits
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {activeDraft && isActiveDraftDirty && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    const res = onOverwriteDraft(activeDraft.id);
                    if (!res.ok) openDraftsModal(res.message);
                  }}
                >
                  <RefreshCw className="size-3" />
                  Update Draft
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => openDraftsModal(null)}
              >
                <Bookmark className="size-3" />
                Drafts ({drafts.length}/{MAX_DRAFTS})
              </Button>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => setShowSwitcher(true)}
              >
                <ArrowLeftRight className="size-3" />
                Switch Team ID
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="text-destructive hover:text-destructive"
                onClick={onClearSquad}
              >
                <Trash2 className="size-3" />
                Clear Squad
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <div className="space-y-3">
              <VisualPitch
                gwState={gwState}
                activeGw={activeGw}
                minGw={baseGw}
                totalGameweeks={totalGameweeks}
                activeDeadlineAt={activeDeadlineAt}
                playersById={playersById}
                projectionsById={projectionsById}
                fixtures={fixtures}
                customFdr={planState.customFdr}
                fdrMode={fdrMode}
                transferOutId={transferOutId}
                onChangeGw={onChangeGw}
                onSelectTransferOut={onSelectTransferOut}
                onSwapPlayers={onSwapPlayers}
                onSetCaptain={onSetCaptain}
                onInspectPlayer={onInspectPlayer}
                onUndoTransfer={onUndoTransfer}
                hasGwChanges={
                  (planState.transfersByGw[activeGw]?.length ?? 0) > 0 ||
                  (planState.swapsByGw[activeGw]?.length ?? 0) > 0 ||
                  planState.captainByGw[activeGw] != null ||
                  planState.chipsByGw[activeGw] != null
                }
                onResetGameweek={onResetGameweek}
              />
              <ChipsBar
                activeGw={activeGw}
                chipsByGw={planState.chipsByGw}
                usedChips={planState.usedChips}
                onToggleChip={onToggleChip}
              />
              <Card aria-label="Dashboard Fixture Difficulty">
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-sm font-semibold">
                      Fixture Difficulty Ratings
                    </CardTitle>
                    <span
                      className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${
                        hasCustomFdr
                          ? "border-primary/35 bg-primary/10 text-teal-700 dark:text-primary"
                          : "border-border bg-muted/60 text-muted-foreground"
                      }`}
                    >
                      {hasCustomFdr ? `Custom FDR (${fdrMode})` : "FPL API FDR (Default)"}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="pt-0">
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
                  />
                </CardContent>
              </Card>
            </div>

            <DecisionWorkspace
              players={players}
              playersById={playersById}
              projectionsById={projectionsById}
              fixtures={fixtures}
              teams={teams}
              activeGw={activeGw}
              baseGw={baseGw}
              totalGameweeks={totalGameweeks}
              gwState={gwState}
              planState={planState}
              transferOutId={transferOutId}
              fdrMode={fdrMode}
              onChangeFdrMode={onChangeFdrMode}
              onSetCustomFdr={onSetCustomFdr}
              onResetCustomFdr={onResetCustomFdr}
              onSelectTransferIn={onSelectTransferIn}
              onCancelTransferOut={() => onSelectTransferOut(null)}
              onToggleWatchlist={onToggleWatchlist}
              onInspectPlayer={onInspectPlayer}
              onSelectGw={onChangeGw}
              optStartGw={optStartGw}
              optEndGw={optEndGw}
              maxTransfers={maxTransfers}
              optimizing={optimizing}
              optimizeResult={optimizeResult}
              onChangeOptRange={onChangeOptRange}
              onChangeMaxTransfers={onChangeMaxTransfers}
              onOptimize={onOptimize}
              onApplyPlan={onApplyPlan}
            />
          </div>
        </div>
      );
    }
  }

  return (
    <>
      {content}
      <DraftsModal
        open={draftsOpen}
        hasSquad={Boolean(squad)}
        drafts={drafts}
        activeDraftId={activeDraft?.id ?? null}
        activeDraft={activeDraft}
        isActiveDraftDirty={isActiveDraftDirty}
        initialError={draftModalInitialError}
        onSaveDraft={onSaveDraft}
        onOverwriteDraft={onOverwriteDraft}
        onRenameDraft={onRenameDraft}
        onLoadDraft={handleModalLoadDraft}
        onDeleteDraft={onDeleteDraft}
        onClose={closeDraftsModal}
      />
    </>
  );
}
