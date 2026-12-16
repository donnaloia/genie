# Sprint board roadmap (fork)

Planned steps for the personal fork, in order. Nothing below is started. Each step lists what it
needs first and how we know it is done.

Already built: the Sprint Board page (read-only ADO board), the reviewer line on In Code Review
cards, and the days-in-state badge on In Dev, In Code Review, In QA and Ready to Merge cards.

## 1. Service map

Map every service name and abbreviation to its repository, so a ticket title can be matched to the
repo we are developing in.

- One data file, owned by the fork (for example `service-map.json`), with one entry per service:
  canonical name, aliases and abbreviations (for example `GEE`), repository path on this machine,
  and the project name to show in the sidebar.
- A pure matching function: ticket title in, matches out. Match on whole words, case-insensitive,
  longest alias first. It returns none, one or several matches.
- Needs from you: the list of services, their aliases, and each repository's local path.
- Open question: what happens on no match or several matches. Proposed default: ask with a
  project picker instead of guessing.
- Done when: unit tests cover exact, abbreviation, no-match and multi-match titles, using real
  story titles from the board.

## 2. Empty project workspaces in T3

Create one empty T3 project per service in the map, so threads can sit under the repository name
they are for. ("in 3" is read as "in T3"; correct me if you meant something else.)

- A one-time setup script that reads the service map and creates any missing T3 project, pointing
  at the repository path. Safe to run again: it skips projects that already exist.
- It creates the projects only. No threads, no worktrees, no branches.
- Done when: every service in the map shows as a project in the left sidebar, and running the
  script a second time changes nothing.

## 3. Moving a ticket to In Dev starts the right agent

Test that dragging a ticket into **In Dev** starts a visible thread under the matching repo.

This step includes the drag and drop itself, because the board is read-only today:

- Drag a card between columns. The move is written back to ADO.
- A drop into In Dev matches the title against the service map and starts one new thread, visible
  in the sidebar under that project.
- Thread title is the story name from the board. The first message runs the `start-work` skill
  for the ticket id. One new thread per column move.
- Test with a throwaway ticket first: drop it, then check the thread title, the project it landed
  under, the branch shown on its card, and that the agent really started.
- Open decisions to settle before building: permission mode for these threads, which model, how
  the branch that `start-work` creates fits with T3's own worktree, and a safe way to undo a wrong
  drop.
- Done when: the throwaway ticket produces exactly one thread under the right project, and a
  title with no or several matches asks instead of guessing.

### Step 3: what was built, and the decisions (overrule any of these)

Built, not yet tried against a real ticket:

- Drag a card to another column. Allowed columns: To-Do, In Dev, In Code Review, In QA, Ready to
  Merge. New and Closed are refused in the page and again in the server script, so a drop can never
  close a ticket or push it back to the backlog.
- The write goes through `POST /api/sprint-board/move` and `apps/server/scripts/ado-sprint-board-move.sh`.
  It reads the board's column-to-state mapping and sets only `System.State`. Nothing else on the
  ticket changes.
- A drop into In Dev matches the title (`matchService`) and, on exactly one match, starts one thread
  under the project whose workspace root is that service's repository. Thread title is the story
  name; first message is `$start-work <id>`.
- No match or several matches opens a project picker first. Nothing is written to ADO or started
  until a project is picked; cancelling leaves everything as it was. (The service map's default,
  KW-Hub, is shown as "Usual" in the picker, never chosen silently.)
- One thread per move: a card that is mid-move ignores further drops, and the thread starts only
  after ADO accepted the move.

Decisions:

| Decision              | Choice                                                                                                                                                                                                                                                             | Why                                                                                                                                                                                                                                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permission mode       | `approval-required`                                                                                                                                                                                                                                                | The app default is full access. A drop starts an agent nobody is watching yet, so every tool call waits for approval. Loosen it later in `START_WORK_RUNTIME_MODE` in `useSprintBoardDrop.ts`.                                                                                                                                                                   |
| Model                 | The project's default model, else the app's default, as a new thread there would get                                                                                                                                                                               | No new setting to maintain. If none resolves, the thread is not started and a toast says so (the ADO move stays; Undo is offered).                                                                                                                                                                                                                               |
| Branch vs T3 worktree | No T3 worktree: the thread runs in the project folder (workspace "root")                                                                                                                                                                                           | `start-work` creates its own `story/<id>-...` branch with `git checkout`. Inside a T3 worktree that checkout of `develop` would collide with the main checkout. Cost: `start-work` switches branches in the main repo folder, and it resets the local `develop` to `origin/develop` (existing script behaviour), so two tickets for one repo cannot run at once. |
| Title                 | Story name exactly as on the board, no auto-generated title                                                                                                                                                                                                        | `titleSeed` is not passed, so the first message cannot rename the thread.                                                                                                                                                                                                                                                                                        |
| Undo                  | Toast "Undo" moves the card back in ADO. It never deletes, stops or archives the thread                                                                                                                                                                            | Deleting work on a mis-click is the worse failure. Remove the thread by hand if it was wrong.                                                                                                                                                                                                                                                                    |
| Moves on failure      | No project or model for the service: nothing is written to ADO and the card snaps back (checked before the write). ADO refuses: the card snaps back, no thread. ADO accepts but the thread fails: the card stays, a warning toast stays until dismissed, with Undo | Never leaves a thread without its ticket moving, and never hides a half-done drop.                                                                                                                                                                                                                                                                               |

Not done in this step: the card-to-thread link (step 4), translations for the new strings in the
non-English files, and packaging the two scripts for a built app (step 5).

### Live test with a throwaway ticket (for you to run)

1. Restart the dev server so it loads the new server route. Open the Sprint Board in the browser.
2. Pick or create a throwaway story in To-Do, assigned to you, with a title naming exactly one
   service, for example `[GEE] throwaway drag test`.
3. Drag it to In Dev. Expect the card to move at once and a toast "Started work on <id>" with Undo.
4. Check in ADO that the ticket's state is In Dev.
5. Check the sidebar: one new thread, titled exactly the story name, under the
   `XPO-Graph-Execution-Engine` project (not KW-Hub).
6. Open the thread. The first message is `$start-work <id>`. Check that the agent really runs the
   start-work skill (not just reads the text as a plain request) and that it is running; it will
   pause for approvals. If it treats it as plain text, the provider is not expanding `$skill`
   mentions and the message text needs changing.
7. After start-work finishes, check that the branch `story/<id>-...` exists in that repository. The
   card does not show a branch yet (that arrives with the card-to-thread link in step 4); look in the
   repo or the thread's branch label in the sidebar.
8. Drop the same card again on In Dev: nothing should happen. Drag it to In Code Review and back to
   To-Do: the card moves, no new thread appears.
9. Ambiguous and no-match: change the title to `[GEE] send to KAS` and then `no service here`, drag
   each into In Dev: a picker must appear, and Cancel must leave the card and ADO unchanged.
10. Undo: use the toast's Undo after a drop. The card returns to its old column and the thread stays.

## 4. Working animation on the card

**Implemented in the fork.** The read-only `/api/sprint-board/threads` lookup matches the first
user message `$start-work <id>` and returns IDs and a decision flag, never chat text. Live primary
environment thread status supplies the working star and native approval/input indicators. A
completed questionnaire ending in `**Decision needed:**` followed by numbered choices also shows
**Needs input** until the next reply. Click the badge to open the thread; click the card for ADO.
Choice buttons populate a draft, not a sent message. An idle thread has a quiet bot icon.

The days-in-state badge sits at the lower right of every card. Next to it, a chat icon with a
count shows unresolved review threads on the ticket's open pull requests. It shows on every ticket
that is not Closed, in any lane and whoever it is assigned to. It comes from the board script:
threads that are active or pending and hold a human comment. Reviewer assignments and other
system events are not feedback, and closed threads do not count. Zero and unknown show nothing.

**Needs dev approval.** A warning chip under the reviewer line shows when you are the ticket's code
reviewer, the ticket is in **In Code Review** or **In QA**, and its open pull request has a
required **Dev Team** reviewer group that has not approved. A rebase resets every vote, so a ticket
you already approved reappears here until the dev team approves again. It shows nothing on other
people's reviews, on tickets with no open pull request, and once the group has approved. The group
name comes from `T3_SPRINT_BOARD_APPROVAL_GROUP` (default `Dev Team`), and `T3_SPRINT_BOARD_ME`
overrides who counts as you.

Show that a ticket is being actively worked by an agent, not only that it sits in In Dev.

- A card shows an agent indicator only while an agent is working or waiting on you; idle and
  finished threads show nothing. A thread linked to the ticket counts as working when it or any
  thread started from it (a child thread) is working, and the approval or input pill appears when a
  child is waiting on you. The pill opens the linked thread.
- A small, calm animation (for example a pulsing dot or a moving bar on the card edge). It respects
  the reduced-motion setting.
- Cards with a thread but no running agent show a quieter marker, so the three states read
  differently: no thread, thread idle, agent running.
- Depends on step 3, since it needs the card-to-thread link.
- Done when: a running agent animates its card, and the animation stops when the agent stops.

## 5. Visual test in the built app

Check the changes in the built desktop app, not the browser.

- Build the desktop app from the fork and run it with its own state directory, so it never touches
  the installed app's data.
- Walk through: sidebar branch and model on thread cards, the Sprint Board link, the board, the
  reviewer line, the day badges, drag and drop, new threads, and the animation.
- Check the pieces that differ from the browser: native window controls over the page header, and
  the board script being found in a packaged build (today it only resolves when running from
  source, so it needs packaging first).
- Done when: the walk-through passes in the built app, with screenshots kept.

## 6. Camouflage theme

**Implemented as Night Woodland.** Pick it in Settings → Appearance or Change theme. Dark mode
matches the mockup and light mode uses a faint tint. The sidebar and dark main chat use the same
silent 40-second, 60 fps loop. Chat fades the pattern to 5–10% opacity for readability; the board
only uses a still. Reduced motion and hidden windows pause the decorative animations.
The crystal ball remains the board shortcut in all palettes.

Add a camouflage theme to the app.

- Add it as a theme alongside the existing ones, with the same set of colours and light and dark
  handling the others have.
- Check contrast on the board: card text, the day badge, the animation, and the red and green
  review links from step 7.
- Open question: a pattern as a background or only a camouflage colour palette. A palette is
  simpler and keeps text readable; a pattern would need to stay behind the content.
- Done when: the theme can be picked in settings, and the board and thread list stay readable in it.

## 7. Review and feedback threads from a card

**Implemented in the fork.** Two card buttons start a new thread. Neither opens the ticket in ADO,
and neither can post to the pull request.

- **No reviewer yet** (In Code Review, no reviewer): confirms, then starts `$review-ticket <id>`.
  The skill assigns you as Documentation Owner (a work item write, stated in the dialog), checks
  out the branch and reviews. The first message tells the agent to never post to the PR and to give
  the findings in the thread. You read them and decide.
- **Comment count** (your own In Code Review tickets): confirms, then starts
  `$analyze-pr-feedback <id>`. The skill reads each unresolved thread through the read-only
  `~/.cursor/scripts/ado-get-pr-feedback.sh`, compares it to the code without checking anything
  out, and gives a verdict per thread: Fix, Skip (observation, pre-existing, preference) or
  Discuss. It then asks you what to do. Nothing is replied to, resolved or changed until you say.
- Both threads use approval-required mode, are titled `Review: <story>` or `Feedback: <story>`,
  and pick the repo by the same service matching as step 1 (a picker when the title is unclear).
- The sprint-agent link also recognises these threads, so the card shows their working and
  needs-input states.
- The board re-reads ADO quietly every 30 seconds while the window is visible and when you return
  to it, and every 8 seconds for 3 minutes after a review or feedback thread starts. So the
  reviewer line fills in within seconds of the agent assigning you. A failed background read keeps
  the board on screen, and a read that began before a drop or newer read never overwrites it.
- Not verified against live tickets: the review flow and the feedback skill end to end.

## 8. AI library page

A sidebar footer icon (next to Usage) opens `/ai-library`, a place to read and edit your own AI
workflow files. Local machine only.

- **Sources:** `~/.cursor` only: `skills`, `agents`, `commands`, `scripts`. `skills-cursor` (Cursor's
  built-ins) is excluded entirely. Set `T3_AI_LIBRARY_ROOT` to point at another root.
- **Tree:** Orchestrations, Skills, Subagents, Commands, Scripts. Orchestrations are the skills
  listed in `ORCHESTRATION_IDS` in `apps/web/src/components/aiLibrary/aiLibrary.logic.ts`. Add an id
  there to promote a skill.
- **Graph:** left to right, one block per `##`/`###` heading, with the intro first and prerequisites
  next. Nodes are the skills, subagents, commands and scripts a file mentions. No special case for
  any skill (`check-credentials` included). A `Step N:` heading shows its number. A heading that
  starts with "Fall back", "If", "When", "Otherwise", "Optional" or "Unless" is marked
  Conditional: a dashed border and a dashed line leading to it. A heading that starts with
  "Pick", "Choose", "Decide", "Select", "Confirm" or "Ask" and calls nothing is drawn as a
  decision diamond. Both rules are plain word matches in `aiLibrary.logic.ts`, not a reading of
  the file's logic. A wide flow scrolls sideways.
- **Layout:** a search box (press `/`; it opens every group with a match), the five groups with
  counts, and the `~/.cursor` folder with a refresh button on the left. The header shows the
  group's icon, the name, a tag and the description. The file shows its name and path, line
  numbers and light colour (header keys, headings, inline code), and a copy button. The prompt
  box shows the fixed model and the Cmd/Ctrl+Enter shortcut.
- **Editing:** type what you want changed. This starts a visible thread under KW-Hub with the whole
  file in the first message, on Sonnet 5.5, in approval-required mode. The reply carries the new file
  between `<<<T3_FILE_BEGIN>>>` and `<<<T3_FILE_END>>>`. The page shows a diff; Accept writes it,
  Revert drops it. One file per run. Other files that would need changes are reported, not edited.
  Editing an orchestration refreshes its graph from the saved text.
- **Safety:** writes are hash-checked (409 if the file changed on disk), renames are refused,
  frontmatter must stay valid, script file modes are preserved, and no files are created or leave the
  library root.
- **Undo:** every save keeps the previous text in `<baseDir>/ai-library-history`.
- **Verified:** unit, browser and server tests, plus a throwaway server run against a copy of the
  library: list, read, save, stale-hash and rename refusals, history, and unauthenticated 401.
- **Not verified:** the edit thread end to end with a live Sonnet 5.5 run (model sent without
  `options`), and the page in the built app. `routeTree.gen.ts` was edited by hand; a build may
  regenerate it.

## Before any of this ships

- Rotate the ADO token that appeared in terminal output earlier.
- Nothing from the fork is committed yet. Commit on `work-customizations` when you ask, using your
  commit workflow.
