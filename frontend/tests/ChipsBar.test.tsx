import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChipsBar } from "../src/components/ChipsBar";

describe("ChipsBar account availability", () => {
  it("disables chips already used by the FPL account in the same half (GW1-19) and unlocks them in GW20-38", () => {
    const onToggle = vi.fn();
    const usedChips = [
      { name: "bench_boost" as const, event: 1 },
      { name: "triple_captain" as const, event: 3 },
      { name: "wildcard" as const, event: 8 },
    ];

    const { rerender } = render(
      <ChipsBar activeGw={16} chipsByGw={{}} usedChips={usedChips} onToggleChip={onToggle} />
    );

    const wcBtn = screen.getByRole("button", { name: /Wildcard/i });
    const fhBtn = screen.getByRole("button", { name: /Free Hit/i });
    expect(wcBtn).toBeDisabled();
    expect(wcBtn).toHaveTextContent("Used (GW8)");
    expect(fhBtn).not.toBeDisabled();
    expect(fhBtn).toHaveTextContent("Available");

    fireEvent.click(fhBtn);
    expect(onToggle).toHaveBeenCalledWith(16, "free_hit");

    // In 2nd half (GW20-38), Wildcard becomes available again
    rerender(
      <ChipsBar activeGw={20} chipsByGw={{}} usedChips={usedChips} onToggleChip={onToggle} />
    );
    const wcBtn2 = screen.getByRole("button", { name: /Wildcard/i });
    expect(wcBtn2).not.toBeDisabled();
    expect(wcBtn2).toHaveTextContent("Available");
  });
});
