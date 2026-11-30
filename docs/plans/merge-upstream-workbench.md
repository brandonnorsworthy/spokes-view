---
status: In progress
spoke: SPOKE-389
started: 2026-11-30
finished:
summary: Merge upstream brandonnorsworthy/spokes-view 0.15.0 into the ogl33t fork, keep the Workbench UI, port upstream's features (Tracked, Replay, full search, Show done/dropped, Source, spike, epic, filters in URL), adopt its nav icons, logo and phone search/filter pattern; 0.16.0.
---

# spokes-view: merge upstream, keep the Workbench

## Context

`ogl33t/spokes-view` (`~/dev/spokes-view`, 0.7.1, deployed at `kdev3:10060` as `sha-d5aed63`) is a fork of `brandonnorsworthy/spokes-view` (remote `upstream`, 0.15.0). Upstream is 21 commits ahead, the fork 46. Both sides redesigned the React front end independently: the fork's **Workbench** (sidebar shell, docked details panel, find/jump box, area pills, progress rings, Only what's next) and upstream's **mobile-first** UI (app bar, tab bar, sheets). A trial merge conflicts in 24 files, all front end plus `Cargo.toml`, `Cargo.lock`, `README.md`. Upstream's Rust proxy adds `GET /api/servers/{name}/history|tracked|search` pass-throughs; production Spokes 0.35.0 answers all three.

Brandon ran both side by side (2026-11-30) and decided: keep the Workbench UI; take upstream's nav icons and logo; bring in upstream's features; on phones put Search in the bottom nav, drop the hamburger drawer, and put a filter button in the top bar that opens a bottom-sheet form holding the filters **and the Areas**. The UI says "Refinement", not "Stage".

Upstream does not build on macOS: it has `web/src/search.ts` and `web/src/Search.tsx`, and `./Search` resolves to `search.ts` on a case-insensitive disk. Ported here as `searchQuery.ts`.

## Shared contracts

- **Porting source:** upstream files are read with `git show upstream/main:<path>` in `~/dev/spokes-view`. A ported module keeps upstream's logic and tests; its UI is rebuilt in the Workbench's components and CSS files (`shell.css`, `panel.css`, `graph.css`, `kanban.css`, `backlog.css`, `styles.css` for tokens), never upstream's `styles.css`.
- **Not ported:** upstream `AppBar.tsx`, `NodeModal.tsx`, `NodeActions.tsx`, `Sheet.tsx`, `sheetSnap.ts`, `useSheetSnap.ts`, `usePhone.ts`, `ViewOptions.tsx`, `TypeRefinementChips.tsx`, `reveal.ts`, and their tests. The Workbench's `useIsPhone()` (`Shell.tsx`, `(max-width: 760px)`) is the phone test everywhere.
- **Bottom sheet:** one Workbench component, `BottomSheet.tsx` (Step 3): fixed to the bottom, slides up (`translateY(105%)` → `none`), backdrop, Escape and backdrop click close, focus trap and focus return (reuse the drawer logic now in `Shell.tsx` `onDrawerKey`), header with title and a Done button. Used by the filter form (Step 3) and Replay's phone "more" (Step 7).
- **Show filters:** `Shown = { done: boolean; dropped: boolean }`, both off by default. Requests send `include_closed=<done>&include_dropped=<dropped>` (upstream `showParams`). URL params `done=1`, `dropped=1`, `next=1` (Only what's next) on every page; the URL wins when present, else saved prefs (`prefs.ts`, key `spokes-view.prefs`); toggles write both, with `history.replaceState`.
- **Views:** `ViewName = "tree" | "backlog" | "kanban" | "tracked"`. Tracked page URL `/?server=<s>&tracked=1`. Phone bottom nav: Tree, Backlog, Kanban, Search, Tracked (labels Workbench's; icons upstream's). Search is a tab on phone only.
- **Version:** 0.16.0 in `Cargo.toml` and the `spokes-view` entry of `Cargo.lock` (edited by hand; the repo's version hooks do not work on macOS).

## Steps

The gate (run from `~/dev/spokes-view`): `cd web && npm run lint && npm run format:check && npm run typecheck && npm test && npm run build && cd .. && cargo fmt --all --check && cargo clippy --all-targets -- -D warnings && cargo test`.

### Step 1: Merge upstream with the Workbench front end
**Independent.** The main session creates branch `sync-upstream` off `main` and runs `git merge --no-ff --no-commit upstream/main`; this step resolves and stages, the main session commits.
- Take upstream's side for `src/`, `tests/`, `.github/`, `.trivyignore`, `Dockerfile` and anything outside `web/`, `README.md`, `Cargo.*`, `docs/`.
- `web/`: the Workbench's side exactly: `git checkout HEAD -- web/` and `git rm` every file under `web/` that exists only in `upstream/main`. `git diff HEAD -- web/` must be empty.
- `Cargo.toml`/`Cargo.lock`: upstream's dependencies, version 0.16.0.
- `README.md`: the fork's, plus upstream's documentation of the `history`, `tracked` and `search` routes in the API section and anything else upstream added outside the UI description.
- `docs/plans/`: keep both sides' files.
**Acceptance:** no conflict markers (`git diff --check`; `grep -rn '^<<<<<<<\|^>>>>>>>' .` outside `node_modules`/`target` prints nothing); `git diff upstream/main -- src tests` is empty; `git diff HEAD -- web` is empty; the gate passes.
**Verify:** the gate.

### Step 2: Data layer, refinement and spike
**Depends on Step 1.** Files: `web/src/types.ts`, `web/src/api.ts`, `web/src/urlState.ts` (new, ported with `urlState.test.ts`), `web/src/format.ts`, `web/src/format.test.ts`, `web/src/TypeIcon.tsx`, `web/src/TypeStageChips.tsx` (rename to `TypeRefinementChips.tsx`, Workbench markup), `web/src/Legend.tsx`, `web/src/kanban.ts`, `web/src/kanban.test.ts`, `web/src/backlog.ts`, `web/src/backlog.test.ts`, `web/src/BacklogApp.tsx`, `web/src/KanbanApp.tsx`, `web/src/DetailPanel.tsx`, `web/src/palette.test.ts`, `web/src/styles.css`.
- `types.ts`: add from upstream `Shown`, `NodeType` with `spike`, `ViewNode.tracked?`, `NodeResponse.node.source?`, `HistoryEvent`/`HistoryResponse`, `SearchHit`/`SearchResponse`, `TrackedEntry`/`TrackedResponse`, and their `ErrorCode`s (`history_unsupported`, `search_unsupported`, `tracked_unsupported`). Remove `Stage`, `StageValue` and `ViewNode.stage`.
- `api.ts`: `showParams(shown)`; `treeUrl`/`fetchNode` take `Shown` instead of `includeClosed`; add `fetchHistory`, `fetchSearch`, `fetchTracked` as upstream's (`api.ts` lines ~78–160 there). Update every caller to pass `Shown` (temporarily `{ done: includeClosed, dropped: includeClosed }` where the page still has one switch; Step 4 replaces it).
- `urlState.ts`: port as is (`shownFrom/withShown`, `filterFrom/withFilter`, `nodeFrom`, `replaceQuery`); drop `isolateFrom/withIsolate`; add `nextFrom/withNext` for `next=1`. Port `urlState.test.ts` and add cases for `next`.
- `format.ts`: `refinementOf(n)` reads `n.refinement` only; drop `STAGES`, `stageOf`, `stageSetFor`; `REFINEMENT_LABEL` (`ready` → "Ready"); `spike` in `NODE_TYPES`/`TYPE_LABEL`; port `isEpic`.
- Every "Stage" in UI text becomes "Refinement" (Kanban group toggle, Backlog filter, Legend section, chip titles). Kanban `group=stage` URL value stays accepted and is written as `group=refinement`.
- `TypeIcon.tsx`: add upstream's spike icon (magnifier). `styles.css`: `--t-spike` in dark and light, `.type-chip.t-spike`, `.st-*` refinement chip colours (keep the existing values for idea/brainstormed/understood/planned/ready). Palette contrast test covers spike.
- `Legend.tsx`: Refinement section from `REFINEMENTS`; Type section includes spike.
**Acceptance:** no `stage` field or `STAGES` left in `web/src` (`grep -rn "\.stage\b\|STAGES\|StageValue" web/src` prints nothing); tests cover `refinementOf`, spike label, URL helpers; the gate passes.
**Verify:** the gate.

### Step 3: Shell: icons, logo, phone top bar, filter sheet, five tabs
**Depends on Step 2.** Files: `web/src/Icon.tsx` (new, ported from upstream as is), `web/src/BrandMark.tsx` (new; replaces `HubMark.tsx`, delete it), `web/src/BottomSheet.tsx` (new), `web/src/Shell.tsx`, `web/src/Sidebar.tsx`, `web/src/shell.css`, `web/src/App.tsx`, `web/src/KanbanApp.tsx`, `web/src/BacklogApp.tsx`, a new test `web/src/shell.test.ts` for pure helpers.
- `Icon.tsx`: upstream's inline SVG set (tree, board, backlog, tracked, search, options, more, close, expand, collapse, …). `Sidebar.tsx` `ViewIcon` and the phone tab bar use it (Kanban uses `board`).
- `BrandMark.tsx`: upstream's logo as a component: a rounded tile with a conic gradient of `--accent` → `--waiting` → `--next` and a centred dot in `--bg` (upstream CSS `.brand` / `.brand .logo`), in the Workbench tokens. Used in the sidebar brand and the phone top bar.
- `ViewName` gains `tracked`; `VIEWS` gains Tracked (`/?server=<s>&tracked=1`; until Step 6 adds the page, that URL shows the tree); `ViewLinkSet.tracked`.
- Phone (`useIsPhone()`):
  - Remove the hamburger, the drawer (`#shell-drawer`, backdrop, focus trap) and the `.shell-chips` area row.
  - Top bar: `BrandMark` and the title/caption on the left; on the right an `options`-icon button labelled "Filters" that opens `BottomSheet` titled "View options".
  - The sheet holds, in order: the page's own options (a new optional `options` prop on `Shell`; empty for now), Areas (the same `AreaItem`s as the sidebar), Show (the sidebar's switches), Server (the page's server slot) and Refresh with its caption.
  - Bottom tabs: Tree, Backlog, Kanban, Search, Tracked. Search opens the existing find overlay (`.shell-find`) full screen.
- Desktop: unchanged layout; sidebar shows the new icons, `BrandMark`, and the Tracked view.
**Acceptance:** at 390px wide there is no hamburger or drawer; the Filters button opens the sheet with Areas and Show and closes on Escape, backdrop and Done; five tabs show with upstream icons; desktop sidebar unchanged apart from icons, logo and Tracked; the gate passes.
**Verify:** the gate.

### Step 4: Show done, Show dropped and filters in the URL
**Depends on Step 3.** Files: `web/src/prefs.ts`, `web/src/prefs.test.ts`, `web/src/App.tsx`, `web/src/useSubtree.ts`, `web/src/Sidebar.tsx`, `web/src/kanban.ts`, `web/src/kanban.test.ts`, `web/src/KanbanApp.tsx`, `web/src/BacklogApp.tsx`, `web/src/backlog.ts`.
- Replace the single "Closed items" switch with "Show done" and "Show dropped" (both off by default) on all pages, desktop sidebar and phone sheet. `Prefs` becomes `{ shown: Shown; nextOnly: boolean }`; an old saved `includeClosed: true` reads as both on.
- Initial state: URL (`done`, `dropped`, `next`) wins, else prefs. Toggling writes the URL (`replaceQuery`) and prefs. `kanbanUrl`/`backlogUrl`/tree links carry the current show and next params.
- Tree requests (root, branches, jump, expand all, detail) and `useSubtree` send both flags. Kanban closed columns: `done` column when Show done, `dropped` column when Show dropped.
- Backlog's text/type/refinement filters go in the URL (`q`, `type`, `ref`) via `filterFrom/withFilter`.
**Acceptance:** tests for prefs migration and URL precedence; reloading a page keeps every filter; the gate passes.
**Verify:** the gate.

### Step 5: Full search in the find box
**Depends on Step 4.** Files: `web/src/searchQuery.ts` (new, upstream `web/src/search.ts` ported under this name), `web/src/searchQuery.test.ts` (from upstream `search.test.ts`), `web/src/FindBox.tsx`, `web/src/find.ts`, `web/src/find.test.ts`, `web/src/App.tsx`, `web/src/KanbanApp.tsx`, `web/src/BacklogApp.tsx`, `web/src/shell.css`.
- `FindBox` queries `fetchSearch` (debounce 150 ms, limit 10, only when the query has a letter or digit), with upstream's behaviour: ID match badge, matched-keyword chips (`matchedChips`), "More results" paging (`hasMore`/`mergePage`), and a no-matches note with the hidden-closed count. While a request is pending or the server answers `search_unsupported`, it falls back to `findNodes` over loaded nodes (keep `find.ts`). Keyboard handling and the ⌘K / Ctrl+K / `/` shortcuts stay.
- Picking a hit keeps each page's existing jump flow. On the tree, a hit hidden by the show filters turns on what it needs first (`togglesForHit`) and writes it to the URL/prefs.
- Phone: the Search tab's overlay is full screen and shows these results.
**Acceptance:** ported tests pass; searching `SPOKE-388` and a keyword returns server results; the gate passes.
**Verify:** the gate.

### Step 6: Tracked page
**Depends on Step 4** (independent of Step 5; different files). Files: `web/src/tracked.ts` + `web/src/tracked.test.ts` (ported as is), `web/src/TrackedApp.tsx` (new, Workbench version), `web/src/tracked.css` (new), `web/src/main.tsx`.
- `main.tsx` routes `tracked=1` to `TrackedApp` (before kanban/backlog).
- `TrackedApp` renders through `Shell` (view `tracked`, same sidebar/sheet as the other pages, server chip like Kanban). Polls `fetchTracked` every 30 s with ETag. Cards in Workbench style: path (last two crumbs), type icon, title, a done/in-progress progress bar and counts; open entries first, then finished (`sortTracked`); each card links to the node's Kanban. Empty state and `tracked_unsupported` message as upstream.
**Acceptance:** ported tests pass; the page renders an empty state and, with a tracked node, its card; the gate passes.
**Verify:** the gate.

### Step 7: Replay on the tree
**Depends on Step 5** (both edit `App.tsx`). Files: `web/src/replay.ts` + `web/src/replay.test.ts` (ported as is), `web/src/ReplayBar.tsx` (new, Workbench styling; phone "more" uses `BottomSheet`), `web/src/Graph.tsx` (glows: upstream `Glow`, `GLOW_COLOURS`, `Glows` component and props `highlight`, `follow`, `softGlow`, `topInset`), `web/src/App.tsx`, `web/src/graph.css`, `web/src/treeStore.ts` only if `storeAt` needs a helper.
- A Replay button in the tree toolbar (`.tree-bar`, desktop) and in the phone sheet's page options. Wiring as upstream `App.tsx` (`startReplay`, `exitReplay`, tick, `replayStore`/`replayLayout`, `highlight` over the last 12 steps, `STEP_MS=1200`, `GLOW_MS=2600`), speeds 1/4/16, keys Space, ←/→, Home/End, Esc, full-glow setting in localStorage `spokes-view.replay-full-glow`, reduced-motion respected. A search hit glows (`found`) when jumped to.
- Context menu gains "Expand all below" (calls the existing expand-all from that node; `treeStore.fullExpansion(store, budget, from)` as upstream).
**Acceptance:** ported tests pass; Replay plays SPOKE-388's history; the gate passes.
**Verify:** the gate.

### Step 8: Source section and epic styling
**Depends on Step 4**; independent of Steps 5 and 6 (touches none of their files). Files: `web/src/DetailPanel.tsx`, `web/src/DetailPanel.test.ts`, `web/src/panel.css`.
- Detail panel: a "Source" section before Notes when `node.source` is set: heading, hint "The user's own words, as recorded.", `pre` with an accent left border.
**Acceptance:** a render test covers the Source section; the gate passes.
**Verify:** the gate.

### Step 8b: Epic styling
**Depends on Step 7** (`Graph.tsx`). Files: `web/src/Graph.tsx`, `web/src/graph.css`, `web/src/Legend.tsx`, `web/src/KanbanApp.tsx` (card class only), `web/src/BacklogApp.tsx` (row class only), `web/src/kanban.css`, `web/src/backlog.css`.
- Epic tasks (`isEpic`) draw as a hexagon at `EPIC_SCALE = 1.7` (upstream `hexagon()`); Legend shows the epic shape.
- Epic Kanban cards and Backlog rows get an `epic` class with upstream's styling, in Workbench tokens.
**Acceptance:** the gate passes.
**Verify:** the gate.

## Batches

| Batch | Steps | Model | Notes |
|---|---|---|---|
| 1 | 1 | default | merge mechanics |
| 2 | 2 | opus | shared types/API, removes the stage path |
| 3 | 3 | opus | shell rework, phone layout |
| 4 | 4 | default | |
| 5 | 5, 6, 8 in parallel | 5: opus; 6, 8: default | no shared files: 5 = find wiring in App/Kanban/Backlog; 6 = new files + main.tsx; 8 = DetailPanel + panel.css |
| 6 | 7 | opus | replay + glows |
| 7 | 8b | default | |

The main session reviews between batches, runs the browser checks below, and owns all git operations.

## Browser checks (main session, after the last batch)

With `SPOKES_VIEW_SERVERS="Home=http://kdev3:10050" SPOKES_VIEW_BIND=127.0.0.1:8799 ./target/debug/spokes-view` and headless Chromium via `playwright-core` (executable `~/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`), at 1440×900 and 390×844:
- Tree, Backlog, Kanban, Tracked load; sidebar icons, logo, Tracked view (desktop); five tabs, Filters sheet with Areas/Show/Server, no drawer (phone).
- Show done/dropped change the data and survive reload; `next=1` too.
- Search finds `SPOKE-388` by id and "merge upstream" by keywords; picking a done hit on the tree turns on Show done.
- Tracked shows SPOKE-389 after it is marked tracked (`update id: SPOKE-389 tracked: true` over MCP HTTP).
- Replay plays on SPOKE-388; a Source section shows for a node with a source (if none exists, note it as untested).
- Refinement chips and Kanban Refinement columns; spike/epic styling where data has them.

## Delivery path

No new stack or image: `ghcr.io/ogl33t/spokes-view` deploys from `ogl33t/stacks` `kdev3/spokes/compose.yaml`.

1. Commit on `sync-upstream`: the merge commit (Step 1), then one commit per step. Push, open a PR (`Part of SPOKE-389`; gate output and browser-check results pasted, since the fork has no PR CI), run `/triage`.
2. After Brandon approves: fast-forward `main`, push, delete the branch locally and remotely (`-d`).
3. The `release` run publishes `ghcr.io/ogl33t/spokes-view:sha-<7>`; confirm from the run log.
4. Re-read stacks `AGENTS.md` "Deploying a new image"; set the tag on the spokes-view `image:` line of `kdev3/spokes/compose.yaml`; commit `spokes: deploy sha-<7>` to stacks `main`; push. Git Sync redeploys within ~5 minutes.
5. Production check: `http://kdev3:10060` serves the new bundle; repeat the browser checks against it.
6. Brandon's iPhone check.
7. Docs: README (UI description: Workbench with Tracked, Replay, search, filters; phone layout), the plan's "What shipped". Then Stage Done on SPOKE-389.

## Stops

- Step 1 finds a conflict outside `web/`, `README.md`, `Cargo.*` that upstream's side would break for the fork.
- A step cannot meet its acceptance as written, or a ported upstream module needs an upstream-only shell piece listed under "Not ported".
- The release run fails for a reason not plainly fixable, or Git Sync has not redeployed after 15 minutes.
- The production check shows a page that does not load or data missing compared with 0.7.1.

## What "go ahead" authorizes

- Branch `sync-upstream` in `ogl33t/spokes-view`: commits, push, PR, `/triage`.
- After Brandon approves the PR: fast-forward `main`, push, delete the branch locally and remotely.
- Let the `release` workflow publish `ghcr.io/ogl33t/spokes-view:sha-<7>`.
- One commit to `ogl33t/stacks` `main`: `spokes: deploy sha-<7>` (the spokes-view `image:` line in `kdev3/spokes/compose.yaml` only), and push.
- Spokes writes: SPOKE-389 and its batch/step nodes; `tracked: true` on SPOKE-389 for the Tracked check.
- Local servers on 127.0.0.1 against `kdev3:10050` (read-only use).

Not authorized: tags, other stacks or images, pushes to upstream, changes to spokes, new npm or cargo dependencies, Postgres.

## Rollback

- PR: close it, delete the branch.
- Merge to `main`: `git revert` on a branch, PR, merge.
- Deploy: pin `sha-d5aed63` back in `kdev3/spokes/compose.yaml` (spokes-view is stateless; nothing else to undo).
- Image: nothing to delete; old tags stay in GHCR.
- Tracked flag: `update id: SPOKE-389 tracked: false`.

## Risks

- **Size:** eight steps rewrite much of the front end; the phone shell change (Step 3) touches every page. Mitigation: one step per subagent, the gate after each, browser checks at both widths before the PR.
- **Future upstream merges:** every upstream front-end change will conflict with the Workbench and be ported by hand; Rust/CI syncs stay easy. Accepted by keeping the Workbench.
- **Upstream CI changes come along:** `.trivyignore` waiver of libzstd CVE-2026-124851 until 2026-12-26, scheduled `base-image-watch.yml`, docker/login-action bump.
- **Untestable bits:** a Source section needs a node with a source; spike needs a spike node. If production has none, they are tested only by unit/render tests and listed as untested.

## What shipped (branch `sync-upstream`, 2026-11-30)

All steps 1–8b are done, one commit each, plus two follow-up fixes. The gate passes: 285 web tests in 19 files, 27 cargo tests, and lint, format, typecheck, clippy and the build are all clean.

- **Step 1:** merge commit `8feb86a`. Upstream's `src/`, `tests/`, `.github/`, `.trivyignore` and `mockups/` taken as is. `web/` is identical to main. Version 0.16.0. README is the fork's, plus upstream's API, Replay and Search documentation.
- **Step 2** (`740dcac`): refinement replaces stage throughout. Adds spike, `Shown`, search/history/tracked API and `urlState.ts`.
- **Step 3** (`fc37875`): `Icon`, `BrandMark` and `BottomSheet`. Phone top bar with a Filters button opening a "View options" sheet (page options, Areas, Show, Server). Five phone tabs; drawer and hamburger removed.
- **Step 4** (`74d45fc`): Show done and Show dropped. The `done`, `dropped`, `next` and backlog `q`/`type`/`ref` params live in the URL, with prefs as the fallback. The old `includeClosed` pref migrates to both switches on.
- **Step 5** (`9c19db5`): server search in the find box, as `searchQuery.ts`.
- **Step 6** (`c752938`): Tracked page.
- **Step 7** (`ea86937`): Replay, glows, a glow on the search hit picked, and "Expand all below".
- **Step 8** (`f2a1456`): Source section in the details panel.
- **Step 8b** (`80bee03`): epic hexagons, epic Kanban cards and Backlog rows.
- **Fixes:**
  - `806b77c`: the Tracked links carry show/next, and the Tracked page's find box uses server search.
  - `1cf35ed`: Kanban cards stay inside their column. This bug was already in 0.7.1: cards were 631px wide in 281–379px columns. The Tracked page now links to Kanban, so phones get all five tabs.

### Tested how

Headless Chrome for Testing was driven over the DevTools protocol, because `playwright-core` is not installed and none was added. It ran against `./target/debug/spokes-view` with `Home=http://kdev3:10050`, at 1440×900 and 390×844.

- **Pages:** Tree, Backlog, Kanban and Tracked load on desktop and phone.
- **Phone shell:** five tabs, no hamburger or drawer. The Filters sheet holds Tree (Replay), Areas, Show and Server, and closes on Escape.
- **Show switches:**
  - Show done: 145 → 129 nodes when turned off.
  - Show dropped sends `include_dropped=true`.
  - A reload of `?dropped=1&next=1` restores all three switches.
- **Search:**
  - `SPOKE-388` gives an ID-badge hit.
  - "merge upstream" gives SPOKE-389, 131 and 62 with matched chips, on desktop and in the phone Search overlay.
  - Picking done SPOKE-388 turns on `done=1` and opens it.
- **Tracked:** after `tracked: true` was set on SPOKE-389 over MCP HTTP, its card shows with progress and links to `kanban=389`.
- **Replay:** plays SPOKE-388, reaching 3/14 with 3 glows after 4 s; Esc exits.
- **Refinement:** the Kanban Refinement grouping rewrites `group=stage` to `group=refinement`, with columns idea…Ready and No refinement.
- **Epics:** production has 22 epic nodes. Hexagons on the tree, `.card.epic` on Kanban and `.row.epic` on Backlog were all seen.

### Untested

- **Source section:** no production node has a source (`has_source` is false everywhere), so only render tests cover it.
- **Spike styling:** production has no spike nodes, so only unit and palette tests cover it.
- **iPhone:** Brandon's check is still to come.

### Deviations

- `refinementOf` reads `refinement` only. Upstream's "no refinement on closed tasks" rule (upstream `0214d2f`) was not ported.
- The type palette test checks 4.5:1 against `--bg`. Light type colours on a chip tint were already below 4.5:1 before this change.
- `tracked.ts` was created in Step 3, with the URL builder only, and Step 6 filled it.
- `FindBox` has optional `server`/`show`/`onPick` props. Tree handles `?node=<id>` so that off-page hits from Kanban, Backlog and Tracked land on the node.
- `EPIC_SCALE` and `hexagon()` live in `format.ts`, not `Graph.tsx`.
- `ViewNode.dropped_child_count` is optional, where upstream's is required.
- The "View options" sheet also closes on `[data-close-sheet]` (the Replay button).
- The Kanban card-width fix was a pre-existing bug, fixed here.
- Upstream's npm minor/patch bump (`a9722b4`) is not in: `web/package.json` stays the fork's.
- **Two functions named `treeUrl`:** `api.ts` (API URL) and `urlState.ts` (page link). They are left as they are.
