#!/usr/bin/env node

/**
 * Creates one empty T3 project per service in the sprint board's service map.
 * Safe to run again: a repository that already is a project is skipped.
 * Usage: node scripts/setup-service-projects.ts [--dry-run] [--map <file>] [--base-dir <dir>]
 * Without `--base-dir` the projects go to the installed app's data. T3_BIN names the `t3` command.
 */

// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- Standalone setup script: plain Node, no Effect runtime, prints to the terminal.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export interface ServiceEntry {
  readonly name: string;
  readonly repoPath: string;
  readonly projectName: string;
}

export type SetupOutcome =
  | { readonly kind: "created"; readonly detail: string }
  | { readonly kind: "skipped"; readonly detail: string }
  | { readonly kind: "failed"; readonly detail: string };

const DEFAULT_MAP_PATH = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../apps/web/src/components/sprintBoard/service-map.json",
);

/** Reads the services out of the service map file, ignoring fields this script does not need. */
export function parseServiceMap(json: string): ReadonlyArray<ServiceEntry> {
  const data: unknown = JSON.parse(json);
  const services =
    typeof data === "object" && data !== null && "services" in data ? data.services : undefined;
  if (!Array.isArray(services)) throw new Error("Service map has no `services` list.");
  return services.map((raw: unknown, index) => {
    const entry = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    for (const field of ["name", "repoPath", "projectName"] as const) {
      const value = entry[field];
      if (typeof value !== "string" || value.trim() === "") {
        throw new Error(`Service #${index + 1} has no \`${field}\`.`);
      }
    }
    return {
      name: String(entry.name),
      repoPath: String(entry.repoPath),
      projectName: String(entry.projectName),
    };
  });
}

/** Turns what `t3 project add` printed into an outcome. "Already exists" is the skip case. */
export function classifyAddResult(result: {
  readonly status: number | null;
  readonly output: string;
}): SetupOutcome {
  const detail = result.output.trim();
  if (result.status === 0) return { kind: "created", detail };
  const exists = /An active project already exists[^\n]*/i.exec(detail);
  if (exists) return { kind: "skipped", detail: exists[0] };
  return { kind: "failed", detail: detail || `t3 exited with status ${String(result.status)}` };
}

/** The `t3` arguments that add one service, aimed at `baseDir`'s data when one is given. */
export function buildAddArgs(service: ServiceEntry, baseDir: string | undefined): string[] {
  return [
    "project",
    "add",
    service.repoPath,
    "--title",
    service.projectName,
    ...(baseDir === undefined ? [] : ["--base-dir", baseDir]),
  ];
}

function setUpService(
  service: ServiceEntry,
  t3Bin: string,
  dryRun: boolean,
  baseDir: string | undefined,
): SetupOutcome {
  if (!NodeFS.existsSync(service.repoPath) || !NodeFS.statSync(service.repoPath).isDirectory()) {
    return { kind: "failed", detail: `Repository folder not found: ${service.repoPath}` };
  }
  if (dryRun) return { kind: "created", detail: "dry run: would run `t3 project add`" };
  const run = NodeChildProcess.spawnSync(t3Bin, buildAddArgs(service, baseDir), {
    encoding: "utf8",
  });
  if (run.error) return { kind: "failed", detail: `Could not run ${t3Bin}: ${run.error.message}` };
  return classifyAddResult({ status: run.status, output: `${run.stdout}\n${run.stderr}` });
}

function main(argv: ReadonlyArray<string>): number {
  const dryRun = argv.includes("--dry-run");
  const mapFlag = argv.indexOf("--map");
  const mapPath =
    mapFlag >= 0 && argv[mapFlag + 1] ? NodePath.resolve(argv[mapFlag + 1]!) : DEFAULT_MAP_PATH;
  const t3Bin = process.env.T3_BIN?.trim() || "t3";
  const baseFlag = argv.indexOf("--base-dir");
  const baseDir =
    baseFlag >= 0 && argv[baseFlag + 1] ? NodePath.resolve(argv[baseFlag + 1]!) : undefined;
  console.log(
    baseDir === undefined
      ? "Target: the installed app's data (no --base-dir)."
      : `Target: ${baseDir}`,
  );

  // Two services pointing at one repository would be one project, so the second is dropped.
  const seen = new Set<string>();
  const services = parseServiceMap(NodeFS.readFileSync(mapPath, "utf8")).filter((service) => {
    const key = NodePath.resolve(service.repoPath);
    if (seen.has(key)) {
      console.warn(
        `! ${service.name}: shares ${service.repoPath} with an earlier service, ignored`,
      );
      return false;
    }
    seen.add(key);
    return true;
  });

  const counts = { created: 0, skipped: 0, failed: 0 };
  for (const service of services) {
    const outcome = setUpService(service, t3Bin, dryRun, baseDir);
    counts[outcome.kind] += 1;
    const mark = { created: "+", skipped: "=", failed: "x" }[outcome.kind];
    console.log(`${mark} ${service.projectName} (${outcome.kind}): ${outcome.detail}`);
  }
  console.log(
    `\n${services.length} services: ${counts.created} ${dryRun ? "would be tried" : "created"}, ${counts.skipped} already there, ${counts.failed} failed.`,
  );
  return counts.failed === 0 ? 0 : 1;
}

if (
  process.argv[1] !== undefined &&
  NodePath.resolve(process.argv[1]) === NodeURL.fileURLToPath(import.meta.url)
) {
  process.exitCode = main(process.argv.slice(2));
}
