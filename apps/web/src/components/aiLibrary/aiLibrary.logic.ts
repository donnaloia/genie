import * as Schema from "effect/Schema";

/** The four kinds of file the AI library page manages. Cursor's built-in skills are not among them. */
export const LibraryKind = Schema.Literals(["skill", "agent", "command", "script"]);
export type LibraryKind = typeof LibraryKind.Type;

export const LibraryEntry = Schema.Struct({
  id: Schema.String,
  kind: LibraryKind,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
});
export type LibraryEntry = typeof LibraryEntry.Type;

export const LibraryFile = Schema.Struct({
  entry: LibraryEntry,
  content: Schema.String,
  hash: Schema.String,
});
export type LibraryFile = typeof LibraryFile.Type;

const ListResponse = Schema.Struct({ entries: Schema.Array(LibraryEntry) });
const VersionsResponse = Schema.Struct({
  versions: Schema.Array(Schema.Struct({ version: Schema.String, savedAt: Schema.Number })),
});
const VersionResponse = Schema.Struct({ content: Schema.String });
const ReplyResponse = Schema.Struct({ text: Schema.String });
const ErrorResponse = Schema.Struct({ error: Schema.String, code: Schema.optional(Schema.String) });

const decodeList = Schema.decodeUnknownOption(ListResponse);
const decodeFile = Schema.decodeUnknownOption(LibraryFile);
const decodeVersions = Schema.decodeUnknownOption(VersionsResponse);
const decodeVersion = Schema.decodeUnknownOption(VersionResponse);
const decodeReply = Schema.decodeUnknownOption(ReplyResponse);
const decodeError = Schema.decodeUnknownOption(ErrorResponse);

export const readLibraryList = (value: unknown): ReadonlyArray<LibraryEntry> | null => {
  const result = decodeList(value);
  return result._tag === "Some" ? result.value.entries : null;
};
export const readLibraryFile = (value: unknown): LibraryFile | null => {
  const result = decodeFile(value);
  return result._tag === "Some" ? result.value : null;
};
export const readVersions = (value: unknown) => {
  const result = decodeVersions(value);
  return result._tag === "Some" ? result.value.versions : null;
};
export const readVersionContent = (value: unknown): string | null => {
  const result = decodeVersion(value);
  return result._tag === "Some" ? result.value.content : null;
};
export const readReplyText = (value: unknown): string | null => {
  const result = decodeReply(value);
  return result._tag === "Some" ? result.value.text : null;
};
export const readLibraryError = (
  value: unknown,
): { message: string; code: string | null } | null => {
  const result = decodeError(value);
  return result._tag === "Some"
    ? { message: result.value.error, code: result.value.code ?? null }
    : null;
};

// The tree

/** The index of orchestrations: the "god level" skills that run a whole workflow. Add a skill's id here to list it under Orchestrations. */
export const ORCHESTRATION_IDS: ReadonlySet<string> = new Set([
  "skill:start-work",
  "skill:find-work",
  "skill:ado-pr",
  "skill:commit",
  "skill:review-ticket",
  "skill:code-review",
  "skill:address-comments",
  "skill:analyze-pr-feedback",
]);

export type TreeCategory = "orchestration" | "skill" | "agent" | "command" | "script";

export const TREE_CATEGORIES: ReadonlyArray<TreeCategory> = [
  "orchestration",
  "skill",
  "agent",
  "command",
  "script",
];

export const categoryOf = (entry: Pick<LibraryEntry, "id" | "kind">): TreeCategory =>
  entry.kind === "skill" && ORCHESTRATION_IDS.has(entry.id) ? "orchestration" : entry.kind;

export function groupEntries(
  entries: ReadonlyArray<LibraryEntry>,
): ReadonlyMap<TreeCategory, ReadonlyArray<LibraryEntry>> {
  const groups = new Map<TreeCategory, LibraryEntry[]>(
    TREE_CATEGORIES.map((category) => [category, []]),
  );
  for (const entry of entries) groups.get(categoryOf(entry))!.push(entry);
  return groups;
}

// The graph

export interface GraphNode {
  readonly id: string;
  readonly kind: LibraryKind;
  readonly label: string;
}

/** One stage of the flow: the things the file calls under one heading, in the order it names them. */
export interface GraphStep {
  /** The section's heading, or null for what the file says before its first heading. */
  readonly title: string | null;
  readonly nodes: ReadonlyArray<GraphNode>;
  /** True when the heading says the stage only runs sometimes ("Fall back to…", "When…", "If…"). */
  readonly conditional: boolean;
  /** True for a heading that is a choice made by a person or the agent ("Pick") and calls nothing. */
  readonly decision: boolean;
}

/** A heading split into the number a "Step 2:" heading carries and the words after it. */
export function parseStepTitle(title: string): {
  readonly number: number | null;
  readonly name: string;
} {
  const match = /^step\s*(\d+)\s*[:.\-–—]?\s*(.*)$/i.exec(title.trim());
  if (match === null) return { number: null, name: title.trim() };
  return { number: Number(match[1]), name: match[2]!.trim() };
}

export interface WorkflowGraph {
  readonly root: GraphNode;
  readonly steps: ReadonlyArray<GraphStep>;
}

interface Catalog {
  readonly byId: ReadonlyMap<string, LibraryEntry>;
  /** A script's file name to its full names, for a mention that leaves out the folder. */
  readonly scriptsByBasename: ReadonlyMap<string, ReadonlyArray<string>>;
}

function makeCatalog(entries: ReadonlyArray<LibraryEntry>): Catalog {
  const scriptsByBasename = new Map<string, string[]>();
  for (const entry of entries) {
    if (entry.kind !== "script") continue;
    const basename = entry.name.slice(entry.name.lastIndexOf("/") + 1);
    scriptsByBasename.set(basename, [...(scriptsByBasename.get(basename) ?? []), entry.name]);
  }
  return { byId: new Map(entries.map((entry) => [entry.id, entry])), scriptsByBasename };
}

interface Mention {
  readonly index: number;
  readonly end: number;
  readonly id: string;
}

const PATH_PATTERN = /\.cursor\/(skills|agents|commands|scripts)\/([A-Za-z0-9._/-]+)/g;
const DOLLAR_PATTERN = /(?<![\w`])\$([a-z][a-z0-9-]*)/g;
const SLASH_PATTERN = /(?<![\w/.~$-])\/([a-z][a-z0-9-]*)(?![\w/.-])/g;
const TICK_PATTERN = /`([a-z][a-z0-9-]*)`/g;
const BARE_PATTERN = /(?<![\w./$~`-])([a-z][a-z0-9]*(?:-[a-z0-9]+)+)(?![\w/-])/g;
const SCRIPT_PATTERN = /(?<![\w-])([A-Za-z0-9][A-Za-z0-9._/-]*\.(?:sh|py|mjs|js|ts))(?![\w-])/g;

/** The first of these ids the catalog holds. */
const firstKnown = (catalog: Catalog, ...ids: string[]) =>
  ids.find((id) => catalog.byId.has(id)) ?? null;

/** The script a mention names: the whole name, else the file name when only one script has it. */
function resolveScript(catalog: Catalog, name: string): string | null {
  const exact = `script:${name}`;
  if (catalog.byId.has(exact)) return exact;
  const basename = name.slice(name.lastIndexOf("/") + 1);
  const named = catalog.scriptsByBasename.get(basename);
  return named?.length === 1 ? `script:${named[0]}` : null;
}

/** Every skill, subagent, command or script a line names, left to right. */
function mentionsIn(line: string, catalog: Catalog): Mention[] {
  const found: Mention[] = [];
  const taken = (index: number, end: number) =>
    found.some((mention) => index < mention.end && end > mention.index);
  const add = (index: number, end: number, id: string | null) => {
    if (id !== null && !taken(index, end)) found.push({ index, end, id });
  };

  for (const match of line.matchAll(PATH_PATTERN)) {
    const [whole, folder, rest = ""] = match;
    const trimmed = rest.replace(/[.,;:)/-]+$/, "");
    let id: string | null = null;
    if (folder === "skills") id = firstKnown(catalog, `skill:${trimmed.split("/")[0]}`);
    else if (folder === "agents") id = firstKnown(catalog, `agent:${trimmed.replace(/\.md$/, "")}`);
    else if (folder === "commands") {
      id = firstKnown(catalog, `command:${trimmed.replace(/\.md$/, "")}`);
    } else id = resolveScript(catalog, trimmed);
    add(match.index, match.index + whole.length, id);
  }
  for (const match of line.matchAll(SCRIPT_PATTERN)) {
    add(match.index, match.index + match[0].length, resolveScript(catalog, match[1]!));
  }
  for (const match of line.matchAll(DOLLAR_PATTERN)) {
    add(match.index, match.index + match[0].length, firstKnown(catalog, `skill:${match[1]}`));
  }
  for (const match of line.matchAll(SLASH_PATTERN)) {
    const name = match[1]!;
    add(
      match.index,
      match.index + match[0].length,
      firstKnown(catalog, `command:${name}`, `skill:${name}`),
    );
  }
  const mentionsKind = /\b(skill|subagent|sub-agent|agent|command)\b/i.test(line);
  for (const match of line.matchAll(TICK_PATTERN)) {
    const name = match[1]!;
    // A bare word such as `commit` is too common to count unless the line is about a skill or agent.
    if (!name.includes("-") && !mentionsKind) continue;
    add(
      match.index,
      match.index + match[0].length,
      firstKnown(catalog, `skill:${name}`, `agent:${name}`, `command:${name}`),
    );
  }
  for (const match of line.matchAll(BARE_PATTERN)) {
    const name = match[1]!;
    add(
      match.index,
      match.index + match[0].length,
      firstKnown(catalog, `skill:${name}`, `agent:${name}`, `command:${name}`),
    );
  }
  return found.toSorted((a, b) => a.index - b.index);
}

const HEADING_PATTERN = /^(#{2,3})\s+(.+?)\s*#*\s*$/;
const FIRST_PATTERN = /prerequisite|credential|before you start|setup/i;
const CONDITIONAL_PATTERN =
  /^(?:step\s*\d+\s*[:.\-–—]?\s*)?(?:fall\s?back|if\b|when\b|otherwise|optional|only if|unless)/i;
const DECISION_PATTERN =
  /^(?:step\s*\d+\s*[:.\-–—]?\s*)?(?:pick|choose|decide|select|confirm|ask)\b/i;

const isConditional = (title: string | null): boolean =>
  title !== null && CONDITIONAL_PATTERN.test(title.trim());
const isDecision = (title: string | null): boolean =>
  title !== null && DECISION_PATTERN.test(title.trim());

const nodeFor = (entry: LibraryEntry): GraphNode => ({
  id: entry.id,
  kind: entry.kind,
  label: entry.name,
});

/**
 * The flow of one file, left to right: one column per `##` or `###` heading, holding what that
 * section calls, in the order it names them. What the file says before its first heading comes
 * first, then a "Prerequisites" or credentials section whatever its place in the file. Sections
 * that call nothing are left out.
 */
export function buildWorkflowGraph(
  entry: LibraryEntry,
  content: string,
  entries: ReadonlyArray<LibraryEntry>,
): WorkflowGraph {
  const catalog = makeCatalog(entries);
  const lines = content.split(/\r?\n/);
  let start = 0;
  if (lines[0]?.trim() === "---") {
    const close = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if (close > 0) start = close + 1;
  }
  const isScript = entry.kind === "script";
  const sections: { title: string | null; nodes: GraphNode[] }[] = [{ title: null, nodes: [] }];
  const asStep = (section: { title: string | null; nodes: GraphNode[] }): GraphStep => ({
    title: section.title,
    nodes: section.nodes,
    conditional: isConditional(section.title),
    decision: section.nodes.length === 0,
  });
  let inFence = false;
  for (const line of lines.slice(start)) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const heading = isScript || inFence ? null : HEADING_PATTERN.exec(line);
    if (heading) {
      sections.push({ title: heading[2]!.replace(/[`*]/g, ""), nodes: [] });
      continue;
    }
    const current = sections[sections.length - 1]!;
    for (const mention of mentionsIn(line, catalog)) {
      if (mention.id === entry.id) continue;
      const target = catalog.byId.get(mention.id);
      if (target && !current.nodes.some((node) => node.id === target.id)) {
        current.nodes.push(nodeFor(target));
      }
    }
  }
  const [intro, ...rest] = sections;
  // A heading that calls nothing is dropped, unless it is a choice, which the flow shows as a decision.
  const filled = rest.filter(
    (section) => section.nodes.length > 0 || (!isScript && isDecision(section.title)),
  );
  const steps = [
    ...(intro!.nodes.length > 0 ? [intro!] : []),
    ...filled.filter((section) => section.title !== null && FIRST_PATTERN.test(section.title)),
    ...filled.filter((section) => section.title === null || !FIRST_PATTERN.test(section.title)),
  ].map(asStep);
  return { root: nodeFor(entry), steps };
}

// Asking an agent for an edit

export const PROPOSAL_BEGIN = "<<<T3_FILE_BEGIN>>>";
export const PROPOSAL_END = "<<<T3_FILE_END>>>";
const CURRENT_BEGIN = "<<<CURRENT_FILE_BEGIN>>>";
const CURRENT_END = "<<<CURRENT_FILE_END>>>";

export const editThreadTitle = (entry: Pick<LibraryEntry, "kind" | "name">): string =>
  `AI library: ${entry.kind} ${entry.name}`;

/**
 * The one message an edit thread gets. It holds the whole file, so the agent needs no tools, and it
 * asks for the whole new file back. Nothing is written until the user accepts the result.
 */
export function editRequestMessage(
  entry: Pick<LibraryEntry, "kind" | "name">,
  content: string,
  request: string,
): string {
  return [
    `You are editing one ${entry.kind} file in my personal AI library: "${entry.name}".`,
    "Do not use any tools. Everything you need is in this message, and nothing is saved until I accept your result.",
    "",
    "Change requested:",
    request.trim(),
    "",
    "Rules:",
    "- Reply with one short sentence saying what you changed.",
    `- Then give the COMPLETE updated file between a line that says ${PROPOSAL_BEGIN} and a line that says ${PROPOSAL_END}. Put nothing after the end line.`,
    "- Change only what the request needs. Keep every other line exactly as it is, including the frontmatter and its name.",
    "- Do not wrap the file in a code fence, and do not put the marker lines inside the file.",
    "- If the change cannot be made safely, reply without the marker lines and say why.",
    "",
    "Current file:",
    CURRENT_BEGIN,
    content.replace(/\n$/, ""),
    CURRENT_END,
  ].join("\n");
}

export type Proposal =
  | { readonly kind: "file"; readonly summary: string; readonly content: string }
  | { readonly kind: "incomplete" }
  | { readonly kind: "none"; readonly reply: string };

/** What an agent's reply to `editRequestMessage` proposes. A reply without the markers is a refusal or a question. */
export function parseProposal(reply: string, original: string): Proposal {
  const begin = reply.lastIndexOf(PROPOSAL_BEGIN);
  if (begin < 0) return { kind: "none", reply: reply.trim() };
  const end = reply.indexOf(PROPOSAL_END, begin);
  if (end < 0) return { kind: "incomplete" };
  const summary = reply.slice(0, begin).trim();
  const body = reply.slice(begin + PROPOSAL_BEGIN.length, end).replace(/^\r?\n/, "");
  // Keep the file's own ending, so a saved edit does not show a change on the last line.
  const trimmed = body.replace(/\s+$/, "");
  const content = original.endsWith("\n") || original === "" ? `${trimmed}\n` : trimmed;
  return { kind: "file", summary, content };
}

// The diff

export type DiffRow =
  | { readonly kind: "same" | "add" | "del"; readonly text: string; readonly at: number }
  | { readonly kind: "gap"; readonly hidden: number; readonly at: number };

/** A line diff of two texts. Whole files here are a few hundred lines, so the plain table is fast enough. */
export function diffLines(before: string, after: string): ReadonlyArray<DiffRow> {
  const a = before === "" ? [] : before.replace(/\n$/, "").split("\n");
  const b = after === "" ? [] : after.replace(/\n$/, "").split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail += 1;
  }
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const rows: { kind: "same" | "add" | "del"; text: string }[] = a
    .slice(0, head)
    .map((text) => ({ kind: "same", text }));
  const width = midB.length + 1;
  const lengths = new Uint32Array((midA.length + 1) * width);
  for (let i = midA.length - 1; i >= 0; i -= 1) {
    for (let j = midB.length - 1; j >= 0; j -= 1) {
      lengths[i * width + j] =
        midA[i] === midB[j]
          ? lengths[(i + 1) * width + j + 1]! + 1
          : Math.max(lengths[(i + 1) * width + j]!, lengths[i * width + j + 1]!);
    }
  }
  let i = 0;
  let j = 0;
  while (i < midA.length || j < midB.length) {
    if (i < midA.length && j < midB.length && midA[i] === midB[j]) {
      rows.push({ kind: "same", text: midA[i]! });
      i += 1;
      j += 1;
    } else if (
      i < midA.length &&
      (j === midB.length || lengths[(i + 1) * width + j]! >= lengths[i * width + j + 1]!)
    ) {
      rows.push({ kind: "del", text: midA[i]! });
      i += 1;
    } else {
      rows.push({ kind: "add", text: midB[j]! });
      j += 1;
    }
  }
  for (const text of a.slice(a.length - tail)) rows.push({ kind: "same", text });
  // Each row carries its place in the full diff, which is also its stable key.
  return rows.map((row, at) => ({ ...row, at }));
}

/** Hides runs of unchanged lines, keeping `context` lines around each change. */
export function collapseDiff(rows: ReadonlyArray<DiffRow>, context = 3): ReadonlyArray<DiffRow> {
  const keep = rows.map((row) => row.kind !== "same");
  const near = keep.map((_, index) => {
    for (let offset = -context; offset <= context; offset += 1) {
      if (keep[index + offset]) return true;
    }
    return false;
  });
  const result: DiffRow[] = [];
  let hidden = 0;
  rows.forEach((row, index) => {
    if (near[index]) {
      if (hidden > 0) result.push({ kind: "gap", hidden, at: index - hidden });
      hidden = 0;
      result.push(row);
    } else hidden += 1;
  });
  if (hidden > 0) result.push({ kind: "gap", hidden, at: rows.length - hidden });
  return result;
}

export const hasChanges = (rows: ReadonlyArray<DiffRow>) =>
  rows.some((row) => row.kind === "add" || row.kind === "del");

// The page's presentation of one file

/** Where a file lives, for display: `~/.cursor/skills/<name>/SKILL.md`, and so on. */
export function displayPath(entry: Pick<LibraryEntry, "kind" | "name">): string {
  switch (entry.kind) {
    case "skill":
      return `~/.cursor/skills/${entry.name}/SKILL.md`;
    case "agent":
      return `~/.cursor/agents/${entry.name}.md`;
    case "command":
      return `~/.cursor/commands/${entry.name}.md`;
    case "script":
      return `~/.cursor/scripts/${entry.name}`;
  }
}

/** The file's own name: `SKILL.md` for a skill, else the last part of its path. */
export function displayFileName(entry: Pick<LibraryEntry, "kind" | "name">): string {
  const path = displayPath(entry);
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The entries whose name or description contains every word typed, case ignored. */
export function filterEntries(
  entries: ReadonlyArray<LibraryEntry>,
  query: string,
): ReadonlyArray<LibraryEntry> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries;
  return entries.filter((entry) => {
    const haystack = `${entry.name} ${entry.description ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export type Tone = "plain" | "muted" | "key" | "heading" | "code" | "value";

export interface Token {
  readonly text: string;
  readonly tone: Tone;
}

/**
 * Colours one line of a skill, agent or command: the `---` fences and `key: value` lines of the
 * header, `#` headings, and `inline code`. `inFrontmatter` says whether the line sits between the
 * fences. A script's lines are only dimmed when they are comments.
 */
export function highlightLine(
  line: string,
  context: { readonly kind: LibraryKind; readonly inFrontmatter: boolean },
): ReadonlyArray<Token> {
  if (line === "") return [];
  if (context.kind === "script") {
    return [{ text: line, tone: /^\s*#/.test(line) ? "muted" : "plain" }];
  }
  if (line.trim() === "---") return [{ text: line, tone: "muted" }];
  if (context.inFrontmatter) {
    const pair = /^([A-Za-z0-9_-]+)(:\s*)(.*)$/.exec(line);
    if (pair) {
      return [
        { text: pair[1]!, tone: "key" },
        { text: pair[2]!, tone: "muted" },
        ...(pair[3] === "" ? [] : [{ text: pair[3]!, tone: "value" as const }]),
      ];
    }
    return [{ text: line, tone: "plain" }];
  }
  if (/^#{1,6}\s/.test(line)) return [{ text: line, tone: "heading" }];
  const tokens: Token[] = [];
  let rest = line;
  for (;;) {
    const open = rest.indexOf("`");
    const close = open === -1 ? -1 : rest.indexOf("`", open + 1);
    if (open === -1 || close === -1) break;
    if (open > 0) tokens.push({ text: rest.slice(0, open), tone: "plain" });
    tokens.push({ text: rest.slice(open, close + 1), tone: "code" });
    rest = rest.slice(close + 1);
  }
  if (rest !== "") tokens.push({ text: rest, tone: "plain" });
  return tokens;
}

/** Each line of a file with its colours. The header between the first two `---` lines is marked. */
export function highlightFile(
  content: string,
  kind: LibraryKind,
): ReadonlyArray<{ readonly number: number; readonly tokens: ReadonlyArray<Token> }> {
  const lines = content.split(/\r?\n/);
  let frontmatterEnd = -1;
  if (kind !== "script" && lines[0]?.trim() === "---") {
    frontmatterEnd = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  }
  return lines.map((line, index) => ({
    number: index + 1,
    tokens: highlightLine(line, {
      kind,
      inFrontmatter: frontmatterEnd > 0 && index > 0 && index < frontmatterEnd,
    }),
  }));
}
