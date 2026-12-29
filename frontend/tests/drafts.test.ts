import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  areSnapshotsEqual,
  cloneTransferPlanSnapshot,
  DRAFTS_STORAGE_KEY,
  loadStoredDrafts,
  MAX_DRAFT_NAME_LENGTH,
  MAX_DRAFTS,
  type DraftActionResult,
  type PlannerDraft,
  type TransferPlanSnapshot,
} from "../src/lib/drafts";
import { usePlanStore } from "../src/state/usePlanStore";
import type { SquadPick, SquadState, UsedChip } from "../src/types/fpl";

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

describe("Save Draft persistence and usePlanStore integration", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("enforces the 2-draft cap and validates draft names and no-squad states", () => {
    const { result } = renderHook(() => usePlanStore());

    // Saving without a squad returns no_squad
    let noSquadRes: ReturnType<typeof result.current.saveDraft>;
    act(() => {
      noSquadRes = result.current.saveDraft("Before Squad");
    });
    expect(noSquadRes!).toEqual({
      ok: false,
      reason: "no_squad",
      message: "Load or build a squad before saving a draft.",
    });

    act(() => {
      result.current.setSquad(makeSquad(), "My XI", 5, 1001);
    });

    // Empty and over-length names are rejected
    let emptyRes: ReturnType<typeof result.current.saveDraft>;
    let longRes: ReturnType<typeof result.current.saveDraft>;
    act(() => {
      emptyRes = result.current.saveDraft("   ");
      longRes = result.current.saveDraft("x".repeat(MAX_DRAFT_NAME_LENGTH + 1));
    });
    expect(emptyRes!.ok).toBe(false);
    if (!emptyRes!.ok) expect(emptyRes!.reason).toBe("empty_name");
    expect(longRes!.ok).toBe(false);
    if (!longRes!.ok) expect(longRes!.reason).toBe("name_too_long");

    // Save 1st draft (trimmed)
    let res1: ReturnType<typeof result.current.saveDraft>;
    act(() => {
      res1 = result.current.saveDraft("  Wildcard GW18  ");
    });
    expect(res1!.ok).toBe(true);
    if (res1!.ok) {
      expect(res1!.draft.name).toBe("Wildcard GW18");
    }

    // Reject case-insensitive duplicate name
    let dupRes: ReturnType<typeof result.current.saveDraft>;
    act(() => {
      dupRes = result.current.saveDraft("wildcard gw18");
    });
    expect(dupRes!.ok).toBe(false);
    if (!dupRes!.ok) expect(dupRes!.reason).toBe("duplicate_name");

    // Save 2nd draft
    let res2: ReturnType<typeof result.current.saveDraft>;
    act(() => {
      res2 = result.current.saveDraft("Bench Boost GW38");
    });
    expect(res2!.ok).toBe(true);
    expect(result.current.drafts).toHaveLength(MAX_DRAFTS);

    // 3rd draft fails with limit_reached
    let res3: ReturnType<typeof result.current.saveDraft>;
    act(() => {
      res3 = result.current.saveDraft("Third Draft");
    });
    expect(res3!).toEqual({
      ok: false,
      reason: "limit_reached",
      message:
        "Maximum of 2 drafts saved. Update or delete an existing draft first.",
    });
  });

  it("supports same-tick chained store mutations before saving", () => {
    const { result } = renderHook(() => usePlanStore());

    let saveOne!: ReturnType<typeof result.current.saveDraft>;
    let saveTwo!: ReturnType<typeof result.current.saveDraft>;
    let saveThree!: ReturnType<typeof result.current.saveDraft>;

    act(() => {
      result.current.setSquad(makeSquad(0, 30, 1), "Chained XI", 6, 42);
      result.current.addTransfer({
        gameweek: 6,
        out_player_id: 4,
        in_player_id: 104,
      });
      result.current.addTransfer({
        gameweek: 38,
        out_player_id: 5,
        in_player_id: 105,
      });
      result.current.toggleChip(38, "bench_boost");
      saveOne = result.current.saveDraft("Chained A");
      result.current.addSwap(7, 11, 15);
      saveTwo = result.current.saveDraft("Chained B");
      saveThree = result.current.saveDraft("Chained C");
    });

    expect(saveOne.ok).toBe(true);
    expect(saveTwo.ok).toBe(true);
    expect(saveThree.ok).toBe(false);
    if (!saveThree.ok) expect(saveThree.reason).toBe("limit_reached");

    if (saveOne.ok && saveTwo.ok) {
      expect(saveOne.draft.snapshot.transfersByGw[6]).toHaveLength(1);
      expect(saveOne.draft.snapshot.transfersByGw[38]).toHaveLength(1);
      expect(saveOne.draft.snapshot.chipsByGw[38]).toBe("bench_boost");
      expect(saveOne.draft.snapshot.swapsByGw[7]).toBeUndefined();
      expect(saveTwo.draft.snapshot.swapsByGw[7]).toEqual([[11, 15]]);
    }
  });

  it("isolates full-season GW1-GW38 transfer state between 2 drafts across reloads", () => {
    const { result, unmount } = renderHook(() => usePlanStore());

    // Build Draft 1 state up to GW38
    const used1: UsedChip[] = [{ name: "wildcard", event: 4 }];
    act(() => {
      result.current.setSquad(makeSquad(0, 15, 2), "Team Alpha", 5, 111, used1);
      result.current.addTransfer({ gameweek: 5, out_player_id: 3, in_player_id: 103 });
      result.current.addTransfer({ gameweek: 38, out_player_id: 8, in_player_id: 108 });
      result.current.addSwap(6, 11, 14);
      result.current.addSwap(38, 10, 13);
      result.current.setCaptain(5, 9, 11);
      result.current.setCaptain(38, 8, 9);
      result.current.toggleChip(12, "free_hit");
      result.current.toggleChip(38, "triple_captain");
    });

    let d1!: ReturnType<typeof result.current.saveDraft>;
    act(() => {
      d1 = result.current.saveDraft("Alpha GW38");
    });
    expect(d1.ok).toBe(true);

    // Build completely different Draft 2 state up to GW38
    const used2: UsedChip[] = [{ name: "bench_boost", event: 2 }];
    act(() => {
      result.current.setSquad(makeSquad(20, 45, 1), "Team Beta", 10, 222, used2);
      result.current.addTransfer({ gameweek: 10, out_player_id: 23, in_player_id: 203 });
      result.current.addTransfer({ gameweek: 37, out_player_id: 25, in_player_id: 205 });
      result.current.addSwap(11, 29, 34);
      result.current.setCaptain(10, 28, 29);
      result.current.setCaptain(37, 27, 28);
      result.current.toggleChip(15, "wildcard");
      result.current.toggleChip(36, "free_hit");
    });

    let d2!: ReturnType<typeof result.current.saveDraft>;
    act(() => {
      d2 = result.current.saveDraft("Beta GW38");
    });
    expect(d2.ok).toBe(true);

    // Unmount and re-mount to simulate full page reload
    unmount();
    const { result: reloaded } = renderHook(() => usePlanStore());
    expect(reloaded.current.drafts).toHaveLength(2);

    const draftAlpha = reloaded.current.drafts.find((d) => d.name === "Alpha GW38")!;
    const draftBeta = reloaded.current.drafts.find((d) => d.name === "Beta GW38")!;

    // Load Alpha and verify full GW1-GW38 state restored while Beta remains intact
    act(() => {
      const loadRes = reloaded.current.loadDraft(draftAlpha.id);
      expect(loadRes.ok).toBe(true);
    });

    expect(reloaded.current.entryId).toBe(111);
    expect(reloaded.current.entryName).toBe("Team Alpha");
    expect(reloaded.current.state.baseGw).toBe(5);
    expect(reloaded.current.state.usedChips).toEqual(used1);
    expect(reloaded.current.state.transfersByGw[5]).toEqual([
      { gameweek: 5, out_player_id: 3, in_player_id: 103 },
    ]);
    expect(reloaded.current.state.transfersByGw[38]).toEqual([
      { gameweek: 38, out_player_id: 8, in_player_id: 108 },
    ]);
    expect(reloaded.current.state.swapsByGw[6]).toEqual([[11, 14]]);
    expect(reloaded.current.state.swapsByGw[38]).toEqual([[10, 13]]);
    expect(reloaded.current.state.captainByGw[38]).toEqual({
      captainId: 8,
      viceCaptainId: 9,
    });
    expect(reloaded.current.state.chipsByGw).toEqual({
      12: "free_hit",
      38: "triple_captain",
    });

    // Verify Beta draft snapshot in store was completely untouched
    const reloadedBeta = reloaded.current.drafts.find((d) => d.id === draftBeta.id)!;
    expect(reloadedBeta.snapshot.entryId).toBe(222);
    expect(reloadedBeta.snapshot.entryName).toBe("Team Beta");
    expect(reloadedBeta.snapshot.baseGw).toBe(10);
    expect(reloadedBeta.snapshot.transfersByGw[37]).toEqual([
      { gameweek: 37, out_player_id: 25, in_player_id: 205 },
    ]);
    expect(reloadedBeta.snapshot.chipsByGw).toEqual({
      15: "wildcard",
      36: "free_hit",
    });
  });

  it("does not auto-save edits made after loading a draft until explicitly overwritten", () => {
    const { result } = renderHook(() => usePlanStore());

    act(() => {
      result.current.setSquad(makeSquad(), "Static Plan", 4, 500);
      result.current.addTransfer({ gameweek: 4, out_player_id: 3, in_player_id: 99 });
    });

    let savedRes!: DraftActionResult;
    act(() => {
      savedRes = result.current.saveDraft("Original Plan");
    });
    const savedDraft = expectDraftOk(savedRes);

    act(() => {
      result.current.loadDraft(savedDraft.id);
    });
    expect(result.current.isActiveDraftDirty).toBe(false);

    // Edit active planner after loading
    act(() => {
      result.current.addTransfer({ gameweek: 38, out_player_id: 6, in_player_id: 106 });
      result.current.toggleChip(38, "bench_boost");
      result.current.setCaptain(38, 10, 11);
    });

    expect(result.current.isActiveDraftDirty).toBe(true);
    // Saved draft snapshot must remain untouched
    const storedDraft = result.current.drafts.find((d) => d.id === savedDraft.id)!;
    expect(storedDraft.snapshot.transfersByGw[38]).toBeUndefined();
    expect(storedDraft.snapshot.chipsByGw[38]).toBeUndefined();
    expect(storedDraft.snapshot.captainByGw[38]).toBeUndefined();

    // Explicit overwrite commits the new edits (and optionally updates the name)
    let overwrittenRes!: DraftActionResult;
    act(() => {
      overwrittenRes = result.current.overwriteDraft(savedDraft.id, "Updated Plan");
    });
    const overwrittenDraft = expectDraftOk(overwrittenRes);
    expect(overwrittenDraft.name).toBe("Updated Plan");
    expect(overwrittenDraft.snapshot.transfersByGw[38]).toHaveLength(1);
    expect(overwrittenDraft.snapshot.chipsByGw[38]).toBe("bench_boost");
    expect(result.current.isActiveDraftDirty).toBe(false);
  });

  it("normalizes equality checks for dirty detection (usedChipsSynced, undo transfer, optional pick prices)", () => {
    const { result } = renderHook(() => usePlanStore());

    // Simulate a squad loaded from storage where usedChipsSynced is false and prices omitted
    const rawSquad: SquadState = {
      bank: 10,
      free_transfers: 1,
      picks: makePicks().map(({ purchase_price: _p, selling_price: _s, ...rest }) => rest),
    };

    act(() => {
      result.current.setSquad(rawSquad, "Sync Check", 8, null);
    });

    let saved!: ReturnType<typeof result.current.saveDraft>;
    act(() => {
      saved = result.current.saveDraft("Clean Check");
    });
    expect(saved.ok).toBe(true);
    expect(result.current.isActiveDraftDirty).toBe(false);

    // Background chip sync with empty usedChips flips usedChipsSynced only -> still clean
    act(() => {
      result.current.syncUsedChips([]);
    });
    expect(result.current.isActiveDraftDirty).toBe(false);

    // Add transfer then undo it -> empty GW array normalized -> still clean
    act(() => {
      result.current.addTransfer({ gameweek: 8, out_player_id: 2, in_player_id: 50 });
    });
    expect(result.current.isActiveDraftDirty).toBe(true);

    act(() => {
      result.current.undoLastTransfer(8);
    });
    expect(result.current.isActiveDraftDirty).toBe(false);

    // Direct unit check on areSnapshotsEqual normalization
    const snapA: TransferPlanSnapshot = {
      entryId: 10,
      entryName: "Unit",
      baseGw: 1,
      squad: rawSquad,
      usedChips: [
        { name: "wildcard", event: 3 },
        { name: "free_hit", event: 12 },
      ],
      usedChipsSynced: false,
      transfersByGw: { 5: [] },
      chipsByGw: { 20: "bench_boost", 10: "triple_captain" },
      swapsByGw: { 7: [] },
      captainByGw: {},
    };
    const snapB: TransferPlanSnapshot = {
      ...cloneTransferPlanSnapshot(snapA),
      usedChipsSynced: true,
      usedChips: [
        { name: "free_hit", event: 12 },
        { name: "wildcard", event: 3 },
      ],
      transfersByGw: {},
      swapsByGw: {},
      chipsByGw: { 10: "triple_captain", 20: "bench_boost" },
    };
    expect(areSnapshotsEqual(snapA, snapB)).toBe(true);
  });

  it("rolls back in-memory drafts state on localStorage.setItem storage_error", () => {
    const { result } = renderHook(() => usePlanStore());

    act(() => {
      result.current.setSquad(makeSquad(), "Storage Test", 3, 77);
    });

    let initialSaveRes!: DraftActionResult;
    act(() => {
      initialSaveRes = result.current.saveDraft("Draft Keep");
    });
    const initialDraft = expectDraftOk(initialSaveRes);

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

    // saveDraft failure leaves drafts length at 1
    let failSave!: ReturnType<typeof result.current.saveDraft>;
    act(() => {
      failSave = result.current.saveDraft("Draft Blocked");
    });
    expect(failSave).toEqual({
      ok: false,
      reason: "storage_error",
      message: "Unable to save drafts to browser storage.",
    });
    expect(result.current.drafts).toHaveLength(1);

    // renameDraft failure preserves old name
    let failRename!: ReturnType<typeof result.current.renameDraft>;
    act(() => {
      failRename = result.current.renameDraft(initialDraft.id, "Renamed Blocked");
    });
    expect(failRename.ok).toBe(false);
    if (!failRename.ok) expect(failRename.reason).toBe("storage_error");
    expect(result.current.drafts[0].name).toBe("Draft Keep");

    // overwriteDraft failure preserves old snapshot
    act(() => {
      result.current.addTransfer({ gameweek: 3, out_player_id: 2, in_player_id: 99 });
    });
    let failOverwrite!: ReturnType<typeof result.current.overwriteDraft>;
    act(() => {
      failOverwrite = result.current.overwriteDraft(initialDraft.id);
    });
    expect(failOverwrite.ok).toBe(false);
    if (!failOverwrite.ok) expect(failOverwrite.reason).toBe("storage_error");
    expect(result.current.drafts[0].snapshot.transfersByGw[3]).toBeUndefined();

    // deleteDraft failure keeps draft in memory
    let failDelete!: ReturnType<typeof result.current.deleteDraft>;
    act(() => {
      failDelete = result.current.deleteDraft(initialDraft.id);
    });
    expect(failDelete.ok).toBe(false);
    if (!failDelete.ok) expect(failDelete.reason).toBe("storage_error");
    expect(result.current.drafts).toHaveLength(1);
    expect(result.current.activeDraftId).toBe(initialDraft.id);
  });

  it("handles rename, overwrite(id, name?), delete of active draft, and setSquad/clearSquad active reset", () => {
    const { result } = renderHook(() => usePlanStore());

    act(() => {
      result.current.setSquad(makeSquad(), "Club One", 2, 10);
      result.current.addTransfer({ gameweek: 2, out_player_id: 3, in_player_id: 53 });
    });

    let d1Res!: DraftActionResult;
    let d2Res!: DraftActionResult;
    act(() => {
      d1Res = result.current.saveDraft("Draft One");
      result.current.addTransfer({ gameweek: 20, out_player_id: 4, in_player_id: 54 });
      d2Res = result.current.saveDraft("Draft Two");
    });
    const d1Draft = expectDraftOk(d1Res);
    const d2Draft = expectDraftOk(d2Res);

    // Rename allows case-only self-rename and rejects duplicate of other draft
    let dupRename!: DraftActionResult;
    let selfRename!: DraftActionResult;
    act(() => {
      dupRename = result.current.renameDraft(d1Draft.id, "draft two");
      selfRename = result.current.renameDraft(d1Draft.id, "DRAFT ONE");
    });
    expect(dupRename.ok).toBe(false);
    if (!dupRename.ok) expect(dupRename.reason).toBe("duplicate_name");
    expect(expectDraftOk(selfRename).name).toBe("DRAFT ONE");

    // Overwrite without name keeps existing name
    let owNoName!: DraftActionResult;
    act(() => {
      owNoName = result.current.overwriteDraft(d1Draft.id);
    });
    expect(expectDraftOk(owNoName).name).toBe("DRAFT ONE");

    // Delete active draft preserves active planner state and Draft Two
    act(() => {
      result.current.loadDraft(d1Draft.id);
    });
    expect(result.current.activeDraftId).toBe(d1Draft.id);

    let delRes!: ReturnType<typeof result.current.deleteDraft>;
    act(() => {
      delRes = result.current.deleteDraft(d1Draft.id);
    });
    expect(delRes).toEqual({ ok: true });
    expect(result.current.activeDraftId).toBeNull();
    expect(result.current.activeDraft).toBeNull();
    expect(result.current.squad).not.toBeNull();
    expect(result.current.state.transfersByGw[2]).toHaveLength(1);
    expect(result.current.drafts).toHaveLength(1);
    expect(result.current.drafts[0].id).toBe(d2Draft.id);

    // Loading Draft Two then calling setSquad / clearSquad resets activeDraftId while keeping drafts
    act(() => {
      result.current.loadDraft(d2Draft.id);
    });
    expect(result.current.activeDraftId).toBe(d2Draft.id);

    act(() => {
      result.current.setSquad(makeSquad(5), "Brand New Squad", 12, null);
    });
    expect(result.current.activeDraftId).toBeNull();
    expect(result.current.drafts).toHaveLength(1);

    act(() => {
      result.current.loadDraft(d2Draft.id);
      result.current.clearSquad();
    });
    expect(result.current.squad).toBeNull();
    expect(result.current.activeDraftId).toBeNull();
    expect(result.current.drafts).toHaveLength(1);
  });

  it("keeps customFdr, fdrMode, and watchlistIds strictly global across draft operations", () => {
    const { result } = renderHook(() => usePlanStore());

    act(() => {
      result.current.setSquad(makeSquad(), "Global Test", 1, 88);
      result.current.toggleWatchlist(9);
      result.current.setCustomFdrRating("attack", 1, 5);
      result.current.setFdrMode("attack");
    });

    let d1Res!: DraftActionResult;
    act(() => {
      d1Res = result.current.saveDraft("Global A");
    });
    const d1Draft = expectDraftOk(d1Res);

    // Verify drafts storage does not serialize global fields
    const rawStored = window.localStorage.getItem(DRAFTS_STORAGE_KEY)!;
    expect(rawStored).not.toContain("watchlistIds");
    expect(rawStored).not.toContain("customFdr");
    expect(rawStored).not.toContain("fdrMode");

    // Change global settings after saving Draft 1
    act(() => {
      result.current.toggleWatchlist(14);
      result.current.setCustomFdrRating("defence", 3, 4);
      result.current.setFdrMode("defence");
      result.current.loadDraft(d1Draft.id);
    });

    expect(result.current.state.watchlistIds).toEqual([9, 14]);
    expect(result.current.state.customFdr.attack[1]).toBe(5);
    expect(result.current.state.customFdr.defence[3]).toBe(4);
    expect(result.current.fdrMode).toBe("defence");
  });

  it("recovers safely from corrupted, tampered, or invalid localStorage payloads", () => {
    // 1. Corrupt non-JSON
    window.localStorage.setItem(DRAFTS_STORAGE_KEY, "{not-valid-json");
    expect(loadStoredDrafts()).toEqual({
      version: 1,
      activeDraftId: null,
      drafts: [],
    });

    // 2. Non-object JSON
    window.localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(["bad"]));
    expect(loadStoredDrafts()).toEqual({
      version: 1,
      activeDraftId: null,
      drafts: [],
    });

    // 3. Mixed valid/malformed/duplicate/over-limit drafts + orphaned activeDraftId
    const validSnap = {
      entryId: 1,
      entryName: "Valid FC",
      baseGw: 5,
      squad: makeSquad(),
      usedChips: [
        { name: "wildcard", event: 3 },
        { name: "invalid_chip", event: 4 },
        { name: "free_hit", event: 99 },
      ],
      usedChipsSynced: true,
      transfersByGw: {
        5: [{ gameweek: 5, out_player_id: 1, in_player_id: 50 }],
        0: [{ gameweek: 0, out_player_id: 1, in_player_id: 2 }],
        39: [{ gameweek: 39, out_player_id: 1, in_player_id: 2 }],
      },
      chipsByGw: {
        10: "triple_captain",
        99: "bench_boost",
        11: "bogus",
      },
      swapsByGw: {
        6: [
          [1, 2],
          [5, 5],
        ],
      },
      captainByGw: {
        7: { captainId: 8, viceCaptainId: 9 },
        8: { captainId: 8, viceCaptainId: 8 },
      },
    };

    window.localStorage.setItem(
      DRAFTS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        activeDraftId: "missing-id",
        drafts: [
          {
            id: "bad-squad",
            name: "Broken",
            createdAt: "not-a-date",
            updatedAt: "not-a-date",
            snapshot: { ...validSnap, squad: { bank: 0, free_transfers: 1, picks: [] } },
          },
          {
            id: "d1",
            name: "  Valid One  ",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            snapshot: validSnap,
          },
          {
            id: "d1",
            name: "Duplicate ID",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            snapshot: validSnap,
          },
          {
            id: "d2",
            name: "Valid Two",
            createdAt: "2026-01-02T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z",
            snapshot: validSnap,
          },
          {
            id: "d3",
            name: "Third Exceeding Cap",
            createdAt: "2026-01-03T00:00:00.000Z",
            updatedAt: "2026-01-03T00:00:00.000Z",
            snapshot: validSnap,
          },
        ],
      })
    );

    const recovered = loadStoredDrafts();
    expect(recovered.activeDraftId).toBeNull();
    expect(recovered.drafts).toHaveLength(2);
    expect(recovered.drafts.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(recovered.drafts[0].name).toBe("Valid One");
    expect(recovered.drafts[0].snapshot.usedChips).toEqual([
      { name: "wildcard", event: 3 },
    ]);
    expect(recovered.drafts[0].snapshot.transfersByGw).toEqual({
      5: [{ gameweek: 5, out_player_id: 1, in_player_id: 50 }],
    });
    expect(recovered.drafts[0].snapshot.chipsByGw).toEqual({
      10: "triple_captain",
    });
    expect(recovered.drafts[0].snapshot.swapsByGw).toEqual({ 6: [[1, 2]] });
    expect(recovered.drafts[0].snapshot.captainByGw).toEqual({
      7: { captainId: 8, viceCaptainId: 9 },
    });
  });

  it("exits active draft on remount (page refresh), clears draft edits, keeps saved drafts and globals", () => {
    const { result, unmount } = renderHook(() => usePlanStore());

    act(() => {
      result.current.setSquad(makeSquad(0, 20, 4), "Live XI", 17, 1368333);
      result.current.toggleWatchlist(9);
      result.current.setCustomFdrRating("attack", 1, 5);
      result.current.setFdrMode("attack");
      result.current.addTransfer({ gameweek: 18, out_player_id: 3, in_player_id: 99 });
      result.current.addSwap(18, 11, 15);
      result.current.setCaptain(18, 9, 10);
      result.current.toggleChip(18, "wildcard");
    });

    let savedRes!: DraftActionResult;
    act(() => {
      savedRes = result.current.saveDraft("Refresh Exit Plan");
    });
    const savedDraft = expectDraftOk(savedRes);
    expect(result.current.activeDraftId).toBe(savedDraft.id);
    expect(result.current.exitedDraftOnLoad).toBe(false);

    // Unmount and remount to simulate page refresh
    unmount();
    const { result: reloaded } = renderHook(() => usePlanStore());

    expect(reloaded.current.activeDraftId).toBeNull();
    expect(reloaded.current.activeDraft).toBeNull();
    expect(reloaded.current.exitedDraftOnLoad).toBe(true);
    expect(reloaded.current.state.transfersByGw).toEqual({});
    expect(reloaded.current.state.chipsByGw).toEqual({});
    expect(reloaded.current.state.swapsByGw).toEqual({});
    expect(reloaded.current.state.captainByGw).toEqual({});

    // Global settings stay preserved
    expect(reloaded.current.state.watchlistIds).toEqual([9]);
    expect(reloaded.current.state.customFdr.attack[1]).toBe(5);
    expect(reloaded.current.fdrMode).toBe("attack");

    // Saved draft remains intact and loadable
    expect(reloaded.current.drafts).toHaveLength(1);
    const storedAfterRefresh = JSON.parse(
      window.localStorage.getItem(DRAFTS_STORAGE_KEY)!
    );
    expect(storedAfterRefresh.activeDraftId).toBeNull();

    act(() => {
      const loadRes = reloaded.current.loadDraft(savedDraft.id);
      expect(loadRes.ok).toBe(true);
    });
    expect(reloaded.current.activeDraftId).toBe(savedDraft.id);
    expect(reloaded.current.state.transfersByGw[18]).toHaveLength(1);
    expect(reloaded.current.state.chipsByGw[18]).toBe("wildcard");
  });
});
