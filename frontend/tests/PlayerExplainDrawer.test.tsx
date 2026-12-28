import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../src/api/client";
import { PlayerExplainDrawer } from "../src/components/PlayerExplainDrawer";
import type {
  CustomFdrMap,
  FixtureOut,
  PlayerInsightsResponse,
  PlayerOut,
  PlayerProjection,
} from "../src/types/fpl";

function makePlayer(overrides: Partial<PlayerOut> = {}): PlayerOut {
  return {
    id: 8,
    fpl_id: 19,
    team_id: 1,
    team_short_name: "ARS",
    team_code: 3,
    photo_code: 223340,
    name: "Bukayo Saka",
    web_name: "Saka",
    position: "MID",
    price: 100,
    availability: "a",
    chance_of_playing_next_round: 100,
    selected_by_percent: 38.5,
    form: 7.2,
    total_points: 55,
    minutes: 450,
    ...overrides,
  };
}

function makeProjection(overrides: Partial<PlayerProjection> = {}): PlayerProjection {
  return {
    player_id: 8,
    gameweek: 3,
    expected_points: 6.4,
    expected_minutes: 85,
    range: [2.9, 11.6],
    drivers: ["High expected minutes", "Strong recent form (7.2)"],
    components: {
      appearance: 2.0,
      attacking: 3.5,
      clean_sheet: 0.3,
      fixture_adjustment: 0.6,
    },
    data_as_of: "2026-12-13T07:00:00Z",
    ...overrides,
  };
}

function makeInsights(
  player: PlayerOut,
  overrides: Partial<PlayerInsightsResponse> = {}
): PlayerInsightsResponse {
  return {
    player,
    recent_history: [
      {
        gameweek: 1,
        opponent_short: "WOL",
        is_home: true,
        minutes: 90,
        points: 10,
        goals: 1,
        assists: 1,
        xg: 0.65,
        xa: 0.42,
        saves: 0,
        clean_sheets: 1,
      },
      {
        gameweek: 2,
        opponent_short: "AVL",
        is_home: false,
        minutes: 82,
        points: 6,
        goals: 0,
        assists: 1,
        xg: 0.45,
        xa: 0.58,
        saves: 0,
        clean_sheets: 0,
      },
    ],
    xg_per_90: 0.55,
    xa_per_90: 0.5,
    avg_minutes_recent: 86,
    matchup_context: {
      gameweek: 3,
      opponent_id: 2,
      opponent_short: "AVL",
      is_home: true,
      official_fdr: 3,
      team_attack_strength: 1320,
      opponent_defence_strength: 1210,
      summary: "Favourable attacking matchup at home.",
    },
    data_as_of: "2026-12-13T07:00:00Z",
    is_stale: false,
    ...overrides,
  };
}

function makeFixtures(count = 3, startGw = 3): FixtureOut[] {
  return Array.from({ length: count }, (_, idx) => {
    const gw = startGw + idx;
    const isHome = idx % 2 === 0;
    return {
      id: 100 + idx,
      fpl_id: 100 + idx,
      gameweek: gw,
      home_team_id: isHome ? 1 : 2 + (idx % 3),
      home_team_short: isHome ? "ARS" : ["AVL", "LIV", "MCI"][idx % 3],
      away_team_id: isHome ? 2 + (idx % 3) : 1,
      away_team_short: isHome ? ["AVL", "LIV", "MCI"][idx % 3] : "ARS",
      kickoff_at: null,
      home_difficulty: 3,
      away_difficulty: 4,
      finished: false,
    };
  });
}

function assertNoExplainableCopy(dialog: HTMLElement) {
  expect(dialog.textContent ?? "").not.toMatch(/explainable/i);
  const ariaElements = dialog.querySelectorAll("[aria-label]");
  expect(dialog.getAttribute("aria-label") ?? "").not.toMatch(/explainable/i);
  ariaElements.forEach((el) => {
    expect(el.getAttribute("aria-label") ?? "").not.toMatch(/explainable/i);
  });
}

describe("PlayerExplainDrawer", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null when player is null", () => {
    const spy = vi.spyOn(apiClient, "getPlayerInsights");
    const { container } = render(
      <PlayerExplainDrawer
        player={null}
        projection={null}
        upcomingFixtures={[]}
        onClose={() => {}}
      />
    );
    expect(container.firstChild).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  describe("Hero identity, availability statuses, and captaincy callbacks", () => {
    it.each([
      { availability: "a", chance: 100, expectedLabel: "Available · 100%" },
      { availability: "d", chance: 75, expectedLabel: "Doubtful · 75%" },
      { availability: "d", chance: null, expectedLabel: "Doubtful · Chance: Unknown" },
      { availability: "i", chance: 0, expectedLabel: "Injured · 0%" },
      { availability: "s", chance: 0, expectedLabel: "Suspended · 0%" },
      { availability: "u", chance: null, expectedLabel: "Unavailable" },
    ])(
      "renders availability badge for availability=$availability chance=$chance",
      async ({ availability, chance, expectedLabel }) => {
        const player = makePlayer({
          availability,
          chance_of_playing_next_round: chance,
        });
        vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue(
          makeInsights(player)
        );

        render(
          <PlayerExplainDrawer
            player={player}
            projection={makeProjection()}
            upcomingFixtures={[]}
            activeGw={3}
            onClose={() => {}}
          />
        );

        const dialog = screen.getByRole("dialog", { name: "Player Insights" });
        expect(within(dialog).getByText(expectedLabel)).toBeInTheDocument();
        await waitFor(() => {
          expect(within(dialog).getByText("0.55")).toBeInTheDocument();
        });
        assertNoExplainableCopy(dialog);
      }
    );

    it("renders player basics, unknown selected/form fallbacks, and C/VC toggle callbacks", async () => {
      const player = makePlayer({
        selected_by_percent: null,
        form: null,
        total_points: 112,
        minutes: 1530,
        price: 105,
      });
      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue(
        makeInsights(player)
      );
      const onMakeCaptain = vi.fn();
      const onMakeViceCaptain = vi.fn();

      const { rerender } = render(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection()}
          upcomingFixtures={[]}
          activeGw={3}
          canCaptain={true}
          isCaptain={false}
          isViceCaptain={false}
          onMakeCaptain={onMakeCaptain}
          onMakeViceCaptain={onMakeViceCaptain}
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      expect(within(dialog).getByText("Bukayo Saka")).toBeInTheDocument();
      expect(within(dialog).getByText(/Display name: Saka/i)).toBeInTheDocument();
      expect(within(dialog).getByText("MID")).toBeInTheDocument();
      expect(within(dialog).getByText("ARS")).toBeInTheDocument();
      expect(within(dialog).getByText("£10.5m")).toBeInTheDocument();
      expect(within(dialog).getAllByText("Unknown").length).toBeGreaterThanOrEqual(2);
      expect(within(dialog).getByText("112")).toBeInTheDocument();
      expect(within(dialog).getByText("1530")).toBeInTheDocument();

      fireEvent.click(within(dialog).getByRole("button", { name: "Make Captain" }));
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Make Vice-Captain" })
      );
      expect(onMakeCaptain).toHaveBeenCalledTimes(1);
      expect(onMakeViceCaptain).toHaveBeenCalledTimes(1);

      rerender(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection()}
          upcomingFixtures={[]}
          activeGw={3}
          canCaptain={true}
          isCaptain={true}
          isViceCaptain={false}
          onMakeCaptain={onMakeCaptain}
          onMakeViceCaptain={onMakeViceCaptain}
          onClose={() => {}}
        />
      );

      expect(
        within(dialog).getByRole("button", { name: "Captain (C)" })
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: "Make Vice-Captain" })
      ).toBeInTheDocument();

      await waitFor(() => {
        expect(within(dialog).getByText("0.55")).toBeInTheDocument();
      });
      assertNoExplainableCopy(dialog);
    });
  });

  describe("Source-of-truth precedence and stale reset on player/GW switch", () => {
    it("gives player prop precedence over differing insights.player and clears stale insights/errors immediately on player or GW switch", async () => {
      const playerA = makePlayer({
        id: 8,
        team_id: 1,
        team_short_name: "ARS",
        name: "Bukayo Saka",
        web_name: "Saka",
        availability: "a",
        chance_of_playing_next_round: 100,
      });
      const playerB = makePlayer({
        id: 9,
        team_id: 3,
        team_short_name: "LIV",
        name: "Mohamed Salah",
        web_name: "Salah",
        price: 130,
        availability: "d",
        chance_of_playing_next_round: 50,
      });
      const mismatchedInsightsPlayer = makePlayer({
        id: 8,
        team_id: 2,
        team_short_name: "AVL",
        name: "Wrong Stale Name",
        web_name: "Wrong",
        availability: "i",
        chance_of_playing_next_round: 0,
      });

      let resolveSecond!: (value: PlayerInsightsResponse) => void;
      const pendingSecond = new Promise<PlayerInsightsResponse>((res) => {
        resolveSecond = res;
      });
      let resolveThird!: (value: PlayerInsightsResponse) => void;
      const pendingThird = new Promise<PlayerInsightsResponse>((res) => {
        resolveThird = res;
      });

      const spy = vi
        .spyOn(apiClient, "getPlayerInsights")
        .mockResolvedValueOnce(
          makeInsights(mismatchedInsightsPlayer, {
            xg_per_90: 0.77,
            matchup_context: {
              gameweek: 3,
              opponent_id: 2,
              opponent_short: "AVL",
              is_home: true,
              official_fdr: 3,
              team_attack_strength: 1300,
              opponent_defence_strength: 1200,
              summary: "Player A GW3 summary",
            },
          })
        )
        .mockReturnValueOnce(pendingSecond)
        .mockRejectedValueOnce(new Error("Temporary upstream failure"))
        .mockReturnValueOnce(pendingThird);

      const fixtures: FixtureOut[] = [
        {
          id: 201,
          fpl_id: 201,
          gameweek: 3,
          home_team_id: 1,
          home_team_short: "ARS",
          away_team_id: 2,
          away_team_short: "AVL",
          kickoff_at: null,
          home_difficulty: 3,
          away_difficulty: 4,
          finished: false,
        },
        {
          id: 202,
          fpl_id: 202,
          gameweek: 4,
          home_team_id: 3,
          home_team_short: "LIV",
          away_team_id: 4,
          away_team_short: "MCI",
          kickoff_at: null,
          home_difficulty: 4,
          away_difficulty: 4,
          finished: false,
        },
      ];

      const { rerender } = render(
        <PlayerExplainDrawer
          player={playerA}
          projection={makeProjection()}
          upcomingFixtures={fixtures}
          activeGw={3}
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      await waitFor(() => {
        expect(within(dialog).getByText("0.77")).toBeInTheDocument();
      });

      // Player prop takes precedence over mismatched insights.player
      expect(within(dialog).getByText("Bukayo Saka")).toBeInTheDocument();
      expect(within(dialog).queryByText("Wrong Stale Name")).not.toBeInTheDocument();
      expect(within(dialog).getByText("Available · 100%")).toBeInTheDocument();
      expect(within(dialog).getByText("GW3: vs AVL")).toHaveAttribute(
        "title",
        "FDR 3"
      );

      // Switching player.id immediately clears stale insights before new fetch resolves
      rerender(
        <PlayerExplainDrawer
          player={playerB}
          projection={makeProjection({ player_id: 9, expected_points: 8.1 })}
          upcomingFixtures={fixtures}
          activeGw={3}
          onClose={() => {}}
        />
      );

      expect(within(dialog).queryByText("0.77")).not.toBeInTheDocument();
      expect(within(dialog).queryByText("Player A GW3 summary")).not.toBeInTheDocument();
      expect(within(dialog).getByRole("status")).toBeInTheDocument();
      expect(within(dialog).getByText("Mohamed Salah")).toBeInTheDocument();

      resolveSecond(
        makeInsights(playerB, {
          xg_per_90: 0.88,
          matchup_context: {
            gameweek: 3,
            opponent_id: 4,
            opponent_short: "MCI",
            is_home: true,
            official_fdr: 4,
            team_attack_strength: 1350,
            opponent_defence_strength: 1300,
            summary: "Player B GW3 summary",
          },
        })
      );

      await waitFor(() => {
        expect(within(dialog).getByText("0.88")).toBeInTheDocument();
      });

      // Switching activeGw triggers an error on GW4, then switching to GW5 clears the error immediately
      rerender(
        <PlayerExplainDrawer
          player={playerB}
          projection={null}
          upcomingFixtures={fixtures}
          activeGw={4}
          onClose={() => {}}
        />
      );

      await waitFor(() => {
        expect(within(dialog).getByRole("alert")).toHaveTextContent(
          /Temporary upstream failure/i
        );
      });

      rerender(
        <PlayerExplainDrawer
          player={playerB}
          projection={null}
          upcomingFixtures={fixtures}
          activeGw={5}
          onClose={() => {}}
        />
      );

      expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
      expect(within(dialog).getByRole("status")).toBeInTheDocument();

      resolveThird(makeInsights(playerB, { xg_per_90: 0.61 }));
      await waitFor(() => {
        expect(within(dialog).getByText("0.61")).toBeInTheDocument();
      });
      expect(spy).toHaveBeenCalledTimes(4);
      assertNoExplainableCopy(dialog);
    });
  });

  describe("Projection spotlight, components, fallback, and empty state", () => {
    it("renders null component as — and falls back to insights.projection when prop is missing or mismatched GW", async () => {
      const player = makePlayer();
      const insightsProj = makeProjection({
        gameweek: 12,
        expected_points: 7.85,
        expected_minutes: 88,
        range: [3.4, 13.2],
        components: {
          appearance: 2.0,
          attacking: 4.1,
          clean_sheet: null,
          fixture_adjustment: 0.4,
        },
        drivers: ["Strong home fixture in GW12"],
      });

      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue(
        makeInsights(player, { projection: insightsProj })
      );

      render(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection({ gameweek: 3, expected_points: 5.1 })}
          upcomingFixtures={[]}
          activeGw={12}
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      await waitFor(() => {
        expect(within(dialog).getByText("7.85")).toBeInTheDocument();
      });
      expect(within(dialog).getByText("GW12 Projected Points")).toBeInTheDocument();
      expect(within(dialog).getByText(/Expected Minutes: 88/i)).toBeInTheDocument();
      expect(within(dialog).getByText(/3\.4 – 13\.2/)).toBeInTheDocument();
      expect(within(dialog).getByText("Clean Sheet")).toBeInTheDocument();
      expect(within(dialog).getByText("—")).toBeInTheDocument();
      expect(
        within(dialog).getByText(/Strong home fixture in GW12/i)
      ).toBeInTheDocument();
      assertNoExplainableCopy(dialog);
    });

    it("renders clean empty state when both projection prop and insights.projection are null", async () => {
      const player = makePlayer();
      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue(
        makeInsights(player, { projection: null })
      );

      render(
        <PlayerExplainDrawer
          player={player}
          projection={null}
          upcomingFixtures={[]}
          activeGw={3}
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      await waitFor(() => {
        expect(within(dialog).getByText("0.55")).toBeInTheDocument();
      });
      expect(
        within(dialog).getByText(/No gameweek projection loaded yet/i)
      ).toBeInTheDocument();
      assertNoExplainableCopy(dialog);
    });
  });

  describe("Insights loading, non-blocking error, null preservation, negative/zero trend, matchup, and freshness", () => {
    it("shows loading status then non-blocking error banner while hero, projection, and fixtures remain visible", async () => {
      const player = makePlayer();
      vi.spyOn(apiClient, "getPlayerInsights").mockRejectedValue(
        new Error("Network offline")
      );

      render(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection()}
          upcomingFixtures={makeFixtures(2, 3)}
          activeGw={3}
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      expect(within(dialog).getByRole("status")).toHaveTextContent(
        /Loading recent form/i
      );
      assertNoExplainableCopy(dialog);

      await waitFor(() => {
        expect(within(dialog).getByRole("alert")).toHaveTextContent(
          /Detailed insights unavailable: Network offline/i
        );
      });

      // Hero + projection + fixtures stay visible
      expect(within(dialog).getByText("Bukayo Saka")).toBeInTheDocument();
      expect(within(dialog).getByText("6.40")).toBeInTheDocument();
      expect(within(dialog).getByText("GW3: vs AVL")).toHaveAttribute(
        "title",
        "FDR 3"
      );
      assertNoExplainableCopy(dialog);
    });

    it("preserves nulls as — (never coerces to 0), handles negative and all-zero trend values, and renders stale footer", async () => {
      const gkp = makePlayer({
        id: 1,
        position: "GKP",
        name: "David Raya",
        web_name: "Raya",
      });
      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue(
        makeInsights(gkp, {
          xg_per_90: null,
          xa_per_90: null,
          avg_minutes_recent: null,
          is_stale: true,
          data_as_of: "2026-12-12T10:00:00Z",
          recent_history: [
            {
              gameweek: 1,
              opponent_short: "MCI",
              is_home: false,
              minutes: null,
              points: null,
              goals: null,
              assists: null,
              xg: null,
              xa: null,
              saves: null,
              clean_sheets: null,
            },
            {
              gameweek: 2,
              opponent_short: "CHE",
              is_home: true,
              minutes: 15,
              points: -2,
              goals: 0,
              assists: 0,
              xg: 0.0,
              xa: 0.0,
              saves: 1,
              clean_sheets: 0,
            },
          ],
        })
      );

      render(
        <PlayerExplainDrawer
          player={gkp}
          projection={makeProjection({ player_id: 1 })}
          upcomingFixtures={[]}
          activeGw={3}
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      await waitFor(() => {
        expect(within(dialog).getByText("Stale / Cached")).toBeInTheDocument();
      });

      // Rate tiles remain rendered even when xg_per_90 & xa_per_90 are null
      expect(within(dialog).getByText("xG / 90")).toBeInTheDocument();
      expect(within(dialog).getByText("xA / 90")).toBeInTheDocument();
      expect(within(dialog).getByText("Avg Mins")).toBeInTheDocument();

      // GKP column header CS/Sv and null preservation in GW1 row
      expect(within(dialog).getByText("CS/Sv")).toBeInTheDocument();
      const historyTable = within(dialog).getByRole("table");
      const gw1Row = within(historyTable).getByText("GW1").closest("tr")!;
      const gw1Cells = within(gw1Row).getAllByRole("cell");
      expect(gw1Cells[1]).toHaveTextContent("—"); // minutes
      expect(gw1Cells[2]).toHaveTextContent("—"); // points
      expect(gw1Cells[3]).toHaveTextContent("—/—"); // goals/assists (never 0/0)
      expect(gw1Cells[4]).toHaveTextContent("—/—"); // xg/xa
      expect(gw1Cells[5]).toHaveTextContent("—/—"); // clean_sheets/saves

      // Negative points (-2) rendered cleanly in history table
      const gw2Row = within(historyTable).getByText("GW2").closest("tr")!;
      expect(within(gw2Row).getByText("-2")).toBeInTheDocument();

      // Matchup context card & team/opp strengths
      expect(within(dialog).getByText("1320")).toBeInTheDocument();
      expect(within(dialog).getByText("1210")).toBeInTheDocument();

      assertNoExplainableCopy(dialog);
    });

    it("falls back to Venue/Opponent cards when team strength values are 0 or null and omits trend chart", async () => {
      const player = makePlayer();
      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue(
        makeInsights(player, {
          matchup_context: {
            gameweek: 17,
            opponent_id: 2,
            opponent_short: "LEE",
            is_home: true,
            official_fdr: 3,
            team_attack_strength: 0,
            opponent_defence_strength: 0,
            summary: "Balanced home matchup vs LEE (Official FDR 3).",
          },
          recent_history: [
            {
              gameweek: 1,
              opponent_short: "AVL",
              is_home: true,
              minutes: 0,
              points: 0,
              goals: 0,
              assists: 0,
              xg: 0,
              xa: 0,
              saves: 0,
              clean_sheets: 0,
            },
          ],
        })
      );

      render(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection()}
          upcomingFixtures={[]}
          activeGw={17}
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      await waitFor(() => {
        expect(within(dialog).getByText("Live Snapshot")).toBeInTheDocument();
      });

      expect(within(dialog).queryByText("Team Attack")).not.toBeInTheDocument();
      expect(within(dialog).queryByText("Opp Defence")).not.toBeInTheDocument();
      expect(within(dialog).getByText("Venue")).toBeInTheDocument();
      expect(within(dialog).getByText("Home")).toBeInTheDocument();
      expect(within(dialog).getByText("Opponent")).toBeInTheDocument();
      expect(within(dialog).getByText("LEE")).toBeInTheDocument();
      expect(
        within(dialog).queryByLabelText("Recent gameweek points trend")
      ).not.toBeInTheDocument();
      assertNoExplainableCopy(dialog);
    });
  });

  describe("Synchronized Custom 1–5 FDR, GW38 expansion, and dismissal controls", () => {
    it("applies customFdr and fdrMode to upcoming fixtures and matchup context, and expands >6 fixtures up to GW38", async () => {
      const player = makePlayer({ team_id: 1, team_short_name: "ARS" });
      const fixtures = makeFixtures(10, 3);
      // Include a GW38 fixture to verify full-season support
      fixtures[9] = {
        ...fixtures[9],
        gameweek: 38,
        home_team_id: 1,
        home_team_short: "ARS",
        away_team_id: 2,
        away_team_short: "AVL",
      };

      const customFdr: CustomFdrMap = {
        overall: {},
        attack: { 2: 5 }, // AVL custom attack FDR 5
        defence: {},
      };

      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue(
        makeInsights(player)
      );

      render(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection()}
          upcomingFixtures={fixtures}
          activeGw={3}
          customFdr={customFdr}
          fdrMode="attack"
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      await waitFor(() => {
        expect(within(dialog).getByText("FDR 5 (Custom)")).toBeInTheDocument();
      });

      expect(
        within(dialog).getByText(/Upcoming Fixtures · FDR \(attack\)/i)
      ).toBeInTheDocument();
      expect(within(dialog).getByText("Custom FDR active")).toBeInTheDocument();
      const gw3Pill = within(dialog).getByText("GW3: vs AVL");
      expect(gw3Pill).toBeInTheDocument();
      expect(gw3Pill).toHaveAttribute("title", "FDR 5");

      // Initially capped at 6 visible pills, GW38 hidden until expanded
      expect(within(dialog).queryByText(/GW38:/i)).not.toBeInTheDocument();
      fireEvent.click(
        within(dialog).getByRole("button", { name: /Show all 10 \(to GW38\)/i })
      );
      expect(within(dialog).getByText("GW38: vs AVL")).toHaveAttribute(
        "title",
        "FDR 5"
      );

      fireEvent.click(within(dialog).getByRole("button", { name: "Show next 6" }));
      expect(within(dialog).queryByText(/GW38:/i)).not.toBeInTheDocument();

      assertNoExplainableCopy(dialog);
    });

    it("supports dismissal via Close button, backdrop click, and Escape key while ignoring clicks inside aside", async () => {
      const player = makePlayer();
      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue(
        makeInsights(player)
      );
      const onClose = vi.fn();

      render(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection()}
          upcomingFixtures={[]}
          activeGw={3}
          onClose={onClose}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      await waitFor(() => {
        expect(within(dialog).getByText("0.55")).toBeInTheDocument();
      });

      // Clicking inside the panel must not close
      fireEvent.click(within(dialog).getByText("Bukayo Saka"));
      expect(onClose).not.toHaveBeenCalled();

      // Close button
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      expect(onClose).toHaveBeenCalledTimes(1);

      // Backdrop click
      fireEvent.click(dialog);
      expect(onClose).toHaveBeenCalledTimes(2);

      // Escape key
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(3);
    });

    it("surfaces yellow card suspension risk badge for GW19 and GW38 rules", async () => {
      const player = makePlayer({ yellow_cards: 4 });
      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue(
        makeInsights(player, {
          discipline_risk: {
            yellow_cards: 4,
            red_cards: 0,
            threshold: 5,
            cutoff_gameweek: 19,
            cards_remaining: 1,
            ban_matches: 1,
            is_one_card_away: true,
            is_threshold_reached: false,
            summary: "4 yellow cards: 1 yellow card away from a 1-match suspension (cutoff GW19).",
          },
        })
      );

      render(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection({ gameweek: 18 })}
          upcomingFixtures={[]}
          activeGw={18}
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      await waitFor(() => {
        expect(within(dialog).getByText("4 YC · 1 from ban (GW19)")).toBeInTheDocument();
      });
      assertNoExplainableCopy(dialog);
    });
  });

  describe("Enriched Matchup Context and legacy mock fallback", () => {
    it("renders verdict, pros, cons, conclusion, real records, #league_position, xGC/90, zero-strength suppression, Custom FDR separation, and omits PlayerRecentTrend", async () => {
      const player = makePlayer({ team_id: 1, team_short_name: "ARS" });
      const fixtures = makeFixtures(2, 3);
      const customFdr: CustomFdrMap = {
        overall: { 2: 5 },
        attack: {},
        defence: {},
      };

      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue(
        makeInsights(player, {
          matchup_context: {
            gameweek: 3,
            opponent_id: 2,
            opponent_short: "AVL",
            is_home: true,
            official_fdr: 2,
            team_attack_strength: 0,
            opponent_defence_strength: 0,
            strength_data_available: false,
            verdict: "Favorable",
            verdict_score: 2.3,
            conclusion:
              "Favorable home matchup vs AVL (net +2.3): Official FDR 2 is tempered by away threat.",
            summary:
              "Favorable home matchup vs AVL (net +2.3): Official FDR 2 is tempered by away threat.",
            pros: [
              {
                label: "Official FDR 2",
                detail: "Favorable official fixture difficulty (2/5) against AVL.",
                impact: 1.5,
              },
              {
                label: "High xGI Involvement",
                detail: "Saka averages 0.85 xGI/90.",
                impact: 1.2,
              },
            ],
            cons: [
              {
                label: "Fitness Doubt",
                detail: "Minor knock monitored ahead of kickoff.",
                impact: -0.4,
              },
            ],
            own_team_record: {
              team_short: "ARS",
              league_position: 1,
              played: 6,
              wins: 4,
              draws: 1,
              losses: 1,
              goals_for: 14,
              goals_against: 5,
              clean_sheets: 3,
              venue_scope: "home",
              venue_played: 3,
              venue_wins: 3,
              venue_draws: 0,
              venue_losses: 0,
              venue_goals_for: 8,
              venue_goals_against: 1,
              venue_clean_sheets: 2,
              xgc_per_90: 0.72,
            },
            opponent_record: {
              team_short: "AVL",
              league_position: 8,
              played: 6,
              wins: 3,
              draws: 1,
              losses: 2,
              goals_for: 9,
              goals_against: 9,
              clean_sheets: 1,
              venue_scope: "away",
              venue_played: 3,
              venue_wins: 1,
              venue_draws: 1,
              venue_losses: 1,
              venue_goals_for: 4,
              venue_goals_against: 6,
              venue_clean_sheets: 0,
              xgc_per_90: 1.58,
            },
          },
        })
      );

      render(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection()}
          upcomingFixtures={fixtures}
          activeGw={3}
          customFdr={customFdr}
          fdrMode="overall"
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      const matchupSection = await within(dialog).findByLabelText("Matchup context");

      // Verdict & Custom vs Official FDR badge separation
      expect(within(matchupSection).getByText("Favorable (+2.3)")).toBeInTheDocument();
      expect(within(matchupSection).getByText("FDR 5 (Custom)")).toBeInTheDocument();
      expect(within(matchupSection).getByText("Official FDR: 2")).toBeInTheDocument();

      // Zero-strength suppression (Team Attack / Opp Defence not rendered)
      expect(within(matchupSection).queryByText("Team Attack")).not.toBeInTheDocument();
      expect(within(matchupSection).queryByText("Opp Defence")).not.toBeInTheDocument();

      // Real records with league position and xGC/90
      expect(within(matchupSection).getByText("ARS (Home)")).toBeInTheDocument();
      expect(within(matchupSection).getByText("#1")).toBeInTheDocument();
      expect(within(matchupSection).getByText("3W-0D-0L")).toBeInTheDocument();
      expect(within(matchupSection).getByText(/xGC\/90 0\.72/)).toBeInTheDocument();

      expect(within(matchupSection).getByText("AVL (Away)")).toBeInTheDocument();
      expect(within(matchupSection).getByText("#8")).toBeInTheDocument();
      expect(within(matchupSection).getByText("1W-1D-1L")).toBeInTheDocument();
      expect(within(matchupSection).getByText(/xGC\/90 1\.58/)).toBeInTheDocument();

      // Pros & Cons blocks
      const prosBox = within(matchupSection).getByLabelText("Matchup pros");
      expect(within(prosBox).getByText("+1.5")).toBeInTheDocument();
      expect(within(prosBox).getByText("Official FDR 2")).toBeInTheDocument();
      expect(within(prosBox).getByText("+1.2")).toBeInTheDocument();
      expect(within(prosBox).getByText("High xGI Involvement")).toBeInTheDocument();

      const consBox = within(matchupSection).getByLabelText("Matchup cons");
      expect(within(consBox).getByText("-0.4")).toBeInTheDocument();
      expect(within(consBox).getByText("Fitness Doubt")).toBeInTheDocument();

      // Conclusion box
      const conclusionBox = within(matchupSection).getByLabelText("Matchup conclusion");
      expect(within(conclusionBox).getByText("Verdict Conclusion")).toBeInTheDocument();
      expect(within(conclusionBox).getByText(/Favorable home matchup vs AVL \(net \+2\.3\)/)).toBeInTheDocument();

      // PlayerRecentTrend remains omitted
      expect(within(dialog).queryByLabelText("Recent gameweek points trend")).not.toBeInTheDocument();
      assertNoExplainableCopy(dialog);
    });

    it("falls back to Overall record when venue_played is 0 and pairs asymmetric single records cleanly", async () => {
      const player = makePlayer({ team_id: 1, team_short_name: "ARS" });

      // Case 1: own_team_record has venue_played=0 & played>0, opponent_record is null
      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValueOnce(
        makeInsights(player, {
          matchup_context: {
            gameweek: 3,
            opponent_id: 2,
            opponent_short: "AVL",
            is_home: true,
            official_fdr: 3,
            team_attack_strength: null,
            opponent_defence_strength: null,
            strength_data_available: false,
            verdict: "Balanced",
            verdict_score: 0.0,
            conclusion: "Balanced home matchup vs AVL (net +0.0).",
            summary: "Balanced home matchup vs AVL (net +0.0).",
            pros: [],
            cons: [],
            own_team_record: {
              team_short: "ARS",
              league_position: 3,
              played: 2,
              wins: 1,
              draws: 1,
              losses: 0,
              goals_for: 4,
              goals_against: 2,
              clean_sheets: 1,
              venue_scope: "home",
              venue_played: 0,
              venue_wins: 0,
              venue_draws: 0,
              venue_losses: 0,
              venue_goals_for: 0,
              venue_goals_against: 0,
              venue_clean_sheets: 0,
              xgc_per_90: null,
            },
            opponent_record: null,
          },
        })
      );

      const { rerender } = render(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection()}
          upcomingFixtures={[]}
          activeGw={3}
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      const matchupSection = await within(dialog).findByLabelText("Matchup context");

      // venue_played === 0 falls back to Overall record instead of 0W-0D-0L
      expect(within(matchupSection).getByText("ARS (Overall)")).toBeInTheDocument();
      expect(within(matchupSection).getByText("1W-1D-0L")).toBeInTheDocument();
      expect(within(matchupSection).queryByText("0W-0D-0L")).not.toBeInTheDocument();
      // Asymmetric pairing with Opponent fallback card
      expect(within(matchupSection).getByText("Opponent")).toBeInTheDocument();
      expect(within(matchupSection).getByText("AVL")).toBeInTheDocument();

      // Empty arrays [] still render Pros/Cons columns with empty-state text
      expect(
        within(within(matchupSection).getByLabelText("Matchup pros")).getByText(
          "No clear matchup advantages identified."
        )
      ).toBeInTheDocument();
      expect(
        within(within(matchupSection).getByLabelText("Matchup cons")).getByText(
          "No major matchup caveats flagged."
        )
      ).toBeInTheDocument();

      // Case 2: own_team_record is null, opponent_record is non-null -> paired with Venue card
      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValueOnce(
        makeInsights(player, {
          matchup_context: {
            gameweek: 4,
            opponent_id: 2,
            opponent_short: "AVL",
            is_home: false,
            official_fdr: 4,
            team_attack_strength: null,
            opponent_defence_strength: null,
            strength_data_available: false,
            verdict: "Tough",
            verdict_score: -2.0,
            conclusion: "Tough away matchup at AVL (net -2.0).",
            summary: "Tough away matchup at AVL (net -2.0).",
            pros: [],
            cons: [{ label: "Official FDR 4", detail: "Tough fixture.", impact: -1.5 }],
            own_team_record: null,
            opponent_record: {
              team_short: "AVL",
              league_position: 5,
              played: 3,
              wins: 2,
              draws: 0,
              losses: 1,
              goals_for: 6,
              goals_against: 3,
              clean_sheets: 1,
              venue_scope: "home",
              venue_played: 2,
              venue_wins: 2,
              venue_draws: 0,
              venue_losses: 0,
              venue_goals_for: 5,
              venue_goals_against: 1,
              venue_clean_sheets: 1,
              xgc_per_90: 0.9,
            },
          },
        })
      );

      rerender(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection({ gameweek: 4 })}
          upcomingFixtures={[]}
          activeGw={4}
          onClose={() => {}}
        />
      );

      await waitFor(() => {
        expect(within(dialog).getByText("Tough (-2.0)")).toBeInTheDocument();
      });
      const updatedSection = within(dialog).getByLabelText("Matchup context");
      expect(within(updatedSection).getByText("Venue")).toBeInTheDocument();
      expect(within(updatedSection).getByText("Away")).toBeInTheDocument();
      expect(within(updatedSection).getByText("AVL (Home)")).toBeInTheDocument();
      expect(within(updatedSection).getByText("2W-0D-0L")).toBeInTheDocument();
      assertNoExplainableCopy(dialog);
    });

    it("omits Verdict badge and Pros/Cons grid when legacy MatchupContext omits structured fields", async () => {
      const player = makePlayer();
      vi.spyOn(apiClient, "getPlayerInsights").mockResolvedValue(
        makeInsights(player, {
          matchup_context: {
            gameweek: 3,
            opponent_id: 2,
            opponent_short: "AVL",
            is_home: true,
            official_fdr: 3,
            team_attack_strength: null,
            opponent_defence_strength: null,
            summary: "Legacy summary only.",
          },
        })
      );

      render(
        <PlayerExplainDrawer
          player={player}
          projection={makeProjection()}
          upcomingFixtures={[]}
          activeGw={3}
          onClose={() => {}}
        />
      );

      const dialog = screen.getByRole("dialog", { name: "Player Insights" });
      const matchupSection = await within(dialog).findByLabelText("Matchup context");

      expect(within(matchupSection).queryByText(/Favorable|Balanced|Tough/)).not.toBeInTheDocument();
      expect(within(matchupSection).queryByLabelText("Matchup pros")).not.toBeInTheDocument();
      expect(within(matchupSection).queryByLabelText("Matchup cons")).not.toBeInTheDocument();
      expect(within(matchupSection).getByText("Legacy summary only.")).toBeInTheDocument();
      assertNoExplainableCopy(dialog);
    });
  });
});
