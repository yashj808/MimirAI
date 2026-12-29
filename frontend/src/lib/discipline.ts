export interface YellowCardFlag {
  yellowCards: number;
  threshold: number;
  cutoffGameweek: number;
  banMatches: number;
  isOneCardAway: boolean;
  isThresholdReached: boolean;
  shortLabel: string;
  label: string;
}

/**
 * Premier League / FPL yellow-card accumulation rules:
 * - 5 yellow cards up to and including GW19 -> 1-match ban
 * - 10 yellow cards up to and including GW32 -> 2-match ban
 * - 15 yellow cards up to and including GW38 -> 3-match ban (GW38 rule)
 */
export function getYellowCardFlag(
  yellowCards: number | null | undefined,
  gameweek: number
): YellowCardFlag | null {
  const yc = Math.max(0, Math.floor(yellowCards ?? 0));
  if (yc === 0) return null;

  const gw = Math.max(1, Math.min(38, Math.floor(gameweek)));

  let threshold: number;
  let cutoffGameweek: number;
  let banMatches: number;

  if (gw <= 19 && yc <= 5) {
    threshold = 5;
    cutoffGameweek = 19;
    banMatches = 1;
  } else if (gw <= 32 && yc <= 10) {
    threshold = 10;
    cutoffGameweek = 32;
    banMatches = 2;
  } else {
    threshold = 15;
    cutoffGameweek = 38;
    banMatches = 3;
  }

  const remaining = Math.max(0, threshold - yc);
  const isThresholdReached = yc >= threshold;
  const isOneCardAway = remaining === 1;

  if (!isOneCardAway && !isThresholdReached) {
    return null;
  }

  const label = isThresholdReached
    ? `${yc} yellow cards: ${banMatches}-match ban threshold reached (GW${cutoffGameweek} rule)`
    : `${yc} yellow cards: 1 card away from ${banMatches}-match suspension (GW${cutoffGameweek} cutoff)`;

  const shortLabel = isThresholdReached
    ? `${yc} YC · Ban`
    : `${yc} YC`;

  return {
    yellowCards: yc,
    threshold,
    cutoffGameweek,
    banMatches,
    isOneCardAway,
    isThresholdReached,
    shortLabel,
    label,
  };
}
