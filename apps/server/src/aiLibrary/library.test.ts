import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  frontmatterValue,
  hashContent,
  listLibrary,
  listVersions,
  parseEntryId,
  readEntry,
  readVersion,
  rejectReplacement,
  saveEntry,
} from "./library.ts";

const SKILL = "---\nname: fake-skill\ndescription: Does a fake thing.\n---\n\n# Fake\n";

/** A fake Cursor config folder, and an empty history folder beside it. */
const makeLibrary = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ai-library-test-" });
  const root = path.join(base, "cursor");
  const history = path.join(base, "history");
  const write = (relative: string, content: string) =>
    Effect.gen(function* () {
      const file = path.join(root, relative);
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(file, content);
    });
  yield* write("skills/fake-skill/SKILL.md", SKILL);
  yield* write("skills/_backup-old/SKILL.md", SKILL);
  yield* write("skills-cursor/built-in/SKILL.md", "---\nname: built-in\n---\n");
  yield* write(
    "agents/fake-agent.md",
    "---\nname: fake-agent\ndescription: An agent.\n---\nBody\n",
  );
  yield* write("commands/fake-command.md", "Run the thing.\n");
  yield* write("scripts/fake.sh", "#!/bin/bash\n# Purpose: Fakes a thing.\necho hi\n");
  yield* write("scripts/lib/nested.sh", "echo nested\n");
  yield* write("scripts/notes.txt", "not a script\n");
  return { root, history, write, fs, path };
});

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("AI library", (it) => {
  it.effect("lists the user's own items by kind and leaves out built-ins, backups and notes", () =>
    Effect.gen(function* () {
      const { root } = yield* makeLibrary;
      const entries = yield* listLibrary(root);
      expect(entries.map((entry) => entry.id)).toEqual([
        "skill:fake-skill",
        "agent:fake-agent",
        "command:fake-command",
        "script:fake.sh",
        "script:lib/nested.sh",
      ]);
      const byId = new Map(entries.map((entry) => [entry.id, entry]));
      expect(byId.get("skill:fake-skill")?.description).toBe("Does a fake thing.");
      expect(byId.get("script:fake.sh")?.description).toBe("Fakes a thing.");
      expect(byId.get("command:fake-command")?.description).toBeNull();
    }),
  );

  it.effect("lists nothing when the folder does not exist", () =>
    Effect.gen(function* () {
      const { root, path } = yield* makeLibrary;
      expect(yield* listLibrary(path.join(root, "missing"))).toEqual([]);
    }),
  );

  it.effect("refuses a name that could leave its folder", () =>
    Effect.gen(function* () {
      for (const id of ["skill:../secret", "skill:a/../b", "script:/etc/passwd", "skill:", "x:y"]) {
        const exit = yield* Effect.flip(parseEntryId(id));
        expect(exit._tag).toBe("AiLibraryError");
      }
    }),
  );

  it.effect("replaces the file, keeps the old text, and returns the new hash", () =>
    Effect.gen(function* () {
      const { root, history } = yield* makeLibrary;
      const before = yield* readEntry(root, "skill:fake-skill");
      const next = `${SKILL}\nA new step.\n`;
      const saved = yield* saveEntry(root, history, {
        id: "skill:fake-skill",
        content: next,
        baseHash: before.hash,
      });
      expect(saved.content).toBe(next);
      expect(saved.hash).toBe(yield* hashContent(next));
      const versions = yield* listVersions(history, "skill:fake-skill");
      expect(versions).toHaveLength(1);
      expect(yield* readVersion(history, "skill:fake-skill", versions[0]!.version)).toBe(SKILL);
    }),
  );

  it.effect("refuses when the file changed on disk after it was read", () =>
    Effect.gen(function* () {
      const { root, history, write } = yield* makeLibrary;
      const before = yield* readEntry(root, "skill:fake-skill");
      yield* write("skills/fake-skill/SKILL.md", `${SKILL}\nEdited elsewhere.\n`);
      const error = yield* Effect.flip(
        saveEntry(root, history, {
          id: "skill:fake-skill",
          content: `${SKILL}\nMine.\n`,
          baseHash: before.hash,
        }),
      );
      expect(error).toMatchObject({ code: "conflict" });
      expect(yield* listVersions(history, "skill:fake-skill")).toEqual([]);
    }),
  );

  it.effect("keeps a script executable", () =>
    Effect.gen(function* () {
      const { root, history, fs, path } = yield* makeLibrary;
      const file = path.join(root, "scripts/fake.sh");
      yield* fs.chmod(file, 0o755);
      const before = yield* readEntry(root, "script:fake.sh");
      yield* saveEntry(root, history, {
        id: "script:fake.sh",
        content: "#!/bin/bash\necho changed\n",
        baseHash: before.hash,
      });
      expect((yield* fs.stat(file)).mode & 0o777).toBe(0o755);
    }),
  );

  it.effect("will not create a file or write outside the library", () =>
    Effect.gen(function* () {
      const { root, history } = yield* makeLibrary;
      const missing = yield* Effect.flip(
        saveEntry(root, history, { id: "skill:new-one", content: SKILL, baseHash: "x" }),
      );
      expect(missing).toMatchObject({ code: "not-found" });
      const escape = yield* Effect.flip(
        saveEntry(root, history, { id: "script:../../escape.sh", content: "x", baseHash: "x" }),
      );
      expect(escape).toMatchObject({ code: "invalid" });
    }),
  );
});

it("reads frontmatter values", () => {
  expect(frontmatterValue(SKILL, "name")).toBe("fake-skill");
  expect(frontmatterValue('---\ndescription: "Quoted"\n---\n', "description")).toBe("Quoted");
  expect(frontmatterValue("no frontmatter", "name")).toBeNull();
});

it("refuses an empty file, lost frontmatter, a rename, or an oversized file", () => {
  expect(rejectReplacement("skill", SKILL, "  \n")).not.toBeNull();
  expect(rejectReplacement("skill", SKILL, "# No frontmatter\n")).not.toBeNull();
  expect(rejectReplacement("skill", SKILL, "---\nname: other\n---\nBody\n")).not.toBeNull();
  expect(rejectReplacement("skill", SKILL, `${SKILL}${"x".repeat(600_000)}`)).not.toBeNull();
});

it("accepts an edit that keeps the frontmatter and name", () => {
  expect(rejectReplacement("skill", SKILL, `${SKILL}More.\n`)).toBeNull();
  // A command or script has no frontmatter to keep.
  expect(rejectReplacement("command", "Run.\n", "Run twice.\n")).toBeNull();
  expect(rejectReplacement("script", "echo a\n", "echo b\n")).toBeNull();
});
