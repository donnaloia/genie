import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ModelSelection, ScopedThreadRef } from "@t3tools/contracts";
import { msg, useGT } from "gt-react";

import { m } from "~/i18n/messages";
import { newMessageId, newThreadId } from "~/lib/utils";
import { useProjects, useThreadShell } from "~/state/entities";
import { readEnvironmentProviders, usePrimaryEnvironmentId } from "~/state/environments";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

import { serviceMap } from "../sprintBoard/serviceMap.logic";
import { findProjectForService } from "../sprintBoard/sprintBoardMove.logic";
import { editRequestMessage, editThreadTitle, type LibraryEntry } from "./aiLibrary.logic";

/** The model edits run on. */
export const EDIT_MODEL = "claude-sonnet-5-5";

/**
 * Every tool call in an edit thread waits for approval. The agent is told to use none, and the
 * message holds the whole file, so a well-behaved run never asks.
 */
const EDIT_RUNTIME_MODE = "approval-required" as const;

export type StartEditResult =
  | { readonly kind: "started"; readonly threadId: string }
  | { readonly kind: "failed"; readonly message: string };

/**
 * Starts one visible thread that is asked to rewrite a single library file. The thread lives under
 * the default service's project; it needs a project but touches nothing in it.
 */
export function useStartEditThread() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });

  return async (input: {
    readonly entry: LibraryEntry;
    readonly content: string;
    readonly request: string;
  }): Promise<StartEditResult> => {
    if (environmentId === null)
      return { kind: "failed", message: gt`No environment is connected.` };
    const service = serviceMap.services.find(({ name }) => name === serviceMap.defaultService);
    const project = service ? findProjectForService(projects, service, environmentId) : null;
    if (project === null) {
      return {
        kind: "failed",
        message: gt`There is no T3 project for ${{ service: serviceMap.defaultService }} in this app, and edit threads start under it.`,
      };
    }
    const provider = (readEnvironmentProviders(environmentId) ?? []).find(
      (candidate) => candidate.enabled && candidate.models.some(({ slug }) => slug === EDIT_MODEL),
    );
    if (provider === undefined) {
      return {
        kind: "failed",
        message: gt`No connected provider offers Sonnet 5.5, which edits run on.`,
      };
    }
    const modelSelection = { instanceId: provider.instanceId, model: EDIT_MODEL } as ModelSelection;
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: editRequestMessage(input.entry, input.content, input.request),
          attachments: [],
        },
        modelSelection,
        runtimeMode: EDIT_RUNTIME_MODE,
        interactionMode: "default",
        bootstrap: {
          createThread: {
            projectId: project.id,
            title: editThreadTitle(input.entry),
            modelSelection,
            runtimeMode: EDIT_RUNTIME_MODE,
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdAt,
          },
        },
        createdAt,
      },
    });
    if (result._tag === "Failure") {
      return {
        kind: "failed",
        message:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          m(msg("The edit thread did not start.")),
      };
    }
    return { kind: "started", threadId };
  };
}

/** The status of the latest run of an edit thread, or null before it has one. */
export function useEditRunStatus(threadId: string | null): string | null {
  const environmentId = usePrimaryEnvironmentId();
  const ref =
    environmentId !== null && threadId !== null
      ? ({ environmentId, threadId } as ScopedThreadRef)
      : null;
  return useThreadShell(ref)?.latestRun?.status ?? null;
}
