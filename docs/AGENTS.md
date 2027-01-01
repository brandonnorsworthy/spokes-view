# Spokes View: manual for agents

**This document is for LLM agents** that help a human set up, link to or troubleshoot Spokes View. Humans: the [README](../README.md) is shorter. Full detail is in [reference.md](reference.md).

Spokes View is a **read-only** web UI for a [Spokes](https://github.com/brandonnorsworthy/spokes) MCP server. It cannot change the tree. To change anything (add, close, claim, track), use the Spokes MCP tools; see the [Spokes agent manual](https://github.com/brandonnorsworthy/spokes/blob/main/docs/AGENTS.md).

---

## 1. Architecture

```text
browser ──(page + /api/servers/{name}/...)──▶ spokes-view :8788 ──(GET /api/tree, /nodes, /history, /search, /tracked)──▶ Spokes :8787
```

- One Rust binary, front-end embedded. Distroless image, runs as uid 65532, no volume, no database, no state.
- The browser sends only a server **name**. The backend maps it to a URL from `SPOKES_VIEW_SERVERS`, so URLs never reach the browser and the backend never fetches a URL the browser supplied.
- Spokes refuses browser requests (anything with an `Origin` header), which is why the backend calls it server to server. Spokes needs **no** config change for Spokes View.
- No auth. Anyone who can reach the port can read every configured tree.

## 2. Set it up for a human

Ask (or find out) where Spokes runs. Then pick one path.

**A. Spokes and Spokes View together (new install):**

```yaml
services:
  spokes:
    image: ghcr.io/brandonnorsworthy/spokes:0.45.0
    ports: ["8787:8787"]
    volumes: ["spokes-data:/data"]
    restart: unless-stopped
  spokes-view:
    image: ghcr.io/brandonnorsworthy/spokes-view:0.26.0
    ports: ["8788:8788"]
    environment:
      SPOKES_VIEW_SERVERS: "Home=http://spokes:8787"   # the service name, on the compose network
    depends_on: [spokes]
    restart: unless-stopped
volumes:
  spokes-data:
```

**B. Spokes already running elsewhere:**

```sh
docker run -d --name spokes-view -p 8788:8788 \
  -e SPOKES_VIEW_SERVERS="Home=http://<spokes-host-ip>:<spokes-port>" \
  ghcr.io/brandonnorsworthy/spokes-view:0.26.0
```

**C. From source** (Rust toolchain plus Node 26):

```sh
cd web && npm ci && npm run build && cd ..
SPOKES_VIEW_SERVERS="Dev=http://127.0.0.1:8787" cargo run --release   # http://127.0.0.1:8788
```

**Verify, in this order:**

```sh
curl -s http://localhost:8788/health          # ok
curl -s http://localhost:8788/api/servers     # {"servers":[{"name":"Home","status":"ok","version":"0.45.0",...}]}
curl -s http://localhost:8788/api/versions    # {"view":{"version":"0.19.1","latest":"0.19.1","status":"current"},"servers":[...],...}
```

`status` must be `ok`. Then open `http://localhost:8788` in a browser.

## 3. Configuration

| Variable | Default | Rules |
| --- | --- | --- |
| `SPOKES_VIEW_SERVERS` | required | `Name=URL` pairs, comma-separated, in picker order. Name: ≤40 chars of letters, digits, space, `-`, `_`, `.`, unique ignoring case. URL: `http`/`https`, no user info, query or fragment; a path prefix is allowed. A bad list stops startup with a message naming the entry |
| `SPOKES_VIEW_BIND` | `127.0.0.1:8788` (image: `0.0.0.0:8788`) | Listen address |
| `SPOKES_VIEW_LOG` | `info` | `error`, `warn`, `info` (one line per request), `debug`, `trace` |
| `SPOKES_VIEW_UPDATE_CHECK` | on | `0`, `false`, `off` or `no` stops the backend asking GitHub for the newest Spokes View and Spokes versions (the sidebar's version line is then grey, no up-to-date mark). When on: one anonymous request per repo, cached 6 hours; `GET /api/versions` shows the result |

Ports: the container listens on `8788`; map any host port to it. Spokes' container port is `8787`.

## 4. Versions

| Feature | Needs Spokes |
| --- | --- |
| Tree, details, refresh | 0.2.0+ |
| Replay | 0.4.0+ |
| Find (server search) | 0.5.0+ (ID search 0.11.0+, "More results" 0.14.0+) |
| Show dropped | 0.6.0+ |
| User's words (Source) in details | 0.7.0+ |
| Type and refinement badges, Kanban by refinement | 0.10.1+ |
| Tracked page | 0.15.0+ |
| Agent view | 0.45.0+ |

Newest pairing tested: Spokes View 0.26.0 with Spokes 0.45.0.

## 5. How views map to Spokes data

Every view uses Spokes' read-only JSON API through Spokes View's proxy (`/api/servers/{name}/...`).

| View | URL | Data | What it shows |
| --- | --- | --- | --- |
| Tree | `/?server=Home` (`&node=42` selects one) | `/api/tree` slices (top 3 levels first, branches on demand), `/api/nodes/{id}` for details | Radial map. Areas are coloured pills; a parent is a ring whose green arc is its progress; a task is a dot in its status colour; markers for claims, stalled, waiting, due/overdue, focus, deferred, repeats, notes; epics stand out |
| 3D globe | `/?server=Home&3d=1` (`&3d-theme=black-hole`, `cloud`, `glow-points`, `hard-spheres` or `rings`; `&3d-motion=on` or `off`) | the whole tree from `/api/tree` | The tree on a sphere, off by default. Needs a browser with a graphics card; an automated browser without one stays on the 2D map, so use that for screenshots |
| Details panel | any page, click a node | `/api/nodes/{id}` | Path, chips (status, type, refinement, priority), progress, next step, fields, children, **Source** (the user's words), notes, last 10 events |
| Kanban | `/?server=Home&kanban=42` (`&group=refinement`) | `/api/tree` under node 42 | Every node beneath 42 as cards, one column per status (or per refinement plus "No refinement"; closed tasks have no refinement) |
| Backlog | `/?server=Home&backlog=42` | `/api/tree` under node 42 | Indented outline; filters `q`, `type`, `ref` |
| Tracked | `/?server=Home&tracked=1` | `/api/tracked` | Nodes with `tracked: true` and their done / in progress / open counts, unfinished first |
| Agent | `/?server=Home&agent=1` (`&focus=42`) | `/api/tools`, `/api/tools/{tool}` (read tools only) | A playground for the MCP read tools: pick `next`, `get`, `search`, `recent` or `guide`, set arguments, run it, and see the exact reply text a model gets (Raw), the request an agent sends (Request) and a clean Rendered version. Write tools are listed but locked. On a phone the tools are one select and the presets a sheet behind a Presets button, and the form folds into a one-line summary (with Edit) after a run |
| Replay | Replay button on the tree | `/api/history` | The branch's events grouped into steps (one tool call each); adds, claims, questions, status changes glow |
| Find | <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd> or <kbd>/</kbd> | `/api/search` | The same ranked fuzzy search as the MCP `search` tool; `SPOKE-42` jumps |

Shared URL switches: `done=1` (show done), `dropped=1` (show dropped), `next=1` (only what's next), `isolate=42` (show one branch), `3d=1` (the 3D globe). Links you build with these open straight to that state.

To get a node onto the Tracked page, call Spokes MCP `update {"id": "SPOKE-42", "tracked": true}`. Spokes View can't do it.

## 6. Troubleshooting

`/api/servers` reports each server's state, and errors are JSON `{"error", "code"}`.

| Symptom / `code` | Cause | Fix |
| --- | --- | --- |
| Startup exits: `SPOKES_VIEW_SERVERS is not set` / `is invalid` | Missing or malformed list | Set `Name=URL[,Name=URL]`; the message names the bad entry |
| `unreachable` (502) | No connection or a timeout (3 s connect, 15 s total) | Most often a `localhost` URL inside a container, which points at the container itself. Use the compose service name (`http://spokes:8787`) or the host's LAN IP, and check the port mapping and firewall |
| `too_old` (502) | Spokes older than 0.2.0 (no `/api`) | Upgrade Spokes |
| `tools_unsupported` (502) | Spokes older than 0.45.0 (the Agent view needs its tools API) | Upgrade Spokes; the rest still works |
| `history_unsupported` / `search_unsupported` (502) | Spokes older than 0.4.0 / 0.5.0 | Upgrade Spokes; the rest still works |
| `upstream_error` (502) | Spokes answered with an error, e.g. 403 | If Spokes sets `SPOKES_ALLOWED_HOSTS`, add the host from the URL in `SPOKES_VIEW_SERVERS` to it |
| `unknown_server` (404) | The page asked for a name that isn't configured | Check the name in the URL (`?server=`) against the list (case-insensitive) |
| `not_found` (404) | The node isn't in that tree | Check the id |
| Page loads, tree empty | Only closed work, or filters on | Toggle Show done / Show dropped / Only what's next |
| Tracked page empty | Nothing tracked yet, or Spokes < 0.15.0 | Track a node through MCP (`update tracked: true`) |
| Port already in use | Another service on 8788 | Map another host port: `-p 9000:8788` |

## 7. Rules for agents

- Never expose Spokes View to the internet: there's no auth.
- Don't change Spokes' config for Spokes View. It needs none, except adding a host to `SPOKES_ALLOWED_HOSTS` when that is set.
- To change data, use the Spokes MCP tools; Spokes View only reads.
- When you give the user a link, use the URL forms above (e.g. `http://<host>:8788/?server=Home&kanban=42`).
