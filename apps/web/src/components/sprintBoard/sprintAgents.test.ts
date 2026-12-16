import { questionnaireChoices } from "@t3tools/shared/questionnaire";
import { describe, expect, it } from "vite-plus/test";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { agentStatus, sprintAgents } from "./sprintAgents";

const idle = {
  hasPendingUserInput: false,
  hasPendingApprovals: false,
  hasActionableProposedPlan: false,
  runtime: null,
};

describe("agent indicator", () => {
  it("does not infer work or questions from idle threads", () => {
    expect(agentStatus(idle, false)).toBe("idle");
    expect(agentStatus(idle, true)).toBe("input");
    expect(agentStatus({ ...idle, hasActionableProposedPlan: true }, false)).toBe("input");
  });
  it("surfaces approval and input before running work, including child requests", () => {
    const working = { ...idle, remoteWorking: true };
    expect(agentStatus(working, false)).toBe("working");
    expect(agentStatus({ ...idle, runningSubagentCount: 1 }, false)).toBe("working");
    expect(agentStatus({ ...working, hasPendingApprovals: true }, true)).toBe("approval");
    expect(agentStatus({ ...working, hasPendingUserInput: true }, false)).toBe("input");
    expect(agentStatus({ ...working, pendingSubagentRequest: "approval" }, false)).toBe("approval");
    expect(agentStatus({ ...working, pendingSubagentRequest: "user_input" }, false)).toBe("input");
  });
});

const thread = (id: string, extra: Record<string, unknown> = {}, parentThreadId?: string) =>
  ({
    ...idle,
    id,
    environmentId: "local",
    updatedAt: "2026-12-15T00:00:00Z",
    latestRun: null,
    lineage: { parentThreadId },
    ...extra,
  }) as unknown as EnvironmentThreadShell;

const link = { threadId: "parent", ticketId: 7, needsInput: false };

describe("ticket agents", () => {
  it("shows nothing for a ticket whose threads are all idle", () => {
    expect(sprintAgents([thread("parent")], [link]).size).toBe(0);
  });
  it("counts a working child thread when the linked thread is idle", () => {
    const agents = sprintAgents(
      [thread("parent"), thread("child", { remoteWorking: true }, "parent")],
      [link],
    );
    expect(agents.get(7)?.status).toBe("working");
    expect(agents.get(7)?.threadId).toBe("parent");
  });
  it("counts a grandchild, and a child waiting on approval outranks working", () => {
    const deep = sprintAgents(
      [
        thread("parent"),
        thread("child", {}, "parent"),
        thread("grandchild", { remoteWorking: true }, "child"),
      ],
      [link],
    );
    expect(deep.get(7)?.status).toBe("working");
    const waiting = sprintAgents(
      [
        thread("parent", { remoteWorking: true }),
        thread("child", { hasPendingApprovals: true }, "parent"),
      ],
      [link],
    );
    expect(waiting.get(7)?.status).toBe("approval");
  });
  it("ignores threads that are not linked to a ticket", () => {
    expect(sprintAgents([thread("other", { remoteWorking: true })], [link]).size).toBe(0);
  });
});

it("accepts only explicit terminal decision blocks with consecutive choices", () => {
  const block = "**Decision needed:** What next?\n\n1. Revise\n2. Stop";
  expect(questionnaireChoices(`Summary\n\n${block}\n`)).toEqual(["1. Revise", "2. Stop"]);
  expect(questionnaireChoices("What next?\n1. Revise\n2. Stop")).toEqual([]);
  expect(questionnaireChoices(`${block}\nAlready done`)).toEqual([]);
  expect(questionnaireChoices(block.replace("2.", "3."))).toEqual([]);
  expect(questionnaireChoices(`\`\`\`\n${block}\n\`\`\``)).toEqual([]);
});
