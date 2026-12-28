import { expect, test } from "@playwright/test";

const MOCK_GW18_RESPONSE = {
  gameweek: 18,
  total_gameweeks: 38,
  data_as_of: "2026-12-26T09:00:00Z",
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

const MOCK_GW38_RESPONSE = {
  ...MOCK_GW18_RESPONSE,
  gameweek: 38,
  is_stale: true,
  attack_rankings: [
    {
      ...MOCK_GW18_RESPONSE.attack_rankings[1],
      rank: 1,
      projected_goals: 2.45,
      clean_sheet_pct: 60.2,
    },
  ],
  defence_rankings: [
    {
      ...MOCK_GW18_RESPONSE.defence_rankings[1],
      rank: 1,
      projected_goals: 2.45,
      clean_sheet_pct: 60.2,
    },
  ],
};

test("Team Insights navigation, DGW/BGW/null-FDR rendering, GW38 selection, and dark/light layout verification", async ({
  page,
}) => {
  const unexpectedErrors: string[] = [];
  page.on("pageerror", (err) => unexpectedErrors.push(`pageerror: ${err.message}`));
  page.on("requestfailed", (req) => {
    unexpectedErrors.push(`requestfailed: ${req.url()} ${req.failure()?.errorText ?? ""}`);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      unexpectedErrors.push(`console.error: ${msg.text()}`);
    }
  });

  await page.route("**/api/v1/meta", (route) =>
    route.fulfill({
      json: {
        season: "2026-27",
        current_gameweek: 17,
        next_gameweek: 18,
        total_gameweeks: 38,
        data_as_of: "2026-12-26T09:00:00Z",
        is_stale: false,
        stale_reason: null,
        parser_version: "0.1.0",
      },
    })
  );
  await page.route("**/api/v1/players", (route) =>
    route.fulfill({
      json: {
        players: [],
        count: 0,
        data_as_of: "2026-12-26T09:00:00Z",
        is_stale: false,
      },
    })
  );
  await page.route("**/api/v1/fixtures", (route) =>
    route.fulfill({
      json: {
        fixtures: [],
        start_gameweek: 18,
        end_gameweek: 38,
        data_as_of: "2026-12-26T09:00:00Z",
        is_stale: false,
      },
    })
  );
  await page.route("**/api/v1/entries/active", (route) =>
    route.fulfill({
      json: {
        has_active_entry: false,
        start_gameweek: 18,
        entry: null,
        expires_at: null,
      },
    })
  );
  await page.route("**/api/v1/team-insights**", (route) => {
    const url = new URL(route.request().url());
    const gwParam = url.searchParams.get("gameweek");
    if (gwParam === "38") {
      return route.fulfill({ json: MOCK_GW38_RESPONSE });
    }
    return route.fulfill({ json: MOCK_GW18_RESPONSE });
  });

  await page.goto("/");
  await expect(page.getByText("Data Fresh")).toBeVisible();

  const nav = page.getByRole("complementary", { name: "Primary navigation" });
  const sidebarBtn = nav.getByRole("button", { name: /Team Insights/i });
  await expect(sidebarBtn).toBeVisible();
  await sidebarBtn.click();

  await expect(page).toHaveURL(/\/team-insights$/);

  const assertThemeLayoutAndContent = async (expectedDark: boolean) => {
    await expect
      .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
      .toBe(expectedDark);

    const attackCard = page.getByLabel("Best Attack Rankings");
    const defenceCard = page.getByLabel("Best Defence Rankings");
    await expect(attackCard).toBeVisible();
    await expect(defenceCard).toBeVisible();

    await expect(attackCard.getByText("Arsenal")).toBeVisible();
    await expect(attackCard.getByText("4.20")).toBeVisible();
    await expect(attackCard.getByText("DGW")).toBeVisible();
    await expect(attackCard.getByText(/vs WOL \(H\)/i)).toBeVisible();
    await expect(attackCard.getByText(/@ LEE \(A\)/i)).toBeVisible();
    await expect(attackCard.getByText("Chelsea")).toBeVisible();
    await expect(attackCard.getByText("BGW")).toBeVisible();

    await expect(defenceCard.getByText("Arsenal")).toBeVisible();
    await expect(defenceCard.getByText("78.2%")).toBeVisible();
    await expect(defenceCard.getByText("57.7%")).toBeVisible();

    // Freshness & data_as_of visible
    await expect(page.getByText(/Data Fresh/i).first()).toBeVisible();

    // Zero horizontal overflow
    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    );
    expect(noOverflow).toBe(true);

    // Legible non-zero bounding boxes for both cards
    const atkBox = await attackCard.boundingBox();
    const defBox = await defenceCard.boundingBox();
    expect(atkBox && atkBox.width > 200 && atkBox.height > 120).toBeTruthy();
    expect(defBox && defBox.width > 200 && defBox.height > 120).toBeTruthy();

    // Zero occurrences of "explainable" in visible text or aria-labels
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

  // 1. Default Dark Mode check
  await assertThemeLayoutAndContent(true);

  // 2. Toggle to Light Mode and verify contrast/layout/content
  await page.getByRole("switch", { name: "Switch to light mode" }).click();
  await assertThemeLayoutAndContent(false);

  // 3. Switch back to Dark Mode & test full-season GW38 selection + stale indicator
  await page.getByRole("switch", { name: "Switch to dark mode" }).click();
  const gwSelect = page.getByLabel("Select team insights gameweek");
  await gwSelect.selectOption("38");
  await expect(page.getByText("2.45")).toBeVisible();
  await expect(page.getByText("60.2%")).toBeVisible();
  await expect(page.getByText(/Stale \/ Cached/i)).toBeVisible();

  expect(unexpectedErrors).toEqual([]);
});
