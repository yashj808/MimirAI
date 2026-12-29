import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { apiClient } from "../src/api/client";
import { TeamInsightsPage } from "../src/components/TeamInsightsPage";
import type { MetaResponse, TeamInsightsResponse } from "../src/types/fpl";

const TEST_META: MetaResponse = {
  season: "2026-27",
  current_gameweek: 17,
  next_gameweek: 18,
  total_gameweeks: 38,
  data_as_of: "2026-12-26T08:00:00Z",
  is_stale: false,
  stale_reason: null,
  parser_version: "0.1.0",
};

const GW18_INSIGHTS: TeamInsightsResponse = {
  gameweek: 18,
  total_gameweeks: 38,
  data_as_of: "2026-12-26T08:00:00Z",
  is_stale: false,
  attack_rankings: [
    {
      rank: 1,
      team_id: 1,
      fpl_id: 1,
      team_code: 3,
      team_name: "Arsenal",
      team_short_name: "ARS",
      league_position: 1,
      fixture_count: 2,
      is_double_gameweek: true,
      is_blank_gameweek: false,
      fixtures: [
        {
          fixture_id: 1801,
          opponent_id: 20,
          opponent_short_name: "WOL",
          opponent_name: "Wolves",
          is_home: true,
          fdr: 2,
          projected_goals: 2.35,
          projected_goals_conceded: 0.48,
          clean_sheet_pct: 61.9,
        },
        {
          fixture_id: 1802,
          opponent_id: 14,
          opponent_short_name: "LEE",
          opponent_name: "Leeds",
          is_home: false,
          fdr: null,
          projected_goals: 1.85,
          projected_goals_conceded: 0.85,
          clean_sheet_pct: 42.7,
        },
      ],
      projected_goals: 4.2,
      projected_goals_conceded: 1.33,
      clean_sheet_pct: 78.2,
    },
    {
      rank: 2,
      team_id: 11,
      fpl_id: 11,
      team_code: 14,
      team_name: "Liverpool",
      team_short_name: "LIV",
      league_position: 2,
      fixture_count: 1,
      is_double_gameweek: false,
      is_blank_gameweek: false,
      fixtures: [
        {
          fixture_id: 1803,
          opponent_id: 5,
          opponent_short_name: "BUR",
          opponent_name: "Burnley",
          is_home: true,
          fdr: 2,
          projected_goals: 2.18,
          projected_goals_conceded: 0.55,
          clean_sheet_pct: 57.7,
        },
      ],
      projected_goals: 2.18,
      projected_goals_conceded: 0.55,
      clean_sheet_pct: 57.7,
    },
    {
      rank: null,
      team_id: 6,
      fpl_id: 6,
      team_code: 8,
      team_name: "Chelsea",
      team_short_name: "CHE",
      league_position: 6,
      fixture_count: 0,
      is_double_gameweek: false,
      is_blank_gameweek: true,
      fixtures: [],
      projected_goals: null,
      projected_goals_conceded: null,
      clean_sheet_pct: null,
    },
  ],
  defence_rankings: [
    {
      rank: 1,
      team_id: 1,
      fpl_id: 1,
      team_code: 3,
      team_name: "Arsenal",
      team_short_name: "ARS",
      league_position: 1,
      fixture_count: 2,
      is_double_gameweek: true,
      is_blank_gameweek: false,
      fixtures: [
        {
          fixture_id: 1801,
          opponent_id: 20,
          opponent_short_name: "WOL",
          opponent_name: "Wolves",
          is_home: true,
          fdr: 2,
          projected_goals: 2.35,
          projected_goals_conceded: 0.48,
          clean_sheet_pct: 61.9,
        },
        {
          fixture_id: 1802,
          opponent_id: 14,
          opponent_short_name: "LEE",
          opponent_name: "Leeds",
          is_home: false,
          fdr: null,
          projected_goals: 1.85,
          projected_goals_conceded: 0.85,
          clean_sheet_pct: 42.7,
        },
      ],
      projected_goals: 4.2,
      projected_goals_conceded: 1.33,
      clean_sheet_pct: 78.2,
    },
    {
      rank: 2,
      team_id: 11,
      fpl_id: 11,
      team_code: 14,
      team_name: "Liverpool",
      team_short_name: "LIV",
      league_position: 2,
      fixture_count: 1,
      is_double_gameweek: false,
      is_blank_gameweek: false,
      fixtures: [
        {
          fixture_id: 1803,
          opponent_id: 5,
          opponent_short_name: "BUR",
          opponent_name: "Burnley",
          is_home: true,
          fdr: 2,
          projected_goals: 2.18,
          projected_goals_conceded: 0.55,
          clean_sheet_pct: 57.7,
        },
      ],
      projected_goals: 2.18,
      projected_goals_conceded: 0.55,
      clean_sheet_pct: 57.7,
    },
    {
      rank: null,
      team_id: 6,
      fpl_id: 6,
      team_code: 8,
      team_name: "Chelsea",
      team_short_name: "CHE",
      league_position: 6,
      fixture_count: 0,
      is_double_gameweek: false,
      is_blank_gameweek: true,
      fixtures: [],
      projected_goals: null,
      projected_goals_conceded: null,
      clean_sheet_pct: null,
    },
  ],
};

function assertNoExplainableCopy(root: HTMLElement) {
  expect(root.textContent ?? "").not.toMatch(/explainable/i);
  root.querySelectorAll("[aria-label]").forEach((el) => {
    expect(el.getAttribute("aria-label") ?? "").not.toMatch(/explainable/i);
  });
}

function mockBootstrapApis(metaOverride: MetaResponse = TEST_META) {
  vi.spyOn(apiClient, "getMeta").mockResolvedValue(metaOverride);
  vi.spyOn(apiClient, "getPlayers").mockResolvedValue({
    players: [],
    count: 0,
    data_as_of: metaOverride.data_as_of,
    is_stale: metaOverride.is_stale,
  });
  vi.spyOn(apiClient, "getFixtures").mockResolvedValue({
    fixtures: [],
    start_gameweek: metaOverride.next_gameweek ?? 18,
    end_gameweek: 38,
    data_as_of: metaOverride.data_as_of,
    is_stale: metaOverride.is_stale,
  });
  vi.spyOn(apiClient, "getActiveEntry").mockResolvedValue({
    has_active_entry: false,
    start_gameweek: metaOverride.next_gameweek ?? 18,
    entry: null,
    expires_at: null,
  });
}

describe("TeamInsightsPage & Sidebar Navigation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  it("navigates via left sidebar Team Insights item and renders rankings without explainable copy", async () => {
    mockBootstrapApis();
    const insightsSpy = vi
      .spyOn(apiClient, "getTeamInsights")
      .mockResolvedValue(GW18_INSIGHTS);

    const { container } = render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Data Fresh")).toBeInTheDocument();
    });

    const nav = screen.getByRole("complementary", { name: "Primary navigation" });
    const teamInsightsNavBtn = within(nav).getByRole("button", {
      name: /Team Insights/i,
    });
    expect(teamInsightsNavBtn).toBeInTheDocument();
    expect(teamInsightsNavBtn.querySelector("svg")).not.toBeNull();

    fireEvent.click(teamInsightsNavBtn);

    expect(window.location.pathname).toBe("/team-insights");
    await waitFor(() => {
      expect(insightsSpy).toHaveBeenCalled();
    });

    const attackRegion = screen.getByLabelText("Best Attack Rankings");
    const defenceRegion = screen.getByLabelText("Best Defence Rankings");

    expect(within(attackRegion).getByText("Best Attack")).toBeInTheDocument();
    expect(within(attackRegion).getByText("Projected Goals")).toBeInTheDocument();
    expect(within(attackRegion).getByText("Arsenal")).toBeInTheDocument();
    expect(within(attackRegion).getByText("4.20")).toBeInTheDocument();
    expect(within(attackRegion).getByText("DGW")).toBeInTheDocument();
    expect(within(attackRegion).getByText(/vs WOL \(H\)/i)).toBeInTheDocument();
    expect(within(attackRegion).getByText(/@ LEE \(A\)/i)).toBeInTheDocument();

    expect(within(defenceRegion).getByText("Best Defence")).toBeInTheDocument();
    expect(within(defenceRegion).getByText("Clean Sheet %")).toBeInTheDocument();
    expect(within(defenceRegion).getByText("78.2%")).toBeInTheDocument();
    expect(within(defenceRegion).getByText("57.7%")).toBeInTheDocument();

    // BGW handling
    expect(within(attackRegion).getByText("Chelsea")).toBeInTheDocument();
    expect(within(attackRegion).getByText("BGW")).toBeInTheDocument();
    expect(within(attackRegion).getByText(/No fixture/i)).toBeInTheDocument();

    // Null FDR preserved as "—" with Difficulty unknown label, never coerced to 3
    expect(within(attackRegion).queryByLabelText("Difficulty 3")).not.toBeInTheDocument();
    expect(within(attackRegion).queryByTitle("FDR 3")).not.toBeInTheDocument();
    expect(within(attackRegion).getByLabelText("Difficulty unknown")).toHaveTextContent("—");
    expect(within(attackRegion).getAllByLabelText("Difficulty 2").length).toBe(2);
    expect(within(attackRegion).getAllByText("—").length).toBeGreaterThanOrEqual(2);

    assertNoExplainableCopy(container);
  });

  it("omits ?gameweek= on direct /team-insights load, hydrates GW18, supports GW38, and renders no Refresh FPL Data button", async () => {
    window.history.replaceState({}, "", "/team-insights");

    let resolveMeta!: (value: MetaResponse) => void;
    const pendingMeta = new Promise<MetaResponse>((res) => {
      resolveMeta = res;
    });
    vi.spyOn(apiClient, "getMeta").mockReturnValue(pendingMeta);
    vi.spyOn(apiClient, "getPlayers").mockResolvedValue({
      players: [],
      count: 0,
      data_as_of: TEST_META.data_as_of,
      is_stale: false,
    });
    vi.spyOn(apiClient, "getFixtures").mockResolvedValue({
      fixtures: [],
      start_gameweek: 18,
      end_gameweek: 38,
      data_as_of: TEST_META.data_as_of,
      is_stale: false,
    });
    vi.spyOn(apiClient, "getActiveEntry").mockResolvedValue({
      has_active_entry: false,
      start_gameweek: 18,
      entry: null,
      expires_at: null,
    });

    const insightsSpy = vi
      .spyOn(apiClient, "getTeamInsights")
      .mockImplementation(async (gw?: number) => {
        if (gw === 38) {
          return { ...GW18_INSIGHTS, gameweek: 38 };
        }
        return GW18_INSIGHTS;
      });

    const { container } = render(<App />);

    // Initial direct load calls getTeamInsights(undefined) without locking onto GW1
    await waitFor(() => {
      expect(insightsSpy).toHaveBeenCalledWith(undefined);
    });

    resolveMeta(TEST_META);

    const gwSelect = (await screen.findByLabelText(
      "Select team insights gameweek"
    )) as HTMLSelectElement;
    await waitFor(() => {
      expect(gwSelect.value).toBe("18");
    });

    // Supports up to GW38
    expect(within(gwSelect).getByRole("option", { name: "GW38" })).toBeInTheDocument();
    fireEvent.change(gwSelect, { target: { value: "38" } });
    await waitFor(() => {
      expect(insightsSpy).toHaveBeenCalledWith(38);
    });

    // Manual Refresh FPL Data button is removed from the UI
    expect(screen.queryByRole("button", { name: /Refresh FPL Data/i })).toBeNull();
    assertNoExplainableCopy(container);
  });

  it("renders stale indicator, loading, error/retry, and empty states cleanly", async () => {
    const insightsSpy = vi
      .spyOn(apiClient, "getTeamInsights")
      .mockRejectedValueOnce(new Error("Team insights endpoint failed"))
      .mockResolvedValueOnce({
        gameweek: 18,
        total_gameweeks: 38,
        attack_rankings: [],
        defence_rankings: [],
        data_as_of: null,
        is_stale: true,
      });

    const { container } = render(
      <TeamInsightsPage
        defaultGw={18}
        totalGameweeks={38}
        customFdr={{ overall: {}, attack: {}, defence: {} }}
        fdrMode="overall"
      />
    );

    expect(screen.getByRole("status")).toHaveTextContent(/Loading team insights for GW18/i);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Team insights endpoint failed/i);
    });

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(insightsSpy).toHaveBeenCalledTimes(2);
    });

    expect(screen.getByText(/Stale \/ Cached/i)).toBeInTheDocument();
    expect(screen.getByText(/No snapshot/i)).toBeInTheDocument();
    expect(screen.getByText(/No team insights available for GW18/i)).toBeInTheDocument();
    assertNoExplainableCopy(container);
  });

  it("renders official team logo badges when team_code is present and falls back to short name on error", async () => {
    vi.spyOn(apiClient, "getTeamInsights").mockResolvedValue(GW18_INSIGHTS);

    render(
      <TeamInsightsPage
        defaultGw={18}
        totalGameweeks={38}
        customFdr={{ overall: {}, attack: {}, defence: {} }}
        fdrMode="overall"
      />
    );

    const attackCard = await screen.findByLabelText("Best Attack Rankings");
    const arsLogo = within(attackCard).getByRole("img", { name: "Arsenal logo" });
    expect(arsLogo).toHaveAttribute(
      "src",
      "https://resources.premierleague.com/premierleague/badges/70/t3.png"
    );

    fireEvent.error(arsLogo);
    expect(within(attackCard).queryByRole("img", { name: "Arsenal logo" })).not.toBeInTheDocument();
    expect(within(attackCard).getByLabelText("Arsenal badge")).toHaveTextContent("ARS");
  });
});
