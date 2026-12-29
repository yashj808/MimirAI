import React from "react";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { apiClient } from "../src/api/client";
import { DraftsModal } from "../src/components/DraftsModal";
import {
  areSnapshotsEqual,
  cloneTransferPlanSnapshot,
  DRAFTS_STORAGE_KEY,
  loadStoredDrafts,
  MAX_DRAFT_NAME_LENGTH,
  type DraftActionResult,
  type PlannerDraft,
  type TransferPlanSnapshot,
} from "../src/lib/drafts";
import { usePlanStore } from "../src/state/usePlanStore";
import type {
  FixtureOut,
  MetaResponse,
  PlayerOut,
  SquadPick,
  SquadState,
  UsedChip,
} from "../src/types/fpl";

function expectDraftOk(res: DraftActionResult): PlannerDraft {
  expect(res.ok).toBe(true);
  if (!res.ok) {
    throw new Error(`Expected draft action to succeed, got ${res.reason}: ${res.message}`);
  }
  return res.draft;
}

function makePicks(offset = 0): SquadPick[] {
  return Array.from({ length: 15 }, (_, idx) => {
    const pid = idx + 1 + offset;
    return {
      player_id: pid,
      position_in_squad: idx + 1,
      is_captain: idx === 10,
      is_vice_captain: idx === 9,
      purchase_price: 50 + idx,
      selling_price: 50 + idx,
    };
  });
}

function makeSquad(offset = 0, bank = 25, freeTransfers = 2): SquadState {
  return {
    picks: makePicks(offset),
    bank,
    free_transfers: freeTransfers,
  };
}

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
  { id: 102, fpl_id: 102, gameweek: 38, home_team_id: 1, home_team_short: "ARS", away_team_id: 3, away_team_short: "LIV", kickoff_at: null, home_difficulty: 4, away_difficulty: 4, finished: false },
];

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
      expected_points: 5.0,
      expected_minutes: 85,
      range: [2.0, 9.0] as [number, number],
      drivers: ["High expected minutes"],
      components: { appearance: 2.0, attacking: 2.4, clean_sheet: 0.3, fixture_adjustment: 0.3 },
      data_as_of: TEST_META.data_as_of,
    })),
    data_as_of: TEST_META.data_as_of,
    is_stale: false,
  }));
}

describe("Gate 2 Challenger Probes: Save Draft edge cases & invariants", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. enforces deep reference isolation on returned DraftActionResult.draft and external squad mutations", () => {
    const { result } = renderHook(() => usePlanStore());
    const externalSquad = makeSquad(0, 20, 2);

    act(() => {
      result.current.setSquad(externalSquad, "Isolation FC", 1, 501, [
        { name: "wildcard", event: 4 },
      ]);
      result.current.addTransfer({ gameweek: 38, out_player_id: 3, in_player_id: 99 });
      result.current.addSwap(38, 11, 15);
      result.current.setCaptain(38, 9, 10);
      result.current.toggleChip(38, "bench_boost");
    });

    let saveRes!: DraftActionResult;
    act(() => {
      saveRes = result.current.saveDraft("Isolated Draft");
    });
    const saved = expectDraftOk(saveRes);

    // Mutate every nested object/array on the returned DraftActionResult.draft
    saved.snapshot.squad!.bank = 9999;
    saved.snapshot.squad!.picks[0].player_id = 9999;
    saved.snapshot.squad!.picks.push({
      player_id: 8888,
      position_in_squad: 15,
      is_captain: false,
      is_vice_captain: false,
      purchase_price: 40,
      selling_price: 40,
    });
    saved.snapshot.transfersByGw[38][0].in_player_id = 9999;
    saved.snapshot.transfersByGw[38].push({ gameweek: 38, out_player_id: 1, in_player_id: 2 });
    saved.snapshot.swapsByGw[38][0][0] = 9999;
    saved.snapshot.captainByGw[38].captainId = 9999;
    saved.snapshot.chipsByGw[38] = "free_hit";
    saved.snapshot.usedChips[0].event = 38;

    // Also mutate the original externalSquad reference passed to setSquad
    externalSquad.picks[0].player_id = 7777;
    externalSquad.bank = 7777;

    // Stored draft in hook state and localStorage must be completely uncorrupted
    const storedDraft = result.current.drafts[0];
    expect(storedDraft.snapshot.squad!.bank).toBe(20);
    expect(storedDraft.snapshot.squad!.picks).toHaveLength(15);
    expect(storedDraft.snapshot.squad!.picks[0].player_id).toBe(1);
    expect(storedDraft.snapshot.transfersByGw[38]).toEqual([
      { gameweek: 38, out_player_id: 3, in_player_id: 99 },
    ]);
    expect(storedDraft.snapshot.swapsByGw[38]).toEqual([[11, 15]]);
    expect(storedDraft.snapshot.captainByGw[38]).toEqual({ captainId: 9, viceCaptainId: 10 });
    expect(storedDraft.snapshot.chipsByGw[38]).toBe("bench_boost");
    expect(storedDraft.snapshot.usedChips).toEqual([{ name: "wildcard", event: 4 }]);

    // Also mutate returned objects from renameDraft, overwriteDraft, and loadDraft
    let renameRes!: DraftActionResult;
    let overwriteRes!: DraftActionResult;
    let loadRes!: DraftActionResult;
    act(() => {
      renameRes = result.current.renameDraft(storedDraft.id, "Isolated Renamed");
      overwriteRes = result.current.overwriteDraft(storedDraft.id);
      loadRes = result.current.loadDraft(storedDraft.id);
    });
    const renamed = expectDraftOk(renameRes);
    const overwritten = expectDraftOk(overwriteRes);
    const loaded = expectDraftOk(loadRes);

    renamed.snapshot.transfersByGw[38][0].in_player_id = 4444;
    overwritten.snapshot.swapsByGw[38][0][1] = 5555;
    loaded.snapshot.captainByGw[38].viceCaptainId = 6666;

    expect(result.current.drafts[0].snapshot.transfersByGw[38][0].in_player_id).toBe(99);
    expect(result.current.drafts[0].snapshot.swapsByGw[38][0][1]).toBe(15);
    expect(result.current.drafts[0].snapshot.captainByGw[38].viceCaptainId).toBe(10);
    expect(result.current.state.captainByGw[38].viceCaptainId).toBe(10);
  });

  it("2a. handles GW1 and GW38 boundary states including baseGw=38 and captainId===viceCaptainId sanitization", () => {
    const { result } = renderHook(() => usePlanStore());

    // baseGw = 1 with GW1 + GW38 actions, plus GW38 baseGw
    act(() => {
      result.current.setSquad(makeSquad(0, 15, 2), "GW38 FC", 38, 3800);
      result.current.addTransfer({ gameweek: 38, out_player_id: 2, in_player_id: 92 });
      result.current.addSwap(38, 11, 12);
      // Same captainId & viceCaptainId must auto-resolve to distinct IDs
      result.current.setCaptain(38, 11, 11);
      result.current.toggleChip(38, "triple_captain");
    });

    expect(result.current.state.captainByGw[38].captainId).not.toBe(
      result.current.state.captainByGw[38].viceCaptainId
    );

    let gw38Res!: DraftActionResult;
    act(() => {
      gw38Res = result.current.saveDraft("Deadline GW38");
    });
    const gw38Draft = expectDraftOk(gw38Res);
    expect(gw38Draft.snapshot.baseGw).toBe(38);
    expect(gw38Draft.snapshot.chipsByGw[38]).toBe("triple_captain");

    // GW1 boundary actions
    act(() => {
      result.current.setSquad(makeSquad(15, 5, 1), "GW1 FC", 1, 100);
      result.current.addTransfer({ gameweek: 1, out_player_id: 16, in_player_id: 116 });
      result.current.addSwap(1, 26, 27);
      result.current.setCaptain(1, 24, 25);
      result.current.toggleChip(1, "wildcard");
    });

    let gw1Res!: DraftActionResult;
    act(() => {
      gw1Res = result.current.saveDraft("Opening GW1");
    });
    const gw1Draft = expectDraftOk(gw1Res);
    expect(gw1Draft.snapshot.baseGw).toBe(1);
    expect(gw1Draft.snapshot.transfersByGw[1]).toHaveLength(1);
    expect(gw1Draft.snapshot.chipsByGw[1]).toBe("wildcard");

    // cloneTransferPlanSnapshot strips invalid GW (0, 39) and equal C/VC
    const dirtySnap: TransferPlanSnapshot = {
      ...cloneTransferPlanSnapshot(gw1Draft.snapshot),
      transfersByGw: {
        0: [{ gameweek: 0, out_player_id: 1, in_player_id: 2 }],
        39: [{ gameweek: 39, out_player_id: 1, in_player_id: 2 }],
        1: [{ gameweek: 1, out_player_id: 16, in_player_id: 116 }],
      },
      captainByGw: {
        38: { captainId: 10, viceCaptainId: 10 },
        1: { captainId: 24, viceCaptainId: 25 },
      },
    };
    const sanitizedClone = cloneTransferPlanSnapshot(dirtySnap);
    expect(sanitizedClone.transfersByGw[0]).toBeUndefined();
    expect(sanitizedClone.transfersByGw[39]).toBeUndefined();
    expect(sanitizedClone.captainByGw[38]).toBeUndefined();
    expect(sanitizedClone.captainByGw[1]).toEqual({ captainId: 24, viceCaptainId: 25 });
  });

  it("2b. validates whitespace, Unicode, 40-char names, case-insensitive duplicates on save/rename/overwrite, and corrupted storage values", () => {
    const { result } = renderHook(() => usePlanStore());
    act(() => {
      result.current.setSquad(makeSquad(), "Unicode FC", 5, 55);
    });

    // Whitespace-only with tabs/newlines rejected
    let wsRes!: DraftActionResult;
    act(() => {
      wsRes = result.current.saveDraft(" \t\n ");
    });
    expect(wsRes.ok).toBe(false);
    if (!wsRes.ok) expect(wsRes.reason).toBe("empty_name");

    // Exact 40 chars with leading/trailing spaces accepted & trimmed
    const exact40 = "a".repeat(MAX_DRAFT_NAME_LENGTH);
    let exact40Res!: DraftActionResult;
    act(() => {
      exact40Res = result.current.saveDraft(`  ${exact40}  `);
    });
    const d1 = expectDraftOk(exact40Res);
    expect(d1.name).toBe(exact40);

    // Unicode draft name accepted & case-insensitive duplicate rejected
    let unicodeRes!: DraftActionResult;
    act(() => {
      unicodeRes = result.current.saveDraft("  Équipe GW38 🏆  ");
    });
    const d2 = expectDraftOk(unicodeRes);
    expect(d2.name).toBe("Équipe GW38 🏆");

    // Case-insensitive duplicate on renameDraft & overwriteDraft(id, name)
    let dupRename!: DraftActionResult;
    let dupOverwrite!: DraftActionResult;
    let selfOverwrite!: DraftActionResult;
    act(() => {
      dupRename = result.current.renameDraft(d1.id, "équipe gw38 🏆");
      dupOverwrite = result.current.overwriteDraft(d1.id, "  ÉQUIPE GW38 🏆 ");
      selfOverwrite = result.current.overwriteDraft(d1.id, ` ${exact40.toUpperCase()} `);
    });
    expect(dupRename.ok).toBe(false);
    if (!dupRename.ok) expect(dupRename.reason).toBe("duplicate_name");
    expect(dupOverwrite.ok).toBe(false);
    if (!dupOverwrite.ok) expect(dupOverwrite.reason).toBe("duplicate_name");
    expect(expectDraftOk(selfOverwrite).name).toBe(exact40.toUpperCase());

    // Corrupted localStorage values: negative/NaN/non-integer fields + getItem throwing
    window.localStorage.setItem(
      DRAFTS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        activeDraftId: "d-bad-num",
        drafts: [
          {
            id: "d-bad-ft",
            name: "Negative FT",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            snapshot: {
              entryId: 1,
              entryName: "Bad FT",
              baseGw: 1,
              squad: { ...makeSquad(), free_transfers: -2 },
              usedChips: [],
              transfersByGw: {},
              chipsByGw: {},
              swapsByGw: {},
              captainByGw: {},
            },
          },
          {
            id: "d-bad-pos",
            name: "Float Position",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            snapshot: {
              entryId: 1,
              entryName: "Bad Pos",
              baseGw: 1,
              squad: {
                bank: 10,
                free_transfers: 1,
                picks: [{ ...makePicks()[0], position_in_squad: 1.5 }],
              },
              usedChips: [],
              transfersByGw: {},
              chipsByGw: {},
              swapsByGw: {},
              captainByGw: {},
            },
          },
          {
            id: "d-recovered",
            name: "   Recovered   ",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            snapshot: {
              entryId: Number.NaN,
              entryName: "   ",
              baseGw: -5,
              squad: {
                bank: 10,
                free_transfers: 2,
                picks: [{ ...makePicks()[0], purchase_price: null, selling_price: undefined }],
              },
              usedChips: [
                { name: "wildcard", event: 1.5 },
                { name: "bench_boost", event: 38 },
              ],
              transfersByGw: {
                "1.5": [{ gameweek: 1.5, out_player_id: 1, in_player_id: 2 }],
                "38": [{ gameweek: 38, out_player_id: 1, in_player_id: 50 }],
              },
              chipsByGw: { "-1": "wildcard", "38": "free_hit" },
              swapsByGw: { "38": [[1, 1], [1, 2]] },
              captainByGw: { "38": { captainId: 5, viceCaptainId: 5 } },
            },
          },
        ],
      })
    );

    const recovered = loadStoredDrafts();
    expect(recovered.activeDraftId).toBeNull();
    expect(recovered.drafts).toHaveLength(1);
    expect(recovered.drafts[0].id).toBe("d-recovered");
    expect(recovered.drafts[0].name).toBe("Recovered");
    expect(recovered.drafts[0].snapshot.baseGw).toBe(1);
    expect(recovered.drafts[0].snapshot.entryName).toBe("Manual Squad");
    expect(recovered.drafts[0].snapshot.usedChips).toEqual([
      { name: "bench_boost", event: 38 },
    ]);
    expect(recovered.drafts[0].snapshot.chipsByGw).toEqual({ 38: "free_hit" });
    expect(recovered.drafts[0].snapshot.swapsByGw).toEqual({ 38: [[1, 2]] });
    expect(recovered.drafts[0].snapshot.captainByGw).toEqual({});

    // SecurityError on localStorage.getItem falls back safely
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    expect(loadStoredDrafts()).toEqual({
      version: 1,
      activeDraftId: null,
      drafts: [],
    });
  });

  it("3. handles dirty detection edges (toggleChip twice, same-half chip move, setCaptain, syncUsedChips) and same-tick save->rename->load->delete", () => {
    const { result } = renderHook(() => usePlanStore());

    // Rapid save -> rename -> load -> delete in one act()
    let s1!: DraftActionResult;
    let r1!: DraftActionResult;
    let l1!: DraftActionResult;
    let del1!: ReturnType<typeof result.current.deleteDraft>;
    act(() => {
      result.current.setSquad(makeSquad(), "Batch FC", 5, 321);
      s1 = result.current.saveDraft("Batch Init");
      const id = expectDraftOk(s1).id;
      r1 = result.current.renameDraft(id, "Batch Renamed");
      l1 = result.current.loadDraft(id);
      del1 = result.current.deleteDraft(id);
    });
    expect(expectDraftOk(r1).name).toBe("Batch Renamed");
    expect(expectDraftOk(l1).name).toBe("Batch Renamed");
    expect(del1).toEqual({ ok: true });
    expect(result.current.drafts).toHaveLength(0);
    expect(result.current.activeDraftId).toBeNull();
    expect(result.current.squad).not.toBeNull();

    // Save a draft with chip in GW10 and captain override in GW38
    act(() => {
      result.current.setSquad(makeSquad(), "Dirty Edge FC", 5, 777, []);
      result.current.toggleChip(10, "wildcard");
      result.current.toggleChip(25, "bench_boost");
      result.current.setCaptain(38, 9, 10);
    });
    let baseSave!: DraftActionResult;
    act(() => {
      baseSave = result.current.saveDraft("Dirty Base");
    });
    const baseDraft = expectDraftOk(baseSave);
    expect(result.current.isActiveDraftDirty).toBe(false);

    // toggleChip twice at GW38 -> dirty then clean
    act(() => {
      result.current.toggleChip(38, "triple_captain");
    });
    expect(result.current.isActiveDraftDirty).toBe(true);
    act(() => {
      result.current.toggleChip(38, "triple_captain");
    });
    expect(result.current.isActiveDraftDirty).toBe(false);

    // Moving wildcard within half 1 (GW10 -> GW12 -> GW10) -> dirty then clean
    act(() => {
      result.current.toggleChip(12, "wildcard");
    });
    expect(result.current.isActiveDraftDirty).toBe(true);
    act(() => {
      result.current.toggleChip(10, "wildcard");
    });
    expect(result.current.isActiveDraftDirty).toBe(false);

    // setCaptain change and revert to saved override -> dirty then clean
    act(() => {
      result.current.setCaptain(38, 8, 9);
    });
    expect(result.current.isActiveDraftDirty).toBe(true);
    act(() => {
      result.current.setCaptain(38, 9, 10);
    });
    expect(result.current.isActiveDraftDirty).toBe(false);

    // addSwap -> marks dirty without mutating saved draft
    act(() => {
      result.current.addSwap(38, 11, 15);
    });
    expect(result.current.isActiveDraftDirty).toBe(true);
    expect(result.current.drafts[0].snapshot.swapsByGw[38]).toBeUndefined();

    // Reload clean draft, then syncUsedChips with a conflicting wildcard in GW3
    act(() => {
      result.current.loadDraft(baseDraft.id);
    });
    expect(result.current.isActiveDraftDirty).toBe(false);

    const officialChips: UsedChip[] = [{ name: "wildcard", event: 3 }];
    act(() => {
      result.current.syncUsedChips(officialChips);
    });
    expect(result.current.state.usedChips).toEqual(officialChips);
    expect(result.current.state.chipsByGw[10]).toBeUndefined();
    expect(result.current.state.chipsByGw[25]).toBe("bench_boost");
    expect(result.current.isActiveDraftDirty).toBe(true);
    // Saved draft must still have its original chips untouched
    expect(result.current.drafts[0].snapshot.chipsByGw).toEqual({
      10: "wildcard",
      25: "bench_boost",
    });
    expect(result.current.drafts[0].snapshot.usedChips).toEqual([]);
  });

  it("4. keeps Draft 2 and global settings isolated when overwriting/deleting Draft 1", () => {
    const { result } = renderHook(() => usePlanStore());

    act(() => {
      result.current.setSquad(makeSquad(0, 10, 1), "Club 1", 4, 101);
      result.current.addTransfer({ gameweek: 38, out_player_id: 3, in_player_id: 93 });
      result.current.toggleWatchlist(9);
      result.current.setCustomFdrRating("overall", 1, 5);
      result.current.setFdrMode("attack");
    });

    let d1Res!: DraftActionResult;
    act(() => {
      d1Res = result.current.saveDraft("Draft One");
    });
    const d1 = expectDraftOk(d1Res);

    act(() => {
      result.current.setSquad(makeSquad(20, 40, 2), "Club 2", 8, 202);
      result.current.addTransfer({ gameweek: 38, out_player_id: 23, in_player_id: 123 });
      result.current.addSwap(38, 30, 34);
      result.current.setCaptain(38, 29, 30);
      result.current.toggleChip(38, "bench_boost");
    });

    let d2Res!: DraftActionResult;
    act(() => {
      d2Res = result.current.saveDraft("Draft Two");
    });
    const d2 = expectDraftOk(d2Res);
    const d2SnapshotBefore = cloneTransferPlanSnapshot(d2.snapshot);

    // Overwrite and then delete Draft 1 while changing global settings
    act(() => {
      result.current.addTransfer({ gameweek: 12, out_player_id: 24, in_player_id: 124 });
      result.current.overwriteDraft(d1.id);
      result.current.toggleWatchlist(14);
      result.current.setCustomFdrRating("defence", 4, 1);
      result.current.deleteDraft(d1.id);
    });

    expect(result.current.drafts).toHaveLength(1);
    expect(areSnapshotsEqual(result.current.drafts[0].snapshot, d2SnapshotBefore)).toBe(true);
    expect(result.current.state.watchlistIds).toEqual([9, 14]);
    expect(result.current.state.customFdr.overall[1]).toBe(5);
    expect(result.current.state.customFdr.defence[4]).toBe(1);
    expect(result.current.fdrMode).toBe("attack");

    // Storage error rollback on renameDraft, overwriteDraft, deleteDraft preserves Draft 2 & localStorage
    const rawBeforeError = window.localStorage.getItem(DRAFTS_STORAGE_KEY);
    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === DRAFTS_STORAGE_KEY) {
        throw new Error("QuotaExceededError");
      }
      return originalSetItem.call(this, key, value);
    });

    let failRename!: DraftActionResult;
    let failOverwrite!: DraftActionResult;
    let failDelete!: ReturnType<typeof result.current.deleteDraft>;
    let failSave!: DraftActionResult;
    act(() => {
      result.current.addTransfer({ gameweek: 38, out_player_id: 25, in_player_id: 125 });
      failRename = result.current.renameDraft(d2.id, "Blocked Rename");
      failOverwrite = result.current.overwriteDraft(d2.id);
      failDelete = result.current.deleteDraft(d2.id);
      failSave = result.current.saveDraft("Blocked Save");
    });

    expect(failRename.ok).toBe(false);
    expect(failOverwrite.ok).toBe(false);
    expect(failDelete.ok).toBe(false);
    expect(failSave.ok).toBe(false);
    expect(result.current.drafts).toHaveLength(1);
    expect(result.current.drafts[0].name).toBe("Draft Two");
    expect(areSnapshotsEqual(result.current.drafts[0].snapshot, d2SnapshotBefore)).toBe(true);
    expect(window.localStorage.getItem(DRAFTS_STORAGE_KEY)).toBe(rawBeforeError);
  });

  it("5a. DraftsModal ignores Escape when closed and resets rename state when renamed draft is removed", () => {
    const draft1: PlannerDraft = {
      id: "d1",
      name: "Draft Alpha",
      createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T10:00:00.000Z",
      snapshot: {
        entryId: 10,
        entryName: "Alpha FC",
        baseGw: 5,
        squad: makeSquad(),
        usedChips: [],
        usedChipsSynced: true,
        transfersByGw: {},
        chipsByGw: {},
        swapsByGw: {},
        captainByGw: {},
      },
    };
    const draft2: PlannerDraft = {
      ...draft1,
      id: "d2",
      name: "Draft Beta",
    };

    const onClose = vi.fn();
    const { rerender } = render(
      React.createElement(DraftsModal, {
        open: false,
        hasSquad: true,
        drafts: [draft1, draft2],
        activeDraftId: "d1",
        activeDraft: draft1,
        isActiveDraftDirty: true,
        onSaveDraft: vi.fn(),
        onOverwriteDraft: vi.fn(),
        onRenameDraft: vi.fn(),
        onLoadDraft: vi.fn(),
        onDeleteDraft: vi.fn(),
        onClose,
      })
    );

    // Escape while closed must not invoke onClose
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    // Open with dirty active draft -> shows Unsaved edits + Overwrite Draft Alpha
    rerender(
      React.createElement(DraftsModal, {
        open: true,
        hasSquad: true,
        drafts: [draft1, draft2],
        activeDraftId: "d1",
        activeDraft: draft1,
        isActiveDraftDirty: true,
        onSaveDraft: vi.fn(),
        onOverwriteDraft: vi.fn(),
        onRenameDraft: vi.fn(),
        onLoadDraft: vi.fn(),
        onDeleteDraft: vi.fn().mockReturnValue({ ok: true }),
        onClose,
      })
    );

    const dialog = screen.getByRole("dialog", { name: "Saved Drafts" });
    expect(within(dialog).getByRole("button", { name: "Update Draft Alpha" })).toBeInTheDocument();

    // Start renaming Draft Alpha, then delete Draft Beta -> Draft Alpha stays in rename mode
    const alphaCard = within(dialog).getByRole("article", { name: "Draft Draft Alpha" });
    fireEvent.click(within(alphaCard).getByRole("button", { name: "Rename" }));
    expect(within(dialog).getByLabelText("Rename Draft Alpha")).toBeInTheDocument();

    const betaCard = within(dialog).getByRole("article", { name: "Draft Draft Beta" });
    fireEvent.click(within(betaCard).getByRole("button", { name: "Delete" }));
    expect(within(dialog).getByLabelText("Rename Draft Alpha")).toBeInTheDocument();

    // Removing Draft Alpha via props clears rename state cleanly
    rerender(
      React.createElement(DraftsModal, {
        open: true,
        hasSquad: true,
        drafts: [],
        activeDraftId: null,
        activeDraft: null,
        isActiveDraftDirty: false,
        onSaveDraft: vi.fn(),
        onOverwriteDraft: vi.fn(),
        onRenameDraft: vi.fn(),
        onLoadDraft: vi.fn(),
        onDeleteDraft: vi.fn(),
        onClose,
      })
    );
    expect(within(dialog).queryByLabelText("Rename Draft Alpha")).not.toBeInTheDocument();
  });

  it("5b. App Loaded Squad Header handles Update Draft at 2/2 slots, storage_error fallback, and baseGw=38 draft load", async () => {
    mockStandardApis();
    window.history.replaceState({}, "", "/");

    const picks = TEST_PLAYERS.map((p, idx) => ({
      player_id: p.id,
      position_in_squad: idx + 1,
      is_captain: p.id === 14,
      is_vice_captain: p.id === 9,
      purchase_price: p.price,
      selling_price: p.price,
    }));

    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: 123,
        entryName: "Header FC",
        baseGw: 3,
        squad: { bank: 20, free_transfers: 2, picks },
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
      DRAFTS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        activeDraftId: "d1",
        drafts: [
          {
            id: "d1",
            name: "Slot One",
            createdAt: "2026-12-20T10:00:00.000Z",
            updatedAt: "2026-12-20T10:00:00.000Z",
            snapshot: {
              entryId: 123,
              entryName: "Header FC",
              baseGw: 3,
              squad: { bank: 20, free_transfers: 2, picks },
              usedChips: [],
              usedChipsSynced: true,
              transfersByGw: {},
              chipsByGw: {},
              swapsByGw: {},
              captainByGw: {},
            },
          },
          {
            id: "d2",
            name: "GW38 Finale",
            createdAt: "2026-12-20T11:00:00.000Z",
            updatedAt: "2026-12-20T11:00:00.000Z",
            snapshot: {
              entryId: 456,
              entryName: "Finale FC",
              baseGw: 38,
              squad: { bank: 5, free_transfers: 1, picks },
              usedChips: [],
              usedChipsSynced: true,
              transfersByGw: {},
              chipsByGw: { 38: "triple_captain" },
              swapsByGw: {},
              captainByGw: {},
            },
          },
        ],
      })
    );

    render(React.createElement(App));
    await waitFor(() => {
      expect(screen.getByText("Header FC")).toBeInTheDocument();
    });

    // Landing/refresh starts OUT of the persisted active draft
    expect(screen.queryByText("Draft: Slot One")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Update Draft/i })).not.toBeInTheDocument();

    // Explicitly load Slot One before editing & testing Update Draft at 2/2 slots
    fireEvent.click(screen.getByRole("button", { name: /Drafts \(2\/2\)/i }));
    const initialModal = screen.getByRole("dialog", { name: "Saved Drafts" });
    const initialSlotOne = within(initialModal).getByRole("article", { name: "Draft Slot One" });
    fireEvent.click(within(initialSlotOne).getByRole("button", { name: "Load" }));
    expect(screen.getByText("Draft: Slot One")).toBeInTheDocument();

    // Edit active planner so Update Draft appears at 2/2 slots
    fireEvent.click(screen.getByRole("button", { name: /Wildcard/i }));
    expect(screen.getByText("Unsaved edits")).toBeInTheDocument();
    const updateBtn = screen.getByRole("button", { name: /Update Draft/i });

    // Simulate storage_error on Update Draft -> rolls back & opens DraftsModal
    const originalSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === DRAFTS_STORAGE_KEY) {
        throw new Error("QuotaExceededError");
      }
      return originalSetItem.call(this, key, value);
    });

    fireEvent.click(updateBtn);
    const modal = screen.getByRole("dialog", { name: "Saved Drafts" });
    expect(screen.getAllByText("Unsaved edits")).toHaveLength(2);
    expect(within(modal).getByText("Unsaved edits")).toBeInTheDocument();

    // Clicking Overwrite inside modal surfaces the storage_error alert
    const slotOneCard = within(modal).getByRole("article", { name: "Draft Slot One" });
    fireEvent.click(within(slotOneCard).getByRole("button", { name: "Update" }));
    expect(within(modal).getByRole("alert")).toHaveTextContent(
      "Unable to save drafts to browser storage."
    );

    // Restore setItem -> Update Draft succeeds even with drafts.length === 2
    setItemSpy.mockRestore();
    fireEvent.click(within(modal).getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: /Update Draft/i }));
    expect(screen.queryByText("Unsaved edits")).not.toBeInTheDocument();

    // Load GW38 Finale (baseGw=38) -> activeGw jumps to GW38
    fireEvent.click(screen.getByRole("button", { name: /Drafts \(2\/2\)/i }));
    const modal2 = screen.getByRole("dialog", { name: "Saved Drafts" });
    const finaleCard = within(modal2).getByRole("article", { name: "Draft GW38 Finale" });
    fireEvent.click(within(finaleCard).getByRole("button", { name: "Load" }));

    expect(screen.getByText("Finale FC")).toBeInTheDocument();
    expect(screen.getByText("GW38 Lineup")).toBeInTheDocument();
  });
});
