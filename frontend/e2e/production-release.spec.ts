import { expect, test, type Page, type Route } from "@playwright/test";

// 1x1 transparent PNG so mocked player portraits / team badges stay mounted as <img>
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const TINY_PNG_BUFFER = Buffer.from(TINY_PNG_BASE64, "base64");

const MOCK_PLAYERS = [
  { id: 1, fpl_id: 1, team_id: 1, team_short_name: "ARS", team_code: 3, photo_code: 1001, name: "David Raya", web_name: "Raya", position: "GKP", price: 55, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 25, form: 5.0, total_points: 40, minutes: 450 },
  { id: 2, fpl_id: 2, team_id: 2, team_short_name: "AVL", team_code: 7, photo_code: 1002, name: "Emiliano Martinez", web_name: "Martinez", position: "GKP", price: 50, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 15, form: 4.0, total_points: 32, minutes: 450 },
  { id: 3, fpl_id: 3, team_id: 1, team_short_name: "ARS", team_code: 3, photo_code: 1003, name: "William Saliba", web_name: "Saliba", position: "DEF", price: 60, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 35, form: 5.2, total_points: 42, minutes: 450 },
  { id: 4, fpl_id: 4, team_id: 2, team_short_name: "AVL", team_code: 7, photo_code: 1004, name: "Ezri Konsa", web_name: "Konsa", position: "DEF", price: 45, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 12, form: 3.8, total_points: 30, minutes: 450 },
  { id: 5, fpl_id: 5, team_id: 3, team_short_name: "LIV", team_code: 14, photo_code: 1005, name: "Virgil van Dijk", web_name: "Virgil", position: "DEF", price: 60, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 22, form: 5.5, total_points: 44, minutes: 450 },
  { id: 6, fpl_id: 6, team_id: 4, team_short_name: "MCI", team_code: 43, photo_code: 1006, name: "Josko Gvardiol", web_name: "Gvardiol", position: "DEF", price: 60, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 28, form: 5.1, total_points: 41, minutes: 450 },
  { id: 7, fpl_id: 7, team_id: 5, team_short_name: "NEW", team_code: 4, photo_code: 1007, name: "Lewis Hall", web_name: "Hall", position: "DEF", price: 45, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 10, form: 4.0, total_points: 29, minutes: 400 },
  { id: 8, fpl_id: 8, team_id: 1, team_short_name: "ARS", team_code: 3, photo_code: 1008, name: "Bukayo Saka", web_name: "Saka", position: "MID", price: 100, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 38, form: 7.5, total_points: 55, minutes: 450 },
  { id: 9, fpl_id: 9, team_id: 3, team_short_name: "LIV", team_code: 14, photo_code: 1009, name: "Mohamed Salah", web_name: "Salah", position: "MID", price: 130, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 45, form: 8.5, total_points: 65, minutes: 450 },
  { id: 10, fpl_id: 10, team_id: 4, team_short_name: "MCI", team_code: 43, photo_code: 1010, name: "Phil Foden", web_name: "Foden", position: "MID", price: 90, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 18, form: 4.8, total_points: 34, minutes: 380 },
  { id: 11, fpl_id: 11, team_id: 5, team_short_name: "NEW", team_code: 4, photo_code: 1011, name: "Anthony Gordon", web_name: "Gordon", position: "MID", price: 75, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 20, form: 5.2, total_points: 38, minutes: 420 },
  { id: 12, fpl_id: 12, team_id: 6, team_short_name: "CHE", team_code: 8, photo_code: 1012, name: "Cole Palmer", web_name: "Palmer", position: "MID", price: 110, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 50, form: 8.1, total_points: 60, minutes: 450 },
  { id: 13, fpl_id: 13, team_id: 2, team_short_name: "AVL", team_code: 7, photo_code: 1013, name: "Ollie Watkins", web_name: "Watkins", position: "FWD", price: 90, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 29, form: 6.0, total_points: 45, minutes: 430 },
  { id: 14, fpl_id: 14, team_id: 4, team_short_name: "MCI", team_code: 43, photo_code: 1014, name: "Erling Haaland", web_name: "Haaland", position: "FWD", price: 150, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 60, form: 9.0, total_points: 70, minutes: 450 },
  { id: 15, fpl_id: 15, team_id: 5, team_short_name: "NEW", team_code: 4, photo_code: 1015, name: "Alexander Isak", web_name: "Isak", position: "FWD", price: 85, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 24, form: 6.4, total_points: 46, minutes: 420 },
  { id: 16, fpl_id: 16, team_id: 6, team_short_name: "CHE", team_code: 8, photo_code: 1016, name: "Nicolas Jackson", web_name: "Jackson", position: "FWD", price: 78, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 16, form: 5.9, total_points: 41, minutes: 410 },
];

const MOCK_FIXTURES = [
  { id: 101, fpl_id: 101, gameweek: 3, home_team_id: 1, home_team_short: "ARS", away_team_id: 2, away_team_short: "AVL", kickoff_at: null, home_difficulty: 3, away_difficulty: 4, finished: false },
  { id: 102, fpl_id: 102, gameweek: 3, home_team_id: 3, home_team_short: "LIV", away_team_id: 4, away_team_short: "MCI", kickoff_at: null, home_difficulty: 4, away_difficulty: 4, finished: false },
  { id: 103, fpl_id: 103, gameweek: 3, home_team_id: 5, home_team_short: "NEW", away_team_id: 6, away_team_short: "CHE", kickoff_at: null, home_difficulty: 3, away_difficulty: 3, finished: false },
];

const ALLOWED_EXTERNAL_HOSTS = new Set([
  "127.0.0.1",
  "localhost",
  "resources.premierleague.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
]);

async function setupProductionMocks(page: Page) {
  const unexpectedErrors: string[] = [];
  const thirdPartyAnalyticsRequests: string[] = [];

  page.on("pageerror", (err) => unexpectedErrors.push(`pageerror: ${err.message}`));
  page.on("requestfailed", (req) => {
    unexpectedErrors.push(`requestfailed: ${req.url()} ${req.failure()?.errorText ?? ""}`);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      unexpectedErrors.push(`console.error: ${msg.text()}`);
    }
  });
  page.on("request", (req) => {
    try {
      const parsed = new URL(req.url());
      if (!ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname)) {
        thirdPartyAnalyticsRequests.push(req.url());
      }
    } catch {
      // Ignore data/blob URLs
    }
  });

  await page.route("https://resources.premierleague.com/**", (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "image/png",
      body: TINY_PNG_BUFFER,
    }),
  );
  await page.route("https://fonts.googleapis.com/**", (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "text/css",
      body: "",
    }),
  );
  await page.route("https://fonts.gstatic.com/**", (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "font/woff2",
      body: "",
    }),
  );

  await page.route("**/api/v1/meta", (route) =>
    route.fulfill({
      json: {
        season: "2026-27",
        current_gameweek: 2,
        next_gameweek: 3,
        total_gameweeks: 38,
        data_as_of: "2026-12-30T08:00:00Z",
        is_stale: false,
        stale_reason: null,
        parser_version: "0.1.0",
      },
    }),
  );
  await page.route("**/api/v1/entries/active", (route) =>
    route.fulfill({
      json: {
        has_active_entry: false,
        start_gameweek: 3,
        entry: null,
        expires_at: null,
      },
    }),
  );
  await page.route("**/api/v1/entries/123456/squad", (route) =>
    route.fulfill({
      json: {
        entry_id: 123456,
        entry_name: "Mimir Prod XI",
        gameweek: 2,
        squad: {
          bank: 15,
          free_transfers: 1,
          picks: MOCK_PLAYERS.slice(0, 15).map((p, idx) => ({
            player_id: p.id,
            position_in_squad: idx + 1,
            is_captain: p.id === 14,
            is_vice_captain: p.id === 9,
            purchase_price: p.price,
            selling_price: p.price,
          })),
        },
        data_as_of: "2026-12-30T08:00:00Z",
        is_stale: false,
        disclaimer: "Read-only",
      },
    }),
  );
  await page.route("**/api/v1/players", (route) =>
    route.fulfill({
      json: {
        players: MOCK_PLAYERS,
        count: MOCK_PLAYERS.length,
        data_as_of: "2026-12-30T08:00:00Z",
        is_stale: false,
      },
    }),
  );
  await page.route("**/api/v1/fixtures", (route) =>
    route.fulfill({
      json: {
        fixtures: MOCK_FIXTURES,
        gameweeks: Array.from({ length: 38 }, (_, idx) => ({
          number: idx + 1,
          name: `Gameweek ${idx + 1}`,
          deadline_at: new Date(Date.now() + (idx + 1) * 86_400_000).toISOString(),
          status: idx + 1 < 3 ? "finished" : "upcoming",
          is_current: idx + 1 === 2,
          is_next: idx + 1 === 3,
          finished: idx + 1 < 3,
        })),
        start_gameweek: 3,
        end_gameweek: 38,
        data_as_of: "2026-12-30T08:00:00Z",
        is_stale: false,
      },
    }),
  );
  await page.route("**/api/v1/projections**", (route) =>
    route.fulfill({
      json: {
        gameweek: 3,
        projections: MOCK_PLAYERS.map((p) => ({
          player_id: p.id,
          gameweek: 3,
          expected_points: p.id === 8 ? 6.4 : 4.5,
          expected_minutes: 85,
          range: [2.5, 9.5],
          drivers: ["High expected minutes"],
          components: { appearance: 2.0, attacking: 2.0, clean_sheet: 0.3, fixture_adjustment: 0.2 },
          data_as_of: "2026-12-30T08:00:00Z",
        })),
        data_as_of: "2026-12-30T08:00:00Z",
        is_stale: false,
      },
    }),
  );
  await page.route("**/api/v1/plans/recommend", (route) =>
    route.fulfill({
      json: {
        primary_decision: "transfer",
        risk_profile: "balanced",
        horizon_start_gw: 3,
        horizon_end_gw: 8,
        headline: "Make transfer in GW3: Watkins -> Jackson (+4.2 net xP across GW3-GW8).",
        immediate_recommendation: {
          gameweek: 3,
          action: "transfer",
          transfers: [{ gameweek: 3, out_player_id: 13, in_player_id: 16 }],
          player_deltas: [
            {
              out_player_id: 13,
              out_web_name: "Watkins",
              in_player_id: 16,
              in_web_name: "Jackson",
              out_eo_estimate: 29.0,
              in_eo_estimate: 16.0,
              out_horizon_xp: 22.0,
              in_horizon_xp: 26.2,
              xp_gain_over_horizon: 4.2,
              out_form: 6.0,
              in_form: 5.9,
              drivers: ["+4.20 xP over GW3-GW8"],
            },
          ],
          free_transfers_before: 1,
          free_transfers_after: 1,
          hit_cost: 0,
          expected_points_with_action: 62.4,
          expected_points_if_hold: 58.2,
          net_gain_this_gw: 4.2,
          cumulative_net_gain_vs_hold: 4.2,
          eo_signal: "Balanced profile",
          reasoning: ["Projected +4.20 net xP over GW3-GW8."],
          remaining_bank: 27,
        },
        next_6gw_roadmap: [
          {
            gameweek: 3,
            action: "transfer",
            transfers: [{ gameweek: 3, out_player_id: 13, in_player_id: 16 }],
            player_deltas: [],
            free_transfers_before: 1,
            free_transfers_after: 1,
            hit_cost: 0,
            expected_points_with_action: 62.4,
            expected_points_if_hold: 58.2,
            net_gain_this_gw: 4.2,
            cumulative_net_gain_vs_hold: 4.2,
            eo_signal: "Balanced profile",
            reasoning: ["Projected +4.20 net xP over GW3-GW8."],
            remaining_bank: 27,
          },
        ],
        total_horizon_projected_points: 62.4,
        total_hold_projected_points: 58.2,
        total_horizon_net_gain_vs_hold: 4.2,
        assumptions: ["Estimated EO% is derived from public overall ownership."],
        data_as_of: "2026-12-30T08:00:00Z",
        is_stale: false,
      },
    }),
  );
  await page.route("**/api/v1/team-insights**", (route) =>
    route.fulfill({
      json: {
        gameweek: 3,
        total_gameweeks: 38,
        data_as_of: "2026-12-30T08:00:00Z",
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
            fixture_count: 1,
            is_double_gameweek: false,
            is_blank_gameweek: false,
            fixtures: [
              {
                fixture_id: 101,
                opponent_id: 2,
                opponent_short_name: "AVL",
                opponent_name: "Aston Villa",
                is_home: true,
                fdr: 3,
                projected_goals: 2.1,
                projected_goals_conceded: 0.7,
                clean_sheet_pct: 52.0,
              },
            ],
            projected_goals: 2.1,
            projected_goals_conceded: 0.7,
            clean_sheet_pct: 52.0,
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
            fixture_count: 1,
            is_double_gameweek: false,
            is_blank_gameweek: false,
            fixtures: [
              {
                fixture_id: 101,
                opponent_id: 2,
                opponent_short_name: "AVL",
                opponent_name: "Aston Villa",
                is_home: true,
                fdr: 3,
                projected_goals: 2.1,
                projected_goals_conceded: 0.7,
                clean_sheet_pct: 52.0,
              },
            ],
            projected_goals: 2.1,
            projected_goals_conceded: 0.7,
            clean_sheet_pct: 52.0,
          },
        ],
      },
    }),
  );

  return { unexpectedErrors, thirdPartyAnalyticsRequests };
}

async function assertRouteClean(page: Page, expectedRobots: "index, follow" | "noindex, nofollow") {
  const result = await page.evaluate(() => {
    const title = document.title;
    const description =
      document.head.querySelector('meta[name="description"]')?.getAttribute("content") ?? "";
    const robots =
      document.head.querySelector('meta[name="robots"]')?.getAttribute("content") ?? "";
    const h1Count = document.querySelectorAll("h1").length;
    const noHorizontalOverflow =
      document.documentElement.scrollWidth <= document.documentElement.clientWidth;

    const text = document.body.textContent ?? "";
    const ariaValues = Array.from(document.querySelectorAll("[aria-label]")).map(
      (node) => node.getAttribute("aria-label") ?? "",
    );
    const hasExplainable =
      /explainable/i.test(text) || ariaValues.some((v) => /explainable/i.test(v));

    const imgs = Array.from(document.querySelectorAll("img"));
    const imgsMissingAlt = imgs
      .filter((img) => {
        const alt = img.getAttribute("alt");
        return alt === null || alt.trim().length === 0;
      })
      .map((img) => img.getAttribute("src") ?? "(no src)");

    return {
      title,
      description,
      robots,
      h1Count,
      noHorizontalOverflow,
      hasExplainable,
      imgCount: imgs.length,
      imgsMissingAlt,
    };
  });

  expect(result.title.trim().length).toBeGreaterThan(0);
  expect(result.description.trim().length).toBeGreaterThan(0);
  expect(result.robots).toBe(expectedRobots);
  expect(result.h1Count).toBe(1);
  expect(result.noHorizontalOverflow).toBe(true);
  expect(result.hasExplainable).toBe(false);
  expect(result.imgsMissingAlt).toEqual([]);

  return result;
}

test.describe("Production Release Acceptance Suite", () => {
  test("serves SEO static assets (robots.txt, sitemap.xml, og-image, favicons, manifest) with HTTP 200", async ({
    request,
  }) => {
    const robotsRes = await request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain("User-agent: *");
    expect(robotsText).toContain("Allow: /");
    expect(robotsText).toContain("Disallow: /api/");
    expect(robotsText).toContain("Sitemap:");
    expect(robotsText).not.toMatch(/explainable/i);

    const sitemapRes = await request.get("/sitemap.xml");
    expect(sitemapRes.status()).toBe(200);
    const sitemapText = await sitemapRes.text();
    expect(sitemapText).toContain("<urlset");
    for (const route of ["/", "/recommender", "/fixtures", "/players", "/team-insights", "/privacy"]) {
      expect(sitemapText).toContain(route);
    }
    expect(sitemapText).not.toContain("404");

    const ogRes = await request.get("/og-image.png");
    expect(ogRes.status()).toBe(200);
    const ogBuf = await ogRes.body();
    expect(ogBuf.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );

    const icoRes = await request.get("/favicon.ico");
    expect(icoRes.status()).toBe(200);
    const icoBuf = await icoRes.body();
    expect(icoBuf.length).toBeGreaterThan(100);
    // ICO header: 00 00 01 00
    expect(icoBuf.subarray(0, 4)).toEqual(Buffer.from([0x00, 0x00, 0x01, 0x00]));

    const svgRes = await request.get("/favicon.svg");
    expect(svgRes.status()).toBe(200);
    expect(await svgRes.text()).toContain("<svg");

    const manifestRes = await request.get("/site.webmanifest");
    expect(manifestRes.status()).toBe(200);
    const manifestJson = JSON.parse(await manifestRes.text());
    expect(manifestJson.name).toBeTruthy();
    expect(JSON.stringify(manifestJson)).not.toMatch(/explainable/i);
  });

  test("verifies 404 route, /privacy disclosures, distinct metadata across all 7 routes, img alt attributes, and strict analytics consent gating", async ({
    page,
  }) => {
    const { unexpectedErrors, thirdPartyAnalyticsRequests } = await setupProductionMocks(page);

    // 1. Unknown route -> custom 404 + noindex, nofollow + back-to-app link
    await page.goto("/this-route-does-not-exist");
    await expect(
      page.getByRole("heading", { level: 1, name: /404 — Page Not Found/i }),
    ).toBeVisible();
    await expect(page.getByTestId("not-found-pathname")).toHaveText(
      "/this-route-does-not-exist",
    );
    const meta404 = await assertRouteClean(page, "noindex, nofollow");

    await page.getByRole("link", { name: /Go to Squad Planner/i }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByLabel("Homescreen")).toBeVisible();

    // 2. CookieBanner first-visit workflow & strict pre-consent gating
    const banner = page.getByTestId("cookie-banner");
    await expect(banner).toBeVisible();

    const preConsentEvents = await page.evaluate(() =>
      localStorage.getItem("mimir_analytics_events"),
    );
    expect(preConsentEvents).toBeNull();

    // Decline -> banner hides, zero events stored
    await banner.getByRole("button", { name: "Decline Optional" }).click();
    await expect(banner).toBeHidden();
    expect(
      await page.evaluate(() => localStorage.getItem("mimir_analytics_events")),
    ).toBeNull();

    // 3. Navigate to /privacy via footer link and verify all disclosures + interactive consent toggle
    await page.getByRole("link", { name: /Privacy Policy & Analytics/i }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(
      page.getByRole("heading", { level: 1, name: /Privacy Policy/i }),
    ).toBeVisible();
    const metaPrivacy = await assertRouteClean(page, "index, follow");

    const privacyText = await page.evaluate(() => document.body.textContent ?? "");
    expect(privacyText).toContain("mimir_sid");
    for (const key of [
      "fpl_planner_v2_state",
      "fpl_planner_v2_drafts",
      "theme",
      "mimir_analytics_consent",
      "mimir_analytics_events",
    ]) {
      expect(privacyText).toContain(key);
    }
    expect(privacyText).not.toContain("@");

    // Opt in on /privacy, then verify CTA & page_view events are recorded first-party
    await page.getByRole("button", { name: "Accept Analytics" }).click();
    await expect(page.getByTestId("analytics-consent-status")).toContainText("Accepted");

    await page.getByRole("link", { name: /Back to Squad Planner/i }).click();
    await expect(page).toHaveURL(/\/$/);
    const metaHome = await assertRouteClean(page, "index, follow");

    // Click above-the-fold CTA ("Sync FPL Squad") -> records cta_click & focuses Team ID input
    await page.getByLabel("Homescreen").getByRole("button", { name: /Sync FPL Squad/i }).click();
    await expect(page.getByLabel("FPL Team ID")).toBeFocused();

    // Import squad to render <img> elements on pitch & test all routes with <img> alt audit
    await page.getByLabel("FPL Team ID").fill("123456");
    await page.getByRole("button", { name: "Import Squad" }).click();
    await expect(page.getByText("Mimir Prod XI")).toBeVisible();
    const pitchImgs = await assertRouteClean(page, "index, follow");
    expect(pitchImgs.imgCount).toBeGreaterThan(0);

    const nav = page.getByRole("complementary", { name: "Primary navigation" });

    await nav.getByRole("button", { name: /Transfer Recommender/i }).click();
    await expect(page).toHaveURL(/\/recommender$/);
    const metaRecommender = await assertRouteClean(page, "index, follow");

    await nav.getByRole("button", { name: /Full-Season Fixtures/i }).click();
    await expect(page).toHaveURL(/\/fixtures$/);
    const metaFixtures = await assertRouteClean(page, "index, follow");

    await nav.getByRole("button", { name: /Player Pool & Insights/i }).click();
    await expect(page).toHaveURL(/\/players$/);
    const playersImgs = await assertRouteClean(page, "index, follow");
    expect(playersImgs.imgCount).toBeGreaterThan(0);

    await nav.getByRole("button", { name: /Team Insights/i }).click();
    await expect(page).toHaveURL(/\/team-insights$/);
    const teamInsightsImgs = await assertRouteClean(page, "index, follow");
    expect(teamInsightsImgs.imgCount).toBeGreaterThan(0);

    // Distinct titles and descriptions across all 7 route states
    const routeMetas = [
      metaHome,
      metaRecommender,
      metaFixtures,
      playersImgs,
      teamInsightsImgs,
      metaPrivacy,
      meta404,
    ];
    expect(new Set(routeMetas.map((m) => m.title)).size).toBe(7);
    expect(new Set(routeMetas.map((m) => m.description)).size).toBe(7);

    // Verify accepted analytics events were recorded locally
    const storedEvents = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("mimir_analytics_events") ?? "[]"),
    );
    expect(storedEvents.length).toBeGreaterThanOrEqual(2);
    expect(storedEvents.some((e: { name: string }) => e.name === "page_view")).toBe(true);
    expect(storedEvents.some((e: { name: string }) => e.name === "cta_click")).toBe(true);

    // Zero third-party analytics calls
    expect(thirdPartyAnalyticsRequests).toEqual([]);
    expect(unexpectedErrors).toEqual([]);
  });

  test("verifies Desktop (1280x800) and Mobile (375x667) responsiveness, dark/light toggle, above-the-fold CTA, and mobile sticky CTA across all routes", async ({
    page,
  }) => {
    const { unexpectedErrors } = await setupProductionMocks(page);

    // Desktop 1280x800
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await expect(page.getByLabel("Data freshness", { exact: true })).toContainText("Data Fresh");

    // Dark mode default + light mode toggle on desktop
    await expect
      .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
      .toBe(true);

    const heroCta = page
      .getByLabel("Homescreen")
      .getByRole("button", { name: /Sync FPL Squad/i });
    await expect(heroCta).toBeVisible();
    const heroBox = await heroCta.boundingBox();
    expect(heroBox && heroBox.y + heroBox.height <= 800).toBe(true);

    // Mobile sticky CTA must be hidden on desktop
    await expect(page.getByRole("region", { name: "Quick planning actions" })).toBeHidden();

    await page.getByRole("switch", { name: "Switch to light mode" }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
      .toBe(false);
    await page.getByRole("switch", { name: "Switch to dark mode" }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
      .toBe(true);

    // Mobile 375x667 across all 7 routes
    await page.setViewportSize({ width: 375, height: 667 });
    const mobileRoutes: Array<{ path: string; robots: "index, follow" | "noindex, nofollow" }> = [
      { path: "/", robots: "index, follow" },
      { path: "/recommender", robots: "index, follow" },
      { path: "/fixtures", robots: "index, follow" },
      { path: "/players", robots: "index, follow" },
      { path: "/team-insights", robots: "index, follow" },
      { path: "/privacy", robots: "index, follow" },
      { path: "/non-existent-mobile-route", robots: "noindex, nofollow" },
    ];

    for (const r of mobileRoutes) {
      await page.goto(r.path);
      await expect(page.getByLabel("Data freshness", { exact: true })).toContainText("Data Fresh");
      await assertRouteClean(page, r.robots);
    }

    // Mobile sticky CTA visibility & non-obscuring behavior on /
    await page.goto("/");
    await expect(page.getByLabel("Data freshness", { exact: true })).toContainText("Data Fresh");
    const stickyBar = page.getByRole("region", { name: "Quick planning actions" });
    await expect(stickyBar).toBeVisible();

    // Footer Privacy link remains reachable without being permanently obscured by sticky bar
    const privacyFooterLink = page.getByRole("link", {
      name: /Privacy Policy & Analytics/i,
    });
    await privacyFooterLink.scrollIntoViewIfNeeded();
    const linkBox = await privacyFooterLink.boundingBox();
    const stickyBox = await stickyBar.boundingBox();
    expect(linkBox && stickyBox && linkBox.y + linkBox.height <= stickyBox.y + 1).toBe(true);

    // Clicking mobile sticky CTA "Recommender" navigates to /recommender
    await stickyBar.getByRole("button", { name: /^Recommender$/i }).click();
    await expect(page).toHaveURL(/\/recommender$/);

    // Mobile drawer theme toggle works cleanly
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("switch", { name: "Switch to light mode" }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
      .toBe(false);
    await page.getByRole("switch", { name: "Switch to dark mode" }).click();

    expect(unexpectedErrors).toEqual([]);
  });
});
