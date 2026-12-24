import type { SyntheticEvent, ReactElement } from "react";
import { BottomSheet } from "./BottomSheet";
import { Icon } from "./Icon";
import {
  enumOf,
  isReadTool,
  splitArgs,
  typeOfProp,
  type ArgValue,
  type SchemaProp,
  type Preset,
  type ToolDef,
} from "./agent";

/** An argument's current value as the form holds it ("" when blank). */
export type FormValues = Record<string, ArgValue | undefined>;

interface FieldProps {
  name: string;
  prop: SchemaProp | undefined;
  value: ArgValue | undefined;
  onChange: (name: string, value: ArgValue) => void;
  /** The focused node, offered as a choice for `id` and `scope`. */
  focusChoice: string | null;
}

function Field({ name, prop, value, onChange, focusChoice }: FieldProps): ReactElement {
  const kind = typeOfProp(prop);
  const choices = enumOf(name, prop);
  const id = `ag-f-${name}`;
  let input: ReactElement;
  if (choices !== null) {
    input = (
      <select
        id={id}
        name={name}
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(name, e.target.value)}
      >
        <option value="">any</option>
        {choices.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    );
  } else if (kind === "boolean") {
    input = (
      <span className="ag-switch">
        <input
          id={id}
          name={name}
          type="checkbox"
          role="switch"
          className="switch"
          checked={value === true}
          onChange={(e) => onChange(name, e.target.checked)}
        />
        <span>{value === true ? "true" : "false"}</span>
      </span>
    );
  } else if (kind === "integer" || kind === "number") {
    input = (
      <input
        id={id}
        name={name}
        type="number"
        inputMode="numeric"
        min={0}
        value={typeof value === "number" ? value : ""}
        onChange={(e) => onChange(name, e.target.value === "" ? "" : Number(e.target.value))}
      />
    );
  } else {
    const isNode = name === "id" || name === "scope";
    input = (
      <>
        <input
          id={id}
          name={name}
          type="text"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          {...(isNode && focusChoice !== null ? { list: `${id}-list` } : {})}
          placeholder={
            name === "query"
              ? "keywords"
              : name === "id"
                ? "SPOKE-12 (blank: the root)"
                : name === "scope"
                  ? "SPOKE-12 (blank: everything)"
                  : ""
          }
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(name, e.target.value)}
        />
        {isNode && focusChoice !== null && (
          <datalist id={`${id}-list`}>
            <option value={focusChoice}>the focused node</option>
          </datalist>
        )}
      </>
    );
  }
  return (
    <div className="ag-field">
      <label htmlFor={id} className="ag-label mono">
        {name}
      </label>
      {input}
    </div>
  );
}

/** The description and arguments of one tool, as the model is told about them. */
export function ToolAbout({ tool }: { tool: ToolDef }): ReactElement {
  const props = Object.entries(tool.input_schema.properties ?? {});
  const required = tool.input_schema.required ?? [];
  return (
    <div className="ag-about">
      <p className="ag-desc">{tool.description}</p>
      <h4 className="ag-h">Arguments · {props.length}</h4>
      <div className="ag-args">
        {props.map(([k, p]) => (
          <div key={k} className="ag-arg">
            <div className="ag-arg-head">
              <span className="mono ag-arg-name">{k}</span>
              <span className="mono ag-arg-type">
                {(Array.isArray(p.type) ? p.type : [p.type ?? ""])
                  .filter((t) => t !== "null")
                  .join("|")}
              </span>
              {required.includes(k) && <span className="ag-req">required</span>}
            </div>
            <div className="ag-arg-desc">{p.description ?? ""}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface FormProps {
  tool: ToolDef;
  values: FormValues;
  onChange: (name: string, value: ArgValue) => void;
  onRun: () => void;
  more: boolean;
  onToggleMore: () => void;
  focusChoice: string | null;
  busy?: boolean;
}

/** The form generated from a read tool's schema: main arguments, then "More options". */
export function ToolForm({
  tool,
  values,
  onChange,
  onRun,
  more,
  onToggleMore,
  focusChoice,
  busy = false,
}: FormProps): ReactElement {
  const props = tool.input_schema.properties ?? {};
  const { main, extra } = splitArgs(tool);
  const field = (k: string): ReactElement => (
    <Field
      key={k}
      name={k}
      prop={props[k]}
      value={values[k]}
      onChange={onChange}
      focusChoice={focusChoice}
    />
  );
  return (
    <form
      className="ag-form"
      data-tool={tool.name}
      onSubmit={(e: SyntheticEvent) => {
        e.preventDefault();
        onRun();
      }}
    >
      <div className="ag-fields">{main.map(field)}</div>
      {extra.length > 0 && (
        <>
          <button type="button" className="ag-more" aria-expanded={more} onClick={onToggleMore}>
            {more ? "Fewer options" : `More options (${String(extra.length)})`}
          </button>
          {more && <div className="ag-fields">{extra.map(field)}</div>}
        </>
      )}
      <button type="submit" className="btn primary ag-run" disabled={busy}>
        <Icon name="play" />
        Run
      </button>
    </form>
  );
}

/** What a write tool shows in place of a form: it is described, never runnable here. */
export function LockedTool({ tool }: { tool: ToolDef }): ReactElement {
  return (
    <div className="ag-locked" role="note">
      <div className="ag-locked-head">
        <Icon name="lock" />
        <strong>A write tool</strong>
      </div>
      <p>
        Spokes View is read-only, so <span className="mono">{tool.name}</span> can&apos;t run here.
        Above is exactly how it&apos;s described to a model; agents call it through MCP.
      </p>
    </div>
  );
}

/** Whether `tool` gets a form (a read tool) or the locked card. */
export function isRunnable(tool: ToolDef): boolean {
  return tool.read_only && isReadTool(tool.name);
}

/** The phone's tool picker: one native select, read tools first, write tools marked locked. */
export function ToolSelect({
  tools,
  value,
  onPick,
}: {
  tools: readonly ToolDef[];
  value: string;
  onPick: (name: string) => void;
}): ReactElement {
  const read = tools.filter(isRunnable);
  const write = tools.filter((t) => !isRunnable(t));
  return (
    <label className="ag-select">
      <select
        aria-label="Tool"
        value={value}
        onChange={(e) => {
          onPick(e.target.value);
        }}
      >
        <optgroup label="Read tools (run here)">
          {read.map((t) => (
            <option key={t.name} value={t.name}>
              {t.name}
            </option>
          ))}
        </optgroup>
        {write.length > 0 && (
          <optgroup label="Write tools (read-only here)">
            {write.map((t) => (
              <option key={t.name} value={t.name}>
                {t.name} (locked)
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}

/** The phone's presets: a button that opens a sheet with one row per preset. */
export function PresetsSheet({
  presets,
  open,
  onOpen,
  onClose,
  onPick,
}: {
  presets: readonly Preset[];
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onPick: (index: number) => void;
}): ReactElement {
  return (
    <>
      <button
        type="button"
        className="btn ag-presets-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={onOpen}
      >
        <Icon name="star" />
        Presets
      </button>
      <BottomSheet open={open} title="Presets" onClose={onClose}>
        <div className="ag-sheet-list">
          {presets.map((p, i) => (
            <button
              key={p.label}
              type="button"
              className="ag-sheet-row"
              onClick={() => {
                onPick(i);
              }}
            >
              <span className="ag-sheet-ic">
                <Icon name="star" />
              </span>
              <span className="ag-sheet-txt">
                {p.label}
                <small>{p.hint}</small>
              </span>
            </button>
          ))}
        </div>
      </BottomSheet>
    </>
  );
}

/** The folded form: `tool · arg value`, with Edit to open it again. */
export function CallSummary({
  text,
  controls,
  onEdit,
}: {
  text: string;
  controls: string;
  onEdit: () => void;
}): ReactElement {
  return (
    <div className="ag-sum" role="region" aria-label="Current call">
      <span className="ag-sum-txt mono">{text}</span>
      <button
        type="button"
        className="btn ag-sum-edit"
        aria-expanded={false}
        aria-controls={controls}
        onClick={onEdit}
      >
        <Icon name="pencil" />
        Edit
      </button>
    </div>
  );
}
