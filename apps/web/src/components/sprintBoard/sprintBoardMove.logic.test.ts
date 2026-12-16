import { describe, expect, it, vi } from "vite-plus/test";

import { serviceMap } from "./serviceMap.logic";
import type { SprintBoardData, SprintBoardItem } from "./sprintBoard.logic";
import {
  carryOutDrop,
  carryOutUndo,
  findProjectForService,
  isMovableColumn,
  moveItemToColumn,
  planDrop,
  planThreadAction,
  readMoveResponse,
  restoreItem,
  startWorkMessage,
  threadActionMessage,
  threadActionTitle,
  threadTitleFor,
  type DropEffects,
  type MoveWriteResult,
  type StartCheckResult,
  type StartThreadResult,
} from "./sprintBoardMove.logic";

const item = (overrides: Partial<SprintBoardItem>): SprintBoardItem => ({
  id: 1001,
  title: "[GEE] Fake story about retries",
  type: "User Story",
  state: "To-Do",
  column: "To-Do",
  columnDone: false,
  iterationPath: "Fake\\25",
  assignedTo: "Fake Person",
  reviewer: null,
  stateChangedAt: "2026-12-09T14:00:00Z",
  storyPoints: null,
  tags: [],
  url: "https://example.com/1001",
  ...overrides,
});

const board = (items: ReadonlyArray<SprintBoardItem>): SprintBoardData => ({
  team: "Fake team",
  board: "Stories",
  sprint: { name: "25", path: "Fake\\25", startDate: null, finishDate: null },
  columns: [],
  items,
  fetchedAt: "2026-12-12T05:00:00Z",
});

describe("planDrop", () => {
  it("ignores a drop on the same column", () => {
    expect(planDrop(item({}), "To-Do")).toEqual({ kind: "ignore" });
  });

  it("ignores columns a drop must not touch", () => {
    expect(planDrop(item({}), "Closed")).toEqual({ kind: "ignore" });
    expect(planDrop(item({}), "New")).toEqual({ kind: "ignore" });
    expect(planDrop(item({ column: "Closed" }), "In Dev")).toEqual({ kind: "ignore" });
    expect(isMovableColumn("In QA")).toBe(true);
    expect(isMovableColumn("Closed")).toBe(false);
  });

  it("only writes the move for columns other than In Dev", () => {
    expect(planDrop(item({}), "In Code Review")).toEqual({ kind: "move" });
    expect(planDrop(item({ column: "In Dev" }), "To-Do")).toEqual({ kind: "move" });
  });

  it("starts the matching service's thread when In Dev names one service", () => {
    const plan = planDrop(item({}), "In Dev");
    expect(plan.kind).toBe("move-and-start");
    if (plan.kind === "move-and-start")
      expect(plan.service.name).toBe("XPO-Graph-Execution-Engine");
  });

  it("asks, listing the services named, when the title names several", () => {
    const plan = planDrop(item({ title: "[GEE] Send results to KAS" }), "In Dev");
    expect(plan.kind).toBe("ask");
    if (plan.kind === "ask") {
      expect(plan.reason).toBe("several-matches");
      expect(plan.candidates.map((service) => service.name)).toEqual([
        "XPO-Graph-Execution-Engine",
        "KW-Analytics-Service",
      ]);
      expect(plan.suggested).toBeNull();
    }
  });

  it("asks with every service, suggesting the default, when the title names none", () => {
    const plan = planDrop(item({ title: "Fake story with no service in it" }), "In Dev");
    expect(plan.kind).toBe("ask");
    if (plan.kind === "ask") {
      expect(plan.reason).toBe("no-match");
      expect(plan.candidates).toHaveLength(serviceMap.services.length);
      expect(plan.suggested?.name).toBe(serviceMap.defaultService);
    }
  });
});

describe("board updates", () => {
  const first = item({});
  const other = item({ id: 1002, title: "Other" });

  it("shows only the dropped card in the new column", () => {
    const next = moveItemToColumn(board([first, other]), 1001, "In Dev", "2026-12-12T06:00:00Z");
    expect(next.items.map((entry) => entry.column)).toEqual(["In Dev", "To-Do"]);
    expect(next.items[0]?.stateChangedAt).toBe("2026-12-12T06:00:00Z");
    expect(next.items[1]).toBe(other);
  });

  it("restores the card exactly as it was", () => {
    const moved = moveItemToColumn(board([first, other]), 1001, "In Dev", "2026-12-12T06:00:00Z");
    expect(restoreItem(moved, first).items[0]).toBe(first);
  });
});

describe("what a drop sends", () => {
  it("titles the thread with the story name", () => {
    expect(threadTitleFor(item({ title: "  Fake story  " }))).toBe("Fake story");
  });

  it("runs the start-work skill for the ticket id", () => {
    expect(startWorkMessage(item({ id: 4242 }))).toBe("$start-work 4242");
  });
});

describe("findProjectForService", () => {
  const hub = serviceMap.services[0]!;
  const projects = [
    { id: "a", environmentId: "env-1", workspaceRoot: `${hub.repoPath}/` },
    { id: "b", environmentId: "env-2", workspaceRoot: hub.repoPath },
    { id: "c", environmentId: "env-1", workspaceRoot: "/Fake/Other" },
  ];

  it("finds the project by workspace root on the given environment, ignoring a trailing slash", () => {
    expect(findProjectForService(projects, hub, "env-1")?.id).toBe("a");
    expect(findProjectForService(projects, hub, "env-2")?.id).toBe("b");
  });

  it("finds nothing when there is no project or several", () => {
    expect(findProjectForService(projects, hub, "env-3")).toBeNull();
    expect(
      findProjectForService([...projects, { ...projects[0]!, id: "d" }], hub, "env-1"),
    ).toBeNull();
  });
});

describe("readMoveResponse", () => {
  it("reads success and failure", () => {
    expect(readMoveResponse({ ok: true, id: 1, changed: true })).toEqual({
      kind: "moved",
      changed: true,
    });
    expect(readMoveResponse({ error: "Nope" })).toEqual({ kind: "failed", message: "Nope" });
  });

  it("treats anything else as a failure", () => {
    expect(readMoveResponse({ ok: false }).kind).toBe("failed");
    expect(readMoveResponse(null).kind).toBe("failed");
    expect(readMoveResponse("moved").kind).toBe("failed");
  });
});

describe("carryOutDrop", () => {
  const service = serviceMap.services[1]!;
  const fakeEffects = (
    write: MoveWriteResult = { kind: "moved", changed: true },
    start: StartThreadResult = { kind: "started", threadId: "thread-1" },
    check: StartCheckResult = { kind: "ready" },
  ) => {
    const checkStart = vi.fn<DropEffects["checkStart"]>(() => check);
    const writeMove = vi.fn<DropEffects["writeMove"]>(async () => write);
    const startThread = vi.fn<DropEffects["startThread"]>(async () => start);
    return {
      effects: { checkStart, writeMove, startThread } satisfies DropEffects,
      checkStart,
      writeMove,
      startThread,
    };
  };

  it("writes the move then starts exactly one thread", async () => {
    const { effects, writeMove, startThread } = fakeEffects();
    const outcome = await carryOutDrop(effects, new Set(), item({}), "In Dev", service);
    expect(outcome).toEqual({
      kind: "moved-and-started",
      threadId: "thread-1",
      undo: { id: 1001, column: "To-Do" },
    });
    expect(writeMove).toHaveBeenCalledExactlyOnceWith(1001, "In Dev");
    expect(startThread).toHaveBeenCalledTimes(1);
    expect(startThread).toHaveBeenCalledWith({ item: item({}), service });
  });

  it("writes nothing when no thread could start, such as a service with no project", async () => {
    const { effects, writeMove, startThread } = fakeEffects(undefined, undefined, {
      kind: "blocked",
      message: "No project",
    });
    const outcome = await carryOutDrop(effects, new Set(), item({}), "In Dev", service);
    expect(outcome).toEqual({ kind: "blocked", message: "No project" });
    expect(writeMove).not.toHaveBeenCalled();
    expect(startThread).not.toHaveBeenCalled();
  });

  it("does not check for a thread on a move that starts none", async () => {
    const { effects, checkStart } = fakeEffects();
    await carryOutDrop(effects, new Set(), item({}), "In QA", null);
    expect(checkStart).not.toHaveBeenCalled();
  });

  it("starts no thread for a move that is not into In Dev", async () => {
    const { effects, startThread } = fakeEffects();
    const outcome = await carryOutDrop(effects, new Set(), item({}), "In QA", null);
    expect(outcome.kind).toBe("moved");
    expect(startThread).not.toHaveBeenCalled();
  });

  it("starts no thread when ADO refuses the move", async () => {
    const { effects, startThread } = fakeEffects({ kind: "failed", message: "Refused" });
    const outcome = await carryOutDrop(effects, new Set(), item({}), "In Dev", service);
    expect(outcome).toEqual({ kind: "move-failed", message: "Refused" });
    expect(startThread).not.toHaveBeenCalled();
  });

  it("keeps the move and reports it when the thread cannot start", async () => {
    const { effects } = fakeEffects(undefined, { kind: "failed", message: "No model" });
    const outcome = await carryOutDrop(effects, new Set(), item({}), "In Dev", service);
    expect(outcome).toEqual({
      kind: "moved-but-no-thread",
      message: "No model",
      undo: { id: 1001, column: "To-Do" },
    });
  });

  it("ignores a second drop of the same card while the first is in flight", async () => {
    const inFlight = new Set<number>();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { effects, writeMove, startThread } = fakeEffects();
    writeMove.mockImplementationOnce(async () => {
      await gate;
      return { kind: "moved", changed: true };
    });
    const first = carryOutDrop(effects, inFlight, item({}), "In Dev", service);
    const second = await carryOutDrop(effects, inFlight, item({}), "In Dev", service);
    expect(second).toEqual({ kind: "busy" });
    release();
    expect((await first).kind).toBe("moved-and-started");
    expect(writeMove).toHaveBeenCalledTimes(1);
    expect(startThread).toHaveBeenCalledTimes(1);
    expect(inFlight.size).toBe(0);
  });

  it("lets the card be dropped again after a failure", async () => {
    const inFlight = new Set<number>();
    const failing = fakeEffects({ kind: "failed", message: "Refused" });
    await carryOutDrop(failing.effects, inFlight, item({}), "In Dev", service);
    expect(inFlight.size).toBe(0);
  });
});

describe("carryOutUndo", () => {
  it("moves the card back and starts or stops no thread", async () => {
    const writeMove = vi.fn<DropEffects["writeMove"]>(async () => ({
      kind: "moved",
      changed: true,
    }));
    const result = await carryOutUndo({ writeMove }, { id: 1001, column: "To-Do" });
    expect(result.kind).toBe("moved");
    expect(writeMove).toHaveBeenCalledExactlyOnceWith(1001, "To-Do");
  });
});

describe("review and feedback threads", () => {
  it("starts with the skill on its own first line, then states the read-only rules", () => {
    const review = threadActionMessage("review", { id: 1631169 });
    const feedback = threadActionMessage("feedback", { id: 1633547 });
    expect(review.split("\n")[0]).toBe("$review-ticket 1631169");
    expect(feedback.split("\n")[0]).toBe("$analyze-pr-feedback 1633547");
    // Nothing a review or feedback thread does may reach the pull request.
    expect(review).toContain("Never post to the pull request");
    expect(review).toContain("ado-request-changes-pr.sh");
    expect(feedback).toContain("Do not reply to or resolve");
    expect(feedback).toContain("I decide what gets fixed");
  });

  it("titles the thread so the sidebar tells it from the work thread", () => {
    expect(threadActionTitle("review", item({ title: " Fake story " }))).toBe("Review: Fake story");
    expect(threadActionTitle("feedback", item({ title: "Fake story" }))).toBe(
      "Feedback: Fake story",
    );
  });

  it("is sure of the project only when the title names one service", () => {
    const named = planThreadAction({ title: "[GEE] Fake story" });
    expect(named.certain).toBe(true);
    expect(named.candidates.map((service) => service.name)).toEqual(["XPO-Graph-Execution-Engine"]);
    const unnamed = planThreadAction({ title: "Fake story" });
    expect(unnamed.certain).toBe(false);
    expect(unnamed.candidates).toHaveLength(serviceMap.services.length);
    expect(unnamed.suggested?.name).toBe(serviceMap.defaultService);
    const several = planThreadAction({ title: "[GEE] and [Hub] fake story" });
    expect(several.certain).toBe(false);
    expect(several.suggested).toBeNull();
  });
});
