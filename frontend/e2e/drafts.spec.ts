import { expect, test, type Page } from "@playwright/test";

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
  { id: 17, fpl_id: 17, team_id: 1, team_short_name: "ARS", name: "Martin Odegaard", web_name: "Odegaard", position: "MID", price: 80, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 14, form: 5.4, total_points: 36, minutes: 400 },
  { id: 18, fpl_id: 18, team_id: 6, team_short_name: "CHE", name: "Pedro Neto", web_name: "Neto", position: "MID", price: 65, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 9, form: 4.5, total_points: 28, minutes: 360 },
];

// Valid 1-4-4-2 starting XI (positions 1-11) + 4 bench (12-15)
const INITIAL_SQUAD_ORDER = [1, 3, 4, 5, 6, 8, 9, 12, 11, 13, 14, 2, 7, 10, 15];

const MOCK_FIXTURES = [
  { id: 101, fpl_id: 101, gameweek: 3, home_team_id: 1, home_team_short: "ARS", away_team_id: 2, away_team_short: "AVL", kickoff_at: null, home_difficulty: 3, away_difficulty: 4, finished: false },
  { id: 102, fpl_id: 102, gameweek: 3, home_team_id: 3, home_team_short: "LIV", away_team_id: 4, away_team_short: "MCI", kickoff_at: null, home_difficulty: 4, away_difficulty: 4, finished: false },
  { id: 103, fpl_id: 103, gameweek: 3, home_team_id: 5, home_team_short: "NEW", away_team_id: 6, away_team_short: "CHE", kickoff_at: null, home_difficulty: 3, away_difficulty: 3, finished: false },
  { id: 201, fpl_id: 201, gameweek: 38, home_team_id: 2, home_team_short: "AVL", away_team_id: 1, away_team_short: "ARS", kickoff_at: null, home_difficulty: 4, away_difficulty: 2, finished: false },
  { id: 202, fpl_id: 202, gameweek: 38, home_team_id: 4, home_team_short: "MCI", away_team_id: 3, away_team_short: "LIV", kickoff_at: null, home_difficulty: 4, away_difficulty: 4, finished: false },
  { id: 203, fpl_id: 203, gameweek: 38, home_team_id: 6, home_team_short: "CHE", away_team_id: 5, away_team_short: "NEW", kickoff_at: null, home_difficulty: 2, away_difficulty: 3, finished: false },
];

async function setupApiMocks(page: Page) {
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

  let cachedActiveEntry: Record<string, unknown> | null = null;
  await page.route("**/api/v1/entries/active", (route) => {
    if (route.request().method() === "DELETE") {
      cachedActiveEntry = null;
      return route.fulfill({ json: { cleared: 1 } });
    }
    return route.fulfill({
      json: {
        has_active_entry: cachedActiveEntry !== null,
        start_gameweek: 3,
        entry: cachedActiveEntry,
        expires_at: cachedActiveEntry ? "2026-12-30T08:00:00Z" : null,
      },
    });
  });

  await page.route("**/api/v1/players", (route) =>
    route.fulfill({
      json: {
        players: MOCK_PLAYERS,
        count: MOCK_PLAYERS.length,
        data_as_of: "2026-12-17T08:00:00Z",
        is_stale: false,
      },
    })
  );

  await page.route("**/api/v1/fixtures", (route) =>
    route.fulfill({
      json: {
        fixtures: MOCK_FIXTURES,
        start_gameweek: 3,
        end_gameweek: 38,
        data_as_of: "2026-12-17T08:00:00Z",
        is_stale: false,
      },
    })
  );

  await page.route("**/api/v1/projections**", (route) => {
    const url = new URL(route.request().url());
    const gw = Number(url.searchParams.get("gameweek") ?? "3");
    return route.fulfill({
      json: {
        gameweek: gw,
        projections: MOCK_PLAYERS.map((p) => ({
          player_id: p.id,
          gameweek: gw,
          expected_points: p.id === 8 ? 6.4 : p.id === 9 ? 7.2 : 4.5,
          expected_minutes: 85,
          range: [2.5, 9.5],
          drivers: ["High expected minutes", `Strong recent form (${p.form})`],
          components: {
            appearance: 2.0,
            attacking: 3.5,
            clean_sheet: 0.3,
            fixture_adjustment: 0.6,
          },
          data_as_of: "2026-12-17T08:00:00Z",
        })),
        data_as_of: "2026-12-17T08:00:00Z",
        is_stale: false,
      },
    });
  });

  await page.route("**/api/v1/players/*/insights**", (route) => {
    const url = route.request().url();
    const match = url.match(/\/players\/(\d+)\/insights/);
    const playerId = match ? Number(match[1]) : 8;
    const player = MOCK_PLAYERS.find((p) => p.id === playerId) ?? MOCK_PLAYERS[7];
    return route.fulfill({
      json: {
        player,
        recent_history: [
          {
            gameweek: 1,
            minutes: 90,
            points: 8,
            goals: 1,
            assists: 0,
            xg: 0.55,
            xa: 0.2,
            saves: 0,
            clean_sheets: 0,
          },
        ],
        xg_per_90: 0.5,
        xa_per_90: 0.2,
        avg_minutes_recent: 90.0,
        matchup_context: {
          gameweek: 3,
          opponent_id: 2,
          opponent_short: "AVL",
          is_home: true,
          official_fdr: 3,
          team_attack_strength: null,
          opponent_defence_strength: null,
          strength_data_available: false,
          verdict: "Favourable",
          verdict_score: 1.5,
          pros: [
            {
              label: "High xGI Involvement",
              detail: `${player.web_name} averages 0.70 xGI/90.`,
              impact: 1.5,
            },
          ],
          cons: [],
          conclusion: `Favourable matchup for ${player.web_name}.`,
          summary: `Favourable matchup for ${player.web_name}.`,
          own_team_record: null,
          opponent_record: null,
        },
        data_as_of: "2026-12-17T08:00:00Z",
        is_stale: false,
      },
    });
  });

  await page.route("**/api/v1/entries/123456/squad", (route) => {
    const payload = {
      entry_id: 123456,
      entry_name: "Mimir Test XI",
      gameweek: 2,
      used_chips: [],
      squad: {
        bank: 25,
        free_transfers: 2,
        picks: INITIAL_SQUAD_ORDER.map((playerId, idx) => {
          const player = MOCK_PLAYERS.find((p) => p.id === playerId)!;
          return {
            player_id: player.id,
            position_in_squad: idx + 1,
            is_captain: player.id === 14,
            is_vice_captain: player.id === 9,
            purchase_price: player.price,
            selling_price: player.price,
          };
        }),
      },
      data_as_of: "2026-12-17T08:00:00Z",
      is_stale: false,
      disclaimer: "Read-only",
    };
    cachedActiveEntry = payload;
    return route.fulfill({ json: payload });
  });
}

async function assertThemeLayoutAndCopy(page: Page, expectedDark: boolean) {
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.classList.contains("dark"))
    )
    .toBe(expectedDark);

  const checks = await page.evaluate(() => {
    const text = document.body.textContent ?? "";
    const ariaValues = Array.from(document.querySelectorAll("[aria-label]")).map(
      (node) => node.getAttribute("aria-label") ?? ""
    );
    const noHorizontalOverflow =
      document.documentElement.scrollWidth <= window.innerWidth;
    return {
      hasExplainableInText: /explainable/i.test(text),
      hasExplainableInAria: ariaValues.some((val) => /explainable/i.test(val)),
      noHorizontalOverflow,
    };
  });

  expect(checks).toEqual({
    hasExplainableInText: false,
    hasExplainableInAria: false,
    noHorizontalOverflow: true,
  });
}

test("Save Draft lifecycle: 2-draft cap, GW38 isolation, no auto-save, global FDR/watchlist preservation, rename/overwrite/delete, and dark+light verification", async ({
  page,
}) => {
  const unexpectedErrors: string[] = [];
  page.on("pageerror", (err) => unexpectedErrors.push(`pageerror: ${err.message}`));
  page.on("requestfailed", (req) => {
    unexpectedErrors.push(
      `requestfailed: ${req.url()} ${req.failure()?.errorText ?? ""}`
    );
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      unexpectedErrors.push(`console.error: ${msg.text()}`);
    }
  });

  await setupApiMocks(page);
  await page.goto("/");
  await expect(page.getByText("Data Fresh")).toBeVisible();

  // Import squad 123456
  await page.getByLabel("FPL Team ID").fill("123456");
  await page.getByRole("button", { name: "Import Squad" }).click();
  await expect(page.getByText("Mimir Test XI")).toBeVisible();
  await expect(page.getByText("#123456")).toBeVisible();

  const pitch = page.getByLabel("Interactive Pitch");
  const chipsBar = page.getByLabel("Chips Bar");
  const workspace = page.getByLabel("Decision Workspace");

  // --- Build Draft 1 state across GW3 -> GW38 ---
  // GW3: transfer Watkins -> Jackson, swap Gvardiol <-> Hall, set Captain Saka & VC Palmer, activate Triple Captain
  await pitch.getByRole("button", { name: "Transfer out Watkins" }).click();
  await workspace.locator("tbody tr", { hasText: "Jackson" }).click();
  await expect(pitch.getByRole("button", { name: "Inspect Jackson" })).toBeVisible();

  await pitch.getByRole("button", { name: "Substitute Gvardiol" }).click();
  await pitch.getByRole("button", { name: "Substitute Hall" }).click();

  await pitch.getByRole("button", { name: "Inspect Saka" }).click();
  const insightsDrawer = page.getByRole("dialog", { name: "Player Insights" });
  await insightsDrawer.getByRole("button", { name: "Make Captain" }).click();
  await insightsDrawer.getByRole("button", { name: "Close" }).click();

  await pitch.getByRole("button", { name: "Inspect Palmer" }).click();
  await insightsDrawer.getByRole("button", { name: "Make Vice-Captain" }).click();
  await insightsDrawer.getByRole("button", { name: "Close" }).click();

  await chipsBar.getByRole("button", { name: /Triple Captain/i }).click();
  await expect(chipsBar.getByRole("button", { name: /Triple Captain/i })).toContainText(
    "Active (GW3)"
  );

  // Navigate to GW38: transfer Gordon -> Odegaard, activate Bench Boost, set Captain Salah at GW38
  await pitch.getByLabel("Select gameweek").selectOption("38");
  await expect(pitch.getByText("GW38 Lineup")).toBeVisible();

  await pitch.getByRole("button", { name: "Transfer out Gordon" }).click();
  await workspace.locator("tbody tr", { hasText: "Odegaard" }).click();
  await expect(pitch.getByRole("button", { name: "Inspect Odegaard" })).toBeVisible();

  await chipsBar.getByRole("button", { name: /Bench Boost/i }).click();
  await expect(chipsBar.getByRole("button", { name: /Bench Boost/i })).toContainText(
    "Active (GW38)"
  );

  await pitch.getByRole("button", { name: "Inspect Salah" }).click();
  await insightsDrawer.getByRole("button", { name: "Make Captain" }).click();
  await insightsDrawer.getByRole("button", { name: "Close" }).click();

  // Save Draft 1
  await page.getByRole("button", { name: "Drafts (0/2)" }).click();
  const modal = page.getByRole("dialog", { name: "Saved Drafts" });
  await expect(modal).toBeVisible();
  await expect(modal.getByText("0 / 2 slots")).toBeVisible();
  await modal.getByLabel("Draft name").fill("GW38 Attack");
  await modal.getByRole("button", { name: "Save New Draft" }).click();

  await expect(modal.getByRole("status")).toContainText('Saved draft "GW38 Attack"');
  await expect(modal.getByText("1 / 2 slots")).toBeVisible();
  const draft1Card = modal.getByRole("article", { name: "Draft GW38 Attack" });
  await expect(draft1Card).toContainText("2 transfers");
  await expect(draft1Card).toContainText("2 chips");
  await modal.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Draft: GW38 Attack")).toBeVisible();

  // --- Modify planner for Draft 2 (different transfers/chips/captain up to GW38) ---
  // At GW38: switch chip to Free Hit, transfer Foden -> Neto, make Haaland captain
  await chipsBar.getByRole("button", { name: /Free Hit/i }).click();
  await expect(chipsBar.getByRole("button", { name: /Free Hit/i })).toContainText(
    "Active (GW38)"
  );

  await pitch.getByRole("button", { name: "Transfer out Foden" }).click();
  await workspace.locator("tbody tr", { hasText: "Neto" }).click();
  await expect(pitch.getByRole("button", { name: "Inspect Neto" })).toBeVisible();

  await pitch.getByRole("button", { name: "Inspect Haaland" }).click();
  await insightsDrawer.getByRole("button", { name: "Make Captain" }).click();
  await insightsDrawer.getByRole("button", { name: "Close" }).click();

  await expect(page.getByText("Unsaved edits")).toBeVisible();

  // Save Draft 2 & verify 2/2 limit UX
  await page.getByRole("button", { name: "Drafts (1/2)" }).click();
  await expect(modal.getByText("1 / 2 slots")).toBeVisible();
  await modal.getByLabel("Draft name").fill("GW38 Balanced");
  await modal.getByRole("button", { name: "Save New Draft" }).click();

  await expect(modal.getByRole("status")).toContainText('Saved draft "GW38 Balanced"');
  await expect(modal.getByText("2 / 2 slots")).toBeVisible();
  await expect(
    modal.getByText(
      "2 of 2 draft slots used. Update or delete an existing draft below to save current changes."
    )
  ).toBeVisible();
  await expect(modal.getByLabel("Draft name")).toBeDisabled();
  await expect(modal.getByRole("button", { name: "Save New Draft" })).toBeDisabled();

  const draft2Card = modal.getByRole("article", { name: "Draft GW38 Balanced" });
  await expect(draft1Card.getByRole("button", { name: "Update" })).toHaveCount(0);
  await expect(draft1Card.getByRole("button", { name: "Delete" })).toBeVisible();
  await expect(draft2Card.getByRole("button", { name: "Update" })).toBeVisible();
  await expect(draft2Card.getByRole("button", { name: "Delete" })).toBeVisible();
  await expect(draft2Card).toContainText("3 transfers");
  await expect(draft2Card).toContainText("2 chips");

  // Dark mode modal checks
  await assertThemeLayoutAndCopy(page, true);
  await modal.getByRole("button", { name: "Done" }).click();

  // --- Customize global settings: customFdr, fdrMode, watchlistIds ---
  await page.getByRole("button", { name: /Customise FDR/i }).click();
  const fdrModal = page.getByRole("dialog", {
    name: "Custom Fixture Difficulty Rating",
  });
  await fdrModal.getByRole("button", { name: "Attack", exact: true }).click();
  await fdrModal.getByRole("button", { name: "Set ARS attack difficulty to 5" }).click();
  await fdrModal.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Custom FDR (attack)")).toBeVisible();

  await workspace.getByRole("button", { name: "Watchlist Odegaard" }).click();
  await expect(workspace.getByRole("button", { name: "Watchlist (1)" })).toBeVisible();

  // --- Load Draft 1, reload page -> exits draft cleanly to live squad, Draft 1 & 2 intact, globals preserved ---
  await page.getByRole("button", { name: "Drafts (2/2)" }).click();
  await draft1Card.getByRole("button", { name: "Load" }).click();
  await expect(modal).toBeHidden();
  await expect(page.getByText("Draft: GW38 Attack")).toBeVisible();
  await expect(page.getByText("Unsaved edits")).toBeHidden();

  await page.reload();
  await expect(page.getByText("Data Fresh")).toBeVisible();
  await expect(page.getByText("Draft: GW38 Attack")).toHaveCount(0);
  await expect(page.getByText("Unsaved edits")).toBeHidden();
  await expect(page.getByRole("button", { name: "Update Draft" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Drafts (2/2)" })).toBeVisible();
  // Clean live squad restored (Watkins on pitch, Triple Captain inactive)
  await expect(pitch.getByRole("button", { name: "Inspect Watkins" })).toBeVisible();
  await expect(chipsBar.getByRole("button", { name: /Triple Captain/i })).not.toContainText(
    "Active"
  );

  // Verify global settings stayed preserved after page reload
  await expect(page.getByText("Custom FDR (attack)")).toBeVisible();
  await expect(workspace.getByRole("button", { name: "Watchlist (1)" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Customise FDR \(attack\)/i })
  ).toBeVisible();

  // Explicitly re-load Draft 1 and verify full GW3 & GW38 state
  await page.getByRole("button", { name: "Drafts (2/2)" }).click();
  await draft1Card.getByRole("button", { name: "Load" }).click();
  await expect(page.getByText("Draft: GW38 Attack")).toBeVisible();
  await expect(chipsBar.getByRole("button", { name: /Triple Captain/i })).toContainText(
    "Active (GW3)"
  );
  await expect(pitch.getByRole("button", { name: "Inspect Jackson" })).toBeVisible();

  await pitch.getByLabel("Select gameweek").selectOption("38");
  await expect(pitch.getByText("GW38 Lineup")).toBeVisible();
  await expect(chipsBar.getByRole("button", { name: /Bench Boost/i })).toContainText(
    "Active (GW38)"
  );
  await expect(pitch.getByRole("button", { name: "Inspect Odegaard" })).toBeVisible();
  await expect(pitch.getByRole("button", { name: "Inspect Neto" })).toHaveCount(0);

  // Verify Draft 2 snapshot in localStorage remained completely intact
  const draft2SnapshotBeforeEdit = await page.evaluate(() => {
    const raw = window.localStorage.getItem("fpl_planner_v2_drafts");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      drafts: Array<{ name: string; snapshot: unknown }>;
    };
    return parsed.drafts.find((d) => d.name === "GW38 Balanced")?.snapshot ?? null;
  });
  expect(draft2SnapshotBeforeEdit).not.toBeNull();

  // --- Edit active planner after loading Draft 1 -> reload -> exits draft & Draft 1 did NOT auto-save ---
  await pitch.getByLabel("Select gameweek").selectOption("25");
  await chipsBar.getByRole("button", { name: /Wildcard/i }).click();
  await expect(chipsBar.getByRole("button", { name: /Wildcard/i })).toContainText(
    "Active (GW25)"
  );
  await expect(page.getByText("Unsaved edits")).toBeVisible();

  await page.reload();
  await expect(page.getByText("Draft: GW38 Attack")).toHaveCount(0);
  await expect(page.getByText("Unsaved edits")).toBeHidden();

  await page.getByRole("button", { name: "Drafts (2/2)" }).click();
  // Draft 1 still has 2 chips (GW3 TC, GW38 BB), NOT 3 chips (GW25 WC not auto-saved)
  await expect(draft1Card).toContainText("2 chips");
  await draft1Card.getByRole("button", { name: "Load" }).click();
  await expect(page.getByText("Draft: GW38 Attack")).toBeVisible();

  // Re-apply GW25 Wildcard in Draft 1, then open DraftsModal for rename + explicit Update
  await pitch.getByLabel("Select gameweek").selectOption("25");
  await chipsBar.getByRole("button", { name: /Wildcard/i }).click();
  await expect(page.getByText("Unsaved edits")).toBeVisible();

  await page.getByRole("button", { name: "Drafts (2/2)" }).click();
  await expect(draft1Card).toContainText("Active");
  await expect(draft1Card).toContainText("Unsaved edits");

  // --- Rename Draft 2, Overwrite Draft 1 explicitly, Delete Draft 1 ---
  await draft2Card.getByRole("button", { name: "Rename" }).click();
  await modal.getByLabel("Rename GW38 Balanced").fill("GW38 Safe Plan");
  await modal.getByRole("button", { name: "Save Name" }).click();
  await expect(modal.getByRole("status")).toContainText(
    'Renamed draft to "GW38 Safe Plan"'
  );
  const renamedDraft2Card = modal.getByRole("article", { name: "Draft GW38 Safe Plan" });
  await expect(renamedDraft2Card).toBeVisible();

  // Explicitly overwrite Draft 1 so GW25 Wildcard is now saved (3 chips)
  await draft1Card.getByRole("button", { name: "Update" }).click();
  await expect(modal.getByRole("status")).toContainText(
    'Updated "GW38 Attack" with current planner state.'
  );
  await expect(draft1Card).toContainText("3 chips");
  await expect(draft1Card.getByText("Unsaved edits")).toHaveCount(0);

  // Verify Draft 2 snapshot was completely untouched by rename/overwrite
  const draft2SnapshotAfterOverwrite = await page.evaluate(() => {
    const raw = window.localStorage.getItem("fpl_planner_v2_drafts");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      drafts: Array<{ name: string; snapshot: unknown }>;
    };
    return parsed.drafts.find((d) => d.name === "GW38 Safe Plan")?.snapshot ?? null;
  });
  expect(draft2SnapshotAfterOverwrite).toEqual(draft2SnapshotBeforeEdit);

  // Switch to light mode & verify DraftsModal + Loaded Header cleanly
  await modal.getByRole("button", { name: "Done" }).click();
  await page.getByRole("switch", { name: "Switch to light mode" }).click();
  await assertThemeLayoutAndCopy(page, false);

  await page.getByRole("button", { name: "Drafts (2/2)" }).click();
  await expect(modal).toBeVisible();
  await assertThemeLayoutAndCopy(page, false);

  // Delete Draft 1 while Draft 2 stays intact
  await draft1Card.getByRole("button", { name: "Delete" }).click();
  await expect(modal.getByRole("status")).toContainText('Deleted draft "GW38 Attack"');
  await expect(modal.getByText("1 / 2 slots")).toBeVisible();
  await expect(renamedDraft2Card).toBeVisible();
  await expect(modal.getByLabel("Draft name")).toBeEnabled();

  await modal.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Drafts (1/2)" })).toBeVisible();
  await expect(page.getByText("Draft: GW38 Attack")).toHaveCount(0);
  // Active squad remains intact
  await expect(page.getByText("Mimir Test XI")).toBeVisible();
  await assertThemeLayoutAndCopy(page, false);

  // Restore dark mode and verify once more
  await page.getByRole("switch", { name: "Switch to dark mode" }).click();
  await assertThemeLayoutAndCopy(page, true);

  expect(unexpectedErrors).toEqual([]);
});
