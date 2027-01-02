import type {
  ActiveEntryResponse,
  EntrySquadResponse,
  FixturesResponse,
  HealthResponse,
  MetaResponse,
  PlanEvaluateRequest,
  PlanEvaluateResponse,
  PlanOptimizeRequest,
  PlanOptimizeResponse,
  PlayerInsightsResponse,
  PlayersResponse,
  ProjectionsResponse,
  TeamInsightsResponse,
  TransferRecommendRequest,
  TransferRecommendResponse,
} from "../types/fpl";

const API_BASE = "";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function formatErrorDetail(status: number, rawText: string): string {
  if (status >= 500) {
    if (status === 503) return "FPL data is syncing. Please try again shortly (503).";
    if (status === 502) return "Upstream FPL service is temporarily unavailable (502).";
    return "Service temporarily unavailable. Please try again shortly.";
  }

  const trimmed = rawText.trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed) as { detail?: unknown; message?: unknown };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) {
        return `${parsed.detail.trim()} (${status})`;
      }
      if (Array.isArray(parsed.detail) && parsed.detail.length > 0) {
        const first = parsed.detail[0] as { msg?: unknown };
        if (typeof first?.msg === "string" && first.msg.trim()) {
          return `${first.msg.trim()} (${status})`;
        }
      }
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        return `${parsed.message.trim()} (${status})`;
      }
    } catch {
      // Not JSON; do not echo arbitrary raw server/proxy payloads
    }
  }
  if (status === 404) return "Requested resource not found (404).";
  if (status === 429) return "Too many requests. Please wait a moment and try again (429).";
  return `Request failed (${status}).`;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...init?.headers },
    ...init,
  });
  if (!response.ok) {
    const text = await response.text();
    throw new ApiError(response.status, formatErrorDetail(response.status, text));
  }
  return (await response.json()) as T;
}

export const apiClient = {
  getHealth: () => requestJson<HealthResponse>("/health"),
  getMeta: () => requestJson<MetaResponse>("/api/v1/meta"),
  refreshMeta: () => requestJson<MetaResponse>("/api/v1/meta/refresh", { method: "POST" }),
  getPlayers: (params?: { position?: string; team?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.position) qs.set("position", params.position);
    if (params?.team) qs.set("team", params.team);
    if (params?.search) qs.set("search", params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<PlayersResponse>(`/api/v1/players${suffix}`);
  },
  getFixtures: (params?: { start_gw?: number; end_gw?: number; horizon?: number }) => {
    const qs = new URLSearchParams();
    if (params?.start_gw) qs.set("start_gw", String(params.start_gw));
    if (params?.end_gw) qs.set("end_gw", String(params.end_gw));
    if (params?.horizon) qs.set("horizon", String(params.horizon));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<FixturesResponse>(`/api/v1/fixtures${suffix}`);
  },
  getActiveEntry: () => requestJson<ActiveEntryResponse>("/api/v1/entries/active"),
  clearActiveEntry: () =>
    requestJson<{ cleared: number }>("/api/v1/entries/active", { method: "DELETE" }),
  getEntrySquad: (entryId: number, gameweek?: number, refresh?: boolean) => {
    const qs = new URLSearchParams();
    if (gameweek) qs.set("gameweek", String(gameweek));
    if (refresh) qs.set("refresh", "true");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<EntrySquadResponse>(`/api/v1/entries/${entryId}/squad${suffix}`);
  },
  getProjections: (gameweek: number) =>
    requestJson<ProjectionsResponse>(`/api/v1/projections?gameweek=${gameweek}`),
  getTeamInsights: (gameweek?: number) => {
    const suffix = gameweek != null ? `?gameweek=${gameweek}` : "";
    return requestJson<TeamInsightsResponse>(`/api/v1/team-insights${suffix}`);
  },
  getPlayerInsights: (playerId: number, gameweek?: number) => {
    const suffix = gameweek ? `?gameweek=${gameweek}` : "";
    return requestJson<PlayerInsightsResponse>(`/api/v1/players/${playerId}/insights${suffix}`);
  },
  evaluatePlan: (payload: PlanEvaluateRequest) =>
    requestJson<PlanEvaluateResponse>("/api/v1/plans/evaluate", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  optimizePlans: (payload: PlanOptimizeRequest) =>
    requestJson<PlanOptimizeResponse>("/api/v1/plans/optimize", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  recommendTransfers: (payload: TransferRecommendRequest) =>
    requestJson<TransferRecommendResponse>("/api/v1/plans/recommend", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};
