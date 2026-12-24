import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from "react";
import {
  approxTokens,
  cleanArgs,
  defaultArgs,
  isReadTool,
  nextFold,
  openingRun,
  presets,
  requestBody,
  sortTools,
  splitArgs,
  summaryText,
  type Args,
  type ArgValue,
  type ToolDef,
  type ToolRunResponse,
  type ToolsResponse,
} from "./agent";
import { ErrorReply, RawText, Rendered, Skeleton } from "./AgentRendered";
import { ApiError, fetchNode, fetchTools, fetchTree, runReadTool } from "./api";
import { copyText } from "./clipboard";
import { DetailPanel, type DetailState } from "./DetailPanel";
import { FindBox } from "./FindBox";
import { clock } from "./format";
import { Icon } from "./Icon";
import { kanbanUrl } from "./kanban";
import { initialView, persistView, type Prefs } from "./prefs";
import { Shell } from "./Shell";
import {
  CallSummary,
  LockedTool,
  PresetsSheet,
  ToolAbout,
  ToolForm,
  ToolSelect,
  isRunnable,
  type FormValues,
} from "./ToolForm";
import type { ViewNode } from "./types";
import { useAreas } from "./useAreas";
import { useFocusNode } from "./useFocusNode";
import { focusFrom, focusLinks } from "./viewFocus";

type Tab = "rendered" | "raw" | "request";

/** One finished (or failed) run of a read tool. */
interface Outcome {
  tool: string;
  /** What was sent. */
  args: Args;
  ms: number;
  /** Null when the call itself failed (see `error`). */
  reply: ToolRunResponse | null;
  error: ApiError | null;
}

const TOO_OLD = "This Spokes server is too old for the Agent view (needs 0.45.0 or newer).";
const SHOW_ALL = { done: true, dropped: true } as const;
/** Below this width the tool list becomes a select and the form folds after a run. */
const PHONE_QUERY = "(max-width: 760px)";
const FORM_ID = "ag-form-card";

let phoneMql: MediaQueryList | null = null;
function phoneQuery(): MediaQueryList {
  phoneMql ??= window.matchMedia(PHONE_QUERY);
  return phoneMql;
}

function subscribePhone(cb: () => void): () => void {
  const m = phoneQuery();
  m.addEventListener("change", cb);
  return () => {
    m.removeEventListener("change", cb);
  };
}
function isPhone(): boolean {
  return phoneQuery().matches;
}

function errorOf(e: unknown): ApiError {
  return e instanceof ApiError ? e : new ApiError("upstream_error", 0, String(e));
}

/**
 * A playground for the Spokes MCP read tools: pick a tool, set its arguments, run it, and see the
 * exact reply text a model gets, next to a clean rendering of it.
 */
export function AgentApp({ server }: { server: string | null }): ReactElement {
  const [view, setView] = useState<Prefs>(initialView);
  const { shown, nextOnly } = view;
  const [focus] = useState(() => focusFrom(window.location.search));
  const [tools, setTools] = useState<ToolsResponse | null>(null);
  const [toolsError, setToolsError] = useState<ApiError | null>(null);
  const [tool, setTool] = useState("next");
  const [values, setValues] = useState<Record<string, FormValues>>(() => ({
    next: openingRun(focus).args,
    get: defaultArgs("get", focus, null),
    search: defaultArgs("search", focus, null),
    recent: defaultArgs("recent", focus, null),
    guide: defaultArgs("guide", focus, null),
  }));
  const [more, setMore] = useState(false);
  const phone = useSyncExternalStore(subscribePhone, isPhone);
  const [folded, setFolded] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [editTick, setEditTick] = useState(0);
  const formRef = useRef<HTMLElement | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("rendered");
  const [loading, setLoading] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [detail, setDetail] = useState<DetailState | null>(null);
  const [kids, setKids] = useState<ViewNode[]>([]);
  const areas = useAreas(server);
  const focusNode = useFocusNode(server, focus, checkedAt?.getTime() ?? null);
  const runCtl = useRef<AbortController | null>(null);

  useEffect(() => {
    persistView(view);
  }, [view]);

  // The tool list: what the model is told about each tool.
  const loadTools = useCallback(() => {
    if (!server) return;
    fetchTools(server)
      .then((r) => {
        setTools(r.data);
        setToolsError(null);
      })
      .catch((e: unknown) => {
        setToolsError(errorOf(e));
      });
  }, [server]);

  const run = useCallback(
    (name: string, args: Args, fold = false) => {
      if (!server || !isReadTool(name)) return;
      runCtl.current?.abort();
      const ctl = new AbortController();
      runCtl.current = ctl;
      setLoading(true);
      runReadTool(server, name, args, ctl.signal)
        .then((r) => {
          if (ctl.signal.aborted) return;
          setOutcome({ tool: name, args, ms: r.ms, reply: r.data, error: null });
          setCheckedAt(new Date());
          setLoading(false);
          if (fold) setFolded(nextFold(r.data.is_error ? "failed" : "ran"));
        })
        .catch((e: unknown) => {
          if (ctl.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
          setOutcome({ tool: name, args, ms: 0, reply: null, error: errorOf(e) });
          setLoading(false);
          if (fold) setFolded(nextFold("failed"));
        });
    },
    [server],
  );

  // On open: the tool list, and `next` scoped to the focus, so the page is never empty.
  useEffect(() => {
    document.title = "Agent · Spokes View";
    const t = window.setTimeout(() => {
      loadTools();
      run("next", cleanArgs(openingRun(focus).args), true);
    }, 0);
    return () => {
      window.clearTimeout(t);
      runCtl.current?.abort();
    };
  }, [loadTools, run, focus]);

  const sorted = useMemo(() => (tools ? sortTools(tools.tools) : []), [tools]);
  const current: ToolDef | undefined = sorted.find((t) => t.name === tool);
  const focusChoice = focus === null ? null : `SPOKE-${String(focus)}`;
  const chips = useMemo(() => presets(focus, focusNode?.title ?? null), [focus, focusNode?.title]);

  const setValue = (name: string, v: ArgValue): void => {
    setValues((all) => ({ ...all, [tool]: { ...all[tool], [name]: v } }));
  };
  const runForm = (): void => {
    setTab((t) => (t === "request" || t === "raw" ? t : "rendered"));
    run(tool, cleanArgs(values[tool] ?? {}), true);
  };
  const pickTool = (name: string): void => {
    setTool(name);
    setMore(false);
    setAboutOpen(!isReadTool(name));
    setOutcome(null);
    setFolded(nextFold("tool"));
    if (isReadTool(name)) run(name, cleanArgs(values[name] ?? {}));
  };
  const applyPreset = (i: number): void => {
    const p = chips[i];
    if (!p) return;
    setTool(p.tool);
    setValues((all) => ({ ...all, [p.tool]: { ...p.args } }));
    setTab("rendered");
    setAboutOpen(false);
    setMore(false);
    setPresetsOpen(false);
    run(p.tool, cleanArgs(p.args), true);
  };
  const edit = (): void => {
    setFolded(nextFold("edit"));
    setEditTick((n) => n + 1);
  };
  // Edit: once the form is showing again, put the cursor in its first field.
  useEffect(() => {
    if (editTick > 0) formRef.current?.querySelector<HTMLElement>("input, select")?.focus();
  }, [editTick]);

  const flash = (what: string): void => {
    setCopied(what);
    window.setTimeout(() => {
      setCopied((c) => (c === what ? null : c));
    }, 1800);
  };
  const doCopy = (what: string, text: string): void => {
    void copyText(text).then((ok) => {
      flash(ok ? what : "Couldn't copy here: select the text instead");
    });
  };

  // The details panel of any SPOKE-n in the output.
  const openDetail = useCallback(
    (id: number) => {
      if (!server) return;
      setDetail({ id, data: null, etag: null, error: null, loading: true });
      setKids([]);
      fetchNode(server, id, SHOW_ALL, null)
        .then((r) => {
          if (r.data) {
            setDetail((d) =>
              d?.id === id ? { id, data: r.data, etag: r.etag, error: null, loading: false } : d,
            );
          }
        })
        .catch((e: unknown) => {
          const err = errorOf(e);
          setDetail((d) =>
            d?.id === id
              ? {
                  ...d,
                  loading: false,
                  error:
                    err.code === "not_found" ? "This node is no longer in the tree." : err.message,
                }
              : d,
          );
        });
      fetchTree(server, { root: id, depth: 1, show: SHOW_ALL }, null)
        .then((r) => {
          if (r.data) setKids(r.data.nodes.filter((n) => n.parent === id));
        })
        .catch(() => undefined);
    },
    [server],
  );

  const links = focusLinks(server, focus, focusNode, shown, nextOnly);
  const readTool = current !== undefined && isRunnable(current);
  const foldedNow = folded && readTool;

  let output: ReactElement | null = null;
  if (toolsError?.code === "tools_unsupported") {
    output = <p className="ag-too-old warn">{TOO_OLD}</p>;
  } else if (current && !readTool) {
    output = <LockedTool tool={current} />;
  } else if (loading) {
    output = <Skeleton />;
  } else if (!outcome) {
    output = (
      <p className="ag-idle">
        Pick a preset or set the arguments, then tap <b>Run</b>.
      </p>
    );
  } else if (outcome.error) {
    output =
      outcome.error.code === "tools_unsupported" ? (
        <p className="ag-too-old warn">{TOO_OLD}</p>
      ) : (
        <ErrorReply title="That call failed" text={outcome.error.message} />
      );
  } else if (outcome.reply) {
    const r = outcome.reply;
    if (tab === "raw") {
      output = (
        <>
          <div className="ag-toolbar">
            <button
              type="button"
              className="btn"
              onClick={() => {
                doCopy("Copied the raw reply", r.text);
              }}
            >
              <Icon name="copy" />
              Copy
            </button>
          </div>
          <RawText text={r.text} onOpen={openDetail} />
        </>
      );
    } else if (tab === "request") {
      const body = requestBody(outcome.tool, outcome.args);
      output = (
        <>
          <p className="ag-note ag-note-top">
            What an agent sends (MCP over HTTP). The reply&apos;s{" "}
            <span className="mono">result.content[0].text</span> is the Raw tab.
          </p>
          <pre className="ag-raw">{body}</pre>
          <div className="ag-toolbar">
            <button
              type="button"
              className="btn"
              onClick={() => {
                doCopy("Copied the request", body);
              }}
            >
              <Icon name="copy" />
              Copy request
            </button>
          </div>
        </>
      );
    } else {
      output = (
        <Rendered tool={outcome.tool} text={r.text} isError={r.is_error} onOpen={openDetail} />
      );
    }
  }

  const reply = outcome?.reply ?? null;
  const meta =
    reply && !loading && readTool && outcome
      ? `${String(outcome.ms)} ms · ~${String(approxTokens(reply.text))} tokens · Spokes ${reply.version} /api/tools`
      : "";

  let body: ReactElement;
  if (!server) {
    body = <p className="tracked-note">Open this page from the tree.</p>;
  } else if (toolsError && toolsError.code !== "tools_unsupported" && !tools) {
    body = (
      <p className="tracked-note warn" role="alert">
        {toolsError.message}
      </p>
    );
  } else if (toolsError?.code === "tools_unsupported") {
    body = <p className="tracked-note warn">{TOO_OLD}</p>;
  } else {
    body = (
      <div className="ag">
        <aside className="ag-tools" aria-label="Tools, as the model sees them">
          <div className="ag-tools-title">TOOLS · as the model sees them</div>
          {sorted.map((t) => (
            <button
              key={t.name}
              type="button"
              className={`ag-tool ${t.name === tool ? "on" : ""}`}
              aria-pressed={t.name === tool}
              data-tool={t.name}
              onClick={() => {
                pickTool(t.name);
              }}
            >
              <span className="ag-tool-line">
                <span className="mono ag-tool-name">{t.name}</span>
                {!isRunnable(t) && (
                  <span className="ag-lock" title="Spokes View is read-only">
                    <Icon name="lock" size="0.95em" />
                  </span>
                )}
              </span>
              <span className="ag-tool-desc">{t.description}</span>
            </button>
          ))}
        </aside>
        <div className="ag-main">
          <div className="ag-body">
            {phone ? (
              <div className="ag-bar">
                <ToolSelect tools={sorted} value={tool} onPick={pickTool} />
                <PresetsSheet
                  presets={chips}
                  open={presetsOpen}
                  onOpen={() => {
                    setPresetsOpen(true);
                  }}
                  onClose={() => {
                    setPresetsOpen(false);
                  }}
                  onPick={applyPreset}
                />
              </div>
            ) : (
              <div className="ag-presets" role="toolbar" aria-label="Presets">
                {chips.map((p, i) => (
                  <button
                    key={p.label}
                    type="button"
                    className="ag-preset"
                    title={p.hint}
                    onClick={() => {
                      applyPreset(i);
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}
            {phone && foldedNow && (
              <CallSummary
                text={summaryText(
                  current.name,
                  [...splitArgs(current).main, ...splitArgs(current).extra],
                  values[current.name] ?? {},
                )}
                controls={FORM_ID}
                onEdit={edit}
              />
            )}
            {current && (
              <section
                id={FORM_ID}
                ref={formRef}
                className="ag-form-card"
                hidden={phone && foldedNow}
              >
                <button
                  type="button"
                  className="ag-about-toggle"
                  aria-expanded={aboutOpen || !readTool}
                  onClick={() => {
                    setAboutOpen((o) => !o);
                  }}
                >
                  <span className="mono ag-about-name">{current.name}</span>
                  <span className="ag-about-sum">{aboutOpen ? "" : current.description}</span>
                  <span className={`ag-chev ${aboutOpen ? "open" : ""}`}>
                    <Icon name="chevron" />
                  </span>
                </button>
                {(aboutOpen || !readTool) && <ToolAbout tool={current} />}
                {readTool && (
                  <ToolForm
                    tool={current}
                    values={values[current.name] ?? {}}
                    onChange={setValue}
                    onRun={runForm}
                    more={more}
                    onToggleMore={() => {
                      setMore((m) => !m);
                    }}
                    focusChoice={focusChoice}
                    busy={loading}
                  />
                )}
              </section>
            )}
            {readTool && (
              <div className="ag-tabs-row">
                <div className="ag-tabs" role="tablist" aria-label="Reply view">
                  {(
                    [
                      ["rendered", "Rendered"],
                      ["raw", "Raw"],
                      ["request", "Request"],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={tab === k}
                      className={`ag-tab ${tab === k ? "on" : ""}`}
                      onClick={() => {
                        setTab(k);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="ag-meta">{meta}</span>
              </div>
            )}
            <div className="ag-out" aria-live="polite">
              {output}
            </div>
            <div className="ag-copied" role="status">
              {copied ?? ""}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const panel =
    detail && server ? (
      <DetailPanel
        detail={detail}
        children={kids}
        timeZone={reply?.time_zone ?? "UTC"}
        today={reply?.today ?? ""}
        server={server}
        treeHref={links.tree}
        onClose={() => {
          setDetail(null);
        }}
        onSelect={openDetail}
      />
    ) : null;

  return (
    <Shell
      phoneTitle="Agent"
      sidebar={{
        view: "agent",
        links,
        focus: focus === null ? null : { id: focus, title: focusNode?.title ?? null },
        find: (
          <FindBox
            server={server}
            show={shown}
            nodes={() => []}
            onJump={openDetail}
            onPick={(hit) => {
              openDetail(hit.id);
            }}
          />
        ),
        areas: areas.map((a) => ({
          id: a.id,
          title: a.title,
          slot: a.slot,
          count: a.count,
          ...(server ? { href: kanbanUrl(server, a.id, undefined, shown, nextOnly) } : {}),
          active: false,
        })),
        shown,
        onToggleDone: () => {
          setView((v) => ({ ...v, shown: { ...v.shown, done: !v.shown.done } }));
        },
        onToggleDropped: () => {
          setView((v) => ({ ...v, shown: { ...v.shown, dropped: !v.shown.dropped } }));
        },
        nextOnly,
        onToggleNext: () => {
          setView((v) => ({ ...v, nextOnly: !v.nextOnly }));
        },
        server: server ? <span className="chip">{server}</span> : null,
        serverName: server,
        refresh: {
          onClick: () => {
            const o = outcome;
            if (o) run(o.tool, o.args);
          },
          busy: loading,
          disabled: loading || !server || !outcome,
          caption: checkedAt ? `Updated ${clock(checkedAt)}` : "",
        },
      }}
      panel={panel}
      main={
        <>
          <div className="kb-bar">
            <span className="kb-crumbs">
              {server ? `${server} · ` : ""}
              <strong>Agent</strong> what a model gets from the read tools
            </span>
          </div>
          {body}
        </>
      }
    />
  );
}
