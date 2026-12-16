import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

/**
 * Fork feature: the user's own skills, subagents, commands and scripts under one root (the Cursor
 * config folder). Cursor's built-in `skills-cursor` folder is never read: it is not ours to manage.
 */
export const AI_LIBRARY_KINDS = ["skill", "agent", "command", "script"] as const;
export type AiLibraryKind = (typeof AI_LIBRARY_KINDS)[number];

export interface AiLibraryEntry {
  readonly id: string;
  readonly kind: AiLibraryKind;
  readonly name: string;
  readonly description: string | null;
}

export interface AiLibraryFile {
  readonly entry: AiLibraryEntry;
  readonly content: string;
  /** Identifies this exact text, so a save can tell that the file changed on disk meanwhile. */
  readonly hash: string;
}

export interface AiLibraryVersion {
  readonly version: string;
  /** When the version was replaced, in milliseconds since the epoch. */
  readonly savedAt: number;
}

export class AiLibraryError extends Schema.TaggedError<AiLibraryError>()("AiLibraryError", {
  code: Schema.Literals(["not-found", "invalid", "conflict"]),
  message: Schema.String,
}) {}

/** The biggest file a save will write. The largest skill today is about 30 KB. */
export const MAX_CONTENT_BYTES = 512 * 1024;
const MAX_HISTORY_LISTED = 50;
const SCRIPT_EXTENSIONS = new Set([".sh", ".py", ".js", ".mjs", ".ts"]);
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

const fail = (code: AiLibraryError["code"], message: string) =>
  Effect.fail(new AiLibraryError({ code, message }));

export const entryId = (kind: AiLibraryKind, name: string): string => `${kind}:${name}`;

/** The kind and name in an id. A name that could leave its folder is refused. */
export const parseEntryId = Effect.fn("AiLibrary.parseEntryId")(function* (id: string) {
  const separator = id.indexOf(":");
  const kind = id.slice(0, separator);
  const name = id.slice(separator + 1);
  if (!AI_LIBRARY_KINDS.includes(kind as AiLibraryKind) || !NAME_PATTERN.test(name)) {
    return yield* fail("invalid", "That is not a skill, subagent, command or script.");
  }
  return { kind: kind as AiLibraryKind, name };
});

/** The file for an entry. The name has already been checked, so it cannot leave its folder. */
export const entryPath = Effect.fn("AiLibrary.entryPath")(function* (
  root: string,
  kind: AiLibraryKind,
  name: string,
) {
  const path = yield* Path.Path;
  switch (kind) {
    case "skill":
      return path.join(root, "skills", name, "SKILL.md");
    case "agent":
      return path.join(root, "agents", `${name}.md`);
    case "command":
      return path.join(root, "commands", `${name}.md`);
    case "script":
      return path.join(root, "scripts", name);
  }
});

/** The value of one top-level `key: value` line in a Markdown file's frontmatter. */
export function frontmatterValue(content: string, key: string): string | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (match === null) return null;
  for (const line of match[1]!.split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator <= 0 || line.slice(0, separator).trim() !== key) continue;
    const value = line
      .slice(separator + 1)
      .trim()
      .replace(/^(["'])(.*)\1$/, "$2");
    return value === "" ? null : value;
  }
  return null;
}

function describe(kind: AiLibraryKind, content: string): string | null {
  if (kind === "script") {
    const purpose = /^#\s*Purpose:\s*(.+)$/m.exec(content);
    return purpose ? purpose[1]!.trim() : null;
  }
  return frontmatterValue(content, "description");
}

const isVisible = (name: string) => !name.startsWith(".") && !name.startsWith("_");

/** The text of a file, or null when it is missing or is not a file. */
const readTextIfFile = Effect.fn("AiLibrary.readTextIfFile")(
  function* (file: string) {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(file);
    return info.type === "File" ? yield* fs.readFileString(file) : null;
  },
  Effect.orElseSucceed(() => null),
);

/** The names in a folder, or none when it is missing. */
const listDirectory = Effect.fn("AiLibrary.listDirectory")(
  function* (directory: string) {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readDirectory(directory);
  },
  Effect.orElseSucceed((): ReadonlyArray<string> => []),
);

const listScripts = Effect.fn("AiLibrary.listScripts")(function* (
  directory: string,
  prefix: string,
): Effect.fn.Return<string[], never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found: string[] = [];
  for (const name of yield* listDirectory(directory)) {
    if (!isVisible(name) || name === "node_modules") continue;
    const full = path.join(directory, name);
    const relative = prefix === "" ? name : `${prefix}/${name}`;
    const info = yield* fs.stat(full).pipe(Effect.orElseSucceed(() => null));
    if (info?.type === "Directory") found.push(...(yield* listScripts(full, relative)));
    else if (info?.type === "File" && SCRIPT_EXTENSIONS.has(path.extname(name))) {
      found.push(relative);
    }
  }
  return found;
});

/** Every skill, subagent, command and script under `root`, sorted by name within each kind. */
export const listLibrary = Effect.fn("AiLibrary.list")(function* (root: string) {
  const path = yield* Path.Path;
  const entries: AiLibraryEntry[] = [];
  const add = Effect.fn("AiLibrary.list.add")(function* (kind: AiLibraryKind, name: string) {
    const content = yield* readTextIfFile(yield* entryPath(root, kind, name));
    if (content === null) return;
    entries.push({ id: entryId(kind, name), kind, name, description: describe(kind, content) });
  });
  for (const name of yield* listDirectory(path.join(root, "skills"))) {
    if (isVisible(name) && NAME_PATTERN.test(name)) yield* add("skill", name);
  }
  for (const [kind, folder] of [
    ["agent", "agents"],
    ["command", "commands"],
  ] as const) {
    for (const file of yield* listDirectory(path.join(root, folder))) {
      if (!isVisible(file) || !file.endsWith(".md")) continue;
      const name = file.slice(0, -".md".length);
      if (NAME_PATTERN.test(name)) yield* add(kind, name);
    }
  }
  for (const name of yield* listScripts(path.join(root, "scripts"), "")) {
    if (NAME_PATTERN.test(name)) yield* add("script", name);
  }
  const order = (kind: AiLibraryKind) => AI_LIBRARY_KINDS.indexOf(kind);
  return entries.toSorted((a, b) => order(a.kind) - order(b.kind) || a.name.localeCompare(b.name));
});

/** Identifies one exact text. */
export const hashContent = Effect.fn("AiLibrary.hash")(function* (content: string) {
  const digest = yield* Digest.Digest;
  return (yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(content))).slice(0, 16);
});

export const readEntry = Effect.fn("AiLibrary.read")(function* (root: string, id: string) {
  const { kind, name } = yield* parseEntryId(id);
  const content = yield* readTextIfFile(yield* entryPath(root, kind, name));
  if (content === null) return yield* fail("not-found", "That file no longer exists.");
  return {
    entry: { id, kind, name, description: describe(kind, content) },
    content,
    hash: yield* hashContent(content),
  } satisfies AiLibraryFile;
});

const historyFolder = (path: Path.Path, historyRoot: string, id: string) =>
  path.join(historyRoot, id.replace(/[:/]/g, "__"));

/**
 * Why `next` may not replace `current`, or null when it may. A skill or subagent keeps its
 * frontmatter and its name; a save must not leave one the tools can no longer read.
 */
export function rejectReplacement(
  kind: AiLibraryKind,
  current: string,
  next: string,
): string | null {
  if (next.trim() === "") return "The new file is empty.";
  if (new TextEncoder().encode(next).length > MAX_CONTENT_BYTES) {
    return "The new file is too large.";
  }
  if (kind === "script") return null;
  if (current.startsWith("---")) {
    if (!next.startsWith("---") || frontmatterValue(next, "name") === null) {
      return "The new file lost its frontmatter or its name.";
    }
    if (frontmatterValue(next, "name") !== frontmatterValue(current, "name")) {
      return "The new file changed the name. Renaming is not allowed here.";
    }
  }
  return null;
}

/**
 * Replaces one file, after keeping the old text in `historyRoot`. Refuses when the file changed on
 * disk since `baseHash` was read, so an edit never overwrites a newer change.
 */
export const saveEntry = Effect.fn("AiLibrary.save")(function* (
  root: string,
  historyRoot: string,
  input: { readonly id: string; readonly content: string; readonly baseHash: string },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { kind, name } = yield* parseEntryId(input.id);
  const file = yield* entryPath(root, kind, name);
  const current = yield* readTextIfFile(file);
  if (current === null) return yield* fail("not-found", "That file no longer exists.");
  if ((yield* hashContent(current)) !== input.baseHash) {
    return yield* fail("conflict", "The file changed on disk after you opened it.");
  }
  const rejection = rejectReplacement(kind, current, input.content);
  if (rejection !== null) return yield* fail("invalid", rejection);
  const folder = historyFolder(path, historyRoot, input.id);
  yield* fs.makeDirectory(folder, { recursive: true });
  // The old text is kept first; if the write then fails, nothing was lost.
  const savedAt = yield* Clock.currentTimeMillis;
  yield* fs.writeFileString(path.join(folder, `${savedAt}.txt`), current);
  // Writing in place keeps the file's permissions, so a script stays executable.
  yield* fs.writeFileString(file, input.content);
  return yield* readEntry(root, input.id);
});

export const listVersions = Effect.fn("AiLibrary.versions")(function* (
  historyRoot: string,
  id: string,
) {
  const path = yield* Path.Path;
  yield* parseEntryId(id);
  const names = yield* listDirectory(historyFolder(path, historyRoot, id));
  return names
    .map((name) => /^(\d+)\.txt$/.exec(name)?.[1])
    .filter((version): version is string => version !== undefined)
    .toSorted((a, b) => Number(b) - Number(a))
    .slice(0, MAX_HISTORY_LISTED)
    .map((version): AiLibraryVersion => ({ version, savedAt: Number(version) }));
});

export const readVersion = Effect.fn("AiLibrary.version")(function* (
  historyRoot: string,
  id: string,
  version: string,
) {
  const path = yield* Path.Path;
  yield* parseEntryId(id);
  if (!/^\d+$/.test(version)) return yield* fail("invalid", "That is not a saved version.");
  const content = yield* readTextIfFile(
    path.join(historyFolder(path, historyRoot, id), `${version}.txt`),
  );
  if (content === null) return yield* fail("not-found", "That version no longer exists.");
  return content;
});
