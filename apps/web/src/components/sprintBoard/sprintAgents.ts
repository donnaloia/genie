import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  resolveThreadListStatus,
  type ThreadListStatusInput,
} from "@t3tools/client-runtime/state/thread-status";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export const isSprintLinks = Schema.is(
  Schema.Array(
    Schema.Struct({
      threadId: Schema.String,
      ticketId: Schema.Number,
      needsInput: Schema.Boolean,
    }),
  ),
);

export type SprintLink = {
  readonly threadId: string;
  readonly ticketId: number;
  readonly needsInput: boolean;
};
export type SprintAgent = ScopedThreadRef & {
  readonly status: "approval" | "input" | "working" | "idle";
};

export function agentStatus(
  thread: ThreadListStatusInput &
    Pick<EnvironmentThreadShell, "runningSubagentCount" | "hasActionableProposedPlan">,
  questionnaire: boolean,
): SprintAgent["status"] {
  const status = resolveThreadListStatus(thread);
  if (status === "approval") return "approval";
  if (status === "input" || thread.hasActionableProposedPlan) return "input";
  if (status === "working" || status === "preparing") return "working";
  if (questionnaire) return "input";
  if ((thread.runningSubagentCount ?? 0) > 0 || thread.pendingBackgroundTasks?.length)
    return "working";
  return "idle";
}

const priority = { approval: 3, input: 2, working: 1, idle: 0 };

/**
 * A thread's own status, raised by any thread started from it. A parent that is idle while a child
 * thread works or waits on you still counts as active.
 */
function statusWithDescendants(
  thread: EnvironmentThreadShell,
  questionnaire: boolean,
  childrenOf: ReadonlyMap<string, readonly EnvironmentThreadShell[]>,
  seen: Set<string>,
): SprintAgent["status"] {
  let status = agentStatus(thread, questionnaire);
  const key = `${thread.environmentId}:${thread.id}`;
  if (seen.has(key)) return status;
  seen.add(key);
  for (const child of childrenOf.get(key) ?? []) {
    const childStatus = statusWithDescendants(child, false, childrenOf, seen);
    if (priority[childStatus] > priority[status]) status = childStatus;
  }
  return status;
}

/**
 * Which tickets have an agent that is working or waiting on you. A ticket whose threads are all
 * idle gets no entry: the board shows only whether something is running.
 */
export function sprintAgents(
  threads: readonly EnvironmentThreadShell[],
  links: readonly SprintLink[],
) {
  const agents = new Map<number, SprintAgent & { updatedAt: string }>();
  const byThread = new Map(links.map((link) => [link.threadId, link]));
  const childrenOf = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of threads) {
    const parent = thread.lineage.parentThreadId;
    if (!parent) continue;
    const key = `${thread.environmentId}:${parent}`;
    childrenOf.set(key, [...(childrenOf.get(key) ?? []), thread]);
  }
  for (const thread of threads) {
    const link = byThread.get(thread.id);
    if (!link) continue;
    const status = statusWithDescendants(
      thread,
      link.needsInput && thread.latestRun?.status === "completed",
      childrenOf,
      new Set(),
    );
    if (status === "idle") continue;
    const current = agents.get(link.ticketId);
    // Multiple drops may have started separate threads. Never bury a pending approval.
    if (
      current &&
      (priority[current.status] > priority[status] ||
        (current.status === status && current.updatedAt >= thread.updatedAt))
    )
      continue;
    agents.set(link.ticketId, {
      environmentId: thread.environmentId,
      threadId: thread.id,
      updatedAt: thread.updatedAt,
      status,
    });
  }
  return agents;
}
