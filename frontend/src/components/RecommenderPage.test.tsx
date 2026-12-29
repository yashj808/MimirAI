import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import type { ComputedGwState } from "../state/usePlanStore";
import type { PlayerOut, TransferRecommendResponse } from "../types/fpl";
import { RecommenderPage } from "./RecommenderPage";

// Recharts ResponsiveContainer needs a ResizeObserver in jsdom
class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverMock);

const samplePlayers: PlayerOut[] = [
  {
    id: 1,
    fpl_id: 1,
    team_id: 1,
    team_short_name: "ARS",
    team_code: 3,
    photo_code: 1001,
    name: "Injured Mid",
    web_name: "InjuredMid",
    position: "MID",
    price: 75,
    availability: "i",
    chance_of_playing_next_round: 0,
    selected_by_percent: 12.0,
    form: 1.0,
    total_points: 30,
    minutes: 300,
  },
  {
    id: 2,
    fpl_id: 2,
    team_id: 2,
    team_short_name: "LIV",
    team_code: 14,
    photo_code: 1002,
    name: "Star Mid",
    web_name: "StarMid",
    position: "MID",
    price: 80,
    availability: "a",
    chance_of_playing_next_round: 100,
    selected_by_percent: 58.4,
    form: 8.6,
    total_points: 112,
    minutes: 900,
  },
];

const playersById = new Map(samplePlayers.map((p) => [p.id, p]));

const sampleGwState: ComputedGwState = {
  gameweek: 17,
  picks: [
    {
      player_id: 1,
      position_in_squad: 1,
      is_captain: true,
      is_vice_captain: false,
    },
  ],
  bank: 15,
  freeTransfersAvailable: 1,
  transfersThisGw: [],
  hitCost: 0,
  activeChip: null,
};

const mockResponse: TransferRecommendResponse = {
  primary_decision: "transfer",
  risk_profile: "balanced",
  horizon_start_gw: 17,
  horizon_end_gw: 22,
  headline: "Make transfer in GW17: InjuredMid -> StarMid (+14.2 net xP across GW17-GW22).",
  immediate_recommendation: {
    gameweek: 17,
    action: "transfer",
    transfers: [{ gameweek: 17, out_player_id: 1, in_player_id: 2 }],
    player_deltas: [
      {
        out_player_id: 1,
        out_web_name: "InjuredMid",
        in_player_id: 2,
        in_web_name: "StarMid",
        out_eo_estimate: 12.0,
        in_eo_estimate: 72.5,
        out_horizon_xp: 0.0,
        in_horizon_xp: 36.4,
        xp_gain_over_horizon: 36.4,
        out_form: 1.0,
        in_form: 8.6,
        drivers: ["+36.40 xP over GW17-GW22"],
      },
    ],
    free_transfers_before: 1,
    free_transfers_after: 1,
    hit_cost: 0,
    expected_points_with_action: 62.4,
    expected_points_if_hold: 54.1,
    net_gain_this_gw: 8.3,
    cumulative_net_gain_vs_hold: 8.3,
    eo_signal: "Balanced profile: Rank shield (higher est. EO%): StarMid ~72.5% vs InjuredMid ~12.0%",
    reasoning: ["Projected +14.20 net xP over GW17-GW22 via InjuredMid -> StarMid."],
    remaining_bank: 10,
  },
  next_6gw_roadmap: [
    {
      gameweek: 17,
      action: "transfer",
      transfers: [{ gameweek: 17, out_player_id: 1, in_player_id: 2 }],
      player_deltas: [
        {
          out_player_id: 1,
          out_web_name: "InjuredMid",
          in_player_id: 2,
          in_web_name: "StarMid",
          out_eo_estimate: 12.0,
          in_eo_estimate: 72.5,
          out_horizon_xp: 0.0,
          in_horizon_xp: 36.4,
          xp_gain_over_horizon: 36.4,
          out_form: 1.0,
          in_form: 8.6,
          drivers: [],
        },
      ],
      free_transfers_before: 1,
      free_transfers_after: 1,
      hit_cost: 0,
      expected_points_with_action: 62.4,
      expected_points_if_hold: 54.1,
      net_gain_this_gw: 8.3,
      cumulative_net_gain_vs_hold: 8.3,
      eo_signal: "Balanced profile",
      reasoning: ["Projected +14.20 net xP over GW17-GW22."],
      remaining_bank: 10,
    },
    {
      gameweek: 18,
      action: "roll",
      transfers: [],
      player_deltas: [],
      free_transfers_before: 1,
      free_transfers_after: 2,
      hit_cost: 0,
      expected_points_with_action: 58.0,
      expected_points_if_hold: 52.1,
      net_gain_this_gw: 5.9,
      cumulative_net_gain_vs_hold: 14.2,
      eo_signal: "No ownership shift",
      reasoning: ["Rolling banks an extra free transfer (1 -> 2 FT)."],
      remaining_bank: 10,
    },
  ],
  total_horizon_projected_points: 120.4,
  total_hold_projected_points: 106.2,
  total_horizon_net_gain_vs_hold: 14.2,
  assumptions: ["Estimated EO% is derived from public overall ownership."],
  data_as_of: "2026-12-20T12:00:00Z",
  is_stale: false,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RecommenderPage", () => {
  it("shows empty state CTA when no squad is loaded", () => {
    const onNavigateHome = vi.fn();
    render(
      <RecommenderPage
        gwState={null}
        entryName=""
        activeGw={17}
        chipsByGw={{}}
        playersById={playersById}
        onApplyTransfers={vi.fn()}
        onInspectPlayer={vi.fn()}
        onNavigateHome={onNavigateHome}
      />
    );

    expect(screen.getByText(/Load your FPL Team ID/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Go to Squad Planner/i }));
    expect(onNavigateHome).toHaveBeenCalledTimes(1);
  });

  it("renders transfer verdict, EO% impact, 6-GW roadmap, and applies transfers", async () => {
    const spy = vi.spyOn(apiClient, "recommendTransfers").mockResolvedValue(mockResponse);
    const onApplyTransfers = vi.fn();

    render(
      <RecommenderPage
        gwState={sampleGwState}
        entryName="Test FC"
        activeGw={17}
        chipsByGw={{}}
        playersById={playersById}
        onApplyTransfers={onApplyTransfers}
        onInspectPlayer={vi.fn()}
        onNavigateHome={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/GW17 VERDICT: MAKE TRANSFER/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/\+14\.2 xP/i)).toBeInTheDocument();
    expect(screen.getByText(/ROLL FT/i)).toBeInTheDocument();

    // Switching risk profile triggers a fresh API call with the chosen strategy
    fireEvent.click(screen.getByRole("radio", { name: /Differential/i }));
    await waitFor(() => {
      expect(spy).toHaveBeenLastCalledWith(
        expect.objectContaining({ risk_profile: "differential", horizon_gws: 6 })
      );
    });

    // Clicking Apply Transfer passes the recommended move up
    fireEvent.click(screen.getByRole("button", { name: /Apply GW17 Transfer to Planner/i }));
    expect(onApplyTransfers).toHaveBeenCalledWith([
      { gameweek: 17, out_player_id: 1, in_player_id: 2 },
    ]);
  });
});
