import { describe, expect, it } from "vite-plus/test";

import {
  buildWorkflowGraph,
  categoryOf,
  collapseDiff,
  diffLines,
  displayFileName,
  displayPath,
  editRequestMessage,
  filterEntries,
  groupEntries,
  hasChanges,
  highlightFile,
  parseProposal,
  parseStepTitle,
  PROPOSAL_BEGIN,
  PROPOSAL_END,
  readLibraryFile,
  readLibraryList,
  type LibraryEntry,
} from "./aiLibrary.logic";

const entry = (kind: LibraryEntry["kind"], name: string): LibraryEntry => ({
  id: `${kind}:${name}`,
  kind,
  name,
  description: null,
});

const catalog = [
  entry("skill", "fake-flow"),
  entry("skill", "fake-review"),
  entry("skill", "ask"),
  entry("agent", "fake-agent"),
  entry("command", "fake-command"),
  entry("script", "check.sh"),
  entry("script", "lib/load.sh"),
  entry("script", "fetch.sh"),
];

const graphOf = (content: string, subject = entry("skill", "fake-flow")) =>
  buildWorkflowGraph(subject, content, catalog).steps.map((step) => [
    step.title ?? "(intro)",
    step.nodes.map((node) => node.id),
  ]);

describe("the tree", () => {
  it("puts indexed skills under Orchestrations and everything else under its own kind", () => {
    expect(categoryOf(entry("skill", "start-work"))).toBe("orchestration");
    expect(categoryOf(entry("skill", "questionnaire"))).toBe("skill");
    expect(categoryOf(entry("agent", "start-work"))).toBe("agent");
    const groups = groupEntries([entry("skill", "start-work"), entry("command", "fake-command")]);
    expect(groups.get("orchestration")?.map((item) => item.name)).toEqual(["start-work"]);
    expect(groups.get("command")?.map((item) => item.name)).toEqual(["fake-command"]);
    expect(groups.get("script")).toEqual([]);
  });
});

describe("buildWorkflowGraph", () => {
  it("makes one column per heading, in the order the file names things", () => {
    const content = [
      "---",
      "name: fake-flow",
      "---",
      "# Fake",
      "Credentials: `bash ~/.cursor/scripts/check.sh`.",
      "## Step 1: Fetch",
      "Run `bash ~/.cursor/scripts/fetch.sh` then read ~/.cursor/skills/fake-review/SKILL.md.",
      "## Step 2: Nothing here",
      "Just prose.",
      "## Step 3: Delegate",
      "Launch the `fake-agent` subagent.",
    ].join("\n");
    expect(graphOf(content)).toEqual([
      ["(intro)", ["script:check.sh"]],
      ["Step 1: Fetch", ["script:fetch.sh", "skill:fake-review"]],
      ["Step 3: Delegate", ["agent:fake-agent"]],
    ]);
  });

  it("finds each way a file names another: path, dollar, slash, backticks and bare file names", () => {
    const content = [
      "## Calls",
      "Use $fake-review, then /fake-command, then `fake-agent`, then fetch.sh, then lib/load.sh.",
    ].join("\n");
    expect(graphOf(content)).toEqual([
      [
        "Calls",
        [
          "skill:fake-review",
          "command:fake-command",
          "agent:fake-agent",
          "script:fetch.sh",
          "script:lib/load.sh",
        ],
      ],
    ]);
  });

  it("does not take a common word as a skill unless the line is about a skill or agent", () => {
    expect(graphOf("Press `ask` to continue.")).toEqual([]);
    expect(graphOf("Use the `ask` skill to continue.")).toEqual([["(intro)", ["skill:ask"]]]);
  });

  it("ignores the file itself, its frontmatter and names that are not in the library", () => {
    const content = [
      "---",
      "name: fake-flow",
      "description: calls fake-review",
      "---",
      "## Self",
      "$fake-flow and `fake-flow` and ~/.cursor/skills/not-real/SKILL.md and missing.sh",
    ].join("\n");
    expect(graphOf(content)).toEqual([]);
  });

  it("runs a prerequisites section first, and lists a node again in each step that calls it", () => {
    const content = [
      "## Step 1",
      "Run fetch.sh",
      "## Step 2",
      "Run fetch.sh again",
      "## Prerequisites",
      "Run check.sh",
    ].join("\n");
    expect(graphOf(content)).toEqual([
      ["Prerequisites", ["script:check.sh"]],
      ["Step 1", ["script:fetch.sh"]],
      ["Step 2", ["script:fetch.sh"]],
    ]);
  });

  it("counts names inside a code fence but does not read a fenced # line as a heading", () => {
    const content = [
      "## Run",
      "```bash",
      "# not a heading",
      "bash ~/.cursor/scripts/fetch.sh",
      "```",
    ].join("\n");
    expect(graphOf(content)).toEqual([["Run", ["script:fetch.sh"]]]);
  });

  it("reads a script as one list of what it calls", () => {
    const content =
      '#!/bin/bash\n## not a heading\nsource "${HOME}/.cursor/scripts/lib/load.sh"\n./fetch.sh\n';
    expect(graphOf(content, entry("script", "check.sh"))).toEqual([
      ["(intro)", ["script:lib/load.sh", "script:fetch.sh"]],
    ]);
  });
});

describe("edit requests", () => {
  const original = "---\nname: fake-flow\n---\n# Fake\n";

  it("sends the whole file and the rules, and asks for the whole file back", () => {
    const message = editRequestMessage(entry("skill", "fake-flow"), original, " Add a step. ");
    expect(message).toContain("Add a step.");
    expect(message).toContain("name: fake-flow");
    expect(message).toContain(PROPOSAL_BEGIN);
    expect(message).toContain("Do not use any tools");
  });

  it("reads the proposed file between the markers and keeps the original's final newline", () => {
    const reply = `Added a step.\n${PROPOSAL_BEGIN}\n---\nname: fake-flow\n---\n# Fake\nNew step\n${PROPOSAL_END}\n`;
    expect(parseProposal(reply, original)).toEqual({
      kind: "file",
      summary: "Added a step.",
      content: "---\nname: fake-flow\n---\n# Fake\nNew step\n",
    });
    expect(parseProposal(reply, "no newline").kind).toBe("file");
  });

  it("uses the last marker pair, and tells a refusal and a cut-off reply apart", () => {
    const twice = `${PROPOSAL_BEGIN}\nold\n${PROPOSAL_END}\nActually:\n${PROPOSAL_BEGIN}\nnew\n${PROPOSAL_END}`;
    expect(parseProposal(twice, "x\n")).toMatchObject({ kind: "file", content: "new\n" });
    expect(parseProposal("I would not do that.", original)).toEqual({
      kind: "none",
      reply: "I would not do that.",
    });
    expect(parseProposal(`Here:\n${PROPOSAL_BEGIN}\nhalf`, original)).toEqual({
      kind: "incomplete",
    });
  });
});

describe("diffLines", () => {
  it("marks added and removed lines and nothing else", () => {
    const rows = diffLines("a\nb\nc\n", "a\nB\nc\nd\n");
    expect(rows).toEqual([
      { kind: "same", text: "a", at: 0 },
      { kind: "del", text: "b", at: 1 },
      { kind: "add", text: "B", at: 2 },
      { kind: "same", text: "c", at: 3 },
      { kind: "add", text: "d", at: 4 },
    ]);
    expect(hasChanges(rows)).toBe(true);
    expect(hasChanges(diffLines("a\n", "a\n"))).toBe(false);
  });

  it("hides long unchanged runs and says how many lines it hid", () => {
    const before = Array.from({ length: 20 }, (_, index) => `line ${index}`).join("\n");
    const after = before.replace("line 10", "changed");
    const rows = collapseDiff(diffLines(before, after), 2);
    expect(rows.filter((row) => row.kind === "gap")).toEqual([
      { kind: "gap", hidden: 8, at: 0 },
      { kind: "gap", hidden: 7, at: 14 },
    ]);
    // Every row has its own key.
    expect(new Set(rows.map((row) => row.at)).size).toBe(rows.length);
    expect(rows.filter((row) => row.kind === "add")).toHaveLength(1);
  });
});

describe("API responses", () => {
  it("reads a list and a file, and rejects anything else", () => {
    const item = { id: "skill:fake", kind: "skill", name: "fake", description: null };
    expect(readLibraryList({ entries: [item] })).toEqual([item]);
    expect(readLibraryList({ entries: [{ ...item, kind: "plugin" }] })).toBeNull();
    expect(readLibraryFile({ entry: item, content: "x", hash: "h" })?.hash).toBe("h");
    expect(readLibraryFile({ entry: item })).toBeNull();
  });
});

describe("the shape of each stage", () => {
  const stages = (content: string) =>
    buildWorkflowGraph(entry("skill", "fake-flow"), content, catalog).steps.map((step) => ({
      title: step.title,
      conditional: step.conditional,
      decision: step.decision,
      nodes: step.nodes.length,
    }));

  it("marks a stage that only runs sometimes as conditional", () => {
    const content = [
      "## Step 1: Fetch",
      "Run fetch.sh.",
      "## Step 2: Fall back to the backlog",
      "Run check.sh.",
      "## When the environment is not Cursor",
      "Use $fake-review.",
      "## Hand off",
      "Use $fake-review.",
    ].join("\n");
    expect(stages(content).map((stage) => stage.conditional)).toEqual([false, true, true, false]);
  });

  it("keeps a heading that is a choice and calls nothing, in the order of the file", () => {
    const content = [
      "## Step 1: Query",
      "Run fetch.sh.",
      "## Step 2: Pick",
      "Ask the user which ticket.",
      "## Step 3: Hand off",
      "Use $fake-review.",
    ].join("\n");
    expect(stages(content)).toEqual([
      { title: "Step 1: Query", conditional: false, decision: false, nodes: 1 },
      { title: "Step 2: Pick", conditional: false, decision: true, nodes: 0 },
      { title: "Step 3: Hand off", conditional: false, decision: false, nodes: 1 },
    ]);
    // Any other heading that calls nothing is still left out.
    expect(stages("## Notes\nJust prose.")).toEqual([]);
  });

  it("splits a numbered heading into its number and its words", () => {
    expect(parseStepTitle("Step 2: Fall back to Quick Hits")).toEqual({
      number: 2,
      name: "Fall back to Quick Hits",
    });
    expect(parseStepTitle("Step 10 - Hand off")).toEqual({ number: 10, name: "Hand off" });
    expect(parseStepTitle("Overview")).toEqual({ number: null, name: "Overview" });
  });
});

describe("what the page shows for a file", () => {
  it("names where each kind of file lives", () => {
    expect(displayPath(entry("skill", "find-work"))).toBe("~/.cursor/skills/find-work/SKILL.md");
    expect(displayFileName(entry("skill", "find-work"))).toBe("SKILL.md");
    expect(displayPath(entry("agent", "pr-analyst"))).toBe("~/.cursor/agents/pr-analyst.md");
    expect(displayPath(entry("command", "commit"))).toBe("~/.cursor/commands/commit.md");
    expect(displayFileName(entry("script", "lib/load.sh"))).toBe("load.sh");
  });

  it("filters the tree by every word typed, in the name or the description", () => {
    const entries = [
      { ...entry("skill", "find-work"), description: "Find the next ticket" },
      { ...entry("skill", "ado-pr"), description: "Create the pull request" },
      entry("script", "ado-query-sprint.sh"),
    ];
    expect(filterEntries(entries, "").length).toBe(3);
    expect(filterEntries(entries, "ADO").map((item) => item.name)).toEqual([
      "ado-pr",
      "ado-query-sprint.sh",
    ]);
    expect(filterEntries(entries, "pull request").map((item) => item.name)).toEqual(["ado-pr"]);
    expect(filterEntries(entries, "nothing like it")).toEqual([]);
  });

  it("colours the header, headings and inline code of a skill, and only comments of a script", () => {
    const rows = highlightFile(
      ["---", "name: fake", "---", "# Title", "Run `fetch.sh` now", "", "name: not a header"].join(
        "\n",
      ),
      "skill",
    );
    expect(rows.map((row) => row.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(rows[0]!.tokens).toEqual([{ text: "---", tone: "muted" }]);
    expect(rows[1]!.tokens.map((token) => token.tone)).toEqual(["key", "muted", "value"]);
    expect(rows[3]!.tokens).toEqual([{ text: "# Title", tone: "heading" }]);
    expect(rows[4]!.tokens).toEqual([
      { text: "Run ", tone: "plain" },
      { text: "`fetch.sh`", tone: "code" },
      { text: " now", tone: "plain" },
    ]);
    expect(rows[5]!.tokens).toEqual([]);
    // After the closing fence, `key: value` is ordinary prose.
    expect(rows[6]!.tokens).toEqual([{ text: "name: not a header", tone: "plain" }]);

    const script = highlightFile("#!/bin/bash\necho hi", "script");
    expect(script.map((row) => row.tokens[0]!.tone)).toEqual(["muted", "plain"]);
  });
});
