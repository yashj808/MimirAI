import { describe, expect, it } from "vitest";
import { getYellowCardFlag } from "../src/lib/discipline";

describe("getYellowCardFlag", () => {
  it("flags 4 yellow cards before/in GW19 as 1 away from 1-match ban", () => {
    const flag = getYellowCardFlag(4, 18);
    expect(flag).not.toBeNull();
    expect(flag?.isOneCardAway).toBe(true);
    expect(flag?.cutoffGameweek).toBe(19);
    expect(flag?.banMatches).toBe(1);
    expect(flag?.shortLabel).toBe("4 YC");
  });

  it("clears the 4-card flag after GW19 amnesty (GW20)", () => {
    expect(getYellowCardFlag(4, 20)).toBeNull();
  });

  it("flags 9 yellow cards up to GW32 as 1 away from 2-match ban, and clears in GW33", () => {
    const gw32 = getYellowCardFlag(9, 32);
    expect(gw32?.isOneCardAway).toBe(true);
    expect(gw32?.cutoffGameweek).toBe(32);
    expect(gw32?.banMatches).toBe(2);

    expect(getYellowCardFlag(9, 33)).toBeNull();
  });

  it("flags 14 and 15 yellow cards under the GW38 3-match ban rule", () => {
    const gw38Risk = getYellowCardFlag(14, 38);
    expect(gw38Risk?.isOneCardAway).toBe(true);
    expect(gw38Risk?.cutoffGameweek).toBe(38);
    expect(gw38Risk?.banMatches).toBe(3);

    const gw38Ban = getYellowCardFlag(15, 38);
    expect(gw38Ban?.isThresholdReached).toBe(true);
    expect(gw38Ban?.banMatches).toBe(3);
  });
});
