import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface PlannerControlsProps {
  startGw: number;
  endGw: number;
  totalGameweeks: number;
  maxTransfers: number;
  optimizing: boolean;
  onChangeRange: (start: number, end: number) => void;
  onChangeMaxTransfers: (max: number) => void;
  onOptimize: () => void;
}

export function PlannerControls({
  startGw,
  endGw,
  totalGameweeks,
  maxTransfers,
  optimizing,
  onChangeRange,
  onChangeMaxTransfers,
  onOptimize,
}: PlannerControlsProps) {
  return (
    <Card aria-label="Planner Controls">
      <CardHeader>
        <CardTitle>Full-Season Transfer Planner</CardTitle>
        <CardDescription>
          Select any gameweek horizon up to GW{totalGameweeks} and compare optimal legal moves.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            <span>Start GW</span>
            <Input
              type="number"
              min={1}
              max={totalGameweeks}
              className="w-20"
              value={startGw}
              onChange={(e) => onChangeRange(Math.max(1, Number(e.target.value) || 1), endGw)}
            />
          </label>
          <label className="flex items-center gap-2">
            <span>End GW</span>
            <Input
              type="number"
              min={startGw}
              max={totalGameweeks}
              className="w-20"
              value={endGw}
              onChange={(e) =>
                onChangeRange(
                  startGw,
                  Math.min(
                    totalGameweeks,
                    Math.max(startGw, Number(e.target.value) || startGw)
                  )
                )
              }
            />
          </label>

          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onChangeRange(startGw, Math.min(totalGameweeks, startGw + 4))}
            >
              Next 5 GWs
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onChangeRange(startGw, Math.min(totalGameweeks, startGw + 9))}
            >
              Next 10 GWs
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onChangeRange(startGw, totalGameweeks)}
            >
              Rest of Season (to GW{totalGameweeks})
            </Button>
          </div>

          <label className="flex items-center gap-2">
            <span>Max Transfers (GW{startGw})</span>
            <select
              className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              value={maxTransfers}
              onChange={(e) => onChangeMaxTransfers(Number(e.target.value))}
            >
              <option value={0}>0 (Hold)</option>
              <option value={1}>Up to 1</option>
              <option value={2}>Up to 2</option>
            </select>
          </label>

          <Button type="button" onClick={onOptimize} disabled={optimizing}>
            <Sparkles className="size-3.5" />
            {optimizing ? "Optimizing..." : "Optimize Plans"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
