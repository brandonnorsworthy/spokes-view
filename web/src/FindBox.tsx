import { DocIndicators } from "./DocIndicators";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { ApiError, fetchSearch } from "./api";
import { findNodes, isSearchable, parseSpokeId } from "./find";
import { spokeId, STATUS_LABEL } from "./format";
import { hasMore, liveKeywords, matchedChips, mergePage, nextOffset } from "./searchQuery";
import type { SearchHit, SearchResponse, Shown, Status, ViewNode } from "./types";

/** Wait after the last keystroke before asking the server. */
const DEBOUNCE_MS = 150;
/** Results per page from the server. */
const LIMIT = 10;

export interface FindBoxProps {
  /** The server to search; null or absent searches loaded items only. */
  server?: string | null;
  /** The page's Show switches, sent with the search so hidden hits say what hides them. */
  show?: Shown;
  /** The loaded nodes to search while the server answers, or when it cannot search. */
  nodes: () => Iterable<ViewNode>;
  /** Jump to a node by id: a loaded match or "Jump to SPOKE-N". */
  onJump: (id: number) => void;
  /** Pick a server hit; defaults to `onJump(hit.id)`. */
  onPick?: (hit: SearchHit) => void;
  /** Focus the input on mount (the phone find overlay). */
  autoFocus?: boolean;
}

/** One row of the list: a server hit, a loaded match, a jump to an id, or "More results". */
type Row =
  | { kind: "hit"; hit: SearchHit }
  | { kind: "node"; node: ViewNode }
  | { kind: "jump"; id: number }
  | { kind: "more" };

/** The server's answer to the latest query sent, keyed by that query. */
type Results =
  | { kind: "idle" }
  | { kind: "ready"; query: string; data: SearchResponse }
  | { kind: "error"; query: string; message: string };

/** Show neither done nor dropped (a stable default for `show`). */
const SHOW_OPEN: Shown = { done: false, dropped: false };

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

function SearchIcon(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" strokeLinecap="round" />
    </svg>
  );
}

/** Typing targets where `/` is text, not the find shortcut. */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** Whether the input is on screen; a hidden copy (closed drawer) must not take the shortcut. */
function isShown(el: HTMLElement): boolean {
  return el.checkVisibility({ checkVisibilityCSS: true });
}

function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

/** The loaded matches for a query, led by "Jump to SPOKE-N" when that id is not loaded. */
function localRows(query: string, nodes: () => Iterable<ViewNode>): Row[] {
  if (query.trim() === "") return [];
  const found: Row[] = findNodes(query, nodes()).map((node) => ({ kind: "node", node }));
  const id = parseSpokeId(query);
  const loaded = found[0]?.kind === "node" && found[0].node.id === id;
  return id !== null && !loaded ? [{ kind: "jump", id }, ...found] : found;
}

/** The server's hits, with "More results" after them when another page can be had. */
function serverRows(data: SearchResponse): Row[] {
  const rows: Row[] = data.results.map((hit) => ({ kind: "hit", hit }));
  return hasMore(data) ? [...rows, { kind: "more" }] : rows;
}

/** Breadcrumb below the root: `Personal / Development`. */
function pathText(hit: SearchHit): string {
  const below = hit.path.slice(1).map((c) => c.title);
  return below.length > 0 ? below.join(" / ") : "top level";
}

function rowKey(row: Row): string {
  switch (row.kind) {
    case "hit":
      return `hit-${String(row.hit.id)}`;
    case "node":
      return `node-${String(row.node.id)}`;
    case "jump":
      return "jump";
    case "more":
      return "more";
  }
}

function StatusDot({ status }: { status: Status }): ReactElement {
  return (
    <span
      className="find-dot"
      style={{ background: `var(--${status.replace("_", "-")})` }}
      title={STATUS_LABEL[status]}
    />
  );
}

/** A server hit: title (with an ID badge when its id was typed), path, and matched keywords. */
function HitRow({ hit, keywords }: { hit: SearchHit; keywords: readonly string[] }): ReactElement {
  const chips = matchedChips(hit, keywords);
  return (
    <>
      <StatusDot status={hit.status} />
      <span className="find-hit-main">
        <span className="find-hit-title">
          {hit.id_match === true && (
            <span className="find-idbadge" title="You typed this item's ID">
              ID
            </span>
          )}
          {hit.title}
          <DocIndicators node={hit} className="find-docs" />
        </span>
        <span className="find-hit-path">
          {spokeId(hit.id)} · {pathText(hit)}
          {hit.via && hit.id_match !== true && ` · ${hit.via}`}
        </span>
        {chips.length > 0 && (
          <span className="find-chips">
            matched:
            {chips.map((k) => (
              <span key={k} className="find-chip">
                {k}
              </span>
            ))}
          </span>
        )}
      </span>
    </>
  );
}

/** The line under a server list: no matches (and how many closed ones hide), or what is left. */
function serverNote(data: SearchResponse, more: boolean): string | null {
  const shown = data.results.length;
  if (shown === 0) {
    const hidden = data.hidden_closed;
    const why =
      hidden > 0
        ? ` ${String(hidden)} done or dropped ${hidden === 1 ? "match is" : "matches are"} hidden; turn on "Show done" or "Show dropped".`
        : "";
    return `No matches. Try other words or spellings.${why}`;
  }
  if (!more && data.total > shown) {
    return `+${String(data.total - shown)} more. Add words to narrow it down.`;
  }
  return null;
}

/**
 * Find any item: Spokes' own search (typos, aliases and notes count) as you type, with the
 * loaded items matched locally while it answers or when the server cannot search. A typed
 * SPOKE-N jumps straight to it. ⌘K / Ctrl+K and `/` focus it.
 */
export function FindBox({
  server = null,
  show = SHOW_OPEN,
  nodes,
  onJump,
  onPick,
  autoFocus,
}: FindBoxProps): ReactElement {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  const [results, setResults] = useState<Results>({ kind: "idle" });
  const [moreBusy, setMoreBusy] = useState(false);
  /** The server that answered `search_unsupported`; it is not asked again. */
  const [unsupportedOn, setUnsupportedOn] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** Bumped on every new query, so a page of an older one is dropped. */
  const token = useRef(0);
  const listId = useId();

  const trimmed = query.trim();
  const canSearch = server !== null && unsupportedOn !== server;
  const searchable = canSearch && isSearchable(trimmed);

  // Ask the server once typing pauses; a newer query cancels the one in flight.
  useEffect(() => {
    if (!server || !searchable) return;
    const mine = ++token.current;
    const ctl = new AbortController();
    const t = window.setTimeout(() => {
      fetchSearch(server, trimmed, show, LIMIT, ctl.signal).then(
        (data) => {
          if (mine !== token.current) return;
          setResults({ kind: "ready", query: trimmed, data });
          setMoreBusy(false);
          setActive(0);
        },
        (e: unknown) => {
          if (isAbort(e) || mine !== token.current) return;
          if (e instanceof ApiError && e.code === "search_unsupported") {
            setUnsupportedOn(server);
            return;
          }
          setResults({
            kind: "error",
            query: trimmed,
            message: e instanceof ApiError ? e.message : "search failed",
          });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(t);
      ctl.abort();
    };
  }, [trimmed, server, show, searchable]);

  /** The server's answer for this very query; anything else falls back to loaded items. */
  const live = searchable && results.kind === "ready" && results.query === trimmed ? results : null;
  const failed =
    searchable && results.kind === "error" && results.query === trimmed ? results.message : null;
  const rows = live ? serverRows(live.data) : localRows(query, nodes);
  const keywords = live ? liveKeywords(live.data) : [];
  const more = live !== null && hasMore(live.data);

  const open = focused && trimmed !== "";
  const current = Math.min(active, rows.length - 1);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = input.current;
      if (!el || e.defaultPrevented) return;
      const chord = (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k";
      const slash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditable(e.target);
      if (!(chord || slash) || !isShown(el)) return;
      e.preventDefault();
      el.focus();
      el.select();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  // Keep the active row in view as the arrow keys move through a long list.
  useEffect(() => {
    if (!open || current < 0) return;
    list.current?.children[current]?.scrollIntoView({ block: "nearest" });
  }, [open, current]);

  const loadMore = () => {
    if (!live || !server || moreBusy || !hasMore(live.data)) return;
    const base = live.data;
    const mine = token.current;
    setMoreBusy(true);
    fetchSearch(server, base.query, show, LIMIT, undefined, nextOffset(base)).then(
      (page) => {
        if (mine !== token.current) return;
        setResults({ kind: "ready", query: live.query, data: mergePage(base, page) });
        setMoreBusy(false);
      },
      (e: unknown) => {
        if (mine !== token.current) return;
        setMoreBusy(false);
        setResults({
          kind: "error",
          query: live.query,
          message: e instanceof ApiError ? e.message : "search failed",
        });
      },
    );
  };

  const choose = (row: Row) => {
    if (row.kind === "more") {
      loadMore();
      return;
    }
    if (row.kind === "hit") {
      if (onPick) onPick(row.hit);
      else onJump(row.hit.id);
    } else {
      onJump(row.kind === "jump" ? row.id : row.node.id);
    }
    setQuery("");
    setActive(0);
    input.current?.blur();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (rows.length === 0) return;
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((Math.max(current, 0) + step + rows.length) % rows.length);
    } else if (e.key === "Enter") {
      const row = rows[current];
      if (!row) return;
      e.preventDefault();
      choose(row);
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (query !== "") {
        setQuery("");
        setActive(0);
      } else {
        input.current?.blur();
      }
    }
  };

  const optionId = (i: number) => `${listId}-${i}`;

  let empty: string | null = null;
  if (live) empty = serverNote(live.data, more);
  else if (rows.length === 0) empty = "No loaded item matches.";

  let note: string;
  if (live) note = "Searched with Spokes";
  else if (failed) note = `Search failed (${failed}); showing loaded items`;
  else if (searchable) note = "Searching…";
  else if (server !== null && unsupportedOn === server)
    note = "Searches loaded items (full search needs Spokes 0.5.0)";
  else note = "Searches loaded items";

  return (
    <div className={`find ${open ? "open" : ""}`}>
      <label className="find-field">
        <SearchIcon />
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-label="Find"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && current >= 0 ? optionId(current) : undefined}
          placeholder="Find or jump to SPOKE-N"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
          }}
        />
        <kbd className="find-key" aria-hidden="true">
          {IS_MAC ? "⌘K" : "Ctrl K"}
        </kbd>
      </label>
      <div className="find-pop" hidden={!open}>
        <ul ref={list} id={listId} role="listbox" aria-label="Matches">
          {rows.map((row, i) => (
            <li
              key={rowKey(row)}
              id={optionId(i)}
              role="option"
              aria-selected={i === current}
              className={`find-hit ${row.kind === "hit" ? "rich" : ""} ${row.kind === "more" ? "find-more" : ""}`}
              // keep focus in the input so the list stays open through the click
              onMouseDown={(e) => {
                e.preventDefault();
              }}
              onMouseMove={() => {
                if (i !== current) setActive(i);
              }}
              onClick={() => {
                choose(row);
              }}
            >
              {row.kind === "hit" && <HitRow hit={row.hit} keywords={keywords} />}
              {row.kind === "node" && (
                <>
                  <StatusDot status={row.node.status} />
                  <span className="find-hit-title">{row.node.title}</span>
                  <span className="find-hit-id">{spokeId(row.node.id)}</span>
                </>
              )}
              {row.kind === "jump" && (
                <>
                  <span className="find-hit-title">Jump to {spokeId(row.id)}</span>
                  <span className="find-hit-id">not loaded</span>
                </>
              )}
              {row.kind === "more" && live && (
                <span className="find-hit-title">
                  {moreBusy
                    ? "Loading…"
                    : `More results (${String(live.data.total - live.data.results.length)} left)`}
                </span>
              )}
            </li>
          ))}
        </ul>
        {empty && <p className="find-empty">{empty}</p>}
        <p className="find-note">{note}</p>
      </div>
    </div>
  );
}
