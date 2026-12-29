export type DeadlineStatus = "upcoming" | "soon" | "imminent" | "closed" | "unknown";

export interface DeadlineDisplay {
  status: DeadlineStatus;
  text: string;
}

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

export function formatDeadlineCountdown(
  deadlineAt: string | null | undefined,
  nowMs: number = Date.now()
): DeadlineDisplay {
  if (!Number.isFinite(nowMs) || deadlineAt == null || deadlineAt.trim() === "") {
    return { status: "unknown", text: "—" };
  }

  const targetMs = Date.parse(deadlineAt);
  if (Number.isNaN(targetMs)) {
    return { status: "unknown", text: "—" };
  }

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return { status: "closed", text: "Closed" };
  }

  if (diffMs < MS_PER_HOUR) {
    const mins = Math.floor(diffMs / MS_PER_MINUTE);
    return {
      status: "imminent",
      text: mins >= 1 ? `${mins}m` : "< 1m",
    };
  }

  if (diffMs < MS_PER_DAY) {
    const hours = Math.floor(diffMs / MS_PER_HOUR);
    return {
      status: "soon",
      text: `${hours}h`,
    };
  }

  const days = Math.floor(diffMs / MS_PER_DAY);
  const hours = Math.floor((diffMs % MS_PER_DAY) / MS_PER_HOUR);
  return {
    status: "upcoming",
    text: `${days}d ${hours}h`,
  };
}
