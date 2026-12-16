import { describe, expect, it } from "vite-plus/test";

import {
  daysInState,
  readSprintBoardResult,
  showsReviewer,
  type SprintBoardItem,
} from "./sprintBoard.logic";

const item = (overrides: Partial<SprintBoardItem>): SprintBoardItem => ({
  id: 1,
  title: "Fake story",
  type: "User Story",
  state: "In Code Review",
  column: "In Code Review",
  columnDone: false,
  iterationPath: "Fake\\25",
  assignedTo: "Fake Person",
  reviewer: null,
  stateChangedAt: "2026-12-09T14:00:00Z",
  storyPoints: null,
  tags: [],
  url: "https://example.com/1",
  ...overrides,
});

describe("daysInState", () => {
  it("counts whole days since the state changed", () => {
    expect(daysInState(item({}), "2026-12-12T05:00:00Z")).toBe(2);
  });

  it("is 0 within the first day", () => {
    expect(daysInState(item({}), "2026-12-09T20:00:00Z")).toBe(0);
  });

  it("is not tracked outside dev, review, QA and ready to merge", () => {
    expect(daysInState(item({ column: "To-Do" }), "2026-12-12T05:00:00Z")).toBeNull();
    expect(daysInState(item({ column: "Ready to Merge" }), "2026-12-12T05:00:00Z")).toBe(2);
  });

  it("is not tracked without a change date", () => {
    expect(daysInState(item({ stateChangedAt: null }), "2026-12-12T05:00:00Z")).toBeNull();
  });
});

describe("showsReviewer", () => {
  it("only applies in code review", () => {
    expect(showsReviewer(item({}))).toBe(true);
    expect(showsReviewer(item({ column: "In QA" }))).toBe(false);
  });
});

describe("readSprintBoardResult", () => {
  const board = (fields: Record<string, unknown>) => ({
    team: "Fake",
    board: "Stories",
    sprint: { name: "25", path: "Fake\\25", startDate: null, finishDate: null },
    columns: [{ name: "In Code Review", itemLimit: 0 }],
    items: [{ ...item({}), ...fields }],
    fetchedAt: "2026-12-12T00:00:00Z",
  });

  it("reads unresolved review comments when present, null, or missing", () => {
    for (const unresolvedComments of [2, 0, null]) {
      const result = readSprintBoardResult(board({ unresolvedComments }));
      expect(result.kind === "board" && result.board.items[0]?.unresolvedComments).toBe(
        unresolvedComments,
      );
    }
    expect(readSprintBoardResult(board({})).kind).toBe("board");
    expect(readSprintBoardResult(board({ unresolvedComments: "2" })).kind).toBe("error");
  });

  it("reads whether dev approval is needed when true, false, null, or missing", () => {
    for (const needsApproval of [true, false, null]) {
      const result = readSprintBoardResult(board({ needsApproval }));
      expect(result.kind === "board" && result.board.items[0]?.needsApproval).toBe(needsApproval);
    }
    expect(readSprintBoardResult(board({ needsApproval: "yes" })).kind).toBe("error");
  });
});
