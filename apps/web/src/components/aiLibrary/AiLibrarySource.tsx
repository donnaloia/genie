import { CheckIcon, CopyIcon } from "lucide-react";
import { useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { highlightFile, type LibraryKind, type Tone } from "./aiLibrary.logic";

const TONE_CLASS: Record<Tone, string> = {
  plain: "text-foreground/90",
  muted: "text-muted-foreground",
  key: "text-sky-700 dark:text-sky-300",
  heading: "font-semibold text-violet-700 dark:text-violet-300",
  code: "text-emerald-700 dark:text-emerald-300",
  value: "text-emerald-700 dark:text-emerald-300",
};

/** The text of a file with line numbers and light colour. Long lines wrap beside their number. */
export function AiLibrarySource({
  content,
  kind,
}: {
  readonly content: string;
  readonly kind: LibraryKind;
}) {
  const rows = highlightFile(content, kind);
  return (
    <div
      className="max-h-[26rem] overflow-auto py-2.5 font-mono text-xs leading-5"
      data-testid="ai-file"
    >
      {rows.map((row) => (
        <div key={row.number} className="flex">
          <span
            aria-hidden
            className="w-12 shrink-0 select-none pe-4 text-end text-muted-foreground/60 tabular-nums"
          >
            {row.number}
          </span>
          <span className="min-w-0 flex-1 pe-4 whitespace-pre-wrap break-words">
            {row.tokens.length === 0
              ? " "
              : row.tokens.map((token, index) => (
                  <span
                    key={`${row.number}:${row.tokens.slice(0, index).reduce((sum, earlier) => sum + earlier.text.length, 0)}`}
                    className={cn(TONE_CLASS[token.tone])}
                  >
                    {token.text}
                  </span>
                ))}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Copies the whole file, and says so for a moment. */
export function AiLibraryCopyButton({ content }: { readonly content: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({ timeout: 1500 });
  return (
    <Button
      aria-label={isCopied ? gt`Copied` : gt`Copy the file`}
      data-testid="ai-copy"
      size="icon-sm"
      variant="ghost"
      onClick={() => copyToClipboard(content, undefined)}
    >
      {isCopied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
    </Button>
  );
}
