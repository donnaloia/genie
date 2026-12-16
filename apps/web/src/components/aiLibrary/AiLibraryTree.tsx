import {
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  RefreshCwIcon,
  SearchIcon,
  WorkflowIcon,
} from "lucide-react";
import { T, useGT } from "gt-react";
import { useEffect, useRef, type ComponentType } from "react";

import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { cn } from "~/lib/utils";
import { KIND_STYLE } from "./AiLibraryGraph";
import {
  filterEntries,
  groupEntries,
  TREE_CATEGORIES,
  type LibraryEntry,
  type TreeCategory,
} from "./aiLibrary.logic";

const CATEGORY_ICON: Record<
  TreeCategory,
  { icon: ComponentType<{ className?: string }>; tone: string }
> = {
  orchestration: { icon: WorkflowIcon, tone: "text-primary" },
  skill: { icon: KIND_STYLE.skill.icon, tone: "text-violet-700 dark:text-violet-300" },
  agent: { icon: KIND_STYLE.agent.icon, tone: "text-amber-700 dark:text-amber-300" },
  command: { icon: KIND_STYLE.command.icon, tone: "text-sky-700 dark:text-sky-300" },
  script: { icon: KIND_STYLE.script.icon, tone: "text-emerald-700 dark:text-emerald-300" },
};

export function CategoryLabel({ category }: { readonly category: TreeCategory }) {
  switch (category) {
    case "orchestration":
      return <T context="AI library tree group of workflow skills">Orchestrations</T>;
    case "skill":
      return <T context="AI library tree group">Skills</T>;
    case "agent":
      return <T context="AI library tree group of subagents">Subagents</T>;
    case "command":
      return <T context="AI library tree group">Commands</T>;
    case "script":
      return <T context="AI library tree group">Scripts</T>;
  }
}

/** The icon and colour of a file's group, for its tile in the page header. */
export function CategoryTile({
  category,
  className,
}: {
  readonly category: TreeCategory;
  readonly className?: string;
}) {
  const { icon: Icon, tone } = CATEGORY_ICON[category];
  return <Icon className={cn(tone, className)} />;
}

/**
 * The left column: a search box, the five groups with their counts, and the folder the files are
 * read from. While something is typed, every group that has a match opens.
 */
export function AiLibraryTree({
  entries,
  selectedId,
  open,
  query,
  onQueryChange,
  onToggle,
  onSelect,
  onRefresh,
}: {
  readonly entries: ReadonlyArray<LibraryEntry>;
  readonly selectedId: string | null;
  readonly open: ReadonlySet<TreeCategory>;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly onToggle: (category: TreeCategory) => void;
  readonly onSelect: (id: string) => void;
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const searchRef = useRef<HTMLInputElement>(null);
  const searching = query.trim() !== "";
  const shown = filterEntries(entries, query);
  const groups = groupEntries(shown);

  // "/" jumps to the search box, as long as the key is not being typed into something.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a window shortcut, not state
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      ) {
        return;
      }
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="p-3 pb-1">
        <label className="flex h-8 items-center gap-2 rounded-lg border bg-background/60 px-2.5 text-muted-foreground focus-within:border-ring/70 focus-within:text-foreground">
          <SearchIcon aria-hidden className="size-3.5 shrink-0" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            data-testid="ai-search"
            aria-label={gt`Search the library`}
            placeholder={gt`Search library`}
            className="min-w-0 flex-1 bg-transparent text-foreground text-sm outline-none placeholder:text-placeholder [&::-webkit-search-cancel-button]:appearance-none"
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                onQueryChange("");
                event.currentTarget.blur();
              }
            }}
          />
          {searching ? null : <Kbd variant="outline">/</Kbd>}
        </label>
      </div>
      <nav
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2"
        data-testid="ai-tree"
      >
        {searching && shown.length === 0 ? (
          <p className="px-3 py-2 text-muted-foreground text-sm" data-testid="ai-search-empty">
            <T context="shown in the AI library tree when the search matches nothing">
              Nothing matches that search.
            </T>
          </p>
        ) : null}
        {TREE_CATEGORIES.map((category) => {
          const items = groups.get(category) ?? [];
          if (searching && items.length === 0) return null;
          const expanded = searching || open.has(category);
          const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
          const { icon: Icon, tone } = CATEGORY_ICON[category];
          return (
            <div key={category}>
              <button
                type="button"
                aria-expanded={expanded}
                data-testid={`ai-tree-${category}`}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start font-medium text-sm outline-hidden hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => onToggle(category)}
              >
                <Chevron className="size-3.5 shrink-0 text-muted-foreground" />
                <Icon className={cn("size-4 shrink-0", tone)} />
                <span className="min-w-0 flex-1 truncate">
                  <CategoryLabel category={category} />
                </span>
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground text-xs tabular-nums">
                  {items.length}
                </span>
              </button>
              {expanded ? (
                <ul className="relative mt-0.5 mb-1.5 ms-[1.4rem] flex flex-col gap-px border-s ps-2">
                  {items.map((item) => {
                    const selected = item.id === selectedId;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          aria-current={selected ? "true" : undefined}
                          data-testid="ai-tree-item"
                          className={cn(
                            "relative flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-sm text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                            selected &&
                              "bg-primary/12 font-medium text-primary hover:bg-primary/15",
                          )}
                          onClick={() => onSelect(item.id)}
                        >
                          {selected ? (
                            <span
                              aria-hidden
                              className="absolute inset-y-1.5 -start-[calc(--spacing(2)+1px)] w-0.5 rounded-full bg-primary"
                            />
                          ) : null}
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          {selected ? (
                            <span
                              aria-hidden
                              className="size-1.5 shrink-0 rounded-full bg-primary"
                            />
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        })}
      </nav>
      <div className="flex items-center gap-2 border-t px-3 py-2.5 text-muted-foreground">
        <FolderIcon aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-mono text-xs">~/.cursor</span>
        <Button
          aria-label={gt`Read the library again`}
          onClick={onRefresh}
          size="icon-sm"
          variant="ghost"
        >
          <RefreshCwIcon className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
