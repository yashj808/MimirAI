import type {
  ChipType,
  SquadPick,
  SquadState,
  TransferMove,
  UsedChip,
} from "../types/fpl";

export const MAX_DRAFTS = 2;
export const MAX_DRAFT_NAME_LENGTH = 40;
export const DRAFTS_STORAGE_KEY = "fpl_planner_v2_drafts";
export const DRAFTS_SCHEMA_VERSION = 1;

export interface TransferPlanSnapshot {
  entryId: number | null;
  entryName: string;
  baseGw: number;
  squad: SquadState | null;
  usedChips: UsedChip[];
  usedChipsSynced: boolean;
  transfersByGw: Record<number, TransferMove[]>;
  chipsByGw: Record<number, ChipType>;
  swapsByGw: Record<number, [number, number][]>;
  captainByGw: Record<number, { captainId: number; viceCaptainId: number }>;
}

export interface PlannerDraft {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  snapshot: TransferPlanSnapshot;
}

export interface StoredDraftsEnvelope {
  version: 1;
  activeDraftId: string | null;
  drafts: PlannerDraft[];
}

export type DraftErrorReason =
  | "no_squad"
  | "empty_name"
  | "name_too_long"
  | "duplicate_name"
  | "limit_reached"
  | "not_found"
  | "storage_error";

export type DraftActionResult =
  | { ok: true; draft: PlannerDraft }
  | { ok: false; reason: DraftErrorReason; message: string };

export type DraftDeleteResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "storage_error"; message: string };

export type PersistDraftsResult =
  | { ok: true }
  | { ok: false; message: string };

export type DraftNameValidationResult =
  | { ok: true; name: string }
  | {
      ok: false;
      reason: "empty_name" | "name_too_long" | "duplicate_name";
      message: string;
    };

export interface TransferPlanSnapshotSource {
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
}

const VALID_CHIPS = new Set<ChipType>([
  "wildcard",
  "free_hit",
  "triple_captain",
  "bench_boost",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidChipType(value: unknown): value is ChipType {
  return typeof value === "string" && VALID_CHIPS.has(value as ChipType);
}

function isValidGameweek(gw: number): boolean {
  return Number.isInteger(gw) && gw >= 1 && gw <= 38;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function normalizeOptionalPrice(value: number | null | undefined): number | null {
  return isFiniteNumber(value) ? value : null;
}

function clonePick(pick: SquadPick): SquadPick {
  return {
    player_id: pick.player_id,
    position_in_squad: pick.position_in_squad,
    is_captain: Boolean(pick.is_captain),
    is_vice_captain: Boolean(pick.is_vice_captain),
    purchase_price: normalizeOptionalPrice(pick.purchase_price),
    selling_price: normalizeOptionalPrice(pick.selling_price),
  };
}

export function cloneTransferPlanSnapshot(
  snapshot: TransferPlanSnapshot
): TransferPlanSnapshot {
  const transfersByGw: Record<number, TransferMove[]> = {};
  for (const [key, moves] of Object.entries(snapshot.transfersByGw)) {
    const gw = Number(key);
    if (!isValidGameweek(gw) || !Array.isArray(moves) || moves.length === 0) {
      continue;
    }
    transfersByGw[gw] = moves.map((m) => ({
      gameweek: m.gameweek,
      out_player_id: m.out_player_id,
      in_player_id: m.in_player_id,
    }));
  }

  const chipsByGw: Record<number, ChipType> = {};
  for (const [key, chip] of Object.entries(snapshot.chipsByGw)) {
    const gw = Number(key);
    if (isValidGameweek(gw) && isValidChipType(chip)) {
      chipsByGw[gw] = chip;
    }
  }

  const swapsByGw: Record<number, [number, number][]> = {};
  for (const [key, swaps] of Object.entries(snapshot.swapsByGw)) {
    const gw = Number(key);
    if (!isValidGameweek(gw) || !Array.isArray(swaps) || swaps.length === 0) {
      continue;
    }
    swapsByGw[gw] = swaps.map(([a, b]) => [a, b] as [number, number]);
  }

  const captainByGw: Record<number, { captainId: number; viceCaptainId: number }> = {};
  for (const [key, cap] of Object.entries(snapshot.captainByGw)) {
    const gw = Number(key);
    if (
      isValidGameweek(gw) &&
      cap &&
      isFiniteNumber(cap.captainId) &&
      isFiniteNumber(cap.viceCaptainId) &&
      cap.captainId !== cap.viceCaptainId
    ) {
      captainByGw[gw] = {
        captainId: cap.captainId,
        viceCaptainId: cap.viceCaptainId,
      };
    }
  }

  return {
    entryId: isFiniteNumber(snapshot.entryId) ? snapshot.entryId : null,
    entryName: snapshot.entryName,
    baseGw: snapshot.baseGw,
    squad: snapshot.squad
      ? {
          bank: snapshot.squad.bank,
          free_transfers: snapshot.squad.free_transfers,
          picks: snapshot.squad.picks.map(clonePick),
        }
      : null,
    usedChips: snapshot.usedChips.map((chip) => ({
      name: chip.name,
      event: chip.event,
    })),
    usedChipsSynced: Boolean(snapshot.usedChipsSynced),
    transfersByGw,
    chipsByGw,
    swapsByGw,
    captainByGw,
  };
}

export function extractTransferPlanSnapshot(
  state: TransferPlanSnapshotSource
): TransferPlanSnapshot {
  return cloneTransferPlanSnapshot({
    entryId: state.entryId,
    entryName: state.entryName,
    baseGw: state.baseGw,
    squad: state.squad,
    usedChips: state.usedChips,
    usedChipsSynced: Boolean(state.usedChipsSynced),
    transfersByGw: state.transfersByGw,
    chipsByGw: state.chipsByGw,
    swapsByGw: state.swapsByGw,
    captainByGw: state.captainByGw,
  });
}

function areSquadsEqual(a: SquadState | null, b: SquadState | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (a.bank !== b.bank || a.free_transfers !== b.free_transfers) return false;
  if (a.picks.length !== b.picks.length) return false;

  const sortPicks = (picks: SquadPick[]) =>
    [...picks].sort(
      (x, y) =>
        x.position_in_squad - y.position_in_squad || x.player_id - y.player_id
    );

  const sortedA = sortPicks(a.picks);
  const sortedB = sortPicks(b.picks);

  for (let i = 0; i < sortedA.length; i++) {
    const pA = sortedA[i];
    const pB = sortedB[i];
    if (
      pA.player_id !== pB.player_id ||
      pA.position_in_squad !== pB.position_in_squad ||
      Boolean(pA.is_captain) !== Boolean(pB.is_captain) ||
      Boolean(pA.is_vice_captain) !== Boolean(pB.is_vice_captain) ||
      normalizeOptionalPrice(pA.purchase_price) !==
        normalizeOptionalPrice(pB.purchase_price) ||
      normalizeOptionalPrice(pA.selling_price) !==
        normalizeOptionalPrice(pB.selling_price)
    ) {
      return false;
    }
  }

  return true;
}

function areUsedChipsEqual(a: UsedChip[], b: UsedChip[]): boolean {
  if (a.length !== b.length) return false;
  const sortChips = (chips: UsedChip[]) =>
    [...chips].sort(
      (x, y) => x.event - y.event || x.name.localeCompare(y.name)
    );
  const sortedA = sortChips(a);
  const sortedB = sortChips(b);
  for (let i = 0; i < sortedA.length; i++) {
    if (
      sortedA[i].name !== sortedB[i].name ||
      sortedA[i].event !== sortedB[i].event
    ) {
      return false;
    }
  }
  return true;
}

export function areSnapshotsEqual(
  a: TransferPlanSnapshot,
  b: TransferPlanSnapshot
): boolean {
  if (
    a.entryId !== b.entryId ||
    a.entryName !== b.entryName ||
    a.baseGw !== b.baseGw
  ) {
    return false;
  }

  // Note: usedChipsSynced is intentionally ignored so background chip backfill
  // does not falsely mark a loaded draft as dirty.
  if (!areSquadsEqual(a.squad, b.squad)) return false;
  if (!areUsedChipsEqual(a.usedChips, b.usedChips)) return false;

  // Compare chipsByGw (order-independent)
  const chipEntriesA = Object.entries(a.chipsByGw)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([gw, chip]) => isValidGameweek(gw) && isValidChipType(chip))
    .sort(([gwA], [gwB]) => gwA - gwB);
  const chipEntriesB = Object.entries(b.chipsByGw)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([gw, chip]) => isValidGameweek(gw) && isValidChipType(chip))
    .sort(([gwA], [gwB]) => gwA - gwB);

  if (chipEntriesA.length !== chipEntriesB.length) return false;
  for (let i = 0; i < chipEntriesA.length; i++) {
    if (
      chipEntriesA[i][0] !== chipEntriesB[i][0] ||
      chipEntriesA[i][1] !== chipEntriesB[i][1]
    ) {
      return false;
    }
  }

  // Compare transfersByGw (omitting empty GW arrays, order-independent by GW)
  const transferEntriesA = Object.entries(a.transfersByGw)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([gw, moves]) => isValidGameweek(gw) && Array.isArray(moves) && moves.length > 0)
    .sort(([gwA], [gwB]) => gwA - gwB);
  const transferEntriesB = Object.entries(b.transfersByGw)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([gw, moves]) => isValidGameweek(gw) && Array.isArray(moves) && moves.length > 0)
    .sort(([gwA], [gwB]) => gwA - gwB);

  if (transferEntriesA.length !== transferEntriesB.length) return false;
  for (let i = 0; i < transferEntriesA.length; i++) {
    const [gwA, movesA] = transferEntriesA[i];
    const [gwB, movesB] = transferEntriesB[i];
    if (gwA !== gwB || movesA.length !== movesB.length) return false;
    for (let j = 0; j < movesA.length; j++) {
      if (
        movesA[j].gameweek !== movesB[j].gameweek ||
        movesA[j].out_player_id !== movesB[j].out_player_id ||
        movesA[j].in_player_id !== movesB[j].in_player_id
      ) {
        return false;
      }
    }
  }

  // Compare swapsByGw (omitting empty GW arrays, order-independent by GW)
  const swapEntriesA = Object.entries(a.swapsByGw)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([gw, swaps]) => isValidGameweek(gw) && Array.isArray(swaps) && swaps.length > 0)
    .sort(([gwA], [gwB]) => gwA - gwB);
  const swapEntriesB = Object.entries(b.swapsByGw)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([gw, swaps]) => isValidGameweek(gw) && Array.isArray(swaps) && swaps.length > 0)
    .sort(([gwA], [gwB]) => gwA - gwB);

  if (swapEntriesA.length !== swapEntriesB.length) return false;
  for (let i = 0; i < swapEntriesA.length; i++) {
    const [gwA, swapsA] = swapEntriesA[i];
    const [gwB, swapsB] = swapEntriesB[i];
    if (gwA !== gwB || swapsA.length !== swapsB.length) return false;
    for (let j = 0; j < swapsA.length; j++) {
      if (swapsA[j][0] !== swapsB[j][0] || swapsA[j][1] !== swapsB[j][1]) {
        return false;
      }
    }
  }

  // Compare captainByGw (order-independent by GW)
  const capEntriesA = Object.entries(a.captainByGw)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([gw, cap]) => isValidGameweek(gw) && Boolean(cap))
    .sort(([gwA], [gwB]) => gwA - gwB);
  const capEntriesB = Object.entries(b.captainByGw)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([gw, cap]) => isValidGameweek(gw) && Boolean(cap))
    .sort(([gwA], [gwB]) => gwA - gwB);

  if (capEntriesA.length !== capEntriesB.length) return false;
  for (let i = 0; i < capEntriesA.length; i++) {
    const [gwA, capA] = capEntriesA[i];
    const [gwB, capB] = capEntriesB[i];
    if (
      gwA !== gwB ||
      capA.captainId !== capB.captainId ||
      capA.viceCaptainId !== capB.viceCaptainId
    ) {
      return false;
    }
  }

  return true;
}

export function sanitizeDraftName(
  rawName: string,
  existingDrafts: PlannerDraft[],
  excludeDraftId?: string
): DraftNameValidationResult {
  const trimmed = rawName.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      reason: "empty_name",
      message: "Draft name cannot be empty.",
    };
  }
  if (trimmed.length > MAX_DRAFT_NAME_LENGTH) {
    return {
      ok: false,
      reason: "name_too_long",
      message: `Draft name must be ${MAX_DRAFT_NAME_LENGTH} characters or fewer.`,
    };
  }

  const normalized = trimmed.toLowerCase();
  const hasDuplicate = existingDrafts.some(
    (d) => d.id !== excludeDraftId && d.name.trim().toLowerCase() === normalized
  );
  if (hasDuplicate) {
    return {
      ok: false,
      reason: "duplicate_name",
      message: "A draft with this name already exists.",
    };
  }

  return { ok: true, name: trimmed };
}

function sanitizeSquad(rawSquad: unknown): SquadState | null {
  if (!isPlainObject(rawSquad)) return null;
  if (!isFiniteNumber(rawSquad.bank)) return null;
  if (!isFiniteNumber(rawSquad.free_transfers) || rawSquad.free_transfers < 0) {
    return null;
  }
  if (!Array.isArray(rawSquad.picks) || rawSquad.picks.length === 0) {
    return null;
  }

  const picks: SquadPick[] = [];
  for (const rawPick of rawSquad.picks) {
    if (!isPlainObject(rawPick)) return null;
    if (!isFiniteNumber(rawPick.player_id)) return null;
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

    const purchasePrice = isFiniteNumber(rawPick.purchase_price)
      ? rawPick.purchase_price
      : null;
    const sellingPrice = isFiniteNumber(rawPick.selling_price)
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
    free_transfers: rawSquad.free_transfers,
    picks,
  };
}

function sanitizeSnapshot(rawSnapshot: unknown): TransferPlanSnapshot | null {
  if (!isPlainObject(rawSnapshot)) return null;

  const squad = sanitizeSquad(rawSnapshot.squad);
  if (!squad) return null;

  const baseGw =
    typeof rawSnapshot.baseGw === "number" && isValidGameweek(rawSnapshot.baseGw)
      ? rawSnapshot.baseGw
      : 1;

  const entryId = isFiniteNumber(rawSnapshot.entryId) ? rawSnapshot.entryId : null;
  const entryName =
    typeof rawSnapshot.entryName === "string" &&
    rawSnapshot.entryName.trim().length > 0
      ? rawSnapshot.entryName.trim()
      : "Manual Squad";

  const usedChips: UsedChip[] = [];
  if (Array.isArray(rawSnapshot.usedChips)) {
    for (const rawChip of rawSnapshot.usedChips) {
      if (
        isPlainObject(rawChip) &&
        isValidChipType(rawChip.name) &&
        typeof rawChip.event === "number" &&
        isValidGameweek(rawChip.event)
      ) {
        usedChips.push({ name: rawChip.name, event: rawChip.event });
      }
    }
  }

  const chipsByGw: Record<number, ChipType> = {};
  if (isPlainObject(rawSnapshot.chipsByGw)) {
    for (const [k, v] of Object.entries(rawSnapshot.chipsByGw)) {
      const gw = Number(k);
      if (isValidGameweek(gw) && isValidChipType(v)) {
        chipsByGw[gw] = v;
      }
    }
  }

  const transfersByGw: Record<number, TransferMove[]> = {};
  if (isPlainObject(rawSnapshot.transfersByGw)) {
    for (const [k, v] of Object.entries(rawSnapshot.transfersByGw)) {
      const gw = Number(k);
      if (!isValidGameweek(gw) || !Array.isArray(v)) continue;
      const validMoves: TransferMove[] = [];
      for (const rawMove of v) {
        if (
          isPlainObject(rawMove) &&
          typeof rawMove.gameweek === "number" &&
          isValidGameweek(rawMove.gameweek) &&
          isFiniteNumber(rawMove.out_player_id) &&
          isFiniteNumber(rawMove.in_player_id)
        ) {
          validMoves.push({
            gameweek: rawMove.gameweek,
            out_player_id: rawMove.out_player_id,
            in_player_id: rawMove.in_player_id,
          });
        }
      }
      if (validMoves.length > 0) {
        transfersByGw[gw] = validMoves;
      }
    }
  }

  const swapsByGw: Record<number, [number, number][]> = {};
  if (isPlainObject(rawSnapshot.swapsByGw)) {
    for (const [k, v] of Object.entries(rawSnapshot.swapsByGw)) {
      const gw = Number(k);
      if (!isValidGameweek(gw) || !Array.isArray(v)) continue;
      const validSwaps: [number, number][] = [];
      for (const rawSwap of v) {
        if (
          Array.isArray(rawSwap) &&
          rawSwap.length === 2 &&
          isFiniteNumber(rawSwap[0]) &&
          isFiniteNumber(rawSwap[1]) &&
          rawSwap[0] !== rawSwap[1]
        ) {
          validSwaps.push([rawSwap[0], rawSwap[1]]);
        }
      }
      if (validSwaps.length > 0) {
        swapsByGw[gw] = validSwaps;
      }
    }
  }

  const captainByGw: Record<number, { captainId: number; viceCaptainId: number }> =
    {};
  if (isPlainObject(rawSnapshot.captainByGw)) {
    for (const [k, v] of Object.entries(rawSnapshot.captainByGw)) {
      const gw = Number(k);
      if (
        isValidGameweek(gw) &&
        isPlainObject(v) &&
        isFiniteNumber(v.captainId) &&
        isFiniteNumber(v.viceCaptainId) &&
        v.captainId !== v.viceCaptainId
      ) {
        captainByGw[gw] = {
          captainId: v.captainId,
          viceCaptainId: v.viceCaptainId,
        };
      }
    }
  }

  return {
    entryId,
    entryName,
    baseGw,
    squad,
    usedChips,
    usedChipsSynced: Boolean(rawSnapshot.usedChipsSynced),
    transfersByGw,
    chipsByGw,
    swapsByGw,
    captainByGw,
  };
}

function sanitizeIsoTimestamp(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return value;
    }
  }
  return fallback;
}

function sanitizeDraft(rawDraft: unknown): PlannerDraft | null {
  if (!isPlainObject(rawDraft)) return null;
  if (typeof rawDraft.id !== "string" || rawDraft.id.trim().length === 0) {
    return null;
  }
  if (typeof rawDraft.name !== "string") return null;
  const trimmedName = rawDraft.name.trim().slice(0, MAX_DRAFT_NAME_LENGTH);
  if (trimmedName.length === 0) return null;

  const snapshot = sanitizeSnapshot(rawDraft.snapshot);
  if (!snapshot) return null;

  const nowIso = new Date().toISOString();
  const createdAt = sanitizeIsoTimestamp(rawDraft.createdAt, nowIso);
  const updatedAt = sanitizeIsoTimestamp(rawDraft.updatedAt, createdAt);

  return {
    id: rawDraft.id.trim(),
    name: trimmedName,
    createdAt,
    updatedAt,
    snapshot,
  };
}

export function createEmptyDraftsEnvelope(): StoredDraftsEnvelope {
  return {
    version: DRAFTS_SCHEMA_VERSION,
    activeDraftId: null,
    drafts: [],
  };
}

export interface InitialDraftsSession {
  envelope: StoredDraftsEnvelope;
  hadPersistedActiveId: boolean;
  exitedActiveDraft: boolean;
}

function parseStoredDraftsEnvelope(): {
  envelope: StoredDraftsEnvelope;
  hadPersistedActiveId: boolean;
  exitedActiveDraft: boolean;
} {
  if (typeof window === "undefined") {
    return {
      envelope: createEmptyDraftsEnvelope(),
      hadPersistedActiveId: false,
      exitedActiveDraft: false,
    };
  }

  try {
    const raw = window.localStorage.getItem(DRAFTS_STORAGE_KEY);
    if (!raw) {
      return {
        envelope: createEmptyDraftsEnvelope(),
        hadPersistedActiveId: false,
        exitedActiveDraft: false,
      };
    }

    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return {
        envelope: createEmptyDraftsEnvelope(),
        hadPersistedActiveId: false,
        exitedActiveDraft: false,
      };
    }

    const rawDrafts = Array.isArray(parsed.drafts) ? parsed.drafts : [];
    const drafts: PlannerDraft[] = [];
    const seenIds = new Set<string>();

    for (const item of rawDrafts) {
      if (drafts.length >= MAX_DRAFTS) break;
      const sanitized = sanitizeDraft(item);
      if (!sanitized || seenIds.has(sanitized.id)) continue;
      seenIds.add(sanitized.id);
      drafts.push(sanitized);
    }

    const rawActiveId =
      typeof parsed.activeDraftId === "string"
        ? parsed.activeDraftId.trim()
        : null;
    const hadPersistedActiveId = rawActiveId !== null && rawActiveId.length > 0;
    const exitedActiveDraft = hadPersistedActiveId && seenIds.has(rawActiveId);

    return {
      envelope: {
        version: DRAFTS_SCHEMA_VERSION,
        activeDraftId: null,
        drafts,
      },
      hadPersistedActiveId,
      exitedActiveDraft,
    };
  } catch {
    return {
      envelope: createEmptyDraftsEnvelope(),
      hadPersistedActiveId: false,
      exitedActiveDraft: false,
    };
  }
}

export function loadStoredDrafts(): StoredDraftsEnvelope {
  return parseStoredDraftsEnvelope().envelope;
}

export function loadInitialDraftsSession(): InitialDraftsSession {
  return parseStoredDraftsEnvelope();
}

export function persistStoredDrafts(
  envelope: StoredDraftsEnvelope
): PersistDraftsResult {
  if (typeof window === "undefined") {
    return { ok: false, message: "Browser storage is unavailable." };
  }

  try {
    window.localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(envelope));
    return { ok: true };
  } catch {
    return {
      ok: false,
      message: "Unable to save drafts to browser storage.",
    };
  }
}

export function createDraftId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `draft_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
