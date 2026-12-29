export type Position = "GKP" | "DEF" | "MID" | "FWD";
export type ChipType = "wildcard" | "free_hit" | "triple_captain" | "bench_boost";
export type RiskProfile = "safe" | "balanced" | "differential";
export type FdrMode = "overall" | "attack" | "defence";
export type CardStatMode = "price" | "xp" | "ownership";

export interface CustomFdrMap {
  overall: Record<number, number>;
  attack: Record<number, number>;
  defence: Record<number, number>;
}

export interface ProjectionsResponse {
  gameweek: number;
  projections: PlayerProjection[];
  data_as_of: string | null;
  is_stale: boolean;
}

export interface PlayerHistoryRow {
  gameweek: number;
  opponent_short?: string | null;
  is_home?: boolean | null;
  minutes: number | null;
  points: number | null;
  goals: number | null;
  assists: number | null;
  xg: number | null;
  xa: number | null;
  saves: number | null;
  clean_sheets: number | null;
}

export type VerdictLabel = "Favorable" | "Balanced" | "Tough";

export interface MatchupFactor {
  label: string;
  detail: string;
  impact: number;
}

export interface TeamRecordSummary {
  team_short: string;
  league_position: number | null;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goals_for: number;
  goals_against: number;
  clean_sheets: number;
  venue_scope: "home" | "away" | "overall";
  venue_played: number;
  venue_wins: number;
  venue_draws: number;
  venue_losses: number;
  venue_goals_for: number;
  venue_goals_against: number;
  venue_clean_sheets: number;
  xgc_per_90: number | null;
}

export interface MatchupContext {
  gameweek: number;
  opponent_id?: number | null;
  opponent_short: string;
  is_home: boolean;
  official_fdr: number | null;
  team_attack_strength: number | null;
  opponent_defence_strength: number | null;
  summary: string;
  verdict?: VerdictLabel;
  verdict_score?: number;
  conclusion?: string;
  pros?: MatchupFactor[];
  cons?: MatchupFactor[];
  own_team_record?: TeamRecordSummary | null;
  opponent_record?: TeamRecordSummary | null;
  strength_data_available?: boolean;
}

export interface DisciplineRisk {
  yellow_cards: number;
  red_cards: number;
  threshold: number;
  cutoff_gameweek: number;
  cards_remaining: number;
  ban_matches: number;
  is_one_card_away: boolean;
  is_threshold_reached: boolean;
  summary: string;
}

export interface PlayerInsightsResponse {
  player: PlayerOut;
  recent_history: PlayerHistoryRow[];
  xg_per_90: number | null;
  xa_per_90: number | null;
  avg_minutes_recent: number | null;
  matchup_context: MatchupContext | null;
  discipline_risk?: DisciplineRisk | null;
  projection?: PlayerProjection | null;
  data_as_of: string | null;
  is_stale: boolean;
}

export interface HealthResponse {
  status: string;
  database: string;
  timestamp: string;
}

export interface MetaResponse {
  season: string;
  current_gameweek: number | null;
  next_gameweek: number | null;
  total_gameweeks: number;
  data_as_of: string | null;
  is_stale: boolean;
  stale_reason: string | null;
  parser_version: string;
}

export interface PlayerOut {
  id: number;
  fpl_id: number;
  team_id: number;
  team_short_name: string;
  team_code?: number | null;
  photo_code?: number | null;
  name: string;
  web_name: string;
  position: Position;
  price: number; // tenths of a million
  availability: string;
  chance_of_playing_next_round: number | null;
  selected_by_percent: number | null;
  form: number | null;
  total_points: number;
  minutes: number;
  yellow_cards?: number;
  red_cards?: number;
}

export interface PlayersResponse {
  players: PlayerOut[];
  count: number;
  data_as_of: string | null;
  is_stale: boolean;
}

export interface FixtureOut {
  id: number;
  fpl_id: number;
  gameweek: number | null;
  home_team_id: number;
  home_team_short: string;
  away_team_id: number;
  away_team_short: string;
  kickoff_at: string | null;
  home_difficulty: number | null;
  away_difficulty: number | null;
  finished: boolean;
}

export interface GameweekOut {
  number: number;
  name: string;
  deadline_at: string | null;
  status: string;
  is_current: boolean;
  is_next: boolean;
  finished: boolean;
}

export interface FixturesResponse {
  fixtures: FixtureOut[];
  gameweeks?: GameweekOut[];
  start_gameweek: number | null;
  end_gameweek: number | null;
  data_as_of: string | null;
  is_stale: boolean;
}

export interface SquadPick {
  player_id: number;
  position_in_squad: number;
  is_captain: boolean;
  is_vice_captain: boolean;
  purchase_price?: number | null;
  selling_price?: number | null;
}

export interface SquadState {
  picks: SquadPick[];
  bank: number;
  free_transfers: number;
}

export interface UsedChip {
  name: ChipType;
  event: number;
}

export interface EntrySquadResponse {
  entry_id: number;
  entry_name: string;
  gameweek: number;
  squad: SquadState;
  used_chips?: UsedChip[];
  data_as_of: string | null;
  is_stale: boolean;
  disclaimer: string;
}

export interface ActiveEntryResponse {
  has_active_entry: boolean;
  start_gameweek: number;
  entry: EntrySquadResponse | null;
  expires_at: string | null;
}

export interface TransferMove {
  gameweek: number;
  out_player_id: number;
  in_player_id: number;
}

export interface PlayerProjection {
  player_id: number;
  gameweek: number;
  expected_points: number;
  expected_minutes: number;
  range: [number, number];
  drivers: string[];
  components: Record<string, number | null>;
  data_as_of: string | null;
}

export interface GameweekPlanBreakdown {
  gameweek: number;
  starting_xi_ids: number[];
  bench_ids: number[];
  captain_id: number;
  vice_captain_id: number;
  starting_xi_expected_points: number;
  bench_expected_points: number;
  transfers: TransferMove[];
  free_transfers_used: number;
  hit_cost: number;
  net_expected_points: number;
  player_projections: PlayerProjection[];
}

export interface PlanEvaluateRequest {
  squad: SquadState;
  start_gameweek: number;
  end_gameweek: number;
  transfers: TransferMove[];
  chips?: Record<number, ChipType>;
}

export interface PlanEvaluateResponse {
  is_legal: boolean;
  rejection_reasons: string[];
  remaining_bank: number;
  total_hit_cost: number;
  baseline_expected_points: number;
  proposed_expected_points: number;
  net_expected_gain: number;
  gameweek_breakdown: GameweekPlanBreakdown[];
  assumptions: string[];
  data_as_of: string | null;
  is_stale: boolean;
}

export interface PlanOptimizeRequest {
  squad: SquadState;
  start_gameweek: number;
  end_gameweek: number;
  max_transfers_first_gw: number;
  locked_player_ids: number[];
  excluded_player_ids: number[];
  top_k: number;
  chips?: Record<number, ChipType>;
}

export interface CandidatePlan {
  rank: number;
  label: string;
  transfers: TransferMove[];
  remaining_bank: number;
  total_hit_cost: number;
  gross_expected_points: number;
  net_expected_points: number;
  net_gain_vs_hold: number;
  summary_drivers: string[];
  gameweek_breakdown: GameweekPlanBreakdown[];
}

export interface PlanOptimizeResponse {
  plans: CandidatePlan[];
  horizon_start_gw: number;
  horizon_end_gw: number;
  assumptions: string[];
  data_as_of: string | null;
  is_stale: boolean;
}

export interface TransferRecommendRequest {
  squad: SquadState;
  start_gameweek: number;
  horizon_gws?: number;
  risk_profile?: RiskProfile;
  locked_player_ids?: number[];
  excluded_player_ids?: number[];
  chips?: Record<number, ChipType>;
}

export interface PlayerDeltaSummary {
  out_player_id: number;
  out_web_name: string;
  in_player_id: number;
  in_web_name: string;
  out_eo_estimate: number | null;
  in_eo_estimate: number | null;
  out_horizon_xp: number;
  in_horizon_xp: number;
  xp_gain_over_horizon: number;
  out_form: number | null;
  in_form: number | null;
  drivers: string[];
}

export interface WeeklyRecommendation {
  gameweek: number;
  action: "transfer" | "roll";
  transfers: TransferMove[];
  player_deltas: PlayerDeltaSummary[];
  free_transfers_before: number;
  free_transfers_after: number;
  hit_cost: number;
  expected_points_with_action: number;
  expected_points_if_hold: number;
  net_gain_this_gw: number;
  cumulative_net_gain_vs_hold: number;
  eo_signal: string;
  reasoning: string[];
  remaining_bank: number;
}

export interface TransferRecommendResponse {
  primary_decision: "transfer" | "roll";
  risk_profile: RiskProfile;
  horizon_start_gw: number;
  horizon_end_gw: number;
  headline: string;
  immediate_recommendation: WeeklyRecommendation;
  next_6gw_roadmap: WeeklyRecommendation[];
  total_horizon_projected_points: number;
  total_hold_projected_points: number;
  total_horizon_net_gain_vs_hold: number;
  assumptions: string[];
  data_as_of: string | null;
  is_stale: boolean;
}

export interface TeamFixtureInsight {
  fixture_id: number;
  opponent_id: number;
  opponent_short_name: string;
  opponent_name: string;
  is_home: boolean;
  fdr: number | null;
  projected_goals: number;
  projected_goals_conceded: number;
  clean_sheet_pct: number;
}

export interface TeamInsightEntry {
  rank: number | null;
  team_id: number;
  fpl_id: number;
  team_code: number | null;
  team_name: string;
  team_short_name: string;
  league_position: number | null;
  fixture_count: number;
  is_double_gameweek: boolean;
  is_blank_gameweek: boolean;
  fixtures: TeamFixtureInsight[];
  projected_goals: number | null;
  projected_goals_conceded: number | null;
  clean_sheet_pct: number | null;
}

export interface TeamInsightsResponse {
  gameweek: number;
  total_gameweeks: number;
  attack_rankings: TeamInsightEntry[];
  defence_rankings: TeamInsightEntry[];
  data_as_of: string | null;
  is_stale: boolean;
}
