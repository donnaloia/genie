import {
  BookOpenIcon,
  BotIcon,
  FileCode2Icon,
  MousePointer2Icon,
  SlashIcon,
  WorkflowIcon,
} from "lucide-react";
import { T, useGT } from "gt-react";
import type { ComponentType } from "react";

import { cn } from "~/lib/utils";
import {
  parseStepTitle,
  type GraphNode,
  type GraphStep,
  type LibraryKind,
  type WorkflowGraph,
} from "./aiLibrary.logic";

export const KIND_STYLE: Record<
  LibraryKind,
  { icon: ComponentType<{ className?: string }>; tone: string; tile: string }
> = {
  skill: {
    icon: BookOpenIcon,
    tone: "border-violet-500/50 bg-violet-500/10 text-violet-700 dark:text-violet-300",
    tile: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  },
  agent: {
    icon: BotIcon,
    tone: "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    tile: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
  command: {
    icon: SlashIcon,
    tone: "border-sky-500/50 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    tile: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  },
  script: {
    icon: FileCode2Icon,
    tone: "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    tile: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
};

/** The dots behind the flow, and a soft glow where it starts. */
export const CANVAS_BACKGROUND =
  "[background-image:radial-gradient(circle_at_10%_50%,color-mix(in_srgb,var(--color-primary)_10%,transparent),transparent_34%),radial-gradient(color-mix(in_srgb,var(--color-foreground)_13%,transparent)_1px,transparent_1px)] [background-size:auto,18px_18px]";

function RootCard({
  node,
  onSelect,
}: {
  readonly node: GraphNode;
  readonly onSelect: (id: string) => void;
}) {
  const { icon: Icon } = KIND_STYLE[node.kind];
  const gt = useGT();
  const fileLabel: Record<LibraryKind, string> = {
    skill: "SKILL.md",
    agent: gt`Subagent`,
    command: gt`Command`,
    script: gt`Script`,
  };
  return (
    <button
      type="button"
      aria-label={`${node.kind} ${node.label}`}
      aria-current="true"
      data-testid="ai-graph-node"
      data-node-id={node.id}
      className="relative flex max-w-64 min-w-0 shrink-0 items-center gap-3 rounded-xl border border-primary/60 bg-primary/10 py-2.5 ps-3 pe-4 text-start shadow-sm outline-hidden hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={() => onSelect(node.id)}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/20 text-primary">
        {node.kind === "skill" ? <WorkflowIcon className="size-5" /> : <Icon className="size-5" />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-semibold text-base">{node.label}</span>
        <span className="truncate font-mono text-muted-foreground text-xs">
          {fileLabel[node.kind]}
        </span>
      </span>
      <Port side="end" />
    </button>
  );
}

/** A small round socket on the edge of a card, where a line leaves or arrives. */
function Port({ side }: { readonly side: "start" | "end" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute top-1/2 size-2 -translate-y-1/2 rounded-full border border-primary/70 bg-background",
        side === "end" ? "-end-1" : "-start-1",
      )}
    />
  );
}

function NodeChip({
  node,
  onSelect,
}: {
  readonly node: GraphNode;
  readonly onSelect: (id: string) => void;
}) {
  const { icon: Icon, tile } = KIND_STYLE[node.kind];
  return (
    <button
      type="button"
      aria-label={`${node.kind} ${node.label}`}
      data-testid="ai-graph-node"
      data-node-id={node.id}
      className="flex min-w-0 items-center gap-2 rounded-lg border bg-background/70 py-1.5 ps-1.5 pe-3 text-start text-sm outline-hidden hover:border-ring/60 hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={() => onSelect(node.id)}
    >
      <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-md", tile)}>
        <Icon className="size-3.5" />
      </span>
      <span className="min-w-0 truncate font-medium">{node.label}</span>
    </button>
  );
}

/** The line and arrowhead between two stages. Dashed when the stage it leads to only runs sometimes. */
function Connector({ dashed }: { readonly dashed: boolean }) {
  return (
    <svg
      aria-hidden
      data-testid="ai-graph-connector"
      data-dashed={dashed || undefined}
      viewBox="0 0 36 12"
      className="h-3 w-9 shrink-0 self-center text-primary/60"
    >
      <path
        d="M0 6H32M27 2l5 4-5 4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={dashed ? "3.5 3.5" : undefined}
      />
    </svg>
  );
}

function StepHeading({ step, fallback }: { readonly step: GraphStep; readonly fallback: string }) {
  const parsed = step.title === null ? null : parseStepTitle(step.title);
  const name = parsed === null || parsed.name === "" ? fallback : parsed.name;
  const number = parsed?.number ?? null;
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {number === null && !step.conditional ? null : (
        <span className="flex items-center gap-2">
          {number === null ? null : (
            <span className="font-semibold text-2xs text-primary/80 uppercase tracking-wider">
              <T context="label above a stage of a flow, followed by its number">Step</T> {number}
            </span>
          )}
          {step.conditional ? (
            <span className="rounded-full border border-dashed px-1.5 text-2xs text-muted-foreground">
              <T context="tag on a stage of a flow that only runs in some cases">Conditional</T>
            </span>
          ) : null}
        </span>
      )}
      <span className="line-clamp-2 min-w-0 break-words font-semibold text-sm">{name}</span>
    </div>
  );
}

function Decision({ step }: { readonly step: GraphStep }) {
  const parsed = parseStepTitle(step.title ?? "");
  return (
    <div
      className="flex w-20 shrink-0 flex-col items-center gap-2.5 self-center"
      data-testid="ai-graph-decision"
    >
      <span className="flex size-11 rotate-45 items-center justify-center rounded-xl border border-primary/60 bg-primary/10 text-primary shadow-sm">
        <MousePointer2Icon aria-hidden className="size-5 -rotate-45" />
      </span>
      <span className="flex flex-col items-center text-center">
        {parsed.number === null ? null : (
          <span className="font-semibold text-2xs text-primary/80 uppercase tracking-wider">
            <T context="label above a stage of a flow, followed by its number">Step</T>{" "}
            {parsed.number}
          </span>
        )}
        <span className="font-semibold text-sm">{parsed.name}</span>
      </span>
    </div>
  );
}

/**
 * The flow of one file, left to right: the file, then one block per section that calls something,
 * each block listing what that section calls in the order the file names it. A section that is
 * only a choice is a diamond. A section that only runs sometimes has a dashed line leading to it.
 * Clicking a node opens it.
 */
export function AiLibraryGraph({
  graph,
  onSelect,
}: {
  readonly graph: WorkflowGraph;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  if (graph.steps.length === 0) {
    return (
      <p className="text-muted-foreground text-sm" data-testid="ai-graph-empty">
        <T context="shown on the AI library page when a file calls nothing else">
          Nothing in this file calls a skill, subagent, command or script.
        </T>
      </p>
    );
  }
  const fallback = graph.root.kind === "script" ? gt`Calls` : gt`Overview`;
  return (
    <div
      className="flex min-w-max items-center"
      data-testid="ai-graph"
      role="group"
      aria-label={gt`Flow of ${{ name: graph.root.label }}`}
    >
      <RootCard node={graph.root} onSelect={onSelect} />
      {graph.steps.map((step, index) => (
        <div
          key={`${step.title ?? ""}:${step.nodes.map((node) => node.id).join(",")}`}
          className="flex items-center"
        >
          <Connector dashed={step.conditional} />
          {step.decision ? (
            <Decision step={step} />
          ) : (
            <div
              className={cn(
                "relative flex w-max max-w-64 min-w-44 shrink-0 flex-col gap-2 self-center rounded-xl border bg-card/80 p-3 shadow-sm",
                step.conditional && "border-dashed",
              )}
              data-testid="ai-graph-step"
              data-step-index={index}
            >
              <StepHeading step={step} fallback={fallback} />
              <div className="flex flex-col gap-1.5">
                {step.nodes.map((node) => (
                  <NodeChip key={node.id} node={node} onSelect={onSelect} />
                ))}
              </div>
              <Port side="start" />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** What the four colours mean. */
export function AiLibraryLegend() {
  const gt = useGT();
  const labels: Record<LibraryKind, string> = {
    skill: gt`Skill`,
    agent: gt`Subagent`,
    command: gt`Command`,
    script: gt`Script`,
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-muted-foreground text-xs">
      {(Object.keys(KIND_STYLE) as LibraryKind[]).map((kind) => {
        const { icon: Icon, tile } = KIND_STYLE[kind];
        return (
          <span key={kind} className="flex items-center gap-1.5">
            <span className={cn("flex size-4 items-center justify-center rounded", tile)}>
              <Icon className="size-2.5" />
            </span>
            {labels[kind]}
          </span>
        );
      })}
    </div>
  );
}
