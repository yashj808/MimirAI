import { useEffect, useRef, useState } from "react";
import {
  areSnapshotsEqual,
  cloneTransferPlanSnapshot,
  createDraftId,
  DRAFTS_SCHEMA_VERSION,
  extractTransferPlanSnapshot,
  loadInitialDraftsSession,
  MAX_DRAFTS,
  persistStoredDrafts,
  sanitizeDraftName,
  type DraftActionResult,
  type DraftDeleteResult,
  type PlannerDraft,
  type StoredDraftsEnvelope,
} from "../lib/drafts";
import { EMPTY_CUSTOM_FDR } from "../lib/fdr";
import type {
  ChipType,
  CustomFdrMap,
  FdrMode,
  PlayerOut,
  SquadPick,
  SquadState,
  TransferMove,
  UsedChip,
} from "../types/fpl";

const STORAGE_KEY = "fpl_planner_v2_state";

export function getChipHalf(gw: number): 1 | 2 {
  return gw <= 19 ? 1 : 2;
}

export interface StoredPlannerState {
  entryId: number | null;
  entryName: string;
  baseGw: number;
  squad: SquadState | null;
  usedChips: UsedChip[];
  usedChipsSynced?: boolean;
  transfersByGw: Record<number, TransferMove[]>;
  chipsByGw: Record<number, ChipType>;
  swapsByGw: Record<number, [number, number][]>;
  captainByGw: Record<number, { captainId: number; viceCaptainId: number }>;
  watchlistIds: number[];
  customFdr: CustomFdrMap;
  fdrMode: FdrMode;
}

const DEFAULT_STATE: StoredPlannerState = {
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
  customFdr: EMPTY_CUSTOM_FDR,
  fdrMode: "overall",
};

const VALID_CHIPS = new Set<ChipType>([
  "wildcard",
  "free_hit",
  "triple_captain",
  "bench_boost",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidFdrMode(value: unknown): value is FdrMode {
  return value === "overall" || value === "attack" || value === "defence";
}

function isValidGameweek(gw: unknown): gw is number {
  return typeof gw === "number" && Number.isInteger(gw) && gw >= 1 && gw <= 38;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isValidChipType(value: unknown): value is ChipType {
  return typeof value === "string" && VALID_CHIPS.has(value as ChipType);
}

function sanitizeStoredSquad(rawSquad: unknown): SquadState | null {
  if (!isPlainObject(rawSquad)) return null;
  if (typeof rawSquad.bank !== "number" || !Number.isFinite(rawSquad.bank)) {
    return null;
  }
  if (
    typeof rawSquad.free_transfers !== "number" ||
    !Number.isFinite(rawSquad.free_transfers) ||
    rawSquad.free_transfers < 0
  ) {
    return null;
  }
  if (!Array.isArray(rawSquad.picks) || rawSquad.picks.length === 0) {
    return null;
  }

  const picks: SquadPick[] = [];
  for (const rawPick of rawSquad.picks) {
    if (!isPlainObject(rawPick)) return null;
    if (!isPositiveInt(rawPick.player_id)) return null;
    if (
      typeof rawPick.position_in_squad !== "number" ||
      !Number.isInteger(rawPick.position_in_squad) ||
      rawPick.position_in_squad < 1 ||
      rawPick.position_in_squad > 15
    ) {
      return null;
    }
    if (
      typeof rawPick.is_captain !== "boolean" ||
      typeof rawPick.is_vice_captain !== "boolean"
    ) {
      return null;
    }

    const purchasePrice =
      typeof rawPick.purchase_price === "number" &&
      Number.isFinite(rawPick.purchase_price)
        ? rawPick.purchase_price
        : null;
    const sellingPrice =
      typeof rawPick.selling_price === "number" &&
      Number.isFinite(rawPick.selling_price)
        ? rawPick.selling_price
        : null;

    picks.push({
      player_id: rawPick.player_id,
      position_in_squad: rawPick.position_in_squad,
      is_captain: rawPick.is_captain,
      is_vice_captain: rawPick.is_vice_captain,
      purchase_price: purchasePrice,
      selling_price: sellingPrice,
    });
  }

  return {
    bank: rawSquad.bank,
    free_transfers: Math.min(5, Math.trunc(rawSquad.free_transfers)),
    picks,
  };
}

function sanitizeFdrRatings(raw: unknown): Record<number, number> {
  if (!isPlainObject(raw)) return {};
  const result: Record<number, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    const teamId = Number(k);
    if (
      isPositiveInt(teamId) &&
      typeof v === "number" &&
      Number.isInteger(v) &&
      v >= 1 &&
      v <= 5
    ) {
      result[teamId] = v;
    }
  }
  return result;
}

export function loadStoredState(): StoredPlannerState {
  if (typeof window === "undefined") return DEFAULT_STATE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return DEFAULT_STATE;

    const entryId = isPositiveInt(parsed.entryId) ? parsed.entryId : null;
    const entryName =
      typeof parsed.entryName === "string" && parsed.entryName.trim().length > 0
        ? parsed.entryName.trim()
        : DEFAULT_STATE.entryName;
    const baseGw = isValidGameweek(parsed.baseGw)
      ? parsed.baseGw
      : DEFAULT_STATE.baseGw;
    const squad = sanitizeStoredSquad(parsed.squad);

    const usedChips: UsedChip[] = [];
    if (Array.isArray(parsed.usedChips)) {
      for (const item of parsed.usedChips) {
        if (
          isPlainObject(item) &&
          isValidChipType(item.name) &&
          isValidGameweek(item.event)
        ) {
          usedChips.push({ name: item.name, event: item.event });
        }
      }
    }

    const transfersByGw: Record<number, TransferMove[]> = {};
    if (isPlainObject(parsed.transfersByGw)) {
      for (const [k, v] of Object.entries(parsed.transfersByGw)) {
        const gw = Number(k);
        if (!isValidGameweek(gw) || !Array.isArray(v)) continue;
        const validMoves: TransferMove[] = [];
        for (const m of v) {
          if (
            isPlainObject(m) &&
            isValidGameweek(m.gameweek) &&
            isPositiveInt(m.out_player_id) &&
            isPositiveInt(m.in_player_id)
          ) {
            validMoves.push({
              gameweek: m.gameweek,
              out_player_id: m.out_player_id,
              in_player_id: m.in_player_id,
            });
          }
        }
        if (validMoves.length > 0) {
          transfersByGw[gw] = validMoves;
        }
      }
    }

    const chipsByGw: Record<number, ChipType> = {};
    if (isPlainObject(parsed.chipsByGw)) {
      for (const [k, v] of Object.entries(parsed.chipsByGw)) {
        const gw = Number(k);
        if (isValidGameweek(gw) && isValidChipType(v)) {
          chipsByGw[gw] = v;
        }
      }
    }

    const swapsByGw: Record<number, [number, number][]> = {};
    if (isPlainObject(parsed.swapsByGw)) {
      for (const [k, v] of Object.entries(parsed.swapsByGw)) {
        const gw = Number(k);
        if (!isValidGameweek(gw) || !Array.isArray(v)) continue;
        const validSwaps: [number, number][] = [];
        for (const swap of v) {
          if (
            Array.isArray(swap) &&
            swap.length === 2 &&
            isPositiveInt(swap[0]) &&
            isPositiveInt(swap[1]) &&
            swap[0] !== swap[1]
          ) {
            validSwaps.push([swap[0], swap[1]]);
          }
        }
        if (validSwaps.length > 0) {
          swapsByGw[gw] = validSwaps;
        }
      }
    }

    const captainByGw: Record<
      number,
      { captainId: number; viceCaptainId: number }
    > = {};
    if (isPlainObject(parsed.captainByGw)) {
      for (const [k, v] of Object.entries(parsed.captainByGw)) {
        const gw = Number(k);
        if (
          isValidGameweek(gw) &&
          isPlainObject(v) &&
          isPositiveInt(v.captainId) &&
          isPositiveInt(v.viceCaptainId) &&
          v.captainId !== v.viceCaptainId
        ) {
          captainByGw[gw] = {
            captainId: v.captainId,
            viceCaptainId: v.viceCaptainId,
          };
        }
      }
    }

    const watchlistSet = new Set<number>();
    if (Array.isArray(parsed.watchlistIds)) {
      for (const id of parsed.watchlistIds) {
        if (isPositiveInt(id)) {
          watchlistSet.add(id);
        }
      }
    }

    const rawCustomFdr = isPlainObject(parsed.customFdr) ? parsed.customFdr : {};

    return {
      entryId,
      entryName,
      baseGw,
      squad,
      usedChips,
      usedChipsSynced: Boolean(parsed.usedChipsSynced),
      transfersByGw,
      chipsByGw,
      swapsByGw,
      captainByGw,
      watchlistIds: Array.from(watchlistSet),
      fdrMode: isValidFdrMode(parsed.fdrMode) ? parsed.fdrMode : "overall",
      customFdr: {
        overall: sanitizeFdrRatings(rawCustomFdr.overall),
        attack: sanitizeFdrRatings(rawCustomFdr.attack),
        defence: sanitizeFdrRatings(rawCustomFdr.defence),
      },
    };
  } catch {
    return DEFAULT_STATE;
  }
}

export function calculateSellingPrice(purchasePrice: number, currentPrice: number): number {
  if (currentPrice <= purchasePrice) return currentPrice;
  return purchasePrice + Math.floor((currentPrice - purchasePrice) / 2);
}

export function getPickSellingPrice(pick: SquadPick, player: PlayerOut): number {
  if (pick.selling_price != null) return pick.selling_price;
  if (pick.purchase_price != null) {
    return calculateSellingPrice(pick.purchase_price, player.price);
  }
  return player.price;
}

/**
 * Collapse same-GW transfer chains and cancel out round-trips so undoing a transfer
 * by bringing the same player back (e.g. A -> B then B -> A) counts as 0 transfers,
 * and chaining A -> B -> C counts as 1 net transfer (A -> C).
 */
export function normalizeGwTransfers(moves: TransferMove[]): TransferMove[] {
  const result: TransferMove[] = [];

  for (const raw of moves) {
    if (raw.out_player_id === raw.in_player_id) continue;

    const prevInIdx = result.findIndex((m) => m.in_player_id === raw.out_player_id);
    const prevOutIdx = result.findIndex((m) => m.out_player_id === raw.in_player_id);

    if (prevInIdx !== -1 && prevOutIdx !== -1) {
      if (prevInIdx === prevOutIdx) {
        // Direct round-trip (A -> B followed by B -> A): cancel completely
        result.splice(prevInIdx, 1);
      } else {
        // Both slots existed in this GW: (origOut -> X) and (Y -> origIn) + (X -> Y) => (origOut -> origIn)
        const origOut = result[prevInIdx].out_player_id;
        const origIn = result[prevOutIdx].in_player_id;
        const hi = Math.max(prevInIdx, prevOutIdx);
        const lo = Math.min(prevInIdx, prevOutIdx);
        result.splice(hi, 1);
        if (origOut === origIn) {
          result.splice(lo, 1);
        } else {
          result[lo] = {
            gameweek: raw.gameweek,
            out_player_id: origOut,
            in_player_id: origIn,
          };
        }
      }
      continue;
    }

    if (prevInIdx !== -1) {
      const origOut = result[prevInIdx].out_player_id;
      if (origOut === raw.in_player_id) {
        result.splice(prevInIdx, 1);
      } else {
        result[prevInIdx] = {
          gameweek: raw.gameweek,
          out_player_id: origOut,
          in_player_id: raw.in_player_id,
        };
      }
      continue;
    }

    if (prevOutIdx !== -1) {
      const origIn = result[prevOutIdx].in_player_id;
      if (raw.out_player_id === origIn) {
        result.splice(prevOutIdx, 1);
      } else {
        result[prevOutIdx] = {
          gameweek: raw.gameweek,
          out_player_id: raw.out_player_id,
          in_player_id: origIn,
        };
      }
      continue;
    }

    result.push({
      gameweek: raw.gameweek,
      out_player_id: raw.out_player_id,
      in_player_id: raw.in_player_id,
    });
  }

  return result;
}

export function canSwapPlayers(
  picks: SquadPick[],
  playerAId: number,
  playerBId: number,
  playersById: Map<number, PlayerOut>
): boolean {
  if (playerAId === playerBId) return false;
  const pA = picks.find((p) => p.player_id === playerAId);
  const pB = picks.find((p) => p.player_id === playerBId);
  const infoA = playersById.get(playerAId);
  const infoB = playersById.get(playerBId);
  if (!pA || !pB || !infoA || !infoB) return false;

  // GKP can only swap with GKP
  if ((infoA.position === "GKP") !== (infoB.position === "GKP")) return false;

  // Simulate swap and verify starting XI formation (1 GKP, >=3 DEF, >=2 MID, >=1 FWD)
  const swapped = picks.map((p) => {
    if (p.player_id === playerAId) return { ...p, position_in_squad: pB.position_in_squad };
    if (p.player_id === playerBId) return { ...p, position_in_squad: pA.position_in_squad };
    return p;
  });

  const xi = swapped.filter((p) => p.position_in_squad <= 11);
  const counts = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
  for (const pick of xi) {
    const pos = playersById.get(pick.player_id)?.position;
    if (pos) counts[pos] += 1;
  }
  return counts.GKP === 1 && counts.DEF >= 3 && counts.MID >= 2 && counts.FWD >= 1;
}

export interface ComputedGwState {
  gameweek: number;
  picks: SquadPick[];
  bank: number;
  freeTransfersAvailable: number;
  transfersThisGw: TransferMove[];
  hitCost: number;
  activeChip: ChipType | null;
}

function ensureValidCaptaincy(picks: SquadPick[]): void {
  const starters = [...picks]
    .filter((p) => p.position_in_squad <= 11)
    .sort((a, b) => a.position_in_squad - b.position_in_squad);

  for (const p of picks) {
    if (p.position_in_squad > 11) {
      p.is_captain = false;
      p.is_vice_captain = false;
    }
    if (p.is_captain && p.is_vice_captain) {
      p.is_vice_captain = false;
    }
  }

  const captains = starters.filter((p) => p.is_captain);
  let captain: SquadPick | undefined = captains[0];
  if (!captain) {
    captain = starters.find((p) => !p.is_vice_captain) ?? starters[0];
    if (captain) captain.is_captain = true;
  }
  for (const p of starters) {
    p.is_captain = captain ? p.player_id === captain.player_id : false;
  }

  const vices = starters.filter((p) => p.is_vice_captain && p.player_id !== captain?.player_id);
  let vice: SquadPick | undefined = vices[0];
  if (!vice) {
    vice = starters.find((p) => p.player_id !== captain?.player_id);
    if (vice) vice.is_vice_captain = true;
  }
  for (const p of starters) {
    p.is_vice_captain = vice ? p.player_id === vice.player_id : false;
  }
}

export function computeSquadAtGw(
  state: StoredPlannerState,
  targetGw: number,
  playersById?: Map<number, PlayerOut>
): ComputedGwState | null {
  if (!state.squad) return null;

  const startGw = Math.min(state.baseGw, targetGw);
  let picks = state.squad.picks.map((p) => ({ ...p }));
  let bank = state.squad.bank;
  let ft = state.squad.free_transfers;

  let result: ComputedGwState = {
    gameweek: targetGw,
    picks,
    bank,
    freeTransfersAvailable: ft,
    transfersThisGw: [],
    hitCost: 0,
    activeChip: null,
  };

  for (let gw = startGw; gw <= targetGw; gw++) {
    const chip = state.chipsByGw[gw] ?? null;
    const preFreeHit =
      chip === "free_hit" ? { picks: picks.map((p) => ({ ...p })), bank, ft } : null;

    const replacements = new Map<number, number>();
    const moves = normalizeGwTransfers(state.transfersByGw[gw] ?? []);
    for (const move of moves) {
      const idx = picks.findIndex((p) => p.player_id === move.out_player_id);
      if (idx === -1) continue;

      const outPick = picks[idx];
      if (playersById) {
        const outPlayer = playersById.get(move.out_player_id);
        const inPlayer = playersById.get(move.in_player_id);
        if (!outPlayer || !inPlayer) continue;

        const sellVal = getPickSellingPrice(outPick, outPlayer);

        bank = bank + sellVal - inPlayer.price;
        picks[idx] = {
          ...outPick,
          player_id: inPlayer.id,
          purchase_price: inPlayer.price,
          selling_price: inPlayer.price,
        };
      } else {
        picks[idx] = {
          ...outPick,
          player_id: move.in_player_id,
        };
      }
      replacements.set(move.out_player_id, move.in_player_id);
    }

    const resolvePlayerId = (id: number): number => {
      let cur = id;
      const visited = new Set<number>();
      while (replacements.has(cur) && !visited.has(cur)) {
        visited.add(cur);
        cur = replacements.get(cur)!;
      }
      return cur;
    };

    // Apply per-GW lineup swaps (resolving any same-GW outgoing transfers)
    const swaps = state.swapsByGw[gw] ?? [];
    for (const [rawAId, rawBId] of swaps) {
      const aId = resolvePlayerId(rawAId);
      const bId = resolvePlayerId(rawBId);
      if (aId === bId) continue;
      if (playersById && !canSwapPlayers(picks, aId, bId, playersById)) continue;
      const a = picks.find((p) => p.player_id === aId);
      const b = picks.find((p) => p.player_id === bId);
      if (!a || !b) continue;
      const tmpSlot = a.position_in_squad;
      a.position_in_squad = b.position_in_squad;
      b.position_in_squad = tmpSlot;

      // Transfer captain/vice-captain armbands if a holder moved to the bench
      if (a.is_captain && a.position_in_squad > 11) {
        a.is_captain = false;
        if (b.is_vice_captain) b.is_vice_captain = false;
        b.is_captain = true;
      } else if (b.is_captain && b.position_in_squad > 11) {
        b.is_captain = false;
        if (a.is_vice_captain) a.is_vice_captain = false;
        a.is_captain = true;
      }

      if (a.is_vice_captain && a.position_in_squad > 11) {
        a.is_vice_captain = false;
        if (!b.is_captain) b.is_vice_captain = true;
      } else if (b.is_vice_captain && b.position_in_squad > 11) {
        b.is_vice_captain = false;
        if (!a.is_captain) a.is_vice_captain = true;
      }
    }

    // Apply per-GW captain override (enforcing starters and C !== VC)
    const capOverride = state.captainByGw[gw];
    if (capOverride) {
      const resolvedCapId = resolvePlayerId(capOverride.captainId);
      const resolvedViceId = resolvePlayerId(capOverride.viceCaptainId);
      const capPick = picks.find(
        (p) => p.player_id === resolvedCapId && p.position_in_squad <= 11
      );
      const vicePick = picks.find(
        (p) =>
          p.player_id === resolvedViceId &&
          p.position_in_squad <= 11 &&
          p.player_id !== resolvedCapId
      );
      if (capPick) {
        for (const p of picks) {
          p.is_captain = p.player_id === capPick.player_id;
          if (p.is_captain && p.is_vice_captain) p.is_vice_captain = false;
        }
      }
      if (vicePick) {
        for (const p of picks) {
          p.is_vice_captain = p.player_id === vicePick.player_id && !p.is_captain;
        }
      }
    }

    ensureValidCaptaincy(picks);

    const nMoves = moves.length;
    const hitCost =
      chip === "wildcard" || chip === "free_hit" ? 0 : Math.max(0, nMoves - ft) * 4;

    if (gw === targetGw) {
      result = {
        gameweek: gw,
        picks: picks.map((p) => ({ ...p })),
        bank,
        freeTransfersAvailable: ft,
        transfersThisGw: moves,
        hitCost,
        activeChip: chip,
      };
      break;
    }

    if (preFreeHit) {
      picks = preFreeHit.picks;
      bank = preFreeHit.bank;
      ft = Math.min(5, Math.max(1, preFreeHit.ft));
    } else if (chip === "wildcard") {
      ft = Math.min(5, Math.max(1, ft));
    } else {
      ft = Math.min(5, Math.max(0, ft - nMoves) + 1);
    }
  }

  return result;
}

interface InitialPlanSession {
  state: StoredPlannerState;
  draftsEnvelope: StoredDraftsEnvelope;
  hadPersistedActiveId: boolean;
  exitedDraftOnLoad: boolean;
}

function loadInitialSession(): InitialPlanSession {
  const { envelope, hadPersistedActiveId, exitedActiveDraft } =
    loadInitialDraftsSession();
  const storedState = loadStoredState();
  const initialState: StoredPlannerState = exitedActiveDraft
    ? {
        ...storedState,
        transfersByGw: {},
        chipsByGw: {},
        swapsByGw: {},
        captainByGw: {},
      }
    : storedState;
  return {
    state: initialState,
    draftsEnvelope: envelope,
    hadPersistedActiveId,
    exitedDraftOnLoad: exitedActiveDraft,
  };
}

export function usePlanStore() {
  const [initialSession] = useState<InitialPlanSession>(loadInitialSession);
  const [state, setState] = useState<StoredPlannerState>(initialSession.state);
  const [draftsEnvelope, setDraftsEnvelope] = useState<StoredDraftsEnvelope>(
    initialSession.draftsEnvelope
  );
  const exitedDraftOnLoad = initialSession.exitedDraftOnLoad;
  const stateRef = useRef<StoredPlannerState>(state);
  const draftsEnvelopeRef = useRef<StoredDraftsEnvelope>(draftsEnvelope);

  useEffect(() => {
    if (!initialSession.hadPersistedActiveId) return;
    persistStoredDrafts(draftsEnvelopeRef.current);
  }, [initialSession.hadPersistedActiveId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

  const commitState = (nextState: StoredPlannerState) => {
    stateRef.current = nextState;
    setState(nextState);
  };

  const clearActiveDraftId = () => {
    if (draftsEnvelopeRef.current.activeDraftId === null) return;
    const nextEnvelope: StoredDraftsEnvelope = {
      ...draftsEnvelopeRef.current,
      activeDraftId: null,
    };
    draftsEnvelopeRef.current = nextEnvelope;
    setDraftsEnvelope(nextEnvelope);
    persistStoredDrafts(nextEnvelope);
  };

  const setSquad = (
    squad: SquadState,
    entryName = "Manual Squad",
    baseGw = 1,
    entryId: number | null = null,
    usedChips: UsedChip[] = []
  ) => {
    const prev = stateRef.current;
    commitState({
      ...prev,
      squad,
      entryId,
      entryName,
      baseGw,
      usedChips,
      usedChipsSynced: entryId !== null,
      transfersByGw: {},
      chipsByGw: {},
      swapsByGw: {},
      captainByGw: {},
    });
    clearActiveDraftId();
  };

  const syncUsedChips = (usedChips: UsedChip[]) => {
    const prev = stateRef.current;
    // Remove any planned chips that conflict with newly synced official used chips in the same half
    const nextPlanned = { ...prev.chipsByGw };
    for (const [k, plannedChip] of Object.entries(nextPlanned)) {
      const gw = Number(k);
      const conflict = usedChips.some(
        (u) => u.name === plannedChip && getChipHalf(u.event) === getChipHalf(gw)
      );
      if (conflict) delete nextPlanned[gw];
    }
    commitState({
      ...prev,
      usedChips,
      usedChipsSynced: true,
      chipsByGw: nextPlanned,
    });
  };

  const syncLiveSquad = (
    squad: SquadState,
    entryName: string,
    nextBaseGw: number,
    entryId: number,
    usedChips: UsedChip[] = []
  ) => {
    const prev = stateRef.current;
    const clampedBase = Math.min(38, Math.max(1, Math.trunc(nextBaseGw)));

    const nextTransfers: Record<number, TransferMove[]> = {};
    for (const [k, moves] of Object.entries(prev.transfersByGw)) {
      const gw = Number(k);
      if (gw >= clampedBase) nextTransfers[gw] = moves;
    }

    const nextSwaps: Record<number, [number, number][]> = {};
    for (const [k, swaps] of Object.entries(prev.swapsByGw)) {
      const gw = Number(k);
      if (gw >= clampedBase) nextSwaps[gw] = swaps;
    }

    const nextCaptains: Record<number, { captainId: number; viceCaptainId: number }> = {};
    for (const [k, cap] of Object.entries(prev.captainByGw)) {
      const gw = Number(k);
      if (gw >= clampedBase) nextCaptains[gw] = cap;
    }

    const nextChips: Record<number, ChipType> = {};
    for (const [k, chip] of Object.entries(prev.chipsByGw)) {
      const gw = Number(k);
      if (gw < clampedBase) continue;
      const conflict = usedChips.some(
        (u) => u.name === chip && getChipHalf(u.event) === getChipHalf(gw)
      );
      if (!conflict) nextChips[gw] = chip;
    }

    commitState({
      ...prev,
      entryId,
      entryName,
      baseGw: clampedBase,
      squad,
      usedChips,
      usedChipsSynced: true,
      transfersByGw: nextTransfers,
      swapsByGw: nextSwaps,
      captainByGw: nextCaptains,
      chipsByGw: nextChips,
    });
  };

  const clearSquad = () => {
    const prev = stateRef.current;
    commitState({
      ...DEFAULT_STATE,
      entryId: null,
      watchlistIds: prev.watchlistIds,
      customFdr: prev.customFdr,
      fdrMode: prev.fdrMode,
    });
    clearActiveDraftId();
  };

  const addTransfer = (move: TransferMove) => {
    const prev = stateRef.current;
    const existing = prev.transfersByGw[move.gameweek] ?? [];
    const normalized = normalizeGwTransfers([...existing, move]);
    const nextTransfers = { ...prev.transfersByGw };
    if (normalized.length > 0) {
      nextTransfers[move.gameweek] = normalized;
    } else {
      delete nextTransfers[move.gameweek];
    }

    const gwSwaps = prev.swapsByGw[move.gameweek];
    const nextSwaps =
      gwSwaps && gwSwaps.length > 0
        ? {
            ...prev.swapsByGw,
            [move.gameweek]: gwSwaps.map(
              ([a, b]) =>
                [
                  a === move.out_player_id ? move.in_player_id : a,
                  b === move.out_player_id ? move.in_player_id : b,
                ] as [number, number]
            ),
          }
        : prev.swapsByGw;

    const gwCap = prev.captainByGw[move.gameweek];
    const nextCaptains =
      gwCap &&
      (gwCap.captainId === move.out_player_id ||
        gwCap.viceCaptainId === move.out_player_id)
        ? {
            ...prev.captainByGw,
            [move.gameweek]: {
              captainId:
                gwCap.captainId === move.out_player_id
                  ? move.in_player_id
                  : gwCap.captainId,
              viceCaptainId:
                gwCap.viceCaptainId === move.out_player_id
                  ? move.in_player_id
                  : gwCap.viceCaptainId,
            },
          }
        : prev.captainByGw;

    commitState({
      ...prev,
      transfersByGw: nextTransfers,
      swapsByGw: nextSwaps,
      captainByGw: nextCaptains,
    });
  };

  const undoLastTransfer = (gw: number) => {
    const prev = stateRef.current;
    const existing = prev.transfersByGw[gw] ?? [];
    if (!existing.length) return;
    commitState({
      ...prev,
      transfersByGw: {
        ...prev.transfersByGw,
        [gw]: existing.slice(0, -1),
      },
    });
  };

  const resetGameweek = (gw: number) => {
    const prev = stateRef.current;
    const nextTransfers = { ...prev.transfersByGw };
    const nextSwaps = { ...prev.swapsByGw };
    const nextCaptains = { ...prev.captainByGw };
    const nextChips = { ...prev.chipsByGw };
    delete nextTransfers[gw];
    delete nextSwaps[gw];
    delete nextCaptains[gw];
    delete nextChips[gw];
    commitState({
      ...prev,
      transfersByGw: nextTransfers,
      swapsByGw: nextSwaps,
      captainByGw: nextCaptains,
      chipsByGw: nextChips,
    });
  };

  const addSwap = (gw: number, aId: number, bId: number) => {
    const prev = stateRef.current;
    commitState({
      ...prev,
      swapsByGw: {
        ...prev.swapsByGw,
        [gw]: [...(prev.swapsByGw[gw] ?? []), [aId, bId]],
      },
    });
  };

  const setCaptain = (gw: number, captainId: number, viceCaptainId: number) => {
    const prev = stateRef.current;
    const currentGwPicks =
      computeSquadAtGw(prev, gw)?.picks ?? prev.squad?.picks ?? [];
    const prevOverride = prev.captainByGw[gw];
    const prevCap =
      currentGwPicks.find((p) => p.is_captain)?.player_id ??
      prevOverride?.captainId;
    const prevVice =
      currentGwPicks.find((p) => p.is_vice_captain)?.player_id ??
      prevOverride?.viceCaptainId;

    let nextCap = captainId;
    let nextVice = viceCaptainId;

    if (nextCap === nextVice) {
      if (prevCap != null && prevCap !== nextCap) {
        nextVice = prevCap;
      } else if (prevVice != null && prevVice !== nextVice) {
        nextCap = prevVice;
      } else {
        const fallback = currentGwPicks.find(
          (p) => p.position_in_squad <= 11 && p.player_id !== nextCap
        );
        if (fallback) {
          nextVice = fallback.player_id;
        }
      }
    }

    if (nextCap === nextVice) return;

    commitState({
      ...prev,
      captainByGw: {
        ...prev.captainByGw,
        [gw]: { captainId: nextCap, viceCaptainId: nextVice },
      },
    });
  };

  const toggleChip = (gw: number, chip: ChipType) => {
    const prev = stateRef.current;
    const targetHalf = getChipHalf(gw);
    const alreadyUsedOfficially = prev.usedChips.some(
      (u) => u.name === chip && getChipHalf(u.event) === targetHalf
    );
    if (alreadyUsedOfficially) {
      return;
    }

    const nextChips = { ...prev.chipsByGw };
    if (nextChips[gw] === chip) {
      delete nextChips[gw];
    } else {
      // Clear any other planned occurrence of this chip in the same half-season (GW1-19 or GW20-38)
      for (const [k, v] of Object.entries(nextChips)) {
        if (v === chip && getChipHalf(Number(k)) === targetHalf) {
          delete nextChips[Number(k)];
        }
      }
      nextChips[gw] = chip;
    }
    commitState({ ...prev, chipsByGw: nextChips });
  };

  const toggleWatchlist = (playerId: number) => {
    const prev = stateRef.current;
    commitState({
      ...prev,
      watchlistIds: prev.watchlistIds.includes(playerId)
        ? prev.watchlistIds.filter((id) => id !== playerId)
        : [...prev.watchlistIds, playerId],
    });
  };

  const setCustomFdrRating = (mode: FdrMode, teamId: number, rating: number) => {
    const prev = stateRef.current;
    commitState({
      ...prev,
      customFdr: {
        ...prev.customFdr,
        [mode]: {
          ...prev.customFdr[mode],
          [teamId]: rating,
        },
      },
    });
  };

  const resetCustomFdr = (mode?: FdrMode) => {
    const prev = stateRef.current;
    commitState({
      ...prev,
      customFdr: mode
        ? { ...prev.customFdr, [mode]: {} }
        : { overall: {}, attack: {}, defence: {} },
    });
  };

  const setFdrMode = (fdrMode: FdrMode) => {
    const prev = stateRef.current;
    commitState({
      ...prev,
      fdrMode,
    });
  };

  const saveDraft = (name: string): DraftActionResult => {
    const currentState = stateRef.current;
    if (!currentState.squad) {
      return {
        ok: false,
        reason: "no_squad",
        message: "Load or build a squad before saving a draft.",
      };
    }

    const currentEnvelope = draftsEnvelopeRef.current;
    if (currentEnvelope.drafts.length >= MAX_DRAFTS) {
      return {
        ok: false,
        reason: "limit_reached",
        message:
          "Maximum of 2 drafts saved. Update or delete an existing draft first.",
      };
    }

    const nameCheck = sanitizeDraftName(name, currentEnvelope.drafts);
    if (!nameCheck.ok) {
      return nameCheck;
    }

    const now = new Date().toISOString();
    const draft: PlannerDraft = {
      id: createDraftId(),
      name: nameCheck.name,
      createdAt: now,
      updatedAt: now,
      snapshot: extractTransferPlanSnapshot(currentState),
    };

    const nextEnvelope: StoredDraftsEnvelope = {
      version: DRAFTS_SCHEMA_VERSION,
      activeDraftId: draft.id,
      drafts: [...currentEnvelope.drafts, draft],
    };

    const persisted = persistStoredDrafts(nextEnvelope);
    if (!persisted.ok) {
      return {
        ok: false,
        reason: "storage_error",
        message: persisted.message,
      };
    }

    draftsEnvelopeRef.current = nextEnvelope;
    setDraftsEnvelope(nextEnvelope);
    return {
      ok: true,
      draft: {
        ...draft,
        snapshot: cloneTransferPlanSnapshot(draft.snapshot),
      },
    };
  };

  const overwriteDraft = (draftId: string, name?: string): DraftActionResult => {
    const currentState = stateRef.current;
    if (!currentState.squad) {
      return {
        ok: false,
        reason: "no_squad",
        message: "Load or build a squad before saving a draft.",
      };
    }

    const currentEnvelope = draftsEnvelopeRef.current;
    const existing = currentEnvelope.drafts.find((d) => d.id === draftId);
    if (!existing) {
      return {
        ok: false,
        reason: "not_found",
        message: "Draft not found.",
      };
    }

    let nextName = existing.name;
    if (name !== undefined) {
      const nameCheck = sanitizeDraftName(name, currentEnvelope.drafts, draftId);
      if (!nameCheck.ok) {
        return nameCheck;
      }
      nextName = nameCheck.name;
    }

    const updatedDraft: PlannerDraft = {
      ...existing,
      name: nextName,
      updatedAt: new Date().toISOString(),
      snapshot: extractTransferPlanSnapshot(currentState),
    };

    const nextEnvelope: StoredDraftsEnvelope = {
      version: DRAFTS_SCHEMA_VERSION,
      activeDraftId: updatedDraft.id,
      drafts: currentEnvelope.drafts.map((d) =>
        d.id === draftId ? updatedDraft : d
      ),
    };

    const persisted = persistStoredDrafts(nextEnvelope);
    if (!persisted.ok) {
      return {
        ok: false,
        reason: "storage_error",
        message: persisted.message,
      };
    }

    draftsEnvelopeRef.current = nextEnvelope;
    setDraftsEnvelope(nextEnvelope);
    return {
      ok: true,
      draft: {
        ...updatedDraft,
        snapshot: cloneTransferPlanSnapshot(updatedDraft.snapshot),
      },
    };
  };

  const renameDraft = (draftId: string, newName: string): DraftActionResult => {
    const currentEnvelope = draftsEnvelopeRef.current;
    const existing = currentEnvelope.drafts.find((d) => d.id === draftId);
    if (!existing) {
      return {
        ok: false,
        reason: "not_found",
        message: "Draft not found.",
      };
    }

    const nameCheck = sanitizeDraftName(newName, currentEnvelope.drafts, draftId);
    if (!nameCheck.ok) {
      return nameCheck;
    }

    const renamedDraft: PlannerDraft = {
      ...existing,
      name: nameCheck.name,
      updatedAt: new Date().toISOString(),
    };

    const nextEnvelope: StoredDraftsEnvelope = {
      ...currentEnvelope,
      drafts: currentEnvelope.drafts.map((d) =>
        d.id === draftId ? renamedDraft : d
      ),
    };

    const persisted = persistStoredDrafts(nextEnvelope);
    if (!persisted.ok) {
      return {
        ok: false,
        reason: "storage_error",
        message: persisted.message,
      };
    }

    draftsEnvelopeRef.current = nextEnvelope;
    setDraftsEnvelope(nextEnvelope);
    return {
      ok: true,
      draft: {
        ...renamedDraft,
        snapshot: cloneTransferPlanSnapshot(renamedDraft.snapshot),
      },
    };
  };

  const loadDraft = (draftId: string): DraftActionResult => {
    const currentEnvelope = draftsEnvelopeRef.current;
    const existing = currentEnvelope.drafts.find((d) => d.id === draftId);
    if (!existing) {
      return {
        ok: false,
        reason: "not_found",
        message: "Draft not found.",
      };
    }

    const clonedSnapshot = cloneTransferPlanSnapshot(existing.snapshot);
    const currentState = stateRef.current;
    const nextState: StoredPlannerState = {
      ...clonedSnapshot,
      watchlistIds: currentState.watchlistIds,
      customFdr: currentState.customFdr,
      fdrMode: currentState.fdrMode,
    };

    commitState(nextState);

    const nextEnvelope: StoredDraftsEnvelope = {
      ...currentEnvelope,
      activeDraftId: existing.id,
    };
    draftsEnvelopeRef.current = nextEnvelope;
    setDraftsEnvelope(nextEnvelope);
    persistStoredDrafts(nextEnvelope);

    return {
      ok: true,
      draft: {
        ...existing,
        snapshot: cloneTransferPlanSnapshot(existing.snapshot),
      },
    };
  };

  const deleteDraft = (draftId: string): DraftDeleteResult => {
    const currentEnvelope = draftsEnvelopeRef.current;
    const exists = currentEnvelope.drafts.some((d) => d.id === draftId);
    if (!exists) {
      return {
        ok: false,
        reason: "not_found",
        message: "Draft not found.",
      };
    }

    const nextEnvelope: StoredDraftsEnvelope = {
      ...currentEnvelope,
      activeDraftId:
        currentEnvelope.activeDraftId === draftId
          ? null
          : currentEnvelope.activeDraftId,
      drafts: currentEnvelope.drafts.filter((d) => d.id !== draftId),
    };

    const persisted = persistStoredDrafts(nextEnvelope);
    if (!persisted.ok) {
      return {
        ok: false,
        reason: "storage_error",
        message: persisted.message,
      };
    }

    draftsEnvelopeRef.current = nextEnvelope;
    setDraftsEnvelope(nextEnvelope);
    return { ok: true };
  };

  const activeDraft =
    draftsEnvelope.drafts.find((d) => d.id === draftsEnvelope.activeDraftId) ??
    null;

  const isActiveDraftDirty =
    activeDraft != null &&
    state.squad != null &&
    !areSnapshotsEqual(extractTransferPlanSnapshot(state), activeDraft.snapshot);

  return {
    state,
    squad: state.squad,
    entryId: state.entryId,
    entryName: state.entryName,
    fdrMode: state.fdrMode,
    drafts: draftsEnvelope.drafts,
    activeDraftId: draftsEnvelope.activeDraftId,
    activeDraft,
    isActiveDraftDirty,
    exitedDraftOnLoad,
    setSquad,
    syncUsedChips,
    syncLiveSquad,
    clearSquad,
    addTransfer,
    undoLastTransfer,
    resetGameweek,
    addSwap,
    setCaptain,
    toggleChip,
    toggleWatchlist,
    setCustomFdrRating,
    resetCustomFdr,
    setFdrMode,
    saveDraft,
    overwriteDraft,
    renameDraft,
    loadDraft,
    deleteDraft,
  };
}
