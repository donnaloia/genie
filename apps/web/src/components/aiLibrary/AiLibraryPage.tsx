import { FileTextIcon, HistoryIcon, WaypointsIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { toastManager } from "~/components/ui/toast";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { AiLibraryComposer } from "./AiLibraryComposer";
import { AiLibraryDiff } from "./AiLibraryDiff";
import { AiLibraryGraph, AiLibraryLegend, CANVAS_BACKGROUND } from "./AiLibraryGraph";
import { AiLibraryCopyButton, AiLibrarySource } from "./AiLibrarySource";
import { AiLibraryTree, CategoryLabel, CategoryTile } from "./AiLibraryTree";
import {
  buildWorkflowGraph,
  categoryOf,
  diffLines,
  displayFileName,
  displayPath,
  hasChanges,
  parseProposal,
  type LibraryFile,
  type TreeCategory,
} from "./aiLibrary.logic";
import {
  fetchLibraryVersion,
  saveLibraryFile,
  useEditReply,
  useLibraryFile,
  useLibraryList,
  useLibraryVersions,
} from "./useAiLibrary";
import { EDIT_MODEL, useEditRunStatus, useStartEditThread } from "./useAiEdit";

// The name of the model that edits run on (`EDIT_MODEL` is its slug).
const EDIT_MODEL_LABEL = EDIT_MODEL === "claude-sonnet-5-5" ? "Sonnet 5.5" : EDIT_MODEL;

const FINISHED_RUN_STATUSES = new Set(["completed", "failed", "interrupted", "cancelled"]);

/** An edit the user asked an agent for. The thread is in the sidebar; this page only reads its reply. */
interface EditThread {
  readonly id: string;
  readonly entryId: string;
  /** The hash of the text the agent was given, so a save refuses if the file has moved on. */
  readonly baseHash: string;
}

/** A saved version the user picked from History, shown as a change to accept. */
interface RestoredVersion {
  readonly entryId: string;
  readonly savedAt: number;
  readonly content: string;
}

type EditView =
  | { readonly kind: "idle" }
  | { readonly kind: "working" }
  | { readonly kind: "problem"; readonly message: string }
  | { readonly kind: "reply"; readonly text: string }
  | {
      readonly kind: "proposal";
      readonly source: "agent" | "history";
      readonly summary: string;
      readonly content: string;
      readonly baseHash: string;
    };

function formatSavedAt(savedAt: number): string {
  return new Date(savedAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Fork feature: the user's own skills, subagents, commands and scripts. A tree on the left; for
 * the chosen file, a flow of what it calls, the Markdown itself, and a prompt that asks an agent
 * for a change. The change comes back as a diff to accept or revert; nothing is written before.
 */
export function AiLibraryPage() {
  const gt = useGT();
  const list = useLibraryList();
  const entries = list.state.status === "ready" ? list.state.value : [];
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<ReadonlySet<TreeCategory>>(new Set(["orchestration"]));
  const [thread, setThread] = useState<EditThread | null>(null);
  const [restored, setRestored] = useState<RestoredVersion | null>(null);
  const [request, setRequest] = useState("");
  const [starting, setStarting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyRevision, setHistoryRevision] = useState(0);
  const startEditThread = useStartEditThread();

  const entry = entries.find((candidate) => candidate.id === chosenId) ?? entries[0] ?? null;
  const fileLoad = useLibraryFile(entry?.id ?? null);
  const file: LibraryFile | null = fileLoad.state.status === "ready" ? fileLoad.state.value : null;
  const versions = useLibraryVersions(entry?.id ?? null, String(historyRevision));

  // Files change on disk when an agent edits them; look again when the window comes back.
  const { reload: reloadList } = list;
  const { reload: reloadFile } = fileLoad;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-reads files that changed on disk
  useEffect(() => {
    const onFocus = () => {
      reloadList();
      reloadFile();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [reloadList, reloadFile]);

  const editThread = thread !== null && thread.entryId === entry?.id ? thread : null;
  const runStatus = useEditRunStatus(editThread?.id ?? null);
  const finished = runStatus !== null && FINISHED_RUN_STATUSES.has(runStatus);
  const reply = useEditReply(editThread?.id ?? null, finished ? runStatus : null);

  const view: EditView = (() => {
    if (file === null || entry === null) return { kind: "idle" };
    if (restored !== null && restored.entryId === entry.id) {
      return {
        kind: "proposal",
        source: "history",
        summary: gt`Restore the version saved ${formatSavedAt(restored.savedAt)}`,
        content: restored.content,
        baseHash: file.hash,
      };
    }
    if (editThread === null) return { kind: "idle" };
    if (!finished) return { kind: "working" };
    if (runStatus !== "completed") {
      return {
        kind: "problem",
        message: gt`The agent stopped before it replied (${{ status: runStatus ?? "" }}).`,
      };
    }
    if (reply.state.status === "loading") return { kind: "working" };
    if (reply.state.status === "error") return { kind: "problem", message: reply.state.message };
    const proposal = parseProposal(reply.state.value, file.content);
    if (proposal.kind === "incomplete") {
      return { kind: "problem", message: gt`The reply was cut off before the end of the file.` };
    }
    if (proposal.kind === "none") return { kind: "reply", text: proposal.reply };
    if (!hasChanges(diffLines(file.content, proposal.content))) {
      return { kind: "reply", text: proposal.summary || gt`The agent made no change.` };
    }
    return {
      kind: "proposal",
      source: "agent",
      summary: proposal.summary,
      content: proposal.content,
      baseHash: editThread.baseHash,
    };
  })();

  const select = (id: string) => {
    setChosenId(id);
    setRestored(null);
    setProblem(null);
    setHistoryOpen(false);
    const selected = entries.find((candidate) => candidate.id === id);
    if (selected) setOpen((current) => new Set([...current, categoryOf(selected)]));
  };

  const toggle = (category: TreeCategory) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(category)) next.add(category);
      return next;
    });

  const propose = async () => {
    if (entry === null || file === null || request.trim() === "" || starting) return;
    setStarting(true);
    setProblem(null);
    setRestored(null);
    const result = await startEditThread({ entry, content: file.content, request });
    setStarting(false);
    if (result.kind === "failed") {
      setProblem(result.message);
      return;
    }
    setThread({ id: result.threadId, entryId: entry.id, baseHash: file.hash });
    setRequest("");
  };

  const revert = () => {
    setThread(null);
    setRestored(null);
  };

  const accept = async () => {
    if (entry === null || view.kind !== "proposal" || saving) return;
    setSaving(true);
    setProblem(null);
    const result = await saveLibraryFile({
      id: entry.id,
      content: view.content,
      baseHash: view.baseHash,
    });
    setSaving(false);
    if (result.kind === "failed") {
      setProblem(
        result.changedOnDisk
          ? gt`This file changed on disk after the agent read it, so nothing was saved. Refresh, then ask again.`
          : result.message,
      );
      return;
    }
    fileLoad.setValue(result.file);
    setHistoryRevision((current) => current + 1);
    revert();
    toastManager.add({
      type: "success",
      title: gt`Saved ${{ name: entry.name }}`,
      description: gt`The previous version is kept under History.`,
      timeout: 8_000,
    });
  };

  const openVersion = async (version: string, savedAt: number) => {
    if (entry === null) return;
    const result = await fetchLibraryVersion(entry.id, version);
    if (result.status !== "ready") {
      setProblem(result.status === "error" ? result.message : null);
      return;
    }
    setThread(null);
    setRestored({ entryId: entry.id, savedAt, content: result.value });
    setHistoryOpen(false);
  };

  const refresh = () => {
    reloadList();
    reloadFile();
    setHistoryRevision((current) => current + 1);
  };

  // The flow shows the proposed text while one waits, so the change to the graph can be seen first.
  const graphContent = view.kind === "proposal" ? view.content : (file?.content ?? "");
  const graph =
    entry === null || file === null ? null : buildWorkflowGraph(entry, graphContent, entries);
  const diff =
    view.kind === "proposal" && file !== null ? diffLines(file.content, view.content) : null;
  const busy = starting || (editThread !== null && view.kind === "working");
  const loadedVersions = versions.state.status === "ready" ? versions.state.value : [];

  return (
    <SidebarInset
      {...workspaceAreaProps("ai-library", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} reserveNativeControls className="relative">
          <WorkspaceBreadcrumb ariaLabel={gt`AI library breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T context="page title, the page that manages skills and agents">AI library</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        {list.state.status === "error" ? (
          <div
            className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm"
            data-testid="ai-library-error"
          >
            <p className="font-medium">
              <T context="error title on the AI library page">Couldn’t read the library</T>
            </p>
            <p className="max-w-md text-muted-foreground">{list.state.message}</p>
          </div>
        ) : list.state.status === "loading" && entries.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-muted-foreground text-sm">
            <T context="loading message on the AI library page">Reading the library…</T>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            <aside className="flex w-72 shrink-0 flex-col border-e bg-card/30">
              <AiLibraryTree
                entries={entries}
                selectedId={entry?.id ?? null}
                open={open}
                query={query}
                onQueryChange={setQuery}
                onToggle={toggle}
                onSelect={select}
                onRefresh={refresh}
              />
            </aside>
            <main
              className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-5"
              data-testid="ai-library-main"
            >
              {entry === null ? (
                <p className="text-muted-foreground text-sm">
                  <T context="shown when the library holds no files">
                    No skills, subagents, commands or scripts were found.
                  </T>
                </p>
              ) : (
                <>
                  <header className="flex flex-col gap-2">
                    <div className="flex items-center gap-3.5">
                      <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary/10">
                        <CategoryTile category={categoryOf(entry)} className="size-6" />
                      </span>
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex items-center gap-2.5">
                          <h2
                            className="min-w-0 truncate font-semibold text-2xl tracking-tight"
                            data-testid="ai-title"
                          >
                            {entry.name}
                          </h2>
                          <span className="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 font-medium text-primary text-xs">
                            <CategoryLabel category={categoryOf(entry)} />
                          </span>
                        </div>
                        {entry.description ? (
                          <p className="line-clamp-2 text-muted-foreground text-sm">
                            {entry.description}
                          </p>
                        ) : null}
                      </div>
                      <Button
                        variant="outline"
                        aria-expanded={historyOpen}
                        data-testid="ai-history-toggle"
                        onClick={() => setHistoryOpen((current) => !current)}
                      >
                        <HistoryIcon />
                        <T context="button that lists earlier saved versions of a file">History</T>
                      </Button>
                    </div>
                    {historyOpen ? (
                      <ul
                        className="mt-1 flex max-h-48 flex-col overflow-y-auto rounded-xl border bg-card/60 p-1"
                        data-testid="ai-history"
                      >
                        {loadedVersions.length === 0 ? (
                          <li className="px-2 py-1 text-muted-foreground text-xs">
                            <T context="shown when a file has no earlier versions">
                              No earlier versions yet. One is kept each time you accept a change.
                            </T>
                          </li>
                        ) : (
                          loadedVersions.map(({ version, savedAt }) => (
                            <li key={version}>
                              <button
                                type="button"
                                className="w-full rounded-md px-2 py-1 text-start text-xs outline-hidden hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                onClick={() => void openVersion(version, savedAt)}
                              >
                                {gt`Saved ${formatSavedAt(savedAt)}`}
                              </button>
                            </li>
                          ))
                        )}
                      </ul>
                    ) : null}
                  </header>

                  <section
                    className="overflow-hidden rounded-xl border bg-card/40"
                    aria-label={gt`Flow`}
                  >
                    <div className="flex items-center gap-2.5 border-b px-4 py-2.5">
                      <WaypointsIcon aria-hidden className="size-4 text-muted-foreground" />
                      <h3 className="font-semibold text-sm">
                        <T context="heading above the flow diagram of what a file calls">Flow</T>
                      </h3>
                      {view.kind === "proposal" ? (
                        <span
                          className="rounded-full bg-warning-surface px-2 py-0.5 text-warning-foreground text-xs"
                          data-testid="ai-graph-preview"
                        >
                          <T context="label on the flow while a proposed change is not yet saved">
                            Preview of the proposed change
                          </T>
                        </span>
                      ) : null}
                      <div className="min-w-0 flex-1" />
                      <AiLibraryLegend />
                    </div>
                    <div className={cn("overflow-x-auto px-6 py-8", CANVAS_BACKGROUND)}>
                      {graph !== null ? <AiLibraryGraph graph={graph} onSelect={select} /> : null}
                    </div>
                  </section>

                  <section
                    className="overflow-hidden rounded-xl border bg-card/40"
                    aria-label={gt`File`}
                  >
                    <div className="flex items-center gap-2.5 border-b px-4 py-2">
                      <FileTextIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                      <h3 className="shrink-0 font-semibold text-sm">
                        {view.kind === "proposal" ? (
                          <T context="heading above the diff of a proposed change">
                            Proposed change
                          </T>
                        ) : (
                          displayFileName(entry)
                        )}
                      </h3>
                      <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
                      <span
                        className="min-w-0 flex-1 truncate font-mono text-muted-foreground text-xs"
                        data-testid="ai-path"
                      >
                        {displayPath(entry)}
                      </span>
                      {view.kind === "proposal" ? (
                        <>
                          <Button
                            size="compact"
                            variant="outline"
                            disabled={saving}
                            data-testid="ai-revert"
                            onClick={revert}
                          >
                            <T context="button that throws away a proposed change">Revert</T>
                          </Button>
                          <Button
                            size="compact"
                            disabled={saving}
                            data-testid="ai-accept"
                            onClick={() => void accept()}
                          >
                            {view.source === "history" ? (
                              <T context="button that saves an earlier version of a file">
                                Restore
                              </T>
                            ) : (
                              <T context="button that saves a proposed change">Accept</T>
                            )}
                          </Button>
                        </>
                      ) : file !== null ? (
                        <AiLibraryCopyButton content={file.content} />
                      ) : null}
                    </div>
                    {view.kind === "proposal" && view.summary ? (
                      <p
                        className="border-b px-4 py-2 text-muted-foreground text-sm"
                        data-testid="ai-summary"
                      >
                        {view.summary}
                      </p>
                    ) : null}
                    {diff !== null ? (
                      <AiLibraryDiff rows={diff} />
                    ) : file !== null ? (
                      <AiLibrarySource content={file.content} kind={entry.kind} />
                    ) : (
                      <p className="p-4 text-muted-foreground text-sm">
                        {fileLoad.state.status === "error" ? (
                          fileLoad.state.message
                        ) : (
                          <T context="loading message for one file on the AI library page">
                            Reading the file…
                          </T>
                        )}
                      </p>
                    )}
                  </section>

                  <section className="flex flex-col gap-2" aria-label={gt`Ask for a change`}>
                    {view.kind === "working" ? (
                      <p className="text-muted-foreground text-sm" data-testid="ai-working">
                        <T context="shown while the agent is rewriting a file">
                          The agent is rewriting it. The thread is in the sidebar.
                        </T>
                      </p>
                    ) : null}
                    {view.kind === "reply" ? (
                      <p
                        className="whitespace-pre-wrap rounded-xl border bg-card/60 p-3 text-sm"
                        data-testid="ai-reply"
                      >
                        {view.text}
                      </p>
                    ) : null}
                    {view.kind === "problem" || problem !== null ? (
                      <p
                        className="text-destructive-foreground text-sm"
                        role="alert"
                        data-testid="ai-problem"
                      >
                        {view.kind === "problem" ? view.message : problem}
                      </p>
                    ) : null}
                    <AiLibraryComposer
                      name={entry.name}
                      request={request}
                      busy={busy}
                      canPropose={request.trim() !== "" && file !== null}
                      modelLabel={EDIT_MODEL_LABEL}
                      onChange={setRequest}
                      onPropose={() => void propose()}
                    />
                  </section>
                </>
              )}
            </main>
          </div>
        )}
      </div>
    </SidebarInset>
  );
}
