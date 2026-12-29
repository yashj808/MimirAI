import { describe, expect, it } from "vitest";
import { formatDeadlineCountdown, type DeadlineDisplay } from "../src/lib/deadline";

const BASE_NOW_MS = Date.UTC(2026, 11, 28, 12, 0, 0);
const MIN_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

describe("formatDeadlineCountdown", () => {
  it.each<{
    label: string;
    deadlineAt: string | null | undefined;
    nowMs: number;
    expected: DeadlineDisplay;
  }>([
    {
      label: "null deadline",
      deadlineAt: null,
      nowMs: BASE_NOW_MS,
      expected: { status: "unknown", text: "—" },
    },
    {
      label: "undefined deadline",
      deadlineAt: undefined,
      nowMs: BASE_NOW_MS,
      expected: { status: "unknown", text: "—" },
    },
    {
      label: "empty string deadline",
      deadlineAt: "",
      nowMs: BASE_NOW_MS,
      expected: { status: "unknown", text: "—" },
    },
    {
      label: "whitespace-only deadline",
      deadlineAt: "   ",
      nowMs: BASE_NOW_MS,
      expected: { status: "unknown", text: "—" },
    },
    {
      label: "invalid date string",
      deadlineAt: "not-a-valid-iso-date",
      nowMs: BASE_NOW_MS,
      expected: { status: "unknown", text: "—" },
    },
    {
      label: "NaN nowMs",
      deadlineAt: new Date(BASE_NOW_MS + 2 * HOUR_MS).toISOString(),
      nowMs: Number.NaN,
      expected: { status: "unknown", text: "—" },
    },
    {
      label: "non-finite nowMs",
      deadlineAt: new Date(BASE_NOW_MS + 2 * HOUR_MS).toISOString(),
      nowMs: Number.POSITIVE_INFINITY,
      expected: { status: "unknown", text: "—" },
    },
    {
      label: "exact deadline (diffMs === 0)",
      deadlineAt: new Date(BASE_NOW_MS).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "closed", text: "Closed" },
    },
    {
      label: "1ms past deadline",
      deadlineAt: new Date(BASE_NOW_MS - 1).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "closed", text: "Closed" },
    },
    {
      label: "days past deadline",
      deadlineAt: new Date(BASE_NOW_MS - 3 * DAY_MS).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "closed", text: "Closed" },
    },
    {
      label: "1ms remaining (< 1m)",
      deadlineAt: new Date(BASE_NOW_MS + 1).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "imminent", text: "< 1m" },
    },
    {
      label: "59s remaining (< 1m)",
      deadlineAt: new Date(BASE_NOW_MS + 59_000).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "imminent", text: "< 1m" },
    },
    {
      label: "exactly 1m remaining",
      deadlineAt: new Date(BASE_NOW_MS + MIN_MS).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "imminent", text: "1m" },
    },
    {
      label: "59m 59s remaining",
      deadlineAt: new Date(BASE_NOW_MS + 59 * MIN_MS + 59_000).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "imminent", text: "59m" },
    },
    {
      label: "exactly 1h remaining",
      deadlineAt: new Date(BASE_NOW_MS + HOUR_MS).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "soon", text: "1h" },
    },
    {
      label: "5h 45m remaining",
      deadlineAt: new Date(BASE_NOW_MS + 5 * HOUR_MS + 45 * MIN_MS).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "soon", text: "5h" },
    },
    {
      label: "23h 59m remaining",
      deadlineAt: new Date(BASE_NOW_MS + 23 * HOUR_MS + 59 * MIN_MS).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "soon", text: "23h" },
    },
    {
      label: "exactly 24h remaining (1d 0h)",
      deadlineAt: new Date(BASE_NOW_MS + DAY_MS).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "upcoming", text: "1d 0h" },
    },
    {
      label: "2d 14h 30m remaining",
      deadlineAt: new Date(BASE_NOW_MS + 2 * DAY_MS + 14 * HOUR_MS + 30 * MIN_MS).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "upcoming", text: "2d 14h" },
    },
    {
      label: "10d 0h remaining",
      deadlineAt: new Date(BASE_NOW_MS + 10 * DAY_MS).toISOString(),
      nowMs: BASE_NOW_MS,
      expected: { status: "upcoming", text: "10d 0h" },
    },
    {
      label: "offset ISO timestamp (+02:00) handled in UTC",
      deadlineAt: "2026-12-28T16:00:00+02:00", // 14:00 UTC -> 2h after BASE_NOW_MS
      nowMs: BASE_NOW_MS,
      expected: { status: "soon", text: "2h" },
    },
  ])("$label -> $expected.status ($expected.text)", ({ deadlineAt, nowMs, expected }) => {
    expect(formatDeadlineCountdown(deadlineAt, nowMs)).toEqual(expected);
  });
});
