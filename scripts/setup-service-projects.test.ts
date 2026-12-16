import { assert, it } from "@effect/vitest";

import { buildAddArgs, classifyAddResult, parseServiceMap } from "./setup-service-projects.ts";

it("reads name, repository path and project name from the map", () => {
  const services = parseServiceMap(
    JSON.stringify({
      defaultService: "A",
      services: [{ name: "A", aliases: ["a"], repoPath: "/repos/A", projectName: "A Project" }],
    }),
  );
  assert.deepStrictEqual(services, [{ name: "A", repoPath: "/repos/A", projectName: "A Project" }]);
});

it("rejects an entry that is missing its repository path", () => {
  assert.throws(
    () => parseServiceMap(JSON.stringify({ services: [{ name: "A", projectName: "A" }] })),
    /repoPath/,
  );
});

it("counts a successful add as created", () => {
  assert.strictEqual(
    classifyAddResult({ status: 0, output: "Added project p1 (A) at /repos/A." }).kind,
    "created",
  );
});

it("counts an existing project as skipped, so a second run changes nothing", () => {
  assert.strictEqual(
    classifyAddResult({
      status: 1,
      output: "An active project already exists for '/repos/A'.",
    }).kind,
    "skipped",
  );
});

it("reports any other failure", () => {
  assert.strictEqual(classifyAddResult({ status: 1, output: "boom" }).kind, "failed");
});

it("aims the add at one data folder only when asked", () => {
  const service = { name: "A", repoPath: "/repos/A", projectName: "A Project" };
  assert.deepStrictEqual(buildAddArgs(service, undefined), [
    "project",
    "add",
    "/repos/A",
    "--title",
    "A Project",
  ]);
  assert.deepStrictEqual(buildAddArgs(service, "/tmp/home").slice(-2), ["--base-dir", "/tmp/home"]);
});
