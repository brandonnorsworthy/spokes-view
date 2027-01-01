// Collects everything that went wrong (console, shader and page errors) for the case in hand.

const MAX_LENGTH = 800;
let errors: string[] = [];
let warnings: string[] = [];

function note(list: string[], parts: unknown[]): void {
  const text = parts
    .map((p) => (p instanceof Error ? p.message : typeof p === "string" ? p : JSON.stringify(p)))
    .join(" ")
    .slice(0, MAX_LENGTH);
  if (!list.includes(text)) list.push(text);
}

export function watchProblems(): void {
  const { error, warn } = console;
  console.error = (...parts: unknown[]) => {
    note(errors, parts);
    error(...parts);
  };
  console.warn = (...parts: unknown[]) => {
    note(warnings, parts);
    warn(...parts);
  };
  window.addEventListener("error", (e) => note(errors, [e.message]));
  window.addEventListener("unhandledrejection", (e) => note(errors, ["unhandled:", e.reason]));
  document.addEventListener("securitypolicyviolation", (e) =>
    note(errors, [`CSP blocked ${e.violatedDirective}: ${e.blockedURI}`]),
  );
}

/** Hands over what was collected and starts afresh. */
export function takeProblems(): { errors: string[]; warnings: string[] } {
  const taken = { errors, warnings };
  errors = [];
  warnings = [];
  return taken;
}
