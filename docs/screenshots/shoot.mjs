// Takes the README screenshots of Spokes View at 2x, from a sandbox seeded by seed.py.
//
//   node shoot.mjs [view-url] [spokes-url] [out-dir]
//
// Needs the `playwright` package and its Chromium (npm i playwright; npx playwright install chromium).
// Defaults: view http://127.0.0.1:18788 (server name "Demo"), spokes http://127.0.0.1:18787, out ./out.
// See README.md in this folder for the whole recipe.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const VIEW = (process.argv[2] ?? "http://127.0.0.1:18788").replace(/\/$/, "");
const SPOKES = (process.argv[3] ?? "http://127.0.0.1:18787").replace(/\/$/, "");
const OUT = process.argv[4] ?? "out";
mkdirSync(OUT, { recursive: true });

const tree = await (await fetch(`${SPOKES}/api/tree?depth=10&include_closed=true`)).json();
const id = (title) => {
  const n = tree.nodes.find((x) => x.title === title);
  if (!n) throw new Error(`no node titled ${title}; run seed.py first`);
  return n.id;
};
const PROJECT = id("Lumen (self-hosted photo library)");
const SELECTED = id("Offsite backups");
const SHOW = "done=1&dropped=1";

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1600, height: 1000 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const open = async (query) => {
  await page.goto(`${VIEW}/?server=Demo&${query}`);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1500);
};
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });

// 1. The tree, whole, with one node selected and its details docked.
await open(SHOW);
await page.locator(`[data-id="${SELECTED}"]`).first().click();
await page.waitForTimeout(2000);
await shot("tree-focus"); // click-to-focus: the branch turned level and zoomed in
await page.getByRole("button", { name: "Fit to view" }).click();
await page.waitForTimeout(1500);
await shot("tree");

// 2. Kanban of one project area full of epics, by status, then by refinement.
await open(`kanban=${PROJECT}&${SHOW}`);
await shot("kanban-status");
await open(`kanban=${PROJECT}&group=refinement`);
await shot("kanban-refinement");

// 3. Backlog outline of the same project.
await open(`backlog=${PROJECT}&${SHOW}`);
await shot("backlog");

// 4. Tracked: the epics followed through MCP, with progress.
await open(`tracked=1&${SHOW}`);
await shot("tracked");

// 5. Replay: the whole tree's history, part-way through.
await open(SHOW);
await page.getByRole("button", { name: "Replay" }).click();
await page.waitForTimeout(1500);
// It starts playing; pause, then step to the point where agents start claiming work.
await page.getByRole("button", { name: "Pause" }).first().click();
const forward = page.getByRole("button", { name: "Step forward" }).first();
for (let i = 0; i < 14; i++) await forward.click();
await page.waitForTimeout(700); // the newest change is still glowing
await shot("replay");

await browser.close();

// 6. The 3D globe, in a visible window: without one the browser does not use the graphics card.
const windowed = await chromium.launch({ headless: false });
const globe = await windowed.newPage({
  viewport: { width: 1600, height: 1000 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
for (const theme of ["cloud", "black-hole"]) {
  await globe.goto(`${VIEW}/?server=Demo&done=1&3d=1&3d-motion=off&3d-theme=${theme}`);
  await globe.waitForSelector(".globe.ready");
  await globe.waitForTimeout(3000);
  await globe.screenshot({ path: `${OUT}/globe-${theme}.png` });
}
await windowed.close();
console.log(`wrote ${OUT}/*.png`);
