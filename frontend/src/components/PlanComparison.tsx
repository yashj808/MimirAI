import { useState } from "react";
import { Check } from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { CandidatePlan, PlanOptimizeResponse, PlayerOut, TransferMove } from "../types/fpl";

interface PlanComparisonProps {
  result: PlanOptimizeResponse;
  playersById: Map<number, PlayerOut>;
  onInspectPlayer: (playerId: number) => void;
  onApplyPlan?: (transfers: TransferMove[]) => void;
}

export function PlanComparison({
  result,
  playersById,
  onInspectPlayer,
  onApplyPlan,
}: PlanComparisonProps) {
  const [selectedRank, setSelectedRank] = useState<number>(1);

  if (!result.plans.length) {
    return (
      <Card>
        <CardContent className="pt-0">
          <p className="text-sm text-muted-foreground">
            No legal plans found for the selected constraints.
          </p>
        </CardContent>
      </Card>
    );
  }

  const activePlan: CandidatePlan =
    result.plans.find((p) => p.rank === selectedRank) ?? result.plans[0];

  const chartData = activePlan.gameweek_breakdown.map((gw) => ({
    gw: `GW${gw.gameweek}`,
    netXp: gw.net_expected_points,
    benchXp: gw.bench_expected_points,
  }));

  return (
    <Card aria-label="Plan Comparison">
      <CardHeader>
        <CardTitle>
          Ranked Transfer Plans (GW{result.horizon_start_gw}–GW{result.horizon_end_gw})
        </CardTitle>
        <CardDescription>
          Click any candidate plan to inspect its gameweek-by-gameweek projected points and drivers.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          {result.plans.map((plan) => (
            <button
              key={plan.rank}
              type="button"
              className={`w-full rounded-lg border px-4 py-3 text-left transition-colors ${
                plan.rank === activePlan.rank
                  ? "border-primary bg-primary/8"
                  : "border-border bg-muted/30 hover:bg-muted/60"
              }`}
              onClick={() => setSelectedRank(plan.rank)}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <strong className="text-foreground">
                  #{plan.rank} · {plan.label}
                </strong>
                <span className="font-mono text-xs">
                  Net xP: <strong className="text-primary">{plan.net_expected_points.toFixed(1)}</strong>{" "}
                  ({plan.net_gain_vs_hold >= 0 ? "+" : ""}
                  {plan.net_gain_vs_hold.toFixed(1)} vs hold)
                </span>
              </div>
              <div className="mt-1 font-mono text-xs text-muted-foreground">
                Hits: -{plan.total_hit_cost} pts · Remaining Bank: £
                {(plan.remaining_bank / 10).toFixed(1)}m
              </div>
            </button>
          ))}
        </div>

        <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Plan #{activePlan.rank} Breakdown</h3>
            {onApplyPlan && activePlan.transfers.length > 0 && (
              <Button
                type="button"
                size="xs"
                onClick={() => onApplyPlan(activePlan.transfers)}
              >
                <Check className="size-3" />
                Apply to Pitch
              </Button>
            )}
          </div>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {activePlan.summary_drivers.map((driver, idx) => (
              <li key={idx}>{driver}</li>
            ))}
          </ul>

          {activePlan.transfers.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <strong>Moves:</strong>
              {activePlan.transfers.map((m, idx) => {
                const outP = playersById.get(m.out_player_id);
                const inP = playersById.get(m.in_player_id);
                return (
                  <span
                    key={idx}
                    className="rounded-md border border-border bg-background px-2.5 py-1 font-mono text-xs"
                  >
                    GW{m.gameweek}: {outP?.web_name ?? m.out_player_id} →{" "}
                    <button
                      type="button"
                      className="font-semibold text-primary hover:underline"
                      onClick={() => onInspectPlayer(m.in_player_id)}
                    >
                      {inP?.web_name ?? m.in_player_id}
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          <div style={{ width: "100%", height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <XAxis dataKey="gw" fontSize={11} />
                <YAxis fontSize={11} />
                <Tooltip />
                <Bar
                  dataKey="netXp"
                  name="Starting XI Net xP"
                  fill="#0ab1ba"
                  radius={[4, 4, 0, 0]}
                />
                <Bar dataKey="benchXp" name="Bench xP" fill="#94a3b8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <p className="text-xs text-muted-foreground">
            Assumptions: {result.assumptions.join(" ")}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
