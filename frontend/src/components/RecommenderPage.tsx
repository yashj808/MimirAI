import {
  ArrowRight,
  CheckCircle2,
  PauseCircle,
  RefreshCw,
  Shield,
  Sparkles,
  TrendingUp,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiClient } from "../api/client";
import type { ComputedGwState } from "../state/usePlanStore";
import type {
  ChipType,
  PlayerDeltaSummary,
  PlayerOut,
  RiskProfile,
  TransferMove,
  TransferRecommendResponse,
  WeeklyRecommendation,
} from "../types/fpl";
import { PlayerAvatar } from "./PlayerAvatar";

interface RecommenderPageProps {
  gwState: ComputedGwState | null;
  entryName: string;
  activeGw: number;
  chipsByGw: Record<number, ChipType>;
  playersById: Map<number, PlayerOut>;
  onApplyTransfers: (moves: TransferMove[]) => void;
  onInspectPlayer: (playerId: number, gw?: number) => void;
  onNavigateHome: () => void;
}

const RISK_OPTIONS: { value: RiskProfile; label: string; hint: string; icon: typeof Shield }[] = [
  {
    value: "safe",
    label: "Safe (EO% Shield)",
    hint: "Prioritize high-EO template coverage to protect rank",
    icon: Shield,
  },
  {
    value: "balanced",
    label: "Balanced",
    hint: "Optimize net xP with moderate EO% & form awareness",
    icon: Sparkles,
  },
  {
    value: "differential",
    label: "Differential",
    hint: "Target lower-EO upside picks to chase rank",
    icon: Zap,
  },
];

function formatMoney(tenths: number): string {
  return `£${(tenths / 10).toFixed(1)}m`;
}

function formatSigned(val: number): string {
  return `${val >= 0 ? "+" : ""}${val.toFixed(1)}`;
}

function DeltaRow({
  delta,
  gw,
  playersById,
  onInspectPlayer,
  compact = false,
}: {
  delta: PlayerDeltaSummary;
  gw: number;
  playersById: Map<number, PlayerOut>;
  onInspectPlayer: (playerId: number, gw?: number) => void;
  compact?: boolean;
}) {
  const outPlayer = playersById.get(delta.out_player_id);
  const inPlayer = playersById.get(delta.in_player_id);

  return (
    <div
      className={
        compact
          ? "flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-2"
          : "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-3"
      }
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={() => onInspectPlayer(delta.out_player_id, gw)}
          className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-muted/70"
        >
          {outPlayer && (
            <PlayerAvatar
              player={outPlayer}
              mode="face"
              size={compact ? "sm" : "md"}
              variant="cutout"
            />
          )}
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-400">
              OUT
            </div>
            <div className="truncate text-sm font-semibold">{delta.out_web_name}</div>
            <div className="font-mono text-[11px] text-muted-foreground">
              {outPlayer ? formatMoney(outPlayer.price) : "—"} · EO{" "}
              {delta.out_eo_estimate !== null ? `~${delta.out_eo_estimate.toFixed(1)}%` : "N/A"}
            </div>
          </div>
        </button>

        <ArrowRight className="size-4 shrink-0 text-primary" aria-hidden="true" />

        <button
          type="button"
          onClick={() => onInspectPlayer(delta.in_player_id, gw)}
          className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-muted/70"
        >
          {inPlayer && (
            <PlayerAvatar
              player={inPlayer}
              mode="face"
              size={compact ? "sm" : "md"}
              variant="cutout"
            />
          )}
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
              IN
            </div>
            <div className="truncate text-sm font-semibold">{delta.in_web_name}</div>
            <div className="font-mono text-[11px] text-muted-foreground">
              {inPlayer ? formatMoney(inPlayer.price) : "—"} · EO{" "}
              {delta.in_eo_estimate !== null ? `~${delta.in_eo_estimate.toFixed(1)}%` : "N/A"}
            </div>
          </div>
        </button>
      </div>

      <div className="flex flex-col items-end text-right">
        <span
          className={`rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${
            delta.xp_gain_over_horizon >= 0
              ? "bg-emerald-500/15 text-emerald-400"
              : "bg-rose-500/15 text-rose-400"
          }`}
        >
          {formatSigned(delta.xp_gain_over_horizon)} xP
        </span>
        {!compact && (
          <span className="mt-1 font-mono text-[11px] text-muted-foreground">
            Form {delta.out_form !== null ? delta.out_form.toFixed(1) : "—"} →{" "}
            {delta.in_form !== null ? delta.in_form.toFixed(1) : "—"}
          </span>
        )}
      </div>
    </div>
  );
}

function RoadmapCard({
  step,
  playersById,
  onApplyTransfers,
  onInspectPlayer,
}: {
  step: WeeklyRecommendation;
  playersById: Map<number, PlayerOut>;
  onApplyTransfers: (moves: TransferMove[]) => void;
  onInspectPlayer: (playerId: number, gw?: number) => void;
}) {
  const isTransfer = step.action === "transfer";

  return (
    <article className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs font-semibold text-foreground">
              GW{step.gameweek}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                isTransfer
                  ? "bg-primary/15 text-primary"
                  : "bg-amber-500/15 text-amber-400"
              }`}
            >
              {isTransfer ? (
                <>
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  TRANSFER
                </>
              ) : (
                <>
                  <PauseCircle className="size-3" aria-hidden="true" />
                  ROLL FT
                </>
              )}
            </span>
            {step.hit_cost > 0 && (
              <span className="rounded-full bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-400">
                -{step.hit_cost} hit
              </span>
            )}
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            FT {step.free_transfers_before}→{step.free_transfers_after} · {formatMoney(step.remaining_bank)}
          </span>
        </div>

        {isTransfer && step.player_deltas.length > 0 ? (
          <div className="space-y-2">
            {step.player_deltas.map((delta) => (
              <DeltaRow
                key={`${step.gameweek}-${delta.out_player_id}-${delta.in_player_id}`}
                delta={delta}
                gw={step.gameweek}
                playersById={playersById}
                onInspectPlayer={onInspectPlayer}
                compact
              />
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-xs text-muted-foreground">
            Roll free transfer — keep squad intact and bank{" "}
            <strong className="text-foreground">{step.free_transfers_after} FT</strong> for the next
            gameweek.
          </div>
        )}

        <div className="grid grid-cols-3 gap-2 rounded-lg bg-muted/30 p-2 text-center font-mono text-[11px]">
          <div>
            <div className="text-[10px] uppercase text-muted-foreground">AI xP</div>
            <div className="font-semibold text-foreground">
              {step.expected_points_with_action.toFixed(1)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-muted-foreground">Hold xP</div>
            <div className="text-muted-foreground">{step.expected_points_if_hold.toFixed(1)}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-muted-foreground">GW Delta</div>
            <div
              className={
                step.net_gain_this_gw >= 0
                  ? "font-semibold text-emerald-400"
                  : "font-semibold text-rose-400"
              }
            >
              {formatSigned(step.net_gain_this_gw)}
            </div>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-muted-foreground">
          {step.reasoning[0] ?? step.eo_signal}
        </p>
      </div>

      {isTransfer && step.transfers.length > 0 && (
        <button
          type="button"
          onClick={() => onApplyTransfers(step.transfers)}
          className="w-full rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
        >
          Apply GW{step.gameweek} Move to Planner
        </button>
      )}
    </article>
  );
}

export function RecommenderPage({
  gwState,
  entryName,
  activeGw,
  chipsByGw,
  playersById,
  onApplyTransfers,
  onInspectPlayer,
  onNavigateHome,
}: RecommenderPageProps) {
  const [riskProfile, setRiskProfile] = useState<RiskProfile>("balanced");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TransferRecommendResponse | null>(null);

  const squadSignature = useMemo(() => {
    if (!gwState) return "";
    const pickIds = gwState.picks.map((p) => p.player_id).join(",");
    return `${pickIds}|${gwState.bank}|${gwState.freeTransfersAvailable}|${activeGw}`;
  }, [gwState, activeGw]);

  const fetchRecommendation = useCallback(async () => {
    if (!gwState) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.recommendTransfers({
        squad: {
          picks: gwState.picks,
          bank: Math.max(0, gwState.bank),
          free_transfers: gwState.freeTransfersAvailable,
        },
        start_gameweek: activeGw,
        horizon_gws: 6,
        risk_profile: riskProfile,
        chips: chipsByGw,
      });
      setResult(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to compute transfer recommendation");
    } finally {
      setLoading(false);
    }
  }, [gwState, activeGw, riskProfile, chipsByGw]);

  useEffect(() => {
    if (!squadSignature) {
      setResult(null);
      return;
    }
    fetchRecommendation();
  }, [squadSignature, riskProfile, fetchRecommendation]);

  const chartData = useMemo(() => {
    if (!result) return [];
    return result.next_6gw_roadmap.map((step) => ({
      gw: `GW${step.gameweek}`,
      "AI Plan xP": step.expected_points_with_action,
      "Hold Baseline xP": step.expected_points_if_hold,
      action: step.action,
    }));
  }, [result]);

  const allPlannedTransfers = useMemo(() => {
    if (!result) return [];
    return result.next_6gw_roadmap.flatMap((step) => step.transfers);
  }, [result]);

  if (!gwState) {
    return (
      <section className="rounded-2xl border border-border bg-card p-8 text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-primary/15 text-primary">
          <Sparkles className="size-6" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-lg font-semibold">AI Transfer Recommender</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Load your FPL Team ID or build a 15-man squad first. The recommender evaluates your
          squad&apos;s estimated EO%, form, availability, and upcoming 6 gameweeks to decide whether
          to make a transfer or roll.
        </p>
        <button
          type="button"
          onClick={onNavigateHome}
          className="mt-5 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          Go to Squad Planner
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
      </section>
    );
  }

  const imm = result?.immediate_recommendation ?? null;

  return (
    <div className="space-y-4">
      {/* Header & Strategy Selector */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-base font-semibold tracking-tight">AI Transfer Recommender</h2>
            <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
              {entryName} · GW{activeGw}–GW{Math.min(38, activeGw + 5)}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Decides whether to transfer or roll using estimated EO%, recent form, minutes/flags, and
            6-GW projected points impact.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5"
            role="radiogroup"
            aria-label="EO risk strategy"
          >
            {RISK_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const active = riskProfile === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={opt.hint}
                  onClick={() => setRiskProfile(opt.value)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="size-3.5" aria-hidden="true" />
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={fetchRecommendation}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            {loading ? "Analyzing..." : "Recalculate"}
          </button>
        </div>
      </section>

      {error && (
        <section
          className="rounded-xl border border-destructive/50 bg-destructive/10 p-3.5 text-sm text-destructive"
          role="alert"
        >
          <strong>Recommender Error:</strong> {error}
        </section>
      )}

      {loading && !result && (
        <section
          className="rounded-xl border border-border bg-card p-6 text-center font-mono text-xs text-muted-foreground"
          role="status"
        >
          Evaluating EO% exposure, player stats, and 6-gameweek transfer paths...
        </section>
      )}

      {result && imm && (
        <>
          {/* Immediate Verdict Hero */}
          <section className="rounded-2xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold tracking-wide ${
                      result.primary_decision === "transfer"
                        ? "bg-primary/15 text-primary"
                        : "bg-amber-500/15 text-amber-400"
                    }`}
                  >
                    {result.primary_decision === "transfer" ? (
                      <>
                        <CheckCircle2 className="size-3.5" aria-hidden="true" />
                        GW{result.horizon_start_gw} VERDICT: MAKE TRANSFER
                      </>
                    ) : (
                      <>
                        <PauseCircle className="size-3.5" aria-hidden="true" />
                        GW{result.horizon_start_gw} VERDICT: ROLL FREE TRANSFER
                      </>
                    )}
                  </span>
                  {imm.hit_cost > 0 && (
                    <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-rose-400">
                      -{imm.hit_cost} pt hit
                    </span>
                  )}
                </div>
                <h3 className="text-lg font-semibold leading-snug">{result.headline}</h3>
                <p className="text-xs text-muted-foreground">{imm.eo_signal}</p>
              </div>

              {imm.action === "transfer" && imm.transfers.length > 0 && (
                <button
                  type="button"
                  onClick={() => onApplyTransfers(imm.transfers)}
                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  Apply GW{imm.gameweek} Transfer to Planner
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* KPI Strip */}
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  GW{imm.gameweek} Projected Impact
                </div>
                <div
                  className={`mt-1 font-mono text-lg font-bold ${
                    imm.net_gain_this_gw >= 0 ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  {formatSigned(imm.net_gain_this_gw)} xP
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">
                  {imm.expected_points_with_action.toFixed(1)} vs{" "}
                  {imm.expected_points_if_hold.toFixed(1)} hold
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  6-GW Net Gain vs Hold
                </div>
                <div
                  className={`mt-1 font-mono text-lg font-bold ${
                    result.total_horizon_net_gain_vs_hold >= 0
                      ? "text-emerald-400"
                      : "text-rose-400"
                  }`}
                >
                  {formatSigned(result.total_horizon_net_gain_vs_hold)} xP
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">
                  GW{result.horizon_start_gw}–GW{result.horizon_end_gw} cumulative
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  6-GW Projected Total
                </div>
                <div className="mt-1 font-mono text-lg font-bold text-foreground">
                  {result.total_horizon_projected_points.toFixed(1)} xP
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">
                  Hold baseline: {result.total_hold_projected_points.toFixed(1)} xP
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Free Transfers & Bank
                </div>
                <div className="mt-1 font-mono text-lg font-bold text-foreground">
                  {imm.free_transfers_before} → {imm.free_transfers_after} FT
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">
                  Remaining: {formatMoney(imm.remaining_bank)}
                </div>
              </div>
            </div>

            {/* Immediate Move Details */}
            {imm.player_deltas.length > 0 && (
              <div className="mt-4 space-y-2">
                {imm.player_deltas.map((delta) => (
                  <DeltaRow
                    key={`imm-${delta.out_player_id}-${delta.in_player_id}`}
                    delta={delta}
                    gw={imm.gameweek}
                    playersById={playersById}
                    onInspectPlayer={onInspectPlayer}
                  />
                ))}
              </div>
            )}

            {/* Reasoning Bullets */}
            {imm.reasoning.length > 0 && (
              <ul className="mt-4 space-y-1.5 border-t border-border/60 pt-3 text-xs text-muted-foreground">
                {imm.reasoning.map((line, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <TrendingUp
                      className="mt-0.5 size-3.5 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Points Projection Comparison Chart */}
          <section className="rounded-xl border border-border bg-card p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">
                  Projected Points Impact (GW{result.horizon_start_gw}–GW{result.horizon_end_gw})
                </h3>
                <p className="text-xs text-muted-foreground">
                  Net expected points per gameweek (after any transfer hits) comparing the AI
                  transfer path against holding your current squad.
                </p>
              </div>
            </div>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                  <XAxis dataKey="gw" tick={{ fontSize: 11, fill: "#94a3b8" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#94a3b8" }} />
                  <RechartsTooltip
                    contentStyle={{
                      backgroundColor: "#141b24",
                      borderColor: "#263242",
                      borderRadius: "0.5rem",
                      fontSize: "12px",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "12px" }} />
                  <Bar
                    dataKey="Hold Baseline xP"
                    fill="#475569"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                  <Bar
                    dataKey="AI Plan xP"
                    fill="#0ab1ba"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Next 6 Gameweeks Transfer Roadmap */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">
                  Next {result.next_6gw_roadmap.length} Gameweeks Transfer Roadmap
                </h3>
                <p className="text-xs text-muted-foreground">
                  Sequential week-by-week plan carrying forward free transfers (up to 5), bank, and
                  squad legality.
                </p>
              </div>
              {allPlannedTransfers.length > 1 && (
                <button
                  type="button"
                  onClick={() => onApplyTransfers(allPlannedTransfers)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
                >
                  Apply All {allPlannedTransfers.length} Roadmap Transfers
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {result.next_6gw_roadmap.map((step) => (
                <RoadmapCard
                  key={step.gameweek}
                  step={step}
                  playersById={playersById}
                  onApplyTransfers={onApplyTransfers}
                  onInspectPlayer={onInspectPlayer}
                />
              ))}
            </div>
          </section>

          {/* Assumptions & EO% Transparency */}
          <section className="rounded-xl border border-border/70 bg-muted/20 p-3.5 text-xs text-muted-foreground">
            <div className="font-semibold text-foreground">Model Assumptions & EO% Methodology</div>
            <ul className="mt-1.5 list-disc space-y-1 pl-4">
              {result.assumptions.map((a, idx) => (
                <li key={idx}>{a}</li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
