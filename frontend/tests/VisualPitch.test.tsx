import { useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VisualPitch } from "../src/components/VisualPitch";
import { getPickSellingPrice, type ComputedGwState } from "../src/state/usePlanStore";
import type { FixtureOut, PlayerOut, PlayerProjection, SquadPick } from "../src/types/fpl";

const PLAYERS: PlayerOut[] = [
  { id: 1, fpl_id: 1, team_id: 1, team_short_name: "ARS", name: "David Raya", web_name: "Raya", position: "GKP", price: 55, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 25, form: 5.0, total_points: 40, minutes: 450 },
  { id: 2, fpl_id: 2, team_id: 2, team_short_name: "AVL", name: "Emiliano Martinez", web_name: "Martinez", position: "GKP", price: 50, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 15, form: 4.0, total_points: 32, minutes: 450 },
  { id: 3, fpl_id: 3, team_id: 1, team_short_name: "ARS", name: "William Saliba", web_name: "Saliba", position: "DEF", price: 60, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 35, form: 5.2, total_points: 42, minutes: 450 },
  { id: 4, fpl_id: 4, team_id: 2, team_short_name: "AVL", name: "Ezri Konsa", web_name: "Konsa", position: "DEF", price: 45, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 12, form: 3.8, total_points: 30, minutes: 450 },
  { id: 5, fpl_id: 5, team_id: 3, team_short_name: "LIV", name: "Virgil van Dijk", web_name: "Virgil", position: "DEF", price: 60, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 22, form: 5.5, total_points: 44, minutes: 450 },
  { id: 6, fpl_id: 6, team_id: 4, team_short_name: "MCI", name: "Josko Gvardiol", web_name: "Gvardiol", position: "DEF", price: 60, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 28, form: 5.1, total_points: 41, minutes: 450 },
  { id: 7, fpl_id: 7, team_id: 5, team_short_name: "NEW", name: "Lewis Hall", web_name: "Hall", position: "DEF", price: 45, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 10, form: 4.0, total_points: 29, minutes: 400 },
  { id: 8, fpl_id: 8, team_id: 1, team_short_name: "ARS", name: "Bukayo Saka", web_name: "Saka", position: "MID", price: 100, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 38, form: 7.5, total_points: 55, minutes: 450 },
  { id: 9, fpl_id: 9, team_id: 3, team_short_name: "LIV", name: "Mohamed Salah", web_name: "Salah", position: "MID", price: 130, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 45, form: 8.5, total_points: 65, minutes: 450 },
  { id: 10, fpl_id: 10, team_id: 4, team_short_name: "MCI", name: "Phil Foden", web_name: "Foden", position: "MID", price: 90, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 18, form: 4.8, total_points: 34, minutes: 380 },
  { id: 11, fpl_id: 11, team_id: 5, team_short_name: "NEW", name: "Anthony Gordon", web_name: "Gordon", position: "MID", price: 75, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 20, form: 5.2, total_points: 38, minutes: 420 },
  { id: 12, fpl_id: 12, team_id: 6, team_short_name: "CHE", name: "Cole Palmer", web_name: "Palmer", position: "MID", price: 110, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 50, form: 8.1, total_points: 60, minutes: 450 },
  { id: 13, fpl_id: 13, team_id: 2, team_short_name: "AVL", name: "Ollie Watkins", web_name: "Watkins", position: "FWD", price: 90, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 29, form: 6.0, total_points: 45, minutes: 430 },
  { id: 14, fpl_id: 14, team_id: 4, team_short_name: "MCI", name: "Erling Haaland", web_name: "Haaland", position: "FWD", price: 150, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 60, form: 9.0, total_points: 70, minutes: 450 },
  { id: 15, fpl_id: 15, team_id: 5, team_short_name: "NEW", name: "Alexander Isak", web_name: "Isak", position: "FWD", price: 85, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 24, form: 6.4, total_points: 46, minutes: 420 },
];

const PLAYERS_BY_ID = new Map(PLAYERS.map((p) => [p.id, p]));

const FIXTURES: FixtureOut[] = [
  { id: 101, fpl_id: 101, gameweek: 3, home_team_id: 1, home_team_short: "ARS", away_team_id: 2, away_team_short: "AVL", kickoff_at: null, home_difficulty: 3, away_difficulty: 4, finished: false },
];

const PROJECTIONS_BY_ID = new Map<number, PlayerProjection>(
  PLAYERS.map((p) => [
    p.id,
    {
      player_id: p.id,
      gameweek: 3,
      expected_points: 5.0,
      expected_minutes: 90,
      range: [2.0, 8.0],
      drivers: ["Nailed starter"],
      components: { appearance: 2.0, attacking: 3.0 },
      data_as_of: "2026-12-28T10:00:00Z",
    },
  ])
);

function makePicks(): SquadPick[] {
  const ordered = [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14, 2, 7, 12, 15];
  return ordered.map((pid, idx) => {
    const player = PLAYERS_BY_ID.get(pid)!;
    // Give Saka (id 8) profit (purchase 90, current 100 -> selling price 95),
    // Salah (id 9) explicit selling_price 125, and Konsa (id 4) null prices -> fallback 45
    if (pid === 8) {
      return {
        player_id: pid,
        position_in_squad: idx + 1,
        is_captain: false,
        is_vice_captain: false,
        purchase_price: 90,
        selling_price: null,
      };
    }
    if (pid === 9) {
      return {
        player_id: pid,
        position_in_squad: idx + 1,
        is_captain: false,
        is_vice_captain: true,
        purchase_price: 120,
        selling_price: 125,
      };
    }
    if (pid === 4) {
      return {
        player_id: pid,
        position_in_squad: idx + 1,
        is_captain: false,
        is_vice_captain: false,
        purchase_price: null,
        selling_price: null,
      };
    }
    return {
      player_id: pid,
      position_in_squad: idx + 1,
      is_captain: pid === 14,
      is_vice_captain: false,
      purchase_price: player.price,
      selling_price: player.price,
    };
  });
}

function makeGwState(overrides: Partial<ComputedGwState> = {}): ComputedGwState {
  return {
    gameweek: 3,
    picks: makePicks(),
    bank: 15, // £1.5m
    freeTransfersAvailable: 1,
    transfersThisGw: [],
    hitCost: 4, // even with a hit, Cost card must NOT render in VisualPitch KPI strip
    activeChip: null,
    ...overrides,
  };
}

function assertNoExplainableCopy(root: HTMLElement) {
  expect(root.textContent ?? "").not.toMatch(/explainable/i);
  root.querySelectorAll("[aria-label]").forEach((el) => {
    expect(el.getAttribute("aria-label") ?? "").not.toMatch(/explainable/i);
  });
}

function PitchHarness({
  initialTransferOutId = null,
  activeDeadlineAt,
  gwState = makeGwState(),
}: {
  initialTransferOutId?: number | null;
  activeDeadlineAt?: string | null;
  gwState?: ComputedGwState;
}) {
  const [transferOutId, setTransferOutId] = useState<number | null>(initialTransferOutId);
  return (
    <VisualPitch
      gwState={gwState}
      activeGw={3}
      minGw={3}
      totalGameweeks={38}
      playersById={PLAYERS_BY_ID}
      projectionsById={PROJECTIONS_BY_ID}
      fixtures={FIXTURES}
      customFdr={{ overall: {}, attack: {}, defence: {} }}
      fdrMode="overall"
      transferOutId={transferOutId}
      activeDeadlineAt={activeDeadlineAt}
      onChangeGw={() => {}}
      onSelectTransferOut={setTransferOutId}
      onSwapPlayers={() => {}}
      onSetCaptain={() => {}}
      onInspectPlayer={() => {}}
      onUndoTransfer={() => {}}
    />
  );
}

describe("VisualPitch KPI strip: Bank recalculation & Deadline countdown", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders Transfers, Deadline, Bank, GW3 xP and omits Cost, recalculating Bank on transfer-out selection without accumulation", () => {
    const gwState = makeGwState({ bank: 15 });
    const sakaPick = gwState.picks.find((p) => p.player_id === 8)!;
    const salahPick = gwState.picks.find((p) => p.player_id === 9)!;
    const konsaPick = gwState.picks.find((p) => p.player_id === 4)!;

    const sakaSell = getPickSellingPrice(sakaPick, PLAYERS_BY_ID.get(8)!);
    const salahSell = getPickSellingPrice(salahPick, PLAYERS_BY_ID.get(9)!);
    const konsaSell = getPickSellingPrice(konsaPick, PLAYERS_BY_ID.get(4)!);

    expect(sakaSell).toBe(95);
    expect(salahSell).toBe(125);
    expect(konsaSell).toBe(45);

    const { container } = render(
      <PitchHarness gwState={gwState} activeDeadlineAt={null} />
    );

    const pitch = screen.getByLabelText("Interactive Pitch");
    expect(within(pitch).getByText("Transfers")).toBeInTheDocument();
    expect(within(pitch).getByText("Deadline")).toBeInTheDocument();
    expect(within(pitch).getByText("Bank")).toBeInTheDocument();
    expect(within(pitch).getByText("GW3 xP")).toBeInTheDocument();
    expect(within(pitch).queryByText(/^Cost$/i)).not.toBeInTheDocument();

    const bankCard = within(pitch).getByText("Bank").parentElement!;
    expect(bankCard).toHaveTextContent("£1.5m");

    // Select Transfer out Saka -> adds Saka's computed selling price (95 = £9.5m -> £11.0m)
    fireEvent.click(within(pitch).getByRole("button", { name: "Transfer out Saka" }));
    expect(bankCard).toHaveTextContent(`£${((15 + sakaSell) / 10).toFixed(1)}m`);
    expect(bankCard).toHaveTextContent("£11.0m");

    // Click Transfer out Saka again -> deselects and restores £1.5m
    fireEvent.click(within(pitch).getByRole("button", { name: "Transfer out Saka" }));
    expect(bankCard).toHaveTextContent("£1.5m");

    // Select Saka then switch directly to Salah -> updates cleanly to baseBank + sell(Salah), no accumulation
    fireEvent.click(within(pitch).getByRole("button", { name: "Transfer out Saka" }));
    expect(bankCard).toHaveTextContent("£11.0m");
    fireEvent.click(within(pitch).getByRole("button", { name: "Transfer out Salah" }));
    expect(bankCard).toHaveTextContent(`£${((15 + salahSell) / 10).toFixed(1)}m`);
    expect(bankCard).toHaveTextContent("£14.0m");

    // Switch to Konsa (null purchase/selling price -> falls back to player.price 45)
    fireEvent.click(within(pitch).getByRole("button", { name: "Transfer out Konsa" }));
    expect(bankCard).toHaveTextContent("£6.0m");

    assertNoExplainableCopy(container);
  });

  it("renders Deadline KPI across Xd Yh, Xh, Xm, Closed, and — across prop updates and fake timers", () => {
    vi.useFakeTimers();
    const baseNow = new Date("2026-12-28T12:00:00Z");
    vi.setSystemTime(baseNow);

    const gwState = makeGwState();
    const baseProps = {
      gwState,
      activeGw: 3,
      minGw: 3,
      totalGameweeks: 38,
      playersById: PLAYERS_BY_ID,
      projectionsById: PROJECTIONS_BY_ID,
      fixtures: FIXTURES,
      customFdr: { overall: {}, attack: {}, defence: {} },
      fdrMode: "overall" as const,
      transferOutId: null,
      onChangeGw: () => {},
      onSelectTransferOut: () => {},
      onSwapPlayers: () => {},
      onSetCaptain: () => {},
      onInspectPlayer: () => {},
      onUndoTransfer: () => {},
    };

    // Omitted activeDeadlineAt defaults to null -> "—"
    const { rerender, container } = render(<VisualPitch {...baseProps} />);
    const getDeadlineCard = () =>
      within(screen.getByLabelText("Interactive Pitch")).getByText("Deadline").parentElement!;

    expect(getDeadlineCard()).toHaveTextContent("—");

    // >= 24h -> "Xd Yh"
    const dlDays = new Date(baseNow.getTime() + (2 * 86_400_000 + 6 * 3_600_000)).toISOString();
    rerender(<VisualPitch {...baseProps} activeDeadlineAt={dlDays} />);
    expect(getDeadlineCard()).toHaveTextContent("2d 6h");

    // 1h..23h -> "Xh"
    const dlHours = new Date(baseNow.getTime() + 4 * 3_600_000).toISOString();
    rerender(<VisualPitch {...baseProps} activeDeadlineAt={dlHours} />);
    expect(getDeadlineCard()).toHaveTextContent("4h");

    // < 1h -> "Xm", then advance with vi.useFakeTimers() -> crosses into Closed
    const dlMinutes = new Date(baseNow.getTime() + 2 * 60_000).toISOString();
    rerender(<VisualPitch {...baseProps} activeDeadlineAt={dlMinutes} />);
    expect(getDeadlineCard()).toHaveTextContent("2m");

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(getDeadlineCard()).toHaveTextContent("1m");

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(getDeadlineCard()).toHaveTextContent("Closed");

    // Explicitly passing a past deadline syncs nowMs immediately -> "Closed"
    const dlPast = new Date(Date.now() - 10 * 60_000).toISOString();
    rerender(<VisualPitch {...baseProps} activeDeadlineAt={dlPast} />);
    expect(getDeadlineCard()).toHaveTextContent("Closed");

    // Back to null -> "—"
    rerender(<VisualPitch {...baseProps} activeDeadlineAt={null} />);
    expect(getDeadlineCard()).toHaveTextContent("—");

    assertNoExplainableCopy(container);
  });
});
