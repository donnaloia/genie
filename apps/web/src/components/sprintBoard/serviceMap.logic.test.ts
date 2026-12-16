// oxlint-disable-next-line effecttsgo/node-builtin-import -- a local-machine check of the repository paths
import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { matchService, serviceMap } from "./serviceMap.logic";

const nameOf = (title: string): string => {
  const match = matchService(title);
  return match.kind === "ambiguous"
    ? `ambiguous:${match.services.map((s) => s.name).join(",")}`
    : `${match.kind}:${match.service.name}`;
};

describe("serviceMap", () => {
  it("lists each service once, with a project named after it", () => {
    const names = serviceMap.services.map((service) => service.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toHaveLength(21);
    for (const service of serviceMap.services) expect(service.projectName).toBe(service.name);
  });

  it("has no alias claimed by two services", () => {
    const seen = new Map<string, string>();
    for (const service of serviceMap.services) {
      for (const name of [service.name, ...service.aliases]) {
        const key = name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, " ")
          .trim();
        expect(seen.get(key) ?? service.name).toBe(service.name);
        seen.set(key, service.name);
      }
    }
  });

  // The paths are for this machine, so the check only applies where the repos are cloned.
  it.skipIf(!NodeFS.existsSync("/Users/donben01/Desktop/dev"))(
    "points at repositories that exist",
    () => {
      for (const service of serviceMap.services) {
        expect(NodeFS.existsSync(`${service.repoPath}/.git`), service.repoPath).toBe(true);
      }
    },
  );
});

describe("matchService", () => {
  it("matches the abbreviation in a tag", () => {
    expect(nameOf("[GEE] Send Immediate emails with attachments (happy path)")).toBe(
      "match:XPO-Graph-Execution-Engine",
    );
    expect(nameOf("[MILESTONE] GEE Immediate attachments foundation")).toBe(
      "match:XPO-Graph-Execution-Engine",
    );
  });

  it("matches the repository name however it is spelled", () => {
    expect(nameOf("[kw-hub] Fix vulnerabilities regarding SQL injection attacks - part 2")).toBe(
      "match:KW-Hub",
    );
    expect(nameOf("[KW-Hub] XJO-700: Apply designs to the no-access page")).toBe("match:KW-Hub");
  });

  it("reads Hub as KW-Hub", () => {
    expect(nameOf("[MILESTONE] Hub Attachments UX and graph lifecycle")).toBe("match:KW-Hub");
  });

  it("defaults to KW-Hub when the title names no service", () => {
    expect(nameOf("Display the owning Organization beside Project assignments")).toBe(
      "default:KW-Hub",
    );
  });

  it("asks when the title names several services", () => {
    expect(nameOf("[GEE] Hub should reject references outside approved storage")).toBe(
      "ambiguous:XPO-Graph-Execution-Engine,KW-Hub",
    );
  });

  it("matches whole words only", () => {
    expect(nameOf("Update the GEEK onboarding page")).toBe("default:KW-Hub");
  });

  it("does not match a short name inside a longer one", () => {
    expect(nameOf("[KW-Graph-API] Add a field")).toBe("match:KW-Graph-API");
    expect(nameOf("[KW-Analytics-Mongo-Extract] Add a field")).toBe(
      "match:KW-Analytics-Mongo-Extract",
    );
  });
});
