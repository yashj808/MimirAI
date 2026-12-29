import { expect, test } from "@playwright/test";

const MOCK_PLAYERS = [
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
  { id: 16, fpl_id: 16, team_id: 6, team_short_name: "CHE", name: "Nicolas Jackson", web_name: "Jackson", position: "FWD", price: 78, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 16, form: 5.9, total_points: 41, minutes: 410 },
];

const MOCK_FIXTURES = [
  { id: 101, fpl_id: 101, gameweek: 3, home_team_id: 1, home_team_short: "ARS", away_team_id: 2, away_team_short: "AVL", kickoff_at: null, home_difficulty: 3, away_difficulty: 4, finished: false },
  { id: 102, fpl_id: 102, gameweek: 3, home_team_id: 3, home_team_short: "LIV", away_team_id: 4, away_team_short: "MCI", kickoff_at: null, home_difficulty: 4, away_difficulty: 4, finished: false },
  { id: 103, fpl_id: 103, gameweek: 3, home_team_id: 5, home_team_short: "NEW", away_team_id: 6, away_team_short: "CHE", kickoff_at: null, home_difficulty: 3, away_difficulty: 3, finished: false },
];

test("end-to-end Homescreen import, 404 error, sidebar routes (/fixtures, /players, /), custom FDR sync, Transfer Lab, and switch/clear", async ({
  page,
}) => {
  const unexpectedErrors: string[] = [];
  let allowExpected404Console = false;
  page.on("pageerror", (err) => unexpectedErrors.push(`pageerror: ${err.message}`));
  page.on("requestfailed", (req) => {
    unexpectedErrors.push(`requestfailed: ${req.url()} ${req.failure()?.errorText ?? ""}`);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      if (allowExpected404Console && msg.text().includes("status of 404 (Not Found)")) {
        return;
      }
      unexpectedErrors.push(`console: ${msg.text()}`);
    }
  });

  await page.route("**/api/v1/meta", (route) =>
    route.fulfill({
      json: {
        season: "2026-27",
        current_gameweek: 2,
        next_gameweek: 3,
        total_gameweeks: 38,
        data_as_of: "2026-12-17T08:00:00Z",
        is_stale: false,
        stale_reason: null,
        parser_version: "0.1.0",
      },
    })
  );
  await page.route("**/api/v1/entries/active", (route) => {
    if (route.request().method() === "DELETE") {
      return route.fulfill({ json: { cleared: 1 } });
    }
    return route.fulfill({
      json: {
        has_active_entry: false,
        start_gameweek: 3,
        entry: null,
        expires_at: null,
      },
    });
  });
  await page.route("**/api/v1/players", (route) =>
    route.fulfill({
      json: { players: MOCK_PLAYERS, count: MOCK_PLAYERS.length, data_as_of: "2026-12-17T08:00:00Z", is_stale: false },
    })
  );
  await page.route("**/api/v1/fixtures", (route) => {
    const now = Date.now();
    const DAY_MS = 86_400_000;
    const HOUR_MS = 3_600_000;
    const MIN_MS = 60_000;

    const mockGameweeks = Array.from({ length: 38 }, (_, idx) => {
      const num = idx + 1;
      let deadline_at: string | null;
      if (num <= 2) {
        deadline_at = new Date(now - (3 - num) * 7 * DAY_MS).toISOString();
      } else if (num === 3) {
        // 2d 5h (+30m buffer so countdown stays 2d 5h during test run)
        deadline_at = new Date(now + 2 * DAY_MS + 5 * HOUR_MS + 30 * MIN_MS).toISOString();
      } else if (num === 4) {
        // 5h (+30m buffer)
        deadline_at = new Date(now + 5 * HOUR_MS + 30 * MIN_MS).toISOString();
      } else if (num === 5) {
        // Past deadline -> Closed
        deadline_at = new Date(now - HOUR_MS).toISOString();
      } else if (num === 38) {
        // Unknown deadline -> "—"
        deadline_at = null;
      } else {
        deadline_at = new Date(now + num * 7 * DAY_MS).toISOString();
      }

      return {
        number: num,
        name: `Gameweek ${num}`,
        deadline_at,
        status: num < 3 ? "finished" : "upcoming",
        is_current: num === 2,
        is_next: num === 3,
        finished: num < 3,
      };
    });

    return route.fulfill({
      json: {
        fixtures: MOCK_FIXTURES,
        gameweeks: mockGameweeks,
        start_gameweek: 3,
        end_gameweek: 38,
        data_as_of: "2026-12-17T08:00:00Z",
        is_stale: false,
      },
    });
  });
  await page.route("**/api/v1/projections**", (route) =>
    route.fulfill({
      json: {
        gameweek: 3,
        projections: MOCK_PLAYERS.map((p) => ({
          player_id: p.id,
          gameweek: 3,
          expected_points: p.id === 8 ? 6.4 : p.id === 13 ? 5.8 : 4.5,
          expected_minutes: 85,
          range: [2.5, 9.5],
          drivers: ["High expected minutes", `Strong recent form (${p.form})`],
          components: { appearance: 2.0, attacking: 3.5, clean_sheet: 0.3, fixture_adjustment: 0.6 },
          data_as_of: "2026-12-17T08:00:00Z",
        })),
        data_as_of: "2026-12-17T08:00:00Z",
        is_stale: false,
      },
    })
  );
  await page.route("**/api/v1/players/*/insights**", (route) => {
    const url = route.request().url();
    const match = url.match(/\/players\/(\d+)\/insights/);
    const playerId = match ? Number(match[1]) : 13;
    const player = MOCK_PLAYERS.find((p) => p.id === playerId) ?? MOCK_PLAYERS[12];
    return route.fulfill({
      json: {
        player,
        recent_history: [
          { gameweek: 1, minutes: 90, points: 8, goals: 1, assists: 0, xg: 0.55, xa: 0.2, saves: 0, clean_sheets: 0 },
          { gameweek: 2, minutes: 90, points: 6, goals: 1, assists: 0, xg: 0.45, xa: 0.1, saves: 0, clean_sheets: 0 },
        ],
        xg_per_90: 0.5,
        xa_per_90: 0.15,
        avg_minutes_recent: 90.0,
        matchup_context: {
          gameweek: 3,
          opponent_id: 1,
          opponent_short: "ARS",
          is_home: false,
          official_fdr: 4,
          team_attack_strength: null,
          opponent_defence_strength: null,
          strength_data_available: false,
          verdict: "Tough",
          verdict_score: -2.6,
          pros: [
            {
              label: "High xGI Involvement",
              detail: "Watkins averages 0.65 xGI/90.",
              impact: 1.2,
            },
          ],
          cons: [
            {
              label: "Stingy Opponent Defence",
              detail: "ARS allow just 0.50 goals/match (home, 2 MP) and 0.65 xGC/90.",
              impact: -1.8,
            },
            {
              label: "Official FDR 4",
              detail: "Tough official fixture difficulty (4/5) against ARS.",
              impact: -1.5,
            },
          ],
          conclusion:
            "Tough away matchup at ARS (net -2.6): High xGI Involvement (Watkins averages 0.65 xGI/90) is tempered by stingy opponent defence (ARS allow just 0.50 goals/match (home, 2 MP) and 0.65 xGC/90).",
          summary:
            "Tough away matchup at ARS (net -2.6): High xGI Involvement (Watkins averages 0.65 xGI/90) is tempered by stingy opponent defence (ARS allow just 0.50 goals/match (home, 2 MP) and 0.65 xGC/90).",
          own_team_record: {
            team_short: "AVL",
            league_position: 7,
            played: 4,
            wins: 2,
            draws: 1,
            losses: 1,
            goals_for: 6,
            goals_against: 5,
            clean_sheets: 1,
            venue_scope: "away",
            venue_played: 2,
            venue_wins: 1,
            venue_draws: 0,
            venue_losses: 1,
            venue_goals_for: 3,
            venue_goals_against: 3,
            venue_clean_sheets: 0,
            xgc_per_90: 1.35,
          },
          opponent_record: {
            team_short: "ARS",
            league_position: 1,
            played: 4,
            wins: 3,
            draws: 1,
            losses: 0,
            goals_for: 9,
            goals_against: 2,
            clean_sheets: 3,
            venue_scope: "home",
            venue_played: 2,
            venue_wins: 2,
            venue_draws: 0,
            venue_losses: 0,
            venue_goals_for: 5,
            venue_goals_against: 1,
            venue_clean_sheets: 1,
            xgc_per_90: 0.65,
          },
        },
        data_as_of: "2026-12-17T08:00:00Z",
        is_stale: false,
      },
    });
  });
  await page.route("**/api/v1/entries/999999999/squad", (route) =>
    route.fulfill({
      status: 404,
      json: { detail: "FPL entry 999999999 not found." },
    })
  );
  await page.route("**/api/v1/entries/123456/squad", (route) =>
    route.fulfill({
      json: {
        entry_id: 123456,
        entry_name: "Mimir Test XI",
        gameweek: 2,
        squad: {
          bank: 15,
          free_transfers: 1,
          picks: MOCK_PLAYERS.slice(0, 15).map((p, idx) => ({
            player_id: p.id,
            position_in_squad: idx + 1,
            is_captain: p.id === 14,
            is_vice_captain: p.id === 9,
            purchase_price: p.id === 8 ? 90 : p.price,
            selling_price: p.id === 8 ? 95 : p.price,
          })),
        },
        data_as_of: "2026-12-17T08:00:00Z",
        is_stale: false,
        disclaimer: "Read-only",
      },
    })
  );
  await page.route("**/api/v1/plans/optimize", (route) =>
    route.fulfill({
      json: {
        plans: [
          {
            rank: 1,
            label: "Hold / Roll Free Transfer",
            transfers: [],
            remaining_bank: 15,
            total_hit_cost: 0,
            gross_expected_points: 2150.5,
            net_expected_points: 2150.5,
            net_gain_vs_hold: 0.0,
            summary_drivers: ["Zero transfer hit cost"],
            gameweek_breakdown: [
              {
                gameweek: 3,
                starting_xi_ids: MOCK_PLAYERS.slice(0, 11).map((p) => p.id),
                bench_ids: MOCK_PLAYERS.slice(11, 15).map((p) => p.id),
                captain_id: 14,
                vice_captain_id: 9,
                starting_xi_expected_points: 62.5,
                bench_expected_points: 12.0,
                transfers: [],
                free_transfers_used: 0,
                hit_cost: 0,
                net_expected_points: 62.5,
                player_projections: [],
              },
            ],
          },
        ],
        horizon_start_gw: 3,
        horizon_end_gw: 38,
        assumptions: ["Evaluated across GW3-GW38 (up to full season)."],
        data_as_of: "2026-12-17T08:00:00Z",
        is_stale: false,
      },
    })
  );

  const assertFreshnessAndThemeClean = async (expectedDark: boolean) => {
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains("dark"))
      )
      .toBe(expectedDark);

    const freshnessBanner = page.getByLabel("Data freshness");
    await expect(freshnessBanner).toBeVisible();
    await expect(freshnessBanner.getByText("Data Fresh")).toBeVisible();
    await expect(freshnessBanner.getByText(/Synced/i)).toBeVisible();
    await expect(freshnessBanner.getByText(/No snapshot/i)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Refresh FPL Data/i })
    ).toHaveCount(0);
    await expect(freshnessBanner.getByRole("button")).toHaveCount(0);
    await expect(freshnessBanner).not.toContainText(/deadline/i);

    const bannerBox = await freshnessBanner.evaluate((el) => ({
      ok: el.scrollWidth <= el.clientWidth,
    }));
    expect(bannerBox.ok).toBe(true);

    const explainableCheck = await page.evaluate(() => {
      const text = document.body.textContent ?? "";
      const ariaValues = Array.from(document.querySelectorAll("[aria-label]")).map(
        (node) => node.getAttribute("aria-label") ?? ""
      );
      return {
        hasInText: /explainable/i.test(text),
        hasInAria: ariaValues.some((val) => /explainable/i.test(val)),
      };
    });
    expect(explainableCheck).toEqual({ hasInText: false, hasInAria: false });
  };

  await page.goto("/");
  await assertFreshnessAndThemeClean(true);

  // Also verify freshness banner & zero explainable copy in light mode on /
  await page.getByRole("switch", { name: "Switch to light mode" }).click();
  await assertFreshnessAndThemeClean(false);
  await page.getByRole("switch", { name: "Switch to dark mode" }).click();
  await assertFreshnessAndThemeClean(true);

  // 1. Homescreen 404 error handling without crash
  allowExpected404Console = true;
  await page.getByLabel("FPL Team ID").fill("999999999");
  await page.getByRole("button", { name: "Import Squad" }).click();
  await expect(page.getByRole("alert")).toContainText("FPL entry 999999999 not found");
  allowExpected404Console = false;

  // 2. Valid fpl_id (123456) import
  await page.getByLabel("FPL Team ID").fill("123456");
  await page.getByRole("button", { name: "Import Squad" }).click();

  await expect(page.getByText("Mimir Test XI")).toBeVisible();
  await expect(page.getByText("#123456")).toBeVisible();

  // 2b. Verify Pitch KPI strip (Deadline countdown across GW1-GW38 & Bank recalculation) in Dark and Light modes
  const assertPitchKpisInTheme = async (expectedDark: boolean) => {
    await assertFreshnessAndThemeClean(expectedDark);

    const pitch = page.getByLabel("Interactive Pitch");
    await expect(pitch).toBeVisible();
    await expect(pitch.getByText("Transfers", { exact: true })).toBeVisible();
    await expect(pitch.getByText("Deadline", { exact: true })).toBeVisible();
    await expect(pitch.getByText("Bank", { exact: true })).toBeVisible();
    await expect(pitch.getByText("GW3 xP", { exact: true })).toBeVisible();
    await expect(pitch.getByText("Cost", { exact: true })).toHaveCount(0);

    const deadlineCard = pitch.getByText("Deadline", { exact: true }).locator("..");
    const bankCard = pitch.getByText("Bank", { exact: true }).locator("..");
    const gwSelect = pitch.getByLabel("Select gameweek");

    // Deadline states across GW3 (2d 5h), GW4 (5h), GW5 (Closed), and GW38 (—)
    await expect(deadlineCard).toContainText("2d 5h");
    await gwSelect.selectOption("4");
    await expect(deadlineCard).toContainText("5h");
    await gwSelect.selectOption("5");
    await expect(deadlineCard).toContainText("Closed");
    await gwSelect.selectOption("38");
    await expect(deadlineCard).toContainText("—");
    await gwSelect.selectOption("3");
    await expect(deadlineCard).toContainText("2d 5h");

    // Bank recalculation on transfer-out selection, deselection, and switching players
    await expect(bankCard).toContainText("£1.5m");
    await pitch.getByRole("button", { name: "Transfer out Saka" }).click();
    await expect(bankCard).toContainText("£11.0m");
    await pitch.getByRole("button", { name: "Transfer out Saka" }).click();
    await expect(bankCard).toContainText("£1.5m");

    await pitch.getByRole("button", { name: "Transfer out Saka" }).click();
    await expect(bankCard).toContainText("£11.0m");
    await pitch.getByRole("button", { name: "Transfer out Salah" }).click();
    await expect(bankCard).toContainText("£14.5m");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(bankCard).toContainText("£1.5m");

    // GameweekSummary hit-cost column remains intact (open GW Summary tab, verify, then return to Players)
    await page.getByRole("button", { name: "GW Summary" }).click();
    const gwSummary = page.getByLabel("GW Summary");
    await expect(gwSummary.getByRole("columnheader", { name: "Hit" })).toBeVisible();
    await expect(gwSummary.getByRole("row").nth(1)).toContainText("0");
    await page.getByRole("button", { name: "Players", exact: true }).click();

    const noHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    );
    expect(noHorizontalOverflow).toBe(true);
  };

  await assertPitchKpisInTheme(true);
  await page.getByRole("switch", { name: "Switch to light mode" }).click();
  await assertPitchKpisInTheme(false);
  await page.getByRole("switch", { name: "Switch to dark mode" }).click();
  await assertFreshnessAndThemeClean(true);

  // 3. Cycle card stat (£ -> xP)
  await page.getByRole("button", { name: "Stat: £" }).click();
  await expect(page.getByRole("button", { name: "Stat: xP" })).toBeVisible();

  // 4. Sidebar navigation to /fixtures and Custom FDR edit (ARS overall 5)
  const nav = page.getByRole("complementary", { name: "Primary navigation" });
  await nav.getByRole("button", { name: "Full-Season Fixtures (GW1-GW38)" }).click();
  await expect(page).toHaveURL(/\/fixtures$/);
  await expect(page.getByLabel("Full-Season Fixtures Page")).toBeVisible();

  await page.getByRole("button", { name: /Customise FDR/i }).click();
  await page.getByLabel("Set ARS overall difficulty to 5").click();
  await page.getByRole("button", { name: "Done" }).click();

  // 5. Sidebar navigation to /players and inspect Watkins (faces ARS -> FDR 5 + insights)
  // Verify redesigned Player Insights drawer in both Light and Dark modes
  await nav.getByRole("button", { name: "Player Pool & Insights" }).click();
  await expect(page).toHaveURL(/\/players$/);
  await expect(page.getByLabel("Player Pool & Insights Page")).toBeVisible();

  const assertDrawerCleanInCurrentTheme = async (expectedDark: boolean) => {
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains("dark"))
      )
      .toBe(expectedDark);

    const drawer = page.getByRole("dialog", { name: "Player Insights" });
    await expect(drawer).toBeVisible();

    // Core sections & synchronized Custom FDR
    await expect(drawer.getByLabel("Player summary")).toBeVisible();
    await expect(drawer.getByLabel("Projection spotlight")).toBeVisible();
    const matchupSection = drawer.getByLabel("Matchup context");
    await expect(matchupSection).toBeVisible();
    await expect(
      drawer.getByLabel("Recent form and underlying metrics")
    ).toBeVisible();
    await expect(drawer.getByLabel("Upcoming fixtures")).toBeVisible();

    await expect(drawer.getByText("Ollie Watkins")).toBeVisible();
    await expect(drawer.getByText("5.80")).toBeVisible();
    const gw3Pill = drawer.getByText("GW3: @ ARS");
    await expect(gw3Pill).toBeVisible();
    await expect(gw3Pill).toHaveAttribute("title", "FDR 5");

    // Verdict, Custom vs Official FDR separation, real team records, pros/cons, and conclusion
    await expect(matchupSection.getByText("Tough (-2.6)")).toBeVisible();
    await expect(matchupSection.getByText("FDR 5 (Custom)")).toBeVisible();
    await expect(matchupSection.getByText("Official FDR: 4")).toBeVisible();
    await expect(matchupSection.getByText("Team Attack")).toBeHidden();
    await expect(matchupSection.getByText("Opp Defence")).toBeHidden();
    await expect(matchupSection.getByText("AVL (Away)")).toBeVisible();
    await expect(matchupSection.getByText("ARS (Home)")).toBeVisible();
    await expect(matchupSection.getByText("#1")).toBeVisible();
    await expect(matchupSection.getByText(/xGC\/90 0\.65/)).toBeVisible();

    const prosBox = matchupSection.getByLabel("Matchup pros");
    await expect(prosBox.getByText("+1.2")).toBeVisible();
    await expect(prosBox.getByText("High xGI Involvement")).toBeVisible();

    const consBox = matchupSection.getByLabel("Matchup cons");
    await expect(consBox.getByText("-1.8")).toBeVisible();
    await expect(consBox.getByText("Stingy Opponent Defence")).toBeVisible();

    const conclusionBox = matchupSection.getByLabel("Matchup conclusion");
    await expect(conclusionBox.getByText("Verdict Conclusion")).toBeVisible();
    await expect(
      conclusionBox.getByText(/Tough away matchup at ARS \(net -2\.6\)/i)
    ).toBeVisible();

    await expect(drawer.getByText("0.50", { exact: true })).toBeVisible();
    await expect(drawer.getByText("Live Snapshot")).toBeVisible();

    // Strict copy check: zero occurrences of "explainable" anywhere across the full page DOM
    const explainableCheck = await page.evaluate(() => {
      const text = document.body.textContent ?? "";
      const ariaValues = Array.from(document.querySelectorAll("[aria-label]")).map(
        (node) => node.getAttribute("aria-label") ?? ""
      );
      return {
        hasInText: /explainable/i.test(text),
        hasInAria: ariaValues.some((val) => /explainable/i.test(val)),
      };
    });
    expect(explainableCheck).toEqual({ hasInText: false, hasInAria: false });

    // Single-scroll panel & no horizontal clipping on page or drawer
    const pageNoOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    );
    expect(pageNoOverflow).toBe(true);

    const layoutMetrics = await drawer.evaluate((el) => {
      const aside = el.querySelector("aside");
      if (!aside) return null;
      const scrollBodies = Array.from(aside.children).filter(
        (child) => getComputedStyle(child).overflowY === "auto"
      );
      const scrollBody = scrollBodies[0] as HTMLElement | undefined;
      return {
        asideOk: aside.scrollWidth <= aside.clientWidth,
        scrollBodyCount: scrollBodies.length,
        scrollBodyOk: scrollBody
          ? scrollBody.scrollWidth <= scrollBody.clientWidth
          : false,
      };
    });
    expect(layoutMetrics).toEqual({
      asideOk: true,
      scrollBodyCount: 1,
      scrollBodyOk: true,
    });
  };

  // Dark mode (default) check
  await page.getByRole("button", { name: "Inspect Watkins" }).click();
  await assertDrawerCleanInCurrentTheme(true);
  await page
    .getByRole("dialog", { name: "Player Insights" })
    .getByRole("button", { name: "Close" })
    .click();

  // Light mode check via dashboard header theme switch
  await page.getByRole("switch", { name: "Switch to light mode" }).click();
  await page.getByRole("button", { name: "Inspect Watkins" }).click();
  await assertDrawerCleanInCurrentTheme(false);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "Player Insights" })
  ).toBeHidden();
  await page.getByRole("switch", { name: "Switch to dark mode" }).click();

  // 6. Sidebar navigation back to / (squad preserved)
  await nav.getByRole("button", { name: "Squad & Transfer Planner" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText("Mimir Test XI")).toBeVisible();

  // 7. Transfer Lab Optimize Plans (GW3–GW38)
  await page.getByRole("button", { name: "Transfer Lab" }).click();
  await page.getByRole("button", { name: "Optimize Plans" }).click();
  await expect(page.getByText("Ranked Transfer Plans (GW3–GW38)")).toBeVisible();

  // 8. Switch / Resume / Clear squad state
  await page.getByRole("button", { name: "Switch Team ID" }).click();
  await expect(page.getByRole("button", { name: "Resume Mimir Test XI" })).toBeVisible();
  await page.getByRole("button", { name: "Resume Mimir Test XI" }).click();
  await expect(page.getByLabel("Interactive Pitch")).toBeVisible();

  await page.getByRole("button", { name: "Clear Squad" }).click();
  await expect(page.getByLabel("Homescreen")).toBeVisible();

  expect(unexpectedErrors).toEqual([]);
});
