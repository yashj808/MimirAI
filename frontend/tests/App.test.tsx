import { StrictMode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { ApiError, apiClient } from "../src/api/client";
import { DecisionWorkspace } from "../src/components/DecisionWorkspace";
import { PlayerExplainDrawer } from "../src/components/PlayerExplainDrawer";
import { PlayersPage } from "../src/components/PlayersPage";
import { SquadSetup } from "../src/components/SquadSetup";
import { VisualPitch } from "../src/components/VisualPitch";
import type { FixtureOut, MetaResponse, PlayerOut, SquadPick } from "../src/types/fpl";

const TEST_META: MetaResponse = {
  season: "2026-27",
  current_gameweek: 2,
  next_gameweek: 3,
  total_gameweeks: 38,
  data_as_of: "2026-12-13T07:00:00Z",
  is_stale: false,
  stale_reason: null,
  parser_version: "0.1.0",
};

const TEST_PLAYERS: PlayerOut[] = [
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

const TEST_FIXTURES: FixtureOut[] = [
  { id: 101, fpl_id: 101, gameweek: 3, home_team_id: 1, home_team_short: "ARS", away_team_id: 2, away_team_short: "AVL", kickoff_at: null, home_difficulty: 3, away_difficulty: 4, finished: false },
  { id: 102, fpl_id: 102, gameweek: 10, home_team_id: 2, home_team_short: "AVL", away_team_id: 1, away_team_short: "ARS", kickoff_at: null, home_difficulty: 2, away_difficulty: 3, finished: false },
  { id: 103, fpl_id: 103, gameweek: 38, home_team_id: 1, home_team_short: "ARS", away_team_id: 3, away_team_short: "LIV", kickoff_at: null, home_difficulty: 4, away_difficulty: 4, finished: false },
];

function makeTestPicks(): SquadPick[] {
  // Ordered with GKP(1), DEF(3,4,5,6), MID(8,9,10,11), FWD(13,14) in XI, rest on bench
  const ordered = [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14, 2, 7, 12, 15];
  return ordered.map((pid, idx) => {
    const p = TEST_PLAYERS.find((pl) => pl.id === pid)!;
    return {
      player_id: p.id,
      position_in_squad: idx + 1,
      is_captain: p.id === 14,
      is_vice_captain: p.id === 9,
      purchase_price: p.price,
      selling_price: p.price,
    };
  });
}

function mockStandardApis() {
  vi.spyOn(apiClient, "getMeta").mockResolvedValue(TEST_META);
  vi.spyOn(apiClient, "getPlayers").mockResolvedValue({
    players: TEST_PLAYERS,
    count: TEST_PLAYERS.length,
    data_as_of: TEST_META.data_as_of,
    is_stale: false,
  });
  vi.spyOn(apiClient, "getFixtures").mockResolvedValue({
    fixtures: TEST_FIXTURES,
    start_gameweek: 3,
    end_gameweek: 38,
    data_as_of: TEST_META.data_as_of,
    is_stale: false,
  });
  vi.spyOn(apiClient, "getProjections").mockImplementation(async (gw: number) => ({
    gameweek: gw,
    projections: TEST_PLAYERS.map((p) => ({
      player_id: p.id,
      gameweek: gw,
      expected_points: p.id === 8 ? 6.4 : 4.2,
      expected_minutes: 85,
      range: [2.5, 9.5] as [number, number],
      drivers: ["High expected minutes"],
      components: { appearance: 2.0, attacking: 2.4, clean_sheet: 0.3, fixture_adjustment: 0.2 },
      data_as_of: TEST_META.data_as_of,
    })),
    data_as_of: TEST_META.data_as_of,
    is_stale: false,
  }));
  vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue({
    player: TEST_PLAYERS[7],
    recent_history: [],
    xg_per_90: 0.55,
    xa_per_90: 0.35,
    avg_minutes_recent: 90,
    matchup_context: null,
    data_as_of: TEST_META.data_as_of,
    is_stale: false,
  });
}

function assertNoExplainableCopy(root: HTMLElement) {
  expect(root.textContent ?? "").not.toMatch(/explainable/i);
  root.querySelectorAll("[aria-label]").forEach((el) => {
    expect(el.getAttribute("aria-label") ?? "").not.toMatch(/explainable/i);
  });
}

describe("App & PlayerExplainDrawer", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  it("renders fresh metadata and SquadSetup", async () => {
    vi.spyOn(apiClient, "getMeta").mockResolvedValue({
      season: "2026-27",
      current_gameweek: 2,
      next_gameweek: 3,
      total_gameweeks: 38,
      data_as_of: "2026-12-13T07:00:00Z",
      is_stale: false,
      stale_reason: null,
      parser_version: "0.1.0",
    });
    vi.spyOn(apiClient, "getPlayers").mockResolvedValue({
      players: [],
      count: 0,
      data_as_of: "2026-12-13T07:00:00Z",
      is_stale: false,
    });
    vi.spyOn(apiClient, "getFixtures").mockResolvedValue({
      fixtures: [],
      start_gameweek: 3,
      end_gameweek: 38,
      data_as_of: "2026-12-13T07:00:00Z",
      is_stale: false,
    });

    const { container } = render(<App />);

    expect(screen.getByText("FPL Transfer Planner")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("Data Fresh")).toBeInTheDocument();
    });
    const freshnessBanner = screen.getByLabelText("Data freshness");
    expect(within(freshnessBanner).getByText(/Synced/i)).toBeInTheDocument();
    expect(within(freshnessBanner).queryByText(/No snapshot/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Refresh FPL Data/i })).toBeNull();
    expect(within(freshnessBanner).queryByRole("button")).toBeNull();
    expect(freshnessBanner.textContent ?? "").not.toMatch(/deadline/i);
    expect(screen.getByText(/Import Public Team ID/i)).toBeInTheDocument();
    assertNoExplainableCopy(container);
  });

  it("displays stale warning notice when upstream snapshot is stale", async () => {
    vi.spyOn(apiClient, "getMeta").mockResolvedValue({
      season: "2026-27",
      current_gameweek: 2,
      next_gameweek: 3,
      total_gameweeks: 38,
      data_as_of: "2026-12-12T18:00:00Z",
      is_stale: true,
      stale_reason: "Upstream timeout",
      parser_version: "0.1.0",
    });
    vi.spyOn(apiClient, "getPlayers").mockResolvedValue({
      players: [],
      count: 0,
      data_as_of: null,
      is_stale: true,
    });
    vi.spyOn(apiClient, "getFixtures").mockResolvedValue({
      fixtures: [],
      start_gameweek: 3,
      end_gameweek: 38,
      data_as_of: null,
      is_stale: true,
    });

    const { container } = render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Stale / Cached Data")).toBeInTheDocument();
    });
    const freshnessBanner = screen.getByLabelText("Data freshness");
    expect(within(freshnessBanner).getByText(/Synced/i)).toBeInTheDocument();
    expect(within(freshnessBanner).getByRole("status")).toHaveTextContent(/Upstream timeout/i);
    expect(screen.queryByRole("button", { name: /Refresh FPL Data/i })).toBeNull();
    expect(within(freshnessBanner).queryByRole("button")).toBeNull();
    expect(freshnessBanner.textContent ?? "").not.toMatch(/deadline/i);
    assertNoExplainableCopy(container);
  });

  it("renders PlayerExplainDrawer with uncertainty range and drivers", () => {
    render(
      <PlayerExplainDrawer
        player={{
          id: 1,
          fpl_id: 10,
          team_id: 1,
          team_short_name: "ARS",
          name: "Bukayo Saka",
          web_name: "Saka",
          position: "MID",
          price: 100,
          availability: "a",
          chance_of_playing_next_round: 100,
          selected_by_percent: 38.5,
          form: 7.2,
          total_points: 42,
          minutes: 450,
        }}
        projection={{
          player_id: 1,
          gameweek: 3,
          expected_points: 6.4,
          expected_minutes: 85,
          range: [2.9, 11.6],
          drivers: ["High expected minutes", "Strong recent form (7.2)"],
          components: { appearance: 2.0, attacking: 3.5, clean_sheet: 0.3, fixture_adjustment: 0.6 },
          data_as_of: "2026-12-13T07:00:00Z",
        }}
        upcomingFixtures={[]}
        onClose={() => {}}
      />
    );

    expect(screen.getByText(/Bukayo Saka/i)).toBeInTheDocument();
    expect(screen.getByText(/6\.40/)).toBeInTheDocument();
    expect(screen.getByText(/2\.9 – 11\.6/)).toBeInTheDocument();
    expect(screen.getByText(/High expected minutes/i)).toBeInTheDocument();
  });

  it("handles Homescreen fpl_id import loading, invalid/404 error states, and successful import", async () => {
    mockStandardApis();

    let resolveSquad!: (value: Awaited<ReturnType<typeof apiClient.getEntrySquad>>) => void;
    const pendingSquad = new Promise<Awaited<ReturnType<typeof apiClient.getEntrySquad>>>((res) => {
      resolveSquad = res;
    });

    const getSquadSpy = vi
      .spyOn(apiClient, "getEntrySquad")
      .mockRejectedValueOnce(new ApiError(404, "FPL entry 999999999 not found. (404)"))
      .mockReturnValueOnce(pendingSquad);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Data Fresh")).toBeInTheDocument();
    });

    const input = screen.getByLabelText("FPL Team ID");
    const submitBtn = screen.getByRole("button", { name: "Import Squad" });

    // Invalid ID client-side validation
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(submitBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(/valid positive FPL Team ID/i);
    expect(getSquadSpy).not.toHaveBeenCalled();

    // 404 upstream error without crashing
    fireEvent.change(input, { target: { value: "999999999" } });
    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/FPL entry 999999999 not found/i);
    });

    // Loading state + successful import
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.click(submitBtn);
    expect(screen.getByRole("button", { name: "Importing..." })).toBeDisabled();

    resolveSquad({
      entry_id: 123456,
      entry_name: "Mimir Test XI",
      gameweek: 2,
      squad: { bank: 15, free_transfers: 1, picks: makeTestPicks() },
      data_as_of: TEST_META.data_as_of,
      is_stale: false,
      disclaimer: "Read-only",
    });

    await waitFor(() => {
      expect(screen.getByText("Mimir Test XI")).toBeInTheDocument();
    });
    expect(screen.getByText("#123456")).toBeInTheDocument();
    expect(screen.getByLabelText("Interactive Pitch")).toBeInTheDocument();
  });

  it("supports localStorage saved-squad resume, switch/clear, and stale saved-squad warning", async () => {
    mockStandardApis();
    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: 123456,
        entryName: "Saved FC",
        baseGw: 3,
        squad: { bank: 10, free_transfers: 2, picks: makeTestPicks() },
        transfersByGw: {},
        chipsByGw: {},
        swapsByGw: {},
        captainByGw: {},
        watchlistIds: [],
        customFdr: { overall: {}, attack: {}, defence: {} },
        fdrMode: "overall",
      })
    );

    const { unmount } = render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Saved FC")).toBeInTheDocument();
    });

    // Switch Team ID opens Homescreen with Resume & Clear Saved Squad
    fireEvent.click(screen.getByRole("button", { name: /Switch Team ID/i }));
    expect(screen.getByRole("button", { name: "Resume Saved FC" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resume Saved FC" }));
    expect(screen.getByLabelText("Interactive Pitch")).toBeInTheDocument();

    // Clear Squad returns to Homescreen
    fireEvent.click(screen.getByRole("button", { name: /Clear Squad/i }));
    expect(screen.getByLabelText("Homescreen")).toBeInTheDocument();
    unmount();

    // Stale saved-squad IDs missing from DB snapshot triggers warning banner
    const stalePicks = makeTestPicks();
    stalePicks[0] = { ...stalePicks[0], player_id: 99999 };
    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: 555,
        entryName: "Stale FC",
        baseGw: 3,
        squad: { bank: 5, free_transfers: 1, picks: stalePicks },
      })
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Saved Squad Needs Refresh")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Re-import by FPL ID" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear Saved Squad" }));
    expect(screen.getByLabelText("Homescreen")).toBeInTheDocument();
  });

  it("switches Gridline routes (/fixtures, /players, /) preserving squad, GW1-GW38 horizon, and synced Custom FDR", async () => {
    mockStandardApis();
    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: 123456,
        entryName: "Route FC",
        baseGw: 3,
        squad: { bank: 10, free_transfers: 1, picks: makeTestPicks() },
        transfersByGw: {},
        chipsByGw: {},
        swapsByGw: {},
        captainByGw: {},
        watchlistIds: [],
        customFdr: { overall: {}, attack: {}, defence: {} },
        fdrMode: "overall",
      })
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Route FC")).toBeInTheDocument();
    });
    assertNoExplainableCopy(document.body);

    const nav = screen.getByRole("complementary", { name: "Primary navigation" });

    // Navigate to /fixtures and customize ARS overall FDR to 5
    fireEvent.click(within(nav).getByRole("button", { name: "Full-Season Fixtures (GW1-GW38)" }));
    expect(window.location.pathname).toBe("/fixtures");
    expect(screen.getByLabelText("Full-Season Fixtures Page")).toBeInTheDocument();
    assertNoExplainableCopy(document.body);

    fireEvent.click(screen.getByRole("button", { name: /Customise FDR/i }));
    fireEvent.click(screen.getByLabelText("Set ARS overall difficulty to 5"));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    // Navigate to /players, change local GW to GW10 (within GW1-38), and inspect Watkins (plays ARS)
    fireEvent.click(within(nav).getByRole("button", { name: "Player Pool & Insights" }));
    expect(window.location.pathname).toBe("/players");
    expect(screen.getByLabelText("Player Pool & Insights Page")).toBeInTheDocument();
    assertNoExplainableCopy(document.body);

    const projGwSelect = screen.getByLabelText("Select projection gameweek");
    expect(within(projGwSelect).getByRole("option", { name: "GW38" })).toBeInTheDocument();
    fireEvent.change(projGwSelect, { target: { value: "10" } });

    await waitFor(() => {
      expect(apiClient.getProjections).toHaveBeenCalledWith(10);
    });

    // Watkins (AVL) faces ARS in GW10 -> reflects ARS custom overall FDR 5
    fireEvent.click(screen.getByRole("button", { name: "Inspect Watkins" }));
    const dialog = screen.getByRole("dialog", { name: "Player Insights" });
    await waitFor(() => {
      expect(within(dialog).getByText("0.55")).toBeInTheDocument();
    });
    const gw10Pill = within(dialog).getByText("GW10: vs ARS");
    expect(gw10Pill).toBeInTheDocument();
    expect(gw10Pill).toHaveAttribute("title", "FDR 5");
    assertNoExplainableCopy(document.body);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    // Navigate back to / -> squad preserved, activeGw stays >= baseGw (GW3), and dashboard FDR reflects Custom FDR
    fireEvent.click(within(nav).getByRole("button", { name: "Squad & Transfer Planner" }));
    expect(window.location.pathname).toBe("/");
    expect(screen.getByText("Route FC")).toBeInTheDocument();
    expect(screen.getByText("GW3 Lineup")).toBeInTheDocument();
    const dashboardFdr = screen.getByLabelText("Dashboard Fixture Difficulty");
    expect(within(dashboardFdr).getByText("Custom FDR (overall)")).toBeInTheDocument();
    assertNoExplainableCopy(document.body);
  });

  it("opens DraftsModal from Homescreen when squad is null, loads a draft, and closes Homescreen immediately", async () => {
    mockStandardApis();
    window.localStorage.setItem(
      "fpl_planner_v2_drafts",
      JSON.stringify({
        version: 1,
        activeDraftId: null,
        drafts: [
          {
            id: "draft-home",
            name: "GW10 Wildcard",
            createdAt: "2026-12-20T10:00:00.000Z",
            updatedAt: "2026-12-20T10:00:00.000Z",
            snapshot: {
              entryId: 777,
              entryName: "Draft Home FC",
              baseGw: 10,
              squad: { bank: 25, free_transfers: 2, picks: makeTestPicks() },
              usedChips: [],
              usedChipsSynced: true,
              transfersByGw: {},
              chipsByGw: { 10: "wildcard" },
              swapsByGw: {},
              captainByGw: {},
            },
          },
        ],
      })
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Data Fresh")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Homescreen")).toBeInTheDocument();

    const openBtn = screen.getByRole("button", { name: /Saved Drafts \(1\/2\)/i });
    fireEvent.click(openBtn);

    const dialog = screen.getByRole("dialog", { name: "Saved Drafts" });
    expect(within(dialog).getByText("GW10 Wildcard")).toBeInTheDocument();
    assertNoExplainableCopy(dialog);

    fireEvent.click(within(dialog).getByRole("button", { name: "Load" }));

    expect(screen.queryByRole("dialog", { name: "Saved Drafts" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Homescreen")).not.toBeInTheDocument();
    expect(screen.getByText("Draft Home FC")).toBeInTheDocument();
    expect(screen.getByText("Draft: GW10 Wildcard")).toBeInTheDocument();
    expect(screen.getByText("GW10 Lineup")).toBeInTheDocument();
    expect(screen.getByLabelText("Interactive Pitch")).toBeInTheDocument();
    assertNoExplainableCopy(document.body);
  });

  it("supports saving, editing without auto-save, loading another draft, and preserving global FDR and watchlist", async () => {
    mockStandardApis();
    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: 123456,
        entryName: "Plan A FC",
        baseGw: 3,
        squad: { bank: 15, free_transfers: 1, picks: makeTestPicks() },
        usedChips: [],
        usedChipsSynced: true,
        transfersByGw: {},
        chipsByGw: {},
        swapsByGw: {},
        captainByGw: {},
        watchlistIds: [],
        customFdr: { overall: {}, attack: {}, defence: {} },
        fdrMode: "overall",
      })
    );
    window.localStorage.setItem(
      "fpl_planner_v2_drafts",
      JSON.stringify({
        version: 1,
        activeDraftId: null,
        drafts: [
          {
            id: "draft-b",
            name: "Plan B",
            createdAt: "2026-12-20T09:00:00.000Z",
            updatedAt: "2026-12-20T09:00:00.000Z",
            snapshot: {
              entryId: 999,
              entryName: "Plan B FC",
              baseGw: 3,
              squad: { bank: 30, free_transfers: 2, picks: makeTestPicks() },
              usedChips: [],
              usedChipsSynced: true,
              transfersByGw: {},
              chipsByGw: { 3: "bench_boost" },
              swapsByGw: {},
              captainByGw: {},
            },
          },
        ],
      })
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Plan A FC")).toBeInTheDocument();
    });

    // Save current Plan A into slot 2
    fireEvent.click(screen.getByRole("button", { name: /Drafts \(1\/2\)/i }));
    const dialog = screen.getByRole("dialog", { name: "Saved Drafts" });
    fireEvent.change(within(dialog).getByLabelText("Draft name"), {
      target: { value: "Plan A" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save New Draft" }));
    expect(within(dialog).getByText("2 / 2 slots")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));

    expect(screen.getByText("Draft: Plan A")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Drafts \(2\/2\)/i })).toBeInTheDocument();

    // Edit active planner (toggle chip + select transferOutId + customize FDR + toggle watchlist)
    fireEvent.click(screen.getByRole("button", { name: /Wildcard/i }));
    expect(screen.getByText("Unsaved edits")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Update Draft/i })).toBeInTheDocument();

    // Verify saved Plan A in localStorage was NOT auto-saved
    const rawDraftsBeforeLoad = JSON.parse(
      window.localStorage.getItem("fpl_planner_v2_drafts")!
    );
    const savedPlanA = rawDraftsBeforeLoad.drafts.find(
      (d: { name: string }) => d.name === "Plan A"
    );
    expect(savedPlanA.snapshot.chipsByGw).toEqual({});

    // Start a transfer-out selection so we can verify loadDraft clears transferOutId
    fireEvent.click(screen.getByRole("button", { name: "Transfer out Saka" }));
    expect(screen.getByText(/Transferring out/i)).toBeInTheDocument();

    // Customize FDR (attack mode, ARS=5) and toggle watchlist on Palmer (player 12)
    const dashboardFdrBefore = screen.getByLabelText("Dashboard Fixture Difficulty");
    fireEvent.click(within(dashboardFdrBefore).getByRole("button", { name: /Customise FDR/i }));
    const fdrDialog = screen.getByRole("dialog", { name: "Custom Fixture Difficulty Rating" });
    fireEvent.click(within(fdrDialog).getByRole("button", { name: "Attack" }));
    fireEvent.click(within(fdrDialog).getByLabelText("Set ARS attack difficulty to 5"));
    fireEvent.click(within(fdrDialog).getByRole("button", { name: "Done" }));

    fireEvent.click(screen.getByRole("button", { name: "Watchlist Palmer" }));

    // Load Plan B -> active planner switches to Plan B, transferOutId clears, global FDR & watchlist stay intact
    fireEvent.click(screen.getByRole("button", { name: /Drafts \(2\/2\)/i }));
    const dialog2 = screen.getByRole("dialog", { name: "Saved Drafts" });
    const planBCard = within(dialog2).getByRole("article", { name: "Draft Plan B" });
    fireEvent.click(within(planBCard).getByRole("button", { name: "Load" }));

    expect(screen.getByText("Plan B FC")).toBeInTheDocument();
    expect(screen.getByText("Draft: Plan B")).toBeInTheDocument();
    expect(screen.queryByText("Unsaved edits")).not.toBeInTheDocument();
    expect(screen.queryByText(/Transferring out/i)).not.toBeInTheDocument();

    // Global settings preserved across load
    const dashboardFdr = screen.getByLabelText("Dashboard Fixture Difficulty");
    expect(within(dashboardFdr).getByText("Custom FDR (attack)")).toBeInTheDocument();
    const storedState = JSON.parse(window.localStorage.getItem("fpl_planner_v2_state")!);
    expect(storedState.fdrMode).toBe("attack");
    expect(storedState.customFdr.attack[1]).toBe(5);
    expect(storedState.watchlistIds).toEqual([12]);
    assertNoExplainableCopy(document.body);
  });

  it("opens DraftsModal with role=alert immediately when Update Draft fails with storage_error", async () => {
    mockStandardApis();
    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: 123456,
        entryName: "Quota FC",
        baseGw: 3,
        squad: { bank: 15, free_transfers: 1, picks: makeTestPicks() },
        usedChips: [],
        usedChipsSynced: true,
        transfersByGw: {},
        chipsByGw: {},
        swapsByGw: {},
        captainByGw: {},
        watchlistIds: [],
        customFdr: { overall: {}, attack: {}, defence: {} },
        fdrMode: "overall",
      })
    );
    window.localStorage.setItem(
      "fpl_planner_v2_drafts",
      JSON.stringify({
        version: 1,
        activeDraftId: "draft-quota",
        drafts: [
          {
            id: "draft-quota",
            name: "Quota Plan",
            createdAt: "2026-12-20T09:00:00.000Z",
            updatedAt: "2026-12-20T09:00:00.000Z",
            snapshot: {
              entryId: 123456,
              entryName: "Quota FC",
              baseGw: 3,
              squad: { bank: 15, free_transfers: 1, picks: makeTestPicks() },
              usedChips: [],
              usedChipsSynced: true,
              transfersByGw: {},
              chipsByGw: {},
              swapsByGw: {},
              captainByGw: {},
            },
          },
        ],
      })
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Quota FC")).toBeInTheDocument();
    });

    // Refresh starts out of persisted active draft; explicitly load Quota Plan first
    expect(screen.queryByText("Draft: Quota Plan")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Drafts \(1\/2\)/i }));
    const initDialog = screen.getByRole("dialog", { name: "Saved Drafts" });
    fireEvent.click(within(initDialog).getByRole("button", { name: "Load" }));
    expect(screen.getByText("Draft: Quota Plan")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Wildcard/i }));
    const updateBtn = screen.getByRole("button", { name: /Update Draft/i });

    const setItemSpy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation((key: string) => {
        if (key === "fpl_planner_v2_drafts") {
          throw new DOMException("QuotaExceededError", "QuotaExceededError");
        }
      });

    fireEvent.click(updateBtn);
    setItemSpy.mockRestore();

    const dialog = screen.getByRole("dialog", { name: "Saved Drafts" });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Unable to save drafts to browser storage."
    );
    assertNoExplainableCopy(dialog);
  });

  it("renders '—' and '— xP' when projections are missing/unloaded instead of coercing to 0.0, and sorts null metrics last", () => {
    const picks = makeTestPicks();
    const playersWithNulls: PlayerOut[] = TEST_PLAYERS.map((p, idx) =>
      idx === 0
        ? { ...p, form: null, selected_by_percent: null }
        : idx === 1
          ? { ...p, form: 0, selected_by_percent: 0 }
          : p
    );
    const playersById = new Map(playersWithNulls.map((p) => [p.id, p]));
    const emptyProjections = new Map();

    const { rerender } = render(
      <VisualPitch
        gwState={{
          gameweek: 3,
          picks,
          bank: 10,
          freeTransfersAvailable: 1,
          transfersThisGw: [],
          hitCost: 0,
          activeChip: null,
        }}
        activeGw={3}
        minGw={3}
        totalGameweeks={38}
        playersById={playersById}
        projectionsById={emptyProjections}
        fixtures={TEST_FIXTURES}
        customFdr={{ overall: {}, attack: {}, defence: {} }}
        fdrMode="overall"
        transferOutId={null}
        onChangeGw={() => {}}
        onSelectTransferOut={() => {}}
        onSwapPlayers={() => {}}
        onSetCaptain={() => {}}
        onInspectPlayer={() => {}}
        onUndoTransfer={() => {}}
      />
    );

    const pitch = screen.getByLabelText("Interactive Pitch");
    const gwXpLabel = within(pitch).getByText("GW3 xP").parentElement!;
    expect(gwXpLabel).toHaveTextContent("—");
    expect(gwXpLabel).not.toHaveTextContent("0.0");
    expect(within(pitch).getByText("Bench xP: —")).toBeInTheDocument();

    // Cycle stat mode to xP -> missing projections display "— xP" rather than "0.0 xP"
    fireEvent.click(within(pitch).getByRole("button", { name: "Stat: £" }));
    expect(within(pitch).getByRole("button", { name: "Stat: xP" })).toBeInTheDocument();
    expect(within(pitch).getAllByText("— xP").length).toBeGreaterThan(0);
    expect(within(pitch).queryByText("0.0 xP")).not.toBeInTheDocument();

    // DecisionWorkspace renders "—" for missing xP and sorts null form/ownership/xp last (below 0.0)
    rerender(
      <DecisionWorkspace
        players={playersWithNulls}
        playersById={playersById}
        projectionsById={emptyProjections}
        fixtures={TEST_FIXTURES}
        teams={[{ id: 1, shortName: "ARS" }, { id: 2, shortName: "AVL" }]}
        activeGw={3}
        baseGw={3}
        totalGameweeks={38}
        gwState={{
          gameweek: 3,
          picks,
          bank: 10,
          freeTransfersAvailable: 1,
          transfersThisGw: [],
          hitCost: 0,
          activeChip: null,
        }}
        planState={{
          entryId: null,
          entryName: "Test",
          baseGw: 3,
          squad: { bank: 10, free_transfers: 1, picks },
          usedChips: [],
          transfersByGw: {},
          chipsByGw: {},
          swapsByGw: {},
          captainByGw: {},
          watchlistIds: [],
          customFdr: { overall: {}, attack: {}, defence: {} },
          fdrMode: "overall",
        }}
        transferOutId={null}
        fdrMode="overall"
        onChangeFdrMode={() => {}}
        onSetCustomFdr={() => {}}
        onResetCustomFdr={() => {}}
        onSelectTransferIn={() => {}}
        onCancelTransferOut={() => {}}
        onToggleWatchlist={() => {}}
        onInspectPlayer={() => {}}
        onSelectGw={() => {}}
        optStartGw={3}
        optEndGw={38}
        maxTransfers={1}
        optimizing={false}
        optimizeResult={null}
        onChangeOptRange={() => {}}
        onChangeMaxTransfers={() => {}}
        onOptimize={() => {}}
        onApplyPlan={() => {}}
      />
    );

    const workspace = screen.getByLabelText("Decision Workspace");
    expect(within(workspace).getAllByText("—").length).toBeGreaterThanOrEqual(TEST_PLAYERS.length);
    expect(within(workspace).queryByText("0.0")).not.toBeInTheDocument();

    fireEvent.change(within(workspace).getByLabelText("Sort players by"), {
      target: { value: "ownership" },
    });
    const rows = within(workspace).getAllByRole("row").slice(1);
    // Raya has null ownership -> must sort after Martinez (0.0%) at the very bottom
    expect(rows[rows.length - 1]).toHaveTextContent("Raya");
    expect(rows[rows.length - 2]).toHaveTextContent("Martinez");

    // PlayersPage also sorts null form/ownership below 0.0
    rerender(
      <PlayersPage
        players={playersWithNulls}
        fixtures={TEST_FIXTURES}
        teams={[{ id: 1, shortName: "ARS" }, { id: 2, shortName: "AVL" }]}
        defaultGw={3}
        totalGameweeks={38}
        watchlistIds={[]}
        customFdr={{ overall: {}, attack: {}, defence: {} }}
        fdrMode="overall"
        onToggleWatchlist={() => {}}
        onInspectPlayer={() => {}}
      />
    );
    const pool = screen.getByLabelText("Player Pool & Insights Page");
    fireEvent.change(within(pool).getByLabelText("Sort players pool"), {
      target: { value: "form" },
    });
    const poolRows = within(pool).getAllByRole("row").slice(1);
    expect(poolRows[poolRows.length - 1]).toHaveTextContent("Raya");
    expect(poolRows[poolRows.length - 2]).toHaveTextContent("Martinez");
  });

  it("SquadSetup preserves explicit '0' Free Transfers and defaults empty input to 1", () => {
    const onSquadReady = vi.fn();
    render(<SquadSetup players={TEST_PLAYERS} onSquadReady={onSquadReady} />);

    fireEvent.click(screen.getByRole("button", { name: /Manual Squad Builder/i }));
    for (const p of TEST_PLAYERS) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(p.web_name) }));
    }

    const ftInput = screen.getByLabelText(/Free Transfers:/i);
    fireEvent.change(ftInput, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Use Manual Squad" }));

    expect(onSquadReady).toHaveBeenCalledTimes(1);
    expect(onSquadReady.mock.calls[0][0].free_transfers).toBe(0);

    fireEvent.change(ftInput, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Use Manual Squad" }));
    expect(onSquadReady).toHaveBeenCalledTimes(2);
    expect(onSquadReady.mock.calls[1][0].free_transfers).toBe(1);
  });

  it("auto-resyncs loaded fpl_id squad after a GW deadline advances past stored baseGw", async () => {
    const picks = makeTestPicks();
    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: 123456,
        entryName: "Pre-Deadline XI",
        baseGw: 2, // behind TEST_META.next_gameweek (3)
        squad: { picks, bank: 10, free_transfers: 1 },
        usedChips: [],
        usedChipsSynced: true,
        transfersByGw: {
          2: [{ gameweek: 2, out_player_id: 8, in_player_id: 9 }],
          4: [{ gameweek: 4, out_player_id: 10, in_player_id: 11 }],
        },
        chipsByGw: { 2: "bench_boost", 5: "triple_captain" },
        swapsByGw: {},
        captainByGw: {},
        watchlistIds: [],
        customFdr: { overall: {}, attack: {}, defence: {} },
        fdrMode: "overall",
      })
    );

    mockStandardApis();
    const entrySpy = vi.spyOn(apiClient, "getEntrySquad").mockResolvedValue({
      entry_id: 123456,
      entry_name: "Post-Deadline Synced XI",
      gameweek: 2,
      squad: { picks, bank: 35, free_transfers: 2 },
      used_chips: [],
      data_as_of: "2026-12-28T09:00:00Z",
      is_stale: false,
      disclaimer: "Read-only",
    });

    render(<App />);

    await waitFor(() => {
      expect(entrySpy).toHaveBeenCalledWith(123456, undefined, true);
    });
    await waitFor(() => {
      expect(screen.getByText("Post-Deadline Synced XI")).toBeInTheDocument();
    });

    const saved = JSON.parse(window.localStorage.getItem("fpl_planner_v2_state")!);
    expect(saved.baseGw).toBe(3);
    expect(saved.squad.bank).toBe(35);
    expect(saved.transfersByGw["2"]).toBeUndefined();
    expect(saved.transfersByGw["4"]).toHaveLength(1);
    expect(saved.chipsByGw["2"]).toBeUndefined();
    expect(saved.chipsByGw["5"]).toBe("triple_captain");
  });

  it("syncs updated live free_transfers under React StrictMode even when baseGw matches", async () => {
    const picks = makeTestPicks();
    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: 1368333,
        entryName: "Cached FT XI",
        baseGw: 3,
        squad: { picks, bank: 27, free_transfers: 1 },
        usedChips: [],
        usedChipsSynced: true,
        transfersByGw: {},
        chipsByGw: {},
        swapsByGw: {},
        captainByGw: {},
        watchlistIds: [],
        customFdr: { overall: {}, attack: {}, defence: {} },
        fdrMode: "overall",
      })
    );

    mockStandardApis();
    vi.spyOn(apiClient, "getActiveEntry").mockResolvedValue({
      has_active_entry: true,
      start_gameweek: 3,
      expires_at: "2027-01-04T09:00:00Z",
      entry: {
        entry_id: 1368333,
        entry_name: "Synced FT XI",
        gameweek: 2,
        squad: { picks, bank: 27, free_transfers: 4 },
        used_chips: [],
        data_as_of: TEST_META.data_as_of,
        is_stale: false,
        disclaimer: "Read-only",
      },
    });

    render(
      <StrictMode>
        <App />
      </StrictMode>
    );

    await waitFor(() => {
      expect(screen.getByText("Synced FT XI")).toBeInTheDocument();
    });
    const pitch = screen.getByLabelText("Interactive Pitch");
    await waitFor(() => {
      expect(within(pitch).getByText("0 / 4")).toBeInTheDocument();
    });

    const persisted = JSON.parse(window.localStorage.getItem("fpl_planner_v2_state")!);
    expect(persisted.squad.free_transfers).toBe(4);
  });

  it("exits active draft on landing/refresh and loads clean live squad with 4 FT", async () => {
    const picks = makeTestPicks();
    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: 1368333,
        entryName: "Drafted XI",
        baseGw: 3,
        squad: { picks, bank: 10, free_transfers: 1 },
        usedChips: [],
        usedChipsSynced: true,
        transfersByGw: { 3: [{ gameweek: 3, out_player_id: 13, in_player_id: 15 }] },
        chipsByGw: { 3: "wildcard" },
        swapsByGw: {},
        captainByGw: {},
        watchlistIds: [8],
        customFdr: { overall: { 1: 5 }, attack: {}, defence: {} },
        fdrMode: "overall",
      })
    );
    window.localStorage.setItem(
      "fpl_planner_v2_drafts",
      JSON.stringify({
        version: 1,
        activeDraftId: "d1",
        drafts: [
          {
            id: "d1",
            name: "Saved Plan",
            createdAt: "2026-12-20T09:00:00.000Z",
            updatedAt: "2026-12-20T09:00:00.000Z",
            snapshot: {
              entryId: 1368333,
              entryName: "Drafted XI",
              baseGw: 3,
              squad: { picks, bank: 10, free_transfers: 1 },
              usedChips: [],
              usedChipsSynced: true,
              transfersByGw: { 3: [{ gameweek: 3, out_player_id: 13, in_player_id: 15 }] },
              chipsByGw: { 3: "wildcard" },
              swapsByGw: {},
              captainByGw: {},
            },
          },
        ],
      })
    );

    mockStandardApis();
    vi.spyOn(apiClient, "getActiveEntry").mockResolvedValue({
      has_active_entry: true,
      start_gameweek: 3,
      expires_at: "2027-01-04T09:00:00Z",
      entry: {
        entry_id: 1368333,
        entry_name: "Clean Live XI",
        gameweek: 2,
        squad: { picks, bank: 27, free_transfers: 4 },
        used_chips: [],
        data_as_of: TEST_META.data_as_of,
        is_stale: false,
        disclaimer: "Read-only",
      },
    });

    render(
      <StrictMode>
        <App />
      </StrictMode>
    );

    await waitFor(() => {
      expect(screen.getByText("Clean Live XI")).toBeInTheDocument();
    });
    expect(screen.queryByText("Draft: Saved Plan")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Update Draft/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Drafts \(1\/2\)/i })).toBeInTheDocument();

    const pitch = screen.getByLabelText("Interactive Pitch");
    await waitFor(() => {
      expect(within(pitch).getByText("0 / 4")).toBeInTheDocument();
    });
    const persistedDrafts = JSON.parse(window.localStorage.getItem("fpl_planner_v2_drafts")!);
    expect(persistedDrafts.activeDraftId).toBeNull();
    expect(persistedDrafts.drafts).toHaveLength(1);
    const persistedState = JSON.parse(window.localStorage.getItem("fpl_planner_v2_state")!);
    expect(persistedState.transfersByGw).toEqual({});
    expect(persistedState.chipsByGw).toEqual({});
    expect(persistedState.watchlistIds).toEqual([8]);
    expect(persistedState.customFdr.overall[1]).toBe(5);
  });
});
