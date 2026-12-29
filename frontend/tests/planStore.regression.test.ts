import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  computeSquadAtGw,
  loadStoredState,
  normalizeGwTransfers,
  usePlanStore,
  type StoredPlannerState,
} from "../src/state/usePlanStore";
import type { PlayerOut, SquadPick } from "../src/types/fpl";

const PLAYERS: PlayerOut[] = [
  { id: 1, fpl_id: 1, team_id: 1, team_short_name: "ARS", name: "Raya", web_name: "Raya", position: "GKP", price: 55, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 25, form: 5.0, total_points: 40, minutes: 450 },
  { id: 2, fpl_id: 2, team_id: 2, team_short_name: "AVL", name: "Martinez", web_name: "Martinez", position: "GKP", price: 50, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 15, form: 4.0, total_points: 32, minutes: 450 },
  { id: 3, fpl_id: 3, team_id: 1, team_short_name: "ARS", name: "Saliba", web_name: "Saliba", position: "DEF", price: 60, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 35, form: 5.2, total_points: 42, minutes: 450 },
  { id: 4, fpl_id: 4, team_id: 2, team_short_name: "AVL", name: "Konsa", web_name: "Konsa", position: "DEF", price: 45, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 12, form: 3.8, total_points: 30, minutes: 450 },
  { id: 5, fpl_id: 5, team_id: 3, team_short_name: "LIV", name: "Virgil", web_name: "Virgil", position: "DEF", price: 60, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 22, form: 5.5, total_points: 44, minutes: 450 },
  { id: 6, fpl_id: 6, team_id: 4, team_short_name: "MCI", name: "Gvardiol", web_name: "Gvardiol", position: "DEF", price: 60, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 28, form: 5.1, total_points: 41, minutes: 450 },
  { id: 7, fpl_id: 7, team_id: 5, team_short_name: "NEW", name: "Hall", web_name: "Hall", position: "DEF", price: 45, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 10, form: 4.0, total_points: 29, minutes: 400 },
  { id: 8, fpl_id: 8, team_id: 1, team_short_name: "ARS", name: "Saka", web_name: "Saka", position: "MID", price: 100, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 38, form: 7.5, total_points: 55, minutes: 450 },
  { id: 9, fpl_id: 9, team_short_name: "LIV", team_id: 3, name: "Salah", web_name: "Salah", position: "MID", price: 130, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 45, form: 8.5, total_points: 65, minutes: 450 },
  { id: 10, fpl_id: 10, team_id: 4, team_short_name: "MCI", name: "Foden", web_name: "Foden", position: "MID", price: 90, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 18, form: 4.8, total_points: 34, minutes: 380 },
  { id: 11, fpl_id: 11, team_id: 5, team_short_name: "NEW", name: "Gordon", web_name: "Gordon", position: "MID", price: 75, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 20, form: 5.2, total_points: 38, minutes: 420 },
  { id: 12, fpl_id: 12, team_id: 6, team_short_name: "CHE", name: "Palmer", web_name: "Palmer", position: "MID", price: 110, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 50, form: 8.1, total_points: 60, minutes: 450 },
  { id: 13, fpl_id: 13, team_id: 2, team_short_name: "AVL", name: "Watkins", web_name: "Watkins", position: "FWD", price: 90, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 29, form: 6.0, total_points: 45, minutes: 430 },
  { id: 14, fpl_id: 14, team_id: 4, team_short_name: "MCI", name: "Haaland", web_name: "Haaland", position: "FWD", price: 150, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 60, form: 9.0, total_points: 70, minutes: 450 },
  { id: 15, fpl_id: 15, team_id: 5, team_short_name: "NEW", name: "Isak", web_name: "Isak", position: "FWD", price: 85, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 24, form: 6.4, total_points: 46, minutes: 420 },
  { id: 16, fpl_id: 16, team_id: 6, team_short_name: "CHE", name: "Jackson", web_name: "Jackson", position: "FWD", price: 80, availability: "a", chance_of_playing_next_round: 100, selected_by_percent: 20, form: 5.8, total_points: 40, minutes: 400 },
];

const PLAYERS_BY_ID = new Map(PLAYERS.map((p) => [p.id, p]));

function makePicks(): SquadPick[] {
  const ordered = [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14, 2, 7, 12, 15];
  return ordered.map((pid, idx) => {
    const p = PLAYERS_BY_ID.get(pid)!;
    return {
      player_id: pid,
      position_in_squad: idx + 1,
      is_captain: pid === 14,
      is_vice_captain: pid === 9,
      purchase_price: p.price,
      selling_price: p.price,
    };
  });
}

describe("usePlanStore regression checks", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("preserves a same-GW bench swap when the benched outgoing captain is transferred out", () => {
    // User swaps C (14, slot 11) with bench player (15, slot 15) so 15 becomes XI Captain and 14 moves to bench,
    // then transfers out 14 -> 16 in the same GW.
    const state: StoredPlannerState = {
      entryId: null,
      entryName: "SwapThenTransfer",
      baseGw: 3,
      squad: { picks: makePicks(), bank: 20, free_transfers: 1 },
      usedChips: [],
      swapsByGw: { 3: [[14, 15]] },
      transfersByGw: { 3: [{ gameweek: 3, out_player_id: 14, in_player_id: 16 }] },
      chipsByGw: {},
      captainByGw: {},
      watchlistIds: [],
      customFdr: { overall: {}, attack: {}, defence: {} },
      fdrMode: "overall",
    };

    const gw3 = computeSquadAtGw(state, 3, PLAYERS_BY_ID)!;
    const p15 = gw3.picks.find((p) => p.player_id === 15)!;
    const p16 = gw3.picks.find((p) => p.player_id === 16)!;
    expect(p15.position_in_squad).toBeLessThanOrEqual(11);
    expect(p15.is_captain).toBe(true);
    expect(p16.position_in_squad).toBeGreaterThan(11);
  });

  it("keeps a valid VC (9) when setCaptain is called with identical IDs after transferring out base captain", () => {
    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: null,
        entryName: "CapAfterTransfer",
        baseGw: 5,
        squad: { picks: makePicks(), bank: 20, free_transfers: 1 },
        transfersByGw: {},
        chipsByGw: {},
        swapsByGw: {},
        captainByGw: {},
        watchlistIds: [],
        customFdr: { overall: {}, attack: {}, defence: {} },
        fdrMode: "overall",
      })
    );

    const { result } = renderHook(() => usePlanStore());
    act(() => {
      result.current.addTransfer({ gameweek: 5, out_player_id: 14, in_player_id: 16 });
      // Setting VC to current GW5 captain (16) when captainByGw[5] was unset should swap with GW5 VC (9), not sold player 14
      result.current.setCaptain(5, 16, 16);
    });

    const gw5 = computeSquadAtGw(result.current.state, 5, PLAYERS_BY_ID)!;
    expect(gw5.picks.find((p) => p.is_captain)?.player_id).toBe(9);
    expect(gw5.picks.find((p) => p.is_vice_captain)?.player_id).toBe(16);
  });

  it("resetGameweek clears transfers, swaps, captain override, and chip for that GW only", () => {
    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: null,
        entryName: "Reset Test",
        baseGw: 5,
        squad: { picks: makePicks(), bank: 20, free_transfers: 2 },
        transfersByGw: {},
        chipsByGw: {},
        swapsByGw: {},
        captainByGw: {},
        watchlistIds: [],
        customFdr: { overall: {}, attack: {}, defence: {} },
        fdrMode: "overall",
      })
    );

    const { result } = renderHook(() => usePlanStore());
    act(() => {
      result.current.addTransfer({ gameweek: 5, out_player_id: 14, in_player_id: 16 });
      result.current.addSwap(5, 11, 15);
      result.current.setCaptain(5, 9, 10);
      result.current.toggleChip(5, "bench_boost");
      // Also mutate GW6 so we verify GW6 stays untouched
      result.current.toggleChip(6, "triple_captain");
    });

    act(() => {
      result.current.resetGameweek(5);
    });

    expect(result.current.state.transfersByGw[5]).toBeUndefined();
    expect(result.current.state.swapsByGw[5]).toBeUndefined();
    expect(result.current.state.captainByGw[5]).toBeUndefined();
    expect(result.current.state.chipsByGw[5]).toBeUndefined();
    expect(result.current.state.chipsByGw[6]).toBe("triple_captain");

    const gw5 = computeSquadAtGw(result.current.state, 5, PLAYERS_BY_ID)!;
    expect(gw5.transfersThisGw).toEqual([]);
    expect(gw5.activeChip).toBeNull();
    expect(gw5.picks.find((p) => p.is_captain)?.player_id).toBe(14);
    expect(gw5.picks.find((p) => p.player_id === 14)).toBeDefined();
    expect(gw5.picks.find((p) => p.player_id === 16)).toBeUndefined();
  });

  it("loadStoredState safely recovers from corrupted JSON and sanitizes invalid/out-of-range fields", () => {
    window.localStorage.setItem("fpl_planner_v2_state", "{not valid json");
    expect(loadStoredState()).toEqual({
      entryId: null,
      entryName: "Manual Squad",
      baseGw: 1,
      squad: null,
      usedChips: [],
      usedChipsSynced: false,
      transfersByGw: {},
      chipsByGw: {},
      swapsByGw: {},
      captainByGw: {},
      watchlistIds: [],
      customFdr: { overall: {}, attack: {}, defence: {} },
      fdrMode: "overall",
    });

    window.localStorage.setItem("fpl_planner_v2_state", JSON.stringify([1, 2, 3]));
    expect(loadStoredState().baseGw).toBe(1);

    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: -5,
        entryName: "   ",
        baseGw: 99,
        squad: {
          bank: 10,
          free_transfers: -2,
          picks: [{ player_id: 1, position_in_squad: 99, is_captain: true, is_vice_captain: false }],
        },
        usedChips: [
          { name: "wildcard", event: 5 },
          { name: "invalid_chip", event: 6 },
          { name: "bench_boost", event: 45 },
        ],
        transfersByGw: {
          0: [{ gameweek: 0, out_player_id: 1, in_player_id: 2 }],
          5: [
            { gameweek: 5, out_player_id: 14, in_player_id: 16 },
            { gameweek: 5, out_player_id: "bad", in_player_id: 16 },
          ],
          39: [{ gameweek: 39, out_player_id: 1, in_player_id: 2 }],
        },
        chipsByGw: { 0: "wildcard", 6: "triple_captain", 7: "bogus", 40: "free_hit" },
        swapsByGw: { 5: [[11, 11], [11, 15], ["x", 12]], 99: [[1, 2]] },
        captainByGw: {
          5: { captainId: 9, viceCaptainId: 9 },
          6: { captainId: 9, viceCaptainId: 10 },
          40: { captainId: 1, viceCaptainId: 2 },
        },
        watchlistIds: ["bad", -3, 0, 8, 8, 12],
        fdrMode: "invalid_mode",
        customFdr: {
          overall: { 1: 4, 2: 0, 3: 6, 4: "5", "-1": 3 },
          attack: "not-an-object",
          defence: { 5: 2.5, 6: 5 },
        },
      })
    );

    const sanitized = loadStoredState();
    expect(sanitized.entryId).toBeNull();
    expect(sanitized.entryName).toBe("Manual Squad");
    expect(sanitized.baseGw).toBe(1);
    expect(sanitized.squad).toBeNull();
    expect(sanitized.usedChips).toEqual([{ name: "wildcard", event: 5 }]);
    expect(sanitized.transfersByGw).toEqual({
      5: [{ gameweek: 5, out_player_id: 14, in_player_id: 16 }],
    });
    expect(sanitized.chipsByGw).toEqual({ 6: "triple_captain" });
    expect(sanitized.swapsByGw).toEqual({ 5: [[11, 15]] });
    expect(sanitized.captainByGw).toEqual({ 6: { captainId: 9, viceCaptainId: 10 } });
    expect(sanitized.watchlistIds).toEqual([8, 12]);
    expect(sanitized.fdrMode).toBe("overall");
    expect(sanitized.customFdr).toEqual({
      overall: { 1: 4 },
      attack: {},
      defence: { 6: 5 },
    });
  });

  it("cancels round-trip transfers (A -> B then B -> A) and collapses same-GW chains (A -> B -> C)", () => {
    // Direct round-trip cancels to 0 transfers
    expect(
      normalizeGwTransfers([
        { gameweek: 18, out_player_id: 1, in_player_id: 2 },
        { gameweek: 18, out_player_id: 2, in_player_id: 1 },
      ])
    ).toEqual([]);

    // 3-step round-trip cancels to 0 transfers
    expect(
      normalizeGwTransfers([
        { gameweek: 18, out_player_id: 8, in_player_id: 10 },
        { gameweek: 18, out_player_id: 10, in_player_id: 12 },
        { gameweek: 18, out_player_id: 12, in_player_id: 8 },
      ])
    ).toEqual([]);

    // Chain collapses to 1 net transfer (8 -> 12)
    expect(
      normalizeGwTransfers([
        { gameweek: 18, out_player_id: 8, in_player_id: 10 },
        { gameweek: 18, out_player_id: 10, in_player_id: 12 },
      ])
    ).toEqual([{ gameweek: 18, out_player_id: 8, in_player_id: 12 }]);

    // Cross-slot buyback (8 -> 12, then 9 -> 8) collapses to 1 net transfer (9 -> 12)
    expect(
      normalizeGwTransfers([
        { gameweek: 18, out_player_id: 8, in_player_id: 12 },
        { gameweek: 18, out_player_id: 9, in_player_id: 8 },
      ])
    ).toEqual([{ gameweek: 18, out_player_id: 9, in_player_id: 12 }]);

    // End-to-end store test: round-trip costs 0 FT, 0 hit, and preserves bank + original selling price
    const picksWithProfit = makePicks().map((p) =>
      p.player_id === 14 ? { ...p, purchase_price: 140, selling_price: 145 } : p
    );
    window.localStorage.setItem(
      "fpl_planner_v2_state",
      JSON.stringify({
        entryId: null,
        entryName: "Cancel Test",
        baseGw: 18,
        squad: { picks: picksWithProfit, bank: 20, free_transfers: 1 },
        transfersByGw: {},
        chipsByGw: {},
        swapsByGw: {},
        captainByGw: {},
        watchlistIds: [],
        customFdr: { overall: {}, attack: {}, defence: {} },
        fdrMode: "overall",
      })
    );

    const { result } = renderHook(() => usePlanStore());
    act(() => {
      result.current.addTransfer({ gameweek: 18, out_player_id: 14, in_player_id: 16 });
      result.current.addTransfer({ gameweek: 18, out_player_id: 16, in_player_id: 14 });
    });

    expect(result.current.state.transfersByGw[18]).toBeUndefined();
    const gw18 = computeSquadAtGw(result.current.state, 18, PLAYERS_BY_ID)!;
    expect(gw18.transfersThisGw).toEqual([]);
    expect(gw18.hitCost).toBe(0);
    expect(gw18.bank).toBe(20);
    expect(gw18.picks.find((p) => p.player_id === 14)?.purchase_price).toBe(140);

    // Pre-existing un-normalized transfers (e.g. loaded from an older saved draft) also normalize in computeSquadAtGw
    const legacyDraftState: StoredPlannerState = {
      ...result.current.state,
      transfersByGw: {
        18: [
          { gameweek: 18, out_player_id: 14, in_player_id: 16 },
          { gameweek: 18, out_player_id: 16, in_player_id: 14 },
        ],
      },
    };
    const gw18Legacy = computeSquadAtGw(legacyDraftState, 18, PLAYERS_BY_ID)!;
    expect(gw18Legacy.transfersThisGw).toEqual([]);
    expect(gw18Legacy.hitCost).toBe(0);
    expect(gw18Legacy.bank).toBe(20);
    // Next GW rolls FT as if 0 transfers were made (1 -> 2)
    const gw19Legacy = computeSquadAtGw(legacyDraftState, 19, PLAYERS_BY_ID)!;
    expect(gw19Legacy.freeTransfersAvailable).toBe(2);
  });
});
