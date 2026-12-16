import { useGT } from "gt-react";

import { cn } from "~/lib/utils";
import { collapseDiff, type DiffRow } from "./aiLibrary.logic";

/** A line diff with unchanged stretches folded away. Removed lines are red, added lines green. */
export function AiLibraryDiff({ rows }: { readonly rows: ReadonlyArray<DiffRow> }) {
  const gt = useGT();
  const shown = collapseDiff(rows);
  return (
    <div
      className="max-h-96 overflow-auto rounded-lg border bg-background font-mono text-xs"
      data-testid="ai-diff"
    >
      {shown.map((row) =>
        row.kind === "gap" ? (
          <div
            key={`gap-${row.at}`}
            className="bg-muted/50 px-3 py-0.5 text-muted-foreground"
            data-testid="ai-diff-gap"
          >
            {gt`${{ count: row.hidden }} unchanged lines`}
          </div>
        ) : (
          <div
            key={`row-${row.at}`}
            data-testid={`ai-diff-${row.kind}`}
            className={cn(
              "flex gap-2 px-3 py-px whitespace-pre-wrap break-words",
              row.kind === "add" && "bg-diff-addition/15",
              row.kind === "del" && "bg-diff-deletion/15",
            )}
          >
            <span aria-hidden className="w-3 shrink-0 select-none text-muted-foreground">
              {row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""}
            </span>
            <span className="min-w-0">{row.text === "" ? " " : row.text}</span>
          </div>
        ),
      )}
    </div>
  );
}
