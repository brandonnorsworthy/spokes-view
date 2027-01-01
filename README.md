<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/spokes-view-logo-dark.svg">
    <img alt="Spokes View" src="docs/images/spokes-view-logo-light.svg" width="470">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/brandonnorsworthy/spokes-view/actions/workflows/ci.yml"><img alt="ci" src="https://github.com/brandonnorsworthy/spokes-view/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/brandonnorsworthy/spokes-view/actions/workflows/codeql.yml"><img alt="codeql" src="https://github.com/brandonnorsworthy/spokes-view/actions/workflows/codeql.yml/badge.svg"></a>
  <a href="https://github.com/brandonnorsworthy/spokes-view/tags"><img alt="release" src="https://img.shields.io/github/v/tag/brandonnorsworthy/spokes-view?sort=semver&label=release"></a>
  <a href="https://github.com/brandonnorsworthy/spokes-view/pkgs/container/spokes-view"><img alt="ghcr.io image" src="https://img.shields.io/badge/ghcr.io-spokes--view-2496ED?logo=docker&logoColor=white"></a>
  <img alt="Rust" src="https://img.shields.io/badge/rust-2024-orange?logo=rust">
  <img alt="React + TypeScript" src="https://img.shields.io/badge/React-TypeScript-3178C6?logo=typescript&logoColor=white">
  <a href="LICENSE"><img alt="license: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

<p align="center"><b>See what your agents are doing. A read-only web view of your <a href="https://github.com/brandonnorsworthy/spokes">Spokes</a> tree: radial map, 3D globe, Kanban, backlog, tracked epics and replay.</b></p>

> 🤖 **Agent?** Read [`docs/AGENTS.md`](docs/AGENTS.md). It covers setup, ports, troubleshooting and how each view maps to Spokes data.

<p align="center">
  <img alt="The Spokes View tree: areas as coloured pills around the root, projects and tasks radiating out, one epic selected with its details, the user's original words and notes docked on the right" src="docs/images/tree.webp">
  <br><sub>The tree, with an epic selected: its progress, children, the user's original words and notes. (Demo data.)</sub>
</p>

## Why

[Spokes](https://github.com/brandonnorsworthy/spokes) is the to-do tree your AI agents share over MCP, and it has no screen of its own. **Spokes View is the window onto it.** Leave it open on a second monitor and watch agents claim tasks, ask you questions and finish work. You never need an MCP client or an LLM to look at your own list.

It's **read-only by design**. It can't change anything (every edit goes through Spokes' MCP tools), so it's safe to leave running or show to someone else.

## The views

<table>
  <tr>
    <td width="50%"><img alt="Kanban board by status for a project full of epics" src="docs/images/kanban-status.webp"><br><b>Kanban by status.</b> Every node under a project as cards: open, in progress, waiting, done, dropped. Epics stand out.</td>
    <td width="50%"><img alt="Kanban board by refinement: idea, brainstormed, understood, planned, ready" src="docs/images/kanban-refinement.webp"><br><b>Kanban by refinement.</b> One toggle regroups the same cards by how ready they are, from <i>idea</i> to <i>ready</i>.</td>
  </tr>
  <tr>
    <td><img alt="Backlog: an indented outline with type, refinement and priority chips" src="docs/images/backlog.webp"><br><b>Backlog.</b> The branch as an indented outline you can filter by text, type and refinement.</td>
    <td><img alt="Tracked: the epics the user follows, each with a progress bar" src="docs/images/tracked.webp"><br><b>Tracked.</b> The epics you follow (an agent marks them with <code>tracked: true</code>), with done, in progress and open counts.</td>
  </tr>
  <tr>
    <td><img alt="Replay: the tree's history playing back, the latest claim glowing" src="docs/images/replay.webp"><br><b>Replay.</b> Play a branch's history back step by step: each add, claim, question and finish glows where it happened.</td>
    <td><img alt="Click to focus: the selected branch turned level and zoomed in" src="docs/images/tree-focus.webp"><br><b>Click to focus.</b> Click a node and the tree turns and zooms to it. Find anything with <kbd>Ctrl</kbd>+<kbd>K</kbd> (typos and <code>SPOKE-42</code> work).</td>
  </tr>
  <tr>
    <td><img alt="The 3D globe in its Cloud theme: each area a bank of coloured cloud with its to-dos glowing inside" src="docs/images/globe-cloud.webp"><br><b>3D globe.</b> Switch it on and the whole tree becomes a globe you can turn, zoom and replay. It needs a graphics card and is off until you do.</td>
    <td><img alt="The 3D globe in its Black hole theme: a glowing core with areas and tasks around it on thin lines of light" src="docs/images/globe-black-hole.webp"><br><b>Five 3D themes.</b> Cloud, Black hole (here), Glow points, Hard spheres, and Rings and spokes.</td>
  </tr>
</table>

It also has a filter that shows only what's next, an Isolate view for one branch, Copy ID / Copy link, a phone layout with a five-tab bottom bar (Tree, Board, Search, Tracked, More) and a compact Board header (path under the title, one toolbar row), and a cheap 30-second auto-refresh that keeps your place.

## Quick start

Spokes View needs a running Spokes server (0.15.0 or later for every view; 0.2.0 at the very least). It listens on port `8788`.

**Docker Compose: Spokes and Spokes View together** (`compose.yml`):

```yaml
services:
  spokes:
    image: ghcr.io/brandonnorsworthy/spokes:0.45.0
    ports:
      - "8787:8787"                 # MCP for your agents: http://localhost:8787/mcp
    volumes:
      - spokes-data:/data
    restart: unless-stopped

  spokes-view:
    image: ghcr.io/brandonnorsworthy/spokes-view:0.26.1
    ports:
      - "8788:8788"                 # open http://localhost:8788
    environment:
      SPOKES_VIEW_SERVERS: "Home=http://spokes:8787"
    depends_on:
      - spokes
    restart: unless-stopped

volumes:
  spokes-data:
```

```sh
docker compose up -d
```

**Already running Spokes? One line:**

```sh
docker run -d --name spokes-view -p 8788:8788 \
  -e SPOKES_VIEW_SERVERS="Home=http://192.168.1.10:8787" \
  ghcr.io/brandonnorsworthy/spokes-view:0.26.1
```

Use the Spokes machine's real address. Inside the container, `localhost` means the container itself, not your computer.

Then open **http://localhost:8788**.

**How it connects:** your browser talks only to Spokes View. Spokes View's backend calls Spokes' read-only `/api` server to server, so Spokes needs no changes, and its URLs never reach the browser. List several servers (home, a test copy) and pick one in the sidebar.

> No auth. Anyone who can reach the port can read every configured tree. Keep it on your LAN or a private network (Tailscale).

## Using it with Spokes

Spokes is the memory; Spokes View is the window. If you want a visual of what your agents are doing (which epic is moving, who's claimed what, what's waiting on you), run Spokes View next to the [**Spokes MCP server**](https://github.com/brandonnorsworthy/spokes). Your agents write through MCP, and you watch here. To put an epic on the Tracked page, ask your agent to "track SPOKE-42".

The **Agent** view (needs Spokes 0.45.0+) shows what an AI model gets back from the Spokes MCP read tools: run `next`, `get`, `search`, `recent` or `guide`, then read the exact reply text, the request an agent would send, and a clean rendered version.

## Configuration

| Variable | Default | What it does |
| --- | --- | --- |
| `SPOKES_VIEW_SERVERS` | *(required)* | Spokes servers to offer, `Name=URL` pairs separated by commas, in picker order: `Home=http://192.168.1.10:8787,Test=http://127.0.0.1:18787` |
| `SPOKES_VIEW_BIND` | `0.0.0.0:8788` in the image (`127.0.0.1:8788` outside it) | Listen address |
| `SPOKES_VIEW_LOG` | `info` | `error`, `warn`, `info`, `debug` or `trace` |
| `SPOKES_VIEW_UPDATE_CHECK` | `1` (on) | `0`, `false`, `off` or `no` turns off the update check: Spokes View then never contacts GitHub, and the version line in the sidebar shows greyed versions with no up-to-date mark. When on, the backend asks GitHub (anonymous, no token) for the newest `vX.Y.Z` tag of the Spokes View and Spokes repos at most once every 6 hours, failures included; the browser never contacts GitHub |

If a Spokes server sets `SPOKES_ALLOWED_HOSTS`, the host in its URL here must be in that list. More in [`docs/reference.md`](docs/reference.md).

## Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| Phase 0 | Read-only viewer: radial tree, lazy branches, details, filters, refresh, Docker image | ✅ Done |
| Replay | Play a branch's history back with each change glowing | ✅ Done |
| Phase 1 | Find things: search and jump ✅, ID search ✅; other filters and deep links | 🚧 Current |
| Phase 2 | Mobile-first redesign: tab bar, boards on a phone, details sheet, Isolate, Tracked | ✅ Done |
| 3D globe | The tree on a sphere you can turn, in five themes, off by default | ✅ Done |
| Phase 3 | Authentication, so it can be reached beyond the LAN | Not started |
| Phase 4 | View other trees with the same API shape | Not started |

## More

- [`docs/AGENTS.md`](docs/AGENTS.md): for agents: setup, ports, troubleshooting, how views map to Spokes data
- [`docs/reference.md`](docs/reference.md): every feature in detail, the page's API, development, CI, layout
- [`docs/screenshots/`](docs/screenshots/): the demo data and script behind these images
- [Spokes](https://github.com/brandonnorsworthy/spokes): the MCP server this shows

## License

[MIT](LICENSE) © Brandon Norsworthy
