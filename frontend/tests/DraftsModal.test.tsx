import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DraftsModal } from "../src/components/DraftsModal";
import type { PlannerDraft, TransferPlanSnapshot } from "../src/lib/drafts";

function makeSnapshot(overrides: Partial<TransferPlanSnapshot> = {}): TransferPlanSnapshot {
  return {
    entryId: 123456,
    entryName: "Mimir FC",
    baseGw: 5,
    squad: {
      bank: 15,
      free_transfers: 2,
      picks: [
        {
          player_id: 1,
          position_in_squad: 1,
          is_captain: false,
          is_vice_captain: false,
          purchase_price: 55,
          selling_price: 55,
        },
        {
          player_id: 14,
          position_in_squad: 11,
          is_captain: true,
          is_vice_captain: false,
          purchase_price: 150,
          selling_price: 150,
        },
      ],
    },
    usedChips: [],
    usedChipsSynced: true,
    transfersByGw: {
      6: [{ gameweek: 6, out_player_id: 1, in_player_id: 2 }],
    },
    chipsByGw: {
      10: "wildcard",
    },
    swapsByGw: {},
    captainByGw: {},
    ...overrides,
  };
}

function makeDraft(overrides: Partial<PlannerDraft> = {}): PlannerDraft {
  return {
    id: "draft-1",
    name: "Wildcard GW10",
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-20T12:30:00.000Z",
    snapshot: makeSnapshot(),
    ...overrides,
  };
}

function assertNoExplainableCopy(root: HTMLElement) {
  expect(root.textContent ?? "").not.toMatch(/explainable/i);
  root.querySelectorAll("[aria-label]").forEach((el) => {
    expect(el.getAttribute("aria-label") ?? "").not.toMatch(/explainable/i);
  });
}

describe("DraftsModal", () => {
  it("renders nothing when closed", () => {
    const { container } = render(
      <DraftsModal
        open={false}
        hasSquad={true}
        drafts={[]}
        activeDraftId={null}
        activeDraft={null}
        isActiveDraftDirty={false}
        onSaveDraft={vi.fn()}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={vi.fn()}
        onLoadDraft={vi.fn()}
        onDeleteDraft={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders empty state, 0/2 slots, and handles save success and validation/storage errors", () => {
    const onSaveDraft = vi
      .fn()
      .mockReturnValueOnce({
        ok: false,
        reason: "empty_name",
        message: "Draft name cannot be empty.",
      })
      .mockReturnValueOnce({
        ok: false,
        reason: "storage_error",
        message: "Unable to save drafts to browser storage.",
      })
      .mockReturnValueOnce({
        ok: true,
        draft: makeDraft({ id: "draft-1", name: "GW18 Plan" }),
      });

    render(
      <DraftsModal
        open={true}
        hasSquad={true}
        drafts={[]}
        activeDraftId={null}
        activeDraft={null}
        isActiveDraftDirty={false}
        onSaveDraft={onSaveDraft}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={vi.fn()}
        onLoadDraft={vi.fn()}
        onDeleteDraft={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const dialog = screen.getByRole("dialog", { name: "Saved Drafts" });
    expect(within(dialog).getByText("Saved Transfer Drafts")).toBeInTheDocument();
    expect(within(dialog).getByText("0 / 2 slots")).toBeInTheDocument();
    expect(
      within(dialog).getByText(/No saved drafts yet\. Save your current plan/i)
    ).toBeInTheDocument();

    const input = within(dialog).getByLabelText("Draft name");
    const saveBtn = within(dialog).getByRole("button", { name: "Save New Draft" });
    expect(input).not.toBeDisabled();
    expect(saveBtn).not.toBeDisabled();

    // Empty validation error
    fireEvent.click(saveBtn);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Draft name cannot be empty.");

    // Storage error
    fireEvent.change(input, { target: { value: "GW18 Plan" } });
    fireEvent.click(saveBtn);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Unable to save drafts to browser storage."
    );
    expect(input).toHaveValue("GW18 Plan");

    // Success clears input and shows confirmation
    fireEvent.click(saveBtn);
    expect(within(dialog).getByRole("status")).toHaveTextContent('Saved draft "GW18 Plan".');
    expect(input).toHaveValue("");
    assertNoExplainableCopy(dialog);
  });

  it("enforces 2/2 limit notice, disables Save New Draft, and shows quick Overwrite for dirty active draft", () => {
    const draft1 = makeDraft({ id: "d1", name: "Draft Alpha" });
    const draft2 = makeDraft({
      id: "d2",
      name: "Draft Beta",
      snapshot: makeSnapshot({
        entryId: null,
        entryName: "Manual Squad",
        baseGw: 8,
        transfersByGw: {},
        chipsByGw: {},
      }),
    });
    const onOverwriteDraft = vi.fn().mockReturnValue({ ok: true, draft: draft1 });

    render(
      <DraftsModal
        open={true}
        hasSquad={true}
        drafts={[draft1, draft2]}
        activeDraftId="d1"
        activeDraft={draft1}
        isActiveDraftDirty={true}
        onSaveDraft={vi.fn()}
        onOverwriteDraft={onOverwriteDraft}
        onRenameDraft={vi.fn()}
        onLoadDraft={vi.fn()}
        onDeleteDraft={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const dialog = screen.getByRole("dialog", { name: "Saved Drafts" });
    expect(within(dialog).getByText("2 / 2 slots")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Draft name")).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Save New Draft" })).toBeDisabled();
    expect(
      within(dialog).getByText(
        "2 of 2 draft slots used. Update or delete an existing draft below to save current changes."
      )
    ).toBeInTheDocument();

    const quickOverwrite = within(dialog).getByRole("button", { name: "Update Draft Alpha" });
    fireEvent.click(quickOverwrite);
    expect(onOverwriteDraft).toHaveBeenCalledWith("d1");
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      'Updated "Draft Alpha" with current planner state.'
    );

    const card1 = within(dialog).getByRole("article", { name: "Draft Draft Alpha" });
    expect(within(card1).getByText("Active")).toBeInTheDocument();
    expect(within(card1).getByText("Unsaved edits")).toBeInTheDocument();
    expect(within(card1).getByText("#123456")).toBeInTheDocument();
    expect(within(card1).getByText(/1 transfer/)).toBeInTheDocument();
    expect(within(card1).getByText(/1 chip/)).toBeInTheDocument();

    const card2 = within(dialog).getByRole("article", { name: "Draft Draft Beta" });
    expect(within(card2).getByText("Manual Squad")).toBeInTheDocument();
    expect(within(card2).getByText(/0 transfers/)).toBeInTheDocument();
    expect(within(card2).getByText(/0 chips/)).toBeInTheDocument();
    assertNoExplainableCopy(dialog);
  });

  it("handles !hasSquad state by disabling Overwrite while keeping Load, Rename, and Delete active", () => {
    const draft1 = makeDraft({ id: "d1", name: "Saved One" });
    const onLoadDraft = vi.fn().mockReturnValue({ ok: true, draft: draft1 });
    const onClose = vi.fn();

    render(
      <DraftsModal
        open={true}
        hasSquad={false}
        drafts={[draft1]}
        activeDraftId={null}
        activeDraft={null}
        isActiveDraftDirty={false}
        onSaveDraft={vi.fn()}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={vi.fn()}
        onLoadDraft={onLoadDraft}
        onDeleteDraft={vi.fn()}
        onClose={onClose}
      />
    );

    const dialog = screen.getByRole("dialog", { name: "Saved Drafts" });
    expect(
      within(dialog).getByText(
        "Load or import a squad first to save a new draft. You can still load, rename, or delete saved drafts below."
      )
    ).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Draft name")).not.toBeInTheDocument();

    const card = within(dialog).getByRole("article", { name: "Draft Saved One" });
    expect(within(card).queryByRole("button", { name: "Update" })).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Rename" })).not.toBeDisabled();
    expect(within(card).getByRole("button", { name: "Delete" })).not.toBeDisabled();

    fireEvent.click(within(card).getByRole("button", { name: "Load" }));
    expect(onLoadDraft).toHaveBeenCalledWith("d1");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("supports inline rename, deterministic Escape (cancels rename before closing modal), and backdrop close", () => {
    const draft1 = makeDraft({ id: "d1", name: "Original Name" });
    const onRenameDraft = vi
      .fn()
      .mockReturnValueOnce({
        ok: false,
        reason: "duplicate_name",
        message: "A draft with this name already exists.",
      })
      .mockReturnValueOnce({
        ok: true,
        draft: { ...draft1, name: "Renamed Plan" },
      });
    const onClose = vi.fn();

    render(
      <DraftsModal
        open={true}
        hasSquad={true}
        drafts={[draft1]}
        activeDraftId={null}
        activeDraft={null}
        isActiveDraftDirty={false}
        onSaveDraft={vi.fn()}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={onRenameDraft}
        onLoadDraft={vi.fn()}
        onDeleteDraft={vi.fn()}
        onClose={onClose}
      />
    );

    const dialog = screen.getByRole("dialog", { name: "Saved Drafts" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));

    const renameInput = within(dialog).getByLabelText("Rename Original Name");
    expect(renameInput).toHaveValue("Original Name");

    // Failed rename keeps inline form open and shows role="alert"
    fireEvent.change(renameInput, { target: { value: "Other Draft" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Name" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "A draft with this name already exists."
    );
    expect(within(dialog).getByLabelText("Rename Original Name")).toBeInTheDocument();

    // First Escape cancels inline rename & clears error without closing modal
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(within(dialog).queryByLabelText("Rename Original Name")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();

    // Re-enter rename and succeed
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    fireEvent.change(within(dialog).getByLabelText("Rename Original Name"), {
      target: { value: "Renamed Plan" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Name" }));
    expect(onRenameDraft).toHaveBeenLastCalledWith("d1", "Renamed Plan");
    expect(within(dialog).getByRole("status")).toHaveTextContent('Renamed draft to "Renamed Plan".');

    // Second Escape (no rename open) closes modal
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Backdrop click also closes modal
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("resets transient modal state on close/reopen and when the draft being renamed is deleted", () => {
    const draft1 = makeDraft({ id: "d1", name: "To Delete" });
    const onSaveDraft = vi.fn().mockReturnValue({
      ok: false,
      reason: "empty_name",
      message: "Draft name cannot be empty.",
    });
    const onDeleteDraft = vi
      .fn()
      .mockReturnValueOnce({
        ok: false,
        reason: "storage_error",
        message: "Unable to save drafts to browser storage.",
      })
      .mockReturnValueOnce({ ok: true });

    const { rerender } = render(
      <DraftsModal
        open={true}
        hasSquad={true}
        drafts={[draft1]}
        activeDraftId={null}
        activeDraft={null}
        isActiveDraftDirty={false}
        onSaveDraft={onSaveDraft}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={vi.fn()}
        onLoadDraft={vi.fn()}
        onDeleteDraft={onDeleteDraft}
        onClose={vi.fn()}
      />
    );

    // Trigger error + draftName + inline rename
    fireEvent.change(screen.getByLabelText("Draft name"), { target: { value: "Unsaved input" } });
    fireEvent.click(screen.getByRole("button", { name: "Save New Draft" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByLabelText("Rename To Delete")).toBeInTheDocument();

    // Close and reopen -> all transient state resets
    rerender(
      <DraftsModal
        open={false}
        hasSquad={true}
        drafts={[draft1]}
        activeDraftId={null}
        activeDraft={null}
        isActiveDraftDirty={false}
        onSaveDraft={onSaveDraft}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={vi.fn()}
        onLoadDraft={vi.fn()}
        onDeleteDraft={onDeleteDraft}
        onClose={vi.fn()}
      />
    );
    rerender(
      <DraftsModal
        open={true}
        hasSquad={true}
        drafts={[draft1]}
        activeDraftId={null}
        activeDraft={null}
        isActiveDraftDirty={false}
        onSaveDraft={onSaveDraft}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={vi.fn()}
        onLoadDraft={vi.fn()}
        onDeleteDraft={onDeleteDraft}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByLabelText("Draft name")).toHaveValue("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Rename To Delete")).not.toBeInTheDocument();

    // Enter rename again, then simulate parent deleting that draft
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByLabelText("Rename To Delete")).toBeInTheDocument();

    rerender(
      <DraftsModal
        open={true}
        hasSquad={true}
        drafts={[]}
        activeDraftId={null}
        activeDraft={null}
        isActiveDraftDirty={false}
        onSaveDraft={onSaveDraft}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={vi.fn()}
        onLoadDraft={vi.fn()}
        onDeleteDraft={onDeleteDraft}
        onClose={vi.fn()}
      />
    );

    expect(screen.queryByLabelText("Rename To Delete")).not.toBeInTheDocument();
    expect(screen.getByText(/No saved drafts yet/i)).toBeInTheDocument();

    // Verify delete error path as well
    rerender(
      <DraftsModal
        open={true}
        hasSquad={true}
        drafts={[draft1]}
        activeDraftId={null}
        activeDraft={null}
        isActiveDraftDirty={false}
        onSaveDraft={onSaveDraft}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={vi.fn()}
        onLoadDraft={vi.fn()}
        onDeleteDraft={onDeleteDraft}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unable to save drafts to browser storage."
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("status")).toHaveTextContent('Deleted draft "To Delete".');
  });

  it("displays initialError immediately when opened and clears stale error if renamed draft is removed externally", () => {
    const draft1 = makeDraft({ id: "d1", name: "Active Plan" });
    const onRenameDraft = vi.fn().mockReturnValue({
      ok: false,
      reason: "duplicate_name",
      message: "A draft with this name already exists.",
    });

    const { rerender } = render(
      <DraftsModal
        open={true}
        hasSquad={true}
        drafts={[draft1]}
        activeDraftId="d1"
        activeDraft={draft1}
        isActiveDraftDirty={true}
        initialError="Unable to save drafts to browser storage."
        onSaveDraft={vi.fn()}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={onRenameDraft}
        onLoadDraft={vi.fn()}
        onDeleteDraft={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const dialog = screen.getByRole("dialog", { name: "Saved Drafts" });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Unable to save drafts to browser storage."
    );

    // Close and reopen without initialError -> error clears
    rerender(
      <DraftsModal
        open={false}
        hasSquad={true}
        drafts={[draft1]}
        activeDraftId="d1"
        activeDraft={draft1}
        isActiveDraftDirty={true}
        initialError={null}
        onSaveDraft={vi.fn()}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={onRenameDraft}
        onLoadDraft={vi.fn()}
        onDeleteDraft={vi.fn()}
        onClose={vi.fn()}
      />
    );
    rerender(
      <DraftsModal
        open={true}
        hasSquad={true}
        drafts={[draft1]}
        activeDraftId="d1"
        activeDraft={draft1}
        isActiveDraftDirty={true}
        initialError={null}
        onSaveDraft={vi.fn()}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={onRenameDraft}
        onLoadDraft={vi.fn()}
        onDeleteDraft={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Enter rename, trigger validation error, then remove draft externally -> error & rename mode clear
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.click(screen.getByRole("button", { name: "Save Name" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A draft with this name already exists."
    );

    rerender(
      <DraftsModal
        open={true}
        hasSquad={true}
        drafts={[]}
        activeDraftId={null}
        activeDraft={null}
        isActiveDraftDirty={false}
        initialError={null}
        onSaveDraft={vi.fn()}
        onOverwriteDraft={vi.fn()}
        onRenameDraft={onRenameDraft}
        onLoadDraft={vi.fn()}
        onDeleteDraft={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Rename Active Plan")).not.toBeInTheDocument();
  });
});
