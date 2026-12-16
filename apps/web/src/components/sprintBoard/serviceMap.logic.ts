import * as Schema from "effect/Schema";

import rawServiceMap from "./service-map.json";

const Service = Schema.Struct({
  /** The canonical name, which is also the repository folder's name. Always counts as an alias. */
  name: Schema.String,
  /** Abbreviations and other spellings that can appear in a ticket title. */
  aliases: Schema.Array(Schema.String),
  /** Where the repository lives on this machine. */
  repoPath: Schema.String,
  /** The T3 project this service's threads sit under. */
  projectName: Schema.String,
});
export type Service = typeof Service.Type;

const ServiceMapData = Schema.Struct({
  /** Used when a ticket title names no service. Must be one of `services`. */
  defaultService: Schema.String,
  services: Schema.Array(Service),
});
export type ServiceMap = typeof ServiceMapData.Type;

export const serviceMap: ServiceMap = Schema.decodeSync(ServiceMapData)(rawServiceMap);

/** Which repository a ticket is for. Several matches are left for the user to pick from. */
export type ServiceMatch =
  | { readonly kind: "match"; readonly service: Service }
  | { readonly kind: "ambiguous"; readonly services: ReadonlyArray<Service> }
  | { readonly kind: "default"; readonly service: Service };

/** Case, punctuation and spacing do not matter: `[kw-hub]`, `KW Hub` and `kw_hub` are the same. */
function normalize(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
}

function namesOf(service: Service): ReadonlyArray<string> {
  return [service.name, ...service.aliases].map(normalize).filter((name) => name.trim() !== "");
}

/**
 * Finds the services a ticket title names. Whole words only, longest name first, and words already
 * claimed by a longer name are not matched again (so "KW Graph API" is not also "API").
 */
export function matchService(title: string, map: ServiceMap = serviceMap): ServiceMatch {
  const fallback = map.services.find((service) => service.name === map.defaultService);
  if (fallback === undefined) throw new Error(`defaultService ${map.defaultService} is not listed`);

  const candidates = map.services
    .flatMap((service) => namesOf(service).map((name) => ({ service, name })))
    .toSorted((a, b) => b.name.length - a.name.length);

  const normalizedTitle = normalize(title);
  let remaining = normalizedTitle;
  const hits = new Map<Service, number>();
  for (const { service, name } of candidates) {
    if (!remaining.includes(name)) continue;
    remaining = remaining.replaceAll(name, " ");
    const position = normalizedTitle.indexOf(name);
    hits.set(service, Math.min(hits.get(service) ?? position, position));
  }

  // In the order the title mentions them, which is the order the picker lists them.
  const found = [...hits.entries()].toSorted((a, b) => a[1] - b[1]).map(([service]) => service);
  const [first, second] = found;
  if (first === undefined) return { kind: "default", service: fallback };
  if (second === undefined) return { kind: "match", service: first };
  return { kind: "ambiguous", services: found };
}
