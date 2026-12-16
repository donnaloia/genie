import { useEffect, useState } from "react";
import { useThreadShells } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { isSprintLinks, sprintAgents, type SprintLink } from "./sprintAgents";
import { fetchSprintBoardApi } from "./sprintBoardFetch";

export function useSprintAgents(fetchedAt: string) {
  const primary = usePrimaryEnvironmentId();
  const threads = useThreadShells().filter(
    (thread) => thread.environmentId === primary && !thread.archivedAt,
  );
  const [links, setLinks] = useState<readonly SprintLink[]>([]);
  // Shell events handle native approvals and running state live. Only recheck the
  // local message index on turn boundaries, not on every token or every ADO move.
  const revision = threads
    .map(
      ({ id, latestRun, latestUserMessageAt }) =>
        `${id}:${latestRun?.runId}:${latestRun?.status}:${latestRun?.completedAt}:${latestUserMessageAt}`,
    )
    .sort()
    .join("|");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sync board links with persisted turns
  useEffect(() => {
    if (!primary || !revision || !fetchedAt) return;
    const controller = new AbortController();
    const { signal } = controller;
    void fetchSprintBoardApi("/api/sprint-board/threads", { signal })
      .then(async (response) => {
        const result: unknown = response.ok ? await response.json() : [];
        if (!signal.aborted) setLinks(isSprintLinks(result) ? result : []);
      })
      .catch(() => {
        if (!signal.aborted) setLinks([]);
      });
    return () => controller.abort();
  }, [primary, revision, fetchedAt]);
  return sprintAgents(threads, links);
}
