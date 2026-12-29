import type { CustomFdrMap, FdrMode, FixtureOut } from "../types/fpl";

export const EMPTY_CUSTOM_FDR: CustomFdrMap = {
  overall: {},
  attack: {},
  defence: {},
};

/**
 * Resolve the effective 1..5 difficulty of a fixture for `teamId`.
 * If the user set a custom FDR for the opponent team in the active mode, that takes precedence.
 */
export function getEffectiveDifficulty(
  fixture: FixtureOut,
  teamId: number,
  customFdr: CustomFdrMap,
  mode: FdrMode = "overall"
): number {
  const isHome = fixture.home_team_id === teamId;
  const opponentId = isHome ? fixture.away_team_id : fixture.home_team_id;
  const custom = customFdr[mode]?.[opponentId] ?? customFdr.overall?.[opponentId];
  if (custom != null) return custom;
  const official = isHome ? fixture.home_difficulty : fixture.away_difficulty;
  return official ?? 3;
}

export function fdrBadgeClass(difficulty: number): string {
  switch (difficulty) {
    case 1:
      return "bg-emerald-700 text-white";
    case 2:
      return "bg-emerald-500 text-slate-950";
    case 3:
      return "bg-zinc-600 text-white";
    case 4:
      return "bg-rose-600 text-white";
    case 5:
      return "bg-rose-900 text-white";
    default:
      return "bg-zinc-600 text-white";
  }
}
