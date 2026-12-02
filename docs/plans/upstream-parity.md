---
status: In progress
spoke: SPOKE-455
started: 2026-11-30
finished:
summary: Port upstream's remaining mobile and Kanban features into the Workbench (phone one-column board, collapsed columns, card paging, swipe details sheet, touch action sheet with copy and Isolate, reveal glow, no refinement on closed tasks, npm patches), deploy 0.17.0 to the fork, then open a full cross-fork PR to brandonnorsworthy/spokes-view from a branch without fork-specific bits.
---

# spokes-view: close the gaps with upstream, then PR the Workbench upstream

## Context

`ogl33t/spokes-view` (`~/dev/spokes-view`, 0.16.0, deployed at `kdev3:10060` as `sha-2b0e118`) is a GitHub fork of `brandonnorsworthy/spokes-view` (git remote `upstream`). SPOKE-389 merged upstream 0.15.0 and kept the fork's **Workbench** front end in place of upstream's mobile-first UI. Our `main` contains all of `upstream/main`, and the Rust (`src/`, `tests/`) is identical to upstream's.

Brandon wants to open a full PR so that upstream takes the Workbench. First the Workbench has to stop losing what upstream's UI has. Gaps found (2026-11-30):
1. **Phone Kanban:** one column at a time, opening on In progress (`col=`).
2. **Desktop Kanban:** collapsible columns (`collapsed=`) and 50-card paging per column (`CARD_PAGE`).
3. **Phone details sheet:** drags between half and full; a swipe down from half closes it.
4. **Touch action sheet** (`NodeActions`) on a long press: Copy ID and Copy link (with an HTTP clipboard fallback), Isolate, view links.
5. **Isolate a branch** (`isolate=<id>`). The Workbench's "Focus branch" only moves the camera.
6. **Reveal:** a picked Kanban card or Backlog row scrolls into view and glows.
7. **No refinement on closed tasks** (upstream commit `0214d2f`).
8. **npm patch versions:** `vitest` ^5.1.1 and `typescript-eslint` ^8.73.0, as upstream has them.

The fork deploys these first as 0.17.0. Then a branch with the fork-specific bits removed goes to upstream as a cross-fork PR.

## Shared contracts

- **Porting source:** read upstream files with `git show upstream/main:<path>` in `~/dev/spokes-view`. A ported module keeps upstream's logic and tests. Its UI is rebuilt in the Workbench's components and CSS (`shell.css`, `panel.css`, `graph.css`, `kanban.css`, `backlog.css`; tokens in `styles.css`), never in upstream's `styles.css`. Upstream's `AppBar.tsx`, `NodeModal.tsx`, `ViewOptions.tsx` and `Sheet.tsx` are not ported.
- **Phone test:** `useIsPhone()` (exported from `web/src/Shell.tsx`, `(max-width: 760px)`).
- **Bottom sheet:** `BottomSheet({ open, title, onClose, children, id?, closeOn? })` in `web/src/BottomSheet.tsx`. Every phone sheet uses it, including the action sheet.
- **Menus:** `ContextMenu({ x, y, heading, items, onClose })` in `web/src/ContextMenu.tsx`, with `MenuItem = { label; onPick } | { label; href }`. This is the desktop menu.
- **URL state:** `web/src/urlState.ts` (`replaceQuery`, `nodeFrom`, `NODE_PARAM`, `shownFrom`/`withShown`, `nextFrom`/`withNext`, `filterFrom`/`withFilter`, `treeUrl(server, show?, next?)`). Every new parameter gets a `xFrom`/`withX` pair with tests, and `replaceQuery` writes it.
- **Node elements:** Kanban cards and Backlog rows carry `data-node-id="<id>"`. Add it where it is missing, because reveal and the long press find elements by it.
- **Version:** 0.17.0 in `Cargo.toml` and in the `spokes-view` entry of `Cargo.lock`, edited by hand (the repo's version hooks do not work on macOS).

## Steps

The gate, run from `~/dev/spokes-view`:

    cd web && npm run lint && npm run format:check && npm run typecheck && npm test && npm run build && cd .. && cargo fmt --all --check && cargo clippy --all-targets -- -D warnings && cargo test

**Browser check harness:**
- **Server:** `npm run build` and `cargo build`, then `SPOKES_VIEW_SERVERS="Home=http://kdev3:10050" SPOKES_VIEW_BIND=127.0.0.1:<port> ./target/debug/spokes-view` in the background. Port 8799 belongs to an unrelated process; do not touch it.
- **Browser:** headless Chrome for Testing (`~/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`), driven over the DevTools protocol with Node's built-in `WebSocket`. Use your own `--user-data-dir` and debugging port.
- **Pattern:** `/private/tmp/claude-501/-Users-brandon-dev-spokes-view/32cc2d3b-24bc-47c7-b0f3-c9b9672e3953/scratchpad/final-check.mjs`. `playwright-core` is not installed; do not install it.
- **Phone:** use 390×844 with `Emulation.setTouchEmulationEnabled` and `Input.dispatchTouchEvent` for touch.
- **Output:** put scripts and screenshots in that scratchpad, prefixed with the step number. Stop your server and Chrome when done.

### Step 1: No refinement on closed tasks
**Independent.** Files: `web/src/format.ts`, `web/src/format.test.ts`, `web/src/kanban.ts`, `web/src/kanban.test.ts`, `web/src/backlog.ts`, `web/src/backlog.test.ts`.
- Port upstream commit `0214d2f` (`git show 0214d2f -- web/src`). `refinementOf(n)` returns null for a node whose status is done or dropped. The Kanban refinement board has no column for closed cards, and the Backlog refinement filter matches no closed row. Adapt it to the fork's current code. Do not copy whole files.
**Acceptance:** tests show that a done or dropped node with a refinement has none for `refinementOf`, the refinement board and the Backlog filter; the gate passes.
**Verify:** the gate.

### Step 2: npm patch versions
**Independent.** Files: `web/package.json`, `web/package-lock.json`.
- In `web/`, run `npm install -D vitest@^5.1.1 typescript-eslint@^8.73.0`. This changes no other dependency and adds none.
**Acceptance:** `web/package.json` reads `"vitest": "^5.1.1"` and `"typescript-eslint": "^8.73.0"`; `git diff upstream/main -- web/package.json` shows only the fork's two `@fontsource-variable` additions; the gate passes.
**Verify:** the gate.

### Step 3: Swipe the phone details sheet
**Independent.** Files: `web/src/sheetSnap.ts` and `web/src/sheetSnap.test.ts` (ported as is), `web/src/useSheetSnap.ts` (ported as is), `web/src/DetailPanel.tsx`, `web/src/panel.css`.
- On phones (`useIsPhone()`), the details panel (`aside.detail-panel`, fixed to the bottom under 760px in `panel.css`) gets a grab handle at the top. Its handle and header are bound to `useSheetSnap(isPhone, onClose)`.
- It rests at `half` (55% of the viewport) or `full`. It follows the finger, then settles with `settle()`. A tap on the handle calls `tapped()`. A swipe down from half closes it.
- Desktop stays a docked side panel with no handle.
- Respect `prefers-reduced-motion`. The handle is a button labelled "Resize details" with `aria-expanded` (true at full).
**Acceptance:**
- Ported tests pass.
- At 390×844 with touch emulated:
  - opening a node shows the panel at about half height;
  - a drag up to the top settles at full;
  - a swipe down from half closes it.
- Desktop at 1440×900 is unchanged.
- The gate passes.
**Verify:** the gate, plus the browser check above (port 8791).

### Step 4: Kanban: one column on phones, collapsed columns, card paging
**Depends on Step 1** (`kanban.ts`). Files: `web/src/kanban.ts`, `web/src/kanban.test.ts`, `web/src/kanbanColumns.test.ts` (ported as is), `web/src/KanbanApp.tsx`, `web/src/kanban.css`.
- Port `COLUMN_PARAM` (`col`), `COLLAPSED_PARAM` (`collapsed`), `CARD_PAGE = 50`, `initialColumn`, `collapsedFrom` and `withCollapsed` from upstream `kanban.ts`, lines ~140–175.
- **Phone:** a row of column tabs (label and count) above the board shows one column at a time. It opens on `initialColumn(board, col param)`. Choosing a tab writes `col=` with `replaceQuery`.
- **Desktop:** each column header gets a collapse toggle (`aria-expanded`, labelled "Collapse <column>"). A collapsed column shrinks to a narrow strip showing its label and count. The set is written to `collapsed=`.
- **Paging:** each column shows `CARD_PAGE` cards, then a "Show more (N left)" button that adds another page.
- Every card carries `data-node-id`.
- Follow upstream `KanbanApp.tsx` for the behaviour; build the markup in Workbench style. Keep cards inside their column: `.cards` already has `grid-template-columns: minmax(0, 1fr)`.
**Acceptance:**
- Ported tests pass.
- At 390×844, the board shows one column with tabs, opening on In progress; a tab switch updates `col=` and survives a reload.
- At 1440×900, collapsing Open writes `collapsed=open` and survives a reload.
- Open shows 50 cards plus "Show more", and the button adds 50.
- The gate passes.
**Verify:** the gate, plus the browser check (port 8792).

### Step 5: Isolate a branch
**Depends on Step 4** (it runs after it to keep the batches simple; the two share no files). Files: `web/src/urlState.ts`, `web/src/urlState.test.ts`, `web/src/App.tsx`, `web/src/graph.css`, `web/src/treeStore.ts` (only if a helper is needed).
- Port upstream's isolate: `isolateFrom`/`withIsolate` (`isolate=<id>`, a positive integer, else null) in `urlState.ts`, with tests. In `App.tsx` take `isolated` state, `isolate(id)` and `exitIsolate()` from upstream `App.tsx` (lines ~182–209 and ~421–470: lay out only that branch, load and open its children, refit, and end the isolation on a node that cannot be loaded or on a server switch).
- Show a visible "Isolated: SPOKE-N <title>" bar in the tree toolbar (`.tree-bar`), with an Exit button.
- Add "Isolate" to the desktop context menu, for any node other than the root.
- Replay scope uses the isolated node when nothing is selected, as upstream does.
**Acceptance:**
- Isolate on SPOKE-109 shows only that branch and puts `isolate=109` in the URL.
- A reload keeps it; Exit restores the whole tree and removes the parameter.
- `isolate=abc` is ignored.
- The gate passes.
**Verify:** the gate, plus the browser check (port 8793).

### Step 6: Touch action sheet and copy actions
**Depends on Step 5** (`App.tsx`) **and Step 4** (`KanbanApp.tsx`). Files: `web/src/NodeActions.tsx` and `web/src/NodeActions.test.ts` (ported, rebuilt on `BottomSheet`/`ContextMenu`), `web/src/App.tsx`, `web/src/Graph.tsx`, `web/src/KanbanApp.tsx`, `web/src/BacklogApp.tsx`, `web/src/ContextMenu.tsx` (only if it needs an icon or hint field), `web/src/shell.css`.
- Port upstream `NodeActions.tsx`: `copyText` (clipboard API, falling back to a hidden textarea and `execCommand` for plain HTTP), `toast`, `linkActions` (View board / View backlog / Show in tree / Isolate on the tree / Copy ID / Copy link), `wantsSheet` and `useNodeMenu` (long press `LONG_PRESS_MS`; the click that ends a long press is swallowed).
- Render the actions as a `BottomSheet` titled with the node's id and title when `wantsSheet(via)`. Otherwise use the Workbench `ContextMenu` at the pointer.
- **Tree:** a long press on a node in `Graph.tsx` (pointer events, touch only) opens the sheet. The desktop right-click and keyboard menu keeps its existing items (Show details, Expand, Expand all below, Close others, View Backlog/Kanban) and gains Isolate, Copy ID and Copy link.
- **Kanban cards and Backlog rows:** long press on touch, right-click on desktop, both with `linkActions`.
- Copy link is the current page URL with `node=<id>` on the tree, or the card's or row's own URL on Kanban and Backlog, as upstream builds it.
**Acceptance:**
- `NodeActions.test.ts` passes.
- At 390×844 with touch emulated, a long press on a tree node, a Kanban card and a Backlog row each opens the sheet.
- Copy ID puts `SPOKE-N` on the clipboard (check with `navigator.clipboard.readText` after granting permission, or the textarea fallback) and shows the toast.
- Isolate from the sheet isolates.
- The long press does not also open details.
- On desktop, right-click shows the new items.
- The gate passes.
**Verify:** the gate, plus the browser check (port 8794).

### Step 7: Reveal on Kanban and Backlog
**Depends on Step 6** (Kanban/Backlog files). Files: `web/src/reveal.ts` (ported as is), `web/src/KanbanApp.tsx`, `web/src/BacklogApp.tsx`, `web/src/kanban.css`, `web/src/backlog.css`.
- After a find or search pick that lands on the page, call `revealNode(id)`. Before that, switch the phone column (`col=`), expand a collapsed column, page in more cards, or unfold the Backlog branch so the element exists.
- `.card.found` and `.row.found` get a glow in Workbench tokens (`--accent`), with a reduced-motion rule.
- Keep the existing "open details" behaviour on pick.
**Acceptance:**
- On Kanban, picking a card beyond the first 50 in Open pages it in, scrolls to it and glows.
- On phone Kanban, picking a card in another column switches the tab first.
- On Backlog, picking a row scrolls to it and glows.
- The gate passes.
**Verify:** the gate, plus the browser check (port 8795).

## Batches

| Batch | Steps | Model | Notes |
|---|---|---|---|
| 1 | 1, 2, 3 in parallel | default | no shared files: 1 = format/kanban/backlog logic, 2 = package files, 3 = sheetSnap + DetailPanel + panel.css |
| 2 | 4 | opus | Kanban rework, three behaviours |
| 3 | 5 | opus | isolate in App.tsx |
| 4 | 6 | opus | action sheet across three pages and Graph |
| 5 | 7 | default | |

The main session reviews between batches, owns every git operation and runs the final browser checks.

## Final checks (main session, after the last batch)

Same harness, 1440×900 and 390×844 with touch emulated:
- Every Done-means item from Steps 1–7, plus a regression pass over SPOKE-389's checks: pages load, five tabs, View options sheet, Show done/dropped survive a reload, search by id and keywords, Tracked card, Replay on SPOKE-388, epics, Refinement columns.

## Delivery path

No new stack. `ghcr.io/ogl33t/spokes-view` deploys from `ogl33t/stacks` `kdev3/spokes/compose.yaml`.

1. **Fork branch.** Branch `upstream-parity` off `main`, one commit per step, plus 0.17.0 in `Cargo.toml`/`Cargo.lock`. Push and open a PR in `ogl33t/spokes-view` (`Part of SPOKE-455`, with the gate output and browser-check results, since the fork has no PR CI), then run `/triage`.
2. **Merge.** After Brandon approves, fast-forward `main`, push, and delete the branch locally and remotely (`-d`).
3. **Release.** The `release` run publishes `ghcr.io/ogl33t/spokes-view:sha-<7>`; confirm it from the run log.
4. **Deploy.** Re-read stacks `AGENTS.md` "Deploying a new image". Set the tag on the spokes-view `image:` line of `kdev3/spokes/compose.yaml`, commit `spokes: deploy sha-<7>` to stacks `main` and push. Git Sync redeploys.
5. **Production check:** repeat the final checks against `http://kdev3:10060`.
6. **Brandon's iPhone check:** swipe sheet, long press, one-column board.
7. **Fork docs.** Update the README UI description (Workbench, phone layout, new features) and the plan's "What shipped", and commit them docs-only to `main`.
8. **Upstream PR branch.** Branch `workbench` off the new `main`, then:
   - **README:** set the Spokes link back to `https://github.com/brandonnorsworthy/spokes`, remove the "This `ogl33t` fork … `ogl33t/stacks`" sentence, and set the release bullet back to upstream's `ghcr.io/brandonnorsworthy/spokes-view` wording. Keep the Workbench UI description from step 7.
   - **Plans:** `git rm docs/plans/workbench.md docs/plans/design-pass.md docs/plans/merge-upstream-workbench.md docs/plans/upstream-parity.md` (this plan's copy).
   - **Check:** `git grep -n -i "ogl33t\|kdev"` outside `mockups/` prints nothing. The gate passes.
   - **Push** the branch to `origin` (`ogl33t/spokes-view`).
9. **Open the upstream PR:** `gh pr create --repo brandonnorsworthy/spokes-view --base main --head ogl33t:workbench`.
   - **Title:** "Workbench UI: sidebar shell, docked details, with the mobile features ported".
   - **Body:** what changes for upstream (Workbench in place of AppBar/sheets, and where each upstream feature now lives), the gate output, the browser checks, and anything not carried over. No `Part of SPOKE-N`, because upstream tracks its own tree.
   - **No triage:** `/triage` is not run on the upstream PR, because its labels and comments belong to upstream.
10. **Finish:** Stage Done on SPOKE-455 once the upstream PR is open. What upstream does with it is upstream's call.

## Stops

- A ported upstream module needs one of `AppBar`, `NodeModal`, `ViewOptions` or upstream's `Sheet.tsx`.
- A step cannot meet its acceptance as written, or a subagent reports blocked or caveats.
- `npm install` changes anything beyond the two packages and their transitive lockfile entries.
- The release run fails for a reason not plainly fixable, or Git Sync has not redeployed after 15 minutes.
- The production check shows a regression against 0.16.0.
- Brandon's iPhone check fails: fix on a new branch before the upstream PR.
- The `workbench` branch still contains `ogl33t`/`kdev` references outside `mockups/` that are not plainly fork-only.

## What "go ahead" authorizes

- In `ogl33t/spokes-view`: branch `upstream-parity` (commits, push, PR, `/triage`). After Brandon approves that PR: fast-forward `main`, push, and delete the branch locally and remotely.
- Let the `release` workflow publish `ghcr.io/ogl33t/spokes-view:sha-<7>`.
- One commit to `ogl33t/stacks` `main`: `spokes: deploy sha-<7>` (the spokes-view `image:` line in `kdev3/spokes/compose.yaml` only), and push.
- A docs-only commit to `ogl33t/spokes-view` `main` (README and plan).
- Branch `workbench` in `ogl33t/spokes-view`: commits and push.
- One PR on `brandonnorsworthy/spokes-view` from `ogl33t:workbench` to `main`. It is opened only after Brandon's iPhone check passes.
- The npm patch bumps of `vitest` and `typescript-eslint`, which fetch from the npm registry.
- Spokes writes: SPOKE-455 and its batch and step nodes.
- Local servers on 127.0.0.1 against `kdev3:10050` (read-only use).

Not authorized: pushes, labels or comments on `brandonnorsworthy/spokes-view` beyond opening that one PR; tags; other stacks or images; new npm or cargo dependencies; Rust changes; Postgres.

## Rollback

- **Fork PR:** close it and delete the branch.
- **Merge to `main`:** `git revert` on a branch, then PR and merge.
- **Deploy:** pin `sha-2b0e118` back in `kdev3/spokes/compose.yaml`. The app is stateless.
- **Upstream PR:** close it (`gh pr close --repo brandonnorsworthy/spokes-view <n>`) and delete the `workbench` branch on `origin`.
- **Image:** nothing to delete; old tags stay in GHCR.

## Risks

- **Touch in headless Chrome is a proxy:** emulated long press and swipe can pass while a real iPhone behaves differently. Mitigation: Brandon's iPhone check gates the upstream PR.
- **`App.tsx` is large and shared:** Steps 5 and 6 both edit it. Mitigation: they run in separate batches, in order.
- **Upstream may not take it:** the PR replaces their UI. It is opened only after parity and an iPhone check, with a clear body. Merging is upstream's decision.
- **Upstream may move on:** if `upstream/main` gains commits before the PR, fetch and merge them into `workbench` first, by the same method as SPOKE-389, and stop if they touch the front end.

## What shipped

### Build (branch `upstream-parity`, 2026-11-30 to 2026-12-01)

One commit per step, plus 0.17.0:

| Step | Commit | Result |
|---|---|---|
| 1 No refinement on closed tasks | `d2e4920` | Same logic as upstream `0214d2f` (`isClosed`; `refinementOf`, refinement board, Backlog filter); three new tests |
| 2 npm patch versions | `04e1da0` | `vitest` ^5.1.1, `typescript-eslint` ^8.73.0 (lockfile resolves 5.1.2 / 8.74.0); no packages added |
| 3 Swipe the details sheet | `e12431e` | `sheetSnap.ts`, `sheetSnap.test.ts`, `useSheetSnap.ts` byte-identical to upstream; half 464px / full 716px at 390×844 |
| 4 Kanban phone column, collapse, paging | `e7e7d6e`, `6973e3c` | Tabs + swipe between columns (scroll snap), `col=`, `collapsed=`, `CARD_PAGE` 50 |
| 5 Isolate a branch | `5e065c2` | `isolate=<id>`, Exit bar, Escape exits, bad id ends it, context-menu Isolate |
| 6 Touch action sheet | `488a3a0` | Long press on tree / card / row opens a `BottomSheet`; Copy ID, Copy link (textarea fallback), Isolate; desktop menus gain the same |
| 7 Reveal | `b22c001` | `reveal.ts` byte-identical to upstream; find/search pages in, uncollapses or switches the phone column, scrolls, glows; plus the details "⋯" Actions button |
| version | `6d3262e` | 0.17.0 |

**Tested how.**
- **Gate**, run in the main session on the final branch: 22 test files and 311 web tests, 27 Rust tests, plus lint, format, typecheck, build, fmt and clippy, all passing.
- **Browser:** a local server on 127.0.0.1:8796 against kdev3:10050, driven by headless Chrome for Testing over CDP, at 1440×900 and at 390×844 with touch emulated.
  - The SPOKE-389 regression script passes. Its phone View options "open: false" comes from the script testing `offsetParent` on a `position: fixed` sheet; probed directly, the sheet opens.
  - Each step's own check script, re-run on the final build, reproduces the agents' results. The scripts are in the session scratchpad: `final/*-rerun.mjs`.

**Deviations from the plan.**
- **Plan copy:** the plan was not copied or tracked in Spokes at approval, so `/build` made the copy (`6b7e5cc`, on `main`) and added the batch and step nodes (SPOKE-456 to 467).
- **Step 2:** run in the main session rather than by a subagent, so it could not change `node_modules` under the parallel gates. npm wrote `^8.74.0` / `^5.1.2`, so the specifiers were set back to upstream's by hand.
- **Step 4:** the first version was tabs only. Brandon chose to add upstream's swipe between columns (`6973e3c`).
- **Step 5:** Isolate shows only on nodes with children, as upstream does; the plan said any non-root node.
- **Step 6:**
  - Two URL helpers were added to `urlState.ts`, outside the step's file list: `nodeTreeUrl` and `isolateUrl`. The fork's `treeUrl` takes no node.
  - Copy link is the tree URL centred on the node on every page, as upstream builds it, not the card's or row's page URL.
  - A guard in `NodeActions` (`useSwallowReleaseClick`) swallows the click that ends a long press. Without it, that click landed on the sheet's backdrop and closed the sheet as it opened.
- **Step 7:** also ported upstream's details-panel "⋯" Actions button (`onActions`), a gap that was not on the plan's list. The Backlog find now unfolds only the picked row's ancestors, not the whole tree.

**Untested.**
- Real touch on an iPhone: long press, both swipes, the release-click guard. This is Brandon's iPhone check.
- The copy fallback on a real plain-HTTP origin. It was tested by forcing `isSecureContext` false.
- The reduced-motion rules.

### Delivery (2026-12-01 to 2026-12-02)

- **Fork PR:** [ogl33t/spokes-view#9](https://github.com/ogl33t/spokes-view/pull/9), triaged risk:full (size), approved by Brandon, fast-forwarded to `main` at `818b923`; branch deleted.
- **Release:** `ci` and `release` green; image `ghcr.io/ogl33t/spokes-view:sha-818b923`.
- **Deploy:** stacks `365cb6c` "spokes: deploy sha-818b923". Git Sync served the new bundle (`index-DQH14Nsn.js`) about 3.5 minutes after the push.
- **Production check** on `http://kdev3:10060`, with the same scripts pointed at production: the SPOKE-389 regression and every step's check pass, with the same numbers as the local run. On plain HTTP `navigator.clipboard` is absent, so Copy uses the textarea fallback; the toast shows, but the script cannot read the clipboard back.
- **Fork docs:** the README feature list was rewritten for the Workbench as shipped (it still said "stage" and named a `TypeStageChips.tsx` that does not exist, and had lost the Replay, Tracked and action bullets).
