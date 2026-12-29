import { useEffect, useState } from "react";
import { ArrowLeft, ArrowLeftRight, ArrowRight, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDeadlineCountdown, type DeadlineStatus } from "../lib/deadline";
import { getYellowCardFlag } from "../lib/discipline";
import { fdrBadgeClass, getEffectiveDifficulty } from "../lib/fdr";
import { PlayerAvatar } from "./PlayerAvatar";
import { canSwapPlayers, getPickSellingPrice, type ComputedGwState } from "../state/usePlanStore";
import type {
  CardStatMode,
  CustomFdrMap,
  FdrMode,
  FixtureOut,
  PlayerOut,
  PlayerProjection,
  SquadPick,
} from "../types/fpl";

interface VisualPitchProps {
  gwState: ComputedGwState;
  activeGw: number;
  minGw: number;
  totalGameweeks: number;
  activeDeadlineAt?: string | null;
  playersById: Map<number, PlayerOut>;
  projectionsById: Map<number, PlayerProjection>;
  fixtures: FixtureOut[];
  customFdr: CustomFdrMap;
  fdrMode: FdrMode;
  transferOutId: number | null;
  onChangeGw: (gw: number) => void;
  onSelectTransferOut: (playerId: number | null) => void;
  onSwapPlayers: (aId: number, bId: number) => void;
  onSetCaptain: (captainId: number, viceCaptainId: number) => void;
  onInspectPlayer: (playerId: number) => void;
  onUndoTransfer: () => void;
  hasGwChanges?: boolean;
  onResetGameweek?: () => void;
}

const STAT_CYCLE: CardStatMode[] = ["price", "xp", "ownership"];
const STAT_LABEL: Record<CardStatMode, string> = {
  price: "£",
  xp: "xP",
  ownership: "Own%",
};

const DEADLINE_VALUE_CLASS: Record<DeadlineStatus, string> = {
  upcoming: "text-foreground",
  soon: "text-amber-600 dark:text-amber-400",
  imminent: "text-amber-600 dark:text-amber-400",
  closed: "text-rose-500",
  unknown: "text-muted-foreground",
};

export function VisualPitch({
  gwState,
  activeGw,
  minGw,
  totalGameweeks,
  activeDeadlineAt = null,
  playersById,
  projectionsById,
  fixtures,
  customFdr,
  fdrMode,
  transferOutId,
  onChangeGw,
  onSelectTransferOut,
  onSwapPlayers,
  onSetCaptain: _onSetCaptain,
  onInspectPlayer,
  onUndoTransfer,
  hasGwChanges = false,
  onResetGameweek,
}: VisualPitchProps) {
  const [statMode, setStatMode] = useState<CardStatMode>("price");
  const [swapSourceId, setSwapSourceId] = useState<number | null>(null);
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    setSwapSourceId(null);
    setDraggedId(null);
  }, [activeGw]);

  useEffect(() => {
    const currentNow = Date.now();
    setNowMs(currentNow);
    if (activeDeadlineAt == null || activeDeadlineAt.trim() === "") return;
    const targetMs = Date.parse(activeDeadlineAt);
    if (Number.isNaN(targetMs) || targetMs <= currentNow) return;

    const timerId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => {
      window.clearInterval(timerId);
    };
  }, [activeDeadlineAt]);

  const activeSourceId = draggedId ?? swapSourceId;

  const pendingSellPick =
    transferOutId != null
      ? gwState.picks.find((p) => p.player_id === transferOutId) ?? null
      : null;
  const pendingSellPlayer =
    transferOutId != null ? playersById.get(transferOutId) ?? null : null;
  const pendingSellValue =
    pendingSellPick && pendingSellPlayer
      ? getPickSellingPrice(pendingSellPick, pendingSellPlayer)
      : 0;
  const displayedBank = gwState.bank + pendingSellValue;

  const deadlineDisplay = formatDeadlineCountdown(activeDeadlineAt, nowMs);
  const parsedDeadlineMs =
    activeDeadlineAt != null && activeDeadlineAt.trim() !== ""
      ? Date.parse(activeDeadlineAt)
      : Number.NaN;
  const deadlineTitle = Number.isNaN(parsedDeadlineMs)
    ? "Deadline unknown"
    : new Date(parsedDeadlineMs).toLocaleString();

  const cycleStat = () => {
    const idx = STAT_CYCLE.indexOf(statMode);
    setStatMode(STAT_CYCLE[(idx + 1) % STAT_CYCLE.length]);
  };

  const sorted = [...gwState.picks].sort((a, b) => a.position_in_squad - b.position_in_squad);
  const starters = sorted.filter((p) => p.position_in_squad <= 11);
  const bench = sorted.filter((p) => p.position_in_squad > 11);

  const byPos = {
    GKP: starters.filter((p) => playersById.get(p.player_id)?.position === "GKP"),
    DEF: starters.filter((p) => playersById.get(p.player_id)?.position === "DEF"),
    MID: starters.filter((p) => playersById.get(p.player_id)?.position === "MID"),
    FWD: starters.filter((p) => playersById.get(p.player_id)?.position === "FWD"),
  };

  // Compute live GW xP from projections (preserve missing projections as null)
  const hasStarterProj = starters.some(
    (pick) => projectionsById.get(pick.player_id)?.expected_points != null
  );
  const xiXp = hasStarterProj
    ? starters.reduce((sum, pick) => {
        const xp = projectionsById.get(pick.player_id)?.expected_points;
        if (xp == null) return sum;
        const mult = pick.is_captain ? (gwState.activeChip === "triple_captain" ? 3 : 2) : 1;
        return sum + xp * mult;
      }, 0)
    : null;

  const hasBenchProj = bench.some(
    (pick) => projectionsById.get(pick.player_id)?.expected_points != null
  );
  const benchXp = hasBenchProj
    ? bench.reduce((sum, pick) => {
        const xp = projectionsById.get(pick.player_id)?.expected_points;
        return xp != null ? sum + xp : sum;
      }, 0)
    : null;

  const totalGwXp =
    gwState.activeChip === "bench_boost"
      ? xiXp != null || benchXp != null
        ? (xiXp ?? 0) + (benchXp ?? 0)
        : null
      : xiXp;

  const getCardFixtures = (teamId: number) => {
    const teamFixes = fixtures
      .filter(
        (f) =>
          (f.home_team_id === teamId || f.away_team_id === teamId) &&
          f.gameweek != null &&
          f.gameweek >= activeGw
      )
      .sort((a, b) => (a.gameweek ?? 99) - (b.gameweek ?? 99));

    const currentGwFixtures = teamFixes.filter((f) => f.gameweek === activeGw);
    const next3Fixtures = teamFixes.filter((f) => (f.gameweek ?? 0) > activeGw).slice(0, 3);
    return { currentGwFixtures, next3Fixtures };
  };

  const handleCardClickSwap = (targetId: number) => {
    if (swapSourceId === null) {
      setSwapSourceId(targetId);
      return;
    }
    if (swapSourceId === targetId) {
      setSwapSourceId(null);
      return;
    }
    if (canSwapPlayers(gwState.picks, swapSourceId, targetId, playersById)) {
      onSwapPlayers(swapSourceId, targetId);
    }
    setSwapSourceId(null);
  };

  const renderCard = (pick: SquadPick) => {
    const player = playersById.get(pick.player_id);
    if (!player) return null;
    const proj = projectionsById.get(player.id);
    const { currentGwFixtures, next3Fixtures } = getCardFixtures(player.team_id);
    const yellowFlag = getYellowCardFlag(player.yellow_cards, activeGw);
    const isSuspended = player.availability.toLowerCase() === "s";

    const isTransferTarget = transferOutId === player.id;
    const isSwapSource = activeSourceId === player.id;
    const isValidDrop =
      activeSourceId !== null &&
      activeSourceId !== player.id &&
      canSwapPlayers(gwState.picks, activeSourceId, player.id, playersById);

    const statText =
      statMode === "price"
        ? `£${(player.price / 10).toFixed(1)}`
        : statMode === "xp"
          ? `${proj?.expected_points != null ? proj.expected_points.toFixed(1) : "—"} xP`
          : `${player.selected_by_percent != null ? player.selected_by_percent.toFixed(1) : "—"}%`;

    return (
      <div
        key={player.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", String(player.id));
          setDraggedId(player.id);
        }}
        onDragEnd={() => setDraggedId(null)}
        onDragOver={(e) => {
          if (isValidDrop) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          const sourceId = Number(e.dataTransfer.getData("text/plain"));
          if (sourceId && canSwapPlayers(gwState.picks, sourceId, player.id, playersById)) {
            onSwapPlayers(sourceId, player.id);
          }
          setDraggedId(null);
          setSwapSourceId(null);
        }}
        className={`group relative flex w-[104px] flex-col items-center rounded-xl transition-colors sm:w-[114px] ${
          isTransferTarget
            ? "ring-2 ring-rose-500 bg-rose-500/15"
            : isValidDrop
              ? "ring-2 ring-emerald-400 bg-emerald-400/15"
              : isSwapSource
                ? "ring-2 ring-primary bg-primary/15"
                : ""
        }`}
      >
        {/* Frameless PNG Cutout Hero Area (zero grey side-box) */}
        <div className="relative flex w-full items-end justify-center pt-1">
          {/* Top-left subtle Swap action */}
          <button
            type="button"
            title="Substitute (drag or click another highlighted player)"
            aria-label={`Substitute ${player.web_name}`}
            onClick={() => handleCardClickSwap(player.id)}
            className={`absolute left-0.5 top-0.5 z-20 rounded-full p-1 transition-opacity ${
              isSwapSource
                ? "bg-primary text-primary-foreground opacity-100"
                : "bg-slate-950/75 text-slate-200 opacity-75 hover:bg-primary hover:text-white group-hover:opacity-100"
            }`}
          >
            <ArrowLeftRight className="size-3" />
          </button>

          {/* Top-right subtle Transfer Out action */}
          <button
            type="button"
            title="Transfer out"
            aria-label={`Transfer out ${player.web_name}`}
            onClick={() => {
              setSwapSourceId(null);
              onSelectTransferOut(isTransferTarget ? null : player.id);
            }}
            className={`absolute right-0.5 top-0.5 z-20 rounded-full p-1 transition-opacity ${
              isTransferTarget
                ? "bg-rose-600 text-white opacity-100"
                : "bg-slate-950/75 text-slate-200 opacity-75 hover:bg-rose-600 hover:text-white group-hover:opacity-100"
            }`}
          >
            <X className="size-3" />
          </button>

          {/* Clickable PNG Cutout Portrait + Floating C/VC Bubble */}
          <button
            type="button"
            aria-label={`Inspect ${player.web_name}`}
            onClick={() => {
              if (swapSourceId !== null) {
                handleCardClickSwap(player.id);
              } else {
                onInspectPlayer(player.id);
              }
            }}
            className="relative flex flex-col items-center focus:outline-none"
          >
            <PlayerAvatar player={player} size="md" variant="cutout" />

            {/* FPL-style suspension / yellow-card accumulation flag */}
            {isSuspended ? (
              <span
                title="Suspended"
                aria-label={`${player.web_name} suspended`}
                className="absolute left-0 top-6 z-20 flex h-5 min-w-4 items-center justify-center rounded-[3px] bg-rose-600 px-1 font-mono text-[9px] font-black text-white shadow-md ring-2 ring-[#0f2922]"
              >
                SUS
              </span>
            ) : yellowFlag ? (
              <span
                title={yellowFlag.label}
                aria-label={yellowFlag.label}
                className="absolute left-0 top-6 z-20 flex h-5 min-w-4 items-center justify-center rounded-[3px] bg-amber-400 px-1 font-mono text-[10px] font-black text-slate-950 shadow-md ring-2 ring-[#0f2922]"
              >
                {yellowFlag.yellowCards}
              </span>
            ) : null}

            {/* Floating C / VC PNG-style bubble — ONLY shown when captained or vice-captained */}
            {pick.is_captain && (
              <span
                title="Captain (2x points)"
                className="absolute right-0 top-6 z-20 flex size-5 items-center justify-center rounded-full bg-amber-400 font-mono text-[10px] font-black text-slate-950 shadow-md ring-2 ring-[#0f2922]"
              >
                C
              </span>
            )}
            {pick.is_vice_captain && (
              <span
                title="Vice-Captain"
                className="absolute right-0 top-6 z-20 flex size-5 items-center justify-center rounded-full bg-slate-100 font-mono text-[9px] font-black text-slate-950 shadow-md ring-2 ring-[#0f2922]"
              >
                VC
              </span>
            )}
          </button>
        </div>

        {/* Tight Nameplate + Full-Width Current Fixture + Next 3 FDR Columns */}
        <button
          type="button"
          onClick={() => {
            if (swapSourceId !== null) {
              handleCardClickSwap(player.id);
            } else {
              onInspectPlayer(player.id);
            }
          }}
          className="w-full overflow-hidden rounded-lg border border-white/12 bg-[#111922]/95 text-center shadow-md"
        >
          <div className="flex items-center justify-between gap-1 bg-[#182330] px-1.5 py-0.5">
            <span className="truncate text-[11px] font-semibold text-white">{player.web_name}</span>
            <span className="shrink-0 font-mono text-[10px] font-semibold text-primary tabular-nums">
              {statText}
            </span>
          </div>

          {/* Current GW Fixture — full width (3 columns wide) */}
          <div className="flex gap-0.5 px-0.5 pt-0.5">
            {currentGwFixtures.length > 0 ? (
              currentGwFixtures.map((f) => {
                const isHome = f.home_team_id === player.team_id;
                const opp = isHome ? f.away_team_short : f.home_team_short;
                const diff = getEffectiveDifficulty(f, player.team_id, customFdr, fdrMode);
                return (
                  <span
                    key={f.id}
                    className={`w-full truncate rounded-[4px] px-1 py-0.5 text-center font-mono text-[10px] font-extrabold tracking-wide ${fdrBadgeClass(
                      diff
                    )}`}
                  >
                    {opp} ({isHome ? "H" : "A"})
                  </span>
                );
              })
            ) : (
              <span className="w-full rounded-[4px] bg-slate-800 px-1 py-0.5 text-center font-mono text-[10px] font-semibold text-slate-400">
                BGW
              </span>
            )}
          </div>

          {/* Next 3 Upcoming Fixtures — 3 columns below */}
          <div className="grid grid-cols-3 gap-0.5 p-0.5">
            {next3Fixtures.length > 0 ? (
              next3Fixtures.map((f) => {
                const isHome = f.home_team_id === player.team_id;
                const opp = isHome ? f.away_team_short : f.home_team_short.toLowerCase();
                const diff = getEffectiveDifficulty(f, player.team_id, customFdr, fdrMode);
                return (
                  <span
                    key={f.id}
                    className={`truncate rounded-[4px] px-0.5 py-0.5 text-center font-mono text-[9px] font-bold ${fdrBadgeClass(
                      diff
                    )}`}
                  >
                    {opp}
                  </span>
                );
              })
            ) : (
              <span className="col-span-3 text-center font-mono text-[9px] text-slate-400">
                —
              </span>
            )}
          </div>
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-3" aria-label="Interactive Pitch">
      {/* Top KPI strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-card px-3 py-2 text-center">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Transfers
          </div>
          <div className="font-mono text-base font-bold">
            {gwState.transfersThisGw.length} /{" "}
            {gwState.activeChip === "wildcard" || gwState.activeChip === "free_hit"
              ? "∞"
              : gwState.freeTransfersAvailable}
          </div>
        </div>
        <div
          className="rounded-xl border border-border bg-card px-3 py-2 text-center"
          title={deadlineTitle}
        >
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Deadline
          </div>
          <div
            className={`font-mono text-base font-bold tabular-nums ${
              DEADLINE_VALUE_CLASS[deadlineDisplay.status]
            }`}
          >
            {deadlineDisplay.text}
          </div>
        </div>
        <div className="rounded-xl border border-border bg-card px-3 py-2 text-center">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Bank
          </div>
          <div
            className={`font-mono text-base font-bold tabular-nums ${
              displayedBank < 0 ? "text-rose-500" : "text-emerald-500"
            }`}
          >
            £{(displayedBank / 10).toFixed(1)}m
          </div>
        </div>
        <div className="rounded-xl border border-border bg-card px-3 py-2 text-center">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            GW{activeGw} xP
          </div>
          <div className="font-mono text-base font-bold text-primary">
            {totalGwXp != null ? totalGwXp.toFixed(1) : "—"}
          </div>
        </div>
      </div>

      {/* GW Stepper + Card Stat Cycler */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-semibold text-muted-foreground">
            GW{activeGw} Lineup
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            aria-label="Previous gameweek"
            disabled={activeGw <= minGw}
            onClick={() => onChangeGw(Math.max(minGw, activeGw - 1))}
          >
            <ArrowLeft className="size-3.5" />
          </Button>
          <select
            aria-label="Select gameweek"
            className="h-7 rounded-md border border-input bg-background px-2 font-mono text-xs font-semibold"
            value={activeGw}
            onChange={(e) => onChangeGw(Number(e.target.value))}
          >
            {Array.from({ length: totalGameweeks - minGw + 1 }, (_, i) => minGw + i).map((gw) => (
              <option key={gw} value={gw}>
                Gameweek {gw}
              </option>
            ))}
          </select>
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            aria-label="Next gameweek"
            disabled={activeGw >= totalGameweeks}
            onClick={() => onChangeGw(Math.min(totalGameweeks, activeGw + 1))}
          >
            <ArrowRight className="size-3.5" />
          </Button>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={cycleStat}
            title="Cycle card stat: Price / xP / Ownership %"
          >
            Stat: {STAT_LABEL[statMode]}
          </Button>
          {gwState.transfersThisGw.length > 0 && (
            <Button type="button" variant="outline" size="xs" onClick={onUndoTransfer}>
              <RotateCcw className="size-3" />
              Undo
            </Button>
          )}
          {(hasGwChanges || gwState.transfersThisGw.length > 0) && onResetGameweek && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              title={`Reset all changes in GW${activeGw} back to original state`}
              onClick={() => {
                setSwapSourceId(null);
                setDraggedId(null);
                onResetGameweek();
              }}
            >
              Reset All
            </Button>
          )}
        </div>
      </div>

      {/* Visual Pitch (Tactical Slate low-glare deep-emerald pitch with subtle markings) */}
      <div className="relative overflow-hidden space-y-4 rounded-2xl border border-emerald-500/20 bg-gradient-to-b from-[#0f2922] via-[#0d241e] to-[#0a1c17] p-4 shadow-inner">
        <svg
          aria-hidden="true"
          viewBox="0 0 600 440"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
        >
          <rect x="18" y="16" width="564" height="408" rx="8" fill="none" stroke="#4edea3" strokeWidth="1.5" />
          <line x1="18" y1="220" x2="582" y2="220" stroke="#4edea3" strokeWidth="1.5" />
          <circle cx="300" cy="220" r="52" fill="none" stroke="#4edea3" strokeWidth="1.5" />
          <rect x="175" y="16" width="250" height="72" fill="none" stroke="#4edea3" strokeWidth="1.5" />
          <rect x="175" y="352" width="250" height="72" fill="none" stroke="#4edea3" strokeWidth="1.5" />
        </svg>

        <div className="relative z-10 flex justify-center gap-2.5">{byPos.GKP.map(renderCard)}</div>
        <div className="relative z-10 flex flex-wrap justify-center gap-2.5">{byPos.DEF.map(renderCard)}</div>
        <div className="relative z-10 flex flex-wrap justify-center gap-2.5">{byPos.MID.map(renderCard)}</div>
        <div className="relative z-10 flex flex-wrap justify-center gap-2.5">{byPos.FWD.map(renderCard)}</div>

        {/* Bench Bar */}
        <div className="relative z-10 mt-3 rounded-xl border border-white/10 bg-[#0a1419]/90 p-3">
          <div className="mb-2 flex items-center justify-between font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-300/80">
            <span>Bench (Drag or click ⇅ to substitute)</span>
            <span className="tabular-nums">
              Bench xP: {benchXp != null ? benchXp.toFixed(1) : "—"}
            </span>
          </div>
          <div className="flex flex-wrap justify-center gap-2.5">{bench.map(renderCard)}</div>
        </div>
      </div>
    </div>
  );
}
