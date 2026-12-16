import { CornerDownLeftIcon, PenLineIcon, ShieldCheckIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { isMacPlatform } from "~/lib/utils";

/**
 * The prompt that asks an agent for a change. The model is fixed, so it is a label, not a menu.
 * Submitting is the button, or Cmd/Ctrl+Enter from the text.
 */
export function AiLibraryComposer({
  name,
  request,
  busy,
  canPropose,
  modelLabel,
  onChange,
  onPropose,
}: {
  readonly name: string;
  readonly request: string;
  readonly busy: boolean;
  readonly canPropose: boolean;
  readonly modelLabel: string;
  readonly onChange: (request: string) => void;
  readonly onPropose: () => void;
}) {
  const gt = useGT();
  const mac = typeof navigator !== "undefined" && isMacPlatform(navigator.platform);
  return (
    <div className="rounded-xl border bg-card/60 shadow-sm focus-within:border-ring/70">
      <div className="flex items-start gap-3 px-4 pt-3.5">
        <PenLineIcon aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground" />
        <Textarea
          unstyled
          aria-label={gt`What should change`}
          placeholder={gt`Describe a change to ${{ name }}, for example: add a step that checks the schema before returning.`}
          value={request}
          disabled={busy}
          rows={2}
          data-testid="ai-prompt"
          className="min-w-0 flex-1 [&_textarea]:resize-none"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              onPropose();
            }
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 pt-1 pb-3">
        <span
          className="flex h-7 items-center gap-1.5 rounded-lg border bg-background/60 px-2.5 font-medium text-xs"
          data-testid="ai-model"
        >
          <span aria-hidden className="size-2 rounded-full bg-primary" />
          {modelLabel}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
          <ShieldCheckIcon aria-hidden className="size-3.5 shrink-0" />
          <T context="note under the prompt that asks an agent to change a file">
            Nothing is saved until you accept the change.
          </T>
        </span>
        <div className="min-w-0 flex-1" />
        <Button disabled={!canPropose || busy} data-testid="ai-propose" onClick={onPropose}>
          <T context="button that asks an agent for a change to a file">Propose change</T>
          <span
            aria-hidden
            className="flex items-center gap-0.5 border-s border-current/30 ps-2 text-xs opacity-70"
          >
            {mac ? "⌘" : "Ctrl"}
            <CornerDownLeftIcon className="size-3.5" />
          </span>
        </Button>
      </div>
    </div>
  );
}
