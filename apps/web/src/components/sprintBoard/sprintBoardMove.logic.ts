import * as Schema from "effect/Schema";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";

import { matchService, serviceMap, type Service, type ServiceMap } from "./serviceMap.logic";
import type { SprintBoardData, SprintBoardItem } from "./sprintBoard.logic";

/** The column whose drops start an agent. */
export const IN_DEV_COLUMN = "In Dev";

/**
 * Columns a card can be dragged from and dropped on. New and Closed are left out on purpose:
 * a drop should never close a ticket or send it back to the backlog, and the server refuses both.
 */
export const MOVABLE_COLUMNS: ReadonlySet<string> = new Set([
  "To-Do",
  "In Dev",
  "In Code Review",
  "In QA",
  "Ready to Merge",
]);

export const isMovableColumn = (column: string): boolean => MOVABLE_COLUMNS.has(column);

/** What a drop should do. Nothing is written until the plan says so. */
export type DropPlan =
  /** Same column, an unmovable column, or a card that is already being moved. */
  | { readonly kind: "ignore" }
  /** Write the move to ADO and start nothing. */
  | { readonly kind: "move" }
  /** In Dev, and the title names exactly one service: write the move and start its thread. */
  | { readonly kind: "move-and-start"; readonly service: Service }
  /**
   * In Dev, and the title names no service or several: ask which project, then write the move and
   * start the thread. Cancelling the picker leaves the card and ADO as they were.
   */
  | {
      readonly kind: "ask";
      readonly reason: "no-match" | "several-matches";
      readonly candidates: ReadonlyArray<Service>;
      readonly suggested: Service | null;
    };

export function planDrop(
  item: SprintBoardItem,
  targetColumn: string,
  map: ServiceMap = serviceMap,
): DropPlan {
  if (item.column === targetColumn) return { kind: "ignore" };
  if (!isMovableColumn(item.column) || !isMovableColumn(targetColumn)) return { kind: "ignore" };
  if (targetColumn !== IN_DEV_COLUMN) return { kind: "move" };

  const match = matchService(item.title, map);
  switch (match.kind) {
    case "match":
      return { kind: "move-and-start", service: match.service };
    case "ambiguous":
      return {
        kind: "ask",
        reason: "several-matches",
        candidates: match.services,
        suggested: null,
      };
    case "default":
      // The map's default is only a suggestion. A title that names nothing is not a KW-Hub ticket
      // just because most are, so the user decides.
      return {
        kind: "ask",
        reason: "no-match",
        candidates: map.services,
        suggested: match.service,
      };
  }
}

/** The board with one card shown in another column, before ADO has confirmed anything. */
export function moveItemToColumn(
  board: SprintBoardData,
  id: number,
  column: string,
  now: string,
): SprintBoardData {
  return {
    ...board,
    items: board.items.map((item) =>
      item.id === id ? { ...item, column, stateChangedAt: now } : item,
    ),
  };
}

/** The card as it was, for an undo or a failed write. */
export function restoreItem(board: SprintBoardData, original: SprintBoardItem): SprintBoardData {
  return {
    ...board,
    items: board.items.map((item) => (item.id === original.id ? original : item)),
  };
}

/** The title of the thread: the story name as the board shows it. */
export const threadTitleFor = (item: SprintBoardItem): string => item.title.trim();

/** The first message of the thread: the `start-work` skill, for this ticket. */
export const startWorkMessage = (item: Pick<SprintBoardItem, "id">): string =>
  `$start-work ${item.id}`;

/** The two things a card can start besides work: a code review, and a read of review feedback. */
export type ThreadAction = "review" | "feedback";

/** Review rules sent with the first message. The skills enforce them too; this states them in the thread. */
const REVIEW_RULES = [
  "Rules for this thread:",
  "- Never post to the pull request: no comments, replies, votes, approvals or thread changes. Do not run ado-approve-pr.sh or ado-request-changes-pr.sh.",
  "- Give me your findings here instead. I will read them and decide what, if anything, gets posted.",
  "- At the final step, offer only: continue reviewing, or draft the comments here for me to review.",
];
const FEEDBACK_RULES = [
  "Rules for this thread:",
  "- Read only. Do not reply to or resolve any comment, do not vote, and do not change any code.",
  "- Give me your analysis of each unresolved comment here. Reviewer feedback is sometimes an observation rather than a defect, so say which it is and why.",
  "- I decide what gets fixed. Ask me before changing anything.",
];

/**
 * The first message of a review or feedback thread. The first line is the skill, which is how the
 * board finds the thread again; the rules follow.
 */
export const threadActionMessage = (
  action: ThreadAction,
  item: Pick<SprintBoardItem, "id">,
): string =>
  action === "review"
    ? [`$review-ticket ${item.id}`, "", ...REVIEW_RULES].join("\n")
    : [`$analyze-pr-feedback ${item.id}`, "", ...FEEDBACK_RULES].join("\n");

/** Thread title for an action, so the sidebar tells it apart from the work thread. */
export const threadActionTitle = (action: ThreadAction, item: SprintBoardItem): string =>
  `${action === "review" ? "Review" : "Feedback"}: ${threadTitleFor(item)}`;

/** The projects a review or feedback thread could start in; the user confirms either way. */
export interface ThreadActionPlan {
  readonly candidates: ReadonlyArray<Service>;
  /** The service the title names (or the map's default), preselected for the user. */
  readonly suggested: Service | null;
  /** True when the title names exactly one service. */
  readonly certain: boolean;
}

export function planThreadAction(
  item: Pick<SprintBoardItem, "title">,
  map: ServiceMap = serviceMap,
): ThreadActionPlan {
  const match = matchService(item.title, map);
  switch (match.kind) {
    case "match":
      return { candidates: [match.service], suggested: match.service, certain: true };
    case "ambiguous":
      return { candidates: match.services, suggested: null, certain: false };
    case "default":
      return { candidates: map.services, suggested: match.service, certain: false };
  }
}

const normalizePath = (path: string): string => path.replace(/[\\/]+$/, "");

/** The T3 project whose workspace root is the service's repository, if there is exactly one. */
export function findProjectForService<
  Project extends { readonly workspaceRoot: string; readonly environmentId: string },
>(
  projects: ReadonlyArray<Project>,
  service: Pick<Service, "repoPath">,
  environmentId: string,
): Project | null {
  const wanted = normalizePath(service.repoPath);
  const found = projects.filter(
    (project) =>
      project.environmentId === environmentId && normalizePath(project.workspaceRoot) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

const MoveResponse = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), changed: Schema.Boolean }),
  Schema.Struct({ error: Schema.String }),
]);
const decodeMoveResponse = Schema.decodeUnknownSync(MoveResponse);

export type MoveWriteResult =
  | { readonly kind: "moved"; readonly changed: boolean }
  | { readonly kind: "failed"; readonly message: string };

/** Reads the server's answer to a move. Anything unexpected is a failure, never a success. */
export function readMoveResponse(value: unknown): MoveWriteResult {
  try {
    const response = decodeMoveResponse(value);
    if ("error" in response) return { kind: "failed", message: response.error };
    return { kind: "moved", changed: response.changed };
  } catch {
    return { kind: "failed", message: m(msg("The move response was not in the expected shape.")) };
  }
}

export type StartCheckResult =
  | { readonly kind: "ready" }
  | { readonly kind: "blocked"; readonly message: string };

export type StartThreadResult =
  | { readonly kind: "started"; readonly threadId: string }
  | { readonly kind: "failed"; readonly message: string };

/** The two side effects of a drop, so tests can stand in for ADO and for T3. */
export interface DropEffects {
  /** Whether a thread can start for this service (project and model exist). Writes nothing. */
  readonly checkStart: (service: Service) => StartCheckResult;
  readonly writeMove: (id: number, column: string) => Promise<MoveWriteResult>;
  readonly startThread: (input: {
    readonly item: SprintBoardItem;
    readonly service: Service;
  }) => Promise<StartThreadResult>;
}

export type DropOutcome =
  | { readonly kind: "busy" }
  /** A thread could not start, so nothing was written to ADO. */
  | { readonly kind: "blocked"; readonly message: string }
  | { readonly kind: "move-failed"; readonly message: string }
  | { readonly kind: "moved"; readonly undo: UndoMove }
  | { readonly kind: "moved-and-started"; readonly threadId: string; readonly undo: UndoMove }
  | { readonly kind: "moved-but-no-thread"; readonly message: string; readonly undo: UndoMove };

/** What undoing a move means: the card goes back. The thread is never touched. */
export interface UndoMove {
  readonly id: number;
  readonly column: string;
}

/**
 * Checks a thread can start, writes the move, then starts the thread. Nothing is written when the
 * check fails. The thread starts only after ADO accepted the move, at most once per call, and never while another drop of the same card is in flight.
 */
export async function carryOutDrop(
  effects: DropEffects,
  inFlight: Set<number>,
  item: SprintBoardItem,
  targetColumn: string,
  service: Service | null,
): Promise<DropOutcome> {
  if (inFlight.has(item.id)) return { kind: "busy" };
  inFlight.add(item.id);
  try {
    // Look before writing: a ticket must not move to In Dev when its thread cannot start.
    if (service !== null) {
      const check = effects.checkStart(service);
      if (check.kind === "blocked") return { kind: "blocked", message: check.message };
    }
    const undo: UndoMove = { id: item.id, column: item.column };
    const written = await effects.writeMove(item.id, targetColumn);
    if (written.kind === "failed") return { kind: "move-failed", message: written.message };
    if (service === null) return { kind: "moved", undo };
    const started = await effects.startThread({ item, service });
    if (started.kind === "failed") {
      return { kind: "moved-but-no-thread", message: started.message, undo };
    }
    return { kind: "moved-and-started", threadId: started.threadId, undo };
  } finally {
    inFlight.delete(item.id);
  }
}

/** Undo puts the card back in ADO. It never deletes or stops the thread a drop started. */
export async function carryOutUndo(
  effects: Pick<DropEffects, "writeMove">,
  undo: UndoMove,
): Promise<MoveWriteResult> {
  return effects.writeMove(undo.id, undo.column);
}
