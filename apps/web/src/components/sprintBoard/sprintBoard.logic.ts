import * as Schema from "effect/Schema";

const SprintBoardItem = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  type: Schema.String,
  state: Schema.String,
  column: Schema.String,
  columnDone: Schema.Boolean,
  iterationPath: Schema.String,
  assignedTo: Schema.NullOr(Schema.String),
  reviewer: Schema.NullOr(Schema.String),
  stateChangedAt: Schema.NullOr(Schema.String),
  storyPoints: Schema.NullOr(Schema.Number),
  tags: Schema.Array(Schema.String),
  /** Unresolved review threads on the ticket's open pull requests; null or absent where unknown. */
  unresolvedComments: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  /**
   * True when the viewer reviews this ticket in Code Review or QA and the dev team has not approved
   * its open pull request, false when it has. Null or absent where it does not apply or is unknown.
   */
  needsApproval: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  url: Schema.String,
});
export type SprintBoardItem = typeof SprintBoardItem.Type;

const SprintBoardData = Schema.Struct({
  team: Schema.String,
  board: Schema.String,
  sprint: Schema.Struct({
    name: Schema.String,
    path: Schema.String,
    startDate: Schema.NullOr(Schema.String),
    finishDate: Schema.NullOr(Schema.String),
  }),
  columns: Schema.Array(Schema.Struct({ name: Schema.String, itemLimit: Schema.Number })),
  items: Schema.Array(SprintBoardItem),
  fetchedAt: Schema.String,
});
export type SprintBoardData = typeof SprintBoardData.Type;

const SprintBoardFailure = Schema.Struct({ error: Schema.String });

/** The board, or the reason it could not be read. */
export type SprintBoardResult =
  | { readonly kind: "board"; readonly board: SprintBoardData }
  | { readonly kind: "error"; readonly message: string | null };

const isFailure = Schema.is(SprintBoardFailure);
const isBoard = Schema.is(SprintBoardData);

export function readSprintBoardResult(value: unknown): SprintBoardResult {
  if (isFailure(value)) return { kind: "error", message: value.error };
  if (isBoard(value)) return { kind: "board", board: value };
  return { kind: "error", message: null };
}

export interface SprintBoardColumn {
  readonly name: string;
  readonly itemLimit: number;
  readonly items: ReadonlyArray<SprintBoardItem>;
}

/** The board's columns in order, each with its items in rank order. An unknown column is added last. */
export function groupSprintBoardColumns(board: SprintBoardData): ReadonlyArray<SprintBoardColumn> {
  const known = new Set(board.columns.map((column) => column.name));
  const columns = board.columns.map((column) => ({
    ...column,
    items: board.items.filter((item) => item.column === column.name),
  }));
  const extra = [
    ...new Set(board.items.filter((item) => !known.has(item.column)).map((item) => item.column)),
  ];
  return [
    ...columns,
    ...extra.map((name) => ({
      name,
      itemLimit: 0,
      items: board.items.filter((item) => item.column === name),
    })),
  ];
}

/** `CSG\\...\\2026\\25` reads as `25`. */
export function iterationLabel(iterationPath: string): string {
  return iterationPath.split("\\").filter(Boolean).at(-1) ?? iterationPath;
}

export function formatSprintDates(
  startDate: string | null,
  finishDate: string | null,
  locale?: string,
): string | null {
  if (startDate === null || finishDate === null) return null;
  const format = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return `${format.format(new Date(startDate))} – ${format.format(new Date(finishDate))}`;
}

/** Columns where the card shows who reviews it. */
const REVIEW_COLUMNS: ReadonlySet<string> = new Set(["In Code Review"]);
/** Columns where the card shows how long the ticket has been there. */
const TIMED_COLUMNS: ReadonlySet<string> = new Set([
  "In Dev",
  "In Code Review",
  "In QA",
  "Ready to Merge",
]);

export const showsReviewer = (item: SprintBoardItem): boolean => REVIEW_COLUMNS.has(item.column);

/** Whole days the ticket has been in its current state, as of `asOf`; null where it isn't tracked. */
export function daysInState(item: SprintBoardItem, asOf: string): number | null {
  if (!TIMED_COLUMNS.has(item.column) || item.stateChangedAt === null) return null;
  const elapsed = Date.parse(asOf) - Date.parse(item.stateChangedAt);
  if (Number.isNaN(elapsed)) return null;
  return Math.max(0, Math.floor(elapsed / 86_400_000));
}
