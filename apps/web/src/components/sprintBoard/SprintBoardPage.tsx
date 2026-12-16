import { Link } from "@tanstack/react-router";
import {
  BookOpenIcon,
  BugIcon,
  MessageCircleIcon,
  RefreshCwIcon,
  ScanSearchIcon,
  ShieldAlertIcon,
} from "lucide-react";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { SidebarInset } from "~/components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { buildThreadRouteParams } from "~/threadRoutes";
import type { SprintAgent } from "./sprintAgents";
import { useSprintAgents } from "./useSprintAgents";

import {
  daysInState,
  formatSprintDates,
  groupSprintBoardColumns,
  iterationLabel,
  showsReviewer,
  type SprintBoardColumn,
  type SprintBoardData,
  type SprintBoardItem,
} from "./sprintBoard.logic";
import { isMovableColumn, type ThreadAction } from "./sprintBoardMove.logic";
import { useSprintBoard } from "./useSprintBoard";
import {
  useSprintBoardDrop,
  type PendingServicePick,
  type PendingThreadAction,
} from "./useSprintBoardDrop";

/** What the board knows about a drag in progress. */
interface DragState {
  readonly draggingId: number | null;
  readonly draggingFrom: string | null;
  readonly movingIds: ReadonlySet<number>;
  readonly onDragStart: (item: SprintBoardItem) => void;
  readonly onDragEnd: () => void;
  readonly onDrop: (id: number, column: string) => void;
}

const CARD_DRAG_TYPE = "application/x-sprint-board-card";

function AgentLink({ agent }: { agent: SprintAgent }) {
  const gt = useGT();
  const label =
    agent.status === "approval"
      ? gt`Approval needed`
      : agent.status === "input"
        ? gt`Needs input`
        : gt`Working`;
  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(agent)}
      aria-label={gt`Open agent thread: ${{ label }}`}
      title={label}
      draggable={false}
      className={`absolute end-3 top-3 flex h-6 items-center rounded-full border px-2.5 font-semibold text-xs hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
        agent.status === "working" ? "woodland-working" : "woodland-waiting"
      }`}
    >
      {label}
    </Link>
  );
}

export function SprintBoardCard({
  item,
  agent,
  currentIteration,
  asOf,
  drag,
  onAction,
}: {
  item: SprintBoardItem;
  agent: SprintAgent | undefined;
  currentIteration: string;
  asOf: string;
  drag: DragState;
  onAction: (kind: ThreadAction, item: SprintBoardItem) => void;
}) {
  const gt = useGT();
  const days = daysInState(item, asOf);
  const sprint = iterationLabel(item.iterationPath);
  const TypeIcon = item.type === "Bug" ? BugIcon : BookOpenIcon;
  const movable = isMovableColumn(item.column) && !drag.movingIds.has(item.id);
  const working = agent?.status === "working";
  const age =
    days === null ? null : (
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              className="rounded-md bg-muted px-1.5 py-0.5 font-medium text-foreground tabular-nums"
              data-testid="sprint-board-days-in-state"
            />
          }
        >
          {gt`${{ days }}d`}
        </TooltipTrigger>
        <TooltipPopup side="top">{gt`Days in ${{ state: item.column }}`}</TooltipPopup>
      </Tooltip>
    );
  const unresolved = item.unresolvedComments ?? 0;
  const comments = (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            className="flex items-center gap-1 rounded-md px-1 font-medium text-foreground tabular-nums hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            data-testid="sprint-board-unresolved-comments"
            draggable={false}
            onClick={(event) => {
              // The card is a link to ADO; this button is its own action.
              event.preventDefault();
              event.stopPropagation();
              onAction("feedback", item);
            }}
          />
        }
      >
        <MessageCircleIcon aria-hidden className="size-3.5" />
        {unresolved}
        <span className="sr-only">{gt`unresolved review comments`}</span>
      </TooltipTrigger>
      <TooltipPopup side="top">{gt`Read the unresolved review comments with an agent`}</TooltipPopup>
    </Tooltip>
  );
  return (
    <div className="relative">
      <a
        data-agent={agent?.status}
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        draggable={movable}
        onDragStart={(event) => {
          if (!movable) {
            event.preventDefault();
            return;
          }
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData(CARD_DRAG_TYPE, String(item.id));
          drag.onDragStart(item);
        }}
        onDragEnd={drag.onDragEnd}
        aria-busy={drag.movingIds.has(item.id) || undefined}
        className={`woodland-card flex flex-col gap-1.5 rounded-xl border p-3.5 text-card-foreground text-sm outline-hidden ring-ring hover:border-ring/70 focus-visible:ring-2 focus-visible:ring-inset ${
          movable ? "cursor-grab active:cursor-grabbing" : ""
        } ${drag.draggingId === item.id ? "opacity-50" : ""} ${
          drag.movingIds.has(item.id) ? "animate-pulse" : ""
        }`}
        data-testid="sprint-board-card"
      >
        <div className="flex min-h-5 items-center gap-2 text-muted-foreground text-xs font-medium">
          {working ? (
            <span aria-hidden className="relative size-6 shrink-0" ref={observeVisibleAnimation}>
              <span className="pointer-events-none absolute -inset-3.5 overflow-hidden">
                <span className="working-orbit" />
              </span>
            </span>
          ) : (
            <TypeIcon aria-hidden className="size-3.5 shrink-0" />
          )}
          <span className="tabular-nums">{item.id}</span>
        </div>
        <div className="line-clamp-3 font-medium leading-snug">{item.title}</div>
        <div className="flex flex-col gap-0.5 text-muted-foreground text-xs">
          <span className="min-w-0 truncate">
            {item.assignedTo ?? <T context="no one is assigned to this ticket">Unassigned</T>}
          </span>
          {showsReviewer(item) ? (
            item.reviewer === null ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="flex min-w-0 items-center gap-1 self-start rounded-sm text-start underline decoration-dotted underline-offset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      data-testid="sprint-board-start-review"
                      draggable={false}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        onAction("review", item);
                      }}
                    />
                  }
                >
                  <ScanSearchIcon aria-hidden className="size-3.5 shrink-0" />
                  <span className="min-w-0 truncate" data-testid="sprint-board-reviewer">
                    <T context="no code reviewer has been assigned yet">No reviewer yet</T>
                  </span>
                </TooltipTrigger>
                <TooltipPopup side="top">{gt`Start a code review with an agent`}</TooltipPopup>
              </Tooltip>
            ) : (
              <span className="min-w-0 truncate" data-testid="sprint-board-reviewer">
                {gt`Reviewer: ${{ name: item.reviewer }}`}
              </span>
            )
          ) : null}
          {item.needsApproval === true ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    className="flex items-center gap-1 self-start rounded-md border border-warning/30 bg-warning/10 px-1.5 py-0.5 font-medium text-warning-foreground"
                    data-testid="sprint-board-needs-approval"
                  />
                }
              >
                <ShieldAlertIcon aria-hidden className="size-3.5 shrink-0" />
                <T context="a code review is waiting on the dev team's approval">
                  Needs dev approval
                </T>
              </TooltipTrigger>
              <TooltipPopup side="top">
                {gt`The dev team has not approved the open pull request. A rebase resets approvals.`}
              </TooltipPopup>
            </Tooltip>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
          {item.storyPoints === null ? null : (
            <span className="tabular-nums">{item.storyPoints} pts</span>
          )}
          <span className={item.iterationPath === currentIteration ? "font-medium" : ""}>
            {gt`Sprint ${{ sprint }}`}
          </span>
          {age === null && !unresolved ? null : (
            <span className="ms-auto flex items-center gap-2">
              {unresolved ? comments : null}
              {age}
            </span>
          )}
        </div>
      </a>
      {agent ? <AgentLink agent={agent} /> : null}
    </div>
  );
}

function SprintBoardColumnView({
  column,
  agents,
  currentIteration,
  asOf,
  drag,
  onAction,
}: {
  column: SprintBoardColumn;
  agents: ReadonlyMap<number, SprintAgent>;
  currentIteration: string;
  asOf: string;
  drag: DragState;
  onAction: (kind: ThreadAction, item: SprintBoardItem) => void;
}) {
  const [over, setOver] = useState(false);
  const accepts =
    drag.draggingId !== null && drag.draggingFrom !== column.name && isMovableColumn(column.name);
  return (
    <section
      aria-label={column.name}
      className={`flex min-h-0 w-80 shrink-0 flex-col rounded-2xl border ${
        over && accepts ? "bg-accent/90 ring-2 ring-ring" : "woodland-lane"
      }`}
      data-testid="sprint-board-column"
      onDragOver={(event) => {
        if (!accepts) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        setOver(false);
        if (!accepts) return;
        event.preventDefault();
        const id = Number(event.dataTransfer.getData(CARD_DRAG_TYPE));
        if (Number.isInteger(id)) drag.onDrop(id, column.name);
      }}
    >
      <header
        data-lane={column.name}
        className="flex items-center gap-2.5 px-4 pt-3.5 pb-1 font-semibold"
      >
        <span aria-hidden className="size-2 rounded-full bg-current" />
        <h2 className="truncate text-foreground">{column.name}</h2>
        <span className="ms-auto rounded-lg bg-current/10 px-2.5 py-1 tabular-nums text-xs">
          {column.items.length}
        </span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-2.5">
        {column.items.map((item) => (
          <SprintBoardCard
            key={item.id}
            item={item}
            agent={agents.get(item.id)}
            currentIteration={currentIteration}
            asOf={asOf}
            drag={drag}
            onAction={onAction}
          />
        ))}
      </div>
    </section>
  );
}

function SprintBoardColumns({
  board,
  drag,
  onAction,
}: {
  board: SprintBoardData;
  drag: DragState;
  onAction: (kind: ThreadAction, item: SprintBoardItem) => void;
}) {
  const columns = groupSprintBoardColumns(board);
  const agents = useSprintAgents(board.fetchedAt);
  return (
    <div className="woodland-lanes flex min-h-0 flex-1 gap-3.5 overflow-x-auto p-4">
      {columns.map((column) => (
        <SprintBoardColumnView
          key={column.name}
          column={column}
          agents={agents}
          currentIteration={board.sprint.path}
          asOf={board.fetchedAt}
          drag={drag}
          onAction={onAction}
        />
      ))}
    </div>
  );
}

/** Asks which project a ticket belongs to when its title names none or several. */
function ServicePickerDialog({
  pick,
  onChoose,
  onCancel,
}: {
  pick: PendingServicePick | null;
  onChoose: (service: PendingServicePick["plan"]["candidates"][number]) => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  return (
    <Dialog open={pick !== null} onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogPopup className="sm:max-w-md" data-testid="sprint-board-service-picker">
        <DialogHeader>
          <DialogTitle>
            <T context="dialog title asking which repository a ticket is for">
              Which project is this for?
            </T>
          </DialogTitle>
          <DialogDescription>
            {pick === null
              ? null
              : pick.plan.reason === "several-matches"
                ? gt`The title of ${{ id: pick.item.id }} names several services. Nothing has been moved yet.`
                : gt`The title of ${{ id: pick.item.id }} names no service. Nothing has been moved yet.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
            {pick?.plan.candidates.map((service) => (
              <Button
                key={service.name}
                variant="outline"
                className="justify-between"
                onClick={() => onChoose(service)}
              >
                <span className="truncate">{service.projectName}</span>
                {pick.plan.suggested?.name === service.name ? (
                  <span className="text-muted-foreground text-xs">
                    <T context="marks the service the board would pick by default">Usual</T>
                  </span>
                ) : null}
              </Button>
            ))}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * Confirms starting a code review or a read of review feedback. Both only start an agent thread that
 * reports back here; nothing is ever posted to the pull request.
 */
function ThreadActionDialog({
  pending,
  onChoose,
  onCancel,
}: {
  pending: PendingThreadAction | null;
  onChoose: (service: PendingThreadAction["plan"]["candidates"][number]) => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  const review = pending?.kind === "review";
  const only = pending?.plan.certain ? pending.plan.candidates[0] : undefined;
  const count = pending?.item.unresolvedComments ?? 0;
  return (
    <Dialog open={pending !== null} onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogPopup className="sm:max-w-md" data-testid="sprint-board-action-dialog">
        <DialogHeader>
          <DialogTitle>
            {review ? gt`Start a code review?` : gt`Read the review feedback?`}
          </DialogTitle>
          <DialogDescription>
            {pending === null
              ? null
              : gt`${{ id: pending.item.id }}: ${{ title: pending.item.title }}`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ul className="flex list-disc flex-col gap-1.5 ps-4 text-sm">
            {review ? (
              <>
                <li>{gt`Assigns you as Documentation Owner on the ticket.`}</li>
                <li>{gt`Starts an agent thread that reads the pull request. Every tool call waits for your approval.`}</li>
              </>
            ) : (
              <>
                <li>{gt`Starts an agent thread that reads each of the ${{ count }} unresolved comments against the code.`}</li>
                <li>{gt`It tells you which are real problems and which are observations. You decide what gets fixed.`}</li>
              </>
            )}
            <li className="font-medium">{gt`Nothing is posted to the pull request. The findings come back to you in the thread.`}</li>
          </ul>
          {only === undefined ? (
            <div className="mt-3 flex max-h-60 flex-col gap-1 overflow-y-auto">
              <p className="text-muted-foreground text-xs">{gt`Which project is this for?`}</p>
              {pending?.plan.candidates.map((service) => (
                <Button
                  key={service.name}
                  variant="outline"
                  className="justify-between"
                  onClick={() => onChoose(service)}
                >
                  <span className="truncate">{service.projectName}</span>
                  {pending.plan.suggested?.name === service.name ? (
                    <span className="text-muted-foreground text-xs">
                      <T context="marks the service the board would pick by default">Usual</T>
                    </span>
                  ) : null}
                </Button>
              ))}
            </div>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            <T context="button that closes a dialog without doing anything">Cancel</T>
          </Button>
          {only === undefined ? null : (
            <Button onClick={() => onChoose(only)} data-testid="sprint-board-action-confirm">
              {review
                ? gt`Start review in ${{ project: only.projectName }}`
                : gt`Read feedback in ${{ project: only.projectName }}`}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * Fork feature: the Azure DevOps team board. Cards drag between columns and the move is written
 * back to ADO. A drop into In Dev also starts a `start-work` thread under the matching project.
 */
export function SprintBoardPage() {
  const gt = useGT();
  const { result, loading, refresh, updateBoard, watchSoon } = useSprintBoard();
  const board = result?.kind === "board" ? result.board : null;
  const {
    drop,
    pick,
    choose,
    cancelPick,
    movingIds,
    requestAction,
    actionPick,
    confirmAction,
    cancelAction,
  } = useSprintBoardDrop({
    board,
    updateBoard,
    refresh,
    watchSoon,
  });
  const [dragging, setDragging] = useState<SprintBoardItem | null>(null);
  const drag: DragState = {
    draggingId: dragging?.id ?? null,
    draggingFrom: dragging?.column ?? null,
    movingIds,
    onDragStart: setDragging,
    onDragEnd: () => setDragging(null),
    onDrop: (id, column) => {
      setDragging(null);
      drop(id, column);
    },
  };
  const dates = board ? formatSprintDates(board.sprint.startDate, board.sprint.finishDate) : null;

  return (
    <SidebarInset
      {...workspaceAreaProps("sprint-board", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="woodland-board flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} reserveNativeControls className="relative">
          <WorkspaceBreadcrumb ariaLabel={gt`Sprint board breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T context="page title, the current sprint board">Sprint board</T>
                {board ? (
                  <span className="ms-2 font-normal text-muted-foreground">
                    {board.sprint.name}
                    {dates ? ` · ${dates}` : ""}
                  </span>
                ) : null}
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="min-w-0 flex-1" />
          <div className="flex items-center gap-1 [-webkit-app-region:no-drag]">
            <Button
              aria-label={gt`Refresh the sprint board`}
              disabled={loading}
              onClick={refresh}
              size="icon-sm"
              variant="ghost"
            >
              <RefreshCwIcon className={loading ? "size-3.5 animate-spin" : "size-3.5"} />
            </Button>
          </div>
        </WorkspacePageHeader>
        {board ? (
          <SprintBoardColumns board={board} drag={drag} onAction={requestAction} />
        ) : result?.kind === "error" ? (
          <div
            className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm"
            data-testid="sprint-board-error"
          >
            <p className="font-medium">
              <T context="error title on the sprint board page">Couldn’t load the sprint board</T>
            </p>
            <p className="max-w-md text-muted-foreground">
              {result.message ?? (
                <T context="fallback detail when the sprint board response is unreadable">
                  The response was not in the expected shape.
                </T>
              )}
            </p>
          </div>
        ) : (
          <div
            className="flex min-h-0 flex-1 items-center justify-center p-6 text-muted-foreground text-sm"
            data-testid="sprint-board-loading"
          >
            <T context="loading message on the sprint board page">Loading the sprint board…</T>
          </div>
        )}
      </div>
      <ServicePickerDialog pick={pick} onChoose={choose} onCancel={cancelPick} />
      <ThreadActionDialog pending={actionPick} onChoose={confirmAction} onCancel={cancelAction} />
    </SidebarInset>
  );
}
