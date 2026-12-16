import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import appCss from "../../index.css?inline";
import { AiLibraryDiff } from "./AiLibraryDiff";
import { AiLibraryGraph } from "./AiLibraryGraph";
import { AiLibrarySource } from "./AiLibrarySource";
import { AiLibraryTree } from "./AiLibraryTree";
import { buildWorkflowGraph, diffLines, type LibraryEntry } from "./aiLibrary.logic";

const entry = (kind: LibraryEntry["kind"], name: string): LibraryEntry => ({
  id: `${kind}:${name}`,
  kind,
  name,
  description: null,
});

const catalog = [
  entry("skill", "fake-flow"),
  entry("skill", "fake-review"),
  entry("agent", "fake-agent"),
  entry("script", "fetch.sh"),
];

const FLOW = [
  "Run `bash ~/.cursor/scripts/fetch.sh` first.",
  "## Step 1: Review",
  "Read ~/.cursor/skills/fake-review/SKILL.md.",
  "## Step 2: Delegate",
  "Launch the `fake-agent` subagent.",
].join("\n");

it("draws the flow left to right and opens the node that is clicked", async () => {
  const onSelect = vi.fn();
  const graph = buildWorkflowGraph(catalog[0]!, FLOW, catalog);
  await using screen = await render(
    <div className="w-[900px] bg-background p-4">
      <style>{appCss}</style>
      <AiLibraryGraph graph={graph} onSelect={onSelect} />
    </div>,
  );
  const root = screen.container;
  const steps = [...root.querySelectorAll<HTMLElement>('[data-testid="ai-graph-step"]')];
  expect(steps).toHaveLength(3);
  // Columns run in the order the file names them, each further right than the last.
  const lefts = steps.map((step) => step.getBoundingClientRect().left);
  expect(lefts).toEqual(lefts.toSorted((a, b) => a - b));
  expect(new Set(lefts).size).toBe(3);
  expect(steps.map((step) => step.textContent)).toEqual([
    expect.stringContaining("fetch.sh"),
    expect.stringContaining("fake-review"),
    expect.stringContaining("fake-agent"),
  ]);
  // The file itself is the first node, to the left of every column.
  const nodes = [...root.querySelectorAll<HTMLElement>('[data-testid="ai-graph-node"]')];
  expect(nodes[0]!.dataset.nodeId).toBe("skill:fake-flow");
  expect(nodes[0]!.getBoundingClientRect().right).toBeLessThanOrEqual(lefts[0]!);

  const agent = root.querySelector<HTMLElement>('[data-node-id="agent:fake-agent"]')!;
  agent.click();
  expect(onSelect).toHaveBeenCalledWith("agent:fake-agent");
});

it("says so when a file calls nothing", async () => {
  const graph = buildWorkflowGraph(catalog[1]!, "Just prose.", catalog);
  await using screen = await render(
    <div className="w-[600px] bg-background p-4">
      <style>{appCss}</style>
      <AiLibraryGraph graph={graph} onSelect={vi.fn()} />
    </div>,
  );
  expect(screen.container.querySelector('[data-testid="ai-graph-empty"]')).not.toBeNull();
  expect(screen.container.querySelector('[data-testid="ai-graph"]')).toBeNull();
});

it("shows removed and added lines and folds the unchanged stretch between them", async () => {
  const before = Array.from({ length: 30 }, (_, index) => `line ${index}`).join("\n");
  const after = before.replace("line 2\n", "line 2 changed\n").replace("line 25\n", "");
  await using screen = await render(
    <div className="w-[600px] bg-background p-4">
      <style>{appCss}</style>
      <AiLibraryDiff rows={diffLines(before, after)} />
    </div>,
  );
  const root = screen.container;
  expect(root.querySelectorAll('[data-testid="ai-diff-add"]')).toHaveLength(1);
  expect(root.querySelectorAll('[data-testid="ai-diff-del"]')).toHaveLength(2);
  expect(root.querySelectorAll('[data-testid="ai-diff-gap"]').length).toBeGreaterThanOrEqual(1);
  expect(root.querySelector('[data-testid="ai-diff-add"]')!.textContent).toContain(
    "line 2 changed",
  );
});

it("draws a choice as a diamond and a stage that only sometimes runs with a dashed line", async () => {
  const content = [
    "## Step 1: Query",
    "Run `bash ~/.cursor/scripts/fetch.sh`.",
    "## Step 2: Fall back to the backlog",
    "Run `bash ~/.cursor/scripts/fetch.sh` again with `fake-agent`.",
    "## Step 3: Pick",
    "Ask which one.",
    "## Step 4: Hand off",
    "Read ~/.cursor/skills/fake-review/SKILL.md.",
  ].join("\n");
  const graph = buildWorkflowGraph(catalog[0]!, content, catalog);
  await using screen = await render(
    <div className="w-[1400px] bg-background p-4">
      <style>{appCss}</style>
      <AiLibraryGraph graph={graph} onSelect={vi.fn()} />
    </div>,
  );
  const root = screen.container;
  expect(root.querySelectorAll('[data-testid="ai-graph-step"]')).toHaveLength(3);
  const decision = root.querySelector<HTMLElement>('[data-testid="ai-graph-decision"]')!;
  expect(decision.textContent).toContain("Pick");
  expect(decision.textContent).toContain("3");
  // One connector leads to the root's first stage and one to each later stage; only Step 2's is dashed.
  const connectors = [...root.querySelectorAll<SVGElement>('[data-testid="ai-graph-connector"]')];
  expect(connectors.map((connector) => connector.dataset.dashed === "true")).toEqual([
    false,
    true,
    false,
    false,
  ]);
  const steps = [...root.querySelectorAll<HTMLElement>('[data-testid="ai-graph-step"]')];
  expect(steps[1]!.textContent).toContain("Conditional");
  expect(steps[0]!.textContent).toContain("Step");
  // Blocks and the diamond share one row, left to right, whatever their heights.
  const middles = [...steps, decision].map((node) => {
    const box = node.getBoundingClientRect();
    return box.top + box.height / 2;
  });
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(8);
});

it("searches the tree across groups and marks the open file", async () => {
  const entries: LibraryEntry[] = [
    entry("skill", "start-work"),
    entry("skill", "questionnaire"),
    entry("agent", "pr-analyst"),
    entry("script", "ado-query-sprint.sh"),
  ];
  const onQueryChange = vi.fn();
  const onSelect = vi.fn();
  const tree = (query: string) => (
    <div className="flex h-[500px] w-72 flex-col bg-background">
      <style>{appCss}</style>
      <AiLibraryTree
        entries={entries}
        selectedId="skill:questionnaire"
        open={new Set(["skill"])}
        query={query}
        onQueryChange={onQueryChange}
        onToggle={vi.fn()}
        onSelect={onSelect}
        onRefresh={vi.fn()}
      />
    </div>
  );
  const first = await render(tree(""));
  const root = first.container;
  // Only the open group lists its files, and the open file is marked.
  expect(root.querySelectorAll('[data-testid="ai-tree-item"]')).toHaveLength(1);
  expect(root.querySelector('[aria-current="true"]')!.textContent).toContain("questionnaire");
  await first.unmount();

  // A search opens every group that has a match and hides the rest.
  await using searched = await render(tree("ado"));
  const found = [...searched.container.querySelectorAll('[data-testid="ai-tree-item"]')];
  expect(found.map((node) => node.textContent)).toEqual(["ado-query-sprint.sh"]);
  expect(searched.container.querySelector('[data-testid="ai-tree-skill"]')).toBeNull();
  found[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(onSelect).toHaveBeenCalledWith("script:ado-query-sprint.sh");

  await using empty = await render(tree("zzz"));
  expect(empty.container.querySelector('[data-testid="ai-search-empty"]')).not.toBeNull();
});

it("numbers the lines of a file and colours its header", async () => {
  const content = ["---", "name: fake-flow", "---", "# Fake flow", "Run `fetch.sh`."].join("\n");
  await using screen = await render(
    <div className="w-[700px] bg-background p-4">
      <style>{appCss}</style>
      <AiLibrarySource content={content} kind="skill" />
    </div>,
  );
  const body = screen.container.querySelector<HTMLElement>('[data-testid="ai-file"]')!;
  const rows = [...body.children];
  expect(rows).toHaveLength(5);
  expect(rows.map((row) => row.firstElementChild!.textContent)).toEqual(["1", "2", "3", "4", "5"]);
  expect(rows[4]!.textContent).toContain("Run `fetch.sh`.");
  // The key and its value are told apart.
  const [key, , value] = [...rows[1]!.lastElementChild!.children].map((part) => part.className);
  expect(key).not.toBe(value);
});
