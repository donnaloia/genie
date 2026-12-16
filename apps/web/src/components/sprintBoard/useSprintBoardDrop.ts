import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ScopedProjectRef,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { msg } from "gt-react";
import { useRef, useState } from "react";
import { useGT } from "gt-react";

import { m } from "~/i18n/messages";
import { newMessageId, newThreadId } from "~/lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";
import { readProject, useProjects } from "~/state/entities";
import {
  readEnvironment,
  readEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { toastManager } from "~/components/ui/toast";
import { stackedThreadToast } from "~/components/ui/toastHelpers";

import type { Service } from "./serviceMap.logic";
import { fetchSprintBoardApi } from "./sprintBoardFetch";
import type { SprintBoardData, SprintBoardItem } from "./sprintBoard.logic";
import {
  carryOutDrop,
  carryOutUndo,
  findProjectForService,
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
  type DropPlan,
  type MoveWriteResult,
  type StartCheckResult,
  type StartThreadResult,
  type ThreadAction,
  type ThreadActionPlan,
  type UndoMove,
} from "./sprintBoardMove.logic";

/**
 * Permission mode for threads the board starts: every tool call waits for approval. Chosen over
 * the app default (full access) because a drop starts an agent nobody is watching yet.
 */
const START_WORK_RUNTIME_MODE = "approval-required" as const;

/** Writes one card move to Azure DevOps through this environment's server. */
async function writeSprintBoardMove(id: number, column: string): Promise<MoveWriteResult> {
  try {
    const response = await fetchSprintBoardApi("/api/sprint-board/move", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, column }),
    });
    return readMoveResponse(await response.json());
  } catch (error) {
    return {
      kind: "failed",
      message: error instanceof Error ? error.message : m(msg("The move failed.")),
    };
  }
}

/** The model a new thread in this project would start with: the project's default, else the app's. */
function resolveStartModelSelection(projectRef: ScopedProjectRef): ModelSelection | null {
  const project = readProject(projectRef);
  const settings = readEnvironment(projectRef.environmentId)?.serverConfig?.settings;
  const providers = readEnvironmentProviders(projectRef.environmentId) ?? [];
  const defaultSelection = settings
    ? resolveProjectSettings(settings, projectRef.projectId, project ?? undefined).settings
        .defaultModelSelection
    : (project?.defaultModelSelection ?? null);
  const resolution = resolveNewThreadModelSelection({
    defaultSelection:
      defaultSelection ??
      (settings
        ? resolveProjectDefaultProviderModelSelection(providers, settings, projectRef.projectId)
        : null),
    fallbackSelection: settings?.fallbackModelSelection ?? null,
    providers,
    ...(settings ? { settings } : {}),
    projectId: projectRef.projectId,
    now: Date.now(),
  });
  // The resolver's selection is the configured default, else the first ready provider's model, or the
  // fallback model when the default is out of usage. The composer would pick the same on a new thread.
  return resolution.selection ?? null;
}

/** A drop waiting for the user to pick a project. Nothing has been written for it yet. */
export interface PendingServicePick {
  readonly item: SprintBoardItem;
  readonly column: string;
  readonly plan: Extract<DropPlan, { kind: "ask" }>;
}

/** A review or feedback thread waiting for the user's go-ahead. Nothing has started or been written. */
export interface PendingThreadAction {
  readonly kind: ThreadAction;
  readonly item: SprintBoardItem;
  readonly plan: ThreadActionPlan;
}

interface Input {
  readonly board: SprintBoardData | null;
  readonly updateBoard: (change: (board: SprintBoardData) => SprintBoardData) => void;
  readonly refresh: () => void;
  /** Called when an agent thread starts that will change the ticket in ADO. */
  readonly watchSoon: () => void;
}

/**
 * Drag and drop on the sprint board. A drop is written to ADO, and a drop into In Dev also starts
 * one `start-work` thread under the project of the service the title names. A title that names no
 * service or several asks first. Undo moves the card back and leaves any thread alone.
 */
export function useSprintBoardDrop({ board, updateBoard, refresh, watchSoon }: Input) {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const inFlight = useRef(new Set<number>());
  const [movingIds, setMovingIds] = useState<ReadonlySet<number>>(new Set());
  const [pick, setPick] = useState<PendingServicePick | null>(null);
  const [actionPick, setActionPick] = useState<PendingThreadAction | null>(null);
  const actionsInFlight = useRef(new Set<string>());

  /** Finds the project and model a thread for this service would use, or says what is missing. */
  const prepareStart = (
    service: Service,
  ):
    | { readonly ok: true; readonly projectId: ProjectId; readonly modelSelection: ModelSelection }
    | { readonly ok: false; readonly message: string } => {
    if (environmentId === null) return { ok: false, message: gt`No environment is connected.` };
    const project = findProjectForService(projects, service, environmentId);
    if (project === null) {
      return {
        ok: false,
        message: gt`There is no T3 project for ${{ service: service.name }} in this app. Run the setup script against it first.`,
      };
    }
    const modelSelection = resolveStartModelSelection({
      environmentId: environmentId as EnvironmentId,
      projectId: project.id,
    });
    if (modelSelection === null) {
      return {
        ok: false,
        message: gt`No default model is configured for ${{ project: project.title }}.`,
      };
    }
    return { ok: true, projectId: project.id, modelSelection };
  };

  const checkStart = (service: Service): StartCheckResult => {
    const prepared = prepareStart(service);
    return prepared.ok ? { kind: "ready" } : { kind: "blocked", message: prepared.message };
  };

  /** Starts one thread whose first message is `message`, under the project of `service`. */
  const startThreadWith = async ({
    service,
    message,
    title,
  }: {
    readonly service: Service;
    readonly message: string;
    readonly title: string;
  }): Promise<StartThreadResult> => {
    const prepared = prepareStart(service);
    if (!prepared.ok) return { kind: "failed", message: prepared.message };
    const { projectId, modelSelection } = prepared;
    if (environmentId === null)
      return { kind: "failed", message: gt`No environment is connected.` };
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    // No titleSeed: that would let the first message rename the thread. The title stays as given.
    // No worktree: the skill works in the project folder.
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: message,
          attachments: [],
        },
        modelSelection,
        runtimeMode: START_WORK_RUNTIME_MODE,
        interactionMode: "default",
        bootstrap: {
          createThread: {
            projectId,
            title,
            modelSelection,
            runtimeMode: START_WORK_RUNTIME_MODE,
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
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`The thread did not start.`,
      };
    }
    return { kind: "started", threadId };
  };

  const startThread = ({
    item,
    service,
  }: {
    readonly item: SprintBoardItem;
    readonly service: Service;
  }): Promise<StartThreadResult> =>
    startThreadWith({ service, message: startWorkMessage(item), title: threadTitleFor(item) });

  const effects: DropEffects = { checkStart, writeMove: writeSprintBoardMove, startThread };

  const undo = async (move: UndoMove, original: SprintBoardItem) => {
    const result = await carryOutUndo(effects, move);
    if (result.kind === "failed") {
      toastManager.add({
        type: "error",
        title: gt`Could not move the card back`,
        description: result.message,
      });
      return;
    }
    updateBoard((current) => restoreItem(current, original));
    toastManager.add({
      type: "info",
      title: gt`Moved back to ${{ column: move.column }}`,
      description: gt`Any thread it started was left in place.`,
    });
    refresh();
  };

  const run = async (item: SprintBoardItem, column: string, service: Service | null) => {
    if (inFlight.current.has(item.id)) return;
    setMovingIds((current) => new Set(current).add(item.id));
    updateBoard((current) => moveItemToColumn(current, item.id, column, new Date().toISOString()));
    const outcome = await carryOutDrop(effects, inFlight.current, item, column, service);
    setMovingIds((current) => {
      const next = new Set(current);
      next.delete(item.id);
      return next;
    });
    if (outcome.kind === "busy") return;
    if (outcome.kind === "blocked") {
      updateBoard((current) => restoreItem(current, item));
      toastManager.add({
        type: "error",
        title: gt`Ticket ${{ id: item.id }} was not moved`,
        description: outcome.message,
        timeout: 0,
      });
      return;
    }
    if (outcome.kind === "move-failed") {
      updateBoard((current) => restoreItem(current, item));
      toastManager.add({
        type: "error",
        title: gt`Could not move ticket ${{ id: item.id }}`,
        description: outcome.message,
      });
      return;
    }
    const undoAction = {
      children: gt`Undo`,
      onClick: () => void undo(outcome.undo, item),
    };
    if (outcome.kind === "moved-and-started") {
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: gt`Started work on ${{ id: item.id }}`,
          description: gt`Moved to ${{ column }}. The thread is in the sidebar under ${{ service: service?.projectName ?? "" }}.`,
          timeout: 15_000,
          actionProps: undoAction,
        }),
      );
    } else if (outcome.kind === "moved-but-no-thread") {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: gt`Moved ${{ id: item.id }}, but no thread started`,
          description: outcome.message,
          timeout: 0,
          actionProps: undoAction,
        }),
      );
    } else {
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: gt`Moved ${{ id: item.id }} to ${{ column }}`,
          timeout: 10_000,
          actionProps: undoAction,
        }),
      );
    }
    refresh();
  };

  /** A card was dropped on a column. */
  const drop = (id: number, column: string) => {
    const item = board?.items.find((candidate) => candidate.id === id);
    if (item === undefined) return;
    const plan = planDrop(item, column);
    switch (plan.kind) {
      case "ignore":
        return;
      case "move":
        void run(item, column, null);
        return;
      case "move-and-start":
        void run(item, column, plan.service);
        return;
      case "ask":
        setPick({ item, column, plan });
        return;
    }
  };

  const choose = (service: Service) => {
    if (pick === null) return;
    const { item, column } = pick;
    setPick(null);
    void run(item, column, service);
  };

  /** The user clicked the reviewer line or the comment count. They confirm before anything starts. */
  const requestAction = (kind: ThreadAction, item: SprintBoardItem) =>
    setActionPick({ kind, item, plan: planThreadAction(item) });

  const confirmAction = async (service: Service) => {
    if (actionPick === null) return;
    const { kind, item } = actionPick;
    setActionPick(null);
    const key = `${kind}:${item.id}`;
    if (actionsInFlight.current.has(key)) return;
    actionsInFlight.current.add(key);
    try {
      const result = await startThreadWith({
        service,
        message: threadActionMessage(kind, item),
        title: threadActionTitle(kind, item),
      });
      if (result.kind === "failed") {
        toastManager.add({
          type: "error",
          title:
            kind === "review"
              ? gt`Could not start the review of ${{ id: item.id }}`
              : gt`Could not start the feedback read for ${{ id: item.id }}`,
          description: result.message,
          timeout: 0,
        });
        return;
      }
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title:
            kind === "review"
              ? gt`Started a review of ${{ id: item.id }}`
              : gt`Reading the feedback on ${{ id: item.id }}`,
          description: gt`The thread is in the sidebar under ${{ service: service.projectName }}. Nothing is posted to the pull request.`,
          timeout: 15_000,
        }),
      );
      // A review assigns the Documentation Owner once the agent runs its first step.
      watchSoon();
    } finally {
      actionsInFlight.current.delete(key);
    }
  };

  return {
    drop,
    pick,
    choose,
    cancelPick: () => setPick(null),
    movingIds,
    requestAction,
    actionPick,
    confirmAction: (service: Service) => void confirmAction(service),
    cancelAction: () => setActionPick(null),
  };
}
