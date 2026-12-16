import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import appCss from "../../index.css?inline";
import { applyThemePalette } from "../../themePalette";
import { SidebarSprintBoardLink } from "../sidebar/SidebarSprintBoardLink";
import { SidebarFolderDrop } from "../sidebar/SidebarFolderDrop";
import { SidebarProvider } from "../ui/sidebar";
import { SprintBoardCard } from "./SprintBoardPage";
import type { SprintAgent } from "./sprintAgents";
import { WoodlandChatBackground } from "./woodland/WoodlandVideo";

it("covers wide and narrow dark chats with subtle camo and pauses outside Night Woodland", async () => {
  const html = document.documentElement;
  const previous = { theme: html.dataset.themeId, dark: html.classList.contains("dark") };
  html.classList.add("dark");
  applyThemePalette("night-woodland", "dark");
  using _theme = {
    [Symbol.dispose]() {
      html.classList.toggle("dark", previous.dark);
      applyThemePalette(previous.theme ?? "system", previous.dark ? "dark" : "light");
    },
  };
  await using screen = await render(
    <div className="relative isolate bg-background" style={{ width: 640, height: 300 }}>
      <style>{appCss}</style>
      <WoodlandChatBackground />
    </div>,
  );
  const video = screen.container.querySelector("video")!;
  const backdrop = video.parentElement!;
  await expect.poll(() => video.currentTime).toBeGreaterThan(0);
  expect(video.duration).toBeCloseTo(40);
  expect(getComputedStyle(backdrop).pointerEvents).toBe("none");
  expect(getComputedStyle(backdrop).opacity).toBe("0.1");
  for (const width of [640, 200]) {
    backdrop.parentElement!.style.width = `${width}px`;
    const bounds = backdrop.getBoundingClientRect();
    const frame = video.getBoundingClientRect();
    expect(frame.width).toBe(width);
    expect(frame.height).toBe(300);
    expect(frame.left).toBeCloseTo(bounds.left);
    expect(frame.top).toBeCloseTo(bounds.top);
  }
  html.classList.remove("dark");
  applyThemePalette("night-woodland", "light");
  expect(getComputedStyle(backdrop).display).toBe("none");
  await expect.poll(() => video.paused).toBe(true);
  html.classList.add("dark");
  applyThemePalette("grove", "dark");
  expect(getComputedStyle(backdrop).display).toBe("none");
});

it("keeps the oracle and thread actions separate from the draggable ticket", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const html = document.documentElement;
  const previous = { theme: html.dataset.themeId, dark: html.classList.contains("dark") };
  html.classList.add("dark");
  applyThemePalette("night-woodland", "dark");
  using _theme = {
    [Symbol.dispose]() {
      html.classList.toggle("dark", previous.dark);
      applyThemePalette(previous.theme ?? "system", previous.dark ? "dark" : "light");
    },
  };
  expect(html.dataset.themeId).toBe("night-woodland");
  await page.viewport(800, 800);
  await using _restore = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const card = (status: SprintAgent["status"] | undefined, unresolvedComments?: number) => (
    <SprintBoardCard
      key={status ?? "unlinked"}
      item={{
        id: 42,
        title: "Synthetic story",
        state: "In Dev",
        type: "User Story",
        column: "In Dev",
        columnDone: false,
        iterationPath: "Fake\\25",
        assignedTo: null,
        reviewer: null,
        stateChangedAt: "2026-12-10T00:00:00Z",
        storyPoints: 3,
        tags: [],
        ...(unresolvedComments === undefined ? {} : { unresolvedComments }),
        url: "https://example.com/42",
      }}
      agent={
        status && {
          environmentId: EnvironmentId.make("local"),
          threadId: ThreadId.make("fixture"),
          status,
        }
      }
      currentIteration="Fake\\25"
      asOf="2026-12-12T00:00:00Z"
      onAction={vi.fn()}
      drag={{
        draggingId: null,
        draggingFrom: null,
        movingIds: new Set(),
        onDragStart: vi.fn(),
        onDragEnd: vi.fn(),
        onDrop: vi.fn(),
      }}
    />
  );
  await using screen = await render(
    <SidebarProvider>
      <style>{appCss}</style>
      <div className="flex">
        <div className="flex w-64 flex-col">
          <SidebarFolderDrop>
            <SidebarSprintBoardLink />
          </SidebarFolderDrop>
        </div>
        <div className="woodland-board">
          <div className="woodland-lanes flex w-80 flex-col gap-2 p-4">
            {card("working")}
            {card("approval", 0)}
            {card("input", 3)}
            {card(undefined)}
          </div>
        </div>
      </div>
    </SidebarProvider>,
    { router: "/sprint-board" },
  );
  const root = screen.container;
  const oracle = root.querySelector<HTMLAnchorElement>('a[aria-label="Sprint board"]');
  expect(oracle?.getAttribute("href")).toBe("/sprint-board");
  expect(oracle?.textContent).toBe("");
  const glass = oracle!.querySelector("img")!;
  await glass.decode();
  const canvas = document.createElement("canvas");
  canvas.width = glass.naturalWidth;
  canvas.height = glass.naturalHeight;
  const context = canvas.getContext("2d")!;
  context.drawImage(glass, 0, 0);
  const alpha = (x: number, y: number) => context.getImageData(x, y, 1, 1).data[3];
  expect(alpha(1, canvas.height / 2)).toBe(0);
  expect(alpha(canvas.width / 2, 1)).toBe(0);
  expect(alpha(canvas.width / 2, canvas.height / 2)).toBe(255);
  expect(root.querySelectorAll(".working-orbit")).toHaveLength(1);
  const orbit = root.querySelector<HTMLElement>(".working-orbit")!;
  expect(getComputedStyle(orbit).animationDuration).toBe("2.5s");
  expect(getComputedStyle(orbit).animationTimingFunction).toContain("steps(60");
  const working = root.querySelector<HTMLElement>('[data-agent="working"]')!;
  expect(getComputedStyle(working).backgroundColor).toBe("rgb(35, 33, 47)");
  expect(getComputedStyle(orbit).backgroundImage).toContain("orbit");
  const video = root.querySelector("video")!;
  expect(video.loop && video.muted).toBe(true);
  await expect.poll(() => video.videoWidth).toBe(252);
  expect(getComputedStyle(working).color).toBe("rgb(241, 243, 236)");
  expect(root.querySelector(".woodland-lanes video")).toBeNull();
  expect(root.querySelectorAll('a[href="https://example.com/42"][draggable="true"]')).toHaveLength(
    4,
  );
  expect(root.querySelectorAll("a a")).toHaveLength(0);
  expect(root.querySelectorAll('[data-testid="sprint-board-days-in-state"]')).toHaveLength(4);
  // Review feedback shows a count beside the age; zero and unknown show nothing.
  const comments = root.querySelectorAll('[data-testid="sprint-board-unresolved-comments"]');
  expect(comments).toHaveLength(1);
  expect(comments[0]!.textContent).toContain("3");
  // The age sits in the lower right on every card, whether or not an agent thread is linked.
  for (const cardElement of root.querySelectorAll<HTMLElement>(
    '[data-testid="sprint-board-card"]',
  )) {
    const bounds = cardElement.getBoundingClientRect();
    const age = cardElement.querySelector<HTMLElement>(
      '[data-testid="sprint-board-days-in-state"]',
    )!;
    const place = age.getBoundingClientRect();
    expect(place.right).toBeGreaterThan(bounds.right - 24);
    expect(place.bottom).toBeGreaterThan(bounds.bottom - 20);
  }
  const lowerRight = comments[0]!.getBoundingClientRect();
  const inputAge = comments[0]!
    .closest('[data-testid="sprint-board-card"]')!
    .querySelector<HTMLElement>('[data-testid="sprint-board-days-in-state"]')!
    .getBoundingClientRect();
  expect(lowerRight.right).toBeLessThanOrEqual(inputAge.left);
  expect(Math.abs(lowerRight.top - inputAge.top)).toBeLessThan(8);
  const actions = root.querySelectorAll('a[href="/local/fixture"]');
  expect(Array.from(actions, (node) => node.textContent)).toEqual([
    "Working",
    "Approval needed",
    "Needs input",
  ]);
  applyThemePalette("grove", "dark");
  expect(getComputedStyle(video).display).toBe("none");
  await expect.poll(() => video.paused).toBe(true);
});

it("starts a review or a feedback read from the card without opening the ticket", async () => {
  const html = document.documentElement;
  const previous = { theme: html.dataset.themeId, dark: html.classList.contains("dark") };
  html.classList.add("dark");
  applyThemePalette("night-woodland", "dark");
  using _theme = {
    [Symbol.dispose]() {
      html.classList.toggle("dark", previous.dark);
      applyThemePalette(previous.theme ?? "system", previous.dark ? "dark" : "light");
    },
  };
  const onAction = vi.fn();
  const base = {
    title: "Synthetic story",
    state: "In Code Review",
    type: "User Story",
    column: "In Code Review",
    columnDone: false,
    iterationPath: "Fake\\25",
    assignedTo: "Fake Person",
    stateChangedAt: "2026-12-10T00:00:00Z",
    storyPoints: 3,
    tags: [],
    url: "https://example.com/42",
  } as const;
  const drag = {
    draggingId: null,
    draggingFrom: null,
    movingIds: new Set<number>(),
    onDragStart: vi.fn(),
    onDragEnd: vi.fn(),
    onDrop: vi.fn(),
  };
  const view = (
    id: number,
    reviewer: string | null,
    unresolvedComments: number | undefined,
    needsApproval?: boolean,
  ) => (
    <SprintBoardCard
      key={id}
      item={{
        ...base,
        id,
        reviewer,
        ...(unresolvedComments === undefined ? {} : { unresolvedComments }),
        ...(needsApproval === undefined ? {} : { needsApproval }),
      }}
      agent={undefined}
      currentIteration="Fake\\25"
      asOf="2026-12-12T00:00:00Z"
      drag={drag}
      onAction={onAction}
    />
  );
  await using screen = await render(
    <div className="woodland-board">
      <style>{appCss}</style>
      <div className="woodland-lanes flex w-80 flex-col gap-2 p-4">
        {view(1, null, 4)}
        {view(2, "Fake Reviewer", 0, true)}
        {view(3, null, undefined)}
        {view(4, "Fake Reviewer", undefined, false)}
      </div>
    </div>,
  );
  const root = screen.container;
  const reviews = root.querySelectorAll<HTMLElement>('[data-testid="sprint-board-start-review"]');
  // Only a card with no reviewer offers a review; a named reviewer is plain text.
  expect(reviews).toHaveLength(2);
  expect(root.querySelectorAll('[data-testid="sprint-board-reviewer"]')).toHaveLength(4);
  // Only a card whose dev approval is missing says so; approved and unknown cards show nothing.
  const approval = root.querySelectorAll('[data-testid="sprint-board-needs-approval"]');
  expect(approval).toHaveLength(1);
  expect(approval[0]!.textContent).toContain("Needs dev approval");
  expect(approval[0]!.closest("a")?.getAttribute("href")).toBe(base.url);
  const counts = root.querySelectorAll<HTMLElement>(
    '[data-testid="sprint-board-unresolved-comments"]',
  );
  expect(counts).toHaveLength(1);
  expect(counts[0]!.textContent).toContain("4");

  // The card is a link to ADO. These buttons must not let that link open.
  for (const [button, kind, id] of [
    [reviews[0]!, "review", 1],
    [counts[0]!, "feedback", 1],
  ] as const) {
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    button.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(onAction).toHaveBeenLastCalledWith(kind, expect.objectContaining({ id }));
  }
  expect(onAction).toHaveBeenCalledTimes(2);
  expect(root.querySelectorAll("a button")).toHaveLength(3);
});
